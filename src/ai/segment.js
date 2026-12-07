// On device subject detection for Remove Background, Select Subject and Blur Background.
// Runs the U2Net (small) salient object model with ONNX Runtime Web. Nothing is uploaded.
import { makeCanvas, ctx2d } from '../core/canvas.js';
import { gaussianAlpha } from '../engine/filters.js';

const SIZE = 320;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
let sessionPromise = null;
let ortModule = null;

function assetUrl(path) {
  return new URL(path, document.baseURI).href;
}

async function getSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      ortModule = await import('onnxruntime-web/wasm');
      const ort = ortModule.default || ortModule;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const res = await fetch(assetUrl('./models/u2netp.onnx'));
      if (!res.ok) throw new Error('The AI model could not be loaded');
      const buf = await res.arrayBuffer();
      return ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    })().catch((e) => { sessionPromise = null; throw e; });
  }
  return sessionPromise;
}

export function preloadModel() {
  return getSession().then(() => true).catch(() => false);
}

// Returns a doc sized canvas whose alpha marks the main subject of `source`.
export async function subjectMask(source, { refine = true } = {}) {
  const session = await getSession();
  const ort = ortModule.default || ortModule;
  const w = source.width; const h = source.height;
  const small = makeCanvas(SIZE, SIZE);
  const sx = ctx2d(small);
  sx.fillStyle = '#ffffff';
  sx.fillRect(0, 0, SIZE, SIZE);
  sx.imageSmoothingQuality = 'high';
  sx.drawImage(source, 0, 0, SIZE, SIZE);
  const px = sx.getImageData(0, 0, SIZE, SIZE).data;
  let max = 1;
  for (let i = 0; i < px.length; i += 4) max = Math.max(max, px[i], px[i + 1], px[i + 2]);
  const input = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0, p = 0; p < SIZE * SIZE; i += 4, p++) {
    for (let c = 0; c < 3; c++) input[c * SIZE * SIZE + p] = (px[i + c] / max - MEAN[c]) / STD[c];
  }
  const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) };
  const out = await session.run(feeds);
  const pred = out[session.outputNames[0]].data;
  let lo = Infinity; let hi = -Infinity;
  for (let i = 0; i < pred.length; i++) { lo = Math.min(lo, pred[i]); hi = Math.max(hi, pred[i]); }
  const range = hi - lo || 1;
  const m = makeCanvas(SIZE, SIZE);
  const mx = ctx2d(m);
  const mi = mx.createImageData(SIZE, SIZE);
  for (let p = 0; p < SIZE * SIZE; p++) {
    let v = (pred[p] - lo) / range;
    // Firm up the matte so edges stay clean but soft.
    v = Math.min(1, Math.max(0, (v - 0.12) / 0.76));
    const j = p * 4;
    mi.data[j] = 255; mi.data[j + 1] = 255; mi.data[j + 2] = 255; mi.data[j + 3] = v * 255;
  }
  mx.putImageData(mi, 0, 0);
  const full = makeCanvas(w, h);
  const fx = ctx2d(full);
  fx.imageSmoothingQuality = 'high';
  fx.drawImage(m, 0, 0, w, h);
  if (refine) {
    const img = fx.getImageData(0, 0, w, h);
    gaussianAlpha(img, Math.max(0.6, Math.min(w, h) / 900));
    const d = img.data;
    for (let i = 3; i < d.length; i += 4) {
      const a = d[i] / 255;
      d[i] = Math.min(255, Math.max(0, ((a - 0.5) * 1.6 + 0.5) * 255));
    }
    fx.putImageData(img, 0, 0);
  }
  return full;
}
