// Interactive curves editor used by Adjust > Curves.
import { curveLut } from '../engine/adjust.js';

export const CURVES_HTML = `<div class="curves">
  <div class="curves-top">
    <label class="field"><span>Channel</span><select id="cv-ch"><option value="rgb">RGB</option><option value="r">Red</option><option value="g">Green</option><option value="b">Blue</option></select></label>
    <label class="field"><span>Preset</span><select id="cv-preset"><option value="">Choose…</option><option value="contrast">More contrast</option><option value="soft">Softer contrast</option><option value="brighten">Brighten</option><option value="darken">Darken</option><option value="fade">Faded film</option><option value="cross">Cross process</option></select></label>
  </div>
  <canvas id="cv-canvas" width="512" height="512" aria-label="Curve editor"></canvas>
  <p class="muted small">Drag points to shape the curve. Click to add a point, double click a point to remove it.</p>
</div>`;

const PRESETS = {
  contrast: { rgb: [[0, 0], [64, 48], [192, 210], [255, 255]] },
  soft: { rgb: [[0, 0], [64, 76], [192, 182], [255, 255]] },
  brighten: { rgb: [[0, 0], [128, 160], [255, 255]] },
  darken: { rgb: [[0, 0], [128, 100], [255, 255]] },
  fade: { rgb: [[0, 36], [128, 128], [255, 236]] },
  cross: { r: [[0, 0], [64, 50], [192, 215], [255, 255]], g: [[0, 0], [64, 56], [192, 205], [255, 255]], b: [[0, 30], [255, 220]] },
};

export function blankCurves() {
  const line = () => [[0, 0], [255, 255]];
  return { rgb: line(), r: line(), g: line(), b: line() };
}

export function wireCurves(wrap, hist, onChange) {
  const curves = blankCurves();
  const cv = wrap.querySelector('#cv-canvas');
  const chSel = wrap.querySelector('#cv-ch');
  const ctx = cv.getContext('2d');
  let drag = -1;
  const colors = { rgb: '#e7ecf7', r: '#ff5d6c', g: '#4ade80', b: '#3fa6ff' };
  const S = 512;
  const toPx = (p) => [(p[0] / 255) * S, S - (p[1] / 255) * S];
  const fromEv = (e) => {
    const r = cv.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * 255), Math.round((1 - (e.clientY - r.top) / r.height) * 255)].map((v) => Math.max(0, Math.min(255, v)));
  };
  const draw = () => {
    ctx.clearRect(0, 0, S, S);
    ctx.fillStyle = '#0f1424';
    ctx.fillRect(0, 0, S, S);
    const max = Math.max(1, ...hist);
    ctx.fillStyle = 'rgba(139,150,180,0.25)';
    for (let i = 0; i < 256; i++) {
      const hgt = (Math.sqrt(hist[i] / max)) * S * 0.9;
      ctx.fillRect((i / 256) * S, S - hgt, S / 256 + 0.5, hgt);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo((S * i) / 4, 0); ctx.lineTo((S * i) / 4, S); ctx.moveTo(0, (S * i) / 4); ctx.lineTo(S, (S * i) / 4); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath(); ctx.moveTo(0, S); ctx.lineTo(S, 0); ctx.stroke();
    const ch = chSel.value;
    ['rgb', 'r', 'g', 'b'].forEach((k) => {
      if (k !== ch && curves[k].length === 2 && curves[k][0][1] === 0 && curves[k][1][1] === 255) return;
      const lut = curveLut(curves[k]);
      ctx.strokeStyle = colors[k];
      ctx.globalAlpha = k === ch ? 1 : 0.35;
      ctx.lineWidth = k === ch ? 3 : 2;
      ctx.beginPath();
      for (let x = 0; x < 256; x++) { const px = (x / 255) * S; const py = S - (lut[x] / 255) * S; if (x) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    curves[ch].forEach((p) => {
      const [x, y] = toPx(p);
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = colors[ch] === '#e7ecf7' ? '#2f8bff' : colors[ch];
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
    });
  };
  const nearest = (v) => {
    const pts = curves[chSel.value];
    let best = -1; let bd = 14;
    pts.forEach((p, i) => { const d = Math.hypot(p[0] - v[0], p[1] - v[1]); if (d < bd) { bd = d; best = i; } });
    return best;
  };
  cv.addEventListener('pointerdown', (e) => {
    const v = fromEv(e);
    const pts = curves[chSel.value];
    drag = nearest(v);
    if (drag < 0) { pts.push(v); pts.sort((a, b) => a[0] - b[0]); drag = pts.indexOf(v); }
    cv.setPointerCapture(e.pointerId);
    draw(); onChange(curves);
  });
  cv.addEventListener('pointermove', (e) => {
    if (drag < 0) return;
    const pts = curves[chSel.value];
    const v = fromEv(e);
    const lo = drag > 0 ? pts[drag - 1][0] + 1 : 0;
    const hi = drag < pts.length - 1 ? pts[drag + 1][0] - 1 : 255;
    pts[drag] = [Math.max(lo, Math.min(hi, v[0])), v[1]];
    draw(); onChange(curves);
  });
  cv.addEventListener('pointerup', () => { drag = -1; });
  cv.addEventListener('dblclick', (e) => {
    const pts = curves[chSel.value];
    const i = nearest(fromEv(e));
    if (i > 0 && i < pts.length - 1) { pts.splice(i, 1); draw(); onChange(curves); }
  });
  chSel.addEventListener('change', draw);
  wrap.querySelector('#cv-preset').addEventListener('change', (e) => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    Object.assign(curves, blankCurves(), JSON.parse(JSON.stringify(p)));
    draw(); onChange(curves);
  });
  draw();
  return curves;
}
