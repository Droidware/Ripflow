const { TEMP, until } = require('./helpers/setup');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { beforeEach, mock, test } = require('node:test');

// Only what needs the internet or ffmpeg is made up.
const covers = require('../src/covers');
const written = [];
mock.method(covers, 'fetchCover', async () => Buffer.from('image'));
mock.method(covers, 'saveCover', async (image, file) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, image);
});
mock.method(covers, 'writeTags', async (file, tags, cover) => { written.push({ file, tags, cover }); });

const { createCore } = require('../src/core');

const ID = 'jNQXAC9IVRw';
const folder = path.join(TEMP, 'music');
const song = path.join(folder, 'audio', 'Old.mp3');
const sent = [];
const trashed = [];
let core;

beforeEach(() => {
    written.length = 0;
    sent.length = 0;
    trashed.length = 0;
    fs.rmSync(process.env.RIPFLOW_DATA, { recursive: true, force: true });
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(song), { recursive: true });
    fs.writeFileSync(song, '0123456789');
    fs.mkdirSync(process.env.RIPFLOW_DATA, { recursive: true });
    fs.writeFileSync(path.join(process.env.RIPFLOW_DATA, 'settings.json'), JSON.stringify({ folder }));
    fs.writeFileSync(path.join(process.env.RIPFLOW_DATA, 'library.json'), JSON.stringify([
        { id: 'one', videoId: ID, kind: 'audio', title: 'Old', artist: 'Someone', genre: '', file: song, size: 10, hasCover: false },
    ]));
    core = createCore({
        send: (topic, data) => sent.push([topic, data]),
        desktop: { openFolder() {}, quit() {}, trash: async (file) => { trashed.push(file); fs.rmSync(file); } },
    });
});

const download = (more) => core.call('download', { id: ID, kind: 'video', tags: { title: 'A' }, cover: 'x', duration: 60, ...more });
const get = (address, range) => core.serve(new URL(`ripflow://app/${address}`), range);

test('refuses what it does not know', async () => {
    await assert.rejects(core.call('toString'), /Unknown request/);
    await assert.rejects(download({ id: '../../../x' }), /not possible/);
    await assert.rejects(download({ kind: 'text' }), /format/);
    await assert.rejects(download({ subtitles: { language: '--exec' } }), /format/);
    await assert.rejects(download({ section: { start: 5, end: 5 } }), /after the start/);
    await assert.rejects(download({ section: { start: 90, end: 95 } }), /after the start/);
    await assert.rejects(core.call('info', { url: ' ' }), /Enter a link/);
});

test('notices what was downloaded before', async () => {
    await assert.rejects(download({ kind: 'audio' }), /in your library/);
    await download({ kind: 'audio', section: { start: 1, end: 2 } });
    await download({ kind: 'audio', again: true });
    await assert.rejects(download({ kind: 'audio', again: true }), /in your downloads/);
    assert.strictEqual(core.jobs.list().length, 2);
    await until(() => sent.some(([topic, data]) => topic === 'jobs' && data.length === 2));
});

test('changes the details of a song and the name of its file', async () => {
    await core.call('edit', { id: 'one', tags: { title: ' New  title ', artist: 'Someone', year: 1999 }, cover: 'x', rename: true });
    const [item] = (await core.call('hello')).library;
    assert.deepStrictEqual([item.title, item.year, item.hasCover], ['New title', '1999', true]);
    assert.strictEqual(path.basename(item.file), `Someone - New title [${ID}].mp3`);
    assert.strictEqual(fs.readFileSync(item.file, 'utf8'), '0123456789');
    assert.ok(!fs.existsSync(song));
    assert.strictEqual(written[0].tags.title, 'New title');
    assert.ok(written[0].cover.endsWith('one.jpg'));

    await assert.rejects(core.call('edit', { id: 'one', tags: { title: ' ' } }), /empty/);
    await assert.rejects(core.call('edit', { id: 'two', tags: { title: 'x' } }), /not in your library/);
});

