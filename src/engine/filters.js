// Spatial filters. Each apply(img, p) mutates img.data in place.

function boxesForGauss(sigma, n) {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const sizes = [];
  for (let i = 0; i < n; i++) sizes.push(i < m ? wl : wu);
  return sizes;
}

function boxH(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 4; c++) {
      let ti = y * w;
      let li = ti;
      let ri = ti + r;
      const fv = src[ti * 4 + c];
      const lv = src[(ti + w - 1) * 4 + c];
      let val = (r + 1) * fv;
      for (let j = 0; j < r; j++) val += src[(ti + Math.min(j, w - 1)) * 4 + c];
      for (let j = 0; j <= r; j++) {
        val += (ri < y * w + w ? src[ri * 4 + c] : lv) - fv;
        ri++;
        dst[ti * 4 + c] = val * iarr;
        ti++;
      }
      for (let j = r + 1; j < w - r; j++) {
        val += src[ri * 4 + c] - src[li * 4 + c];
        ri++; li++;
        dst[ti * 4 + c] = val * iarr;
        ti++;
      }
      for (let j = Math.max(r + 1, w - r); j < w; j++) {
        val += lv - src[li * 4 + c];
        li++;
        dst[ti * 4 + c] = val * iarr;
        ti++;
      }
    }
  }
}

function boxV(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      let ti = x;
      let li = ti;
      let ri = ti + r * w;
      const fv = src[ti * 4 + c];
      const lv = src[(ti + w * (h - 1)) * 4 + c];
      let val = (r + 1) * fv;
      for (let j = 0; j < r; j++) val += src[(ti + Math.min(j, h - 1) * w) * 4 + c];
      for (let j = 0; j <= r; j++) {
        val += (ri < w * h ? src[ri * 4 + c] : lv) - fv;
        ri += w;
        dst[ti * 4 + c] = val * iarr;
        ti += w;
      }
      for (let j = r + 1; j < h - r; j++) {
        val += src[ri * 4 + c] - src[li * 4 + c];
        li += w; ri += w;
        dst[ti * 4 + c] = val * iarr;
        ti += w;
      }
      for (let j = Math.max(r + 1, h - r); j < h; j++) {
        val += lv - src[li * 4 + c];
        li += w;
        dst[ti * 4 + c] = val * iarr;
        ti += w;
      }
    }
  }
}

// Returns a blurred Float32 copy of the pixel data.
export function gaussian(data, w, h, sigma) {
  const a = Float32Array.from(data);
  if (sigma < 0.3) return a;
  const b = new Float32Array(a.length);
  const boxes = boxesForGauss(sigma, 3);
  for (const size of boxes) {
    const r = Math.min(Math.floor((size - 1) / 2), Math.floor((Math.min(w, h) - 1) / 2));
    if (r < 1) continue;
    boxH(a, b, w, h, r);
    boxV(b, a, w, h, r);
  }
  return a;
}

function convolve(img, k, { bias = 0, gray = false } = {}) {
  const { width: w, height: h, data: d } = img;
  const src = Uint8ClampedArray.from(d);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0; let g = 0; let b = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const yy = Math.min(h - 1, Math.max(0, y + ky));
        for (let kx = -1; kx <= 1; kx++) {
          const xx = Math.min(w - 1, Math.max(0, x + kx));
          const o = (yy * w + xx) * 4;
          const kv = k[(ky + 1) * 3 + (kx + 1)];
          r += src[o] * kv; g += src[o + 1] * kv; b += src[o + 2] * kv;
        }
      }
      const i = (y * w + x) * 4;
      if (gray) {
        const v = (r + g + b) / 3 + bias;
        d[i] = v; d[i + 1] = v; d[i + 2] = v;
      } else {
        d[i] = r + bias; d[i + 1] = g + bias; d[i + 2] = b + bias;
      }
    }
  }
}

