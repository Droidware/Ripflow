const { TEMP, until } = require('./helpers/setup');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { beforeEach, mock, test } = require('node:test');

// The queue uses the real settings, library and file names, only downloads and covers are made up.
const covers = require('../src/covers');
const metadata = require('../src/metadata');
const ytdlp = require('../src/ytdlp');

const running = []; // Downloads that wait for the test to end them
let matches = [];
mock.method(covers, 'fetchCover', async () => { throw new Error('No cover'); });
mock.method(covers, 'writeTags', async () => {});
mock.method(metadata, 'findSongs', async () => matches);
mock.method(ytdlp, 'update', async () => false);
mock.method(ytdlp, 'getInfo', async (id) => ({ id, title: 'Artist - Song (Official Video)', channel: 'Channel', duration: 60, live: id.startsWith('live') }));
mock.method(ytdlp, 'startDownload', (id, options, onProgress) => {
    let end;
    const done = new Promise((resolve) => { end = resolve; });
    const work = path.join(options.folder, '.ripflow', `${id}.${options.kind === 'audio' ? options.audioFormat : 'mp4'}`);
    const cancel = mock.fn(() => end({ ok: false }));
    running.push({
        id, cancel, onProgress,
        fail: (error) => end({ ok: false, error }),
        succeed() {
            fs.mkdirSync(path.dirname(work), { recursive: true });
            fs.writeFileSync(work, id);
            end({ ok: true, file: work, resolution: '1280x720' });
        },
    });
    return { done, cancel };
});

const { Jobs } = require('../src/jobs');
const { Library, Settings } = require('../src/store');

let jobs;
let library;
let settings;
let folder;
let count = 0;

beforeEach(() => {
    running.length = 0;
    matches = [];
    ytdlp.update.mock.mockImplementation(async () => false);
    fs.rmSync(process.env.RIPFLOW_DATA, { recursive: true, force: true });
    settings = new Settings();
    folder = path.join(TEMP, `downloads ${count += 1}`);
    settings.update({ folder });
    library = new Library();
    jobs = new Jobs(settings, library);
});

const video = (name, more) => ({
    videoId: name.padEnd(11, '_'), kind: 'video', height: null, audioFormat: 'mp3', tags: { title: name, artist: 'Someone' }, cover: 'x', duration: 5, ...more,
});
const song = (name, more) => video(name, { kind: 'audio', tags: { title: name, artist: 'Someone', album: 'Album' }, ...more });
const states = () => Object.fromEntries(jobs.list().map((job) => [job.tags.title, job.state]));
const idOf = (title) => jobs.list().find((job) => job.tags.title === title).id;

test('runs two downloads at once, and the rest in order', async () => {
    jobs.add(video('a'), video('b'), video('c'), video('d'));
    assert.deepStrictEqual(states(), { a: 'running', b: 'running', c: 'queued', d: 'queued' });
    running[1].succeed();
    await until(() => states().b === 'done');
    assert.deepStrictEqual(states(), { a: 'running', b: 'done', c: 'running', d: 'queued' });
    running[0].succeed();
    running[2].succeed();
    await until(() => running.length === 4);
    running[3].succeed();
    await until(() => !jobs.active);
    assert.deepStrictEqual(library.list().map((item) => item.title).sort(), ['a', 'b', 'c', 'd']);
});

test('saves a finished download under its name and in the library', async () => {
    let saved = 0;
    jobs.on('saved', () => { saved += 1; });
    jobs.add(song('a'));
    running[0].succeed();
    await until(() => !jobs.active);

    const [item] = library.list();
    assert.strictEqual(item.file, path.join(folder, 'audio', 'Someone - a [a__________].mp3'));
    assert.strictEqual(fs.readFileSync(item.file, 'utf8'), 'a__________');
    assert.deepStrictEqual([item.album, item.size, item.hasCover, item.missing], ['Album', 11, false, false]);
    assert.strictEqual(saved, 1);
    assert.ok(!fs.existsSync(path.join(folder, '.ripflow')));
});

test('shows progress, but nothing internal', () => {
    jobs.add(video('a'));
    running[0].onProgress({ stage: 'video', downloaded: 1, total: 2 });
    const [job] = jobs.list();
    assert.strictEqual(job.progress.downloaded, 1);
    assert.ok(!('stop' in job));
});

