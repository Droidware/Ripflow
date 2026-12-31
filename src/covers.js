const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { DATA_DIR } = require('./paths');
const { ffmpegPath, ffprobePath } = require('./tools');

const MAX_SIZE = 10_000_000;
const MAX_UPLOAD = 40_000_000;
const UPLOADS = path.join(DATA_DIR, 'uploads');
const cache = new Map();

const isAllowed = (url) => url.protocol === 'https:'
    && (url.hostname === 'i.ytimg.com' || url.hostname.endsWith('.mzstatic.com'));

const uploadPath = (address) => path.join(UPLOADS, `${address.match(/^upload:([0-9a-f-]{36})$/)?.[1]}.jpg`);

// Downloads a cover from YouTube or Apple, or reads one that was uploaded. Other addresses are refused.
async function fetchCover(address) {
    if (address.startsWith('upload:')) return fs.promises.readFile(uploadPath(address));
    const url = URL.parse(address);
    if (!url || !isAllowed(url)) throw new Error('Unknown cover address');
    if (cache.has(url.href)) return cache.get(url.href);

    let res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    // Not every video has a thumbnail in full size.
    if (res.status === 404 && url.pathname.endsWith('/maxresdefault.jpg')) {
        res = await fetch(new URL('mqdefault.jpg', url), { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    }
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error('Could not load the cover');
    const image = Buffer.from(await res.arrayBuffer());
    if (image.length > MAX_SIZE) throw new Error('The cover is too large');

    cache.set(url.href, image);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return image;
}

function run(command, args, input) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        let errors = '';
        const output = [];
        child.stdout.on('data', (data) => output.push(data));
        child.stderr.on('data', (data) => { errors += data; });
        child.stdin.on('error', () => {});
        child.on('error', reject);
        child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(output).toString()) : reject(new Error(errors.trim() || 'ffmpeg failed'))));
        child.stdin.end(input);
    });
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

// Writes the tags and the cover into a file. The sound and the picture are not touched.
async function writeTags(file, tags, cover) {
    const { dir, name, ext } = path.parse(file);
    const temp = path.join(dir, `${name}.tagging${ext}`);
    const video = ext === '.mp4';
    const metadata = Object.entries(TAG_NAMES)
        .filter(([key]) => video || tags[key])
        .flatMap(([key, tag]) => ['-metadata', `${tag}=${tags[key] ?? ''}`]);
    try {
        await ffmpeg([
            '-i', file,
            ...(video ? ['-map', '0', '-map_metadata', '0']
                : cover ? ['-i', cover, '-map', '0:a', '-map', '1:v', '-disposition:v:0', 'attached_pic',
                    '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', '-map_metadata', '-1']
                : ['-map', '0:a', '-map_metadata', '-1']),
            '-c', 'copy',
            ...(ext === '.mp3' ? ['-id3v2_version', '3'] : []),
            ...metadata,
            temp,
        ]);
        fs.renameSync(temp, file);
    } finally {
        fs.rmSync(temp, { force: true });
    }
}

// Reads the tags that writeTags has written.
async function readTags(file) {
    const { format } = JSON.parse(await run(ffprobePath(), ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file]));
    const found = Object.fromEntries(Object.entries(format?.tags ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    return Object.fromEntries(Object.entries(TAG_NAMES).map(([key, tag]) => [key, found[tag] ?? '']));
}

module.exports = { fetchCover, saveCover, uploadCover, cleanUploads, writeTags, readTags };
