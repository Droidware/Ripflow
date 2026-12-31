const { version } = require('../package.json');
const { loadAssets } = require('./assets');
const { openWindow } = require('./desktop');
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

    const server = await startServer({ onIdle: () => process.exit() });
    process.on('SIGINT', () => {
        server.stop();
        setTimeout(() => process.exit(), 500);
    });

    logger.info(`Running at ${server.url}`);
    logger.info('Close the window to quit.');
    // Lets the tests use a browser of their own.
    if (!process.env.RIPFLOW_NO_WINDOW) openWindow(server.url);
}

main().catch((error) => {
    logger.error(error.message);
    process.exitCode = 1;
});
