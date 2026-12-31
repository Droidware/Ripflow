const $ = (id) => document.getElementById(id);
const options = $('options').elements;

let ready = false;
let searching = false;
let video = null;      // The video on the stage
let cover = null;      // The cover chosen for the song
let albumArtist = '';  // Comes with a match, isn't shown
let library = [];
let settings = null;
let playing = null;    // The library item in the player
let active = [];       // Downloads that are waiting or running

// --- Helpers ---
async function post(action, body = {}) {
    const res = await fetch(`/api/${action}`, { method: 'POST', body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
}

const quietly = (action, body) => post(action, body).catch(() => {});
const coverUrl = (src) => `/cover?src=${encodeURIComponent(src)}`;
const smaller = (src) => src.replace('/1000x1000bb.', '/200x200bb.').replace('/maxresdefault.', '/mqdefault.');

// Animates from the old to the new layout.
function animate(change) {
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) change();
    else {
        // A new animation skips the one before it, which is fine.
        const { ready: started, finished } = document.startViewTransition(change);
        started.catch(() => {});
        finished.catch(() => {});
    }
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
}

function iconButton(name, label, action) {
    const button = element('button', 'icon');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(icon(name));
    button.addEventListener('click', action);
    return button;
}

function image(src) {
    const img = element('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = src;
    return img;
}

function formatTime(seconds) {
    const total = Math.round(seconds);
    const parts = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
    if (!parts[0]) parts.shift();
    return parts.map((part, i) => (i ? String(part).padStart(2, '0') : part)).join(':');
}

function formatSize(bytes) {
    if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
    if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
    return `${Math.ceil(bytes / 1e3)} KB`;
}

const qualityName = (height) => ({ 2160: '4K', 4320: '8K' })[height] ?? `${height}p`;

// --- Views ---
function show(view) {
    for (const button of document.querySelectorAll('[data-view]')) {
        button.toggleAttribute('aria-current', button.dataset.view === view);
        if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    }
    $('view-get').hidden = view !== 'get';
    $('view-library').hidden = view !== 'library';
    scrollTo(0, 0);
}
for (const button of document.querySelectorAll('[data-view]')) {
    button.addEventListener('click', () => animate(() => show(button.dataset.view)));
}

// --- Finding a video ---
if (navigator.platform.startsWith('Mac')) $('paste-keys').textContent = '⌘V';

function updateFind() {
    $('find').disabled = !ready || searching;
    $('find').textContent = searching ? 'Finding…' : 'Find';
    $('link-form').classList.toggle('searching', searching);
}

async function find(link) {
    // Several links can be on lines of their own, but the field only has one.
    if (link !== undefined) $('link').value = link.trim().replace(/\s+/g, ' ');
    if (!ready || searching || !$('link').value.trim()) return;
    $('link-error').textContent = '';
    searching = true;
    updateFind();
    try {
        const info = await post('info', { url: $('link').value });
        if (info.list) {
            animate(() => showList(info.list));
            searching = false;
            updateFind();
            return;
        }
        if (info.live) throw new Error('This is a live stream. You can download it once it has ended.');
        animate(() => showVideo(info));
    } catch (error) {
        $('link-error').textContent = error.message;
    }
    searching = false;
    updateFind();
}

$('link-form').addEventListener('submit', (event) => {
    event.preventDefault();
    find();
});

// Links can be pasted or dropped anywhere in the window.
document.addEventListener('paste', (event) => {
    const field = event.target.closest?.('input, textarea');
    if (field && field !== $('link')) return;
    const text = event.clipboardData.getData('text').trim();
    if (!text) return;
    event.preventDefault();
    show('get');
    find(text);
});

let dragDepth = 0;
const setDragging = (depth) => {
    dragDepth = Math.max(0, depth);
    document.body.classList.toggle('dropping', dragDepth > 0);
};
document.addEventListener('dragenter', () => setDragging(dragDepth + 1));
document.addEventListener('dragleave', () => setDragging(dragDepth - 1));
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => {
    event.preventDefault();
    setDragging(0);
    const { dataTransfer } = event;
    const text = (dataTransfer.getData('text/uri-list') || dataTransfer.getData('text'))
        .split('\n').filter((line) => !line.startsWith('#')).join('\n').trim();
    if (!text) return;
    show('get');
    find(text);
});

// --- Stage ---
function setBackdrop(src) {
    const current = $('backdrop').lastElementChild;
    if (current?.dataset.src === src) return;
    const next = image(coverUrl(src));
    next.loading = 'eager';
    next.dataset.src = src;
    next.addEventListener('load', () => {
        for (const old of [...$('backdrop').children].filter((child) => child !== next)) {
            old.classList.add('out');
            setTimeout(() => old.remove(), 1300);
        }
    });
    $('backdrop').append(next);
}

function updateArt() {
    const audio = options.kind.value === 'audio';
    const src = audio ? cover : video.thumbnail;
    $('stage').dataset.kind = options.kind.value;
    $('art').src = coverUrl(src);
    setBackdrop(smaller(src));
    renderSaved();
}

// Whether this was downloaded before, and the file is still there.
const findSaved = (id, kind) => library.find((item) => item.videoId === id && item.kind === kind && !item.missing);
const formatOf = (item) => (item.kind === 'video' ? 'a video' : item.file.split('.').pop().toUpperCase());

function renderSaved() {
    if (!video) return;
    const saved = findSaved(video.id, options.kind.value);
    $('saved-note').hidden = !saved;
    $('saved-note').textContent = saved ? `You already have this as ${formatOf(saved)} in your library.` : '';
    $('download').textContent = saved ? 'Download again' : 'Download';
}

function setTags(tags) {
    for (const name of ['title', 'artist', 'album', 'year', 'track', 'genre']) options[name].value = tags[name] ?? '';
    albumArtist = tags.albumArtist ?? '';
    cover = tags.cover ?? video.thumbnail;
}

// Shows the songs that were found, followed by what YouTube itself says.
function showMatches(matches, selected) {
    $('matches-title').textContent = matches.length
        ? 'Matching releases. Pick the right one, or edit any field above.'
        : 'No matching release found. You can fill in the fields yourself.';
    const choices = matches.length ? [...matches, { ...video.tags, cover: video.thumbnail, youtube: true }] : [];
    $('matches').replaceChildren(...choices.map((song) => {
        const button = element('button');
        const label = song.youtube ? 'From YouTube' : [song.album, song.year].filter(Boolean).join(', ');
        button.type = 'button';
        button.title = label;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-pressed', song === selected || (!selected && Boolean(song.youtube)));
        button.append(image(coverUrl(smaller(song.cover ?? video.thumbnail))));
        button.addEventListener('click', () => {
            for (const other of $('matches').children) other.setAttribute('aria-pressed', other === button);
            setTags(song);
            updateArt();
        });
        return button;
    }));
    $('search-again').hidden = !settings.lookup;
    $('matches-title').hidden = !settings.lookup;
}

function showVideo(info) {
    video = info;
    document.body.classList.add('busy');
    $('stage').hidden = false;
    $('list').hidden = true;
    $('get-playlist').hidden = !info.playlist;
    $('video-title').textContent = info.title;
    $('channel').textContent = info.channel;
    $('duration').textContent = info.duration ? formatTime(info.duration) : '';
    options.kind.value = info.music ? 'audio' : 'video';

    const best = info.matches[0]?.confident ? info.matches[0] : null;
    setTags(best ?? info.tags);
    showMatches(info.matches, best);

    const heights = info.heights.length ? info.heights : [null];
    $('qualities').replaceChildren(...heights.map((height, i) => {
        const label = element('label');
        const input = element('input');
        input.type = 'radio';
        input.name = 'height';
        input.value = i ? height : '';
        input.checked = !i;
        label.append(input, element('span', '', i ? qualityName(height) : `Best${height ? `, ${qualityName(height)}` : ''}`));
        return label;
    }));
    updateArt();
}

for (const input of options.kind) input.addEventListener('change', () => animate(updateArt));
for (const input of options.audioFormat) {
    input.addEventListener('change', () => quietly('settings', { audioFormat: input.value }));
}

// The title wraps, but it's still one line of text.
options.title.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    $('options').requestSubmit();
});

