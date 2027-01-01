// Everything the window can ask for and gets told, without anything that needs Electron.
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const { version } = require('../package.json');
const { Converter } = require('./converter');
const covers = require('./covers');
const discord = require('./discord');
const disk = require('./disk');
const { History } = require('./history');
const { Importer, isInside } = require('./importer');
const { Jobs } = require('./jobs');
const lists = require('./lists');
const logger = require('./logger');
const loudness = require('./loudness');
const media = require('./media');
const { guessTags, findSongs } = require('./metadata');
const { placeFile, renderName } = require('./names');
const { BIN_DIR, DATA_DIR, PACKAGED } = require('./paths');
const { Playlists } = require('./playlists');
const podcasts = require('./podcasts');
const { COVERS_DIR, Library, Settings, checkFormat } = require('./store');
const { createStreaming, fetchPicture } = require('./streaming');
const tools = require('./tools');
const updates = require('./updates');
const { getVideoId, isId, isWebAddress, isYoutubeId, parseInput } = require('./url');
const ytdlp = require('./ytdlp');

const TYPES = {
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg',
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm', '.jpg': 'image/jpeg',
};
const TAGS = ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre'];
const UPDATE_CHECK = 12 * 60 * 60 * 1000;
const PODCAST_CHECK = 60 * 60 * 1000;
const NETWORK_CHECK = 60 * 1000;

