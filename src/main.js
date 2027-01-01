// The app itself: its window, the icons in the taskbar and tray, and everything else from the system.
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, safeStorage, shell, Tray } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { version } = require('../package.json');
const { createCore } = require('./core');
const legacy = require('./legacy');
const logger = require('./logger');
const { AUDIO, VIDEO } = require('./media');
const { DATA_DIR, PACKAGED } = require('./paths');
const { read, write } = require('./store');
const { EXE } = require('./updates');
const { findMediaSite } = require('./url');

const MAC = process.platform === 'darwin';
const UI = path.join(__dirname, '../ui');
const HOME = 'ripflow://app/';
const HIDDEN = '--hidden'; // Starts in the background
const CSP = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'";

let core;
let window = null;
let tray = null;
let quitting = false;
let lastClipboard = ''; // null while it's turned off
let ready = false; // Whether the page in the window has loaded
let nextLink = null; // Shown as soon as it has
let playing = {}; // What the window plays: id, title, artist, paused and liked

// --- Window ---
const send = (topic, data) => window?.webContents.send('event', topic, data);

const titleBar = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#f2f4f5' : '#14171a', height: 44 });

function openWindow() {
    if (window) {
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
        return;
    }
    const { bounds, maximized } = read('window.json', {});
    window = new BrowserWindow({
        width: 1180,
        height: 800,
        ...bounds,
        minWidth: 720,
        minHeight: 520,
        show: false,
        title: 'Ripflow',
        icon: MAC ? undefined : path.join(UI, 'icon.ico'),
        backgroundColor: core.settings.look.background ?? (nativeTheme.shouldUseDarkColors ? '#0f1113' : '#eceef0'),
        titleBarStyle: MAC ? 'hiddenInset' : 'hidden',
        ...(MAC ? { trafficLightPosition: { x: 18, y: 16 } } : { titleBarOverlay: titleBar() }),
        webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' },
    });
    if (maximized) window.maximize();
    window.once('ready-to-show', () => window?.show());
    window.loadURL(HOME);
    app.dock?.show();

    const { webContents } = window;
    webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('https://')) shell.openExternal(url);
        return { action: 'deny' };
    });
    webContents.on('will-navigate', (event) => event.preventDefault());

    window.on('close', (event) => {
        write('window.json', { bounds: window.getNormalBounds(), maximized: window.isMaximized() });
        // In the background, the music goes on.
        if (quitting || !core.settings.all.tray) return;
        event.preventDefault();
        send('control', 'hidden');
        if (!window.isFullScreen()) {
            window.hide();
            return;
        }
        window.once('leave-full-screen', () => window?.hide());
        window.setFullScreen(false);
    });
    window.on('session-end', () => { quitting = true; });
    window.on('closed', () => {
        window = null;
        playing = {};
        core.playing({});
        core.pauseSpotify();
        ready = false;
        updateTray();
        checkIdle();
    });
    window.on('focus', checkClipboard);
    window.on('focus', () => core.checkNetwork());
    updateTray();
}

function openLink(link) {
    openWindow();
    if (ready) send('link', link);
    else nextLink = link;
}

// Without a window, Ripflow ends once there is nothing left to download, unless it should stay in the tray.
function checkIdle() {
    if (!window && !quitting && !core.jobs.active && !core.converter.active && !core.settings.all.tray) app.quit();
}

