// Plays songs in a queue, and shows them at the bottom and in the large view. Videos get a window of their own.
import { call, emit, findItem, on, remember, state } from './app.js';
import { setBackdrop } from './backdrop.js';
import { stageItems } from './convert.js';
import { $, art, artUrl, attempt, el, formatTime, iconButton, setIcon, sortable, toast } from './dom.js';
import { refreshBackdrop } from './get.js';
import { current as place, onView } from './views.js';

const audio = $('audio');
const saved = remember('player') ?? {};

let queue = saved.queue ?? [];     // IDs from the library. The same song may be in it twice.
let index = saved.index ?? -1;
let original = saved.original ?? null; // The order before shuffling
let repeat = saved.repeat ?? 'off';
let entry = null;                  // The item that is loaded
let resumeAt = saved.time ?? 0;

// Podcasts and long mixes continue where they were stopped, also after something else was played.
const LONG = 20 * 60;
const positions = remember('positions') ?? {};
function savePosition() {
    if (!entry || !audio.duration || !(entry.podcast || audio.duration > LONG)) return;
    const time = Math.floor(audio.currentTime);
    delete positions[entry.id];
    // At the very beginning or end there is nothing to continue.
    if (time > 30 && time < audio.duration - 30) positions[entry.id] = time;
    for (const id of Object.keys(positions).slice(0, -200)) delete positions[id];
    remember('positions', positions);
}

const remaining = () => queue.slice(index + 1);
export const nowPlaying = () => entry;
export const isPlaying = (id) => entry?.id === id && !audio.paused;

function save() {
    remember('player', { queue, index, original, repeat, time: Math.floor(audio.currentTime || resumeAt) });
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
function load(item, start = true) {
    savePosition();
    entry = item;
    audio.src = `/media/${item.id}`;
    if (start) {
        resumeAt = positions[item.id] ?? 0;
        audio.play().catch(() => {});
    }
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
    load(item);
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

export function playAll(items, first = null, shuffle = original !== null) {
    if (!items.length) return;
    const ids = items.map((item) => item.id);
    original = shuffle ? ids : null;
    const start = first?.id ?? (shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]);
    queue = shuffle ? [start, ...shuffled(ids.filter((id) => id !== start))] : ids;
    index = queue.indexOf(start);
    load(findItem(start));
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
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
}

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
    if (audio.currentTime > 4 || !skip(-1)) audio.currentTime = 0;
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
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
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
    if (entry?.id !== id) return () => {};
    const { currentTime, paused } = audio;
    audio.removeAttribute('src');
    audio.load();
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    return () => {
        const item = findItem(id);
        if (!item || entry?.id !== id) return;
        resumeAt = currentTime;
        load(item, false);
        if (!paused) audio.play().catch(() => {});
    };
}

// The same for several files, of which one may be playing.
export const releaseAny = async (ids) => (entry && ids.includes(entry.id) ? release(entry.id) : () => {});

audio.addEventListener('loadedmetadata', () => {
    if (resumeAt) audio.currentTime = resumeAt;
    resumeAt = 0;
});
audio.addEventListener('ended', () => {
    if (repeat === 'one') audio.play().catch(() => {});
    else next();
});
audio.addEventListener('error', () => {
    if (!audio.hasAttribute('src')) return;
    const item = entry;
    toast(`${item?.title ?? 'This song'} can't be played here`, 'Convert it', () => stageItems([item]));
});
setInterval(() => {
    if (audio.paused) return;
    save();
    savePosition();
}, 5000);
audio.addEventListener('pause', savePosition);

const { mediaSession } = navigator;
mediaSession.setActionHandler('play', toggle);
mediaSession.setActionHandler('pause', toggle);
mediaSession.setActionHandler('nexttrack', next);
mediaSession.setActionHandler('previoustrack', previous);

// --- Showing it ---
const ACTIONS = { shuffle: toggleShuffle, previous, toggle, next, repeat: toggleRepeat };
for (const button of document.querySelectorAll('[data-do]')) button.addEventListener('click', ACTIONS[button.dataset.do]);
const each = (name, change) => { for (const button of document.querySelectorAll(`[data-do="${name}"]`)) change(button); };

each('previous', (button) => setIcon(button, 'previous', 'Previous'));
each('next', (button) => setIcon(button, 'next', 'Next'));

function render() {
    each('toggle', (button) => setIcon(button, audio.paused ? 'play' : 'pause', audio.paused ? 'Play' : 'Pause'));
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
audio.addEventListener('play', render);
audio.addEventListener('pause', render);

function renderEntry() {
    $('player').hidden = !entry;
    call('playing', { title: entry?.title }).catch(() => {});
    if (entry) {
        for (const view of ['player', 'now']) {
            $(`${view}-title`).textContent = entry.title;
            $(`${view}-artist`).textContent = [entry.artist, view === 'now' && entry.album].filter(Boolean).join(' · ');
            $(`${view}-art`).hidden = !entry.hasCover;
            if (entry.hasCover) $(`${view}-art`).src = artUrl(entry);
        }
        if (!audio.duration) showTime(resumeAt, entry.duration ?? 0);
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
    setBackdrop(entry?.hasCover ? artUrl(entry) : null);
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
audio.addEventListener('timeupdate', () => { if (audio.duration) showTime(audio.currentTime, audio.duration); });
for (const node of document.querySelectorAll('[data-seek]')) {
    node.addEventListener('input', () => { if (audio.duration) audio.currentTime = (node.value / 1000) * audio.duration; });
}
export const seekBy = (seconds) => { if (audio.duration) audio.currentTime = Math.min(audio.duration - 0.1, Math.max(0, audio.currentTime + seconds)); };

// --- Large view and queue ---
export function showNow(open = $('now').hidden) {
    if (open && !entry) return;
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
        if (item && !item.missing) load(item, false);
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

export function setVolume(volume) {
    for (const media of [audio, $('movie')]) {
        media.volume = Math.min(1, Math.max(0, volume));
        media.muted = muted;
    }
    const silent = muted || audio.volume === 0;
    const shown = silent ? 0 : Math.round(audio.volume * 100);
    $('volume').value = shown;
    $('volume').style.setProperty('--at', `${shown}%`);
    setIcon($('volume-mute'), silent ? 'muted' : 'volume', silent ? 'Unmute' : 'Mute');
}
const saveVolume = () => attempt('settings', { volume: audio.volume });

export function changeVolume(step) {
    muted = false;
    setVolume(audio.volume + step);
    saveVolume();
}
export function toggleMute() {
    // Unmuting at zero would do nothing, so that goes to half.
    const wasZero = !muted && audio.volume === 0;
    muted = !muted && !wasZero;
    setVolume(wasZero ? 0.5 : audio.volume);
    if (wasZero) saveVolume();
}
$('volume').addEventListener('input', () => {
    muted = false;
    setVolume($('volume').value / 100);
});
$('volume').addEventListener('change', saveVolume);
$('volume-mute').addEventListener('click', toggleMute);
let volumeSet = false;
on('settings', ({ volume }) => {
    if (!volumeSet) setVolume(volume);
    volumeSet = true;
});

// --- Videos ---
let movie = null;
function playVideo(item) {
    movie = item;
    audio.pause();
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
$('theater').addEventListener('close', () => {
    // Lets go of the file, so that it can be moved or deleted.
    $('movie').removeAttribute('src');
    $('movie').load();
});

render();
