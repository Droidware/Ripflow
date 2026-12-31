const test = require('node:test');
const assert = require('node:assert');
const { getVideoId } = require('../src/url');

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
