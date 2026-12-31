import { call, connect, emit } from './app.js';
import { renderHistory } from './downloads.js';
import './editor.js';
import './get.js';
import './library.js';
import './settings.js';
import './shortcuts.js';
import './storage.js';
import { onView } from './views.js';

onView(({ view }) => { if (view === 'downloads') renderHistory(); });
document.querySelector('[data-view="get"]').setAttribute('aria-current', 'page');
await connect();
document.body.classList.add('ready');
const { link } = await call('ready');
if (link) emit('link', link);
