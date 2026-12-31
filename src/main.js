const { version } = require('../package.json');
const { loadAssets } = require('./assets');
const { openWindow } = require('./desktop');
const instance = require('./instance');
const logger = require('./logger');
const { startServer } = require('./server');

async function main() {
    process.title = 'Ripflow';

    // The build script uses this to make sure that a new .exe works.
    if (process.argv.includes('--check')) {
        loadAssets();
        console.log(`ripflow ${version} ok`);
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
