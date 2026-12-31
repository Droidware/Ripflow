const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const { fetchCover, saveCover, writeTags } = require('./covers');
const { guessTags, findSongs } = require('./metadata');
const { placeFile, renderName } = require('./names');
const ytdlp = require('./ytdlp');

const MAX_RUNNING = 2;
const isActive = (job) => ['queued', 'running'].includes(job.state);
const isSame = (a, b) => ['videoId', 'kind', 'height', 'audioFormat'].every((key) => a[key] === b[key]);

// The download queue. Emits 'change' whenever something about a job changes, 'saved' when a
// download was added to the library, and 'finished' with { saved, failed } once nothing is left to do.
class Jobs extends EventEmitter {
    #jobs = [];
    #settings;
    #library;
    #update = null;
    #saved = [];
    #failed = [];

    constructor(settings, library) {
        super();
        this.#settings = settings;
        this.#library = library;
    }

    get active() {
        return this.#jobs.some(isActive);
    }

    list() {
        return this.#jobs.map(({ stop, folder, ...job }) => job);
    }

    // request: { videoId, kind, height, audioFormat, tags, cover, duration, lookup }
    // With lookup, the tags are only a first guess and the right ones are found before the download.
    // Skips what is in the queue already, and returns how many were added.
    add(...requests) {
        let added = 0;
        for (const request of requests) {
            if (this.#jobs.some((job) => isActive(job) && isSame(job, request))) continue;
            this.#jobs.unshift({
                ...request, id: randomUUID(), folder: this.#settings.folder, state: 'queued', progress: null, error: null, stop: null,
            });
            added += 1;
        }
        this.#next();
        return added;
    }

    cancel(id) {
        const job = this.#find(id);
        if (!job || !isActive(job)) return;
        this.#stop(job);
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
        this.#cleanUp(job);
        this.emit('change');
    }

    // Removes everything that is not waiting or running from the list.
    clear() {
        for (const job of this.#jobs.filter((other) => !isActive(other))) this.remove(job.id);
    }

    cancelAll() {
        for (const job of this.#jobs.filter(isActive)) this.#stop(job);
        this.#next();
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

    #stop(job) {
        job.state = 'cancelled';
        job.stop?.();
    }

    // The same download may have been started again in the meantime, and still needs its files.
    #cleanUp(job) {
        if (this.#jobs.some((other) => other !== job && isActive(other) && isSame(other, job))) return;
        ytdlp.cleanUp(job.videoId, job);
    }

    #next() {
        const running = this.#jobs.filter((job) => job.state === 'running').length;
        const waiting = this.#jobs.filter((job) => job.state === 'queued').reverse();
        for (const job of waiting.slice(0, Math.max(0, MAX_RUNNING - running))) {
            job.state = 'running';
            this.#run(job);
        }
        this.emit('change');
        if (!this.active && (this.#saved.length || this.#failed.length)) {
            const result = { saved: this.#saved, failed: this.#failed };
            this.#saved = [];
            this.#failed = [];
            this.emit('finished', result);
        }
    }

    async #run(job) {
        const running = () => job.state === 'running';
        try {
            let result = await this.#download(job);
            if (!result.ok && running() && await this.updateOnce() && running()) result = await this.#download(job);
            if (running()) {
                if (!result.ok) throw new Error(result.error);
                await this.#finish(job, result);
                job.state = 'done';
                this.#saved.push(job.tags.title);
                this.emit('saved');
            }
        } catch (error) {
            if (running()) {
                Object.assign(job, { state: 'failed', error: error.message });
                this.#failed.push(job.tags.title);
            }
        }
        job.stop = null;
        // A failed download keeps its files, so that trying again can continue it.
        if (job.state !== 'failed') this.#cleanUp(job);
        this.#next();
    }

    async #download(job) {
        if (job.lookup) {
            try {
                await this.#lookUp(job);
            } catch (error) {
                return { ok: false, error: error.message };
            }
            if (job.state !== 'running') return { ok: false };
        }
        const { done, cancel } = ytdlp.startDownload(job.videoId, job, (progress) => {
            job.progress = progress;
            this.emit('change');
        });
        job.stop = cancel;
        return done;
    }

    // Finds the details of a video that was added from a list.
    async #lookUp(job) {
        job.progress = { stage: 'lookup' };
        this.emit('change');
        const info = await ytdlp.getInfo(job.videoId);
        if (info.live) throw new Error('This is a live stream. You can download it once it has ended.');
        job.duration = info.duration;
        if (job.kind === 'video') {
            job.tags = { title: info.title, artist: info.channel };
        } else {
            const guess = guessTags(info);
            const [match] = this.#settings.all.lookup ? await findSongs(guess, info.duration) : [];
            const { cover, confident, ...tags } = match?.confident ? match : guess;
            job.tags = tags;
            job.cover = cover ?? job.cover;
        }
        job.lookup = false;
    }

    // Adds the cover and tags, moves the file to its place and puts it in the library.
    async #finish(job, { file, resolution }) {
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

        const { audioName, videoName } = this.#settings.all;
        const name = renderName(audio ? audioName : videoName, { ...job.tags, id: job.videoId, resolution });
        const target = placeFile(file, path.join(job.folder, job.kind), name, (existing) => {
            const old = this.#library.findFile(existing);
            return old ? old.videoId === job.videoId && old.kind === job.kind : path.basename(existing).includes(`[${job.videoId}]`);
        });

        this.#library.add({
            id: job.id,
            videoId: job.videoId,
            kind: job.kind,
            title: job.tags.title,
            artist: job.tags.artist,
            album: audio ? job.tags.album : '',
            duration: job.duration,
            size: fs.statSync(target).size,
            added: new Date().toISOString(),
            hasCover,
            file: target,
        });
    }
}

module.exports = { Jobs };
