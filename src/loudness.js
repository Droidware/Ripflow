// Measures how loud a song is, so that all of them can be played equally loud.
const { run } = require('./run');
const { ffmpegPath } = require('./tools');

const PART = 600; // Seconds. That's enough to know how loud a long podcast is.

// Resolves to the loudness in LUFS and the highest peak in dB.
async function measure(file) {
    const report = await run(ffmpegPath(), [
        '-hide_banner', '-nostats', '-t', String(PART), '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=sample:framelog=verbose', '-f', 'null', '-',
    ], null, { errors: true });
    const last = (pattern) => Number([...report.matchAll(pattern)].at(-1)?.[1]);
    const loudness = { lufs: last(/\bI:\s+(-?[\d.]+) LUFS/g), peak: last(/\bPeak:\s+(-?[\d.]+) dBFS/g) };
    // Silence has no peak.
    if (!Number.isFinite(loudness.lufs)) throw new Error('The loudness of this file is not known');
    return { lufs: loudness.lufs, peak: Number.isFinite(loudness.peak) ? loudness.peak : 0 };
}

module.exports = { measure };
