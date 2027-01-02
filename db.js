/* Lokale Datenbank (IndexedDB). Alle Textdaten werden beim Entsperren in den Speicher geladen,
   Datei-Inhalte bleiben auf der Platte und werden einzeln geholt.

   Für den späteren Abgleich (Teil 4) trägt jeder Datensatz:
   id (weltweit eindeutig), createdAt, updatedAt, dev (Gerät) und _f {Feld: Änderungszeit}.
   Gelöschtes hinterlässt in "purged" nur seine Kennung, keine Inhalte. */
import { uid, norm, addDays, today } from './util.js';

export const DATA = ['territories', 'customers', 'contacts', 'visits', 'followups', 'products', 'files',
  'documents', 'appointments', 'tours', 'settings'];
const ALL = [...DATA, 'purged', 'blobs', 'local'];
const VERSION = 1;
let db, chan;
export const S = Object.fromEntries([...DATA, 'purged'].map(s => [s, new Map()]));
const byCust = { contacts: new Map(), visits: new Map(), followups: new Map(), files: new Map(), documents: new Map() };
const listeners = new Set();
export const onChange = f => { listeners.add(f); return () => listeners.delete(f); };

function open() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('mti-crm', VERSION);
    r.onupgradeneeded = () => { for (const s of ALL) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => { db = r.result; db.onversionchange = () => db.close(); db.onclose = () => { db = null; }; ok(db); };
    r.onerror = () => no(r.error);
    r.onblocked = () => no(new Error('Die App ist noch in einem anderen Fenster offen. Bitte dort schließen.'));
  });
}
/** Führt fn in einer Transaktion aus. iPadOS trennt die Datenbank manchmal im Hintergrund, deshalb ein zweiter Versuch. */
export async function tx(stores, mode, fn) {
  for (let i = 0; ; i++) {
    try {
      if (!db) await open();
      return await new Promise((ok, no) => {
        const t = db.transaction(stores, mode); let out;
        t.oncomplete = () => ok(out && 'result' in out ? out.result : out);
        t.onerror = t.onabort = () => no(t.error || new Error('Speichern abgebrochen'));
        out = fn(t);
      });
    } catch (e) {
      if (i || e?.name === 'QuotaExceededError') throw e;
      try { db?.close(); } catch { } db = null;
    }
  }
}
export const local = {
  get: async k => (await tx('local', 'readonly', t => t.objectStore('local').get(k)))?.v,
  set: (k, v) => tx('local', 'readwrite', t => { t.objectStore('local').put({ id: k, v }); }),
  del: k => tx('local', 'readwrite', t => { t.objectStore('local').delete(k); }),
  drafts: async () => (await tx('local', 'readonly', t => t.objectStore('local').getAll(IDBKeyRange.bound('draft:', 'draft:\uffff')))).map(x => ({ ...x.v, key: x.id }))
};
let dev = '';
export async function load() {
  dev = await local.get('device'); if (!dev) { dev = uid(); await local.set('device', dev); }
  for (const s of [...DATA, 'purged']) {
    S[s].clear();
    for (const r of await tx(s, 'readonly', t => t.objectStore(s).getAll())) S[s].set(r.id, r);
  }
  reindex();
  if (!chan && 'BroadcastChannel' in self) {
    chan = new BroadcastChannel('mti-crm');
    chan.onmessage = e => {
      if (e.data === 'reload') return location.reload();
      for (const [s, r] of e.data.put) mem(s, r);
      for (const [s, id] of e.data.del) memDel(s, id);
      listeners.forEach(f => f(true));
    };
  }
}
export function unload() { for (const s in S) S[s].clear(); for (const s in byCust) byCust[s].clear(); cache.clear(); searchC.clear(); }
export const reloadOthers = () => chan?.postMessage('reload');
function reindex() {
  cache.clear(); searchC.clear();
  for (const s in byCust) { byCust[s].clear(); for (const r of S[s].values()) idx(s, r); }
}
function idx(s, r) { if (!r.customerId) return; let x = byCust[s].get(r.customerId); if (!x) byCust[s].set(r.customerId, x = new Set()); x.add(r.id); }
function mem(s, r) {
  const o = S[s].get(r.id);
  if (byCust[s]) { if (o?.customerId && o.customerId !== r.customerId) byCust[s].get(o.customerId)?.delete(r.id); idx(s, r); }
  S[s].set(r.id, r); touch(s, r); if (o) touch(s, o);
}
function memDel(s, id) { const o = S[s].get(id); if (!o) return; if (byCust[s]) byCust[s].get(o.customerId)?.delete(id); S[s].delete(id); touch(s, o); }
function touch(s, r) { const c = s === 'customers' ? r.id : r.customerId; if (c) { cache.delete(c); searchC.delete(c); } if (s === 'settings') cache.clear(); }

