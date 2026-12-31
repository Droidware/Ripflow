// Finds the programs Ripflow needs besides yt-dlp: ffmpeg, and a JavaScript runtime that
// yt-dlp uses to solve YouTube's challenges. On Windows, missing ones are downloaded.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { isSea } = require('node:sea');

const { downloadFile, readText } = require('./fetch');
const { BIN_DIR } = require('./paths');

const WINDOWS = process.platform === 'win32';
const ARM = process.arch === 'arm64';
const FFMPEG_DIR = path.join(BIN_DIR, 'ffmpeg');
const DENO_DIR = path.join(BIN_DIR, 'deno');
const FFMPEG_RELEASE = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download';
const DENO_RELEASE = 'https://github.com/denoland/deno/releases/latest/download';

const found = { ffmpeg: null, runtime: null };

function output(command, args) {
    const { status, stdout } = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
    return status === 0 ? stdout : null;
}

// The folder with ffmpeg and ffprobe. An empty text means that they are on the PATH.
function findFfmpeg() {
    return [FFMPEG_DIR, ''].find((dir) => ['ffmpeg', 'ffprobe']
        .every((name) => output(path.join(dir, name), ['-version']) !== null)) ?? null;
}

// yt-dlp needs Node.js 22 or Deno 2.3, older ones are treated as missing.
function isRecent(name, version) {
    const [, major, minor] = version?.match(/(\d+)\.(\d+)/)?.map(Number) ?? [];
    return name === 'node' ? major >= 22 : major > 2 || (major === 2 && minor >= 3);
}

// Returns the runtime the way yt-dlp wants it: "name" or "name:path".
function findRuntime() {
    // The built .exe can't act as Node.js, but the one running the code can.
    if (!isSea()) return `node:${process.execPath}`;
    const deno = path.join(DENO_DIR, 'deno.exe');
    if (isRecent('deno', output(deno, ['--version']))) return `deno:${deno}`;
    return ['node', 'deno'].find((name) => isRecent(name, output(name, ['--version']))) ?? null;
}

// Finds the SHA-256 of a file in a list of checksums. Deno's has only one, in the format of PowerShell.
function findChecksum(text, name) {
    const line = text.split('\n').find((entry) => entry.trim().split(/\s+/)[1] === name);
    return (line ?? text.match(/^Hash\s*:\s*(.+)$/m)?.[1])?.match(/\b[0-9a-f]{64}\b/i)?.[0].toLowerCase() ?? null;
}

// Downloads a .zip and puts the files from one of its folders in target.
async function installZip(url, sumsUrl, folder, target, onProgress) {
    const name = path.posix.basename(url);
    const checksum = findChecksum(await readText(sumsUrl), name);
    const temp = `${target}.tmp`;
    fs.rmSync(temp, { recursive: true, force: true });
    fs.mkdirSync(temp, { recursive: true });
    try {
        const zip = path.join(temp, 'download.zip');
        await downloadFile(url, zip, { checksum, onProgress });
        // Windows has its own tar, which also opens .zip files.
        const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
        const { status, stderr } = spawnSync(tar, ['-xf', zip, '-C', temp], { encoding: 'utf8', windowsHide: true });
        if (status !== 0) throw new Error(`Could not unpack ${name}. ${stderr ?? ''}`.trim());
        fs.rmSync(zip);
        fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(path.join(temp, folder), target);
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

// Makes sure that everything is there. onProgress gets { name, downloaded, total }.
async function install(onProgress = () => {}) {
    found.ffmpeg = findFfmpeg();
    if (found.ffmpeg === null) {
        if (!WINDOWS) throw new Error('ffmpeg is missing. Install it with your package manager, then try again.');
        const build = `ffmpeg-master-latest-${ARM ? 'winarm64' : 'win64'}-gpl-shared`;
        await installZip(`${FFMPEG_RELEASE}/${build}.zip`, `${FFMPEG_RELEASE}/checksums.sha256`, `${build}/bin`, FFMPEG_DIR,
            (progress) => onProgress({ name: 'ffmpeg', ...progress }));
        found.ffmpeg = findFfmpeg();
        if (found.ffmpeg === null) throw new Error('ffmpeg was downloaded, but it does not start');
    }

    found.runtime = findRuntime();
    if (found.runtime === null) {
        if (!WINDOWS) throw new Error('Node.js 22 or newer is missing');
        const url = `${DENO_RELEASE}/deno-${ARM ? 'aarch64' : 'x86_64'}-pc-windows-msvc.zip`;
        await installZip(url, `${url}.sha256sum`, '.', DENO_DIR, (progress) => onProgress({ name: 'Deno', ...progress }));
        found.runtime = findRuntime();
        if (found.runtime === null) throw new Error('Deno was downloaded, but it does not start');
    }
}

const ffmpegPath = () => path.join(found.ffmpeg ?? '', 'ffmpeg');

// Tells yt-dlp where to find everything.
const ytdlpArgs = () => [
    ...(found.runtime ? ['--no-js-runtimes', '--js-runtimes', found.runtime] : []),
    ...(found.ffmpeg ? ['--ffmpeg-location', found.ffmpeg] : []),
];

module.exports = { install, ffmpegPath, ytdlpArgs, findChecksum, isRecent };
