const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const { fetchCover, saveCover, writeTags } = require('./covers');
const { guessTags, findSongs } = require('./metadata');
const { formatSection, placeFile, renderName } = require('./names');
const { read, sameSection, write } = require('./store');
const ytdlp = require('./ytdlp');

const MAX_RUNNING = 2;
const MAX_HISTORY = 500;
const isActive = (job) => ['queued', 'running', 'paused'].includes(job.state);
const isSame = (a, b) => ['videoId', 'kind', 'height', 'audioFormat'].every((key) => a[key] === b[key]) && sameSection(a.section, b.section);

// The downloads: first those that are waiting, in their order, and also what became of the others.
// All of them are kept in queue.json, so that they continue after a restart.
// Emits 'change' when the list changes, 'progress' while something is downloaded, 'saved' when a
// download was added to the library, and 'finished' with { saved, failed } once nothing is left to do.
class Jobs extends EventEmitter {
    #jobs;
    #settings;
    #library;
    #started = false;
    #closed = false;
    #update = null;
    #saved = [];
    #failed = [];
    #timer = null;
    #attempts = new Map(); // What currently runs for a job: { stop, done }

    constructor(settings, library) {
        super();
        this.#settings = settings;
        this.#library = library;
        this.#jobs = read('queue.json', []).map((job) => ({ ...job, progress: null, state: job.state === 'running' ? 'queued' : job.state }));
    }

    // Whether there is something to do right now. Paused downloads don't count.
    get active() {
        return this.#jobs.some((job) => ['queued', 'running'].includes(job.state));
    }

    list() {
        return this.#jobs.map((job) => ({ ...job }));
    }

