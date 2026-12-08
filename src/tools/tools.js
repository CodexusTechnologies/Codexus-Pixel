// Every Codexus Pixel tool. A tool may implement down, move, up, overlay, cancel, deactivate and onKey.
import { makeCanvas, ctx2d, cloneCanvas, renderText, measureText } from '../core/doc.js';
import { Selection, blendBySelection } from '../core/selection.js';
import { gaussian } from '../engine/filters.js';
import { inpaint } from '../engine/heal.js';
import { toast } from '../ui/dialogs.js';

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

function normRect(a, b, square) {
  let w = b.x - a.x;
  let h = b.y - a.y;
  if (square) {
    const m = Math.max(Math.abs(w), Math.abs(h));
    w = Math.sign(w || 1) * m;
    h = Math.sign(h || 1) * m;
  }
  return { x: Math.min(a.x, a.x + w), y: Math.min(a.y, a.y + h), w: Math.abs(w), h: Math.abs(h) };
}

function makeDab(size, hardness, color = '#ffffff') {
  const s = Math.max(1, Math.ceil(size));
  const c = makeCanvas(s + 2, s + 2);
  const x = c.getContext('2d');
  const r = size / 2;
  const cx = (s + 2) / 2;
  const [R, G, B] = hexToRgb(color);
  if (hardness >= 0.99) {
    x.fillStyle = color;
    x.beginPath();
    x.arc(cx, cx, Math.max(0.5, r), 0, Math.PI * 2);
    x.fill();
  } else {
    const g = x.createRadialGradient(cx, cx, 0, cx, cx, Math.max(0.5, r));
    g.addColorStop(0, `rgba(${R},${G},${B},1)`);
    g.addColorStop(Math.max(0.01, hardness), `rgba(${R},${G},${B},1)`);
    g.addColorStop(1, `rgba(${R},${G},${B},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, s + 2, s + 2);
  }
  return c;
}

let tmpCanvas = null;
function tmp(w, h) {
  if (!tmpCanvas || tmpCanvas.width !== w || tmpCanvas.height !== h) tmpCanvas = makeCanvas(w, h);
  const x = ctx2d(tmpCanvas);
  x.globalCompositeOperation = 'source-over';
  x.globalAlpha = 1;
  x.clearRect(0, 0, w, h);
  return tmpCanvas;
}

// What a paint tool edits: the layer pixels, or its mask while mask editing is on.
export function paintTarget(app) {
  const l = app.doc.layer;
  if ((app.maskEdit || l.adjust) && l.mask) return { canvas: l.mask, ctx: ctx2d(l.mask), isMask: true, layer: l };
  return { canvas: l.canvas, ctx: l.ctx, isMask: false, layer: l };
}

function previewTarget(app, target, canvas) {
  const idx = app.doc.active;
  app.override = target.isMask ? { index: idx, mask: canvas } : { index: idx, canvas };
}

// Paints into a stroke buffer and composites it over the target with opacity, clipped to the selection.
class StrokeSession {
  constructor(app, mode = 'paint') {
    this.app = app;
    const d = app.doc;
    this.target = paintTarget(app);
    this.mode = mode;
    this.stroke = makeCanvas(d.width, d.height);
    this.sctx = ctx2d(this.stroke);
    this.scratch = makeCanvas(d.width, d.height);
    this.xctx = ctx2d(this.scratch);
    this.raf = 0;
    this.bbox = null;
  }

  grow(x, y, r) {
    const b = this.bbox;
    if (!b) { this.bbox = { x0: x - r, y0: y - r, x1: x + r, y1: y + r }; return; }
    b.x0 = Math.min(b.x0, x - r); b.y0 = Math.min(b.y0, y - r); b.x1 = Math.max(b.x1, x + r); b.y1 = Math.max(b.y1, y + r);
  }

  clear() {
    this.sctx.clearRect(0, 0, this.stroke.width, this.stroke.height);
  }

  masked() {
    const sel = this.app.doc.selection;
    if (!sel) return this.stroke;
    const t = tmp(this.stroke.width, this.stroke.height);
    const x = ctx2d(t);
    x.drawImage(this.stroke, 0, 0);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(sel.mask, 0, 0);
    x.globalCompositeOperation = 'source-over';
    return t;
  }

  compose(target, opacity) {
    target.save();
    target.globalAlpha = opacity;
    target.globalCompositeOperation = this.mode === 'erase' ? 'destination-out' : 'source-over';
    target.drawImage(this.masked(), 0, 0);
    target.restore();
  }

  preview(opacity) {
    this.opacity = opacity;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.xctx.clearRect(0, 0, this.scratch.width, this.scratch.height);
      this.xctx.drawImage(this.target.canvas, 0, 0);
      this.compose(this.xctx, this.opacity);
      previewTarget(this.app, this.target, this.scratch);
      this.app.view.invalidate(this.app.doc.active);
    });
  }

  commit(opacity, label) {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    const { app } = this;
    this.compose(this.target.ctx, opacity);
    app.override = null;
    app.view.invalidate();
    app.commit(label);
  }

  cancel() {
    cancelAnimationFrame(this.raf);
    this.app.override = null;
    this.app.view.invalidate();
  }
}

// Reveals a precomputed effect image through the stroke (clone, dodge, burn, blur, sharpen, sponge).
class EffectSession extends StrokeSession {
  constructor(app, effect) {
    super(app);
    this.effect = effect;
  }

  compose(target, opacity) {
    const t = tmp(this.stroke.width, this.stroke.height);
    const x = ctx2d(t);
    x.drawImage(this.effect, 0, 0);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(this.stroke, 0, 0);
    if (this.app.doc.selection) x.drawImage(this.app.doc.selection.mask, 0, 0);
    x.globalCompositeOperation = 'source-over';
    target.save();
    target.globalAlpha = opacity;
    target.drawImage(t, 0, 0);
    target.restore();
  }
}

function brushOverlay(app, id) {
  return (ctx, view) => {
    if (!view.pointer) return;
    const r = Math.max(2, ((app.opts[id].size || 20) / 2) * view.zoom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.beginPath(); ctx.arc(view.pointer.x, view.pointer.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath(); ctx.arc(view.pointer.x, view.pointer.y, r + 1, 0, Math.PI * 2); ctx.stroke();
  };
}

const pressure = (e) => (e && e.pointerType === 'pen' && e.pressure > 0 ? 0.2 + e.pressure * 0.8 : 1);

// Shared stamping logic for every brush style tool.
function stamper(tool, opt) {
  return {
    begin(p, e) {
      tool.last = p;
      tool.stamp(p, e);
    },
    move(p, e) {
      const size = opt().size;
      const dx = p.x - tool.last.x; const dy = p.y - tool.last.y;
      const dist = Math.hypot(dx, dy);
      const spacing = Math.max(0.5, size * 0.1);
      if (dist < spacing) return false;
      const n = Math.floor(dist / spacing);
      for (let i = 1; i <= n; i++) tool.stamp({ x: tool.last.x + (dx * i) / n, y: tool.last.y + (dy * i) / n }, e);
      tool.last = p;
      return true;
    },
  };
}

const SELECT_MODES = [['replace', 'New'], ['add', 'Add'], ['subtract', 'Subtract'], ['intersect', 'Intersect']];

function selectionMode(app, toolId, e) {
  if (e && e.shiftKey && e.altKey) return 'intersect';
  if (e && e.shiftKey) return 'add';
  if (e && e.altKey) return 'subtract';
  return app.opts[toolId].mode || 'replace';
}

function applySelection(app, sel, mode, feather = 0) {
  const d = app.doc;
  let next = sel;
  if (next && feather > 0) next = next.feather(feather);
  if (mode !== 'replace' && d.selection) next = next ? d.selection.combine(next, mode) : (mode === 'add' ? d.selection : null);
  else if (mode !== 'replace' && mode !== 'add' && !d.selection) next = null;
  d.selection = next;
  app.emit('selection');
  app.view.request();
}

export function createTools(app) {
  const o = (tool) => app.opts[tool];

  /* Painting */

  const paintTool = (id, name, key, iconName, mode) => {
    const t = {
      id, name, key, icon: iconName, cursor: 'none',
      hint: mode === 'erase'
        ? 'Drag to erase. While editing a layer mask, the eraser hides pixels.'
        : 'Drag to paint. Pen pressure is supported. While editing a layer mask, the brush reveals pixels.',
      defaults: { size: mode === 'erase' ? 40 : 24, hardness: mode === 'erase' ? 80 : 65, opacity: 100, smooth: 20 },
      options: [
        { id: 'size', label: 'Size', type: 'range', min: 1, max: 800, unit: 'px' },
        { id: 'hardness', label: 'Hardness', type: 'range', min: 0, max: 100, unit: '%' },
        { id: 'opacity', label: 'Opacity', type: 'range', min: 1, max: 100, unit: '%' },
        { id: 'smooth', label: 'Smoothing', type: 'range', min: 0, max: 90, unit: '%' },
      ],
      down(p, e) {
        const op = o(id);
        this.s = new StrokeSession(app, mode);
        const color = this.s.target.isMask || mode === 'erase' ? '#ffffff' : app.primary;
        this.dab = makeDab(op.size, op.hardness / 100, color);
        this.st = stamper(this, () => o(id));
        this.st.begin(p, e);
        this.sm = p;
        this.s.preview(op.opacity / 100);
      },
      stamp(p, e) {
        const w = this.dab.width * pressure(e);
        this.s.sctx.drawImage(this.dab, p.x - w / 2, p.y - w / 2, w, w);
      },
      move(p, e) {
        if (!this.s) return;
        // Smoothing follows the pointer with a lag, which steadies lines drawn by hand.
        const k = (o(id).smooth || 0) / 100;
        this.sm = this.sm ? { x: this.sm.x + (p.x - this.sm.x) * (1 - k), y: this.sm.y + (p.y - this.sm.y) * (1 - k) } : p;
        if (this.st.move(k ? this.sm : p, e)) this.s.preview(o(id).opacity / 100);
      },
      up() {
        this.sm = null;
        if (!this.s) return;
        this.s.commit(o(id).opacity / 100, this.s.target.isMask ? `${name} on Mask` : name);
        this.s = null;
      },
      cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
      overlay: brushOverlay(app, id),
    };
    return t;
  };

  const clone = {
    id: 'clone', name: 'Clone Stamp', key: 'S', icon: 'stamp', cursor: 'none',
    hint: 'Alt click (or press Set source, then tap) to choose a source, then paint to copy it.',
    defaults: { size: 60, hardness: 50, opacity: 100, aligned: 1 },
    options: [
      { id: 'size', label: 'Size', type: 'range', min: 2, max: 600, unit: 'px' },
      { id: 'hardness', label: 'Hardness', type: 'range', min: 0, max: 100, unit: '%' },
      { id: 'opacity', label: 'Opacity', type: 'range', min: 1, max: 100, unit: '%' },
      { id: 'aligned', label: 'Aligned', type: 'check' },
      { id: 'setSource', label: 'Set source', type: 'button', action: () => { clone.armed = true; toast('Tap the spot you want to copy from'); } },
    ],
    down(p, e) {
      if (e.altKey || this.armed) {
        this.armed = false;
        app.cloneSource = { x: p.x, y: p.y };
        this.offset = null;
        toast('Clone source set');
        app.view.request();
        return;
      }
      if (!app.cloneSource) { toast('Alt click to set a clone source first'); return; }
      if (!this.offset || !o('clone').aligned) this.offset = { x: app.cloneSource.x - p.x, y: app.cloneSource.y - p.y };
      const target = paintTarget(app);
      const fx = makeCanvas(app.doc.width, app.doc.height);
      ctx2d(fx).drawImage(target.canvas, -this.offset.x, -this.offset.y);
      this.s = new EffectSession(app, fx);
      const op = o('clone');
      this.dab = makeDab(op.size, op.hardness / 100);
      this.st = stamper(this, () => o('clone'));
      this.st.begin(p, e);
      this.s.preview(op.opacity / 100);
    },
    stamp(p, e) {
      const w = this.dab.width * pressure(e);
      this.s.sctx.drawImage(this.dab, p.x - w / 2, p.y - w / 2, w, w);
    },
    move(p, e) {
      if (!this.s) return;
      if (this.st.move(p, e)) this.s.preview(o('clone').opacity / 100);
    },
    up() {
      if (!this.s) return;
      this.s.commit(o('clone').opacity / 100, 'Clone Stamp');
      this.s = null;
    },
    cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
    overlay(ctx, view) {
      brushOverlay(app, 'clone')(ctx, view);
      if (!app.cloneSource) return;
      let sp = app.cloneSource;
      if (view.pointer && this.offset) {
        const dp = { x: (view.pointer.x - view.panX) / view.zoom, y: (view.pointer.y - view.panY) / view.zoom };
        sp = { x: dp.x + this.offset.x, y: dp.y + this.offset.y };
      }
      const x = view.panX + sp.x * view.zoom; const y = view.panY + sp.y * view.zoom;
      ctx.strokeStyle = '#3fd0ff';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x - 9, y); ctx.lineTo(x + 9, y); ctx.moveTo(x, y - 9); ctx.lineTo(x, y + 9); ctx.stroke();
    },
  };

  const heal = {
    id: 'heal', name: 'Spot Healing', key: 'J', icon: 'bandage', cursor: 'none',
    hint: 'Paint over a blemish, spot or small object. It is replaced with matching texture from around it.',
    defaults: { size: 40 },
    options: [{ id: 'size', label: 'Size', type: 'range', min: 2, max: 400, unit: 'px' }],
    down(p, e) {
      this.s = new StrokeSession(app);
      this.dab = makeDab(o('heal').size, 0.9, '#ff4d6d');
      this.st = stamper(this, () => o('heal'));
      this.st.begin(p, e);
      this.s.preview(0.5);
    },
    stamp(p) {
      const w = this.dab.width;
      this.s.sctx.drawImage(this.dab, p.x - w / 2, p.y - w / 2, w, w);
      this.s.grow(p.x, p.y, w / 2);
    },
    move(p, e) { if (this.s && this.st.move(p, e)) this.s.preview(0.5); },
    up() {
      const s = this.s;
      if (!s) return;
      this.s = null;
      cancelAnimationFrame(s.raf);
      const d = app.doc;
      const target = s.target;
      const size = o('heal').size;
      const m = Math.max(24, size * 1.5);
      const r = d.clampRect({ x: s.bbox.x0 - m, y: s.bbox.y0 - m, w: s.bbox.x1 - s.bbox.x0 + m * 2, h: s.bbox.y1 - s.bbox.y0 + m * 2 });
      if (!r) { s.cancel(); return; }
      const img = target.ctx.getImageData(r.x, r.y, r.w, r.h);
      const sm = s.sctx.getImageData(r.x, r.y, r.w, r.h).data;
      const mask = new Uint8Array(r.w * r.h);
      for (let i = 0, j = 3; i < mask.length; i++, j += 4) mask[i] = sm[j];
      const orig = new ImageData(new Uint8ClampedArray(img.data), r.w, r.h);
      inpaint(img, mask);
      if (d.selection) blendBySelection(orig, img, d.selection, r);
      target.ctx.putImageData(img, r.x, r.y);
      app.override = null;
      app.commit('Spot Healing');
    },
    cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
    overlay: brushOverlay(app, 'heal'),
  };

  const retouch = {
    id: 'retouch', name: 'Retouch Brush', key: 'O', icon: 'drop', cursor: 'none',
    hint: 'Dodge lightens, Burn darkens, Sponge adds color, Desaturate removes it, Blur softens and Sharpen adds crispness.',
    defaults: { mode: 'dodge', size: 60, hardness: 30, strength: 50 },
    options: [
      { id: 'mode', label: 'Mode', type: 'select', options: [['dodge', 'Dodge'], ['burn', 'Burn'], ['sponge', 'Sponge'], ['desaturate', 'Desaturate'], ['blur', 'Blur'], ['sharpen', 'Sharpen']] },
      { id: 'size', label: 'Size', type: 'range', min: 2, max: 600, unit: 'px' },
      { id: 'hardness', label: 'Hardness', type: 'range', min: 0, max: 100, unit: '%' },
      { id: 'strength', label: 'Strength', type: 'range', min: 1, max: 100, unit: '%' },
    ],
    effect(target) {
      const d = app.doc;
      const op = o('retouch');
      const fx = cloneCanvas(target.canvas);
      const x = ctx2d(fx);
      const img = x.getImageData(0, 0, d.width, d.height);
      const p = img.data;
      if (op.mode === 'blur' || op.mode === 'sharpen') {
        const bl = gaussian(p, d.width, d.height, op.mode === 'blur' ? Math.max(2, op.size / 10) : 1.6);
        if (op.mode === 'blur') p.set(bl);
        else for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) p[i + c] = p[i + c] + (p[i + c] - bl[i + c]) * 1.6;
      } else {
        for (let i = 0; i < p.length; i += 4) {
          const r = p[i]; const g = p[i + 1]; const b = p[i + 2];
          if (op.mode === 'dodge') { p[i] = r + (255 - r) * 0.45; p[i + 1] = g + (255 - g) * 0.45; p[i + 2] = b + (255 - b) * 0.45; }
          if (op.mode === 'burn') { p[i] = r * 0.6; p[i + 1] = g * 0.6; p[i + 2] = b * 0.6; }
          if (op.mode === 'sponge' || op.mode === 'desaturate') {
            const L = 0.299 * r + 0.587 * g + 0.114 * b;
            const k = op.mode === 'sponge' ? 1.7 : 0;
            p[i] = L + (r - L) * k; p[i + 1] = L + (g - L) * k; p[i + 2] = L + (b - L) * k;
          }
        }
      }
      x.putImageData(img, 0, 0);
      return fx;
    },
    down(p, e) {
      const target = paintTarget(app);
      if (target.isMask) { toast('Retouch works on layer pixels. Turn off mask editing first.'); return; }
      this.s = new EffectSession(app, this.effect(target));
      const op = o('retouch');
      this.dab = makeDab(op.size, op.hardness / 100);
      this.st = stamper(this, () => o('retouch'));
      this.st.begin(p, e);
      this.s.preview(op.strength / 100);
    },
    stamp(p, e) {
      const w = this.dab.width * pressure(e);
      this.s.sctx.drawImage(this.dab, p.x - w / 2, p.y - w / 2, w, w);
    },
    move(p, e) { if (this.s && this.st.move(p, e)) this.s.preview(o('retouch').strength / 100); },
    up() {
      if (!this.s) return;
      const label = { dodge: 'Dodge', burn: 'Burn', sponge: 'Sponge', desaturate: 'Desaturate', blur: 'Blur Brush', sharpen: 'Sharpen Brush' }[o('retouch').mode];
      this.s.commit(o('retouch').strength / 100, label);
      this.s = null;
    },
    cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
    overlay: brushOverlay(app, 'retouch'),
  };

  const smudge = {
    id: 'smudge', name: 'Smudge', key: 'R', icon: 'finger', cursor: 'none',
    hint: 'Drag to push and blend paint like a finger on wet paint.',
    defaults: { size: 50, strength: 60 },
    options: [
      { id: 'size', label: 'Size', type: 'range', min: 4, max: 300, unit: 'px' },
      { id: 'strength', label: 'Strength', type: 'range', min: 1, max: 100, unit: '%' },
    ],
    down(p) {
      const target = paintTarget(app);
      if (target.isMask) { toast('Smudge works on layer pixels.'); return; }
      this.target = target;
      this.backup = cloneCanvas(target.canvas);
      const s = Math.max(4, Math.round(o('smudge').size));
      this.size = s;
      this.buf = makeCanvas(s, s);
      this.bctx = ctx2d(this.buf);
      this.bctx.drawImage(target.canvas, -(p.x - s / 2), -(p.y - s / 2));
      this.mask = makeDab(s - 2, 0.3);
      this.patch = makeCanvas(s, s);
      this.pctx = ctx2d(this.patch);
      this.last = p;
      this.active = true;
    },
    step(p) {
      const s = this.size;
      const k = o('smudge').strength / 100;
      const x = this.pctx;
      x.globalCompositeOperation = 'source-over';
      x.clearRect(0, 0, s, s);
      x.drawImage(this.buf, 0, 0);
      x.globalCompositeOperation = 'destination-in';
      x.drawImage(this.mask, 0, 0, s, s);
      const t = this.target.ctx;
      t.save();
      t.globalAlpha = k;
      t.drawImage(this.patch, p.x - s / 2, p.y - s / 2);
      t.restore();
      this.bctx.save();
      this.bctx.globalAlpha = 1 - k * 0.85;
      this.bctx.drawImage(this.target.canvas, -(p.x - s / 2), -(p.y - s / 2));
      this.bctx.restore();
    },
    move(p) {
      if (!this.active) return;
      const dist = Math.hypot(p.x - this.last.x, p.y - this.last.y);
      const spacing = Math.max(1, this.size * 0.12);
      if (dist < spacing) return;
      const n = Math.floor(dist / spacing);
      for (let i = 1; i <= n; i++) this.step({ x: this.last.x + ((p.x - this.last.x) * i) / n, y: this.last.y + ((p.y - this.last.y) * i) / n });
      this.last = p;
      app.view.invalidate(app.doc.active);
    },
    up() {
      if (!this.active) return;
      this.active = false;
      app.commit('Smudge');
    },
    cancel() {
      if (!this.active) return;
      this.active = false;
      this.target.ctx.clearRect(0, 0, this.backup.width, this.backup.height);
      this.target.ctx.drawImage(this.backup, 0, 0);
      app.view.invalidate();
    },
    overlay: brushOverlay(app, 'smudge'),
  };

  /* Move and transform */

  const move = {
    id: 'move', name: 'Move', key: 'V', icon: 'move', cursor: 'move',
    hint: 'Drag to move the active layer, or only the selected pixels. Arrow keys nudge by 1 pixel, Shift by 10.',
    down(p) {
      const d = app.doc;
      const target = paintTarget(app);
      this.target = target;
      this.start = p;
      this.orig = cloneCanvas(target.canvas);
      this.sel = d.selection;
      this.dx = 0; this.dy = 0;
      if (this.sel) {
        this.float = cloneCanvas(target.canvas);
        const fx = ctx2d(this.float);
        fx.globalCompositeOperation = 'destination-in';
        fx.drawImage(this.sel.mask, 0, 0);
        const oc = ctx2d(this.orig);
        oc.globalCompositeOperation = 'destination-out';
        oc.drawImage(this.sel.mask, 0, 0);
        d.selection = null;
      }
    },
    move(p) {
      if (!this.orig) return;
      this.apply(Math.round(p.x - this.start.x), Math.round(p.y - this.start.y));
    },
    apply(dx, dy) {
      this.dx = dx; this.dy = dy;
      const x = this.target.ctx;
      x.clearRect(0, 0, this.orig.width, this.orig.height);
      if (this.sel) {
        x.drawImage(this.orig, 0, 0);
        x.drawImage(this.float, dx, dy);
      } else {
        x.drawImage(this.orig, dx, dy);
      }
      app.view.invalidate(app.doc.active);
    },
    up() {
      if (!this.orig) return;
      const l = this.target.layer;
      if (this.sel) app.doc.selection = this.sel.translate(this.dx, this.dy);
      if (l.text && !this.target.isMask) {
        if (this.sel) l.text = null;
        else { l.text.x += this.dx; l.text.y += this.dy; }
      }
      if (l.mask && !this.target.isMask && !this.sel && (this.dx || this.dy)) {
        const m = makeCanvas(l.mask.width, l.mask.height);
        ctx2d(m).drawImage(l.mask, this.dx, this.dy);
        l.mask = m;
      }
      this.orig = null;
      this.float = null;
      if (this.dx || this.dy) app.commit('Move');
      else app.view.request();
    },
    nudge(dx, dy) {
      this.down({ x: 0, y: 0 });
      this.apply(dx, dy);
      this.up();
    },
  };

  const transform = {
    id: 'transform', name: 'Free Transform', key: 'Q', icon: 'transform', cursor: 'default',
    hint: 'Drag inside to move, corners to scale (Shift for free scaling), edges to stretch, outside or the round handle to rotate. Turn on Distort to move each corner freely. Enter applies.',
    defaults: { distort: 0 },
    options: [
      { id: 'distort', label: 'Distort', type: 'check' },
      { id: 'flipH', label: 'Flip H', type: 'button', action: () => transform.flip(-1, 1) },
      { id: 'flipV', label: 'Flip V', type: 'button', action: () => transform.flip(1, -1) },
      { id: 'rot90', label: 'Rotate 90°', type: 'button', action: () => transform.rotateBy(Math.PI / 2) },
      { id: 'apply', label: 'Apply', type: 'button', action: () => transform.apply() },
      { id: 'cancelT', label: 'Cancel', type: 'button', action: () => transform.cancel() },
    ],
    begin() {
      const d = app.doc;
      const l = d.layer;
      const target = paintTarget(app);
      const src = cloneCanvas(target.canvas);
      const base = makeCanvas(d.width, d.height);
      if (d.selection) {
        const sx = ctx2d(src);
        sx.globalCompositeOperation = 'destination-in';
        sx.drawImage(d.selection.mask, 0, 0);
        const bx = ctx2d(base);
        bx.drawImage(target.canvas, 0, 0);
        bx.globalCompositeOperation = 'destination-out';
        bx.drawImage(d.selection.mask, 0, 0);
      }
      const b = contentBounds(src);
      if (!b) { toast('This layer is empty'); return false; }
      const piece = makeCanvas(b.w, b.h);
      ctx2d(piece).drawImage(src, -b.x, -b.y);
      this.t = { target, layer: l, piece, base, w: b.w, h: b.h, cx: b.x + b.w / 2, cy: b.y + b.h / 2, sx: 1, sy: 1, rot: 0 };
      d.selection = null;
      this.preview();
      return true;
    },
    render(ctx) {
      const t = this.t;
      if (t.quad) { drawQuad(ctx, t.piece, t.quad); return; }
      ctx.save();
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(t.cx, t.cy);
      ctx.rotate(t.rot);
      ctx.scale(t.sx, t.sy);
      ctx.drawImage(t.piece, -t.w / 2, -t.h / 2);
      ctx.restore();
    },
    preview() {
      const t = this.t;
      if (!this.scr || this.scr.width !== app.doc.width || this.scr.height !== app.doc.height) this.scr = makeCanvas(app.doc.width, app.doc.height);
      const x = ctx2d(this.scr);
      x.clearRect(0, 0, this.scr.width, this.scr.height);
      x.drawImage(t.base, 0, 0);
      this.render(x);
      previewTarget(app, t.target, this.scr);
      app.view.invalidate(app.doc.active);
    },
    corners() {
      const t = this.t;
      const hw = (t.w / 2) * Math.abs(t.sx); const hh = (t.h / 2) * Math.abs(t.sy);
      const c = Math.cos(t.rot); const s = Math.sin(t.rot);
      const tf = (x, y) => ({ x: t.cx + x * c - y * s, y: t.cy + x * s + y * c });
      return {
        pts: [tf(-hw, -hh), tf(hw, -hh), tf(hw, hh), tf(-hw, hh)],
        mids: [tf(0, -hh), tf(hw, 0), tf(0, hh), tf(-hw, 0)],
        rotHandle: tf(0, -hh - 28 / app.view.zoom),
      };
    },
    hit(p) {
      const tol = 12 / app.view.zoom;
      if (this.t.quad) {
        const q = this.t.quad;
        for (let i = 0; i < 4; i++) if (Math.hypot(q[i].x - p.x, q[i].y - p.y) < tol) return { kind: 'qcorner', i };
        return { kind: pointInPoly(p, q) ? 'qmove' : 'none' };
      }
      const { pts, mids, rotHandle } = this.corners();
      const near = (a) => Math.hypot(a.x - p.x, a.y - p.y) < tol;
      if (near(rotHandle)) return { kind: 'rotate' };
      for (let i = 0; i < 4; i++) if (near(pts[i])) return { kind: 'corner', i };
      for (let i = 0; i < 4; i++) if (near(mids[i])) return { kind: 'edge', i };
      const t = this.t;
      const c = Math.cos(-t.rot); const s = Math.sin(-t.rot);
      const lx = (p.x - t.cx) * c - (p.y - t.cy) * s; const ly = (p.x - t.cx) * s + (p.y - t.cy) * c;
      if (Math.abs(lx) <= Math.abs(t.w * t.sx) / 2 && Math.abs(ly) <= Math.abs(t.h * t.sy) / 2) return { kind: 'move' };
      return { kind: 'rotate' };
    },
    down(p) {
      if (!this.t && !this.begin()) return;
      const t = this.t;
      if (o('transform').distort && !t.quad) t.quad = this.corners().pts.map((q) => ({ ...q }));
      this.drag = { ...this.hit(p), start: p, s0: { ...t, quad: t.quad && t.quad.map((q) => ({ ...q })) } };
      if (this.drag.kind === 'corner') this.drag.anchor = this.corners().pts[(this.drag.i + 2) % 4];
      if (this.drag.kind === 'edge') this.drag.anchor = this.corners().mids[(this.drag.i + 2) % 4];
    },
    move(p, e) {
      const g = this.drag;
      if (!g || !this.t) return;
      const t = this.t; const s0 = g.s0;
      if (g.kind === 'qcorner') { t.quad[g.i] = { x: p.x, y: p.y }; this.preview(); return; }
      if (g.kind === 'qmove') {
        t.quad = s0.quad.map((q) => ({ x: q.x + p.x - g.start.x, y: q.y + p.y - g.start.y }));
        this.preview();
        return;
      }
      if (g.kind === 'none') return;
      if (g.kind === 'move') {
        t.cx = s0.cx + (p.x - g.start.x); t.cy = s0.cy + (p.y - g.start.y);
      } else if (g.kind === 'rotate') {
        const a0 = Math.atan2(g.start.y - s0.cy, g.start.x - s0.cx);
        const a1 = Math.atan2(p.y - s0.cy, p.x - s0.cx);
        let r = s0.rot + a1 - a0;
        if (e.shiftKey) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
        t.rot = r;
      } else {
        const A = g.anchor;
        const c = Math.cos(-t.rot); const s = Math.sin(-t.rot);
        const vx = (p.x - A.x) * c - (p.y - A.y) * s;
        const vy = (p.x - A.x) * s + (p.y - A.y) * c;
        const sgnX = Math.sign(s0.sx) || 1; const sgnY = Math.sign(s0.sy) || 1;
        const cr = Math.cos(t.rot); const sr = Math.sin(t.rot);
        if (g.kind === 'corner') {
          const dirX = g.i === 1 || g.i === 2 ? 1 : -1; const dirY = g.i >= 2 ? 1 : -1;
          let nx = (vx * dirX) / t.w; let ny = (vy * dirY) / t.h;
          if (!e.shiftKey) { const k = Math.max(nx, ny); nx = k; ny = k; }
          t.sx = Math.max(0.01, nx) * sgnX; t.sy = Math.max(0.01, ny) * sgnY;
          const ox = (dirX * t.w * Math.abs(t.sx)) / 2; const oy = (dirY * t.h * Math.abs(t.sy)) / 2;
          t.cx = A.x + ox * cr - oy * sr; t.cy = A.y + ox * sr + oy * cr;
        } else if (g.i === 1 || g.i === 3) {
          const dir = g.i === 1 ? 1 : -1;
          t.sx = Math.max(0.01, (vx * dir) / t.w) * sgnX;
          const ox = (dir * t.w * Math.abs(t.sx)) / 2;
          t.cx = A.x + ox * cr; t.cy = A.y + ox * sr;
        } else {
          const dir = g.i === 2 ? 1 : -1;
          t.sy = Math.max(0.01, (vy * dir) / t.h) * sgnY;
          const oy = (dir * t.h * Math.abs(t.sy)) / 2;
          t.cx = A.x - oy * sr; t.cy = A.y + oy * cr;
        }
      }
      this.preview();
    },
    up() { this.drag = null; },
    flip(fx, fy) {
      if (!this.t && !this.begin()) return;
      if (this.t.quad) { const q = this.t.quad; this.t.quad = fx < 0 ? [q[1], q[0], q[3], q[2]] : [q[3], q[2], q[1], q[0]]; } else { this.t.sx *= fx; this.t.sy *= fy; }
      this.preview();
    },
    rotateBy(a) {
      if (!this.t && !this.begin()) return;
      if (this.t.quad) { const q = this.t.quad; this.t.quad = [q[3], q[0], q[1], q[2]]; } else this.t.rot += a;
      this.preview();
    },
    apply() {
      const t = this.t;
      if (!t) return;
      const x = t.target.ctx;
      x.clearRect(0, 0, t.target.canvas.width, t.target.canvas.height);
      x.drawImage(t.base, 0, 0);
      this.render(x);
      if (t.layer.text && !t.target.isMask) t.layer.text = null;
      this.t = null;
      app.override = null;
      app.commit('Free Transform');
      app.emit('layers');
    },
    cancel() {
      if (!this.t) return;
      this.t = null;
      app.override = null;
      app.view.invalidate();
    },
    deactivate() { this.apply(); },
    onKey(e) {
      if (e.key === 'Enter') { this.apply(); return true; }
      if (e.key === 'Escape') { this.cancel(); return true; }
      return false;
    },
    overlay(ctx, view) {
      if (!this.t) return;
      if (this.t.quad) {
        const sp = this.t.quad.map((q) => ({ x: view.panX + q.x * view.zoom, y: view.panY + q.y * view.zoom }));
        ctx.strokeStyle = '#3fd0ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        sp.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = '#fff';
        sp.forEach((q) => { ctx.fillRect(q.x - 5, q.y - 5, 10, 10); ctx.strokeRect(q.x - 5, q.y - 5, 10, 10); });
        return;
      }
      const { pts, mids, rotHandle } = this.corners();
      const S = (q) => ({ x: view.panX + q.x * view.zoom, y: view.panY + q.y * view.zoom });
      const sp = pts.map(S);
      ctx.strokeStyle = '#3fd0ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      sp.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
      ctx.stroke();
      const top = S(mids[0]); const rh = S(rotHandle);
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(rh.x, rh.y); ctx.stroke();
      ctx.fillStyle = '#fff';
      [...sp, ...mids.map(S)].forEach((q) => { ctx.fillRect(q.x - 4, q.y - 4, 8, 8); ctx.strokeRect(q.x - 4, q.y - 4, 8, 8); });
      ctx.beginPath(); ctx.arc(rh.x, rh.y, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const t = this.t;
      const deg = ((Math.round((t.rot * 180) / Math.PI) % 360) + 360) % 360;
      ctx.font = '12px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(`${Math.round(Math.abs(t.w * t.sx))} × ${Math.round(Math.abs(t.h * t.sy))}  ${deg}°`, sp[0].x, sp[0].y - 10);
    },
  };

  /* Selection */

  const marquee = {
    id: 'marquee', name: 'Marquee Select', key: 'M', icon: 'marquee', cursor: 'crosshair',
    hint: 'Drag to select. Shift adds, Alt subtracts. Hold Shift on a new selection for a square or circle.',
    defaults: { shape: 'rect', mode: 'replace', feather: 0 },
    options: [
      { id: 'shape', label: 'Shape', type: 'select', options: [['rect', 'Rectangle'], ['ellipse', 'Ellipse']] },
      { id: 'mode', label: 'Mode', type: 'select', options: SELECT_MODES },
      { id: 'feather', label: 'Feather', type: 'range', min: 0, max: 100, unit: 'px' },
      { id: 'subject', label: 'Select Subject', type: 'button', action: () => app.actions.selectSubject() },
    ],
    down(p, e) { this.a = p; this.mode = selectionMode(app, 'marquee', e); this.r = null; },
    move(p, e) {
      if (!this.a) return;
      this.r = normRect(this.a, p, e.shiftKey && this.mode === 'replace');
      app.view.request();
    },
    up() {
      if (!this.a) return;
      this.a = null;
      const raw = this.r;
      const r = raw && app.doc.clampRect(raw);
      this.r = null;
      if (!r || r.w < 2 || r.h < 2) {
        if (this.mode === 'replace') { app.doc.selection = null; app.emit('selection'); app.view.request(); }
        return;
      }
      const d = app.doc;
      const sel = o('marquee').shape === 'ellipse' ? Selection.fromEllipse(d.width, d.height, raw) : Selection.fromRect(d.width, d.height, r);
      applySelection(app, sel, this.mode, o('marquee').feather);
    },
    overlay(ctx, view) {
      if (!this.r) return;
      const s = view.rectToScreen(this.r);
      ctx.strokeStyle = '#fff';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      if (o('marquee').shape === 'ellipse') ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
      else ctx.rect(s.x, s.y, s.w, s.h);
      ctx.stroke();
    },
  };

  const lasso = {
    id: 'lasso', name: 'Lasso', key: 'L', icon: 'lasso', cursor: 'crosshair',
    hint: 'Freehand: drag around an area. Polygon: click points, then click the first point or press Enter to close.',
    defaults: { kind: 'free', mode: 'replace', feather: 0 },
    options: [
      { id: 'kind', label: 'Type', type: 'select', options: [['free', 'Freehand'], ['polygon', 'Polygon']] },
      { id: 'mode', label: 'Mode', type: 'select', options: SELECT_MODES },
      { id: 'feather', label: 'Feather', type: 'range', min: 0, max: 100, unit: 'px' },
    ],
    down(p, e) {
      if (o('lasso').kind === 'polygon') {
        if (!this.pts) { this.pts = [p]; this.mode = selectionMode(app, 'lasso', e); } else {
          const f = this.pts[0];
          if (this.pts.length > 2 && Math.hypot(f.x - p.x, f.y - p.y) < 10 / app.view.zoom) { this.finish(); return; }
          this.pts.push(p);
        }
        app.view.request();
        return;
      }
      this.pts = [p];
      this.mode = selectionMode(app, 'lasso', e);
      this.dragging = true;
    },
    move(p) {
      if (this.dragging && this.pts) {
        const l = this.pts[this.pts.length - 1];
        if (Math.hypot(l.x - p.x, l.y - p.y) * app.view.zoom > 2) this.pts.push(p);
        app.view.request();
      }
    },
    up() {
      if (this.dragging) { this.dragging = false; this.finish(); }
    },
    finish() {
      const pts = this.pts;
      this.pts = null;
      if (!pts || pts.length < 3) { app.view.request(); return; }
      const d = app.doc;
      applySelection(app, Selection.fromPolygon(d.width, d.height, pts), this.mode, o('lasso').feather);
    },
    cancel() { this.pts = null; this.dragging = false; app.view.request(); },
    onKey(e) {
      if (!this.pts) return false;
      if (e.key === 'Enter') { this.finish(); return true; }
      if (e.key === 'Escape') { this.cancel(); return true; }
      return false;
    },
    overlay(ctx, view) {
      if (!this.pts) return;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      this.pts.forEach((q, i) => { const x = view.panX + q.x * view.zoom; const y = view.panY + q.y * view.zoom; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      if (o('lasso').kind === 'polygon' && view.pointer) ctx.lineTo(view.pointer.x, view.pointer.y);
      ctx.stroke();
    },
  };

  const wand = {
    id: 'wand', name: 'Magic Wand', key: 'W', icon: 'wand', cursor: 'crosshair',
    hint: 'Click a color to select similar pixels. Shift adds, Alt subtracts.',
    defaults: { tolerance: 32, contiguous: 1, all: 1, mode: 'replace', feather: 0 },
    options: [
      { id: 'tolerance', label: 'Tolerance', type: 'range', min: 0, max: 255 },
      { id: 'contiguous', label: 'Contiguous', type: 'check' },
      { id: 'all', label: 'All layers', type: 'check' },
      { id: 'mode', label: 'Mode', type: 'select', options: SELECT_MODES },
      { id: 'subject', label: 'Select Subject', type: 'button', action: () => app.actions.selectSubject() },
    ],
    down(p, e) {
      const d = app.doc;
      const x = Math.floor(p.x); const y = Math.floor(p.y);
      if (x < 0 || y < 0 || x >= d.width || y >= d.height) return;
      const op = o('wand');
      const src = op.all ? d.composite() : d.layer.canvas;
      const img = ctx2d(src).getImageData(0, 0, d.width, d.height);
      const mask = regionMask(img, x, y, op.tolerance, !!op.contiguous);
      const sel = Selection.fromAlpha(d.width, d.height, mask);
      applySelection(app, sel, selectionMode(app, 'wand', e), op.feather);
    },
  };

  const crop = {
    id: 'crop', name: 'Crop', key: 'C', icon: 'crop', cursor: 'crosshair',
    hint: 'Drag a crop area, then press Enter or Apply. Esc cancels.',
    defaults: { ratio: 'free' },
    options: [
      { id: 'ratio', label: 'Ratio', type: 'select', options: [['free', 'Free'], ['1', '1:1 Square'], ['1.25', '4:5 Portrait'], ['0.5625', '16:9 Wide'], ['0.75', '4:3'], ['1.7778', '9:16 Story']] },
      { id: 'apply', label: 'Apply crop', type: 'button', action: () => crop.apply() },
      { id: 'cancelCrop', label: 'Cancel', type: 'button', action: () => crop.cancel() },
    ],
    down(p) { this.a = p; },
    move(p, e) {
      if (!this.a) return;
      const ratio = o('crop').ratio;
      let r = normRect(this.a, p, e.shiftKey && ratio === 'free');
      if (ratio !== 'free') {
        const k = parseFloat(ratio);
        const sw = Math.sign(p.x - this.a.x) || 1;
        const sh = Math.sign(p.y - this.a.y) || 1;
        const w = Math.max(Math.abs(p.x - this.a.x), Math.abs(p.y - this.a.y) / k);
        r = normRect(this.a, { x: this.a.x + sw * w, y: this.a.y + sh * w * k });
      }
      app.cropRect = app.doc.clampRect(r);
      app.view.request();
    },
    up() { this.a = null; },
    apply() {
      if (!app.cropRect) { toast('Drag on the image to choose a crop area first'); return; }
      app.doc.crop(app.cropRect);
      app.cropRect = null;
      app.view.fit();
      app.view.invalidate();
      app.commit('Crop');
      app.emit('doc');
    },
    cancel() { app.cropRect = null; app.view.request(); },
    onKey(e) {
      if (e.key === 'Enter') { this.apply(); return true; }
      if (e.key === 'Escape') { this.cancel(); return true; }
      return false;
    },
    overlay(ctx, view) {
      const r = app.cropRect;
      if (!r) return;
      const s = view.rectToScreen(r);
      ctx.fillStyle = 'rgba(5,8,18,0.6)';
      ctx.beginPath();
      ctx.rect(0, 0, view.cssW, view.cssH);
      ctx.rect(s.x, s.y + s.h, s.w, -s.h);
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(s.x + 0.5, s.y + 0.5, s.w, s.h);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      for (let i = 1; i < 3; i++) {
        ctx.moveTo(s.x + (s.w * i) / 3, s.y); ctx.lineTo(s.x + (s.w * i) / 3, s.y + s.h);
        ctx.moveTo(s.x, s.y + (s.h * i) / 3); ctx.lineTo(s.x + s.w, s.y + (s.h * i) / 3);
      }
      ctx.stroke();
      ctx.fillStyle = '#3fd0ff';
      [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([a, b]) => ctx.fillRect(s.x + s.w * a - 4, s.y + s.h * b - 4, 8, 8));
      ctx.font = '12px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(`${r.w} × ${r.h}`, s.x + 6, s.y - 8);
    },
  };

  /* Fill and shapes */

  const fill = {
    id: 'fill', name: 'Paint Bucket', key: 'G', icon: 'fill', cursor: 'crosshair',
    hint: 'Click to fill similar colors with the primary color.',
    defaults: { tolerance: 32, opacity: 100, contiguous: 1 },
    options: [
      { id: 'tolerance', label: 'Tolerance', type: 'range', min: 0, max: 255 },
      { id: 'opacity', label: 'Opacity', type: 'range', min: 1, max: 100, unit: '%' },
      { id: 'contiguous', label: 'Contiguous', type: 'check' },
    ],
    down(p) {
      const d = app.doc;
      const x = Math.floor(p.x); const y = Math.floor(p.y);
      if (x < 0 || y < 0 || x >= d.width || y >= d.height) return;
      const target = paintTarget(app);
      const op = o('fill');
      const img = target.ctx.getImageData(0, 0, d.width, d.height);
      const orig = new ImageData(new Uint8ClampedArray(img.data), d.width, d.height);
      floodFill(img, x, y, target.isMask ? [255, 255, 255] : hexToRgb(app.primary), op.tolerance, op.opacity / 100, !!op.contiguous);
      if (d.selection) blendBySelection(orig, img, d.selection, { x: 0, y: 0, w: d.width, h: d.height });
      target.ctx.putImageData(img, 0, 0);
      app.commit('Paint Bucket');
    },
  };

  const gradient = {
    id: 'gradient', name: 'Gradient', key: 'K', icon: 'gradient', cursor: 'crosshair',
    hint: 'Drag to draw a gradient from the primary to the secondary color.',
    defaults: { kind: 'linear', opacity: 100, transparent: 0 },
    options: [
      { id: 'kind', label: 'Type', type: 'select', options: [['linear', 'Linear'], ['radial', 'Radial'], ['conic', 'Angle']] },
      { id: 'opacity', label: 'Opacity', type: 'range', min: 1, max: 100, unit: '%' },
      { id: 'transparent', label: 'Fade to transparent', type: 'check' },
    ],
    down(p) { this.a = p; this.b = null; this.s = new StrokeSession(app); },
    move(p) {
      if (!this.s) return;
      this.b = p;
      this.draw();
      this.s.preview(o('gradient').opacity / 100);
    },
    draw() {
      const op = o('gradient');
      const { a, b } = this;
      const x = this.s.sctx;
      this.s.clear();
      let g;
      if (op.kind === 'radial') g = x.createRadialGradient(a.x, a.y, 0, a.x, a.y, Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)));
      else if (op.kind === 'conic' && x.createConicGradient) g = x.createConicGradient(Math.atan2(b.y - a.y, b.x - a.x), a.x, a.y);
      else g = x.createLinearGradient(a.x, a.y, b.x, b.y);
      const mask = this.s.target.isMask;
      const c1 = mask ? '#ffffff' : app.primary;
      const [r2, g2, b2] = hexToRgb(op.transparent || mask ? c1 : app.secondary);
      g.addColorStop(0, c1);
      g.addColorStop(1, `rgba(${r2},${g2},${b2},${op.transparent || mask ? 0 : 1})`);
      x.fillStyle = g;
      x.fillRect(0, 0, app.doc.width, app.doc.height);
    },
    up() {
      if (!this.s) return;
      if (this.b) this.s.commit(o('gradient').opacity / 100, 'Gradient');
      else this.s.cancel();
      this.s = null; this.b = null;
    },
    cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
  };

  const shape = {
    id: 'shape', name: 'Shapes', key: 'U', icon: 'shape', cursor: 'crosshair',
    hint: 'Drag to draw. Hold Shift to keep proportions. Each shape goes on its own layer.',
    defaults: { shape: 'rect', style: 'fill', stroke: 6, radius: 0, sides: 6 },
    options: [
      { id: 'shape', label: 'Shape', type: 'select', options: [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['polygon', 'Polygon'], ['star', 'Star'], ['heart', 'Heart'], ['line', 'Line'], ['arrow', 'Arrow']] },
      { id: 'style', label: 'Style', type: 'select', options: [['fill', 'Fill'], ['stroke', 'Outline'], ['both', 'Fill and outline']] },
      { id: 'stroke', label: 'Outline', type: 'range', min: 1, max: 80, unit: 'px' },
      { id: 'radius', label: 'Corner', type: 'range', min: 0, max: 300, unit: 'px' },
      { id: 'sides', label: 'Sides', type: 'range', min: 3, max: 12 },
    ],
    down(p) {
      this.a = p;
      this.b = null;
      app.doc.addLayer(`Shape ${app.doc.layers.length}`);
      app.emit('layers');
      this.s = new StrokeSession(app);
    },
    move(p, e) {
      if (!this.s) return;
      this.b = p;
      this.draw(e.shiftKey);
      this.s.preview(1);
    },
    draw(constrain) {
      const op = o('shape');
      const x = this.s.sctx;
      this.s.clear();
      x.fillStyle = app.primary;
      x.strokeStyle = op.style === 'both' ? app.secondary : app.primary;
      x.lineWidth = op.stroke;
      x.lineJoin = 'round';
      x.lineCap = 'round';
      const { a, b } = this;
      const r = normRect(a, b, constrain);
      const cx = r.x + r.w / 2; const cy = r.y + r.h / 2;
      x.beginPath();
      if (op.shape === 'rect') {
        if (x.roundRect) x.roundRect(r.x, r.y, r.w, r.h, Math.min(op.radius, r.w / 2, r.h / 2));
        else x.rect(r.x, r.y, r.w, r.h);
      } else if (op.shape === 'ellipse') {
        x.ellipse(cx, cy, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
      } else if (op.shape === 'star' || op.shape === 'polygon') {
        const n = op.shape === 'star' ? Math.max(3, op.sides) * 2 : Math.max(3, op.sides);
        for (let i = 0; i < n; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI * 2) / n;
          const k = op.shape === 'star' && i % 2 ? 0.45 : 1;
          const px = cx + Math.cos(ang) * (r.w / 2) * k;
          const py = cy + Math.sin(ang) * (r.h / 2) * k;
          if (i) x.lineTo(px, py); else x.moveTo(px, py);
        }
        x.closePath();
      } else if (op.shape === 'heart') {
        const { w, h } = r;
        x.moveTo(cx, r.y + h * 0.3);
        x.bezierCurveTo(cx, r.y, r.x, r.y, r.x, r.y + h * 0.35);
        x.bezierCurveTo(r.x, r.y + h * 0.65, cx, r.y + h * 0.8, cx, r.y + h);
        x.bezierCurveTo(cx, r.y + h * 0.8, r.x + w, r.y + h * 0.65, r.x + w, r.y + h * 0.35);
        x.bezierCurveTo(r.x + w, r.y, cx, r.y, cx, r.y + h * 0.3);
        x.closePath();
      } else {
        let bx = b.x; let by = b.y;
        if (constrain) {
          const ang = Math.round(Math.atan2(by - a.y, bx - a.x) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(bx - a.x, by - a.y);
          bx = a.x + Math.cos(ang) * len; by = a.y + Math.sin(ang) * len;
        }
        x.moveTo(a.x, a.y); x.lineTo(bx, by);
        if (op.shape === 'arrow') {
          const ang = Math.atan2(by - a.y, bx - a.x);
          const hl = Math.max(12, op.stroke * 4);
          x.moveTo(bx, by); x.lineTo(bx - hl * Math.cos(ang - 0.45), by - hl * Math.sin(ang - 0.45));
          x.moveTo(bx, by); x.lineTo(bx - hl * Math.cos(ang + 0.45), by - hl * Math.sin(ang + 0.45));
        }
        x.strokeStyle = app.primary;
        x.stroke();
        return;
      }
      if (op.style !== 'stroke') x.fill();
      if (op.style !== 'fill') x.stroke();
    },
    up() {
      if (!this.s) return;
      if (this.b) { this.s.commit(1, 'Shape'); app.emit('layers'); } else { this.s.cancel(); app.doc.removeLayer(); app.emit('layers'); }
      this.s = null; this.b = null;
    },
    cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
  };

  /* Text with live, on canvas editing */

  const FONTS = [['Inter', 'Inter'], ['Arial', 'Arial'], ['Helvetica', 'Helvetica'], ['Segoe UI', 'Segoe UI'], ['Roboto', 'Roboto'], ['Georgia', 'Georgia'], ['Times New Roman', 'Times New Roman'], ['Garamond', 'Garamond'], ['Verdana', 'Verdana'], ['Trebuchet MS', 'Trebuchet'], ['Tahoma', 'Tahoma'], ['Impact', 'Impact'], ['Courier New', 'Courier New'], ['Comic Sans MS', 'Comic Sans'], ['Brush Script MT', 'Brush Script'], ['serif', 'Serif'], ['sans-serif', 'Sans Serif'], ['monospace', 'Monospace'], ['cursive', 'Handwriting']];

  const text = {
    id: 'text', name: 'Text', key: 'T', icon: 'text', cursor: 'text',
    hint: 'Click to add text or click existing text to edit it, then type on the image. Esc or Ctrl+Enter finishes.',
    defaults: { font: 'Inter', size: 0, weight: '700', italic: 0, align: 'left', outline: 0, outlineColor: '#000000', outlineWidth: 3, background: 0, spacing: 0, lineHeight: 1.2 },
    options: [
      { id: 'font', label: 'Font', type: 'select', options: FONTS },
      { id: 'size', label: 'Size', type: 'number', min: 4, max: 3000 },
      { id: 'weight', label: 'Weight', type: 'select', options: [['300', 'Light'], ['400', 'Regular'], ['600', 'Semibold'], ['700', 'Bold'], ['900', 'Black']] },
      { id: 'italic', label: 'Italic', type: 'check' },
      { id: 'align', label: 'Align', type: 'select', options: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] },
      { id: 'spacing', label: 'Spacing', type: 'number', min: -50, max: 200 },
      { id: 'outline', label: 'Outline', type: 'check' },
      { id: 'outlineColor', label: '', type: 'color' },
      { id: 'outlineWidth', label: 'Width', type: 'number', min: 1, max: 100 },
      { id: 'background', label: 'Label', type: 'check' },
      { id: 'done', label: 'Done', type: 'button', action: () => text.finish() },
    ],
    activeTextLayer() {
      if (this.editing) return this.editing;
      const l = app.doc && app.doc.layer;
      return l && l.text ? l : null;
    },
    onOption() {
      const l = this.activeTextLayer();
      if (!l) return;
      Object.assign(l.text, this.settings(l.text.size));
      renderText(l);
      app.view.invalidate();
      this.position();
      if (!this.editing) app.commit('Text Style');
    },
    onColor() {
      const l = this.activeTextLayer();
      if (!l) return;
      l.text.color = app.primary;
      l.text.backgroundColor = app.secondary;
      renderText(l);
      app.view.invalidate();
      this.position();
      if (!this.editing) app.commit('Text Color');
    },
    settings(fallbackSize = 72) {
      const op = o('text');
      return {
        font: op.font, size: +op.size || fallbackSize, weight: op.weight, italic: !!op.italic, align: op.align,
        outline: !!op.outline, outlineColor: op.outlineColor, outlineWidth: +op.outlineWidth || 1,
        background: !!op.background, backgroundColor: app.secondary, spacing: +op.spacing || 0, lineHeight: +op.lineHeight || 1.2,
      };
    },
    hitText(p) {
      const d = app.doc;
      for (let i = d.layers.length - 1; i >= 0; i--) {
        const l = d.layers[i];
        if (!l.text || !l.visible) continue;
        const m = measureText(l.text);
        const pad = l.text.size * 0.3;
        if (p.x >= m.x - pad && p.x <= m.x + m.w + pad && p.y >= m.y - pad && p.y <= m.y + m.h + pad) return i;
      }
      return -1;
    },
    down(p) {
      if (this.editing) { this.finish(); return; }
      const d = app.doc;
      const hit = this.hitText(p);
      if (hit >= 0) {
        d.active = hit;
        app.emit('layers');
        this.edit(d.layers[hit], false);
        return;
      }
      const op = o('text');
      if (!+op.size) op.size = Math.round(Math.max(24, Math.min(d.width, d.height) / 12));
      const l = d.addLayer('Text');
      l.text = { ...this.settings(), value: '', x: p.x, y: p.y - (+op.size) * 0.5, color: app.primary };
      app.emit('layers');
      this.edit(l, true);
    },
    edit(layer, isNew) {
      if (this.editing) this.finish();
      this.editing = layer;
      this.isNew = isNew;
      const t = layer.text;
      Object.assign(o('text'), {
        font: t.font, size: t.size, weight: t.weight, italic: t.italic ? 1 : 0, align: t.align, spacing: t.spacing || 0,
        outline: t.outline ? 1 : 0, outlineColor: t.outlineColor, outlineWidth: t.outlineWidth, background: t.background ? 1 : 0,
      });
      app.emit('tool');
      const ta = document.createElement('textarea');
      ta.className = 'text-editor';
      ta.value = t.value;
      ta.spellcheck = false;
      ta.setAttribute('autocapitalize', 'off');
      ta.setAttribute('aria-label', 'Text');
      document.getElementById('stage').appendChild(ta);
      this.ta = ta;
      ta.addEventListener('input', () => {
        t.value = ta.value;
        layer.name = t.value.trim() ? `Text: ${t.value.trim().split('\n')[0].slice(0, 24)}` : 'Text';
        renderText(layer);
        app.view.invalidate();
        this.position();
      });
      ta.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); this.finish(); }
      });
      ta.addEventListener('pointerdown', (e) => e.stopPropagation());
      renderText(layer);
      this.position();
      app.view.invalidate();
      const focus = () => { if (this.ta === ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } };
      focus();
      setTimeout(focus, 0);
    },
    position() {
      const ta = this.ta;
      const l = this.editing;
      if (!ta || !l || !l.text) return;
      const t = l.text;
      const v = app.view;
      const m = measureText(t);
      const z = v.zoom;
      const pad = 4;
      ta.style.left = `${v.panX + m.x * z - pad}px`;
      ta.style.top = `${v.panY + m.y * z - pad}px`;
      ta.style.width = `${Math.max(40, (m.w + t.size * 0.8) * z) + pad * 2}px`;
      ta.style.height = `${Math.max(t.size * z * 1.3, m.h * z + t.size * z * 0.2) + pad * 2}px`;
      ta.style.font = `${t.italic ? 'italic ' : ''}${t.weight} ${t.size * z}px "${t.font}", system-ui, sans-serif`;
      ta.style.lineHeight = `${t.lineHeight || 1.2}`;
      ta.style.letterSpacing = `${(t.spacing || 0) * z}px`;
      ta.style.caretColor = t.color;
    },
    finish() {
      const l = this.editing;
      if (!l) return;
      if (!l.text) { this.abort(); return; }
      this.editing = null;
      if (this.ta) { this.ta.remove(); this.ta = null; }
      const d = app.doc;
      if (!l.text.value.trim()) {
        const i = d.layers.indexOf(l);
        if (i >= 0) {
          if (this.isNew) d.removeLayer(i);
          else { d.active = i; d.removeLayer(i); app.commit('Delete Text'); }
        }
        app.emit('layers');
        app.view.invalidate();
        return;
      }
      renderText(l);
      app.commit(this.isNew ? 'Add Text' : 'Edit Text');
      app.emit('layers');
    },
    deactivate() { this.finish(); },
    cancel() { this.finish(); },
  };

  const eyedropper = {
    id: 'eyedropper', name: 'Eyedropper', key: 'I', icon: 'eyedropper', cursor: 'crosshair',
    hint: 'Click to pick the primary color. Alt click picks the secondary color.',
    down(p, e) { this.pick(p, e); },
    move(p, e) { if (e.buttons) this.pick(p, e); },
    pick(p, e) {
      const d = app.doc;
      const x = Math.floor(p.x); const y = Math.floor(p.y);
      if (x < 0 || y < 0 || x >= d.width || y >= d.height) return;
      const comp = app.view.comp || d.composite();
      const px = ctx2d(comp).getImageData(x, y, 1, 1).data;
      const hex = rgbToHex(px[0], px[1], px[2]);
      if (e.altKey) app.setSecondary(hex); else app.setPrimary(hex);
    },
  };

  const hand = {
    id: 'hand', name: 'Hand', key: 'H', icon: 'hand', cursor: 'grab',
    hint: 'Drag to pan. Hold Space with any tool to pan quickly.',
    pan: true,
  };

  const zoom = {
    id: 'zoom', name: 'Zoom', key: 'Z', icon: 'zoom', cursor: 'zoom-in',
    hint: 'Click to zoom in, Alt click to zoom out. Ctrl and mouse wheel zooms anywhere.',
    down(p, e) {
      const l = app.view.local(e);
      app.view.zoomBy(e.altKey ? 1 / 1.5 : 1.5, l.x, l.y);
    },
  };


  /* Liquify */

  const liquify = {
    id: 'liquify', name: 'Liquify', key: 'Y', icon: 'liquify', cursor: 'none',
    hint: 'Push moves pixels, Bloat enlarges, Pinch shrinks, Twirl rotates and Restore paints the original back. Hold still to keep bloating, pinching or twirling.',
    defaults: { mode: 'push', size: 160, strength: 50 },
    options: [
      { id: 'mode', label: 'Mode', type: 'select', options: [['push', 'Push'], ['bloat', 'Bloat'], ['pinch', 'Pinch'], ['twirlR', 'Twirl right'], ['twirlL', 'Twirl left'], ['restore', 'Restore']] },
      { id: 'size', label: 'Size', type: 'range', min: 10, max: 800, unit: 'px' },
      { id: 'strength', label: 'Strength', type: 'range', min: 1, max: 100, unit: '%' },
    ],
    down(p) {
      const target = paintTarget(app);
      if (target.isMask) { toast('Liquify works on layer pixels.'); return; }
      if (target.layer.text) target.layer.text = null;
      this.target = target;
      this.orig = target.ctx.getImageData(0, 0, target.canvas.width, target.canvas.height);
      this.last = p;
      this.active = true;
      if (o('liquify').mode !== 'push') {
        this.step(p, { x: 0, y: 0 });
        this.timer = setInterval(() => this.step(this.last, { x: 0, y: 0 }), 40);
      }
    },
    step(c, delta) {
      const op = o('liquify');
      const r = op.size / 2;
      const k = op.strength / 100;
      const d = app.doc;
      const reg = d.clampRect({ x: c.x - r - 2, y: c.y - r - 2, w: r * 2 + 4, h: r * 2 + 4 });
      if (!reg) return;
      const ctx = this.target.ctx;
      const img = ctx.getImageData(reg.x, reg.y, reg.w, reg.h);
      const src = Uint8ClampedArray.from(img.data);
      const out = img.data;
      const W = reg.w; const H = reg.h;
      const orig = this.orig.data; const OW = this.orig.width;
      const sample = (sx, sy, o4) => {
        const x0 = Math.max(0, Math.min(W - 1, Math.floor(sx))); const y0 = Math.max(0, Math.min(H - 1, Math.floor(sy)));
        const x1 = Math.min(W - 1, x0 + 1); const y1 = Math.min(H - 1, y0 + 1);
        const fx = Math.max(0, Math.min(1, sx - x0)); const fy = Math.max(0, Math.min(1, sy - y0));
        for (let ch = 0; ch < 4; ch++) {
          const a = src[(y0 * W + x0) * 4 + ch]; const b = src[(y0 * W + x1) * 4 + ch];
          const cc = src[(y1 * W + x0) * 4 + ch]; const dd = src[(y1 * W + x1) * 4 + ch];
          out[o4 + ch] = (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + dd * fx) * fy;
        }
      };
      const cx = c.x - reg.x; const cy = c.y - reg.y;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const dx = x - cx; const dy = y - cy;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist >= r) continue;
          const t = 1 - (dist / r) ** 2;
          const f = t * t * k;
          const o4 = (y * W + x) * 4;
          if (op.mode === 'push') sample(x - delta.x * f * 1.2, y - delta.y * f * 1.2, o4);
          else if (op.mode === 'bloat') sample(cx + dx * (1 - 0.1 * f), cy + dy * (1 - 0.1 * f), o4);
          else if (op.mode === 'pinch') sample(cx + dx * (1 + 0.1 * f), cy + dy * (1 + 0.1 * f), o4);
          else if (op.mode === 'twirlR' || op.mode === 'twirlL') {
            const a = (op.mode === 'twirlR' ? -1 : 1) * 0.12 * f;
            const ca = Math.cos(a); const sa = Math.sin(a);
            sample(cx + dx * ca - dy * sa, cy + dx * sa + dy * ca, o4);
          } else {
            const gi = ((reg.y + y) * OW + reg.x + x) * 4;
            for (let ch = 0; ch < 4; ch++) out[o4 + ch] = src[o4 + ch] + (orig[gi + ch] - src[o4 + ch]) * Math.min(1, f * 0.5);
          }
        }
      }
      ctx.putImageData(img, reg.x, reg.y);
      app.view.invalidate(app.doc.active);
    },
    move(p) {
      if (!this.active) return;
      if (o('liquify').mode === 'push') {
        const dx = p.x - this.last.x; const dy = p.y - this.last.y;
        const dist = Math.hypot(dx, dy);
        const maxStep = Math.max(2, o('liquify').size / 8);
        const n = Math.max(1, Math.ceil(dist / maxStep));
        for (let i = 1; i <= n; i++) {
          const q = { x: this.last.x + (dx * i) / n, y: this.last.y + (dy * i) / n };
          this.step(q, { x: dx / n, y: dy / n });
        }
      }
      this.last = p;
    },
    up() {
      clearInterval(this.timer);
      if (!this.active) return;
      this.active = false;
      this.orig = null;
      app.commit('Liquify');
    },
    cancel() {
      clearInterval(this.timer);
      if (!this.active) return;
      this.active = false;
      this.target.ctx.putImageData(this.orig, 0, 0);
      this.orig = null;
      app.view.invalidate();
    },
    abort() { clearInterval(this.timer); this.active = false; this.orig = null; },
    overlay: brushOverlay(app, 'liquify'),
  };

  /* Pen and paths */

  const pen = {
    id: 'pen', name: 'Pen', key: 'P', icon: 'pen', cursor: 'crosshair',
    hint: 'Click to add corner points, drag to make curves. Click the first point to close the path, or press Enter to finish. Then choose an action.',
    defaults: { width: 6 },
    options: [
      { id: 'width', label: 'Stroke', type: 'range', min: 1, max: 100, unit: 'px' },
      { id: 'toSel', label: 'Make Selection', type: 'button', action: () => pen.apply('select') },
      { id: 'fillP', label: 'Fill', type: 'button', action: () => pen.apply('fill') },
      { id: 'strokeP', label: 'Stroke', type: 'button', action: () => pen.apply('stroke') },
      { id: 'clearP', label: 'Clear Path', type: 'button', action: () => pen.clear() },
    ],
    animated: false,
    path() {
      const pts = this.pts || (app.path && app.path.pts);
      const closed = this.pts ? false : app.path && app.path.closed;
      if (!pts || pts.length < 2) return null;
      return buildPath(pts, closed);
    },
    down(p) {
      if (!this.pts) {
        if (app.path) app.path = null;
        this.pts = [];
      }
      const f = this.pts[0];
      if (f && this.pts.length > 2 && Math.hypot(f.x - p.x, f.y - p.y) < 10 / app.view.zoom) { this.finish(true); return; }
      this.cur = { x: p.x, y: p.y, hin: null, hout: null };
      this.pts.push(this.cur);
      this.dragging = true;
      app.view.request();
    },
    move(p) {
      if (!this.dragging || !this.cur) return;
      const c = this.cur;
      if (Math.hypot(p.x - c.x, p.y - c.y) * app.view.zoom < 3) return;
      c.hout = { x: p.x, y: p.y };
      c.hin = { x: 2 * c.x - p.x, y: 2 * c.y - p.y };
      app.view.request();
    },
    up() { this.dragging = false; this.cur = null; },
    finish(closed = false) {
      if (!this.pts || this.pts.length < 2) { this.pts = null; app.view.request(); return; }
      app.path = { pts: this.pts, closed };
      this.pts = null;
      app.view.request();
      toast('Path ready. Use Make Selection, Fill or Stroke in the options bar.');
    },
    clear() { this.pts = null; app.path = null; app.view.request(); },
    apply(kind) {
      if (this.pts) this.finish(kind !== 'stroke');
      if (!app.path) { toast('Draw a path first'); return; }
      const d = app.doc;
      const path = buildPath(app.path.pts, app.path.closed || kind !== 'stroke');
      if (kind === 'select') {
        const xs = app.path.pts.flatMap((q) => [q.x, q.hin ? q.hin.x : q.x, q.hout ? q.hout.x : q.x]);
        const ys = app.path.pts.flatMap((q) => [q.y, q.hin ? q.hin.y : q.y, q.hout ? q.hout.y : q.y]);
        const b = { x: Math.min(...xs), y: Math.min(...ys) };
        b.w = Math.max(...xs) - b.x + 1; b.h = Math.max(...ys) - b.y + 1;
        d.selection = Selection.fromPath(d.width, d.height, path, b);
        d.selection.bounds = d.selection.computeBounds();
        if (!d.selection.bounds) d.selection = null;
        app.emit('selection');
        app.view.request();
        return;
      }
      const l = d.addLayer(kind === 'fill' ? 'Path Fill' : 'Path Stroke');
      const x = l.ctx;
      x.lineJoin = 'round'; x.lineCap = 'round';
      if (kind === 'fill') { x.fillStyle = app.primary; x.fill(path); } else { x.strokeStyle = app.primary; x.lineWidth = o('pen').width; x.stroke(path); }
      app.commit(kind === 'fill' ? 'Fill Path' : 'Stroke Path');
      app.emit('layers');
    },
    onKey(e) {
      if (e.key === 'Enter' && this.pts) { this.finish(false); return true; }
      if (e.key === 'Escape') { this.clear(); return true; }
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.pts && this.pts.length) { this.pts.pop(); app.view.request(); return true; }
      return false;
    },
    abort() { this.pts = null; this.dragging = false; },
    overlay(ctx, view) {
      const pts = this.pts || (app.path && app.path.pts);
      if (!pts || !pts.length) return;
      const S = (q) => ({ x: view.panX + q.x * view.zoom, y: view.panY + q.y * view.zoom });
      ctx.save();
      ctx.translate(view.panX, view.panY);
      ctx.scale(view.zoom, view.zoom);
      const path = buildPath(pts, !this.pts && app.path && app.path.closed);
      ctx.lineWidth = 1.5 / view.zoom;
      ctx.strokeStyle = '#3fd0ff';
      ctx.stroke(path);
      ctx.restore();
      ctx.lineWidth = 1;
      pts.forEach((q) => {
        const a = S(q);
        ['hin', 'hout'].forEach((h) => {
          if (!q[h]) return;
          const b = S(q[h]);
          ctx.strokeStyle = 'rgba(63,208,255,.6)';
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          ctx.fillStyle = '#3fd0ff';
          ctx.beginPath(); ctx.arc(b.x, b.y, 3, 0, Math.PI * 2); ctx.fill();
        });
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#2f6bff';
        ctx.fillRect(a.x - 4, a.y - 4, 8, 8);
        ctx.strokeRect(a.x - 4, a.y - 4, 8, 8);
      });
      if (this.pts && view.pointer) {
        const l = S(pts[pts.length - 1]);
        ctx.strokeStyle = 'rgba(255,255,255,.5)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(view.pointer.x, view.pointer.y); ctx.stroke();
      }
    },
  };

  const tools = [
    move, transform, marquee, lasso, wand, crop,
    paintTool('brush', 'Brush', 'B', 'brush', 'paint'),
    paintTool('eraser', 'Eraser', 'E', 'eraser', 'erase'),
    clone, heal, retouch, smudge, liquify,
    fill, gradient, shape, pen, text, eyedropper, hand, zoom,
  ];
  tools.forEach((t) => {
    app.opts[t.id] = { ...(t.defaults || {}) };
    if (!t.abort) {
      t.abort = function abort() {
        if (this.s) { cancelAnimationFrame(this.s.raf); this.s = null; }
        this.t = null; this.drag = null; this.pts = null; this.dragging = false; this.a = null; this.r = null;
        this.orig = null; this.float = null; this.active = false;
      };
    }
  });
  text.abort = function abort() {
    if (this.ta) { this.ta.remove(); this.ta = null; }
    this.editing = null;
  };
  return tools;
}

function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]; const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// Homography from the unit square to quad q (clockwise from top left).
function squareToQuad(q) {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x; const dx2 = p3.x - p2.x; const dy1 = p1.y - p2.y; const dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x; const sy = p0.y - p1.y + p2.y - p3.y;
  let g = 0; let h = 0;
  const den = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  const a = p1.x - p0.x + g * p1.x; const b = p3.x - p0.x + h * p3.x; const c = p0.x;
  const d = p1.y - p0.y + g * p1.y; const e = p3.y - p0.y + h * p3.y; const f = p0.y;
  return (u, v) => { const w = g * u + h * v + 1; return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w }; };
}

// Draws img into a four point quad with true perspective, using many small triangles.
export function drawQuad(ctx, img, quad, n = 20) {
  const H = squareToQuad(quad);
  const W = img.width; const Ht = img.height;
  const tri = (s0, s1, s2, d0, d1, d2) => {
    // Expand the destination triangle slightly to hide seams.
    const cx = (d0.x + d1.x + d2.x) / 3; const cy = (d0.y + d1.y + d2.y) / 3;
    const grow = (q) => { const vx = q.x - cx; const vy = q.y - cy; const l = Math.hypot(vx, vy) || 1; return { x: q.x + (vx / l) * 0.6, y: q.y + (vy / l) * 0.6 }; };
    const e0 = grow(d0); const e1 = grow(d1); const e2 = grow(d2);
    const den = s0.x * (s2.y - s1.y) - s1.x * s2.y + s2.x * s1.y + (s1.x - s2.x) * s0.y;
    if (!den) return;
    const m11 = -(s0.y * (d2.x - d1.x) - s1.y * d2.x + s2.y * d1.x + (s1.y - s2.y) * d0.x) / den;
    const m12 = (s1.y * d2.y + s0.y * (d1.y - d2.y) - s2.y * d1.y + (s2.y - s1.y) * d0.y) / den;
    const m21 = (s0.x * (d2.x - d1.x) - s1.x * d2.x + s2.x * d1.x + (s1.x - s2.x) * d0.x) / den;
    const m22 = -(s1.x * d2.y + s0.x * (d1.y - d2.y) - s2.x * d1.y + (s2.x - s1.x) * d0.y) / den;
    const dx = (s0.x * (s2.y * d1.x - s1.y * d2.x) + s0.y * (s1.x * d2.x - s2.x * d1.x) + (s2.x * s1.y - s1.x * s2.y) * d0.x) / den;
    const dy = (s0.x * (s2.y * d1.y - s1.y * d2.y) + s0.y * (s1.x * d2.y - s2.x * d1.y) + (s2.x * s1.y - s1.x * s2.y) * d0.y) / den;
    ctx.save();
    ctx.beginPath(); ctx.moveTo(e0.x, e0.y); ctx.lineTo(e1.x, e1.y); ctx.lineTo(e2.x, e2.y); ctx.closePath(); ctx.clip();
    ctx.transform(m11, m12, m21, m22, dx, dy);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u0 = i / n; const u1 = (i + 1) / n; const v0 = j / n; const v1 = (j + 1) / n;
      const s00 = { x: u0 * W, y: v0 * Ht }; const s10 = { x: u1 * W, y: v0 * Ht }; const s01 = { x: u0 * W, y: v1 * Ht }; const s11 = { x: u1 * W, y: v1 * Ht };
      const d00 = H(u0, v0); const d10 = H(u1, v0); const d01 = H(u0, v1); const d11 = H(u1, v1);
      tri(s00, s10, s11, d00, d10, d11);
      tri(s00, s11, s01, d00, d11, d01);
    }
  }
}

export function buildPath(pts, closed) {
  const p = new Path2D();
  pts.forEach((q, i) => {
    if (!i) { p.moveTo(q.x, q.y); return; }
    const a = pts[i - 1];
    const c1 = a.hout || a; const c2 = q.hin || q;
    p.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, q.x, q.y);
  });
  if (closed && pts.length > 2) {
    const a = pts[pts.length - 1]; const q = pts[0];
    const c1 = a.hout || a; const c2 = q.hin || q;
    p.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, q.x, q.y);
    p.closePath();
  }
  return p;
}

// Bounding box of non transparent pixels.
export function contentBounds(canvas) {
  const w = canvas.width; const h = canvas.height;
  const d = ctx2d(canvas).getImageData(0, 0, w, h).data;
  let x0 = w; let y0 = h; let x1 = -1; let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 2) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Returns a Uint8 alpha mask (255 selected) of pixels similar to the one at (sx, sy).
export function regionMask(img, sx, sy, tol, contiguous) {
  const { width: w, height: h, data: d } = img;
  const i0 = (sy * w + sx) * 4;
  const tr = d[i0]; const tg = d[i0 + 1]; const tb = d[i0 + 2]; const ta = d[i0 + 3];
  const match = (i) => Math.abs(d[i] - tr) <= tol && Math.abs(d[i + 1] - tg) <= tol && Math.abs(d[i + 2] - tb) <= tol && Math.abs(d[i + 3] - ta) <= tol;
  const mask = new Uint8Array(w * h);
  if (!contiguous) {
    for (let p = 0; p < w * h; p++) if (match(p * 4)) mask[p] = 255;
    return mask;
  }
  const stack = new Int32Array(w * h + 1);
  let sp = 0;
  stack[sp++] = sy * w + sx;
  mask[sy * w + sx] = 255;
  while (sp) {
    const p = stack[--sp];
    const x = p % w;
    const y = (p - x) / w;
    const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
    for (let k = 0; k < 4; k++) {
      const q = nb[k];
      if (q < 0 || mask[q]) continue;
      if (match(q * 4)) { mask[q] = 255; stack[sp++] = q; }
    }
  }
  return mask;
}

export function floodFill(img, sx, sy, rgb, tol, alpha, contiguous) {
  const mask = regionMask(img, sx, sy, tol, contiguous);
  const d = img.data;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const i = p * 4;
    const a0 = d[i + 3] / 255;
    const outA = alpha + a0 * (1 - alpha);
    if (outA <= 0) continue;
    d[i] = (rgb[0] * alpha + d[i] * a0 * (1 - alpha)) / outA;
    d[i + 1] = (rgb[1] * alpha + d[i + 1] * a0 * (1 - alpha)) / outA;
    d[i + 2] = (rgb[2] * alpha + d[i + 2] * a0 * (1 - alpha)) / outA;
    d[i + 3] = outA * 255;
  }
}
