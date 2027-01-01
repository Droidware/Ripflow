// Understands what was pasted: links to many sites, or words to search for.
const { createHash } = require('node:crypto');

const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);

// Sites that are mostly about sound and video. A copied link to one of them is worth a notice.
const MEDIA_SITES = {
    'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'spotify.com': 'Spotify', 'spotify.link': 'Spotify', 'soundcloud.com': 'SoundCloud',
    'bandcamp.com': 'Bandcamp', 'mixcloud.com': 'Mixcloud', 'audiomack.com': 'Audiomack', 'vimeo.com': 'Vimeo', 'dailymotion.com': 'Dailymotion',
    'twitch.tv': 'Twitch', 'tiktok.com': 'TikTok', 'ted.com': 'TED', 'archive.org': 'Internet Archive', 'podcasts.apple.com': 'Apple Podcasts',
};

function parse(input) {
    const text = input.trim();
    // Links are often written without the first part.
    const url = URL.parse(/^[\w-]+(\.[\w-]+)+\/\S/.test(text) ? `https://${text}` : text);
    return url && ['https:', 'http:'].includes(url.protocol) && url.hostname.includes('.') ? url : null;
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

// The name of a site, like "SoundCloud", or its address if it isn't a well-known one.
function siteName(address) {
    const host = URL.parse(address)?.hostname.replace(/^www\./, '') ?? '';
    const known = Object.keys(MEDIA_SITES).find((site) => host === site || host.endsWith(`.${site}`));
    return known ? MEDIA_SITES[known] : host;
}

// What a link leads to: { type, id, url }, or null if it's not a link.
function readLink(word) {
    const url = parse(word);
    if (!url) return null;
    const video = getVideoId(word);
    if (video) return { type: 'youtube', id: video, url: `https://www.youtube.com/watch?v=${video}`, playlist: getPlaylistId(word) };
    const playlist = getPlaylistId(word);
    if (playlist) return { type: 'playlist', id: playlist, url: `https://www.youtube.com/playlist?list=${playlist}` };

    if (url.hostname === 'open.spotify.com') {
        const [, kind, id] = url.pathname.match(/^\/(?:intl-[\w-]+\/)?(?:embed\/)?(track|album|playlist|artist|show|episode)\/([A-Za-z0-9]{22})\/?$/) ?? [];
        if (kind) return { type: 'spotify', kind, id, url: `https://open.spotify.com/${kind}/${id}` };
    }
    if (url.hostname === 'podcasts.apple.com') {
        const id = url.pathname.match(/\/id(\d+)/)?.[1];
        if (id) return { type: 'podcast', id, url: url.href };
    }
    return { type: 'web', url: url.href };
}

// Finds all links in a text, each of them once. Without any link, text is what to search for.
function parseInput(input) {
    const links = new Map();
    for (const word of input.split(/[\s<>"]+/)) {
        const link = readLink(word.replace(/[,;]+$/, ''));
        if (link && !links.has(link.url)) links.set(link.url, link);
    }
    return { links: [...links.values()], text: links.size ? '' : input.replace(/\s+/g, ' ').trim() };
}

// The site of the first link in a text, if it's one for sound or video. Other links are not our business.
function findMediaSite(text) {
    const known = new Set(Object.values(MEDIA_SITES));
    for (const { url } of parseInput(text).links) if (known.has(siteName(url)) && URL.parse(url).pathname.length > 1) return siteName(url);
    return null;
}

// YouTube IDs are used as they are. All others start with their site, and only have
// characters that are possible in every file name.
function makeId(site, id) {
    const text = `${site}-${id}`.toLowerCase();
    if (/^[\w-]{1,60}$/.test(text)) return text;
    return `${text.replace(/[^\w-]+/g, '-').slice(0, 40)}-${createHash('sha1').update(`${site}-${id}`).digest('hex').slice(0, 10)}`;
}
const isId = (id) => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);
const isYoutubeId = (id) => /^[\w-]{11}$/.test(id ?? '');
const isWebAddress = (text) => typeof text === 'string' && parse(text) !== null;

module.exports = { getVideoId, getPlaylistId, siteName, readLink, parseInput, findMediaSite, makeId, isId, isYoutubeId, isWebAddress };
