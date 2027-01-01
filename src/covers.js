const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { DATA_DIR } = require('./paths');
const { run } = require('./run');
const { ffmpegPath, ffprobePath } = require('./tools');

const MAX_SIZE = 10_000_000;
const MAX_UPLOAD = 40_000_000;
const UPLOADS = path.join(DATA_DIR, 'uploads');
const cache = new Map();

// Covers come from many sites, but never from this computer or the network at home.
const isAllowed = (url) => ['https:', 'http:'].includes(url.protocol)
    && /\.[a-z][a-z\d-]*$/i.test(url.hostname) && !/\.(local|lan|home|internal|localhost)$/i.test(url.hostname);

const uploadPath = (address) => path.join(UPLOADS, `${address.match(/^upload:([0-9a-f-]{36})$/)?.[1]}.jpg`);

// Downloads a cover, or reads one that was uploaded.
async function fetchCover(address) {
    if (address?.startsWith('upload:')) return fs.promises.readFile(uploadPath(address));
    const url = URL.parse(address ?? '');
    if (!url || !isAllowed(url)) throw new Error('Unknown cover address');
    if (cache.has(url.href)) return cache.get(url.href);

    let res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    // Not every video has a thumbnail in full size.
    if (res.status === 404 && url.pathname.endsWith('/maxresdefault.jpg')) {
        res = await fetch(new URL('mqdefault.jpg', url), { signal: AbortSignal.timeout(15_000) });
    }
    if (!isAllowed(new URL(res.url)) || !res.ok || !/^(image\/|application\/octet-stream)/.test(res.headers.get('content-type') ?? '')) throw new Error('Could not load the cover');
    const image = Buffer.from(await res.arrayBuffer());
    if (image.length > MAX_SIZE) throw new Error('The cover is too large');

    cache.set(url.href, image);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return image;
}

const ffmpeg = (args, input) => run(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], input);

// Saves a cover as JPEG. Songs get a square one, cut from the middle if needed.
async function saveCover(image, file, { square }) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const crop = square ? "crop='min(iw,ih)':'min(iw,ih)'," : '';
    await ffmpeg(['-i', 'pipe:0', '-vf', `${crop}scale='min(iw,1000)':-2`, '-frames:v', '1', '-q:v', '2', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', file], image);
}

// Keeps a picture from the user. Resolves to an address that works everywhere a cover is used.
async function uploadCover(image) {
    if (image.length > MAX_UPLOAD) throw new Error('That picture is too large');
    const id = randomUUID();
    try {
        await saveCover(image, path.join(UPLOADS, `${id}.jpg`), { square: false });
    } catch {
        throw new Error('That file is not a picture Ripflow can read');
    }
    return `upload:${id}`;
}

// Removes uploads that no download needs anymore.
function cleanUploads(used) {
    const keep = new Set(used.filter((address) => address?.startsWith('upload:')).map((address) => path.basename(uploadPath(address))));
    if (!fs.existsSync(UPLOADS)) return;
    for (const name of fs.readdirSync(UPLOADS)) if (!keep.has(name)) fs.rmSync(path.join(UPLOADS, name), { force: true });
}

const TAG_NAMES = {
    title: 'title', artist: 'artist', album: 'album', albumArtist: 'album_artist', year: 'date', track: 'track', genre: 'genre',
};

const WITH_COVER = ['.mp3', '.m4a', '.flac'];
const IN_STREAM = ['.ogg', '.oga', '.opus']; // These keep the tags with the sound
const MOVIES = ['.mp4', '.m4v', '.mov', '.mkv', '.webm'];
const canTag = (file) => [...WITH_COVER, ...IN_STREAM, '.wav', ...MOVIES].includes(path.extname(file).toLowerCase());

// Writes the tags and the cover into a file. The sound and the picture are not touched.
// With keep, everything else that is in the file already stays, like lyrics.
async function writeTags(file, tags, cover, { keep = false } = {}) {
    const { dir, name, ext } = path.parse(file);
    const type = ext.toLowerCase();
    const temp = path.join(dir, `${name}.tagging${ext}`);
    const video = MOVIES.includes(type);
    const picture = WITH_COVER.includes(type) ? cover : null;
    const option = IN_STREAM.includes(type) ? '-metadata:s:a:0' : '-metadata';
    const metadata = Object.entries(TAG_NAMES)
        .filter(([key]) => video || keep || tags[key])
        .flatMap(([key, tag]) => [option, `${tag}=${tags[key] ?? ''}`]);
    const old = ['-map_metadata', video || keep ? '0' : '-1'];
    try {
        await ffmpeg([
            '-i', file,
            ...(picture ? ['-i', picture, '-map', '0:a', '-map', '1:v', '-disposition:v:0', 'attached_pic',
                '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', ...old]
                : video || (keep && WITH_COVER.includes(type)) ? ['-map', '0', ...old]
                : ['-map', '0:a', ...old]),
            '-c', 'copy',
            ...(type === '.mp3' ? ['-id3v2_version', '3'] : []),
            ...metadata,
            temp,
        ]);
        await fs.promises.rename(temp, file);
    } finally {
        await fs.promises.rm(temp, { force: true }).catch(() => {});
    }
}

// Reads the tags that writeTags has written.
async function readTags(file) {
    const { format } = JSON.parse(await run(ffprobePath(), ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file]));
    const found = Object.fromEntries(Object.entries(format?.tags ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    return Object.fromEntries(Object.entries(TAG_NAMES).map(([key, tag]) => [key, found[tag] ?? '']));
}

module.exports = { canTag, fetchCover, saveCover, uploadCover, cleanUploads, writeTags, readTags };
