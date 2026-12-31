const path = require('node:path');
const { isSea } = require('node:sea');

// Everything Ripflow stores lives next to the .exe, or in the project folder during development.
const BASE = isSea() ? path.dirname(process.execPath) : path.join(__dirname, '..');

module.exports = {
    BASE,
    BIN_DIR: path.join(BASE, 'bin'),
    DATA_DIR: process.env.RIPFLOW_DATA ?? path.join(BASE, 'data'),
};
