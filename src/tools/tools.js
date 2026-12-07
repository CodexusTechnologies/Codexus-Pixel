// Every Codexus Pixel tool. A tool may implement down, move, up, overlay, cancel and onKey.
import { makeCanvas, ctx2d } from '../core/doc.js';
import { openForm, toast } from '../ui/dialogs.js';

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function clipToSelection(ctx, doc) {
  if (!doc.selection) return;
  const s = doc.selection;
  ctx.beginPath();
  ctx.rect(s.x, s.y, s.w, s.h);
  ctx.clip();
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

function makeDab(size, hardness, color) {
  const s = Math.max(1, Math.ceil(size));
  const c = makeCanvas(s + 2, s + 2);
  const x = c.getContext('2d');
  const r = size / 2;
  const cx = (s + 2) / 2;
  if (hardness >= 0.99) {
    x.fillStyle = color;
    x.beginPath();
    x.arc(cx, cx, Math.max(0.5, r), 0, Math.PI * 2);
    x.fill();
  } else {
    const [R, G, B] = hexToRgb(color);
    const g = x.createRadialGradient(cx, cx, 0, cx, cx, Math.max(0.5, r));
    g.addColorStop(0, `rgba(${R},${G},${B},1)`);
    g.addColorStop(Math.max(0.01, hardness), `rgba(${R},${G},${B},1)`);
    g.addColorStop(1, `rgba(${R},${G},${B},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, s + 2, s + 2);
  }
  return c;
}

// Shared machinery for tools that paint onto a temporary stroke layer before committing.
class StrokeSession {
  constructor(app, mode = 'paint') {
    this.app = app;
    const d = app.doc;
    this.mode = mode;
    this.stroke = makeCanvas(d.width, d.height);
    this.sctx = ctx2d(this.stroke);
    this.scratch = makeCanvas(d.width, d.height);
    this.xctx = ctx2d(this.scratch);
    this.sctx.save();
    clipToSelection(this.sctx, d);
  }

  clear() {
    this.sctx.save();
    this.sctx.setTransform(1, 0, 0, 1, 0, 0);
    this.sctx.clearRect(0, 0, this.stroke.width, this.stroke.height);
    this.sctx.restore();
  }

  compose(target, opacity) {
    target.save();
    target.globalAlpha = opacity;
    target.globalCompositeOperation = this.mode === 'erase' ? 'destination-out' : 'source-over';
    target.drawImage(this.stroke, 0, 0);
    target.restore();
  }

  preview(opacity) {
    const { app } = this;
    const l = app.doc.layer;
    this.xctx.clearRect(0, 0, this.scratch.width, this.scratch.height);
    this.xctx.drawImage(l.canvas, 0, 0);
    this.compose(this.xctx, opacity);
    app.override = { index: app.doc.active, canvas: this.scratch };
    app.view.invalidate();
  }

  commit(opacity, label) {
    const { app } = this;
    this.compose(app.doc.layer.ctx, opacity);
    app.override = null;
    app.view.invalidate();
    app.commit(label);
  }

  cancel() {
    this.app.override = null;
    this.app.view.invalidate();
  }
}

export function createTools(app) {
  const o = (tool) => app.opts[tool];

  const paintTool = (id, name, key, iconName, mode) => ({
    id, name, key, icon: iconName, cursor: 'none',
    hint: mode === 'erase' ? 'Drag to erase. Use [ and ] to change size.' : 'Drag to paint. Pen pressure is supported. Use [ and ] to change size.',
    defaults: { size: mode === 'erase' ? 40 : 24, hardness: mode === 'erase' ? 80 : 65, opacity: 100 },
    options: [
      { id: 'size', label: 'Size', type: 'range', min: 1, max: 600, unit: 'px' },
      { id: 'hardness', label: 'Hardness', type: 'range', min: 0, max: 100, unit: '%' },
      { id: 'opacity', label: 'Opacity', type: 'range', min: 1, max: 100, unit: '%' },
    ],
    down(p, e) {
      const op = o(id);
      this.s = new StrokeSession(app, mode);
      this.dab = makeDab(op.size, op.hardness / 100, mode === 'erase' ? '#000000' : app.primary);
      this.last = p;
      this.stamp(p, e);
      this.s.preview(op.opacity / 100);
    },
    pressure(e) {
      return e && e.pointerType === 'pen' && e.pressure > 0 ? 0.2 + e.pressure * 0.8 : 1;
    },
    stamp(p, e) {
      const k = this.pressure(e);
      const w = this.dab.width * k;
      this.s.sctx.drawImage(this.dab, p.x - w / 2, p.y - w / 2, w, w);
    },
    move(p, e) {
      if (!this.s) return;
      const op = o(id);
      const dx = p.x - this.last.x;
      const dy = p.y - this.last.y;
      const dist = Math.hypot(dx, dy);
      const spacing = Math.max(0.5, op.size * 0.1);
      if (dist < spacing) return;
      const n = Math.floor(dist / spacing);
      for (let i = 1; i <= n; i++) this.stamp({ x: this.last.x + (dx * i) / n, y: this.last.y + (dy * i) / n }, e);
      this.last = p;
      this.s.preview(op.opacity / 100);
    },
    up() {
      if (!this.s) return;
      this.s.commit(o(id).opacity / 100, name);
      this.s = null;
    },
    cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
    overlay(ctx, view) {
      if (!view.pointer) return;
      const r = (o(id).size / 2) * view.zoom;
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.beginPath(); ctx.arc(view.pointer.x, view.pointer.y, Math.max(2, r), 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.arc(view.pointer.x, view.pointer.y, Math.max(2, r) + 1, 0, Math.PI * 2); ctx.stroke();
    },
  });

  const move = {
    id: 'move', name: 'Move', key: 'V', icon: 'move', cursor: 'move',
    hint: 'Drag to move the active layer, or the selected pixels when a selection exists. Arrow keys nudge.',
    down(p) {
      const d = app.doc;
      const l = d.layer;
      this.start = p;
      this.orig = makeCanvas(d.width, d.height);
      const oc = ctx2d(this.orig);
      oc.drawImage(l.canvas, 0, 0);
      this.sel = d.selection ? { ...d.selection } : null;
      if (this.sel) {
        const s = this.sel;
        this.float = makeCanvas(s.w, s.h);
        ctx2d(this.float).drawImage(l.canvas, -s.x, -s.y);
        oc.clearRect(s.x, s.y, s.w, s.h);
      }
    },
    move(p) {
      if (!this.orig) return;
      this.apply(Math.round(p.x - this.start.x), Math.round(p.y - this.start.y));
    },
    apply(dx, dy) {
      const d = app.doc;
      const x = d.layer.ctx;
      x.clearRect(0, 0, d.width, d.height);
      if (this.sel) {
        x.drawImage(this.orig, 0, 0);
        x.drawImage(this.float, this.sel.x + dx, this.sel.y + dy);
        d.selection = { ...this.sel, x: this.sel.x + dx, y: this.sel.y + dy };
      } else {
        x.drawImage(this.orig, dx, dy);
      }
      app.view.invalidate();
    },
    up() {
      if (!this.orig) return;
      this.orig = null;
      this.float = null;
      app.commit('Move');
    },
    nudge(dx, dy) {
      this.down({ x: 0, y: 0 });
      this.apply(dx, dy);
      this.up();
    },
  };

  const marquee = {
    id: 'marquee', name: 'Rectangle Select', key: 'M', icon: 'marquee', cursor: 'crosshair',
    hint: 'Drag to select. Hold Shift for a square. Ctrl+A selects all, Ctrl+D deselects.',
    down(p) { this.a = p; app.doc.selection = null; app.view.request(); },
    move(p, e) {
      if (!this.a) return;
      app.doc.selection = app.doc.clampRect(normRect(this.a, p, e.shiftKey));
      app.view.request();
    },
    up() {
      this.a = null;
      const s = app.doc.selection;
      if (s && (s.w < 2 || s.h < 2)) app.doc.selection = null;
      app.emit('selection');
      app.view.request();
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
        const k = parseFloat(ratio); // height / width
        const sw = Math.sign(p.x - this.a.x) || 1;
        const sh = Math.sign(p.y - this.a.y) || 1;
        const w = Math.max(Math.abs(p.x - this.a.x), Math.abs(p.y - this.a.y) / k);
        const h = w * k;
        r = normRect(this.a, { x: this.a.x + sw * w, y: this.a.y + sh * h });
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
      const reg = d.region();
      if (x < reg.x || y < reg.y || x >= reg.x + reg.w || y >= reg.y + reg.h) return;
      const op = o('fill');
      const ctx = d.layer.ctx;
      const img = ctx.getImageData(reg.x, reg.y, reg.w, reg.h);
      floodFill(img, x - reg.x, y - reg.y, hexToRgb(app.primary), op.tolerance, op.opacity / 100, !!op.contiguous);
      ctx.putImageData(img, reg.x, reg.y);
      app.view.invalidate();
      app.commit('Paint Bucket');
    },
  };

  const gradient = {
    id: 'gradient', name: 'Gradient', key: 'K', icon: 'gradient', cursor: 'crosshair',
    hint: 'Drag to draw a gradient from the primary to the secondary color.',
    defaults: { kind: 'linear', opacity: 100, transparent: 0 },
    options: [
      { id: 'kind', label: 'Type', type: 'select', options: [['linear', 'Linear'], ['radial', 'Radial']] },
      { id: 'opacity', label: 'Opacity', type: 'range', min: 1, max: 100, unit: '%' },
      { id: 'transparent', label: 'Fade to transparent', type: 'check' },
    ],
    down(p) { this.a = p; this.s = new StrokeSession(app); },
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
      const g = op.kind === 'radial'
        ? x.createRadialGradient(a.x, a.y, 0, a.x, a.y, Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)))
        : x.createLinearGradient(a.x, a.y, b.x, b.y);
      const [r2, g2, b2] = hexToRgb(op.transparent ? app.primary : app.secondary);
      g.addColorStop(0, app.primary);
      g.addColorStop(1, `rgba(${r2},${g2},${b2},${op.transparent ? 0 : 1})`);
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
    hint: 'Drag to draw. Hold Shift to keep proportions. Shapes go on a new layer.',
    defaults: { shape: 'rect', style: 'fill', stroke: 6, radius: 0 },
    options: [
      { id: 'shape', label: 'Shape', type: 'select', options: [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['line', 'Line'], ['arrow', 'Arrow'], ['star', 'Star']] },
      { id: 'style', label: 'Style', type: 'select', options: [['fill', 'Fill'], ['stroke', 'Outline'], ['both', 'Fill and outline']] },
      { id: 'stroke', label: 'Outline', type: 'range', min: 1, max: 80, unit: 'px' },
      { id: 'radius', label: 'Corner', type: 'range', min: 0, max: 200, unit: 'px' },
    ],
    down(p) {
      this.a = p;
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
      x.beginPath();
      if (op.shape === 'rect') {
        if (x.roundRect) x.roundRect(r.x, r.y, r.w, r.h, Math.min(op.radius, r.w / 2, r.h / 2));
        else x.rect(r.x, r.y, r.w, r.h);
      } else if (op.shape === 'ellipse') {
        x.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
      } else if (op.shape === 'star') {
        const cx = r.x + r.w / 2; const cy = r.y + r.h / 2;
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI) / 5;
          const k = i % 2 ? 0.45 : 1;
          const px = cx + Math.cos(ang) * (r.w / 2) * k;
          const py = cy + Math.sin(ang) * (r.h / 2) * k;
          if (i) x.lineTo(px, py); else x.moveTo(px, py);
        }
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
      if (this.b) this.s.commit(1, 'Shape');
      else { this.s.cancel(); app.doc.removeLayer(); app.emit('layers'); }
      this.s = null; this.b = null;
    },
    cancel() { if (this.s) { this.s.cancel(); this.s = null; } },
  };

  const text = {
    id: 'text', name: 'Text', key: 'T', icon: 'text', cursor: 'text',
    hint: 'Click where the text should start. Text is placed on its own layer.',
    async down(p) {
      const r = await openForm({
        title: 'Add Text',
        ok: 'Place text',
        fields: [
          { id: 'text', label: 'Text', type: 'textarea', value: 'Codexus Pixel' },
          {
            type: 'row',
            fields: [
              { id: 'font', label: 'Font', type: 'select', value: 'Inter', options: [['Inter', 'Inter'], ['Georgia', 'Georgia'], ['Arial', 'Arial'], ['Helvetica', 'Helvetica'], ['Times New Roman', 'Times'], ['Courier New', 'Courier'], ['Impact', 'Impact'], ['Trebuchet MS', 'Trebuchet'], ['Verdana', 'Verdana'], ['cursive', 'Handwriting']] },
              { id: 'size', label: 'Size', type: 'number', value: Math.round(Math.max(24, app.doc.height / 14)), min: 4, max: 2000 },
            ],
          },
          {
            type: 'row',
            fields: [
              { id: 'weight', label: 'Weight', type: 'select', value: '700', options: [['300', 'Light'], ['400', 'Regular'], ['600', 'Semibold'], ['700', 'Bold'], ['900', 'Black']] },
              { id: 'align', label: 'Align', type: 'select', value: 'left', options: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] },
            ],
          },
          { type: 'row', fields: [{ id: 'color', label: 'Color', type: 'color', value: app.primary }, { id: 'shadow', label: 'Soft shadow', type: 'check', value: 1 }, { id: 'italic', label: 'Italic', type: 'check', value: 0 }] },
        ],
      });
      if (!r || !r.text.trim()) return;
      const l = app.doc.addLayer(`Text: ${r.text.trim().slice(0, 18)}`);
      const x = l.ctx;
      x.font = `${r.italic ? 'italic ' : ''}${r.weight} ${r.size}px "${r.font}", system-ui, sans-serif`;
      x.fillStyle = r.color;
      x.textAlign = r.align;
      x.textBaseline = 'top';
      if (r.shadow) { x.shadowColor = 'rgba(0,0,0,0.45)'; x.shadowBlur = r.size * 0.18; x.shadowOffsetY = r.size * 0.05; }
      r.text.split('\n').forEach((line, i) => x.fillText(line, p.x, p.y + i * r.size * 1.2));
      x.shadowColor = 'transparent';
      app.view.invalidate();
      app.commit('Text');
      app.emit('layers');
    },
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

  const tools = [
    move,
    marquee,
    crop,
    paintTool('brush', 'Brush', 'B', 'brush', 'paint'),
    paintTool('eraser', 'Eraser', 'E', 'eraser', 'erase'),
    fill,
    gradient,
    shape,
    text,
    eyedropper,
    hand,
    zoom,
  ];
  tools.forEach((t) => { app.opts[t.id] = { ...(t.defaults || {}) }; });
  return tools;
}

// Scanline friendly stack flood fill on an ImageData.
export function floodFill(img, sx, sy, rgb, tol, alpha, contiguous) {
  const { width: w, height: h, data: d } = img;
  const i0 = (sy * w + sx) * 4;
  const tr = d[i0]; const tg = d[i0 + 1]; const tb = d[i0 + 2]; const ta = d[i0 + 3];
  const match = (i) => Math.abs(d[i] - tr) <= tol && Math.abs(d[i + 1] - tg) <= tol && Math.abs(d[i + 2] - tb) <= tol && Math.abs(d[i + 3] - ta) <= tol;
  const paint = (i) => {
    const a0 = d[i + 3] / 255;
    const outA = alpha + a0 * (1 - alpha);
    if (outA <= 0) return;
    d[i] = (rgb[0] * alpha + d[i] * a0 * (1 - alpha)) / outA;
    d[i + 1] = (rgb[1] * alpha + d[i + 1] * a0 * (1 - alpha)) / outA;
    d[i + 2] = (rgb[2] * alpha + d[i + 2] * a0 * (1 - alpha)) / outA;
    d[i + 3] = outA * 255;
  };
  if (!contiguous) {
    const hits = [];
    for (let i = 0; i < d.length; i += 4) if (match(i)) hits.push(i);
    hits.forEach(paint);
    return;
  }
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h + 1);
  let sp = 0;
  stack[sp++] = sy * w + sx;
  const hits = [];
  seen[sy * w + sx] = 1;
  while (sp) {
    const p = stack[--sp];
    hits.push(p);
    const x = p % w;
    const y = (p - x) / w;
    const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
    for (let k = 0; k < 4; k++) {
      const q = nb[k];
      if (q < 0 || seen[q]) continue;
      seen[q] = 1;
      if (match(q * 4)) stack[sp++] = q;
    }
  }
  hits.forEach((p) => paint(p * 4));
}
