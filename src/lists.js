// Looks up everything behind a text with several links.
const { getPlaylist } = require('./ytdlp');

const LIMIT = 500;

// YouTube's own way to get a title, much faster than looking up the whole video.
async function getTitle(id) {
    try {
        const query = new URLSearchParams({ format: 'json', url: `https://www.youtube.com/watch?v=${id}` });
        const res = await fetch(`https://www.youtube.com/oembed?${query}`, { signal: AbortSignal.timeout(8000) });
        const { title, author_name: channel } = await res.json();
        return { id, title, channel: channel ?? '', duration: null };
    } catch {
        // Some videos don't allow this. The title is found once it's downloaded.
        return { id, title: `youtu.be/${id}`, channel: '', duration: null };
    }
}

// Resolves to { title, entries, more }, more is true if there was too much for one list.
async function getList({ videos, playlists }) {
    const entries = [];
    const titles = [];
    for (const id of playlists) {
        const playlist = await getPlaylist(id, LIMIT + 1);
        titles.push(playlist.title);
        entries.push(...playlist.entries);
    }
    const ids = videos.slice(0, LIMIT + 1);
    for (let i = 0; i < ids.length; i += 10) {
        entries.push(...await Promise.all(ids.slice(i, i + 10).map(getTitle)));
    }
    const unique = [...new Map(entries.map((entry) => [entry.id, entry])).values()];
    if (!unique.length) throw new Error('There are no videos in this playlist');
    return {
        title: titles.length === 1 && !videos.length ? titles[0] : `${unique.length} videos`,
        entries: unique.slice(0, LIMIT),
        more: unique.length > LIMIT,
    };
}

module.exports = { getList, LIMIT };
