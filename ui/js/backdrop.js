// The background takes its picture and color from the artwork.
import { state, on } from './app.js';
import { $, el } from './dom.js';

let shown = null;

// The strongest color of a picture. Gray ones have none.
function colorOf(img) {
    const canvas = el('canvas', { width: 24, height: 24 });
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(img, 0, 0, 24, 24);
    const { data } = context.getImageData(0, 0, 24, 24);
    const hues = Array.from({ length: 24 }, () => ({ weight: 0, x: 0, y: 0, s: 0 }));
    for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
        const max = Math.max(r, g, b);
        const range = max - Math.min(r, g, b);
        if (range < 0.12 || max < 0.15) continue;
        const hue = 60 * (max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4);
        const bin = hues[Math.floor(hue / 15) % 24];
        const angle = (hue * Math.PI) / 180;
        bin.weight += range;
        bin.x += Math.cos(angle) * range;
        bin.y += Math.sin(angle) * range;
        bin.s += (range / max) * range;
    }
    const best = hues.reduce((a, b) => (b.weight > a.weight ? b : a));
    if (best.weight < 6) return null;
    return { hue: Math.round((Math.atan2(best.y, best.x) * 180) / Math.PI + 360) % 360, saturation: Math.round(Math.min(75, (best.s / best.weight) * 100)) };
}

function render() {
    const src = state.settings?.dynamic ? shown : null;
    const box = $('backdrop');
    const current = [...box.children].find((child) => !child.classList.contains('out'));
    if ((current?.dataset.src ?? null) === src) return;

    const fadeOut = (keep) => {
        for (const old of [...box.children].filter((child) => child !== keep)) {
            old.classList.add('out');
            setTimeout(() => old.remove(), 1300);
        }
    };
    const root = document.documentElement.style;
    if (!src) {
        fadeOut();
        root.removeProperty('--tint');
        return;
    }
    const next = el('img', { alt: '', data: { src }, src });
    next.addEventListener('load', () => {
        fadeOut(next);
        const color = colorOf(next);
        if (color) root.setProperty('--tint', `hsl(${color.hue} ${color.saturation}% 50%)`);
        else root.removeProperty('--tint');
    });
    next.addEventListener('error', () => next.remove());
    box.append(next);
}

export function setBackdrop(src) {
    shown = src;
    render();
}
on('settings', render);
