// The Spotify tab: what is shown comes from the account, and Soloist plays it.
const { Account } = require('./account');
const { Soloist } = require('./soloist');

const PARTS = { playlists: 50, albums: 50, liked: 50, playlist: 100, album: 50, artist: 10 };
const PLAYED = 100; // Songs without an album or playlist are given to Spotify as a list
const ID = /^[A-Za-z0-9]{1,64}$/;
const URI = /^spotify:(track|album|playlist|artist|episode|show):[A-Za-z0-9]{1,64}$/;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The smallest picture that is still sharp at that size.
function picture(images, size) {
    const sorted = [...(images ?? [])].sort((a, b) => (a.width ?? 640) - (b.width ?? 640));
    return (sorted.find((image) => (image.width ?? 640) >= size) ?? sorted.at(-1))?.url ?? null;
}
const names = (artists) => (artists ?? []).map(({ name }) => name).join(', ');
const linkOf = ({ uri, external_urls: urls }) => urls?.spotify ?? `https://open.spotify.com/${uri.split(':').slice(1).join('/')}`;

// at is the place in the whole album or playlist, where some things can't be played.
const readTrack = (track, at, album = track.album) => ({
    uri: track.uri, title: track.name, artist: names(track.artists ?? [track.show].filter(Boolean)), album: album?.name ?? '', albumId: album?.id ?? null,
    artistId: track.artists?.[0]?.id ?? null, cover: picture(album?.images ?? track.images, 64), duration: track.duration_ms / 1000, explicit: Boolean(track.explicit), at, link: linkOf(track),
});
const readAlbum = (album) => ({ kind: 'album', id: album.id, uri: album.uri, title: album.name, about: names(album.artists), year: album.release_date?.slice(0, 4) ?? '', cover: picture(album.images, 300), link: linkOf(album) });
const readPlaylist = (list) => ({ kind: 'playlist', id: list.id, uri: list.uri, title: list.name, about: list.owner?.display_name ?? '', count: (list.items ?? list.tracks)?.total ?? null, cover: picture(list.images, 300), link: linkOf(list) });
const readArtist = (artist) => ({ kind: 'artist', id: artist.id, uri: artist.uri, title: artist.name, about: '', cover: picture(artist.images, 300), link: linkOf(artist) });

const isSong = (track) => track && !track.is_local && ['track', 'episode'].includes(track.type);

