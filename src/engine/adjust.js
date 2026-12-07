// Tonal and color adjustments. Every apply(img, p) works in place on an ImageData.

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function lut(fn) {
  const t = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) t[i] = clamp(Math.round(fn(i)));
  return t;
}

function applyLut(d, tr, tg = tr, tb = tr) {
  for (let i = 0; i < d.length; i += 4) {
    d[i] = tr[d[i]];
    d[i + 1] = tg[d[i + 1]];
    d[i + 2] = tb[d[i + 2]];
  }
}

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const dd = max - min;
    s = l > 0.5 ? dd / (2 - max - min) : dd / (max + min);
    if (max === r) h = (g - b) / dd + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / dd + 2;
    else h = (r - g) / dd + 4;
    h /= 6;
  }
  return [h, s, l];
}

function hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

export function hslToRgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255];
}

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export const ADJUSTMENTS = [
  {
    id: 'brightness-contrast',
    name: 'Brightness and Contrast',
    params: [
      { id: 'brightness', label: 'Brightness', min: -100, max: 100, value: 0 },
      { id: 'contrast', label: 'Contrast', min: -100, max: 100, value: 0 },
    ],
    apply(img, p) {
      const c = p.contrast * 2.55;
      const f = (259 * (c + 255)) / (255 * (259 - c));
      const b = p.brightness * 1.5;
      applyLut(img.data, lut((v) => (v - 128) * f + 128 + b));
    },
  },
  {
    id: 'hue-saturation',
    name: 'Hue and Saturation',
    params: [
      { id: 'hue', label: 'Hue', min: -180, max: 180, value: 0, unit: '°' },
      { id: 'saturation', label: 'Saturation', min: -100, max: 100, value: 0 },
      { id: 'lightness', label: 'Lightness', min: -100, max: 100, value: 0 },
    ],
    apply(img, p) {
      const d = img.data;
      const hs = p.hue / 360;
      const sf = 1 + p.saturation / 100;
      const lf = p.lightness / 100;
      for (let i = 0; i < d.length; i += 4) {
        let [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
        h = (h + hs + 1) % 1;
        s = Math.min(1, Math.max(0, s * sf));
        l = lf > 0 ? l + (1 - l) * lf : l * (1 + lf);
        const [r, g, b] = hslToRgb(h, s, l);
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
    },
  },
  {
    id: 'vibrance',
    name: 'Vibrance',
    params: [
      { id: 'vibrance', label: 'Vibrance', min: -100, max: 100, value: 30 },
      { id: 'saturation', label: 'Saturation', min: -100, max: 100, value: 0 },
    ],
    apply(img, p) {
      const d = img.data;
      const vib = p.vibrance / 100;
      const sat = p.saturation / 100;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const cur = (mx - mn) / 255;
        const f = 1 + sat + vib * (1 - cur) * 1.2;
        const L = luma(r, g, b);
        d[i] = L + (r - L) * f;
        d[i + 1] = L + (g - L) * f;
        d[i + 2] = L + (b - L) * f;
      }
    },
  },
  {
    id: 'exposure',
    name: 'Exposure',
    params: [
      { id: 'exposure', label: 'Exposure', min: -3, max: 3, step: 0.05, value: 0, unit: ' EV' },
      { id: 'offset', label: 'Offset', min: -50, max: 50, value: 0 },
      { id: 'gamma', label: 'Gamma', min: 0.2, max: 3, step: 0.01, value: 1 },
    ],
    apply(img, p) {
      const m = 2 ** p.exposure;
      applyLut(img.data, lut((v) => 255 * ((Math.min(1, Math.max(0, (v * m + p.offset) / 255))) ** (1 / p.gamma))));
    },
  },
  {
    id: 'shadows-highlights',
    name: 'Shadows and Highlights',
    params: [
      { id: 'shadows', label: 'Lift shadows', min: 0, max: 100, value: 35 },
      { id: 'highlights', label: 'Recover highlights', min: 0, max: 100, value: 20 },
    ],
    apply(img, p) {
      const d = img.data;
      const sh = (p.shadows / 100) * 110;
      const hi = (p.highlights / 100) * 110;
      for (let i = 0; i < d.length; i += 4) {
        const L = luma(d[i], d[i + 1], d[i + 2]) / 255;
        const ws = (1 - L) ** 3;
        const wh = L ** 3;
        const delta = sh * ws - hi * wh;
        d[i] += delta; d[i + 1] += delta; d[i + 2] += delta;
      }
    },
  },
  {
    id: 'temperature',
    name: 'Temperature and Tint',
    params: [
      { id: 'temperature', label: 'Temperature', min: -100, max: 100, value: 0 },
      { id: 'tint', label: 'Tint', min: -100, max: 100, value: 0 },
    ],
    apply(img, p) {
      const t = p.temperature * 0.45;
      const n = p.tint * 0.4;
      applyLut(img.data, lut((v) => v + t), lut((v) => v - n), lut((v) => v - t));
    },
  },
  {
    id: 'levels',
    name: 'Levels',
    params: [
      { id: 'inBlack', label: 'Input black', min: 0, max: 253, value: 0 },
      { id: 'inWhite', label: 'Input white', min: 2, max: 255, value: 255 },
      { id: 'gamma', label: 'Midtones', min: 0.1, max: 4, step: 0.01, value: 1 },
      { id: 'outBlack', label: 'Output black', min: 0, max: 255, value: 0 },
      { id: 'outWhite', label: 'Output white', min: 0, max: 255, value: 255 },
    ],
    apply(img, p) {
      const range = Math.max(1, p.inWhite - p.inBlack);
      applyLut(img.data, lut((v) => {
        const n = Math.min(1, Math.max(0, (v - p.inBlack) / range)) ** (1 / p.gamma);
        return p.outBlack + n * (p.outWhite - p.outBlack);
      }));
    },
  },
  {
    id: 'color-balance',
    name: 'Color Balance',
    params: [
      { id: 'red', label: 'Cyan to Red', min: -100, max: 100, value: 0 },
      { id: 'green', label: 'Magenta to Green', min: -100, max: 100, value: 0 },
      { id: 'blue', label: 'Yellow to Blue', min: -100, max: 100, value: 0 },
    ],
    apply(img, p) {
      const mid = (v, a) => v + a * 0.6 * Math.sin((v / 255) * Math.PI);
      applyLut(img.data, lut((v) => mid(v, p.red)), lut((v) => mid(v, p.green)), lut((v) => mid(v, p.blue)));
    },
  },
  {
    id: 'posterize',
    name: 'Posterize',
    params: [{ id: 'levels', label: 'Levels', min: 2, max: 32, value: 6 }],
    apply(img, p) {
      const n = p.levels - 1;
      applyLut(img.data, lut((v) => Math.round((v / 255) * n) * (255 / n)));
    },
  },
  {
    id: 'threshold',
    name: 'Threshold',
    params: [{ id: 'level', label: 'Level', min: 1, max: 254, value: 128 }],
    apply(img, p) {
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = luma(d[i], d[i + 1], d[i + 2]) >= p.level ? 255 : 0;
        d[i] = v; d[i + 1] = v; d[i + 2] = v;
      }
    },
  },
];

