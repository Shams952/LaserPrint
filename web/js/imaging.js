/* LaserPrint — image engine: decoding, crop & perspective, auto-trim, document detection,
   thermal filters (adaptive threshold, dithering) and sheet composition (A4, N-up, poster, landscape). */
(function () {
  const LP = window.LP = window.LP || {};
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const tick = () => new Promise(r => setTimeout(r, 0));

  /* ---------------- papers ---------------- */
  // w/h in mm. roll: continuous paper, sheet height follows the content.
  const PAPERS = {
    a4: { name: 'A4', w: 210, h: 297, pt: [595.28, 841.89] },
    letter: { name: 'US Letter', w: 215.9, h: 279.4, pt: [612, 792] },
    b5: { name: 'B5', w: 176, h: 250, pt: [498.9, 708.66] },
    a5: { name: 'A5', w: 148, h: 210, pt: [419.53, 595.28] },
    r80: { name: 'Rouleau 80 mm', w: 72, roll: true },
    r58: { name: 'Rouleau 58 mm', w: 48, roll: true },
  };

  /* ---------------- canvas helpers ---------------- */
  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  }
  const ctx2d = c => c.getContext('2d', { willReadFrequently: true });
  function white(c) { const g = ctx2d(c); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); return g; }

  /* ---------------- bitmaps (with small LRU caches) ---------------- */
  const SMALL = 720;
  const smallCache = new Map(), fullCache = new Map();
  function remember(map, key, val, max) {
    map.set(key, val);
    while (map.size > max) { const k = map.keys().next().value; const v = map.get(k); map.delete(k); v?.close?.(); }
    return val;
  }
  async function bitmap(page, q) {
    const key = page.blobId;
    if (q === 'small') {
      if (smallCache.has(key)) return smallCache.get(key);
      const k = Math.min(1, SMALL / Math.max(page.w, page.h));
      const b = await createImageBitmap(page.blob, { resizeWidth: Math.max(1, Math.round(page.w * k)), resizeHeight: Math.max(1, Math.round(page.h * k)), resizeQuality: 'medium' });
      return remember(smallCache, key, b, 80);
    }
    if (fullCache.has(key)) return fullCache.get(key);
    return remember(fullCache, key, await createImageBitmap(page.blob), 2);
  }

  /* ---------------- geometry ---------------- */
  const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const isFull = q => !q || q.every((p, i) => Math.abs(p[0] - FULL[i][0]) < 1e-3 && Math.abs(p[1] - FULL[i][1]) < 1e-3);
  const isRect = q => Math.abs(q[0][1] - q[1][1]) < 1e-3 && Math.abs(q[3][1] - q[2][1]) < 1e-3 && Math.abs(q[0][0] - q[3][0]) < 1e-3 && Math.abs(q[1][0] - q[2][0]) < 1e-3;

  // Solves the 3x3 homography mapping 4 src points onto 4 dst points.
  function homography(src, dst) {
    const A = [], B = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); B.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); B.push(v);
    }
    for (let c = 0; c < 8; c++) {           // gaussian elimination with pivoting
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [B[c], B[p]] = [B[p], B[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        B[r] -= f * B[c];
      }
    }
    return B.map((b, i) => b / A[i][i]);
  }

  // Output size of a page after crop + rotation (in source pixels), used for orientation and layout.
  function pageAspect(page) {
    const q = page.quad || FULL;
    const W = Math.max(dist(q[0], q[1]), dist(q[3], q[2])) * page.w;
    const H = Math.max(dist(q[0], q[3]), dist(q[1], q[2])) * page.h;
    const r = (page.rot || 0) % 180 ? H / W : W / H;
    return r;
  }

  /* ---------------- per-page processing (crop, perspective, rotation, trim) ---------------- */
  const procCache = new Map();
  async function processed(page, q, trim) {
    const key = `${page.id}:${page.v}:${q}:${trim ? 1 : 0}`;
    if (procCache.has(key)) return procCache.get(key);
    const bmp = await bitmap(page, q);
    const bw = bmp.width, bh = bmp.height, quad = page.quad || FULL;
    let c;
    if (isFull(quad)) {
      c = canvas(bw, bh); white(c).drawImage(bmp, 0, 0);
    } else if (isRect(quad)) {
      const x = quad[0][0] * bw, y = quad[0][1] * bh, w = (quad[1][0] - quad[0][0]) * bw, h = (quad[3][1] - quad[0][1]) * bh;
      c = canvas(w, h); white(c).drawImage(bmp, x, y, w, h, 0, 0, c.width, c.height);
    } else {
      c = warp(bmp, quad);
    }
    const rot = ((page.rot || 0) % 360 + 360) % 360;
    if (rot) {
      const side = rot % 180 !== 0, r = canvas(side ? c.height : c.width, side ? c.width : c.height), g = white(r);
      g.translate(r.width / 2, r.height / 2); g.rotate(rot * Math.PI / 180); g.drawImage(c, -c.width / 2, -c.height / 2);
      c = r;
    }
    if (trim && (page.kind === 'photo' || page.kind === 'scan')) c = trimWhite(c); // keep PDF / note layouts intact
    remember(procCache, key, c, q === 'small' ? 120 : 3);
    return c;
  }

  function warp(bmp, quad) {
    const bw = bmp.width, bh = bmp.height;
    const P = quad.map(([x, y]) => [x * bw, y * bh]);
    const W = Math.round(Math.max(dist(P[0], P[1]), dist(P[3], P[2]))), H = Math.round(Math.max(dist(P[0], P[3]), dist(P[1], P[2])));
    const src = canvas(bw, bh); white(src).drawImage(bmp, 0, 0);
    const sd = ctx2d(src).getImageData(0, 0, bw, bh).data;
    const out = canvas(W, H), og = ctx2d(out), img = og.createImageData(W, H), d = img.data;
    const h = homography([[0, 0], [W, 0], [W, H], [0, H]], P);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const z = h[6] * x + h[7] * y + 1, sx = (h[0] * x + h[1] * y + h[2]) / z, sy = (h[3] * x + h[4] * y + h[5]) / z;
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, o = (y * W + x) * 4;
      if (x0 < 0 || y0 < 0 || x0 >= bw - 1 || y0 >= bh - 1) { d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = 255; continue; }
      const i00 = (y0 * bw + x0) * 4, i10 = i00 + 4, i01 = i00 + bw * 4, i11 = i01 + 4;
      for (let k = 0; k < 3; k++) {
        d[o + k] = (sd[i00 + k] * (1 - fx) + sd[i10 + k] * fx) * (1 - fy) + (sd[i01 + k] * (1 - fx) + sd[i11 + k] * fx) * fy;
      }
      d[o + 3] = 255;
    }
    og.putImageData(img, 0, 0);
    return out;
  }

  // Removes white borders (keeps a small breathing space).
  function trimWhite(c) {
    const k = Math.min(1, 400 / Math.max(c.width, c.height));
    const s = canvas(c.width * k, c.height * k); white(s).drawImage(c, 0, 0, s.width, s.height);
    const d = ctx2d(s).getImageData(0, 0, s.width, s.height).data;
    let x0 = s.width, y0 = s.height, x1 = -1, y1 = -1;
    for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) {
      const i = (y * s.width + x) * 4;
      if (d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114 < 225) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return c;
    const pad = Math.round(Math.max(s.width, s.height) * 0.015);
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(s.width - 1, x1 + pad); y1 = Math.min(s.height - 1, y1 + pad);
    if ((x1 - x0) * (y1 - y0) > s.width * s.height * 0.97) return c;
    const out = canvas((x1 - x0 + 1) / k, (y1 - y0 + 1) / k);
    white(out).drawImage(c, x0 / k, y0 / k, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  /* ---------------- document edge detection (for scans / photos of paper) ---------------- */
  async function detectQuad(page) {
    const bmp = await bitmap(page, 'small');
    const k = Math.min(1, 360 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const c = canvas(w, h), g = white(c); g.filter = 'blur(2px)'; g.drawImage(bmp, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, gray = new Uint8Array(w * h), hist = new Array(256).fill(0);
    for (let i = 0; i < w * h; i++) { const v = (d[i * 4] * .299 + d[i * 4 + 1] * .587 + d[i * 4 + 2] * .114) | 0; gray[i] = v; hist[v]++; }
    // Otsu threshold
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, t = 128;
    for (let i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue; const wF = w * h - wB; if (!wF) break;
      sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
      if (v > best) { best = v; t = i; }
    }
    // largest bright component
    const lab = new Int32Array(w * h), stack = new Int32Array(w * h);
    let bestLab = 0, bestN = 0, cur = 0;
    for (let i = 0; i < w * h; i++) {
      if (lab[i] || gray[i] <= t) continue;
      cur++; let sp = 0, n = 0; stack[sp++] = i; lab[i] = cur;
      while (sp) {
        const p = stack[--sp]; n++;
        const x = p % w, y = (p / w) | 0;
        const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
        for (const q of nb) if (q >= 0 && !lab[q] && gray[q] > t) { lab[q] = cur; stack[sp++] = q; }
      }
      if (n > bestN) { bestN = n; bestLab = cur; }
    }
    const frac = bestN / (w * h);
    if (frac < 0.12 || frac > 0.95) return null;
    let tl = [0, 0, Infinity], tr = [0, 0, -Infinity], br = [0, 0, -Infinity], bl = [0, 0, Infinity];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (lab[y * w + x] !== bestLab) continue;
      const s = x + y, df = x - y;
      if (s < tl[2]) tl = [x, y, s];
      if (s > br[2]) br = [x, y, s];
      if (df > tr[2]) tr = [x, y, df];
      if (df < bl[2]) bl = [x, y, df];
    }
    const q = [tl, tr, br, bl].map(([x, y]) => [clamp(x / (w - 1), 0, 1), clamp(y / (h - 1), 0, 1)]);
    // reject degenerate shapes
    const area = Math.abs((q[0][0] * q[1][1] - q[1][0] * q[0][1]) + (q[1][0] * q[2][1] - q[2][0] * q[1][1]) + (q[2][0] * q[3][1] - q[3][0] * q[2][1]) + (q[3][0] * q[0][1] - q[0][0] * q[3][1])) / 2;
    if (area < 0.1) return null;
    return q;
  }

  /* ---------------- thermal rendering ---------------- */
  function grayOf(c) {
    const d = ctx2d(c).getImageData(0, 0, c.width, c.height).data, n = c.width * c.height, g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = d[i * 4] * .299 + d[i * 4 + 1] * .587 + d[i * 4 + 2] * .114;
    return g;
  }
  function classify(g) {
    let mid = 0;
    const step = Math.max(1, Math.floor(g.length / 40000));
    let n = 0;
    for (let i = 0; i < g.length; i += step) { n++; if (g[i] > 60 && g[i] < 200) mid++; }
    return mid / n;
  }
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  // g: grey values (modified), returns bits (1 = black dot)
  function thermal(g, w, h, filter, o) {
    const n = w * h, bits = new Uint8Array(n);
    const br = (o.bright || 0) * 1.3 - (o.dark || 0) * 1.2, ct = 1 + (o.contrast || 0) / 100;
    for (let i = 0; i < n; i++) { let v = (g[i] - 128) * ct + 128 + br; if (o.invert) v = 255 - v; g[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
    let mode = filter;
    if (mode === 'auto') {
      const mid = classify(g);
      mode = o.kind === 'pdf' || o.kind === 'text' ? (mid < 0.06 ? 'line' : 'mixed') : mid < 0.28 ? 'doc' : 'photo';
    }
    if (mode === 'line') { const t = 150 + (o.dark || 0); for (let i = 0; i < n; i++) bits[i] = g[i] < t ? 1 : 0; return bits; }
    if (mode === 'halftone') {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bits[y * w + x] = g[y * w + x] < (BAYER[(y & 3) * 4 + (x & 3)] + .5) * 16 ? 1 : 0;
      return bits;
    }
    if (mode === 'doc') {
      // Bradley adaptive threshold: clean text on unevenly lit photos of documents
      const I = new Float64Array((w + 1) * (h + 1));
      for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
      const s = Math.max(8, Math.round(Math.max(w, h) / 14)) >> 1, T = 0.14 - (o.dark || 0) / 500;
      for (let y = 0; y < h; y++) {
        const ya = Math.max(0, y - s), yb = Math.min(h, y + s + 1);
        for (let x = 0; x < w; x++) {
          const xa = Math.max(0, x - s), xb = Math.min(w, x + s + 1);
          const cnt = (xb - xa) * (yb - ya), sum = I[yb * (w + 1) + xb] - I[ya * (w + 1) + xb] - I[yb * (w + 1) + xa] + I[ya * (w + 1) + xa];
          const v = g[y * w + x];
          bits[y * w + x] = (v * cnt < sum * (1 - T) || v < 70) ? 1 : 0;
        }
      }
      return bits;
    }
    // error diffusion: 'photo' = Floyd–Steinberg (soft), 'mixed' = Atkinson (crisp text + images)
    const atk = mode === 'mixed';
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, old = g[i], nw = old < 128 ? 0 : 255, e = old - nw;
      bits[i] = nw ? 0 : 1;
      if (atk) {
        const f = e / 8;
        if (x + 1 < w) g[i + 1] += f; if (x + 2 < w) g[i + 2] += f;
        if (y + 1 < h) { if (x > 0) g[i + w - 1] += f; g[i + w] += f; if (x + 1 < w) g[i + w + 1] += f; }
        if (y + 2 < h) g[i + 2 * w] += f;
      } else {
        if (x + 1 < w) g[i + 1] += e * 7 / 16;
        if (y + 1 < h) { if (x > 0) g[i + w - 1] += e * 3 / 16; g[i + w] += e * 5 / 16; if (x + 1 < w) g[i + w + 1] += e / 16; }
      }
    }
    return bits;
  }

  /* ---------------- sheets ---------------- */
  // Decides how the selected pages are laid out on sheets. Returns [{ slots:[{id, tile}], orient:'p'|'l' }]
  function buildSheets(doc) {
    const o = doc.opt, paper = PAPERS[o.paper] || PAPERS.a4;
    const pages = selectPages(doc);
    const orientOf = p => o.orient === 'portrait' ? 'p' : o.orient === 'landscape' ? 'l' : (pageAspect(p) > 1.05 ? 'l' : 'p');
    const out = [];
    if (paper.roll) { for (const p of pages) out.push({ slots: [{ id: p.id }], orient: 'p' }); return out; }
    const L = o.layout || '1';
    if (L === '2' || L === '4') {
      const n = +L;
      for (let i = 0; i < pages.length; i += n) {
        const group = pages.slice(i, i + n);
        const land = group.every(p => pageAspect(p) > 1.05);
        let orient = n === 2 ? (land ? 'p' : 'l') : (land ? 'l' : 'p');
        if (o.orient === 'portrait') orient = n === 2 ? 'l' : 'p';
        if (o.orient === 'landscape') orient = n === 2 ? 'p' : 'l';
        out.push({ slots: group.map(p => ({ id: p.id })), orient, n });
      }
      return out;
    }
    if (L === 'p2' || L === 'p3') {
      const k = L === 'p2' ? 2 : 3;
      for (const p of pages) { const orient = orientOf(p); for (let r = 0; r < k; r++) for (let c = 0; c < k; c++) out.push({ slots: [{ id: p.id, tile: { r, c, k } }], orient }); }
      return out;
    }
    for (const p of pages) out.push({ slots: [{ id: p.id }], orient: orientOf(p) });
    return out;
  }

  // "1-3, 5" -> pages subset (1-based). Empty = all.
  function selectPages(doc) {
    const r = (doc.opt.range || '').trim();
    if (!r) return doc.pages;
    const keep = new Set();
    for (const part of r.split(/[,;\s]+/)) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/); if (!m) continue;
      const a = +m[1], b = m[2] ? +m[2] : a;
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) keep.add(i);
    }
    const sel = doc.pages.filter((_, i) => keep.has(i + 1));
    return sel.length ? sel : doc.pages;
  }

  function slotRects(LW, LH, m, n, orient) {
    const g = Math.round(m * 0.8) || 8;
    const aw = LW - 2 * m, ah = LH - 2 * m;
    if (n === 2) {
      if (orient === 'l') { const w = (aw - g) / 2; return [[m, m, w, ah], [m + w + g, m, w, ah]]; }
      const h = (ah - g) / 2; return [[m, m, aw, h], [m, m + h + g, aw, h]];
    }
    if (n === 4) { const w = (aw - g) / 2, h = (ah - g) / 2; return [[m, m, w, h], [m + w + g, m, w, h], [m, m + h + g, w, h], [m + w + g, m + h + g, w, h]]; }
    return [[m, m, aw, ah]];
  }

  /**
   * Composes one sheet.
   *  scale: 1 = printer resolution; smaller for previews.
   *  thermal: true -> { bits, w, h } (what the printer receives); false -> { canvas, w, h } (colour original).
   */
  async function composeSheet(doc, spec, sheetIndex, sheetCount, scale, thermal, S, upright) {
    const o = doc.opt, paper = PAPERS[o.paper] || PAPERS.a4, dp = S.dpmm * scale;
    const q = scale < 0.6 ? 'small' : 'full';
    const byId = id => doc.pages.find(p => p.id === id);
    const m = Math.round((paper.roll ? Math.min(o.margin, 3) : o.margin) * dp);

    let PW, PH, LW, LH, rects;
    if (paper.roll) {
      PW = Math.round(paper.w * dp);
      const pg = byId(spec.slots[0].id), c = await processed(pg, q, o.trim);
      const aw = PW - 2 * m, ah = Math.round(aw * c.height / c.width);
      PH = ah + 2 * m; LW = PW; LH = PH; rects = [[m, m, aw, ah]];
    } else {
      PW = Math.round(paper.w * dp); PH = Math.round(paper.h * dp);
      const land = spec.orient === 'l';
      LW = land ? PH : PW; LH = land ? PW : PH;
      const footerSpace = o.footer !== 'none' && !spec.slots[0].tile ? Math.round(5 * dp) : 0;
      rects = slotRects(LW, LH - footerSpace, m, spec.n || 1, spec.orient);
    }

    const logical = thermal ? new Uint8Array(LW * LH) : null;
    const colour = thermal ? null : canvas(LW, LH);
    if (colour) white(colour);

    for (let si = 0; si < spec.slots.length; si++) {
      const slot = spec.slots[si], pg = byId(slot.id); if (!pg) continue;
      const [sx, sy, sw0, sh0] = rects[si], sw = Math.round(sw0), sh = Math.round(sh0);
      const img = await processed(pg, q, o.trim);
      const sc = canvas(sw, sh), g = white(sc);
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      let dw, dh, dx, dy;
      if (slot.tile) {
        const { r, c, k } = slot.tile;
        const f = Math.min(sw * k / img.width, sh * k / img.height);
        dw = img.width * f; dh = img.height * f;
        dx = (sw * k - dw) / 2 - c * sw; dy = (sh * k - dh) / 2 - r * sh;
      } else {
        let f;
        if (o.fit === 'cover') f = Math.max(sw / img.width, sh / img.height);
        else if (o.fit === 'actual' && pg.mm && !o.trim) f = (((pg.rot || 0) % 180 ? pg.mm.h : pg.mm.w) * dp) / img.width; // 1:1 size of the original document
        else f = Math.min(sw / img.width, sh / img.height);
        dw = img.width * f; dh = img.height * f; dx = (sw - dw) / 2; dy = (sh - dh) / 2;
      }
      g.drawImage(img, dx, dy, dw, dh);
      if (thermal) {
        const bits = thermal_(sc, pg, o);
        for (let y = 0; y < sh && sy + y < LH; y++) logical.set(bits.subarray(y * sw, y * sw + Math.min(sw, LW - sx)), (sy + y) * LW + sx);
      } else {
        ctx2d(colour).drawImage(sc, sx, sy);
      }
      if (scale < 0.6) await tick();
    }

    // footer: page numbers / date, in reading orientation
    if (!paper.roll && o.footer !== 'none' && !spec.slots[0].tile) {
      const txt = `${sheetIndex + 1} / ${sheetCount}` + (o.footer === 'numdate' ? `   ·   ${new Date().toLocaleDateString('fr-FR')}` : '');
      const fs = Math.max(6, Math.round(3 * dp)), fc = canvas(LW, fs * 1.6), fg = white(fc);
      fg.fillStyle = '#000'; fg.font = `500 ${fs}px Inter, system-ui, sans-serif`; fg.textAlign = 'center'; fg.textBaseline = 'middle';
      fg.fillText(txt, LW / 2, fc.height / 2);
      const fy = LH - Math.max(m, Math.round(4 * dp)) - fc.height / 2;
      if (thermal) {
        const gg = grayOf(fc);
        for (let y = 0; y < fc.height; y++) for (let x = 0; x < LW; x++) if (gg[y * LW + x] < 140) { const yy = Math.round(fy + y); if (yy >= 0 && yy < LH) logical[yy * LW + x] = 1; }
      } else ctx2d(colour).drawImage(fc, 0, fy);
    }

    if (LW === PW) return thermal ? { bits: logical, w: PW, h: PH } : { canvas: colour, w: PW, h: PH };
    if (upright) return thermal ? { bits: logical, w: LW, h: LH } : { canvas: colour, w: LW, h: LH };
    // landscape: rotate 90° so it fits the portrait sheet
    if (thermal) {
      const out = new Uint8Array(PW * PH);
      for (let ly = 0; ly < LH; ly++) for (let lx = 0; lx < LW; lx++) if (logical[ly * LW + lx]) out[lx * PW + (PW - 1 - ly)] = 1;
      return { bits: out, w: PW, h: PH };
    }
    const r = canvas(PW, PH), rg = white(r);
    rg.translate(PW, 0); rg.rotate(Math.PI / 2); rg.drawImage(colour, 0, 0);
    return { canvas: r, w: PW, h: PH };
  }

  function thermal_(c, pg, o) {
    return thermal(grayOf(c), c.width, c.height, pg.filter && pg.filter !== 'inherit' ? pg.filter : o.filter,
      { bright: pg.bright, contrast: pg.contrast, invert: pg.invert, dark: o.dark, kind: pg.kind });
  }

  // Small thermal preview of a single page (filter strip in the editor).
  async function pagePreview(page, filter, maxW, opt) {
    const img = await processed(page, 'small', false);
    const k = Math.min(1, maxW / img.width), c = canvas(img.width * k, img.height * k);
    white(c).drawImage(img, 0, 0, c.width, c.height);
    const bits = thermal(grayOf(c), c.width, c.height, filter, { bright: page.bright, contrast: page.contrast, invert: page.invert, dark: opt?.dark || 0, kind: page.kind });
    return bitsToCanvas(bits, c.width, c.height);
  }

  function bitsToCanvas(bits, w, h, into) {
    const c = into || canvas(w, h);
    if (into) { c.width = w; c.height = h; }
    const g = c.getContext('2d'), img = g.createImageData(w, h), d = img.data;
    for (let i = 0; i < w * h; i++) {
      const k = i * 4;
      if (bits[i]) { d[k] = 28; d[k + 1] = 28; d[k + 2] = 34; } else { d[k] = 253; d[k + 1] = 253; d[k + 2] = 250; }
      d[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  function forget(page) { for (const k of [...procCache.keys()]) if (k.startsWith(page.id + ':')) procCache.delete(k); }

  Object.assign(LP, {
    PAPERS, FULL, canvas, white, ctx2d, bitmap, processed, detectQuad, pageAspect, thermal,
    buildSheets, selectPages, composeSheet, pagePreview, bitsToCanvas, forget, grayOf,
  });
})();
