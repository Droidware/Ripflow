// Keeps the built .exe up to date with the releases on GitHub.
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { isSea } = require('node:sea');
const { promisify } = require('node:util');

const { version } = require('../package.json');
const { downloadFile, readText } = require('./fetch');
const { findChecksum } = require('./tools');

const RELEASES = 'https://github.com/Droidware/Ripflow/releases/download';
const LATEST = 'https://api.github.com/repos/Droidware/Ripflow/releases/latest';
const SUPPORTED = isSea() && process.platform === 'win32' && process.arch === 'x64';

const EXE = process.execPath;
const OLD = `${EXE}.old`;
const NEW = path.join(path.dirname(EXE), 'Ripflow.update.exe');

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
        const checksum = findChecksum(await readText(`${RELEASES}/${tag}/Ripflow.exe.sha256`), 'Ripflow.exe');
        await downloadFile(`${RELEASES}/${tag}/Ripflow.exe`, NEW, { checksum });
        const { stdout } = await promisify(execFile)(NEW, ['--check'], { timeout: 30_000, windowsHide: true });
        if (stdout.trim() !== `ripflow ${tag.slice(1)} ok`) throw new Error('The new version does not start');

        // Windows can't overwrite a running program, but it can rename it.
        fs.rmSync(OLD, { force: true });
        fs.renameSync(EXE, OLD);
        try {
            fs.renameSync(NEW, EXE);
        } catch (error) {
            fs.renameSync(OLD, EXE);
            throw error;
        }
    } finally {
        fs.rmSync(NEW, { force: true });
    }
    return tag.slice(1);
}

// Removes the previous version, which may still be closing.
function removeOld(tries = 5) {
    if (!SUPPORTED) return;
    try {
        fs.rmSync(OLD, { force: true });
    } catch {
        if (tries > 1) setTimeout(() => removeOld(tries - 1), 3000).unref();
    }
}

// Starts the new version on the same port, so that the open window can continue with it.
function startNew(port) {
    spawn(EXE, [], { detached: true, stdio: 'ignore', env: { ...process.env, RIPFLOW_PORT: String(port) } }).unref();
}

module.exports = { SUPPORTED, isNewer, installUpdate, removeOld, startNew };
