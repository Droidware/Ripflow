const { TEMP } = require('./helpers/setup');
const assert = require('node:assert');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { after, before, test } = require('node:test');

const { downloadFile } = require('../src/fetch');
const { findChecksum, isRecent } = require('../src/tools');
const { isNewer } = require('../src/updates');

const HASH = createHash('sha256').update('content').digest('hex');
const server = http.createServer((req, res) => {
    if (req.url === '/missing') res.writeHead(404).end();
    else if (req.url === '/cut') {
        res.writeHead(200, { 'Content-Length': 100 });
        res.write('content', () => res.destroy());
    } else res.end('content');
});
let url;
before(() => new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
        url = `http://127.0.0.1:${server.address().port}`;
        resolve();
    });
}));
after(() => server.close());

test('downloads a file with the right checksum', async () => {
    const file = path.join(TEMP, 'good');
    const steps = [];
    await downloadFile(url, file, { checksum: HASH, onProgress: (step) => steps.push(step) });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'content');
    assert.strictEqual(steps.at(-1).downloaded, 7);
});

test('leaves nothing behind if a download is wrong, missing or cut off', async () => {
    const file = path.join(TEMP, 'bad');
    await assert.rejects(downloadFile(url, file, { checksum: '0'.repeat(64) }), /checksum/);
    await assert.rejects(downloadFile(url, file, { checksum: null }), /checksum/);
    await assert.rejects(downloadFile(`${url}/missing`, file, { checksum: HASH }), /404/);
    await assert.rejects(downloadFile(`${url}/cut`, file, { checksum: HASH }));
    assert.deepStrictEqual(fs.readdirSync(TEMP).filter((name) => name.startsWith('bad')), []);
});

test('finds checksums in both formats', () => {
    const list = `${'a'.repeat(64)}  other.zip\n${HASH}  file.zip\n`;
    assert.strictEqual(findChecksum(list, 'file.zip'), HASH);
    assert.strictEqual(findChecksum(list, 'nope.zip'), null);
    assert.strictEqual(findChecksum(`\r\nAlgorithm : SHA256\r\nHash      : ${HASH.toUpperCase()}\r\nPath      : C:\\a\\file.zip\r\n`, 'file.zip'), HASH);
});

test('knows which runtimes are recent enough', () => {
    assert.deepStrictEqual([isRecent('node', 'v24.1.0'), isRecent('node', 'v20.0.0'), isRecent('node', null)], [true, false, false]);
    assert.deepStrictEqual([isRecent('deno', 'deno 2.9.10 (stable)'), isRecent('deno', 'deno 2.2.0'), isRecent('deno', 'deno 3.0.0')], [true, false, true]);
});

test('only updates to newer versions', () => {
    assert.ok(isNewer('v3.1.0', '3.0.9'));
    assert.ok(isNewer('v3.10.0', '3.9.0'));
    assert.ok(isNewer('v4.0.0', '3.9.9'));
    for (const tag of ['v3.0.0', 'v2.9.9', 'v3.1.0-beta', 'latest']) assert.ok(!isNewer(tag, '3.0.0'), tag);
});
