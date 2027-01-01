// Finding a video, and choosing how to save it.
import { call, findSaved, on, state, isWaiting } from './app.js';
import { setBackdrop } from './backdrop.js';
import {
    $, choosePicture, coverUrl, el, formatTime, icon, image, languageName, parseTime, picture, qualityName, smaller, thumbnail, toast, uploadPicture,
} from './dom.js';
import { showList } from './list.js';
import { openPodcast } from './podcasts.js';
import { openPresets } from './presets.js';
import { animate, onView, show } from './views.js';

const TAGS = ['title', 'artist', 'album', 'year', 'track', 'genre'];
const options = $('options').elements;

let searching = false;
let results = null;    // What was found for words, to go back to it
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

// Only one of these is shown below the field.
function showPart(name) {
    document.body.classList.add('busy');
    for (const id of ['stage', 'list', 'results']) $(id).hidden = id !== name;
    $('back-results').hidden = name === 'results' || !results;
}

export async function find(link, fromResults = false) {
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
        if (info.podcast) openPodcast(info.podcast);
        else {
            animate(() => {
                if (info.results) results = info;
                else if (!fromResults) results = null;
                showPart(info.results ? 'results' : info.list ? 'list' : 'stage');
                video = info.list || info.results ? null : info;
                if (info.list) showList(info.list);
                else if (info.results) showResults(info);
                else showVideo();
            });
        }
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

// --- Search results ---
const resultRow = (entry, onclick) => el('li', {}, el('button', { type: 'button', onclick },
    picture(entry.cover ?? (entry.url ? null : thumbnail(entry.id))),
    el('span', { class: 'name' }, el('strong', { text: entry.title }), el('span', { text: entry.channel })),
    el('span', { class: 'state', text: findSaved(entry.id, 'audio') || findSaved(entry.id, 'video') ? 'In your library' : '' }),
    el('span', { class: 'time', text: entry.duration ? formatTime(entry.duration) : '' })));
const linkOf = (entry) => entry.url ?? `https://www.youtube.com/watch?v=${entry.id}`;

function showResults({ results: found, text, note, site = 'youtube' }) {
    $('results-title').textContent = text;
    $('results-note').textContent = note ?? '';
    $('results-note').hidden = !note;
    document.querySelector(`[name="site"][value="${site}"]`).checked = true;
    $('result-items').replaceChildren(...found.map((entry) => resultRow(entry, () => find(linkOf(entry), true))));
    if (!found.length) $('result-items').append(el('li', { class: 'empty' }, icon('search'), el('p', { text: 'Nothing found' }), el('span', { text: 'Try other words, or the other site.' })));
}

for (const input of document.querySelectorAll('[name="site"]')) {
    input.addEventListener('change', async () => {
        const before = results;
        $('results').classList.add('loading');
        $('link-error').textContent = '';
        try {
            const { results: found } = await call('find', { text: before.text, site: input.value });
            if (results === before && input.checked) {
                results = { results: found, text: before.text, site: input.value };
                if (!$('results').hidden) showResults(results);
            }
        } catch (error) {
            $('link-error').textContent = error.message;
        }
        $('results').classList.remove('loading');
    });
}
$('back-results').addEventListener('click', () => animate(() => {
    $('link').value = results.text;
    $('link-error').textContent = '';
    video = null;
    showPart('results');
    showResults(results);
}));

// For songs from Spotify, when another video is the better one.
async function findRecordings() {
    const text = $('recordings-search').value.trim();
    if (!text) return;
    $('recordings-error').textContent = '';
    $('recording-items').classList.add('loading');
    try {
        const { results: found } = await call('find', { text, site: 'youtube' });
        $('recording-items').replaceChildren(...found.map((entry) => resultRow(entry, () => useRecording(entry))));
        if (!found.length) $('recordings-error').textContent = 'Nothing found.';
    } catch (error) {
        $('recordings-error').textContent = error.message;
    }
    $('recording-items').classList.remove('loading');
}
async function useRecording(entry) {
    const current = video;
    $('recording-items').classList.add('loading');
    try {
        const info = await call('info', { url: linkOf(entry) });
        if (info.live) throw new Error('This is a live stream.');
        if (video !== current) return;
        const { title, artist, album, year, track, genre } = Object.fromEntries(TAGS.map((name) => [name, options[name].value]));
        const tags = { title, artist, album, year, track, genre, albumArtist, cover };
        const kind = kindOf();
        // It gets an ID of its own, so that it's never mixed up with the other recording.
        video = { ...info, id: `${current.id.split('_')[0]}_${entry.id}`, url: linkOf(entry), provider: 'Spotify', music: true, thumbnail: current.thumbnail, tags: current.tags, matches: current.matches, recording: { title: info.title, channel: info.channel } };
        showVideo();
        setTags(tags);
        options.kind.value = kind;
        updateArt();
        $('recordings').close();
    } catch (error) {
        $('recordings-error').textContent = error.message;
    }
    $('recording-items').classList.remove('loading');
}
$('recordings-form').addEventListener('submit', (event) => {
    event.preventDefault();
    findRecordings();
});
$('other-recording').addEventListener('click', () => {
    $('recordings-search').value = `${options.artist.value} ${options.title.value}`.trim();
    $('recording-items').replaceChildren();
    $('recordings').showModal();
    findRecordings();
});

on('clipboard', ({ text, site }) => toast(`${site} link copied`, 'Open', () => find(text)));
on('link', find);

// --- The video ---
export function refreshBackdrop() {
    const src = video && (kindOf() === 'audio' ? cover : video.picture);
    if (video) setBackdrop(src ? coverUrl(smaller(src)) : null);
}

function updateArt() {
    $('stage').dataset.kind = kindOf();
    const src = kindOf() === 'audio' ? cover : video.picture;
    $('art').hidden = !src;
    if (src) $('art').src = coverUrl(src);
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
        }, song.cover ? image(coverUrl(smaller(song.cover))) : icon('library'));
    });
    return buttons;
}

