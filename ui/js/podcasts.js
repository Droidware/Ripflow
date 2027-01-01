// Finding podcasts, following them, and downloading their episodes.
import { call, findItem, isWaiting, on, state } from './app.js';
import { $, ask, attempt, el, formatDate, formatTime, icon, iconButton, image, coverUrl, plural, toast } from './dom.js';
import { find } from './get.js';
import { empty } from './library.js';
import { isPlaying, play } from './player.js';
import { current, goBack, onView, show } from './views.js';

const PART = 60;
let results = null;  // What the search has found
let searched = '';
let podcast = null;  // The one that is open, with its episodes
let shown = PART;

const cover = (src) => el('span', { class: 'cover' }, icon('podcasts'), src && image(coverUrl(src)));
const subscription = (feed) => state.podcasts.find((other) => other.feed === feed);

// --- Overview ---
const grid = (podcasts, describe) => el('ul', { class: 'items grid podcasts' }, ...podcasts.map((entry) => el('li', {},
    el('button', { type: 'button', class: 'open', 'aria-label': entry.title, onclick: () => show('podcast', entry.feed) }),
    el('div', { class: 'with-badge' }, cover(entry.cover), entry.fresh > 0 && el('b', { text: entry.fresh, title: plural(entry.fresh, 'new episode') })),
    el('div', { class: 'name', title: entry.title }, el('strong', { text: entry.title }), el('span', { text: describe(entry) })))));

function overview() {
    if (results) {
        return [
            el('div', { class: 'head small' }, el('h3', { text: results.length ? `Found for “${searched}”` : `Nothing found for “${searched}”` }), el('button', { type: 'button', text: 'Show my podcasts', onclick: closeSearch })),
            grid(results, (entry) => entry.author),
        ];
    }
    const mine = [...state.podcasts].sort((a, b) => (b.latest ?? '').localeCompare(a.latest ?? ''));
    if (!mine.length) return [empty('No podcasts yet', 'Search for one above. New episodes of those you subscribe to show up here.', 'podcasts')];
    return [grid(mine, (entry) => (entry.error ? 'Can not be reached right now' : entry.latest ? `Latest: ${formatDate(entry.latest)}` : entry.author))];
}
function closeSearch() {
    results = null;
    $('podcast-search').value = '';
    render();
}

