// Network drives need more care than local ones: they can be slow, or gone for a while.
const fs = require('node:fs');
const path = require('node:path');

const WINDOWS = process.platform === 'win32';
const TIMEOUT = 6000;
const drives = new Map();

// "\\server\share", or a drive letter that stands for one. On a Mac they are in /Volumes.
function rootOf(file) {
    if (WINDOWS) return path.parse(path.resolve(file)).root;
    return file.match(/^\/(Volumes|mnt|media|net)\/[^/]+/)?.[0] ?? '/';
}

function isNetwork(file) {
    const root = rootOf(file);
    if (!WINDOWS) return root !== '/';
    if (root.startsWith('\\\\')) return true;
    if (!drives.has(root)) {
        let network = false;
        try {
            // Windows says what is behind the letter.
            network = fs.realpathSync.native(root).startsWith('\\\\');
        } catch {
            return true; // It's not there right now. Local drives are.
        }
        drives.set(root, network);
    }
    return drives.get(root);
}

const within = (promise, ms = TIMEOUT) => {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No answer')), ms); }),
    ]).finally(() => clearTimeout(timer));
};

const exists = (file) => within(fs.promises.access(file)).then(() => true, () => false);
// Whether a drive answers at all.
const isReachable = (file) => (isNetwork(file) ? exists(rootOf(file)) : Promise.resolve(true));

// Moves a file, also to another drive. There it only gets its name once it's complete.
async function move(file, target) {
    try {
        await fs.promises.rename(file, target);
    } catch (error) {
        if (error.code !== 'EXDEV') throw error;
        const temp = `${target}.part`;
        try {
            await fs.promises.copyFile(file, temp);
            await fs.promises.rename(temp, target);
        } catch (failure) {
            await fs.promises.rm(temp, { force: true }).catch(() => {});
            throw failure;
        }
        await fs.promises.rm(file, { force: true });
    }
}

// Calls work for every item, a few at the same time.
async function forEach(items, count, work) {
    const left = [...items];
    await Promise.all(Array.from({ length: count }, async () => {
        while (left.length) await work(left.shift());
    }));
}

module.exports = { rootOf, isNetwork, within, exists, isReachable, move, forEach };
