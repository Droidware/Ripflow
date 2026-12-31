// Gives each test file a data folder of its own. Has to be loaded before anything from src.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after } = require('node:test');

const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ripflow-test-'));
process.env.RIPFLOW_DATA = path.join(TEMP, 'data');
after(() => fs.rmSync(TEMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

// Waits until check returns something, and returns it.
async function until(check, timeout = 5000) {
    const end = Date.now() + timeout;
    for (;;) {
        const result = check();
        if (result) return result;
        if (Date.now() > end) throw new Error(`Waited too long for: ${check}`);
        await new Promise((resolve) => { setTimeout(resolve, 5); });
    }
}

module.exports = { TEMP, until };
