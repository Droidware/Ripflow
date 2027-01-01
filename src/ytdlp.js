const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const { downloadFile, readText } = require('./fetch');
const { isNetwork } = require('./disk');
const { BIN_DIR, DATA_DIR } = require('./paths');
const tools = require('./tools');
const { isYoutubeId, makeId, siteName } = require('./url');

const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const ASSETS = {
    'win32-x64': 'yt-dlp.exe',
    'win32-arm64': 'yt-dlp_arm64.exe',
    'darwin-x64': 'yt-dlp_macos',
    'darwin-arm64': 'yt-dlp_macos',
    'linux-x64': 'yt-dlp_linux',
    'linux-arm64': 'yt-dlp_linux_aarch64',
};

const BINARY = path.join(BIN_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

const isInstalled = () => fs.existsSync(BINARY);

// Downloads yt-dlp on first run and checks it against the published checksum.
async function install(onProgress = () => {}) {
    if (isInstalled()) return;

    const asset = ASSETS[`${process.platform}-${process.arch}`];
    if (!asset) throw new Error(`Unsupported system: ${process.platform} ${process.arch}`);

    fs.mkdirSync(BIN_DIR, { recursive: true });
    await downloadFile(`${RELEASE}/${asset}`, BINARY, {
        checksum: tools.findChecksum(await readText(`${RELEASE}/SHA2-256SUMS`), asset),
        mode: 0o755,
        onProgress: (progress) => onProgress({ name: 'yt-dlp', ...progress }),
    });
}

// Runs yt-dlp and hands each line of its output to the callbacks.
function runPiped(args, { onStdout, onStderr }) {
    const child = spawn(BINARY, ['--encoding', 'utf-8', ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
    });
    readline.createInterface({ input: child.stdout }).on('line', onStdout);
    readline.createInterface({ input: child.stderr }).on('line', onStderr);
    const done = new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', (code) => resolve(code === 0));
    });
    return { done, cancel: () => killTree(child) };
}

// yt-dlp starts processes of its own (itself, ffmpeg, node), so all of them have to be stopped.
function killTree(child) {
    if (child.exitCode !== null || !child.pid) return;
    if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
        child.kill();
    }
}

function version() {
    return spawnSync(BINARY, ['--version'], { encoding: 'utf8', windowsHide: true }).stdout?.trim();
}

// Updates yt-dlp, returns true if a newer version was installed.
async function update() {
    const before = version();
    await runPiped(['--ignore-config', '--update'], { onStdout() {}, onStderr() {} }).done;
    return version() !== before;
}

const common = () => ['--ignore-config', ...tools.ytdlpArgs(), '--no-playlist'];
// Without an address, the ID is one from YouTube. Pages can have several videos, item says which one it is.
const link = (id, { url, item } = {}) => [...(item ? ['--yes-playlist', '--playlist-items', String(item)] : []), '--', url ?? `https://www.youtube.com/watch?v=${id}`];

// Some messages are meant for people who use yt-dlp themselves.
function errorText(line) {
    if (/unsupported url|no video formats|unable to extract/i.test(line)) return 'Ripflow found nothing it can download there';
    if (/drm/i.test(line)) return 'This is protected and can not be downloaded';
    if (/--cookies|logged.?in|log ?in|account credentials/i.test(line) && !/not a bot/i.test(line)) return 'This is only available to people who are signed in there';
    if (/HTTP Error 40[34]|HTTP Error 410/.test(line)) return 'There is nothing at this address, or it is private';
    if (/getaddrinfo|Failed to resolve|timed out|Connection (reset|refused)/i.test(line)) return 'This site can not be reached. Check your internet connection.';
    return line.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]{11}:\s*)?/, '');
}

// Every download gets a name of its own while it's not finished, so that two of them can never
// get in each other's way, and one that failed can continue where it stopped.
const workName = (id, { kind, height, audioFormat, section }) => `${id}-${kind === 'audio' ? audioFormat : height ?? 'best'}`
    + (section ? `-${section.start}-${section.end}` : '');
