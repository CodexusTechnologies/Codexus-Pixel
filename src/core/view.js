// Viewport: zoom, pan, compositing cache and on canvas overlays.
import { makeCanvas } from './doc.js';

export class View {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'view-canvas';
    host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.comp = null;
    this.compDirty = true;
    this.raf = 0;
    this.antsOffset = 0;
    this.pointer = null;
    this.checker = this.makeChecker();
    new ResizeObserver(() => this.resize()).observe(host);
    setInterval(() => {
      if (this.app.doc && (this.app.doc.selection || this.app.cropRect)) {
        this.antsOffset = (this.antsOffset + 1) % 16;
        this.request();
      }
    }, 90);
  }

  makeChecker() {
    const c = makeCanvas(16, 16);
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, 16, 16);
    x.fillStyle = '#d9dde6';
    x.fillRect(0, 0, 8, 8);
    x.fillRect(8, 8, 8, 8);
    return this.ctx.createPattern(c, 'repeat');
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const r = this.host.getBoundingClientRect();
    this.cssW = r.width;
    this.cssH = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.canvas.style.width = `${r.width}px`;
    this.canvas.style.height = `${r.height}px`;
    if (!this.fitted && this.app.doc) this.fit();
    this.request();
  }

  fit() {
    const d = this.app.doc;
    if (!d || !this.cssW) return;
    const pad = this.cssW < 600 ? 16 : 48;
    const z = Math.min((this.cssW - pad * 2) / d.width, (this.cssH - pad * 2) / d.height, 1);
    this.zoom = Math.max(0.01, z);
    this.panX = (this.cssW - d.width * this.zoom) / 2;
    this.panY = (this.cssH - d.height * this.zoom) / 2;
    this.fitted = true;
    this.app.emit('zoom');
    this.request();
  }

  actual() {
    this.setZoom(1, this.cssW / 2, this.cssH / 2);
  }

  setZoom(z, cx, cy) {
    z = Math.min(64, Math.max(0.01, z));
    const dx = (cx - this.panX) / this.zoom;
    const dy = (cy - this.panY) / this.zoom;
    this.zoom = z;
    this.panX = cx - dx * z;
    this.panY = cy - dy * z;
    this.app.emit('zoom');
    this.request();
  }

  zoomBy(f, cx = this.cssW / 2, cy = this.cssH / 2) {
    this.setZoom(this.zoom * f, cx, cy);
  }

  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  toDoc(e) {
    const p = this.local(e);
    return { x: (p.x - this.panX) / this.zoom, y: (p.y - this.panY) / this.zoom };
  }

  invalidate() {
    this.compDirty = true;
    this.request();
  }

  request() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  render() {
    const { ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--workspace') || '#0e1322';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const d = this.app.doc;
    if (!d) return;

    if (this.compDirty || !this.comp) {
      this.comp = d.composite(this.comp, this.app.override);
      this.compDirty = false;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const z = this.zoom;
    const x0 = this.panX;
    const y0 = this.panY;
    const w = d.width * z;
    const h = d.height * z;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = this.checker;
    ctx.translate(x0, y0);
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    ctx.save();
    ctx.imageSmoothingEnabled = z < 2;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.comp, x0, y0, w, h);
    ctx.restore();

    // Pixel grid at very high zoom.
    if (z >= 12) {
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const sx = Math.max(0, Math.floor(-x0 / z));
      const ex = Math.min(d.width, Math.ceil((this.cssW - x0) / z));
      const sy = Math.max(0, Math.floor(-y0 / z));
      const ey = Math.min(d.height, Math.ceil((this.cssH - y0) / z));
      for (let i = sx; i <= ex; i++) { ctx.moveTo(x0 + i * z + 0.5, y0 + sy * z); ctx.lineTo(x0 + i * z + 0.5, y0 + ey * z); }
      for (let j = sy; j <= ey; j++) { ctx.moveTo(x0 + sx * z, y0 + j * z + 0.5); ctx.lineTo(x0 + ex * z, y0 + j * z + 0.5); }
      ctx.stroke();
      ctx.restore();
    }

    if (d.selection) this.drawAnts(d.selection);

    const tool = this.app.tool;
    if (tool && tool.overlay) {
      ctx.save();
      tool.overlay(ctx, this);
      ctx.restore();
    }
  }

  rectToScreen(r) {
    return {
      x: this.panX + r.x * this.zoom,
      y: this.panY + r.y * this.zoom,
      w: r.w * this.zoom,
      h: r.h * this.zoom,
    };
  }

  drawAnts(r) {
    const s = this.rectToScreen(r);
    const { ctx } = this;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#000';
    ctx.setLineDash([]);
    ctx.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
    ctx.strokeStyle = '#fff';
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = -this.antsOffset;
    ctx.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
    ctx.restore();
  }
}
