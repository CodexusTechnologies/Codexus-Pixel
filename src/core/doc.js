// Codexus Pixel document model: a stack of raster layers plus an optional selection.

let uid = 1;

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctx2d(c) {
  return c.getContext('2d', { willReadFrequently: true });
}

export function cloneCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}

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

export class Layer {
  constructor(w, h, name = 'Layer') {
    this.id = uid++;
    this.name = name;
    this.canvas = makeCanvas(w, h);
    this.ctx = ctx2d(this.canvas);
    this.visible = true;
    this.opacity = 1;
    this.blend = 'source-over';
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
    l.opacity = s.opacity;
    l.blend = s.blend;
    l.visible = s.visible;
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

  mergeDown() {
    if (this.active === 0) return false;
    const top = this.layer;
    const below = this.layers[this.active - 1];
    if (top.visible) {
      const x = below.ctx;
      x.save();
      x.globalAlpha = top.opacity;
      x.globalCompositeOperation = top.blend;
      x.drawImage(top.canvas, 0, 0);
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
    this.layers.forEach((l, i) => {
      if (!l.visible) return;
      x.globalAlpha = l.opacity;
      x.globalCompositeOperation = l.blend;
      x.drawImage(override && override.index === i ? override.canvas : l.canvas, 0, 0);
    });
    x.restore();
    return c;
  }

  flatten() {
    const merged = this.composite();
    this.layers = [Layer.fromCanvas(merged, 'Background')];
    this.active = 0;
  }

  // Replace every layer canvas through fn(oldCanvas) => newCanvas, then adopt new size.
  transformAll(fn, w, h) {
    this.layers.forEach((l) => l.replaceCanvas(fn(l.canvas)));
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
    return s;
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
