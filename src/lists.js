// Finds out what is behind links to all kinds of sites.
const podcasts = require('./podcasts');
const spotify = require('./spotify');
const { makeId, siteName } = require('./url');
const ytdlp = require('./ytdlp');

const LIMIT = 500;

// YouTube's own way to get a title, much faster than looking up the whole video.
async function getTitle(id) {
    try {
        const query = new URLSearchParams({ format: 'json', url: `https://www.youtube.com/watch?v=${id}` });
        const res = await fetch(`https://www.youtube.com/oembed?${query}`, { signal: AbortSignal.timeout(8000) });
        const { title, author_name: channel } = await res.json();
        return { id, title, channel: channel ?? '', duration: null, provider: 'YouTube' };
    } catch {
        // Some videos don't allow this. The title is found once it's downloaded.
        return { id, title: `youtu.be/${id}`, channel: '', duration: null, provider: 'YouTube' };
    }
}

// Links from the Spotify app only lead to the real one.
async function followSpotify(url) {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10_000) });
    const text = `${res.url} ${await res.text()}`;
    const [, kind, id] = text.match(/open\.spotify\.com\/(?:intl-[\w-]+\/)?(track|album|playlist|artist|show|episode)\/([A-Za-z0-9]{22})/) ?? [];
    if (!kind) throw new Error('Could not read this Spotify link');
    return { type: 'spotify', kind, id, url: `https://open.spotify.com/${kind}/${id}` };
}

// The details are from Spotify, the video is the best match on YouTube.
async function getSpotifySong(link) {
    const song = await spotify.read(link);
    const video = await spotify.findRecording(song, ytdlp.search).catch((error) => { throw Object.assign(error, { song }); });
    const info = await ytdlp.getInfo(video.id);
    return {
        ...info,
        id: makeId('spotify', link.id),
        url: `https://www.youtube.com/watch?v=${video.id}`,
        provider: 'Spotify',
        recording: { title: info.title, channel: info.channel },
        thumbnail: song.cover,
        videoTitle: info.title,
        title: song.title,
        artist: song.artist,
        track: song.title,
        album: null,
        year: song.year || info.year,
        music: true,
    };
}

const FEED = /(\.xml|\.rss|\/rss|\/feed|feeds?\.)/i;

// Resolves to { info }, { list } or { podcast }.
async function open(link) {
    if (link.type === 'youtube') return { info: await ytdlp.getInfo(link.id) };
    if (link.type === 'playlist') {
        const { title, entries } = await ytdlp.getPlaylist(link.id, LIMIT + 1);
        return { list: { title, entries: entries.map((entry) => ({ ...entry, provider: 'YouTube' })) } };
    }
    if (link.type === 'podcast') return { podcast: await podcasts.fetchFeed(await podcasts.findFeed(link.id)) };
    if (link.type === 'spotify') {
        if (link.kind === 'track') return { info: await getSpotifySong(link) };
        if (['show', 'episode'].includes(link.kind)) {
            const { title } = await spotify.read(link).catch(() => ({ title: null }));
            throw new Error(`Podcasts can't be saved from Spotify. Look for ${title && link.kind === 'show' ? title : 'it'} under Podcasts instead.`);
        }
        return { list: await spotify.getList(link) };
    }
    if (/^https:\/\/(www\.)?spotify\.link\//.test(link.url)) return open(await followSpotify(link.url));
    if (siteName(link.url) === 'Spotify') throw new Error('Copy the link of a song, album or playlist in Spotify');
    if (FEED.test(link.url)) {
        const podcast = await podcasts.fetchFeed(link.url).catch(() => null);
        if (podcast?.episodes.length) return { podcast };
    }
    const info = await ytdlp.getInfo(null, link, LIMIT + 1);
    return info.list ? info : { info };
}

const toEntry = ({ id, url, title, artist, channel, duration, thumbnail, provider }) => ({ id, url, title, channel: artist ?? channel, duration, cover: thumbnail, provider });

// Everything behind several links in one list. Links that don't work are left out.
async function openAll(links) {
    const results = [];
    let failed = 0;
    const read = async (link) => {
        if (link.type === 'youtube') return [await getTitle(link.id)];
        // The recording is found once it's downloaded.
        if (link.type === 'spotify' && link.kind === 'track') {
            const song = await spotify.read(link);
            return [{ id: makeId('spotify', link.id), title: song.title, channel: song.artist, duration: song.duration, cover: song.cover, provider: 'Spotify', song: { ...song, spotify: link.id } }];
        }
        const { info, list, podcast } = await open(link);
        if (podcast) throw new Error('Podcasts are opened one by one');
        return list ? list.entries : [toEntry(info)];
    };
    const chosen = links.slice(0, LIMIT + 1);
    for (let i = 0; i < chosen.length; i += 6) {
        results.push(...await Promise.all(chosen.slice(i, i + 6).map((link) => read(link).catch((error) => {
            failed += 1;
            if (chosen.length === 1) throw error;
            return [];
        }))));
    }
    return { ...trim({ title: null, entries: results.flat() }), failed };
}

// At most LIMIT entries, each of them once.
function trim({ title, entries, more = false }) {
    const unique = [...new Map(entries.map((entry) => [entry.id, entry])).values()];
    if (!unique.length) throw new Error('There is nothing to download in there');
    return { title: title ?? `${unique.length} links`, entries: unique.slice(0, LIMIT), more: more || unique.length > LIMIT };
}

module.exports = { open, openAll, trim, LIMIT };
