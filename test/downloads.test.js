const { TEMP, until } = require('./helpers/setup');
const assert = require('node:assert');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// Runs the stand-in instead of yt-dlp. Everything around it is real.
const { spawn } = childProcess;
const calls = [];
childProcess.spawn = (command, args, options) => {
    if (!path.basename(command).startsWith('yt-dlp')) return spawn(command, args, options);
    calls.push(args);
    return spawn(process.execPath, [path.join(__dirname, 'helpers/fake-ytdlp.js'), ...args], options);
};
const ytdlp = require('../src/ytdlp');

const ID = 'jNQXAC9IVRw';
const folder = path.join(TEMP, '100% music');
const valueOf = (args, name) => args[args.indexOf(name) + 1];

test('downloads a video and reports the progress', async () => {
    const progress = [];
    const result = await ytdlp.startDownload(ID, { kind: 'video', height: 1080, folder }, (step) => progress.push(step)).done;
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.error, null);
    assert.strictEqual(result.resolution, '1920x1080');
    assert.strictEqual(fs.readFileSync(result.file, 'utf8'), 'finished');
    assert.ok(result.file.startsWith(folder));

    const steps = progress.filter((step) => step.stage !== 'processing');
    assert.deepStrictEqual(steps, [
        { stage: 'video', downloaded: 50, total: 100, speed: 25.5, eta: 2 },
        { stage: 'audio', downloaded: 10, total: null, speed: null, eta: null },
    ]);
    assert.ok(progress.some((step) => step.stage === 'processing'));
});

test('asks for the right format', async () => {
    const argsFor = async (options) => {
        await ytdlp.startDownload(ID, { folder, ...options }, () => {}).done;
        return calls.at(-1);
    };
    assert.match(valueOf(await argsFor({ kind: 'video', height: 1080 }), '--format-sort'), /^res:1080,.*h264/);
    assert.doesNotMatch(valueOf(await argsFor({ kind: 'video', height: 2160 }), '--format-sort'), /h264/);
    assert.match(valueOf(await argsFor({ kind: 'video', height: null }), '--format-sort'), /^res,/);
    assert.strictEqual(valueOf(await argsFor({ kind: 'audio', audioFormat: 'm4a' }), '--audio-format'), 'm4a');
    assert.deepStrictEqual(calls.at(-1).slice(-2), ['--', `https://www.youtube.com/watch?v=${ID}`]);
});

test('asks for parts, subtitles and a speed limit only if they are wanted', async () => {
    const argsFor = async (options) => {
        await ytdlp.startDownload(ID, { folder, kind: 'video', ...options }, () => {}).done;
        return calls.at(-1);
    };
    const plain = await argsFor({ speedLimit: 0, section: null, subtitles: null });
    for (const name of ['--limit-rate', '--download-sections', '--write-subs']) assert.ok(!plain.includes(name));

    const args = await argsFor({ speedLimit: 500, section: { start: 10, end: 20.5 }, subtitles: { language: 'ja', file: true } });
    assert.strictEqual(valueOf(args, '--limit-rate'), '500K');
    assert.strictEqual(valueOf(args, '--download-sections'), '*10-20.5');
    assert.ok(args.includes('--force-keyframes-at-cuts'));
    assert.strictEqual(valueOf(args, '--sub-langs'), 'ja');
    // Without this, parts of songs are too long.
    assert.ok((await argsFor({ kind: 'audio', audioFormat: 'mp3', section: { start: 1, end: 2 } })).includes('--force-keyframes-at-cuts'));
});

test('reports why a download failed', async () => {
    const { ok, file, error } = await ytdlp.startDownload('broken_____', { kind: 'video', folder }, () => {}).done;
    assert.deepStrictEqual({ ok, file, error }, { ok: false, file: null, error: 'Video unavailable' });
});

test('stops a download and removes what it left behind', async () => {
    const options = { kind: 'video', height: null, folder: path.join(TEMP, 'stopped') };
    let started = false;
    const { done, cancel } = ytdlp.startDownload('endless____', options, () => { started = true; });
    await until(() => started);
    cancel();
    assert.strictEqual((await done).ok, false);
    assert.strictEqual(fs.readdirSync(path.join(options.folder, '.ripflow')).length, 1);
    ytdlp.cleanUp('endless____', options);
    assert.deepStrictEqual(fs.readdirSync(options.folder), []);
});

test('keeps the work folder as long as another download needs it', async () => {
    const options = { kind: 'video', height: null, folder: path.join(TEMP, 'shared') };
    let started = false;
    const { done, cancel } = ytdlp.startDownload('endless____', options, () => { started = true; });
    await until(() => started);
    const work = path.join(options.folder, '.ripflow');
    for (const name of fs.readdirSync(work)) fs.rmSync(path.join(work, name));
    ytdlp.cleanUp(ID, options);
    assert.ok(fs.existsSync(work));
    cancel();
    await done;
    ytdlp.cleanUp(ID, options);
    assert.ok(!fs.existsSync(work));
});

test('looks up a video', async () => {
    const info = await ytdlp.getInfo(ID);
    assert.strictEqual(info.title, 'A video');
    assert.deepStrictEqual(info.heights, [1080, 360]);
    assert.strictEqual(info.live, false);
    await assert.rejects(ytdlp.getInfo('broken_____'), { message: 'Video unavailable' });
});

test('lists a playlist without private videos', async () => {
    assert.deepStrictEqual(await ytdlp.getPlaylist('PL1234567890', 50), {
        title: 'My list',
        entries: [
            { id: 'aaaaaaaaaaa', title: 'One', channel: 'Someone', duration: 10 },
            { id: 'ccccccccccc', title: 'Two', channel: 'Someone else', duration: null },
        ],
    });
});
