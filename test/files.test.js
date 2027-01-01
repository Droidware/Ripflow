// Importing, watching and converting, with real files. ffmpeg is needed for these.
const { TEMP, until } = require('./helpers/setup');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { before, test } = require('node:test');
const { Converter } = require('../src/converter');
const covers = require('../src/covers');
const { Importer, guessFromName, isInside } = require('../src/importer');
const media = require('../src/media');
const { Library } = require('../src/store');

const has = (name) => spawnSync(name, ['-version'], { windowsHide: true }).status === 0;
const skip = !has('ffmpeg') || !has('ffprobe') ? 'ffmpeg is not installed' : false;
const music = path.join(TEMP, 'my music');
const song = path.join(music, 'Artist', '01 Song.mp3');
const video = path.join(music, 'clip.mkv');
const make = (...args) => assert.strictEqual(spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true }).status, 0, args.join(' '));
const beep = ['-f', 'lavfi', '-i', 'sine=duration=1'];
const picture = ['-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10'];
const waitFor = (emitter, name) => new Promise((resolve) => { emitter.once(name, resolve); });

before(() => {
    if (skip) return;
    fs.mkdirSync(path.dirname(song), { recursive: true });
    fs.mkdirSync(path.join(music, '.hidden'));
    make(...beep, '-f', 'lavfi', '-i', 'testsrc=duration=0.1:size=320x240:rate=10', '-map', '0', '-map', '1', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic', '-metadata', 'title=A song', '-metadata', 'artist=Me', '-metadata', 'date=2001-02-03', '-metadata', 'TXXX=x', '-metadata', 'mood=happy', song);
    make(...picture, ...beep, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video);
    fs.writeFileSync(path.join(music, 'notes.txt'), 'x');
    fs.writeFileSync(path.join(music, '.hidden', 'x.mp3'), 'x');
    fs.writeFileSync(path.join(music, 'broken.mp3'), 'not a song');
});

test('guesses details from file names', () => {
    assert.deepStrictEqual(guessFromName('/x/03 - Artist - My_Song [jNQXAC9IVRw].mp3'), { title: 'My Song', artist: 'Artist', track: '03' });
    assert.deepStrictEqual(guessFromName('/x/Just a name.mp3'), { title: 'Just a name', artist: '', track: '' });
    assert.ok(isInside(path.join(TEMP, 'a', 'b'), TEMP) && !isInside(`${TEMP}2`, TEMP) && !isInside(path.dirname(TEMP), TEMP));
});

test('adds files to the library, and leaves them where they are', { skip }, async () => {
    const library = new Library();
    const importer = new Importer(library);
    assert.deepStrictEqual(await importer.add([music]), { added: 2, known: 0, failed: 1, waiting: 0 });
    assert.deepStrictEqual(await importer.add([song]), { added: 0, known: 1, failed: 0, waiting: 0 });
    const found = library.list();
    const a = found.find((item) => item.kind === 'audio');
    const b = found.find((item) => item.kind === 'video');
    assert.deepStrictEqual([a.title, a.artist, a.year, a.hasCover, a.file, a.imported], ['A song', 'Me', '2001', true, song, true]);
    assert.deepStrictEqual([b.title, b.resolution, b.hasCover], ['clip', '320x240', true]);
    assert.ok(fs.statSync(library.coverPath(a.id)).size > 100);
    await assert.rejects(importer.add([path.join(music, 'notes.txt')]), /no songs or videos/);
    await assert.rejects(importer.add([path.join(music, 'nope')]), /can not be opened/);
    importer.close();
});

test('keeps an eye on a folder, but not on what was removed', { skip }, async () => {
    const folder = path.join(TEMP, 'watched');
    fs.mkdirSync(folder);
    const library = new Library();
    library.remove(...library.list().map((item) => item.id));
    const importer = new Importer(library);
    await importer.watch(folder);
    await assert.rejects(importer.watch(path.join(folder)), /already watched/);
    await assert.rejects(importer.watch('relative'), /not a folder/);
    const file = path.join(folder, 'new.mp3');
    fs.copyFileSync(song, file);
    await until(() => library.list().length, 20_000);
    const [item] = library.list();
    assert.strictEqual(item.file, file);

    importer.ignore([file]);
    library.remove(item.id);
    const [{ id }] = importer.folders();
    await importer.scan(id);
    assert.strictEqual(library.list().length, 0);
    // By hand it comes back.
    assert.strictEqual((await importer.add([file])).added, 1);

    fs.renameSync(folder, `${folder} away`);
    await importer.scan(id);
    assert.ok(importer.folders()[0].error);
    fs.renameSync(`${folder} away`, folder);
    await importer.scan(id);
    assert.strictEqual(new Importer(library).folders()[0].error, null);
    importer.unwatch(id);
    assert.deepStrictEqual(importer.folders(), []);
    importer.close();
});

test('writes tags in every format, and keeps the rest if asked', { skip }, async () => {
    const tags = { title: 'Ünï', artist: 'B', album: 'C', albumArtist: 'D', year: '1999', track: '2/3', genre: 'Jazz' };
    await Promise.all(['mp3', 'm4a', 'flac', 'ogg', 'opus', 'wav', 'mp4', 'mkv'].map(async (type) => {
        const file = path.join(TEMP, `tags.${type}`);
        make(...beep, ...(['mp4', 'mkv'].includes(type) ? picture : []), file);
        await covers.writeTags(file, tags, null);
        const { tags: found } = await media.probe(file);
        // WAV files have only some of them.
        for (const name of type === 'wav' ? ['title', 'artist', 'album', 'year', 'genre'] : Object.keys(tags)) assert.strictEqual(found[name], tags[name], `${type} ${name}`);
    }));
    const copy = path.join(TEMP, 'keep.mp3');
    fs.copyFileSync(song, copy);
    await covers.writeTags(copy, { ...tags, artist: '' }, null, { keep: true });
    const info = await media.probe(copy);
    assert.deepStrictEqual([info.tags.title, info.tags.artist, info.cover !== null], ['Ünï', '', true]);
    assert.match(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', copy], { encoding: 'utf8' }).stdout, /mood=happy/);
});

test('converts into every format', { skip }, async () => {
    const converter = new Converter();
    const saved = [];
    converter.on('saved', (result) => saved.push(result));
    const folder = path.join(TEMP, 'converted');
    const all = Object.keys(media.FORMATS);
    for (const format of all) converter.add([{ file: media.FORMATS[format].kind === 'audio' ? song : video }], media.checkConversion({ format, height: format === 'mp4' ? 360 : null }), folder);
    converter.add([{ file: video }], media.checkConversion({ format: 'mp3' }), folder);
    converter.add([{ file: song }], media.checkConversion({ format: 'mp4' }), folder);
    await until(() => !converter.active, 60_000);

    const failed = converter.list().filter((job) => job.state === 'failed');
    assert.deepStrictEqual(failed.map((job) => job.error), ['A song can not become a video']);
    assert.strictEqual(saved.length, all.length + 1);
    for (const { file, info } of saved) {
        assert.strictEqual(path.dirname(file), folder);
        assert.ok(Math.abs(info.duration - 1) < 0.2, `${file} ${info.duration}`);
    }
    const ofSong = saved.find(({ file }) => file.endsWith('.flac'));
    assert.deepStrictEqual([ofSong.info.tags.title, ofSong.info.cover !== null], ['A song', true]);
    assert.ok(fs.existsSync(song) && fs.existsSync(video));
    converter.clear();
    assert.deepStrictEqual(converter.list(), []);
});

test('a conversion can be stopped, and leaves nothing behind', { skip }, async () => {
    const long = path.join(TEMP, 'long.wav');
    make('-f', 'lavfi', '-i', 'anoisesrc=duration=3000', long);
    const converter = new Converter();
    converter.add([{ file: long }], media.checkConversion({ format: 'opus' }), TEMP);
    await waitFor(converter, 'progress');
    converter.cancel(converter.list()[0].id);
    await until(() => !fs.readdirSync(path.join(process.env.RIPFLOW_DATA, 'converting')).length, 10_000);
    assert.ok(!fs.existsSync(path.join(TEMP, 'long.opus')));
    assert.throws(() => media.checkConversion({ format: 'exe' }), /not possible/);
});

