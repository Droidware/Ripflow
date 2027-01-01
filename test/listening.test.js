const { TEMP, until } = require('./helpers/setup');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { beforeEach, test } = require('node:test');
const vm = require('node:vm');

const { Discord, describe, encode } = require('../src/discord');
const { History } = require('../src/history');
const { Library, Settings } = require('../src/store');
const { THEMES } = require('../src/themes');

beforeEach(() => fs.rmSync(process.env.RIPFLOW_DATA, { recursive: true, force: true }));

test('the history knows what was played last, also after files are gone', () => {
    const history = new History();
    history.add({ id: 'a', title: 'One', artist: 'Me', kind: 'audio', duration: 60 }, new Date(1000));
    history.add({ id: 'b', title: 'Two', artist: 'Me', kind: 'audio', duration: 60 }, new Date(2000));
    history.replace(new Map([['a', 'c'], ['b', null]]));
    assert.deepStrictEqual(new History().list().map(({ id, title }) => [id, title]), [[null, 'Two'], ['c', 'One']]);
    history.remove(new Date(2000).toISOString());
    assert.deepStrictEqual(new History().list().map(({ title }) => title), ['One']);
    history.clear();
    assert.deepStrictEqual(new History().list(), []);
});

test('favorites keep their order, and stay favorites when they are downloaded again', () => {
    const library = new Library();
    for (const id of ['a', 'b', 'c']) library.add({ id, kind: 'audio', title: id, file: path.join(TEMP, `${id}.mp3`) });
    library.like(['b', 'a'], true);
    const liked = () => new Library().list().filter((item) => item.liked).sort((x, y) => y.liked.localeCompare(x.liked)).map(({ id }) => id);
    assert.deepStrictEqual(liked(), ['b', 'a']);
    library.add({ id: 'new', kind: 'audio', title: 'b', file: path.join(TEMP, 'b.mp3') });
    assert.deepStrictEqual(liked(), ['new', 'a']);
    library.like(['a'], false);
    assert.deepStrictEqual(liked(), ['new']);
});

test('themes can be chosen, made, changed and removed', () => {
    const settings = new Settings();
    assert.deepStrictEqual(settings.look, { base: 'system', background: null });
    settings.update({ theme: THEMES[0].id, accent: '#00ff00' });
    assert.deepStrictEqual(settings.look, { base: 'dark', background: '#000000' });
    settings.saveTheme({ name: ' Mine ', background: '#ffeedd', accent: '#123456' });
    const { id } = settings.themes.at(-1);
    assert.deepStrictEqual(settings.themes.at(-1), { id, name: 'Mine', background: '#ffeedd', accent: '#123456', dark: false, own: true });
    assert.strictEqual(settings.all.theme, id);
    assert.strictEqual(settings.all.accent, null);
    settings.saveTheme({ id, name: 'Night', background: '#101010', accent: '#123456' });
    assert.deepStrictEqual(new Settings().all.themes.map(({ name }) => name), ['Night']);
    settings.removeTheme(id);
    assert.strictEqual(settings.all.theme, 'system');
    assert.throws(() => settings.update({ theme: id }), /theme/);
    assert.throws(() => settings.update({ accent: 'red; }' }), /color/);
    assert.throws(() => settings.saveTheme({ name: '', background: '#101010', accent: '#123456' }), /name/);
});

test('sound settings have limits', () => {
    const settings = new Settings();
    settings.update({ crossfade: 5, equalizer: 'custom', bands: [1, 2, 3, 4, 5, -6, 7, 8, 9, 12] });
    assert.strictEqual(new Settings().all.bands[5], -6);
    for (const wrong of [{ crossfade: 13 }, { bands: [1] }, { bands: Array(10).fill(13) }, { equalizer: '<b>' }, { discordId: 'me' }]) assert.throws(() => settings.update(wrong));
});

test('Discord gets what is playing once it is open', async () => {
    const address = process.platform === 'win32' ? `\\\\.\\pipe\\ripflow-test-${process.pid}` : path.join(TEMP, 'discord');
    process.env.RIPFLOW_DISCORD = address;
    const received = [];
    let connection;
    const server = net.createServer((socket) => {
        connection = socket;
        socket.on('error', () => {});
        socket.on('data', (data) => {
            received.push(JSON.parse(data.subarray(8)));
            // In two parts, like it can arrive.
            if (received.length === 1) {
                const answer = encode(1, { evt: 'READY' });
                socket.write(answer.subarray(0, 5));
                setTimeout(() => socket.write(answer.subarray(5)), 20);
            }
        });
    });
    await new Promise((resolve) => { server.listen(address, resolve); });
    const discord = new Discord();
    discord.show(describe({ title: 'X', artist: 'Me', duration: 60, kind: 'audio' }, 10, 100_000));
    discord.use('123456789012345678');
    await until(() => received.length === 2);
    assert.strictEqual(received[0].client_id, '123456789012345678');
    assert.deepStrictEqual(received[1].args.activity, { type: 2, details: 'X\u200b', state: 'Me', timestamps: { start: 90_000, end: 150_000 } });
    connection.write(encode(2, { code: 4000, message: 'Invalid Client ID' }));
    await until(() => discord.status.state === 'error');
    discord.use(null);
    assert.strictEqual(discord.status.state, 'off');
    server.close();
});

// The part that joins two songs runs where browsers make sound, so that is imitated here.
test('a song follows the one before it without a gap', () => {
    let Mixer;
    const messages = [];
    const port = { postMessage: (message) => messages.push(message) };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui/js/mixer.js'), 'utf8'), {
        sampleRate: 1000, Float32Array, Math, AudioWorkletProcessor: class { port = port; }, registerProcessor: (_, type) => { Mixer = type; },
    });
    const mixer = new Mixer();
    // The first song counts up to 1000. The second one goes on from there, and already starts at 700.
    const first = (at) => (at < 1000 ? at + 1 : 0);
    const second = (at) => (at >= 700 ? 1001 + at - 700 : 0);
    const heard = [];
    for (let block = 0; block < 20; block += 1) {
        if (block === 4) port.onmessage({ data: { type: 'join', id: 1, from: 0, to: 1 } });
        const inputs = [first, second].map((song) => [Float32Array.from({ length: 128 }, (_, i) => song(block * 128 + i))]);
        const outputs = [0, 1].map(() => [new Float32Array(128)]);
        mixer.process(inputs, outputs);
        outputs[0][0].forEach((value, i) => heard.push(value + outputs[1][0][i]));
    }
    const start = heard.indexOf(1);
    heard.slice(start).forEach((value, i) => assert.strictEqual(value, i + 1));
    assert.strictEqual(messages[0].id, 1);
});
