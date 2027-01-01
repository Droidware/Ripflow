// Podcasts: finding them, reading their feeds, and noticing new episodes.
const { createHash } = require('node:crypto');

const { read, write } = require('./store');
const { makeId } = require('./url');

const MAX_EPISODES = 1000;
const hash = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16);

// --- Reading a feed ---
// Feeds are XML, and often not very tidy. Only a few parts of them matter here.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text) => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? match;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
const plain = (html) => decode(html.replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

const line = (text) => decode(text).replace(/\s+/g, ' ').trim();

function textOf(xml, ...names) {
    for (const name of names) {
        const [, inner] = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')) ?? [];
        if (inner === undefined) continue;
        const cdata = [...inner.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(([, text]) => text).join('');
        const text = (cdata || decode(inner)).trim();
        if (text) return text;
    }
    return '';
}
function attributeOf(xml, name, attribute) {
    const [tag] = xml.match(new RegExp(`<${name}\\s[^>]*>`, 'i')) ?? [];
    const [, , value] = tag?.match(new RegExp(`\\s${attribute}\\s*=\\s*(["'])(.*?)\\1`, 'i')) ?? [];
    return value ? decode(value) : '';
}

// "1:02:03", "62:03" or "3723"
function toSeconds(text) {
    if (!/^\d+(:\d{1,2}){0,2}$/.test(text)) return null;
    return text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) || null;
}

function parseFeed(xml, feed) {
    if (!/<rss[\s>]|<rdf:RDF[\s>]/i.test(xml)) throw new Error('This is not a podcast');
    const start = xml.search(/<item[\s>]/i);
    const head = start < 0 ? xml : xml.slice(0, start);
    const cover = attributeOf(head, 'itunes:image', 'href') || textOf(textOf(head, 'image'), 'url') || head.match(/<image>[\s\S]*?<url>\s*(.*?)\s*<\/url>/i)?.[1] || '';
    const episodes = [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].slice(0, MAX_EPISODES).map(([item]) => {
        const url = attributeOf(item, 'enclosure', 'url').trim();
        const date = new Date(textOf(item, 'pubDate', 'dc:date'));
        return {
            id: makeId('podcast', hash(`${feed}\n${textOf(item, 'guid') || url}`)),
            title: line(textOf(item, 'title', 'itunes:title')) || 'Episode',
            description: plain(textOf(item, 'itunes:summary', 'description', 'content:encoded')).slice(0, 600),
            date: Number.isNaN(date.getTime()) ? null : date.toISOString(),
            duration: toSeconds(textOf(item, 'itunes:duration')),
            cover: attributeOf(item, 'itunes:image', 'href') || null,
            url,
            video: attributeOf(item, 'enclosure', 'type').startsWith('video/'),
        };
    }).filter((episode) => /^https?:/i.test(episode.url));
    return {
        id: hash(feed),
        feed,
        title: line(textOf(head, 'title')) || 'Podcast',
        author: line(textOf(head, 'itunes:author', 'managingEditor')),
        description: plain(textOf(head, 'itunes:summary', 'description')).slice(0, 1500),
        cover: cover || null,
        episodes: episodes.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')),
    };
}

async function fetchFeed(feed) {
    let res;
    try {
        res = await fetch(feed, { headers: { 'User-Agent': 'Ripflow', Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(30_000) });
    } catch {
        throw new Error('This podcast can not be reached');
    }
    if (!res.ok) throw new Error(`This podcast can not be reached (HTTP ${res.status})`);
    return parseFeed(await res.text(), feed);
}

// --- Finding them, in Apple's public directory ---
const toResult = (result) => ({ feed: result.feedUrl, title: result.collectionName, author: result.artistName ?? '', cover: result.artworkUrl600 ?? result.artworkUrl100 ?? null });

async function ask(address) {
    const res = await fetch(address, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res?.ok) throw new Error('The podcast search does not answer. Try again later.');
    return (await res.json()).results.filter((result) => result.feedUrl).map(toResult);
}
const search = (term) => ask(`https://itunes.apple.com/search?${new URLSearchParams({ term, media: 'podcast', limit: '24' })}`);
async function findFeed(appleId) {
    const [found] = await ask(`https://itunes.apple.com/lookup?${new URLSearchParams({ id: appleId, entity: 'podcast' })}`);
    if (!found) throw new Error('This podcast has no public feed');
    return found.feed;
}

// --- Subscriptions ---
class Podcasts {
    #items = read('podcasts.json', []);

    // The episodes are left out, because there can be thousands.
    list() {
        return this.#items.map(({ episodes, seen, ...podcast }) => ({
            ...podcast, count: episodes.length, latest: episodes[0]?.date ?? null, fresh: episodes.filter((episode) => (episode.date ?? '') > seen).length,
        }));
    }

    find(id) {
        return this.#items.find((podcast) => podcast.id === id);
    }

    subscribe(podcast) {
        if (this.find(podcast.id)) return;
        this.#items.push({ ...podcast, auto: false, seen: podcast.episodes[0]?.date ?? '', checked: Date.now(), error: null });
        this.#save();
    }

    unsubscribe(id) {
        this.#items = this.#items.filter((podcast) => podcast.id !== id);
        this.#save();
    }

    update(id, changes) {
        const podcast = this.find(id);
        if (!podcast) return;
        Object.assign(podcast, changes);
        this.#save();
    }

    // Marks all episodes as not new anymore.
    see(id) {
        const podcast = this.find(id);
        if (podcast?.episodes[0]?.date > podcast?.seen) this.update(id, { seen: podcast.episodes[0].date });
    }

    // Reads the feed again. Resolves to the episodes that weren't there before.
    async refresh(id) {
        const old = this.find(id);
        if (!old) return [];
        try {
            const { episodes, title, author, description, cover } = await fetchFeed(old.feed);
            const known = new Set(old.episodes.map((episode) => episode.id));
            // Old episodes that come back, or get another ID, are not news.
            const since = old.episodes[0]?.date ?? '';
            const fresh = episodes.filter((episode) => !known.has(episode.id) && (episode.date ?? '') > since);
            this.update(id, { episodes, title, author, description, cover, checked: Date.now(), error: null });
            return fresh;
        } catch (error) {
            this.update(id, { checked: Date.now(), error: error.message });
            return [];
        }
    }

    #save() {
        write('podcasts.json', this.#items);
    }
}

module.exports = { Podcasts, parseFeed, fetchFeed, search, findFeed };
