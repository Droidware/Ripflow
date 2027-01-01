// Changing the details of many songs and videos at once.
import { call, on } from './app.js';
import { $, choosePicture, coverUrl, plural, toast, uploadPicture } from './dom.js';
import { releaseAny } from './player.js';

const TAGS = ['artist', 'album', 'albumArtist', 'year', 'genre'];
const form = $('bulk-form').elements;
const picture = $('bulk-cover').querySelector('img');
let items = [];
let cover = null;
let before = {};
let saving = false;
let done = () => {};

// onDone is called once they are saved.
export function editMany(next, onDone) {
    items = next;
    done = onDone;
    cover = null;
    picture.hidden = true;
    for (const name of TAGS) {
        const values = new Set(items.map((item) => item[name] ?? ''));
        before[name] = values.size === 1 ? [...values][0] : '';
        form[name].value = before[name];
        form[name].placeholder = values.size > 1 ? 'Different' : '';
        form[name].classList.remove('changed');
    }
    for (const name of ['number', 'lookup', 'rename']) form[name].checked = false;
    $('bulk').dataset.kind = items.every((item) => item.kind === 'video') ? 'video' : 'audio';
    $('bulk-title').textContent = `Edit ${plural(items.length, 'item')}`;
    $('bulk-error').textContent = '';
    $('bulk-progress').textContent = '';
    $('bulk').showModal();
}
// An emptied field is a change too, if it was the same everywhere.
for (const name of TAGS) form[name].addEventListener('input', () => form[name].classList.toggle('changed', form[name].value !== before[name]));

async function useCover(file) {
    if (!file) return;
    try {
        cover = await uploadPicture(file);
        picture.src = coverUrl(cover);
        picture.hidden = false;
    } catch (error) {
        $('bulk-error').textContent = error.message;
    }
}
$('bulk-cover').addEventListener('click', async () => useCover(await choosePicture()));
$('bulk-cover').addEventListener('drop', (event) => useCover(event.dataTransfer.files[0]));
$('bulk').addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });

on('editing', (progress) => { $('bulk-progress').textContent = progress ? `${progress.done} of ${progress.total}` : ''; });

$('bulk-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const tags = Object.fromEntries(TAGS.filter((name) => form[name].value !== before[name]).map((name) => [name, form[name].value]));
    const [number, lookup, rename] = ['number', 'lookup', 'rename'].map((name) => form[name].checked);
    if (!Object.keys(tags).length && !cover && !number && !lookup && !rename) {
        $('bulk').close();
        return;
    }
    const ids = items.map((item) => item.id);
    saving = true;
    $('bulk-save').disabled = true;
    const continuePlaying = await releaseAny(ids);
    try {
        const { changed, failed } = await call('editMany', { ids, tags, cover, number, lookup, rename });
        if (failed.length) {
            $('bulk-error').textContent = `${plural(failed.length, 'file')} could not be changed. ${failed[0].title}: ${failed[0].error}`;
            items = items.filter((item) => failed.some((other) => other.id === item.id));
        } else {
            $('bulk').close();
            done();
        }
        if (changed) toast(`Changed ${plural(changed, 'item')}`);
    } catch (error) {
        $('bulk-error').textContent = error.message;
    }
    saving = false;
    $('bulk-save').disabled = false;
    setTimeout(continuePlaying, 250);
});
