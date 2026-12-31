// Finding a video, and choosing how to save it.
import { call, findSaved, on, state, isWaiting } from './app.js';
import { setBackdrop } from './backdrop.js';
import {
    $, choosePicture, coverUrl, DRAG_TYPE, el, formatTime, image, languageName, parseTime, qualityName, smaller, toast, uploadPicture,
} from './dom.js';
import { showList } from './list.js';
import { openPresets } from './presets.js';
import { animate, onView, show } from './views.js';

const TAGS = ['title', 'artist', 'album', 'year', 'track', 'genre'];
const options = $('options').elements;

let searching = false;
let video = null;      // The video that is shown
let cover = null;      // The cover chosen for the song
let albumArtist = '';  // Comes with a match, isn't shown

const kindOf = () => options.kind.value;

// --- Finding ---
const isReady = () => state.state.setup.state === 'ready';

function updateFind() {
    $('find').disabled = !isReady() || searching;
    $('find').textContent = searching ? 'Finding…' : 'Find';
    $('link-form').classList.toggle('searching', searching);
}
on('state', updateFind);

export async function find(link) {
    show('get');
    // Several links can be on lines of their own, but the field only has one.
    if (link !== undefined) $('link').value = link.trim().replace(/\s+/g, ' ');
    if (searching || !$('link').value.trim()) return;
    if (!isReady()) {
        toast('Ripflow is still getting ready');
        return;
    }
    $('link-error').textContent = '';
    searching = true;
    updateFind();
    try {
        const info = await call('info', { url: $('link').value });
        if (info.live) throw new Error('This is a live stream. You can download it once it has ended.');
        animate(() => {
            document.body.classList.add('busy');
            $('stage').hidden = Boolean(info.list);
            $('list').hidden = !info.list;
            video = info.list ? null : info;
            if (info.list) showList(info.list);
            else showVideo();
        });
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

// Links can be pasted or dropped anywhere.
document.addEventListener('paste', (event) => {
    const field = event.target.closest?.('input, textarea');
    if ((field && field !== $('link')) || document.querySelector('dialog[open]')) return;
    const text = event.clipboardData.getData('text').trim();
    if (!text) return;
    event.preventDefault();
    find(text);
});

let dragDepth = 0;
const isLink = ({ dataTransfer }) => !dataTransfer.types.includes(DRAG_TYPE) && !dataTransfer.types.includes('Files');
const setDragging = (depth) => {
    dragDepth = Math.max(0, depth);
    document.body.classList.toggle('dropping', dragDepth > 0);
};
document.addEventListener('dragenter', (event) => { if (isLink(event)) setDragging(dragDepth + 1); });
document.addEventListener('dragleave', (event) => { if (isLink(event)) setDragging(dragDepth - 1); });
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => {
    event.preventDefault();
    setDragging(0);
    if (!isLink(event)) return;
    const text = (event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text'))
        .split('\n').filter((line) => !line.startsWith('#')).join('\n').trim();
    if (text) find(text);
});

on('clipboard', (text) => toast('YouTube link copied', 'Open', () => find(text)));
on('link', find);

// --- The video ---
export function refreshBackdrop() {
    if (video) setBackdrop(coverUrl(smaller(kindOf() === 'audio' ? cover : video.thumbnail)));
}

function updateArt() {
    $('stage').dataset.kind = kindOf();
    $('art').src = coverUrl(kindOf() === 'audio' ? cover : video.thumbnail);
    refreshBackdrop();
    renderSaved();
}
onView(({ view }) => { if (view === 'get') refreshBackdrop(); });

function renderSaved() {
    if (!video) return;
    const kind = kindOf();
    const part = options.cut.checked;
    const queued = state.jobs.find((job) => isWaiting(job) && job.videoId === video.id && job.kind === kind && !job.section);
    const saved = findSaved(video.id, kind);
    $('saved-note').hidden = part || (!saved && !queued);
    $('saved-note').textContent = queued ? 'This is in your downloads.'
        : saved ? `You already have this ${kind === 'video' ? 'video' : `as ${saved.file.split('.').pop().toUpperCase()}`} in your library.` : '';
    $('download').textContent = part ? 'Download this part' : saved ? 'Download again' : 'Download';
}
on('library', renderSaved);
on('jobs', renderSaved);

function setTags(tags) {
    for (const name of TAGS) options[name].value = tags[name] ?? '';
    albumArtist = tags.albumArtist ?? '';
    cover = tags.cover ?? video.thumbnail;
}

// Buttons for releases that may be the right one. Also used for editing.
export function matchButtons(songs, isSelected, onSelect) {
    const buttons = songs.map((song) => {
        const label = song.label ?? [song.album, song.year].filter(Boolean).join(', ');
        return el('button', {
            type: 'button',
            title: label,
            'aria-label': label,
            'aria-pressed': String(isSelected(song)),
            onclick() {
                for (const other of buttons) other.setAttribute('aria-pressed', String(other === this));
                onSelect(song);
            },
        }, image(coverUrl(smaller(song.cover))));
    });
    return buttons;
}

// Shows the songs that were found, followed by what YouTube itself says.
function showMatches(matches, selected) {
    $('matches-title').textContent = matches.length ? 'Matching releases' : 'No matching release found. You can fill in the fields yourself.';
    const youtube = { ...video.tags, cover: video.thumbnail, label: 'From YouTube' };
    const songs = matches.length ? [...matches.map((song) => ({ ...song, cover: song.cover ?? video.thumbnail, original: song })), youtube] : [];
    $('matches').replaceChildren(...matchButtons(songs, (song) => (selected ? song.original === selected : song === youtube), (song) => {
        setTags(song);
        updateArt();
    }));
    $('search-again').hidden = !state.settings.lookup;
    $('matches-title').hidden = !state.settings.lookup;
}

function showVideo() {
    const info = video;
    $('video-title').textContent = info.title;
    $('channel').textContent = info.channel;
    $('duration').textContent = info.duration ? formatTime(info.duration) : '';
    $('get-playlist').hidden = !info.playlist;
    options.kind.value = info.music ? 'audio' : 'video';
    options.audioFormat.value = state.settings.audioFormat;

    const best = info.matches[0]?.confident ? info.matches[0] : null;
    setTags(best ?? info.tags);
    showMatches(info.matches, best);

    const heights = info.heights.length ? info.heights : [null];
    $('qualities').replaceChildren(...heights.map((height, i) => el('label', {},
        el('input', { type: 'radio', name: 'height', value: i ? height : '', checked: !i }),
        el('span', { text: i ? qualityName(height) : `Best${height ? `, ${qualityName(height)}` : ''}` }))));

    const { subtitles } = info;
    $('subtitles').replaceChildren(el('option', { value: '', text: subtitles.length ? 'None' : 'This video has none' }),
        ...subtitles.map(({ language, automatic }) => el('option', { value: language, text: `${languageName(language)}${automatic ? ' (automatic)' : ''}` })));
    $('subtitles').disabled = !subtitles.length;
    $('srt').hidden = true;

    setUpTrim();
    updateArt();
}

for (const input of options.kind) input.addEventListener('change', () => animate(updateArt));
for (const input of options.audioFormat) input.addEventListener('change', () => call('settings', { audioFormat: input.value }).catch(() => {}));
$('subtitles').addEventListener('change', () => { $('srt').hidden = !$('subtitles').value; });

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
        const { matches } = await call('search', { title: options.title.value, artist: options.artist.value, duration: video.duration });
        if (video !== current) return;
        showMatches(matches, matches[0]);
        if (matches[0]) {
            setTags(matches[0]);
            updateArt();
        }
    } finally {
        $('search-again').disabled = false;
    }
});