test('does not add what is in the queue already', () => {
    assert.strictEqual(jobs.add(video('a'), video('a'), song('a')), 2);
    assert.strictEqual(jobs.add(video('a')), 0);
    assert.strictEqual(jobs.add(video('a', { height: 720 })), 1);
});

test('cancels a download and starts the next one', async () => {
    jobs.add(video('a'), video('b'), video('c'));
    jobs.cancel(idOf('a'));
    assert.strictEqual(running[0].cancel.mock.callCount(), 1);
    assert.deepStrictEqual(states(), { a: 'cancelled', b: 'running', c: 'running' });
    await new Promise(setImmediate);
    assert.strictEqual(states().a, 'cancelled');
});

test('cancels everything without starting anything else', () => {
    jobs.add(video('a'), video('b'), video('c'), video('d'));
    jobs.cancelAll();
    assert.strictEqual(running.length, 2);
    assert.strictEqual(jobs.active, false);
});

test('shows why a download failed, and tries again', async () => {
    jobs.add(video('a'));
    running[0].fail('Video unavailable');
    await until(() => !jobs.active);
    assert.deepStrictEqual([jobs.list()[0].state, jobs.list()[0].error], ['failed', 'Video unavailable']);
    assert.strictEqual(library.list().length, 0);

    jobs.retry(idOf('a'));
    assert.strictEqual(jobs.list().length, 1);
    assert.strictEqual(jobs.list()[0].error, null);
    running[1].succeed();
    await until(() => states().a === 'done');
});

test('tries again by itself after a yt-dlp update, but only checks once', async () => {
    const before = ytdlp.update.mock.callCount();
    ytdlp.update.mock.mockImplementation(async () => true);
    jobs.add(video('a'));
    running[0].fail('Outdated');
    await until(() => running.length === 2);
    running[1].succeed();
    await until(() => states().a === 'done');
    await jobs.updateOnce();
    assert.strictEqual(ytdlp.update.mock.callCount() - before, 1);
});

test('only removes downloads that have ended', async () => {
    jobs.add(video('a'), video('b'), video('c'));
    jobs.remove(idOf('a'));
    jobs.remove(idOf('c'));
    assert.strictEqual(jobs.list().length, 3);
    running[0].succeed();
    await until(() => states().a === 'done');
    jobs.clear();
    assert.deepStrictEqual(states(), { b: 'running', c: 'running' });
});

test('says once when everything has finished', async () => {
    const results = [];
    jobs.on('finished', (result) => results.push(result));
    jobs.add(video('a'), video('b'));
    running[0].succeed();
    running[1].fail('No');
    await until(() => !jobs.active);
    assert.deepStrictEqual(results, [{ saved: ['a'], failed: ['b'] }]);
});

test('finds the details of songs from a list before downloading them', async () => {
    matches = [{ title: 'Song', artist: 'The Artist', album: 'The Album', cover: 'y', confident: true }];
    jobs.add(song('a', { lookup: true }));
    await until(() => running.length);
    assert.deepStrictEqual(jobs.list()[0].tags, { title: 'Song', artist: 'The Artist', album: 'The Album' });
    assert.strictEqual(jobs.list()[0].cover, 'y');
});

test('uses the title of the video if no song matches', async () => {
    matches = [{ title: 'Other', artist: 'Other', confident: false }];
    jobs.add(song('a', { lookup: true }));
    await until(() => running.length);
    const { artist, title } = jobs.list()[0].tags;
    assert.deepStrictEqual([artist, title], ['Artist', 'Song']);
});

test('refuses live streams from a list', async () => {
    jobs.add(song('live', { lookup: true }));
    await until(() => !jobs.active);
    assert.match(jobs.list()[0].error, /live stream/);
    assert.strictEqual(running.length, 0);
});

test('keeps both files if different videos get the same name', async () => {
    settings.update({ audioName: '{artist}/{title}' });
    const same = { title: 'Same', artist: 'Someone', album: '' };
    for (const name of ['a', 'b', 'a']) {
        jobs.add(song(name, { tags: same }));
        running.at(-1).succeed();
        await until(() => !jobs.active);
    }
    const names = library.list().map((item) => [item.videoId[0], path.relative(path.join(folder, 'audio'), item.file)]);
    assert.deepStrictEqual(names, [
        ['a', path.join('Someone', 'Same.mp3')],
        ['b', path.join('Someone', 'Same (2).mp3')],
    ]);
});
