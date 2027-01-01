// Playlists made by the user.
import { call, findItem, on, state } from './app.js';
import { $, art, ask, attempt, el, icon, iconButton, openMenu, plural, sortable, toast } from './dom.js';
import { detailHead, empty, groupGrid, itemNode, lengthOf, listItems, refresh } from './library.js';
import { current, show } from './views.js';

const itemsOf = (list) => list.items.map(findItem).filter(Boolean);

// Up to four covers of what is in it.
function mosaic(list) {
    const items = itemsOf(list);
    const covers = [...new Map(items.filter((item) => item.hasCover).map((item) => [`${item.artist}\n${item.album || item.title}`, item])).values()];
    if (covers.length < 4) return covers.length ? art(covers[0]) : el('span', { class: 'cover' }, icon('playlists'));
    return el('span', { class: 'cover mosaic' }, ...covers.slice(0, 4).map((item) => art(item)));
}

async function create(ids = []) {
    const name = await ask({ title: 'New playlist', yes: 'Create', input: 'My playlist' });
    if (!name) return;
    const result = await attempt('createPlaylist', { name, ids });
    if (!result) return;
    if (ids.length) toast(`Added to ${name}`, 'Show', () => show('playlist', result.id));
    else show('playlist', result.id);
}
$('new-playlist').addEventListener('click', () => create());

// at: an element or a mouse event, like for every menu.
export function choosePlaylist(at, items) {
    const ids = items.map((item) => item.id);
    openMenu(at, [
        { icon: 'plus', text: 'New playlist…', run: () => create(ids) },
        state.playlists.length > 0 && null,
        ...state.playlists.map((list) => ({
            icon: 'playlists',
            text: list.name,
            async run() {
                try {
                    const { added } = await call('addToPlaylist', { id: list.id, ids });
                    toast(added ? `Added ${ids.length > 1 ? `${added} ` : ''}to ${list.name}` : `Already in ${list.name}`, 'Show', () => show('playlist', list.id));
                } catch (error) {
                    toast(error.message);
                }
            },
        })),
    ]);
}

function listMenu(at, list) {
    openMenu(at, [
        {
            icon: 'edit',
            text: 'Rename',
            async run() {
                const name = await ask({ title: 'Rename playlist', yes: 'Rename', input: list.name });
                if (name) attempt('renamePlaylist', { id: list.id, name });
            },
        },
        {
            icon: 'trash',
            text: 'Delete playlist',
            danger: true,
            async run() {
                if (await ask({ title: `Delete ${list.name}?`, text: 'The songs and videos in it stay in your library.', yes: 'Delete' })) attempt('deletePlaylist', { id: list.id });
            },
        },
    ]);
}

export const playlistPages = {
    playlists(matches) {
        const lists = state.playlists.filter((list) => matches(list.name)).map((list) => ({ key: list.id, name: list.name, items: itemsOf(list), picture: mosaic(list) }));
        if (lists.length) return [groupGrid(lists, 'playlist', ({ items }) => plural(items.length, 'item'))];
        return [state.playlists.length ? empty('Nothing found', 'Try another word.') : empty('No playlists yet', 'Make one here, or add songs to one from their menu.', 'playlists')];
    },
    playlist() {
        const list = state.playlists.find(({ id }) => id === current.key);
        if (!list) return null;
        const items = itemsOf(list);
        listItems(items);
        const rows = el('ul', { class: 'items rows' }, ...items.map((item, i) => {
            const row = itemNode(item, items, { number: i + 1, playlist: list.id });
            row.draggable = true;
            row.tabIndex = 0;
            return row;
        }));
        sortable(rows, (item, before) => attempt('moveInPlaylist', { id: list.id, item, before }));
        return [
            detailHead({ name: list.name, items, picture: mosaic(list) }, '', [plural(items.length, 'item'), items.length && lengthOf(items)], iconButton('more', 'More', (event) => listMenu(event.currentTarget, list))),
            items.length ? rows : empty('This playlist is empty', 'Open the menu of a song in your library and choose “Add to playlist”.', 'playlists'),
        ];
    },
};
on('playlists', () => { if (current.view.startsWith('playlist')) refresh(); });
