// What was listened to and watched, newest first.
const { read, write } = require('./store');

const LIMIT = 3000;

class History {
    #entries = read('history.json', []);

    list() {
        return this.#entries;
    }

    // The title and artist are kept too, so that an entry still makes sense after its file is gone.
    add({ id, title, artist, kind, duration }, at = new Date()) {
        this.#entries = [{ id, title, artist, kind, duration, at: at.toISOString() }, ...this.#entries].slice(0, LIMIT);
        this.#save();
    }

    remove(at) {
        this.#entries = this.#entries.filter((entry) => entry.at !== at);
        this.#save();
    }

    clear() {
        this.#entries = [];
        this.#save();
    }

    // Something in the library was replaced by a newer version, or removed (null).
    replace(changes) {
        if (!this.#entries.some((entry) => changes.has(entry.id))) return;
        this.#entries = this.#entries.map((entry) => (changes.has(entry.id) ? { ...entry, id: changes.get(entry.id) } : entry));
        this.#save();
    }

    #save() {
        write('history.json', this.#entries);
    }
}

module.exports = { History };
