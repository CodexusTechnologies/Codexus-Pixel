// File input and output for every platform: browser, desktop shell, Android, iOS and HarmonyOS.
import { Doc, Layer, makeCanvas, ctx2d } from '../core/doc.js';

export const PROJECT_EXT = '.cxp';

export function isNative() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = () => {
      resolve(input.files && input.files[0] ? input.files[0] : null);
      input.remove();
    };
    input.click();
  });
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image format could not be read'));
    img.src = src;
  });
}

export async function fileToCanvas(file) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try { source = await loadImage(url); } finally { URL.revokeObjectURL(url); }
  }
  const c = makeCanvas(source.width, source.height);
  ctx2d(c).drawImage(source, 0, 0);
  if (source.close) source.close();
  return c;
}

export function baseName(name) {
  return (name || 'Untitled').replace(/\.[^.]+$/, '');
}

export async function readProject(file) {
  const json = JSON.parse(await file.text());
  if (json.app !== 'Codexus Pixel' || !Array.isArray(json.layers)) throw new Error('Not a Codexus Pixel project');
  const doc = new Doc(json.width, json.height, { background: null, name: json.name || baseName(file.name) });
  doc.layers = [];
  for (const l of json.layers) {
    const img = await loadImage(l.data);
    const layer = new Layer(json.width, json.height, l.name);
    layer.ctx.drawImage(img, 0, 0);
    layer.visible = l.visible !== false;
    layer.opacity = l.opacity ?? 1;
    layer.blend = l.blend || 'source-over';
    if (l.fx) layer.fx = { ...layer.fx, ...l.fx };
    if (l.text) layer.text = l.text;
    if (l.adjust) layer.adjust = l.adjust;
    layer.clip = !!l.clip;
    layer.locked = !!l.locked;
    if (l.mask) {
      const mimg = await loadImage(l.mask);
      layer.mask = makeCanvas(json.width, json.height);
      ctx2d(layer.mask).drawImage(mimg, 0, 0);
      layer.maskOn = l.maskOn !== false;
    }
    doc.layers.push(layer);
  }
  doc.active = Math.min(json.active || 0, doc.layers.length - 1);
  return doc;
}

export function projectBlob(doc) {
  const json = {
    app: 'Codexus Pixel',
    format: 3,
    name: doc.name,
    width: doc.width,
    height: doc.height,
    active: doc.active,
    layers: doc.layers.map((l) => ({
      name: l.name,
      visible: l.visible,
      opacity: l.opacity,
      blend: l.blend,
      fx: l.fx,
      text: l.text,
      adjust: l.adjust,
      clip: l.clip,
      locked: l.locked,
      maskOn: l.maskOn,
      mask: l.mask ? l.mask.toDataURL('image/png') : null,
      data: l.canvas.toDataURL('image/png'),
    })),
  };
  return new Blob([JSON.stringify(json)], { type: 'application/json' });
}

export function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), type, quality);
  });
}

function blobToBase64(blob) {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.readAsDataURL(blob);
  });
}

// Saves a blob using the best method available on the current platform.
export async function saveBlob(blob, filename) {
  if (isNative()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const data = await blobToBase64(blob);
    const res = await Filesystem.writeFile({ path: filename, data, directory: Directory.Cache });
    await Share.share({ title: filename, files: [res.uri], dialogTitle: 'Save or share your image' }).catch(() => {});
    return 'shared';
  }
  if (window.codexusHarmony && window.codexusHarmony.saveFile) {
    const data = await blobToBase64(blob);
    window.codexusHarmony.saveFile(filename, data);
    return 'saved';
  }
  if (window.showSaveFilePicker && !window.codexusDesktop) {
    try {
      const ext = filename.split('.').pop();
      const handle = await window.showSaveFilePicker({ suggestedName: filename, types: [{ description: ext.toUpperCase(), accept: { [blob.type || 'application/octet-stream']: [`.${ext}`] } }] });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return 'saved';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
