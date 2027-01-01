// Adds files that are already there to the library, and keeps an eye on folders for new ones.
// The files stay where they are.
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const covers = require('./covers');
const disk = require('./disk');
const logger = require('./logger');
const media = require('./media');
const { read, write } = require('./store');

const CHECK = 10 * 60 * 1000; // Changes on network drives are not reported, so they are looked for
const SETTLED = 4000;         // A file that changed a moment ago may still be copied
const WINDOWS = process.platform === 'win32';

// Windows and Macs see "a.mp3" and "A.mp3" as the same file.
const keyOf = (file) => (process.platform === 'linux' ? path.resolve(file) : path.resolve(file).toLowerCase());
const isInside = (file, folder) => {
    const relative = path.relative(keyOf(folder), keyOf(file));
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

// Finds all sound and video files in a folder. Hidden folders are left out.
async function findFiles(folder) {
    const found = [];
    const open = [folder];
    while (open.length) {
        const dir = open.pop();
        let entries;
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch (error) {
            // Some folders are off limits, but the first one has to work.
            if (dir === folder) throw error;
            continue;
        }
        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === '$RECYCLE.BIN') continue;
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) open.push(file);
            else if (entry.isFile() && media.isMedia(entry.name)) found.push(file);
        }
    }
    return found.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

// "01 - Artist - Title" for files without tags.
function guessFromName(file) {
    const name = path.parse(file).name.replace(/_/g, ' ').replace(/\s*\[[\w-]{11,}\]/, '').trim();
    const [, track, rest] = name.match(/^(\d{1,3})[\s.\-–]+(.+)$/) ?? [null, '', name];
    const [, artist, title] = rest.match(/^(.+?)\s+[-–—]\s+(.+)$/) ?? [];
    return title ? { title, artist, track } : { title: rest, artist: '', track };
}

// Emits 'change' while files are added, and 'added' once some are in the library.
class Importer extends EventEmitter {
    #library;
    #skip;
    #state;
    #watchers = new Map();
    #timers = new Map();
    #work = Promise.resolve();
    #closed = false;
    progress = null; // { done, total } while something is added

    // skip(file) says which files are none of our business, like unfinished downloads.
    constructor(library, skip = () => false) {
        super();
        this.#library = library;
        this.#skip = skip;
        this.#state = { folders: [], ignored: [], ...read('folders.json', {}) };
    }

    folders() {
        return this.#state.folders.map((folder) => ({ ...folder }));
    }

