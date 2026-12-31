const test = require('node:test');
const assert = require('node:assert');
const { cleanTitle, guessTags, rank } = require('../src/metadata');

test('removes video labels from titles, but keeps versions', () => {
    const cases = {
        'Never Gonna Give You Up (Official Video) (4K Remaster)': 'Never Gonna Give You Up',
        'Song [Official Music Video]': 'Song',
        'Song (Live at Wembley)': 'Song (Live at Wembley)',
        'Song (Someone Remix) [Lyrics]': 'Song (Someone Remix)',
        'Song | Official Audio': 'Song',
        'Song Official Video': 'Song',
        '(Official Video)': '(Official Video)',
    };
    for (const [title, expected] of Object.entries(cases)) assert.strictEqual(cleanTitle(title), expected);
});

test('guesses the artist and title', () => {
    const guess = (video) => {
        const { artist, title } = guessTags(video);
        return [artist, title];
    };
    assert.deepStrictEqual(guess({ title: 'Queen – Bohemian Rhapsody (Official Video Remastered)', channel: 'Queen Official' }), ['Queen', 'Bohemian Rhapsody']);
    assert.deepStrictEqual(guess({ title: 'Bad Guy', channel: 'BillieEilishVEVO' }), ['BillieEilish', 'Bad Guy']);
    assert.deepStrictEqual(guess({ title: 'Teardrop', channel: 'Massive Attack - Topic' }), ['Massive Attack', 'Teardrop']);
    assert.deepStrictEqual(guess({ title: 'Teardrop - Massive Attack', channel: 'Massive Attack' }), ['Massive Attack', 'Teardrop']);
    assert.deepStrictEqual(guess({ title: 'whatever', track: 'Real Name', artist: 'Real Artist', channel: 'x' }), ['Real Artist', 'Real Name']);
});

test('ranks the right song first and drops unrelated ones', () => {
    const song = (title, artist, album, duration) => ({ title, artist, album, albumArtist: artist, duration });
    const result = rank([
        song('Something Else', 'Nobody', 'X', 213),
        song('Never Gonna Give You Up (Cake Mix)', 'Rick Astley', 'Deluxe', 347),
        song('Never Gonna Give You Up', 'Rick Astley', 'Whenever You Need Somebody', 213),
        song('Never Gonna Give You Up', 'Rick Astley', 'Whenever You Need Somebody', 213),
    ], { title: 'Never Gonna Give You Up', artist: 'Rick Astley' }, 213);
    assert.deepStrictEqual(result.map((match) => match.album), ['Whenever You Need Somebody', 'Deluxe']);
    assert.strictEqual(result[0].confident, true);
});

test('prefers the original album over a collection', () => {
    const song = (album) => ({ title: 'Bohemian Rhapsody', artist: 'Queen', album, albumArtist: 'Queen', duration: 355 });
    const [first] = rank([song('The Platinum Collection'), song('Greatest Hits'), song('A Night at the Opera')],
        { title: 'Bohemian Rhapsody', artist: 'Queen' }, 359);
    assert.strictEqual(first.album, 'A Night at the Opera');
});

test('is not confident about a different artist', () => {
    const [match] = rank([{ title: 'Hello', artist: 'Adele', album: '25', albumArtist: 'Adele', duration: 295 }],
        { title: 'Hello', artist: 'Lionel Richie' }, 250);
    assert.ok(!match?.confident);
});
