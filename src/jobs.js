const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');

const { fetchCover, saveCover, writeTags } = require('./covers');
const ytdlp = require('./ytdlp');

const MAX_RUNNING = 2;
const isActive = (job) => ['queued', 'running'].includes(job.state);

// The download queue. Emits 'change' whenever something about a job changes, and
// 'saved' when a download was added to the library.
class Jobs extends EventEmitter {
    #jobs = [];
    #settings;
    #library;
    #update = null;

    constructor(settings, library) {
        super();
        this.#settings = settings;
        this.#library = library;
    }

    get active() {
        return this.#jobs.some(isActive);
    }

    list() {
        return this.#jobs.map(({ stop, ...job }) => job);
    }

    // request: { videoId, kind, height, audioFormat, tags, cover, duration }
    add(request) {
        this.#jobs.unshift({ ...request, id: randomUUID(), state: 'queued', progress: null, error: null, stop: null });
        this.#next();
    }

    cancel(id) {
        const job = this.#find(id);
        if (!job || !isActive(job)) return;
        job.state = 'cancelled';
        job.stop?.();
        this.#next();
    }

    retry(id) {
        const job = this.#find(id);
        if (!job || isActive(job) || job.state === 'done') return;
        this.#drop(job);
        this.add(job);
    }

    remove(id) {
        const job = this.#find(id);
        if (!job || isActive(job)) return;
        this.#drop(job);
        this.emit('change');
    }

    cancelAll() {
        for (const job of this.#jobs) this.cancel(job.id);
    }

    // YouTube changes often, and an outdated yt-dlp is the usual reason for a failure.
    // Checks for an update once per session, resolves to true if there was one.
    updateOnce() {
        this.#update ??= ytdlp.update().catch(() => false);
        return this.#update;
    }

    #find(id) {
        return this.#jobs.find((job) => job.id === id);
    }

    #drop(job) {
        this.#jobs = this.#jobs.filter((other) => other !== job);
    }

    #next() {
        const running = this.#jobs.filter((job) => job.state === 'running').length;
        const waiting = this.#jobs.filter((job) => job.state === 'queued').reverse();
        for (const job of waiting.slice(0, Math.max(0, MAX_RUNNING - running))) {
            job.state = 'running';
            this.#run(job);
        }
        this.emit('change');
    }

    async #run(job) {
        const running = () => job.state === 'running';
        try {
            let result = await this.#download(job);
            if (!result.ok && running() && await this.updateOnce() && running()) result = await this.#download(job);
            if (running()) {
                if (!result.ok) throw new Error(result.error);
                await this.#finish(job, result.file);
                job.state = 'done';
                this.emit('saved');
            }
        } catch (error) {
            if (running()) Object.assign(job, { state: 'failed', error: error.message });
        }
        job.stop = null;
        this.#next();
    }

    #download(job) {
        const { kind, height, audioFormat, tags } = job;
        const { done, cancel } = ytdlp.startDownload(job.videoId, {
            kind, height, audioFormat,
            folder: this.#settings.folder,
            name: kind === 'audio' ? [tags.artist, tags.title].filter(Boolean).join(' - ') : null,
        }, (progress) => {
            job.progress = progress;
            this.emit('change');
        });
        job.stop = cancel;
        return done;
    }

    // Adds the cover and tags, and puts the file in the library.
    async #finish(job, file) {
        job.stop = null;
        job.progress = { stage: 'tagging' };
        this.emit('change');

        const audio = job.kind === 'audio';
        const cover = this.#library.coverPath(job.id);
        let hasCover = true;
        try {
            await saveCover(await fetchCover(job.cover), cover, { square: audio });
        } catch {
            hasCover = false; // A song without a cover is better than no song.
        }
        if (audio) await writeTags(file, job.tags, hasCover ? cover : null);

        this.#library.add({
            id: job.id,
            videoId: job.videoId,
            kind: job.kind,
            title: job.tags.title,
            artist: job.tags.artist,
            album: audio ? job.tags.album : '',
            duration: job.duration,
            size: fs.statSync(file).size,
            added: new Date().toISOString(),
            hasCover,
            file,
        });
    }
}

module.exports = { Jobs };
