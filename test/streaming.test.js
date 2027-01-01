const { until } = require('./helpers/setup');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { createSpotify } = require('./helpers/spotify');

const spotify = createSpotify();
const DATA = path.join(process.env.RIPFLOW_DATA, 'soloist');
const CLIENT = '0123456789abcdef0123456789abcdef';
const opened = [];
let streaming;
let start;

const status = () => streaming.topics.spotify();
const now = () => streaming.topics.spotifyNow();
const { api } = new Proxy({}, { get: () => new Proxy({}, { get: (_, name) => (body = {}) => streaming.api[name](body) }) });
const saved = () => JSON.parse(fs.readFileSync(path.join(process.env.RIPFLOW_DATA, 'spotify.json'), 'utf8'));
const tell = (what, body) => fetch(`http://127.0.0.1:${fs.readFileSync(path.join(DATA, 'ws.port'), 'utf8')}/${what}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
const commands = () => fs.readFileSync(path.join(DATA, 'commands'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const last = () => spotify.asked.at(-1);
const lastPlay = () => JSON.parse(spotify.asked.findLast(({ path: address }) => address.endsWith('/play')).body);

before(async () => {
    process.env.RIPFLOW_SPOTIFY = await spotify.listen();
    process.env.RIPFLOW_SOLOIST = JSON.stringify([process.execPath, path.join(__dirname, 'helpers', 'soloist.js')]);
    const { createStreaming } = require('../src/streaming');
    start = () => createStreaming({
        broadcast() {}, volume: () => 0.5,
        system: { open: (url) => opened.push(url), protect: (text) => `secret ${text}`, unprotect: (text) => text.slice(7) },
    });
    streaming = start();
    spotify.onPlay = (body) => tell('play', body);
});
after(() => {
    streaming.close();
    spotify.close();
});

test('signs in through the browser', async () => {
    assert.throws(() => api.spotifyClient({ id: 'something' }), /32/);
    await assert.rejects(api.spotifySignIn(), /client ID first/);
    api.spotifyClient({ id: ` ${CLIENT} ` });

    spotify.denied = true;
    await api.spotifySignIn();
    assert.strictEqual(status().state, 'waiting');
    await fetch(opened.at(-1));
    assert.match(status().error, /did not allow/);
    assert.strictEqual(status().state, 'off');
    spotify.denied = false;

    await api.spotifySignIn();
    // Someone else on this computer can't end it.
    const redirect = new URL(opened.at(-1)).searchParams.get('redirect_uri');
    assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    assert.strictEqual((await fetch(`${redirect}?code=x&state=y`)).status, 404);
    assert.match(await (await fetch(opened.at(-1))).text(), /Connected/);
    assert.deepStrictEqual([status().state, status().error, status().user], ['on', null, { id: 'user1', name: 'Test User' }]);
    assert.strictEqual(saved().token, `secret ${spotify.refresh}`);
    await assert.rejects(fetch(redirect));
});

test('shows playlists, albums and songs', async () => {
    const lists = await api.spotifyPage({ kind: 'playlists' });
    assert.deepStrictEqual([lists.groups.length, lists.total, lists.next], [50, 60, 50]);
    assert.strictEqual((await api.spotifyPage({ kind: 'playlists', offset: 50 })).next, null);
    assert.deepStrictEqual(lists.groups[1], { kind: 'playlist', id: 'list1', uri: 'spotify:playlist:list1', title: 'Playlist 1', about: 'Someone', count: 130, cover: 'https://i.scdn.co/image/list1300', link: 'https://open.spotify.com/playlist/list1' });

    const list = await api.spotifyPage({ kind: 'playlist', id: 'list1', offset: 100 });
    assert.deepStrictEqual([list.head.title, list.songs.length, list.songs[0].at, list.next], ['Playlist 1', 30, 100, null]);
    assert.strictEqual((await api.spotifyPage({ kind: 'playlist', id: 'list8' })).songs.length, 100);
    assert.strictEqual((await api.spotifyPage({ kind: 'playlist', id: 'list9' })).hidden, true);

    const liked = await api.spotifyPage({ kind: 'liked' });
    // Files from the user's computer can't be played, but count.
    assert.deepStrictEqual([liked.songs.length, liked.songs[2].at, liked.next], [49, 3, 50]);

    const album = await api.spotifyPage({ kind: 'album', id: 'album3' });
    assert.deepStrictEqual([album.head.year, album.songs[0].album, album.songs[0].cover], ['2013', 'Album 3', 'https://i.scdn.co/image/album364']);
    const artist = await api.spotifyPage({ kind: 'artist', id: 'artist1' });
    assert.deepStrictEqual([artist.head.title, artist.groups.length, artist.next], ['The Testers', 10, 10]);
    const found = await api.spotifySearch({ text: 'a & b' });
    assert.deepStrictEqual([found.songs.length, found.playlists.length], [2, 1]);
    assert.match(last().path, /q=a\+%26\+b/);

    assert.throws(() => api.spotifyPage({ kind: 'constructor' }), /does not know/);
    assert.throws(() => api.spotifyPage({ kind: 'album', id: '../me' }), /does not know/);
});

test('asks for the same thing only once in a while', async () => {
    const before = spotify.asked.length;
    await api.spotifyPage({ kind: 'playlists' });
    assert.strictEqual(spotify.asked.length, before);
    api.spotifyRefresh();
    await api.spotifyPage({ kind: 'playlists' });
    assert.strictEqual(spotify.asked.length, before + 1);
});

test('gets a new token once, and waits when Spotify says so', async () => {
    api.spotifyRefresh();
    spotify.access = 'ended';
    const old = spotify.refresh;
    await Promise.all(['liked', 'albums', 'playlists'].map((kind) => api.spotifyPage({ kind })));
    assert.strictEqual(spotify.asked.filter(({ body }) => body.includes(`refresh_token=${old}`)).length, 1);
    assert.strictEqual(saved().token, `secret ${spotify.refresh}`);

    api.spotifyRefresh();
    spotify.failures.push({ status: 429, headers: { 'Retry-After': '1' } });
    await api.spotifyPage({ kind: 'liked' });
    api.spotifyRefresh();
    spotify.failures.push({ status: 429, reason: 'QUOTA_EXCEEDED' });
    await assert.rejects(api.spotifyPage({ kind: 'liked' }), /too much/);
    spotify.failures.push({ status: 403, reason: 'PREMIUM_REQUIRED' });
    await assert.rejects(api.spotifyPage({ kind: 'liked' }), /Premium/);
});

test('starts the player after the key was entered', async () => {
    assert.strictEqual(status().hasKey, false);
    await assert.rejects(api.spotifyPlay({ uri: 'spotify:album:album1' }), /Finish setting up/);
    await assert.rejects(api.spotifyKey({ key: 'two words' }), /not a key/);
    await assert.rejects(api.spotifyKey({ key: 'wrong-key' }), /not valid/);
    assert.strictEqual(status().hasKey, false);
    await api.spotifyKey({ key: 'right-key' });
    await until(() => status().player.state === 'pair');
    await assert.rejects(api.spotifyPlay({ uri: 'spotify:album:album1' }), /Choose Ripflow/);
    // Another key can be entered, as Soloist doesn't check it at first.
    await api.spotifyForgetKey();
    assert.strictEqual(status().hasKey, false);
    await api.spotifyKey({ key: 'right-key' });
    await until(() => status().player.state === 'pair');
    await tell('pair');
    await until(() => status().player.state === 'ready');
    assert.strictEqual(now().volume, 50);
});

test('plays and controls it', async () => {
    await api.spotifyPlay({ uri: 'spotify:playlist:list1', at: 4, shuffle: false });
    assert.deepStrictEqual(lastPlay(), { context_uri: 'spotify:playlist:list1', offset: { position: 4 } });
    await until(() => now().status === 'playing' && now().queue.length);
    const { item, active, context } = now();
    assert.deepStrictEqual([item.title, item.artist, item.album, item.duration, item.cover], ['Song 4', 'The Testers', 'Album 4', 184, 'https://i.scdn.co/image/album4640']);
    assert.deepStrictEqual([active, context], [true, 'spotify:playlist:list1']);

    api.spotifyControl({ name: 'next' });
    await until(() => now().item.title === 'Song 5');
    api.spotifyControl({ name: 'seek', value: 60 });
    await until(() => now().position >= 60);
    api.spotifyControl({ name: 'toggle' });
    await until(() => now().status === 'paused');
    assert.ok(now().position >= 60 && now().position < 62);
    // Pausing twice doesn't start it again.
    const count = commands().length;
    streaming.pause();
    assert.strictEqual(commands().length, count);
    api.spotifyControl({ name: 'repeat', value: 'context' });
    await until(() => now().repeat === 'context');
    api.spotifyControl({ name: 'repeat', value: 'track' });
    await until(() => now().repeat === 'track');
    api.spotifyControl({ name: 'volume', value: 400 });
    await until(() => now().volume === 100);
    await api.spotifyQueue({ uri: 'spotify:track:track20' });
    await until(() => now().queue[0].title === 'Song 20');
    assert.throws(() => api.spotifyControl({ name: 'constructor' }), /Unknown/);
    await assert.rejects(api.spotifyPlay({ uri: 'https://example.com' }), /does not know/);
});

test('plays liked songs and single ones, and likes them', async () => {
    await api.spotifyPlay({ at: 3 });
    const { uris } = lastPlay();
    assert.deepStrictEqual([uris.length, uris[0]], [100, 'spotify:track:track3']);
    await api.spotifyPlay({ songs: ['spotify:track:track1'] });
    await until(() => now().item?.title === 'Song 1' && now().liked);
    await api.spotifyLike({ uri: 'spotify:track:track1', liked: false });
    assert.deepStrictEqual([now().liked, last().method], [false, 'DELETE']);
});

test('notices when the player ends, and starts it again', async () => {
    await tell('quit').catch(() => {});
    await until(() => status().player.state === 'off');
    assert.strictEqual(now().item, null);
    await api.spotifyPlay({ uri: 'spotify:album:album1' });
    await until(() => now().status === 'playing');
});

test('stays connected, and asks again when Spotify ended it', async () => {
    streaming.close();
    streaming = start();
    assert.deepStrictEqual([status().state, status().hasKey], ['on', true]);
    assert.strictEqual((await api.spotifyPage({ kind: 'albums' })).groups.length, 5);
    streaming.close();
    streaming = start();
    spotify.refresh = 'other';
    await assert.rejects(api.spotifyPage({ kind: 'albums' }), /Sign in again/);
    assert.deepStrictEqual([status().state, status().clientId], ['off', CLIENT]);
    assert.match(status().error, /sign in again/);
});

test('forgets everything when it is disconnected', async () => {
    await api.spotifySignOut();
    assert.deepStrictEqual(saved(), { clientId: '', user: null, token: null });
    assert.strictEqual(fs.existsSync(DATA), false);
    assert.strictEqual(status().hasKey, false);
});