// broadcast tells the window about a topic.
function createStreaming({ broadcast, system = {}, volume }) {
    const account = new Account(system);
    const player = new Soloist();
    let liked = { uri: null, on: false }; // Whether the song that plays is in the liked ones

    account.on('change', () => broadcast('spotify'));
    account.on('done', () => {
        system.focus?.();
        start();
    });
    player.on('change', () => broadcast('spotify'));
    player.on('playing', () => {
        broadcast('spotifyNow');
        checkLiked();
    });

    const isReady = () => account.status.state === 'on' && player.hasKey;
    function start() {
        // What goes wrong is in the status.
        if (isReady()) player.start(volume()).catch(() => {});
    }

    async function checkLiked() {
        const uri = player.now.item?.uri ?? null;
        if (uri === liked.uri) return;
        liked = { uri, on: false };
        if (!uri?.startsWith('spotify:track:') || account.status.state !== 'on') return;
        try {
            const [on] = await account.get(`/me/library/contains?uris=${encodeURIComponent(uri)}`);
            if (liked.uri !== uri) return;
            liked.on = Boolean(on);
            broadcast('spotifyNow');
        } catch { /* The heart stays empty */ }
    }

    // --- What is shown ---
    const part = (kind, offset) => `limit=${PARTS[kind]}&offset=${offset}`;
    async function songsOf(kind, path, offset, read) {
        const answer = await account.get(`${path}?${part(kind, offset)}`);
        const end = offset + answer.items.length;
        return { songs: answer.items.map((entry, i) => read(entry, offset + i)).filter(Boolean), total: answer.total, next: answer.next && answer.items.length ? end : null };
    }
    const pages = {
        async playlists(_, offset) {
            const { items, total, next } = await account.get(`/me/playlists?${part('playlists', offset)}`);
            return { groups: items.filter(Boolean).map(readPlaylist), total, next: next ? offset + items.length : null };
        },
        async albums(_, offset) {
            const { items, total, next } = await account.get(`/me/albums?${part('albums', offset)}`);
            return { groups: items.filter((entry) => entry?.album).map(({ album }) => readAlbum(album)), total, next: next ? offset + items.length : null };
        },
        async liked(_, offset) {
            const found = await songsOf('liked', '/me/tracks', offset, ({ track }, at) => (isSong(track) ? readTrack(track, at) : null));
            return { head: { kind: 'liked', title: 'Liked Songs', uri: null, link: 'https://open.spotify.com/collection/tracks' }, ...found };
        },
        async playlist(id, offset) {
            const head = readPlaylist(await account.get(`/playlists/${id}?fields=id,uri,name,images,owner(display_name),external_urls`));
            try {
                // Older apps get the songs as "track" and newer ones as "item".
                return { head, ...await songsOf('playlist', `/playlists/${id}/items`, offset, (entry, at) => (isSong(entry?.item ?? entry?.track) ? readTrack(entry.item ?? entry.track, at) : null)) };
            } catch (error) {
                if (![403, 404].includes(error.status)) throw error;
                // Spotify's own playlists can still be played.
                return { head, songs: [], total: 0, next: null, hidden: true };
            }
        },
        async album(id, offset) {
            const album = await account.get(`/albums/${id}`);
            return { head: readAlbum(album), ...await songsOf('album', `/albums/${id}/tracks`, offset, (track, at) => readTrack(track, at, album)) };
        },
        async artist(id, offset) {
            const [artist, albums] = await Promise.all([account.get(`/artists/${id}`), account.get(`/artists/${id}/albums?include_groups=album,single&${part('artist', offset)}`)]);
            return { head: readArtist(artist), groups: albums.items.map(readAlbum), total: albums.total, next: albums.next ? offset + albums.items.length : null };
        },
    };

    // --- Playing ---
    async function play(body, shuffle) {
        if (!isReady()) throw new Error('Finish setting up Spotify first');
        await player.start(volume());
        await player.activate();
        // Before it plays, so that it doesn't always begin with the first song.
        if (shuffle !== null) COMMANDS.shuffle(shuffle);
        for (let tries = 0; ; tries += 1) {
            try {
                await account.send('PUT', '/me/player/play', body);
                return;
            } catch (error) {
                // Spotify may take a moment to notice that Soloist is the one that plays now.
                if (error.status !== 404 || tries >= 2) throw error;
                await wait(1000);
            }
        }
    }

    async function likedUris(offset) {
        const uris = [];
        let next = offset;
        while (next !== null && uris.length < PLAYED) {
            const found = await pages.liked(null, next);
            uris.push(...found.songs.map(({ uri }) => uri));
            next = found.next;
        }
        return uris.slice(0, PLAYED);
    }

    const COMMANDS = {
        toggle: () => player.command(player.now.status === 'playing' || player.now.status === 'buffering' ? 'pause' : 'play'),
        pause: () => { if (player.now.status !== 'idle' && player.now.status !== 'paused') player.command('pause'); },
        next: () => player.command('skip_next'),
        previous: () => player.command('skip_prev'),
        seek: (seconds) => player.command('seek', { position_ms: Math.max(0, Math.round(Number(seconds) * 1000)) }),
        volume: (value) => player.command('set_volume', { volume: Math.min(100, Math.max(0, Math.round(Number(value)))) }),
        shuffle: (on) => player.command('set_shuffle', { enabled: Boolean(on) }),
        repeat(mode) {
            player.command('set_repeat_track', { enabled: mode === 'track' });
            player.command('set_repeat_context', { enabled: mode === 'context' });
        },
    };

    const needUri = (uri) => {
        if (!URI.test(uri ?? '')) throw new Error('Spotify does not know this');
        return uri;
    };

    return {
        topics: {
            spotify: () => ({ ...account.status, supported: player.supported, hasKey: player.hasKey, player: player.status }),
            spotifyNow: () => ({ ...player.now, liked: liked.on }),
        },
        api: {
            spotifyClient: ({ id }) => account.setClientId(id),
            spotifySignIn: () => account.signIn(),
            // To enter another client ID
            spotifyForget: () => account.reset(),
            spotifyRefresh: () => account.forgetAnswers(''),
            async spotifySignOut() {
                account.reset();
                await player.reset();
            },
            async spotifyKey({ key }) {
                await player.setKey(key);
                start();
            },
            spotifyForgetKey: () => player.reset(),
            // The tab was opened, so the player gets ready.
            spotifyStart: () => start(),
            spotifyPage({ kind, id = null, offset = 0 }) {
                if (!Object.hasOwn(pages, kind) || (id !== null && !ID.test(id)) || !Number.isInteger(offset) || offset < 0) throw new Error('Spotify does not know this');
                return pages[kind](id, offset);
            },
            async spotifySearch({ text }) {
                const q = String(text ?? '').trim().slice(0, 200);
                const found = await account.get(`/search?${new URLSearchParams({ q, type: 'track,album,artist,playlist', limit: '10' })}`);
                const list = (name) => (found[name]?.items ?? []).filter(Boolean);
                return { songs: list('tracks').map((track, at) => readTrack(track, at)), albums: list('albums').map(readAlbum), artists: list('artists').map(readArtist), playlists: list('playlists').map(readPlaylist) };
            },
            // A whole album, playlist or artist, starting with one of its songs if at is given. Or only
            // the liked songs, or some songs that were found.
            async spotifyPlay({ uri = null, at = null, songs = null, shuffle = null }) {
                let body;
                if (songs) body = { uris: songs.slice(0, PLAYED).map(needUri) };
                else if (uri) body = { context_uri: needUri(uri), ...(Number.isInteger(at) ? { offset: { position: at } } : {}) };
                else {
                    const { total } = await pages.liked(null, 0);
                    if (!total) throw new Error('You have no liked songs yet');
                    // With shuffle, a different part of them plays every time.
                    const from = at ?? (shuffle ? Math.floor(Math.random() * Math.max(1, total - PLAYED + 1)) : 0);
                    body = { uris: await likedUris(from) };
                }
                await play(body, shuffle);
            },
            async spotifyQueue({ uri }) {
                needUri(uri);
                if (player.now.status === 'idle' || !player.now.active) throw new Error('Play something from Spotify first');
                player.command('add_to_queue', { uri });
                return true;
            },
            spotifyControl({ name, value }) {
                if (!Object.hasOwn(COMMANDS, name)) throw new Error('Unknown request');
                COMMANDS[name](value);
            },
            async spotifyLike({ uri, liked: on }) {
                await account.send(on ? 'PUT' : 'DELETE', `/me/library?uris=${encodeURIComponent(needUri(uri))}`);
                account.forgetAnswers('/me/tracks');
                account.forgetAnswers('/me/library');
                if (liked.uri === uri) liked.on = Boolean(on);
                broadcast('spotifyNow');
            },
        },
        // Nobody would know where the music comes from without a window.
        pause() {
            if (player.status.state === 'ready') COMMANDS.pause();
        },
        close() {
            account.close();
            player.close();
        },
    };
}

// Pictures from Spotify are shown as they are, which it asks for.
async function fetchPicture(address) {
    const url = URL.parse(address ?? '');
    if (url?.protocol !== 'https:' || !/(^|\.)(scdn\.co|spotifycdn\.com)$/.test(url.hostname)) throw new Error('Unknown picture');
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error('Could not load the picture');
    return new Response(res.body, { headers: { 'Content-Type': res.headers.get('content-type'), 'Cache-Control': 'max-age=86400' } });
}

module.exports = { createStreaming, fetchPicture };