const thumbnail = (id) => `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
const cleanTags = (tags) => Object.fromEntries(TAGS.map((name) => [name, String(tags[name] ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)]));

function checkSection(section, duration) {
    if (!section) return null;
    const start = Math.round(Number(section.start) * 10) / 10;
    const end = Math.round(Number(section.end) * 10) / 10;
    if (!(start >= 0 && end > start) || (duration && start >= duration)) throw new Error('The end has to be after the start');
    return { start, end };
}

// The size of all files in a folder.
async function sizeOf(folder) {
    try {
        let sum = 0;
        const entries = await fs.promises.readdir(folder, { recursive: true, withFileTypes: true });
        for (const entry of entries) if (entry.isFile()) sum += (await fs.promises.stat(path.join(entry.parentPath, entry.name))).size;
        return sum;
    } catch {
        return 0;
    }
}

// Where something is from: nothing for YouTube, or else an address.
function checkSource({ id, url = null, item = null }) {
    if (!isId(id) || (url === null ? !isYoutubeId(id) : !isWebAddress(url)) || !(item === null || Number.isInteger(item))) throw new Error('That download is not possible');
    return { videoId: id, url, ...(item ? { item } : {}) };
}

// Sends a file to the player, which asks for parts of it when skipping around.
async function mediaResponse(file, range) {
    const { size } = await fs.promises.stat(file);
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
    const playlists = new Playlists();
    const subscriptions = new podcasts.Podcasts();
    const history = new History();
    const profile = new discord.Discord();
    const converter = new Converter();
    const isUnfinished = (file) => [DATA_DIR, path.join(settings.folder, '.ripflow')].some((folder) => isInside(file, folder)) || /\.(tagging|part|temp)\.\w+$/i.test(file);
    const importer = new Importer(library, isUnfinished);
    const spotify = createStreaming({ broadcast, system: desktop.spotify, volume: () => settings.all.volume });
    let setup = { state: 'working' };
    let update = null; // The version that is ready to be used

    // --- Live updates ---
    const topics = {
        state: () => ({ version, setup, update, updates: updates.SUPPORTED, platform: process.platform, autostart: PACKAGED && process.platform === 'win32' }),
        settings: () => ({ ...settings.all, themes: settings.themes }),
        history: () => history.list(),
        discord: () => profile.status,
        library: () => library.list(),
        jobs: () => jobs.list(),
        progress: () => jobs.progress(),
        playlists: () => playlists.list(),
        podcasts: () => subscriptions.list(),
        folders: () => ({ folders: importer.folders(), progress: importer.progress }),
        conversions: () => converter.list(),
        ...spotify.topics,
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
    jobs.on('placed', ({ id, at, item }) => {
        playlists.addAt(id, item, at);
        broadcast('playlists');
    });
    importer.on('change', () => broadcast('folders'));
    importer.on('added', () => broadcast('library'));
    converter.on('change', () => broadcast('conversions'));
    converter.on('progress', () => broadcast('conversions'));
    converter.on('saved', async ({ file, info, tags, picture }) => {
        try {
            library.add({ ...await importer.read(file, await fs.promises.stat(file), { info, tags, picture }), imported: false });
            broadcast('library');
        } catch (error) {
            logger.warning(`Could not add ${file}. ${error.message}`);
        }
    });
    library.onReplace = (changes) => {
        playlists.replace(changes);
        broadcast('playlists');
        history.replace(changes);
        broadcast('history');
    };
    profile.on('change', () => broadcast('discord'));
    const useDiscord = () => profile.use(settings.all.discord ? discord.APP_ID : null);

    // A picture of something from YouTube that Discord can show too.
    function publicPicture({ videoId, url }) {
        const id = url ? getVideoId(url) : isYoutubeId(videoId ?? '') ? videoId : null;
        return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
    }

    // Measuring takes a moment, so the result is kept, and nothing is measured twice at the same time.
    const measuring = new Map();
    async function measure(item) {
        if (item.loudness) return item.loudness;
        if (!measuring.has(item.id)) {
            measuring.set(item.id, loudness.measure(item.file).then((result) => {
                library.update(item.id, { loudness: result });
                return result;
            }).finally(() => measuring.delete(item.id)));
        }
        return measuring.get(item.id);
    }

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
            importer.start();
            checkPodcasts();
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

    // --- Podcasts ---
    function downloadEpisodes(podcast, episodes) {
        return jobs.add(...episodes.map((episode) => ({
            // Episodes are kept as they are, M4A only needs another name for that.
            kind: 'audio', height: null, audioFormat: /\.(m4a|mp4|aac)(\?|$)/i.test(episode.url) ? 'm4a' : 'mp3',
            videoId: episode.id,
            url: episode.url,
            podcast: podcast.id,
            tags: {
                ...cleanTags({ title: episode.title, artist: podcast.author || podcast.title, album: podcast.title, albumArtist: podcast.author, year: episode.date?.slice(0, 4) }), genre: 'Podcast',
            },
            cover: episode.cover ?? podcast.cover,
            duration: episode.duration,
        })));
    }

    async function checkPodcasts(all = false) {
        const due = subscriptions.list().filter((podcast) => all || Date.now() - podcast.checked > PODCAST_CHECK * 0.9);
        await disk.forEach(due, 3, async ({ id }) => {
            const fresh = await subscriptions.refresh(id);
            const podcast = subscriptions.find(id);
            if (podcast?.auto && fresh.length) downloadEpisodes(podcast, fresh);
            broadcast('podcasts');
        });
    }

    async function checkNetwork() {
        if (await library.checkNetwork()) broadcast('library');
    }

    // --- Changing details ---
    // cover is only there if it changed. Resolves to true if the file itself has the new details too.
    async function change(item, tags, { cover = null, rename = false } = {}) {
        if (!await disk.exists(item.file)) throw new Error(disk.isNetwork(item.file) ? 'The file is not there, or its drive is not connected' : 'The file was moved or deleted');
        const art = library.coverPath(item.id);
        const audio = item.kind === 'audio';
        if (cover) await covers.saveCover(await covers.fetchCover(cover), art, { square: audio });
        const hasCover = item.hasCover || Boolean(cover);

        let written = covers.canTag(item.file);
        // These formats would lose the cover that is inside.
        if (written && ['.ogg', '.oga', '.opus'].includes(media.extensionOf(item.file))) written = (await media.probe(item.file)).cover === null;
        if (written) {
            try {
                // What people already had keeps everything else that is in the file.
                const picture = hasCover && fs.existsSync(art) && (cover || !item.imported) ? art : null;
                await covers.writeTags(item.file, tags, picture, { keep: Boolean(item.imported) });
            } catch (error) {
                if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw new Error('Another program is using this file, or it is read-only. Close it and try again.');
                throw error;
            }
        }

        let { file } = item;
        if (rename) {
            const kind = audio ? 'audio' : 'video';
            const suffix = path.parse(file).name.match(/ \([\d.]+-[\d.]+\)$/)?.[0] ?? '';
            const name = renderName(settings.all[`${kind}Name`], { ...tags, id: item.videoId ?? '', resolution: item.resolution }) + suffix;
            // Files from elsewhere stay in their folder, only downloads are sorted into new ones.
            const own = isInside(file, path.join(settings.folder, kind));
            const folder = own ? path.join(settings.folder, kind) : path.dirname(file);
            const short = own ? name : path.basename(name);
            // The names may differ only in upper and lower case, which Windows sees as the same file.
            if (path.join(folder, `${short}${path.extname(file)}`) !== file) file = await placeFile(file, folder, short, (target) => target.toLowerCase() === item.file.toLowerCase());
        }
        library.update(item.id, { ...tags, hasCover, file, size: (await fs.promises.stat(file)).size, edited: Date.now() });
        return written;
    }
    const tagsOf = (item) => cleanTags(item);

    // An outdated yt-dlp is the usual reason if something can't be read.
    async function withUpdate(read) {
        try {
            return await read();
        } catch (error) {
            if (!jobs.active && await jobs.updateOnce()) return read();
            throw error;
        }
    }

    // Podcasts that were opened without a subscription, by their address.
    const opened = new Map();
    function showPodcast(podcast) {
        const subscribed = subscriptions.find(podcast.id);
        if (!subscribed) {
            opened.set(podcast.feed, podcast);
            if (opened.size > 20) opened.delete(opened.keys().next().value);
        }
        return { ...podcast, subscribed: Boolean(subscribed) };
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

        // Takes one or several links, or words to search for.
        async info({ url }) {
            const { links, text } = parseInput(String(url));
            if (!links.length) {
                if (!text) throw new Error('Enter a link, or something to search for');
                return { results: await withUpdate(() => ytdlp.search(text.slice(0, 200), 20)), text };
            }
            if (links.length > 1) return { list: await withUpdate(() => lists.openAll(links)) };

            const [link] = links;
            let found;
            try {
                found = await withUpdate(() => lists.open(link));
            } catch (error) {
                if (!error.song) throw error;
                // The user can choose one of the videos that come close.
                const words = `${error.song.artist} ${error.song.title}`;
                return { results: await ytdlp.search(words, 20), text: words, note: `Ripflow is not sure which video is “${error.song.title}” from Spotify. Choose the right one.` };
            }
            const { info, list, podcast } = found;
            if (podcast) return { podcast: showPodcast(podcast) };
            if (list) return { list: lists.trim(list) };
            const tags = guessTags(info);
            return {
                ...info,
                title: info.videoTitle ?? info.title,
                tags,
                thumbnail: info.thumbnail ?? (info.url ? null : thumbnail(info.id)),
                // What a video looks like. For songs from Spotify, the thumbnail is the cover.
                picture: info.recording ? thumbnail(getVideoId(info.url)) : info.thumbnail ?? (info.url ? null : thumbnail(info.id)),
                playlist: link.playlist ?? null,
                matches: settings.all.lookup && !info.live && (info.music || !info.url) ? await findSongs(tags, info.duration) : [],
            };
        },
        find: async ({ text, site }) => ({ results: await withUpdate(() => ytdlp.search(String(text).slice(0, 200), 20, site === 'soundcloud' ? 'soundcloud' : 'youtube')) }),
        async search({ title, artist, duration }) {
            return { matches: await findSongs({ title: String(title), artist: String(artist) }, Number(duration) || null) };
        },
        async upload({ data }) {
            return { cover: await covers.uploadCover(Buffer.from(data)) };
        },

        // Something that was saved before is only downloaded with again.
        download({ id, url, item, tags, cover, duration, section, again, ...format }) {
            const source = checkSource({ id, url, item });
            if (!tags?.title) throw new Error('That download is not possible');
            const request = {
                ...checkFormat(format),
                ...source,
                section: checkSection(section, duration),
                tags: cleanTags(tags),
                cover: cover ? String(cover) : null,
                duration: Number(duration) || null,
            };
            if (!again && library.findSaved(id, request.kind, request.section)) throw new Error('This is already in your library');
            if (!jobs.add(request)) throw new Error('This is already in your downloads');
        },
        // With playlist, a new playlist with that name gets everything in known: what is downloaded
        // now, and what was there before.
        batch({ items, playlist, known = [], ...format }) {
            const checked = checkFormat(format);
            if (!Array.isArray(items) || items.length > lists.LIMIT || !items.every((item) => item?.title)) throw new Error('That download is not possible');
            const requests = items.map(({ id, url, item, title, channel, duration, cover, song }) => ({
                ...checked,
                ...(song ? { videoId: isId(id) ? id : null, song } : checkSource({ id, url: url ?? null, item: item ?? null })),
                tags: { title: String(title).slice(0, 500), artist: String(channel ?? '').slice(0, 500) },
                cover: cover ? String(cover) : url || song ? null : thumbnail(id),
                duration: Number(duration) || null,
                lookup: true,
            }));
            if (playlist) {
                const list = playlists.create(playlist);
                known.forEach((id, at) => {
                    const request = requests.find((other) => other.videoId === id);
                    const saved = library.findSaved(id, checked.kind);
                    if (request) request.playlist = { id: list, at };
                    else if (saved) playlists.addAt(list, saved.id, at);
                });
                broadcast('playlists');
            }
            return { added: jobs.add(...requests) };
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
            useDiscord();
        },
        saveTheme(theme) {
            settings.saveTheme(theme);
            broadcast('settings');
        },
        removeTheme({ id }) {
            settings.removeTheme(id);
            broadcast('settings');
        },
        addPreset(preset) {
            settings.addPreset(preset);
            broadcast('settings');
        },
        removePreset({ id }) {
            settings.removePreset(id);
            broadcast('settings');
        },

        // --- Spotify ---
        ...spotify.api,

        // --- Listening ---
        like({ ids, liked }) {
            library.like(ids, Boolean(liked));
            broadcast('library');
        },
        // Something was heard long enough to count.
        listened({ id }) {
            const item = library.find(id);
            if (!item || !settings.all.history) return;
            history.add(item);
            broadcast('history');
        },
        forgetListened({ at }) {
            history.remove(at);
            broadcast('history');
        },
        clearHistory() {
            history.clear();
            broadcast('history');
        },
        loudness: ({ id }) => measure(needItem(id)),

        forget({ ids }) {
            importer.ignore(ids.map((id) => library.find(id)?.file).filter(Boolean));
            library.remove(...ids);
            broadcast('library');
        },
        async trash({ ids }) {
            const gone = [];
            const problems = [];
            for (const item of ids.map((id) => library.find(id)).filter(Boolean)) {
                try {
                    if (await disk.exists(item.file)) await desktop.trash(item.file);
                    else if (!await disk.isReachable(item.file)) throw new Error('not connected');
                    gone.push(item.id);
                } catch {
                    problems.push(item.title);
                }
            }
            library.remove(...gone);
            broadcast('library');
            if (problems.length) throw new Error(`${problems.length === 1 ? problems[0] : `${problems.length} files`} could not be deleted. Network drives often have no trash, delete it there instead.`);
        },
        open: ({ id } = {}) => desktop.openFolder(settings.folder, library.find(id)?.file),
        async edit({ id, tags: input, cover, rename }) {
            const item = needItem(id);
            const tags = cleanTags(input);
            if (!tags.title) throw new Error('The title can not be empty');
            const written = await change(item, tags, { cover, rename });
            broadcast('library');
            return { written };
        },
        // Changes many at once: tags has only what should be the same for all of them. With number, they get
        // track numbers in the order of ids. With lookup, empty details are filled in from Apple Music.
        async editMany({ ids, tags: input = {}, cover, rename, number, lookup }) {
            const items = ids.map(needItem);
            const tags = Object.fromEntries(Object.entries(cleanTags(input)).filter(([name]) => name !== 'title' && input[name] !== undefined));
            const failed = [];
            for (const [i, item] of items.entries()) {
                send('editing', { done: i, total: items.length });
                try {
                    const next = { ...tagsOf(item), ...tags, ...(number ? { track: `${i + 1}/${items.length}` } : {}) };
                    let picture = cover;
                    if (lookup && item.kind === 'audio') {
                        const [match] = await findSongs(next, item.duration);
                        if (match?.confident) {
                            for (const name of TAGS) next[name] ||= match[name] ?? '';
                            if (!item.hasCover) picture ??= match.cover;
                        }
                    }
                    await change(item, next, { cover: picture, rename });
                } catch (error) {
                    failed.push({ id: item.id, title: item.title, error: error.message });
                }
            }
            send('editing', null);
            broadcast('library');
            return { changed: items.length - failed.length, failed };
        },

        // --- Playlists ---
        createPlaylist({ name, ids }) {
            const id = playlists.create(name, (ids ?? []).filter((item) => library.find(item)));
            broadcast('playlists');
            return { id };
        },
        renamePlaylist({ id, name }) {
            playlists.rename(id, name);
            broadcast('playlists');
        },
        deletePlaylist({ id }) {
            playlists.delete(id);
            broadcast('playlists');
        },
        addToPlaylist({ id, ids }) {
            const added = playlists.add(id, ids.filter((item) => library.find(item)));
            broadcast('playlists');
            return { added };
        },
        removeFromPlaylist({ id, item }) {
            playlists.removeItem(id, item);
            broadcast('playlists');
        },
        moveInPlaylist({ id, item, before }) {
            playlists.move(id, item, before);
            broadcast('playlists');
        },

        // --- Files that are already there ---
        async importFiles({ paths }) {
            const { added, known, failed } = await importer.add(paths.map(String));
            return { added, known, failed };
        },
        watch: ({ path: folder }) => importer.watch(String(folder)),
        unwatch: ({ id }) => importer.unwatch(id),
        scan: ({ id }) => importer.scan(id).then(() => undefined),

        // --- Podcasts ---
        findPodcasts: async ({ text }) => ({ results: await podcasts.search(String(text).slice(0, 200)) }),
        // By its ID if there is a subscription, or else by the address of its feed.
        async podcast({ id, feed }) {
            const known = subscriptions.find(id) ?? subscriptions.list().find((podcast) => podcast.feed === feed);
            if (!known) return showPodcast(await podcasts.fetchFeed(String(feed)));
            const podcast = subscriptions.find(known.id);
            const shown = showPodcast(podcast);
            subscriptions.see(known.id);
            broadcast('podcasts');
            return shown;
        },
        async subscribe({ feed, auto }) {
            const podcast = subscriptions.list().find((other) => other.feed === feed) ?? opened.get(feed) ?? await podcasts.fetchFeed(String(feed));
            subscriptions.subscribe(podcast);
            if (auto !== undefined) subscriptions.update(podcast.id, { auto: Boolean(auto) });
            broadcast('podcasts');
            return { id: podcast.id };
        },
        unsubscribe({ id }) {
            subscriptions.unsubscribe(id);
            broadcast('podcasts');
        },
        refreshPodcasts: () => checkPodcasts(true),
        downloadEpisodes({ feed, ids }) {
            const podcast = subscriptions.list().find((other) => other.feed === feed);
            const source = podcast ? subscriptions.find(podcast.id) : opened.get(feed);
            if (!source) throw new Error('Open this podcast again');
            if (!downloadEpisodes(source, source.episodes.filter((episode) => ids.includes(episode.id)))) throw new Error('This is already in your downloads');
        },

        // --- Converter ---
        // What to convert is either in the library, or any file.
        async convert({ ids = [], paths = [], folder = null, ...options }) {
            const checked = media.checkConversion(options);
            const sources = ids.map(needItem).map((item) => ({
                file: item.file, title: item.title, itemId: item.id, tags: tagsOf(item), picture: item.hasCover ? library.coverPath(item.id) : null,
            }));
            for (const file of paths.map(String)) {
                if (!media.isMedia(file)) throw new Error(`${path.basename(file)} is not a song or video`);
                sources.push({ file });
            }
            if (!sources.length) throw new Error('Choose what to convert first');
            if (folder !== null && !path.isAbsolute(folder)) throw new Error('That folder is not possible');
            converter.add(sources, checked, folder);
        },
        cancelConversion: ({ id }) => converter.cancel(id),
        clearConversions: () => converter.clear(),

        async storage() {
            const network = disk.isNetwork(settings.folder);
            const place = await disk.exists(settings.folder) ? settings.folder : BIN_DIR;
            const { bsize, blocks, bavail } = await disk.within(fs.promises.statfs(place)).catch(() => ({ bsize: 0, blocks: 0, bavail: 0 }));
            const [toolSize, coverSize, unfinished] = await Promise.all([sizeOf(BIN_DIR), sizeOf(COVERS_DIR), sizeOf(ytdlp.workFolder(settings.folder))]);
            return { free: bsize * bavail, total: bsize * blocks, tools: toolSize, covers: coverSize, unfinished, network, connected: place === settings.folder };
        },

        restart() {
            if (!update) throw new Error('There is no update');
            jobs.close();
            converter.close();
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
        if (section === 'spotify') return fetchPicture(url.searchParams.get('src'));
        const item = library.find(id);
        if (item && section === 'art') return mediaResponse(library.coverPath(id));
        if (item && section === 'media') return mediaResponse(item.file, range);
        return new Response(null, { status: 404 });
    }

    return {
        settings,
        jobs,
        converter,
        checkNetwork,
        library,
        // What is playing, and at which second. Without an ID or while it's paused, nothing is.
        playing({ id, paused, at }) {
            const item = id && !paused ? library.find(id) : null;
            profile.show(item ? discord.describe({ ...item, picture: publicPicture(item) }, Number(at) || 0) : null);
        },
        pauseSpotify: () => spotify.pause(),
        close() {
            spotify.close();
            profile.close();
            jobs.close();
            converter.close();
            importer.close();
        },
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
            setInterval(checkPodcasts, PODCAST_CHECK).unref();
            useDiscord();
            checkNetwork();
            setInterval(checkNetwork, NETWORK_CHECK).unref();
        },
    };
}

module.exports = { createCore };
