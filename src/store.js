const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const disk = require('./disk');
const { checkTemplate, DEFAULT_NAMES } = require('./names');
const { BASE, DATA_DIR, DOWNLOADS } = require('./paths');
const { isColor, lookOf, SIMPLE, THEMES, withText } = require('./themes');

const COVERS_DIR = path.join(DATA_DIR, 'covers');
const DEFAULTS = {
    folder: DOWNLOADS,
    theme: 'system', // Or the ID of one of the other themes
    accent: null, // Instead of the one of the theme
    themes: [], // Made by the user: id, name, background, accent
    audioFormat: 'mp3',
    lookup: true,
    volume: 1,
    audioName: DEFAULT_NAMES.audio,
    videoName: DEFAULT_NAMES.video,
    updates: true,
    notify: true,
    tray: false,
    clipboard: false,
    dynamic: true,
    crossfade: 0, // In seconds. Without it, songs follow each other without a gap.
    normalize: false,
    equalizer: 'default', // Or the name of another one, or 'custom'
    bands: null, // The custom one: how much louder each of them is, in dB
    history: true,
    discord: false,
    discordId: '',
    autostart: false,
    speedLimit: 0, // In KB/s, for each download
    presets: [
        { id: 'song', name: 'Song, MP3', kind: 'audio', height: null, audioFormat: 'mp3', subtitles: null },
        { id: 'original', name: 'Song, original sound', kind: 'audio', height: null, audioFormat: 'm4a', subtitles: null },
        { id: 'video', name: 'Video, 1080p', kind: 'video', height: 1080, audioFormat: 'mp3', subtitles: null },
    ],
};
const SWITCHES = ['lookup', 'updates', 'notify', 'tray', 'clipboard', 'dynamic', 'normalize', 'history', 'discord', 'autostart'];
const BANDS = 10;
const LANGUAGE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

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

// The part that presets and downloads have in common. Throws if it's not valid.
function checkFormat({ kind, height = null, audioFormat = 'mp3', subtitles = null }) {
    if (!['video', 'audio'].includes(kind)
        || !(height === null || (Number.isInteger(height) && height > 0))
        || !['mp3', 'm4a'].includes(audioFormat)
        || (subtitles && !LANGUAGE.test(subtitles.language))) throw new Error('That format is not possible');
    return {
        kind,
        height: kind === 'video' ? height : null,
        audioFormat,
        subtitles: kind === 'video' && subtitles ? { language: subtitles.language, file: Boolean(subtitles.file) } : null,
    };
}

class Settings {
    #values = { ...DEFAULTS, ...read('settings.json', {}) };

