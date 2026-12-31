// The library, and the same by artist and by album.
import { on, remember, state } from './app.js';
import { $, art, ask, attempt, el, formatSize, formatTime, icon, iconButton, openMenu, plural, setIcon } from './dom.js';
import { edit } from './editor.js';
import { enqueue, isPlaying, play, playAll, release } from './player.js';
import { current, goBack, onView, show } from './views.js';

const VIEWS = ['library', 'artists', 'albums', 'artist', 'album'];
const TITLES = { library: 'Library', artists: 'Artists', albums: 'Albums' };
let layout = remember('layout') ?? 'grid';
$('sort').value = remember('sort') ?? 'added';

const compare = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' });
const SORTS = {
    added: () => 0, // The library has the newest first already
    title: (a, b) => compare(a.title, b.title),
    artist: (a, b) => compare(a.artist, b.artist) || compare(a.album, b.album) || compare(a.track, b.track) || compare(a.title, b.title),
    duration: (a, b) => (b.duration ?? 0) - (a.duration ?? 0),
    size: (a, b) => b.size - a.size,
};
const byTrack = (a, b) => (parseInt(a.track, 10) || 1e6) - (parseInt(b.track, 10) || 1e6) || compare(a.title, b.title);

const songs = () => state.library.filter((item) => item.kind === 'audio');
const artistOf = (item) => item.albumArtist || item.artist || 'Unknown artist';
const albumKey = (item) => `${artistOf(item)}\n${item.album}`.toLowerCase();

