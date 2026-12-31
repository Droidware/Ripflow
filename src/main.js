const { spawn } = require('node:child_process');

const { version } = require('../package.json');
const { loadAssets } = require('./assets');
const { openWindow } = require('./desktop');
const instance = require('./instance');
const logger = require('./logger');
const { MAC_APP } = require('./paths');
const { startServer } = require('./server');

async function main() {
    process.title = 'Ripflow';

    // The build script uses this to make sure that a new .exe works.
    if (process.argv.includes('--check')) {
        loadAssets();
        console.log(`ripflow ${version} ok`);
        return;
    }

    // As long as a Mac app runs, opening it again does nothing. So it only starts the actual
    // Ripflow and ends, and opening it again can bring back the window.
    if (MAC_APP && !process.env.RIPFLOW_STARTED) {
        spawn(process.execPath, [], { detached: true, stdio: 'ignore', env: { ...process.env, RIPFLOW_STARTED: '1' } }).unref();
        return;
    }

    // Set after an update: the window is still open, and waits at this port.
    const port = Number(process.env.RIPFLOW_PORT) || 0;
    delete process.env.RIPFLOW_PORT;
    if (!port && await instance.wakeRunning()) {
        logger.info('Ripflow is already running.');
        return;
    }

    // Lets the tests use a browser of their own.
    const window = !process.env.RIPFLOW_NO_WINDOW;
    const start = (at) => startServer({ onQuit: () => process.exit(), port: at, window });
    let continued = Boolean(port);
    const server = await start(port).catch((error) => {
        if (!port) throw error;
        continued = false;
        return start(0);
    });
    instance.register(server.port);
    process.on('SIGINT', server.quit);

    logger.info(`Running at ${server.url}`);
    logger.info('Close the window to quit.');
    if (window && !continued) openWindow(server.url);
}

main().catch((error) => {
    logger.error(error.message);
    process.exitCode = 1;
});