    start() {
        for (const folder of this.#state.folders) this.#watch(folder);
        setInterval(() => { for (const { id } of this.#state.folders) this.scan(id); }, CHECK).unref();
    }

    close() {
        this.#closed = true;
        for (const watcher of this.#watchers.values()) watcher.close();
        for (const timer of this.#timers.values()) clearTimeout(timer);
    }

    #save() {
        write('folders.json', this.#state);
    }

    // Adds files, and everything in folders. Resolves to { added, known, failed }.
    add(paths) {
        return this.#queue(async () => {
            const files = [];
            for (const target of paths) {
                const stats = await disk.within(fs.promises.stat(target)).catch(() => { throw new Error(`${target} can not be opened`); });
                if (stats.isDirectory()) files.push(...await findFiles(target));
                else if (media.isMedia(target)) files.push(target);
            }
            if (!files.length) throw new Error('There are no songs or videos in there');
            // Whoever adds a file by hand wants to have it back.
            const wanted = new Set(files.map(keyOf));
            this.#state.ignored = this.#state.ignored.filter((file) => !wanted.has(file));
            this.#save();
            return this.#import(files);
        });
    }

    async watch(folder) {
        if (!path.isAbsolute(folder)) throw new Error('That is not a folder');
        const stats = await disk.within(fs.promises.stat(folder)).catch(() => null);
        if (!stats?.isDirectory()) throw new Error('That folder can not be opened');
        if (this.#state.folders.some((other) => isInside(folder, other.path))) throw new Error('This folder is already watched');
        const entry = { id: randomUUID(), path: folder, error: null };
        // It may contain folders that were watched on their own until now.
        for (const other of this.#state.folders.filter(({ path: inner }) => isInside(inner, folder))) this.unwatch(other.id);
        this.#state.folders.push(entry);
        this.#save();
        this.#watch(entry);
        this.emit('change');
    }

    unwatch(id) {
        this.#watchers.get(id)?.close();
        this.#watchers.delete(id);
        clearTimeout(this.#timers.get(id));
        this.#state.folders = this.#state.folders.filter((folder) => folder.id !== id);
        this.#save();
        this.emit('change');
    }

    // Something that was removed from the library must not come back by itself.
    ignore(files) {
        const inside = files.filter((file) => this.#state.folders.some((folder) => isInside(file, folder.path)));
        if (!inside.length) return;
        this.#state.ignored = [...new Set([...this.#state.ignored, ...inside.map(keyOf)])];
        this.#save();
    }

    // Looks for new files in a watched folder.
    scan(id) {
        return this.#queue(async () => {
            const folder = this.#state.folders.find((other) => other.id === id);
            if (!folder || this.#closed) return;
            let error = null;
            try {
                if (!await disk.isReachable(folder.path)) throw new Error('offline');
                const ignored = new Set(this.#state.ignored);
                const files = (await findFiles(folder.path)).filter((file) => !ignored.has(keyOf(file)));
                const { waiting } = await this.#import(files, true);
                if (waiting) this.#later(id, SETTLED);
                if (!this.#watchers.has(id)) this.#listen(folder);
            } catch (problem) {
                logger.warning(`Could not look into ${folder.path}. ${problem.message}`);
                error = 'Not connected';
            }
            if (folder.error !== error) {
                folder.error = error;
                this.#save();
                this.emit('change');
            }
        });
    }

    #watch(folder) {
        this.#listen(folder);
        this.scan(folder.id);
    }

    #listen({ id, path: folder }) {
        if (disk.isNetwork(folder)) return;
        try {
            const watcher = fs.watch(folder, { recursive: true }, (_, name) => {
                if (!name || media.isMedia(name) || !path.extname(name)) this.#later(id, 1500);
            });
            // The folder is gone. The next scan notices when it's back.
            watcher.on('error', () => {
                watcher.close();
                this.#watchers.delete(id);
            });
            this.#watchers.set(id, watcher);
        } catch { /* It's looked at from time to time anyway */ }
    }

    // Copying an album causes many events, one look at the end is enough.
    #later(id, time) {
        clearTimeout(this.#timers.get(id));
        if (!this.#closed) this.#timers.set(id, setTimeout(() => this.scan(id), time));
    }

    // Only one thing at a time, or else a file could be added twice.
    #queue(work) {
        const result = this.#work.then(work);
        this.#work = result.catch(() => {});
        return result;
    }

    async #import(files, careful = false) {
        const known = new Set(this.#library.files().map(keyOf));
        const fresh = files.filter((file) => !known.has(keyOf(file)) && !this.#skip(file));
        const result = { added: 0, known: files.length - fresh.length, failed: 0, waiting: 0 };
        if (!fresh.length) return result;

        const places = new Map(fresh.map((file, i) => [file, i]));
        let items = [];
        const keep = () => {
            // In the order of the folder, the library has the newest first.
            items.sort((a, b) => places.get(b.file) - places.get(a.file));
            this.#library.addAll(items);
            if (items.length) this.emit('added');
            items = [];
        };
        this.progress = { done: 0, total: fresh.length };
        this.emit('change');
        await disk.forEach(fresh, 4, async (file) => {
            if (this.#closed) return;
            try {
                const stats = await fs.promises.stat(file);
                if (careful && Date.now() - Math.max(stats.mtimeMs, stats.ctimeMs) < SETTLED) result.waiting += 1;
                else {
                    items.push(await this.read(file, stats));
                    result.added += 1;
                }
            } catch (error) {
                logger.warning(`Could not add ${file}. ${error.message}`);
                result.failed += 1;
            }
            this.progress.done += 1;
            this.emit('change');
            // Large folders take a while, what is ready can be used already.
            if (items.length >= 100) keep();
        });
        keep();
        this.progress = null;
        this.emit('change');
        return result;
    }

    // Makes an entry for the library from a file.
    async read(file, stats, { info = null, tags = null, picture } = {}) {
        const found = info ?? await media.probe(file);
        const id = randomUUID();
        const image = picture === undefined ? await media.readPicture(file, found).catch(() => null) : picture;
        let hasCover = false;
        if (image) hasCover = await covers.saveCover(image, this.#library.coverPath(id), { square: found.kind === 'audio' }).then(() => true, () => false);
        const own = tags ?? found.tags;
        const { title, artist, track } = guessFromName(file);
        return {
            id,
            videoId: null,
            kind: found.kind,
            ...own,
            ...(own.title ? {} : { title, artist: own.artist || artist, track: own.track || track }),
            resolution: found.resolution,
            section: null,
            duration: found.duration,
            size: stats.size,
            added: new Date().toISOString(),
            hasCover,
            imported: true,
            file: WINDOWS ? path.resolve(file) : file,
        };
    }
}

module.exports = { Importer, findFiles, guessFromName, isInside };
