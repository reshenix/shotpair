// Runs inside a blank Chrome page: aligns two screenshots row by row and draws the before/after picture.
async function inPage({ b1, b2, a1, a2 }) {
  const load = async src => { const i = new Image(); i.src = 'data:image/png;base64,' + src; await i.decode(); const c = new OffscreenCanvas(i.width, i.height), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(i, 0, 0); return { img: i, w: i.width, h: i.height, px: x.getImageData(0, 0, i.width, i.height).data }; };
  const [B, B2, A, A2] = await Promise.all([b1, b2, a1, a2].map(load));
  const differs = (p, i, q, j) => Math.abs(p[i] - q[j]) > 12 || Math.abs(p[i + 1] - q[j + 1]) > 12 || Math.abs(p[i + 2] - q[j + 2]) > 12;

  // Parts that change between two loads of the same version are noise: paint them out.
  const CELL = 8;
  const quiet = (s, t) => {
    const cols = Math.ceil(s.w / CELL), rows = Math.ceil(s.h / CELL), hot = new Uint8Array(cols * rows), near = new Uint8Array(cols * rows);
    if (s.h !== t.h) return { cells: 0, unstable: true, near, cols };
    for (let y = 0, i = 0; y < s.h; y++) for (let x = 0; x < s.w; x++, i += 4) if (differs(s.px, i, t.px, i)) hot[(y / CELL | 0) * cols + (x / CELL | 0)] = 1;
    let cells = 0;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let on = 0; for (let dr = -1; dr <= 1 && !on; dr++) for (let dc = -2; dc <= 2; dc++) if (hot[(r + dr) * cols + c + dc] && c + dc >= 0 && c + dc < cols && r + dr >= 0 && r + dr < rows) { on = 1; break; }
      for (let dr = -1; dr <= 1 && !near[r * cols + c]; dr++) for (let dc = -8; dc <= 8; dc++) if (c + dc >= 0 && c + dc < cols && r + dr >= 0 && r + dr < rows && hot[(r + dr) * cols + c + dc]) { near[r * cols + c] = 1; break; }
      if (!on) continue; cells++;
      for (let y = r * CELL; y < Math.min(s.h, (r + 1) * CELL); y++) for (let x = c * CELL; x < Math.min(s.w, (c + 1) * CELL); x++) { const i = (y * s.w + x) * 4; s.px[i] = s.px[i + 1] = s.px[i + 2] = 128; }
    }
    return { cells, unstable: false, near, cols };
  };
  const nb = quiet(B, B2), na = quiet(A, A2), W = B.w;

  // Text that varies between loads also varies in width, so ignore a little space around it on both sides.
  const noisy = (n, x, y) => n.near[(y / CELL | 0) * n.cols + (x / CELL | 0)];

  const hashes = s => { const u = new Uint32Array(s.px.buffer), out = new Float64Array(s.h); for (let y = 0; y < s.h; y++) { let h1 = 2166136261, h2 = 5381; for (let i = y * s.w, e = i + s.w; i < e; i++) { h1 = Math.imul(h1 ^ u[i], 16777619); h2 = (Math.imul(h2, 33) + u[i]) | 0; } out[y] = (h1 >>> 0) * 2097152 + (h2 >>> 11); } return out; };
  const hb = hashes(B), ha = hashes(A);
  let top = 0; while (top < B.h && top < A.h && hb[top] === ha[top]) top++;
  let endB = B.h, endA = A.h; while (endB > top && endA > top && hb[endB - 1] === ha[endA - 1]) { endB--; endA--; }

  // Myers diff over the rows in between. Gives up on huge rewrites and treats them as one block.
  const blocks = []; const n = endB - top, m = endA - top;
  if (n || m) {
    const LIMIT = 2500, off = LIMIT + 1, v = new Int32Array(2 * LIMIT + 3), trace = []; let done = -1;
    for (let d = 0; d <= Math.min(LIMIT, n + m) && done < 0; d++) {
      trace.push(v.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1, y = x - k;
        while (x < n && y < m && hb[top + x] === ha[top + y]) { x++; y++; }
        v[off + k] = x; if (x >= n && y >= m) { done = d; break; }
      }
    }
    if (done < 0) blocks.push([top, endB, top, endA]);
    else {
      let x = n, y = m; const ops = [];
      for (let d = done; d > 0; d--) { const t = trace[d], at = k => t[k + d + 1], k = x - y, down = k === -d || (k !== d && at(k - 1) < at(k + 1)), pk = down ? k + 1 : k - 1, px = at(pk), py = px - pk;
        ops.push(down ? [top + px, top + px, top + py, top + py + 1] : [top + px, top + px + 1, top + py, top + py]); x = px; y = py; }
      for (const o of ops.reverse()) { const p = blocks.at(-1); if (p && o[0] - p[1] <= 14 && o[2] - p[3] <= 14) { p[1] = Math.max(p[1], o[1]); p[3] = Math.max(p[3], o[3]); } else blocks.push([...o]); }
    }
  }
  // Find how wide each change is; drop blocks that differ only by rendering tolerance.
  const extent = (s, y0, y1) => { let lo = s.w, hi = -1; for (let y = y0; y < y1; y++) { const o = y * s.w * 4; for (let x = 0; x < s.w; x++) if (differs(s.px, o + x * 4, s.px, o)) { if (x < lo) lo = x; if (x > hi) hi = x; } } return hi < 0 ? [0, s.w - 1] : [lo, hi]; };
  const changes = [];
  for (const [b0, b9, a0, a9] of blocks) {
    let lo = W, hi = -1, count = 0;
    if (b9 - b0 === a9 - a0) { for (let r = 0; r < b9 - b0; r++) for (let x = 0; x < W; x++) if (differs(B.px, ((b0 + r) * W + x) * 4, A.px, ((a0 + r) * W + x) * 4) && !noisy(nb, x, b0 + r) && !noisy(na, x, a0 + r)) { count++; if (x < lo) lo = x; if (x > hi) hi = x; } if (!count) continue; }
    else { if (b9 > b0) [lo, hi] = extent(B, b0, b9); if (a9 > a0) { const [l, h] = extent(A, a0, a9); lo = Math.min(lo, l); hi = Math.max(hi, h); } }
    changes.push({ before: [b0, b9], after: [a0, a9], x: [lo, hi + 1] });
  }
  const rows = changes.reduce((s, c) => s + Math.max(c.before[1] - c.before[0], c.after[1] - c.after[0]), 0);
  const result = { changed: changes.length > 0, changes, share: Math.min(1, rows / Math.max(B.h, A.h)), noise: nb.cells + na.cells, unstable: nb.unstable || na.unstable };
  if (!result.changed) return result;

  const PAD = 90, MAX = 1800, GAP = 24, HEAD = 56, side = (s, key) => { let lo = Math.max(0, Math.min(...changes.map(c => c[key][0])) - PAD), hi = Math.min(s.h, Math.max(...changes.map(c => c[key][1])) + PAD); return [lo, Math.min(hi, lo + MAX)]; };
  const cb = side(B, 'before'), ca = side(A, 'after'), H = Math.max(cb[1] - cb[0], ca[1] - ca[0]);
  result.cropped = Math.max(...changes.map(c => c.before[1])) > cb[1] || Math.max(...changes.map(c => c.after[1])) > ca[1];
  const cv = new OffscreenCanvas(W * 2 + GAP * 3, H + HEAD + GAP), g = cv.getContext('2d');
  g.fillStyle = '#24292f'; g.fillRect(0, 0, cv.width, cv.height);
  const draw = (s, crop, key, left, label, color) => {
    g.fillStyle = '#fff'; g.font = '600 26px system-ui, sans-serif'; g.textBaseline = 'middle'; g.fillText(label, left, HEAD / 2 + 2);
    g.save(); g.beginPath(); g.rect(left, HEAD, W, H); g.clip(); g.drawImage(s.img, 0, crop[0], W, crop[1] - crop[0], left, HEAD, W, crop[1] - crop[0]);
    g.strokeStyle = color; g.lineWidth = 4;
    for (const c of changes) { const [y0, y1] = c[key], x0 = Math.max(2, c.x[0] - 16), x1 = Math.min(W - 2, c.x[1] + 16), y = HEAD + y0 - crop[0];
      if (y1 > y0) g.strokeRect(left + x0, y - 6, x1 - x0, y1 - y0 + 12); else { g.setLineDash([14, 10]); g.beginPath(); g.moveTo(left, y); g.lineTo(left + W, y); g.stroke(); g.setLineDash([]); } }
    g.restore();
  };
  draw(B, cb, 'before', GAP, 'Before', '#d1242f'); draw(A, ca, 'after', W + GAP * 2, 'After', '#1a7f37');
  const scale = Math.min(1, 2000 / cv.width), fin = new OffscreenCanvas(Math.round(cv.width * scale), Math.round(cv.height * scale)), f = fin.getContext('2d');
  f.imageSmoothingQuality = 'high'; f.drawImage(cv, 0, 0, fin.width, fin.height);
  const buf = new Uint8Array(await (await fin.convertToBlob({ type: 'image/png' })).arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768));
  result.picture = btoa(s); return result;
}

export async function comparer(browser) {
  const page = await browser.page(); await page.send('Page.enable'); await page.eval(`window.cmp = ${inPage.toString()}; 1`);
  let queue = Promise.resolve();
  return { compare: shots => (queue = queue.catch(() => {}).then(() => page.eval(`cmp(${JSON.stringify(shots)})`))), close: () => page.close() };
}
