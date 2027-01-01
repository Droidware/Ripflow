// Plays songs in a queue, and shows them at the bottom and in the large view. Videos get a window of their own.
import { call, emit, findItem, on, remember, state } from './app.js';
import { setBackdrop } from './backdrop.js';
import { stageItems } from './convert.js';
import { $, art, artUrl, attempt, el, formatTime, iconButton, setIcon, sortable, toast } from './dom.js';
import { refreshBackdrop } from './get.js';
import { applyLevels, onSound, setLoudness, setNext, sound } from './sound.js';
import { current as place, onView } from './views.js';

const saved = remember('player') ?? {};

let queue = saved.queue ?? [];     // IDs from the library. The same song may be in it twice.
let index = saved.index ?? -1;
let original = saved.original ?? null; // The order before shuffling
let repeat = saved.repeat ?? 'off';
let entry = null;                  // The item that is loaded

// Podcasts and long mixes continue where they were stopped, also after something else was played.
const LONG = 20 * 60;
const positions = remember('positions') ?? {};
function savePosition() {
    if (!entry || !sound.duration || !(entry.podcast || sound.duration > LONG)) return;
    const time = Math.floor(sound.time);
    delete positions[entry.id];
    // At the very beginning or end there is nothing to continue.
    if (time > 30 && time < sound.duration - 30) positions[entry.id] = time;
    for (const id of Object.keys(positions).slice(0, -200)) delete positions[id];
    remember('positions', positions);
}

// Spotify has a player of its own. While that is the one in use, the keys and the system control it.
let other = null;
export function useOther(controls) {
    if (other === controls) return;
    other = controls;
    if (other) {
        sound.pause();
        showNow(false);
    }
    renderEntry();
}
function takeBack() {
    const was = other;
    other = null;
    was?.leave();
}

const remaining = () => queue.slice(index + 1);
export const nowPlaying = () => entry;
export const isPlaying = (id) => entry?.id === id && !sound.paused;

function save() {
    remember('player', { queue, index, original, repeat, time: Math.floor(sound.time) });
    // What comes next may be different now.
    sound.update();
}

