const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pipeline } = require('node:stream');

const { version } = require('../package.json');
const { loadAssets } = require('./assets');
const { fetchCover } = require('./covers');
const { openFolder } = require('./desktop');
const { Jobs } = require('./jobs');
const { guessTags, findSongs } = require('./metadata');
const { Settings, Library } = require('./store');
const { getVideoId } = require('./url');
const ytdlp = require('./ytdlp');

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4',
};
const HEADERS = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
};
const TAGS = ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre'];

class BadRequest extends Error {}

async function readBody(req) {
    let body = '';
    for await (const chunk of req) {
        body += chunk;
        if (body.length > 20_000) throw new BadRequest('Request too large');
    }
    try {
        return JSON.parse(body || '{}') ?? {};
    } catch {
        throw new BadRequest('Invalid request');
    }
}

// Sends a downloaded file to the player, which asks for parts of it when skipping around.
function sendMedia(req, res, file) {
    const { size } = fs.statSync(file);
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const [, from, to] = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/) ?? [];
    const start = from ? Number(from) : 0;
    const end = to ? Math.min(Number(to), size - 1) : size - 1;
    if (start > end) {
        res.writeHead(416, { ...HEADERS, 'Content-Range': `bytes */${size}` }).end();
        return;
    }
    res.writeHead(from ? 206 : 200, {
        ...HEADERS,
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
        ...(from && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
    });
    pipeline(fs.createReadStream(file, { start, end }), res, () => {});
}

// Starts the local server behind the UI. onIdle is called once the window has been
// closed and there is nothing left to download.
function startServer({ onIdle }) {
    const assets = loadAssets();
    const settings = new Settings();
    const library = new Library();
    const jobs = new Jobs(settings, library);
    const clients = new Set();
    let setup = { state: 'working' };
    let host;

    // --- Live updates ---
    const topics = {
        state: () => ({ version, setup, jobs: jobs.list() }),
        settings: () => settings.all,
        library: () => library.list(),
    };
    const message = (topic) => `event: ${topic}\ndata: ${JSON.stringify(topics[topic]())}\n\n`;
    const pending = new Set();
    function broadcast(topic) {
        if (!pending.size) {
            setTimeout(() => {
                const messages = [...pending].map(message).join('');
                pending.clear();
                for (const client of clients) client.write(messages);
            }, 100);
        }
        pending.add(topic);
    }

    let idleTimer;
    function checkIdle(delay = 5000) {
        clearTimeout(idleTimer);
        if (clients.size || jobs.active) return;
        idleTimer = setTimeout(onIdle, delay);
    }
    jobs.on('change', () => {
        broadcast('state');
        checkIdle();
    });
    jobs.on('saved', () => broadcast('library'));

    // --- Setup ---
    async function prepare() {
        setup = { state: 'working' };
        broadcast('state');
        try {
            if (!ytdlp.hasFfmpeg()) setup = { state: 'ffmpeg' };
            else {
                await ytdlp.install();
                setup = { state: 'ready' };
            }
        } catch (error) {
            setup = { state: 'error', message: error.message };
        }
        broadcast('state');
    }

    // --- API ---
    const api = {
        async info({ url }) {
            const id = getVideoId(String(url));
            if (!id) throw new BadRequest('That is not a YouTube video link');
            const info = await ytdlp.getInfo(id).catch(async (error) => {
                if (!jobs.active && await jobs.updateOnce()) return ytdlp.getInfo(id);
                throw error;
            });
            const tags = guessTags(info);
            return {
                ...info,
                tags,
                thumbnail: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
                matches: settings.all.lookup && !info.live ? await findSongs(tags, info.duration) : [],
            };
        },
        async search({ title, artist, duration }) {
            return { matches: await findSongs({ title: String(title), artist: String(artist) }, Number(duration) || null) };
        },
        download({ id, kind, height, audioFormat, tags, cover, duration }) {
            if (!getVideoId(`https://youtu.be/${id}`)
                || !['video', 'audio'].includes(kind)
                || !(height === null || Number.isInteger(height))
                || !['mp3', 'm4a'].includes(audioFormat)
                || !tags?.title) throw new BadRequest('Invalid download');
            jobs.add({
                videoId: id, kind, height, audioFormat,
                tags: Object.fromEntries(TAGS.map((name) => [name, String(tags[name] ?? '').trim().slice(0, 500)])),
                cover: String(cover),
                duration: Number(duration) || null,
            });
        },
        cancel: ({ id }) => jobs.cancel(id),
        retry: ({ id }) => jobs.retry(id),
        remove: ({ id }) => jobs.remove(id),
        forget({ id }) {
            library.remove(id);
            broadcast('library');
        },
        open: ({ id }) => openFolder(settings.folder, library.find(id)?.file),
        settings(changes) {
            try {
                settings.update(changes);
            } catch (error) {
                throw new BadRequest(error.message);
            }
            broadcast('settings');
        },
        setup: () => (setup.state === 'working' ? undefined : prepare()),
    };

    async function handle(req, res) {
        const url = new URL(req.url, `http://${host}`);
        const name = url.pathname.slice(1) || 'index.html';
        const [section, value] = name.split('/');
        const send = (status, type, body) => res.writeHead(status, { ...HEADERS, 'Content-Type': type }).end(body);

        // Other websites must not be able to use this server, only our own page.
        if (req.headers.host !== host) return send(403, 'text/plain', 'Forbidden');
        if (name !== 'index.html' && req.headers['sec-fetch-site'] !== 'same-origin') {
            return send(403, 'text/plain', 'Forbidden');
        }

        if (req.method === 'POST' && section === 'api' && Object.hasOwn(api, value)) {
            try {
                const result = await api[value](await readBody(req));
                return send(200, 'application/json', JSON.stringify(result ?? {}));
            } catch (error) {
                return send(error instanceof BadRequest ? 400 : 502, 'application/json', JSON.stringify({ error: error.message }));
            }
        }
        if (req.method !== 'GET') return send(404, 'text/plain', 'Not found');

        if (name === 'events') {
            res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream' });
            res.write(Object.keys(topics).map(message).join(''));
            clients.add(res);
            clearTimeout(idleTimer);
            res.on('close', () => {
                clients.delete(res);
                checkIdle();
            });
            return undefined;
        }
        if (Object.hasOwn(assets, name)) return send(200, TYPES[path.extname(name)], assets[name]);
        if (name === 'cover') return send(200, 'image/jpeg', await fetchCover(url.searchParams.get('src')));

        const item = library.find(value);
        if (item && section === 'art') return send(200, 'image/jpeg', fs.readFileSync(library.coverPath(item.id)));
        if (item && section === 'media') return sendMedia(req, res, item.file);
        return send(404, 'text/plain', 'Not found');
    }

    const server = http.createServer((req, res) => {
        // Missing files and covers that can't be loaded end up here.
        handle(req, res).catch(() => {
            if (!res.headersSent) res.writeHead(404, HEADERS);
            res.end();
        });
    });

    return new Promise((resolve, reject) => {
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            host = `127.0.0.1:${server.address().port}`;
            prepare();
            checkIdle(60_000); // In case the window never opens
            resolve({ url: `http://${host}/`, stop: () => jobs.cancelAll() });
        });
    });
}

module.exports = { startServer };
