// The looks of the app. A theme only has a background and an accent, everything else follows from those.
const THEMES = [
    { id: 'midnight', name: 'Midnight', background: '#000000', accent: '#ff7a2f' },
    { id: 'ocean', name: 'Ocean', background: '#08192a', accent: '#4cc2ff' },
    { id: 'forest', name: 'Forest', background: '#0e1d16', accent: '#63d48e' },
    { id: 'plum', name: 'Plum', background: '#1d1126', accent: '#d48bff' },
    { id: 'cherry', name: 'Cherry', background: '#230e13', accent: '#ff6479' },
    { id: 'sand', name: 'Sand', background: '#ece2d2', accent: '#c2571c' },
    { id: 'rose', name: 'Rose', background: '#f5dfe5', accent: '#d8336f' },
    { id: 'mint', name: 'Mint', background: '#dceee6', accent: '#118a60' },
];
const SIMPLE = ['system', 'light', 'dark'];

const isColor = (color) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);

// How bright a color looks, from 0 to 1.
function brightness(color) {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
        .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// Whether white text is easier to read on it than black text.
const isDark = (color) => brightness(color) < 0.179;

const withText = (theme) => ({ ...theme, dark: isDark(theme.background) });

// What the system has to know: 'system', 'light' or 'dark', and the background if it's not the usual one.
function lookOf({ theme, themes }) {
    const found = [...THEMES, ...themes].find((other) => other.id === theme);
    return found ? { base: isDark(found.background) ? 'dark' : 'light', background: found.background } : { base: theme, background: null };
}

module.exports = { THEMES: THEMES.map(withText), SIMPLE, isColor, isDark, lookOf, withText };
