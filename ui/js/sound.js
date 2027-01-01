// Makes the sound: two players that take turns, so that one song can lead into the next. What they play goes
// through mixer.js, then gets its loudness and the equalizer, and at last the volume.
import { call, state } from './app.js';
import { bandsOf, FREQUENCIES } from './bands.js';

const EARLY = 0.4;     // Seconds. How long before the end the next song starts, which isn't heard until then.
const PREPARE = 25;    // Seconds before the end when the next song is loaded
const LOUDNESS = -14;  // LUFS, what streaming services use too
const HEADROOM = -1;   // dB. Songs are never made so loud that they distort.

const ramp = (from, to) => Float32Array.from({ length: 65 }, (_, i) => (from > to ? Math.cos((i / 64) * Math.PI / 2) : Math.sin((i / 64) * Math.PI / 2)));
const decibel = (value) => 10 ** (value / 20);

const createPlayer = (number) => {
    const audio = new Audio();
    audio.preload = 'auto';
    return { number, audio, item: null, late: 0, level: null, fade: null };
};
const players = [createPlayer(0), createPlayer(1)];
let active = players[0];
const idle = () => players[1 - active.number];

const handlers = { change: [], time: [], ready: [], end: [], error: [], advance: [] };
// change: started or stopped. ready: the length is known. end: nothing followed. advance: the next song has begun.
export const onSound = (type, handler) => handlers[type].push(handler);
const tell = (type, data) => { for (const handler of handlers[type]) handler(data); };

let findNext = () => null; // Gives { item, at } for what comes after the current song, or null
export const setNext = (find) => { findNext = find; };

let graph = null;
let volume = 1;
let wanted = false;    // Whether it should be playing
let transition = null; // { kind: 'join' or 'fade', to, timers }
let prepared = null;   // What the other player has ready
let timer = null;
let sleep = null;

// --- The way of the sound ---
async function build() {
    const context = new AudioContext({ latencyHint: 'playback' });
    await context.audioWorklet.addModule('/js/mixer.js');
    const mixer = new AudioWorkletNode(context, 'mixer', { numberOfInputs: 2, numberOfOutputs: 2, outputChannelCount: [2, 2], channelCount: 2, channelCountMode: 'explicit' });
    const before = new GainNode(context);
    const filters = FREQUENCIES.map((frequency, i) => new BiquadFilterNode(context, {
        frequency, Q: 1.2, type: i === 0 ? 'lowshelf' : i === FREQUENCIES.length - 1 ? 'highshelf' : 'peaking',
    }));
    const end = new GainNode(context, { gain: volume });
    for (const player of players) {
        player.level = new GainNode(context);
        player.fade = new GainNode(context);
        context.createMediaElementSource(player.audio).connect(mixer, 0, player.number);
        mixer.connect(player.level, player.number).connect(player.fade).connect(before);
    }
    [before, ...filters, end].reduce((from, to) => from.connect(to)).connect(context.destination);
    mixer.port.onmessage = ({ data }) => { if (transition?.id === data.id) finishJoin(data.late); };
    graph = { context, mixer, before, filters, end };
    applyEqualizer();
    await context.suspend();
}
// Without it, songs still play, only without everything in between.
const built = build().catch((error) => { console.error(error); });

export function applyEqualizer() {
    if (!graph) return;
    const { context, filters, before } = graph;
    const bands = bandsOf(state.settings);
    // Louder parts need room, or else they would distort. What the filters really do together decides how much.
    const at = Float32Array.from({ length: 90 }, (_, i) => 20 * 1000 ** (i / 89));
    const sum = new Float32Array(at.length).fill(1);
    filters.forEach((filter, i) => {
        const probe = new BiquadFilterNode(context, { type: filter.type, frequency: filter.frequency.value, Q: filter.Q.value, gain: bands[i] });
        const [strength, phase] = [new Float32Array(at.length), new Float32Array(at.length)];
        probe.getFrequencyResponse(at, strength, phase);
        strength.forEach((value, n) => { sum[n] *= value; });
        filter.gain.setTargetAtTime(bands[i], context.currentTime, 0.03);
    });
    before.gain.setTargetAtTime(1 / Math.max(1, ...sum), context.currentTime, 0.03);
}

