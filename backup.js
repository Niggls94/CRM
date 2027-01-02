/* Verschlüsselte Sicherung: AES-256-GCM, Schlüssel aus dem Sicherungs-Passwort (PBKDF2, 600.000 Runden).
   Aufbau: Kennung | Salt | Runden | Sicherungs-ID | Blöcke (Länge, IV, Inhalt). Block 0 = Daten, danach je Datei ein Block. */
import { S, DATA, local, tx, blob, reloadOthers } from './db.js';
import { tick } from './util.js';
const MAGIC = new TextEncoder().encode('MTICRM1\n'), ITER = 600000, HEAD = 8 + 16 + 4 + 16;
export async function derive(pw, salt, iter = ITER) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Merkt sich den Schlüssel (nicht das Passwort) auf diesem Gerät, damit die Sicherung mit einem Tipp geht. */
export async function setPassword(pw, salt = crypto.getRandomValues(new Uint8Array(16)), iter = ITER) {
  const key = await derive(pw, salt, iter), iv = crypto.getRandomValues(new Uint8Array(12));
  const check = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, MAGIC);
  await local.set('backupKey', { key, salt, iter, iv, check });
}
export async function checkPassword(pw) {
  const b = await local.get('backupKey'); if (!b) return false;
  try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.iv }, await derive(pw, b.salt, b.iter), b.check); return true; } catch { return false; }
}
const u32 = v => { const d = new DataView(new ArrayBuffer(4)); d.setUint32(0, v); return new Uint8Array(d.buffer); };
const cat = (...a) => { const r = new Uint8Array(a.reduce((x, y) => x + y.length, 0)); let p = 0; for (const u of a) { r.set(u, p); p += u.length; } return r; };

