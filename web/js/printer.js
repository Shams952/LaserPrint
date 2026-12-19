/* LaserPrint — printer link (native Android bridge, or Web Bluetooth in a browser) and encoders (ESC/POS, TSPL). */
(function () {
  const u = s => s.length === 4 ? `0000${s}-0000-1000-8000-00805f9b34fb` : s;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* =====================================================================
     1. Native link — inside the Thermik Android app (window.ThermikNative).
        Handles classic Bluetooth (SPP) and BLE printers.
     ===================================================================== */
  class NativePrinter extends EventTarget {
    constructor(N) {
      super();
      this.N = N; this.native = true;
      this.device = null; this._on = false; this.logLines = [];
      this.jobs = new Map(); this.scanH = null; this.connWait = null;
      this.chooser = null; // set by the interface: () => Promise<{id,name}>
      const prev = window.ThermikNativeEvent;
      window.ThermikNativeEvent = s => { const e = JSON.parse(s); if (!this._event(e)) prev?.(s, e); };
    }
    get supported() { return true; }
    get connected() { return this._on; }
    get name() { return this.device?.name || 'Imprimante'; }

    log(...a) {
      const line = `${new Date().toLocaleTimeString()}  ${a.join(' ')}`;
      this.logLines.push(line); if (this.logLines.length > 400) this.logLines.shift();
      this.dispatchEvent(new CustomEvent('log', { detail: line }));
    }
    emit() { this.dispatchEvent(new Event('change')); }

    _event(e) {
      if (!['log', 'dev', 'scanend', 'scanerr', 'conn', 'drop', 'prog', 'done', 'err'].includes(e.t)) return false;
      switch (e.t) {
        case 'log': this.log(e.msg); break;
        case 'dev': this.scanH?.dev?.(e); break;
        case 'scanend': this.scanH?.end?.(); break;
        case 'scanerr': this.scanH?.err?.(e.msg); break;
        case 'conn': {
          const w = this.connWait; this.connWait = null;
          if (e.ok) { this._on = true; this.device = { id: e.address, name: e.name, kind: e.kind }; this.emit(); w?.res(); }
          else { this._on = false; this.emit(); w?.rej(Object.assign(new Error(e.msg), { name: 'NetworkError' })); }
          break;
        }
        case 'drop': this._on = false; this.emit(); break;
        case 'prog': this.jobs.get(e.id)?.prog(e.p); break;
        case 'done': { const j = this.jobs.get(e.id); this.jobs.delete(e.id); this._on = true; this.emit(); j?.res(); break; }
        case 'err': { const j = this.jobs.get(e.id); this.jobs.delete(e.id); this._on = this.N.isConnected(); this.emit(); j?.rej(new Error(e.msg)); break; }
      }
      return true;
    }

    scan(handlers) { this.scanH = handlers; this.N.startScan(); }
    stopScan() { this.scanH = null; this.N.stopScan(); }

    connectTo(d) {
      this.device = { id: d.id, name: d.name };
      this.emit();
      return new Promise((res, rej) => { this.connWait = { res, rej }; this.N.connect(d.id, 'auto'); });
    }
    async choose() {
      if (!this.chooser) throw new Error('Pas de sélecteur');
      const d = await this.chooser();
      await this.connectTo(d);
    }
    async restore(id, name) {
      if (!id) return false;
      this.device = { id, name: name || 'Imprimante' }; this.emit();
      try { await this.connectTo(this.device); return true; } catch { return false; }
    }
    async ensure() {
      if (this.connected) return;
      if (this.device) await this.connectTo(this.device); else await this.choose();
    }
    disconnect() { this.N.disconnect(); this._on = false; this.device = null; this.emit(); }
    cancel() { try { this.N.cancel(); } catch { /* older app */ } }

    write(bytes, speed = 'normal', onProgress) {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      const id = Math.random().toString(36).slice(2);
      return new Promise((res, rej) => {
        this.jobs.set(id, { res, rej, prog: p => onProgress && onProgress(p) });
        this.N.write(id, btoa(bin), speed);
      });
    }
  }

  /* =====================================================================
     2. Web Bluetooth link — when Thermik runs in Chrome (BLE printers only).
     ===================================================================== */
  const SERVICES = [
    '18f0', 'ff00', 'ae30', 'ae00', 'fee7', 'ffe0', 'fff0', 'ff80', 'abf0', 'af30', 'ffb0', 'ffd0', 'ff10', 'fe9a',
    '49535343-fe7d-4ae5-8fa9-9fafd205e455', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  ].map(u);
  const PREFERRED = [
    '2af1', 'ff02', 'ae01', 'ffe1', 'fff2', 'abf1', 'ae81',
    '49535343-8841-43f4-a8d4-ecbe34729bb3', 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  ].map(u);
  const SPEED = { fast: [180, 4], normal: [100, 14], safe: [20, 25] };

  class WebPrinter extends EventTarget {
    constructor() { super(); this.device = null; this.char = null; this.logLines = []; }
    cancel() { }
    get supported() { return !!navigator.bluetooth; }
    get connected() { return !!(this.device && this.device.gatt.connected && this.char); }
    get name() { return this.device?.name || 'Imprimante'; }
    log(...a) {
      const line = `${new Date().toLocaleTimeString()}  ${a.join(' ')}`;
      this.logLines.push(line); if (this.logLines.length > 400) this.logLines.shift();
      this.dispatchEvent(new CustomEvent('log', { detail: line }));
    }
    emit() { this.dispatchEvent(new Event('change')); }

    async choose() {
      if (!this.supported) throw new Error('Bluetooth web non disponible dans ce navigateur.');
      const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
      await this.attach(device);
    }
    async restore(id) {
      if (!id || !navigator.bluetooth?.getDevices) return false;
      try {
        const d = (await navigator.bluetooth.getDevices()).find(x => x.id === id);
        if (!d) return false;
        this.device = d; this.emit(); await this.attach(d); return true;
      } catch (e) { this.log('Reconnexion auto impossible :', e.message); return false; }
    }
    async attach(device) {
      if (this.device && this.device !== device) this.device.removeEventListener('gattserverdisconnected', this._onDrop);
      this.device = device;
      this._onDrop = () => { this.char = null; this.log('Déconnectée.'); this.emit(); };
      device.addEventListener('gattserverdisconnected', this._onDrop);
      this.log(`Connexion à « ${device.name || 'sans nom'} »…`);
      const server = await device.gatt.connect();
      const writable = [];
      for (const s of await server.getPrimaryServices()) {
        this.log('Service', s.uuid);
        let chars = [];
        try { chars = await s.getCharacteristics(); } catch { continue; }
        for (const c of chars) {
          const p = c.properties;
          this.log('   ↳', c.uuid, `[${['read', 'write', 'writeWithoutResponse', 'notify'].filter(k => p[k]).join(',')}]`);
          if (p.write || p.writeWithoutResponse) writable.push(c);
        }
      }
      if (!writable.length) { device.gatt.disconnect(); throw new Error("Aucun canal d'impression trouvé. Copiez le journal Bluetooth pour diagnostic."); }
      const rank = c => { const i = PREFERRED.indexOf(c.uuid); return i < 0 ? 99 : i; };
      writable.sort((a, b) => rank(a) - rank(b) || (b.properties.writeWithoutResponse - a.properties.writeWithoutResponse));
      this.char = writable[0];
      this.log('Canal choisi :', this.char.uuid);
      this.emit();
    }
    async ensure() { if (this.connected) return; if (!this.device) await this.choose(); else await this.attach(this.device); }
    disconnect() { if (this.device?.gatt.connected) this.device.gatt.disconnect(); this.char = null; this.device = null; this.emit(); }
    async write(bytes, speed = 'normal', onProgress) {
      await this.ensure();
      const [size, gap] = SPEED[speed] || SPEED.normal, c = this.char;
      const noResp = c.properties.writeWithoutResponse && speed !== 'safe' || !c.properties.write;
      this.log(`Envoi de ${bytes.length} octets`);
      for (let i = 0; i < bytes.length; i += size) {
        const chunk = bytes.subarray(i, i + size);
        if (noResp) await (c.writeValueWithoutResponse ? c.writeValueWithoutResponse(chunk) : c.writeValue(chunk));
        else await (c.writeValueWithResponse ? c.writeValueWithResponse(chunk) : c.writeValue(chunk));
        if (gap) await sleep(gap);
        onProgress && onProgress(Math.min(1, (i + size) / bytes.length));
      }
    }
  }

  /* =====================================================================
     3. Encoders. bits = Uint8Array(w*h), 1 = black dot.
     ===================================================================== */
  function pack(bits, w, h, invert) {
    const bpr = Math.ceil(w / 8), out = new Uint8Array(bpr * h);
    if (invert) out.fill(0xff);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (bits[y * w + x]) out[y * bpr + (x >> 3)] ^= 0x80 >> (x & 7);
    }
    return { data: out, bpr };
  }
  function concat(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  const ascii = s => new TextEncoder().encode(s);
  const blankRow = (bits, w, y) => { for (let x = y * w, e = x + w; x < e; x++) if (bits[x]) return false; return true; };

  // ESC/POS raster (GS v 0). Runs of blank rows become paper feeds (ESC J), which makes A4 pages much faster to send.
  // Places the sheet on the print head: pads (centred or left) or crops to the head width.
  function fitHead(bits, w, h, headW, align) {
    if (headW === w) return { bits, w, h };
    const out = new Uint8Array(headW * h);
    const off = align === 'left' ? 0 : Math.round((headW - w) / 2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const X = x + off; if (X >= 0 && X < headW && bits[y * w + x]) out[y * headW + X] = 1;
    }
    return { bits: out, w: headW, h };
  }

  function escpos(bits, w, h, o) { return concat(escposParts(bits, w, h, o)); }

  // Same as escpos() but returns complete commands one by one, so a job can stop cleanly between two of them.
  function escposParts(bits, w, h, o) {
    const { data, bpr } = pack(bits, w, h, false);
    const parts = [Uint8Array.of(0x1b, 0x40)];
    const feed = n => { while (n > 0) { const k = Math.min(255, n); parts.push(Uint8Array.of(0x1b, 0x4a, k)); n -= k; } };
    let y = 0;
    while (y < h) {
      let e = y;
      while (e < h && blankRow(bits, w, e)) e++;
      if (e - y >= 24 || e === h) { feed(e - y); y = e; continue; }
      // ink run: up to 240 rows, stopping before a long blank gap
      let end = y, blanks = 0;
      while (end < h && end - y < 240) {
        if (blankRow(bits, w, end)) { if (++blanks >= 24) { end -= blanks - 1; break; } } else blanks = 0;
        end++;
      }
      const n = Math.max(1, end - y);
      parts.push(Uint8Array.of(0x1d, 0x76, 0x30, 0x00, bpr & 255, bpr >> 8, n & 255, n >> 8));
      parts.push(data.subarray(y * bpr, (y + n) * bpr));
      y += n;
    }
    if (!o.pageMode) feed(Math.round((o.feedMm || 0) * o.dpmm));
    return parts;
  }

  // TSPL (label printers): one BITMAP per job, 0 = black dot.
  function tspl(bits, w, h, o) {
    const { data, bpr } = pack(bits, w, h, true);
    const wmm = (bpr * 8 / o.dpmm).toFixed(1);
    const fixed = o.pageMode || o.labelMm > 0;
    const hmm = o.pageMode ? Math.round(h / o.dpmm) : o.labelMm > 0 ? o.labelMm : Math.ceil(h / o.dpmm);
    const gap = o.labelMm > 0 && !o.pageMode ? '2 mm,0 mm' : '0 mm,0 mm';
    const head = ascii(`SIZE ${wmm} mm,${hmm} mm\r\nGAP ${gap}\r\nDIRECTION 0,0\r\nDENSITY ${o.density}\r\nCLS\r\nBITMAP 0,0,${bpr},${h},0,`);
    const tail = ascii(`\r\nPRINT 1,1\r\n` + (fixed || !o.feedMm ? '' : `FEED ${Math.round(o.feedMm * o.dpmm)}\r\n`));
    return concat([head, data, tail]);
  }

  window.LP = window.LP || {};
  Object.assign(window.LP, {
    Printer: window.ThermikNative ? function () { return new NativePrinter(window.ThermikNative); } : WebPrinter,
    encode: { escpos, tspl, escposParts, fitHead },
  });
})();