function shuffled(ids) {
    const result = [...ids];
    for (let i = result.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

// --- Playing ---
function load(item, at = positions[item.id] ?? 0) {
    savePosition();
    sound.load(item, at);
    show(item);
}
function start(item) {
    takeBack();
    load(item);
    sound.play();
}
function show(item) {
    entry = item;
    heard = 0;
    const { title, artist, album } = item;
    navigator.mediaSession.metadata = new MediaMetadata({
        title, artist, album, artwork: item.hasCover ? [{ src: new URL(artUrl(item), location.href).href, sizes: '1000x1000', type: 'image/jpeg' }] : [],
    });
    renderEntry();
    save();
}

function goTo(next) {
    const item = findItem(queue[next]);
    if (!item || item.missing) return false;
    index = next;
    start(item);
    return true;
}

// Plays an item. The others are what comes after it, like the rest of an album.
export function play(item, others = [item]) {
    if (!item) return;
    if (item.kind === 'video') {
        playVideo(item);
        return;
    }
    if (entry?.id === item.id) {
        toggle();
        return;
    }
    playAll(others.filter((other) => other.kind === 'audio' && !other.missing), item);
}

export function playAll(items, chosen = null, shuffle = original !== null) {
    if (!items.length) return;
    const ids = items.map((item) => item.id);
    original = shuffle ? ids : null;
    const first = chosen?.id ?? (shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]);
    queue = shuffle ? [first, ...shuffled(ids.filter((id) => id !== first))] : ids;
    index = queue.indexOf(first);
    start(findItem(first));
}

export function enqueue(items, next = false) {
    const ids = items.filter((item) => item.kind === 'audio' && !item.missing).map((item) => item.id);
    if (!ids.length) return;
    if (!entry) {
        playAll(items);
        return;
    }
    queue.splice(next ? index + 1 : queue.length, 0, ...ids);
    original?.push(...ids);
    toast(`${ids.length === 1 ? findItem(ids[0]).title : `${ids.length} songs`} ${next ? 'plays next' : 'added to the queue'}`);
    renderQueue();
    save();
}

export function toggle() {
    if (!entry) return;
    if (!sound.paused) {
        sound.pause();
        return;
    }
    takeBack();
    sound.play();
}

// What follows by itself. Songs that are gone are passed over.
function findNext() {
    if (repeat === 'one') return entry && { at: index, item: entry };
    const places = [...queue.keys()];
    const after = [...places.slice(index + 1), ...(repeat === 'all' ? places.slice(0, index + 1) : [])];
    for (const at of after) {
        const item = findItem(queue[at]);
        if (item && !item.missing) return { at, item };
    }
    return null;
}
setNext(() => {
    const next = findNext();
    return next && { item: next.item, at: repeat === 'one' ? 0 : positions[next.item.id] ?? 0 };
});
onSound('advance', (item) => {
    const next = findNext();
    index = next?.item.id === item.id ? next.at : queue.indexOf(item.id);
    show(item);
});

function skip(step) {
    // Songs that are gone are passed over.
    for (let at = index + step; at >= 0 && at < queue.length; at += step) if (goTo(at)) return true;
    return false;
}

export function next() {
    if (!entry || skip(1)) return;
    if (repeat === 'all') {
        index = -1;
        skip(1);
    }
}

export function previous() {
    if (!entry) return;
    if (sound.time > 4 || !skip(-1)) sound.time = 0;
}

export function toggleShuffle() {
    if (original) {
        // Back to the usual order, without interrupting the song.
        const now = queue[index];
        const left = new Set(queue);
        queue = original.filter((id) => left.has(id));
        index = queue.indexOf(now);
        original = null;
    } else {
        original = [...queue];
        queue = [...queue.slice(0, index + 1), ...shuffled(remaining())];
    }
    render();
    save();
}

export function toggleRepeat() {
    repeat = { off: 'all', all: 'one', one: 'off' }[repeat];
    render();
    save();
}

export function stop() {
    savePosition();
    sound.stop();
    entry = null;
    queue = [];
    index = -1;
    original = original && [];
    navigator.mediaSession.metadata = null;
    showNow(false);
    renderEntry();
    save();
}

// Lets go of a file so that it can be changed. Returns a function that continues with it.
export async function release(id) {
    const { time, paused } = sound;
    sound.release(id);
    if (entry?.id !== id) return () => {};
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    return () => {
        const item = findItem(id);
        if (!item || entry?.id !== id) return;
        load(item, time);
        if (!paused) sound.play();
    };
}

// The same for several files, of which one may be playing.
export async function releaseAny(ids) {
    for (const id of ids) if (id !== entry?.id) sound.release(id);
    return entry && ids.includes(entry.id) ? release(entry.id) : () => {};
}

onSound('error', () => {
    const item = entry;
    toast(`${item?.title ?? 'This song'} can't be played here`, 'Convert it', () => stageItems([item]));
});
setInterval(() => {
    if (sound.paused) return;
    save();
    savePosition();
}, 5000);
onSound('change', () => {
    if (sound.paused) savePosition();
    tellApp();
});

const { mediaSession } = navigator;
mediaSession.setActionHandler('play', () => control('toggle'));
mediaSession.setActionHandler('pause', () => control('toggle'));
mediaSession.setActionHandler('nexttrack', () => control('next'));
mediaSession.setActionHandler('previoustrack', () => control('previous'));

// --- Listening history, favorites and what other parts of the system show ---
const ENOUGH = 30; // Seconds, or half of a short song
let heard = 0;
function countHeard(seconds) {
    const enough = Math.min(ENOUGH, sound.duration / 2);
    if (heard < enough && heard + seconds >= enough) call('listened', { id: entry.id }).catch(() => {});
    heard += seconds;
}

export function tellApp() {
    if (other) {
        call('playing', other.now()).catch(() => {});
        return;
    }
    const { id, title, artist, liked } = entry ?? {};
    call('playing', { id, title, artist, liked: Boolean(liked), paused: sound.paused, at: sound.time }).catch(() => {});
}

export const like = (items, liked) => attempt('like', { ids: items.map((item) => item.id), liked });
export const likeThis = () => entry && like([entry], !entry.liked);
function renderLiked() {
    for (const button of document.querySelectorAll('[data-like]')) {
        setIcon(button, entry?.liked ? 'liked' : 'like', entry?.liked ? 'Remove from favorites' : 'Add to favorites');
        button.setAttribute('aria-pressed', String(Boolean(entry?.liked)));
    }
}
for (const button of document.querySelectorAll('[data-like]')) button.addEventListener('click', likeThis);

// From the icon next to the clock, or the menu bar
on('control', (name) => {
    if (name === 'hidden') $('movie').pause();
    else if (['toggle', 'next', 'previous', 'like'].includes(name)) control(name);
});

// --- Showing it ---
const ACTIONS = { shuffle: toggleShuffle, previous, toggle, next, repeat: toggleRepeat };
for (const button of document.querySelectorAll('[data-do]')) button.addEventListener('click', ACTIONS[button.dataset.do]);
const each = (name, change) => { for (const button of document.querySelectorAll(`[data-do="${name}"]`)) change(button); };

each('previous', (button) => setIcon(button, 'previous', 'Previous'));
each('next', (button) => setIcon(button, 'next', 'Next'));

function render() {
    each('toggle', (button) => setIcon(button, sound.paused ? 'play' : 'pause', sound.paused ? 'Play' : 'Pause'));
    each('shuffle', (button) => {
        setIcon(button, 'shuffle', original ? 'Shuffle is on' : 'Shuffle');
        button.setAttribute('aria-pressed', String(original !== null));
    });
    each('repeat', (button) => {
        setIcon(button, repeat === 'one' ? 'repeat-one' : 'repeat', { off: 'Repeat', all: 'Repeats the queue', one: 'Repeats this song' }[repeat]);
        button.setAttribute('aria-pressed', String(repeat !== 'off'));
    });
    renderQueue();
    emit('playing');
}
onSound('change', render);

function renderEntry() {
    $('player').hidden = !entry || Boolean(other);
    tellApp();
    renderLiked();
    if (entry) {
        for (const view of ['player', 'now']) {
            $(`${view}-title`).textContent = entry.title;
            $(`${view}-artist`).textContent = [entry.artist, view === 'now' && entry.album].filter(Boolean).join(' · ');
            $(`${view}-art`).hidden = !entry.hasCover;
            if (entry.hasCover) $(`${view}-art`).src = artUrl(entry);
        }
        showTime(sound.time, sound.duration || (entry.duration ?? 0));
    }
    updateBackdrop();
    render();
}

// What you look at has priority over what you hear.
function updateBackdrop() {
    if (place.view === 'get' && document.body.classList.contains('busy') && $('now').hidden) {
        refreshBackdrop();
        return;
    }
    // Spotify doesn't want its pictures to be changed.
    setBackdrop(entry?.hasCover && !other ? artUrl(entry) : null);
}
onView(updateBackdrop);

function showTime(now, total) {
    const at = total ? now / total : 0;
    for (const node of document.querySelectorAll('[data-now]')) node.textContent = formatTime(Math.floor(now));
    for (const node of document.querySelectorAll('[data-total]')) node.textContent = total ? formatTime(total) : '';
    for (const node of document.querySelectorAll('[data-seek]')) {
        node.value = at * 1000;
        node.style.setProperty('--at', `${at * 100}%`);
    }
}
let before = 0;
onSound('time', () => {
    const now = sound.time;
    if (sound.duration) showTime(now, sound.duration);
    // Skipping around doesn't count as listening.
    if (now > before && now - before < 2) countHeard(now - before);
    before = now;
});
for (const node of document.querySelectorAll('[data-seek]')) {
    node.addEventListener('input', () => { if (sound.duration) seekTo((node.value / 1000) * sound.duration); });
}
export const seekBy = (seconds) => { if (sound.duration) seekTo(Math.min(sound.duration - 0.1, Math.max(0, sound.time + seconds))); };
function seekTo(time) {
    sound.time = time;
    showTime(time, sound.duration);
    tellApp();
}

// --- Large view and queue ---
export function showNow(open = $('now').hidden) {
    if (open && (!entry || other)) return;
    $('now').hidden = !open;
    document.body.classList.toggle('now-open', open);
    updateBackdrop();
    if (open) {
        renderQueue();
        $('now-close').focus({ focusVisible: false });
    }
}
$('player-open').addEventListener('click', () => showNow());
$('show-queue').addEventListener('click', () => showNow());
$('now-close').addEventListener('click', () => showNow(false));
$('player-close').addEventListener('click', stop);

function renderQueue() {
    $('clear-queue').hidden = remaining().length === 0;
    if ($('now').hidden) return;
    // Rows are known by their place, because a song can be in the queue twice.
    $('queue').replaceChildren(...queue.map((id, at) => {
        const item = findItem(id);
        if (!item) return null;
        const row = el('li', { data: { id: String(at) }, draggable: at > index ? 'true' : 'false', tabindex: '0', class: at < index ? 'past' : at === index && 'current', ondblclick: () => goTo(at) },
            art(item),
            el('div', { class: 'name' }, el('strong', { text: item.title }), el('span', { text: item.artist })),
            el('span', { class: 'time', text: item.duration ? formatTime(item.duration) : '' }),
            el('div', { class: 'buttons' },
                at !== index && iconButton('play', 'Play', () => goTo(at)),
                at !== index && iconButton('close', 'Remove from queue', () => removeAt(at))));
        row.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target === row) goTo(at); });
        return row;
    }).filter(Boolean));
    if (!$('queue').matches(':hover')) $('queue').querySelector('.current')?.scrollIntoView({ block: 'center' });
}

