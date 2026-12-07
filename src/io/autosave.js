// Keeps a recovery copy of the open project in the browser database, so work survives crashes.
const DB = 'codexus-pixel';
const STORE = 'recovery';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r && r.result);
    t.onerror = () => reject(t.error);
  });
}

export async function saveRecovery(blob, meta) {
  try { await tx('readwrite', (s) => s.put({ blob, meta, time: Date.now() }, 'last')); } catch { /* storage may be unavailable */ }
}

export async function loadRecovery() {
  try { return await tx('readonly', (s) => s.get('last')); } catch { return null; }
}

export async function clearRecovery() {
  try { await tx('readwrite', (s) => s.delete('last')); } catch { /* ignore */ }
}
