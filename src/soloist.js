// Soloist is Spotify's official player without a window. It makes the sound, and is controlled from here.
// https://developer.spotify.com/personal/documentation/soloist
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const logger = require('./logger');
const { BIN_DIR, DATA_DIR } = require('./paths');
const { run } = require('./run');

const WINDOWS = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const SOURCE = 'https://soloist-builds.spotifycdn.com';
const ARCHIVE = WINDOWS ? 'soloist_release_windows_x86_64.zip' : MAC && process.arch === 'arm64' ? 'soloist_release_osx_arm64.tar.gz' : null;
const FOLDER = path.join(BIN_DIR, 'soloist');
const EXE = path.join(FOLDER, WINDOWS ? 'soloist.exe' : 'soloist');
const DATA = path.join(DATA_DIR, 'soloist');
// Tests use a stand-in, which is a program with its arguments.
const COMMAND = process.env.RIPFLOW_SOLOIST ? JSON.parse(process.env.RIPFLOW_SOLOIST) : [EXE];
const NAME = 'Ripflow';
const SPOTIFY_TEAM = '2FNC3A47ZF'; // Who signs Spotify's Mac apps

const EXPIRED = 10; // Every version stops working after 90 days
const OLD = 45 * 24 * 60 * 60 * 1000;
const STALLED = 30_000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Only runs what Spotify has signed.
async function checkSignature(file) {
    if (WINDOWS) {
        const script = '$s = Get-AuthenticodeSignature -LiteralPath $env:RIPFLOW_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"';
        const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
        // PowerShell 7 leaves a path behind that keeps the older one from finding its own commands.
        const { PSModulePath, ...env } = process.env;
        const answer = await run(shell, ['-NoProfile', '-NonInteractive', '-Command', script], null, { env: { ...env, RIPFLOW_FILE: file } });
        if (!/^Valid\|(.*, )?O=Spotify AB(,|$)/.test(answer.trim())) throw new Error('The player from Spotify is not signed by Spotify');
    } else {
        await run('/usr/bin/codesign', ['--verify', '--strict', `-R=anchor apple generic and certificate leaf[subject.OU] = "${SPOTIFY_TEAM}"`, file])
            .catch(() => { throw new Error('The player from Spotify is not signed by Spotify'); });
    }
}

// --- What Soloist says, in the form the rest of Ripflow uses ---
const nameOf = (entity) => entity?.decorations?.identity?.name ?? '';
const SIZES = ['xlarge', 'large', 'default', 'small'];
function readItem(entity) {
    if (!entity?.uri) return null;
    const { decorations = {} } = entity;
    const covers = decorations.visual_identity?.cover ?? decorations.parent?.entity?.decorations?.visual_identity?.cover ?? [];
    return {
        uri: entity.uri,
        kind: entity.entity_type,
        title: nameOf(entity) || (entity.entity_type === 'ad' ? 'Advertisement' : ''),
        artist: (decorations.creators ?? []).map(({ entity: creator }) => nameOf(creator)).filter(Boolean).join(', ') || (entity.entity_type === 'episode' ? nameOf(decorations.parent?.entity) : ''),
        album: nameOf(decorations.parent?.entity),
        albumUri: decorations.parent?.entity?.uri ?? null,
        cover: [...covers].sort((a, b) => SIZES.indexOf(a.size) - SIZES.indexOf(b.size))[0]?.url ?? null,
        duration: (decorations.playback?.duration_ms ?? 0) / 1000,
    };
}

const NOTHING = { item: null, context: null, status: 'idle', position: 0, at: 0, speed: 0, volume: 40, shuffle: false, repeat: 'off', active: false, queue: [] };

// Emits 'change' with its status, and 'playing' with what it plays.
class Soloist extends EventEmitter {
    status = { state: 'off' }; // Or installing, starting, pair, ready or error
    now = { ...NOTHING };
    #process = null;
    #socket = null;
    #starting = null;
    #closed = false;
    #hasKey = fs.existsSync(path.join(DATA, '.key'));

    get supported() {
        return Boolean(ARCHIVE || process.env.RIPFLOW_SOLOIST);
    }

    get installed() {
        return Boolean(process.env.RIPFLOW_SOLOIST) || fs.existsSync(EXE);
    }

    get hasKey() {
        return this.#hasKey;
    }

