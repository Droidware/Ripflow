// Keeps the built app up to date with the releases on GitHub.
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

const { version } = require('../package.json');
const { downloadFile, readText } = require('./fetch');
const { BASE, PACKAGED } = require('./paths');
const { findChecksum } = require('./tools');

const run = promisify(execFile);

const RELEASES = 'https://github.com/Droidware/Ripflow/releases/download';
const LATEST = 'https://api.github.com/repos/Droidware/Ripflow/releases/latest';

// What gets replaced: the .exe, or the whole .app on a Mac.
const MAC = process.platform === 'darwin';
// The .exe unpacks the app and starts it, and says where it is itself.
const EXE = MAC ? process.execPath : process.env.RIPFLOW_EXE ?? path.join(BASE, 'Ripflow.exe');
const APP = MAC ? path.resolve(EXE, '../../..') : EXE;
const ASSET = MAC ? `Ripflow-mac${process.arch === 'x64' ? '-intel' : ''}.zip` : 'Ripflow.exe';
const OLD = MAC ? path.join(path.dirname(APP), '.Ripflow.old.app') : `${EXE}.old`;
const NEW = path.join(path.dirname(APP), MAC ? '.Ripflow.update' : 'Ripflow.update.exe');

// macOS runs a new app from a hidden, read-only place until it's moved to another folder.
const SUPPORTED = PACKAGED && (MAC
    ? APP.endsWith('.app') && !APP.includes('/AppTranslocation/')
    : process.platform === 'win32' && process.arch === 'x64');

const remove = (target) => fs.rmSync(target, { recursive: true, force: true });

// Downloads a version next to this one. Resolves to what has to take its place, and the program in it.
async function download(tag) {
    const checksum = findChecksum(await readText(`${RELEASES}/${tag}/${ASSET}.sha256`), ASSET);
    const url = `${RELEASES}/${tag}/${ASSET}`;
    if (!MAC) {
        await downloadFile(url, NEW, { checksum });
        return { app: NEW, exe: NEW };
    }
    remove(NEW);
    fs.mkdirSync(NEW);
    const zip = path.join(NEW, ASSET);
    await downloadFile(url, zip, { checksum });
    await run('/usr/bin/ditto', ['-x', '-k', zip, NEW]);
    const app = path.join(NEW, 'Ripflow.app');
    return { app, exe: path.join(app, 'Contents/MacOS/Ripflow') };
}

// Whether version a is newer than b. Anything that isn't a plain version never is.
function isNewer(a, b) {
    const [left, right] = [a, b].map((text) => text.match(/^v?(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number));
    if (!left || !right) return false;
    const i = left.findIndex((part, at) => part !== right[at]);
    return i >= 0 && left[i] > right[i];
}

// Puts a newer version in the place of this one, which is used from the next start on.
// Resolves to its version, or null if this is the latest one.
async function installUpdate() {
    if (!SUPPORTED) return null;
    const { tag_name: tag } = JSON.parse(await readText(LATEST));
    if (!isNewer(tag, version)) return null;

    try {
        const { app, exe } = await download(tag);
        const { stdout } = await run(exe, ['--check'], { timeout: 60_000, windowsHide: true });
        if (stdout.trim() !== `ripflow ${tag.slice(1)} ok`) throw new Error('The new version does not start');

        // Windows can't overwrite a running program, but it can rename it.
        remove(OLD);
        fs.renameSync(APP, OLD);
        try {
            fs.renameSync(app, APP);
        } catch (error) {
            fs.renameSync(OLD, APP);
            throw error;
        }
    } finally {
        remove(NEW);
    }
    return tag.slice(1);
}

// Removes the previous version, which may still be closing.
function removeOld(tries = 5) {
    if (!SUPPORTED) return;
    try {
        remove(OLD);
        // The .exe has unpacked every version into a folder of its own.
        const unpacked = path.join(BASE, 'app');
        for (const name of MAC ? [] : fs.readdirSync(unpacked)) if (name !== version) remove(path.join(unpacked, name));
    } catch {
        if (tries > 1) setTimeout(() => removeOld(tries - 1), 3000).unref();
    }
}

// Starts the new version. This one has to quit right after.
function startNew() {
    if (MAC) spawn('/usr/bin/open', ['-n', APP], { detached: true, stdio: 'ignore' }).unref();
    else spawn(EXE, [], { detached: true, stdio: 'ignore' }).unref();
}

module.exports = { EXE, SUPPORTED, isNewer, installUpdate, removeOld, startNew };
