// Makes sure that Ripflow only runs once, because two of them would overwrite each other's library.
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { DATA_DIR } = require('./paths');

const FILE = path.join(DATA_DIR, 'instance.json');
const token = randomUUID();

const read = () => {
    try {
        return JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {
        return null;
    }
};

// Asks a running Ripflow to show its window. Resolves to false if there is none.
async function wakeRunning() {
    const other = read();
    if (!other) return false;
    try {
        const res = await fetch(`http://127.0.0.1:${Number(other.port)}/wake`, {
            method: 'POST', headers: { 'X-Ripflow-Token': other.token }, signal: AbortSignal.timeout(3000),
        });
        return res.ok && await res.text() === 'ripflow';
    } catch {
        return false;
    }
}

function register(port) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ port, token }));
    process.on('exit', () => {
        if (read()?.token === token) fs.rmSync(FILE, { force: true });
    });
}

module.exports = { token, wakeRunning, register };