// Network drives are too slow for this, there only the finished file is moved to them.
const workFolder = (folder) => (isNetwork(folder) ? path.join(DATA_DIR, 'unfinished') : path.join(folder, '.ripflow'));

// Without a height this picks the best quality there is. Up to 1080p it prefers H.264,
// which plays everywhere. YouTube only offers higher resolutions in newer formats.
function downloadArgs(id, options) {
    const { kind, height, audioFormat, folder, speedLimit, subtitles, section } = options;
    const format = kind === 'audio' ? [
        // M4A can be saved exactly as YouTube has it, without converting.
        '--format', audioFormat === 'm4a' ? 'ba[acodec^=mp4a]/ba/b' : 'ba/b',
        '--extract-audio',
        '--audio-format', audioFormat,
        '--audio-quality', '0',
    ] : [
        '--format', 'bv*+ba/b',
        '--format-sort', !height ? 'res,fps,ext:mp4:m4a'
            : height <= 1080 ? `res:${height},fps,vcodec:h264,ext:mp4:m4a`
            : `res:${height},fps,ext:mp4:m4a`,
        '--merge-output-format', 'mp4',
        '--remux-video', 'mp4',
        // The ones YouTube makes by itself are only used if there are no others.
        ...(subtitles ? ['--write-subs', '--write-auto-subs', '--sub-langs', subtitles.language, '--convert-subs', 'srt', '--embed-subs'] : []),
    ];
    return [
        ...common(), '--quiet', '--progress', ...format,
        ...(speedLimit ? ['--limit-rate', `${speedLimit}K`] : []),
        // Without the second one, parts start a bit too early or end too late.
        ...(section ? ['--download-sections', `*${section.start}-${section.end}`, '--force-keyframes-at-cuts'] : []),
        '--output', path.join(workFolder(folder).replace(/%/g, '%%'), `${workName(id, options)}.%(ext)s`),
    ];
}

let running = 0; // How many downloads need the work folder right now

// Removes what a download has left behind.
function cleanUp(id, options) {
    const folder = workFolder(options.folder);
    try {
        for (const file of fs.readdirSync(folder)) {
            if (file.startsWith(`${workName(id, options)}.`)) fs.rmSync(path.join(folder, file), { force: true });
        }
        // Another download may be about to write its first file. This only works if the folder is empty.
        if (!running) fs.rmdirSync(folder);
    } catch { /* There is nothing to remove, or it's still needed */ }
}

// Subtitles that were kept next to a video, with the end of their name: ".en.srt".
function findSubtitles(file) {
    const { dir, name } = path.parse(file);
    return fs.readdirSync(dir).filter((other) => other.startsWith(`${name}.`) && other.endsWith('.srt'))
        .map((other) => ({ file: path.join(dir, other), suffix: other.slice(name.length) }));
}

// Downloads in the background. onProgress gets { stage, downloaded, total, speed, eta }.
// Resolves to { ok, file, resolution, subtitles, error }, the files still have to be moved to their place.
function startDownload(id, options, onProgress) {
    const number = (text) => (Number.isFinite(Number(text)) ? Number(text) : null);
    let file = null;
    let resolution = '';
    let error = null;

    running += 1;
    const { done, cancel } = runPiped([
        ...downloadArgs(id, options),
        '--newline',
        '--progress-template', 'download:@P %(info.vcodec)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
        '--progress-template', 'postprocess:@M',
        '--print', 'after_move:@F %(resolution)s|%(filepath)s',
        ...link(id, options),
    ], {
        onStdout(line) {
            if (line.startsWith('@F ')) {
                const at = line.indexOf('|');
                resolution = line.slice(3, at);
                file = line.slice(at + 1);
            }
            if (!line.startsWith('@P ')) return;
            const [vcodec, downloaded, total, speed, eta] = line.slice(3).split('|');
            onProgress({
                stage: vcodec === 'none' ? 'audio' : 'video',
                downloaded: number(downloaded),
                total: number(total),
                speed: number(speed),
                eta: number(eta),
            });
        },
        onStderr(line) {
            if (line.startsWith('ERROR:')) error = errorText(line);
            else if (line.includes('@M')) onProgress({ stage: 'processing' });
        },
    });

    return {
        cancel,
        done: done.finally(() => { running -= 1; }).then((ok) => ({ ok, file, resolution, subtitles: ok && file ? findSubtitles(file) : [], error: ok ? null : error ?? 'The download failed' })),
    };
}