$('search-again').addEventListener('click', async () => {
    const current = video;
    $('search-again').disabled = true;
    try {
        const { matches } = await post('search', {
            title: options.title.value, artist: options.artist.value, duration: video.duration,
        });
        if (video !== current) return;
        showMatches(matches, matches[0]);
        if (matches[0]) {
            setTags(matches[0]);
            updateArt();
        }
    } catch { /* Ripflow has stopped, which is shown already */ } finally {
        $('search-again').disabled = false;
    }
});

$('options').addEventListener('submit', async (event) => {
    event.preventDefault();
    const audio = options.kind.value === 'audio';
    const tags = audio ? { albumArtist } : { title: video.title, artist: video.channel };
    if (audio) for (const name of ['title', 'artist', 'album', 'year', 'track', 'genre']) tags[name] = options[name].value.replace(/\s+/g, ' ').trim();
    if (!tags.title) {
        options.title.focus();
        return;
    }
    const height = Number(options.height?.value) || null;
    try {
        await post('download', {
            id: video.id, kind: options.kind.value, height: audio ? null : height,
            audioFormat: options.audioFormat.value, tags, cover: audio ? cover : video.thumbnail, duration: video.duration,
            again: Boolean(findSaved(video.id, options.kind.value)),
        });
        $('link-error').textContent = '';
    } catch (error) {
        $('link-error').textContent = error.message;
    }
});

