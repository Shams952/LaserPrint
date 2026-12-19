/* LaserPrint — phone integration: share sheet, save to device, clipboard, vibration.
   Uses the Android app's bridge (window.ThermikNative) when present, browser APIs otherwise. */
(function () {
  const LP = window.LP = window.LP || {};
  const N = window.ThermikNative;
  const waiters = [];

  // events from the Android app that are not printer events
  window.ThermikNativeEvent = (s, e) => {
    e = e || JSON.parse(s);
    if (e.t === 'upd' || e.t === 'updok' || e.t === 'upderr') { LP.platform.onUpdate?.(e); return; }
    if (e.t === 'notif') { LP.platform.onNotif?.(e); return; }
    if (e.t === 'saved') { const w = waiters.shift(); w && (e.ok ? w.res(e.name) : w.rej(new Error(e.msg || 'Annulé'))); }
  };

  const b64 = blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  LP.platform = {
    native: !!N,
    async share(blob, name, title) {
      if (N?.shareFile) { N.shareFile(name, blob.type, await b64(blob), title || name); return true; }
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: title || name }); return true; }
      download(blob, name); return true;
    },
    async save(blob, name) {
      if (N?.saveFile) {
        const data = await b64(blob);
        return new Promise((res, rej) => { waiters.push({ res, rej }); N.saveFile(name, blob.type, data); });
      }
      download(blob, name); return name;
    },
    async clipboard() {
      if (N?.getClipboardText) return N.getClipboardText() || '';
      try { return await navigator.clipboard.readText(); } catch { return ''; }
    },
    vibrate(p) { try { navigator.vibrate?.(p); } catch { /* not allowed */ } },
    keepAwake(on) { try { N?.keepScreenOn?.(!!on); } catch { /* older app */ } },
  };
})();
