// Codexus Pixel document model: raster layers with optional masks, styles and live text.
import { Selection } from './selection.js';

import { makeCanvas, ctx2d, cloneCanvas } from './canvas.js';
import { applyAdjustmentLayer } from '../engine/adjust.js';

export { makeCanvas, ctx2d, cloneCanvas };

let uid = 1;

export const BLEND_MODES = [
  ['source-over', 'Normal'],
  ['multiply', 'Multiply'],
  ['screen', 'Screen'],
  ['overlay', 'Overlay'],
  ['darken', 'Darken'],
  ['lighten', 'Lighten'],
  ['color-dodge', 'Color Dodge'],
  ['color-burn', 'Color Burn'],
  ['hard-light', 'Hard Light'],
  ['soft-light', 'Soft Light'],
  ['difference', 'Difference'],
  ['exclusion', 'Exclusion'],
  ['hue', 'Hue'],
  ['saturation', 'Saturation'],
  ['color', 'Color'],
  ['luminosity', 'Luminosity'],
];

export function defaultFx() {
  return {
    shadow: { on: false, color: '#000000', opacity: 55, blur: 18, x: 0, y: 10 },
    stroke: { on: false, color: '#ffffff', size: 4 },
    glow: { on: false, color: '#3fd0ff', opacity: 80, size: 24 },
  };
}

export function hasFx(fx) {
  return !!fx && (fx.shadow.on || fx.stroke.on || fx.glow.on);
}

export class Layer {
  constructor(w, h, name = 'Layer') {
    this.id = uid++;
    this.name = name;
    this.canvas = makeCanvas(w, h);
    this.ctx = ctx2d(this.canvas);
    this.visible = true;
    this.opacity = 1;
    this.blend = 'source-over';
    this.mask = null; // canvas whose alpha reveals the layer
    this.maskOn = true;
    this.fx = defaultFx();
    this.text = null; // live text settings, when this is a text layer
    this.adjust = null; // { type, params } when this is an adjustment layer
    this.clip = false; // clipped to the layer below
    this.locked = false;
  }

  static fromCanvas(src, name) {
    const l = new Layer(src.width, src.height, name);
    l.ctx.drawImage(src, 0, 0);
    return l;
  }

  replaceCanvas(c) {
    this.canvas = c;
    this.ctx = ctx2d(c);
  }

  copyPropsFrom(o) {
    this.visible = o.visible;
    this.opacity = o.opacity;
    this.blend = o.blend;
    this.maskOn = o.maskOn;
    this.fx = JSON.parse(JSON.stringify(o.fx));
    this.text = o.text ? { ...o.text } : null;
    this.adjust = o.adjust ? JSON.parse(JSON.stringify(o.adjust)) : null;
    this.clip = !!o.clip;
    this.locked = !!o.locked;
  }
}

// Text rendering shared by the text tool, history and project loading.
export function textFont(t) {
  return `${t.italic ? 'italic ' : ''}${t.weight} ${t.size}px ${t.font.includes(' ') || /^[A-Z]/.test(t.font) ? `"${t.font}"` : t.font}, system-ui, sans-serif`;
}

export function measureText(t) {
  const c = makeCanvas(1, 1).getContext('2d');
  c.font = textFont(t);
  if ('letterSpacing' in c) c.letterSpacing = `${t.spacing || 0}px`;
  const lines = String(t.value).split('\n');
  const lh = t.size * (t.lineHeight || 1.2);
  const w = Math.max(1, ...lines.map((l) => c.measureText(l || ' ').width));
  const h = lh * lines.length;
  let x = t.x;
  if (t.align === 'center') x -= w / 2;
  if (t.align === 'right') x -= w;
  return { x, y: t.y, w, h, lines, lh };
}

export function renderText(layer) {
  const t = layer.text;
  const x = layer.ctx;
  x.save();
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  x.font = textFont(t);
  if ('letterSpacing' in x) x.letterSpacing = `${t.spacing || 0}px`;
  x.textAlign = t.align;
  x.textBaseline = 'top';
  const m = measureText(t);
  if (t.background) {
    const pad = t.size * 0.3;
    x.fillStyle = t.backgroundColor || '#000000';
    if (x.roundRect) { x.beginPath(); x.roundRect(m.x - pad, m.y - pad * 0.6, m.w + pad * 2, m.h + pad * 1.2, pad * 0.6); x.fill(); } else x.fillRect(m.x - pad, m.y - pad * 0.6, m.w + pad * 2, m.h + pad * 1.2);
  }
  m.lines.forEach((line, i) => {
    const y = t.y + i * m.lh;
    if (t.outline) {
      x.lineJoin = 'round';
      x.lineWidth = t.outlineWidth * 2;
      x.strokeStyle = t.outlineColor;
      x.strokeText(line, t.x, y);
    }
    x.fillStyle = t.color;
    x.fillText(line, t.x, y);
  });
  x.restore();
}

