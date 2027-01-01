// The Spotify tab: connecting it, looking around, and the player for it. Spotify's songs stay apart from
// the library, because Spotify doesn't allow mixing them with others.
import { call, on, remember, state } from './app.js';
import { $, ask, attempt, el, formatTime, icon, iconButton, image, openMenu, plural, setIcon, toast } from './dom.js';
import { empty } from './library.js';
import { tellApp, useOther } from './player.js';
import { current, goBack, onView, show } from './views.js';

const REDIRECT = 'http://127.0.0.1:8888/callback';
const DASHBOARD = 'https://developer.spotify.com/dashboard';
const SOLOIST = 'https://developer.spotify.com/dashboard/soloist';
const OLD = 5 * 60 * 1000;
const KEPT = 40;

const known = new Map(); // What was loaded, to be there at once when going back
let tab = remember('spotifyTab') ?? 'playlists';
let found = null;        // What the search has found, with its text
let paired = remember('spotifyPaired') ?? false;

const isOpen = () => current.view === 'spotify' || current.view === 'spotify-page';
const keyNow = () => (current.view === 'spotify-page' ? current.key : `${tab}:`);
const pictureUrl = (src) => `/spotify?src=${encodeURIComponent(src)}`;
const cover = (src, symbol = 'library') => el('span', { class: 'cover' }, icon(symbol), src && image(pictureUrl(src)));
const browse = (url) => window.open(url);
const openPage = (kind, id) => show('spotify-page', `${kind}:${id}`);

// --- Connecting ---
// Every step is done once. The last one is when Spotify knows this computer.
function stepNow() {
    const { clientId, state: signedIn, hasKey, player } = state.spotify;
    if (!clientId) return 0;
    if (signedIn !== 'on') return 1;
    if (!hasKey) return 2;
    return player.state === 'pair' || !paired ? 3 : 4;
}
const isConnected = () => stepNow() === 4;

const link = (text, url) => el('button', { type: 'button', onclick: () => browse(url) }, icon('spotify'), text);

// A field for something that was copied from Spotify.
function entry(label, button, save, type = 'text') {
    const input = el('input', { type, 'aria-label': label, placeholder: label, autocomplete: 'off', spellcheck: 'false' });
    const error = el('p', { class: 'error', role: 'alert' });
    const submit = el('button', { type: 'submit', class: 'primary', text: button });
    const form = el('form', {
        onsubmit: async (event) => {
            event.preventDefault();
            error.textContent = '';
            submit.disabled = true;
            await save(input.value).catch((problem) => { error.textContent = problem.message; });
            submit.disabled = false;
        },
    }, input, submit);
    return [form, error];
}

async function copy(event) {
    const button = event.currentTarget;
    const copied = await navigator.clipboard.writeText(REDIRECT).then(() => true, () => false);
    button.textContent = copied ? 'Copied' : 'Select it to copy it';
}