export const FILTERS = [
  {
    id: 'gaussian-blur',
    name: 'Gaussian Blur',
    params: [{ id: 'radius', label: 'Radius', min: 0, max: 100, step: 0.5, value: 6, unit: ' px' }],
    apply(img, p) {
      const out = gaussian(img.data, img.width, img.height, p.radius);
      img.data.set(out);
    },
  },
  {
    id: 'sharpen',
    name: 'Smart Sharpen',
    params: [
      { id: 'amount', label: 'Amount', min: 0, max: 300, value: 80, unit: '%' },
      { id: 'radius', label: 'Radius', min: 0.5, max: 10, step: 0.1, value: 1.2, unit: ' px' },
      { id: 'threshold', label: 'Threshold', min: 0, max: 50, value: 2 },
    ],
    apply(img, p) {
      const d = img.data;
      const bl = gaussian(d, img.width, img.height, p.radius);
      const a = p.amount / 100;
      for (let i = 0; i < d.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          const diff = d[i + c] - bl[i + c];
          if (Math.abs(diff) >= p.threshold) d[i + c] = d[i + c] + diff * a;
        }
      }
    },
  },
  {
    id: 'clarity',
    name: 'Clarity',
    params: [{ id: 'amount', label: 'Amount', min: 0, max: 100, value: 40 }],
    apply(img, p) {
      const d = img.data;
      const r = Math.max(4, Math.min(img.width, img.height) / 60);
      const bl = gaussian(d, img.width, img.height, r);
      const a = (p.amount / 100) * 0.9;
      for (let i = 0; i < d.length; i += 4) {
        const L = (d[i] + d[i + 1] + d[i + 2]) / 765;
        const mid = 1 - Math.abs(L - 0.5) * 2;
        for (let c = 0; c < 3; c++) d[i + c] = d[i + c] + (d[i + c] - bl[i + c]) * a * (0.35 + mid);
      }
    },
  },
  {
    id: 'soft-glow',
    name: 'Soft Glow',
    params: [
      { id: 'amount', label: 'Glow', min: 0, max: 100, value: 45 },
      { id: 'radius', label: 'Spread', min: 2, max: 80, value: 18, unit: ' px' },
    ],
    apply(img, p) {
      const d = img.data;
      const bl = gaussian(d, img.width, img.height, p.radius);
      const a = p.amount / 100;
      for (let i = 0; i < d.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          const s = 255 - ((255 - d[i + c]) * (255 - bl[i + c])) / 255;
          d[i + c] = d[i + c] + (s - d[i + c]) * a;
        }
      }
    },
  },
  {
    id: 'tilt-shift',
    name: 'Tilt Shift',
    params: [
      { id: 'focus', label: 'Focus position', min: 0, max: 100, value: 55, unit: '%' },
      { id: 'band', label: 'Focus band', min: 2, max: 80, value: 22, unit: '%' },
      { id: 'blur', label: 'Blur', min: 1, max: 40, value: 10, unit: ' px' },
    ],
    apply(img, p) {
      const { width: w, height: h, data: d } = img;
      const bl = gaussian(d, w, h, p.blur);
      const fy = (p.focus / 100) * h;
      const half = (p.band / 200) * h;
      const fade = h * 0.18;
      for (let y = 0; y < h; y++) {
        const dist = Math.max(0, Math.abs(y - fy) - half);
        const t = Math.min(1, dist / fade);
        if (t === 0) continue;
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          for (let c = 0; c < 4; c++) d[i + c] = d[i + c] + (bl[i + c] - d[i + c]) * t;
        }
      }
    },
  },
  {
    id: 'vignette',
    name: 'Vignette',
    params: [
      { id: 'amount', label: 'Amount', min: -100, max: 100, value: 45 },
      { id: 'size', label: 'Size', min: 0, max: 100, value: 50 },
      { id: 'feather', label: 'Feather', min: 5, max: 100, value: 60 },
    ],
    apply(img, p) {
      const { width: w, height: h, data: d } = img;
      const cx = w / 2; const cy = h / 2;
      const inner = 0.25 + (p.size / 100) * 0.6;
      const feather = (p.feather / 100) * 0.9 + 0.05;
      const a = p.amount / 100;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = (x - cx) / cx; const dy = (y - cy) / cy;
          const dist = Math.sqrt(dx * dx + dy * dy) / Math.SQRT2 * 1.25;
          let t = (dist - inner) / feather;
          if (t <= 0) continue;
          t = Math.min(1, t);
          t = t * t * (3 - 2 * t);
          const i = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) {
            d[i + c] = a >= 0 ? d[i + c] * (1 - a * t) : d[i + c] + (255 - d[i + c]) * (-a) * t;
          }
        }
      }
    },
  },
  {
    id: 'noise',
    name: 'Film Grain',
    params: [
      { id: 'amount', label: 'Amount', min: 0, max: 100, value: 12 },
      { id: 'mono', label: 'Monochrome', type: 'check', value: 1 },
    ],
    apply(img, p) {
      const d = img.data;
      const s = p.amount * 1.6;
      for (let i = 0; i < d.length; i += 4) {
        if (p.mono) {
          const n = (Math.random() - 0.5) * s;
          d[i] += n; d[i + 1] += n; d[i + 2] += n;
        } else {
          d[i] += (Math.random() - 0.5) * s;
          d[i + 1] += (Math.random() - 0.5) * s;
          d[i + 2] += (Math.random() - 0.5) * s;
        }
      }
    },
  },
  {
    id: 'pixelate',
    name: 'Pixelate',
    params: [{ id: 'size', label: 'Cell size', min: 2, max: 120, value: 14, unit: ' px' }],
    apply(img, p) {
      const { width: w, height: h, data: d } = img;
      const s = Math.round(p.size);
      for (let by = 0; by < h; by += s) {
        for (let bx = 0; bx < w; bx += s) {
          const ex = Math.min(w, bx + s); const ey = Math.min(h, by + s);
          const sum = [0, 0, 0, 0]; let n = 0;
          for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
            const i = (y * w + x) * 4;
            sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; sum[3] += d[i + 3]; n++;
          }
          for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
            const i = (y * w + x) * 4;
            d[i] = sum[0] / n; d[i + 1] = sum[1] / n; d[i + 2] = sum[2] / n; d[i + 3] = sum[3] / n;
          }
        }
      }
    },
  },
  {
    id: 'emboss',
    name: 'Emboss',
    params: [],
    apply(img) { convolve(img, [-2, -1, 0, -1, 1, 1, 0, 1, 2], { bias: 0 }); },
  },
  {
    id: 'edges',
    name: 'Find Edges',
    params: [],
    apply(img) {
      const { width: w, height: h, data: d } = img;
      const g = new Float32Array(w * h);
      for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] + d[i + 1] + d[i + 2]) / 3;
      const px = (x, y) => g[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const gx = -px(x - 1, y - 1) - 2 * px(x - 1, y) - px(x - 1, y + 1) + px(x + 1, y - 1) + 2 * px(x + 1, y) + px(x + 1, y + 1);
          const gy = -px(x - 1, y - 1) - 2 * px(x, y - 1) - px(x + 1, y - 1) + px(x - 1, y + 1) + 2 * px(x, y + 1) + px(x + 1, y + 1);
          const v = 255 - Math.min(255, Math.sqrt(gx * gx + gy * gy));
          const i = (y * w + x) * 4;
          d[i] = v; d[i + 1] = v; d[i + 2] = v;
        }
      }
    },
  },
];
