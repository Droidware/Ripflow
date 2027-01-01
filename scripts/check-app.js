// Starts the built app like a user would, on a computer without ffmpeg, and checks that it sets
// itself up, shows its window, can convert to every format, and quits once the window is closed.
// Meant for GitHub Actions. With a file name after it, it also saves a picture of the window there.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAC = process.platform === 'darwin';
const BUILD = path.join(__dirname, '../build');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ripflow-check-'));
const BIN = MAC ? path.join(os.homedir(), 'Library/Application Support/Ripflow/bin') : path.join(BUILD, 'bin');
const PORT = 9777; // Where the window can be controlled from
const PICTURE = process.argv[2];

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
    const args = [`--remote-debugging-port=${PORT}`];
    if (MAC) {
        execFileSync('open', ['--env', `RIPFLOW_DATA=${DATA}`, path.join(BUILD, 'Ripflow.app'), '--args', ...args]);
        return;
    }
    const PATH = path.join(process.env.SystemRoot, 'System32');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH'));
    spawn(path.join(BUILD, 'Ripflow.exe'), args, { detached: true, stdio: 'ignore', env: { ...env, PATH, RIPFLOW_DATA: DATA } }).unref();
}

const findWindow = () => fetch(`http://127.0.0.1:${PORT}/json`)
    .then((res) => res.json())
    .then((pages) => pages.find((page) => page.url.startsWith('ripflow://')), () => null);

// Lets this script run code in the window.
async function connect({ webSocketDebuggerUrl }) {
    const socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
    });
    const waiting = new Map();
    socket.onmessage = ({ data }) => {
        const { id, result } = JSON.parse(data);
        waiting.get(id)?.(result);
        waiting.delete(id);
    };
    let count = 0;
    const send = (method, params) => new Promise((resolve) => {
        waiting.set(count += 1, resolve);
        socket.send(JSON.stringify({ id: count, method, params }));
    });
    return {
        send,
        async run(expression) {
            const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
            return result.value;
        },
    };
}

async function main() {
    start();
    const window = await connect(await until('starts', findWindow, 60));
    await until('downloads what is missing', async () => {
        // The page may still be loading.
        const answer = await window.run("window.ripflow?.call('hello')");
        if (!answer) return false;
        const { setup } = answer.result.state;
        if (setup.state === 'error') throw new Error(`Setup failed: ${setup.message}`);
        return setup.state === 'ready';
    }, 240);
    console.log(`    ${fs.readdirSync(BIN).join(', ')}`);
    await until('shows its window', () => window.run("document.body.classList.contains('ready') && document.visibilityState === 'visible'"), 10);
    if (PICTURE) fs.writeFileSync(PICTURE, Buffer.from((await window.send('Page.captureScreenshot')).data, 'base64'));

    const ffmpeg = path.join(BIN, 'ffmpeg', 'ffmpeg');
    execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240', '-c:v', 'mpeg4', path.join(DATA, 'test.mkv')]);
    // Through the app itself, so that the ffmpeg it has downloaded needs to know all of them.
    const formats = ['mp3', 'm4a', 'opus', 'ogg', 'flac', 'wav', 'mp4', 'mkv'];
    const ask = (name, body) => window.run(`window.ripflow.call(${JSON.stringify(name)}, ${JSON.stringify(body ?? {})})`);
    for (const format of formats) {
        const { error } = await ask('convert', { paths: [path.join(DATA, 'test.mkv')], format, folder: path.join(DATA, 'converted') });
        if (error) throw new Error(error);
    }
    await until(`converts to ${formats.join(', ')}`, async () => {
        const { conversions, library } = (await ask('hello')).result;
        const failed = conversions.find((job) => job.state === 'failed');
        if (failed) throw new Error(`${failed.format}: ${failed.error}`);
        return conversions.every((job) => job.state === 'done') && library.length === formats.length;
    }, 60);
    execFileSync(path.join(BIN, 'yt-dlp' + (MAC ? '' : '.exe')), ['--version']);
    console.log('ok  yt-dlp runs');

    window.send('Runtime.evaluate', { expression: 'window.close()' });
    await until('quits after its window was closed', async () => !await findWindow(), 20);
}

main().then(() => process.exit(), (error) => {
    // Shown at the top of the run on GitHub
    console.log(`::error::${error.message.replace(/\n/g, ' ')}`);
    process.exit(1);
});