const STEPS = [
    ['Make your own key at Spotify', () => [
        el('p', { text: 'Spotify wants everyone to use a key of their own. It is free and takes about two minutes.' }),
        el('ol', {},
            el('li', { text: 'Open Spotify’s page for developers, sign in, and press “Create app”.' }),
            el('li', { text: 'Use any name and description, like “My music”.' }),
            el('li', {}, 'As “Redirect URI”, add ', el('code', { text: REDIRECT }), el('button', { type: 'button', text: 'Copy', onclick: copy })),
            el('li', { text: 'Tick “Web API”, save it, and copy the “Client ID” it shows.' })),
        el('form', {}, link('Open Spotify’s page', DASHBOARD)),
        el('p', {}),
        ...entry('Client ID', 'Next', (id) => call('spotifyClient', { id })),
    ]],
    ['Sign in', () => {
        const waiting = state.spotify.state === 'waiting';
        return [
            el('p', { text: waiting ? 'Continue in your browser. Ripflow comes back by itself once you have allowed it.' : 'Spotify opens in your browser and asks whether Ripflow may see your music. Ripflow never gets your password.' }),
            el('form', {},
                el('button', { type: 'button', class: waiting ? '' : 'primary', onclick: () => attempt('spotifySignIn') }, icon('spotify'), waiting ? 'Open it again' : 'Sign in with Spotify'),
                el('button', { type: 'button', text: 'Change the client ID', onclick: () => attempt('spotifyForget') })),
            state.spotify.error && el('p', { class: 'error', role: 'alert', text: state.spotify.error }),
        ];
    }],
    ['Get Spotify’s player', () => [
        el('p', { text: 'The sound comes from Soloist, a small player by Spotify without a window. It needs Spotify Premium and a second key. Ripflow downloads the player from Spotify when you press Next.' }),
        el('ol', {}, el('li', { text: 'Open the page for Soloist and create a key.' }), el('li', { text: 'Copy it and paste it here.' })),
        el('form', {}, link('Open the page for Soloist', SOLOIST)),
        el('p', {}),
        ...entry('Key for Soloist', 'Next', (key) => call('spotifyKey', { key }), 'password'),
    ]],
    ['Choose Ripflow in the Spotify app', () => {
        const { state: player } = state.spotify.player;
        if (player !== 'pair') return [el('p', { class: 'player-state' })];
        return [
            el('p', { text: 'This tells Spotify that this computer is yours. You only do it once.' }),
            el('ol', {},
                el('li', { text: 'Open Spotify on your phone or on this computer. A phone has to be in the same network.' }),
                el('li', { text: 'Play any song, and press the symbol for devices next to it.' }),
                el('li', { text: 'Choose “Ripflow”. This page continues by itself.' })),
            el('p', { text: 'Ripflow isn’t in the list, or nothing happens? Allow Ripflow’s player if Windows asks about the network, and check that the key was copied completely.' }),
            el('form', {}, el('button', { type: 'button', text: 'Enter another key', onclick: () => attempt('spotifyForgetKey') })),
            state.spotify.player.message && el('p', { class: 'error', role: 'alert', text: `Spotify says: ${state.spotify.player.message}` }),
        ];
    }],
];

function steps() {
    const now = stepNow();
    return [
        el('p', { class: 'steps-intro', text: 'Play your playlists and liked songs from Spotify here, next to your own music. Connecting it takes a few minutes, once. You need Spotify Premium.' }),
        el('ol', { class: 'steps' }, ...STEPS.map(([title, content], i) => el('li', { class: i < now ? 'done' : '', 'aria-current': i === now && 'step' },
            el('span', { class: 'mark' }, i < now ? icon('check') : String(i + 1)),
            el('div', {}, el('h3', { text: title }), ...(i === now ? content().filter(Boolean) : []))))),
    ];
}

// What the player is doing while nothing can be played yet. While setting it up, it's part of the last step.
function renderPlayer() {
    const { player } = state.spotify;
    const inStep = document.querySelector('.player-state');
    const box = inStep ?? $('spotify-player');
    const texts = { installing: 'Getting the player from Spotify…', starting: 'Starting the player…', error: player.message, off: 'The player is not running.' };
    const text = texts[player.state];
    $('spotify-player').hidden = Boolean(inStep) || !isConnected() || !text || (player.state === 'off' && !inStep);
    if (!text) return;
    const bar = player.state === 'installing' && el('progress', { max: 1, ...(player.part ? { value: player.part } : {}) });
    box.replaceChildren(...[text, bar, ['error', 'off'].includes(player.state) && el('button', { type: 'button', text: player.state === 'off' ? 'Start it' : 'Try again', onclick: () => attempt('spotifyStart') })].filter(Boolean));
}

// --- Lists ---
const grid = (groups) => el('ul', { class: 'items grid' }, ...groups.map(tile));
function tile(group) {
    const about = group.kind === 'album' ? [group.about, group.year].filter(Boolean).join(' · ')
        : group.kind === 'playlist' ? group.about || 'Playlist' : 'Artist';
    return el('li', {},
        el('button', { type: 'button', class: 'open', 'aria-label': group.title, onclick: () => openPage(group.kind, group.id) }),
        cover(group.cover, { album: 'albums', playlist: 'playlists', artist: 'artists' }[group.kind]),
        el('div', { class: 'name', title: group.title }, el('strong', { text: group.title }), el('span', { text: about })));
}
const likedTile = () => el('li', {},
    el('button', { type: 'button', class: 'open', 'aria-label': 'Liked Songs', onclick: () => openPage('liked', '') }),
    el('span', { class: 'cover hearts' }, icon('liked')),
    el('div', { class: 'name' }, el('strong', { text: 'Liked Songs' }), el('span', { text: 'Your collection' })));

