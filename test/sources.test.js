require('./helpers/setup');
const assert = require('node:assert');
const { mock, test } = require('node:test');
const podcasts = require('../src/podcasts');
const spotify = require('../src/spotify');

const page = (entity) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } })}</script></html>`;

test('reads songs and albums from Spotify', () => {
    const song = spotify.readEmbed(page({
        type: 'track', title: 'Song', artists: [{ name: 'A' }, { name: 'B' }], duration: 200500, releaseDate: { isoString: '1999-01-01T00:00:00Z' },
        visualIdentity: { image: [{ url: 'small', maxWidth: 64 }, { url: 'large', maxWidth: 640 }] },
    }));
    assert.deepStrictEqual(song, { title: 'Song', artist: 'A, B', duration: 200.5, year: '1999', cover: 'large' });
    const album = spotify.readEmbed(page({
        type: 'album', name: 'Album', subtitle: 'A', trackList: [
            { uri: 'spotify:track:x', title: 'One', subtitle: 'A,\u00a0B', duration: 1000, entityType: 'track' },
            { uri: 'spotify:episode:y', title: 'Two', subtitle: 'C', duration: 1000, entityType: 'episode' },
        ],
    }));
    assert.deepStrictEqual(album.tracks, [{ id: 'x', title: 'One', artist: 'A, B', duration: 1 }]);
    assert.throws(() => spotify.readEmbed('<html></html>'), /private or gone/);
});

test('finds the right recording of a song', async () => {
    const song = { title: 'Blinding Lights', artist: 'The Weeknd', duration: 200 };
    const videos = [
        { id: 'live', title: 'The Weeknd - Blinding Lights (Live)', channel: 'The Weeknd', duration: 199 },
        { id: 'cover', title: 'Blinding Lights (Piano Cover)', channel: 'Someone', duration: 201 },
        { id: 'copy', title: 'The Weeknd - Blinding Lights (Lyrics)', channel: 'Lyrics', duration: 200 },
        { id: 'own', title: 'The Weeknd - Blinding Lights (Official Audio)', channel: 'The Weeknd', duration: 203 },
    ];
    assert.strictEqual((await spotify.findRecording(song, async () => videos)).id, 'own');
    assert.strictEqual((await spotify.findRecording({ ...song, title: 'Blinding Lights - Live' }, async () => videos)).id, 'live');
    await assert.rejects(spotify.findRecording(song, async () => [{ id: 'x', title: 'Something else', channel: 'Someone', duration: 900 }]), /not found/);
    await assert.rejects(spotify.findRecording(song, async () => []), /not found/);
});

const feed = (...items) => `<?xml version="1.0"?><rss version="2.0"><channel>
    <title>My &amp; Show</title><itunes:author>Me</itunes:author><itunes:image href="https://example.com/c.jpg"/>
    ${items.map(({ id, date, title = id, type = 'audio/mpeg' }) => `<item><title><![CDATA[${title}]]></title><guid>${id}</guid><pubDate>${date}</pubDate>
        <itunes:duration>1:02:03</itunes:duration><description>&lt;p&gt;Hello&lt;/p&gt;</description>
        <enclosure length="1" type="${type}" url="https://example.com/${id}.mp3?a=1&amp;b=2"/></item>`).join('')}
    <item><title>Without sound</title></item></channel></rss>`;
const ONE = { id: 'one', date: 'Mon, 01 Jan 2024 10:00:00 GMT', title: 'One & <only>' };
const TWO = { id: 'two', date: 'Tue, 02 Jan 2024 10:00:00 GMT' };
const OLD = { id: 'old', date: 'Mon, 01 Jan 2018 10:00:00 GMT' };

test('reads the feed of a podcast, newest first', () => {
    const podcast = podcasts.parseFeed(feed(ONE, TWO), 'https://example.com/feed');
    assert.deepStrictEqual([podcast.title, podcast.author, podcast.cover, podcast.episodes.length], ['My & Show', 'Me', 'https://example.com/c.jpg', 2]);
    const [two, one] = podcast.episodes;
    assert.strictEqual(two.title, 'two');
    assert.deepStrictEqual([one.title, one.duration, one.url, one.description], ['One & <only>', 3723, 'https://example.com/one.mp3?a=1&b=2', 'Hello']);
    assert.notStrictEqual(one.id, two.id);
    assert.throws(() => podcasts.parseFeed('<html></html>', 'x'), /not a podcast/);
});

test('notices new episodes, but not old ones that come back', async () => {
    let answer = feed(ONE);
    mock.method(globalThis, 'fetch', async () => (answer ? new Response(answer) : new Response('', { status: 500 })));
    const mine = new podcasts.Podcasts();
    const podcast = await podcasts.fetchFeed('https://example.com/feed');
    mine.subscribe(podcast);
    mine.subscribe(podcast);
    assert.deepStrictEqual(mine.list().map(({ count, fresh, auto }) => [count, fresh, auto]), [[1, 0, false]]);

    answer = feed(ONE, TWO, OLD);
    assert.deepStrictEqual((await mine.refresh(podcast.id)).map((episode) => episode.title), ['two']);
    assert.strictEqual(new podcasts.Podcasts().list()[0].fresh, 1);
    mine.see(podcast.id);
    assert.strictEqual(mine.list()[0].fresh, 0);

    answer = null;
    assert.deepStrictEqual(await mine.refresh(podcast.id), []);
    assert.match(mine.list()[0].error, /500/);
    assert.strictEqual(mine.list()[0].count, 3);
    mine.unsubscribe(podcast.id);
    assert.deepStrictEqual(new podcasts.Podcasts().list(), []);
});
