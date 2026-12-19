/* LaserPrint — page organizer, page editor (crop, perspective, filters), note, QR code and zoom screens. */
(function () {
  const LP = window.LP, U = LP.ui, $ = U.$, ic = U.ic, esc = U.esc;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* =================== organizer =================== */
  let selecting = false;
  const sel = new Set();
  const thumbs = new Map();
  const FNAME = { inherit: '', auto: 'Auto', doc: 'Doc', photo: 'Photo', mixed: 'Mixte', line: 'Dessin', halftone: 'Trame' };

  function openOrganizer() { selecting = false; sel.clear(); U.push('organizer'); refreshOrganizer(); }
  function refreshOrganizer() {
    if (!U.stack.includes('organizer')) return;
    const doc = U.doc, g = $('ogrid');
    for (const id of [...sel]) if (!doc.pages.some(p => p.id === id)) sel.delete(id);
    g.classList.toggle('selecting', selecting);
    g.innerHTML = doc.pages.map((p, i) => `<div class="og${sel.has(p.id) ? ' sel' : ''}" data-id="${p.id}">
        <div class="pbox"><img alt="Page ${i + 1}">${FNAME[p.filter] ? `<span class="badge">${FNAME[p.filter]}</span>` : ''}<span class="tick"></span></div>
        <span class="num">${i + 1}</span></div>`).join('')
      + `<button type="button" class="og addtile" id="oAdd"><div class="pbox">${ic('plus')}Ajouter</div><span class="num">&nbsp;</span></button>`;
    $('oTitle').textContent = selecting ? (sel.size ? `${sel.size} sélectionnée${sel.size > 1 ? 's' : ''}` : 'Sélectionner des pages') : 'Organiser les pages';
    $('oSub').textContent = `${doc.pages.length} page${doc.pages.length > 1 ? 's' : ''}`;
    $('oSelect').textContent = selecting ? 'Terminé' : 'Sélectionner';
    $('selbar').hidden = !selecting;
    $('oHint').hidden = selecting;
    $('selbar').querySelectorAll('[data-sel]').forEach(b => { if (b.dataset.sel !== 'all') b.disabled = !sel.size; });
    doc.pages.forEach(async p => {
      const key = p.id + ':' + p.v;
      let url = thumbs.get(key);
      if (!url) { const c = await LP.processed(p, 'small', false); url = c.toDataURL('image/jpeg', 0.7); thumbs.set(key, url); }
      const img = g.querySelector(`[data-id="${p.id}"] img`); if (img) img.src = url;
    });
  }
  $('oSelect').addEventListener('click', () => { selecting = !selecting; if (!selecting) sel.clear(); refreshOrganizer(); });
  $('selbar').addEventListener('click', e => {
    const a = e.target.closest('[data-sel]')?.dataset.sel, doc = U.doc; if (!a) return;
    if (a === 'all') { if (sel.size === doc.pages.length) sel.clear(); else doc.pages.forEach(p => sel.add(p.id)); }
    if (a === 'rotate') doc.pages.filter(p => sel.has(p.id)).forEach(p => { p.rot = ((p.rot || 0) + 90) % 360; U.touched(p); });
    if (a === 'dup') {
      const out = [];
      for (const p of doc.pages) { out.push(p); if (sel.has(p.id)) out.push({ ...p, id: Math.random().toString(36).slice(2), v: 1 }); }
      doc.pages = out; U.toast('Pages dupliquées');
    }
    if (a === 'del') { const ids = [...sel]; sel.clear(); selecting = false; U.deletePages(ids); return; }
    U.saveDoc(); U.refreshViewer(true); refreshOrganizer();
  });

  // tap = edit (or select), long press = select + drag to reorder
  (function dragging() {
    const g = $('ogrid');
    let st = null;
    g.addEventListener('pointerdown', e => {
      const it = e.target.closest('.og[data-id]'); if (!it || e.button > 0) return;
      st = { it, id: it.dataset.id, x: e.clientX, y: e.clientY, long: false, drag: false, pid: e.pointerId };
      st.timer = setTimeout(() => {
        if (!st) return;
        st.long = true;
        if (!selecting) { selecting = true; }
        sel.add(st.id);
        LP.platform.vibrate(15);
        refreshOrganizer();
        st.it = g.querySelector(`[data-id="${st.id}"]`);
      }, 380);
    });
    g.addEventListener('touchmove', e => { if (st?.long) e.preventDefault(); }, { passive: false });
    window.addEventListener('pointermove', e => {
      if (!st || e.pointerId !== st.pid) return;
      const d = Math.hypot(e.clientX - st.x, e.clientY - st.y);
      if (!st.long) { if (d > 8) { clearTimeout(st.timer); st = null; } return; }
      if (!st.drag && d > 6) {
        st.drag = true;
        st.ghost = document.createElement('div'); st.ghost.className = 'ghost';
        st.ghost.innerHTML = `<img src="${st.it.querySelector('img').src}" alt="">`;
        document.body.appendChild(st.ghost);
        st.it.classList.add('drag');
      }
      if (st.drag) {
        st.ghost.style.left = e.clientX + 'px'; st.ghost.style.top = e.clientY + 'px';
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.og[data-id]');
        if (over && over !== st.it) {
          const r = over.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
          over.parentNode.insertBefore(st.it, after ? over.nextSibling : over);
        }
        const gr = g.getBoundingClientRect();
        st.scroll = e.clientY < gr.top + 60 ? -8 : e.clientY > gr.bottom - 60 ? 8 : 0;
        if (st.scroll && !st.raf) { const loop = () => { if (!st?.scroll) { if (st) st.raf = 0; return; } g.scrollTop += st.scroll; st.raf = requestAnimationFrame(loop); }; st.raf = requestAnimationFrame(loop); }
      }
    });
    const end = e => {
      if (!st || (e && e.pointerId !== st.pid)) return;
      clearTimeout(st.timer);
      const s = st; st = null;
      if (s.drag) {
        s.ghost.remove(); s.it.classList.remove('drag');
        const order = [...g.querySelectorAll('.og[data-id]')].map(x => x.dataset.id), doc = U.doc;
        doc.pages.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        U.saveDoc(); U.refreshViewer(true); refreshOrganizer();
        return;
      }
      if (s.long || e?.type === 'pointercancel') return;
      if (selecting) { sel.has(s.id) ? sel.delete(s.id) : sel.add(s.id); refreshOrganizer(); }
      else { const p = U.doc.pages.find(x => x.id === s.id); if (p) openEditor(p, 'crop'); }
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    g.addEventListener('click', e => { if (e.target.closest('#oAdd')) U.addMenu(); });
    g.addEventListener('contextmenu', e => e.preventDefault());
  })();

  /* =================== page editor =================== */
  let E = null, ev = 0;
  const toDisp = ([x, y], r) => r === 90 ? [1 - y, x] : r === 180 ? [1 - x, 1 - y] : r === 270 ? [y, 1 - x] : [x, y];
  const toSrc = ([X, Y], r) => r === 90 ? [Y, 1 - X] : r === 180 ? [1 - X, 1 - Y] : r === 270 ? [1 - Y, X] : [X, Y];
  const FILTER_LIST = [['inherit', 'Par défaut'], ['auto', 'Auto'], ['doc', 'Document'], ['photo', 'Photo'], ['mixed', 'Mixte'], ['line', 'Dessin'], ['halftone', 'Trame']];

  function openEditor(page, tab = 'crop', fromScan = false) {
    E = { page, tab, fromScan, edit: { rot: page.rot || 0, quad: page.quad ? page.quad.map(p => [...p]) : null, filter: page.filter || 'inherit', bright: page.bright || 0, contrast: page.contrast || 0, invert: !!page.invert } };
    $('eSub').textContent = fromScan ? 'Ajustez les coins du document' : `Page ${U.doc.pages.indexOf(page) + 1} sur ${U.doc.pages.length}`;
    U.push('editor');
    setTab(tab);
  }
  const tmp = () => ({ ...E.page, ...E.edit, id: E.page.id + '~e', v: ++ev });
  const effFilter = () => E.edit.filter === 'inherit' ? U.doc.opt.filter : E.edit.filter;

  function setTab(t) {
    E.tab = t;
    $('eTabs').querySelectorAll('[data-etab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.etab === t));
    tools(); draw();
  }
  $('eTabs').addEventListener('click', e => { const b = e.target.closest('[data-etab]'); if (b && E) setTab(b.dataset.etab); });

  function tools() {
    const t = E.tab, ed = E.edit;
    if (t === 'crop') {
      $('eTools').innerHTML = `<div class="row2">
          <button type="button" class="ebtn" data-e="auto">${ic('wand')}Auto</button>
          <button type="button" class="ebtn" data-e="full">${ic('page')}Page entière</button>
          <button type="button" class="ebtn" data-e="rotl" aria-label="Pivoter à gauche">${ic('rotl')}</button>
          <button type="button" class="ebtn" data-e="rotr" aria-label="Pivoter à droite">${ic('rotr')}</button></div>
        ${E.fromScan ? `<div class="row2"><button type="button" class="ebtn" data-e="next">${ic('scan')}Valider et scanner la suivante</button></div>` : ''}`;
    } else if (t === 'filter') {
      $('eTools').innerHTML = `<div class="fstrip">${FILTER_LIST.map(([v, l]) => `<button type="button" class="fopt" data-f="${v}" aria-pressed="${ed.filter === v}"><canvas width="68" height="88"></canvas>${l}</button>`).join('')}</div>`;
      strip();
    } else {
      $('eTools').innerHTML = `
        <label class="slider"><span>Luminosité<output>${ed.bright}</output></span><input type="range" min="-100" max="100" step="5" value="${ed.bright}" data-a="bright"></label>
        <label class="slider"><span>Contraste<output>${ed.contrast}</output></span><input type="range" min="-100" max="100" step="5" value="${ed.contrast}" data-a="contrast"></label>
        <div class="row2"><button type="button" class="ebtn" data-e="invert" aria-pressed="${ed.invert}">${ic('invert')}Négatif</button><button type="button" class="ebtn" data-e="reset">Réinitialiser</button></div>`;
      $('eTools').querySelectorAll('input[type=range]').forEach(U.fillRange);
    }
  }

  async function strip() {
    const t = tmp();
    for (const b of $('eTools').querySelectorAll('[data-f]')) {
      if (!E || E.tab !== 'filter') return;
      const f = b.dataset.f === 'inherit' ? U.doc.opt.filter : b.dataset.f;
      const c = await LP.pagePreview(t, f, 136, U.doc.opt);
      const cv = b.querySelector('canvas'); cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0);
      await sleep(0);
    }
  }

  $('eTools').addEventListener('click', async e => {
    if (!E) return;
    const a = e.target.closest('[data-e]')?.dataset.e, f = e.target.closest('[data-f]');
    if (f) { E.edit.filter = f.dataset.f; $('eTools').querySelectorAll('[data-f]').forEach(x => x.setAttribute('aria-pressed', x === f)); draw(); return; }
    if (a === 'auto') { const q = await LP.detectQuad(E.page); if (q) { E.edit.quad = q; U.toast('Bords du document détectés'); } else U.toast('Aucun document détecté, ajustez les coins à la main'); draw(); }
    if (a === 'full') { E.edit.quad = null; draw(); }
    if (a === 'rotl') { E.edit.rot = (E.edit.rot + 270) % 360; draw(); }
    if (a === 'rotr') { E.edit.rot = (E.edit.rot + 90) % 360; draw(); }
    if (a === 'invert') { E.edit.invert = !E.edit.invert; e.target.closest('[data-e]').setAttribute('aria-pressed', E.edit.invert); draw(); }
    if (a === 'reset') { Object.assign(E.edit, { bright: 0, contrast: 0, invert: false }); tools(); draw(); }
    if (a === 'next') { done(); setTimeout(() => $('fScan').click(), 350); }
  });
  let adjT;
  $('eTools').addEventListener('input', e => {
    const k = e.target.dataset.a; if (!k || !E) return;
    E.edit[k] = +e.target.value; U.fillRange(e.target); e.target.closest('.slider').querySelector('output').textContent = e.target.value;
    clearTimeout(adjT); adjT = setTimeout(draw, 120);
  });

  let drawN = 0;
  async function draw() {
    if (!E) return;
    const n = ++drawN, stage = $('eStage'), cv = $('eCanvas');
    const box = stage.getBoundingClientRect(), maxW = box.width - 48, maxH = box.height - 32;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (E.tab === 'crop') {
      const bmp = await LP.bitmap(E.page, 'small'); if (n !== drawN) return;
      const r = E.edit.rot, side = r % 180 !== 0;
      const iw = side ? bmp.height : bmp.width, ih = side ? bmp.width : bmp.height;
      const k = Math.min(maxW / iw, maxH / ih);
      cv.style.width = Math.round(iw * k) + 'px'; cv.style.height = Math.round(ih * k) + 'px';
      cv.width = Math.round(iw * k * dpr); cv.height = Math.round(ih * k * dpr);
      const g = cv.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
      g.translate(cv.width / 2, cv.height / 2); g.rotate(r * Math.PI / 180);
      const dw = side ? cv.height : cv.width, dh = side ? cv.width : cv.height;
      g.drawImage(bmp, -dw / 2, -dh / 2, dw, dh); g.setTransform(1, 0, 0, 1, 0, 0);
      overlay();
    } else {
      $('eOverlay').innerHTML = '';
      const c = await LP.pagePreview(tmp(), effFilter(), Math.round(Math.min(maxW * dpr, 1100)), U.doc.opt); if (n !== drawN) return;
      const k = Math.min(maxW / c.width, maxH / c.height);
      cv.style.width = Math.round(c.width * k) + 'px'; cv.style.height = Math.round(c.height * k) + 'px';
      cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0);
    }
  }

  function overlay() {
    const cv = $('eCanvas'), W = cv.width, H = cv.height, o = $('eOverlay');
    o.setAttribute('viewBox', `0 0 ${W} ${H}`); o.setAttribute('preserveAspectRatio', 'none');
    const k = W / (parseFloat(cv.style.width) || W);
    const q = (E.edit.quad || LP.FULL).map(p => toDisp(p, E.edit.rot)).map(([x, y]) => [x * W, y * H]);
    const pts = q.map(p => p.join(',')).join(' ');
    o.innerHTML = `<path class="shade" fill-rule="evenodd" d="M0 0H${W}V${H}H0Z M${q.map(p => p.join(' ')).join(' L')} Z"/>
      <polygon class="edge" points="${pts}" style="stroke-width:${2 * k}"/>
      ${q.map((p, i) => `<circle class="h" cx="${p[0]}" cy="${p[1]}" r="${11 * k}" style="stroke-width:${3 * k}"/><circle class="hit" data-i="${i}" cx="${p[0]}" cy="${p[1]}" r="${30 * k}"/>`).join('')}`;
  }
  (function handles() {
    const o = $('eOverlay');
    let drag = null;
    o.addEventListener('pointerdown', e => {
      const h = e.target.closest('[data-i]'); if (!h || !E) return;
      drag = { i: +h.dataset.i, id: e.pointerId }; o.setPointerCapture(e.pointerId); e.preventDefault();
    });
    o.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      const r = o.getBoundingClientRect();
      const X = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      if (!E.edit.quad) E.edit.quad = LP.FULL.map(p => [...p]);
      E.edit.quad[drag.i] = toSrc([X, Y], E.edit.rot);
      overlay();
    });
    const up = () => { drag = null; };
    o.addEventListener('pointerup', up); o.addEventListener('pointercancel', up);
  })();

  function done() {
    if (!E) return;
    const p = E.page;
    Object.assign(p, E.edit);
    if (p.quad && p.quad.every((q, i) => Math.abs(q[0] - LP.FULL[i][0]) < 1e-3 && Math.abs(q[1] - LP.FULL[i][1]) < 1e-3)) p.quad = null;
    U.touched(p); U.saveDoc(); E = null;
    U.pop(); U.refreshViewer(false); refreshOrganizer();
  }
  $('eDone').addEventListener('click', done);
  $('eCancel').addEventListener('click', () => { E = null; U.pop(); });
  window.addEventListener('resize', () => { if (E) draw(); });

  /* =================== note =================== */
  const NOTE = { font: 'sans', size: 12, align: 'left' };
  const FONTS = { sans: 'system-ui, "Roboto", sans-serif', serif: 'Georgia, "Noto Serif", serif', mono: 'ui-monospace, "Roboto Mono", monospace' };
  function segState(id, v) { $(id).querySelectorAll('[data-v]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === String(v))); }
  function openNote(prefill = '') {
    $('nTitle').value = ''; $('nBody').value = prefill;
    segState('nFont', NOTE.font); segState('nSize', NOTE.size); segState('nAlign', NOTE.align);
    U.push('note');
    if (!prefill) setTimeout(() => $('nBody').focus(), 350);
  }
  for (const [id, k] of [['nFont', 'font'], ['nSize', 'size'], ['nAlign', 'align']]) {
    $(id).addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; NOTE[k] = k === 'size' ? +b.dataset.v : b.dataset.v; segState(id, NOTE[k]); });
  }

  // content box of the current paper, in px at 203 dpi (8 px per mm)
  function contentBox() {
    const o = U.doc.opt, p = LP.PAPERS[o.paper], m = p.roll ? Math.min(o.margin, 3) : o.margin;
    const wmm = p.w - 2 * m, hmm = p.roll ? null : p.h - 2 * m - (o.footer !== 'none' ? 5 : 0);
    return { W: Math.round(wmm * 8), H: hmm ? Math.round(hmm * 8) : null, wmm, hmm };
  }

  function layoutText(g, text, maxW) {
    const lines = [];
    for (const para of text.split('\n')) {
      if (!para.trim()) { lines.push({ t: '', end: true }); continue; }
      let cur = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const test = cur ? cur + ' ' + word : word;
        if (g.measureText(test).width <= maxW || !cur) {
          if (!cur && g.measureText(word).width > maxW) { // very long word
            let part = '';
            for (const ch of word) { if (g.measureText(part + ch).width > maxW && part) { lines.push({ t: part }); part = ch; } else part += ch; }
            cur = part;
          } else cur = test;
        } else { lines.push({ t: cur }); cur = word; }
      }
      lines.push({ t: cur, end: true });
    }
    return lines;
  }

  async function renderNote(title, body) {
    const { W, H, wmm, hmm } = contentBox();
    const px = Math.round(NOTE.size * 0.3528 * 8), tpx = Math.round(px * 1.7), lh = Math.round(px * 1.45);
    const mg = LP.canvas(8, 8).getContext('2d');
    const items = [];
    if (title.trim()) { mg.font = `700 ${tpx}px ${FONTS[NOTE.font]}`; layoutText(mg, title.trim(), W).forEach(l => items.push({ ...l, font: mg.font, lh: Math.round(tpx * 1.3), title: true })); items.push({ t: '', lh: Math.round(px * 0.8) }); }
    mg.font = `400 ${px}px ${FONTS[NOTE.font]}`;
    layoutText(mg, body, W).forEach(l => items.push({ ...l, font: mg.font, lh }));
    const pagesItems = [];
    if (!H) pagesItems.push(items);
    else { let curP = [], y = 0; for (const it of items) { if (y + it.lh > H && curP.length) { pagesItems.push(curP); curP = []; y = 0; } curP.push(it); y += it.lh; } if (curP.length) pagesItems.push(curP); }
    const out = [];
    for (const its of pagesItems) {
      const h = H || Math.max(lh, its.reduce((n, i) => n + i.lh, 0) + px);
      const c = LP.canvas(W, h), g = LP.white(c);
      g.fillStyle = '#000'; g.textBaseline = 'alphabetic';
      let y = 0;
      for (const it of its) {
        y += it.lh;
        if (!it.t) continue;
        g.font = it.font;
        const base = y - Math.round(it.lh * 0.28);
        const align = it.title && NOTE.align === 'justify' ? 'left' : NOTE.align;
        if (align === 'justify' && !it.end) {
          const words = it.t.split(' '), total = words.reduce((n, w) => n + g.measureText(w).width, 0);
          const gap = words.length > 1 ? (W - total) / (words.length - 1) : 0;
          let x = 0; for (const w of words) { g.fillText(w, x, base); x += g.measureText(w).width + gap; }
        } else {
          const tw = g.measureText(it.t).width;
          g.fillText(it.t, align === 'center' ? (W - tw) / 2 : 0, base);
        }
      }
      const blob = await U.toBlob(c, 'image/png');
      const blobId = await LP.store.putBlob(blob);
      out.push(U.mkPage({ blobId, blob, w: W, h, kind: 'text', mm: { w: wmm, h: hmm || h / 8 } }));
    }
    return out;
  }
  $('nDone').addEventListener('click', async () => {
    const t = $('nTitle').value, b = $('nBody').value;
    if (!t.trim() && !b.trim()) { U.toast('Écrivez quelque chose à imprimer'); return; }
    const pages = await renderNote(t, b);
    await U.addPages(pages, t.trim() || 'Note');
  });

  /* =================== QR code =================== */
  const QR = { type: 'url', count: 1, url: 'https://', text: '', ssid: '', pass: '', sec: 'WPA' };
  function qrFields() {
    const f = QR.type === 'url' ? `<label class="field"><span>Adresse du site</span><input type="url" data-q="url" value="${esc(QR.url)}" inputmode="url"></label>`
      : QR.type === 'text' ? `<label class="field"><span>Texte</span><input type="text" data-q="text" value="${esc(QR.text)}"></label>`
      : `<label class="field"><span>Nom du réseau</span><input type="text" data-q="ssid" value="${esc(QR.ssid)}"></label>
         <label class="field"><span>Mot de passe</span><input type="text" data-q="pass" value="${esc(QR.pass)}"></label>
         <div class="seg" id="qSec">${[['WPA', 'WPA/WPA2'], ['WEP', 'WEP'], ['nopass', 'Ouvert']].map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${QR.sec === v}">${l}</button>`).join('')}</div>`;
    $('qFields').innerHTML = f;
  }
  const qEsc = s => s.replace(/([\\;,:"])/g, '\\$1');
  const payload = () => QR.type === 'url' ? QR.url : QR.type === 'text' ? QR.text : `WIFI:T:${QR.sec};S:${qEsc(QR.ssid)};P:${QR.sec === 'nopass' ? '' : qEsc(QR.pass)};;`;
  function qrMatrix(text) {
    if (qrcode.stringToBytesFuncs) qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    const q = qrcode(0, 'M'); q.addData(text || ' ', 'Byte'); q.make(); return q;
  }
  function qrPreview() {
    const q = qrMatrix(payload()), n = q.getModuleCount(), c = $('qPrev'), g = c.getContext('2d');
    c.width = c.height = (n + 4) * 4; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + 2) * 4, (r + 2) * 4, 4, 4);
    $('qSizeOut').textContent = $('qSize').value;
  }
  function openQr() {
    segState('qType', QR.type); segState('qCount', QR.count); qrFields(); U.fillRange($('qSize')); qrPreview();
    U.push('qr');
  }
  $('qType').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; QR.type = b.dataset.v; segState('qType', QR.type); qrFields(); qrPreview(); });
  $('qCount').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; QR.count = +b.dataset.v; segState('qCount', QR.count); });
  $('qFields').addEventListener('click', e => { const b = e.target.closest('#qSec [data-v]'); if (!b) return; QR.sec = b.dataset.v; segState('qSec', QR.sec); qrPreview(); });
  $('s-qr').addEventListener('input', e => {
    const k = e.target.dataset.q; if (k) QR[k] = e.target.value;
    if (e.target.id === 'qSize') U.fillRange(e.target);
    qrPreview();
  });
  $('qDone').addEventListener('click', async () => {
    const text = payload();
    if (!text.trim() || text === 'https://' || (QR.type === 'wifi' && !QR.ssid)) { U.toast('Complétez le contenu du QR code'); return; }
    const { W, H, wmm, hmm } = contentBox(), Hh = H || W;
    const n = QR.count, cols = n === 1 ? 1 : n === 4 ? 2 : n === 9 ? 3 : 4, rows = Math.ceil(n / cols);
    const cw = W / cols, ch = Hh / rows, cap = $('qCaption').value.trim();
    const capPx = Math.round(Math.max(18, Math.min(ch * 0.09, 5 * 8)));
    const q = qrMatrix(text), mods = q.getModuleCount();
    const size = Math.min(+$('qSize').value * 8, cw * 0.86, (ch - (cap ? capPx * 1.8 : 0)) * 0.86);
    const m = Math.max(1, Math.floor(size / mods)), s = m * mods;
    const c = LP.canvas(W, Hh), g = LP.white(c); g.fillStyle = '#000';
    g.font = `600 ${capPx}px system-ui, sans-serif`; g.textAlign = 'center';
    for (let i = 0; i < n; i++) {
      const cx = (i % cols) * cw + cw / 2, cy = Math.floor(i / cols) * ch + ch / 2 - (cap ? capPx * 0.9 : 0);
      const x0 = Math.round(cx - s / 2), y0 = Math.round(cy - s / 2);
      for (let r = 0; r < mods; r++) for (let k = 0; k < mods; k++) if (q.isDark(r, k)) g.fillRect(x0 + k * m, y0 + r * m, m, m);
      if (cap) g.fillText(cap, cx, y0 + s + capPx * 1.4, cw * 0.95);
    }
    const blob = await U.toBlob(c, 'image/png'), blobId = await LP.store.putBlob(blob);
    await U.addPages([U.mkPage({ blobId, blob, w: W, h: Hh, kind: 'qr', filter: 'line', mm: { w: wmm, h: hmm || Hh / 8 } })], cap || 'QR code');
  });

  /* =================== zoom =================== */
  const Z = { s: 1, x: 0, y: 0, s0: 1 };
  async function openZoom(i) {
    U.push('zoom');
    $('zTitle').textContent = `Feuille ${i + 1} sur ${U.specs.length}`;
    const cv = $('zCanvas'); cv.width = 10; cv.height = 10;
    const doc = U.doc, thermal = U.mode === 'thermal';
    const r = await LP.composeSheet(doc, U.specs[i], i, U.specs.length, 0.75, thermal, U.S, true);
    const src = thermal ? LP.bitsToCanvas(r.bits, r.w, r.h) : r.canvas;
    cv.width = src.width; cv.height = src.height; cv.getContext('2d').drawImage(src, 0, 0);
    cv.style.width = src.width + 'px'; cv.style.height = src.height + 'px';
    fitZoom();
  }
  function fitZoom() {
    const st = $('zStage').getBoundingClientRect(), cv = $('zCanvas');
    Z.s0 = Z.s = Math.min((st.width - 24) / cv.width, (st.height - 24) / cv.height);
    Z.x = (st.width - cv.width * Z.s) / 2; Z.y = (st.height - cv.height * Z.s) / 2; applyZ();
  }
  function applyZ() { $('zCanvas').style.transform = `translate(${Z.x}px,${Z.y}px) scale(${Z.s})`; }
  (function pinch() {
    const st = $('zStage'), pts = new Map();
    let last = null, lastTap = 0;
    const mid = () => { const a = [...pts.values()]; return a.length > 1 ? { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) } : { x: a[0].x, y: a[0].y, d: 0 }; };
    st.addEventListener('pointerdown', e => {
      st.setPointerCapture(e.pointerId);
      const r = st.getBoundingClientRect(); pts.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top }); last = mid();
      if (pts.size === 1) { const now = Date.now(); if (now - lastTap < 280) { // double tap
        const m = last, ns = Z.s > Z.s0 * 1.5 ? Z.s0 : Math.min(2, Z.s0 * 3);
        if (ns === Z.s0) fitZoom(); else { Z.x = m.x - (m.x - Z.x) * ns / Z.s; Z.y = m.y - (m.y - Z.y) * ns / Z.s; Z.s = ns; applyZ(); }
      } lastTap = now; }
    });
    st.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      const r = st.getBoundingClientRect(); pts.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
      const m = mid();
      if (last) {
        if (pts.size > 1 && last.d) { const ns = Math.min(3, Math.max(Z.s0 * 0.8, Z.s * m.d / last.d)); Z.x = m.x - (m.x - Z.x) * ns / Z.s; Z.y = m.y - (m.y - Z.y) * ns / Z.s; Z.s = ns; }
        Z.x += m.x - last.x; Z.y += m.y - last.y; applyZ();
      }
      last = m;
    });
    const up = e => { pts.delete(e.pointerId); last = pts.size ? mid() : null; if (!pts.size && Z.s < Z.s0) fitZoom(); };
    st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  })();

  Object.assign(LP.ui, {
    openOrganizer, refreshOrganizer, openEditor, openNote, openQr, openZoom,
    editorOpen: () => !!E && U.stack[U.stack.length - 1] === 'editor',
    editorBack: () => { E = null; U.pop(); return true; },
  });
})();
