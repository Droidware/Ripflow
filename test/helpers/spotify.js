// A stand-in for Spotify on this computer, with a few songs. Says what it was asked in "asked".
const { createHash } = require('node:crypto');
const http = require('node:http');

const TOTAL = 130;
const images = (name) => [64, 300, 640].map((width) => ({ url: `https://i.scdn.co/image/${name}${width}`, width, height: width }));
const artist = { id: 'artist1', uri: 'spotify:artist:artist1', name: 'The Testers', type: 'artist', images: images('artist') };
const album = (n) => ({
    id: `album${n}`, uri: `spotify:album:album${n}`, name: `Album ${n}`, artists: [artist], release_date: `20${10 + n}-02-03`, images: images(`album${n}`), external_urls: { spotify: `https://open.spotify.com/album/album${n}` },
});
const track = (n) => ({ type: 'track', id: `track${n}`, uri: `spotify:track:track${n}`, name: `Song ${n}`, artists: [artist], album: album(n % 5), duration_ms: 180_000 + n * 1000, explicit: n % 7 === 0, is_local: false });
const list = (n) => ({ id: `list${n}`, uri: `spotify:playlist:list${n}`, name: `Playlist ${n}`, owner: { display_name: 'Someone' }, images: images(`list${n}`), items: { total: TOTAL } });

function createSpotify() {
    const asked = [];
    const codes = new Map();
    const liked = new Set(['spotify:track:track1']);
    let count = 0;
    const spotify = { asked, access: null, refresh: null, expires: 3600, failures: [], port: null };

    const part = (url, total, make) => {
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 20);
        const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => make(offset + i));
        return { items, total, offset, limit, next: offset + limit < total ? 'more' : null };
    };
    const answers = {
        '/me': () => ({ id: 'user1', display_name: 'Test User' }),
        '/me/playlists': (url) => part(url, 60, list),
        '/me/albums': (url) => part(url, 5, (n) => ({ album: album(n) })),
        '/me/tracks': (url) => part(url, TOTAL, (n) => ({ track: n === 2 ? { ...track(n), is_local: true } : track(n) })),
        '/me/library/contains': (url) => url.searchParams.get('uris').split(',').map((uri) => liked.has(uri)),
        '/search': () => ({ tracks: { items: [track(1), track(2)] }, albums: { items: [album(1)] }, artists: { items: [artist] }, playlists: { items: [null, list(1)] } }),
        '/artists/artist1': () => artist,
        '/artists/artist1/albums': (url) => part(url, 12, album),
    };
    const find = (url, path) => {
        if (answers[path]) return answers[path](url);
        const [, kind, id, more] = path.split('/');
        const n = Number(/\d+$/.exec(id ?? '')?.[0]);
        if (kind === 'albums') return more ? part(url, 12, (i) => ({ ...track(i), album: undefined })) : album(n);
        if (kind === 'playlists' && !more) return list(n);
        // One by Spotify itself
        if (kind === 'playlists' && n !== 9) return part(url, TOTAL, (i) => (n === 8 ? { track: track(i) } : { item: track(i) }));
        return null;
    };

    const server = http.createServer(async (request, response) => {
        const url = new URL(request.url, 'http://127.0.0.1');
        let body = '';
        for await (const chunk of request) body += chunk;
        const say = (status, data, headers = {}) => response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(data === undefined ? '' : JSON.stringify(data));
        asked.push({ method: request.method, path: url.pathname + url.search, body });
        if (url.pathname === '/authorize') {
            const code = `code${count += 1}`;
            codes.set(code, url.searchParams.get('code_challenge'));
            const back = new URL(url.searchParams.get('redirect_uri'));
            back.search = new URLSearchParams(spotify.denied ? { error: 'access_denied', state: url.searchParams.get('state') } : { code, state: url.searchParams.get('state') });
            response.writeHead(302, { Location: back.href }).end();
            return;
        }
        if (url.pathname === '/api/token') {
            const fields = new URLSearchParams(body);
            const isRight = fields.get('grant_type') === 'refresh_token' ? fields.get('refresh_token') === spotify.refresh
                : codes.get(fields.get('code')) === createHash('sha256').update(fields.get('code_verifier')).digest('base64url');
            if (!isRight) {
                say(400, { error: 'invalid_grant' });
                return;
            }
            count += 1;
            Object.assign(spotify, { access: `access${count}`, refresh: `refresh${count}` });
            say(200, { access_token: spotify.access, refresh_token: spotify.refresh, expires_in: spotify.expires });
            return;
        }
        if (request.headers.authorization !== `Bearer ${spotify.access}`) {
            say(401, { error: { message: 'The access token expired' } });
            return;
        }
        const failure = spotify.failures.shift();
        if (failure) {
            say(failure.status, { error: { message: 'No', reason: failure.reason } }, failure.headers);
            return;
        }
        const path = url.pathname.replace('/v1', '');
        if (request.method === 'GET') {
            const data = find(url, path);
            say(data ? 200 : 404, data ?? { error: { message: 'Not found' } });
            return;
        }
        if (path === '/me/library') for (const uri of url.searchParams.get('uris').split(',')) liked[request.method === 'PUT' ? 'add' : 'delete'](uri);
        if (path === '/me/player/play') await spotify.onPlay?.(JSON.parse(body));
        // This one answers with something that isn't JSON.
        response.writeHead(200).end(path === '/me/player/play' ? 'ok-1' : '');
    });
    spotify.listen = async (port = 0) => {
        await new Promise((resolve) => { server.listen(port, '127.0.0.1', resolve); });
        spotify.port = server.address().port;
        return `http://127.0.0.1:${spotify.port}`;
    };
    spotify.close = () => {
        server.closeAllConnections();
        server.close();
    };
    return spotify;
}

module.exports = { createSpotify, track };
