const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { ffmpegPath } = require('./tools');

const MAX_SIZE = 10_000_000;
const cache = new Map();

const isAllowed = (url) => url.protocol === 'https:'
    && (url.hostname === 'i.ytimg.com' || url.hostname.endsWith('.mzstatic.com'));

// Downloads a cover from YouTube or Apple, other addresses are refused.
async function fetchCover(address) {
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
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    return image;
}

function ffmpeg(args, input) {
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
            stdio: ['pipe', 'ignore', 'pipe'],
            windowsHide: true,
        });
        let errors = '';
        child.stderr.on('data', (data) => { errors += data; });
        child.stdin.on('error', () => {});
        child.on('error', reject);
        child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(errors.trim() || 'ffmpeg failed'))));
        child.stdin.end(input);
    });
}

// Saves a cover as JPEG. Songs get a square one, cut from the middle if needed.
async function saveCover(image, file, { square }) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const crop = square ? "crop='min(iw,ih)':'min(iw,ih)'," : '';
    await ffmpeg(['-i', 'pipe:0', '-vf', `${crop}scale='min(iw,1000)':-2`, '-frames:v', '1', '-q:v', '2', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', file], image);
}

const TAG_NAMES = {
    title: 'title', artist: 'artist', album: 'album', albumArtist: 'album_artist', year: 'date', track: 'track', genre: 'genre',
};

// Writes the tags and the cover into an audio file. The sound itself is not touched.
async function writeTags(file, tags, cover) {
    const { dir, name, ext } = path.parse(file);
    const temp = path.join(dir, `${name}.tagging${ext}`);
    const metadata = Object.entries(TAG_NAMES)
        .filter(([key]) => tags[key])
        .flatMap(([key, tag]) => ['-metadata', `${tag}=${tags[key]}`]);
    try {
        await ffmpeg([
            '-i', file,
            ...(cover ? ['-i', cover, '-map', '0:a', '-map', '1:v', '-disposition:v:0', 'attached_pic',
                '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)'] : ['-map', '0:a']),
            '-c', 'copy',
            '-map_metadata', '-1',
            ...(ext === '.mp3' ? ['-id3v2_version', '3'] : []),
            ...metadata,
            temp,
        ]);
        fs.renameSync(temp, file);
    } finally {
        fs.rmSync(temp, { force: true });
    }
}

module.exports = { fetchCover, saveCover, writeTags };