function removeAt(at) {
    const [id] = queue.splice(at, 1);
    if (original) original.splice(original.indexOf(id), 1);
    if (at < index) index -= 1;
    renderQueue();
    save();
}

sortable($('queue'), (id, before) => {
    const from = Number(id);
    const to = before === null ? queue.length : Number(before);
    const [moved] = queue.splice(from, 1);
    queue.splice(to > from ? to - 1 : to, 0, moved);
    renderQueue();
    save();
});
$('clear-queue').addEventListener('click', () => {
    queue = queue.slice(0, index + 1);
    if (original) original = [...queue];
    renderQueue();
    save();
});

// Songs may have been edited or removed. Also continues where the last session ended.
let restored = false;
on('library', () => {
    if (!restored) {
        restored = true;
        const item = findItem(queue[index]);
        if (item && !item.missing) load(item, saved.time ?? 0);
        else stop();
        return;
    }
    if (!entry) return;
    const item = findItem(entry.id);
    if (!item) {
        const place = index;
        queue = queue.filter((id) => findItem(id));
        index = Math.min(place, queue.length) - 1;
        if (!skip(1)) stop();
        return;
    }
    entry = item;
    renderEntry();
});

// --- Volume, shared with the videos and remembered for next time ---
let muted = false;
let volume = 1;

