const { TEMP } = require('./helpers/setup');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { checkTemplate, DEFAULT_NAMES, placeFile, renderName } = require('../src/names');

const values = { title: 'Song', artist: 'Artist', album: 'Album', year: '1999', track: '3/12', id: 'jNQXAC9IVRw', resolution: '1920x1080' };

test('fills in templates', () => {
    const cases = [
        [DEFAULT_NAMES.audio, {}, 'Artist - Song [jNQXAC9IVRw]'],
        [DEFAULT_NAMES.video, {}, 'Song [jNQXAC9IVRw] 1920x1080'],
        [DEFAULT_NAMES.audio, { artist: '' }, 'Song [jNQXAC9IVRw]'],
        ['{artist}/{album}/{track} {title}', {}, path.join('Artist', 'Album', '03 Song')],
        ['{artist}/{album}/{title}', { album: '' }, path.join('Artist', 'Song')],
        ['{title} ({year})', { year: '' }, 'Song'],
        ['{title}', { title: '???' }, 'jNQXAC9IVRw'],
        ['{title}', { title: '100% {artist}' }, '100% {artist}'],
    ];
    for (const [template, changes, expected] of cases) assert.strictEqual(renderName(template, { ...values, ...changes }), expected);
});

test('names can never leave the folder or be impossible on Windows', () => {
    const cases = [
        ['{title}', '../../evil', '....evil'],
        ['../../{title}', 'a', 'a'],
        ['/{title}', 'a', 'a'],
        ['{title}', 'AC/DC: "Live"?', 'ACDC Live'],
        ['{title}', 'Wait...', 'Wait'],
        ['{title}', 'con', 'con_'],
        ['{title}', 'NUL.txt', 'NUL_.txt'],
        ['{title}', 'Contact', 'Contact'],
    ];
    for (const [template, title, expected] of cases) assert.strictEqual(renderName(template, { ...values, title }), expected);
    const long = renderName('{artist} {title}', { title: '音'.repeat(300), artist: '😀'.repeat(300) });
    assert.ok(Buffer.byteLength(long) <= 220 && long.isWellFormed());
});

test('checks templates', () => {
    for (const template of ['{title}', '{artist}/{id}', DEFAULT_NAMES.audio]) checkTemplate('audio', template);
    for (const template of ['', '{artist}', '{title} {nope}', '{title}?', 'C:\\{title}', '{title} {resolution}']) {
        assert.throws(() => checkTemplate('audio', template), Error, template);
    }
});

test('never replaces a different file', async () => {
    const folder = path.join(TEMP, 'place');
    const place = async (text, isSame) => {
        const file = path.join(TEMP, 'new.mp3');
        fs.writeFileSync(file, text);
        return path.relative(folder, await placeFile(file, folder, path.join('sub', 'x'), () => isSame));
    };
    assert.strictEqual(await place('1', false), path.join('sub', 'x.mp3'));
    assert.strictEqual(await place('2', false), path.join('sub', 'x (2).mp3'));
    assert.strictEqual(await place('3', true), path.join('sub', 'x.mp3'));
    assert.strictEqual(fs.readFileSync(path.join(folder, 'sub', 'x.mp3'), 'utf8'), '3');
    assert.strictEqual(fs.readFileSync(path.join(folder, 'sub', 'x (2).mp3'), 'utf8'), '2');
});