// One click adjustments with no dialog.
export const QUICK = {
  invert(img) {
    applyLut(img.data, lut((v) => 255 - v));
  },
  grayscale(img) {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = luma(d[i], d[i + 1], d[i + 2]);
      d[i] = v; d[i + 1] = v; d[i + 2] = v;
    }
  },
  sepia(img) {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
      d[i] = 0.393 * r + 0.769 * g + 0.189 * b;
      d[i + 1] = 0.349 * r + 0.686 * g + 0.168 * b;
      d[i + 2] = 0.272 * r + 0.534 * g + 0.131 * b;
    }
  },
  // Per channel histogram stretch with a small clip, then a gentle vibrance lift.
  autoEnhance(img) {
    const d = img.data;
    const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    let count = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++;
      count++;
    }
    if (!count) return;
    const clip = count * 0.005;
    const tables = hist.map((h) => {
      let lo = 0; let hi = 255; let acc = 0;
      while (lo < 255 && (acc += h[lo]) < clip) lo++;
      acc = 0;
      while (hi > 0 && (acc += h[hi]) < clip) hi--;
      if (hi - lo < 10) return lut((v) => v);
      return lut((v) => ((v - lo) / (hi - lo)) * 255);
    });
    applyLut(d, tables[0], tables[1], tables[2]);
    ADJUSTMENTS.find((a) => a.id === 'vibrance').apply(img, { vibrance: 18, saturation: 0 });
  },
};

export function defaults(def) {
  const o = {};
  def.params.forEach((p) => { o[p.id] = p.value; });
  return o;
}
