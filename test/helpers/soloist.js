// A stand-in for Soloist: takes the same arguments, and talks the same way. What Spotify would tell it
// comes from a small page: POST /play with a context_uri or uris, or /pair.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const DATA = option('--data-dir');
const keyFile = path.join(DATA, 'key');
const pairFile = path.join(DATA, 'paired');

if (args[0] === 'setup-api-key') {
    const key = fs.readFileSync(0, 'utf8').trim();
    if (key.startsWith('wrong')) {
        process.stderr.write('The key is not valid\n');
        process.exit(1);
    }
    fs.writeFileSync(keyFile, key);
    process.exit(0);
}
if (!fs.existsSync(keyFile)) {
    process.stderr.write('No key\n');
    process.exit(2);
}

const now = { position: 0, at: Date.now(), status: 'idle', volume: Number(option('--initial-volume')), shuffle: false, repeat: 'off', active: false, songs: [], index: 0, context: null };
const sockets = new Set();
const number = (uri) => Number(/\d+$/.exec(uri)[0]);
const entity = (uri) => {
    const n = number(uri);
    return {
        uri, entity_type: 'track', decorations: {
            identity: { name: `Song ${n}` }, creators: [{ entity: { decorations: { identity: { name: 'The Testers' } } } }], playback: { duration_ms: 180_000 + n * 1000 },
            parent: { entity: { uri: `spotify:album:album${n % 5}`, decorations: { identity: { name: `Album ${n % 5}` }, visual_identity: { cover: [{ size: 'small', url: 'https://i.scdn.co/image/small' }, { size: 'large', url: `https://i.scdn.co/image/album${n % 5}640` }] } } } },
        },
    };
};
const place = () => ({ position_ms: now.position + (now.status === 'playing' ? Date.now() - now.at : 0), timestamp_ms: Date.now(), speed: now.status === 'playing' ? 1 : 0 });
const state = () => ({
    type: 'playback_state', item: now.songs.length ? entity(now.songs[now.index]) : null, context: { uri: now.context }, status: now.status, volume: now.volume, is_active: now.active,
    position: place(), options: { shuffle: now.shuffle, repeat: now.repeat },
});
const auth = () => ({ type: 'auth_state', logged_in: fs.existsSync(pairFile), is_active: now.active });
const queue = () => ({ type: 'queue_changed', upcoming: now.songs.slice(now.index + 1, now.index + 20).map((uri) => ({ item: entity(uri) })) });

function frame(text) {
    const data = Buffer.from(text);
    const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
    return Buffer.concat([head, data]);
}
const send = (...messages) => { for (const socket of sockets) for (const message of messages) socket.write(frame(JSON.stringify(message))); };
function go(index) {
    Object.assign(now, { index: Math.min(now.songs.length - 1, Math.max(0, index)), position: 0, at: Date.now(), status: 'playing' });
    send(state(), queue());
}
function status(next) {
    Object.assign(now, { position: place().position_ms, at: Date.now(), status: next });
    send({ type: 'playback_changed', status: next });
}
const COMMANDS = {
    activate: () => { now.active = true; send({ type: 'device_changed', is_active: true }); },
    play: () => status('playing'),
    pause: () => status('paused'),
    skip_next: () => go(now.index + 1),
    skip_prev: () => go(now.index - 1),
    seek: ({ position_ms: ms }) => { Object.assign(now, { position: ms, at: Date.now() }); send({ type: 'position_sync', position: place() }); },
    set_volume: ({ volume }) => { now.volume = volume; send({ type: 'volume_changed', volume }); },
    set_shuffle: ({ enabled }) => { now.shuffle = enabled; send({ type: 'options_changed', options: { shuffle: now.shuffle, repeat: now.repeat } }); },
    set_repeat_track: ({ enabled }) => { now.repeat = enabled ? 'track' : 'off'; send({ type: 'options_changed', options: { shuffle: now.shuffle, repeat: now.repeat } }); },
    set_repeat_context: ({ enabled }) => { if (enabled || now.repeat === 'context') now.repeat = enabled ? 'context' : 'off'; send({ type: 'options_changed', options: { shuffle: now.shuffle, repeat: now.repeat } }); },
    add_to_queue: ({ uri }) => { now.songs.splice(now.index + 1, 0, uri); send(queue()); },
};

const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (request.url === '/pair') {
        fs.writeFileSync(pairFile, '');
        send(auth());
    } else if (request.url === '/play') {
        const { context_uri: context = null, uris, offset } = JSON.parse(body);
        now.context = context;
        now.songs = uris ?? Array.from({ length: 30 }, (_, n) => `spotify:track:track${n}`);
        go(offset?.position ?? 0);
    } else if (request.url === '/quit') process.exit(0);
    response.end();
});
server.on('upgrade', (request, socket) => {
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let rest = Buffer.alloc(0);
    socket.on('data', (data) => {
        rest = Buffer.concat([rest, data]);
        // Everything that comes here is short.
        while (rest.length >= 6) {
            const long = (rest[1] & 127) === 126;
            const size = long ? rest.readUInt16BE(2) : rest[1] & 127;
            const start = long ? 4 : 2;
            if (rest.length < start + 4 + size) return;
            const mask = rest.subarray(start, start + 4);
            const text = Buffer.from(rest.subarray(start + 4, start + 4 + size).map((byte, i) => byte ^ mask[i % 4])).toString();
            const kind = rest[0] & 15;
            rest = rest.subarray(start + 4 + size);
            if (kind === 8) socket.end();
            if (kind !== 1) continue;
            const { command, ...fields } = JSON.parse(text);
            fs.appendFileSync(path.join(DATA, 'commands'), `${text}\n`);
            COMMANDS[command]?.(fields);
        }
    });
    socket.write(frame(JSON.stringify(auth())));
    socket.write(frame(JSON.stringify(state())));
});
server.listen(0, '127.0.0.1', () => {
    fs.writeFileSync(path.join(DATA, 'soloist.pid'), String(process.pid));
    fs.writeFileSync(path.join(DATA, 'ws.port'), String(server.address().port));
});
