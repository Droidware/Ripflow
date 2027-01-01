// What all parts of the interface share: talking to the app, and its current state.
export const state = {
    state: { setup: { state: 'working' } },
    settings: null,
    library: [],
    jobs: [],
    progress: {},
    playlists: [],
    history: [],
    discord: { state: 'off' },
    podcasts: [],
    folders: { folders: [], progress: null },
    conversions: [],
    spotify: { state: 'off', player: { state: 'off' } },
    spotifyNow: { item: null, queue: [] },
};

const handlers = new Map();
export function on(topic, handler) {
    handlers.set(topic, [...(handlers.get(topic) ?? []), handler]);
}
export function emit(topic, data) {
    if (topic in state) state[topic] = data;
    for (const handler of handlers.get(topic) ?? []) handler(data);
}

export async function call(name, body) {
    const { result, error } = await window.ripflow.call(name, body);
    if (error !== undefined) throw new Error(error);
    return result;
}

export async function connect() {
    window.ripflow.listen(emit);
    for (const [topic, data] of Object.entries(await call('hello'))) emit(topic, data);
}

export const isWaiting = (job) => ['queued', 'running', 'paused'].includes(job.state);

// Whether this was downloaded before as a whole, and the file is still there. On a drive that isn't
// connected right now, it most likely is.
export const findSaved = (id, kind) => state.library.find((item) => item.videoId === id && item.kind === kind && !item.section && (!item.missing || item.offline));
export const findItem = (id) => state.library.find((item) => item.id === id);

// Remembers choices that only matter to the interface.
export function remember(name, value) {
    if (value === undefined) return JSON.parse(localStorage.getItem(name) ?? 'null');
    localStorage.setItem(name, JSON.stringify(value));
    return value;
}
