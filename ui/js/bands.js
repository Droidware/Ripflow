// What the equalizer can do: how much louder or quieter each part of the sound gets, in dB, from low to high.
export const FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const PRESETS = {
    default: ['Default', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    bass: ['More bass', [7, 6, 4.5, 2, 0, 0, 0, 0, 0, 0]],
    lessbass: ['Less bass', [-7, -6, -4, -2, 0, 0, 0, 0, 0, 0]],
    treble: ['More treble', [0, 0, 0, 0, 0, 0.5, 2, 4, 5.5, 6.5]],
    voice: ['Voice', [-5, -4, -2, 0, 2, 4, 4.5, 3, 0.5, -1]],
    pop: ['Pop', [-1, 0.5, 2, 3, 2.5, 1, 0, 0.5, 1, 1.5]],
    rock: ['Rock', [5, 4, 2.5, 0.5, -1.5, -1, 1, 3, 4, 4.5]],
    electronic: ['Electronic', [5.5, 5, 2, 0, -2, 0.5, 0.5, 2, 4, 5]],
    hiphop: ['Hip-hop', [6, 5, 2, 2.5, -1, -1, 1, 0, 1.5, 3]],
    jazz: ['Jazz', [3, 2.5, 1, 1.5, -1.5, -1.5, 0, 1.5, 2.5, 3]],
    classical: ['Classical', [3.5, 3, 2, 1.5, -1, -1, 0, 2, 2.5, 3]],
    acoustic: ['Acoustic', [3.5, 3.5, 2.5, 1, 1.5, 1.5, 2.5, 3, 2.5, 1.5]],
    quiet: ['Late night', [-3, -2, 0, 1.5, 2.5, 3, 2.5, 1, -1, -2]],
    small: ['Small speakers', [-6, -2, 4, 3.5, 1.5, 0, 1, 2.5, 3, 2]],
};
export const CUSTOM = 'custom';
export const LIMIT = 12;

export const bandsOf = (settings) => (settings?.equalizer === CUSTOM && settings.bands) || (PRESETS[settings?.equalizer] ?? PRESETS.default)[1];
export const equalizerName = (settings) => (settings.equalizer === CUSTOM ? 'Your own' : (PRESETS[settings.equalizer] ?? PRESETS.default)[0]);
