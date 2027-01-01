// The user's Spotify account, through the official Web API. Everybody uses an app of their own there,
// which only has an ID and no secret.
const { createHash, randomBytes } = require('node:crypto');
const { EventEmitter } = require('node:events');
const http = require('node:http');

const { read, write } = require('./store');

const SIGN_IN = process.env.RIPFLOW_SPOTIFY ?? 'https://accounts.spotify.com';
const API = process.env.RIPFLOW_SPOTIFY ? `${process.env.RIPFLOW_SPOTIFY}/v1` : 'https://api.spotify.com/v1';
const FILE = 'spotify.json';
// What the user has to enter at Spotify. The port may be another one in the end, Spotify allows that.
const CALLBACK = '/callback';
const SCOPES = [
    'playlist-read-private', 'playlist-read-collaborative', 'user-library-read', 'user-library-modify',
    'user-read-playback-state', 'user-modify-playback-state',
];
const PATIENCE = 10 * 60 * 1000; // For signing in
const TIMEOUT = 15_000;
const KEPT = 5 * 60 * 1000;
const LONGEST_WAIT = 10; // Seconds

const page = (title, text) => `<!doctype html><meta charset="utf-8"><title>Ripflow</title><style>body{display:grid;place-content:center;height:100vh;margin:0;text-align:center;font:17px system-ui;color-scheme:light dark}h1{font-size:30px;margin:0 0 8px}p{margin:0;opacity:.7}</style><h1>${title}</h1><p>${text}</p>`;

class SpotifyError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

// Emits 'change' with its status, and 'done' after signing in.
class Account extends EventEmitter {
    #data = { clientId: '', user: null, token: null, ...read(FILE, {}) };
    #access = null; // { token, until }
    #refreshing = null;
    #server = null;
    #timer = null;
    #error = null;
    #cache = new Map();
    #system;

    // open shows an address in the browser. protect and unprotect keep others from reading the token.
    constructor({ open, protect = (text) => text, unprotect = (text) => text }) {
        super();
        this.#system = { open, protect, unprotect };
    }

