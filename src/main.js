// Codexus Pixel application shell. Wires the document engine to the interface.
import './styles.css';
import {
  Doc, BLEND_MODES, makeCanvas, ctx2d, cloneCanvas, renderText, defaultFx,
} from './core/doc.js';
import { Selection, blendBySelection } from './core/selection.js';
import { History } from './core/history.js';
import { View } from './core/view.js';
import {
  ADJUSTMENTS, QUICK, applyCurves, histogram,
} from './engine/adjust.js';
import { FILTERS, gaussian } from './engine/filters.js';
import { LOOKS, applyLook } from './engine/looks.js';
import { inpaint } from './engine/heal.js';
import { createTools, contentBounds } from './tools/tools.js';
import { icon } from './ui/icons.js';
import { openForm, confirmBox, info, toast } from './ui/dialogs.js';
import { CURVES_HTML, wireCurves } from './ui/curves.js';
import {
  pickFile, fileToCanvas, readProject, projectBlob, canvasToBlob, saveBlob, baseName, PROJECT_EXT, isNative,
} from './io/files.js';
import { canvasToPdf } from './io/pdf.js';
import { saveRecovery, loadRecovery, clearRecovery } from './io/autosave.js';

const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
const $ = (s, r = document) => r.querySelector(s);
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = isMac ? '⌘' : 'Ctrl';

const app = {
  doc: null,
  view: null,
  history: null,
  tools: [],
  tool: null,
  opts: {},
  primary: '#2f6bff',
  secondary: '#ffffff',
  override: null,
  cropRect: null,
  clipboard: null,
  maskEdit: false,
  showGrid: false,
  gridSize: 50,
  actions: {},
  listeners: {},
  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); },
  emit(evt) { (this.listeners[evt] || []).forEach((fn) => fn()); },
  commit(label) {
    this.history.commit(label);
    this.view.invalidate();
  },
  setPrimary(hex) { this.primary = hex; this.emit('color'); if (this.tool && this.tool.onColor) this.tool.onColor(); },
  setSecondary(hex) { this.secondary = hex; this.emit('color'); },
  setTool(id) {
    if (this.tool && this.tool.id === id) return;
    if (this.tool) { if (this.tool.deactivate) this.tool.deactivate(); else if (this.tool.cancel) this.tool.cancel(); }
    this.tool = this.tools.find((t) => t.id === id) || this.tools[0];
    if (this.tool.id !== 'crop') this.cropRect = null;
    this.emit('tool');
    this.view.request();
  },
};
window.codexusPixel = app;

/* ---------- Document lifecycle ---------- */

function finishEditing() {
  if (app.tool && app.tool.deactivate) app.tool.deactivate();
}

function setDoc(doc, label = 'Open') {
  finishEditing();
  app.doc = doc;
  app.maskEdit = false;
  app.override = null;
  app.cropRect = null;
  app.history.reset(doc, label);
  app.view.fitted = false;
  app.view.fit();
  app.view.invalidate();
  $('#welcome').classList.remove('show');
  document.title = `${doc.name} · Codexus Pixel`;
  app.emit('doc');
}

function requireDoc() {
  if (!app.doc) { toast('Create or open an image first'); return false; }
  return true;
}

async function guardDirty() {
  if (!app.doc || !app.doc.dirty) return true;
  return confirmBox('Unsaved changes', 'Your current image has changes that are not saved. Continue anyway?', 'Discard and continue');
}

const PRESETS = [
  ['custom', 'Custom', 1920, 1080],
  ['hd', 'Full HD 1920 × 1080', 1920, 1080],
  ['4k', 'Ultra HD 3840 × 2160', 3840, 2160],
  ['square', 'Social Post 1080 × 1080', 1080, 1080],
  ['portrait', 'Social Portrait 1080 × 1350', 1080, 1350],
  ['story', 'Story and Reel 1080 × 1920', 1080, 1920],
  ['thumb', 'Video Thumbnail 1280 × 720', 1280, 720],
  ['a4', 'A4 Print 300 DPI 2480 × 3508', 2480, 3508],
  ['letter', 'US Letter 300 DPI 2550 × 3300', 2550, 3300],
  ['banner', 'Web Banner 1500 × 500', 1500, 500],
];

async function newDocument(preset) {
  if (!(await guardDirty())) return;
  let w = 1920; let h = 1080; let bg = '#ffffff';
  if (preset) {
    const p = PRESETS.find((x) => x[0] === preset);
    if (p) { w = p[2]; h = p[3]; }
  } else {
    const r = await openForm({
      title: 'New Image',
      ok: 'Create',
      fields: [
        { id: 'preset', label: 'Preset', type: 'select', value: 'hd', options: PRESETS.map((p) => [p[0], p[1]]) },
        { type: 'row', fields: [{ id: 'w', label: 'Width (px)', type: 'number', value: 1920, min: 1, max: 16000 }, { id: 'h', label: 'Height (px)', type: 'number', value: 1080, min: 1, max: 16000 }] },
        { id: 'bg', label: 'Background', type: 'select', value: 'white', options: [['white', 'White'], ['transparent', 'Transparent'], ['black', 'Black'], ['primary', 'Primary color']] },
      ],
      onChange(v, wrap) {
        const p = PRESETS.find((x) => x[0] === v.preset);
        if (p && p[0] !== 'custom' && wrap.dataset.preset !== v.preset) {
          wrap.dataset.preset = v.preset;
          $('#f_w', wrap).value = p[2];
          $('#f_h', wrap).value = p[3];
        }
      },
    });
    if (!r) return;
    w = Math.max(1, Math.min(16000, r.w | 0));
    h = Math.max(1, Math.min(16000, r.h | 0));
    bg = { white: '#ffffff', black: '#000000', transparent: null, primary: app.primary }[r.bg];
  }
  setDoc(new Doc(w, h, { background: bg, name: 'Untitled' }), 'New Image');
}

async function openAny(file) {
  if (!file) return;
  try {
    if (file.name.toLowerCase().endsWith(PROJECT_EXT)) {
      setDoc(await readProject(file), 'Open Project');
      return;
    }
    const c = await fileToCanvas(file);
    const doc = new Doc(c.width, c.height, { background: null, name: baseName(file.name) });
    doc.layers[0].ctx.drawImage(c, 0, 0);
    setDoc(doc, 'Open Image');
  } catch (e) {
    toast(e.message || 'Could not open this file');
  }
}

async function openDialog() {
  if (!(await guardDirty())) return;
  openAny(await pickFile(`image/*,${PROJECT_EXT}`));
}

async function placeImage(file) {
  if (!file) file = await pickFile('image/*');
  if (!file) return;
  if (!app.doc) { openAny(file); return; }
  try {
    const c = await fileToCanvas(file);
    const d = app.doc;
    const k = Math.min(1, d.width / c.width, d.height / c.height);
    const w = c.width * k; const h = c.height * k;
    const l = d.addLayer(baseName(file.name));
    l.ctx.imageSmoothingQuality = 'high';
    l.ctx.drawImage(c, (d.width - w) / 2, (d.height - h) / 2, w, h);
    app.commit('Place Image');
    app.emit('layers');
    toast('Placed as a new layer');
  } catch (e) {
    toast(e.message || 'Could not place this image');
  }
}

async function saveProject() {
  if (!requireDoc()) return;
  finishEditing();
  const r = await saveBlob(projectBlob(app.doc), `${app.doc.name}${PROJECT_EXT}`);
  if (r !== 'cancelled') { app.doc.dirty = false; toast('Project saved'); }
}

function flattenedCanvas(scale = 1, matte = null) {
  const d = app.doc;
  const comp = d.composite();
  const w = Math.max(1, Math.round(d.width * scale));
  const h = Math.max(1, Math.round(d.height * scale));
  const out = makeCanvas(w, h);
  const x = ctx2d(out);
  if (matte) { x.fillStyle = matte; x.fillRect(0, 0, w, h); }
  x.imageSmoothingQuality = 'high';
  x.drawImage(comp, 0, 0, w, h);
  return out;
}

async function exportDialog() {
  if (!requireDoc()) return;
  finishEditing();
  const d = app.doc;
  const r = await openForm({
    title: 'Export Image',
    ok: 'Export',
    fields: [
      { id: 'name', label: 'File name', type: 'text', value: d.name },
      { id: 'format', label: 'Format', type: 'select', value: 'png', options: [['png', 'PNG (lossless, keeps transparency)'], ['jpeg', 'JPEG (small, great for photos)'], ['webp', 'WebP (modern web format)']] },
      { id: 'quality', label: 'Quality', type: 'range', min: 10, max: 100, value: 92, unit: '%' },
      { id: 'scale', label: 'Scale', type: 'range', min: 10, max: 400, value: 100, unit: '%' },
      { type: 'html', html: '<p class="muted" id="export-info"></p>' },
    ],
    onOpen(wrap, read) {
      const upd = () => {
        const v = read();
        $('#export-info', wrap).textContent = `Output size ${Math.round(d.width * v.scale / 100)} × ${Math.round(d.height * v.scale / 100)} px`;
      };
      wrap.addEventListener('input', upd);
      upd();
    },
  });
  if (!r) return;
  const type = `image/${r.format}`;
  const canvas = flattenedCanvas(r.scale / 100, r.format === 'jpeg' ? '#ffffff' : null);
  const blob = await canvasToBlob(canvas, type, r.quality / 100);
  const res = await saveBlob(blob, `${r.name || 'image'}.${r.format === 'jpeg' ? 'jpg' : r.format}`);
  if (res !== 'cancelled') toast('Image exported');
}

async function quickExport() {
  if (!requireDoc()) return;
  const blob = await canvasToBlob(flattenedCanvas(), 'image/png');
  await saveBlob(blob, `${app.doc.name}.png`);
}

/* ---------- Edits ---------- */

