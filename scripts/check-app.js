// Starts the built app like a user would, on a computer without ffmpeg, and checks that it sets
// itself up, can convert to MP3, and quits once its window is closed. Meant for GitHub Actions.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const MAC = process.platform === 'darwin';
const BUILD = path.join(__dirname, '../build');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ripflow-check-'));
const BIN = MAC ? path.join(os.homedir(), 'Library/Application Support/Ripflow/bin') : path.join(BUILD, 'bin');
const INSTANCE = path.join(DATA, 'instance.json');

async function until(name, check, seconds) {
    const end = Date.now() + seconds * 1000;
    for (;;) {
        const result = await check();
        if (result) {
            console.log(`ok  ${name}`);
            return result;
        }
        if (Date.now() > end) throw new Error(`Failed: ${name}`);
        await new Promise((resolve) => { setTimeout(resolve, 200); });
    }
}

function start() {
    if (MAC) {
        execFileSync('open', ['--env', `RIPFLOW_DATA=${DATA}`, '--env', 'RIPFLOW_NO_WINDOW=1', path.join(BUILD, 'Ripflow.app')]);
        return;
    }
    const PATH = path.join(process.env.SystemRoot, 'System32');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH'));
    spawn(path.join(BUILD, 'Ripflow.exe'), [], { detached: true, stdio: 'ignore', env: { ...env, PATH, RIPFLOW_DATA: DATA, RIPFLOW_NO_WINDOW: '1' } }).unref();
}

async function main() {
    start();
    const { port } = await until('starts', () => fs.existsSync(INSTANCE) && JSON.parse(fs.readFileSync(INSTANCE, 'utf8')), 30);

    let setup = {};
    const window = http.get({ host: '127.0.0.1', port, path: '/events', headers: { 'Sec-Fetch-Site': 'same-origin' } }, (res) => {
        let text = '';
        res.on('error', () => {});
        res.on('data', (data) => {
            text += data;
            const states = [...text.matchAll(/event: state\ndata: (.*)\n\n/g)];
            if (states.length) setup = JSON.parse(states.at(-1)[1]).setup;
        });
    });
    window.on('error', () => {});
    await until('downloads what is missing', () => {
        if (setup.state === 'error') throw new Error(`Setup failed: ${setup.message}`);
        return setup.state === 'ready';
    }, 240);
    console.log(`    ${fs.readdirSync(BIN).join(', ')}`);

    const ffmpeg = path.join(BIN, 'ffmpeg', 'ffmpeg');
    execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', path.join(DATA, 'test.mp3')]);
    console.log('ok  converts to MP3');
    execFileSync(path.join(BIN, 'yt-dlp' + (MAC ? '' : '.exe')), ['--version']);
    console.log('ok  yt-dlp runs');

    window.destroy();
    await until('quits after its window was closed', () => !fs.existsSync(INSTANCE), 20);
}

main().catch((error) => {
    // Shown at the top of the run on GitHub
    console.log(`::error::${error.message.replace(/\n/g, ' ')}`);
    process.exitCode = 1;
});
