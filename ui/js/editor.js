// Changing the details of something in the library.
import { call } from './app.js';
import { $, artUrl, choosePicture, coverUrl, toast, uploadPicture } from './dom.js';
import { matchButtons } from './get.js';
import { release } from './player.js';

const TAGS = ['title', 'artist', 'album', 'albumArtist', 'year', 'track', 'genre'];
const form = $('editor-form').elements;
const picture = $('editor-cover').querySelector('img');
let item = null;
let cover = null; // Only if another one was chosen

function setCover(src) {
    picture.hidden = !src;
    if (src) picture.src = src;
}

export function edit(next) {
    item = next;
    cover = null;
    for (const name of TAGS) form[name].value = item[name] ?? '';
    form.rename.checked = false;
    setCover(item.hasCover ? artUrl(item) : null);
    $('editor').dataset.kind = item.kind;
    $('editor-matches').replaceChildren();
    $('editor-error').textContent = '';
    $('editor').showModal();
}

async function useCover(file) {
    if (!file) return;
    try {
        cover = await uploadPicture(file);
        setCover(coverUrl(cover));
    } catch (error) {
        $('editor-error').textContent = error.message;
    }
}
$('editor-cover').addEventListener('click', async () => useCover(await choosePicture()));
$('editor-cover').addEventListener('drop', (event) => useCover(event.dataTransfer.files[0]));

$('editor-search').addEventListener('click', async () => {
    const current = item;
    $('editor-search').disabled = true;
    $('editor-error').textContent = '';
    try {
        const { matches } = await call('search', { title: form.title.value, artist: form.artist.value, duration: item.duration });
        if (item !== current) return;
        const songs = matches.filter((song) => song.cover);
        if (!songs.length) $('editor-error').textContent = 'No matching release found.';
        $('editor-matches').replaceChildren(...matchButtons(songs, () => false, (song) => {
            for (const name of TAGS) form[name].value = song[name] ?? '';
            cover = song.cover;
            setCover(coverUrl(cover));
        }));
    } finally {
        $('editor-search').disabled = false;
    }
});

$('editor-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const { id } = item;
    $('editor-save').disabled = true;
    // The file can't be changed while it's playing.
    const continuePlaying = await release(id);
    try {
        const { written } = await call('edit', { id, tags: Object.fromEntries(TAGS.map((name) => [name, form[name].value])), cover, rename: form.rename.checked });
        $('editor').close();
        toast(written ? 'Saved' : 'Saved in Ripflow. This kind of file can not keep the details itself.');
    } catch (error) {
        $('editor-error').textContent = error.message;
    }
    $('editor-save').disabled = false;
    // The library is updated a moment later.
    setTimeout(continuePlaying, 250);
});
