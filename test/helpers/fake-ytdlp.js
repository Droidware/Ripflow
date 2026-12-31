// Stands in for yt-dlp. The video ID decides what happens.
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const url = args.at(-1);
const valueOf = (name) => args[args.indexOf(name) + 1];

if (url.includes('broken')) {
    console.error('WARNING: something harmless');
    console.error('ERROR: [youtube] broken_____: Video unavailable');
    process.exit(1);
}
if (args.includes('--flat-playlist')) {
    console.log(JSON.stringify({
        title: 'My list',
        entries: [
            { id: 'aaaaaaaaaaa', title: 'One', channel: 'Someone', duration: 10 },
            { id: 'bbbbbbbbbbb', title: '[Private video]', channel: null },
            { id: 'ccccccccccc', title: 'Two', uploader: 'Someone else' },
        ],
    }));
    process.exit();
}
if (args.includes('--dump-json')) {
    console.log(JSON.stringify({
        title: 'A video', channel: 'Someone', duration: 12, live_status: 'not_live',
        formats: [
            { vcodec: 'none' },
            { vcodec: 'avc1', width: 1920, height: 1080 },
            { vcodec: 'vp9', width: 1920, height: 1080 },
            { vcodec: 'avc1', width: 640, height: 360 },
        ],
    }));
    process.exit();
}

const file = valueOf('--output').replace('%(ext)s', args.includes('--extract-audio') ? valueOf('--audio-format') : 'mp4').replace(/%%/g, '%');
fs.mkdirSync(path.dirname(file), { recursive: true });
if (url.includes('endless')) {
    fs.writeFileSync(`${file}.part`, 'half');
    console.log('@P avc1|1|100|NA|NA');
    setInterval(() => {}, 1000);
} else {
    console.log('@P avc1|50|100|25.5|2');
    console.log('@P none|10|NA|NA|NA');
    console.error('@M');
    fs.writeFileSync(file, 'finished');
    console.log(`@F 1920x1080|${file}`);
}
