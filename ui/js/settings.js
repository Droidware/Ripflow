// The settings, and what the sidebar says about setup and updates.
import { call, isWaiting, on, state } from './app.js';
import { $, attempt, el, formatSize, iconButton, toast } from './dom.js';
import { describeFormat } from './presets.js';

const form = $('settings').elements;
const TEXTS = ['folder', 'audioName', 'videoName'];
const SWITCHES = ['lookup', 'clipboard', 'notify', 'tray', 'updates', 'dynamic'];

on('settings', (settings) => {
    if (settings.theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = settings.theme;
    form.theme.value = settings.theme;
    for (const name of SWITCHES) form[name].checked = settings[name];
    for (const name of TEXTS) if (document.activeElement !== form[name]) form[name].value = settings[name];
    $('preset-list').replaceChildren(...settings.presets.map((preset) => el('li', {},
        el('strong', { text: preset.name }), el('span', { text: describeFormat(preset) }),
        iconButton('close', `Remove ${preset.name}`, () => attempt('removePreset', { id: preset.id })))));
});

for (const input of form.theme) input.addEventListener('change', () => attempt('settings', { theme: input.value }));
for (const name of SWITCHES) form[name].addEventListener('change', () => attempt('settings', { [name]: form[name].checked }));

async function saveText(name) {
    $('settings-error').textContent = '';
    if (form[name].value === state.settings[name]) return;
    try {
        await call('settings', { [name]: form[name].value });
        toast('Saved');
    } catch (error) {
        $('settings-error').textContent = error.message;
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
    document.documentElement.dataset.platform = platform;
    if (platform === 'darwin') {
        $('paste-keys').textContent = '⌘ V';
        $('tray-label').textContent = 'Keep running in the menu bar';
        $('tray-text').textContent = "Closing the window doesn't quit Ripflow. Use the icon at the top of the screen.";
    }
    renderUpdate();
});
$('setup-retry').addEventListener('click', () => attempt('setup'));
$('update-restart').addEventListener('click', () => {
    $('update-restart').disabled = true;
    attempt('restart');
});