const isCurrent = (song) => state.spotifyNow.item?.uri === song.uri;
const isPlaying = () => ['playing', 'buffering'].includes(state.spotifyNow.status);

// play starts with this song. With an album, its picture is already at the top.
function songRow(song, { number, play, inAlbum = false, liked = false }) {
    const press = () => (isCurrent(song) && state.spotifyNow.active ? control('toggle') : play());
    const openMore = (event, at) => openMenu(at, songMenu(song, play, liked));
    const row = el('li', { data: { uri: song.uri }, oncontextmenu: (event) => { event.preventDefault(); openMore(event, event); } },
        el('button', { type: 'button', class: 'start', onclick: press }, el('span', { text: number }), icon('play')),
        !inAlbum && cover(song.cover),
        el('div', { class: 'name', title: `${song.title}\n${song.artist}` },
            el('strong', { text: song.title }),
            el('span', {}, song.explicit && el('span', { class: 'explicit', text: 'E', title: 'Explicit' }), song.artist)),
        !inAlbum && (song.albumId
            ? el('button', { type: 'button', class: 'album', text: song.album, onclick: () => openPage('album', song.albumId) })
            : el('span', { class: 'album', text: song.album })),
        el('span', { class: 'time', text: formatTime(song.duration) }),
        iconButton('more', 'More', (event) => openMore(event, event.currentTarget)));
    row.addEventListener('dblclick', (event) => { if (!event.target.closest('button')) play(); });
    mark(row);
    return row;
}

function songMenu(song, play, liked) {
    const isSong = song.uri.startsWith('spotify:track:');
    return [
        { icon: 'play', text: 'Play', run: play },
        { icon: 'queue', text: 'Add to queue', run: async () => { if (await attempt('spotifyQueue', { uri: song.uri }) !== undefined) toast(`${song.title} was added to the queue`); } },
        Boolean(song.albumId) && { icon: 'albums', text: 'Show the album', run: () => openPage('album', song.albumId) },
        Boolean(song.artistId) && { icon: 'artists', text: 'Show the artist', run: () => openPage('artist', song.artistId) },
        null,
        isSong && (liked ? { icon: 'liked', text: 'Remove from Liked Songs', run: () => like(song, false) } : { icon: 'like', text: 'Add to Liked Songs', run: () => like(song, true) }),
        { icon: 'spotify', text: 'Open in Spotify', run: () => browse(song.link) },
    ];
}

async function like(song, liked) {
    try {
        await call('spotifyLike', { uri: song.uri, liked });
    } catch (error) {
        toast(error.message);
        return;
    }
    toast(liked ? 'Added to your Liked Songs' : 'Removed from your Liked Songs');
    known.delete('liked:');
    if (keyNow() === 'liked:' && isOpen()) load('liked:');
}

// Shows which one is playing.
function mark(row) {
    const playing = state.spotifyNow.item?.uri === row.dataset.uri;
    const button = row.querySelector('.start');
    const runs = playing && isPlaying();
    row.classList.toggle('playing', playing);
    button.querySelector('svg').replaceWith(icon(runs ? 'pause' : 'play'));
    button.title = runs ? 'Pause' : 'Play';
    button.setAttribute('aria-label', `${runs ? 'Pause' : 'Play'} ${row.querySelector('strong').textContent}`);
}
let marked = '';
function markAll() {
    const now = `${state.spotifyNow.item?.uri} ${isPlaying()}`;
    if (now === marked) return;
    marked = now;
    for (const row of $('spotify-content').querySelectorAll('li[data-uri]')) mark(row);
}

