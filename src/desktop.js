const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function launch(command, args, options) {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', ...options });
    child.on('error', () => {});
    child.unref();
}

// Browsers that can show a page in a window of its own, without tabs and an address bar.
const MAC_BROWSERS = ['Google Chrome', 'Microsoft Edge', 'Brave Browser'];

// Opens the UI in a window of its own using Edge or Chrome, or else in the default browser.
function openWindow(url) {
    if (process.platform === 'win32') {
        const { ProgramFiles, 'ProgramFiles(x86)': ProgramFilesX86, LOCALAPPDATA } = process.env;
        const browser = [ProgramFilesX86, ProgramFiles, LOCALAPPDATA].filter(Boolean).flatMap((dir) => [
            path.join(dir, 'Microsoft/Edge/Application/msedge.exe'),
            path.join(dir, 'Google/Chrome/Application/chrome.exe'),
        ]).find((file) => fs.existsSync(file));
        if (browser) launch(browser, [`--app=${url}`, '--window-size=1120,820']);
        else launch('explorer.exe', [url]);
    } else if (process.platform === 'darwin') {
        const browser = ['/Applications', path.join(os.homedir(), 'Applications')]
            .flatMap((dir) => MAC_BROWSERS.map((name) => path.join(dir, `${name}.app`)))
            .find((app) => fs.existsSync(app));
        launch('open', browser ? ['-na', browser, '--args', `--app=${url}`, '--window-size=1120,820'] : [url]);
    } else {
        launch('xdg-open', [url]);
    }
}

// Opens the downloads folder, with the file selected if there is one.
function openFolder(folder, file) {
    const exists = file && fs.existsSync(file);
    if (!exists) fs.mkdirSync(folder, { recursive: true });
    if (process.platform === 'win32') {
        if (exists) launch('explorer.exe', [`/select,"${file}"`], { windowsVerbatimArguments: true });
        else launch('explorer.exe', [folder]);
    } else if (process.platform === 'darwin') {
        launch('open', exists ? ['-R', file] : [folder]);
    } else {
        launch('xdg-open', [exists ? path.dirname(file) : folder]);
    }
}

module.exports = { openWindow, openFolder };
