require('./helpers/setup');
const assert = require('node:assert');
const test = require('node:test');
const { Playlists } = require('../src/playlists');

test('keeps playlists in the order of the user', () => {
    const lists = new Playlists();
    const id = lists.create('  Road   trip ', ['a', 'b']);
    assert.strictEqual(lists.add(id, ['b', 'c']), 1);
    lists.move(id, 'c', 'a');
    lists.move(id, 'a');
    lists.rename(id, 'Trip');
    const [list] = new Playlists().list();
    assert.deepStrictEqual([list.name, list.items], ['Trip', ['c', 'b', 'a']]);
    lists.removeItem(id, 'b');
    assert.deepStrictEqual(lists.list()[0].items, ['c', 'a']);
    assert.throws(() => lists.create(' '), /name/);
    assert.throws(() => lists.add('nope', ['a']), /not exist/);
    lists.delete(id);
    assert.deepStrictEqual(new Playlists().list(), []);
});

test('downloads arrive in the order of the original list', () => {
    const lists = new Playlists();
    const id = lists.create('List');
    for (const [item, at] of [['c', 2], ['a', 0], ['d', 3], ['b', 1], ['b', 1]]) lists.addAt(id, item, at);
    lists.addAt('deleted', 'x', 0);
    assert.deepStrictEqual(lists.list()[0].items, ['a', 'b', 'c', 'd']);
});

test('follows the library', () => {
    const lists = new Playlists();
    const id = lists.create('Changes', ['a', 'b', 'c']);
    lists.replace(new Map([['a', 'new'], ['b', null]]));
    assert.deepStrictEqual(lists.list().find((list) => list.id === id).items, ['new', 'c']);
});
