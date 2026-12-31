const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);

// Returns the 11 character video ID from a YouTube link, or null if there isn't one.
function getVideoId(input) {
    let url;
    try {
        url = new URL(input.trim());
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

    let id = null;
    if (url.hostname === 'youtu.be') {
        id = url.pathname.split('/')[1];
    } else if (HOSTS.has(url.hostname)) {
        const [, kind, value] = url.pathname.split('/');
        id = kind === 'watch' ? url.searchParams.get('v')
            : ['shorts', 'live', 'embed', 'v'].includes(kind) ? value
            : null;
    }
    return /^[\w-]{11}$/.test(id ?? '') ? id : null;
}

module.exports = { getVideoId };
