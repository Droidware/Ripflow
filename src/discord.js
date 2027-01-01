// Shows what is playing on the user's Discord profile, through the Discord app on this computer.
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const path = require('node:path');

// Discord shows the name and icon that belong to this ID. Without one, people can enter their own.
// Make one at https://discord.com/developers/applications
const APP_ID = '';

const [HANDSHAKE, FRAME, CLOSE, PING, PONG] = [0, 1, 2, 3, 4];
const LISTENING = 2;
const WATCHING = 3;
const RETRY = 20_000;
const PAUSE = 4000; // Discord only takes a few changes at once

const isAppId = (id) => /^\d{17,20}$/.test(id);

function pipe(number) {
    if (process.env.RIPFLOW_DISCORD) return process.env.RIPFLOW_DISCORD;
    if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${number}`;
    return path.join(process.env.XDG_RUNTIME_DIR ?? process.env.TMPDIR ?? '/tmp', `discord-ipc-${number}`);
}

function encode(type, data) {
    const body = Buffer.from(JSON.stringify(data));
    const head = Buffer.alloc(8);
    head.writeUInt32LE(type, 0);
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
}

// Discord refuses texts with less than 2 or more than 128 characters.
const text = (value) => (value ? String(value).slice(0, 128).padEnd(2, '\u200b') : undefined);

// at is the position in seconds.
function describe({ title, artist, album, duration, kind, picture }, at, now = Date.now()) {
    const start = Math.round(now - at * 1000);
    return {
        type: kind === 'video' ? WATCHING : LISTENING,
        details: text(title),
        state: text(artist),
        timestamps: { start, ...(duration ? { end: Math.round(start + duration * 1000) } : {}) },
        ...(picture ? { assets: { large_image: picture, large_text: text(album) } } : {}),
    };
}

// Emits 'change' with its status: off, waiting (Discord isn't open), on, or error.
class Discord extends EventEmitter {
    status = { state: 'off' };
    #id = null;
    #socket = null;
    #activity = null;
    #retry = null;
    #timer = null;
    #sent = 0;

    // Without an ID, it's turned off.
    use(id) {
        const next = id && isAppId(id) ? id : null;
        if (next === this.#id) return;
        this.#disconnect();
        this.#id = next;
        this.#set(next ? 'waiting' : 'off');
        if (next) this.#connect(0);
    }

    // null if nothing is playing.
    show(activity) {
        this.#activity = activity;
        this.#send();
    }

    close() {
        this.#disconnect();
        this.#id = null;
    }

    #set(state, message) {
        if (this.status.state === state && this.status.message === message) return;
        this.status = { state, message };
        this.emit('change');
    }

    #disconnect() {
        clearTimeout(this.#retry);
        clearTimeout(this.#timer);
        this.#timer = null;
        this.#sent = 0;
        // Discord forgets what was playing once the connection is gone.
        const socket = this.#socket;
        this.#socket = null;
        socket?.destroy();
    }

    #later() {
        this.#disconnect();
        if (!this.#id) return;
        this.#set('waiting');
        this.#retry = setTimeout(() => this.#connect(0), RETRY);
        this.#retry.unref();
    }

    // Several Discords, like the test version, have a number each.
    #connect(number) {
        const socket = net.connect(pipe(number));
        this.#socket = socket;
        let opened = false;
        let data = Buffer.alloc(0);
        socket.on('connect', () => {
            opened = true;
            socket.write(encode(HANDSHAKE, { v: 1, client_id: this.#id }));
        });
        socket.on('data', (part) => {
            data = Buffer.concat([data, part]);
            while (data.length >= 8 && data.length >= 8 + data.readUInt32LE(4)) {
                const end = 8 + data.readUInt32LE(4);
                const [type, body] = [data.readUInt32LE(0), data.subarray(8, end)];
                data = data.subarray(end);
                if (this.#socket === socket) this.#receive(type, body);
            }
        });
        socket.on('error', () => {});
        socket.on('close', () => {
            if (this.#socket !== socket) return;
            if (!opened && number < 9 && !process.env.RIPFLOW_DISCORD) this.#connect(number + 1);
            else this.#later();
        });
    }

    #receive(type, body) {
        let message;
        try {
            message = JSON.parse(body.toString());
        } catch {
            return;
        }
        if (type === PING) this.#socket.write(encode(PONG, message));
        else if (type === CLOSE) {
            // 4000 is an ID that doesn't exist, which won't change by trying again.
            if (message.code !== 4000) {
                this.#later();
                return;
            }
            this.#disconnect();
            this.#set('error', 'Discord does not know this application ID');
        } else if (message.evt === 'READY') {
            this.#set('on');
            this.#send();
        }
    }

    #send() {
        if (this.status.state !== 'on' || this.#timer) return;
        const wait = Math.max(300, this.#sent + PAUSE - Date.now());
        this.#timer = setTimeout(() => {
            this.#timer = null;
            this.#sent = Date.now();
            this.#socket?.write(encode(FRAME, { cmd: 'SET_ACTIVITY', nonce: randomUUID(), args: { pid: process.pid, activity: this.#activity } }));
        }, wait);
        this.#timer.unref();
    }
}

module.exports = { APP_ID, Discord, describe, encode, isAppId };