function groupBy(items, keyOf) {
    const groups = new Map();
    for (const item of items) {
        const key = keyOf(item);
        groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return groups;
}
const albumsIn = (items) => [...groupBy(items.filter((item) => item.album), albumKey)].map(([key, list]) => ({
    key, name: list[0].album, artist: artistOf(list[0]), year: list.find((item) => item.year)?.year ?? '', items: list.sort(byTrack), cover: list.find((item) => item.hasCover) ?? list[0],
}));
const artistsIn = (items) => [...groupBy(items, (item) => artistOf(item).toLowerCase())].map(([key, list]) => ({
    key, name: artistOf(list[0]), items: list, cover: list.find((item) => item.hasCover) ?? list[0],
}));

// --- What can be done with an item ---
function itemMenu(at, item, others) {
    const song = item.kind === 'audio';
    const there = !item.missing;
    openMenu(at, [
        there && { icon: 'play', text: 'Play', run: () => play(item, others) },
        there && song && { icon: 'next', text: 'Play next', run: () => enqueue([item], true) },
        there && song && { icon: 'queue', text: 'Add to queue', run: () => enqueue([item]) },
        there && null,
        there && { icon: 'edit', text: 'Edit details', run: () => edit(item) },
        there && { icon: 'folder', text: 'Show in folder', run: () => attempt('open', { id: item.id }) },
        song && item.album && current.view !== 'album' && { icon: 'albums', text: 'Go to album', run: () => show('album', albumKey(item)) },
        song && current.view !== 'artist' && { icon: 'artists', text: 'Go to artist', run: () => show('artist', artistOf(item).toLowerCase()) },
        null,
        { icon: 'close', text: 'Remove from library', run: () => attempt('forget', { id: item.id }) },
        there && { icon: 'trash', text: 'Delete the file', danger: true, run: () => trash(item) },
    ]);
}

export async function trash(item) {
    const bin = state.state.platform === 'win32' ? 'Recycle Bin' : 'Trash';
    if (!await ask({ title: `Delete ${item.title}?`, text: `The file (${formatSize(item.size)}) goes to the ${bin}.`, yes: 'Delete' })) return;
    await release(item.id);
    await attempt('trash', { id: item.id });
}

// --- Grid and list ---
const formatOf = (item) => (item.kind === 'video' ? 'Video' : item.file.split('.').pop().toUpperCase());

function playButton(item, others) {
    const button = el('button', { type: 'button', class: 'play', 'aria-label': `Play ${item.title}`, onclick: () => play(item, others) }, icon('play'));
    return item.missing ? null : button;
}

// number: a place in an album, or null for a row without one. Without it, the layout decides.
function itemNode(item, others, number) {
    const cover = art(item);
    const more = iconButton('more', 'More', (event) => itemMenu(event.currentTarget, item, others));
    const grid = layout === 'grid' && number === undefined;
    const subtitle = item.missing ? 'File was moved or deleted' : item.artist;
    const name = el('div', { class: 'name', title: [item.title, item.artist, item.album].filter(Boolean).join('\n') }, el('strong', { text: item.title }), el('span', { text: subtitle }));
    const node = el('li', { data: { id: item.id }, class: item.missing && 'missing', oncontextmenu: (event) => { event.preventDefault(); itemMenu(event, item, others); } });
    if (grid) {
        cover.append(...[playButton(item, others), el('span', { class: 'kind', text: [formatOf(item), item.duration && formatTime(item.duration)].filter(Boolean).join(' ') }), more].filter(Boolean));
        node.append(cover, name);
    } else {
        cover.append(...[playButton(item, others)].filter(Boolean));
        node.append(...[
            number && el('span', { class: 'number', text: parseInt(item.track, 10) || number }),
            cover,
            name,
            !number && el('span', { class: 'album', text: item.album }),
            el('span', { class: 'format', text: item.resolution ? item.resolution.split('x').pop() + 'p' : formatOf(item) }),
            el('span', { class: 'size', text: formatSize(item.size) }),
            el('span', { class: 'time', text: item.duration ? formatTime(item.duration) : '' }),
            more,
        ].filter(Boolean));
        node.addEventListener('dblclick', (event) => { if (!event.target.closest('button') && !item.missing) play(item, others); });
    }
    return node;
}

function itemList(items, numbered) {
    return el('ul', { class: layout === 'grid' && !numbered ? 'items grid' : 'items rows' }, ...items.map((item, i) => itemNode(item, items, numbered ? i + 1 : undefined)));
}

function groupGrid(groups, view, describe) {
    return el('ul', { class: `items grid ${view}s` }, ...groups.map((group) => {
        const cover = art(group.cover);
        const open = el('button', { type: 'button', class: 'open', 'aria-label': group.name, onclick: () => show(view, group.key) });
        cover.append(iconButton('play', `Play ${group.name}`, () => playAll(group.items.filter((item) => !item.missing)), { class: 'icon corner' }));
        return el('li', {}, open, cover, el('div', { class: 'name', title: group.name }, el('strong', { text: group.name }), el('span', { text: describe(group) })));
    }));
}

const empty = (text, detail) => el('div', { class: 'empty' }, icon('library'), el('p', { text }), el('span', { text: detail }));

function detailHead(group, kind, details) {
    const items = group.items.filter((item) => !item.missing);
    return el('div', { class: `detail ${kind}` },
        iconButton('back', 'Back', goBack),
        art(group.cover),
        el('div', {},
            el('h2', { text: group.name }),
            el('p', { text: details.filter(Boolean).join(' · ') }),
            el('div', { class: 'detail-buttons' },
                el('button', { type: 'button', class: 'primary', onclick: () => playAll(items, null, false) }, icon('play'), 'Play'),
                el('button', { type: 'button', onclick: () => playAll(items, null, true) }, icon('shuffle'), 'Shuffle'),
                iconButton('queue', 'Add to queue', () => enqueue(items)))));
}
const lengthOf = (items) => formatTime(items.reduce((sum, item) => sum + (item.duration ?? 0), 0));

const pages = {
    library(matches) {
        const kind = document.querySelector('[name="show"]:checked').value;
        const items = state.library.filter((item) => (kind === 'all' || item.kind === kind) && matches(`${item.title} ${item.artist} ${item.album}`)).sort(SORTS[$('sort').value]);
        if (items.length) return [itemList(items)];
        return [state.library.length ? empty('Nothing found', 'Try another word, or show everything.') : empty('Your library is empty', 'Songs and videos you download show up here.')];
    },
    artists(matches) {
        const artists = artistsIn(songs()).filter((artist) => matches(artist.name)).sort((a, b) => compare(a.name, b.name));
        return [artists.length ? groupGrid(artists, 'artist', ({ items }) => plural(items.length, 'song')) : empty('No artists', 'They come from the songs you download.')];
    },
    albums(matches) {
        const albums = albumsIn(songs()).filter((album) => matches(`${album.name} ${album.artist}`)).sort((a, b) => compare(a.name, b.name));
        return [albums.length ? groupGrid(albums, 'album', ({ artist }) => artist) : empty('No albums', 'They come from the songs you download.')];
    },
    artist() {
        const artist = artistsIn(songs()).find(({ key }) => key === current.key);
        if (!artist) return null;
        const albums = albumsIn(artist.items).sort((a, b) => compare(b.year, a.year));
        const items = [...artist.items].sort(SORTS.artist);
        return [
            detailHead({ ...artist, items }, 'round', [plural(items.length, 'song'), albums.length && plural(albums.length, 'album'), lengthOf(items)]),
            ...(albums.length ? [el('h3', { text: 'Albums' }), groupGrid(albums, 'album', ({ year, items: list }) => [year, plural(list.length, 'song')].filter(Boolean).join(' · '))] : []),
            el('h3', { text: 'Songs' }),
            el('ul', { class: 'items rows' }, ...items.map((item) => itemNode(item, items, null))),
        ];
    },
    album() {
        const album = albumsIn(songs()).find(({ key }) => key === current.key);
        if (!album) return null;
        const { items } = album;
        return [detailHead(album, '', [album.artist, album.year, plural(items.length, 'song'), lengthOf(items)]), itemList(items, true)];
    },
};

function render() {
    if (!VIEWS.includes(current.view)) return;
    const words = $('filter').value.toLowerCase().split(/\s+/).filter(Boolean);
    const content = pages[current.view]((text) => words.every((word) => text.toLowerCase().includes(word)));
    if (!content) {
        // The last song of it was removed or renamed.
        goBack();
        return;
    }
    const detail = !TITLES[current.view];
    document.querySelector('#view-library > .head').hidden = detail;
    $('library-title').textContent = TITLES[current.view] ?? '';
    for (const id of ['show', 'sort', 'layout']) $(id).hidden = current.view !== 'library';
    setIcon($('layout'), layout === 'grid' ? 'list' : 'grid', layout === 'grid' ? 'Show as list' : 'Show as grid');
    $('library-content').replaceChildren(...content);
    renderPlaying();
}

function renderPlaying() {
    for (const row of $('library-content').querySelectorAll('li[data-id]')) {
        const playing = isPlaying(row.dataset.id);
        row.classList.toggle('playing', playing);
        row.querySelector('.play use')?.setAttribute('href', playing ? '#i-pause' : '#i-play');
    }
}

on('library', render);
on('playing', renderPlaying);
onView(({ view }) => {
    if (!VIEWS.includes(view)) return;
    $('filter').value = '';
    render();
});
$('filter').addEventListener('input', render);
for (const input of document.querySelectorAll('[name="show"]')) input.addEventListener('change', render);
$('sort').addEventListener('change', () => {
    remember('sort', $('sort').value);
    render();
});
export function toggleLayout() {
    if (current.view !== 'library') return;
    layout = remember('layout', layout === 'grid' ? 'list' : 'grid');
    render();
}
$('layout').addEventListener('click', toggleLayout);
$('open-folder').addEventListener('click', () => attempt('open'));
