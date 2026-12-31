const { createHash } = require('node:crypto');
const fs = require('node:fs');

const STALLED = 30_000;

async function open(url, signal) {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Could not download ${url} (HTTP ${res.status})`);
    return res;
}

const readText = async (url) => (await open(url, AbortSignal.timeout(STALLED))).text();

// Downloads a file and checks it against its SHA-256. The file only exists afterwards if
// it is complete and correct. onProgress gets { downloaded, total }.
async function downloadFile(url, file, { checksum, mode, onProgress = () => {} }) {
    if (!checksum) throw new Error(`There is no checksum for ${url}`);
    const temp = `${file}.tmp`;
    const abort = new AbortController();
    let timer;
    // Large files may take long, but not without anything arriving.
    const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(() => abort.abort(new Error('The download stalled, please try again')), STALLED);
    };
    let handle;
    try {
        wait();
        const res = await open(url, abort.signal);
        const total = Number(res.headers.get('content-length')) || null;
        const hash = createHash('sha256');
        let downloaded = 0;
        handle = await fs.promises.open(temp, 'w', mode);
        for await (const chunk of res.body) {
            wait();
            hash.update(chunk);
            await handle.writeFile(chunk);
            downloaded += chunk.length;
            onProgress({ downloaded, total });
        }
        await handle.close();
        handle = null;
        if (hash.digest('hex') !== checksum) throw new Error('A download failed its checksum, please try again');
        fs.renameSync(temp, file);
    } finally {
        clearTimeout(timer);
        await handle?.close();
        fs.rmSync(temp, { force: true });
    }
}

module.exports = { readText, downloadFile };