export const META = new Set(['id', '_f', '_h', 'createdAt', 'updatedAt', 'dev']);
export const deviceId = () => dev;
export const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
function stampRec(store, rec) {
  const old = S[store].get(rec.id), now = Math.max(Date.now(), old ? old.updatedAt + 1 : 0);
  const r = { ...old, ...rec, id: rec.id || uid() };
  r._f = { ...(old?._f || {}) }; r._h = { ...(old?._h || {}) }; // _h: Zeiten der ersetzten Fassungen, für den Abgleich
  let ch = !old;
  for (const k of Object.keys(r)) if (!META.has(k) && (!old || !same(old[k], r[k]))) { if (old?._f?.[k]) r._h[k] = [...(r._h[k] || []), old._f[k]].slice(-24); r._f[k] = now; ch = true; }
  if (!ch) return old;
  if (store === 'documents' && old) r._h['*'] = [...(old._h?.['*'] || []), old.updatedAt].slice(-24);
  r.createdAt = old?.createdAt || now; r.updatedAt = now; r.dev = dev;
  return r;
}
/** Speichert mehrere Datensätze in einem Rutsch: [[Tabelle, Datensatz], …], optional Datei-Inhalte. */
export async function putAll(list, blobs = []) {
  const recs = list.map(([s, r]) => [s, stampRec(s, r)]);
  const stores = [...new Set([...recs.map(r => r[0]), ...(blobs.length ? ['blobs'] : [])])];
  if (!stores.length) return [];
  await tx(stores, 'readwrite', t => {
    for (const [s, r] of recs) t.objectStore(s).put(r);
    for (const b of blobs) t.objectStore('blobs').put(b);
  });
  for (const [s, r] of recs) mem(s, r);
  local.set('dirty', true);
  chan?.postMessage({ put: recs, del: [] });
  listeners.forEach(f => f());
  return recs.map(r => r[1]);
}
export const put = async (store, rec) => (await putAll([[store, rec]]))[0];
/** Löscht endgültig. Zurück bleibt nur die Kennung, damit Gelöschtes nicht aus Sicherung oder Abgleich zurückkehrt. */
export async function purge(list) {
  if (!list.length) return;
  const at = Date.now(), tomb = list.map(([s, id, into]) => ({ id, store: s, at, dev, ...(into ? { into } : {}) }));
  await tx([...new Set([...list.map(l => l[0]), 'purged', 'blobs'])], 'readwrite', t => {
    for (const [s, id] of list) { t.objectStore(s).delete(id); if (s === 'files') t.objectStore('blobs').delete(id); }
    for (const x of tomb) t.objectStore('purged').put(x);
  });
  for (const x of tomb) S.purged.set(x.id, x);
  for (const [s, id] of list) memDel(s, id);
  local.set('dirty', true);
  chan?.postMessage({ put: [], del: list });
  listeners.forEach(f => f());
}
export async function purgeCustomer(id) {
  const l = [['customers', id]];
  for (const s in byCust) for (const x of byCust[s].get(id) || []) l.push([s, x]);
  for (const s of ['appointments']) for (const r of S[s].values()) if (r.customerId === id) l.push([s, r.id]);
  for (const d of await local.drafts()) if (d.cid === id) await local.del(d.key); await local.del('undo:' + id);
  const ap = new Set(l.filter(x => x[0] === 'appointments').map(x => x[1])), tr = [...S.tours.values()].filter(t => t.stops?.some(s => s.c === id || ap.has(s.a)));
  if (tr.length) await putAll(tr.map(t => ['tours', { id: t.id, stops: t.stops.filter(s => s.c !== id && !ap.has(s.a)) }]));
  await purge(l);
  return l.length;
}
export const blob = async id => (await tx('blobs', 'readonly', t => t.objectStore('blobs').get(id)))?.data;