export function setVolume(next) {
    volume = Math.min(1, Math.max(0, next));
    $('movie').volume = volume;
    $('movie').muted = muted;
    const silent = muted || volume === 0;
    setLoudness(silent ? 0 : volume);
    const shown = silent ? 0 : Math.round(volume * 100);
    $('volume').value = shown;
    $('volume').style.setProperty('--at', `${shown}%`);
    setIcon($('volume-mute'), silent ? 'muted' : 'volume', silent ? 'Unmute' : 'Mute');
}
const saveVolume = () => attempt('settings', { volume });

export function changeVolume(step) {
    muted = false;
    setVolume(volume + step);
    saveVolume();
}
export function toggleMute() {
    // Unmuting at zero would do nothing, so that goes to half.
    const wasZero = !muted && volume === 0;
    muted = !muted && !wasZero;
    setVolume(wasZero ? 0.5 : volume);
    if (wasZero) saveVolume();
}
$('volume').addEventListener('input', () => {
    muted = false;
    setVolume($('volume').value / 100);
});
$('volume').addEventListener('change', saveVolume);
$('volume-mute').addEventListener('click', toggleMute);
let volumeSet = false;
let normalize = null;
on('settings', (settings) => {
    if (!volumeSet) setVolume(settings.volume);
    volumeSet = true;
    if (settings.normalize !== normalize) applyLevels();
    normalize = settings.normalize;
});

// For the keys and the system, which don't know what is playing.
const OWN = { toggle, next, previous, seekBy, showNow, changeVolume, toggleMute, shuffle: toggleShuffle, repeat: toggleRepeat, like: likeThis };
export const control = (name, value) => (other ?? OWN)[name](value);

// --- Videos ---
let movie = null;
let watched = 0;
function playVideo(item) {
    movie = item;
    watched = 0;
    sound.pause();
    other?.pause();
    $('movie').hidden = false;
    $('movie-error').hidden = true;
    $('movie').src = `/media/${item.id}`;
    $('theater').showModal();
    $('movie').play().catch(() => {});
}
$('movie').addEventListener('error', () => {
    if (!$('movie').hasAttribute('src')) return;
    $('movie').hidden = true;
    $('movie-error').hidden = false;
});
$('movie-convert').addEventListener('click', () => {
    $('theater').close();
    stageItems([movie]);
});
let seenAt = 0;
$('movie').addEventListener('timeupdate', () => {
    const { currentTime: now, duration } = $('movie');
    const step = now - seenAt;
    seenAt = now;
    if (!movie || step <= 0 || step > 2) return;
    const enough = Math.min(ENOUGH, duration / 2);
    if (watched < enough && watched + step >= enough) call('listened', { id: movie.id }).catch(() => {});
    watched += step;
});
$('theater').addEventListener('close', () => {
    // Lets go of the file, so that it can be moved or deleted.
    $('movie').removeAttribute('src');
    $('movie').load();
});

render();
