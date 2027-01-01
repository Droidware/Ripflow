// Turning songs and videos into other formats.
import { call, on, remember, state } from './app.js';
import { $, art, attempt, el, icon, iconButton, plural, toast } from './dom.js';
import { play } from './player.js';
import { show } from './views.js';

const FORMATS = [
    ['mp3', 'audio', 'Plays everywhere'], ['m4a', 'audio', 'AAC, good for Apple devices'], ['opus', 'audio', 'The smallest files'], ['ogg', 'audio', 'Ogg Vorbis'],
    ['flac', 'audio', 'Loses nothing, large files'], ['wav', 'audio', 'Not compressed, very large files'], ['mp4', 'video', 'Plays everywhere'], ['mkv', 'video', 'Keeps the picture as it is'],
];
const LOSSLESS = ['flac', 'wav'];
const MOVIES = /\.(mp4|m4v|mkv|webm|mov|avi)$/i;
const MEDIA = /\.(mp3|m4a|flac|ogg|oga|opus|wav|aac|wma|aiff?|mp4|m4v|mkv|webm|mov|avi)$/i;

let staged = []; // What is going to be converted: { key, title, video, item, path }
let folder = remember('convertFolder') ?? null;

$('formats').replaceChildren(...FORMATS.map(([name, , title]) => el('label', { title }, el('input', { type: 'radio', name: 'format', value: name }), el('span', { text: name.toUpperCase() }))));
const form = $('convert').elements;
form.format.value = remember('convertFormat') ?? 'mp3';

const nameOf = (path) => path.split(/[\\/]/).pop();
const kindOf = (format) => FORMATS.find(([name]) => name === format)[1];

function render() {
    $('convert-files').hidden = !staged.length;
    $('convert-choose').classList.toggle('small', staged.length > 0);
    $('convert-choose').querySelector('strong').textContent = staged.length ? 'Add more' : 'Choose songs or videos';
    $('convert-files').replaceChildren(...staged.map((source) => el('li', {},
        source.item ? art(source.item, 'picture') : el('span', { class: 'picture' }, icon(source.video ? 'video' : 'library')),
        el('div', { class: 'name' }, el('strong', { text: source.title }), el('span', { text: source.item?.artist ?? source.path ?? '' })),
        el('span', { class: 'format', text: nameOf(source.item?.file ?? source.path).split('.').pop().toUpperCase() }),
        iconButton('close', 'Remove', () => {
            staged = staged.filter((other) => other !== source);
            render();
        }))));

    // A song can't become a video.
    const onlySongs = staged.length > 0 && staged.every((source) => !source.video);
    for (const input of form.format) input.disabled = onlySongs && kindOf(input.value) === 'video';
    if ([...form.format].find((input) => input.checked)?.disabled) form.format.value = 'mp3';
    const video = kindOf(form.format.value) === 'video';
    $('convert-quality').hidden = video || LOSSLESS.includes(form.format.value);
    $('convert-height').hidden = !video;
    $('convert-folder').replaceChildren(icon('folder'), folder ?? 'Next to the originals');
    const count = staged.filter((source) => source.video || !video).length;
    $('convert-start').disabled = !count;
    $('convert-start').textContent = count ? `Convert ${plural(count, 'file')}` : 'Convert';
}

function stage(sources) {
    const known = new Set(staged.map((source) => source.key));
    staged.push(...sources.filter((source) => !known.has(source.key)));
    render();
}
export function stageItems(items) {
    stage(items.filter((item) => !item.missing).map((item) => ({ key: item.file, title: item.title, video: item.kind === 'video', item })));
    show('convert');
}
export function stageFiles(paths) {
    const good = paths.filter((path) => MEDIA.test(path));
    if (good.length < paths.length) toast(good.length ? 'Some of them are not songs or videos' : 'Only songs and videos can be converted');
    stage(good.map((path) => {
        // Ripflow knows more about what is in the library.
        const item = state.library.find((other) => other.file === path);
        return { key: path, title: item?.title ?? nameOf(path), video: item ? item.kind === 'video' : MOVIES.test(path), item, path };
    }));
}

$('convert-choose').addEventListener('click', async () => stageFiles((await call('chooseFiles')).paths));
for (const input of form.format) {
    input.addEventListener('change', () => {
        remember('convertFormat', input.value);
        render();
    });
}
$('convert-folder').addEventListener('click', async () => {
    if (folder) folder = null;
    else ({ folder } = await call('chooseFolder'));
    remember('convertFolder', folder);
    render();
});
$('convert').addEventListener('submit', async (event) => {
    event.preventDefault();
    const format = form.format.value;
    const video = kindOf(format) === 'video';
    const sources = staged.filter((source) => source.video || !video);
    try {
        await call('convert', {
            ids: sources.filter((source) => source.item).map((source) => source.item.id),
            paths: sources.filter((source) => !source.item).map((source) => source.path),
            format, quality: Number(form.quality.value), height: Number(form.height.value) || null, folder,
        });
        staged = [];
        render();
    } catch (error) {
        toast(error.message);
    }
});

// --- What is running, and what became of it ---
const LABELS = { waiting: 'Waiting', done: 'Done', failed: 'Failed' };
function renderConversions() {
    const jobs = state.conversions;
    const active = jobs.filter((job) => ['waiting', 'running'].includes(job.state)).length;
    $('convert-count').textContent = active;
    $('convert-count').hidden = !active;
    $('conversions-box').hidden = !jobs.length;
    $('convert-clear').hidden = active === jobs.length;
    $('conversions').replaceChildren(...jobs.map((job) => {
        const item = job.result && state.library.find((other) => other.file === job.result);
        const line = el('div');
        line.style.transform = `scaleX(${job.progress})`;
        return el('li', { data: { state: job.state } },
            el('div', { class: 'name' }, el('strong', { text: job.title }), el('span', { text: job.error ?? (job.result ? nameOf(job.result) : `To ${job.format.toUpperCase()}`), title: job.error ?? job.result })),
            el('span', { class: 'result', text: LABELS[job.state] ?? `${Math.floor(job.progress * 100)}%` }),
            el('div', { class: 'buttons' },
                item && iconButton('play', 'Play', () => play(item)),
                item && iconButton('folder', 'Show in folder', () => attempt('open', { id: item.id })),
                iconButton('close', ['waiting', 'running'].includes(job.state) ? 'Cancel' : 'Remove from this list', () => attempt('cancelConversion', { id: job.id }))),
            job.state === 'running' && el('div', { class: 'line' }, line));
    }));
}
on('conversions', renderConversions);
// The results are in the library a moment later.
on('library', () => {
    renderConversions();
    const before = staged.length;
    staged = staged.filter((source) => !source.item || state.library.some((item) => item.id === source.item.id));
    if (staged.length !== before) render();
});
$('convert-clear').addEventListener('click', () => attempt('clearConversions'));
render();
