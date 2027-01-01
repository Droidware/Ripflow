// Turns files into other formats, one after the other. The originals are never touched.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const covers = require('./covers');
const { DATA_DIR } = require('./paths');
const disk = require('./disk');
const media = require('./media');
const { placeFile } = require('./names');
const { ffmpegPath } = require('./tools');

const WORK = path.join(DATA_DIR, 'converting');

// Emits 'change' when the list changes, 'progress' in between, and 'saved' with
// { file, info, tags, picture } once a file is done.
class Converter extends EventEmitter {
    #jobs = [];
    #child = null;
    #busy = false;

    list() {
        return this.#jobs.map(({ tags, picture, ...job }) => job);
    }

    get active() {
        return this.#jobs.some((job) => ['waiting', 'running'].includes(job.state));
    }

    // sources: { file, title, tags, picture, itemId }. Without tags, those in the file are used.
    // folder: where the results go, or null for next to the originals.
    add(sources, options, folder = null) {
        for (const source of sources) {
            this.#jobs.push({ ...source, title: source.title ?? path.basename(source.file), ...options, folder, id: randomUUID(), state: 'waiting', progress: 0, error: null, result: null });
        }
        this.#next();
    }

    cancel(id) {
        const job = this.#jobs.find((other) => other.id === id);
        if (!job) return;
        const running = job.state === 'running';
        this.#jobs = this.#jobs.filter((other) => other !== job);
        job.state = 'cancelled';
        if (running) this.#child?.kill();
        this.emit('change');
    }

    // Forgets everything that has ended.
    clear() {
        this.#jobs = this.#jobs.filter((job) => ['waiting', 'running'].includes(job.state));
        this.emit('change');
    }

    close() {
        for (const job of this.#jobs) job.state = 'cancelled';
        this.#jobs = [];
        this.#child?.kill();
    }

    async #next() {
        this.emit('change');
        if (this.#busy) return;
        const job = this.#jobs.find((other) => other.state === 'waiting');
        if (!job) return;
        this.#busy = true;
        job.state = 'running';
        this.emit('change');
        try {
            await this.#convert(job);
            if (job.state !== 'cancelled') Object.assign(job, { state: 'done', progress: 1 });
        } catch (error) {
            if (job.state !== 'cancelled') Object.assign(job, { state: 'failed', error: error.message });
        }
        this.#busy = false;
        this.#next();
    }

    async #convert(job) {
        if (!await disk.exists(job.file)) throw new Error('The file was moved or deleted, or its drive is not connected');
        const info = await media.probe(job.file);
        const tags = job.tags ?? info.tags;
        const audio = media.FORMATS[job.format].kind === 'audio';
        await fs.promises.mkdir(WORK, { recursive: true });
        // The work is done here, and only a complete file is moved to its place.
        const temp = path.join(WORK, `${job.id}.${job.format}`);
        const pictureFile = path.join(WORK, `${job.id}.jpg`);
        try {
            await this.#encode(job, media.convertArgs(job.file, temp, info, job), info.duration);
            if (job.state === 'cancelled') return;
            const image = job.picture ? await fs.promises.readFile(job.picture).catch(() => null) : await media.readPicture(job.file, info).catch(() => null);
            if (image) await fs.promises.writeFile(pictureFile, image);
            // A picture from a video is no cover for a song, but better than nothing.
            if (audio) await covers.writeTags(temp, tags, image ? pictureFile : null);
            if (job.state === 'cancelled') return;
            const { dir, name } = path.parse(job.file);
            job.result = await placeFile(temp, job.folder ?? dir, name, () => false);
            this.emit('saved', { file: job.result, info: await media.probe(job.result), tags, picture: image });
        } finally {
            for (const file of [temp, pictureFile]) await fs.promises.rm(file, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
        }
    }

    #encode(job, args, duration) {
        return new Promise((resolve, reject) => {
            const child = spawn(ffmpegPath(), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
            this.#child = child;
            let errors = '';
            child.stderr.on('data', (data) => { errors = (errors + data).slice(-4000); });
            readline.createInterface({ input: child.stdout }).on('line', (line) => {
                const time = Number(line.match(/^out_time_us=(\d+)/)?.[1]) / 1e6;
                if (!time || !duration) return;
                job.progress = Math.min(0.99, time / duration);
                this.emit('progress');
            });
            child.on('error', reject);
            child.on('close', (code) => {
                this.#child = null;
                if (code === 0 || job.state === 'cancelled') resolve();
                else reject(new Error(errors.trim().split('\n').at(-1) || 'This file can not be converted'));
            });
        });
    }
}

module.exports = { Converter };
