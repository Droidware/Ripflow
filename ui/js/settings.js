// The settings, and what the sidebar says about setup and updates.
import { call, isWaiting, on, state } from './app.js';
import { $, attempt, el, formatSize, iconButton, toast } from './dom.js';
import { describeFormat } from './presets.js';

const form = $('settings').elements;
const TEXTS = ['folder', 'audioName', 'videoName', 'discordId'];
const SWITCHES = ['lookup', 'clipboard', 'notify', 'tray', 'autostart', 'updates', 'dynamic', 'normalize', 'history', 'discord'];

on('settings', (settings) => {
    for (const name of SWITCHES) form[name].checked = settings[name];
    for (const name of TEXTS) if (document.activeElement !== form[name]) form[name].value = settings[name];
    if (document.activeElement !== form.crossfade) form.crossfade.value = settings.crossfade;
    showCrossfade();
    renderDiscord();
    $('preset-list').replaceChildren(...settings.presets.map((preset) => el('li', {},
        el('strong', { text: preset.name }), el('span', { text: describeFormat(preset) }),
        iconButton('close', `Remove ${preset.name}`, () => attempt('removePreset', { id: preset.id })))));
});

for (const name of SWITCHES) form[name].addEventListener('change', () => attempt('settings', { [name]: form[name].checked }));

// --- Playing ---
function showCrossfade() {
    const seconds = Number(form.crossfade.value);
    form.crossfade.style.setProperty('--at', `${(seconds / 12) * 100}%`);
    $('crossfade-value').textContent = seconds ? `${seconds} s` : 'Off, gapless';
    form.crossfade.setAttribute('aria-valuetext', $('crossfade-value').textContent);
}
form.crossfade.addEventListener('input', showCrossfade);
form.crossfade.addEventListener('change', () => attempt('settings', { crossfade: Number(form.crossfade.value) }));

// --- Discord ---
function renderDiscord() {
    const { needsId, state: status, message } = state.discord;
    const { discord, discordId } = state.settings;
    $('discord-id').hidden = !discord || !needsId;
    $('discord-state').textContent = !discord ? '' : {
        on: 'Connected to Discord.', waiting: 'Waiting for Discord. Is the app open on this computer?', error: message, off: needsId && !discordId ? 'Enter an application ID to finish this.' : '',
    }[status];
}
on('discord', () => { if (state.settings) renderDiscord(); });

async function saveText(name) {
    const error = $(name === 'discordId' ? 'discord-error' : 'settings-error');
    error.textContent = '';
    if (form[name].value === state.settings[name]) return;
    try {
        await call('settings', { [name]: form[name].value });
        toast('Saved');
    } catch (problem) {
        error.textContent = problem.message;
    }
}
for (const name of TEXTS) form[name].addEventListener('change', () => saveText(name));
$('settings').addEventListener('submit', (event) => {
    event.preventDefault();
    document.activeElement.blur();
});
$('choose-folder').addEventListener('click', async () => {
    const { folder } = await call('chooseFolder');
    if (!folder) return;
    form.folder.value = folder;
    saveText('folder');
});

// --- Setup and updates ---
function renderUpdate() {
    const { update } = state.state;
    const busy = state.jobs.some((job) => isWaiting(job) && job.state !== 'paused');
    $('update').hidden = !update;
    $('update-title').textContent = `Ripflow ${update} is ready`;
    $('update-text').textContent = busy ? 'Your downloads continue after the restart.' : 'It will be used from the next start.';
}
on('jobs', renderUpdate);
on('state', ({ version, setup, updates, platform }) => {
    const { name, downloaded, total } = setup.progress ?? {};
    const [title, text] = {
        working: ['Getting ready', name ? `Downloading ${name}, ${formatSize(downloaded)}${total ? ` of ${formatSize(total)}` : ''}` : 'Checking what Ripflow needs'],
        error: ['Setup did not finish', setup.message],
        ready: ['', ''],
    }[setup.state];
    $('setup').hidden = setup.state === 'ready';
    $('setup-title').textContent = title;
    $('setup-text').textContent = text;
    $('setup-bar').hidden = setup.state !== 'working';
    if (total) $('setup-bar').value = downloaded / total;
    else $('setup-bar').removeAttribute('value');
    $('setup-retry').hidden = setup.state !== 'error';

    $('version').textContent = `Ripflow ${version}`;
    $('updates-row').hidden = !updates;
    $('autostart-row').hidden = !state.state.autostart;
    document.documentElement.dataset.platform = platform;
    if (platform === 'darwin') {
        $('paste-keys').textContent = '⌘ V';
        $('tray-text').textContent = 'Closing the window keeps the music, downloads and podcasts going. Use the icon at the top of the screen.';
    }
    renderUpdate();
});
$('setup-retry').addEventListener('click', () => attempt('setup'));
$('update-restart').addEventListener('click', () => {
    $('update-restart').disabled = true;
    attempt('restart');
});
