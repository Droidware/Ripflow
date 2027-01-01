// Files and folders that are already there: adding them, dropping them, and watching folders.
import { call, on, state } from './app.js';
import { stageFiles } from './convert.js';
import { $, attempt, DRAG_TYPE, el, icon, iconButton, openMenu, plural, toast } from './dom.js';
import { find } from './get.js';
import { current } from './views.js';

async function importPaths(paths) {
    if (!paths.length) return;
    try {
        const { added, known, failed } = await call('importFiles', { paths });
        toast([
            added ? `Added ${plural(added, 'file')}` : known ? 'Everything in there is in your library already' : 'Nothing was added',
            added && known && `${known} were there already`,
            failed && `${failed} could not be read`,
        ].filter(Boolean).join(', '));
    } catch (error) {
        toast(error.message);
    }
}

const addFiles = async () => importPaths((await call('chooseFiles')).paths);
async function addFolder() {
    const { folder } = await call('chooseFolder', { start: null });
    if (folder) importPaths([folder]);
}
async function watchFolder() {
    const { folder } = await call('chooseFolder', { start: null });
    if (!folder) return;
    try {
        await call('watch', { path: folder });
        toast('New songs and videos in there will show up in your library');
    } catch (error) {
        toast(error.message);
    }
}

$('import').addEventListener('click', () => {
    const gone = state.library.filter((item) => item.missing && !item.offline).map((item) => item.id);
    openMenu($('import'), [
        { icon: 'library', text: 'Add files…', run: addFiles },
        { icon: 'folder', text: 'Add a folder…', run: addFolder },
        { icon: 'watch', text: 'Watch a folder…', run: watchFolder },
        gone.length > 0 && null,
        gone.length > 0 && { icon: 'close', text: `Remove ${plural(gone.length, 'missing file')} from the list`, run: () => attempt('forget', { ids: gone }) },
    ]);
});
$('add-folder').addEventListener('click', watchFolder);

on('folders', ({ folders, progress }) => {
    $('importing').hidden = !progress;
    if (progress) {
        $('importing-text').textContent = `${progress.done} of ${plural(progress.total, 'file')}`;
        $('importing-bar').value = progress.done / progress.total;
    }
    $('folder-list').replaceChildren(...folders.map(({ id, path, error }) => el('li', {},
        icon('folder'),
        el('strong', { text: path, title: path }),
        el('span', { text: error ?? '' }),
        iconButton('retry', 'Look for new files now', () => attempt('scan', { id })),
        iconButton('close', `Stop watching ${path}`, () => attempt('unwatch', { id })))));
});

// --- Dropping links and files anywhere ---
let depth = 0;
const isOwn = ({ dataTransfer }) => dataTransfer.types.includes(DRAG_TYPE);
const hasFiles = ({ dataTransfer }) => dataTransfer.types.includes('Files');
// Pictures are dropped on covers, which need to stay visible.
const isPicture = ({ dataTransfer }) => [...dataTransfer.items].length > 0 && [...dataTransfer.items].every((item) => item.type.startsWith('image/'));
const isBusy = () => document.querySelector('dialog[open]') !== null;

function setDepth(next, event) {
    depth = Math.max(0, next);
    if (depth) $('drop').textContent = !hasFiles(event) ? 'Drop the link' : current.view === 'convert' ? 'Drop to convert' : 'Drop to add to your library';
    document.body.classList.toggle('dropping', depth > 0);
}
const counts = (event) => !isOwn(event) && !isBusy() && !isPicture(event);
document.addEventListener('dragenter', (event) => { if (counts(event)) setDepth(depth + 1, event); });
document.addEventListener('dragleave', (event) => { if (counts(event)) setDepth(depth - 1, event); });
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => {
    event.preventDefault();
    const wanted = counts(event);
    setDepth(0);
    if (!wanted) return;
    if (hasFiles(event)) {
        const paths = [...event.dataTransfer.files].map((file) => window.ripflow.pathOf(file)).filter(Boolean);
        if (current.view === 'convert') stageFiles(paths);
        else importPaths(paths);
        return;
    }
    const text = (event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text'))
        .split('\n').filter((line) => !line.startsWith('#')).join('\n').trim();
    if (text) find(text);
});
