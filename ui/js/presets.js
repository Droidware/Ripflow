// Presets: choices for a download that can be used again.
import { state } from './app.js';
import { ask, attempt, languageName, openMenu, qualityName, toast } from './dom.js';

export function describeFormat({ kind, height, audioFormat, subtitles }) {
    if (kind === 'audio') return audioFormat.toUpperCase();
    return [qualityName(height), subtitles && `${languageName(subtitles.language)} subtitles`].filter(Boolean).join(', ');
}

// apply(preset) uses one, read() returns the current choices.
export function openPresets(button, { apply, read }) {
    openMenu(button, [
        ...state.settings.presets.map((preset) => ({
            icon: preset.kind === 'audio' ? 'library' : 'video', text: preset.name, run: () => apply(preset),
        })),
        state.settings.presets.length > 0 && null,
        {
            icon: 'preset',
            text: 'Save these choices…',
            async run() {
                const format = read();
                const name = await ask({ title: 'Save as preset', text: describeFormat(format), yes: 'Save', input: `${format.kind === 'audio' ? 'Song' : 'Video'}, ${describeFormat(format)}` });
                if (!name) return;
                await attempt('addPreset', { ...format, name });
                toast(`Saved as ${name}`);
            },
        },
    ]);
}
