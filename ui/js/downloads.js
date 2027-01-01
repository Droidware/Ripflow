// The downloads that are waiting or running, and what became of the others.
import { findItem, isWaiting, on, state } from './app.js';
import {
    $, ask, attempt, el, formatDate, formatSize, formatTime, icon, iconButton, languageName, picture, plural, qualityName, setIcon, sortable,
} from './dom.js';
import { play } from './player.js';

const rows = new Map();

// The picture and the sound of a video are two downloads. The picture is by far the larger one.
function progressOf({ id, kind }) {
    const progress = state.progress[id];
    if (!progress) return 0;
    const part = progress.downloaded && progress.total ? progress.downloaded / progress.total : 0;
    if (progress.stage === 'processing' || progress.stage === 'tagging') return 0.99;
    if (kind === 'audio') return part * 0.95;
    return progress.stage === 'video' ? part * 0.9 : progress.stage === 'audio' ? 0.9 + part * 0.08 : 0;
}

const formatOf = ({ kind, height, audioFormat, subtitles, section }) => [
    kind === 'audio' ? audioFormat.toUpperCase() : qualityName(height),
    section && `${formatTime(section.start)} to ${formatTime(section.end)}`,
    subtitles && `${languageName(subtitles.language)} subtitles`,
].filter(Boolean);

function describe(job) {
    const parts = formatOf(job);
    const progress = state.progress[job.id];
    if (job.state === 'queued') parts.push('Waiting');
    else if (job.state === 'paused') parts.push('Paused');
    else if (!progress) parts.push('Starting');
    else if (progress.stage === 'lookup') parts.push('Finding the details');
    else if (progress.stage === 'processing') parts.push('Converting');
    else if (progress.stage === 'tagging') parts.push('Adding cover and details');
    else {
        if (progress.downloaded && progress.total) parts.push(`${formatSize(progress.downloaded)} of ${formatSize(progress.total)}`);
        if (progress.speed) parts.push(`${formatSize(progress.speed)}/s`);
        if (progress.eta) parts.push(`${formatTime(progress.eta)} left`);
        if (parts.length === formatOf(job).length) parts.push('Downloading');
    }
    return parts.join(' · ');
}

function createRow(job) {
    const { id } = job;
    const row = el('li', { data: { id }, tabindex: '0' },
        el('span', { class: 'grip' }, icon('grip')),
        picture(job.cover, job.podcast ? 'podcasts' : undefined),
        el('div', { class: 'name' }, el('strong'), el('span')),
        el('span', { class: 'percent' }),
        el('div', { class: 'buttons' },
            el('button', {
                type: 'button', class: 'icon', data: { part: 'pause' }, onclick: () => attempt(rows.get(id).job.state === 'paused' ? 'resume' : 'pause', { id }),
            }),
            iconButton('close', 'Cancel', () => attempt('cancel', { id }))),
        el('div', { class: 'line' }, el('div')));
    rows.set(id, { row, job });
    return row;
}

function updateRow(job) {
    const { row } = rows.get(job.id);
    const progress = progressOf(job);
    const known = !job.section || progress > 0;
    row.querySelector('.name strong').textContent = job.tags.title;
    row.querySelector('.name span').textContent = describe(job);
    row.querySelector('.percent').textContent = job.state === 'running' && known ? `${Math.floor(progress * 100)}%` : '';
    row.querySelector('.line div').style.transform = `scaleX(${job.state === 'running' && known ? progress : 0})`;
    row.classList.toggle('unknown', job.state === 'running' && !known);
}

function renderJobs() {
    const jobs = state.jobs.filter(isWaiting);
    const running = jobs.filter((job) => job.state === 'running');
    const ids = new Set(jobs.map((job) => job.id));
    for (const [id, { row }] of rows) {
        if (ids.has(id)) continue;
        row.remove();
        rows.delete(id);
    }
    // What is running comes first, whatever its place in the queue.
    [...running, ...jobs.filter((job) => job.state !== 'running')].forEach((job, i) => {
        const row = rows.get(job.id)?.row ?? createRow(job);
        rows.get(job.id).job = job;
        row.dataset.state = job.state;
        row.draggable = job.state !== 'running';
        const paused = job.state === 'paused';
        setIcon(row.querySelector('[data-part="pause"]'), paused ? 'play' : 'pause', paused ? 'Resume' : 'Pause');
        updateRow(job);
        if ($('jobs').children[i] !== row) $('jobs').insertBefore(row, $('jobs').children[i] ?? null);
    });

    const count = jobs.length;
    $('downloads-count').textContent = count;
    $('downloads-count').hidden = !count;
    $('downloads-empty').hidden = count > 0;
    $('pause-all').hidden = !jobs.some((job) => job.state !== 'paused');
    $('resume-all').hidden = !jobs.some((job) => job.state === 'paused');
    $('cancel-all').hidden = count < 2;
    renderHistory();
}

