// The terminal version: saves both the video and the tagged song of every link.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const { version } = require('../package.json');
const { fetchCover, saveCover, writeTags } = require('./covers');
const logger = require('./logger');
const { guessTags, findSongs } = require('./metadata');
const { Settings } = require('./store');
const { getVideoId } = require('./url');
const ytdlp = require('./ytdlp');

const settings = new Settings();

// Resolves to null when the input is closed (Ctrl+C or Ctrl+D). The interface is closed
// after every question so that Ctrl+C also stops a running download.
function ask(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        rl.on('close', () => resolve(null));
        rl.question(question, (answer) => {
            resolve(answer);
            rl.close();
        });
    });
}

async function save(id) {
    const { folder, audioFormat, lookup } = settings.all;
    const info = await ytdlp.getInfo(id);
    if (info.live) throw new Error('This is a live stream. You can download it once it has ended.');

    logger.info(`Video: ${info.title}`);
    if (!await ytdlp.download(id, { kind: 'video', folder })) throw new Error('The video could not be downloaded');

    const guess = guessTags(info);
    const [match] = lookup ? await findSongs(guess, info.duration) : [];
    const tags = match?.confident ? match : guess;
    logger.info(`Song: ${[tags.artist, tags.title, tags.album].filter(Boolean).join(' / ')}`);

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ripflow-'));
    try {
        const { ok, file, error } = await ytdlp.startDownload(id, {
            kind: 'audio', folder, audioFormat, name: [tags.artist, tags.title].filter(Boolean).join(' - '),
        }, () => {}).done;
        if (!ok) throw new Error(error);
        const cover = path.join(temp, 'cover.jpg');
        const hasCover = await fetchCover(tags.cover ?? `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`)
            .then((image) => saveCover(image, cover, { square: true }))
            .then(() => true, () => false);
        await writeTags(file, tags, hasCover ? cover : null);
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
    logger.info(`Saved to ${folder}`);
}

async function main() {
    process.title = 'Ripflow';
    console.log(`\n\x1b[1;38;5;208m  ~ ripflow\x1b[0m \x1b[2m${version}, by Androidy\x1b[0m\n`);

    if (!ytdlp.hasFfmpeg()) {
        throw new Error('ffmpeg was not found. Install it (on Windows: winget install Gyan.FFmpeg), then open a new terminal');
    }
    if (!ytdlp.isInstalled()) logger.info('First run, downloading yt-dlp...');
    await ytdlp.install();

    for (;;) {
        const url = await ask('Link: ');
        if (url === null) return;

        const id = getVideoId(url);
        if (!id) {
            logger.error('That is not a YouTube video link');
            continue;
        }
        try {
            await save(id).catch(async (error) => {
                // YouTube changes often, and an outdated yt-dlp is the usual reason for a failure.
                logger.warning(`${error.message}. Checking for a yt-dlp update...`);
                if (!await ytdlp.update()) throw error;
                await save(id);
            });
        } catch (error) {
            logger.error(error.message);
        }
    }
}

main().catch((error) => {
    logger.error(error.message);
    process.exitCode = 1;
});