// --- Pages ---
function playWhole(head, shuffle) {
    return async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        await attempt('spotifyPlay', { uri: head.uri, shuffle });
        button.disabled = false;
    };
}
function headOf(head, { total, hidden }) {
    const kind = { playlist: 'Playlist', album: 'Album', artist: 'Artist', liked: 'Playlist' }[head.kind];
    const count = ['playlist', 'album', 'liked'].includes(head.kind) && !hidden ? plural(total, 'song') : null;
    return el('div', { class: 'detail' },
        iconButton('back', 'Back', goBack),
        head.kind === 'liked' ? el('span', { class: 'cover hearts' }, icon('liked')) : cover(head.cover, { album: 'albums', playlist: 'playlists', artist: 'artists' }[head.kind]),
        el('div', {},
            el('h2', { text: head.title }),
            el('p', { text: [kind, head.about, head.year, count].filter(Boolean).join(' · ') }),
            el('div', { class: 'detail-buttons' },
                el('button', { type: 'button', class: 'primary', disabled: total === 0 && !hidden && head.kind !== 'artist', onclick: playWhole(head, false) }, icon('play'), 'Play'),
                el('button', { type: 'button', disabled: total === 0 && !hidden && head.kind !== 'artist', onclick: playWhole(head, true) }, icon('shuffle'), 'Shuffle'),
                iconButton('spotify', 'Open in Spotify', () => browse(head.link)))));
}

function songList(page, songs) {
    const { kind, uri } = page.head;
    return songs.map((song) => songRow(song, {
        number: song.at + 1, inAlbum: kind === 'album', liked: kind === 'liked', play: () => attempt('spotifyPlay', { uri, at: song.at }),
    }));
}

// Loads what follows when it comes into view.
const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) entries[0].target.click(); }, { root: $('main'), rootMargin: '700px' });
function moreButton(key, page, list, rowsOf) {
    const button = el('button', { type: 'button', class: 'more', text: 'Show more' });
    button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        const [kind, id] = key.split(':');
        try {
            const next = await call('spotifyPage', { kind, id: id || null, offset: page.next });
            page.next = next.next;
            for (const name of ['songs', 'groups']) page[name]?.push(...next[name]);
            list.append(...rowsOf(next));
            button.disabled = false;
            watcher.unobserve(button);
            if (page.next === null) button.remove();
            else watcher.observe(button); // It may still be in view
        } catch (error) {
            button.disabled = false;
            toast(error.message);
        }
    });
    watcher.observe(button);
    return button;
}

function pageContent(key) {
    const entryOf = known.get(key);
    const back = current.view === 'spotify-page' && el('div', { class: 'detail' }, iconButton('back', 'Back', goBack));
    if (!entryOf) return [back, el('p', { class: 'loading-text', text: 'Asking Spotify…' })];
    if (entryOf.error) {
        const problem = empty('That did not work', entryOf.error, 'spotify');
        problem.append(el('button', { type: 'button', text: 'Try again', onclick: () => { known.delete(key); render(); load(key); } }));
        return [back, problem];
    }
    const { page } = entryOf;
    const result = [page.head && headOf(page.head, page)];
    if (page.hidden) result.push(el('p', { class: 'loading-text', text: 'Spotify does not tell other apps which songs are in here, but it can be played.' }));
    if (page.songs?.length) {
        const list = el('ul', { class: 'items rows' }, ...songList(page, page.songs));
        result.push(list, page.next !== null && moreButton(key, page, list, (next) => songList(page, next.songs)));
    }
    if (page.groups) {
        const list = grid(page.groups);
        if (key === 'playlists:') list.prepend(likedTile());
        else if (!page.groups.length) result.push(empty('No albums yet', 'Albums you save at Spotify show up here.', 'albums'));
        result.push(list, page.next !== null && moreButton(key, page, list, (next) => next.groups.map(tile)));
    }
    if (page.songs && !page.songs.length && !page.hidden) result.push(empty('No songs', 'There is nothing in here that can be played.'));
    return result;
}

