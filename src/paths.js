const os = require('node:os');
const path = require('node:path');
const { isSea } = require('node:sea');

// Everything Ripflow stores lives next to the .exe, or in the project folder during development.
// Mac apps can't have files next to them, those go where Mac apps usually keep them.
const MAC_APP = isSea() && process.platform === 'darwin';
const BASE = MAC_APP ? path.join(os.homedir(), 'Library/Application Support/Ripflow')
    : isSea() ? path.dirname(process.execPath)
    : path.join(__dirname, '..');

module.exports = {
    MAC_APP,
    BASE,
    DOWNLOADS: MAC_APP ? path.join(os.homedir(), 'Downloads/Ripflow') : 'Downloads',
    BIN_DIR: path.join(BASE, 'bin'),
    DATA_DIR: process.env.RIPFLOW_DATA ?? path.join(BASE, 'data'),
};
