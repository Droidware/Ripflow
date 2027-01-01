// Favorites, and what was played before.
import { findItem, on, remember, state } from './app.js';
import { $, ask, attempt, el, formatTime, icon, iconButton, plural } from './dom.js';
import { detailHead, empty, itemNode, lengthOf, listItems, refresh, rowsInParts, tiles } from './library.js';
import { current } from './views.js';

const RECENT = 60;
const MONTH = 30 * 864e5;
$('recent-show').querySelector(`[value="${remember('recent') ?? 'recent'}"]`).checked = true;
const chosen = () => $('recent-show').querySelector(':checked').value;

export const favorites = () => state.library.filter((item) => item.liked).sort((a, b) => b.liked.localeCompare(a.liked));

// Everything that was played, once each, newest first.
const played = () => [...new Set(state.history.map((entry) => entry.id))].map((id) => id && findItem(id)).filter(Boolean);

function dayOf(date) {
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5);
    if (days < 1) return 'Today';
    if (days === 1) return 'Yesterday';
    return new Date(date).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: days > 300 ? 'numeric' : undefined });
}

const forget = ({ at }) => iconButton('close', 'Remove from history', () => attempt('forgetListened', { at }), { class: 'icon forget' });
const clock = ({ at }) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function historyRow(entry, others) {
    const item = entry.id && findItem(entry.id);
    if (item) {
        const row = itemNode(item, others, { number: null, note: clock(entry) });
        row.append(forget(entry));
        return row;
    }
    // The file is gone, but it was still listened to.
    return el('li', { class: 'missing' }, el('span', { class: 'cover' }, icon(entry.kind === 'video' ? 'video' : 'library')),
        el('div', { class: 'name' }, el('strong', { text: entry.title }), el('span', { text: [entry.artist, 'not in your library anymore'].filter(Boolean).join(' · ') })),
        el('span', { class: 'size', text: clock(entry) }), el('span', { class: 'time', text: entry.duration ? formatTime(entry.duration) : '' }), forget(entry));
}

const nothing = () => empty('Nothing played yet', state.settings?.history ? 'Songs show up here after half a minute of listening.' : 'The listening history is turned off in the settings.', 'recent');

const recentPages = {
    recent(matches) {
        const items = played().filter(matches).slice(0, RECENT);
        listItems(items);
        return [tiles(items)];
    },
    history(matches) {
        const entries = state.history.filter(matches);
        const others = [...new Map(entries.map((entry) => [entry.id, entry.id && findItem(entry.id)])).values()].filter(Boolean);
        listItems(others);
        let day = '';
        return [rowsInParts(entries, (entry) => {
            const row = historyRow(entry, others);
            const next = dayOf(entry.at);
            if (next === day) return [row];
            day = next;
            return [el('li', { class: 'day' }, el('h3', { text: day })), row];
        })];
    },
    most(matches) {
        const since = Date.now() - MONTH;
        const counts = new Map();
        for (const { id, at } of state.history) if (id && Date.parse(at) > since) counts.set(id, (counts.get(id) ?? 0) + 1);
        const items = [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => findItem(id)).filter(Boolean).filter(matches).slice(0, 100);
        listItems(items);
        return [el('p', { class: 'about', text: 'From the last 30 days.' }),
            el('ul', { class: 'items rows' }, ...items.map((item, i) => itemNode(item, items, { number: i + 1, place: true, note: plural(counts.get(item.id), 'play') })))];
    },
};

export const listeningPages = {
    favorites() {
        const items = favorites();
        listItems(items);
        if (!items.length) return [el('div', { class: 'head' }, el('h2', { text: 'Favorites' })), empty('No favorites yet', 'Press the heart next to a song or video, or L while it plays.', 'like')];
        return [
            detailHead({ name: 'Favorites', items, picture: el('span', { class: 'cover hearts' }, icon('liked')) }, '', [plural(items.length, 'item'), lengthOf(items)], null, false),
            rowsInParts(items, (item) => [itemNode(item, items, { number: null })]),
        ];
    },
    recent(matches) {
        const fits = (item) => matches(`${item.title} ${item.artist}`);
        if (!state.history.length) return [nothing()];
        const content = recentPages[chosen()](fits);
        return content.at(-1).children.length ? content : [empty('Nothing found', 'Try another word.', 'recent')];
    },
};

on('history', () => { if (current.view === 'recent') refresh(); });
$('recent-show').addEventListener('change', () => {
    remember('recent', chosen());
    refresh();
});
$('clear-listened').addEventListener('click', async () => {
    if (await ask({ title: 'Clear your listening history?', text: 'Your songs, favorites and playlists stay.', yes: 'Clear' })) attempt('clearHistory');
});
