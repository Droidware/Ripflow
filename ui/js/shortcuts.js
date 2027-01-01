// Keyboard shortcuts.
import { state } from './app.js';
import { $, el } from './dom.js';
import { openEqualizer } from './equalizer.js';
import { selectAll, stopSelecting, toggleLayout } from './library.js';
import { control } from './player.js';
import { current, goBack, show } from './views.js';

function search() {
    if (['spotify', 'spotify-page'].includes(current.view)) {
        show('spotify');
        $('spotify-search').select();
        return;
    }
    if (current.view === 'podcasts') {
        $('podcast-search').select();
        return;
    }
    if (!['library', 'recent', 'artists', 'albums', 'playlists'].includes(current.view)) show('library');
    $('filter').select();
}

// mod is Ctrl, or Command on a Mac.
const SHORTCUTS = [
    ['Space', 'Play or pause', () => control('toggle')],
    ['mod+ArrowRight', 'Next song', () => control('next')],
    ['mod+ArrowLeft', 'Previous song', () => control('previous')],
    ['ArrowRight', 'Skip 5 seconds', () => control('seekBy', 5)],
    ['ArrowLeft', 'Go back 5 seconds', () => control('seekBy', -5)],
    ['mod+ArrowUp', 'Louder', () => control('changeVolume', 0.05)],
    ['mod+ArrowDown', 'Quieter', () => control('changeVolume', -0.05)],
    ['m', 'Mute', () => control('toggleMute')],
    ['s', 'Shuffle', () => control('shuffle')],
    ['r', 'Repeat', () => control('repeat')],
    ['l', 'Add to favorites', () => control('like')],
    ['e', 'Equalizer', openEqualizer],
    ['q', 'What is playing, and the queue', () => control('showNow')],
    ['mod+l', 'Enter a link, or search', () => { show('get'); $('link').select(); }],
    ['mod+f', 'Search the library', search],
    ['mod+1', 'Get', () => show('get')],
    ['mod+2', 'Downloads', () => show('downloads')],
    ['mod+3', 'Library', () => show('library')],
    ['mod+4', 'Artists', () => show('artists')],
    ['mod+5', 'Albums', () => show('albums')],
    ['mod+6', 'Playlists', () => show('playlists')],
    ['mod+7', 'Podcasts', () => show('podcasts')],
    ['mod+8', 'Spotify', () => show('spotify')],
    ['mod+9', 'Convert', () => show('convert')],
    ['mod+,', 'Settings', () => show('settings')],
    ['g', 'Grid or list', toggleLayout],
    ['mod+a', 'Select everything in the library', selectAll],
    ['?', 'Show these shortcuts', openShortcuts],
];
const BY_KEY = new Map(SHORTCUTS.map(([keys, , run]) => [keys, run]));
const isMac = () => state.state.platform === 'darwin';

const keyName = (key) => ({ mod: isMac() ? '⌘' : 'Ctrl', ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓' }[key] ?? (key.length === 1 ? key.toUpperCase() : key));

export function openShortcuts() {
    const rows = [...SHORTCUTS, ['Alt+ArrowUp', 'Move a row in a queue or playlist'], ['Esc', 'Close or go back']];
    $('shortcut-list').replaceChildren(...rows.map(([keys, text]) => el('div', {}, el('dt', {}, ...keys.split('+').map((key) => el('kbd', { text: keyName(key) }))), el('dd', { text }))));
    $('shortcuts').showModal();
}
$('show-shortcuts').addEventListener('click', openShortcuts);

document.addEventListener('keydown', (event) => {
    if (document.querySelector('dialog[open], #menu:popover-open') || event.altKey) return;
    const typing = event.target.closest('input:not([type="range"], [type="checkbox"], [type="radio"]), textarea, select');
    if (event.key === 'Escape') {
        if (document.body.classList.contains('now-open')) control('showNow', false);
        else if (typing) event.target.blur();
        else if (stopSelecting()) return;
        else goBack();
        return;
    }
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    if (typing && (!mod || event.key.startsWith('Arrow'))) return;
    // These already do something with the focused control.
    if (!mod && event.key === ' ' && event.target.closest('button, input')) return;
    if (!mod && event.key.startsWith('Arrow') && event.target.closest('input')) return;
    const run = BY_KEY.get(`${mod ? 'mod+' : ''}${event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toLowerCase() : event.key}`);
    if (!run || (event.repeat && ['s', 'r', 'm', 'q', 'g', 'l', 'e', ' '].includes(event.key))) return;
    event.preventDefault();
    run();
});