$('get-playlist').addEventListener('click', () => find(`https://www.youtube.com/playlist?list=${video.playlist}`));

// --- Another cover ---
async function useCover(file) {
    if (!file) return;
    try {
        cover = await uploadPicture(file);
        for (const button of $('matches').children) button.setAttribute('aria-pressed', 'false');
        updateArt();
    } catch (error) {
        toast(error.message);
    }
}
$('change-cover').addEventListener('click', async () => useCover(await choosePicture()));
document.querySelector('.art-box').addEventListener('drop', (event) => {
    if (kindOf() === 'audio') useCover(event.dataTransfer.files[0]);
});

// --- Only a part ---
const from = $('trim-from');
const to = $('trim-to');

function setUpTrim() {
    options.cut.checked = false;
    options.cut.disabled = !video.duration;
    $('trim').hidden = true;
    const length = Math.floor(video.duration ?? 0);
    from.max = length;
    to.max = length;
    setTrim(0, length);
    $('chapters').hidden = !video.chapters.length;
    $('chapters').replaceChildren(el('option', { value: '', text: 'Choose a chapter' }), ...video.chapters.map((chapter, i) => el('option', { value: i, text: chapter.title })));
}

function setTrim(start, end) {
    const length = Number(from.max) || 1;
    from.value = start;
    to.value = end;
    options.from.value = formatTime(start);
    options.to.value = formatTime(end);
    $('trim-fill').style.left = `${(start / length) * 100}%`;
    $('trim-fill').style.right = `${100 - (end / length) * 100}%`;
}

