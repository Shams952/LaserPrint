/* LaserPrint — local storage: IndexedDB for page images, the current document and the history. */
(function () {
  const LP = window.LP = window.LP || {};
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('leyprint', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('blob'); r.result.createObjectStore('kv'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode), s = t.objectStore(store);
      let out; const r = fn(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
    });
  }
  const db = {
    get: (store, k) => tx(store, 'readonly', s => s.get(k)).catch(() => undefined),
    put: (store, k, v) => tx(store, 'readwrite', s => s.put(v, k)).catch(e => console.warn('db.put', e)),
    del: (store, k) => tx(store, 'readwrite', s => s.delete(k)).catch(() => {}),
    keys: store => tx(store, 'readonly', s => s.getAllKeys()).catch(() => []),
  };

  // page objects keep their Blob in memory; on disk only blobId is referenced
  const strip = p => { const { blob, ...rest } = p; return rest; };
  async function saveDoc(doc) { await db.put('kv', 'doc', { ...doc, pages: doc.pages.map(strip) }); }
  async function loadPages(pages) {
    const out = [];
    for (const p of pages) { const blob = await db.get('blob', p.blobId); if (blob) out.push({ ...p, blob }); }
    return out;
  }
  async function loadDoc() {
    const d = await db.get('kv', 'doc');
    if (!d) return null;
    d.pages = await loadPages(d.pages || []);
    return d;
  }
  async function putBlob(blob) {
    const id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    await db.put('blob', id, blob);
    return id;
  }

  const history = {
    async list() { return (await db.get('kv', 'history')) || []; },
    async add(entry, max = 30) {
      const list = await history.list();
      list.unshift(entry);
      await db.put('kv', 'history', list.slice(0, max));
      await gc();
    },
    async remove(id) { await db.put('kv', 'history', (await history.list()).filter(e => e.id !== id)); await gc(); },
    async clear() { await db.put('kv', 'history', []); await gc(); },
  };

  // deletes images no longer used by the current document or the history
  async function gc() {
    const used = new Set();
    const d = await db.get('kv', 'doc');
    (d?.pages || []).forEach(p => used.add(p.blobId));
    for (const e of (await db.get('kv', 'history')) || []) (e.doc?.pages || []).forEach(p => used.add(p.blobId));
    for (const k of await db.keys('blob')) if (!used.has(k)) await db.del('blob', k);
  }

  LP.store = { db, saveDoc, loadDoc, loadPages, putBlob, history, gc, strip };
})();
