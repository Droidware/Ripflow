// Before version 4, Ripflow was a page in a browser. After an update from there, that page is
// still open and waits at its old address. This tells it to close.
const http = require('node:http');

const TIME = 30_000;

function closeOldWindow() {
    const port = Number(process.env.RIPFLOW_PORT);
    delete process.env.RIPFLOW_PORT;
    delete process.env.RIPFLOW_STARTED;
    if (!port) return;
    const server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('event: quit\ndata: null\n\n');
    });
    server.on('error', () => {});
    server.listen(port, '127.0.0.1');
    setTimeout(() => {
        server.close();
        server.closeAllConnections();
    }, TIME).unref();
}

module.exports = { closeOldWindow };