options.cut.addEventListener('change', () => {
    $('trim').hidden = !options.cut.checked;
    renderSaved();
});
// The ends can't pass each other.
from.addEventListener('input', () => setTrim(Math.min(from.value, to.value - 1), Number(to.value)));
to.addEventListener('input', () => setTrim(Number(from.value), Math.max(to.value, Number(from.value) + 1)));
for (const field of [options.from, options.to]) {
    field.addEventListener('change', () => {
        const length = Number(from.max);
        const start = Math.min(parseTime(options.from.value) ?? Number(from.value), length - 1);
        const end = Math.min(parseTime(options.to.value) ?? Number(to.value), length);
        setTrim(Math.floor(start), Math.ceil(Math.max(end, start + 1)));
    });
}
$('chapters').addEventListener('change', () => {
    const chapter = video.chapters[$('chapters').value];
    if (chapter) setTrim(Math.floor(chapter.start), Math.floor(chapter.end));
});

// --- Presets and downloading ---
const readFormat = () => ({
    kind: kindOf(),
    height: kindOf() === 'video' ? Number(options.height.value) || null : null,
    audioFormat: options.audioFormat.value,
    subtitles: $('subtitles').value ? { language: $('subtitles').value, file: options.subtitleFile.checked } : null,
});

function applyPreset(preset) {
    options.kind.value = preset.kind;
    options.audioFormat.value = preset.audioFormat;
    // The best quality that isn't above the one from the preset.
    const choice = [...$('qualities').querySelectorAll('input')].find((input, i) => !preset.height || (video.heights[i] ?? 0) <= preset.height);
    if (choice) choice.checked = true;
    const language = preset.subtitles?.language ?? '';
    const found = [...$('subtitles').options].find((option) => option.value === language || (language && option.value.split('-')[0] === language.split('-')[0]));
    $('subtitles').value = found?.value ?? '';
    $('srt').hidden = !$('subtitles').value;
    options.subtitleFile.checked = Boolean(preset.subtitles?.file);
    animate(updateArt);
    if (language && !found) toast(`This video has no ${languageName(language)} subtitles`);
}
$('presets').addEventListener('click', () => openPresets($('presets'), { apply: applyPreset, read: readFormat }));

$('options').addEventListener('submit', async (event) => {
    event.preventDefault();
    const format = readFormat();
    const audio = format.kind === 'audio';
    const tags = audio ? { albumArtist, ...Object.fromEntries(TAGS.map((name) => [name, options[name].value])) } : { title: video.title, artist: video.channel };
    if (!tags.title.trim()) {
        options.title.focus();
        return;
    }
    const section = options.cut.checked ? { start: Number(from.value), end: Number(to.value) } : null;
    try {
        await call('download', {
            ...format, id: video.id, tags, section, cover: audio ? cover : video.thumbnail, duration: video.duration,
            again: Boolean(findSaved(video.id, format.kind)) || Boolean(section),
        });
        toast(`Downloading ${tags.title}`, 'Show', () => show('downloads'));
    } catch (error) {
        toast(error.message);
    }
});
