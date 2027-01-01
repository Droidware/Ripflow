// Reads what songs, albums and playlists on Spotify are called. Their sound is protected and stays
// there: Ripflow looks for the same recording on YouTube instead.
const { cleanTitle, similarity } = require('./metadata');
const { makeId } = require('./url');

const best = (images) => [...(images ?? [])].sort((a, b) => (b.maxWidth ?? b.width ?? 0) - (a.maxWidth ?? a.width ?? 0))[0]?.url ?? null;

// Finds the details in the small player that Spotify makes for other websites.
function readEmbed(html) {
    const json = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s)?.[1];
    const entity = json && JSON.parse(json).props?.pageProps?.state?.data?.entity;
    if (!entity) throw new Error('Spotify does not show this. It may be private or gone.');
    const cover = best(entity.visualIdentity?.image) ?? best(entity.coverArt?.sources);
    const base = { title: entity.title ?? entity.name, cover };
    if (entity.type === 'track') {
        return {
            ...base,
            artist: (entity.artists ?? []).map(({ name }) => name).join(', '),
            year: entity.releaseDate?.isoString?.slice(0, 4) ?? '',
            duration: entity.duration ? entity.duration / 1000 : null,
        };
    }
    return {
        ...base,
        artist: entity.subtitle ?? '',
        tracks: (entity.trackList ?? []).filter((track) => track.entityType === 'track').map((track) => ({
            id: track.uri.split(':').pop(),
            title: track.title,
            artist: track.subtitle.replace(/\u00a0/g, ' '),
            duration: track.duration ? track.duration / 1000 : null,
        })),
    };
}

async function read({ kind, id }) {
    const res = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error('Could not read this from Spotify');
    return readEmbed(await res.text());
}

// The number of songs Spotify shows of a playlist.
const SHOWN = 100;

// An album or playlist, in the same form as other lists.
async function getList(link) {
    const { title, artist, cover, tracks } = await read(link);
    const album = link.kind === 'album' ? { album: title, albumArtist: artist } : {};
    return {
        title,
        more: link.kind === 'playlist' && tracks.length >= SHOWN,
        entries: tracks.map((track, i) => ({
            id: makeId('spotify', track.id),
            title: track.title,
            channel: track.artist,
            duration: track.duration,
            cover,
            provider: 'Spotify',
            // What is needed to find it once it's downloaded.
            song: {
                spotify: track.id, title: track.title, artist: track.artist, duration: track.duration, ...album,
                ...(album.album ? { track: `${i + 1}/${tracks.length}`, cover } : {}),
            },
        })),
    };
}

// Other versions of a song, which are only right if that's what was asked for.
const VERSIONS = /\b(live|bbc|unplugged|demo|extended|cover|karaoke|instrumental|remix|slowed|sped up|nightcore|reverb|8d|acoustic|reaction|tutorial|1 hour|10 hours|loop|bass boosted|mashup|piano)\b/gi;
const versionsIn = (text) => new Set((text.match(VERSIONS) ?? []).map((word) => word.toLowerCase()));

// How likely a video has the recording, from 0 to 1.
function rate(video, song) {
    const channel = video.channel.replace(/\s+-\s+Topic$/, '');
    const words = song.title.replace(/\s+-\s+.*(remaster|version|edit|mix).*$/i, '');
    const first = song.artist.split(',')[0];
    const name = cleanTitle(video.title);
    const title = Math.max(...[words, `${song.artist} ${words}`, `${first} ${words}`].map((text) => similarity(name, text)));
    // What the artists have uploaded themselves is better than a copy.
    const own = Math.max(similarity(channel, first), similarity(channel.replace(/VEVO|Official/gi, ''), first.replace(/\s+/g, '')));
    const artist = Math.max(own, video.title.toLowerCase().includes(first.toLowerCase()) ? 0.9 : 0);
    const off = song.duration && video.duration ? Math.abs(song.duration - video.duration) : 8;
    const wanted = versionsIn(song.title);
    const wrong = [...versionsIn(video.title)].filter((word) => !wanted.has(word)).length + [...wanted].filter((word) => !versionsIn(video.title).has(word)).length;
    return title * 0.35 + artist * 0.3 + Math.max(0, 1 - off / 20) * 0.35 + (own > 0.85 ? 0.1 : 0) + (/ - Topic$/.test(video.channel) ? 0.04 : 0) - wrong * 0.25;
}

const GOOD = 0.6;

// Resolves to the best video for a song, or fails if none seems to be the same recording.
async function findRecording(song, search) {
    const videos = await search(`${song.artist} ${song.title}`, 12);
    const [found] = videos.map((video) => ({ video, rating: rate(video, song) })).sort((a, b) => b.rating - a.rating);
    if (!found || found.rating < GOOD) throw new Error('This recording was not found on YouTube');
    return found.video;
}

module.exports = { read, readEmbed, getList, rate, findRecording };