/** Schreibt eine verschlüsselte Datei: Block 0 = Daten, danach je Datei-Inhalt ein Block. */
export async function writeBox(magic, meta, files, progress = () => { }) {
  const b = await local.get('backupKey'); if (!b) throw new Error('Bitte zuerst ein Sicherungs-Passwort festlegen.');
  const head = cat(new TextEncoder().encode(magic), b.salt, u32(b.iter), crypto.getRandomValues(new Uint8Array(16))), parts = [head]; let n = 0;
  const chunk = async data => {
    const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: cat(head, u32(n++)) }, b.key, data));
    parts.push(new Blob([u32(ct.length), iv, ct]));
  };
  await chunk(new TextEncoder().encode(JSON.stringify(meta)));
  for (const [i, id] of files.entries()) { await chunk(await blob(id)); if (i % 5 === 0) { progress(i / files.length); await tick(); } }
  return new Blob(parts, { type: 'application/octet-stream' });
}
export async function createBackup(progress = () => { }) {
  const ids = new Set(await tx('blobs', 'readonly', t => t.objectStore('blobs').getAllKeys()));
  const files = [...S.files.values()].filter(f => ids.has(f.id)).map(f => f.id);
  const stores = Object.fromEntries([...DATA, 'purged'].map(s => [s, [...S[s].values()]]));
  return writeBox('MTICRM1\n', { format: 1, created: Date.now(), files, stores }, files, progress);
}
/** Kopf einer Datei: Salt und Runden für den Schlüssel. */
export async function saltOf(file, magic = 'MTICRM1\n', wrong = 'Das ist keine Sicherung dieser App.') {
  const h = new Uint8Array(await file.slice(0, HEAD).arrayBuffer()), m = new TextEncoder().encode(magic);
  if (h.length < HEAD || m.some((x, i) => x !== h[i])) throw new Error(wrong);
  const salt = h.slice(8, 24), iter = new DataView(h.buffer).getUint32(24);
  if (iter > 5e6) throw new Error('Die Datei ist beschädigt.'); return { h, salt, iter, id: [...salt].join() };
}
export async function* readBox(file, key, magic) {
  const { h, salt, iter } = await saltOf(file, magic); let p = HEAD, n = 0;
  while (p < file.size) {
    const b = await file.slice(p, p + 16).arrayBuffer(); if (b.byteLength < 16) throw new Error('Die Datei ist unvollständig.');
    const len = new DataView(b).getUint32(0), ct = await file.slice(p + 16, p + 16 + len).arrayBuffer();
    if (ct.byteLength !== len) throw new Error('Die Datei ist unvollständig.');
    let d; try { d = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(b, 4, 12), additionalData: cat(h, u32(n)) }, key, ct); }
    catch { throw new Error(n ? 'Die Datei ist beschädigt.' : 'Das Passwort passt nicht zu dieser Datei.'); }
    yield { d, n: n++, salt, iter }; p += 16 + len;
  }
}
async function* chunks(file, pw) { const { salt, iter } = await saltOf(file); yield* readBox(file, await derive(pw, salt, iter)); }
/** Liest die Sicherung komplett zur Probe. Erst wenn alles lesbar ist, darf wiederhergestellt werden. */
export async function inspect(file, pw, progress = () => { }) {
  let m, count = -1;
  for await (const c of chunks(file, pw)) { if (!c.n) m = JSON.parse(new TextDecoder().decode(c.d)); else if (c.n % 10 === 0) { progress(c.n / m.files.length); await tick(); } count++; }
  if (!m || count !== m.files.length) throw new Error('Die Sicherung ist unvollständig.');
  if (m.format > 1) throw new Error('Diese Sicherung stammt aus einer neueren App-Version. Bitte zuerst die App aktualisieren.');
  return m;
}
/** Ersetzt alle Daten auf diesem Gerät. Auf diesem Gerät endgültig Gelöschtes bleibt gelöscht. */
export async function restore(file, pw, progress = () => { }) {
  const m = await inspect(file, pw, x => progress(x / 2));
  const gone = new Set(S.purged.keys()); for (const p of m.stores.purged || []) gone.add(p.id);
  const purged = new Map([...(m.stores.purged || []), ...S.purged.values()].map(p => [p.id, p]));
  // Neue Datei-Inhalte zuerst ablegen, dann alle Datensätze in einem Schritt austauschen.
  const keep = new Set(m.files); let meta;
  for await (const c of chunks(file, pw)) {
    if (!c.n) { meta = c; continue; }
    const id = m.files[c.n - 1]; if (!gone.has(id)) await tx('blobs', 'readwrite', t => { t.objectStore('blobs').put({ id, data: c.d }); });
    if (c.n % 5 === 0) { progress(.5 + c.n / m.files.length / 2); await tick(); }
  }
  await tx([...DATA, 'purged', 'blobs', 'local'], 'readwrite', t => {
    for (const s of DATA) { const o = t.objectStore(s); o.clear(); for (const r of m.stores[s] || []) if (!gone.has(r.id)) o.put(r); }
    const pu = t.objectStore('purged'); pu.clear(); for (const x of purged.values()) pu.put(x);
    const bl = t.objectStore('blobs'), rq = bl.getAllKeys(); rq.onsuccess = () => { for (const k of rq.result) if (!keep.has(k)) bl.delete(k); };
    t.objectStore('local').delete(IDBKeyRange.bound('draft:', 'draft:\uffff'));
    t.objectStore('local').delete(IDBKeyRange.bound('undo:', 'undo:\uffff')); t.objectStore('local').put({ id: 'dirty', v: false });
  });
  if (!await local.get('backupKey')) await setPassword(pw, meta.salt, meta.iter);
  reloadOthers();
}
/* PIN */
async function pinHash(pin, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return [...new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 200000 }, k, 256))].join();
}
export async function setPin(pin) { const salt = crypto.getRandomValues(new Uint8Array(16)); await local.set('pin', { salt, len: pin.length, hash: await pinHash(pin, salt) }); await local.del('pinFails'); }
export async function checkPin(pin) { const p = await local.get('pin'); return p.hash === await pinHash(pin, p.salt); }
