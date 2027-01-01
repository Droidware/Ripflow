// The equalizer, where people can choose or make a sound they like.
import { on, state } from './app.js';
import { bandsOf, CUSTOM, equalizerName, FREQUENCIES, LIMIT, PRESETS } from './bands.js';
import { $, attempt, el } from './dom.js';
import { applyEqualizer } from './sound.js';

const label = (frequency) => (frequency < 1000 ? String(frequency) : `${frequency / 1000}k`);
const describe = (value) => `${value > 0 ? '+' : ''}${value} dB`;

const sliders = FREQUENCIES.map((frequency) => el('input', {
    type: 'range', min: -LIMIT, max: LIMIT, step: 0.5, 'aria-label': `${label(frequency)} hertz`,
}));
const values = FREQUENCIES.map(() => el('output'));
$('bands').replaceChildren(...sliders.map((slider, i) => el('label', {}, values[i], slider, el('span', { text: label(FREQUENCIES[i]) }))));

function choose(equalizer, bands) {
    // Heard right away, and saved a moment later.
    Object.assign(state.settings, { equalizer, ...(bands ? { bands } : {}) });
    applyEqualizer();
    render();
}
const save = () => attempt('settings', { equalizer: state.settings.equalizer, ...(state.settings.bands ? { bands: state.settings.bands } : {}) });

function render() {
    const { settings } = state;
    const bands = bandsOf(settings);
    bands.forEach((value, i) => {
        sliders[i].value = value;
        sliders[i].style.setProperty('--at', `${((value + LIMIT) / LIMIT) * 50}%`);
        sliders[i].setAttribute('aria-valuetext', describe(value));
        values[i].textContent = value ? describe(value).replace(' dB', '') : '0';
    });
    const names = [...Object.entries(PRESETS).map(([id, [name]]) => [id, name]), ...(settings.bands ? [[CUSTOM, 'Your own']] : [])];
    $('equalizer-presets').replaceChildren(...names.map(([id, name]) => el('label', {},
        el('input', { type: 'radio', name: 'equalizer', value: id, checked: id === settings.equalizer, onchange: () => { choose(id); save(); } }), el('span', { text: name }))));
    $('equalizer-reset').disabled = settings.equalizer === 'default';
    for (const button of document.querySelectorAll('[data-equalizer]')) button.setAttribute('aria-pressed', String(settings.equalizer !== 'default'));
    $('equalizer-name').textContent = equalizerName(settings);
}

sliders.forEach((slider, i) => {
    slider.addEventListener('input', () => {
        const bands = [...bandsOf(state.settings)];
        bands[i] = Number(slider.value);
        choose(CUSTOM, bands);
    });
    slider.addEventListener('change', save);
    slider.addEventListener('dblclick', () => {
        slider.value = 0;
        slider.dispatchEvent(new Event('input'));
        save();
    });
});
$('equalizer-reset').addEventListener('click', () => {
    choose('default');
    save();
});

let shown = '';
on('settings', (settings) => {
    const next = JSON.stringify([settings.equalizer, settings.bands]);
    if (next === shown) return;
    shown = next;
    applyEqualizer();
    render();
});
export const openEqualizer = () => $('equalizer').showModal();
for (const button of document.querySelectorAll('[data-equalizer]')) button.addEventListener('click', openEqualizer);
