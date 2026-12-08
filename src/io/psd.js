// Photoshop PSD import and export with layers, masks, opacity, blend modes and clipping.
import { readPsd, writePsd } from 'ag-psd';
import { Doc, Layer, makeCanvas, ctx2d, layerSource } from '../core/doc.js';

const TO_PSD = {
  'source-over': 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten',
  'color-dodge': 'color dodge', 'color-burn': 'color burn', 'hard-light': 'hard light', 'soft-light': 'soft light',
  difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};
const FROM_PSD = Object.fromEntries(Object.entries(TO_PSD).map(([a, b]) => [b, a]));

// PSD masks are grayscale; Codexus Pixel masks use alpha.
function grayToAlpha(src, w, h, left, top, defaultColor) {
  const out = makeCanvas(w, h);
  const x = ctx2d(out);
  const img = x.createImageData(w, h);
  const fill = defaultColor ?? 255;
  for (let i = 0; i < img.data.length; i += 4) { img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255; img.data[i + 3] = fill; }
  x.putImageData(img, 0, 0);
  if (src) {
    const s = ctx2d(src).getImageData(0, 0, src.width, src.height);
    const d = s.data;
    for (let i = 0; i < d.length; i += 4) { d[i + 3] = d[i]; d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; }
    x.clearRect(left || 0, top || 0, src.width, src.height);
    const t = makeCanvas(src.width, src.height);
    ctx2d(t).putImageData(s, 0, 0);
    x.drawImage(t, left || 0, top || 0);
  }
  return out;
}

function alphaToGray(mask) {
  const c = makeCanvas(mask.width, mask.height);
  const x = ctx2d(c);
  const img = ctx2d(mask).getImageData(0, 0, mask.width, mask.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; d[i] = a; d[i + 1] = a; d[i + 2] = a; d[i + 3] = 255; }
  x.putImageData(img, 0, 0);
  return c;
}

export async function readPsdFile(file) {
  const buf = await file.arrayBuffer();
  const psd = readPsd(buf, { skipThumbnail: true });
  const doc = new Doc(psd.width, psd.height, { background: null, name: file.name.replace(/\.psd$/i, '') });
  doc.layers = [];
  const visit = (list, parentHidden, parentOpacity) => {
    (list || []).forEach((pl) => {
      const hidden = parentHidden || !!pl.hidden;
      const opacity = (pl.opacity ?? 1) * parentOpacity;
      if (pl.children) { visit(pl.children, hidden, opacity); return; }
      const l = new Layer(psd.width, psd.height, pl.name || `Layer ${doc.layers.length + 1}`);
      if (pl.canvas) l.ctx.drawImage(pl.canvas, pl.left || 0, pl.top || 0);
      l.visible = !hidden;
      l.opacity = opacity;
      l.blend = FROM_PSD[pl.blendMode] || 'source-over';
      l.clip = !!pl.clipping;
      if (pl.mask && (pl.mask.canvas || pl.mask.defaultColor !== undefined)) {
        l.mask = grayToAlpha(pl.mask.canvas, psd.width, psd.height, pl.mask.left, pl.mask.top, pl.mask.defaultColor);
        l.maskOn = !pl.mask.disabled;
      }
      doc.layers.push(l);
    });
  };
  visit(psd.children, false, 1);
  if (!doc.layers.length) {
    const l = new Layer(psd.width, psd.height, 'Background');
    if (psd.canvas) l.ctx.drawImage(psd.canvas, 0, 0);
    doc.layers.push(l);
  }
  doc.active = doc.layers.length - 1;
  return doc;
}

export function psdBlob(doc) {
  const children = [];
  doc.layers.forEach((l) => {
    if (l.adjust) return; // adjustment layers are baked into the merged preview only
    const fxOnly = { ...l, mask: null, maskOn: false };
    const pixels = layerSource(fxOnly, l.canvas);
    const canvas = makeCanvas(doc.width, doc.height);
    ctx2d(canvas).drawImage(pixels, 0, 0);
    const layer = {
      name: l.name,
      canvas,
      left: 0,
      top: 0,
      opacity: l.opacity,
      hidden: !l.visible,
      blendMode: TO_PSD[l.blend] || 'normal',
      clipping: !!l.clip,
    };
    if (l.mask) layer.mask = { canvas: alphaToGray(l.mask), left: 0, top: 0, defaultColor: 0, disabled: !l.maskOn };
    children.push(layer);
  });
  const psd = { width: doc.width, height: doc.height, children, canvas: doc.composite() };
  const buffer = writePsd(psd, { generateThumbnail: true });
  return new Blob([buffer], { type: 'image/vnd.adobe.photoshop' });
}