function home() {
    if (found) {
        const { songs, albums, artists, playlists, text } = found;
        const any = [songs, albums, artists, playlists].some((list) => list.length);
        const section = (title, list, content) => (list.length ? [el('h3', { text: title }), content(list)] : []);
        return [
            el('div', { class: 'head small' }, el('h3', { text: any ? `Found for “${text}”` : `Nothing found for “${text}”` }), el('button', { type: 'button', text: 'Show my music', onclick: closeSearch })),
            ...section('Songs', songs, () => el('ul', { class: 'items rows' }, ...songs.map((song, i) => songRow(song, { number: i + 1, play: () => attempt('spotifyPlay', { songs: songs.slice(i).map(({ uri }) => uri) }) })))),
            ...section('Artists', artists, grid),
            ...section('Albums', albums, grid),
            ...section('Playlists', playlists, grid),
        ];
    }
    const choice = (value, text) => {
        const input = el('input', { type: 'radio', name: 'spotify-tab', value, onchange: () => { tab = remember('spotifyTab', value); render(); load(keyNow()); } });
        input.checked = tab === value;
        return el('label', {}, input, el('span', { text }));
    };
    return [el('div', { class: 'switch spotify-tabs', role: 'radiogroup', 'aria-label': 'Show' }, choice('playlists', 'Playlists'), choice('albums', 'Albums')), ...pageContent(keyNow())];
}
function closeSearch() {
    found = null;
    $('spotify-search').value = '';
    render();
    load(keyNow());
}

// Typed text would get lost if everything was made again for every bit of news.
let shape = '';
const shapeNow = () => JSON.stringify([stepNow(), state.spotify.state, state.spotify.error, state.spotify.player.state === 'pair' && (state.spotify.player.message ?? 'pair')]);
function render() {
    if (!isOpen()) return;
    const connected = isConnected();
    const { supported, state: signedIn, clientId } = state.spotify;
    watcher.disconnect();
    $('spotify-form').hidden = current.view !== 'spotify';
    $('spotify-form').querySelector('.search').hidden = !connected;
    $('spotify-more').hidden = !clientId;
    shape = shapeNow();
    marked = '';
    $('spotify-content').replaceChildren(...(supported === false
        ? [empty('Spotify does not work on this computer', 'Spotify only has its player for Windows and for Macs with an Apple chip.', 'spotify')]
        : !connected ? steps()
        : current.view === 'spotify-page' ? pageContent(current.key)
        : home()).filter(Boolean));
    renderPlayer();
}

// Shows what is known at once, and asks again if it isn't new.
async function load(key) {
    if (!isConnected() || (key === keyNow() && current.view === 'spotify' && found)) return;
    const before = known.get(key);
    if (before?.page && Date.now() - before.at < OLD) return;
    const [kind, id] = key.split(':');
    const user = state.spotify.user?.id;
    const entryOf = await call('spotifyPage', { kind, id: id || null }).then((page) => ({ page, at: Date.now() }), (error) => ({ error: error.message }));
    if (user !== state.spotify.user?.id || (entryOf.error && before?.page)) return;
    known.delete(key);
    known.set(key, entryOf);
    if (known.size > KEPT) known.delete(known.keys().next().value);
    if (isOpen() && key === keyNow()) render();
}

$('spotify-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = $('spotify-search').value.trim();
    if (!text) {
        closeSearch();
        return;
    }
    $('spotify-content').classList.add('loading');
    try {
        found = { text, ...await call('spotifySearch', { text }) };
        render();
    } catch (error) {
        toast(error.message);
    }
    $('spotify-content').classList.remove('loading');
});
$('spotify-search').addEventListener('input', () => { if (!$('spotify-search').value && found) closeSearch(); });
$('spotify-more').addEventListener('click', (event) => openMenu(event.currentTarget, [
    isConnected() && { icon: 'retry', text: 'Load everything again', run: () => { known.clear(); found = null; $('spotify-search').value = ''; render(); call('spotifyRefresh').then(() => load(keyNow())); } },
    isConnected() && { icon: 'spotify', text: 'Open Spotify', run: () => browse('https://open.spotify.com') },
    { icon: 'close', text: 'Disconnect Spotify', danger: true, run: disconnect },
]));
async function disconnect() {
    const name = state.spotify.user?.name;
    if (!await ask({ title: 'Disconnect Spotify?', text: `Ripflow forgets ${name ? `the account of ${name}` : 'your account'} and your keys. Nothing changes at Spotify.`, yes: 'Disconnect' })) return;
    leave();
    await attempt('spotifySignOut');
}

