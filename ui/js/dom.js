// Small helpers for building the page.
import { call } from './app.js';

export const $ = (id) => document.getElementById(id);

// el('li', { class: 'x', text: 'Hi', onclick }, child, ...)
export function el(tag, options = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(options)) {
        if (value === undefined || value === null || value === false) continue;
        if (name === 'text') node.textContent = value;
        else if (name === 'style') node.style.cssText = value; // The attribute isn't allowed here
        else if (name === 'data') Object.assign(node.dataset, value);
        else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
        else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
    return node;
}

export function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
}

export const iconButton = (name, label, onclick, options = {}) => el('button', { type: 'button', class: 'icon', title: label, 'aria-label': label, onclick, ...options }, icon(name));

export function setIcon(button, name, label) {
    if (button.dataset.icon !== name) {
        button.dataset.icon = name;
        button.replaceChildren(icon(name));
    }
    button.title = label;
    button.setAttribute('aria-label', label);
}

// A picture that can't be loaded makes room for the symbol behind it.
export const image = (src) => el('img', { src, alt: '', loading: 'lazy', draggable: 'false', onerror: (event) => event.target.remove() });

// --- Covers ---
export const coverUrl = (src) => `/cover?src=${encodeURIComponent(src)}`;
export const smaller = (src) => src.replace('/1000x1000bb.', '/200x200bb.').replace('/maxresdefault.', '/mqdefault.').replace(/(sndcdn\.com\/.+)-(original|t500x500)\./, '$1-t200x200.');
export const thumbnail = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
// A small picture of something that isn't in the library, or a symbol if there is none.
export const picture = (src, symbol = 'library') => el('span', { class: 'picture' }, icon(symbol), src && image(coverUrl(smaller(src))));
export const artUrl = (item) => `/art/${item.id}?v=${item.edited ?? 0}`;

// The cover of something in the library, or a symbol if there is none.
export const art = (item, className = 'cover') => el('span', { class: className }, icon(item.kind === 'video' ? 'video' : item.podcast ? 'podcasts' : 'library'), item.hasCover && image(artUrl(item)));

export async function uploadPicture(file) {
    if (!file.type.startsWith('image/')) throw new Error('That is not a picture');
    return (await call('upload', { data: new Uint8Array(await file.arrayBuffer()) })).cover;
}

export function choosePicture() {
    return new Promise((resolve) => {
        const input = $('picture');
        input.value = '';
        input.onchange = () => resolve(input.files[0] ?? null);
        input.click();
    });
}

// --- Texts ---
export function formatTime(seconds) {
    const total = Math.round(seconds);
    const parts = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
    if (!parts[0]) parts.shift();
    return parts.map((part, i) => (i ? String(part).padStart(2, '0') : part)).join(':');
}

