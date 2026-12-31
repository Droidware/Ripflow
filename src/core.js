// Everything the window can ask for and gets told, without anything that needs Electron.
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const { version } = require('../package.json');
const covers = require('./covers');
const { Jobs } = require('./jobs');
const { getList, LIMIT } = require('./lists');
const logger = require('./logger');
const { guessTags, findSongs } = require('./metadata');
const { placeFile, renderName } = require('./names');
const { BIN_DIR } = require('./paths');
const { COVERS_DIR, Library, Settings, checkFormat } = require('./store');
const tools = require('./tools');
const updates = require('./updates');
const { getPlaylistId, getVideoId, parseLinks } = require('./url');
const ytdlp = require('./ytdlp');

const TYPES = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.jpg': 'image/jpeg' };
const TAGS = ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre'];
const UPDATE_CHECK = 12 * 60 * 60 * 1000;

const thumbnail = (id) => `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
const isId = (id) => getVideoId(`https://youtu.be/${id}`) === id;
const cleanTags = (tags) => Object.fromEntries(TAGS.map((name) => [name, String(tags[name] ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)]));

function checkSection(section, duration) {
    if (!section) return null;
    const start = Math.round(Number(section.start) * 10) / 10;
    const end = Math.round(Number(section.end) * 10) / 10;
    if (!(start >= 0 && end > start) || (duration && start >= duration)) throw new Error('The end has to be after the start');
    return { start, end };
}

