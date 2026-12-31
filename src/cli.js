// The terminal version: saves both the video and the tagged song of every link.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const { version } = require('../package.json');
const { fetchCover, saveCover, writeTags } = require('./covers');
const logger = require('./logger');
const { guessTags, findSongs } = require('./metadata');
const { placeFile, renderName } = require('./names');
const { Settings } = require('./store');
const tools = require('./tools');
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

// Shows how far a download is, always in the same line.
function showProgress({ name, stage, downloaded, total }) {
    const percent = downloaded && total ? ` ${Math.floor((downloaded / total) * 100)}%` : '';
    if (process.stdout.isTTY) process.stdout.write(`\r\x1b[K  ${name ?? stage}${percent}`);
}
const endProgress = () => process.stdout.isTTY && process.stdout.write('\r\x1b[K');

async function download(id, options) {
    const { ok, error, ...result } = await ytdlp.startDownload(id, options, showProgress).done.finally(endProgress);
    if (!ok) throw new Error(error);
    return result;
}

async function save(id) {
    const { folder, audioFormat, lookup, audioName, videoName } = settings.all;
    const place = ({ file, resolution }, kind, template, tags) => placeFile(
        file, path.join(folder, kind), renderName(template, { ...tags, id, resolution }), (existing) => existing.includes(`[${id}]`),
    );
    const info = await ytdlp.getInfo(id);
    if (info.live) throw new Error('This is a live stream. You can download it once it has ended.');

    logger.info(`Video: ${info.title}`);
    place(await download(id, { kind: 'video', folder }), 'video', videoName, { title: info.title, artist: info.channel });

    const guess = guessTags(info);
    const [match] = lookup ? await findSongs(guess, info.duration) : [];
    const tags = match?.confident ? match : guess;
    logger.info(`Song: ${[tags.artist, tags.title, tags.album].filter(Boolean).join(' / ')}`);

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ripflow-'));
    try {
        const result = await download(id, { kind: 'audio', folder, audioFormat });
        const cover = path.join(temp, 'cover.jpg');
        const hasCover = await fetchCover(tags.cover ?? `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`)
            .then((image) => saveCover(image, cover, { square: true }))
            .then(() => true, () => false);
        await writeTags(result.file, tags, hasCover ? cover : null);
        place(result, 'audio', audioName, tags);
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
        ytdlp.cleanUp(id, { kind: 'audio', audioFormat, folder });
    }
    logger.info(`Saved to ${folder}`);
}

async function main() {
    process.title = 'Ripflow';
    console.log(`\n\x1b[1;38;5;208m  ~ ripflow\x1b[0m \x1b[2m${version}, by Androidy\x1b[0m\n`);

    if (!ytdlp.isInstalled()) logger.info('First run, downloading what is missing...');
    await tools.install(showProgress);
    await ytdlp.install(showProgress);
    endProgress();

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
