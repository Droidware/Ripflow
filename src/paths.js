const os = require('node:os');
const path = require('node:path');

// Whether this is the built app, and not the code run with Node.js or Electron.
const PACKAGED = Boolean(process.versions.electron) && !process.defaultApp;
const MAC = process.platform === 'darwin';

// Everything Ripflow stores lives next to the .exe, or in the project folder during development.
// The .exe unpacks the app into app/<version>, so its own folder is two levels up from there.
// Mac apps can't have files next to them, those go where Mac apps usually keep them.
const BASE = !PACKAGED ? path.join(__dirname, '..')
    : MAC ? path.join(os.homedir(), 'Library/Application Support/Ripflow')
    : path.resolve(process.execPath, '../../..');

module.exports = {
    PACKAGED,
    BASE,
    DOWNLOADS: PACKAGED && MAC ? path.join(os.homedir(), 'Downloads/Ripflow') : 'Downloads',
    BIN_DIR: path.join(BASE, 'bin'),
    DATA_DIR: process.env.RIPFLOW_DATA ?? path.join(BASE, 'data'),
};
