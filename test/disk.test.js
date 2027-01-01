// Network drives, as far as they can be tried without one.
const { TEMP } = require('./helpers/setup');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { mock, test } = require('node:test');
const disk = require('../src/disk');
const { Library } = require('../src/store');

const AWAY = process.platform === 'win32' ? '\\\\ripflow-nowhere.invalid\\music' : '/Volumes/ripflow-nowhere';

test('tells network drives from local ones', () => {
    assert.strictEqual(disk.isNetwork(path.join(AWAY, 'a.mp3')), true);
    assert.strictEqual(disk.isNetwork(path.join(TEMP, 'a.mp3')), false);
});

test('copies to another drive, and never leaves half a file there', async () => {
    const from = path.join(TEMP, 'from.mp3');
    const to = path.join(TEMP, 'to.mp3');
    fs.writeFileSync(from, 'sound');
    // Like Windows and Macs do it between two drives.
    const { rename } = fs.promises;
    mock.method(fs.promises, 'rename', (a, b) => (a === from ? Promise.reject(Object.assign(new Error(), { code: 'EXDEV' })) : rename(a, b)));
    await disk.move(from, to);
    assert.deepStrictEqual([fs.readFileSync(to, 'utf8'), fs.existsSync(from), fs.existsSync(`${to}.part`)], ['sound', false, false]);

    fs.writeFileSync(from, 'sound');
    mock.method(fs.promises, 'copyFile', async (_, target) => {
        fs.writeFileSync(target, 'so');
        throw Object.assign(new Error('The network name is no longer available'), { code: 'EIO' });
    });
    await assert.rejects(disk.move(from, path.join(TEMP, 'x.mp3')), /no longer/);
    assert.deepStrictEqual([fs.existsSync(from), fs.existsSync(path.join(TEMP, 'x.mp3')), fs.existsSync(path.join(TEMP, 'x.mp3.part'))], [true, false, false]);
    mock.restoreAll();
});

test('files on a drive that is away are offline, not gone', async () => {
    const library = new Library();
    library.add({ id: 'a', videoId: 'x', kind: 'audio', title: 'A', file: path.join(AWAY, 'a.mp3') });
    library.add({ id: 'b', videoId: 'y', kind: 'audio', title: 'B', file: path.join(TEMP, 'gone.mp3') });
    assert.strictEqual(await library.checkNetwork(), true);
    assert.strictEqual(await library.checkNetwork(), false);
    const states = Object.fromEntries(library.list().map(({ id, missing, offline }) => [id, [missing, offline]]));
    assert.deepStrictEqual(states, { a: [true, true], b: [true, false] });
    // It doesn't have to be downloaded again.
    assert.ok(library.findSaved('x', 'audio') && !library.findSaved('y', 'audio'));
});