// --- Tray, notifications and progress ---
function updateTray() {
    if (quitting || (window && !core.settings.all.tray)) {
        tray?.destroy();
        tray = null;
        return;
    }
    if (!tray) {
        // The Mac one is only a shape, and gets the color of the menu bar.
        const icon = nativeImage.createFromPath(path.join(UI, MAC ? 'trayTemplate.png' : 'icon.ico'));
        tray = new Tray(icon);
        if (!MAC) tray.on('click', openWindow);
    }
    const jobs = core.jobs.list();
    const left = jobs.filter((job) => ['queued', 'running'].includes(job.state)).length;
    const paused = jobs.some((job) => job.state === 'paused');
    const song = playing.title && [playing.title, playing.artist].filter(Boolean).join(' – ').slice(0, 60);
    tray.setToolTip([left ? `Ripflow, ${left} ${left === 1 ? 'download' : 'downloads'} left` : 'Ripflow', song].filter(Boolean).join('\n'));
    const control = (name) => () => send('control', name);
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Open Ripflow', click: openWindow },
        ...(song ? [
            { type: 'separator' },
            { label: song.replaceAll('&', '&&'), enabled: false },
            { label: playing.paused ? 'Play' : 'Pause', click: control('toggle') },
            { label: 'Next', click: control('next') },
            { label: 'Previous', click: control('previous') },
            { label: 'Favorite', type: 'checkbox', checked: Boolean(playing.liked), click: control('like') },
            { type: 'separator' },
        ] : []),
        { label: 'Open downloads folder', click: () => desktop.openFolder(core.settings.folder) },
        { type: 'separator' },
        { label: 'Pause downloads', enabled: left > 0, click: () => core.jobs.pauseAll() },
        { label: 'Resume downloads', enabled: paused, click: () => core.jobs.resumeAll() },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
    ]));
}

function notify(title, body, onClick = openWindow) {
    if (window?.isFocused() || !core.settings.all.notify || !Notification.isSupported()) return;
    const notification = new Notification({ title, body, silent: true });
    notification.on('click', onClick);
    notification.show();
}

// The part of a job that is done, from 0 to 1.
const partOf = ({ progress }) => (progress?.downloaded && progress.total ? progress.downloaded / progress.total : 0);

function showProgress() {
    const running = core.jobs.list().filter((job) => job.state === 'running');
    window?.setProgressBar(running.length ? running.reduce((sum, job) => sum + partOf(job), 0) / running.length : -1);
}

function followJobs() {
    let left = 0;
    core.jobs.on('progress', showProgress);
    core.jobs.on('change', () => {
        const next = core.jobs.list().filter((job) => ['queued', 'running'].includes(job.state)).length;
        if (next !== left) {
            left = next;
            if (MAC) app.dock?.setBadge(left ? String(left) : '');
            showProgress();
            updateTray();
        }
        // Not right away, because a finished download may be followed by another one.
        if (!left) setTimeout(checkIdle, 1000);
    });
    core.jobs.on('finished', ({ saved, failed }) => {
        const names = (titles) => (titles.length === 1 ? titles[0] : `${titles.length} downloads`);
        if (saved.length) notify('Download finished', `${names(saved)}${failed.length ? `, ${failed.length} failed` : ''}`);
        else notify('Download failed', names(failed));
    });
}

// --- Clipboard, only if it's turned on ---
let checking = false;
async function checkClipboard() {
    if (!core.settings.all.clipboard) {
        lastClipboard = null;
        return;
    }
    // A link that was copied before Ripflow started is shown once the window is there.
    if (checking || (window && !ready)) return;
    checking = true;
    // Another program may be using the clipboard right now, or it has no text.
    const copied = await Promise.resolve(clipboard.readText()).catch(() => null);
    checking = false;
    if (copied === null || !core.settings.all.clipboard) return;
    const text = copied.trim().slice(0, 20_000);
    // What was copied before this was turned on doesn't matter.
    const first = lastClipboard === null;
    if (text === lastClipboard) return;
    lastClipboard = text;
    const site = findMediaSite(text);
    if (first || !site) return;
    send('clipboard', { text, site });
    notify(`${site} link copied`, 'Click to open it in Ripflow.', () => openLink(text));
}

// --- What the core needs from the system ---
const desktop = {
    async openFolder(folder, file) {
        if (file && fs.existsSync(file)) {
            shell.showItemInFolder(file);
            return;
        }
        fs.mkdirSync(folder, { recursive: true });
        await shell.openPath(folder);
    },
    trash: (file) => shell.trashItem(file),
    spotify: {
        open: (url) => shell.openExternal(url),
        focus: openWindow,
        // On a Mac, this would ask for a password after every update, because Ripflow isn't signed.
        ...(MAC ? {} : {
            protect: (text) => safeStorage.encryptString(text).toString('base64'),
            unprotect: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
        }),
    },
    quit() {
        // The new version must not take this one for a running Ripflow.
        app.releaseSingleInstanceLock();
        app.quit();
    },
};