export function setLoudness(next) {
    volume = next;
    if (graph) graph.end.gain.setTargetAtTime(volume, graph.context.currentTime, 0.015);
    else for (const { audio } of players) audio.volume = volume;
}

// --- Equally loud songs ---
const known = new Map();
async function loudnessOf(item) {
    if (item.loudness) return item.loudness;
    if (!known.has(item.id)) known.set(item.id, call('loudness', { id: item.id }).catch(() => null));
    return known.get(item.id);
}
async function applyLevel(player, soft = true) {
    const { item } = player;
    if (!graph || !item) return;
    const { context } = graph;
    const { gain } = player.level;
    const set = (value, slow) => {
        gain.cancelScheduledValues(context.currentTime);
        if (slow) gain.setTargetAtTime(value, context.currentTime, 0.25);
        else gain.setValueAtTime(value, context.currentTime);
    };
    if (!state.settings?.normalize) {
        set(1, soft);
        return;
    }
    if (!item.loudness && !soft) set(1, false);
    const loudness = await loudnessOf(item);
    // Something else may be loaded by now.
    if (player.item !== item || !state.settings.normalize || !loudness) return;
    const change = Math.max(-18, Math.min(12, LOUDNESS - loudness.lufs, HEADROOM - loudness.peak));
    set(decibel(change), soft || !item.loudness);
}
export const applyLevels = () => { for (const player of players) applyLevel(player); };

// --- One player ---
const clear = (player) => {
    player.late = 0;
    graph?.mixer.port.postMessage({ type: 'clear', player: player.number });
};
function setFade(player, value) {
    if (!graph) return;
    player.fade.gain.cancelScheduledValues(0);
    player.fade.gain.value = value;
}
function put(player, item, at = 0) {
    player.item = item;
    player.audio.src = `/media/${item.id}`;
    player.at = at;
    clear(player);
    setFade(player, 1);
    applyLevel(player, false);
}
function empty(player) {
    player.item = null;
    player.audio.pause();
    player.audio.removeAttribute('src');
    player.audio.load();
    clear(player);
    setFade(player, 1);
}
async function begin(player) {
    await built;
    if (!wanted || !player.item) return;
    clearTimeout(sleep);
    if (graph?.context.state === 'suspended') await graph.context.resume();
    if (wanted && player.item) await player.audio.play().catch(() => {});
}
function rest() {
    clearTimeout(sleep);
    // The computer may only go to sleep if nothing is playing.
    sleep = setTimeout(() => { if (!wanted) graph?.context.suspend(); }, 1000);
}

// --- From one song to the next ---
function crossfadeBetween(from, item) {
    const seconds = state.settings?.crossfade ?? 0;
    if (!seconds || !graph || from.item.podcast || item.podcast) return 0;
    return Math.min(seconds, (from.audio.duration || 0) / 3, (item.duration || 30) / 3);
}

function prepare() {
    const next = findNext();
    if (prepared && prepared.item.id === next?.item.id && prepared.at === next.at) return;
    if (prepared) empty(idle());
    prepared = next;
    if (next) put(idle(), next.item, next.at);
}

function cancel() {
    clearTimeout(timer);
    if (!transition) return;
    for (const id of transition.timers) clearTimeout(id);
    const { kind, to, from } = transition;
    transition = null;
    if (kind === 'fade') {
        // That one is the current song already, the old one just ends now.
        empty(from);
        setFade(to, 1);
        return;
    }
    graph.mixer.port.postMessage({ type: 'cancel' });
    empty(to);
    prepared = null;
}

// Called often. Loads the next song in time, and starts it at the right moment.
function plan() {
    clearTimeout(timer);
    const { audio, item } = active;
    if (!wanted || transition || !item || !Number.isFinite(audio.duration)) return;
    const left = audio.duration - audio.currentTime + active.late;
    if (left > PREPARE + (state.settings?.crossfade ?? 0)) return;
    prepare();
    if (!prepared || !graph) return;
    const fade = crossfadeBetween(active, prepared.item);
    const wait = left - (fade || EARLY);
    if (wait <= 0.01) start(fade);
    else if (wait < 2) timer = setTimeout(plan, wait * 1000);
}