/* Abfragen */
const of = (s, cid) => [...(byCust[s].get(cid) || [])].map(id => S[s].get(id));
export const contactsOf = cid => of('contacts', cid).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt);
export const visitsOf = cid => of('visits', cid).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
export const followupsOf = cid => of('followups', cid).sort((a, b) => a.date.localeCompare(b.date));
export const filesOf = cid => of('files', cid).filter(f => !f.pending);
export const documentsOf = cid => of('documents', cid);
export const filesOfVisit = v => of('files', v.customerId).filter(f => f.visitId === v.id);
export const sheetsOf = pid => [...S.files.values()].filter(f => f.productId === pid || f.productIds?.includes(pid));

export const DEFAULTS = { sellerName: 'Starck', sellerCode: '0055', rhythm: { A: 12, B: 26, C: 52 }, phoneCounts: false, reportMeta: true, lockAfter: 5, nextOrderNo: 350, geoKey: '', work: { from: '07:00', to: '16:00', dur: 30 } };
export const setting = k => S.settings.get(k)?.value ?? DEFAULTS[k];
export const setSetting = (k, value) => put('settings', { id: k, value });

const cache = new Map(), searchC = new Map();
export const VISIT_MODES = { termin: 'Nur mit Termin', bevorzugt: 'Termin bevorzugt', spontan: 'Spontan möglich', nurspontan: 'Nur spontan' };
export const RESULTS = { bestellung: 'Bestellung', angebot: 'Angebot nötig', kein: 'Kein Bedarf', nicht: 'Nicht erreicht' };
export const KINDS = { foto: 'Foto', datei: 'Datei', angebot: 'Angebot', auftrag: 'Auftrag', datenblatt: 'Datenblatt', mail: 'Mail' };
/** Letzter Besuch, letzter Vorgang (Auftrag, Angebot, Rechnung), nächster fälliger Besuch und Status. Für die Fälligkeit zählt das spätere von beiden. */
export function info(c) {
  let i = cache.get(c.id);
  if (i && i.day === today()) return i;
  const t = today(); let visit = c.lastVisitImport || '', act = c.lastAct || '';
  for (const v of of('visits', c.id)) if (v.result !== 'nicht' && (v.kind === 'besuch' || setting('phoneCounts')) && v.date > visit) visit = v.date;
  for (const d of of('documents', c.id)) if (d.date > act && d.date <= t) act = d.date;
  for (const e of c.history || []) if (e.date > act && e.date <= t) act = e.date;
  const last = act > visit ? act : visit;
  const weeks = c.rhythmWeeks || (c.klass ? setting('rhythm')[c.klass] : 0);
  const due = last && weeks ? addDays(last, weeks * 7) : '';
  const status = c.inactive ? 'inactive' : !last ? 'never' : !due ? 'none' : due < t ? 'overdue' : due <= addDays(t, 14) ? 'soon' : 'ok';
  const f = of('followups', c.id).filter(x => !x.done).map(x => x.date).sort()[0] || '';
  i = { last, visit, act, what: act > visit ? 'Vorgang' : 'Besuch', weeks, due, status, next: f, day: t }; cache.set(c.id, i); return i;
}
export function searchText(c) {
  let s = searchC.get(c.id);
  if (!s) { s = ' ' + norm([c.name, c.name2, c.number, c.zip, c.city, c.street, ...contactsOf(c.id).map(k => k.name)].join(' ')); searchC.set(c.id, s); }
  return s;
}
export function matches(c, words) { const s = searchText(c); return words.every(w => s.includes(w)); }