$('get-playlist').addEventListener('click', () => {
    scrollTo(0, 0);
    find(`https://www.youtube.com/playlist?list=${video.playlist}`);
});

// --- Playlists and several links ---
const listOptions = $('list').elements;
let entries = [];

function renderEntry(entry) {
    const row = element('li');
    const label = element('label', 'check');
    const box = element('input');
    box.type = 'checkbox';
    box.value = entry.id;
    const name = element('div', 'name');
    name.append(element('strong', '', entry.title), element('span', '', entry.channel));
    label.append(box, image(`/cover?src=${encodeURIComponent(`https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`)}`), name,
        element('span', 'state'), element('span', 'time', entry.duration ? formatTime(entry.duration) : ''));
    row.append(label);
    return row;
}

const boxes = () => [...$('entries').querySelectorAll('input')];

function updateCount() {
    const all = boxes();
    const count = all.filter((box) => box.checked).length;
    $('list-all').checked = count > 0 && count === all.length;
    $('list-all').indeterminate = count > 0 && count < all.length;
    $('list-count').textContent = `${count} of ${all.length} selected`;
    $('list-download').disabled = !count;
    $('list-download').textContent = count ? `Download ${count}` : 'Download';
}

// Marks what is there already. With select, everything else gets selected.
function renderListState(select) {
    if ($('list').hidden) return;
    const kind = listOptions.kind.value;
    $('list').dataset.kind = kind;
    for (const box of boxes()) {
        const queued = active.some((job) => job.videoId === box.value && job.kind === kind);
        const saved = Boolean(findSaved(box.value, kind));
        const row = box.closest('li');
        row.querySelector('.state').textContent = queued ? 'In the queue' : saved ? 'In your library' : '';
        if (select) box.checked = !queued && !saved;
    }
    updateCount();
}

function showList({ title, entries: found, more }) {
    entries = found;
    video = null;
    document.body.classList.add('busy');
    $('stage').hidden = true;
    $('list').hidden = false;
    $('list-title').textContent = title;
    $('list-note').hidden = !more;
    $('list-note').textContent = `This is a long list. Only the first ${found.length} are shown.`;
    $('entries').replaceChildren(...found.map(renderEntry));
    listOptions.audioFormat.value = settings.audioFormat;
    setBackdrop(`https://i.ytimg.com/vi/${found[0].id}/mqdefault.jpg`);
    renderListState(true);
}