// Applies a pixel edit to the active layer, limited to and blended by the selection.
function editSession() {
  const d = app.doc;
  const l = d.layer;
  const r = d.region();
  const { ctx } = l;
  const orig = ctx.getImageData(r.x, r.y, r.w, r.h);
  const sel = d.selection;
  return {
    make(fn) {
      const img = new ImageData(new Uint8ClampedArray(orig.data), r.w, r.h);
      fn(img);
      if (sel) blendBySelection(orig, img, sel, r);
      return img;
    },
    put(img) { ctx.putImageData(img, r.x, r.y); app.view.invalidate(); },
    restore() { ctx.putImageData(orig, r.x, r.y); app.view.invalidate(); },
    finish(img, label) {
      ctx.putImageData(img, r.x, r.y);
      if (l.text) { l.text = null; toast('Text layer converted to pixels'); }
      app.commit(label);
      app.emit('layers');
    },
    orig,
  };
}

function paramField(p) {
  if (p.type === 'check') return { id: p.id, label: p.label, type: 'check', value: p.value };
  if (p.type === 'color') return { id: p.id, label: p.label, type: 'color', value: p.value };
  if (p.type === 'select') return { id: p.id, label: p.label, type: 'select', value: p.value, options: p.options };
  return { id: p.id, label: p.label, type: 'range', min: p.min, max: p.max, step: p.step || 1, value: p.value, unit: p.unit };
}

async function runAdjustment(def, label = def.name) {
  if (!requireDoc()) return;
  if (app.maskEdit) { app.maskEdit = false; app.emit('layers'); }
  const s = editSession();
  if (!def.params || !def.params.length) {
    s.finish(s.make((img) => def.apply(img, {})), label);
    return;
  }
  let raf = 0;
  let pending = null;
  let previewOn = true;
  const preview = (vals) => {
    pending = vals;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      s.put(previewOn ? s.make((img) => def.apply(img, pending)) : s.orig);
    });
  };
  const fields = def.params.map(paramField);
  fields.push({ id: '__preview', label: 'Preview', type: 'check', value: 1 });
  const res = await openForm({
    title: def.name,
    ok: 'Apply',
    fields,
    onChange(v) { previewOn = !!v.__preview; preview(v); },
    onOpen(_w, read) { preview(read()); },
  });
  cancelAnimationFrame(raf);
  raf = 0;
  if (!res) { s.restore(); return; }
  s.finish(s.make((img) => def.apply(img, res)), label);
}

async function curvesDialog() {
  if (!requireDoc()) return;
  const s = editSession();
  let curves = null;
  let raf = 0;
  const preview = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; s.put(s.make((img) => applyCurves(img, curves))); });
  };
  const res = await openForm({
    title: 'Curves',
    ok: 'Apply',
    wide: true,
    fields: [{ type: 'html', html: CURVES_HTML }],
    onOpen(wrap) { curves = wireCurves(wrap, histogram(s.orig), (c) => { curves = c; preview(); }); },
  });
  cancelAnimationFrame(raf);
  if (!res) { s.restore(); return; }
  s.finish(s.make((img) => applyCurves(img, curves)), 'Curves');
}

function quick(fnName, label) {
  runAdjustment({ name: label, params: [], apply: (img) => QUICK[fnName](img) });
}

function applyLookById(id) {
  const look = LOOKS.find((l) => l.id === id);
  if (look) runAdjustment({ name: `Look: ${look.name}`, params: [], apply: (img) => applyLook(look, img) });
}

function scaleCanvas(src, w, h) {
  // Step down in halves for clean downscaling of large images.
  let cur = src;
  while (cur.width / 2 > w && cur.height / 2 > h) {
    const half = makeCanvas(cur.width / 2, cur.height / 2);
    const hx = ctx2d(half);
    hx.imageSmoothingQuality = 'high';
    hx.drawImage(cur, 0, 0, half.width, half.height);
    cur = half;
  }
  const out = makeCanvas(w, h);
  const x = ctx2d(out);
  x.imageSmoothingQuality = 'high';
  x.drawImage(cur, 0, 0, w, h);
  return out;
}

async function resizeImage() {
  if (!requireDoc()) return;
  const d = app.doc;
  const ratio = d.width / d.height;
  const r = await openForm({
    title: 'Image Size',
    ok: 'Resize',
    fields: [
      { type: 'row', fields: [{ id: 'w', label: 'Width (px)', type: 'number', value: d.width, min: 1, max: 16000 }, { id: 'h', label: 'Height (px)', type: 'number', value: d.height, min: 1, max: 16000 }] },
      { id: 'lock', label: 'Keep proportions', type: 'check', value: 1 },
    ],
    onOpen(wrap) {
      const wi = $('#f_w', wrap); const hi = $('#f_h', wrap); const lk = $('#f_lock', wrap);
      wi.addEventListener('input', () => { if (lk.checked) hi.value = Math.max(1, Math.round(wi.value / ratio)); });
      hi.addEventListener('input', () => { if (lk.checked) wi.value = Math.max(1, Math.round(hi.value * ratio)); });
    },
  });
  if (!r) return;
  const w = Math.max(1, Math.min(16000, r.w | 0));
  const h = Math.max(1, Math.min(16000, r.h | 0));
  d.transformAll((src) => scaleCanvas(src, w, h), w, h);
  afterTransform('Image Size');
}

async function canvasSize() {
  if (!requireDoc()) return;
  const d = app.doc;
  const r = await openForm({
    title: 'Canvas Size',
    ok: 'Apply',
    fields: [
      { type: 'row', fields: [{ id: 'w', label: 'Width (px)', type: 'number', value: d.width, min: 1, max: 16000 }, { id: 'h', label: 'Height (px)', type: 'number', value: d.height, min: 1, max: 16000 }] },
      { id: 'anchor', label: 'Anchor', type: 'select', value: 'c', options: [['c', 'Center'], ['tl', 'Top left'], ['t', 'Top'], ['tr', 'Top right'], ['l', 'Left'], ['r', 'Right'], ['bl', 'Bottom left'], ['b', 'Bottom'], ['br', 'Bottom right']] },
    ],
  });
  if (!r) return;
  const w = Math.max(1, Math.min(16000, r.w | 0));
  const h = Math.max(1, Math.min(16000, r.h | 0));
  const ax = r.anchor.includes('l') ? 0 : r.anchor.includes('r') ? 1 : 0.5;
  const ay = r.anchor.includes('t') ? 0 : r.anchor.includes('b') ? 1 : 0.5;
  const ox = Math.round((w - d.width) * ax);
  const oy = Math.round((h - d.height) * ay);
  d.transformAll((src) => { const c = makeCanvas(w, h); ctx2d(c).drawImage(src, ox, oy); return c; }, w, h);
  afterTransform('Canvas Size');
}

function rotate(deg) {
  if (!requireDoc()) return;
  const d = app.doc;
  const swap = deg % 180 !== 0;
  const w = swap ? d.height : d.width;
  const h = swap ? d.width : d.height;
  d.transformAll((src) => {
    const c = makeCanvas(w, h);
    const x = ctx2d(c);
    x.translate(w / 2, h / 2);
    x.rotate((deg * Math.PI) / 180);
    x.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }, w, h);
  afterTransform(`Rotate ${deg}°`);
}

function flipCanvas(src, horizontal) {
  const c = makeCanvas(src.width, src.height);
  const x = ctx2d(c);
  if (horizontal) { x.translate(src.width, 0); x.scale(-1, 1); } else { x.translate(0, src.height); x.scale(1, -1); }
  x.drawImage(src, 0, 0);
  return c;
}

function flipImage(horizontal) {
  if (!requireDoc()) return;
  app.doc.transformAll((src) => flipCanvas(src, horizontal), app.doc.width, app.doc.height);
  afterTransform(horizontal ? 'Flip Horizontal' : 'Flip Vertical');
}

function flipLayer(horizontal) {
  if (!requireDoc()) return;
  const l = app.doc.layer;
  l.replaceCanvas(flipCanvas(l.canvas, horizontal));
  app.commit('Flip Layer');
  app.emit('layers');
}

function afterTransform(label) {
  app.view.fit();
  app.view.invalidate();
  app.commit(label);
  app.emit('doc');
}

function cropToSelection() {
  if (!requireDoc()) return;
  if (!app.doc.selection) { toast('Make a selection first'); return; }
  app.doc.crop(app.doc.selection.bounds);
  afterTransform('Crop');
}

function setSelection(sel) {
  app.doc.selection = sel || null;
  app.view.request();
}

function selectAll() {
  if (!requireDoc()) return;
  setSelection(Selection.fromRect(app.doc.width, app.doc.height, { x: 0, y: 0, w: app.doc.width, h: app.doc.height }));
}

function deselect() {
  if (!app.doc) return;
  setSelection(null);
}

function needSelection() {
  if (!requireDoc()) return false;
  if (!app.doc.selection) { toast('Make a selection first'); return false; }
  return true;
}

function invertSelection() {
  if (!requireDoc()) return;
  const d = app.doc;
  setSelection(d.selection ? d.selection.invert() : null);
}

async function featherSelection() {
  if (!needSelection()) return;
  const r = await openForm({ title: 'Feather Selection', ok: 'Feather', fields: [{ id: 'r', label: 'Radius', type: 'range', min: 1, max: 200, value: 10, unit: 'px' }] });
  if (r) setSelection(app.doc.selection.feather(r.r));
}

async function growSelection(sign) {
  if (!needSelection()) return;
  const r = await openForm({ title: sign > 0 ? 'Expand Selection' : 'Contract Selection', ok: 'Apply', fields: [{ id: 'r', label: 'By', type: 'range', min: 1, max: 200, value: 8, unit: 'px' }] });
  if (r) setSelection(app.doc.selection.grow(r.r * sign));
}

function selectLayerPixels() {
  if (!requireDoc()) return;
  const d = app.doc;
  setSelection(Selection.fromAlpha(d.width, d.height, d.layer.canvas));
}

// Pixels of the active layer inside the selection (or the whole layer).
function selectedPixels() {
  const d = app.doc;
  const c = cloneCanvas(d.layer.canvas);
  if (d.selection) {
    const x = ctx2d(c);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(d.selection.mask, 0, 0);
  }
  return c;
}

