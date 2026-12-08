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
  {
    id: 'photo-filter',
    name: 'Photo Filter',
    params: [
      { id: 'color', label: 'Filter color', type: 'color', value: '#ec8a00' },
      { id: 'density', label: 'Density', min: 0, max: 100, value: 30, unit: '%' },
      { id: 'preserve', label: 'Preserve luminosity', type: 'check', value: 1 },
    ],
    apply(img, p) {
      const d = img.data;
      const n = parseInt(p.color.slice(1), 16);
      const fr = (n >> 16) & 255; const fg = (n >> 8) & 255; const fb = n & 255;
      const k = p.density / 100;
      for (let i = 0; i < d.length; i += 4) {
        const L0 = luma(d[i], d[i + 1], d[i + 2]);
        let r = d[i] * (1 - k) + ((d[i] * fr) / 255) * k * 1.6;
        let g = d[i + 1] * (1 - k) + ((d[i + 1] * fg) / 255) * k * 1.6;
        let b = d[i + 2] * (1 - k) + ((d[i + 2] * fb) / 255) * k * 1.6;
        if (p.preserve) {
          const L1 = luma(r, g, b) || 1;
          const f = L0 / L1;
          r *= f; g *= f; b *= f;
        }
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
    },
  },
  {
    id: 'gradient-map',
    name: 'Gradient Map',
    params: [
      { id: 'dark', label: 'Shadows color', type: 'color', value: '#1b1464' },
      { id: 'light', label: 'Highlights color', type: 'color', value: '#ffcf70' },
      { id: 'mix', label: 'Strength', min: 0, max: 100, value: 100, unit: '%' },
    ],
    apply(img, p) {
      const d = img.data;
      const a = parseInt(p.dark.slice(1), 16); const b = parseInt(p.light.slice(1), 16);
      const A = [(a >> 16) & 255, (a >> 8) & 255, a & 255];
      const B = [(b >> 16) & 255, (b >> 8) & 255, b & 255];
      const k = p.mix / 100;
      for (let i = 0; i < d.length; i += 4) {
        const t = luma(d[i], d[i + 1], d[i + 2]) / 255;
        for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * (1 - k) + (A[c] + (B[c] - A[c]) * t) * k;
      }
    },
  },
  {
    id: 'bw-mixer',
    name: 'Black and White Mixer',
    params: [
      { id: 'red', label: 'Reds', min: -100, max: 200, value: 40 },
      { id: 'green', label: 'Greens', min: -100, max: 200, value: 40 },
      { id: 'blue', label: 'Blues', min: -100, max: 200, value: 20 },
      { id: 'tint', label: 'Tint', type: 'color', value: '#ffffff' },
    ],
    apply(img, p) {
      const d = img.data;
      const sum = (p.red + p.green + p.blue) / 100 || 1;
      const wr = p.red / 100 / sum; const wg = p.green / 100 / sum; const wb = p.blue / 100 / sum;
      const n = parseInt(p.tint.slice(1), 16);
      const tr = ((n >> 16) & 255) / 255; const tg = ((n >> 8) & 255) / 255; const tb = (n & 255) / 255;
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i] * wr + d[i + 1] * wg + d[i + 2] * wb;
        d[i] = v * tr; d[i + 1] = v * tg; d[i + 2] = v * tb;
      }
    },
  },
  {
    id: 'dehaze',
    name: 'Dehaze',
    params: [{ id: 'amount', label: 'Amount', min: -100, max: 100, value: 40 }],
    apply(img, p) {
      // Estimates the haze from the darkest channel and removes it, then restores contrast.
      const d = img.data;
      let airSum = 0; let n = 0;
      for (let i = 0; i < d.length; i += 64) { airSum += Math.max(d[i], d[i + 1], d[i + 2]); n++; }
      const air = Math.max(160, airSum / Math.max(1, n));
      const k = p.amount / 100;
      for (let i = 0; i < d.length; i += 4) {
        const dark = Math.min(d[i], d[i + 1], d[i + 2]) / air;
        const t = Math.max(0.25, 1 - 0.85 * dark * Math.max(0, k));
        for (let c = 0; c < 3; c++) {
          let v = k >= 0 ? (d[i + c] - air) / t + air : d[i + c] + (air - d[i + c]) * -k * 0.5;
          v = (v - 128) * (1 + Math.max(0, k) * 0.15) + 128;
          d[i + c] = v;
        }
      }
    },
  },
];

// Curves: points are [[x, y], ...] in 0 to 255. Returns a smooth lookup table.
export function curveLut(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0]);
  const n = pts.length;
  const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
  const m = new Array(n).fill(0);
  const dx = []; const dy = []; const sl = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = xs[i + 1] - xs[i] || 1; dy[i] = ys[i + 1] - ys[i]; sl[i] = dy[i] / dx[i]; }
  m[0] = sl[0] || 0; m[n - 1] = sl[n - 2] || 0;
  for (let i = 1; i < n - 1; i++) m[i] = sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2;
  const t = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    if (v <= xs[0]) { t[v] = ys[0]; continue; }
    if (v >= xs[n - 1]) { t[v] = ys[n - 1]; continue; }
    let i = 0;
    while (v > xs[i + 1]) i++;
    const h = dx[i]; const u = (v - xs[i]) / h;
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1; const h10 = u ** 3 - 2 * u ** 2 + u;
    const h01 = -2 * u ** 3 + 3 * u ** 2; const h11 = u ** 3 - u ** 2;
    t[v] = Math.round(h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]);
  }
  return t;
}

export function applyCurves(img, curves) {
  const id = (v) => v;
  const all = curveLut(curves.rgb);
  const r = curveLut(curves.r); const g = curveLut(curves.g); const b = curveLut(curves.b);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = all[r[d[i]]]; d[i + 1] = all[g[d[i + 1]]]; d[i + 2] = all[b[d[i + 2]]];
  }
  return id;
}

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

export function histogram(img) {
  const h = new Uint32Array(256);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) h[Math.round(luma(d[i], d[i + 1], d[i + 2]))]++;
  return h;
}

// Adjustment layers: every adjustment plus Curves and the one click ones, applied live.
export const ADJUSTMENT_LAYER_TYPES = [
  ['curves', 'Curves'],
  ...ADJUSTMENTS.map((a) => [a.id, a.name]),
  ['invert', 'Invert'],
  ['grayscale', 'Black and White'],
  ['sepia', 'Sepia'],
];

export function adjustmentName(type) {
  const t = ADJUSTMENT_LAYER_TYPES.find((x) => x[0] === type);
  return t ? t[1] : 'Adjustment';
}

export function applyAdjustmentLayer(img, adjust) {
  if (!adjust) return;
  const { type, params } = adjust;
  if (type === 'curves') { if (params && params.curves) applyCurves(img, params.curves); return; }
  if (QUICK[type]) { QUICK[type](img); return; }
  const def = ADJUSTMENTS.find((a) => a.id === type);
  if (def) def.apply(img, { ...defaults(def), ...params });
}