$('entries').addEventListener('change', updateCount);
$('list-all').addEventListener('change', () => {
    for (const box of boxes()) box.checked = $('list-all').checked;
    updateCount();
});
for (const input of listOptions.kind) input.addEventListener('change', () => renderListState(true));

$('list').addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = new Set(boxes().filter((box) => box.checked).map((box) => box.value));
    const kind = listOptions.kind.value;
    $('list-download').disabled = true;
    try {
        await post('batch', {
            items: entries.filter((entry) => chosen.has(entry.id)), kind,
            height: kind === 'video' ? Number(listOptions.height.value) || null : null,
            audioFormat: listOptions.audioFormat.value,
        });
        $('link-error').textContent = '';
        for (const box of boxes()) box.checked = false;
        animate(() => { $('list').hidden = true; });
    } catch (error) {
        $('link-error').textContent = error.message;
    }
    updateCount();
});

// --- Queue ---
const rows = new Map();

// The picture and the sound of a video are two downloads. The picture is by far the larger one.
function progressOf({ kind, state, progress }) {
    if (state === 'done') return 1;
    if (!progress) return 0;
    const part = progress.downloaded && progress.total ? progress.downloaded / progress.total : 0;
    if (progress.stage === 'processing' || progress.stage === 'tagging') return 0.99;
    if (kind === 'audio') return part * 0.95;
    return progress.stage === 'video' ? part * 0.9 : 0.9 + part * 0.08;
}

function describe({ state, error, kind, height, audioFormat, tags, progress }) {
    const format = kind === 'audio' ? audioFormat.toUpperCase() : height ? qualityName(height) : 'Best quality';
    if (state === 'failed') return error;
    if (state === 'queued') return `${format} · Waiting`;
    if (state === 'cancelled') return `${format} · Cancelled`;
    if (state === 'done') return [tags.artist, tags.album, format].filter(Boolean).join(' · ');
    if (!progress) return `${format} · Starting`;
    if (progress.stage === 'lookup') return `${format} · Finding the details`;
    if (progress.stage === 'processing') return `${format} · Converting`;
    if (progress.stage === 'tagging') return `${format} · Adding cover and details`;
    const parts = [format];
    if (progress.downloaded && progress.total) parts.push(`${formatSize(progress.downloaded)} of ${formatSize(progress.total)}`);
    if (progress.speed) parts.push(`${formatSize(progress.speed)}/s`);
    if (progress.eta) parts.push(`${formatTime(progress.eta)} left`);
    return parts.join(' · ');
}

function jobButtons({ id, state }) {
    const cancel = iconButton('close', 'Cancel', () => quietly('cancel', { id }));
    const remove = iconButton('close', 'Remove from list', () => quietly('remove', { id }));
    if (state === 'queued' || state === 'running') return [cancel];
    if (state === 'done') {
        return [
            iconButton('play', 'Play', () => play(library.find((item) => item.id === id))),
            iconButton('folder', 'Show in folder', () => quietly('open', { id })),
            remove,
        ];
    }
    return [iconButton('retry', 'Try again', () => quietly('retry', { id })), remove];
}

function renderJob(job) {
    let row = rows.get(job.id);
    if (!row) {
        row = element('li');
        const name = element('div', 'name');
        name.append(element('strong', '', job.tags.title), element('span'));
        row.append(element('div', 'fill'), image(coverUrl(smaller(job.cover))), name, element('span', 'percent'), element('div', 'buttons'));
        rows.set(job.id, row);
    }
    const progress = progressOf(job);
    row.querySelector('.name strong').textContent = job.tags.title;
    row.querySelector('.name span').textContent = describe(job);
    row.querySelector('.fill').style.transform = `scaleX(${job.state === 'running' ? progress : 0})`;
    row.querySelector('.percent').textContent = { running: `${Math.floor(progress * 100)}%`, done: 'Saved' }[job.state] ?? '';

    // Only rebuilt when the state changes, so that buttons keep their focus.
    if (row.dataset.state !== job.state) {
        row.dataset.state = job.state;
        row.querySelector('.buttons').replaceChildren(...jobButtons(job));
    }
    return row;
}