function eraseSelected(ctx) {
  const d = app.doc;
  if (!d.selection) { ctx.clearRect(0, 0, d.width, d.height); return; }
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.drawImage(d.selection.mask, 0, 0);
  ctx.restore();
}

function copySel(cut = false) {
  if (!requireDoc()) return;
  const d = app.doc;
  const r = d.region();
  const full = selectedPixels();
  const c = makeCanvas(r.w, r.h);
  ctx2d(c).drawImage(full, -r.x, -r.y);
  app.clipboard = { canvas: c, x: r.x, y: r.y };
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      c.toBlob((b) => b && navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).catch(() => {}));
    }
  } catch { /* system clipboard is optional */ }
  if (cut) {
    eraseSelected(d.layer.ctx);
    if (d.layer.text) d.layer.text = null;
    app.commit('Cut');
  } else toast('Copied');
}

function pasteInternal() {
  if (!requireDoc() || !app.clipboard) return;
  const { canvas, x, y } = app.clipboard;
  const l = app.doc.addLayer('Pasted');
  l.ctx.drawImage(canvas, x, y);
  app.commit('Paste');
  app.emit('layers');
}

function clearSel() {
  if (!requireDoc()) return;
  const l = app.doc.layer;
  if (app.maskEdit && l.mask) eraseSelected(ctx2d(l.mask));
  else { eraseSelected(l.ctx); if (l.text) l.text = null; }
  app.commit('Clear');
}

function fillSel(color = app.primary) {
  if (!requireDoc()) return;
  const d = app.doc;
  const l = d.layer;
  const target = app.maskEdit && l.mask ? ctx2d(l.mask) : l.ctx;
  const layerFill = makeCanvas(d.width, d.height);
  const fx = ctx2d(layerFill);
  fx.fillStyle = app.maskEdit && l.mask ? '#ffffff' : color;
  fx.fillRect(0, 0, d.width, d.height);
  if (d.selection) { fx.globalCompositeOperation = 'destination-in'; fx.drawImage(d.selection.mask, 0, 0); }
  target.drawImage(layerFill, 0, 0);
  if (l.text) l.text = null;
  app.commit('Fill');
}

async function contentAwareFill() {
  if (!needSelection()) return;
  const d = app.doc;
  const sel = d.selection;
  const b = sel.bounds;
  const m = Math.max(40, Math.round(Math.max(b.w, b.h) * 0.8));
  const r = d.clampRect({ x: b.x - m, y: b.y - m, w: b.w + m * 2, h: b.h + m * 2 });
  if (r.w * r.h > 9e6) toast('Large area, this can take a few seconds');
  await busy('Filling with matching content…', async () => {
    const ctx = d.layer.ctx;
    const img = ctx.getImageData(r.x, r.y, r.w, r.h);
    const mask = sel.alpha(r);
    inpaint(img, mask, { candidates: 60 });
    ctx.putImageData(img, r.x, r.y);
    if (d.layer.text) d.layer.text = null;
    app.commit('Content Aware Fill');
  });
}

async function fillDialog() {
  if (!requireDoc()) return;
  const r = await openForm({
    title: 'Fill',
    ok: 'Fill',
    fields: [{ id: 'with', label: 'Contents', type: 'select', value: 'primary', options: [['primary', 'Primary color'], ['secondary', 'Secondary color'], ['white', 'White'], ['black', 'Black'], ['content', 'Content aware']] }],
  });
  if (!r) return;
  if (r.with === 'content') { contentAwareFill(); return; }
  fillSel({ primary: app.primary, secondary: app.secondary, white: '#ffffff', black: '#000000' }[r.with]);
}

// Shows a progress overlay while an async job runs.
async function busy(message, job) {
  const el = document.createElement('div');
  el.className = 'busy';
  el.innerHTML = `<div class="busy-card"><div class="spinner"></div><span>${message}</span></div>`;
  document.body.appendChild(el);
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
  try {
    return await job();
  } catch (e) {
    console.error(e);
    toast(e && e.message ? e.message : 'Something went wrong');
    return null;
  } finally {
    el.remove();
  }
}

/* ---------- Smart (AI) actions ---------- */

let segmentModule = null;
async function getSubjectMask() {
  segmentModule = segmentModule || await import('./ai/segment.js');
  return segmentModule.subjectMask(app.doc.composite());
}

async function removeBackground() {
  if (!requireDoc()) return;
  await busy('Finding the subject…', async () => {
    const mask = await getSubjectMask();
    const d = app.doc;
    let l = d.layer;
    if (l.text) d.rasterize(l);
    if (d.layers.length > 1 || !contentBounds(l.canvas)) {
      // With several layers, cut the merged image into a new layer so nothing is lost.
      const merged = d.composite();
      l = d.addLayer('Subject', merged);
      d.layers.slice(0, d.active).forEach((x) => { x.visible = false; });
    }
    l.mask = mask;
    l.maskOn = true;
    app.maskEdit = false;
    app.commit('Remove Background');
    app.emit('layers');
    toast('Background removed. Refine the edge by painting on the layer mask.');
  });
}

async function selectSubject() {
  if (!requireDoc()) return;
  await busy('Selecting the subject…', async () => {
    const mask = await getSubjectMask();
    const d = app.doc;
    setSelection(Selection.fromAlpha(d.width, d.height, mask));
    if (!d.selection) toast('No clear subject was found');
  });
}

async function blurBackground() {
  if (!requireDoc()) return;
  const r = await openForm({ title: 'Blur Background', ok: 'Apply', fields: [{ id: 'blur', label: 'Background blur', type: 'range', min: 2, max: 60, value: 14, unit: 'px' }] });
  if (!r) return;
  await busy('Creating depth of field…', async () => {
    const d = app.doc;
    const mask = await getSubjectMask();
    const merged = d.composite();
    const img = ctx2d(merged).getImageData(0, 0, d.width, d.height);
    const bl = gaussian(img.data, d.width, d.height, r.blur);
    const m = ctx2d(mask).getImageData(0, 0, d.width, d.height).data;
    const out = img.data;
    for (let i = 0; i < out.length; i += 4) {
      const k = m[i + 3] / 255;
      for (let c = 0; c < 3; c++) out[i + c] = bl[i + c] + (out[i + c] - bl[i + c]) * k;
    }
    const l = d.addLayer('Portrait Blur');
    l.ctx.putImageData(img, 0, 0);
    app.commit('Blur Background');
    app.emit('layers');
  });
}

async function replaceBackground() {
  if (!requireDoc()) return;
  const r = await openForm({
    title: 'Replace Background',
    ok: 'Apply',
    fields: [
      { id: 'kind', label: 'New background', type: 'select', value: 'color', options: [['color', 'Solid color'], ['gradient', 'Gradient (primary to secondary)'], ['image', 'Image from file'], ['transparent', 'Transparent']] },
      { id: 'color', label: 'Color', type: 'color', value: '#ffffff' },
    ],
  });
  if (!r) return;
  let photo = null;
  if (r.kind === 'image') {
    const f = await pickFile('image/*');
    if (!f) return;
    photo = await fileToCanvas(f);
  }
  await busy('Replacing the background…', async () => {
    const d = app.doc;
    const mask = await getSubjectMask();
    const merged = d.composite();
    const subject = d.addLayer('Subject', merged);
    subject.mask = mask;
    const bg = makeCanvas(d.width, d.height);
    const bx = ctx2d(bg);
    if (r.kind === 'color') { bx.fillStyle = r.color; bx.fillRect(0, 0, d.width, d.height); }
    if (r.kind === 'gradient') {
      const g = bx.createLinearGradient(0, 0, d.width, d.height);
      g.addColorStop(0, app.primary); g.addColorStop(1, app.secondary);
      bx.fillStyle = g; bx.fillRect(0, 0, d.width, d.height);
    }
    if (photo) {
      const k = Math.max(d.width / photo.width, d.height / photo.height);
      bx.drawImage(photo, (d.width - photo.width * k) / 2, (d.height - photo.height * k) / 2, photo.width * k, photo.height * k);
    }
    d.layers.forEach((x) => { if (x !== subject) x.visible = false; });
    const i = d.layers.indexOf(subject);
    d.active = i;
    d.addLayer('New Background', bg);
    d.moveLayer(d.active, i);
    d.active = d.layers.indexOf(subject);
    app.commit('Replace Background');
    app.emit('layers');
  });
}

async function enlarge() {
  if (!requireDoc()) return;
  const d = app.doc;
  if (d.width * d.height * 4 > 120e6) { toast('This image is already very large'); return; }
  await busy('Enlarging with detail enhancement…', async () => {
    const w = d.width * 2; const h = d.height * 2;
    d.transformAll((src) => {
      const c = makeCanvas(w, h);
      const x = ctx2d(c);
      x.imageSmoothingQuality = 'high';
      x.drawImage(src, 0, 0, w, h);
      return c;
    }, w, h);
    d.layers.forEach((l) => {
      const img = l.ctx.getImageData(0, 0, w, h);
      FILTERS.find((f) => f.id === 'sharpen').apply(img, { amount: 70, radius: 1.4, threshold: 2 });
      l.ctx.putImageData(img, 0, 0);
    });
    afterTransform('Enlarge 2x');
  });
}

app.actions = { removeBackground, selectSubject, blurBackground, replaceBackground, enlarge, contentAwareFill };
app.io = { projectBlob, readProject, canvasToPdf, setDoc: (d) => setDoc(d) };

/* ---------- Layers ---------- */

