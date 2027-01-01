// Playlists made by the user. They only know the IDs of songs and videos in the library.
const { randomUUID } = require('node:crypto');

const { read, write } = require('./store');

class Playlists {
    #lists = read('playlists.json', []);

    list() {
        return this.#lists.map((list) => ({ ...list, items: list.items.map((entry) => entry.id) }));
    }

    #find(id) {
        const list = this.#lists.find((other) => other.id === id);
        if (!list) throw new Error('This playlist does not exist anymore');
        return list;
    }

    create(name, ids = []) {
        const text = this.#check(name);
        const list = { id: randomUUID(), name: text, created: new Date().toISOString(), items: ids.map((id) => ({ id })) };
        this.#lists.push(list);
        this.#save();
        return list.id;
    }

    rename(id, name) {
        this.#find(id).name = this.#check(name);
        this.#save();
    }

    delete(id) {
        this.#lists = this.#lists.filter((list) => list.id !== id);
        this.#save();
    }

    // Returns how many were added. Those that are in it already are skipped.
    add(id, ids) {
        const list = this.#find(id);
        const known = new Set(list.items.map((entry) => entry.id));
        const added = ids.filter((item) => !known.has(item));
        list.items.push(...added.map((item) => ({ id: item })));
        this.#save();
        return added.length;
    }

    // For downloads, which finish in any order: at is the place in the original list.
    addAt(id, item, at) {
        const list = this.#lists.find((other) => other.id === id);
        if (!list || list.items.some((entry) => entry.id === item)) return;
        const next = list.items.findIndex((entry) => entry.at > at);
        list.items.splice(next < 0 ? list.items.length : next, 0, { id: item, at });
        this.#save();
    }

    removeItem(id, item) {
        const list = this.#find(id);
        list.items = list.items.filter((entry) => entry.id !== item);
        this.#save();
    }

    // Puts an item in front of another one, or at the end.
    move(id, item, before) {
        const list = this.#find(id);
        const entry = list.items.find((other) => other.id === item);
        if (!entry || item === before) return;
        // From now on the order is up to the user.
        list.items = list.items.filter((other) => other !== entry).map((other) => ({ id: other.id }));
        const at = list.items.findIndex((other) => other.id === before);
        list.items.splice(at < 0 ? list.items.length : at, 0, { id: item });
        this.#save();
    }

    // Something in the library was replaced by a newer version, or removed (null).
    replace(changes) {
        let changed = false;
        for (const list of this.#lists) {
            if (!list.items.some((entry) => changes.has(entry.id))) continue;
            changed = true;
            const seen = new Set();
            list.items = list.items.map((entry) => (changes.has(entry.id) ? { ...entry, id: changes.get(entry.id) } : entry))
                .filter((entry) => entry.id && !seen.has(entry.id) && seen.add(entry.id));
        }
        if (changed) this.#save();
    }

    #check(name) {
        const text = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
        if (!text) throw new Error('A playlist needs a name');
        return text;
    }

    #save() {
        write('playlists.json', this.#lists);
    }
}

module.exports = { Playlists };