function start(fade) {
    const [from, to] = [active, idle()];
    transition = { id: Math.random(), kind: fade ? 'fade' : 'join', from, to, timers: [] };
    const { timers } = transition;
    if (fade) {
        const { currentTime } = graph.context;
        setFade(to, 0);
        from.fade.gain.setValueCurveAtTime(ramp(1, 0), currentTime, fade);
        to.fade.gain.setValueCurveAtTime(ramp(0, 1), currentTime, fade);
        timers.push(setTimeout(() => {
            transition = null;
            empty(from);
            plan();
        }, fade * 1000 + 100));
        begin(to);
        advance(to);
        return;
    }
    graph.mixer.port.postMessage({ type: 'join', id: transition.id, from: from.number, to: to.number });
    begin(to);
    const begun = transition;
    const watch = () => {
        if (transition !== begun) return;
        if (to.audio.currentTime > (to.at || 0) + 0.08) graph.mixer.port.postMessage({ type: 'begin' });
        else timers.push(setTimeout(watch, 20));
    };
    watch();
}

function finishJoin(late) {
    const { from, to, timers } = transition;
    for (const id of timers) clearTimeout(id);
    transition = null;
    to.late = late;
    empty(from);
    advance(to);
}

function advance(to) {
    const { item } = prepared;
    prepared = null;
    active = to;
    tell('advance', item);
    tell('change');
}

for (const player of players) {
    const { audio } = player;
    const only = (handler) => () => { if (player === active) handler(); };
    audio.addEventListener('loadedmetadata', () => {
        if (player.at) audio.currentTime = player.at;
        if (player === active) tell('ready');
    });
    audio.addEventListener('play', only(() => tell('change')));
    audio.addEventListener('timeupdate', only(() => {
        plan();
        tell('time');
    }));
    audio.addEventListener('ended', only(() => {
        if (!transition && active.late) {
            // The end of this song is still in the queue, so there is time to get the next one ready.
            prepare();
            if (prepared) start(0);
        }
        if (transition?.kind === 'join') {
            // The next song starts right after the last sound of this one, unless something went wrong.
            transition.timers.push(setTimeout(() => {
                graph.mixer.port.postMessage({ type: 'cancel' });
                clear(transition.to);
                finishJoin(0);
            }, 1500));
            return;
        }
        cancel();
        prepare();
        if (!prepared) {
            wanted = false;
            rest();
            tell('change');
            tell('end');
            return;
        }
        // It wasn't clear that the song would end now, so this has a short gap.
        const old = active;
        const next = idle();
        begin(next);
        empty(old);
        advance(next);
    }));
    audio.addEventListener('error', () => {
        if (!audio.hasAttribute('src')) return;
        if (player === active) {
            wanted = false;
            tell('change');
            tell('error');
            return;
        }
        // It will be tried again when it's its turn, which then says what is wrong.
        if (transition?.kind === 'join') cancel();
    });
}

// --- What the rest of the interface uses ---
export const sound = {
    get item() { return active.item; },
    get paused() { return !wanted || !active.item; },
    get duration() { return Number.isFinite(active.audio.duration) ? active.audio.duration : 0; },
    get time() { return active.audio.readyState ? Math.max(0, active.audio.currentTime - active.late) : active.at ?? 0; },
    set time(seconds) {
        cancel();
        clear(active);
        active.audio.currentTime = seconds;
        plan();
    },

    load(item, at = 0) {
        cancel();
        put(active, item, at);
    },
    play() {
        if (!active.item) return;
        wanted = true;
        begin(active);
        tell('change');
        plan();
    },
    pause() {
        if (!wanted) return;
        wanted = false;
        const { late, audio } = active;
        cancel();
        audio.pause();
        // What was still in the queue hasn't been heard yet.
        if (late) audio.currentTime = Math.max(0, audio.currentTime - late);
        clear(active);
        rest();
        tell('change');
    },
    stop() {
        wanted = false;
        cancel();
        prepared = null;
        for (const player of players) empty(player);
        rest();
    },
    // Lets go of the file of an item.
    release(id) {
        if (active.item?.id === id) {
            cancel();
            empty(active);
        }
        if (prepared?.item.id === id) {
            cancel();
            if (prepared) empty(idle());
            prepared = null;
        }
        if (transition?.from.item?.id === id) cancel();
    },
    // After the queue or the settings have changed.
    update() {
        if (transition?.kind === 'join' && findNext()?.item.id !== prepared?.item.id) cancel();
        if (prepared && !transition) plan();
    },
};