const layerOps = {
  add() { if (!requireDoc()) return; app.doc.addLayer(); app.commit('New Layer'); app.emit('layers'); },
  duplicate() { if (!requireDoc()) return; app.doc.duplicateLayer(); app.commit('Duplicate Layer'); app.emit('layers'); },
  remove() {
    if (!requireDoc()) return;
    if (!app.doc.removeLayer()) { toast('An image needs at least one layer'); return; }
    app.commit('Delete Layer'); app.emit('layers');
  },
  mergeDown() { if (!requireDoc()) return; if (app.doc.mergeDown()) { app.commit('Merge Down'); app.emit('layers'); } },
  flatten() { if (!requireDoc()) return; app.doc.flatten(); app.commit('Flatten Image'); app.emit('layers'); },
  up() { if (!requireDoc()) return; if (app.doc.moveLayer(app.doc.active, app.doc.active + 1)) { app.commit('Move Layer'); app.emit('layers'); } },
  down() { if (!requireDoc()) return; if (app.doc.moveLayer(app.doc.active, app.doc.active - 1)) { app.commit('Move Layer'); app.emit('layers'); } },
  async rename(i = app.doc.active) {
    const l = app.doc.layers[i];
    const r = await openForm({ title: 'Rename Layer', ok: 'Rename', fields: [{ id: 'name', label: 'Name', type: 'text', value: l.name }] });
    if (r && r.name.trim()) { l.name = r.name.trim(); app.commit('Rename Layer'); app.emit('layers'); }
  },
  viaCopy(cut = false) {
    if (!requireDoc()) return;
    const d = app.doc;
    if (!d.selection) { layerOps.duplicate(); return; }
    const px = selectedPixels();
    if (cut) eraseSelected(d.layer.ctx);
    d.addLayer(cut ? 'Layer via Cut' : 'Layer via Copy', px);
    app.commit(cut ? 'Layer via Cut' : 'Layer via Copy');
    app.emit('layers');
  },
  addMask(fromSelection = true) {
    if (!requireDoc()) return;
    const d = app.doc;
    const l = d.layer;
    const m = makeCanvas(d.width, d.height);
    const x = ctx2d(m);
    if (fromSelection && d.selection) x.drawImage(d.selection.mask, 0, 0);
    else if (fromSelection === 'hide') { /* hide all: empty mask */ } else { x.fillStyle = '#fff'; x.fillRect(0, 0, d.width, d.height); }
    l.mask = m;
    l.maskOn = true;
    app.maskEdit = true;
    app.commit('Add Layer Mask');
    app.emit('layers');
    toast('Mask added. Brush reveals, Eraser hides. Click the mask thumbnail to switch back.');
  },
  applyMask() {
    if (!requireDoc() || !app.doc.layer.mask) return;
    const l = app.doc.layer;
    const c = cloneCanvas(l.canvas);
    const x = ctx2d(c);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(l.mask, 0, 0);
    l.replaceCanvas(c);
    l.mask = null;
    app.maskEdit = false;
    app.commit('Apply Layer Mask');
    app.emit('layers');
  },
  deleteMask() {
    if (!requireDoc() || !app.doc.layer.mask) return;
    app.doc.layer.mask = null;
    app.maskEdit = false;
    app.commit('Delete Layer Mask');
    app.emit('layers');
  },
  toggleMask() {
    const l = app.doc && app.doc.layer;
    if (!l || !l.mask) return;
    l.maskOn = !l.maskOn;
    app.commit(l.maskOn ? 'Enable Mask' : 'Disable Mask');
    app.emit('layers');
  },
  invertMask() {
    const l = app.doc && app.doc.layer;
    if (!l || !l.mask) return;
    const m = makeCanvas(l.mask.width, l.mask.height);
    const x = ctx2d(m);
    x.fillStyle = '#fff';
    x.fillRect(0, 0, m.width, m.height);
    x.globalCompositeOperation = 'destination-out';
    x.drawImage(l.mask, 0, 0);
    l.mask = m;
    app.commit('Invert Mask');
    app.emit('layers');
  },
  rasterize() {
    if (!requireDoc()) return;
    app.doc.rasterize();
    app.maskEdit = false;
    app.commit('Rasterize Layer');
    app.emit('layers');
  },
  editText(i = app.doc.active) {
    const l = app.doc.layers[i];
    if (!l || !l.text) { toast('This is not a text layer'); return; }
    app.doc.active = i;
    app.setTool('text');
    app.tool.edit(l, false);
  },
  style: () => layerStyleDialog(),
};

async function layerStyleDialog() {
  if (!requireDoc()) return;
  const l = app.doc.layer;
  const before = JSON.parse(JSON.stringify(l.fx));
  const f = l.fx;
  const read = (v) => {
    l.fx = {
      shadow: { on: !!v.sOn, color: v.sColor, opacity: v.sOp, blur: v.sBlur, x: v.sX, y: v.sY },
      stroke: { on: !!v.kOn, color: v.kColor, size: v.kSize },
      glow: { on: !!v.gOn, color: v.gColor, opacity: v.gOp, size: v.gSize },
    };
    app.view.invalidate();
  };
  const res = await openForm({
    title: 'Layer Style',
    ok: 'Apply',
    wide: true,
    fields: [
      { type: 'html', html: '<h4 class="fx-h">Drop Shadow</h4>' },
      { type: 'row', fields: [{ id: 'sOn', label: 'On', type: 'check', value: f.shadow.on ? 1 : 0 }, { id: 'sColor', label: 'Color', type: 'color', value: f.shadow.color }] },
      { id: 'sOp', label: 'Opacity', type: 'range', min: 0, max: 100, value: f.shadow.opacity, unit: '%' },
      { id: 'sBlur', label: 'Softness', type: 'range', min: 0, max: 150, value: f.shadow.blur, unit: 'px' },
      { type: 'row', fields: [{ id: 'sX', label: 'Offset X', type: 'range', min: -200, max: 200, value: f.shadow.x }, { id: 'sY', label: 'Offset Y', type: 'range', min: -200, max: 200, value: f.shadow.y }] },
      { type: 'html', html: '<h4 class="fx-h">Stroke</h4>' },
      { type: 'row', fields: [{ id: 'kOn', label: 'On', type: 'check', value: f.stroke.on ? 1 : 0 }, { id: 'kColor', label: 'Color', type: 'color', value: f.stroke.color }] },
      { id: 'kSize', label: 'Size', type: 'range', min: 1, max: 60, value: f.stroke.size, unit: 'px' },
      { type: 'html', html: '<h4 class="fx-h">Outer Glow</h4>' },
      { type: 'row', fields: [{ id: 'gOn', label: 'On', type: 'check', value: f.glow.on ? 1 : 0 }, { id: 'gColor', label: 'Color', type: 'color', value: f.glow.color }] },
      { id: 'gOp', label: 'Opacity', type: 'range', min: 0, max: 100, value: f.glow.opacity, unit: '%' },
      { id: 'gSize', label: 'Size', type: 'range', min: 1, max: 150, value: f.glow.size, unit: 'px' },
    ],
    onChange: read,
  });
  if (!res) { l.fx = before; app.view.invalidate(); return; }
  read(res);
  app.commit('Layer Style');
  app.emit('layers');
}

/* ---------- Menus ---------- */

const MENUS = [
  ['File', [
    ['New Image…', `${MOD}+N`, () => newDocument()],
    ['Open…', `${MOD}+O`, openDialog],
    ['Place Image as Layer…', `${MOD}+Shift+P`, () => placeImage()],
    '-',
    ['Save Project (.cxp)', `${MOD}+S`, saveProject],
    ['Export As…', `${MOD}+Shift+E`, exportDialog],
    ['Quick Export PNG', `${MOD}+Shift+Alt+E`, quickExport],
    ['Export as PDF', '', exportPdf],
    '-',
    ['Recover Last Session', '', recoverSession],
  ]],
  ['Edit', [
    ['Undo', `${MOD}+Z`, () => app.history.undo()],
    ['Redo', `${MOD}+Shift+Z`, () => app.history.redo()],
    '-',
    ['Cut', `${MOD}+X`, () => copySel(true)],
    ['Copy', `${MOD}+C`, () => copySel(false)],
    ['Paste', `${MOD}+V`, pasteInternal],
    ['Clear', 'Delete', clearSel],
    '-',
    ['Fill…', 'Shift+F5', fillDialog],
    ['Fill with Primary Color', 'Alt+Backspace', () => fillSel()],
    ['Content Aware Fill', `${MOD}+Shift+F`, contentAwareFill],
    '-',
    ['Free Transform', `${MOD}+T`, () => app.setTool('transform')],
  ]],
  ['Image', [
    ['Image Size…', `${MOD}+Alt+I`, resizeImage],
    ['Canvas Size…', `${MOD}+Alt+C`, canvasSize],
    ['Enlarge 2x', '', enlarge],
    '-',
    ['Rotate 90° Clockwise', '', () => rotate(90)],
    ['Rotate 90° Counterclockwise', '', () => rotate(270)],
    ['Rotate 180°', '', () => rotate(180)],
    ['Straighten…', '', straighten],
    ['Flip Horizontal', '', () => flipImage(true)],
    ['Flip Vertical', '', () => flipImage(false)],
    '-',
    ['Crop to Selection', '', cropToSelection],
    ['Trim Transparent Edges', '', trim],
    ['Flatten Image', '', layerOps.flatten],
  ]],
  ['Select', [
    ['All', `${MOD}+A`, selectAll],
    ['Deselect', `${MOD}+D`, deselect],
    ['Inverse', `${MOD}+Shift+I`, invertSelection],
    '-',
    ['Subject (AI)', `${MOD}+Alt+S`, selectSubject],
    ['Layer Pixels', '', selectLayerPixels],
    '-',
    ['Feather…', 'Shift+F6', featherSelection],
    ['Expand…', '', () => growSelection(1)],
    ['Contract…', '', () => growSelection(-1)],
  ]],
  ['AI', [
    ['Remove Background', `${MOD}+Alt+R`, removeBackground],
    ['Select Subject', `${MOD}+Alt+S`, selectSubject],
    ['Blur Background…', '', blurBackground],
    ['Replace Background…', '', replaceBackground],
    '-',
    ['Content Aware Fill', `${MOD}+Shift+F`, contentAwareFill],
    ['Auto Enhance', `${MOD}+Shift+B`, () => quick('autoEnhance', 'Auto Enhance')],
    ['Enlarge 2x', '', enlarge],
  ]],
  ['Adjust', [
    ['Auto Enhance', `${MOD}+Shift+B`, () => quick('autoEnhance', 'Auto Enhance')],
    '-',
    ['Curves…', `${MOD}+M`, curvesDialog],
    ...ADJUSTMENTS.map((a) => [`${a.name}…`, '', () => runAdjustment(a)]),
    '-',
    ['Invert', `${MOD}+I`, () => quick('invert', 'Invert')],
    ['Black and White', `${MOD}+Shift+U`, () => quick('grayscale', 'Black and White')],
    ['Sepia', '', () => quick('sepia', 'Sepia')],
  ]],
  ['Filter', FILTERS.map((f) => [`${f.name}${f.params.length ? '…' : ''}`, '', () => runAdjustment(f)])],
  ['Layer', [
    ['New Layer', `${MOD}+Shift+N`, layerOps.add],
    ['Duplicate Layer', '', layerOps.duplicate],
    ['Layer via Copy', `${MOD}+J`, () => layerOps.viaCopy(false)],
    ['Layer via Cut', `${MOD}+Shift+J`, () => layerOps.viaCopy(true)],
    ['Delete Layer', '', layerOps.remove],
    ['Rename Layer…', '', () => app.doc && layerOps.rename()],
    '-',
    ['Layer Style…', '', layerOps.style],
    ['Add Mask (Reveal All or Selection)', '', () => layerOps.addMask(true)],
    ['Invert Mask', '', layerOps.invertMask],
    ['Enable or Disable Mask', '', layerOps.toggleMask],
    ['Apply Mask', '', layerOps.applyMask],
    ['Delete Mask', '', layerOps.deleteMask],
    '-',
    ['Edit Text', '', () => app.doc && layerOps.editText()],
    ['Rasterize Layer', '', layerOps.rasterize],
    ['Merge Down', `${MOD}+E`, layerOps.mergeDown],
    ['Move Layer Up', `${MOD}+]`, layerOps.up],
    ['Move Layer Down', `${MOD}+[`, layerOps.down],
    '-',
    ['Flip Layer Horizontal', '', () => flipLayer(true)],
    ['Flip Layer Vertical', '', () => flipLayer(false)],
  ]],
  ['View', [
    ['Zoom In', `${MOD}++`, () => app.view.zoomBy(1.25)],
    ['Zoom Out', `${MOD}+-`, () => app.view.zoomBy(0.8)],
    ['Fit on Screen', `${MOD}+0`, () => app.view.fit()],
    ['Actual Pixels', `${MOD}+1`, () => app.view.actual()],
    '-',
    ['Show or Hide Grid', `${MOD}+'`, toggleGrid],
    ['Grid Size…', '', gridSize],
    ['Toggle Panels', 'Tab', () => document.body.classList.toggle('panels-hidden')],
    ['Full Screen', 'F11', toggleFullscreen],
  ]],
  ['Help', [
    ['Keyboard Shortcuts', '?', showShortcuts],
    ['About Codexus Pixel', '', showAbout],
  ]],
];

