// Works out which song a video is, using what YouTube says and Apple's public music catalogue.

const NOISE = /\b(official|video|audio|lyrics?|visuali[sz]er|music video|mv|hd|hq|4k|8k|uhd|remaster(ed)?|full song|clip)\b/i;

const normalize = (text) => (text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Removes things like "(Official Video)" and "[4K Remaster]", but keeps "(Live)" or "(Remix)".
function cleanTitle(title) {
    return title
        .replace(/\s*[([{]([^)\]}]*)[)\]}]/g, (match, inner) => (NOISE.test(inner) ? '' : match))
        .replace(/\s*\|\s*(official|lyrics?|audio|video)\b.*$/i, '')
        .replace(/\s+(official\s+)?(music\s+|lyrics?\s+)?(video|audio)$/i, '')
        .trim() || title;
}

function cleanChannel(channel) {
    return (channel ?? '').replace(/\s+-\s+Topic$/i, '').replace(/\s*(VEVO|Official)$/i, '').trim();
}

// The best tags we can come up with from the video alone.
function guessTags({ title, track, artist, album, year, channel }) {
    const tags = { title: '', artist: '', album: album ?? '', albumArtist: '', year: year ? String(year) : '', track: '', genre: '' };
    if (track) return { ...tags, title: track, artist: artist || cleanChannel(channel) };

    const clean = cleanTitle(title);
    const [, left, right] = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/) ?? [];
    if (!left) return { ...tags, title: clean, artist: artist || cleanChannel(channel) };

    // Usually "Artist - Title", unless the channel shows that it's the other way around.
    const swapped = normalize(right) === normalize(cleanChannel(channel));
    const strip = (text) => text.replace(/^["“'](.+)["”']$/, '$1');
    return { ...tags, title: strip(swapped ? left : right), artist: swapped ? right : left };
}

// How much of the words in a and b are the same, from 0 to 1.
function similarity(a, b) {
    const left = new Set(normalize(a).split(' ').filter(Boolean));
    const right = new Set(normalize(b).split(' ').filter(Boolean));
    if (!left.size || !right.size) return 0;
    const shared = [...left].filter((word) => right.has(word)).length;
    return (2 * shared) / (left.size + right.size);
}

const withoutFeature = (text) => text.replace(/\s*[([]?\b(feat|ft|featuring)\b\.?.*$/i, '');

const COLLECTION = /\b(hits|best of|collection|anthology|essentials?|ultimate|classics|originals|playlist|soundtrack|karaoke|tribute|made famous)\b/i;

function score(song, tags, duration) {
    const title = similarity(withoutFeature(song.title), withoutFeature(tags.title));
    const artist = Math.max(
        similarity(song.artist, tags.artist),
        similarity(withoutFeature(song.artist), withoutFeature(tags.artist)),
    );
    const close = duration && song.duration ? Math.max(0, 1 - Math.abs(duration - song.duration) / 30) : 0;
    // The original album is a better home for a song than a collection.
    const compilation = /various artists/i.test(song.albumArtist) || COLLECTION.test(song.album) ? 0.08 : 0;
    return title * 0.5 + artist * 0.4 + close * 0.1 - compilation;
}

const CONFIDENT = 0.7;

function toSong(result) {
    return {
        title: result.trackName,
        artist: result.artistName,
        album: (result.collectionName ?? '').replace(/ - (Single|EP)$/, ''),
        albumArtist: result.collectionArtistName ?? result.artistName,
        year: (result.releaseDate ?? '').slice(0, 4),
        track: result.trackNumber ? `${result.trackNumber}/${result.trackCount}` : '',
        genre: result.primaryGenreName ?? '',
        duration: result.trackTimeMillis ? result.trackTimeMillis / 1000 : null,
        cover: result.artworkUrl100?.replace(/\/\d+x\d+bb\./, '/1000x1000bb.') ?? null,
    };
}

// Puts the best matches first and drops the ones that are clearly something else.
function rank(songs, tags, duration) {
    const seen = new Set();
    return songs
        .map((song) => ({ ...song, score: score(song, tags, duration) }))
        .filter((song) => song.score >= 0.5)
        .sort((a, b) => b.score - a.score)
        .filter((song) => {
            const key = normalize(`${song.title} ${song.artist} ${song.album}`);
            return !seen.has(key) && seen.add(key);
        })
        .slice(0, 6)
        .map(({ score: value, duration: _, ...song }) => ({ ...song, confident: value >= CONFIDENT }));
}

// Finds songs in Apple's catalogue. Resolves to an empty list if the search doesn't work,
// because a download should never fail over missing tags.
async function findSongs(tags, duration) {
    const term = `${withoutFeature(tags.artist)} ${withoutFeature(tags.title)}`.trim();
    if (!term) return [];
    try {
        const query = new URLSearchParams({ term, entity: 'song', limit: '25' });
        const res = await fetch(`https://itunes.apple.com/search?${query}`, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) return [];
        const { results } = await res.json();
        return rank(results.filter((result) => result.trackName).map(toSong), tags, duration);
    } catch {
        return [];
    }
}

module.exports = { similarity, cleanTitle, guessTags, rank, toSong, findSongs };
