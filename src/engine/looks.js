// One click creative looks, built from the adjustment and filter engines.
import { ADJUSTMENTS, QUICK } from './adjust.js';
import { FILTERS } from './filters.js';

const A = (id) => ADJUSTMENTS.find((a) => a.id === id) || FILTERS.find((f) => f.id === id);
const step = (id, p) => (img) => A(id).apply(img, p);

export const LOOKS = [
  { id: 'vivid', name: 'Vivid', steps: [step('vibrance', { vibrance: 45, saturation: 5 }), step('brightness-contrast', { brightness: 2, contrast: 12 })] },
  { id: 'punch', name: 'Punch', steps: [step('clarity', { amount: 45 }), step('vibrance', { vibrance: 30, saturation: 0 })] },
  {
    id: 'cinematic',
    name: 'Cinematic',
    steps: [
      step('color-balance', { red: -14, green: 0, blue: 18 }),
      step('brightness-contrast', { brightness: -4, contrast: 22 }),
      step('hue-saturation', { hue: 0, saturation: -12, lightness: 0 }),
      step('vignette', { amount: 35, size: 55, feather: 70 }),
    ],
  },
  { id: 'golden', name: 'Golden Hour', steps: [step('temperature', { temperature: 38, tint: -6 }), step('soft-glow', { amount: 25, radius: 16 }), step('vibrance', { vibrance: 20, saturation: 0 })] },
  { id: 'cool', name: 'Cool Breeze', steps: [step('temperature', { temperature: -34, tint: 4 }), step('exposure', { exposure: 0.15, offset: 0, gamma: 1.05 })] },
  {
    id: 'vintage',
    name: 'Vintage',
    steps: [
      step('temperature', { temperature: 26, tint: 8 }),
      step('levels', { inBlack: 0, inWhite: 255, gamma: 1, outBlack: 34, outWhite: 236 }),
      step('hue-saturation', { hue: 0, saturation: -32, lightness: 0 }),
      step('vignette', { amount: 40, size: 45, feather: 70 }),
      step('noise', { amount: 9, mono: 1 }),
    ],
  },
  { id: 'fade', name: 'Matte Fade', steps: [step('levels', { inBlack: 0, inWhite: 255, gamma: 1.05, outBlack: 42, outWhite: 238 }), step('hue-saturation', { hue: 0, saturation: -18, lightness: 0 })] },
  { id: 'dreamy', name: 'Dreamy', steps: [step('soft-glow', { amount: 55, radius: 24 }), step('brightness-contrast', { brightness: 8, contrast: -12 })] },
  { id: 'noir', name: 'Noir', steps: [QUICK.grayscale, step('brightness-contrast', { brightness: -6, contrast: 38 }), step('vignette', { amount: 50, size: 45, feather: 60 })] },
  { id: 'mono', name: 'Mono Film', steps: [QUICK.grayscale, step('brightness-contrast', { brightness: 0, contrast: 16 }), step('noise', { amount: 14, mono: 1 })] },
  { id: 'sepia', name: 'Sepia', steps: [QUICK.sepia, step('vignette', { amount: 25, size: 55, feather: 70 })] },
  { id: 'auto', name: 'Auto Enhance', steps: [QUICK.autoEnhance] },
];

export function applyLook(look, img) {
  look.steps.forEach((s) => s(img));
}