function toggleGrid() { app.showGrid = !app.showGrid; app.view.request(); }

async function gridSize() {
  const r = await openForm({ title: 'Grid Size', ok: 'Apply', fields: [{ id: 'g', label: 'Spacing', type: 'range', min: 5, max: 500, value: app.gridSize, unit: 'px' }] });
  if (r) { app.gridSize = r.g; app.showGrid = true; app.view.request(); }
}

function toggleFullscreen() {
  try {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen();
  } catch { /* not supported */ }
}

async function straighten() {
  if (!requireDoc()) return;
  const d = app.doc;
  const orig = d.layers.map((l) => cloneCanvas(l.canvas));
  const res = await openForm({
    title: 'Straighten',
    ok: 'Apply',
    fields: [{ id: 'a', label: 'Angle', type: 'range', min: -45, max: 45, step: 0.1, value: 0, unit: '°' }, { id: 'fill', label: 'Crop to remove empty corners', type: 'check', value: 1 }],
    onChange(v) {
      d.layers.forEach((l, i) => {
        l.ctx.clearRect(0, 0, d.width, d.height);
        l.ctx.save(); l.ctx.translate(d.width / 2, d.height / 2); l.ctx.rotate((v.a * Math.PI) / 180);
        l.ctx.drawImage(orig[i], -d.width / 2, -d.height / 2); l.ctx.restore();
      });
      app.view.invalidate();
    },
  });
  d.layers.forEach((l, i) => { l.ctx.clearRect(0, 0, d.width, d.height); l.ctx.drawImage(orig[i], 0, 0); });
  if (!res || !res.a) { app.view.invalidate(); return; }
  const a = Math.abs((res.a * Math.PI) / 180);
  const k = res.fill ? 1 / (Math.cos(a) + Math.sin(a) * Math.max(d.width / d.height, d.height / d.width)) : 1;
  d.transformAll((src) => {
    const c = makeCanvas(d.width, d.height);
    const x = ctx2d(c);
    x.imageSmoothingQuality = 'high';
    x.translate(d.width / 2, d.height / 2);
    x.rotate((res.a * Math.PI) / 180);
    x.scale(1 / k, 1 / k);
    x.drawImage(src, -d.width / 2, -d.height / 2);
    return c;
  }, d.width, d.height);
  afterTransform('Straighten');
}

function trim() {
  if (!requireDoc()) return;
  const b = contentBounds(app.doc.composite());
  if (!b) { toast('The image is empty'); return; }
  app.doc.crop(b);
  afterTransform('Trim');
}

async function exportPdf() {
  if (!requireDoc()) return;
  const blob = await canvasToPdf(flattenedCanvas(1, '#ffffff'));
  await saveBlob(blob, `${app.doc.name}.pdf`);
}

async function recoverSession() {
  const rec = await loadRecovery();
  if (!rec) { toast('There is no saved session to recover'); return; }
  if (!(await guardDirty())) return;
  try {
    const doc = await readProject(new File([rec.blob], `${rec.meta.name}${PROJECT_EXT}`));
    setDoc(doc, 'Recovered Session');
    toast('Your last session was restored');
  } catch { toast('The saved session could not be restored'); }
}

let autosaveTimer = 0;
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    if (app.doc && app.doc.dirty && app.doc.width * app.doc.height <= 40e6) saveRecovery(projectBlob(app.doc), { name: app.doc.name, w: app.doc.width, h: app.doc.height });
  }, 4000);
}

function buildMenus() {
  const bar = $('#menubar');
  bar.innerHTML = '';
  MENUS.forEach(([title, items]) => {
    const m = document.createElement('div');
    m.className = 'menu';
    m.innerHTML = `<button class="menu-title">${title}</button><div class="menu-list" role="menu"></div>`;
    const list = $('.menu-list', m);
    items.forEach((it) => {
      if (it === '-') { list.insertAdjacentHTML('beforeend', '<hr>'); return; }
      const b = document.createElement('button');
      b.className = 'menu-item';
      b.innerHTML = `<span>${it[0]}</span><kbd>${it[1] || ''}</kbd>`;
      b.onclick = () => { closeMenus(); it[2](); };
      list.appendChild(b);
    });
    $('.menu-title', m).onclick = (e) => {
      e.stopPropagation();
      const open = m.classList.contains('open');
      closeMenus();
      if (!open) m.classList.add('open');
    };
    $('.menu-title', m).onmouseenter = () => {
      if (bar.querySelector('.menu.open') && !m.classList.contains('open')) { closeMenus(); m.classList.add('open'); }
    };
    bar.appendChild(m);
  });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu')) closeMenus(); });
}

function closeMenus() {
  document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open'));
}

/* ---------- Toolbar and options ---------- */

function buildToolbar() {
  const tb = $('#toolbar');
  tb.innerHTML = app.tools.map((t) => `<button class="tool" data-tool="${t.id}" title="${t.name} (${t.key})">${icon(t.icon, 20)}</button>`).join('')
    + `<div class="tool-colors"><button class="swatch primary" id="tb-primary" title="Primary color"></button><button class="swatch secondary" id="tb-secondary" title="Secondary color"></button><button class="mini" id="tb-swap" title="Swap colors (X)">${icon('swap', 12)}</button></div>`;
  tb.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tool]');
    if (b) app.setTool(b.dataset.tool);
  });
  $('#tb-primary').onclick = () => pickColor('primary');
  $('#tb-secondary').onclick = () => pickColor('secondary');
  $('#tb-swap').onclick = swapColors;
}

function pickColor(which) {
  const input = document.createElement('input');
  input.type = 'color';
  input.value = app[which];
  input.style.position = 'fixed';
  input.style.opacity = '0';
  input.style.pointerEvents = 'none';
  document.body.appendChild(input);
  input.addEventListener('input', () => (which === 'primary' ? app.setPrimary(input.value) : app.setSecondary(input.value)));
  input.addEventListener('change', () => input.remove());
  input.click();
  setTimeout(() => { if (document.activeElement !== input) input.addEventListener('blur', () => input.remove()); }, 0);
}

function swapColors() {
  const p = app.primary;
  app.primary = app.secondary;
  app.secondary = p;
  app.emit('color');
}

