const fs = require('node:fs');
const path = require('node:path');
const { isSea, getAsset } = require('node:sea');

const FILES = ['index.html', 'style.css', 'app.js', 'icon.svg', 'onest.woff2'];

// The built .exe has no ui folder, the build script embeds the files instead.
function loadAssets() {
    const read = (name) => (isSea()
        ? Buffer.from(getAsset(name))
        : fs.readFileSync(path.join(__dirname, '../ui', name)));
    return Object.fromEntries(FILES.map((name) => [name, read(name)]));
}

module.exports = { FILES, loadAssets };
