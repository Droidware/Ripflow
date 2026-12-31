const test = require('node:test');
const assert = require('node:assert');
const { getPlaylistId, getVideoId, parseLinks } = require('../src/url');

const ID = 'jNQXAC9IVRw';

test('accepts YouTube video links', () => {
    for (const url of [
        `https://www.youtube.com/watch?v=${ID}`,
        `https://youtube.com/watch?list=PL123&v=${ID}&t=5s`,
        `https://m.youtube.com/watch?v=${ID}`,
        `https://music.youtube.com/watch?v=${ID}`,
        `https://youtu.be/${ID}?si=abc`,
        `https://www.youtube.com/shorts/${ID}`,
        `https://www.youtube.com/live/${ID}`,
        `  https://www.youtube.com/embed/${ID}  `,
    ]) {
        assert.strictEqual(getVideoId(url), ID, url);
    }
});

test('rejects everything else', () => {
    for (const url of [
        '',
        'hello',
        '--exec calc',
        `https://example.com/watch?v=${ID}`,
        `https://youtube.com.example.com/watch?v=${ID}`,
        `file://youtu.be/${ID}`,
        'https://www.youtube.com/watch',
        'https://www.youtube.com/watch?v=short',
        'https://www.youtube.com/playlist?list=PL123',
    ]) {
        assert.strictEqual(getVideoId(url), null, url);
    }
});

test('recognizes playlists, but not endless or private ones', () => {
    const LIST = 'PLbpi6ZahtOH6Blw3RGYpWkSByi_T7Rygb';
    assert.strictEqual(getPlaylistId(`https://www.youtube.com/playlist?list=${LIST}`), LIST);
    assert.strictEqual(getPlaylistId(`https://music.youtube.com/watch?v=${ID}&list=${LIST}`), LIST);
    for (const url of [
        `https://www.youtube.com/watch?v=${ID}`,
        `https://www.youtube.com/watch?v=${ID}&list=RD${ID}`,
        'https://www.youtube.com/playlist?list=WL',
        `https://example.com/playlist?list=${LIST}`,
        'https://www.youtube.com/playlist?list=PL1234567890"--exec',
    ]) {
        assert.strictEqual(getPlaylistId(url), null, url);
    }
});

test('finds all links in a text once', () => {
    const text = `Listen: https://youtu.be/${ID}\nhttps://www.youtube.com/watch?v=${ID}&list=PL1234567890, https://www.youtube.com/playlist?list=PL1234567890\r\nhttps://youtu.be/aaaaaaaaaaa`;
    assert.deepStrictEqual(parseLinks(text), { videos: [ID, 'aaaaaaaaaaa'], playlists: ['PL1234567890'], unknown: 1 });
    assert.deepStrictEqual(parseLinks(''), { videos: [], playlists: [], unknown: 0 });
});