// --- History ---
const LABELS = { done: 'Saved', failed: 'Failed', cancelled: 'Cancelled' };

function historyRow(job) {
    const { id } = job;
    const item = job.state === 'done' ? findItem(id) : null;
    const there = item && !item.missing;
    const details = job.state === 'failed' ? job.error
        : [...formatOf(job), job.size && formatSize(job.size), job.note, job.state === 'done' && !there && 'Not in your library anymore'].filter(Boolean).join(' · ');
    return el('li', { data: { state: job.state } },
        picture(job.cover, job.podcast ? 'podcasts' : undefined),
        el('div', { class: 'name' }, el('strong', { text: job.tags.title }), el('span', { text: details, title: details })),
        el('span', { class: 'result', text: LABELS[job.state] }),
        el('span', { class: 'time', text: job.ended ? formatDate(job.ended) : '' }),
        el('div', { class: 'buttons' },
            there && iconButton('play', 'Play', () => play(item)),
            there && iconButton('folder', 'Show in folder', () => attempt('open', { id })),
            !there && iconButton('retry', job.state === 'done' ? 'Download again' : 'Try again', () => attempt('retry', { id })),
            iconButton('close', 'Remove from history', () => attempt('remove', { id }))));
}

function renderHistory() {
    const filter = document.querySelector('[name="history"]:checked').value;
    const all = state.jobs.filter((job) => !isWaiting(job)).sort((a, b) => b.ended - a.ended);
    $('history').hidden = !all.length;
    if ($('view-downloads').hidden) return;
    $('history-items').replaceChildren(...all.filter((job) => filter === 'all' || (job.state === 'done') === (filter === 'done')).map(historyRow));
}

on('jobs', renderJobs);
on('library', renderHistory);
on('progress', () => { for (const { job } of rows.values()) if (job.state === 'running') updateRow(job); });
for (const input of document.querySelectorAll('[name="history"]')) input.addEventListener('change', renderHistory);

sortable($('jobs'), (id, before) => attempt('move', { id, before }));
$('pause-all').addEventListener('click', () => attempt('pauseAll'));
$('resume-all').addEventListener('click', () => attempt('resumeAll'));
$('cancel-all').addEventListener('click', async () => {
    const count = state.jobs.filter(isWaiting).length;
    if (await ask({ title: `Cancel ${plural(count, 'download')}?`, text: 'You can start them again from the history.', yes: 'Cancel all' })) attempt('cancelAll');
});
$('clear-history').addEventListener('click', () => attempt('clear'));

export { renderHistory };

// --- Speed limit, here and in the settings ---
const SPEEDS = [0, 250, 500, 1000, 2000, 5000, 10000];
const speedName = (speed) => (!speed ? 'No speed limit' : speed >= 1000 ? `${speed / 1000} MB/s` : `${speed} KB/s`);

function renderSpeed({ speedLimit }) {
    for (const select of [$('speed'), $('speed-setting')]) {
        const speeds = SPEEDS.includes(speedLimit) ? SPEEDS : [...SPEEDS, speedLimit].sort((a, b) => a - b);
        select.replaceChildren(...speeds.map((speed) => el('option', { value: speed, text: speedName(speed) })), el('option', { value: 'other', text: 'Other…' }));
        select.value = speedLimit;
    }
}
on('settings', renderSpeed);
for (const select of [$('speed'), $('speed-setting')]) {
    select.addEventListener('change', async () => {
        let speed = select.value;
        if (speed === 'other') {
            const text = await ask({ title: 'Speed limit', text: 'In MB/s, for each download.', yes: 'Set', input: '1.5' });
            speed = text && Number(text.replace(',', '.')) > 0 ? Number(text.replace(',', '.')) * 1000 : state.settings.speedLimit;
        }
        await attempt('settings', { speedLimit: Number(speed) });
        renderSpeed(state.settings);
    });
}
