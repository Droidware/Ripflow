const test = require('node:test');
const assert = require('node:assert');
const { findMediaSite, getPlaylistId, getVideoId, isId, isWebAddress, makeId, parseInput, siteName } = require('../src/url');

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
    const { links, text: words } = parseInput(text);
    assert.deepStrictEqual(links.map(({ type, id }) => [type, id]), [['youtube', ID], ['playlist', 'PL1234567890'], ['youtube', 'aaaaaaaaaaa']]);
    assert.strictEqual(words, '');
    assert.deepStrictEqual(parseInput(''), { links: [], text: '' });
});

test('understands other sites, and words to search for', () => {
    const cases = [
        ['https://open.spotify.com/intl-de/track/4PTG3Z6ehGkBFwjybzWkR8?si=x', { type: 'spotify', kind: 'track', id: '4PTG3Z6ehGkBFwjybzWkR8', url: 'https://open.spotify.com/track/4PTG3Z6ehGkBFwjybzWkR8' }],
        ['https://podcasts.apple.com/us/podcast/radiolab/id152249110', { type: 'podcast', id: '152249110', url: 'https://podcasts.apple.com/us/podcast/radiolab/id152249110' }],
        ['soundcloud.com/a/b', { type: 'web', url: 'https://soundcloud.com/a/b' }],
    ];
    for (const [text, link] of cases) assert.deepStrictEqual(parseInput(text).links, [link], text);
    assert.deepStrictEqual(parseInput('  AC/DC   back in black '), { links: [], text: 'AC/DC back in black' });
    for (const text of ['file:///C:/x.mp3', '--exec calc', 'http://localhost/x']) assert.deepStrictEqual(parseInput(text).links, [], text);
});

test('only notices links to sites for sound and video', () => {
    assert.strictEqual(findMediaSite('see https://artist.bandcamp.com/track/x'), 'Bandcamp');
    assert.strictEqual(findMediaSite(`https://youtu.be/${ID}`), 'YouTube');
    for (const text of ['https://example.com/x', 'https://soundcloud.com/', 'hello', 'https://notsoundcloud.com/x']) assert.strictEqual(findMediaSite(text), null, text);
    assert.strictEqual(siteName('https://www.example.com/x'), 'example.com');
});

test('makes IDs that are safe in file names', () => {
    assert.strictEqual(makeId('Soundcloud', '123'), 'soundcloud-123');
    const long = makeId('web', 'https://example.com/a/../b?c=d');
    assert.ok(isId(long) && long !== makeId('web', 'https://example.com/a/../b?c=e'));
    assert.ok(!isId('../x') && !isId('') && !isId(null));
    assert.ok(isWebAddress('https://example.com/x') && !isWebAddress('file:///x') && !isWebAddress(null));
});
