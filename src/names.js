// Turns the file name templates from the settings into file names, and puts files there.
const fs = require('node:fs');
const path = require('node:path');

const { move } = require('./disk');

const DEFAULT_NAMES = { audio: '{artist} - {title} [{id}]', video: '{title} [{id}] {resolution}' };
const EPISODE_NAME = '{album}/{title}'; // Podcasts get a folder each
const FIELDS = {
    audio: ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre', 'id'],
    video: ['title', 'artist', 'id', 'resolution'],
};
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i;

// File systems limit names to 255 bytes or characters. This never cuts a character in half.
function clip(text, bytes) {
    let size = 0;
    let result = '';
    for (const char of text) {
        size += Buffer.byteLength(char);
        if (size > bytes) break;
        result += char;
    }
    return result;
}

const clean = (text) => text.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim();

// Throws if a template is not valid.
function checkTemplate(kind, template) {
    const fields = [...template.matchAll(/\{([^{}]*)\}/g)].map(([, name]) => name);
    const unknown = fields.find((name) => !FIELDS[kind].includes(name));
    if (unknown !== undefined) throw new Error(`{${unknown}} can not be used in a file name`);
    if (!fields.includes('title') && !fields.includes('id')) throw new Error('A file name needs {title} or {id}');
    if (/[<>:"|?*\x00-\x1f]/.test(template) || template.length > 200) throw new Error('That file name is not possible');
}

// Returns a relative path without the extension. Slashes in the template make folders.
function renderName(template, values) {
    const parts = template.split(/[/\\]/).map((part) => {
        let empty = false;
        let name = part.replace(/\{(\w+)\}/g, (_, field) => {
            // "3/12" is a usual track number. Two digits keep the files in order.
            const value = field === 'track' ? String(values.track ?? '').split('/')[0].trim().padStart(2, '0').replace(/^00$/, '')
                : String(values[field] ?? '');
            const text = clip(clean(value), 150);
            empty ||= !text;
            return text;
        });
        // Without an artist, "{artist} - {title}" should not start with a dash.
        if (empty) name = name.replace(/\(\s*\)|\[\s*\]/g, '').replace(/^[\s\-–_.,]+|[\s\-–_,]+$/g, '').replace(/([-–_,])(\s*[-–_,])+/g, '$1');
        // Windows doesn't allow dots at the end. This also takes care of "..".
        return clip(clean(name), 220).replace(/[. ]+$/, '').replace(RESERVED, '$1_');
    }).filter(Boolean);
    return parts.length ? parts.join(path.sep) : clean(String(values.id));
}

const placing = new Set(); // Names that are about to be used. Copying to another drive takes a while.

// Moves a finished download to its final name. A file that is already there is only replaced
// if isSame says that it's the same download, or else the new one gets a number.
async function placeFile(file, folder, name, isSame) {
    const ext = path.extname(file);
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    for (let i = 1; ; i += 1) {
        const target = path.join(folder, `${name}${i > 1 ? ` (${i})` : ''}${ext}`);
        if (placing.has(target) || (fs.existsSync(target) && !isSame(target))) continue;
        placing.add(target);
        try {
            await move(file, target);
            return target;
        } catch (error) {
            // A file that is being played can't be replaced.
            if (!fs.existsSync(target) || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
        } finally {
            placing.delete(target);
        }
    }
}

// "1.05-2.30" for a part of a video. Colons are not possible in file names.
function formatSection({ start, end }) {
    const format = (seconds) => {
        const total = Math.round(seconds);
        const parts = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
        if (!parts[0]) parts.shift();
        return parts.map((part, i) => (i ? String(part).padStart(2, '0') : part)).join('.');
    };
    return `${format(start)}-${format(end)}`;
}

module.exports = { formatSection, DEFAULT_NAMES, EPISODE_NAME, checkTemplate, renderName, placeFile };
