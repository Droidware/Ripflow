// Looks into sound and video files, and knows how to turn them into other formats.
const path = require('node:path');

const { run } = require('./run');
const { ffmpegPath, ffprobePath } = require('./tools');

const AUDIO = ['.mp3', '.m4a', '.flac', '.ogg', '.oga', '.opus', '.wav', '.aac', '.wma', '.aiff', '.aif'];
const VIDEO = ['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.avi'];

const extensionOf = (file) => path.extname(file).toLowerCase();
const isMedia = (file) => AUDIO.includes(extensionOf(file)) || VIDEO.includes(extensionOf(file));

// The names of tags differ between formats.
const TAGS = {
    title: ['title'], artist: ['artist'], album: ['album'], albumArtist: ['album_artist', 'albumartist', 'album artist'],
    year: ['date', 'year', 'originaldate'], track: ['track', 'tracknumber'], genre: ['genre'],
};

// Resolves to what is in a file: its kind, tags, length and pictures.
async function probe(file) {
    const { format = {}, streams = [] } = JSON.parse(await run(ffprobePath(), ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]));
    const sound = streams.find((stream) => stream.codec_type === 'audio');
    const pictures = streams.filter((stream) => stream.codec_type === 'video');
    const isCover = (stream) => stream.disposition?.attached_pic || (AUDIO.includes(extensionOf(file)) && ['mjpeg', 'png'].includes(stream.codec_name));
    const movie = pictures.find((stream) => !isCover(stream));
    if (!sound && !movie) throw new Error('There is no sound or video in this file');

    const found = {};
    for (const source of [sound?.tags, format.tags]) for (const [name, value] of Object.entries(source ?? {})) found[name.toLowerCase()] = value;
    const tags = Object.fromEntries(Object.entries(TAGS).map(([key, names]) => [key, String(names.map((name) => found[name]).find(Boolean) ?? '').trim()]));
    tags.year = tags.year.match(/\d{4}/)?.[0] ?? '';
    return {
        kind: movie ? 'video' : 'audio',
        tags,
        duration: Number(format.duration) || null,
        resolution: movie ? `${movie.width}x${movie.height}` : '',
        codec: movie?.codec_name ?? null,
        pixels: movie?.pix_fmt ?? null,
        movie: movie?.index ?? null,
        cover: pictures.find(isCover)?.index ?? null,
        channels: sound?.channels ?? 2,
        bits: Number(sound?.bits_per_raw_sample) || 16,
        lossless: ['flac', 'alac'].includes(sound?.codec_name) || Boolean(sound?.codec_name?.startsWith('pcm_')),
        // Subtitles that are text. The others are pictures, which MP4 can't have.
        subtitles: streams.filter((stream) => stream.codec_type === 'subtitle' && ['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'].includes(stream.codec_name)).map((stream) => stream.index),
    };
}

// Reads the cover of a song, or a picture from a video. Resolves to null if there is none.
async function readPicture(file, { cover, movie, duration }) {
    const stream = cover ?? movie;
    if (stream === null) return null;
    const at = cover === null && duration ? ['-ss', String(Math.min(60, duration / 8))] : [];
    const image = await run(ffmpegPath(), ['-v', 'error', ...at, '-i', file, '-map', `0:${stream}`, '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', 'pipe:1'], null, { binary: true });
    return image.length ? image : null;
}

// --- Converting ---
const lossy = (codec) => ({ quality }) => ['-c:a', codec, '-b:a', `${quality}k`];
const FORMATS = {
    mp3: { kind: 'audio', sound: lossy('libmp3lame') },
    m4a: { kind: 'audio', sound: lossy('aac') },
    // These two have a limit for each channel.
    opus: { kind: 'audio', sound: ({ quality }, { channels }) => ['-c:a', 'libopus', '-b:a', `${Math.min(quality, channels * 192)}k`, ...(channels > 2 ? ['-ac', '2'] : [])] },
    ogg: { kind: 'audio', sound: ({ quality }) => ['-c:a', 'libvorbis', '-q:a', String({ 96: 2, 128: 4, 160: 5, 192: 6, 256: 8, 320: 9 }[quality])] },
    // More than 16 bits only make sense if the original has them.
    flac: { kind: 'audio', sound: (_, info) => ['-c:a', 'flac', ...(info.lossless && info.bits > 16 ? [] : ['-sample_fmt', 's16'])] },
    wav: { kind: 'audio', sound: (_, info) => ['-c:a', info.lossless && info.bits > 16 ? 'pcm_s24le' : 'pcm_s16le'] },
    mp4: { kind: 'video' },
    mkv: { kind: 'video' },
};
const QUALITIES = [96, 128, 160, 192, 256, 320];

function checkConversion({ format, quality = 256, height = null }) {
    if (!Object.hasOwn(FORMATS, format) || !QUALITIES.includes(quality) || !(height === null || [2160, 1440, 1080, 720, 480, 360].includes(height))) throw new Error('That format is not possible');
    return { format, quality, height: FORMATS[format].kind === 'video' ? height : null };
}

// The arguments for ffmpeg. The tags and the cover of songs are added afterwards.
function convertArgs(file, target, info, options) {
    const { format, height } = options;
    const start = ['-hide_banner', '-v', 'error', '-nostats', '-progress', 'pipe:1', '-y', '-i', file];
    if (FORMATS[format].kind === 'audio') return [...start, '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1', ...FORMATS[format].sound(options, info), target];
    if (info.movie === null) throw new Error('A song can not become a video');

    const smaller = height && Math.min(...info.resolution.split('x').map(Number)) > height;
    // What already fits is copied, which is fast and loses nothing.
    const fits = !smaller && (format === 'mkv' || (info.codec === 'h264' && info.pixels === 'yuv420p'));
    const scale = `scale='if(gt(iw,ih),-2,${height})':'if(gt(iw,ih),${height},-2)'`;
    return [
        ...start,
        '-map', `0:${info.movie}`, '-map', '0:a?', ...info.subtitles.flatMap((index) => ['-map', `0:${index}`]),
        ...(fits ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-vf', smaller ? scale : "scale='trunc(iw/2)*2':'trunc(ih/2)*2'"]),
        ...(format === 'mkv' ? ['-c:a', 'copy', '-c:s', 'srt'] : ['-c:a', 'aac', '-b:a', '256k', '-c:s', 'mov_text', '-movflags', '+faststart']),
        target,
    ];
}

module.exports = { AUDIO, VIDEO, FORMATS, extensionOf, isMedia, probe, readPicture, checkConversion, convertArgs };
