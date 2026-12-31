const { TEMP } = require('./helpers/setup');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { beforeEach, test } = require('node:test');

const { Library, Settings } = require('../src/store');

const DATA = process.env.RIPFLOW_DATA;
const inData = (name) => path.join(DATA, name);
beforeEach(() => fs.rmSync(DATA, { recursive: true, force: true }));

function item(id, more) {
    const file = path.join(TEMP, `${id}.mp3`);
    fs.writeFileSync(file, id);
    return { id, videoId: `video ${id}`, kind: 'audio', title: id, file, ...more };
}

test('the library is still there after a restart, newest first', () => {
    const library = new Library();
    library.add(item('a'));
    library.add(item('b', { title: 'Ünïcödé 音楽' }));
    assert.deepStrictEqual(new Library().list(), library.list());
    assert.deepStrictEqual(new Library().list().map(({ title }) => title), ['Ünïcödé 音楽', 'a']);
    assert.ok(!fs.existsSync(inData('library.json.tmp')));
});

test('downloading to the same file replaces the entry and its cover', () => {
    const library = new Library();
    library.add(item('a'));
    fs.mkdirSync(path.dirname(library.coverPath('a')), { recursive: true });
    fs.writeFileSync(library.coverPath('a'), 'cover');
    library.add({ ...item('b'), file: library.find('a').file });
    assert.deepStrictEqual(new Library().list().map(({ id }) => id), ['b']);
    assert.ok(!fs.existsSync(library.coverPath('a')));
});

test('removing an entry keeps the file', () => {
    const library = new Library();
    library.add(item('a'));
    library.remove('a');
    library.remove('unknown');
    assert.deepStrictEqual(new Library().list(), []);
    assert.ok(fs.existsSync(path.join(TEMP, 'a.mp3')));
});

test('finds duplicates of the same kind, unless the file is gone', () => {
    const library = new Library();
    library.add(item('a'));
    assert.strictEqual(library.findSaved('video a', 'audio').id, 'a');
    assert.strictEqual(library.findSaved('video a', 'video'), undefined);
    assert.strictEqual(library.findSaved('video b', 'audio'), undefined);
    fs.rmSync(path.join(TEMP, 'a.mp3'));
    assert.strictEqual(library.findSaved('video a', 'audio'), undefined);
    assert.strictEqual(library.list()[0].missing, true);
});

test('a damaged file is kept aside instead of overwritten', () => {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(inData('library.json'), '[{"id": "a"');
    const library = new Library();
    assert.deepStrictEqual(library.list(), []);
    library.add(item('b'));
    assert.strictEqual(fs.readFileSync(inData('library.json.broken'), 'utf8'), '[{"id": "a"');
    assert.strictEqual(new Library().list().length, 1);
});

test('settings are kept, and new ones get their usual value', () => {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(inData('settings.json'), '{"theme": "dark"}');
    const settings = new Settings();
    assert.deepStrictEqual([settings.all.theme, settings.all.updates, settings.all.tray], ['dark', true, false]);
    settings.update({ volume: 0.5, tray: true, folder: path.join(TEMP, 'new') });
    const { theme, volume, tray, folder } = new Settings().all;
    assert.deepStrictEqual([theme, volume, tray, folder], ['dark', 0.5, true, path.join(TEMP, 'new')]);
});

test('invalid settings are refused and change nothing', () => {
    const settings = new Settings();
    const before = settings.all;
    for (const changes of [{ theme: 'pink' }, { volume: 2 }, { audioFormat: 'exe' }, { folder: 'relative' }, { audioName: '{nope}' }, { theme: 'dark', videoName: 'no field' }]) {
        assert.throws(() => settings.update(changes), Error, JSON.stringify(changes));
    }
    assert.deepStrictEqual(settings.all, before);
});

test('an empty file name brings back the usual one', () => {
    const settings = new Settings();
    const usual = settings.all.audioName;
    settings.update({ audioName: '{title}' });
    settings.update({ audioName: ' ' });
    assert.strictEqual(settings.all.audioName, usual);
});

test('saves presets, and replaces those with the same name', () => {
    const settings = new Settings();
    const count = settings.all.presets.length;
    settings.addPreset({ name: ' Phone ', kind: 'video', height: 720, subtitles: { language: 'en', file: 1 } });
    settings.addPreset({ name: 'phone', kind: 'video', height: 480 });
    const { presets } = new Settings().all;
    assert.strictEqual(presets.length, count + 1);
    assert.deepStrictEqual([presets.at(-1).name, presets.at(-1).height, presets.at(-1).subtitles], ['phone', 480, null]);
    settings.removePreset(presets.at(-1).id);
    assert.strictEqual(settings.all.presets.length, count);
    assert.throws(() => settings.addPreset({ name: ' ', kind: 'audio' }), /name/);
    assert.throws(() => settings.addPreset({ name: 'x', kind: 'audio', audioFormat: 'exe' }), /format/);
});