    // The progress of everything that is running, by ID.
    progress() {
        return Object.fromEntries(this.#jobs.filter((job) => job.state === 'running').map((job) => [job.id, job.progress]));
    }

    // Nothing is downloaded before this, because yt-dlp may not be there yet.
    start() {
        this.#started = true;
        this.#next();
    }

    // Stops everything without forgetting it, for when Ripflow quits.
    close() {
        this.#closed = true;
        for (const { stop } of this.#attempts.values()) stop?.();
        this.#save();
    }

    // request: { videoId, kind, height, audioFormat, subtitles, section, tags, cover, duration, lookup }
    // With lookup, the tags are only a first guess and the right ones are found before the download.
    // Skips what is in the queue already, and returns how many were added.
    add(...requests) {
        let added = 0;
        for (const request of requests) {
            if (this.#jobs.some((job) => isActive(job) && isSame(job, request))) continue;
            this.#jobs.push({
                subtitles: null, section: null, ...request,
                id: randomUUID(), folder: this.#settings.folder, state: 'queued', progress: null, error: null, note: null, ended: null,
            });
            added += 1;
        }
        this.#next();
        return added;
    }

    pause(id) {
        const job = this.#find(id);
        // The last steps are short, and can't be interrupted.
        if (!job || !['queued', 'running'].includes(job.state) || job.progress?.stage === 'tagging') return;
        this.#interrupt(job, 'paused');
        this.#next();
    }

    resume(id) {
        const job = this.#find(id);
        if (job?.state !== 'paused') return;
        job.state = 'queued';
        this.#next();
    }

    pauseAll() {
        // The waiting ones first, or else they would start in place of the others.
        for (const state of ['queued', 'running']) for (const job of this.#jobs.filter((other) => other.state === state)) this.pause(job.id);
    }

    resumeAll() {
        for (const job of this.#jobs) if (job.state === 'paused') job.state = 'queued';
        this.#next();
    }

    // Applies a new speed limit to what is running. Downloads continue where they stopped.
    restartRunning() {
        for (const job of this.#jobs) {
            if (job.state === 'running' && ['video', 'audio'].includes(job.progress?.stage) && !job.section) this.#interrupt(job, 'queued');
        }
        this.#next();
    }

    cancel(id) {
        const job = this.#find(id);
        if (!job || !isActive(job)) return;
        this.#cancel(job);
        this.#next();
    }

    cancelAll() {
        for (const job of this.#jobs.filter(isActive)) this.#cancel(job);
        this.#next();
    }

    // Downloads something from the history once more.
    retry(id) {
        const job = this.#find(id);
        if (!job || isActive(job)) return;
        if (job.state === 'done') {
            const { id: _, folder, ...request } = job;
            this.add(request);
            return;
        }
        if (this.#jobs.some((other) => isActive(other) && isSame(other, job))) return;
        this.#drop(job);
        this.#jobs.push(Object.assign(job, { folder: this.#settings.folder, state: 'queued', progress: null, error: null, ended: null }));
        this.#next();
    }

    // Puts a waiting download in front of another one, or at the end.
    move(id, before) {
        const job = this.#find(id);
        if (!job || !isActive(job) || id === before) return;
        this.#drop(job);
        const at = this.#jobs.findIndex((other) => other.id === before);
        this.#jobs.splice(at < 0 ? this.#jobs.length : at, 0, job);
        this.#changed();
    }

    remove(id) {
        const job = this.#find(id);
        if (!job || isActive(job)) return;
        this.#drop(job);
        this.#cleanUp(job);
        this.#changed();
    }

    // Clears the history.
    clear() {
        for (const job of this.#jobs.filter((other) => !isActive(other))) {
            this.#drop(job);
            this.#cleanUp(job);
        }
        this.#changed();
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

    #save() {
        clearTimeout(this.#timer);
        this.#timer = null;
        write('queue.json', this.#jobs.map(({ progress, ...job }) => job));
    }

    #changed() {
        // Many downloads may change at once, that needs to be written only once.
        if (!this.#closed) this.#timer ??= setTimeout(() => this.#save(), 300);
        this.emit('change');
    }

    #interrupt(job, state) {
        job.state = state;
        job.progress = null;
        this.#attempts.get(job.id)?.stop?.();
    }

    #cancel(job) {
        this.#interrupt(job, 'cancelled');
        job.ended = Date.now();
        // Something that runs is cleaned up once it has stopped.
        if (!this.#attempts.has(job.id)) this.#cleanUp(job);
    }

    // The same download may have been started again in the meantime, and still needs its files.
    #cleanUp(job) {
        if (this.#jobs.some((other) => other !== job && isActive(other) && isSame(other, job))) return;
        ytdlp.cleanUp(job.videoId, job);
    }

    #next() {
        if (this.#started && !this.#closed) {
            const running = this.#jobs.filter((job) => job.state === 'running').length;
            const waiting = this.#jobs.filter((job) => job.state === 'queued');
            for (const job of waiting.slice(0, Math.max(0, MAX_RUNNING - running))) {
                job.state = 'running';
                this.#run(job);
            }
        }
        const old = this.#jobs.filter((job) => !isActive(job)).sort((a, b) => b.ended - a.ended).slice(MAX_HISTORY);
        for (const job of old) this.#drop(job);
        this.#changed();

        if (!this.active && (this.#saved.length || this.#failed.length)) {
            const result = { saved: this.#saved, failed: this.#failed };
            this.#saved = [];
            this.#failed = [];
            this.emit('finished', result);
        }
    }

    async #run(job) {
        const before = this.#attempts.get(job.id);
        const attempt = { stop: null, done: null };
        // Only true as long as this very attempt counts: the job may be paused and started again.
        const running = () => job.state === 'running' && this.#attempts.get(job.id) === attempt && !this.#closed;
        this.#attempts.set(job.id, attempt);
        let finish;
        attempt.done = new Promise((resolve) => { finish = resolve; });
        // Two attempts must not write the same file.
        if (before) await before.done;

        try {
            let result = running() ? await this.#download(job, attempt, running) : { ok: false };
            // Subtitles are nice to have, the video matters more.
            if (!result.ok && running() && job.subtitles && /subtitle/i.test(result.error)) {
                job.note = 'The subtitles could not be downloaded';
                result = await this.#download(job, attempt, running, { subtitles: null });
            }
            if (!result.ok && running() && await this.updateOnce() && running()) result = await this.#download(job, attempt, running);
            if (running()) {
                if (!result.ok) throw new Error(result.error);
                await this.#finish(job, attempt, result);
                Object.assign(job, { state: 'done', ended: Date.now(), progress: null });
                this.#saved.push(job.tags.title);
                this.emit('saved');
            }
        } catch (error) {
            if (running()) {
                Object.assign(job, { state: 'failed', error: error.message, ended: Date.now(), progress: null });
                this.#failed.push(job.tags.title);
            }
        }
        if (this.#attempts.get(job.id) === attempt) this.#attempts.delete(job.id);
        // Paused and failed downloads keep their files, so that they can continue.
        if (['done', 'cancelled'].includes(job.state)) this.#cleanUp(job);
        finish();
        this.#next();
    }

    async #download(job, attempt, running, changes = {}) {
        const report = (progress) => {
            if (!running()) return;
            job.progress = progress;
            this.emit('progress');
        };
        if (job.lookup) {
            report({ stage: 'lookup' });
            try {
                const found = await this.#lookUp(job);
                if (!running()) return { ok: false };
                Object.assign(job, found, { lookup: false });
                this.#changed();
            } catch (error) {
                return { ok: false, error: error.message };
            }
        }
        const { done, cancel } = ytdlp.startDownload(job.videoId, { ...job, ...changes, speedLimit: this.#settings.all.speedLimit }, report);
        attempt.stop = cancel;
        const result = await done;
        attempt.stop = null;
        return result;
    }

    // Finds the details of a video that was added from a list.
    async #lookUp(job) {
        const info = await ytdlp.getInfo(job.videoId);
        if (info.live) throw new Error('This is a live stream. You can download it once it has ended.');
        const { duration } = info;
        if (job.kind === 'video') return { duration, tags: { title: info.title, artist: info.channel } };
        const guess = guessTags(info);
        const [match] = this.#settings.all.lookup ? await findSongs(guess, duration) : [];
        const { cover, confident, ...tags } = match?.confident ? match : guess;
        return { duration, tags, cover: cover ?? job.cover };
    }

    // Adds the cover and tags, moves the file to its place and puts it in the library.
    async #finish(job, attempt, { file, resolution, subtitles = [] }) {
        attempt.stop = null;
        job.progress = { stage: 'tagging' };
        this.emit('progress');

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
        // A part of a video must never replace the whole one.
        const name = renderName(audio ? audioName : videoName, { ...job.tags, id: job.videoId, resolution })
            + (job.section ? ` (${formatSection(job.section)})` : '');
        const target = placeFile(file, path.join(job.folder, job.kind), name, (existing) => {
            const old = this.#library.findFile(existing);
            return old ? old.videoId === job.videoId && old.kind === job.kind : path.basename(existing).includes(`[${job.videoId}]`);
        });
        const { dir, name: base } = path.parse(target);
        // They are in the video already, the files are extra. Without this they are cleaned up.
        for (const { file: source, suffix } of job.subtitles?.file ? subtitles : []) fs.renameSync(source, path.join(dir, `${base}${suffix}`));

        const { size } = fs.statSync(target);
        job.size = size;
        this.#library.add({
            id: job.id,
            videoId: job.videoId,
            kind: job.kind,
            title: job.tags.title,
            artist: job.tags.artist,
            album: (audio && job.tags.album) || '',
            albumArtist: job.tags.albumArtist ?? '',
            year: job.tags.year ?? '',
            track: job.tags.track ?? '',
            genre: job.tags.genre ?? '',
            resolution: audio ? '' : resolution,
            section: job.section,
            duration: job.section ? job.section.end - job.section.start : job.duration,
            size,
            added: new Date().toISOString(),
            hasCover,
            file: target,
        });
    }
}

module.exports = { Jobs };