// Shows the songs that were found, followed by what the site itself says.
function showMatches(matches, selected) {
    $('matches-title').textContent = matches.length ? 'Matching releases' : 'No matching release found. You can fill in the fields yourself.';
    const own = { ...video.tags, cover: video.thumbnail, label: `From ${video.provider}` };
    const songs = matches.length ? [...matches.map((song) => ({ ...song, cover: song.cover ?? video.thumbnail, original: song })), own] : [];
    $('matches').replaceChildren(...matchButtons(songs, (song) => (selected ? song.original === selected : song === own), (song) => {
        setTags(song);
        updateArt();
    }));
    $('search-again').hidden = !state.settings.lookup;
    $('matches-title').hidden = !state.settings.lookup;
}

function showVideo() {
    const info = video;
    const { recording } = info;
    // Without a picture there is nothing to choose.
    $('kinds').hidden = !info.video;
    $('source').hidden = info.provider === 'YouTube';
    $('source-text').textContent = recording ? `Details from Spotify. The sound is from YouTube: “${recording.title}” by ${recording.channel}.` : `From ${info.provider}`;
    $('other-recording').hidden = !recording;
    $('video-title').textContent = info.title;
    $('channel').textContent = info.channel;
    $('duration').textContent = info.duration ? formatTime(info.duration) : '';
    $('get-playlist').hidden = !info.playlist;
    options.kind.value = info.music || !info.video ? 'audio' : 'video';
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
    if (preset.kind === 'video' && !video.video) {
        toast('There is only sound, no video');
        return;
    }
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
            ...format, id: video.id, url: video.url, tags, section, cover: audio ? cover : video.picture, duration: video.duration,
            again: Boolean(findSaved(video.id, format.kind)) || Boolean(section),
        });
        toast(`Downloading ${tags.title}`, 'Show', () => show('downloads'));
    } catch (error) {
        toast(error.message);
    }
});