// --- One podcast ---
function episodeRow(episode) {
    const item = state.library.find((other) => other.videoId === episode.id && !other.missing);
    const job = state.jobs.find((other) => other.videoId === episode.id && isWaiting(other));
    const failed = !item && !job && state.jobs.some((other) => other.videoId === episode.id && other.state === 'failed');
    const playing = item && isPlaying(item.id);
    return el('li', {},
        el('div', { class: 'name' },
            el('strong', { text: episode.title, title: episode.title }),
            el('span', { text: [episode.date && formatDate(episode.date), episode.duration && formatTime(episode.duration)].filter(Boolean).join(' · ') }),
            episode.description && el('p', { text: episode.description, title: episode.description })),
        item ? iconButton(playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', () => play(findItem(item.id)), { class: 'icon solid' })
            : job ? el('span', { class: 'state', text: job.state === 'running' ? 'Downloading' : 'In your downloads' })
            : el('button', { type: 'button', onclick: () => attempt('downloadEpisodes', { feed: podcast.feed, ids: [episode.id] }) }, icon(failed ? 'retry' : 'get'), failed ? 'Try again' : 'Download'));
}

function page() {
    if (podcast?.feed !== current.key) return [el('div', { class: 'detail' }, iconButton('back', 'Back', goBack)), el('p', { class: 'loading-text', text: 'Reading the episodes…' })];
    const mine = subscription(podcast.feed);
    const auto = el('input', {
        type: 'checkbox', role: 'switch', onchange: async () => {
            await attempt('subscribe', { feed: podcast.feed, auto: auto.checked });
            if (auto.checked) toast('New episodes will be downloaded from now on');
        },
    });
    auto.checked = Boolean(mine?.auto);
    return [
        el('div', { class: 'detail' },
            iconButton('back', 'Back', goBack),
            cover(podcast.cover),
            el('div', {},
                el('h2', { text: podcast.title }),
                el('p', { text: [podcast.author, plural(podcast.episodes.length, 'episode')].filter(Boolean).join(' · ') }),
                el('div', { class: 'detail-buttons' }, mine
                    ? el('button', { type: 'button', onclick: unsubscribe }, icon('check'), 'Subscribed')
                    : el('button', { type: 'button', class: 'primary', onclick: () => attempt('subscribe', { feed: podcast.feed }) }, icon('plus'), 'Subscribe'),
                mine && el('label', { class: 'check' }, auto, el('span', { text: 'Download new episodes' }))))),
        podcast.description && el('p', { class: 'about', text: podcast.description }),
        mine?.error && el('p', { class: 'error', text: `${mine.error}. These are the episodes from last time.` }),
        el('ul', { class: 'episodes' }, ...podcast.episodes.slice(0, shown).map(episodeRow)),
        podcast.episodes.length > shown && el('button', { type: 'button', class: 'more', text: 'Show more', onclick: () => { shown += PART; render(); } }),
    ].filter(Boolean);
}
async function unsubscribe() {
    const { feed, title } = podcast;
    if (!await ask({ title: `Unsubscribe from ${title}?`, text: 'Episodes you have downloaded stay in your library.', yes: 'Unsubscribe' })) return;
    await attempt('unsubscribe', { id: subscription(feed).id });
}

function render() {
    if (!['podcasts', 'podcast'].includes(current.view)) return;
    $('podcast-form').hidden = current.view === 'podcast';
    $('podcasts-refresh').hidden = !state.podcasts.length || results !== null;
    $('podcasts-content').replaceChildren(...(current.view === 'podcast' ? page() : overview()));
}

async function load(feed) {
    if (podcast?.feed === feed && !subscription(feed)) return;
    try {
        const found = await call('podcast', { feed });
        if (current.key !== feed) return;
        if (podcast?.feed !== feed) shown = PART;
        podcast = found;
        render();
    } catch (error) {
        if (current.key !== feed) return;
        toast(error.message);
        goBack();
    }
}
// For links that lead to a podcast.
export function openPodcast(found) {
    podcast = found;
    shown = PART;
    if (current.view !== 'podcasts') show('podcasts');
    show('podcast', found.feed);
}

onView(({ view, key }) => {
    render();
    if (view === 'podcast') load(key);
});
on('podcasts', (podcasts) => {
    const fresh = podcasts.reduce((sum, entry) => sum + entry.fresh, 0);
    $('podcasts-count').textContent = fresh;
    $('podcasts-count').hidden = !fresh;
    // New episodes of the one that is open.
    const mine = current.view === 'podcast' && subscription(current.key);
    if (mine && podcast?.feed === current.key && (mine.count !== podcast.episodes.length || mine.fresh)) load(current.key);
    render();
});
for (const topic of ['library', 'jobs', 'playing']) on(topic, () => { if (current.view === 'podcast') render(); });

$('podcast-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = $('podcast-search').value.trim();
    if (!text) {
        closeSearch();
        return;
    }
    // The address of a feed, or a link to Apple Podcasts.
    if (/^(https?:\/\/|feed:)/i.test(text)) {
        const feed = text.replace(/^feed:(\/\/)?(?!http)/i, 'https://').replace(/^feed:/i, '');
        $('podcasts-content').classList.add('loading');
        // Without a feed at that address, it may still be a page Ripflow can read.
        await call('podcast', { feed }).then(openPodcast, () => find(feed));
        $('podcasts-content').classList.remove('loading');
        return;
    }
    $('podcasts-content').classList.add('loading');
    try {
        ({ results } = await call('findPodcasts', { text }));
        searched = text;
        render();
    } catch (error) {
        toast(error.message);
    }
    $('podcasts-content').classList.remove('loading');
});
$('podcast-search').addEventListener('input', () => { if (!$('podcast-search').value && results) closeSearch(); });
$('podcasts-refresh').addEventListener('click', async () => {
    $('podcasts-refresh').disabled = true;
    await attempt('refreshPodcasts');
    $('podcasts-refresh').disabled = false;
    const fresh = state.podcasts.reduce((sum, entry) => sum + entry.fresh, 0);
    toast(fresh ? plural(fresh, 'new episode') : 'No new episodes');
});