function renderOptions() {
  const bar = $('#optionsbar');
  const t = app.tool;
  const vals = app.opts[t.id];
  const parts = [`<div class="opt-title">${icon(t.icon, 16)}<span>${t.name}</span></div>`];
  (t.options || []).forEach((o) => {
    const v = vals[o.id];
    if (o.type === 'range') {
      parts.push(`<label class="opt"><span>${o.label}</span><input type="range" data-opt="${o.id}" min="${o.min}" max="${o.max}" value="${v}"><output>${v}${o.unit || ''}</output></label>`);
    } else if (o.type === 'select') {
      parts.push(`<label class="opt"><span>${o.label}</span><select data-opt="${o.id}">${o.options.map(([k, l]) => `<option value="${k}" ${String(k) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`);
    } else if (o.type === 'check') {
      parts.push(`<label class="opt check"><input type="checkbox" data-opt="${o.id}" ${v ? 'checked' : ''}><span>${o.label}</span></label>`);
    } else if (o.type === 'number') {
      parts.push(`<label class="opt"><span>${o.label}</span><input type="number" class="num" data-opt="${o.id}" min="${o.min}" max="${o.max}" value="${v}"></label>`);
    } else if (o.type === 'color') {
      parts.push(`<label class="opt"><span>${o.label}</span><input type="color" class="clr" data-opt="${o.id}" value="${v}"></label>`);
    } else if (o.type === 'button') {
      parts.push(`<button class="btn sm ${o.id === 'apply' || o.id === 'done' ? 'primary' : 'ghost'}" data-act="${o.id}">${o.label}</button>`);
    }
  });
  if (t.id === 'text') parts.splice(1, 0, '<button class="swatch primary opt-swatch" id="opt-color" title="Text color"></button>');
  parts.push(`<span class="opt-hint">${t.hint || ''}</span>`);
  bar.innerHTML = parts.join('');
  bar.querySelectorAll('[data-opt]').forEach((el) => {
    const o = t.options.find((x) => x.id === el.dataset.opt);
    el.addEventListener('input', () => {
      vals[o.id] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.type === 'range' || el.type === 'number' ? +el.value : el.value;
      const out = el.parentElement.querySelector('output');
      if (out) out.textContent = `${el.value}${o.unit || ''}`;
      if (t.onOption) t.onOption(o.id);
      app.view.request();
    });
  });
  const oc = $('#opt-color');
  if (oc) { oc.onclick = () => pickColor('primary'); renderColor(); }
  bar.querySelectorAll('[data-act]').forEach((el) => {
    const o = t.options.find((x) => x.id === el.dataset.act);
    el.onclick = o.action;
  });
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === t.id));
  app.view.canvas.style.cursor = t.cursor || 'default';
  renderStatus();
}

/* ---------- Sidebar panels ---------- */

const SWATCHES = ['#000000', '#ffffff', '#f43f5e', '#fb923c', '#facc15', '#4ade80', '#14b8a6', '#3fd0ff', '#2f6bff', '#6366f1', '#a855f7', '#ec4899',
  '#7f1d1d', '#9a3412', '#854d0e', '#166534', '#115e59', '#075985', '#1e3a8a', '#312e81', '#581c87', '#831843', '#374151', '#9ca3af'];

function buildSidebar() {
  const sb = $('#sidebar');
  sb.innerHTML = `
    <div class="sheet-handle mobile-only"><span></span><button class="icon-btn" id="sheet-close">${icon('close', 18)}</button></div>
    <details class="panel" open><summary>${icon('palette', 16)}<span>Color</span></summary>
      <div class="color-panel">
        <div class="color-pair">
          <button class="swatch big primary" id="cp-primary" title="Primary color"></button>
          <button class="swatch big secondary" id="cp-secondary" title="Secondary color"></button>
          <button class="mini" id="cp-swap" title="Swap (X)">${icon('swap', 12)}</button>
        </div>
        <label class="hex"><span>HEX</span><input id="cp-hex" maxlength="7" spellcheck="false"></label>
      </div>
      <div class="swatches">${SWATCHES.map((c) => `<button style="background:${c}" data-c="${c}" title="${c}"></button>`).join('')}</div>
    </details>
    <details class="panel" open><summary>${icon('ai', 16)}<span>Quick Actions</span><em>AI on device</em></summary>
      <div class="quick">
        <button data-q="removeBackground">${icon('scissors', 16)}<span>Remove Background</span></button>
        <button data-q="selectSubject">${icon('person', 16)}<span>Select Subject</span></button>
        <button data-q="blurBackground">${icon('blur', 16)}<span>Blur Background</span></button>
        <button data-q="replaceBackground">${icon('layers', 16)}<span>New Background</span></button>
        <button data-q="autoEnhance">${icon('sparkle', 16)}<span>Auto Enhance</span></button>
        <button data-q="enlarge">${icon('expand', 16)}<span>Enlarge 2x</span></button>
      </div>
    </details>
    <details class="panel" open><summary>${icon('sparkle', 16)}<span>Looks</span><em>One click styles</em></summary>
      <div class="looks" id="looks"></div>
    </details>
    <details class="panel grow" open><summary>${icon('layers', 16)}<span>Layers</span></summary>
      <div class="layer-props">
        <select id="lp-blend">${BLEND_MODES.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
        <label class="lp-op"><span>Opacity</span><input type="range" id="lp-opacity" min="0" max="100"><output id="lp-opv"></output></label>
      </div>
      <div class="layers" id="layers"></div>
      <div class="layer-actions">
        <button class="icon-btn" data-l="add" title="New layer">${icon('plus', 16)}</button>
        <button class="icon-btn" data-l="duplicate" title="Duplicate layer">${icon('copy', 16)}</button>
        <button class="icon-btn" data-l="up" title="Move up">${icon('up', 16)}</button>
        <button class="icon-btn" data-l="down" title="Move down">${icon('down', 16)}</button>
        <button class="icon-btn" data-l="addMask" title="Add layer mask">${icon('mask', 16)}</button>
        <button class="icon-btn" data-l="style" title="Layer style">${icon('fx', 16)}</button>
        <button class="icon-btn" data-l="mergeDown" title="Merge down">${icon('merge', 16)}</button>
        <button class="icon-btn" data-l="remove" title="Delete layer">${icon('trash', 16)}</button>
      </div>
    </details>
    <details class="panel"><summary>${icon('history', 16)}<span>History</span></summary>
      <div class="history" id="history"></div>
    </details>`;

  $('#cp-primary').onclick = () => pickColor('primary');
  $('#cp-secondary').onclick = () => pickColor('secondary');
  $('#cp-swap').onclick = swapColors;
  $('#cp-hex').addEventListener('change', (e) => {
    let v = e.target.value.trim();
    if (!v.startsWith('#')) v = `#${v}`;
    if (/^#[0-9a-f]{6}$/i.test(v)) app.setPrimary(v.toLowerCase()); else renderColor();
  });
  sb.querySelector('.swatches').addEventListener('click', (e) => {
    const c = e.target.dataset.c;
    if (c) app.setPrimary(c);
  });
  sb.querySelector('.swatches').addEventListener('contextmenu', (e) => {
    const c = e.target.dataset.c;
    if (c) { e.preventDefault(); app.setSecondary(c); }
  });
  sb.querySelector('.layer-actions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-l]');
    if (b) layerOps[b.dataset.l]();
  });
  $('#lp-blend').onchange = (e) => {
    if (!app.doc) return;
    app.doc.layer.blend = e.target.value;
    app.commit('Blend Mode');
  };
  const op = $('#lp-opacity');
  op.addEventListener('input', () => {
    if (!app.doc) return;
    app.doc.layer.opacity = op.value / 100;
    $('#lp-opv').textContent = `${op.value}%`;
    app.view.invalidate();
  });
  op.addEventListener('change', () => app.doc && app.commit('Layer Opacity'));
  $('#sheet-close').onclick = () => document.body.classList.remove('sheet-open');
  sb.querySelector('.quick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (!b) return;
    document.body.classList.remove('sheet-open');
    if (b.dataset.q === 'autoEnhance') quick('autoEnhance', 'Auto Enhance'); else app.actions[b.dataset.q]();
  });
  $('#looks').addEventListener('click', (e) => {
    const b = e.target.closest('[data-look]');
    if (b) applyLookById(b.dataset.look);
  });
}

function renderColor() {
  document.querySelectorAll('.swatch.primary').forEach((s) => { s.style.background = app.primary; });
  document.querySelectorAll('.swatch.secondary').forEach((s) => { s.style.background = app.secondary; });
  const hex = $('#cp-hex');
  if (hex && document.activeElement !== hex) hex.value = app.primary.toUpperCase();
}

function thumb(canvas, maxW, maxH) {
  const k = Math.min(maxW / canvas.width, maxH / canvas.height);
  const c = makeCanvas(Math.max(1, canvas.width * k), Math.max(1, canvas.height * k));
  const x = ctx2d(c);
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, 0, 0, c.width, c.height);
  return c;
}

function renderLayers() {
  const box = $('#layers');
  const d = app.doc;
  if (!d) { box.innerHTML = '<p class="muted pad">No image open</p>'; return; }
  box.innerHTML = '';
  for (let i = d.layers.length - 1; i >= 0; i--) {
    const l = d.layers[i];
    const row = document.createElement('div');
    row.className = `layer${i === d.active ? ' active' : ''}${l.visible ? '' : ' hidden'}`;
    const badges = `${l.text ? '<i class="badge">T</i>' : ''}${l.fx && (l.fx.shadow.on || l.fx.stroke.on || l.fx.glow.on) ? '<i class="badge">fx</i>' : ''}`;
    row.innerHTML = `<button class="icon-btn vis" title="Show or hide">${icon(l.visible ? 'eye' : 'eyeOff', 16)}</button><div class="lthumb${i === d.active && !app.maskEdit && l.mask ? ' sel' : ''}"></div>${l.mask ? `<div class="lthumb mthumb${i === d.active && app.maskEdit ? ' sel' : ''}${l.maskOn ? '' : ' off'}" title="Layer mask. Click to paint on the mask, Shift click to turn it off"></div>` : ''}<span class="lname"></span>${badges}<small>${l.blend === 'source-over' ? '' : BLEND_MODES.find((b) => b[0] === l.blend)[1]}${l.opacity < 1 ? ` ${Math.round(l.opacity * 100)}%` : ''}</small>`;
    $('.lname', row).textContent = l.name;
    $('.lthumb', row).appendChild(thumb(l.canvas, 44, 32));
    if (l.mask) {
      const mt = makeCanvas(l.mask.width, l.mask.height);
      const mx = ctx2d(mt);
      mx.fillStyle = '#000'; mx.fillRect(0, 0, mt.width, mt.height);
      mx.drawImage(l.mask, 0, 0);
      $('.mthumb', row).appendChild(thumb(mt, 44, 32));
    }
    row.onclick = (e) => {
      if (e.target.closest('.vis')) {
        l.visible = !l.visible;
        app.commit(l.visible ? 'Show Layer' : 'Hide Layer');
        renderLayers();
        return;
      }
      const onMask = e.target.closest('.mthumb');
      if (onMask && e.shiftKey) { d.active = i; layerOps.toggleMask(); return; }
      if (d.active !== i && app.tool.deactivate) app.tool.deactivate();
      d.active = i;
      app.maskEdit = !!onMask;
      renderLayers();
      renderStatus();
    };
    row.ondblclick = (e) => { if (l.text) layerOps.editText(i); else if (!e.target.closest('.lthumb')) layerOps.rename(i); };
    box.appendChild(row);
  }
  const l = d.layer;
  $('#lp-blend').value = l.blend;
  $('#lp-opacity').value = Math.round(l.opacity * 100);
  $('#lp-opv').textContent = `${Math.round(l.opacity * 100)}%`;
}

function renderHistory() {
  const box = $('#history');
  const h = app.history;
  box.innerHTML = '';
  h.stack.forEach((e, i) => {
    const b = document.createElement('button');
    b.className = `hist${i === h.index ? ' active' : ''}${i > h.index ? ' future' : ''}`;
    b.textContent = e.label;
    b.onclick = () => h.restore(i);
    box.appendChild(b);
  });
  box.scrollTop = box.scrollHeight;
  $('#btn-undo').disabled = !h.canUndo;
  $('#btn-redo').disabled = !h.canRedo;
}

let looksTimer = 0;
function scheduleLooks() {
  clearTimeout(looksTimer);
  looksTimer = setTimeout(renderLooks, 700);
}

function renderLooks() {
  const box = $('#looks');
  if (!app.doc) {
    box.innerHTML = LOOKS.map((l) => `<button class="look" data-look="${l.id}"><div class="lk-img empty"></div><span>${l.name}</span></button>`).join('');
    return;
  }
  const base = thumb(app.doc.composite(), 112, 84);
  const bx = ctx2d(base);
  const src = bx.getImageData(0, 0, base.width, base.height);
  box.innerHTML = '';
  LOOKS.forEach((look) => {
    const img = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
    applyLook(look, img);
    const c = makeCanvas(src.width, src.height);
    ctx2d(c).putImageData(img, 0, 0);
    const b = document.createElement('button');
    b.className = 'look';
    b.dataset.look = look.id;
    b.title = `Apply ${look.name} to the active layer`;
    const wrap = document.createElement('div');
    wrap.className = 'lk-img';
    wrap.appendChild(c);
    b.appendChild(wrap);
    b.insertAdjacentHTML('beforeend', `<span>${look.name}</span>`);
    box.appendChild(b);
  });
}

function renderStatus(pos) {
  const d = app.doc;
  const sb = $('#statusbar');
  if (!sb.dataset.built) {
    sb.dataset.built = '1';
    sb.innerHTML = `<div class="zoomctl"><button class="icon-btn" id="z-out" title="Zoom out">−</button><button class="zval" id="z-val" title="Fit on screen"></button><button class="icon-btn" id="z-in" title="Zoom in">+</button></div><span id="st-size"></span><span id="st-pos"></span><span id="st-layer"></span><span class="grow"></span><span class="muted">Codexus Pixel ${VERSION}</span>`;
    $('#z-out').onclick = () => app.view.zoomBy(0.8);
    $('#z-in').onclick = () => app.view.zoomBy(1.25);
    $('#z-val').onclick = () => app.view.fit();
  }
  $('#z-val').textContent = `${Math.round(app.view.zoom * 100)}%`;
  $('#st-size').textContent = d ? `${d.width} × ${d.height} px` : '';
  $('#st-layer').textContent = d ? `Layer: ${d.layer.name}${app.maskEdit && d.layer.mask ? ' (editing mask)' : ''}${d.selection ? '  ·  Selection active' : ''}` : '';
  if (pos !== undefined) $('#st-pos').textContent = pos ? `X ${Math.floor(pos.x)}  Y ${Math.floor(pos.y)}` : '';
}

/* ---------- Welcome ---------- */

function buildWelcome() {
  const w = $('#welcome');
  const cards = PRESETS.filter((p) => p[0] !== 'custom').slice(0, 8);
  w.innerHTML = `<div class="welcome-card">
    <div class="welcome-hero">
      <img src="./icons/icon-512.png" alt="Codexus Pixel" width="96" height="96">
      <div><h1>Codexus <span>Pixel</span></h1><p>Create, retouch and design with pro precision on any device.</p></div>
    </div>
    <div class="welcome-actions">
      <button class="btn primary" id="w-open">${icon('open', 18)} Open image</button>
      <button class="btn" id="w-new">${icon('plus', 18)} New canvas</button>
      <button class="btn ghost" id="w-demo">${icon('sparkle', 18)} Try sample photo</button>
      <button class="btn ghost" id="w-ai">${icon('scissors', 18)} Try AI background removal</button>
      <button class="btn ghost" id="w-recover" hidden>${icon('history', 18)} <span>Recover last session</span></button>
    </div>
    <h4>Start from a preset</h4>
    <div class="presets">${cards.map((p) => {
      const k = Math.min(54 / p[2], 40 / p[3]);
      return `<button class="preset" data-p="${p[0]}"><i style="width:${Math.round(p[2] * k)}px;height:${Math.round(p[3] * k)}px"></i><b>${p[1].replace(/ \d.*$/, '').replace(/ 300 DPI/, '')}</b><small>${p[2]} × ${p[3]}</small></button>`;
    }).join('')}</div>
    <p class="muted center">Tip: drop an image anywhere in this window, or paste one with ${MOD}+V.</p>
  </div>`;
  $('#w-open').onclick = openDialog;
  $('#w-new').onclick = () => newDocument();
  $('#w-demo').onclick = () => loadSample('sample');
  $('#w-ai').onclick = async () => { await loadSample('product'); removeBackground(); };
  $('#w-recover').onclick = recoverSession;
  w.querySelector('.presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (b) newDocument(b.dataset.p);
  });
}