onView(({ view }) => {
    if (view !== 'spotify' && view !== 'spotify-page') return;
    render();
    call('spotifyStart').catch(() => {});
    load(keyNow());
});

let user = null;
on('spotify', ({ state: signedIn, user: now, hasKey, player }) => {
    if (player.state === 'ready' && !paired) paired = remember('spotifyPaired', true);
    if (!hasKey && paired) paired = remember('spotifyPaired', false);
    if (signedIn !== 'on' || now?.id !== user) {
        known.clear();
        found = null;
        $('spotify-search').value = '';
    }
    user = now?.id ?? null;
    if (!isOpen()) return;
    if (shapeNow() === shape) renderPlayer();
    else {
        render();
        load(keyNow());
    }
});

// --- The player ---
let inUse = false;
let wasPlaying = false;
let dragging = false;
const control = (name, value) => attempt('spotifyControl', { name, value });
const nowAt = () => {
    const { position = 0, at = 0, speed = 0, item, status } = state.spotifyNow;
    return Math.min(item?.duration || Infinity, Math.max(0, position + (status === 'playing' ? ((Date.now() - at) / 1000) * speed : 0)));
};

function seekTo(seconds) {
    // Shown at once, and then as Spotify says.
    Object.assign(state.spotifyNow, { position: seconds, at: Date.now() });
    showTime();
    control('seek', seconds);
}
let quiet = null; // How loud it was before muting
function setVolume(value) {
    state.spotifyNow.volume = Math.min(100, Math.max(0, Math.round(value)));
    renderVolume();
    control('volume', state.spotifyNow.volume);
}
function showNow(open = $('stream-now').hidden) {
    if (open && !inUse) return;
    $('stream-now').hidden = !open;
    document.body.classList.toggle('now-open', open);
    if (!open) return;
    renderQueue();
    $('stream-close').focus({ focusVisible: false });
}
function leave() {
    if (isPlaying()) control('pause');
    inUse = false;
    showNow(false);
    useOther(null);
    renderNow();
}

const CONTROLS = {
    toggle: () => control('toggle'),
    next: () => control('next'),
    previous: () => control('previous'),
    seekBy: (seconds) => seekTo(Math.min((state.spotifyNow.item?.duration ?? 1) - 1, Math.max(0, nowAt() + seconds))),
    changeVolume: (step) => { quiet = null; setVolume(state.spotifyNow.volume + step * 100); },
    toggleMute() {
        const { volume } = state.spotifyNow;
        setVolume(volume ? 0 : quiet || 50);
        quiet = volume || null;
    },
    shuffle: () => control('shuffle', !state.spotifyNow.shuffle),
    repeat: () => control('repeat', { off: 'context', context: 'track', track: 'off' }[state.spotifyNow.repeat]),
    like() {
        const { item, liked } = state.spotifyNow;
        if (item?.uri.startsWith('spotify:track:')) like(item, !liked);
    },
    open: () => browse(`https://open.spotify.com/${state.spotifyNow.item.uri.split(':').slice(1).join('/')}`),
    showNow,
    stop: leave,
    // For the other player
    pause: () => { if (isPlaying()) control('pause'); },
    leave() {
        if (isPlaying()) control('pause');
        inUse = false;
        showNow(false);
        renderNow();
    },
    now: () => {
        const { item, liked } = state.spotifyNow;
        return { title: item?.title, artist: item?.artist, liked, paused: !isPlaying(), at: nowAt() };
    },
};
for (const button of document.querySelectorAll('[data-spotify]')) button.addEventListener('click', () => CONTROLS[button.dataset.spotify]());
$('stream-open').addEventListener('click', () => showNow());
$('stream-close').addEventListener('click', () => showNow(false));
const each = (name, icons, label, pressed) => {
    for (const button of document.querySelectorAll(`[data-spotify="${name}"]`)) {
        setIcon(button, icons, label);
        if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
    }
};
each('previous', 'previous', 'Previous');
each('next', 'next', 'Next');

