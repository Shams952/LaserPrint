/* LaserPrint by Shams — application: navigation, import, preview, organizer, printing, export, history, settings. */
(function () {
  const LP = window.LP;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = n => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

  /* =================== settings =================== */
  const DEF = { protocol: 'escpos', dpmm: 8, headMm: 216, align: 'center', speed: 'normal', density: 10, theme: 'auto', paper: 'a4', filter: 'auto', margin: 10, vibrate: true, awake: true, deviceId: '', deviceName: '' };
  let S = { ...DEF };
  try { Object.assign(S, JSON.parse(localStorage.getItem('lp.settings') || '{}')); } catch { /* blocked */ }
  const saveS = () => { try { localStorage.setItem('lp.settings', JSON.stringify(S)); } catch { /* blocked */ } };
  function applyTheme() {
    const r = document.documentElement;
    if (S.theme === 'auto') r.removeAttribute('data-theme'); else r.dataset.theme = S.theme;
  }
  applyTheme();

  /* =================== toast, pop-ups, sheets =================== */
  let toastT, undoFn;
  function toast(msg, undo) {
    const t = $('toast'), top = [...document.querySelectorAll('dialog[open]')].pop();
    (top || document.body).appendChild(t);
    t.innerHTML = esc(msg) + (undo ? '<u id="undo">Annuler</u>' : '');
    undoFn = undo || null; t.className = 'show';
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = ''; }, undo ? 5000 : 2800);
  }
  $('toast').addEventListener('click', e => { if (e.target.id === 'undo' && undoFn) { undoFn(); undoFn = null; $('toast').className = ''; } });

  function popup({ title, text = '', ok = 'OK', cancel = 'Annuler', danger = false, input = null, image = '' }) {
    return new Promise(res => {
      const d = $('popup');
      d.querySelector('.pimg')?.remove();
      if (image) { const im = document.createElement('img'); im.className = 'pimg'; im.alt = ''; im.src = image; im.onerror = () => im.remove(); d.prepend(im); }
      $('pTitle').textContent = title; $('pText').textContent = text; $('pText').classList.toggle('long', text.length > 70); $('pText').hidden = !text;
      const inp = input !== null ? `<input type="text" id="pInput" value="${esc(input)}">` : '';
      $('pBtns').innerHTML = `${cancel ? `<button type="button" data-r="0">${esc(cancel)}</button>` : ''}<button type="button" data-r="1" class="${danger ? 'danger' : ''}">${esc(ok)}</button>`;
      $('pBtns').insertAdjacentHTML('beforebegin', '');
      d.querySelector('#pInput')?.remove();
      if (inp) $('pBtns').insertAdjacentHTML('beforebegin', inp);
      let settled = false;
      const finish = v => { if (settled) return; settled = true; d.onclose = null; $('pBtns').onclick = null; res(v); };
      const done = r => { const v = r ? (input !== null ? $('pInput').value : true) : (input !== null ? null : false); finish(v); d.close(); };
      $('pBtns').onclick = e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); };
      d.onclose = () => { if (!d.open) finish(input !== null ? null : false); };
      d.showModal();
      if (inp) setTimeout(() => { const i = $('pInput'); i.focus(); i.select(); }, 50);
    });
  }

  function sheet(id, title, html, onClick, opts = {}) {
    const d = $(id), body = $(id === 'sheet' ? 'shBody' : 'sh2Body');
    $(id === 'sheet' ? 'shTitle' : 'sh2Title').textContent = title;
    body.innerHTML = html;
    body.onclick = onClick ? e => onClick(e, d) : null;
    body.oninput = opts.onInput || null;
    d.classList.toggle('tall', !!opts.tall);
    d.onclose = opts.onClose || null;
    if (!d.open) d.showModal();
    return d;
  }
  document.querySelectorAll('dialog.sheet').forEach(d => {
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
    let y0 = null;
    d.addEventListener('touchstart', e => { if (e.target.closest('.grab,.sheet-title')) y0 = e.touches[0].clientY; }, { passive: true });
    d.addEventListener('touchmove', e => { if (y0 != null) d.style.transform = `translateY(${Math.max(0, e.touches[0].clientY - y0)}px)`; }, { passive: true });
    d.addEventListener('touchend', e => { if (y0 == null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null; d.style.transform = ''; if (dy > 90) d.close(); });
  });
  const radios = (opts, cur) => `<div class="opts" role="radiogroup">${opts.map(([v, l, s]) =>
    `<button type="button" class="opt" role="radio" data-v="${esc(v)}" aria-checked="${String(cur) === String(v)}"><span class="radio"></span><span>${esc(l)}${s ? `<small>${esc(s)}</small>` : ''}</span></button>`).join('')}</div>`;
  function choose(title, opts, cur, onPick, which = 'sheet2') {
    sheet(which, title, radios(opts, cur), (e, d) => { const b = e.target.closest('[data-v]'); if (b) { d.close(); onPick(b.dataset.v); } });
  }
  const fillRange = el => el.style.setProperty('--v', ((el.value - el.min) / (el.max - el.min) * 100) + '%');

  /* =================== navigation =================== */
  const stack = [];
  let tab = 'home';
  function showTab(t) {
    tab = t;
    document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === 's-' + t));
    document.querySelectorAll('#tabbar [data-tab]').forEach(b => b.dataset.tab === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    if (t === 'history') renderHistory();
    if (t === 'settings') renderSettings();
    if (t === 'home') renderHome();
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });
  function push(id) {
    const el = $('s-' + id);
    if (stack.includes(id)) { while (stack[stack.length - 1] !== id) pop(); return; }
    if (stack.length) $('s-' + stack[stack.length - 1]).classList.add('under');
    stack.push(id);
    el.classList.add('open');
    el.dispatchEvent(new Event('show'));
  }
  function pop() {
    const id = stack.pop(); if (!id) return false;
    const el = $('s-' + id); el.classList.remove('open', 'under');
    el.dispatchEvent(new Event('hide'));
    if (stack.length) $('s-' + stack[stack.length - 1]).classList.remove('under');
    else renderHome();
    return true;
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-back]')) pop(); });
  // Android back button
  window.thermikBack = () => {
    const d = [...document.querySelectorAll('dialog[open]')].pop();
    if (d) { d.close(); return true; }
    if (LP.ui.editorOpen?.() && LP.ui.editorBack?.()) return true;
    if (stack.length) { pop(); return true; }
    if (tab !== 'home') { showTab('home'); return true; }
    return false;
  };
  // collapsing headers
  document.querySelectorAll('.tab').forEach(s => s.addEventListener('scroll', () => {
    const h = s.querySelector('.hero').offsetHeight - 60;
    s.style.setProperty('--p', Math.min(1, Math.max(0, s.scrollTop / h)).toFixed(3));
  }, { passive: true }));

  /* =================== document =================== */
  const defOpt = () => ({ paper: S.paper, orient: 'auto', fit: 'contain', trim: true, layout: '1', margin: S.margin, filter: S.filter, dark: 0, footer: 'none', copies: 1, range: '' });
  const newDoc = () => ({ id: uid(), name: '', opt: defOpt(), pages: [], created: Date.now() });
  let doc = newDoc();
  let saveT;
  const saveDoc = (now) => { clearTimeout(saveT); const f = () => LP.store.saveDoc(doc); if (now) return f(); saveT = setTimeout(f, 400); };
  const docName = () => doc.name || `Document du ${new Date(doc.created).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`;
  function touched(page) { page.v = (page.v || 1) + 1; LP.forget(page); }

  /* =================== import =================== */
  const mkPage = o => ({ id: uid(), rot: 0, quad: null, filter: 'inherit', bright: 0, contrast: 0, invert: false, v: 1, kind: 'photo', mm: null, ...o });
  const toBlob = (c, type = 'image/jpeg', q = 0.9) => new Promise(r => c.toBlob(r, type, q));

  async function imageToPage(file, kind) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
    let blob = file, w = bmp.width, h = bmp.height;
    if (k < 1 || !/jpe?g/i.test(file.type)) {
      w = Math.round(bmp.width * k); h = Math.round(bmp.height * k);
      const c = LP.canvas(w, h); LP.white(c).drawImage(bmp, 0, 0, w, h);
      blob = await toBlob(c);
    }
    bmp.close?.();
    const blobId = await LP.store.putBlob(blob);
    const page = mkPage({ blobId, blob, w, h, kind, name: file.name || '' });
    if (kind === 'scan') { page.filter = 'doc'; try { page.quad = await LP.detectQuad(page); } catch { /* keep full */ } }
    return page;
  }

  let pdfjsReady = null;
  function loadPdfjs() {
    if (!pdfjsReady) pdfjsReady = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'lib/pdf.min.js';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js'; res(window.pdfjsLib); };
      s.onerror = rej; document.head.appendChild(s);
    });
    return pdfjsReady;
  }
  async function pdfToPages(buf, onStep) {
    const pdfjs = await loadPdfjs();
    const pdf = await pdfjs.getDocument({ data: buf }).promise, out = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      onStep && onStep(i, pdf.numPages);
      const pg = await pdf.getPage(i), v1 = pg.getViewport({ scale: 1 });
      const vp = pg.getViewport({ scale: Math.min(4, 2600 / Math.max(v1.width, v1.height)) }); // ~220 dpi on A4
      const c = LP.canvas(vp.width, vp.height), g = LP.white(c);
      await pg.render({ canvasContext: g, viewport: vp }).promise;
      const blob = await toBlob(c, 'image/jpeg', 0.92);
      const blobId = await LP.store.putBlob(blob);
      out.push(mkPage({ blobId, blob, w: c.width, h: c.height, kind: 'pdf', mm: { w: v1.width / 72 * 25.4, h: v1.height / 72 * 25.4 } }));
      pg.cleanup();
    }
    return out;
  }

  // Adds pages and shows the print preview.
  async function addPages(pages, name) {
    if (!pages.length) return;
    if (!doc.pages.length && name && !doc.name) doc.name = name.replace(/\.[a-z0-9]+$/i, '');
    doc.pages.push(...pages);
    await saveDoc(true);
    showViewer();
    toast(`${plural(pages.length, 'page')} ajoutée${pages.length > 1 ? 's' : ''}`);
  }

  async function importFiles(files, kind) {
    files = [...files]; if (!files.length) return;
    const pages = [];
    let name = files[0].name;
    toast(files.length > 1 ? `Importation de ${files.length} fichiers…` : 'Importation…');
    for (const [i, f] of files.entries()) {
      try {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          pages.push(...await pdfToPages(await f.arrayBuffer(), (a, n) => toast(`PDF : page ${a} sur ${n}…`)));
        } else if (f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(f.name)) {
          pages.push(await imageToPage(f, kind));
          if (files.length > 2) toast(`Image ${i + 1} sur ${files.length}…`);
        } else toast(`Format non pris en charge : ${f.name}`);
      } catch (e) { console.warn(e); toast(`Impossible d'ouvrir ${f.name || 'ce fichier'}`); }
    }
    await addPages(pages, name);
    if (kind === 'scan' && pages[0]) LP.ui.openEditor(pages[0], 'crop', true);
  }
  $('fPhotos').addEventListener('change', e => { importFiles(e.target.files, 'photo'); e.target.value = ''; });
  $('fFiles').addEventListener('change', e => { importFiles(e.target.files, 'photo'); e.target.value = ''; });
  $('fScan').addEventListener('change', e => { importFiles(e.target.files, 'scan'); e.target.value = ''; });

  const SOURCES = [
    ['photos', 'Photos', 'photo', '#8b5cf6', 'Galerie'],
    ['files', 'Fichiers', 'cloud', '#f59e0b', 'PDF, Drive…'],
    ['scan', 'Scanner', 'scan', '#0381fe', 'Document'],
    ['note', 'Note', 'note', '#10b981', 'Texte libre'],
    ['qr', 'QR code', 'qr', '#14b8a6', 'Lien, Wi-Fi'],
    ['clip', 'Presse-papiers', 'clip', '#ec4899', 'Texte copié'],
  ];
  async function source(k) {
    if (k === 'photos') $('fPhotos').click();
    else if (k === 'files') $('fFiles').click();
    else if (k === 'scan') $('fScan').click();
    else if (k === 'note') LP.ui.openNote();
    else if (k === 'qr') LP.ui.openQr();
    else if (k === 'clip') {
      const t = await LP.platform.clipboard();
      if (!t.trim()) { toast('Le presse-papiers est vide'); return; }
      LP.ui.openNote(t);
    }
  }
  function addMenu(which = 'sheet') {
    sheet(which, 'Ajouter des pages', `<div class="opts">${SOURCES.map(([k, l, i, c, s]) =>
      `<button type="button" class="opt" data-src="${k}"><span class="ico" style="background:${c};color:#fff">${ic(i)}</span><span>${l}<small>${s}</small></span></button>`).join('')}</div>`,
    (e, d) => { const b = e.target.closest('[data-src]'); if (b) { d.close(); source(b.dataset.src); } });
  }

  // Shared from another app (Android "Share to LaserPrint")
  window.thermikShare = async d => {
    const items = d.items || [d];
    const files = [];
    for (const it of items) {
      if (it.kind === 'text') { LP.ui.openNote(it.text || ''); return; }
      const bytes = Uint8Array.from(atob(it.src.split(',')[1]), c => c.charCodeAt(0));
      const type = it.src.slice(5, it.src.indexOf(';'));
      files.push(new File([bytes], it.name || (type === 'application/pdf' ? 'Document.pdf' : 'Image'), { type }));
    }
    importFiles(files, 'photo');
  };

  /* =================== home =================== */
  function renderHome() {
    renderPrinterCard();
    $('sources').innerHTML = SOURCES.map(([k, l, i, c, s]) =>
      `<button type="button" class="src" data-src="${k}"><span class="ci" style="--c:${c}">${ic(i)}</span>${l}<small>${s}</small></button>`).join('');
    const rc = $('resumeCard');
    if (doc.pages.length) {
      rc.hidden = false;
      rc.innerHTML = `<div class="stack"><img id="rcImg" alt=""></div>
        <div class="rt"><b>${esc(docName())}</b><small>${plural(doc.pages.length, 'page')} · ${LP.PAPERS[doc.opt.paper].name}</small></div>
        <button type="button" class="pill solid" data-act="resume">Reprendre</button>
        <button type="button" class="ib" data-act="clear" aria-label="Fermer le document">${ic('close')}</button>`;
      LP.processed(doc.pages[0], 'small', false).then(c => { const im = $('rcImg'); if (im) im.src = c.toDataURL('image/jpeg', .7); });
    } else rc.hidden = true;
    renderRecents();
  }
  $('sources').addEventListener('click', e => { const b = e.target.closest('[data-src]'); if (b) source(b.dataset.src); });
  $('resumeCard').addEventListener('click', async e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'resume') showViewer();
    if (a === 'clear') closeDoc();
  });
  async function closeDoc() {
    const prev = doc;
    doc = newDoc(); await saveDoc(true); renderHome();
    toast('Document fermé', async () => { doc = prev; await saveDoc(true); renderHome(); });
  }

  async function renderRecents() {
    const list = (await LP.store.history.list()).slice(0, 3);
    $('recentHead').hidden = $('recentList').hidden = !list.length;
    $('recentList').innerHTML = list.map(histRow).join('');
  }
  $('recentList').addEventListener('click', e => { const r = e.target.closest('[data-h]'); if (r) histMenu(r.dataset.h); });

  /* =================== printer =================== */
  const printer = new LP.Printer();
  function renderPrinterCard() {
    const on = printer.connected, dev = printer.device;
    const state = connecting ? 'busy' : on ? 'on' : '';
    $('hBt').dataset.s = on ? 'on' : '';
    $('printerCard').innerHTML = `<div class="pc-top">
        <div class="pc-ico">${ic('printer')}<i data-s="${state}"></i></div>
        <div class="rt"><b>${esc(dev ? printer.name : 'Aucune imprimante')}</b>
          <small>${connecting ? 'Connexion…' : on ? 'Connectée · prête à imprimer' : dev ? 'Hors ligne · touchez pour reconnecter' : 'Associez votre imprimante thermique'}</small></div>
        ${on ? '' : `<button type="button" class="pill solid" data-p="connect">${dev ? 'Connecter' : 'Ajouter'}</button>`}
      </div>
      ${on ? `<div class="pc-acts"><button type="button" data-p="test">${ic('test')}Page de test</button><button type="button" data-p="change">${ic('bt')}Changer</button></div>` : ''}`;
  }
  $('printerCard').addEventListener('click', e => {
    const a = e.target.closest('[data-p]')?.dataset.p;
    if (a === 'connect') connect(false);
    else if (a === 'change') connect(true);
    else if (a === 'test') testPage();
    else if (!a && !printer.connected) connect(false);
  });
  $('hBt').addEventListener('click', () => printer.connected ? showTab('settings') : connect(false));

  let connecting = false;
  printer.addEventListener('change', () => {
    if (printer.device?.id && (printer.device.id !== S.deviceId || printer.device.name !== S.deviceName)) { S.deviceId = printer.device.id; S.deviceName = printer.device.name || ''; saveS(); }
    renderPrinterCard(); if (tab === 'settings') renderSettings(); updateSummary();
  });
  const logLines = () => printer.logLines || [];
  function friendly(e) {
    if (!e) return '';
    if (e.name === 'NetworkError') return "L'imprimante ne répond pas. Allumez-la et fermez SharpFox.";
    if (e.name === 'SecurityError') return 'Bluetooth bloqué par le navigateur.';
    return e.message || String(e);
  }
  async function connect(fresh) {
    if (connecting) return;
    connecting = true; renderPrinterCard();
    try {
      if (!fresh && printer.device && !printer.connected) await printer.ensure(); else await printer.choose();
      toast(`Connectée à ${printer.name}`);
      LP.platform.vibrate(20);
    } catch (e) { if (e.name !== 'NotFoundError') toast(friendly(e)); }
    connecting = false; renderPrinterCard();
  }
  // native chooser: lists classic + BLE devices, printers first
  if (printer.native) printer.chooser = () => new Promise((res, rej) => {
    const found = new Map(); let picked = false, scanning = true;
    const typeLabel = { classic: 'Bluetooth classique', ble: 'Bluetooth basse conso.', dual: 'Bluetooth classique + BLE', unknown: 'Bluetooth' };
    const paint = () => {
      const list = [...found.values()].sort((a, b) => (b.likely - a.likely) || (b.bonded - a.bonded) || (b.rssi - a.rssi));
      $('shBody').innerHTML = `<div class="opts">${list.map(d => `<button type="button" class="opt" data-v="${esc(d.address)}">
          <span class="ico">${ic(d.likely ? 'printer' : 'bt')}</span><span>${esc(d.name)}<small>${typeLabel[d.type] || 'Bluetooth'}${d.bonded ? ' · associé' : ''}</small></span></button>`).join('')}</div>
        <p class="scanning">${scanning ? "Recherche… allumez l'imprimante et fermez SharpFox." : 'Recherche terminée.'}</p>
        ${scanning ? '' : '<button type="button" class="wide ghostb" id="rescan">Chercher à nouveau</button>'}`;
    };
    const start = () => {
      scanning = true; paint();
      printer.scan({
        dev: d => { d.likely = /print|prt|c80|a80|m08|a4|sharp|thermal|pos|label|itp|peri|pho|byte|tag/i.test(d.name) || d.major === 1536; found.set(d.address, d); paint(); },
        end: () => { scanning = false; paint(); },
        err: m => { scanning = false; paint(); toast(m); },
      });
    };
    const d = sheet('sheet', 'Choisir l\'imprimante', '', (e, dd) => {
      if (e.target.closest('#rescan')) { start(); return; }
      const b = e.target.closest('[data-v]'); if (!b) return;
      const dev = found.get(b.dataset.v); picked = true; printer.stopScan(); dd.close();
      res({ id: dev.address, name: dev.name });
    }, { onClose: () => { printer.stopScan(); if (!picked) rej(Object.assign(new Error('Annulé'), { name: 'NotFoundError' })); } });
    start();
    return d;
  });

  /* =================== viewer =================== */
  let specs = [], cur = 0, mode = 'thermal';
  const prevCache = new Map();
  function previewScale() {
    const p = LP.PAPERS[doc.opt.paper];
    const box = $('sheets').getBoundingClientRect();
    const cssW = Math.max(200, Math.min(box.width - 56, p.roll ? box.width : (box.height - 16) * p.w / p.h));
    return Math.max(0.15, Math.min(0.7, cssW * Math.min(2, devicePixelRatio || 1) / (p.w * S.dpmm)));
  }
  function showViewer() {
    if (stack[stack.length - 1] === 'note' || stack[stack.length - 1] === 'qr') pop();
    if (!stack.includes('viewer')) push('viewer'); else while (stack[stack.length - 1] !== 'viewer') pop();
    refreshViewer(true);
  }
  $('s-viewer').addEventListener('show', () => refreshViewer(true));

  let renderQueue = [], rendering = false, refreshT;
  function refreshViewer(rebuild) {
    clearTimeout(refreshT);
    refreshT = setTimeout(() => doRefresh(rebuild), rebuild ? 0 : 120);
  }
  function doRefresh(rebuild) {
    if (!stack.includes('viewer')) return;
    $('vTitle').querySelector('b').textContent = docName();
    if (!doc.pages.length) {
      $('sheets').innerHTML = `<div class="sitem"><div class="empty">${ic('page')}<b>Aucune page</b><span>Ajoutez des photos, un PDF ou une note.</span><button type="button" class="pill solid" id="vAddEmpty">Ajouter des pages</button></div></div>`;
      $('vDots').innerHTML = ''; $('vCount').textContent = ''; updateChips(); updateSummary(); pageToolsState();
      return;
    }
    specs = LP.buildSheets(doc);
    const box = $('sheets');
    const p = LP.PAPERS[doc.opt.paper];
    if (rebuild || box.children.length !== specs.length || box.querySelector('.empty')) {
      box.innerHTML = specs.map((_, i) => `<div class="sitem" data-i="${i}"><div class="paper"><canvas width="${Math.round(p.w * 2)}" height="${Math.round((p.roll ? p.w * 1.4 : p.h) * 2)}"></canvas></div></div>`).join('');
      cur = Math.min(cur, specs.length - 1);
      requestAnimationFrame(() => { box.scrollLeft = cur * box.clientWidth; });
      observe();
    }
    $('vCount').textContent = `${plural(doc.pages.length, 'page')} · ${plural(specs.length, 'feuille')}`;
    renderQueue = [];
    // visible first, then neighbours
    const order = [cur, cur + 1, cur - 1, cur + 2, cur - 2].filter(i => i >= 0 && i < specs.length);
    order.forEach(i => queueSheet(i));
    dots(); updateChips(); updateSummary(); pageToolsState();
  }
  function keyFor(i, scale) {
    const sp = specs[i];
    const pv = sp.slots.map(s => { const pg = doc.pages.find(p => p.id === s.id); return pg ? `${pg.id}.${pg.v}` : ''; });
    return JSON.stringify([sp, pv, doc.opt, scale.toFixed(3), mode, i, specs.length, S.dpmm]);
  }
  function queueSheet(i) { if (!renderQueue.includes(i)) renderQueue.push(i); pump(); }
  async function pump() {
    if (rendering) return;
    rendering = true;
    while (renderQueue.length) {
      const i = renderQueue.shift();
      const item = $('sheets').children[i]; if (!item || !specs[i]) continue;
      const scale = previewScale(), key = keyFor(i, scale), cv = item.querySelector('canvas');
      if (cv.dataset.key === key) continue;
      try {
        let src = prevCache.get(key);
        if (!src) {
          const r = await LP.composeSheet(doc, specs[i], i, specs.length, scale, mode === 'thermal', S, true);
          src = mode === 'thermal' ? LP.bitsToCanvas(r.bits, r.w, r.h) : r.canvas;
          prevCache.set(key, src);
          while (prevCache.size > 40) prevCache.delete(prevCache.keys().next().value);
        }
        if (!item.isConnected) continue;
        cv.width = src.width; cv.height = src.height; cv.getContext('2d').drawImage(src, 0, 0);
        cv.dataset.key = key;
      } catch (e) { console.warn('render', e); }
      await sleep(0);
    }
    rendering = false;
  }
  let io;
  function observe() {
    io?.disconnect();
    io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) queueSheet(+e.target.dataset.i); }), { root: $('sheets'), rootMargin: '0px 60%' });
    [...$('sheets').children].forEach(c => io.observe(c));
  }
  $('sheets').addEventListener('scroll', () => {
    const box = $('sheets'), i = Math.round(box.scrollLeft / Math.max(1, box.clientWidth));
    if (i !== cur && i >= 0 && i < specs.length) { cur = i; dots(); pageToolsState(); }
  }, { passive: true });
  $('sheets').addEventListener('click', e => {
    if (e.target.closest('#vAddEmpty')) { addMenu(); return; }
    const it = e.target.closest('.sitem[data-i]'); if (it && e.target.tagName === 'CANVAS') LP.ui.openZoom(+it.dataset.i);
  });
  function dots() {
    const n = specs.length;
    $('vDots').innerHTML = n <= 1 ? '' : n <= 12 ? Array.from({ length: n }, (_, i) => `<i class="${i === cur ? 'on' : ''}"></i>`).join('') : `<span>Feuille ${cur + 1} sur ${n}</span>`;
  }
  window.addEventListener('resize', () => { if (stack.includes('viewer')) refreshViewer(false); });

  $('vMode').addEventListener('click', e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    mode = b.dataset.v;
    $('vMode').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
    refreshViewer(false);
  });

  // page tools act on the first page of the visible sheet
  const curPage = () => { const sp = specs[cur]; return sp && doc.pages.find(p => p.id === sp.slots[0].id); };
  function pageToolsState() {
    const has = !!curPage();
    $('pageTools').querySelectorAll('button').forEach(b => { if (b.dataset.tool !== 'add') b.disabled = !has; });
  }
  $('pageTools').addEventListener('click', e => {
    const t = e.target.closest('[data-tool]')?.dataset.tool; if (!t) return;
    const pg = curPage();
    if (t === 'add') return addMenu();
    if (!pg) return;
    if (t === 'crop') LP.ui.openEditor(pg, 'crop');
    if (t === 'filter') LP.ui.openEditor(pg, 'filter');
    if (t === 'rotate') { pg.rot = ((pg.rot || 0) + 90) % 360; touched(pg); saveDoc(); refreshViewer(false); }
    if (t === 'delete') deletePages([pg.id]);
  });
  function deletePages(ids) {
    const prev = doc.pages.slice();
    doc.pages = doc.pages.filter(p => !ids.includes(p.id));
    saveDoc(); refreshViewer(true); LP.ui.refreshOrganizer?.();
    toast(ids.length > 1 ? `${ids.length} pages supprimées` : 'Page supprimée', () => { doc.pages = prev; saveDoc(); refreshViewer(true); LP.ui.refreshOrganizer?.(); });
  }

  $('vOrganize').addEventListener('click', () => LP.ui.openOrganizer());
  $('vTitle').addEventListener('click', rename);
  async function rename() {
    const n = await popup({ title: 'Renommer le document', input: docName(), ok: 'Enregistrer' });
    if (n !== null && n.trim()) { doc.name = n.trim(); saveDoc(); $('vTitle').querySelector('b').textContent = docName(); }
  }
  $('vMore').addEventListener('click', () => sheet('sheet', docName(), `<div class="opts">
      <button type="button" class="opt" data-m="add"><span class="ico">${ic('plus')}</span><span>Ajouter des pages</span></button>
      <button type="button" class="opt" data-m="organize"><span class="ico">${ic('grid')}</span><span>Organiser les pages<small>Déplacer, supprimer, pivoter</small></span></button>
      <button type="button" class="opt" data-m="share"><span class="ico">${ic('share')}</span><span>Partager en PDF<small>Drive, WhatsApp, Gmail, OneDrive…</small></span></button>
      <button type="button" class="opt" data-m="save"><span class="ico">${ic('download')}</span><span>Enregistrer en PDF<small>Dans le téléphone ou le cloud</small></span></button>
      <button type="button" class="opt" data-m="rename"><span class="ico">${ic('edit')}</span><span>Renommer</span></button>
      <button type="button" class="opt danger" data-m="close"><span class="ico">${ic('trash')}</span><span>Fermer le document</span></button></div>`,
  (e, d) => {
    const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
    d.close();
    if (m === 'add') addMenu();
    if (m === 'organize') LP.ui.openOrganizer();
    if (m === 'share' || m === 'save') exportSheet(m);
    if (m === 'rename') rename();
    if (m === 'close') { while (stack.length) pop(); closeDoc(); }
  }));

  /* ---------- print options ---------- */
  const ORIENT = [['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Paysage']];
  const FIT = [['contain', 'Ajuster'], ['cover', 'Remplir'], ['actual', 'Taille réelle']];
  const LAYOUT = [['1', '1 page par feuille'], ['2', '2 pages par feuille', 'Économise le papier'], ['4', '4 pages par feuille', 'Pour relire ou archiver'], ['p2', 'Affiche 2 × 2', 'Agrandit sur 4 feuilles à assembler'], ['p3', 'Affiche 3 × 3', 'Agrandit sur 9 feuilles à assembler']];
  const MARGINS = [[0, 'Aucune'], [5, 'Étroites'], [10, 'Normales'], [20, 'Larges']];
  const FILTERS = [['auto', 'Automatique', 'Choisit le meilleur rendu pour chaque page'], ['doc', 'Document', 'Texte net, fond blanc (scans, photos de papier)'], ['photo', 'Photo', 'Dégradés doux'], ['mixed', 'Mixte', 'Texte et images'], ['line', 'Dessin', 'Noir et blanc pur, logos, schémas'], ['halftone', 'Trame', 'Effet journal']];
  const FOOTER = [['none', 'Aucun'], ['num', 'Numéros'], ['numdate', 'Numéros + date']];
  const PAPER_OPTS = () => Object.entries(LP.PAPERS).map(([k, p]) => [k, p.name, p.roll ? 'Papier continu' : `${p.w} × ${p.h} mm`]);
  const lbl = (arr, v) => (arr.find(a => String(a[0]) === String(v)) || [, ''])[1];

  function updateChips() {
    const o = doc.opt;
    const chips = [
      ['paper', 'page', LP.PAPERS[o.paper].name],
      ['orient', o.orient === 'landscape' ? 'pagel' : 'page', o.orient === 'auto' ? 'Orientation auto' : lbl(ORIENT, o.orient)],
      ['fit', 'crop', lbl(FIT, o.fit) + (o.trim ? ' · recadrage auto' : '')],
      ['layout', 'layout', lbl(LAYOUT, o.layout)],
      ['filter', 'filter', 'Rendu ' + lbl(FILTERS, o.filter).toLowerCase()],
      ['margin', 'page', 'Marges ' + lbl(MARGINS, o.margin).toLowerCase()],
    ];
    $('optChips').innerHTML = chips.map(([k, i, t]) => `<button type="button" class="chip" data-o="${k}">${ic(i)}${esc(t)}</button>`).join('');
  }
  $('optChips').addEventListener('click', e => { if (e.target.closest('[data-o]')) openOptions(); });
  $('vSum').addEventListener('click', openOptions);

  function estimateSec(n) { return Math.round(n * (S.protocol === 'tspl' ? 14 : 11) * doc.opt.copies); }
  function updateSummary() {
    if (!stack.includes('viewer')) return;
    const n = specs.length && doc.pages.length ? specs.length : 0, c = doc.opt.copies;
    $('vSum1').textContent = n ? `${plural(n, 'feuille')}${c > 1 ? ` × ${c} copies` : ''}` : 'Rien à imprimer';
    $('vSum2').textContent = n ? `${LP.PAPERS[doc.opt.paper].name} · environ ${fmtDur(estimateSec(n))}${printer.connected ? '' : ' · imprimante non connectée'}` : '';
    $('vPrint').disabled = !n || !!job;
  }
  const fmtDur = s => s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;

  function optionsHTML() {
    const o = doc.opt, n = LP.buildSheets(doc).length;
    const seg = (k, arr) => `<div class="seg" data-k="${k}">${arr.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${String(o[k]) === String(v)}">${l}</button>`).join('')}</div>`;
    return `
      <div class="card list">
        <button type="button" class="row" data-a="printer"><span class="ico">${ic('printer')}</span><div class="rt"><b>${esc(printer.device ? printer.name : 'Aucune imprimante')}</b><small class="${printer.connected ? 'val' : ''}">${printer.connected ? 'Connectée' : 'Touchez pour connecter'}</small></div>${ic('chev').replace('<svg', '<svg class="chev"')}</button>
        <div class="row"><div class="rt"><b>Copies</b></div>
          <div class="seg" style="width:150px"><button type="button" data-a="c-">−</button><button type="button" aria-pressed="true" style="pointer-events:none">${o.copies}</button><button type="button" data-a="c+">+</button></div></div>
        <label class="row"><div class="rt"><b>Pages</b><small>Toutes, ou par exemple « 1-3, 5 »</small></div><input type="text" class="inline" data-k="range" value="${esc(o.range)}" placeholder="Toutes" inputmode="numeric"></label>
      </div>
      <h4>Papier et mise en page</h4>
      <div class="card list">
        <button type="button" class="row" data-a="paper"><div class="rt"><b>Format du papier</b><small class="val">${esc(LP.PAPERS[o.paper].name)}</small></div></button>
        <div class="row col"><div class="rt"><b>Orientation</b><small>Auto tourne chaque page selon son contenu</small></div>${seg('orient', ORIENT)}</div>
        <div class="row col"><div class="rt"><b>Mise à l'échelle</b><small>${o.fit === 'cover' ? 'Remplit toute la feuille, quitte à rogner' : o.fit === 'actual' ? 'Taille d\'origine des documents PDF' : 'Toute la page tient sur la feuille'}</small></div>${seg('fit', FIT)}</div>
        <label class="row"><div class="rt"><b>Recadrage automatique</b><small>Supprime les bords blancs des photos et scans</small></div><input type="checkbox" class="sw" data-k="trim" ${o.trim ? 'checked' : ''}></label>
        <button type="button" class="row" data-a="layout"><div class="rt"><b>Disposition</b><small class="val">${esc(lbl(LAYOUT, o.layout))}</small></div></button>
        <div class="row col"><div class="rt"><b>Marges</b></div>${seg('margin', MARGINS)}</div>
      </div>
      <h4>Qualité</h4>
      <div class="card list">
        <button type="button" class="row" data-a="filter"><div class="rt"><b>Rendu</b><small class="val">${esc(lbl(FILTERS, o.filter))}</small></div></button>
        <div class="row col"><div class="rt"><b>Noirceur</b><small>${o.dark < 0 ? 'Plus clair' : o.dark > 0 ? 'Plus foncé' : 'Normale'}</small></div><input type="range" min="-50" max="50" step="5" value="${o.dark}" data-k="dark"></div>
        <div class="row col"><div class="rt"><b>Pied de page</b></div>${seg('footer', FOOTER)}</div>
      </div>
      <div class="estimate">${ic('info')}<span>${plural(n, 'feuille')} ${LP.PAPERS[o.paper].roll ? '' : LP.PAPERS[o.paper].name} · environ ${fmtDur(estimateSec(n))}</span></div>`;
  }
  function openOptions() {
    const paint = () => { $('shBody').innerHTML = optionsHTML(); $('shBody').querySelectorAll('input[type=range]').forEach(fillRange); };
    const changed = () => { saveDoc(); refreshViewer(false); };
    sheet('sheet', 'Options d\'impression', '', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      const segb = e.target.closest('.seg[data-k] [data-v]');
      if (segb) { const k = segb.parentElement.dataset.k; doc.opt[k] = typeof defOpt()[k] === 'number' ? +segb.dataset.v : segb.dataset.v; changed(); paint(); return; }
      if (a === 'c-' || a === 'c+') { doc.opt.copies = Math.max(1, Math.min(99, doc.opt.copies + (a === 'c+' ? 1 : -1))); changed(); paint(); return; }
      if (a === 'printer') { connect(printer.connected); return; }
      if (a === 'paper') choose('Format du papier', PAPER_OPTS(), doc.opt.paper, v => { doc.opt.paper = v; changed(); paint(); });
      if (a === 'layout') choose('Disposition', LAYOUT, doc.opt.layout, v => { doc.opt.layout = v; changed(); paint(); });
      if (a === 'filter') choose('Rendu', FILTERS, doc.opt.filter, v => { doc.opt.filter = v; changed(); paint(); });
    }, {
      tall: true,
      onInput: e => {
        const k = e.target.dataset.k; if (!k) return;
        if (e.target.type === 'checkbox') doc.opt[k] = e.target.checked;
        else if (e.target.type === 'range') { doc.opt[k] = +e.target.value; fillRange(e.target); }
        else doc.opt[k] = e.target.value;
        changed();
        if (k !== 'range') { const st = $('shBody').scrollTop; paint(); $('shBody').scrollTop = st; }
      },
    });
    paint();
  }

  /* =================== printing =================== */
  let job = null;
  $('vPrint').addEventListener('click', () => printDoc(doc, false));
  $('jCancel').addEventListener('click', () => { if (job) { job.cancel = true; printer.cancel?.(); $('jSub').textContent = 'Annulation…'; } else $('job').hidden = true; });

  function jobUI(title, sub, p, state) {
    const j = $('job'); j.hidden = false; j.className = 'job' + (state ? ' ' + state : '');
    $('jTitle').textContent = title; $('jSub').textContent = sub; $('jBar').style.width = (p * 100) + '%';
    $('jCancel').textContent = state ? 'OK' : 'Annuler';
    $('job').querySelector('.jicon').innerHTML = ic(state === 'done' ? 'check' : state === 'fail' ? 'info' : 'printer');
  }

  async function printDoc(d, isTest) {
    if (job || !d.pages.length) return;
    try { await printer.ensure(); renderPrinterCard(); }
    catch (e) { if (e.name !== 'NotFoundError') toast(friendly(e)); return; }
    const sheets = LP.buildSheets(d), copies = isTest ? 1 : d.opt.copies, total = sheets.length * copies;
    const paper = LP.PAPERS[d.opt.paper];
    job = { cancel: false };
    updateSummary();
    LP.platform.keepAwake(S.awake);
    const title = isTest ? 'Page de test' : docName();
    let done = 0, status = 'ok', err = null;
    jobUI(title, 'Préparation…', 0);
    try {
      outer: for (let c = 0; c < copies; c++) for (let i = 0; i < sheets.length; i++) {
        if (job.cancel) { status = 'cancel'; break outer; }
        const label = `Feuille ${i + 1} sur ${sheets.length}${copies > 1 ? ` · copie ${c + 1}/${copies}` : ''}`;
        jobUI(title, label + ' · préparation', done / total);
        const r = await LP.composeSheet(d, sheets[i], i, sheets.length, 1, true, S);
        const headW = paper.roll ? r.w : Math.round(S.headMm * S.dpmm / 8) * 8;
        const f = LP.encode.fitHead(r.bits, r.w, r.h, headW, S.align);
        const o = { dpmm: +S.dpmm, pageMode: !paper.roll, feedMm: 12, density: Math.max(1, Math.min(15, S.density + Math.round(d.opt.dark / 10))), labelMm: 0 };
        const chunks = [];
        if (S.protocol === 'tspl') chunks.push(LP.encode.tspl(f.bits, f.w, f.h, o));
        else { // group whole commands into writes of ~48 KB, so a job can stop between them
          let curr = [], size = 0;
          for (const part of LP.encode.escposParts(f.bits, f.w, f.h, o)) {
            if (size + part.length > 48000 && curr.length) { chunks.push(concat(curr)); curr = []; size = 0; }
            curr.push(part); size += part.length;
          }
          if (curr.length) chunks.push(concat(curr));
        }
        const bytes = chunks.reduce((n, x) => n + x.length, 0);
        let sent = 0;
        for (const ch of chunks) {
          if (job.cancel) {
            status = 'cancel';
            if (S.protocol !== 'tspl') { try { await printer.write(ejectBytes(), S.speed); } catch { /* ignore */ } }
            break outer;
          }
          await printer.write(ch, S.speed, p => jobUI(title, label, (done + (sent + ch.length * p) / bytes) / total));
          sent += ch.length;
        }
        done++;
        jobUI(title, label, done / total);
      }
    } catch (e) { status = job.cancel ? 'cancel' : 'error'; err = e; }
    LP.platform.keepAwake(false);
    job = null;
    if (status === 'ok') { jobUI(isTest ? 'Page de test imprimée' : 'Impression terminée', `${plural(total, 'feuille')} · ${title}`, 1, 'done'); if (S.vibrate) LP.platform.vibrate([30, 60, 30]); }
    else if (status === 'cancel') jobUI('Impression annulée', `${done} sur ${total} feuilles imprimées`, done / total, 'fail');
    else jobUI("L'impression a échoué", friendly(err), done / total, 'fail');
    setTimeout(() => { if (!job) $('job').hidden = true; }, status === 'ok' ? 3500 : 7000);
    updateSummary();
    if (!isTest) await addHistory(d, sheets.length, status);
  }
  function concat(parts) { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
  function ejectBytes() { const a = [0x1b, 0x40]; for (let i = 0; i < 12; i++) a.push(0x1b, 0x4a, 255); return Uint8Array.from(a); }

  async function addHistory(d, sheets, status) {
    let thumb = '';
    try {
      const sp = LP.buildSheets(d)[0];
      const r = await LP.composeSheet(d, sp, 0, 1, 0.12, false, S, true);
      thumb = r.canvas.toDataURL('image/jpeg', 0.6);
    } catch { /* no thumbnail */ }
    await saveDoc(true);
    await LP.store.history.add({ id: uid(), name: docName(), date: Date.now(), sheets, pages: d.pages.length, status, thumb, paper: d.opt.paper, doc: { name: d.name, created: d.created, opt: { ...d.opt }, pages: d.pages.map(LP.store.strip) } });
    if (tab === 'home') renderRecents();
  }

  function testPage() {
    const p = LP.PAPERS[S.paper] || LP.PAPERS.a4, dp = 8;
    const W = Math.round((p.w - 20) * dp), H = p.roll ? Math.round(W * 0.9) : Math.round(120 * dp);
    const c = LP.canvas(W, H), g = LP.white(c);
    g.fillStyle = '#000'; g.strokeStyle = '#000'; g.lineWidth = 4; g.strokeRect(2, 2, W - 4, H - 4);
    g.textAlign = 'center';
    g.font = `700 ${Math.round(W / 9)}px system-ui, sans-serif`; g.fillText('LaserPrint', W / 2, H * 0.2);
    g.font = `400 ${Math.round(W / 26)}px system-ui, sans-serif`;
    g.fillText(`Page de test · ${S.protocol === 'tspl' ? 'TSPL' : 'ESC/POS'} · ${S.dpmm === 12 ? 300 : 203} dpi · tête ${S.headMm} mm`, W / 2, H * 0.3);
    g.fillText(printer.name, W / 2, H * 0.36);
    for (let i = 0; i < 8; i++) { const v = Math.round(255 * i / 7); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(W * 0.08 + i * W * 0.105, H * 0.45, W * 0.1, H * 0.15); }
    g.fillStyle = '#000'; g.font = `400 ${Math.round(W / 34)}px monospace`;
    g.fillText('ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789', W / 2, H * 0.72);
    g.fillText('abcdefghijklmnopqrstuvwxyz éèàçù €', W / 2, H * 0.79);
    for (let x = 0; x < W; x += 16) g.fillRect(x, H * 0.88, 8, H * 0.04);
    c.toBlob(blob => printDoc({ name: 'Test', created: Date.now(), opt: { ...defOpt(), paper: S.paper, trim: false, filter: 'mixed' }, pages: [mkPage({ blobId: 'test' + uid(), blob, w: W, h: H, kind: 'text', id: 'test' + uid() })] }, true), 'image/png');
  }

  /* =================== export / share =================== */
  const EXPORTS = [['bw', 'Noir et blanc (rendu thermique)', 'Très léger · environ 60 Ko par page'], ['light', 'Allégé', 'Niveaux de gris · environ 150 Ko par page'], ['color', 'Original couleur', 'Meilleure qualité · environ 400 Ko par page']];
  let exportMode = 'light';
  function exportSheet(kind) {
    if (!doc.pages.length) return toast('Le document est vide');
    const n = LP.buildSheets(doc).length;
    sheet('sheet', kind === 'share' ? 'Partager en PDF' : 'Enregistrer en PDF', `
      <h4>Compression</h4>
      ${radios(EXPORTS, exportMode)}
      <div class="estimate">${ic('pdf')}<span id="exEst">${plural(n, 'page')} · ${docName()}.pdf</span></div>
      <button type="button" class="wide" id="exGo">${kind === 'share' ? 'Partager' : 'Enregistrer'}</button>`,
    async (e, d) => {
      const r = e.target.closest('[data-v]');
      if (r) { exportMode = r.dataset.v; d.querySelectorAll('.opt').forEach(x => x.setAttribute('aria-checked', x === r)); return; }
      if (!e.target.closest('#exGo')) return;
      const btn = $('exGo'); btn.disabled = true;
      try {
        const blob = await LP.exportPdf(doc, exportMode, S, (i, t) => { btn.textContent = `Création du PDF… ${Math.round(i / t * 100)} %`; });
        const name = `${docName().replace(/[\\/:*?"<>|]+/g, '-')}.pdf`;
        btn.textContent = `PDF prêt · ${fmtSize(blob.size)}`;
        if (kind === 'share') await LP.platform.share(blob, name, docName());
        else { await LP.platform.save(blob, name); toast(`Enregistré · ${fmtSize(blob.size)}`); }
        d.close();
      } catch (err) { if (err?.name !== 'AbortError') toast(err?.message === 'Annulé' ? 'Enregistrement annulé' : 'Export impossible'); btn.disabled = false; btn.textContent = kind === 'share' ? 'Partager' : 'Enregistrer'; }
    });
  }
  const fmtSize = b => b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} Ko` : `${(b / 1048576).toFixed(1).replace('.', ',')} Mo`;

  /* =================== history =================== */
  const hState = { ok: ['check', 'ok', 'Imprimé'], cancel: ['stop', 'ko', 'Annulé'], error: ['info', 'ko', 'Échec'] };
  function histRow(h) {
    const [i, cls, t] = hState[h.status] || hState.ok;
    const time = new Date(h.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return `<button type="button" class="row hrow" data-h="${esc(h.id)}">
      ${h.thumb ? `<img class="thumb" src="${esc(h.thumb)}" alt="">` : `<span class="ico">${ic('file')}</span>`}
      <div class="rt"><b>${esc(h.name)}</b><small>${plural(h.sheets, 'feuille')} · ${time} · ${t}</small></div>
      <svg class="state ${cls}"><use href="#i-${i}"/></svg></button>`;
  }
  async function renderHistory() {
    const list = await LP.store.history.list();
    $('histCount').textContent = list.length ? plural(list.length, 'impression') : 'Vos impressions apparaîtront ici';
    if (!list.length) { $('historyList').innerHTML = `<div class="empty">${ic('history')}<b>Aucune impression pour l'instant</b><span>Chaque document imprimé est gardé ici pour le réimprimer ou le partager.</span></div>`; return; }
    const groups = new Map();
    const today = new Date().toDateString(), yest = new Date(Date.now() - 864e5).toDateString();
    for (const h of list) {
      const ds = new Date(h.date).toDateString();
      const label = ds === today ? "Aujourd'hui" : ds === yest ? 'Hier' : new Date(h.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(h);
    }
    $('historyList').innerHTML = [...groups].map(([l, hs]) => `<p class="day">${esc(l)}</p><div class="card list">${hs.map(histRow).join('')}</div>`).join('');
  }
  $('historyList').addEventListener('click', e => { const r = e.target.closest('[data-h]'); if (r) histMenu(r.dataset.h); });
  $('histMore').addEventListener('click', () => sheet('sheet', 'Historique', `<div class="opts"><button type="button" class="opt danger" data-m="clear"><span class="ico">${ic('trash')}</span><span>Effacer tout l'historique</span></button></div>`,
    async (e, d) => {
      if (!e.target.closest('[data-m]')) return; d.close();
      if (await popup({ title: "Effacer l'historique ?", text: 'Les documents imprimés ne pourront plus être réimprimés.', ok: 'Effacer', danger: true })) { await LP.store.history.clear(); renderHistory(); toast('Historique effacé'); }
    }));

  async function histMenu(id) {
    const h = (await LP.store.history.list()).find(x => x.id === id); if (!h) return;
    sheet('sheet', h.name, `<div class="opts">
      <button type="button" class="opt" data-m="open"><span class="ico">${ic('file')}</span><span>Ouvrir<small>${plural(h.pages, 'page')} · ${new Date(h.date).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</small></span></button>
      <button type="button" class="opt" data-m="print"><span class="ico">${ic('printer')}</span><span>Réimprimer</span></button>
      <button type="button" class="opt" data-m="share"><span class="ico">${ic('share')}</span><span>Partager en PDF</span></button>
      <button type="button" class="opt danger" data-m="del"><span class="ico">${ic('trash')}</span><span>Supprimer de l'historique</span></button></div>`,
    async (e, d) => {
      const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
      d.close();
      if (m === 'del') { await LP.store.history.remove(id); renderHistory(); renderRecents(); toast('Supprimé'); return; }
      if (doc.pages.length && doc.id !== h.doc.id && !(await popup({ title: 'Remplacer le document en cours ?', text: `« ${docName()} » sera fermé.`, ok: 'Remplacer' }))) return;
      const pages = await LP.store.loadPages(h.doc.pages);
      if (!pages.length) { toast('Les pages de ce document ne sont plus disponibles'); return; }
      doc = { id: uid(), name: h.doc.name || h.name, created: h.doc.created || h.date, opt: { ...defOpt(), ...h.doc.opt }, pages };
      await saveDoc(true);
      if (m === 'open') showViewer();
      if (m === 'print') { showViewer(); printDoc(doc, false); }
      if (m === 'share') { showViewer(); exportSheet('share'); }
    });
  }

  /* =================== settings =================== */
  const HEADS = [[216, '216 mm', 'Imprimantes A4 (C80, M08F…)'], [210, '210 mm'], [104, '104 mm', 'Étiquettes 4 pouces'], [72, '72 mm', 'Rouleaux 80 mm'], [48, '48 mm', 'Rouleaux 58 mm']];
  const SPEEDS = [['fast', 'Rapide'], ['normal', 'Normale'], ['safe', 'Sûre', "Si l'impression se coupe en route"]];
  const PROTOS = [['escpos', 'ESC/POS', 'La plupart des imprimantes (dont la C80)'], ['tspl', 'TSPL', "Imprimantes d'étiquettes"]];
  const DPI = [[8, '203 dpi', 'La plupart des modèles'], [12, '300 dpi', 'Modèles haute définition']];
  const THEMES = [['auto', 'Automatique', 'Suit le thème du téléphone'], ['light', 'Clair'], ['dark', 'Sombre']];
  const ALIGNS = [['center', 'Centré'], ['left', 'À gauche']];

  async function renderSettings() {
    const on = printer.connected, nh = (await LP.store.history.list()).length;
    const row = (a, t, v, sub = '') => `<button type="button" class="row" data-s="${a}"><div class="rt"><b>${t}</b><small class="${v ? 'val' : ''}">${esc(v || sub)}</small></div></button>`;
    const sw = (k, t, s) => `<label class="row"><div class="rt"><b>${t}</b>${s ? `<small>${s}</small>` : ''}</div><input type="checkbox" class="sw" data-sk="${k}" ${S[k] ? 'checked' : ''}></label>`;
    $('settingsList').innerHTML = `
      <h2 class="sub">Imprimante</h2>
      <div class="card list">
        <div class="row"><span class="ico">${ic('printer')}</span><div class="rt"><b>${esc(printer.device ? printer.name : 'Aucune imprimante')}</b><small class="${on ? 'val' : ''}">${on ? 'Connectée' : printer.device ? 'Hors ligne' : 'Non associée'}</small></div><button type="button" class="pill" data-s="connect">${on ? 'Changer' : 'Connecter'}</button></div>
        ${row('test', 'Page de test', '', 'Vérifie le langage, la largeur et la noirceur')}
        ${printer.device ? `<button type="button" class="row" data-s="forget"><div class="rt"><b class="red">Oublier l'imprimante</b></div></button>` : ''}
      </div>
      <h2 class="sub">Connexion et papier</h2>
      <div class="card list">
        ${row('protocol', "Langage de l'imprimante", lbl(PROTOS, S.protocol))}
        ${row('dpmm', 'Résolution', lbl(DPI, S.dpmm))}
        ${row('headMm', "Largeur de la tête d'impression", lbl(HEADS, S.headMm))}
        ${row('align', 'Position du papier', lbl(ALIGNS, S.align))}
        ${row('speed', "Vitesse d'envoi", lbl(SPEEDS, S.speed))}
        <div class="row col"><div class="rt"><b>Densité d'impression</b><small>Niveau ${S.density} sur 15 · imprimantes TSPL</small></div><input type="range" min="1" max="15" value="${S.density}" data-sk="density"></div>
      </div>
      <h2 class="sub">Préférences</h2>
      <div class="card list">
        ${row('theme', 'Thème', lbl(THEMES, S.theme))}
        ${row('paper', 'Format par défaut', LP.PAPERS[S.paper].name)}
        ${row('filter', 'Rendu par défaut', lbl(FILTERS, S.filter))}
        ${row('margin', 'Marges par défaut', lbl(MARGINS, S.margin))}
        ${sw('vibrate', 'Vibrer à la fin', 'Quand une impression est terminée')}
        ${sw('awake', "Garder l'écran allumé", 'Pendant une impression')}
        ${window.ThermikNative?.setNotifications ? `<label class="row"><div class="rt"><b>Notifications</b><small>Nouveautés et mises à jour</small></div><input type="checkbox" class="sw" id="notifSw" ${notifOn() ? 'checked' : ''}></label>` : ''}
      </div>
      <h2 class="sub">Stockage</h2>
      <div class="card list">
        <button type="button" class="row" data-s="clearHist"><div class="rt"><b>Historique</b><small>${plural(nh, 'impression')} gardée${nh > 1 ? 's' : ''} · touchez pour effacer</small></div></button>
      </div>
      <h2 class="sub">Assistance</h2>
      <div class="card list">
        ${row('log', 'Journal Bluetooth', '', "À envoyer si l'imprimante n'est pas reconnue")}
        <button type="button" class="row" data-s="update"><div class="rt"><b>LaserPrint by Shams</b><small>Version ${esc(appVersion())} · touchez pour rechercher une mise à jour</small></div></button>
      </div>`;
    $('settingsList').querySelectorAll('input[type=range]').forEach(fillRange);
  }
  $('settingsList').addEventListener('click', async e => {
    const a = e.target.closest('[data-s]')?.dataset.s; if (!a) return;
    const set = (k, arr, title) => choose(title, arr, S[k], v => { S[k] = typeof DEF[k] === 'number' ? +v : v; saveS(); if (k === 'theme') applyTheme(); renderSettings(); prevCache.clear(); });
    if (a === 'connect') connect(printer.connected);
    if (a === 'test') testPage();
    if (a === 'update') checkUpdate(true);
    if (a === 'forget') { printer.disconnect(); S.deviceId = ''; S.deviceName = ''; saveS(); renderSettings(); renderPrinterCard(); toast('Imprimante oubliée'); }
    if (a === 'protocol') set('protocol', PROTOS, "Langage de l'imprimante");
    if (a === 'dpmm') set('dpmm', DPI, 'Résolution');
    if (a === 'headMm') set('headMm', HEADS, "Largeur de la tête d'impression");
    if (a === 'align') set('align', ALIGNS, 'Position du papier');
    if (a === 'speed') set('speed', SPEEDS, "Vitesse d'envoi");
    if (a === 'theme') set('theme', THEMES, 'Thème');
    if (a === 'paper') set('paper', PAPER_OPTS(), 'Format par défaut');
    if (a === 'filter') set('filter', FILTERS, 'Rendu par défaut');
    if (a === 'margin') set('margin', MARGINS, 'Marges par défaut');
    if (a === 'clearHist' && await popup({ title: "Effacer l'historique ?", ok: 'Effacer', danger: true })) { await LP.store.history.clear(); renderSettings(); toast('Historique effacé'); }
    if (a === 'log') sheet('sheet', 'Journal Bluetooth', `<pre style="white-space:pre-wrap;word-break:break-all;font:12.5px/1.5 ui-monospace,monospace;background:var(--field);border-radius:18px;padding:14px;max-height:55dvh;overflow:auto;margin:0;-webkit-user-select:text;user-select:text">${esc(logLines().join('\n') || '(vide pour le moment : connectez une imprimante)')}</pre><button type="button" class="wide" id="copyLog">Copier le journal</button>`,
      async ev => { if (ev.target.closest('#copyLog')) { try { await navigator.clipboard.writeText(logLines().join('\n')); toast('Journal copié'); } catch { toast('Sélectionnez le texte pour le copier'); } } });
  });
  $('settingsList').addEventListener('input', e => {
    if (e.target.id === 'notifSw') { setNotif(e.target.checked); return; }
    const k = e.target.dataset.sk; if (!k) return;
    S[k] = e.target.type === 'checkbox' ? e.target.checked : +e.target.value; saveS();
    if (e.target.type === 'range') { fillRange(e.target); e.target.closest('.row').querySelector('small').textContent = `Niveau ${S.density} sur 15 · imprimantes TSPL`; }
  });

  /* =================== shared with editor.js =================== */
  LP.ui = {  // getters keep `doc` and `specs` live for editor.js
    $, esc, ic, toast, popup, sheet, choose, push, pop, stack, fillRange,
    get doc() { return doc; }, saveDoc, touched, mkPage, addPages, toBlob, refreshViewer, showViewer, deletePages, addMenu,
    get specs() { return specs; }, get mode() { return mode; }, S, FILTERS, printer, previewCache: prevCache,
  };

  /* =================== updates (Android app, from the GitHub releases) =================== */
  // published by pushing dist/latest.json and dist/LaserPrint.apk to the GitHub repository
  const DIST = 'https://raw.githubusercontent.com/Moushamir/LaserPrint/main/dist/';
  const appVersion = () => { try { return window.ThermikNative?.version?.() || '2.1.0'; } catch { return '2.1.0'; } };
  const verNum = v => String(v || '').replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  function isNewer(a, b) {
    const x = verNum(a), y = verNum(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  }
  let updating = false;
  async function checkUpdate(manual) {
    const N = window.ThermikNative;
    if (!N?.installUpdate) { if (manual) toast("Les mises à jour se font depuis l'appli Android"); return; }
    if (updating) return;
    const kv = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
    if (!manual && Date.now() - (+kv('lp.updCheck') || 0) < 6 * 3600e3) return;
    if (manual) toast('Recherche de mise à jour…');
    let rel;
    try {
      const r = await fetch(`${DIST}latest.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      rel = await r.json();
    } catch { if (manual) toast('Vérification impossible : êtes-vous connecté à Internet ?'); return; }
    kv('lp.updCheck', String(Date.now()));
    const cur = appVersion(), tag = String(rel.version || ''), ver = tag.replace(/^v/i, '');
    const apk = rel.apk && /^[\w.-]+\.apk$/i.test(rel.apk) ? { browser_download_url: DIST + rel.apk, size: +rel.size || 0 } : null;
    if (!apk || !isNewer(tag, cur)) { if (manual) toast(`LaserPrint est à jour (version ${cur})`); return; }
    let later = {}; try { later = JSON.parse(kv('lp.updLater') || '{}'); } catch { /* ignore */ }
    if (!manual && later.tag === tag && Date.now() < later.until) return;
    const notes = String(rel.notes || '').replace(/\r/g, '').replace(/[#*_`>]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    const ok = await popup({
      title: `Mise à jour ${ver} disponible`,
      text: `Vous avez la version ${cur}.` + (notes ? `\n\n${notes.length > 600 ? notes.slice(0, 600) + '…' : notes}` : ''),
      ok: 'Mettre à jour', cancel: 'Plus tard',
    });
    if (!ok) { kv('lp.updLater', JSON.stringify({ tag, until: Date.now() + 3 * 86400e3 })); return; }
    updating = true;
    const dl = p => { jobUI('Mise à jour', `Version ${ver} · téléchargement ${Math.round(p * 100)} %`, p); $('jCancel').textContent = 'Masquer'; };
    dl(0);
    LP.platform.onUpdate = e => {
      if (e.t === 'upd') dl(e.p);
      else if (e.t === 'updok') { updating = false; jobUI('Mise à jour prête', "Touchez « Mettre à jour » dans la fenêtre d'Android", 1, 'done'); }
      else if (e.t === 'upderr') { updating = false; jobUI('La mise à jour a échoué', e.msg || 'Réessayez plus tard', 0, 'fail'); }
    };
    try { N.installUpdate(apk.browser_download_url, apk.size || 0); }
    catch (err) { updating = false; jobUI('La mise à jour a échoué', String(err.message || err), 0, 'fail'); }
  }

  /* =================== news: messages published in dist/news.json =================== */
  const notifOn = () => { try { return !!window.ThermikNative?.notificationsOn?.(); } catch { return false; } };
  function setNotif(on) {
    try { localStorage.setItem('lp.notifAsked', '1'); } catch { /* ignore */ }
    try { window.ThermikNative?.setNotifications?.(on); } catch { /* older app */ }
  }
  LP.platform.onNotif = e => { const el = $('notifSw'); if (el) el.checked = !!e.ok; if (!e.ok) toast('Notifications refusées : activez-les dans les paramètres Android'); };
  function openLink(url) {
    if (!/^(https?:|market:)/i.test(url)) return;
    if (LP.platform.native) location.href = url; else window.open(url, '_blank', 'noopener');
  }
  async function checkNews() {
    if (updating || $('popup').open) return;
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem('lp.newsSeen') || '[]'); } catch { /* ignore */ }
    let list = [];
    try {
      const r = await fetch(`${DIST}news.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) list = (await r.json()).messages || [];
    } catch { return; }
    const today = new Date(), day = d => { const [y, m, dd] = String(d).split('-').map(Number); return new Date(y, m - 1, dd); };
    const m = list.find(x => x && x.id && !seen.includes(x.id) && (!x.start || day(x.start) <= today) && (!x.end || today < new Date(day(x.end).getTime() + 864e5)));
    if (!m || $('popup').open) return;
    seen.push(m.id);
    try { localStorage.setItem('lp.newsSeen', JSON.stringify(seen.slice(-100))); } catch { /* ignore */ }
    try { window.ThermikNative?.markSeen?.('msg:' + m.id); } catch { /* older app */ }
    const image = /^https:\/\//i.test(m.image || '') ? m.image : '';
    const ok = await popup({ title: String(m.title || 'LaserPrint'), text: String(m.text || ''), image, ok: m.url ? String(m.button || 'Découvrir') : 'OK', cancel: m.url ? 'Fermer' : null });
    if (ok && m.url) openLink(String(m.url));
  }
  async function askNotifOnce() {
    const N = window.ThermikNative;
    if (!N?.setNotifications || updating || $('popup').open) return;
    try { if (localStorage.getItem('lp.notifAsked')) return; } catch { return; }
    if (notifOn()) { setNotif(true); return; }
    const ok = await popup({ title: 'Rester informé ?', text: "Recevez une notification quand une mise à jour ou une nouveauté de LaserPrint est disponible.", ok: 'Activer', cancel: 'Non merci' });
    setNotif(ok);
  }
  async function startupChecks() {
    await checkUpdate(false);
    await checkNews();
    await askNotifOnce();
  }

  /* =================== boot =================== */
  (async () => {
    showTab('home');
    const saved = await LP.store.loadDoc();
    if (saved && saved.pages) { doc = Object.assign(newDoc(), saved); doc.opt = { ...defOpt(), ...saved.opt }; }
    renderHome();
    if (S.deviceId) printer.restore(S.deviceId, S.deviceName).then(ok => { if (ok) toast(`Reconnectée à ${printer.name}`); renderPrinterCard(); });
    setTimeout(startupChecks, 2500);
    if (!LP.platform.native && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
})();