async function loadSample(name = 'sample') {
  try {
    const res = await fetch(`./samples/${name === 'product' ? 'product' : 'sample'}.jpg`);
    const blob = await res.blob();
    await openAny(new File([blob], name === 'product' ? 'Product Photo.jpg' : 'Sample Photo.jpg', { type: 'image/jpeg' }));
  } catch {
    toast('Sample photo is not available');
  }
}

function showShortcuts() {
  const rows = [
    ['Tools', app.tools.map((t) => `${t.name} <kbd>${t.key}</kbd>`).join(' · ')],
    ['Pan', '<kbd>Space</kbd> + drag, or middle mouse button, or two fingers'],
    ['Zoom', `<kbd>${MOD}</kbd> + wheel, pinch, <kbd>${MOD}+0</kbd> fit, <kbd>${MOD}+1</kbd> 100%`],
    ['Brush size', '<kbd>[</kbd> smaller, <kbd>]</kbd> larger'],
    ['AI', `<kbd>${MOD}+Alt+R</kbd> remove background, <kbd>${MOD}+Alt+S</kbd> select subject, <kbd>${MOD}+Shift+F</kbd> content aware fill`],
    ['Edit', `<kbd>${MOD}+T</kbd> free transform, <kbd>${MOD}+M</kbd> curves, <kbd>${MOD}+Shift+I</kbd> inverse selection`],
    ['Colors', '<kbd>X</kbd> swap, <kbd>D</kbd> reset to black and white'],
    ['History', `<kbd>${MOD}+Z</kbd> undo, <kbd>${MOD}+Shift+Z</kbd> redo`],
    ['Selection', `<kbd>${MOD}+A</kbd> all, <kbd>${MOD}+D</kbd> none, <kbd>Delete</kbd> clear`],
    ['Layers', `<kbd>${MOD}+Shift+N</kbd> new, <kbd>${MOD}+J</kbd> layer via copy, <kbd>${MOD}+E</kbd> merge down`],
    ['Files', `<kbd>${MOD}+O</kbd> open, <kbd>${MOD}+S</kbd> save project, <kbd>${MOD}+Shift+E</kbd> export`],
  ];
  info('Keyboard Shortcuts', `<table class="shortcuts">${rows.map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join('')}</table>`);
}

function showAbout() {
  info('About Codexus Pixel', `<div class="about"><img src="./icons/icon-512.png" width="88" height="88" alt=""><div><h2>Codexus Pixel</h2><p>Version ${VERSION}</p><p>Professional photo editing and design for desktop, mobile and the web.</p><p class="muted">© ${new Date().getFullYear()} Codexus Technologies. All rights reserved.</p></div></div>`);
}

/* ---------- Input ---------- */