function renderNow() {
    const { item, shuffle, repeat, liked } = state.spotifyNow;
    $('stream').hidden = !inUse || !item;
    if (!item) return;
    for (const [name, artist, art] of [['stream-title', 'stream-artist', 'stream-art'], ['stream-big-title', 'stream-big-artist', 'stream-big']]) {
        $(name).textContent = item.title;
        $(artist).textContent = [item.artist, art === 'stream-big' && item.album].filter(Boolean).join(' · ');
        $(art).hidden = !item.cover;
        const src = item.cover && pictureUrl(item.cover);
        if (src && $(art).getAttribute('src') !== src) $(art).src = src;
    }
    each('toggle', isPlaying() ? 'pause' : 'play', isPlaying() ? 'Pause' : 'Play');
    each('shuffle', 'shuffle', shuffle ? 'Shuffle is on' : 'Shuffle', Boolean(shuffle));
    each('repeat', repeat === 'track' ? 'repeat-one' : 'repeat', { off: 'Repeat', context: 'Repeats everything', track: 'Repeats this song' }[repeat] ?? 'Repeat', repeat !== 'off');
    each('like', liked ? 'liked' : 'like', liked ? 'Remove from Liked Songs' : 'Add to Liked Songs', Boolean(liked));
    for (const button of document.querySelectorAll('[data-spotify="like"]')) button.hidden = !item.uri.startsWith('spotify:track:');
    renderVolume();
    showTime();
    renderQueue();
}
function renderVolume() {
    const { volume } = state.spotifyNow;
    if (!$('stream-volume').matches(':active')) $('stream-volume').value = volume;
    $('stream-volume').style.setProperty('--at', `${$('stream-volume').value}%`);
    each('toggleMute', volume ? 'volume' : 'muted', volume ? 'Mute' : 'Unmute');
}
function showTime(now = nowAt()) {
    const total = state.spotifyNow.item?.duration || 0;
    const at = total ? now / total : 0;
    for (const node of document.querySelectorAll('[data-spotify-now]')) node.textContent = formatTime(Math.floor(now));
    for (const node of document.querySelectorAll('[data-spotify-total]')) node.textContent = total ? formatTime(total) : '';
    for (const node of document.querySelectorAll('[data-spotify-seek]')) {
        if (!dragging) node.value = at * 1000;
        node.style.setProperty('--at', `${at * 100}%`);
    }
}
function renderQueue() {
    if ($('stream-now').hidden) return;
    const { queue } = state.spotifyNow;
    $('stream-queue').replaceChildren(...queue.map((item) => el('li', {},
        cover(item.cover),
        el('div', { class: 'name' }, el('strong', { text: item.title }), el('span', { text: item.artist })),
        el('span', { class: 'time', text: item.duration ? formatTime(item.duration) : '' }))));
}

for (const node of document.querySelectorAll('[data-spotify-seek]')) {
    const time = () => (node.value / 1000) * (state.spotifyNow.item?.duration ?? 0);
    node.addEventListener('input', () => {
        dragging = true;
        showTime(time());
    });
    node.addEventListener('change', () => {
        dragging = false;
        seekTo(time());
    });
}
let waiting = null;
$('stream-volume').addEventListener('input', () => {
    quiet = null;
    state.spotifyNow.volume = Number($('stream-volume').value);
    renderVolume();
    waiting ??= setTimeout(() => {
        waiting = null;
        control('volume', Number($('stream-volume').value));
    }, 120);
});
setInterval(() => { if (inUse && isPlaying() && !dragging && !document.hidden) showTime(); }, 250);

let told = '';
on('spotifyNow', ({ item, active, liked }) => {
    const playing = isPlaying() && active && Boolean(item);
    // Only when it starts. After something else was played, it may take a moment until it has stopped.
    if (playing && !wasPlaying) {
        inUse = true;
        useOther(CONTROLS);
    } else if (inUse && (!item || !active)) leave();
    wasPlaying = playing;
    renderNow();
    markAll();
    const now = `${inUse} ${item?.uri} ${item?.title} ${playing} ${liked}`;
    if (now !== told && inUse) tellApp();
    told = now;
});
