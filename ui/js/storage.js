// What takes up space.
import { call, on, state } from './app.js';
import { $, art, el, formatSize, iconButton, plural } from './dom.js';
import { trash } from './library.js';
import { current, onView, show } from './views.js';

const sum = (items) => items.reduce((total, item) => total + (item.size ?? 0), 0);

async function render() {
    if (current.view !== 'storage') return;
    const { free, total, tools, covers, unfinished, network, connected } = await call('storage');
    if (current.view !== 'storage') return;
    const items = state.library.filter((item) => !item.missing);
    const podcasts = items.filter((item) => item.podcast);
    const songs = items.filter((item) => item.kind === 'audio' && !item.podcast);
    const videos = items.filter((item) => item.kind === 'video' && !item.podcast);
    const parts = [
        { name: 'Videos', className: 'videos', size: sum(videos), detail: plural(videos.length, 'file') },
        { name: 'Songs', className: 'songs', size: sum(songs), detail: plural(songs.length, 'file') },
        { name: 'Podcasts', className: 'podcasts-part', size: sum(podcasts), detail: plural(podcasts.length, 'episode') },
        { name: 'Unfinished downloads', className: 'unfinished', size: unfinished, detail: 'Removed once they finish or are cancelled' },
        { name: 'Tools and covers', className: 'tools', size: tools + covers, detail: 'yt-dlp, ffmpeg and pictures' },
    ].filter((part) => part.size);
    const used = sum(parts);

    const bar = el('div', { class: 'storage-bar', role: 'img', 'aria-label': `${formatSize(used)} in total` }, ...parts.map((part) => {
        const node = el('div', { class: part.className, title: `${part.name}: ${formatSize(part.size)}` });
        node.style.flexGrow = part.size / used;
        return node;
    }));

    const artists = new Map();
    for (const item of items) artists.set(item.artist || 'Unknown artist', (artists.get(item.artist || 'Unknown artist') ?? 0) + item.size);
    const top = [...artists].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const largest = [...items].sort((a, b) => b.size - a.size).slice(0, 10);

    $('storage-content').replaceChildren(
        el('div', { class: 'storage-total' }, el('strong', { text: formatSize(used) }), el('span', { text: !connected ? 'used in total. The drive with your downloads is not connected.' : `used in total. ${formatSize(free)} of ${formatSize(total)} is free on ${network ? 'the network drive with your downloads' : 'the disk with your downloads'}.` })),
        bar,
        el('dl', { class: 'storage-parts' }, ...parts.map((part) => el('div', { class: part.className }, el('dt', { text: part.name }), el('dd', { text: formatSize(part.size) }), el('span', { text: part.detail })))),
        ...(largest.length ? [
            el('div', { class: 'storage-columns' },
                el('section', {}, el('h3', { text: 'Largest files' }), el('ul', { class: 'items rows' }, ...largest.map((item) => el('li', {},
                    art(item),
                    el('div', { class: 'name' }, el('strong', { text: item.title }), el('span', { text: item.artist })),
                    el('span', { class: 'size', text: formatSize(item.size) }),
                    iconButton('trash', 'Delete the file', () => trash(item)))))),
                el('section', {}, el('h3', { text: 'By artist or channel' }), el('ul', { class: 'storage-artists' }, ...top.map(([name, size]) => {
                    const line = el('div');
                    line.style.width = `${(size / top[0][1]) * 100}%`;
                    return el('li', {}, el('span', { text: name }), el('span', { text: formatSize(size) }), line);
                })))),
        ] : [el('div', { class: 'empty' }, el('p', { text: 'No downloads yet' }), el('button', { type: 'button', text: 'Get something', onclick: () => show('get') }))]),
    );
}
onView(render);
on('library', render);