function renderJobs(jobs) {
    const ids = new Set(jobs.map((job) => job.id));
    for (const [id, row] of rows) {
        if (ids.has(id)) continue;
        row.remove();
        rows.delete(id);
    }
    // What is running comes first, then what is next, then what has finished.
    const running = jobs.filter((job) => job.state === 'running');
    const waiting = jobs.filter((job) => job.state === 'queued').reverse();
    const finished = jobs.filter((job) => !['running', 'queued'].includes(job.state));
    [...running, ...waiting, ...finished].map(renderJob).forEach((row, i) => {
        if ($('jobs').children[i] !== row) $('jobs').insertBefore(row, $('jobs').children[i] ?? null);
    });
    active = [...running, ...waiting];
    $('queue').hidden = !jobs.length;
    $('queue-count').textContent = active.length ? `${active.length} left` : 'Finished';
    $('cancel-all').hidden = active.length < 2;
    $('clear-done').hidden = !finished.length;
    renderListState();

    const average = running.reduce((sum, job) => sum + progressOf(job), 0) / running.length;
    document.title = running.length ? `${Math.floor(average * 100)}% Ripflow` : 'Ripflow';
}

$('cancel-all').addEventListener('click', () => quietly('cancelAll'));
$('clear-done').addEventListener('click', () => quietly('clear'));

// --- Library ---
function renderItem(item) {
    const row = element('li', item.missing ? 'missing' : '');
    row.dataset.id = item.id;
    const box = element('div', 'cover');
    box.append(icon('note'));
    if (item.hasCover) box.append(image(`/art/${item.id}`));
    if (!item.missing) {
        const button = element('button', 'play');
        button.type = 'button';
        button.setAttribute('aria-label', `Play ${item.title}`);
        button.append(icon('play'));
        button.addEventListener('click', () => play(item));
        box.append(button);
    }
    const format = item.kind === 'video' ? 'Video' : item.file.split('.').pop().toUpperCase();
    box.append(element('span', 'kind', item.duration ? `${format} ${formatTime(item.duration)}` : format));

    const name = element('div', 'name');
    name.title = [item.title, item.artist, item.album].filter(Boolean).join('\n');
    name.append(element('strong', '', item.title), element('span', '', item.missing ? 'File was moved or deleted' : item.artist));
    const buttons = element('div', 'buttons');
    if (!item.missing) buttons.append(iconButton('folder', 'Show in folder', () => quietly('open', { id: item.id })));
    buttons.append(iconButton('close', 'Remove from library (keeps the file)', () => quietly('forget', { id: item.id })));
    box.append(buttons);
    row.append(box, name);
    return row;
}

function renderLibrary() {
    const words = $('filter').value.toLowerCase().split(/\s+/).filter(Boolean);
    const kind = document.querySelector('[name="show"]:checked').value;
    const found = library.filter((item) => {
        const text = `${item.title} ${item.artist} ${item.album}`.toLowerCase();
        return (kind === 'all' || item.kind === kind) && words.every((word) => text.includes(word));
    });
    $('items').replaceChildren(...found.map(renderItem));
    $('library-count').textContent = library.length || '';
    $('library-empty').hidden = found.length > 0;
    $('library-empty').textContent = library.length ? 'Nothing matches your search.' : 'Songs and videos you download show up here.';
    renderPlayer();
}
$('filter').addEventListener('input', renderLibrary);
for (const input of document.querySelectorAll('[name="show"]')) input.addEventListener('change', renderLibrary);
$('open-folder').addEventListener('click', () => quietly('open'));