    get status() {
        const { clientId, user, token } = this.#data;
        return { clientId, user, state: token ? 'on' : this.#server ? 'waiting' : 'off', error: this.#error };
    }

    setClientId(text) {
        const id = String(text ?? '').trim();
        if (!/^[0-9a-f]{32}$/i.test(id)) throw new Error('A client ID has 32 letters and numbers');
        if (id === this.#data.clientId) return;
        this.#forget();
        this.#save({ clientId: id });
    }

    // Opens Spotify in the browser, which sends the user back to a small server here.
    async signIn() {
        if (!this.#data.clientId) throw new Error('Enter your client ID first');
        this.#stopWaiting();
        const verifier = randomBytes(48).toString('base64url');
        const state = randomBytes(16).toString('hex');
        const server = http.createServer(async (request, response) => {
            const url = new URL(request.url, 'http://127.0.0.1');
            // Anything else on this computer could call this too, but doesn't know the state.
            if (url.pathname !== CALLBACK || url.searchParams.get('state') !== state) {
                response.writeHead(404).end();
                return;
            }
            const answer = (title, text) => response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' }).end(page(title, text));
            try {
                const code = url.searchParams.get('code');
                if (!code) throw new Error(url.searchParams.get('error') === 'access_denied' ? 'You did not allow it at Spotify' : 'Spotify did not allow it');
                this.#keep(await this.#getToken({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }));
                const user = await this.get('/me');
                this.#save({ user: { id: user.id, name: user.display_name || user.id } });
                this.#error = null;
                answer('Connected', 'You can close this page and go back to Ripflow.');
                this.#stopWaiting();
                this.emit('done');
            } catch (error) {
                this.#forget();
                this.#error = error.message;
                answer('That did not work', 'Go back to Ripflow to see why.');
                this.#stopWaiting();
            }
        });
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        const redirect = `http://127.0.0.1:${server.address().port}${CALLBACK}`;
        this.#server = server;
        this.#error = null;
        this.#timer = setTimeout(() => this.#stopWaiting(), PATIENCE);
        this.#timer.unref();
        this.emit('change');
        await this.#system.open(`${SIGN_IN}/authorize?${new URLSearchParams({
            client_id: this.#data.clientId,
            response_type: 'code',
            redirect_uri: redirect,
            state,
            scope: SCOPES.join(' '),
            code_challenge_method: 'S256',
            code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        })}`);
    }

    // Forgets everything, also the client ID.
    reset() {
        this.#error = null;
        this.#stopWaiting();
        this.#forget();
        this.#save({ clientId: '' });
    }

    close() {
        clearTimeout(this.#timer);
        this.#server?.close();
    }

    // Answers are kept for a while, because Spotify counts how much is asked for.
    async get(path, { fresh = false } = {}) {
        const known = this.#cache.get(path);
        if (!fresh && known && known.until > Date.now()) return known.data;
        const data = await this.#request('GET', path);
        this.#cache.set(path, { data, until: Date.now() + KEPT });
        if (this.#cache.size > 200) this.#cache.delete(this.#cache.keys().next().value);
        return data;
    }

    send(method, path, body) {
        return this.#request(method, path, body);
    }

    // After something was changed there.
    forgetAnswers(start) {
        for (const path of this.#cache.keys()) if (path.startsWith(start)) this.#cache.delete(path);
    }

    async #request(method, path, body, tries = 2) {
        const token = await this.#getAccess();
        const res = await this.#fetch(`${API}${path}`, {
            method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
        });
        if (res.ok) {
            const text = await res.text();
            // Commands for the player are answered with nothing, or with something that isn't JSON.
            return method === 'GET' && text ? JSON.parse(text) : null;
        }
        const { error } = await res.json().catch(() => ({}));
        if (res.status === 401 && tries) {
            if (this.#access?.token === token) this.#access = null;
            return this.#request(method, path, body, 0);
        }
        const wait = Number(res.headers.get('retry-after')) || 1;
        if (res.status === 429 && error?.reason !== 'QUOTA_EXCEEDED' && wait <= LONGEST_WAIT && tries) {
            await new Promise((resolve) => { setTimeout(resolve, wait * 1000); });
            return this.#request(method, path, body, tries - 1);
        }
        throw new SpotifyError(this.#explain(res.status, error), res.status);
    }

    #explain(status, error) {
        if (status === 401) return 'Spotify did not accept this. Sign in again.';
        if (status === 403) return error?.reason === 'PREMIUM_REQUIRED' || /premium/i.test(error?.message ?? '') ? 'Spotify only allows this with Premium' : `Spotify did not allow this${error?.message ? `: ${error.message}` : ''}`;
        if (status === 404) return 'Spotify can not find this, or does not show it in other apps';
        if (status === 429) return 'That was too much for Spotify at once. Try again in a while.';
        return `Spotify has a problem right now (${status})`;
    }

    async #fetch(url, options) {
        try {
            return await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT) });
        } catch {
            throw new SpotifyError('Spotify can not be reached right now');
        }
    }

    async #getToken(fields) {
        const res = await this.#fetch(`${SIGN_IN}/api/token`, { method: 'POST', body: new URLSearchParams({ ...fields, client_id: this.#data.clientId }) });
        const answer = await res.json().catch(() => ({}));
        if (res.ok) return answer;
        if (answer.error === 'invalid_client') throw new SpotifyError('Spotify does not know this client ID', res.status);
        throw Object.assign(new SpotifyError('Spotify did not accept this. Sign in again.', res.status), { ended: answer.error === 'invalid_grant' });
    }

    // Several requests at the same time must not all ask for a new token, because each one ends the other.
    async #getAccess() {
        if (this.#access && this.#access.until > Date.now()) return this.#access.token;
        if (!this.#data.token) throw new SpotifyError('Connect Spotify first', 401);
        this.#refreshing ??= this.#refresh().finally(() => { this.#refreshing = null; });
        return this.#refreshing;
    }

    async #refresh() {
        const { token } = this.#data;
        let secret;
        try {
            secret = this.#system.unprotect(token);
        } catch {
            // Written on another computer, or by another user.
            this.#forget();
            throw new SpotifyError('Sign in to Spotify again', 401);
        }
        try {
            const answer = await this.#getToken({ grant_type: 'refresh_token', refresh_token: secret });
            // Signed out in the meantime
            if (this.#data.token !== token) throw new SpotifyError('Connect Spotify first', 401);
            this.#keep(answer);
            return this.#access.token;
        } catch (error) {
            // It ends after half a year, or when the user removes the app at Spotify.
            if (error.ended) {
                this.#forget();
                this.#error = 'Spotify wants you to sign in again. It does that every six months.';
                this.emit('change');
            }
            throw error;
        }
    }

    #keep({ access_token: token, expires_in: seconds, refresh_token: next }) {
        this.#access = { token, until: Date.now() + (seconds - 60) * 1000 };
        if (next) this.#save({ token: this.#system.protect(next) });
    }

    #forget() {
        this.#access = null;
        this.#cache.clear();
        this.#save({ user: null, token: null });
    }

    #stopWaiting() {
        clearTimeout(this.#timer);
        this.#server?.close();
        this.#server = null;
        this.emit('change');
    }

    #save(changes) {
        this.#data = { ...this.#data, ...changes };
        write(FILE, this.#data);
        this.emit('change');
    }
}

module.exports = { Account, SpotifyError };