// The size of all files in a folder.
function sizeOf(folder) {
    try {
        return fs.readdirSync(folder, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .reduce((sum, entry) => sum + fs.statSync(path.join(entry.parentPath, entry.name)).size, 0);
    } catch {
        return 0;
    }
}

// Sends a file to the player, which asks for parts of it when skipping around.
function mediaResponse(file, range) {
    const { size } = fs.statSync(file);
    const [, from, to] = range?.match(/^bytes=(\d+)-(\d*)$/) ?? [];
    const start = from ? Number(from) : 0;
    const end = to ? Math.min(Number(to), size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
        status: from ? 206 : 200,
        headers: {
            'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
            'Content-Length': String(end - start + 1),
            'Accept-Ranges': 'bytes',
            ...(from && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
        },
    });
}

// send(topic, data) tells the window about changes. desktop has what only Electron can do:
// openFolder(folder, file), trash(file) and restart().
function createCore({ send, desktop }) {
    const settings = new Settings();
    const library = new Library();
    const jobs = new Jobs(settings, library);
    let setup = { state: 'working' };
    let update = null; // The version that is ready to be used

    // --- Live updates ---
    const topics = {
        state: () => ({ version, setup, update, updates: updates.SUPPORTED, platform: process.platform }),
        settings: () => settings.all,
        library: () => library.list(),
        jobs: () => jobs.list(),
        progress: () => jobs.progress(),
    };
    const pending = new Set();
    function broadcast(topic) {
        if (!pending.size) {
            setTimeout(() => {
                const changed = [...pending];
                pending.clear();
                for (const name of changed) send(name, topics[name]());
            }, 100);
        }
        pending.add(topic);
    }
    jobs.on('change', () => broadcast('jobs'));
    jobs.on('progress', () => broadcast('progress'));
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
            jobs.start();
            fillLibrary();
        } catch (error) {
            setup = { state: 'error', message: error.message };
        }
        broadcast('state');
    }

    // Before version 4, the library had only some of the tags. The files have the others.
    async function fillLibrary() {
        const old = library.list().filter((item) => item.kind === 'audio' && item.genre === undefined && !item.missing);
        for (const { id, file } of old) {
            try {
                const { title, artist, album, ...tags } = await covers.readTags(file);
                library.update(id, tags);
            } catch { /* The file can't be read, it's tried again next time */ }
        }
        if (old.length) broadcast('library');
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

    const needItem = (id) => {
        const item = library.find(id);
        if (!item) throw new Error('This is not in your library anymore');
        return item;
    };

    // --- API ---
    const api = {
        hello: () => Object.fromEntries(Object.entries(topics).map(([name, read]) => [name, read()])),
        setup: () => (setup.state === 'working' ? undefined : prepare()),

        async info({ url }) {
            const links = parseLinks(String(url));
            if (!links.videos.length && !links.playlists.length) throw new Error('That is not a YouTube link');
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
        async upload({ data }) {
            return { cover: await covers.uploadCover(Buffer.from(data)) };
        },

        // Something that was saved before is only downloaded with again.
        download({ id, tags, cover, duration, section, again, ...format }) {
            if (!isId(id) || !tags?.title) throw new Error('That download is not possible');
            const request = {
                ...checkFormat(format),
                videoId: id,
                section: checkSection(section, duration),
                tags: cleanTags(tags),
                cover: String(cover),
                duration: Number(duration) || null,
            };
            if (!again && library.findSaved(id, request.kind, request.section)) throw new Error('This is already in your library');
            if (!jobs.add(request)) throw new Error('This is already in your downloads');
        },
        batch({ items, ...format }) {
            const checked = checkFormat(format);
            if (!Array.isArray(items) || items.length > LIMIT || !items.every((item) => isId(item?.id) && item.title)) {
                throw new Error('That download is not possible');
            }
            return {
                added: jobs.add(...items.map(({ id, title, channel, duration }) => ({
                    ...checked,
                    videoId: id,
                    tags: { title: String(title).slice(0, 500), artist: String(channel ?? '').slice(0, 500) },
                    cover: thumbnail(id),
                    duration: Number(duration) || null,
                    lookup: true,
                }))),
            };
        },
        pause: ({ id }) => jobs.pause(id),
        resume: ({ id }) => jobs.resume(id),
        pauseAll: () => jobs.pauseAll(),
        resumeAll: () => jobs.resumeAll(),
        cancel: ({ id }) => jobs.cancel(id),
        cancelAll: () => jobs.cancelAll(),
        retry: ({ id }) => jobs.retry(id),
        move: ({ id, before }) => jobs.move(id, before),
        remove: ({ id }) => jobs.remove(id),
        clear: () => jobs.clear(),

        settings(changes) {
            const { speedLimit, folder } = settings.all;
            settings.update(changes);
            broadcast('settings');
            if (settings.all.speedLimit !== speedLimit) jobs.restartRunning();
            if (settings.all.folder !== folder) broadcast('library');
            if (changes.updates) checkUpdate();
        },
        addPreset(preset) {
            settings.addPreset(preset);
            broadcast('settings');
        },
        removePreset({ id }) {
            settings.removePreset(id);
            broadcast('settings');
        },

        forget({ id }) {
            library.remove(id);
            broadcast('library');
        },
        async trash({ id }) {
            const item = needItem(id);
            if (fs.existsSync(item.file)) await desktop.trash(item.file);
            library.remove(id);
            broadcast('library');
        },
        open: ({ id } = {}) => desktop.openFolder(settings.folder, library.find(id)?.file),
        // cover is only there if it changed.
        async edit({ id, tags: input, cover, rename }) {
            const item = needItem(id);
            const tags = cleanTags(input);
            if (!tags.title) throw new Error('The title can not be empty');
            if (!fs.existsSync(item.file)) throw new Error('The file was moved or deleted');

            const art = library.coverPath(id);
            const audio = item.kind === 'audio';
            if (cover) await covers.saveCover(await covers.fetchCover(cover), art, { square: audio });
            const hasCover = item.hasCover || Boolean(cover);
            try {
                await covers.writeTags(item.file, tags, hasCover && fs.existsSync(art) ? art : null);
            } catch (error) {
                if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw new Error('Another program is using this file. Close it and try again.');
                throw error;
            }

            let { file } = item;
            if (rename) {
                const kind = audio ? 'audio' : 'video';
                const suffix = path.parse(file).name.match(/ \([\d.]+-[\d.]+\)$/)?.[0] ?? '';
                const name = renderName(settings.all[`${kind}Name`], { ...tags, id: item.videoId, resolution: item.resolution }) + suffix;
                // The names may differ only in upper and lower case, which Windows sees as the same file.
                const wanted = path.join(settings.folder, kind, `${name}${path.extname(file)}`);
                if (wanted !== file) file = placeFile(file, path.join(settings.folder, kind), name, (target) => target.toLowerCase() === item.file.toLowerCase());
            }
            library.update(id, { ...tags, hasCover, file, size: fs.statSync(file).size, edited: Date.now() });
            broadcast('library');
        },

        async storage() {
            const { bsize, blocks, bavail } = await fs.promises.statfs(fs.existsSync(settings.folder) ? settings.folder : BIN_DIR);
            return {
                free: bsize * bavail,
                total: bsize * blocks,
                tools: sizeOf(BIN_DIR),
                covers: sizeOf(COVERS_DIR),
                unfinished: sizeOf(path.join(settings.folder, '.ripflow')),
            };
        },

        restart() {
            if (!update) throw new Error('There is no update');
            jobs.close();
            updates.startNew();
            desktop.quit();
        },
    };

    // Covers and files for the window, by their address: cover?src=, art/<id> and media/<id>.
    async function serve(url, range) {
        const [section, id] = url.pathname.slice(1).split('/');
        if (section === 'cover') {
            const image = await covers.fetchCover(url.searchParams.get('src') ?? '');
            return new Response(image, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' } });
        }
        const item = library.find(id);
        if (item && section === 'art') return mediaResponse(library.coverPath(id));
        if (item && section === 'media') return mediaResponse(item.file, range);
        return new Response(null, { status: 404 });
    }

    return {
        settings,
        jobs,
        serve,
        async call(name, body) {
            if (!Object.hasOwn(api, name)) throw new Error('Unknown request');
            return await api[name](body ?? {}) ?? {};
        },
        start() {
            covers.cleanUploads(jobs.list().map((job) => job.cover));
            prepare();
            updates.removeOld();
            checkUpdate();
            setInterval(checkUpdate, UPDATE_CHECK).unref();
        },
    };
}

module.exports = { createCore };