async function readJson(args, failure) {
    let json = '';
    let error = null;
    const ok = await runPiped(args, {
        onStdout(line) { json += line; },
        onStderr(line) { if (line.startsWith('ERROR:')) error = errorText(line); },
    }).done;
    if (!ok) throw new Error(error ?? failure);
    return JSON.parse(json);
}

// The languages with subtitles, and the spoken one if YouTube has written it down by itself.
function listSubtitles({ subtitles, automatic_captions: automatic, language }) {
    const languages = Object.keys(subtitles ?? {}).filter((name) => name !== 'live_chat');
    const spoken = Object.keys(automatic ?? {}).find((name) => name.endsWith('-orig'))?.replace(/-orig$/, '') ?? language;
    return [
        ...languages.map((name) => ({ language: name, automatic: false })),
        ...(spoken && automatic?.[spoken] && !languages.includes(spoken) ? [{ language: spoken, automatic: true }] : []),
    ];
}

// Files and unknown sites have no IDs of their own, their names could be the same elsewhere.
const idOf = (extractor, id, url) => (!extractor || !id || extractor === 'Generic' ? makeId('web', url) : makeId(extractor, id));

const PLAYABLE = ['mp4', 'webm', 'mkv', 'mov', 'ogv', 'avi', 'flv', 'ts', 'm3u8', '3gp'];
const isPicture = (format) => (format.vcodec ? format.vcodec !== 'none' : Boolean(format.height) || PLAYABLE.includes(format.ext));

function toInfo(info, id = null) {
    const pictures = (info.formats ?? []).filter(isPicture);
    // The short side is what people call "1080p", also for vertical videos.
    const heights = pictures.filter((format) => format.width && format.height).map((format) => Math.min(format.width, format.height));
    const youtube = info.extractor_key === 'Youtube' || isYoutubeId(id);
    const url = info.webpage_url ?? info.original_url;
    if (info.formats?.length && info.formats.every((format) => /preview/.test(format.format_id ?? ''))) throw new Error(`${siteName(url)} only offers a short preview of this`);
    return {
        id: id ?? (youtube ? info.id : idOf(info.extractor_key, info.id, url)),
        url: youtube ? null : url,
        provider: youtube ? 'YouTube' : siteName(url),
        thumbnail: youtube ? null : info.thumbnail ?? null,
        title: info.title,
        channel: info.channel ?? info.uploader ?? '',
        duration: info.duration ?? null,
        track: info.track ?? null,
        artist: info.artists?.join(', ') ?? info.artist ?? null,
        album: info.album ?? null,
        year: info.release_year ?? null,
        video: pictures.length > 0,
        music: !pictures.length || Boolean(info.track) || (info.categories ?? []).includes('Music'),
        live: ['is_live', 'is_upcoming'].includes(info.live_status),
        heights: [...new Set(heights)].sort((a, b) => b - a),
        subtitles: listSubtitles(info),
        chapters: (info.chapters ?? []).map((chapter) => ({ title: chapter.title, start: chapter.start_time, end: chapter.end_time })),
    };
}

// "https://x.com/album/two-words" to "two words", for lists that don't say what is in them.
const nameFrom = (url) => decodeURIComponent(URL.parse(url)?.pathname.split('/').filter(Boolean).at(-1) ?? url).replace(/[-_]+/g, ' ');

