const fs = require('node:fs');
const path = require('node:path');

const { checkTemplate, DEFAULT_NAMES } = require('./names');
const { BASE, DATA_DIR, DOWNLOADS } = require('./paths');

const COVERS_DIR = path.join(DATA_DIR, 'covers');
const DEFAULTS = {
    folder: DOWNLOADS,
    theme: 'system',
    audioFormat: 'mp3',
    lookup: true,
    volume: 1,
    audioName: DEFAULT_NAMES.audio,
    videoName: DEFAULT_NAMES.video,
    updates: true,
    notify: true,
    tray: false,
};

function read(name, fallback) {
    const file = path.join(DATA_DIR, name);
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        // Keeps an unreadable file instead of overwriting it on the next save.
        if (error instanceof SyntaxError) fs.renameSync(file, `${file}.broken`);
        else if (error.code !== 'ENOENT') throw error;
        return fallback;
    }
}

// Writes to a temporary file first, so a crash can't leave half a file behind.
function write(name, data) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const file = path.join(DATA_DIR, name);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
    fs.renameSync(`${file}.tmp`, file);
}

class Settings {
    #values = { ...DEFAULTS, ...read('settings.json', {}) };

    get all() {
        return { ...this.#values, folder: this.folder };
    }

    get folder() {
        return path.resolve(BASE, this.#values.folder);
    }

    // Throws if a value is not valid.
    update(changes) {
        const next = { ...this.#values };
        if (changes.theme !== undefined) {
            if (!['system', 'light', 'dark'].includes(changes.theme)) throw new Error('Unknown theme');
            next.theme = changes.theme;
        }
        if (changes.audioFormat !== undefined) {
            if (!['mp3', 'm4a'].includes(changes.audioFormat)) throw new Error('Unknown audio format');
            next.audioFormat = changes.audioFormat;
        }
        if (changes.volume !== undefined) {
            if (!(changes.volume >= 0 && changes.volume <= 1)) throw new Error('Unknown volume');
            next.volume = Number(changes.volume);
        }
        for (const name of ['lookup', 'updates', 'notify', 'tray']) {
            if (changes[name] !== undefined) next[name] = Boolean(changes[name]);
        }
        for (const kind of ['audio', 'video']) {
            if (changes[`${kind}Name`] === undefined) continue;
            // An empty field brings back the usual name.
            const template = String(changes[`${kind}Name`]).trim() || DEFAULT_NAMES[kind];
            checkTemplate(kind, template);
            next[`${kind}Name`] = template;
        }
        if (changes.folder !== undefined) {
            const folder = String(changes.folder).trim();
            if (!path.isAbsolute(folder)) throw new Error(`Enter a full path, like ${process.platform === 'win32' ? 'C:\\Users\\You\\Music' : '/Users/you/Music'}`);
            try {
                fs.mkdirSync(folder, { recursive: true });
            } catch {
                throw new Error('That folder can not be created');
            }
            next.folder = folder;
        }
        write('settings.json', next);
        this.#values = next;
    }
}

// Everything that was downloaded, newest first.
class Library {
    #items = read('library.json', []);

    list() {
        return this.#items.map((item) => ({ ...item, missing: !fs.existsSync(item.file) }));
    }

    find(id) {
        return this.#items.find((item) => item.id === id);
    }

    findFile(file) {
        return this.#items.find((item) => item.file === file);
    }

    // Finds what was already downloaded from a video, if the file is still there.
    findSaved(videoId, kind) {
        return this.#items.find((item) => item.videoId === videoId && item.kind === kind && fs.existsSync(item.file));
    }

    coverPath(id) {
        return path.join(COVERS_DIR, `${id}.jpg`);
    }

    // Downloading the same thing again replaces the old entry.
    add(item) {
        for (const old of this.#items.filter((other) => other.file === item.file)) this.#forget(old);
        this.#items.unshift(item);
        write('library.json', this.#items);
    }

    // Only forgets the entry, the downloaded file stays.
    remove(id) {
        const item = this.find(id);
        if (!item) return;
        this.#forget(item);
        write('library.json', this.#items);
    }

    #forget(item) {
        this.#items = this.#items.filter((other) => other !== item);
        fs.rmSync(this.coverPath(item.id), { force: true });
    }
}

module.exports = { Settings, Library, COVERS_DIR };
