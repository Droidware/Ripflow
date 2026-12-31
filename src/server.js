const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pipeline } = require('node:stream');

const { version } = require('../package.json');
const { loadAssets } = require('./assets');
const { fetchCover } = require('./covers');
const { openFolder, openWindow } = require('./desktop');
const { token } = require('./instance');
const { Jobs } = require('./jobs');
const { getList, LIMIT } = require('./lists');
const logger = require('./logger');
const { guessTags, findSongs } = require('./metadata');
const { Settings, Library } = require('./store');
const tools = require('./tools');
const { Tray } = require('./tray');
const updates = require('./updates');
const { getPlaylistId, getVideoId, parseLinks } = require('./url');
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
const UPDATE_CHECK = 12 * 60 * 60 * 1000;
const TAGS = ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre'];

class BadRequest extends Error {}

async function readBody(req) {
    let body = '';
    for await (const chunk of req) {
        body += chunk;
        if (body.length > 500_000) throw new BadRequest('Request too large');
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

const thumbnail = (id) => `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
const isId = (id) => getVideoId(`https://youtu.be/${id}`) === id;

function checkFormat({ kind, height, audioFormat }) {
    if (!['video', 'audio'].includes(kind)
        || !(height === null || Number.isInteger(height))
        || !['mp3', 'm4a'].includes(audioFormat)) throw new BadRequest('Invalid download');
}

// Starts the local server behind the UI. onQuit is called when Ripflow should end: after the
// window has been closed and there is nothing left to download, or when it's chosen in the tray.
// Without a window (in the tests) there is no tray either.
function startServer({ onQuit, port = 0, window = true }) {
    const assets = loadAssets();
    const settings = new Settings();
    const library = new Library();
    const jobs = new Jobs(settings, library);
    const tray = new Tray();
    const clients = new Set();
    let setup = { state: 'working' };
    let update = null; // The version that is ready to be used
    let focused = false;
    let host;

    // --- Live updates ---
    const topics = {
        state: () => ({ version, setup, update, tray: tray.ready, notify: tray.canNotify, updates: updates.SUPPORTED, jobs: jobs.list() }),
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
        if (clients.size || jobs.active || (settings.all.tray && tray.ready)) return;
        idleTimer = setTimeout(quit, delay);
    }

    // --- Tray and notifications ---
    function quit() {
        for (const client of clients) client.write('event: quit\ndata: null\n\n');
        jobs.cancelAll();
        tray.stop();
        // Gives running downloads a moment to stop.
        setTimeout(onQuit, 500);
    }
    const showWindow = () => {
        if (clients.size && tray.ready) tray.focus();
        else openWindow(`http://${host}/`);
    };
    tray.on('open', showWindow);
    tray.on('window', () => openWindow(`http://${host}/`));
    tray.on('folder', () => openFolder(settings.folder));
    tray.on('quit', quit);
    tray.on('change', () => {
        broadcast('state');
        checkIdle();
    });

    let tip = '';
    jobs.on('change', () => {
        broadcast('state');
        checkIdle();
        const left = jobs.list().filter((job) => ['queued', 'running'].includes(job.state)).length;
        const next = left ? `Ripflow, ${left} ${left === 1 ? 'download' : 'downloads'} left` : 'Ripflow';
        if (next !== tip) tray.tip(tip = next);
    });
    jobs.on('finished', ({ saved, failed }) => {
        if (focused || !settings.all.notify) return;
        const names = (titles) => (titles.length === 1 ? titles[0] : `${titles.length} downloads`);
        if (saved.length) tray.notify('Download finished', `${names(saved)}${failed.length ? `, ${failed.length} failed` : ''}`);
        else tray.notify('Download failed', names(failed));
    });
    jobs.on('saved', () => broadcast('library'));

    // --- Setup ---
    async function prepare() {
        setup = { state: 'working' };
        broadcast('state');
        const onProgress = (progress) => {
            setup = { state: 'working', progress };
            broadcast('state');
        };
        try {
            await tools.install(onProgress);
            await ytdlp.install(onProgress);
            setup = { state: 'ready' };
        } catch (error) {
            setup = { state: 'error', message: error.message };
        }
        broadcast('state');
    }

    async function checkUpdate() {
        // A second update can't be installed before the first one was started.
        if (update || !settings.all.updates) return;
        try {
            update = await updates.installUpdate();
            if (update) broadcast('state');
        } catch (error) {
            logger.warning(`Could not update Ripflow. ${error.message}`);
        }
    }

    // An outdated yt-dlp is the usual reason if something can't be read.
    async function withUpdate(read) {
        try {
            return await read();
        } catch (error) {
            if (!jobs.active && await jobs.updateOnce()) return read();
            throw error;
        }
    }

    // --- API ---
    const api = {
        async info({ url }) {
            const links = parseLinks(String(url));
            if (!links.videos.length && !links.playlists.length) throw new BadRequest('That is not a YouTube link');
            if (links.videos.length !== 1 || links.playlists.length) return { list: await withUpdate(() => getList(links)) };

            const [id] = links.videos;
            const info = await withUpdate(() => ytdlp.getInfo(id));
            const tags = guessTags(info);
            return {
                ...info,
                tags,
                thumbnail: thumbnail(id),
                playlist: String(url).split(/\s+/).map(getPlaylistId).find(Boolean) ?? null,
                matches: settings.all.lookup && !info.live ? await findSongs(tags, info.duration) : [],
            };
        },
        async search({ title, artist, duration }) {
            return { matches: await findSongs({ title: String(title), artist: String(artist) }, Number(duration) || null) };
        },
        // Something that was saved before is only downloaded with again.
        download({ id, kind, height, audioFormat, tags, cover, duration, again }) {
            checkFormat({ kind, height, audioFormat });
            if (!isId(id) || !tags?.title) throw new BadRequest('Invalid download');
            if (!again && library.findSaved(id, kind)) throw new BadRequest('This is already in your library');
            const added = jobs.add({
                videoId: id, kind, height, audioFormat,
                tags: Object.fromEntries(TAGS.map((name) => [name, String(tags[name] ?? '').trim().slice(0, 500)])),
                cover: String(cover),
                duration: Number(duration) || null,
            });
            if (!added) throw new BadRequest('This is already being downloaded');
        },
        batch({ items, kind, height, audioFormat }) {
            checkFormat({ kind, height, audioFormat });
            if (!Array.isArray(items) || items.length > LIMIT || !items.every((item) => isId(item?.id) && item.title)) {
                throw new BadRequest('Invalid download');
            }
            return {
                added: jobs.add(...items.map(({ id, title, channel, duration }) => ({
                    videoId: id, kind, height, audioFormat,
                    tags: { title: String(title).slice(0, 500), artist: String(channel ?? '').slice(0, 500) },
                    cover: thumbnail(id),
                    duration: Number(duration) || null,
                    lookup: true,
                }))),
            };
        },
        cancel: ({ id }) => jobs.cancel(id),
        retry: ({ id }) => jobs.retry(id),
        remove: ({ id }) => jobs.remove(id),
        clear: () => jobs.clear(),
        cancelAll: () => jobs.cancelAll(),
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
            if (changes.updates) checkUpdate();
        },
        focus(state) {
            focused = Boolean(state.focused);
        },
        restart() {
            if (!update) throw new BadRequest('There is no update');
            if (jobs.active) throw new BadRequest('Wait until your downloads have finished');
            // The window waits for the new version to answer at the same address.
            setTimeout(() => {
                const { port: current } = server.address();
                tray.stop();
                server.close(() => {
                    updates.startNew(current);
                    onQuit();
                });
                server.closeAllConnections();
            }, 200);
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
        // Ripflow was started a second time.
        if (req.method === 'POST' && name === 'wake' && req.headers['x-ripflow-token'] === token) {
            showWindow();
            return send(200, 'text/plain', 'ripflow');
        }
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
                if (!clients.size) focused = false;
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
        server.listen(port, '127.0.0.1', () => {
            host = `127.0.0.1:${server.address().port}`;
            prepare();
            if (window) tray.start();
            updates.removeOld();
            checkUpdate();
            setInterval(checkUpdate, UPDATE_CHECK).unref();
            checkIdle(60_000); // In case the window never opens
            resolve({ url: `http://${host}/`, port: server.address().port, quit });
        });
    });
}

module.exports = { startServer };
