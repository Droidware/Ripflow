const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);

function parse(input) {
    const url = URL.parse(input.trim());
    return url && ['https:', 'http:'].includes(url.protocol) ? url : null;
}

// Returns the 11 character video ID from a YouTube link, or null if there isn't one.
function getVideoId(input) {
    const url = parse(input);
    let id = null;
    if (url?.hostname === 'youtu.be') {
        id = url.pathname.split('/')[1];
    } else if (HOSTS.has(url?.hostname)) {
        const [, kind, value] = url.pathname.split('/');
        id = kind === 'watch' ? url.searchParams.get('v')
            : ['shorts', 'live', 'embed', 'v'].includes(kind) ? value
            : null;
    }
    return /^[\w-]{11}$/.test(id ?? '') ? id : null;
}

// Returns the playlist ID from a YouTube link, or null if there isn't one. Mixes (RD...) are
// endless and made for each viewer, and Watch later and Liked videos (WL, LL) are private.
function getPlaylistId(input) {
    const url = parse(input);
    if (url?.hostname !== 'youtu.be' && !HOSTS.has(url?.hostname)) return null;
    const id = url.searchParams.get('list') ?? '';
    return /^(?!RD|WL$|LL$|LM$)[\w-]{10,64}$/.test(id) ? id : null;
}

// Finds all links in a text. Videos and playlists that are in it twice are only returned once.
function parseLinks(text) {
    const videos = new Set();
    const playlists = new Set();
    let unknown = 0;
    for (const word of text.split(/[\s,<>"]+/).filter(Boolean)) {
        const video = getVideoId(word);
        const playlist = getPlaylistId(word);
        if (video) videos.add(video);
        else if (playlist) playlists.add(playlist);
        else unknown += 1;
    }
    return { videos: [...videos], playlists: [...playlists], unknown };
}

module.exports = { getVideoId, getPlaylistId, parseLinks };