    get all() {
        return { ...this.#values, folder: this.folder };
    }

    get look() {
        return lookOf(this.#values);
    }

    get folder() {
        return path.resolve(BASE, this.#values.folder);
    }

    // Throws if a value is not valid.
    update(changes) {
        const next = { ...this.#values };
        if (changes.theme !== undefined) {
            if (![...SIMPLE, ...[...THEMES, ...next.themes].map((theme) => theme.id)].includes(changes.theme)) throw new Error('Unknown theme');
            next.theme = changes.theme;
        }
        if (changes.accent !== undefined) {
            if (changes.accent !== null && !isColor(changes.accent)) throw new Error('Unknown color');
            next.accent = changes.accent;
        }
        if (changes.crossfade !== undefined) {
            if (!(changes.crossfade >= 0 && changes.crossfade <= 12)) throw new Error('Unknown crossfade');
            next.crossfade = Number(changes.crossfade);
        }
        if (changes.bands !== undefined) {
            if (!Array.isArray(changes.bands) || changes.bands.length !== BANDS || !changes.bands.every((band) => band >= -12 && band <= 12)) throw new Error('Unknown equalizer');
            next.bands = changes.bands.map(Number);
        }
        if (changes.equalizer !== undefined) {
            if (!/^[a-z]{1,20}$/.test(changes.equalizer)) throw new Error('Unknown equalizer');
            next.equalizer = changes.equalizer;
        }
        if (changes.discordId !== undefined) {
            const id = String(changes.discordId).trim();
            if (id && !/^\d{17,20}$/.test(id)) throw new Error('An application ID is a number with 17 to 20 digits');
            next.discordId = id;
        }
        if (changes.audioFormat !== undefined) {
            if (!['mp3', 'm4a'].includes(changes.audioFormat)) throw new Error('Unknown audio format');
            next.audioFormat = changes.audioFormat;
        }
        if (changes.volume !== undefined) {
            if (!(changes.volume >= 0 && changes.volume <= 1)) throw new Error('Unknown volume');
            next.volume = Number(changes.volume);
        }
        if (changes.speedLimit !== undefined) {
            if (!(changes.speedLimit >= 0 && changes.speedLimit <= 1e7)) throw new Error('Unknown speed limit');
            next.speedLimit = Math.round(changes.speedLimit);
        }
        for (const name of SWITCHES) {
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
        this.#save(next);
    }

    // A preset with the same name is replaced.
    addPreset({ name, ...format }) {
        const text = String(name ?? '').trim().slice(0, 40);
        if (!text) throw new Error('A preset needs a name');
        const others = this.#values.presets.filter((preset) => preset.name.toLowerCase() !== text.toLowerCase());
        if (others.length >= 30) throw new Error('There are too many presets. Remove one first.');
        this.#save({ ...this.#values, presets: [...others, { id: randomUUID(), name: text, ...checkFormat(format) }] });
    }

    removePreset(id) {
        this.#save({ ...this.#values, presets: this.#values.presets.filter((preset) => preset.id !== id) });
    }

    // A theme with a known ID is changed, otherwise it's a new one. It's used right away.
    saveTheme({ id, name, background, accent }) {
        const text = String(name ?? '').trim().slice(0, 30);
        if (!text) throw new Error('A theme needs a name');
        if (!isColor(background) || !isColor(accent)) throw new Error('Unknown color');
        const { themes } = this.#values;
        const known = themes.some((theme) => theme.id === id);
        if (!known && themes.length >= 30) throw new Error('There are too many themes. Remove one first.');
        const theme = { id: known ? id : randomUUID(), name: text, background, accent };
        this.#save({ ...this.#values, theme: theme.id, accent: null, themes: known ? themes.map((other) => (other.id === id ? theme : other)) : [...themes, theme] });
    }

    removeTheme(id) {
        const { theme, themes } = this.#values;
        this.#save({ ...this.#values, theme: theme === id ? 'system' : theme, themes: themes.filter((other) => other.id !== id) });
    }

    // All themes with a background of their own. Those of the user come last.
    get themes() {
        return [...THEMES, ...this.#values.themes.map((theme) => ({ ...withText(theme), own: true }))];
    }

    #save(next) {
        write('settings.json', next);
        this.#values = next;
    }
}

const sameSection = (a, b) => (a?.start ?? null) === (b?.start ?? null) && (a?.end ?? null) === (b?.end ?? null);

// Everything that was downloaded, newest first.
class Library {
    #items = read('library.json', []);
    #away = new Map(); // What is wrong with files on network drives: 'missing' or 'offline'
    onReplace = () => {}; // Gets a map of old IDs to new ones, or to null

    list() {
        return this.#items.map((item) => {
            const problem = this.#problem(item);
            return { ...item, missing: problem !== null, offline: problem === 'offline' };
        });
    }

    files() {
        return this.#items.map((item) => item.file);
    }

    // Asking a network drive that doesn't answer would block everything, so that's done by checkNetwork.
    #problem(item) {
        if (disk.isNetwork(item.file)) return this.#away.get(item.id) ?? null;
        return fs.existsSync(item.file) ? null : 'missing';
    }

    // Looks which files on network drives are there. Resolves to true if that changed.
    async checkNetwork() {
        const items = this.#items.filter((item) => disk.isNetwork(item.file));
        const roots = new Map();
        for (const root of new Set(items.map((item) => disk.rootOf(item.file)))) roots.set(root, await disk.isReachable(root));
        const away = new Map();
        await disk.forEach(items, 8, async (item) => {
            if (!roots.get(disk.rootOf(item.file))) away.set(item.id, 'offline');
            else if (!await disk.exists(item.file)) away.set(item.id, 'missing');
        });
        const changed = away.size !== this.#away.size || [...away].some(([id, problem]) => this.#away.get(id) !== problem);
        this.#away = away;
        return changed;
    }

    find(id) {
        return this.#items.find((item) => item.id === id);
    }

    findFile(file) {
        return this.#items.find((item) => item.file === file);
    }

    // Finds what was already downloaded from a video, if the file is still there.
    findSaved(videoId, kind, section = null) {
        return this.#items.find((item) => item.videoId === videoId && item.kind === kind
            && sameSection(item.section, section) && this.#problem(item) !== 'missing');
    }

    coverPath(id) {
        return path.join(COVERS_DIR, `${id}.jpg`);
    }

    // Downloading the same thing again replaces the old entry.
    add(item) {
        this.addAll([item]);
    }

    addAll(items) {
        if (!items.length) return;
        const files = new Map(items.map((item) => [item.file, item.id]));
        const replaced = this.#items.filter((other) => files.has(other.file));
        for (const old of replaced) {
            // A newer version of a favorite is one too.
            const item = items.find((other) => other.file === old.file);
            if (old.liked) item.liked ??= old.liked;
            this.#forget(old);
        }
        this.#items.unshift(...items);
        write('library.json', this.#items);
        if (replaced.length) this.onReplace(new Map(replaced.map((old) => [old.id, files.get(old.file)])));
    }

    update(id, changes) {
        const item = this.find(id);
        if (!item) return;
        Object.assign(item, changes);
        write('library.json', this.#items);
    }

    // Makes something a favorite, or not anymore.
    like(ids, liked) {
        const now = Date.now();
        // The first one of several gets the newest date, so that they stay in order.
        ids.map((id) => this.find(id)).filter(Boolean).forEach((item, i) => {
            if (!liked) delete item.liked;
            else item.liked ??= new Date(now - i).toISOString();
        });
        write('library.json', this.#items);
    }

    // Only forgets the entry, the downloaded file stays.
    remove(...ids) {
        const items = this.#items.filter((item) => ids.includes(item.id));
        if (!items.length) return;
        for (const item of items) this.#forget(item);
        write('library.json', this.#items);
        this.onReplace(new Map(items.map((item) => [item.id, null])));
    }

    #forget(item) {
        this.#items = this.#items.filter((other) => other !== item);
        fs.rmSync(this.coverPath(item.id), { force: true });
    }
}

module.exports = { Settings, Library, COVERS_DIR, checkFormat, sameSection, read, write };