function bindPointer() {
  const { view } = app;
  const cv = view.canvas;
  const pointers = new Map();
  let gesture = null;
  let panning = null;
  let drawing = false;
  let spaceDown = false;

  const startPan = (e) => {
    panning = { x: e.clientX, y: e.clientY, px: view.panX, py: view.panY };
    cv.style.cursor = 'grabbing';
  };

  cv.addEventListener('pointerdown', (e) => {
    if (!app.doc) return;
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body && !document.activeElement.classList.contains('text-editor')) document.activeElement.blur();
    closeMenus();
    cv.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      if (drawing && app.tool.cancel) app.tool.cancel();
      drawing = false;
      panning = null;
      const [a, b] = [...pointers.values()];
      gesture = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, zoom: view.zoom, panX: view.panX, panY: view.panY };
      return;
    }
    if (pointers.size > 2) return;
    if (e.button === 1 || spaceDown || app.tool.pan) { startPan(e); return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drawing = true;
    if (app.tool.down) app.tool.down(view.toDoc(e), e);
  });

  cv.addEventListener('pointermove', (e) => {
    view.pointer = view.local(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const r = cv.getBoundingClientRect();
      const z = Math.min(64, Math.max(0.01, gesture.zoom * (dist / gesture.dist)));
      const gx = gesture.mid.x - r.left; const gy = gesture.mid.y - r.top;
      const docX = (gx - gesture.panX) / gesture.zoom;
      const docY = (gy - gesture.panY) / gesture.zoom;
      view.zoom = z;
      view.panX = mid.x - r.left - docX * z;
      view.panY = mid.y - r.top - docY * z;
      app.emit('zoom');
      view.request();
      return;
    }
    if (panning) {
      view.panX = panning.px + (e.clientX - panning.x);
      view.panY = panning.py + (e.clientY - panning.y);
      view.request();
      return;
    }
    const p = app.doc ? view.toDoc(e) : null;
    renderStatus(p && p.x >= 0 && p.y >= 0 && p.x < app.doc.width && p.y < app.doc.height ? p : null);
    if (drawing && app.tool.move) {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      (evs.length ? evs : [e]).forEach((ev) => app.tool.move(view.toDoc(ev), ev));
    } else if (app.tool.move && app.tool.id === 'eyedropper') {
      /* hover does nothing for eyedropper unless pressed */
    }
    if (app.tool.overlay) view.request();
  });

  const end = (e) => {
    pointers.delete(e.pointerId);
    if (gesture) { if (pointers.size < 2) gesture = null; return; }
    if (panning) { panning = null; cv.style.cursor = app.tool.cursor || 'default'; return; }
    if (drawing) {
      drawing = false;
      if (app.tool.up) app.tool.up(view.toDoc(e), e);
    }
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    gesture = null;
    panning = null;
    if (drawing) { drawing = false; if (app.tool.cancel) app.tool.cancel(); }
  });
  cv.addEventListener('pointerleave', () => { view.pointer = null; view.request(); renderStatus(null); });
  cv.addEventListener('wheel', (e) => {
    if (!app.doc) return;
    e.preventDefault();
    const l = view.local(e);
    if (e.ctrlKey || e.metaKey) view.setZoom(view.zoom * Math.exp(-e.deltaY * 0.0022), l.x, l.y);
    else { view.panX -= e.shiftKey ? e.deltaY : e.deltaX; view.panY -= e.shiftKey ? 0 : e.deltaY; view.request(); }
  }, { passive: false });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !isTyping(e)) {
      if (!spaceDown) { spaceDown = true; cv.style.cursor = 'grab'; }
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') { spaceDown = false; cv.style.cursor = app.tool.cursor || 'default'; }
  });
}

function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

function bindKeys() {
  window.addEventListener('keydown', (e) => {
    if (isTyping(e) || document.querySelector('.modal-backdrop')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.code && e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
    if (app.tool && app.tool.onKey && !mod && app.tool.onKey(e)) { e.preventDefault(); return; }
    const run = (fn) => { e.preventDefault(); fn(); };
    if (mod) {
      if (k === 'z' && e.shiftKey) return run(() => app.history.redo());
      if (k === 'z') return run(() => app.history.undo());
      if (k === 'y') return run(() => app.history.redo());
      if (k === 'n' && e.shiftKey) return run(layerOps.add);
      if (k === 'n') return run(() => newDocument());
      if (k === 'o') return run(openDialog);
      if (k === 's') return run(saveProject);
      if (k === 'e' && e.shiftKey && e.altKey) return run(quickExport);
      if (k === 'e' && e.shiftKey) return run(exportDialog);
      if (k === 'e') return run(layerOps.mergeDown);
      if (k === 'j') return run(() => layerOps.viaCopy(e.shiftKey));
      if (k === 'a') return run(selectAll);
      if (k === 'd') return run(deselect);
      if (k === 't') return run(() => app.setTool('transform'));
      if (k === 'm') return run(curvesDialog);
      if (k === 'f' && e.shiftKey) return run(contentAwareFill);
      if (k === 'r' && e.altKey) return run(removeBackground);
      if (k === 's' && e.altKey) return run(selectSubject);
      if (k === 'i' && e.shiftKey) return run(invertSelection);
      if (e.key === "'") return run(toggleGrid);
      if (k === 'i' && e.altKey) return run(resizeImage);
      if (k === 'c' && e.altKey) return run(canvasSize);
      if (k === 'c') return run(() => copySel(false));
      if (k === 'x') return run(() => copySel(true));
      if (k === 'i') return run(() => quick('invert', 'Invert'));
      if (k === 'u' && e.shiftKey) return run(() => quick('grayscale', 'Black and White'));
      if (k === 'b' && e.shiftKey) return run(() => quick('autoEnhance', 'Auto Enhance'));
      if (k === 'p' && e.shiftKey) return run(() => placeImage());
      if (k === '0') return run(() => app.view.fit());
      if (k === '1') return run(() => app.view.actual());
      if (k === '=' || k === '+') return run(() => app.view.zoomBy(1.25));
      if (k === '-') return run(() => app.view.zoomBy(0.8));
      if (k === ']') return run(layerOps.up);
      if (k === '[') return run(layerOps.down);
      return;
    }
    if (e.key === 'F5' && e.shiftKey) return run(fillDialog);
    if (e.key === 'F6' && e.shiftKey) return run(featherSelection);
    if (e.altKey && (k === 'backspace' || k === 'delete')) return run(() => fillSel());
    if (k === 'delete' || k === 'backspace') return run(clearSel);
    if (k === 'escape') { deselect(); return; }
    if (k === 'tab') return run(() => document.body.classList.toggle('panels-hidden'));
    if (k === '?') return run(showShortcuts);
    if (k === 'x') return run(swapColors);
    if (k === 'd') return run(() => { app.primary = '#000000'; app.secondary = '#ffffff'; app.emit('color'); });
    if ((k === '[' || k === ']') && app.opts[app.tool.id] && app.opts[app.tool.id].size !== undefined) {
      const o = app.opts[app.tool.id];
      o.size = Math.max(1, Math.min(800, Math.round(o.size * (k === ']' ? 1.15 : 0.87)) + (k === ']' ? 1 : 0)));
      renderOptions();
      app.view.request();
      e.preventDefault();
      return;
    }
    if (app.tool.id === 'move' && app.doc && k.startsWith('arrow')) {
      const s = e.shiftKey ? 10 : 1;
      const dx = k === 'arrowleft' ? -s : k === 'arrowright' ? s : 0;
      const dy = k === 'arrowup' ? -s : k === 'arrowdown' ? s : 0;
      return run(() => app.tool.nudge(dx, dy));
    }
    const t = app.tools.find((x) => x.key.toLowerCase() === k);
    if (t) run(() => app.setTool(t.id));
  });
}

function bindDropAndPaste() {
  const hint = $('#drop-hint');
  let depth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; hint.classList.add('show'); });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) hint.classList.remove('show'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    hint.classList.remove('show');
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    if (!app.doc || f.name.toLowerCase().endsWith(PROJECT_EXT)) openAny(f); else placeImage(f);
  });
  window.addEventListener('paste', (e) => {
    if (isTyping(e)) return;
    const items = [...(e.clipboardData ? e.clipboardData.items : [])];
    const it = items.find((i) => i.type.startsWith('image/'));
    if (it) {
      e.preventDefault();
      const f = it.getAsFile();
      if (!app.doc) openAny(f); else placeImage(f);
    } else if (app.clipboard) {
      e.preventDefault();
      pasteInternal();
    }
  });
  // Desktop paste shortcut when no system paste event fires.
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !isTyping(e) && !navigator.clipboard) pasteInternal();
  });
}

/* ---------- Boot ---------- */

function boot() {
  $('#btn-undo').innerHTML = icon('undo', 18);
  $('#btn-redo').innerHTML = icon('redo', 18);
  $('#btn-export').innerHTML = `${icon('download', 16)}<span>Export</span>`;
  $('#btn-panels').innerHTML = icon('layers', 18);
  $('#btn-undo').onclick = () => app.history.undo();
  $('#btn-redo').onclick = () => app.history.redo();
  $('#btn-export').onclick = exportDialog;
  $('#btn-panels').onclick = () => document.body.classList.toggle('sheet-open');

  app.view = new View(app, $('#stage'));
  app.history = new History(app);
  app.tools = createTools(app);
  app.tool = app.tools.find((t) => t.id === 'brush');

  buildMenus();
  buildToolbar();
  buildSidebar();
  buildWelcome();
  bindPointer();
  bindKeys();
  bindDropAndPaste();

  app.on('tool', renderOptions);
  app.on('color', renderColor);
  app.on('zoom', () => renderStatus());
  app.on('history', () => { renderHistory(); renderLayers(); scheduleLooks(); renderStatus(); scheduleAutosave(); });
  app.on('selection', () => renderStatus());
  app.onRender = () => { if (app.tool && app.tool.position) app.tool.position(); };
  app.on('layers', () => { renderLayers(); app.view.invalidate(); });
  app.on('doc', () => { renderLayers(); app.view.invalidate(); renderStatus(); scheduleLooks(); });

  renderOptions();
  renderColor();
  renderLayers();
  renderLooks();
  renderStatus();
  $('#welcome').classList.add('show');

  if (isNative()) document.body.classList.add('native');
  if (window.codexusDesktop) {
    document.body.classList.add('desktop');
    window.codexusDesktop.onOpenFile(async ({ name, data, type }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      openAny(new File([bytes], name, { type }));
    });
  }
  window.addEventListener('beforeunload', (e) => {
    if (!window.codexusDesktop && !isNative() && app.doc && app.doc.dirty) { e.preventDefault(); e.returnValue = ''; }
  });
  const params = new URLSearchParams(location.search);
  if (params.has('sample')) loadSample(params.get('sample'));
  loadRecovery().then((rec) => {
    if (!rec || app.doc) return;
    const b = $('#w-recover');
    if (b) { b.hidden = false; b.querySelector('span').textContent = `Recover ${rec.meta.name} (${new Date(rec.time).toLocaleString()})`; }
  });
}

boot();