// Draws one layer, with its mask and styles, into a reusable scratch canvas when needed.
const scratch = { a: null, b: null, c: null };
function scratchCanvas(key, w, h) {
  let c = scratch[key];
  if (!c || c.width !== w || c.height !== h) { c = makeCanvas(w, h); scratch[key] = c; }
  const x = ctx2d(c);
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  x.globalCompositeOperation = 'source-over';
  x.shadowColor = 'transparent';
  x.clearRect(0, 0, w, h);
  return c;
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Shadows are cast from a copy drawn far off canvas, so only the shadow lands on the layer.
const OFF = 100000;

export function layerSource(layer, pixels) {
  const fxOn = hasFx(layer.fx);
  const maskOn = layer.mask && layer.maskOn;
  if (!fxOn && !maskOn) return pixels;
  const w = pixels.width; const h = pixels.height;
  let content = pixels;
  if (maskOn) {
    content = scratchCanvas('a', w, h);
    const x = ctx2d(content);
    x.drawImage(pixels, 0, 0);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(layer.mask, 0, 0);
  }
  if (!fxOn) return content;
  const out = scratchCanvas('b', w, h);
  const o = ctx2d(out);
  const { shadow, stroke, glow } = layer.fx;
  if (glow.on) {
    o.save();
    o.shadowColor = hexA(glow.color, glow.opacity / 100);
    o.shadowBlur = glow.size;
    o.shadowOffsetX = OFF;
    for (let i = 0; i < 2; i++) o.drawImage(content, -OFF, 0);
    o.restore();
  }
  if (shadow.on) {
    o.save();
    o.shadowColor = hexA(shadow.color, shadow.opacity / 100);
    o.shadowBlur = shadow.blur;
    o.shadowOffsetX = shadow.x + OFF;
    o.shadowOffsetY = shadow.y;
    o.drawImage(content, -OFF, 0);
    o.restore();
  }
  if (stroke.on && stroke.size > 0) {
    const sil = makeCanvas(w, h);
    const sx = ctx2d(sil);
    const r = stroke.size;
    const steps = Math.max(12, Math.min(48, Math.round(r * 4)));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      sx.drawImage(content, Math.cos(a) * r, Math.sin(a) * r);
    }
    sx.globalCompositeOperation = 'source-in';
    sx.fillStyle = stroke.color;
    sx.fillRect(0, 0, w, h);
    o.drawImage(sil, 0, 0);
  }
  o.drawImage(content, 0, 0);
  return out;
}

export class Doc {
  constructor(w, h, { background = '#ffffff', name = 'Untitled' } = {}) {
    this.width = Math.round(w);
    this.height = Math.round(h);
    this.name = name;
    this.layers = [];
    this.active = 0;
    this.selection = null;
    this.dirty = false;
    const bg = new Layer(this.width, this.height, 'Background');
    if (background) {
      bg.ctx.fillStyle = background;
      bg.ctx.fillRect(0, 0, this.width, this.height);
    }
    this.layers.push(bg);
  }

  get layer() {
    return this.layers[this.active];
  }

  addLayer(name, source) {
    const l = new Layer(this.width, this.height, name || `Layer ${this.layers.length}`);
    if (source) l.ctx.drawImage(source, 0, 0);
    this.layers.splice(this.active + 1, 0, l);
    this.active += 1;
    return l;
  }

  removeLayer(i = this.active) {
    if (this.layers.length <= 1) return false;
    this.layers.splice(i, 1);
    this.active = Math.max(0, Math.min(this.active, this.layers.length - 1));
    return true;
  }

  duplicateLayer() {
    const s = this.layer;
    const l = Layer.fromCanvas(s.canvas, `${s.name} copy`);
    l.copyPropsFrom(s);
    if (s.mask) l.mask = cloneCanvas(s.mask);
    this.layers.splice(this.active + 1, 0, l);
    this.active += 1;
    return l;
  }

  moveLayer(from, to) {
    if (to < 0 || to >= this.layers.length || from === to) return false;
    const [l] = this.layers.splice(from, 1);
    this.layers.splice(to, 0, l);
    this.active = to;
    return true;
  }

  // Bakes mask and styles into the pixels and turns text into pixels.
  rasterize(l = this.layer) {
    if (l.adjust) return;
    const src = layerSource(l, l.canvas);
    if (src !== l.canvas) {
      const c = cloneCanvas(src);
      l.replaceCanvas(c);
    }
    l.mask = null;
    l.fx = defaultFx();
    l.text = null;
  }

  mergeDown() {
    if (this.active === 0) return false;
    const top = this.layer;
    const below = this.layers[this.active - 1];
    if (below.adjust) return false;
    this.rasterize(below);
    if (top.visible) {
      const x = below.ctx;
      x.save();
      x.globalAlpha = top.opacity;
      if (top.adjust) {
        const adj = makeCanvas(this.width, this.height);
        const img = below.ctx.getImageData(0, 0, this.width, this.height);
        applyAdjustmentLayer(img, top.adjust);
        ctx2d(adj).putImageData(img, 0, 0);
        if (top.mask && top.maskOn) { const ax = ctx2d(adj); ax.globalCompositeOperation = 'destination-in'; ax.drawImage(top.mask, 0, 0); }
        x.globalCompositeOperation = 'source-atop';
        x.drawImage(adj, 0, 0);
      } else {
        x.globalCompositeOperation = top.blend;
        let src = layerSource(top, top.canvas);
        if (top.clip) {
          const t = cloneCanvas(src);
          const tx = ctx2d(t);
          tx.globalCompositeOperation = 'destination-in';
          tx.drawImage(below.canvas, 0, 0);
          src = t;
        }
        x.drawImage(src, 0, 0);
      }
      x.restore();
    }
    this.layers.splice(this.active, 1);
    this.active -= 1;
    return true;
  }