/** Vorschlag für Kunden ohne Gebiet: zuerst die beim Gebiet eingetragenen PLZ, sonst die Mehrheit der Nachbarkunden. */
export function territorySuggester() {
  const rules = [];
  for (const t of S.territories.values()) for (const p of String(t.zips || '').match(/\d{1,5}/g) || []) rules.push([p, t.id]);
  rules.sort((a, b) => b[0].length - a[0].length);
  const near = {};
  for (const c of S.customers.values()) if (c.territoryId && !c.terrAuto && c.zip) for (const n of [3, 2]) { const m = near[c.zip.slice(0, n)] ??= {}; m[c.territoryId] = (m[c.territoryId] || 0) + 1; }
  return zip => {
    if (!zip) return null;
    const r = rules.find(([p]) => zip.startsWith(p)); if (r) return { id: r[1], why: `PLZ ${r[0]} ist beim Gebiet eingetragen` };
    for (const n of [3, 2]) {
      const m = near[zip.slice(0, n)]; if (!m) continue;
      const e = Object.entries(m).sort((a, b) => b[1] - a[1]), sum = e.reduce((x, y) => x + y[1], 0);
      if (e[0][1] / sum > .6) return { id: e[0][0], why: `${e[0][1]} von ${sum} Kunden im PLZ-Bereich ${zip.slice(0, n)}` };
    }
    return null;
  };
}
/** Ordnet Kunden ohne Gebiet nach PLZ ein und markiert sie zum Prüfen. Mit only nur diese Kunden. Grundlage sind nur bestätigte Zuordnungen: PLZ beim Gebiet, sonst die nächstgelegenen Kunden. */
export async function presort(only) {
  const rules = [], near = {}, out = [];
  for (const t of S.territories.values()) for (const p of String(t.zips || '').match(/\d{1,5}/g) || []) rules.push([p, t.id]); rules.sort((a, b) => b[0].length - a[0].length);
  for (const c of S.customers.values()) if (!c.terrAuto && S.territories.has(c.territoryId) && /^\d{5}$/.test(c.zip)) for (const n of [2, 1]) (near[c.zip.slice(0, n)] ??= []).push([+c.zip, c.territoryId]);
  const top = l => { const m = {}; for (const [, t] of l) m[t] = (m[t] || 0) + 1; const e = Object.entries(m).sort((a, b) => b[1] - a[1])[0]; return [e[0], e[1] / l.length]; };
  for (const c of S.customers.values()) {
    if ((only && !only.has(c.id)) || S.territories.has(c.territoryId) || !/^\d{5}$/.test(c.zip)) continue; let id = rules.find(([p]) => c.zip.startsWith(p))?.[1];
    if (!id && near[c.zip.slice(0, 2)]) { const l = near[c.zip.slice(0, 2)].map(([z, t]) => [Math.abs(z - c.zip), t]).sort((a, b) => a[0] - b[0]); id = top(l.slice(0, 7))[0]; if (l[0][0] === 0) id = top(l.filter(x => !x[0]))[0]; }
    if (!id && near[c.zip[0]]) { const [t, share] = top(near[c.zip[0]]); if (share >= .7) id = t; }
    if (id) out.push(['customers', { id: c.id, territoryId: id, terrAuto: true }]);
  }
  await putAll(out); return out.map(x => x[1].id);
}
/** Dubletten: sicher (gleiche Nummer oder Name+PLZ) oder möglich (gleiche Anschrift oder Telefonnummer). */
const FORM = /\b(gmbh|mbh|ag|kg|co|ev|e v|ggmbh|gug|ug|ohg|gbr|stiftung)\b/g;
export const nameKey = s => norm(s).replace(FORM, '').replace(/\s+/g, '');
export const streetKey = s => norm(s).replace(/strasse|str\b/g, 'str').replace(/\s+/g, '');
export const phoneKey = s => { const d = String(s || '').replace(/\D/g, '').replace(/^(0049|49)?0?/, ''); return d.length > 6 ? d : ''; };
export function dupIndex(list = S.customers.values()) {
  const m = new Map(); const setK = (k, c) => { if (!m.has(k)) m.set(k, c); };
  const keys = c => ({
    num: c.number && 'n' + String(c.number).trim().toLowerCase(), name: nameKey(c.name) && c.zip && 'a' + nameKey(c.name) + c.zip,
    str: c.street && c.zip && 's' + streetKey(c.street) + c.zip, tel: phoneKey(c.phone) && 't' + phoneKey(c.phone)
  });
  const addC = c => { for (const k of Object.values(keys(c))) if (k) setK(k, c); };
  for (const c of list) addC(c);
  return {
    add: addC, find(c, not) {
      const k = keys(c), g = x => { const r = x && m.get(x); return r && r.id !== not ? r : null; };
      let d = g(k.name); if (d) return { c: d, sure: true, why: 'gleicher Name und gleiche PLZ' };
      d = g(k.num); if (d) return { c: d, sure: nameKey(d.name) === nameKey(c.name), why: 'gleiche Kundennummer' + (nameKey(d.name) === nameKey(c.name) ? '' : ', aber anderer Name') };
      d = g(k.str); if (d) return { c: d, sure: false, why: 'gleiche Anschrift' };
      d = g(k.tel); if (d) return { c: d, sure: false, why: 'gleiche Telefonnummer' };
      return null;
    }
  };
}
