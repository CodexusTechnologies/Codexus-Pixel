// Pixel accurate selections stored as an alpha mask. Shapes keep a vector path for crisp outlines.
import { makeCanvas, ctx2d, cloneCanvas } from './canvas.js';
import { gaussianAlpha } from '../engine/filters.js';

export class Selection {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.mask = makeCanvas(w, h);
    this.mctx = ctx2d(this.mask);
    this.bounds = null;
    this.path = null;
    this._outline = null;
  }

  static fromPath(w, h, path, bounds) {
    const s = new Selection(w, h);
    s.mctx.fillStyle = '#fff';
    s.mctx.fill(path, 'evenodd');
    s.path = path;
    s.bounds = clampBounds(bounds, w, h) || s.computeBounds();
    return s;
  }

  static fromRect(w, h, r) {
    const p = new Path2D();
    p.rect(r.x, r.y, r.w, r.h);
    return Selection.fromPath(w, h, p, r);
  }

  static fromEllipse(w, h, r) {
    const p = new Path2D();
    p.ellipse(r.x + r.w / 2, r.y + r.h / 2, Math.max(0.5, r.w / 2), Math.max(0.5, r.h / 2), 0, 0, Math.PI * 2);
    return Selection.fromPath(w, h, p, r);
  }

  static fromPolygon(w, h, pts) {
    const p = new Path2D();
    pts.forEach((pt, i) => (i ? p.lineTo(pt.x, pt.y) : p.moveTo(pt.x, pt.y)));
    p.closePath();
    const xs = pts.map((q) => q.x); const ys = pts.map((q) => q.y);
    const b = { x: Math.floor(Math.min(...xs)), y: Math.floor(Math.min(...ys)) };
    b.w = Math.ceil(Math.max(...xs)) - b.x + 1;
    b.h = Math.ceil(Math.max(...ys)) - b.y + 1;
    return Selection.fromPath(w, h, p, b);
  }

  // alpha: Uint8 array (w*h) or a canvas whose alpha is the selection.
  static fromAlpha(w, h, alpha) {
    const s = new Selection(w, h);
    if (alpha instanceof HTMLCanvasElement) {
      s.mctx.drawImage(alpha, 0, 0, w, h);
    } else {
      const img = s.mctx.createImageData(w, h);
      for (let i = 0, j = 3; i < alpha.length; i++, j += 4) {
        img.data[j - 3] = 255; img.data[j - 2] = 255; img.data[j - 1] = 255; img.data[j] = alpha[i];
      }
      s.mctx.putImageData(img, 0, 0);
    }
    s.bounds = s.computeBounds();
    return s.bounds ? s : null;
  }

  clone() {
    const s = new Selection(this.w, this.h);
    s.mctx.drawImage(this.mask, 0, 0);
    s.bounds = this.bounds ? { ...this.bounds } : null;
    s.path = this.path;
    return s;
  }

  computeBounds() {
    const d = this.mctx.getImageData(0, 0, this.w, this.h).data;
    let x0 = this.w; let y0 = this.h; let x1 = -1; let y1 = -1;
    for (let y = 0; y < this.h; y++) {
      const row = y * this.w * 4;
      for (let x = 0; x < this.w; x++) {
        if (d[row + x * 4 + 3] > 0) {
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

  // mode: 'replace' | 'add' | 'subtract' | 'intersect'
  combine(other, mode) {
    if (mode === 'replace' || !mode) return other;
    const s = this.clone();
    s.path = null;
    s.mctx.globalCompositeOperation = mode === 'add' ? 'source-over' : mode === 'subtract' ? 'destination-out' : 'destination-in';
    s.mctx.drawImage(other.mask, 0, 0);
    s.mctx.globalCompositeOperation = 'source-over';
    s.bounds = s.computeBounds();
    return s.bounds ? s : null;
  }

  invert() {
    const s = new Selection(this.w, this.h);
    s.mctx.fillStyle = '#fff';
    s.mctx.fillRect(0, 0, this.w, this.h);
    s.mctx.globalCompositeOperation = 'destination-out';
    s.mctx.drawImage(this.mask, 0, 0);
    s.mctx.globalCompositeOperation = 'source-over';
    s.bounds = s.computeBounds();
    return s.bounds ? s : null;
  }

  // Softens the edge by radius pixels.
  feather(radius) {
    const img = this.mctx.getImageData(0, 0, this.w, this.h);
    gaussianAlpha(img, radius);
    const s = new Selection(this.w, this.h);
    s.mctx.putImageData(img, 0, 0);
    s.bounds = s.computeBounds();
    return s.bounds ? s : null;
  }

  // Grows (positive) or shrinks (negative) the selection.
  grow(px) {
    const img = this.mctx.getImageData(0, 0, this.w, this.h);
    gaussianAlpha(img, Math.abs(px) / 2);
    const d = img.data;
    const t = px > 0 ? 20 : 235;
    for (let i = 3; i < d.length; i += 4) d[i] = d[i] > t ? 255 : 0;
    const s = new Selection(this.w, this.h);
    s.mctx.putImageData(img, 0, 0);
    s.bounds = s.computeBounds();
    return s.bounds ? s : null;
  }

  translate(dx, dy) {
    const s = new Selection(this.w, this.h);
    s.mctx.drawImage(this.mask, dx, dy);
    if (this.path) {
      const p = new Path2D();
      p.addPath(this.path, new DOMMatrix().translate(dx, dy));
      s.path = p;
    }
    s.bounds = this.bounds ? clampBounds({ ...this.bounds, x: this.bounds.x + dx, y: this.bounds.y + dy }, this.w, this.h) : null;
    return s.bounds ? s : null;
  }

  // Alpha values (0 to 255) of the mask inside rectangle r.
  alpha(r) {
    const d = this.mctx.getImageData(r.x, r.y, r.w, r.h).data;
    const a = new Uint8Array(r.w * r.h);
    for (let i = 0, j = 3; i < a.length; i++, j += 4) a[i] = d[j];
    return a;
  }

  // Edge pixels for the animated outline of shapes that have no vector path.
  outline() {
    if (this._outline) return this._outline;
    const b = this.bounds;
    const d = this.mctx.getImageData(b.x, b.y, b.w, b.h).data;
    const c = makeCanvas(b.w, b.h);
    const x = ctx2d(c);
    const out = x.createImageData(b.w, b.h);
    const on = (xx, yy) => xx >= 0 && yy >= 0 && xx < b.w && yy < b.h && d[(yy * b.w + xx) * 4 + 3] > 127;
    for (let yy = 0; yy < b.h; yy++) {
      for (let xx = 0; xx < b.w; xx++) {
        if (on(xx, yy) && (!on(xx - 1, yy) || !on(xx + 1, yy) || !on(xx, yy - 1) || !on(xx, yy + 1))) {
          const i = (yy * b.w + xx) * 4;
          out.data[i] = 255; out.data[i + 1] = 255; out.data[i + 2] = 255; out.data[i + 3] = 255;
        }
      }
    }
    x.putImageData(out, 0, 0);
    this._outline = c;
    return c;
  }
}

function clampBounds(r, w, h) {
  if (!r) return null;
  const x = Math.max(0, Math.floor(r.x));
  const y = Math.max(0, Math.floor(r.y));
  const x2 = Math.min(w, Math.ceil(r.x + r.w));
  const y2 = Math.min(h, Math.ceil(r.y + r.h));
  if (x2 - x < 1 || y2 - y < 1) return null;
  return { x, y, w: x2 - x, h: y2 - y };
}

// Applies an edit made on `edited` (ImageData of rect r) back over `orig`, weighted by the selection.
export function blendBySelection(orig, edited, sel, r) {
  if (!sel) return edited;
  const a = sel.alpha(r);
  const o = orig.data; const e = edited.data;
  for (let i = 0, j = 0; i < a.length; i++, j += 4) {
    const k = a[i] / 255;
    if (k === 1) continue;
    e[j] = o[j] + (e[j] - o[j]) * k;
    e[j + 1] = o[j + 1] + (e[j + 1] - o[j + 1]) * k;
    e[j + 2] = o[j + 2] + (e[j + 2] - o[j + 2]) * k;
    e[j + 3] = o[j + 3] + (e[j + 3] - o[j + 3]) * k;
  }
  return edited;
}

export { cloneCanvas };