// The entries of a list, with what is known about each of them.
function toEntries(list) {
    const page = list.webpage_url;
    const provider = siteName(page ?? '');
    return (list.entries ?? []).map((entry, i) => {
        if (!entry) return null;
        const own = entry.webpage_url ?? entry.url;
        // Several videos on one page have no address of their own.
        const url = entry._type === 'url' || entry._type === 'url_transparent' || (own && own !== page) ? own : page;
        if (!/^https?:/.test(url ?? '')) return null;
        if (entry.ie_key === 'Youtube' && isYoutubeId(entry.id)) return { id: entry.id, title: entry.title, channel: entry.channel ?? entry.uploader ?? '', duration: entry.duration ?? null, provider: 'YouTube' };
        const site = siteName(url);
        return {
            id: idOf(entry.extractor_key ?? entry.ie_key, entry.id && `${entry.id}${url === page ? `-${i + 1}` : ''}`, url === page ? `${url}#${i + 1}` : url),
            url,
            ...(url === page ? { item: i + 1 } : {}),
            title: entry.title ?? nameFrom(url),
            channel: entry.artists?.join(', ') ?? entry.channel ?? entry.uploader ?? list.uploader ?? '',
            duration: entry.duration ?? null,
            cover: entry.thumbnails?.at(-1)?.url ?? entry.thumbnail ?? null,
            provider: site || provider,
        };
    }).filter(Boolean);
}

// Looks up something without downloading it. Resolves to what toInfo returns, or { list } if
// there is more than one thing at that address.
async function getInfo(id, source = {}, limit = 500) {
    const args = isYoutubeId(id) && !source.url ? ['--dump-json'] : ['--flat-playlist', '--dump-single-json', '--playlist-end', String(limit)];
    let info = await readJson([...common(), ...args, ...link(id, source)], 'Could not read this');
    if (info._type === 'playlist') {
        if (source.item && info.entries?.[0]?.formats) [info] = info.entries;
        else {
            const entries = toEntries(info);
            if (!entries.length) throw new Error('Ripflow found nothing it can download there');
            if (entries.length === 1 && entries[0].url !== source.url) return getInfo(id, entries[0]);
            if (entries.length === 1 && info.entries[0].formats) return toInfo({ ...info.entries[0], webpage_url: source.url }, id);
            return { list: { title: info.title ?? nameFrom(source.url), entries } };
        }
    }
    return toInfo(info, id);
}

// Searches on YouTube or SoundCloud.
async function search(text, count, site = 'youtube') {
    const prefix = site === 'soundcloud' ? 'scsearch' : 'ytsearch';
    const found = await readJson([...common(), '--flat-playlist', '--dump-single-json', '--', `${prefix}${count}:${text}`], 'The search did not work');
    if (site === 'soundcloud') return toEntries({ ...found, webpage_url: 'https://soundcloud.com' });
    return (found.entries ?? []).filter((entry) => entry && isYoutubeId(entry.id) && entry.title).map((entry) => ({
        id: entry.id, title: entry.title, channel: entry.channel ?? entry.uploader ?? '', duration: entry.duration ?? null, provider: 'YouTube',
    }));
}

// Lists the videos of a playlist, without looking at each of them.
async function getPlaylist(id, limit) {
    const { title, entries } = await readJson([
        ...common(), '--flat-playlist', '--dump-single-json', '--playlist-end', String(limit),
        '--', `https://www.youtube.com/playlist?list=${id}`,
    ], 'Could not read this playlist');
    return {
        title: title ?? 'Playlist',
        entries: (entries ?? [])
            // Private and deleted videos are listed, but have no channel.
            .filter((entry) => entry?.title && (entry.channel ?? entry.uploader))
            .map((entry) => ({
                id: entry.id, title: entry.title, channel: entry.channel ?? entry.uploader, duration: entry.duration ?? null,
            })),
    };
}

module.exports = { isInstalled, install, update, startDownload, cleanUp, getInfo, getPlaylist, search, workFolder };
