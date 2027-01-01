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
    jobs.start();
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

test('pauses and resumes downloads', async () => {
    jobs.add(video('a'), video('b'), video('c'));
    jobs.pause(idOf('a'));
    assert.strictEqual(running[0].cancel.mock.callCount(), 1);
    assert.deepStrictEqual(states(), { a: 'paused', b: 'running', c: 'running' });
    jobs.resume(idOf('a'));
    assert.strictEqual(states().a, 'queued');
    running[1].succeed();
    await until(() => running.length === 4);
    assert.strictEqual(running[3].id, 'a__________');

    jobs.pauseAll();
    assert.deepStrictEqual(states(), { a: 'paused', b: 'done', c: 'paused' });
    assert.strictEqual(jobs.active, false);
    jobs.resumeAll();
    await until(() => running.length === 6);
    assert.deepStrictEqual(states(), { a: 'running', b: 'done', c: 'running' });
});

test('continues the queue after a restart', async () => {
    jobs.add(video('a'), video('b'), video('c'), video('d'));
    jobs.pause(idOf('d'));
    running[0].fail('No');
    await until(() => states().a === 'failed');
    jobs.close();
    assert.deepStrictEqual(running.slice(1).map((one) => one.cancel.mock.callCount()), [1, 1]);

    running.length = 0;
    jobs = new Jobs(settings, library);
    assert.deepStrictEqual(states(), { a: 'failed', b: 'queued', c: 'queued', d: 'paused' });
    assert.strictEqual(running.length, 0);
    jobs.start();
    assert.deepStrictEqual(running.map((one) => one.id[0]), ['b', 'c']);
});

test('changes the order of what is waiting', async () => {
    jobs.add(video('a'), video('b'), video('c'), video('d'), video('e'));
    jobs.move(idOf('e'), idOf('c'));
    assert.deepStrictEqual(Object.keys(states()), ['a', 'b', 'e', 'c', 'd']);
    jobs.move(idOf('e'), null);
    jobs.move(idOf('d'), idOf('c'));
    assert.deepStrictEqual(Object.keys(states()), ['a', 'b', 'd', 'c', 'e']);
    running[0].succeed();
    await until(() => running.length === 3);
    assert.strictEqual(running[2].id[0], 'd');
});

test('downloads something from the history again', async () => {
    jobs.add(video('a'));
    running[0].succeed();
    await until(() => !jobs.active);
    jobs.retry(idOf('a'));
    assert.deepStrictEqual(jobs.list().map((job) => job.state), ['done', 'running']);
    running[1].succeed();
    await until(() => !jobs.active);
    assert.strictEqual(library.list().length, 1);
});

test('keeps a part of a song next to the whole one', async () => {
    const section = { start: 70, end: 80 };
    jobs.add(song('a'), song('a', { section }));
    running[0].succeed();
    await until(() => states().a === 'done' || library.list().length === 1);
    running[1].succeed();
    await until(() => !jobs.active);
    assert.deepStrictEqual(library.list().map((item) => [path.basename(item.file), item.duration]), [
        ['Someone - a [a__________] (1.10-1.20).mp3', 10],
        ['Someone - a [a__________].mp3', 5],
    ]);
    assert.ok(library.findSaved('a__________', 'audio', section));
    assert.ok(!library.findSaved('a__________', 'audio', { start: 0, end: 1 }));
});

test('a list inside a list becomes its own downloads', async () => {
    ytdlp.getInfo.mock.mockImplementationOnce(async () => ({ list: { title: 'Album', entries: [
        { id: 'web-1', url: 'https://example.com/1', title: 'One', channel: 'A', duration: 1, cover: 'c' },
        { id: 'web-2', url: 'https://example.com/2', title: 'Two', channel: 'A', duration: 1, cover: null },
    ] } }));
    jobs.add(song('album', { url: 'https://example.com/album', lookup: true }));
    await until(() => running.length === 2);
    assert.deepStrictEqual(states(), { Song: 'running' });
    assert.deepStrictEqual(jobs.list().map((job) => [job.videoId, job.url]), [['web-1', 'https://example.com/1'], ['web-2', 'https://example.com/2']]);
    for (const download of running) download.succeed();
    await until(() => !jobs.active);
    assert.strictEqual(library.list().length, 2);
});

test('finds songs from Spotify on YouTube, and keeps what Spotify calls them', async () => {
    mock.method(ytdlp, 'search', async () => [{ id: 'aaaaaaaaaaa', title: 'Artist - My song', channel: 'Artist', duration: 100 }]);
    const wanted = { spotify: 'x', title: 'My song', artist: 'Artist', duration: 100, cover: 'c', year: '1999', album: 'Album', albumArtist: 'Artist', track: '2/9' };
    jobs.add(song('My song', { videoId: 'spotify-x', lookup: true, song: wanted }));
    await until(() => running.length === 1);
    const [job] = jobs.list();
    assert.strictEqual(job.url, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
    assert.deepStrictEqual([job.tags.title, job.tags.album, job.tags.track, job.tags.year, job.song], ['My song', 'Album', '2/9', '1999', undefined]);
    running[0].succeed();
    await until(() => !jobs.active);

    jobs.add(song('Unknown', { videoId: 'spotify-y', lookup: true, song: { ...wanted, title: 'Nothing like it', artist: 'Someone else', duration: 900 } }));
    await until(() => !jobs.active);
    assert.match(jobs.list().find((other) => other.state === 'failed').error, /not found on YouTube/);
});

test('episodes get a folder for their podcast', async () => {
    jobs.add(song('Episode', { videoId: 'podcast-1', url: 'https://example.com/e.mp3', podcast: 'p', tags: { title: 'Episode', artist: 'Me', album: 'Show' } }));
    running[0].succeed();
    await until(() => !jobs.active);
    assert.strictEqual(library.list()[0].file, path.join(folder, 'podcasts', 'Show', 'Episode.mp3'));
});

test('does not download again if only moving the file went wrong', async () => {
    const disk = require('../src/disk');
    const reachable = mock.method(disk, 'isReachable', async () => false);
    jobs.add(song('a'));
    running[0].succeed();
    await until(() => !jobs.active);
    assert.match(jobs.list()[0].error, /not connected/);
    assert.strictEqual(jobs.list()[0].result, undefined);
    reachable.mock.restore();
    jobs.retry(idOf('a'));
    await until(() => !jobs.active);
    assert.deepStrictEqual([states().a, running.length, library.list().length], ['done', 1, 1]);
});