// "1:05" or "65" to seconds, null if it's something else.
export function parseTime(text) {
    if (!/^\d+(:\d{1,2}){0,2}(\.\d)?$/.test(text.trim())) return null;
    return text.trim().split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

export function formatSize(bytes) {
    if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`;
    if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
    if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
    return `${Math.ceil(bytes / 1e3)} KB`;
}

export function formatDate(date) {
    const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5);
    if (days <= 0) return new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (days === 1) return 'Yesterday';
    return new Date(date).toLocaleDateString([], { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined });
}

export const plural = (count, one) => `${count} ${count === 1 ? one : `${one}s`}`;
export const qualityName = (height) => (height ? { 2160: '4K', 4320: '8K' }[height] ?? `${height}p` : 'Best quality');

const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
export function languageName(code) {
    try {
        return names.of(code);
    } catch {
        return code;
    }
}

// --- Messages ---
export function toast(text, action, onAction) {
    const node = el('div', { class: 'toast' }, el('span', { text }));
    const close = () => {
        node.classList.add('out');
        setTimeout(() => node.remove(), 250);
    };
    if (action) {
        node.append(el('button', { type: 'button', text: action, onclick: () => { close(); onAction(); } }));
        node.append(iconButton('close', 'Dismiss', close));
    }
    $('toasts').replaceChildren(...[...$('toasts').children].slice(-2), node);
    setTimeout(close, action ? 9000 : 3500);
}

// Runs something in the app and shows what went wrong.
export const attempt = (name, body) => call(name, body).catch((error) => { toast(error.message); });

// Resolves to true, the text that was entered, or null.
export function ask({ title, text = '', yes, input }) {
    $('ask-title').textContent = title;
    $('ask-text').textContent = text;
    $('ask-text').hidden = !text;
    $('ask-input').hidden = input === undefined;
    $('ask-input').value = input ?? '';
    $('ask-yes').textContent = yes;
    const dialog = $('ask');
    dialog.returnValue = '';
    dialog.showModal();
    if (input === undefined) $('ask-yes').focus();
    else $('ask-input').select();
    return new Promise((resolve) => {
        dialog.querySelector('form').onsubmit = () => { dialog.returnValue = 'yes'; };
        dialog.addEventListener('close', () => {
            const confirmed = dialog.returnValue === 'yes';
            resolve(!confirmed ? null : input === undefined ? true : $('ask-input').value.trim() || null);
        }, { once: true });
    });
}

// --- Menus ---
// items: { icon, text, run, on } or null for a line. at: an element or a mouse event.
export function openMenu(at, items) {
    const menu = $('menu');
    menu.replaceChildren(...items.filter((item) => item !== false).map((item) => (item
        ? el('button', {
            type: 'button', role: 'menuitem', class: item.danger && 'danger', onclick: () => { menu.hidePopover(); item.run(); },
        }, icon(item.icon), el('span', { text: item.text }))
        : el('hr'))));
    menu.showPopover();
    const box = at instanceof Element ? at.getBoundingClientRect() : { left: at.clientX, right: at.clientX, top: at.clientY, bottom: at.clientY };
    const left = Math.min(box.left, innerWidth - menu.offsetWidth - 10);
    const below = box.bottom + 6 + menu.offsetHeight < innerHeight;
    menu.style.left = `${Math.max(10, left)}px`;
    menu.style.top = `${below ? box.bottom + 6 : Math.max(10, box.top - menu.offsetHeight - 6)}px`;
    menu.querySelector('button')?.focus();
}

$('menu').addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const buttons = [...$('menu').querySelectorAll('button')];
    const step = event.key === 'ArrowDown' ? 1 : -1;
    buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length).focus();
});

// --- Dialogs ---
// Clicking next to a dialog closes it.
for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('mousedown', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('click', (event) => { if (event.target.closest('[data-close]')) dialog.close(); });
}

// --- Lists that can be sorted by dragging, or with Alt and the arrow keys ---
export const DRAG_TYPE = 'application/x-ripflow';

// Rows need data-id and draggable. onMove(id, before) gets null to move something to the end.
export function sortable(list, onMove) {
    let dragged = null;
    const clear = () => { for (const row of list.children) row.classList.remove('before', 'after', 'dragged'); };
    const canMove = (row) => row?.draggable;

    function target(event) {
        const rows = [...list.children].filter((row) => canMove(row) && row !== dragged);
        const next = rows.find((row) => {
            const box = row.getBoundingClientRect();
            return event.clientY < box.top + box.height / 2;
        });
        return { next: next ?? null, last: rows.at(-1) };
    }

    list.addEventListener('dragstart', (event) => {
        const row = event.target.closest('li');
        if (!canMove(row)) return;
        dragged = row;
        event.dataTransfer.setData(DRAG_TYPE, row.dataset.id);
        event.dataTransfer.effectAllowed = 'move';
        requestAnimationFrame(() => row.classList.add('dragged'));
    });
    list.addEventListener('dragover', (event) => {
        if (!dragged) return;
        event.preventDefault();
        const { next, last } = target(event);
        for (const row of list.children) row.classList.remove('before', 'after');
        if (next) next.classList.add('before');
        else last?.classList.add('after');
    });
    list.addEventListener('drop', (event) => {
        if (!dragged) return;
        event.preventDefault();
        const { next } = target(event);
        onMove(dragged.dataset.id, next?.dataset.id ?? null);
    });
    list.addEventListener('dragend', () => {
        dragged = null;
        clear();
    });
    list.addEventListener('keydown', (event) => {
        const row = event.target.closest('li');
        if (!event.altKey || !canMove(row) || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const rows = [...list.children].filter(canMove);
        const at = rows.indexOf(row);
        if (event.key === 'ArrowUp' ? at === 0 : at === rows.length - 1) return;
        const { id } = row.dataset;
        onMove(id, (event.key === 'ArrowUp' ? rows[at - 1] : rows[at + 2])?.dataset.id ?? null);
        setTimeout(() => list.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus(), 160);
    });
}
