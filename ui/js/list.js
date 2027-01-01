// Choosing from a playlist or several links.
import { call, findSaved, isWaiting, on, state } from './app.js';
import { setBackdrop } from './backdrop.js';
import { $, coverUrl, el, formatTime, languageName, picture, plural, thumbnail, toast } from './dom.js';
import { openPresets } from './presets.js';
import { show } from './views.js';

const LANGUAGES = ['en', 'es', 'de', 'fr', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'uk', 'ar', 'hi', 'id', 'ja', 'ko', 'zh-Hans'];
const options = $('list').elements;
let entries = [];
let title = '';

options.subtitles.replaceChildren(el('option', { value: '', text: 'No subtitles' }),
    ...LANGUAGES.map((language) => el('option', { value: language, text: `${languageName(language)} subtitles` })));

const pictureOf = (entry) => entry.cover ?? (entry.url || entry.song ? null : thumbnail(entry.id));
const boxes = () => [...$('entries').querySelectorAll('input')];

const renderEntry = (entry) => el('li', {}, el('label', { class: 'check' },
    el('input', { type: 'checkbox', value: entry.id }),
    picture(pictureOf(entry)),
    el('div', { class: 'name' }, el('strong', { text: entry.title }), el('span', { text: entry.channel })),
    el('span', { class: 'state' }),
    el('span', { class: 'time', text: entry.duration ? formatTime(entry.duration) : '' })));

function updateCount() {
    const all = boxes();
    const count = all.filter((box) => box.checked).length;
    $('list-all').checked = count > 0 && count === all.length;
    $('list-all').indeterminate = count > 0 && count < all.length;
    $('list-count').textContent = `${count} of ${all.length} selected`;
    // A playlist can also be made from what is there already.
    $('list-download').disabled = !count && !options.playlist.checked;
    $('list-download').textContent = count || !options.playlist.checked ? `Download ${count || ''}`.trim() : 'Make playlist';
}

// Marks what is there already. With select, everything else gets selected.
function renderState(select) {
    if ($('list').hidden) return;
    const kind = options.kind.value;
    $('list').dataset.kind = kind;
    const queued = new Set(state.jobs.filter((job) => isWaiting(job) && job.kind === kind).map((job) => job.videoId));
    for (const box of boxes()) {
        const saved = Boolean(findSaved(box.value, kind));
        box.closest('li').querySelector('.state').textContent = queued.has(box.value) ? 'In your downloads' : saved ? 'In your library' : '';
        if (select) box.checked = !queued.has(box.value) && !saved;
    }
    updateCount();
}
on('jobs', () => renderState());
on('library', () => renderState());

export function showList({ title: name, entries: found, more, failed }) {
    entries = found;
    title = name;
    $('list-title').textContent = title;
    const spotify = found.some((entry) => entry.provider === 'Spotify');
    const notes = [
        spotify && 'Spotify protects its own sound. Ripflow takes the names and covers from there, and looks for the same recordings on YouTube.',
        more && (spotify ? `Spotify only shows the first ${found.length} songs of a playlist.` : `This is a long list. Only the first ${found.length} are shown.`),
        failed && `${plural(failed, 'link')} could not be read.`,
    ].filter(Boolean);
    $('list-note').hidden = !notes.length;
    $('list-note').textContent = notes.join(' ');
    options.playlist.checked = false;
    $('entries').replaceChildren(...found.map(renderEntry));
    options.audioFormat.value = state.settings.audioFormat;
    const cover = found.map(pictureOf).find(Boolean);
    setBackdrop(cover ? coverUrl(cover) : null);
    renderState(true);
}

$('entries').addEventListener('change', updateCount);
options.playlist.addEventListener('change', updateCount);
$('list-all').addEventListener('change', () => {
    for (const box of boxes()) box.checked = $('list-all').checked;
    updateCount();
});
for (const input of options.kind) input.addEventListener('change', () => renderState(true));

const readFormat = () => {
    const video = options.kind.value === 'video';
    return {
        kind: options.kind.value,
        height: video ? Number(options.height.value) || null : null,
        audioFormat: options.audioFormat.value,
        subtitles: video && options.subtitles.value ? { language: options.subtitles.value, file: false } : null,
    };
};

$('list-presets').addEventListener('click', () => openPresets($('list-presets'), {
    read: readFormat,
    apply(preset) {
        options.kind.value = preset.kind;
        options.audioFormat.value = preset.audioFormat;
        // The next lower choice, if the exact one isn't offered here.
        const heights = [...options.height.options].map((option) => Number(option.value)).filter(Boolean);
        options.height.value = preset.height ? heights.find((height) => height <= preset.height) ?? heights.at(-1) : '';
        options.subtitles.value = LANGUAGES.find((language) => language.split('-')[0] === preset.subtitles?.language.split('-')[0]) ?? '';
        renderState(true);
    },
}));

$('list').addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = new Set(boxes().filter((box) => box.checked).map((box) => box.value));
    $('list-download').disabled = true;
    try {
        await call('batch', { ...readFormat(), items: entries.filter((entry) => chosen.has(entry.id)), ...(options.playlist.checked ? { playlist: title, known: entries.map((entry) => entry.id) } : {}) });
        for (const box of boxes()) box.checked = false;
        if (!chosen.size) toast(`Made the playlist ${title}`);
        show(chosen.size ? 'downloads' : 'playlists');
    } catch (error) {
        toast(error.message);
    }
    updateCount();
});
