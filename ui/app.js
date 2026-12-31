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
    else document.startViewTransition(change).finished.catch(() => {});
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
function updateFind() {
    $('find').disabled = !ready || searching;
    $('find').textContent = searching ? 'Finding…' : 'Find';
    $('link-form').classList.toggle('searching', searching);
}

async function find(link) {
    if (link !== undefined) $('link').value = link;
    if (!ready || searching || !$('link').value.trim()) return;
    $('link-error').textContent = '';
    searching = true;
    updateFind();
    try {
        const info = await post('info', { url: $('link').value });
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
    const text = (dataTransfer.getData('text/uri-list') || dataTransfer.getData('text')).split('\n')[0].trim();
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
        });
    } catch (error) {
        $('link-error').textContent = error.message;
    }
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
    jobs.map(renderJob).forEach((row, i) => {
        if ($('jobs').children[i] !== row) $('jobs').insertBefore(row, $('jobs').children[i] ?? null);
    });
    $('queue').hidden = !jobs.length;

    const running = jobs.filter((job) => job.state === 'running');
    const average = running.reduce((sum, job) => sum + progressOf(job), 0) / running.length;
    document.title = running.length ? `${Math.floor(average * 100)}% Ripflow` : 'Ripflow';
}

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
    if (document.activeElement !== form.folder) form.folder.value = next.folder;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applySettings(settings));

$('open-settings').addEventListener('click', () => {
    $('settings-error').textContent = '';
    form.folder.value = settings.folder;
    $('settings').showModal();
});
for (const input of form.theme) input.addEventListener('change', () => quietly('settings', { theme: input.value }));
form.lookup.addEventListener('change', () => quietly('settings', { lookup: form.lookup.checked }));
$('settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
        if (form.folder.value !== settings.folder) await post('settings', { folder: form.folder.value });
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
function renderSetup({ state, message }) {
    const [title, text] = {
        working: ['Getting ready', 'The first start downloads yt-dlp, which takes a moment.'],
        ffmpeg: ['ffmpeg is missing', 'Install it with "winget install Gyan.FFmpeg", then restart Ripflow.'],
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

// --- Live updates ---
const events = new EventSource('/events');
const on = (topic, handler) => events.addEventListener(topic, ({ data }) => handler(JSON.parse(data)));
events.onopen = () => { $('offline').hidden = true; };
events.onerror = () => { $('offline').hidden = false; };
on('state', ({ version, setup, jobs }) => {
    $('version').textContent = `Ripflow ${version}`;
    renderSetup(setup);
    renderJobs(jobs);
});
on('settings', applySettings);
on('library', (items) => {
    library = items;
    renderLibrary();
});
