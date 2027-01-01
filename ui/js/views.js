// Switching between the views in the sidebar.
import { $ } from './dom.js';

// Artists, albums, playlists, favorites and what was played are other ways to look at the library.
const PAGES = { artists: 'library', albums: 'library', playlists: 'library', favorites: 'library', recent: 'library', artist: 'library', album: 'library', playlist: 'library', podcast: 'podcasts', 'spotify-page': 'spotify' };
const MENU = { artist: 'artists', album: 'albums', playlist: 'playlists', podcast: 'podcasts', 'spotify-page': 'spotify' };
const listeners = [];
const history = [];
export let current = { view: 'get' };

export const onView = (handler) => listeners.push(handler);

// Animates from the old to the new layout.
export function animate(change) {
    if (!document.startViewTransition || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        change();
        return;
    }
    // A new animation skips the one before it, which is fine.
    const { ready, finished } = document.startViewTransition(change);
    ready.catch(() => {});
    finished.catch(() => {});
}

function apply(place, scroll = 0) {
    current = place;
    const page = PAGES[place.view] ?? place.view;
    for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== `view-${page}`;
    for (const button of document.querySelectorAll('nav [data-view]')) {
        if (button.dataset.view === (MENU[place.view] ?? place.view)) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    }
    for (const listener of listeners) listener(place);
    $('main').scrollTop = scroll;
}

// key says which artist, album, playlist or podcast. At Spotify, it starts with what it is.
export function show(view, key) {
    if (view === current.view && key === current.key) return;
    if (key) history.push({ ...current, scroll: $('main').scrollTop });
    else history.length = 0;
    apply({ view, key });
}

export function goBack() {
    const place = history.pop();
    if (place) apply(place, place.scroll);
}

for (const button of document.querySelectorAll('nav [data-view]')) button.addEventListener('click', () => show(button.dataset.view));
