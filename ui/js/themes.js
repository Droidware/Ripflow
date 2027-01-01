// Turns the chosen theme and accent into the colors of the interface. A theme only says what its background
// and accent are. Everything else is worked out here, so that texts stay readable with any color.
import { on, state } from './app.js';
import { $, ask, attempt, el, icon, openMenu } from './dom.js';

const ORANGE = '#ff7a2f';
const ACCENTS = [ORANGE, '#ff5a5f', '#ff5fa2', '#c17bff', '#7c83ff', '#3f9bff', '#22b8cf', '#2fbf71', '#a3c614', '#ffc12e'];
const INK = '#14171a';
const PAPER = '#f1f3f5';
const root = document.documentElement;

const parts = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
const hex = (rgb) => `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, share) => hex(parts(a).map((part, i) => part + (parts(b)[i] - part) * share));
const brightness = (color) => {
    const [r, g, b] = parts(color).map((part) => part / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
    const [light, dark] = [brightness(a), brightness(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
};
// Moves a color towards another one until it can be read on a background.
function until(color, goal, background, needed) {
    for (let share = 0; share < 1; share += 0.05) if (contrast(mix(color, goal, share), background) >= needed) return mix(color, goal, share);
    return goal;
}

// The colors of a theme. Medium backgrounds become a bit darker or lighter, because nothing is readable on them.
function colorsOf({ background, accent, dark }) {
    const text = dark ? PAPER : INK;
    const bg = until(background, dark ? '#000000' : '#ffffff', text, 10);
    const white = '#ffffff';
    return {
        ...accentOf(accent, mix(bg, white, dark ? 0.1 : 0.6), dark),
        '--bg': bg,
        '--panel': `color-mix(in srgb, ${mix(bg, white, dark ? 0.05 : 0.5)} ${dark ? 68 : 74}%, transparent)`,
        '--raised': mix(bg, white, dark ? 0.1 : 0.8),
        '--muted': mix(text, bg, dark ? 0.3 : 0.28),
    };
}
function accentOf(accent, background, dark) {
    const on = contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : mix(accent, '#000000', 0.9);
    return {
        '--accent': accent,
        '--accent-hover': mix(accent, '#ffffff', 0.14),
        '--on-accent': on,
        '--accent-text': until(accent, dark ? '#ffffff' : '#000000', background, 4.8),
    };
}
const NAMES = ['--bg', '--panel', '--raised', '--muted', '--accent', '--accent-hover', '--on-accent', '--accent-text'];

const system = matchMedia('(prefers-color-scheme: dark)');
let draft = null; // Shown while a theme is being made

function apply() {
    const { settings } = state;
    if (!settings) return;
    const theme = draft ?? settings.themes.find(({ id }) => id === settings.theme);
    const base = theme ? (theme.dark ? 'dark' : 'light') : settings.theme;
    if (base === 'system') delete root.dataset.theme;
    else root.dataset.theme = base;
    const dark = base === 'system' ? system.matches : base === 'dark';
    const accent = (!draft && settings.accent) || theme?.accent;
    const colors = theme ? colorsOf({ ...theme, accent }) : accent ? accentOf(accent, dark ? '#212529' : '#e6e8eb', dark) : {};
    for (const name of NAMES) {
        if (colors[name]) root.style.setProperty(name, colors[name]);
        else root.style.removeProperty(name);
    }
}
system.addEventListener('change', apply);

// --- Choosing one ---
const preview = ({ background, accent }) => el('span', { class: 'theme-preview', style: `--a: ${background}; --b: ${accent}` }, el('i'), el('i'), el('i'));

function themeCard({ id, name, own, ...theme }) {
    const { settings } = state;
    return el('li', {},
        el('button', {
            type: 'button', 'aria-pressed': String(settings.theme === id), onclick: () => attempt('settings', { theme: id, accent: null }),
            oncontextmenu: (event) => { event.preventDefault(); if (own) themeMenu(event, { id, name, ...theme }); },
        }, theme.background ? preview(theme) : el('span', { class: `theme-preview ${id}` }, el('i'), el('i'), el('i')), el('span', { text: name })),
        own && el('button', { type: 'button', class: 'icon', title: 'More', 'aria-label': `More for ${name}`, onclick: (event) => themeMenu(event.currentTarget, { id, name, ...theme }) }, icon('more')));
}
function themeMenu(at, theme) {
    openMenu(at, [
        { icon: 'edit', text: 'Edit', run: () => openMaker(theme) },
        {
            icon: 'trash',
            text: 'Delete theme',
            danger: true,
            async run() { if (await ask({ title: `Delete ${theme.name}?`, yes: 'Delete' })) attempt('removeTheme', { id: theme.id }); },
        },
    ]);
}

function render() {
    const { settings } = state;
    $('themes').replaceChildren(
        ...[['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([id, name]) => themeCard({ id, name })),
        ...settings.themes.map(themeCard),
        el('li', {}, el('button', { type: 'button', onclick: () => openMaker() }, el('span', { class: 'theme-preview new' }, icon('plus')), el('span', { text: 'Make your own' }))),
    );
    const own = settings.themes.find(({ id }) => id === settings.theme)?.accent ?? ORANGE;
    const current = settings.accent ?? own;
    const custom = ![own, ...ACCENTS].includes(current);
    $('accents').replaceChildren(
        ...[own, ...ACCENTS.filter((color) => color !== own)].map((color) => el('button', {
            type: 'button', class: 'dot', style: `--dot: ${color}`, title: color === own ? 'Usual color' : color, 'aria-label': color === own ? 'Usual color' : `Color ${color}`,
            'aria-pressed': String(color === current), onclick: () => attempt('settings', { accent: color === own ? null : color }),
        })),
        el('label', { class: `dot any${custom ? ' chosen' : ''}`, title: 'Any color', style: custom ? `--dot: ${current}` : undefined },
            el('input', {
                type: 'color', value: current, 'aria-label': 'Any color',
                oninput: (event) => { settings.accent = event.target.value; apply(); },
                onchange: (event) => attempt('settings', { accent: event.target.value }),
            })),
    );
}

// --- Making one ---
const form = $('theme-form').elements;
function openMaker(theme = null) {
    const { settings } = state;
    const start = theme ?? settings.themes.find(({ id }) => id === settings.theme) ?? { background: '#131a2b', accent: settings.accent ?? ORANGE };
    $('theme-title').textContent = theme ? 'Edit theme' : 'Make a theme';
    $('theme-maker').dataset.id = theme?.id ?? '';
    form.name.value = theme?.name ?? 'My theme';
    form.background.value = start.background;
    form.accent.value = start.accent;
    $('theme-error').textContent = '';
    showDraft();
    $('theme-maker').showModal();
}
function showDraft() {
    const background = form.background.value;
    draft = { background, accent: form.accent.value, dark: brightness(background) < 0.179 };
    $('theme-sample').replaceChildren(preview(draft));
    apply();
}
for (const input of [form.background, form.accent]) input.addEventListener('input', showDraft);
$('theme-maker').addEventListener('close', () => {
    draft = null;
    apply();
});
$('theme-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await attempt('saveTheme', { id: $('theme-maker').dataset.id, name: form.name.value, background: form.background.value, accent: form.accent.value });
    if (result) $('theme-maker').close();
});

on('settings', () => {
    apply();
    render();
});