// --- Player ---
const audio = $('audio');

function play(item) {
    if (!item) return;
    if (item.kind === 'video') {
        audio.pause();
        $('movie').hidden = false;
        $('movie-error').hidden = true;
        $('movie').src = `/media/${item.id}`;
        $('theater').showModal();
        $('movie').play().catch(() => {});
        return;
    }
    if (playing?.id === item.id) {
        toggle();
        return;
    }
    playing = item;
    $('player').hidden = false;
    $('player-title').textContent = item.title;
    $('player-artist').textContent = item.artist;
    $('player-art').hidden = !item.hasCover;
    if (item.hasCover) $('player-art').src = `/art/${item.id}`;
    audio.src = `/media/${item.id}`;
    audio.play().catch(() => {});
}

function toggle() {
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
}

function renderPlayer() {
    const state = audio.paused ? 'play' : 'pause';
    $('player-toggle').querySelector('use').setAttribute('href', `#i-${state}`);
    $('player-toggle').setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
    for (const row of $('items').children) {
        const current = row.dataset.id === playing?.id && !audio.paused;
        row.classList.toggle('playing', current);
        row.querySelector('.play use')?.setAttribute('href', current ? '#i-pause' : '#i-play');
    }
}
audio.addEventListener('play', renderPlayer);
audio.addEventListener('pause', renderPlayer);
audio.addEventListener('timeupdate', () => {
    const at = audio.duration ? audio.currentTime / audio.duration : 0;
    $('player-now').textContent = formatTime(Math.floor(audio.currentTime));
    $('player-total').textContent = audio.duration ? formatTime(audio.duration) : '';
    $('player-seek').value = at * 1000;
    $('player-seek').style.setProperty('--at', `${at * 100}%`);
});
$('player-seek').addEventListener('input', () => {
    if (audio.duration) audio.currentTime = ($('player-seek').value / 1000) * audio.duration;
});
// Volume, shared with the video player and remembered for next time.
let muted = false;

function setVolume(volume) {
    for (const media of [audio, $('movie')]) {
        media.volume = volume;
        media.muted = muted;
    }
    const silent = muted || volume === 0;
    const shown = silent ? 0 : Math.round(volume * 100);
    $('volume').value = shown;
    $('volume').style.setProperty('--at', `${shown}%`);
    $('volume-mute').querySelector('use').setAttribute('href', silent ? '#i-muted' : '#i-volume');
    $('volume-mute').title = silent ? 'Unmute' : 'Mute';
    $('volume-mute').setAttribute('aria-label', $('volume-mute').title);
}
$('volume').addEventListener('input', () => {
    muted = false;
    setVolume($('volume').value / 100);
});
$('volume').addEventListener('change', () => quietly('settings', { volume: audio.volume }));
$('volume-mute').addEventListener('click', () => {
    // Unmuting at zero would do nothing, so that goes to half.
    const wasZero = !muted && audio.volume === 0;
    muted = !muted && !wasZero;
    setVolume(wasZero ? 0.5 : audio.volume);
    if (wasZero) quietly('settings', { volume: audio.volume });
});

$('player-toggle').addEventListener('click', toggle);
$('player-close').addEventListener('click', () => {
    audio.pause();
    audio.removeAttribute('src');
    playing = null;
    $('player').hidden = true;
});
$('movie').addEventListener('error', () => {
    if (!$('movie').hasAttribute('src')) return;
    $('movie').hidden = true;
    $('movie-error').hidden = false;
});
$('theater').addEventListener('close', () => {
    // Lets go of the file, so that it can be moved or deleted.
    $('movie').removeAttribute('src');
    $('movie').load();
});

// --- Settings ---
const form = $('settings-form').elements;
const TEXTS = ['folder', 'audioName', 'videoName'];

