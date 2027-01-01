// The library, and the same by artist, by album and by playlist.
import { on, remember, state } from './app.js';
import { editMany } from './bulk.js';
import { stageItems } from './convert.js';
import { $, art, ask, attempt, el, formatSize, formatTime, icon, iconButton, openMenu, plural, setIcon } from './dom.js';
import { edit } from './editor.js';
import { listeningPages } from './listening.js';
import { enqueue, isPlaying, like, play, playAll, releaseAny } from './player.js';
import { choosePlaylist, playlistPages } from './playlists.js';
import { current, goBack, onView, show } from './views.js';

const VIEWS = ['library', 'favorites', 'recent', 'artists', 'albums', 'playlists', 'artist', 'album', 'playlist'];
const TITLES = { library: 'Library', recent: 'Recently played', artists: 'Artists', albums: 'Albums', playlists: 'Playlists' };
const PART = 200; // Long lists grow while scrolling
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

const songs = () => state.library.filter((item) => item.kind === 'audio' && !item.podcast);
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

// --- Selecting several ---
const selected = new Set();
let selecting = false;
let listed = [];   // What is shown right now, in its order
let last = null;   // For selecting everything in between with Shift

function setSelecting(on) {
    selecting = on;
    if (!on) selected.clear();
    last = null;
    showSelection();
}
function showSelection() {
    document.body.classList.toggle('selecting', selecting);
    $('selection').hidden = !selecting;
    $('selection-count').textContent = selected.size ? `${selected.size} selected` : 'Select something';
    for (const button of $('selection').querySelectorAll('[data-select]:not([data-select="close"])')) button.disabled = !selected.size;
    for (const row of $('library-content').querySelectorAll('li[data-id]')) row.classList.toggle('selected', selected.has(row.dataset.id));
}
function select(item, range) {
    const from = listed.findIndex((other) => other.id === last);
    const to = listed.indexOf(item);
    selecting = true;
    if (range && from >= 0) for (const other of listed.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(other.id);
    else if (!selected.delete(item.id)) selected.add(item.id);
    last = item.id;
    showSelection();
}
// For pages that are made elsewhere.
export function listItems(items) {
    listed = items;
}
export function selectAll() {
    if (!VIEWS.includes(current.view) || !listed.length) return;
    selecting = true;
    for (const item of listed) selected.add(item.id);
    showSelection();
}
// Returns whether there was something to stop.
export function stopSelecting() {
    const was = selecting;
    if (was) setSelecting(false);
    return was;
}
const chosen = () => {
    const inOrder = listed.filter((item) => selected.has(item.id));
    // Some may be hidden by the search.
    return [...inOrder, ...state.library.filter((item) => selected.has(item.id) && !inOrder.includes(item))];
};
const SELECTION = {
    edit: (items) => editMany(items.filter((item) => !item.missing), stopSelecting),
    playlist: (items, button) => choosePlaylist(button, items),
    convert(items) {
        stopSelecting();
        stageItems(items);
    },
    more: (items, button) => openMenu(button, [
        { icon: 'next', text: 'Play next', run: () => enqueue(items, true) },
        { icon: 'queue', text: 'Add to queue', run: () => enqueue(items) },
        items.every((item) => item.liked) ? { icon: 'liked', text: 'Remove from favorites', run: () => like(items, false) } : { icon: 'like', text: 'Add to favorites', run: () => like(items, true) },
        null,
        { icon: 'close', text: 'Remove from library', run: async () => { await attempt('forget', { ids: items.map((item) => item.id) }); stopSelecting(); } },
        { icon: 'trash', text: `Delete ${plural(items.length, 'file')}`, danger: true, run: () => trash(...items) },
    ]),
    close: stopSelecting,
};
for (const button of $('selection').querySelectorAll('[data-select]')) button.addEventListener('click', () => SELECTION[button.dataset.select](chosen(), button));
$('selection-all').addEventListener('click', () => (listed.every((item) => selected.has(item.id)) ? (selected.clear(), showSelection()) : selectAll()));
$('select').addEventListener('click', () => setSelecting(!selecting));

// --- What can be done with an item ---
// playlist is the ID of the playlist it's shown in.
function itemMenu(at, item, others, playlist) {
    const song = item.kind === 'audio';
    const music = song && !item.podcast;
    const there = !item.missing;
    openMenu(at, [
        there && { icon: 'play', text: 'Play', run: () => play(item, others) },
        there && song && { icon: 'next', text: 'Play next', run: () => enqueue([item], true) },
        there && song && { icon: 'queue', text: 'Add to queue', run: () => enqueue([item]) },
        there && null,
        item.liked ? { icon: 'liked', text: 'Remove from favorites', run: () => like([item], false) } : { icon: 'like', text: 'Add to favorites', run: () => like([item], true) },
        { icon: 'playlists', text: 'Add to playlist…', run: () => choosePlaylist(at, [item]) },
        playlist && { icon: 'close', text: 'Remove from this playlist', run: () => attempt('removeFromPlaylist', { id: playlist, item: item.id }) },
        there && { icon: 'edit', text: 'Edit details', run: () => edit(item) },
        there && { icon: 'convert', text: 'Convert…', run: () => stageItems([item]) },
        there && { icon: 'folder', text: 'Show in folder', run: () => attempt('open', { id: item.id }) },
        music && item.album && current.view !== 'album' && { icon: 'albums', text: 'Go to album', run: () => show('album', albumKey(item)) },
        music && current.view !== 'artist' && { icon: 'artists', text: 'Go to artist', run: () => show('artist', artistOf(item).toLowerCase()) },
        null,
        { icon: 'close', text: 'Remove from library', run: () => attempt('forget', { ids: [item.id] }) },
        there && { icon: 'trash', text: 'Delete the file', danger: true, run: () => trash(item) },
    ]);
}

export async function trash(...items) {
    const bin = state.state.platform === 'win32' ? 'Recycle Bin' : 'Trash';
    const size = formatSize(items.reduce((sum, item) => sum + item.size, 0));
    const [title, text] = items.length === 1 ? [`Delete ${items[0].title}?`, `The file (${size}) goes to the ${bin}.`]
        : [`Delete ${items.length} files?`, `They (${size}) go to the ${bin}.`];
    if (!await ask({ title, text, yes: 'Delete' })) return;
    const ids = items.map((item) => item.id);
    await releaseAny(ids);
    await attempt('trash', { ids });
    stopSelecting();
}

// --- Grid and list ---
const formatOf = (item) => (item.kind === 'video' ? 'Video' : item.file.split('.').pop().toUpperCase());

function playButton(item, others) {
    const button = el('button', { type: 'button', class: 'play', 'aria-label': `Play ${item.title}`, onclick: () => play(item, others) }, icon('play'));
    return item.missing ? null : button;
}

const likeButton = (item) => iconButton(item.liked ? 'liked' : 'like', item.liked ? 'Remove from favorites' : 'Add to favorites', () => like([item], !item.liked), { class: `icon like${item.liked ? ' on' : ''}`, 'aria-pressed': String(Boolean(item.liked)) });

// number: a place in an album or playlist, or null for a row without one. Without it, the layout decides.
// With place, it's not the track number of an album. note is shown instead of the size.
export function itemNode(item, others, { number, playlist, place, note } = {}) {
    const cover = art(item);
    const more = iconButton('more', 'More', (event) => itemMenu(event.currentTarget, item, others, playlist));
    const grid = layout === 'grid' && number === undefined;
    const subtitle = item.offline ? 'The drive is not connected' : item.missing ? 'File was moved or deleted' : item.artist;
    const name = el('div', { class: 'name', title: [item.title, item.artist, item.album].filter(Boolean).join('\n') }, el('strong', { text: item.title }), el('span', { text: subtitle }));
    const node = el('li', { data: { id: item.id }, class: item.missing && 'missing', oncontextmenu: (event) => { event.preventDefault(); itemMenu(event, item, others, playlist); } });
    // While selecting, a click anywhere on it counts. Ctrl or Shift start it.
    node.addEventListener('click', (event) => {
        if (!selecting && !event.ctrlKey && !event.metaKey && !event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        select(item, event.shiftKey);
    }, true);
    node.classList.toggle('selected', selected.has(item.id));
    cover.append(el('span', { class: 'pick' }, icon('check')));
    if (grid) {
        cover.append(...[playButton(item, others), el('span', { class: 'kind', text: [formatOf(item), item.duration && formatTime(item.duration)].filter(Boolean).join(' ') }), item.liked && el('span', { class: 'heart' }, icon('liked')), more].filter(Boolean));
        node.append(cover, name);
    } else {
        cover.append(...[playButton(item, others)].filter(Boolean));
        node.append(...[
            number && el('span', { class: 'number', text: playlist || place ? number : parseInt(item.track, 10) || number }),
            cover,
            name,
            !number && el('span', { class: 'album', text: item.album }),
            el('span', { class: 'format', text: item.resolution ? item.resolution.split('x').pop() + 'p' : formatOf(item) }),
            el('span', { class: 'size', text: note ?? formatSize(item.size) }),
            el('span', { class: 'time', text: item.duration ? formatTime(item.duration) : '' }),
            likeButton(item),
            more,
        ].filter(Boolean));
        node.addEventListener('dblclick', (event) => { if (!selecting && !event.target.closest('button') && !item.missing) play(item, others); });
    }
    return node;
}

let shown = PART;
let growing = null;
$('main').addEventListener('scroll', () => {
    if (!growing || $('main').scrollTop + $('main').clientHeight < $('main').scrollHeight - 1500) return;
    growing.add(shown, shown + PART);
    shown += PART;
    if (shown >= growing.total) growing = null;
    renderPlaying();
});

// Only as many as fit on the screen for now, the others follow while scrolling. rowsOf makes the rows for one.
function inParts(list, entries, rowsOf) {
    const add = (from, to) => list.append(...entries.slice(from, to).flatMap((entry, i) => rowsOf(entry, from + i)));
    add(0, shown);
    if (entries.length > shown) growing = { add, total: entries.length };
    return list;
}
export const rowsInParts = (entries, rowsOf) => inParts(el('ul', { class: 'items rows' }), entries, rowsOf);
export const tiles = (items) => el('ul', { class: layout === 'grid' ? 'items grid' : 'items rows' }, ...items.map((item) => itemNode(item, items)));
const itemList = (items, numbered) => inParts(el('ul', { class: layout === 'grid' && !numbered ? 'items grid' : 'items rows' }), items,
    (item, i) => [itemNode(item, items, numbered ? { number: i + 1 } : {})]);

export function groupGrid(groups, view, describe) {
    return el('ul', { class: `items grid ${view}s` }, ...groups.map((group) => {
        const cover = group.picture ?? art(group.cover);
        const open = el('button', { type: 'button', class: 'open', 'aria-label': group.name, onclick: () => show(view, group.key) });
        if (group.items.length) cover.append(iconButton('play', `Play ${group.name}`, () => playAll(group.items.filter((item) => !item.missing && item.kind === 'audio')), { class: 'icon corner' }));
        return el('li', {}, open, cover, el('div', { class: 'name', title: group.name }, el('strong', { text: group.name }), el('span', { text: describe(group) })));
    }));
}

export const empty = (text, detail, symbol = 'library') => el('div', { class: 'empty' }, icon(symbol), el('p', { text }), el('span', { text: detail }));

export function detailHead(group, kind, details, more, back = true) {
    const items = group.items.filter((item) => !item.missing && item.kind === 'audio');
    return el('div', { class: `detail ${kind}` },
        back && iconButton('back', 'Back', goBack),
        group.picture ?? art(group.cover),
        el('div', {},
            el('h2', { text: group.name }),
            el('p', { text: details.filter(Boolean).join(' · ') }),
            el('div', { class: 'detail-buttons' },
                el('button', { type: 'button', class: 'primary', disabled: !items.length, onclick: () => playAll(items, null, false) }, icon('play'), 'Play'),
                el('button', { type: 'button', disabled: !items.length, onclick: () => playAll(items, null, true) }, icon('shuffle'), 'Shuffle'),
                iconButton('queue', 'Add to queue', () => enqueue(items)),
                more)));
}
export const lengthOf = (items) => formatTime(items.reduce((sum, item) => sum + (item.duration ?? 0), 0));

const isShown = (item, kind) => kind === 'all' || (kind === 'podcast' ? Boolean(item.podcast) : item.kind === kind && !item.podcast);

const pages = {
    ...playlistPages,
    ...listeningPages,
    library(matches) {
        const kind = document.querySelector('[name="show"]:checked').value;
        const items = state.library.filter((item) => isShown(item, kind) && matches(`${item.title} ${item.artist} ${item.album}`)).sort(SORTS[$('sort').value]);
        listed = items;
        if (items.length) return [itemList(items)];
        return [state.library.length ? empty('Nothing found', 'Try another word, or show everything.') : empty('Your library is empty', 'Songs and videos you download show up here. You can also add those you have already, or drop them here.')];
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
        listed = items;
        return [
            detailHead({ ...artist, items }, 'round', [plural(items.length, 'song'), albums.length && plural(albums.length, 'album'), lengthOf(items)]),
            ...(albums.length ? [el('h3', { text: 'Albums' }), groupGrid(albums, 'album', ({ year, items: list }) => [year, plural(list.length, 'song')].filter(Boolean).join(' · '))] : []),
            el('h3', { text: 'Songs' }),
            el('ul', { class: 'items rows' }, ...items.map((item) => itemNode(item, items, { number: null }))),
        ];
    },
    album() {
        const album = albumsIn(songs()).find(({ key }) => key === current.key);
        if (!album) return null;
        const { items } = album;
        listed = items;
        return [detailHead(album, '', [album.artist, album.year, plural(items.length, 'song'), lengthOf(items)]), itemList(items, true)];
    },
};

function render() {
    if (!VIEWS.includes(current.view)) return;
    for (const id of selected) if (!state.library.some((item) => item.id === id)) selected.delete(id);
    listed = [];
    growing = null;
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
    for (const id of ['show', 'sort', 'layout', 'select', 'open-folder', 'import']) $(id).hidden = current.view !== 'library';
    if (current.view === 'recent') $('layout').hidden = false;
    $('recent-show').hidden = current.view !== 'recent';
    $('clear-listened').hidden = current.view !== 'recent' || !state.history.length;
    $('new-playlist').hidden = current.view !== 'playlists';
    const hasPodcasts = state.library.some((item) => item.podcast);
    $('show-podcasts').hidden = !hasPodcasts;
    if (!hasPodcasts && document.querySelector('[name="show"]:checked').value === 'podcast') document.querySelector('[name="show"][value="all"]').checked = true;
    setIcon($('layout'), layout === 'grid' ? 'list' : 'grid', layout === 'grid' ? 'Show as list' : 'Show as grid');
    $('library-content').replaceChildren(...content);
    showSelection();
    renderPlaying();
}

export const refresh = render;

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
    setSelecting(false);
    shown = PART;
    if (!VIEWS.includes(view)) return;
    $('filter').value = '';
    render();
});
$('filter').addEventListener('input', () => {
    shown = PART;
    render();
});
for (const input of document.querySelectorAll('[name="show"]')) input.addEventListener('change', render);
$('sort').addEventListener('change', () => {
    remember('sort', $('sort').value);
    render();
});
export function toggleLayout() {
    if (!['library', 'recent'].includes(current.view)) return;
    layout = remember('layout', layout === 'grid' ? 'list' : 'grid');
    render();
}
$('layout').addEventListener('click', toggleLayout);
$('open-folder').addEventListener('click', () => attempt('open'));
