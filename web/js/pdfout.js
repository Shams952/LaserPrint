/* LaserPrint — minimal PDF writer: one image per page.
   Modes: 'bw' 1-bit thermal rendering (Flate, tiny), 'light' grey JPEG 110 dpi, 'color' JPEG 160 dpi. */
(function () {
  const LP = window.LP = window.LP || {};
  const enc = new TextEncoder();

  async function deflate(bytes) {
    const cs = new CompressionStream('deflate');
    const out = new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
    return new Uint8Array(await out);
  }
  const jpeg = (c, q) => new Promise(r => c.toBlob(b => b.arrayBuffer().then(a => r(new Uint8Array(a))), 'image/jpeg', q));

  function packBits(bits, w, h) {
    const bpr = Math.ceil(w / 8), out = new Uint8Array(bpr * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bits[y * w + x]) out[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
    return out;
  }

  /**
   * doc: LaserPrint document; mode: 'bw' | 'light' | 'color'; onProgress(i, n)
   * returns Blob (application/pdf)
   */
  async function exportPdf(doc, mode, S, onProgress) {
    const paper = LP.PAPERS[doc.opt.paper] || LP.PAPERS.a4;
    const specs = LP.buildSheets(doc);
    const parts = [], offsets = [];
    let size = 0;
    const push = b => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); size += u.length; };
    const obj = (n, body) => { offsets[n] = size; push(`${n} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };

    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const N = specs.length, kids = [];
    // object numbers: 1 catalog, 2 pages, then 3 per page (page, content, image)
    for (let i = 0; i < N; i++) {
      onProgress && onProgress(i, N);
      const scale = mode === 'bw' ? 1 : mode === 'light' ? 110 / 203 : 160 / 203;
      const r = await LP.composeSheet(doc, specs[i], i, N, scale, mode === 'bw', S);
      const pw = paper.roll ? paper.w / 25.4 * 72 : paper.pt[0];
      const ph = paper.roll ? pw * r.h / r.w : paper.pt[1];
      let img;
      if (mode === 'bw') {
        const data = await deflate(packBits(r.bits, r.w, r.h));
        img = [`<< /Type /XObject /Subtype /Image /Width ${r.w} /Height ${r.h} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0] /Filter /FlateDecode /Length ${data.length} >>\nstream\n`, data, '\nendstream'];
      } else {
        let c = r.canvas;
        if (mode === 'light') { // greyscale saves a lot
          const g = LP.canvas(c.width, c.height), gx = g.getContext('2d');
          gx.filter = 'grayscale(1)'; gx.drawImage(c, 0, 0); c = g;
        }
        const data = await jpeg(c, mode === 'light' ? 0.5 : 0.78);
        img = [`<< /Type /XObject /Subtype /Image /Width ${r.w} /Height ${r.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n`, data, '\nendstream'];
      }
      const pn = 3 + i * 3, cn = pn + 1, inum = pn + 2;
      const content = `q ${pw.toFixed(2)} 0 0 ${ph.toFixed(2)} 0 0 cm /Im0 Do Q`;
      obj(pn, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 ${inum} 0 R >> >> /Contents ${cn} 0 R >>`);
      obj(cn, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
      obj(inum, img);
      kids.push(`${pn} 0 R`);
      await new Promise(r2 => setTimeout(r2, 0));
    }
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${N} >>`);
    const xref = size, total = 3 + N * 3;
    let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let n = 1; n < total; n++) x += String(offsets[n] || 0).padStart(10, '0') + ' 00000 n \n';
    push(x);
    push(`trailer\n<< /Size ${total} /Root 1 0 R /Info << /Producer (LaserPrint by Shams) >> >>\nstartxref\n${xref}\n%%EOF\n`);
    onProgress && onProgress(N, N);
    return new Blob(parts, { type: 'application/pdf' });
  }

  LP.exportPdf = exportPdf;
})();