test('sends files to the player in parts', async () => {
    const part = await get('media/one', 'bytes=2-4');
    assert.deepStrictEqual([part.status, part.headers.get('content-range'), await part.text()], [206, 'bytes 2-4/10', '234']);
    const rest = await get('media/one', 'bytes=8-');
    assert.strictEqual(await rest.text(), '89');
    assert.strictEqual((await get('media/one', 'bytes=10-')).status, 416);
    const all = await get('media/one');
    assert.deepStrictEqual([all.status, await all.text()], [200, '0123456789']);
    assert.strictEqual((await get('media/two')).status, 404);
});

test('moves files to the trash, or only forgets them', async () => {
    await core.call('trash', { ids: ['one'] });
    assert.deepStrictEqual(trashed, [song]);
    assert.deepStrictEqual((await core.call('hello')).library, []);
});

test('knows how much space is used', async () => {
    const { free, total, unfinished } = await core.call('storage');
    assert.ok(free > 0 && total >= free);
    assert.strictEqual(unfinished, 0);
});

const addSong = (id, title) => {
    const file = path.join(folder, 'elsewhere', `${title}.mp3`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, title);
    return { id, videoId: null, kind: 'audio', title, artist: 'Someone', genre: 'Rock', file, size: 1, hasCover: false, imported: true };
};
const restart = (...items) => {
    const file = path.join(process.env.RIPFLOW_DATA, 'library.json');
    fs.writeFileSync(file, JSON.stringify([...JSON.parse(fs.readFileSync(file, 'utf8')), ...items]));
    core = createCore({ send: (topic, data) => sent.push([topic, data]), desktop: { openFolder() {}, quit() {}, trash: async (file) => fs.rmSync(file) } });
};

test('changes many songs at once, but only what was filled in', async () => {
    restart(addSong('two', 'B'), addSong('three', 'C'));
    fs.rmSync(path.join(folder, 'elsewhere', 'C.mp3'));
    const { changed, failed } = await core.call('editMany', { ids: ['two', 'one', 'three'], tags: { album: 'Best of', genre: '' }, number: true, rename: true });
    assert.deepStrictEqual([changed, failed.map(({ title }) => title)], [2, ['C']]);
    const { library } = await core.call('hello');
    const two = library.find((item) => item.id === 'two');
    assert.deepStrictEqual([two.title, two.artist, two.album, two.genre, two.track], ['B', 'Someone', 'Best of', '', '1/3']);
    // What was imported stays in its own folder.
    assert.strictEqual(path.dirname(two.file), path.join(folder, 'elsewhere'));
    assert.strictEqual(library.find((item) => item.id === 'one').track, '2/3');
    assert.deepStrictEqual(written.map(({ tags }) => tags.album), ['Best of', 'Best of']);
});

test('makes a playlist from a list, with what is there already', async () => {
    const items = [{ id: 'aaaaaaaaaaa', title: 'New' }];
    assert.deepStrictEqual(await core.call('batch', { items, kind: 'audio', playlist: 'Mix', known: ['aaaaaaaaaaa', ID] }), { added: 1 });
    const [list] = (await core.call('hello')).playlists;
    assert.deepStrictEqual([list.name, list.items], ['Mix', ['one']]);
    assert.deepStrictEqual(core.jobs.list()[0].playlist, { id: list.id, at: 0 });
    await core.call('forget', { ids: ['one'] });
    assert.deepStrictEqual((await core.call('hello')).playlists[0].items, []);
});

test('downloads from other sites need an address', async () => {
    await assert.rejects(download({ id: 'soundcloud-1' }), /not possible/);
    await assert.rejects(download({ id: 'soundcloud-1', url: 'file:///C:/x' }), /not possible/);
    await download({ id: 'soundcloud-1', url: 'https://soundcloud.com/a/b' });
    assert.strictEqual(core.jobs.list()[0].url, 'https://soundcloud.com/a/b');
});

test('only converts what can be converted', async () => {
    await assert.rejects(core.call('convert', { format: 'mp3' }), /Choose/);
    await assert.rejects(core.call('convert', { ids: ['one'], format: 'exe' }), /not possible/);
    await assert.rejects(core.call('convert', { paths: ['C:\\x.txt'], format: 'mp3' }), /not a song/);
    await assert.rejects(core.call('convert', { ids: ['one'], format: 'mp3', folder: 'relative' }), /folder/);
});
