const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { isSea } = require('node:sea');

const { BIN_DIR } = require('./paths');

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

// yt-dlp needs a JavaScript runtime to solve YouTube's challenges. The built .exe
// can't act as one, so it has to use a Node.js (or Deno) installed on the system.
const JS_RUNTIME = isSea() ? 'node' : `node:${process.execPath}`;

async function get(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not download ${url} (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
}

const isInstalled = () => fs.existsSync(BINARY);

// Downloads yt-dlp on first run and checks it against the published checksum.
async function install() {
    if (isInstalled()) return;

    const asset = ASSETS[`${process.platform}-${process.arch}`];
    if (!asset) throw new Error(`Unsupported system: ${process.platform} ${process.arch}`);

    const [binary, sums] = await Promise.all([get(`${RELEASE}/${asset}`), get(`${RELEASE}/SHA2-256SUMS`)]);
    const expected = sums.toString().split('\n').map((line) => line.trim().split(/\s+/))
        .find(([, name]) => name === asset)?.[0];
    const actual = createHash('sha256').update(binary).digest('hex');
    if (actual !== expected) throw new Error('The yt-dlp download failed its checksum, please try again');

    fs.mkdirSync(BIN_DIR, { recursive: true });
    fs.writeFileSync(`${BINARY}.tmp`, binary, { mode: 0o755 });
    fs.renameSync(`${BINARY}.tmp`, BINARY);
}

function run(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(BINARY, args, { stdio: ['ignore', 'inherit', 'inherit'] });
        child.on('error', reject);
        child.on('close', (code) => resolve(code === 0));
    });
}

// Like run(), but hands each line of output to the callbacks instead of the terminal.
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

function hasFfmpeg() {
    return spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
}

const COMMON = ['--ignore-config', '--js-runtimes', JS_RUNTIME, '--no-playlist'];
const link = (id) => ['--', `https://www.youtube.com/watch?v=${id}`];
const errorText = (line) => line.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]{11}:\s*)?/, '');

// Turns text into something that can be used in a file name, also inside a yt-dlp template.
function safeName(text) {
    const name = text.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 150).replace(/[. ]+$/, '');
    return name.replace(/%/g, '%%');
}

// Without a height this picks the best quality there is. Up to 1080p it prefers H.264,
// which plays everywhere. YouTube only offers higher resolutions in newer formats.
function downloadArgs(id, { kind, height, folder, audioFormat = 'mp3', name }) {
    const base = (name && safeName(name)) || '%(title).150B';
    const output = (file) => ['--output', path.join(folder.replace(/%/g, '%%'), kind, `${file}.%(ext)s`)];
    const format = kind === 'audio' ? [
        ...output(`${base} [%(id)s]`),
        // M4A can be saved exactly as YouTube has it, without converting.
        '--format', audioFormat === 'm4a' ? 'ba[acodec^=mp4a]/ba/b' : 'ba/b',
        '--extract-audio',
        '--audio-format', audioFormat,
        '--audio-quality', '0',
    ] : [
        ...output(`${base} [%(id)s] %(resolution)s`),
        '--format', 'bv*+ba/b',
        '--format-sort', !height ? 'res,fps,ext:mp4:m4a'
            : height <= 1080 ? `res:${height},fps,vcodec:h264,ext:mp4:m4a`
            : `res:${height},fps,ext:mp4:m4a`,
        '--merge-output-format', 'mp4',
        '--remux-video', 'mp4',
    ];
    return [...COMMON, '--windows-filenames', '--quiet', '--progress', ...format];
}

// Downloads with yt-dlp's own progress bar, for the terminal.
const download = (id, options) => run([...downloadArgs(id, options), ...link(id)]);

// Downloads in the background. onProgress gets { stage, downloaded, total, speed, eta }.
function startDownload(id, options, onProgress) {
    const number = (text) => (Number.isFinite(Number(text)) ? Number(text) : null);
    let file = null;
    let error = null;

    const { done, cancel } = runPiped([
        ...downloadArgs(id, options),
        '--newline',
        '--progress-template', 'download:@P %(info.vcodec)s|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
        '--progress-template', 'postprocess:@M',
        '--print', 'after_move:@F %(filepath)s',
        ...link(id),
    ], {
        onStdout(line) {
            if (line.startsWith('@F ')) file = line.slice(3);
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
        done: done.then((ok) => ({ ok, file, error: ok ? null : error ?? 'The download failed' })),
    };
}

// Looks up a video without downloading it.
async function getInfo(id) {
    let json = '';
    let error = null;
    const ok = await runPiped([...COMMON, '--dump-json', ...link(id)], {
        onStdout(line) { json += line; },
        onStderr(line) { if (line.startsWith('ERROR:')) error = errorText(line); },
    }).done;
    if (!ok) throw new Error(error ?? 'Could not read this video');

    const info = JSON.parse(json);
    // The short side is what people call "1080p", also for vertical videos.
    const heights = info.formats
        .filter((format) => format.vcodec && format.vcodec !== 'none' && format.width && format.height)
        .map((format) => Math.min(format.width, format.height));
    return {
        id,
        title: info.title,
        channel: info.channel ?? info.uploader ?? '',
        duration: info.duration ?? null,
        track: info.track ?? null,
        artist: info.artists?.join(', ') ?? info.artist ?? null,
        album: info.album ?? null,
        year: info.release_year ?? null,
        music: Boolean(info.track) || (info.categories ?? []).includes('Music'),
        live: ['is_live', 'is_upcoming'].includes(info.live_status),
        heights: [...new Set(heights)].sort((a, b) => b - a),
    };
}

module.exports = { isInstalled, install, update, hasFfmpeg, download, startDownload, getInfo, safeName };