    #set(state, more = {}) {
        this.status = { state, ...more };
        this.emit('change');
    }

    // Downloads it from Spotify, or a newer version of it.
    async install() {
        if (!ARCHIVE) throw new Error('Spotify has no player for this computer');
        const temp = `${FOLDER}.tmp`;
        fs.rmSync(temp, { recursive: true, force: true });
        fs.mkdirSync(temp, { recursive: true });
        try {
            const archive = path.join(temp, ARCHIVE);
            await this.#download(archive);
            const tar = WINDOWS ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';
            await run(tar, ['-xf', archive, '-C', temp]);
            fs.rmSync(archive);
            await checkSignature(path.join(temp, path.basename(EXE)));
            fs.rmSync(FOLDER, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
            fs.renameSync(temp, FOLDER);
            // Unpacking keeps the date from inside the archive.
            fs.utimesSync(EXE, new Date(), new Date());
        } finally {
            fs.rmSync(temp, { recursive: true, force: true });
        }
    }

    async #download(file) {
        const abort = new AbortController();
        let timer;
        const moving = () => {
            clearTimeout(timer);
            timer = setTimeout(() => abort.abort(), STALLED);
        };
        const output = fs.createWriteStream(file);
        try {
            moving();
            const res = await fetch(`${SOURCE}/${ARCHIVE}`, { signal: abort.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const total = Number(res.headers.get('content-length')) || null;
            let downloaded = 0;
            let shown = 0;
            for await (const chunk of res.body) {
                moving();
                if (!output.write(chunk)) await new Promise((resolve) => { output.once('drain', resolve); });
                downloaded += chunk.length;
                if (Date.now() - shown > 200) {
                    shown = Date.now();
                    this.#set('installing', { part: total ? downloaded / total : null });
                }
            }
        } catch (error) {
            throw new Error(`The player could not be downloaded from Spotify. ${error.name === 'AbortError' ? 'The download stalled.' : error.message}`);
        } finally {
            clearTimeout(timer);
            await new Promise((resolve) => { output.end(resolve); });
        }
    }

    // Soloist keeps the key itself. It's never given as an argument, because others could see that.
    async setKey(text) {
        const key = String(text ?? '').trim();
        if (!/^[\x21-\x7e]{8,4096}$/.test(key)) throw new Error('That is not a key from Spotify');
        await this.stop();
        fs.mkdirSync(DATA, { recursive: true });
        await this.#ready();
        const [command, ...args] = COMMAND;
        await run(command, [...args, 'setup-api-key', '--data-dir', DATA], `${key}\n`);
        fs.writeFileSync(path.join(DATA, '.key'), '');
        this.#hasKey = true;
        this.#set('off');
    }

    async #ready() {
        if (this.installed) return;
        this.#set('installing');
        await this.install();
    }

    // Resolves once it can be controlled. Does nothing if it already runs.
    start(volume = 1) {
        if (this.#socket) return Promise.resolve();
        this.#starting ??= this.#launch(volume).catch((error) => {
            logger.warning(`Spotify's player does not start. ${error.message}`);
            this.#kill();
            this.#set('error', { message: error.message });
            throw error;
        }).finally(() => { this.#starting = null; });
        return this.#starting;
    }

    async #launch(volume) {
        if (!this.#hasKey) throw new Error('Enter your key for Soloist first');
        this.#closed = false;
        await this.#ready();
        this.#set('starting');
        if (!process.env.RIPFLOW_SOLOIST && Date.now() - fs.statSync(EXE).mtimeMs > OLD) {
            // The one that is there may still work for a while.
            await this.install().catch((error) => logger.warning(error.message));
            this.#set('starting');
        }
        try {
            await this.#open(volume);
        } catch (error) {
            if (error.code !== EXPIRED || process.env.RIPFLOW_SOLOIST) throw error;
            this.#set('installing');
            await this.install();
            await this.#open(volume);
        }
    }

    async #open(volume) {
        const portFile = path.join(DATA, 'ws.port');
        await this.#endOld(portFile);
        fs.rmSync(portFile, { force: true });
        const [command, ...args] = COMMAND;
        const child = spawn(command, [
            ...args, '--device-name', NAME, '--data-dir', DATA, '--cache-dir', path.join(DATA, 'cache'), '--cache-size', '1000',
            '--ws', '127.0.0.1:0', '--initial-volume', String(Math.round(volume * 100)), '--integrator-name', NAME,
        ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        this.#process = child;
        let said = '';
        let ended = null;
        const listen = (data) => { said = (said + data).slice(-3000); };
        child.stdout.on('data', listen);
        child.stderr.on('data', listen);
        child.on('error', (error) => { ended = error; });
        child.on('exit', (code) => {
            ended ??= Object.assign(new Error(said.trim().split('\n').at(-1)?.slice(0, 200) || 'It ended by itself'), { code });
            if (this.#process === child) this.#lost();
        });

        for (let tries = 0; tries < 150; tries += 1) {
            if (ended) throw ended;
            if (this.#closed) throw new Error('It was stopped');
            const port = fs.existsSync(portFile) ? Number(fs.readFileSync(portFile, 'utf8')) : 0;
            if (port && await this.#connect(port)) return;
            await wait(100);
        }
        throw new Error('It does not answer');
    }

    // One that was left behind, for example because Ripflow crashed, would be in the way.
    async #endOld(portFile) {
        const pidFile = path.join(DATA, 'soloist.pid');
        if (!fs.existsSync(portFile) || !fs.existsSync(pidFile)) return;
        const old = new WebSocket(`ws://127.0.0.1:${Number(fs.readFileSync(portFile, 'utf8'))}`);
        // Only if it's really Soloist that answers there, the numbers may belong to something else by now.
        const isSoloist = await new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), 1500);
            old.onmessage = ({ data }) => {
                clearTimeout(timer);
                resolve(String(data).includes('"auth_state"'));
            };
            old.onerror = () => {
                clearTimeout(timer);
                resolve(false);
            };
        });
        old.close();
        if (!isSoloist) return;
        try {
            process.kill(Number(fs.readFileSync(pidFile, 'utf8')));
            await wait(500);
        } catch { /* It's already gone */ }
    }

    #connect(port) {
        return new Promise((resolve) => {
            const socket = new WebSocket(`ws://127.0.0.1:${port}`);
            socket.onopen = () => {
                this.#socket = socket;
                resolve(true);
            };
            socket.onerror = () => resolve(false);
            socket.onclose = () => { if (this.#socket === socket) this.#lost(); };
            socket.onmessage = ({ data }) => {
                try {
                    this.#receive(JSON.parse(data));
                } catch (error) {
                    logger.warning(`Spotify's player said something unknown. ${error.message}`);
                }
            };
        });
    }

    #receive(message) {
        const { now } = this;
        const place = ({ position_ms: ms, timestamp_ms: time, speed }) => {
            // The clock there may differ a little. What is too far off is from before the computer slept.
            const since = Date.now() - time;
            now.position = (ms + (since > 0 && since < 60_000 ? since * speed : 0)) / 1000;
            now.at = Date.now();
            now.speed = speed;
        };
        const options = ({ shuffle, repeat }) => Object.assign(now, { shuffle, repeat });
        switch (message.type) {
            case 'auth_state':
                now.active = message.is_active;
                this.#set(message.logged_in ? 'ready' : 'pair');
                break;
            case 'playback_state':
                Object.assign(now, { item: readItem(message.item), context: message.context?.uri || null, status: message.status, volume: message.volume, active: message.is_active });
                place(message.position);
                options(message.options);
                break;
            case 'track_changed':
                now.item = readItem(message.item);
                now.position = 0;
                now.at = Date.now();
                break;
            case 'playback_changed':
                // Time only goes on while it plays.
                now.position += now.status === 'playing' ? ((Date.now() - now.at) / 1000) * now.speed : 0;
                Object.assign(now, { at: Date.now(), status: message.status, speed: message.status === 'playing' ? now.speed || 1 : 0 });
                break;
            case 'position_sync': place(message.position); break;
            case 'volume_changed': now.volume = message.volume; break;
            case 'device_changed': now.active = message.is_active; break;
            case 'context_changed': now.context = message.context?.uri || null; break;
            case 'options_changed': options(message.options); break;
            case 'queue_changed': now.queue = (message.upcoming ?? []).map(({ item }) => readItem(item)).filter(Boolean); break;
            case 'error':
                logger.warning(`Spotify's player: ${message.message}`);
                // Most likely because of the key, which is only checked now.
                if (this.status.state === 'pair') this.#set('pair', { message: String(message.message).slice(0, 200) });
                return;
            default: return;
        }
        this.emit('playing');
    }

    command(name, fields = {}) {
        if (!this.#socket) throw new Error("Spotify's player isn't running");
        this.#socket.send(JSON.stringify({ type: 'command', command: name, ...fields }));
    }

    // Makes this the place where Spotify plays, instead of a phone for example.
    async activate() {
        if (this.status.state === 'pair') throw new Error('Choose Ripflow in the Spotify app first');
        if (this.now.active) return;
        this.command('activate');
        for (let tries = 0; tries < 50 && !this.now.active; tries += 1) await wait(100);
        if (!this.now.active) throw new Error("Spotify's player does not answer. Try again in a moment.");
    }

    #lost() {
        const unexpected = !this.#closed && !this.#starting;
        this.#kill();
        if (unexpected) this.#set('off');
    }

    #kill() {
        const [child, socket] = [this.#process, this.#socket];
        this.#process = null;
        this.#socket = null;
        socket?.close();
        child?.kill();
        this.now = { ...NOTHING };
        this.emit('playing');
    }

    async stop() {
        this.#closed = true;
        const child = this.#process;
        this.#kill();
        if (child && child.exitCode === null) await Promise.race([new Promise((resolve) => { child.once('exit', resolve); }), wait(3000)]);
        this.#set('off');
    }

    // Forgets the key and who used it.
    async reset() {
        await this.stop();
        fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        this.#hasKey = false;
        this.#set('off');
    }

    close() {
        this.#closed = true;
        this.#kill();
    }
}

module.exports = { Soloist, checkSignature, readItem };