  composite(target, override) {
    const c = target && target.width === this.width && target.height === this.height
      ? target
      : makeCanvas(this.width, this.height);
    const x = ctx2d(c);
    x.save();
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
    x.clearRect(0, 0, c.width, c.height);
    let base = null; // pixels of the layer that clipped layers above are clipped to
    this.layers.forEach((l, i) => {
      const nextClips = this.layers[i + 1] && this.layers[i + 1].clip;
      if (!l.visible) { if (!l.clip) base = null; return; }
      const ov = override && override.index === i ? override : null;
      let src;
      if (l.adjust) {
        src = this.adjustedBelow(c, l, i, ov);
      } else {
        const pixels = ov && ov.canvas ? ov.canvas : l.canvas;
        src = layerSource(ov && ov.mask ? { ...l, mask: ov.mask, maskOn: true, fx: l.fx } : l, pixels);
      }
      if (l.clip && base) {
        const t = scratchCanvas('c', c.width, c.height);
        const tx = ctx2d(t);
        tx.drawImage(src, 0, 0);
        tx.globalCompositeOperation = 'destination-in';
        tx.drawImage(base, 0, 0);
        src = t;
      } else if (!l.clip) {
        base = nextClips ? cloneCanvas(src) : null;
      }
      x.globalAlpha = l.opacity;
      x.globalCompositeOperation = l.adjust && l.blend === 'source-over' ? 'source-atop' : l.blend;
      x.drawImage(src, 0, 0);
    });
    x.restore();
    return c;
  }

  // The image below an adjustment layer with that adjustment applied, limited by its mask.
  adjustedBelow(below, l, i, ov) {
    this._adj = this._adj || new Map();
    const key = `${this.rev || 0}`;
    const cached = this._adj.get(l.id);
    let out;
    if (cached && cached.key === key && i < (this.partialFrom ?? Infinity) && cached.canvas.width === this.width && cached.canvas.height === this.height) {
      out = cached.canvas;
    } else {
      out = makeCanvas(this.width, this.height);
      const ox = ctx2d(out);
      const img = ctx2d(below).getImageData(0, 0, this.width, this.height);
      applyAdjustmentLayer(img, l.adjust);
      ox.putImageData(img, 0, 0);
      this._adj.set(l.id, { key, canvas: out });
    }
    const mask = ov && ov.mask ? ov.mask : (l.mask && l.maskOn ? l.mask : null);
    if (!mask) return out;
    const t = scratchCanvas('a', this.width, this.height);
    const tx = ctx2d(t);
    tx.drawImage(out, 0, 0);
    tx.globalCompositeOperation = 'destination-in';
    tx.drawImage(mask, 0, 0);
    return t;
  }

  addAdjustment(adjust, name) {
    const l = this.addLayer(name);
    l.adjust = adjust;
    l.mask = makeCanvas(this.width, this.height);
    const m = ctx2d(l.mask);
    m.fillStyle = '#fff';
    m.fillRect(0, 0, this.width, this.height);
    return l;
  }

  flatten() {
    const merged = this.composite();
    this.layers = [Layer.fromCanvas(merged, 'Background')];
    this.active = 0;
  }

  // Replace every layer canvas (and mask) through fn(oldCanvas) => newCanvas, then adopt new size.
  transformAll(fn, w, h) {
    this.layers.forEach((l) => {
      l.replaceCanvas(fn(l.canvas));
      if (l.mask) l.mask = fn(l.mask);
      if (l.text) l.text = null;
    });
    this.width = Math.round(w);
    this.height = Math.round(h);
    this.selection = null;
  }

  crop(r) {
    const { x, y, w, h } = r;
    this.transformAll((src) => {
      const c = makeCanvas(w, h);
      ctx2d(c).drawImage(src, -x, -y);
      return c;
    }, w, h);
  }

  region() {
    const s = this.selection;
    if (!s) return { x: 0, y: 0, w: this.width, h: this.height };
    return s.bounds;
  }

  selectRect(r) {
    const c = this.clampRect(r);
    this.selection = c ? Selection.fromRect(this.width, this.height, c) : null;
  }

  clampRect(r) {
    const x = Math.max(0, Math.floor(Math.min(r.x, r.x + r.w)));
    const y = Math.max(0, Math.floor(Math.min(r.y, r.y + r.h)));
    const x2 = Math.min(this.width, Math.ceil(Math.max(r.x, r.x + r.w)));
    const y2 = Math.min(this.height, Math.ceil(Math.max(r.y, r.y + r.h)));
    if (x2 - x < 1 || y2 - y < 1) return null;
    return { x, y, w: x2 - x, h: y2 - y };
  }
}