function applySettings(next) {
    if (!settings) setVolume(next.volume);
    settings = next;
    if (next.theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next.theme;
    // Colors the title bar of the window.
    document.querySelector('[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
    options.audioFormat.value = next.audioFormat;
    $('open-folder').title = next.folder;
    form.theme.value = next.theme;
    form.lookup.checked = next.lookup;
    for (const name of ['notify', 'tray', 'updates']) form[name].checked = next[name];
    for (const name of TEXTS) if (document.activeElement !== form[name]) form[name].value = next[name];
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applySettings(settings));

$('open-settings').addEventListener('click', () => {
    $('settings-error').textContent = '';
    for (const name of TEXTS) form[name].value = settings[name];
    $('settings').showModal();
});
for (const input of form.theme) input.addEventListener('change', () => quietly('settings', { theme: input.value }));
for (const name of ['lookup', 'notify', 'tray', 'updates']) {
    form[name].addEventListener('change', () => quietly('settings', { [name]: form[name].checked }));
}
$('settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
        const changes = Object.fromEntries(TEXTS.filter((name) => form[name].value !== settings[name]).map((name) => [name, form[name].value]));
        if (Object.keys(changes).length) await post('settings', changes);
        $('settings').close();
    } catch (error) {
        $('settings-error').textContent = error.message;
    }
});

// Clicking next to a dialog closes it.
for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (event) => {
        if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
    });
}

// --- Setup ---
function renderSetup({ state, message, progress }) {
    const { name, downloaded, total } = progress ?? {};
    const [title, text] = {
        working: ['Getting ready', progress
            ? `Downloading ${name}, ${formatSize(downloaded)}${total ? ` of ${formatSize(total)}` : ''}`
            : 'The first start downloads what Ripflow needs, which takes a moment.'],
        error: ['Setup did not finish', message],
        ready: ['', ''],
    }[state];
    $('setup').hidden = state === 'ready';
    $('setup-title').textContent = title;
    $('setup-text').textContent = text;
    $('setup-retry').hidden = state !== 'error';
    ready = state === 'ready';
    updateFind();
}
$('setup-retry').addEventListener('click', () => quietly('setup'));

// --- Updates ---
let current = null; // The version this page came with
let restarting = false;

function renderUpdate(update) {
    $('update').hidden = !update;
    $('update-title').textContent = `Ripflow ${update} is ready`;
    $('update-text').textContent = active.length ? 'Restart once your downloads have finished.' : 'It will be used from the next start.';
    $('update-restart').disabled = active.length > 0 || restarting;
}
$('update-restart').addEventListener('click', async () => {
    restarting = true;
    $('update-restart').disabled = true;
    try {
        await post('restart');
        $('update-text').textContent = 'Restarting…';
    } catch {
        restarting = false;
    }
});

// Notifications are only shown while the window isn't used.
const sendFocus = () => quietly('focus', { focused: document.hasFocus() });
addEventListener('focus', sendFocus);
addEventListener('blur', sendFocus);

// --- Live updates ---
const events = new EventSource('/events');
const on = (topic, handler) => events.addEventListener(topic, ({ data }) => handler(JSON.parse(data)));
events.onopen = () => {
    $('offline').hidden = true;
    sendFocus();
};
events.onerror = () => {
    if (!restarting) $('offline').hidden = false;
    // In case the new version doesn't start
    else setTimeout(() => { $('offline').hidden = events.readyState === EventSource.OPEN; }, 20_000);
};
on('quit', () => close());
on('state', ({ version, setup, update, tray, notify, updates, jobs }) => {
    current ??= version;
    if (version !== current) {
        location.reload();
        return;
    }
    for (const row of document.querySelectorAll('[data-needs]')) row.hidden = !{ tray, notify, updates }[row.dataset.needs];
    $('version').textContent = `Ripflow ${version}`;
    renderSetup(setup);
    renderJobs(jobs);
    renderUpdate(update);
});
on('settings', applySettings);
on('library', (items) => {
    library = items;
    renderLibrary();
    renderSaved();
    renderListState();
});