// --- Requests from the window ---
async function serve(request) {
    const url = new URL(request.url);
    try {
        const file = path.join(UI, url.pathname === '/' ? 'index.html' : url.pathname);
        if (path.relative(UI, file).startsWith('..')) return new Response(null, { status: 404 });
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
            const res = await net.fetch(pathToFileURL(file).href);
            return new Response(res.body, { headers: { 'Content-Type': res.headers.get('content-type'), 'Content-Security-Policy': CSP } });
        }
        return await core.serve(url, request.headers.get('range'));
    } catch {
        // Missing files and covers that can't be loaded end up here.
        return new Response(null, { status: 404 });
    }
}

const windowApi = {
    ready() {
        ready = true;
        const link = nextLink;
        nextLink = null;
        return { link };
    },
    playing(now) {
        playing = now;
        window?.setTitle(now.title ? `${now.title} – Ripflow` : 'Ripflow');
        core.playing(now);
        if (tray) updateTray();
    },
    async chooseFolder({ start = core.settings.folder } = {}) {
        const { filePaths } = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'], defaultPath: start ?? undefined });
        return { folder: filePaths[0] ?? null };
    },
    async chooseFiles() {
        const { filePaths } = await dialog.showOpenDialog(window, {
            properties: ['openFile', 'multiSelections'], filters: [{ name: 'Songs and videos', extensions: [...AUDIO, ...VIDEO].map((name) => name.slice(1)) }],
        });
        return { paths: filePaths };
    },
};

async function handle(event, name, body) {
    if (!event.senderFrame?.url.startsWith(HOME)) return { error: 'Forbidden' };
    try {
        if (Object.hasOwn(windowApi, name)) return { result: await windowApi[name](body ?? {}) ?? {} };
        const result = await core.call(name, body);
        if (['settings', 'saveTheme', 'removeTheme'].includes(name)) applySettings();
        return { result };
    } catch (error) {
        return { error: error.message };
    }
}

function applySettings() {
    nativeTheme.themeSource = core.settings.look.base;
    updateTray();
    checkClipboard();
    applyAutostart();
}

// Only for the built app on Windows. The .exe may have been moved, so this is done at every start.
let autostart = false;
function applyAutostart() {
    const { autostart: wanted } = core.settings.all;
    if (!PACKAGED || process.platform !== 'win32' || wanted === autostart) return;
    autostart = wanted;
    app.setLoginItemSettings({ name: 'Ripflow', openAtLogin: wanted, path: EXE, args: [HIDDEN] });
}

// --- Start ---
function start() {
    // Keeps what Chromium stores in one place with everything else.
    fs.mkdirSync(DATA_DIR, { recursive: true });
    app.setPath('userData', path.join(DATA_DIR, 'window'));
    if (!app.requestSingleInstanceLock()) {
        app.exit();
        return;
    }
    app.on('second-instance', (_, args) => { if (!args.includes(HIDDEN)) openWindow(); });
    app.on('activate', openWindow);
    app.on('window-all-closed', () => {}); // See checkIdle
    app.on('before-quit', () => {
        quitting = true;
        core?.close();
        tray?.destroy();
    });
    if (!MAC) app.setAppUserModelId(process.execPath);

    protocol.registerSchemesAsPrivileged([{ scheme: 'ripflow', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
    app.whenReady().then(() => {
        core = createCore({ send, desktop });
        protocol.handle('ripflow', serve);
        ipcMain.handle('call', handle);
        // Macs need a menu for the usual shortcuts, like copying, closing the window and quitting.
        Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
        nativeTheme.on('updated', () => { if (!MAC) window?.setTitleBarOverlay(titleBar()); });
        // In the background there is nobody to show it to.
        if (process.argv.includes(HIDDEN)) lastClipboard = null;
        followJobs();
        core.converter.on('change', () => { if (!core.converter.active) setTimeout(checkIdle, 1000); });
        nativeTheme.themeSource = core.settings.look.base;
        core.start();
        if (!process.argv.includes(HIDDEN) || !core.settings.all.tray) openWindow();
        applySettings();
        setInterval(checkClipboard, 1000);
        legacy.closeOldWindow();
    });
}

// The build and the updater use this to make sure that a new version works.
if (process.argv.includes('--check')) {
    console.log(`ripflow ${version} ok`);
    app.exit();
} else {
    process.on('uncaughtException', (error) => logger.error(error.stack));
    start();
}
