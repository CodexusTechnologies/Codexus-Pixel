// Content aware filling used by the Spot Healing brush and Edit > Content Aware Fill.
// Holes are filled from the outside in. Each new pixel copies the source pixel whose
// surrounding patch best matches the already known patch, so texture continues naturally.

export function inpaint(img, mask, { candidates = 40, patch = 2 } = {}) {
  const { width: w, height: h, data: d } = img;
  const N = w * h;
  const state = new Uint8Array(N); // 0 known source, 1 hole, 2 filled
  let holes = 0;
  for (let i = 0; i < N; i++) if (mask[i] > 100) { state[i] = 1; holes++; }
  if (!holes || holes === N) return;
  const srcOf = new Int32Array(N).fill(-1);

  // Collect known pixels near the hole as random candidates.
  const knownList = [];
  for (let i = 0; i < N; i++) if (state[i] === 0) knownList.push(i);

  const usable = (i) => state[i] !== 1;
  const score = (p, c) => {
    const px = p % w; const py = (p - px) / w;
    const cx = c % w; const cy = (c - cx) / w;
    let sum = 0; let n = 0;
    for (let oy = -patch; oy <= patch; oy++) {
      const ay = py + oy; const by = cy + oy;
      if (ay < 0 || ay >= h || by < 0 || by >= h) continue;
      for (let ox = -patch; ox <= patch; ox++) {
        const ax = px + ox; const bx = cx + ox;
        if (ax < 0 || ax >= w || bx < 0 || bx >= w) continue;
        const a = ay * w + ax; const b = by * w + bx;
        if (!usable(a) || state[b] !== 0) continue;
        const ia = a * 4; const ib = b * 4;
        const dr = d[ia] - d[ib]; const dg = d[ia + 1] - d[ib + 1]; const db = d[ia + 2] - d[ib + 2];
        sum += dr * dr + dg * dg + db * db;
        n++;
      }
    }
    return n ? sum / n : Infinity;
  };

  let frontier = [];
  const inFront = new Uint8Array(N);
  const pushNeighbors = (p, list) => {
    const x = p % w; const y = (p - x) / w;
    if (x > 0 && state[p - 1] === 1 && !inFront[p - 1]) { inFront[p - 1] = 1; list.push(p - 1); }
    if (x < w - 1 && state[p + 1] === 1 && !inFront[p + 1]) { inFront[p + 1] = 1; list.push(p + 1); }
    if (y > 0 && state[p - w] === 1 && !inFront[p - w]) { inFront[p - w] = 1; list.push(p - w); }
    if (y < h - 1 && state[p + w] === 1 && !inFront[p + w]) { inFront[p + w] = 1; list.push(p + w); }
  };
  for (let i = 0; i < N; i++) if (state[i] !== 1) pushNeighbors(i, frontier);

  let guard = 0;
  while (frontier.length && guard++ < 100000) {
    const next = [];
    for (const p of frontier) {
      const x = p % w; const y = (p - x) / w;
      let best = -1; let bestScore = Infinity;
      const tryC = (c) => {
        if (c < 0 || c >= N || state[c] !== 0) return;
        const s = score(p, c);
        if (s < bestScore) { bestScore = s; best = c; }
      };
      // Propagate offsets from filled neighbours for coherent texture.
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) {
        if (q < 0) continue;
        if (state[q] === 0) tryC(q);
        else if (state[q] === 2 && srcOf[q] >= 0) tryC(srcOf[q] + (p - q));
      }
      for (let k = 0; k < candidates; k++) tryC(knownList[(Math.random() * knownList.length) | 0]);
      if (best < 0) continue;
      const ip = p * 4; const ib = best * 4;
      d[ip] = d[ib]; d[ip + 1] = d[ib + 1]; d[ip + 2] = d[ib + 2]; d[ip + 3] = d[ib + 3];
      srcOf[p] = best;
      state[p] = 2;
    }
    let progress = 0;
    for (const p of frontier) if (state[p] === 2) { progress++; pushNeighbors(p, next); }
    const left = frontier.filter((p) => state[p] === 1);
    if (!progress && left.length) {
      // No usable source nearby: copy the closest known pixel.
      for (const p of left) {
        const q = knownList[(Math.random() * knownList.length) | 0] * 4; const ip = p * 4;
        d[ip] = d[q]; d[ip + 1] = d[q + 1]; d[ip + 2] = d[q + 2]; d[ip + 3] = d[q + 3]; state[p] = 2;
        pushNeighbors(p, next);
      }
    } else next.push(...left);
    frontier = next;
  }

  // Soften seams lightly inside the hole.
  const copy = Uint8ClampedArray.from(d);
  for (let p = 0; p < N; p++) {
    if (mask[p] <= 100) continue;
    const x = p % w; const y = (p - x) / w;
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
    for (let c = 0; c < 3; c++) {
      const i = p * 4 + c;
      const avg = (copy[i - 4] + copy[i + 4] + copy[i - w * 4] + copy[i + w * 4]) / 4;
      d[i] = copy[i] * 0.6 + avg * 0.4;
    }
  }
}
