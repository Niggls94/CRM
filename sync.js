/* Abgleich zwischen Geräten über verschlüsselte Dateien, z. B. in iCloud Drive.
   Jedes Gerät schreibt nur seine eigene Datei und liest die der anderen. So überschreibt nie ein Gerät das andere.
   Zusammengeführt wird je Feld: Jedes Feld kennt seine Änderungszeit (_f) und die Zeiten der Fassungen, die es ersetzt hat (_h).
   Steht die fremde Fassung in unserer Vorgeschichte, ist unsere neuer, und umgekehrt. Sonst wurde an beiden Geräten geändert: ein Konflikt. */
import { h, norm, fmt, plural, tick, cmp, icon } from './util.js';
import { S, DATA, META, local, tx, load, put, putAll, purge, deviceId, reloadOthers, same, VISIT_MODES, RESULTS } from './db.js';
import { btn, field, input, choice, toggle, dialog, confirm, toast, progress, pick } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { writeBox, readBox, saltOf, derive } from './backup.js';
import { unionMerk } from './merken.js';
import { geoText } from './geo.js';
import { totals, money, docTitle, nextNo, storeDoc } from './orders.js';
import { findDups } from './oldorders.js';
import { saveDay, saveWeek } from './sichern.js';

const MAGIC = 'MTISYN1\n', EXT = '.mtisync', ATOM = new Set(['documents']);

/* ---------- Zusammenführen ---------- */
const uni = (...a) => [...new Set(a.flat().filter(Boolean))].sort((x, y) => x - y).slice(-24);
/** a ist unser Stand, b der fremde. Ergebnis ist auf jedem Gerät gleich, egal wer zuerst liest. */
export function mergeRec(store, a, b) {
  if (same(a, b)) return { rec: a, con: [], seen: false };
  const con = [], pickV = (ta, ha, tb, hb, va, vb) => {
    if (same(va, vb)) return { win: 'a', t: Math.max(ta, tb), h: uni(ha, hb, ta === tb ? [] : Math.min(ta, tb)) };
    const bNew = hb.includes(ta), aNew = ha.includes(tb), all = uni(ha, hb, ta, tb);
    if (bNew && !aNew) return { win: 'b', t: tb, h: all.filter(x => x !== tb) }; if (aNew && !bNew) return { win: 'a', t: ta, h: all.filter(x => x !== ta) };
    const win = ta === tb ? JSON.stringify(va ?? null) > JSON.stringify(vb ?? null) ? 'a' : 'b' : ta > tb ? 'a' : 'b', t = win === 'a' ? ta : tb;
    return { win, t, h: all.filter(x => x !== t), both: true };
  };
  if (ATOM.has(store)) {
    const strip = r => Object.fromEntries(Object.entries(r).filter(([k]) => !META.has(k)).sort(([x], [y]) => x < y ? -1 : 1)), va = strip(a), vb = strip(b), p = pickV(a.updatedAt, a._h?.['*'] || [], b.updatedAt, b._h?.['*'] || [], va, vb), w = p.win === 'a' ? a : b;
    if (p.both && a.updatedAt !== a.createdAt && b.updatedAt !== b.createdAt) con.push({ field: '*', ours: a, theirs: b, win: p.win });
    return { rec: { ...w, updatedAt: p.t, createdAt: Math.min(a.createdAt, b.createdAt), _h: { ...w._h, '*': p.h } }, con, seen: p.win === 'b' };
  }
  const r = { ...a, _f: { ...a._f }, _h: { ...a._h } }; let seen = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (META.has(k)) continue; if (!(k in b)) continue; if (k === 'merk' && k in a) { r.merk = unionMerk(a.merk, b.merk); r._f.merk = Math.max(a._f?.merk || a.createdAt, b._f?.merk || b.createdAt); if (!same(r.merk, a.merk)) seen = true; continue; } if (!(k in a)) { r[k] = b[k]; r._f[k] = b._f?.[k] || b.createdAt; if (b._h?.[k]) r._h[k] = b._h[k]; seen ||= b[k] !== '' && b[k] != null; continue; }
    const ta = a._f?.[k] || a.createdAt, tb = b._f?.[k] || b.createdAt; if (ta === tb && same(a[k], b[k])) continue;
    const ea = ta > a.createdAt || a.createdAt !== b.createdAt, eb = tb > b.createdAt || a.createdAt !== b.createdAt, p = pickV(ta, a._h?.[k] || [], tb, b._h?.[k] || [], a[k], b[k]);
    if (p.both && ea && eb) con.push({ field: k, ours: a[k], theirs: b[k], win: p.win });
    if (p.both && ea !== eb) { p.win = ea ? 'a' : 'b'; const t = ea ? ta : tb; p.h = uni(p.h, p.t).filter(x => x !== t); p.t = t; }
    if (p.win === 'b') { r[k] = b[k]; seen = true; } r._f[k] = p.t; if (p.h.length) r._h[k] = p.h;
  }
  r.createdAt = Math.min(a.createdAt, b.createdAt); if (b.updatedAt > a.updatedAt) { r.updatedAt = b.updatedAt; r.dev = b.dev; } if (!a._h && !Object.keys(r._h).length) delete r._h; return { rec: r, con, seen };
}
/** Berechnet, was sich hier durch den fremden Stand ändert. Gelöschtes bleibt überall gelöscht. */
export function plan(m) {
  const gone = new Map(S.purged), out = { puts: [], dels: [], tombs: [], con: [], nNew: 0, nUp: 0, nDel: 0 }, SHOW = new Set(['customers', 'contacts', 'visits', 'followups', 'documents', 'appointments', 'products', 'files', 'territories']);
  for (const p of m.stores.purged || []) { const o = gone.get(p.id); if (!o || (p.into && !o.into)) { gone.set(p.id, p); out.tombs.push(p); } if (S[p.store]?.has(p.id)) { out.dels.push([p.store, p.id]); if (SHOW.has(p.store) && !p.into) out.nDel++; } }
  for (const s of DATA) for (const b of m.stores[s] || []) {
    if (gone.has(b.id)) continue; const a = S[s].get(b.id); if (!a) { out.puts.push([s, b]); if (SHOW.has(s)) out.nNew++; continue; }
    const x = mergeRec(s, a, b); if (!same(x.rec, a)) { out.puts.push([s, x.rec]); if (x.seen && SHOW.has(s)) out.nUp++; } for (const c of x.con) if (LABEL[s] && (LABEL[s][c.field] || (s === 'settings' && LABEL.settings[b.id]))) out.con.push({ key: [s, b.id, c.field].join('|'), store: s, rid: b.id, ...c, from: m.name, at: Date.now() });
  }
  return out;
}

const blobIds = async () => new Set(await tx('blobs', 'readonly', t => t.objectStore('blobs').getAllKeys()));
export const peers = async () => await local.get('syncPeers') || {};
export async function makeFile(all, set = () => { }) {
  const have = await blobIds(), ps = Object.values(await peers()), mine = [...S.files.values()].filter(f => !f.pending && have.has(f.id)).map(f => f.id), files = all || !ps.length ? mine : mine.filter(id => ps.some(p => !p.have.includes(id)));
  const stores = Object.fromEntries([...DATA, 'purged'].map(s => [s, [...S[s].values()].filter(r => !r.pending)]));
  const created = Date.now(), b = await writeBox(MAGIC, { format: 1, kind: 'abgleich', dev: deviceId(), name: await local.get('devName'), created, have: mine, files, stores }, files, set); return { b, created, n: files.length };
}
async function keyFor(file) {
  const { salt, iter, id } = await saltOf(file, MAGIC, 'Das ist keine Abgleichdatei dieser App.'), own = await local.get('backupKey'); if (own && [...own.salt].join() === id) return own.key;
  const ks = await local.get('syncKeys') || {}; if (ks[id]) return ks[id]; let msg = '';
  for (; ;) {
    const o = { pw: '' }; if (!await dialog('Passwort des anderen Geräts', h('div.stack', {}, h('p', {}, `${file.name} ist mit dem Sicherungs-Passwort des Geräts verschlüsselt, auf dem die Datei erstellt wurde. Die App fragt nur einmal danach.`), msg && h('p.overdue', {}, msg), field('Sicherungs-Passwort', input(o, 'pw', { type: 'password', autocomplete: 'current-password' }))), [['Abbrechen', false], ['Weiter', true, 'primary']])) return null;
    const p = progress('Passwort wird geprüft'); try { await tick(); const k = await derive(o.pw, salt, iter); for await (const c of readBox(file, k, MAGIC)) { void c; break; } await local.set('syncKeys', { ...ks, [id]: k }); return k; } catch { msg = 'Das Passwort passt nicht. Bitte noch einmal.'; } finally { p.done(); }
  }
}
/** Liest eine Abgleichdatei ein. Erst wird sie vollständig geprüft, dann in einem Schritt übernommen. */
export async function readSync(file, key, set = () => { }) {
  let m, n = -1; for await (const c of readBox(file, key, MAGIC)) { if (!c.n) { m = JSON.parse(new TextDecoder().decode(c.d)); if (m.format > 1) throw new Error('Das andere Gerät hat eine neuere App-Version. Bitte zuerst hier die App aktualisieren.'); } else if (c.n % 10 === 0) { set(c.n / m.files.length / 2); await tick(); } n++; }
  if (!m || n !== m.files.length) throw new Error(`${file.name} ist unvollständig. Bitte warten, bis iCloud fertig geladen hat, und noch einmal versuchen.`); if (m.dev === deviceId()) return { own: true };
  const ps = await peers(), old = ps[m.dev]; if (old && m.created < old.created) return { old: true, name: m.name }; const x = plan(m), have = await blobIds(), gone = new Set([...S.purged.keys(), ...(m.stores.purged || []).map(p => p.id)]); let nFiles = 0;
  if (m.files.some(id => !have.has(id) && !gone.has(id))) for await (const c of readBox(file, key, MAGIC)) { if (!c.n) continue; const id = m.files[c.n - 1]; if (!have.has(id) && !gone.has(id)) { await tx('blobs', 'readwrite', t => { t.objectStore('blobs').put({ id, data: c.d }); }); nFiles++; } if (c.n % 5 === 0) { set(.5 + c.n / m.files.length / 2); await tick(); } }
  // Schon auf dem anderen Gerät entschiedene Konflikte fallen hier weg
  const st = (r, k) => k === '*' ? r?.updatedAt : r?._f?.[k], neu = new Map(x.puts.map(([s, r]) => [s + r.id, r])), done = c => { const r = neu.get(c.store + c.rid); return r && st(r, c.field) !== st(S[c.store].get(c.rid), c.field); };
  const con = [...(await local.get('syncConflicts') || []).filter(c => !x.con.some(y => y.key === c.key) && !done(c)), ...x.con]; ps[m.dev] = { name: m.name, created: m.created, have: m.have, at: Date.now() };
  await tx([...DATA, 'purged', 'blobs', 'local'], 'readwrite', t => {
    for (const [s, r] of x.puts) t.objectStore(s).put(r); for (const [s, id] of x.dels) { t.objectStore(s).delete(id); if (s === 'files') t.objectStore('blobs').delete(id); } for (const p of x.tombs) t.objectStore('purged').put(p);
    const l = t.objectStore('local'); l.put({ id: 'syncConflicts', v: con }); l.put({ id: 'syncPeers', v: ps }); l.put({ id: 'lastSync', v: Date.now() }); if (x.puts.length || x.dels.length) l.put({ id: 'dirty', v: true });
  });
  await load(); await tidy(); reloadOthers(); const now = await blobIds();
  return { name: m.name, nNew: x.nNew, nUp: x.nUp, nDel: x.nDel, nFiles, con: x.con.length, missing: [...S.files.values()].filter(f => !f.pending && !now.has(f.id)).length, skew: m.created > Date.now() + 6e5 };
}
/** Räumt nach dem Zusammenführen auf: Einträge zu gelöschten oder zusammengelegten Kunden, doppelt angelegte Gebiete und Startorte. */
export async function tidy() {
  const into = id => { for (let i = 0; i < 20 && S.purged.get(id)?.into; i++) id = S.purged.get(id).into; return id; };
  const join = async (store, list, keyOf) => { const m = new Map(), del = []; for (const r of [...list].sort((a, b) => a.id < b.id ? -1 : 1)) { const k = keyOf(r); if (m.has(k)) del.push([store, r.id, m.get(k)]); else m.set(k, r.id); } if (del.length) await purge(del); };
  await join('territories', S.territories.values(), t => norm(t.name)); await join('settings', [...S.settings.values()].filter(s => s.id.startsWith('place:') && s.value), s => norm(s.value.name) + '|' + s.value.kind + '|' + norm(geoText(s.value)));
  const puts = new Map(), del = [], up = (s, r, x) => { const k = s + r.id; puts.set(k, [s, { ...(puts.get(k)?.[1] || r), ...x }]); };
  for (const c of S.customers.values()) if (S.purged.has(c.territoryId)) { const t = into(c.territoryId); up('customers', c, { territoryId: S.territories.has(t) ? t : '', ...(c.terrAuto && !S.territories.has(t) ? { terrAuto: false } : {}) }); }
  for (const s of ['contacts', 'visits', 'followups', 'files', 'documents', 'appointments']) for (const r of S[s].values()) {
    if (r.customerId && S.purged.has(r.customerId)) { const c = into(r.customerId); if (S.customers.has(c)) up(s, r, { customerId: c }); else { del.push([s, r.id]); continue; } } if (r.contactId && S.purged.has(r.contactId)) up(s, r, { contactId: into(r.contactId) });
  }
  const apGone = new Set(del.filter(d => d[0] === 'appointments').map(d => d[1]));
  for (const t of S.tours.values()) { const st = [], u = new Set(); for (const s of t.stops || []) { if (s.a) { if (!S.purged.has(s.a) && !apGone.has(s.a)) st.push(s); continue; } const c = into(s.c); if (S.purged.has(c) || u.has(c)) continue; u.add(c); st.push(c === s.c ? s : { ...s, c }); } const x = {}; if (!same(st, t.stops || [])) x.stops = st; for (const k of ['startId', 'endId']) if (S.purged.has(t[k])) { const p = into(t[k]); x[k] = S.settings.has(p) ? p : ''; } if (Object.keys(x).length) up('tours', t, x); }
  if (puts.size) await putAll([...puts.values()]); if (del.length) await purge(del);
  for (const d of await local.drafts()) if (d.cid && S.purged.has(d.cid)) { const c = into(d.cid); await local.del(d.key); if (S.customers.has(c)) { const { key, ...v } = d, sw = o => o && { ...o, customerId: c }; await local.set(key.replace(d.cid, c), { ...v, cid: c, ...(v.v ? { v: sw(v.v) } : {}), ...(v.d ? { d: sw(v.d) } : {}) }); } }
}
/** Verschiedene Aufträge mit derselben Nummer, z. B. weil iPad und iPhone ohne Abgleich geschrieben haben. */
export function sameNumbers() { const m = new Map(); for (const d of S.documents.values()) if (d.type === 'auftrag' && !d.imported && d.no && S.customers.has(d.customerId)) m.set(+d.no, [...(m.get(+d.no) || []), d]); return [...m.values()].filter(l => l.length > 1).map(l => l.sort((a, b) => a.createdAt - b.createdAt)); }

/* ---------- Konflikte ---------- */
const LABEL = {
  customers: { name: 'Firma', name2: 'Zusatz', number: 'Kundennummer', street: 'Straße', zip: 'PLZ', city: 'Ort', phone: 'Telefon', phoneMore: 'Weitere Telefonnummern', emailMore: 'Weitere E-Mail-Adressen', formerAD: 'Ehemaliger AD', lastAct: 'Letzter Vorgang', email: 'E-Mail', territoryId: 'Gebiet', klass: 'Klasse', rhythmWeeks: 'Rhythmus in Wochen', visitMode: 'Besuchsart', visitHint: 'Besuchshinweis', notes: 'Notizen', inactive: 'Inaktiv', shipName: 'Lieferadresse, Firma', shipStreet: 'Lieferadresse, Straße', shipZip: 'Lieferadresse, PLZ', shipCity: 'Lieferadresse, Ort' },
  contacts: { name: 'Name', role: 'Funktion', phone: 'Telefon', mobile: 'Handy', email: 'E-Mail', note: 'Notiz' }, visits: { date: 'Datum', time: 'Uhrzeit', kind: 'Kontaktart', result: 'Ergebnis', closed: 'Abgeschlossen', contactName: 'Ansprechpartner', items: 'Produkte', note: 'Notiz', internalNote: 'Interne Notiz' },
  followups: { date: 'Datum', text: 'Text' }, appointments: { date: 'Datum', time: 'Uhrzeit', dur: 'Dauer', title: 'Titel', note: 'Notiz' }, products: { name: 'Name', sku: 'Artikelnummer', note: 'Beschreibung', tiers: 'Preise' }, territories: { name: 'Name', zips: 'PLZ-Bereiche' },
  tours: { stops: 'Kunden und Reihenfolge' }, documents: { '*': 'Ganzer Beleg' }, settings: { sellerName: 'Verkäufername', sellerCode: 'Verkäufercode', rhythm: 'Besuchsrhythmus', work: 'Arbeitstag' }
};
const LONG = new Set(['notes', 'note', 'internalNote', 'text', 'visitHint']);
const show = (c, v) => {
  if (c.field === '*') return `${docTitle(v)} vom ${fmt(v.date)}, ${plural(v.items.length, 'Position', 'Positionen')}, ${money(totals(v).net)} €${v.signature ? ', unterschrieben' : ''}`; if (v === '' || v == null) return '(leer)'; if (typeof v === 'boolean') return v ? 'ja' : 'nein';
  if (c.field === 'territoryId') return S.territories.get(v)?.name || '(gelöscht)'; if (c.field === 'visitMode') return VISIT_MODES[v] || v; if (c.field === 'result') return RESULTS[v] || v; if (c.field === 'kind') return v === 'telefon' ? 'Telefon' : 'Besuch'; if (c.field === 'date' || c.field === 'lastAct') return fmt(v);
  if (c.field === 'items') return v.map(i => `${i.qty} × ${i.name}`).join(', ') || '(keine)'; if (c.field === 'tiers') return v.map(([m, p]) => `ab ${m}: ${money(p)} €`).join(', ') || '(keine)'; if (c.field === 'stops') return v.map(s => s.c ? S.customers.get(s.c)?.name : S.customers.get(S.appointments.get(s.a)?.customerId)?.name || 'Termin').filter(Boolean).join(', ') || '(leer)';
  if (c.store === 'settings' && typeof v === 'object') return c.rid === 'work' ? `${v.from} bis ${v.to}, ${v.dur} Minuten je Besuch` : Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(', '); return String(v);
};
export async function resolve(c, pickd) {
  const r = S[c.store].get(c.rid), l = (await local.get('syncConflicts') || []).filter(x => x.key !== c.key);
  if (r && c.field === '*') { const v = c[pickd], o = c[pickd === 'ours' ? 'theirs' : 'ours']; if (r.fileId !== v.fileId || !same(r.items, v.items)) { const { _f, _h, ...x } = v; await put('documents', x); } if (o.fileId !== v.fileId && S.files.has(o.fileId) && S.files.has(v.fileId)) await purge([['files', o.fileId]]); }
  else if (r) { const v = pickd === 'both' ? [c.ours, c.theirs].join('\n') : c[pickd]; if (!same(r[c.field], v)) await put(c.store, { id: c.rid, [c.field]: v }); } await local.set('syncConflicts', l);
}
const who = c => { const r = S[c.store].get(c.rid), cu = S.customers.get(c.store === 'customers' ? c.rid : r?.customerId); const T = { contacts: 'Ansprechpartner', visits: 'Besuch', followups: 'Wiedervorlage', appointments: 'Termin', documents: 'Beleg', products: 'Produkt', territories: 'Gebiet', tours: 'Tour', settings: 'Einstellung' }[c.store]; return [cu?.name, T && (c.store === 'tours' ? `Tour am ${fmt(r?.date)}` : c.store === 'settings' ? 'Einstellungen' : c.store === 'visits' ? `Besuch am ${fmt(r?.date)}` : [T, ['contacts', 'products', 'territories'].includes(c.store) ? r?.name : ''].filter(Boolean).join(' '))].filter(Boolean).join(', '); };
export const openConflicts = async () => (await local.get('syncConflicts') || []).filter(c => S[c.store].has(c.rid));

/* ---------- Oberfläche ---------- */
const when = t => new Date(t).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
export const canDir = () => 'showDirectoryPicker' in self; export const fname = n => `Abgleich ${n}${EXT}`;
const summary = r => r.old ? `${r.name}: Diese Datei ist älter als der letzte Abgleich und wurde übergangen.` : `${r.name}: ${r.nNew + r.nUp + r.nDel + r.nFiles ? [r.nNew && `${r.nNew} neu`, r.nUp && `${r.nUp} geändert`, r.nDel && `${r.nDel} gelöscht`, r.nFiles && plural(r.nFiles, 'Datei übertragen', 'Dateien übertragen')].filter(Boolean).join(', ') : 'nichts Neues'}.`;
let last = [];
async function readAll(files) {
  const res = []; for (const f of files) { const k = await keyFor(f); if (!k) continue; const p = progress(`${f.name} wird eingelesen`); try { await tick(); const r = await readSync(f, k, p.set); if (!r.own) res.push(r); } finally { p.done(); } } return res;
}
export async function askName() {
  const o = { n: await local.get('devName') || (/iPhone/.test(navigator.userAgent) ? 'iPhone' : navigator.maxTouchPoints > 1 && !/Windows/.test(navigator.userAgent) ? 'iPad' : 'PC') }, i = input(o, 'n'), ok = await dialog('Wie heißt dieses Gerät?', h('div.stack', {}, choice('Gerät', ['iPad', 'iPhone', 'PC'].map(x => [x, x]), o.n, v => { i.value = o.n = v; }), field('Name', i, 'Jedes Gerät braucht einen eigenen Namen.')), [['Abbrechen', false], ['Speichern', true, 'primary']]);
  const n = o.n.replace(/[^\p{L}\d _-]/gu, '').trim(); if (!ok || !n) return false; if (Object.values(await peers()).some(p => norm(p.name) === norm(n))) { toast(`Ein anderes Gerät heißt schon "${n}".`); return false; } await local.set('devName', n); return true;
}
async function perm(dir) { return await dir.queryPermission({ mode: 'readwrite' }) === 'granted' || await dir.requestPermission({ mode: 'readwrite' }) === 'granted'; }
/** Liest die fremden Dateien aus dem Ordner und schreibt die eigene. */
export async function syncFolder(dir, all) {
  if (!await perm(dir)) return void toast('Ohne Erlaubnis für den Ordner geht der Abgleich nicht.'); const n = await local.get('devName'), mine = fname(n), fs = [], ps = Object.values(await peers()), seen = await local.get('syncSeen') || {};
  try { for await (const e of dir.values()) if (e.kind === 'file' && e.name.normalize('NFC').endsWith(EXT) && e.name.normalize('NFC') !== mine) { const f = await e.getFile(); if (seen[f.name] !== f.lastModified + ':' + f.size) fs.push(f); } } catch (e) { console.warn(e); throw new Error('Der Ordner lässt sich nicht lesen. Ist iCloud gestartet und mit dem Internet verbunden?'); }
  last = await readAll(fs); for (const f of fs) seen[f.name] = f.lastModified + ':' + f.size; if (last.length === fs.length) await local.set('syncSeen', seen);
  const p = progress('Eigene Datei wird geschrieben'); try { const x = await makeFile(all || !ps.length && !last.length, p.set), w = await (await dir.getFileHandle(mine, { create: true })).createWritable(); await w.write(x.b); await w.close(); await local.set('lastSyncOut', x.created); await local.set('lastSync', Date.now()); } finally { p.done(); }
  return true;
}
async function viaFolder(dir, all) { if (await syncFolder(dir, all)) { toast('Abgleich fertig'); render(true); } }
export async function syncView() {
  if (!await local.get('devName')) return h('div.stack', {}, top('Abgleich', '/mehr'), h('section.panel.stack', {}, h('h2', {}, 'Geräte abgleichen'), h('p', {}, 'Bringt iPad, iPhone und PC auf denselben Stand. Jedes Gerät legt eine eigene verschlüsselte Datei in iCloud Drive ab und liest die Dateien der anderen. Änderungen werden zusammengeführt, nichts wird einfach überschrieben.'), h('p.hinweis', { style: { margin: 0 } }, 'Erstelle vor dem ersten Abgleich auf jedem Gerät eine Sicherung und entferne die Testkunden.'), h('div', {}, btn('Dieses Gerät benennen', 'check', async () => { if (await askName()) render(true); }, 'primary big'))));
  const name = await local.get('devName'), ps = await peers(), lo = await local.get('lastSyncOut'), dir = canDir() && await local.get('syncDir'), con = await openConflicts(), nums = sameNumbers(), dups = Object.keys(ps).length ? findDups().length : 0, o = { all: false }, demo = [...S.customers.values()].filter(c => c.demo).length, list = Object.entries(ps).sort((a, b) => cmp(a[1].name, b[1].name));
  const readBtn = btn('Dateien der anderen Geräte einlesen', 'file', async () => { const fs = await pick(''); if (!fs.length) return; const ok = fs.filter(f => f.name.normalize('NFC').includes(EXT.slice(0, 8))); if (!ok.length) return toast(`Bitte Dateien mit der Endung ${EXT} auswählen.`); last = await readAll(ok); if (!last.length) toast(`Das war nur die eigene Datei. Wähle die Dateien der anderen Geräte.`); render(true); }, 'primary big');
  const writeBtn = btn('Eigene Datei ablegen', 'share', () => saveDay(o.all), 'primary big');
  const allT = list.length ? toggle('Alle Fotos und PDFs mitgeben', false, v => { o.all = v; }, 'Nur nötig, wenn ein neues Gerät dazukommt. Sonst enthält die Datei nur, was einem Gerät noch fehlt.') : null;
  return h('div.stack', {}, top('Abgleich', '/mehr'), demo ? h('p.hinweis', { style: { margin: 0 } }, 'Auf diesem Gerät sind noch Testkunden. Entferne sie vor dem Abgleich unter "Mehr", sonst kommen sie auf alle Geräte.') : null,
    last.length ? h('section.panel.stack', {}, h('h2', {}, 'Ergebnis'), last.map(r => h('p', {}, summary(r))), last.some(r => r.missing) ? h('p.muted', {}, `${plural(last.at(-1).missing, 'Foto oder PDF fehlt', 'Fotos oder PDFs fehlen')} hier noch. Lege deine eigene Datei ab, dann liefert das andere Gerät sie beim nächsten Abgleich nach.`) : null, last.some(r => r.skew) ? h('p.hinweis', {}, 'Die Uhrzeit der Geräte weicht stark ab. Bitte auf beiden "automatisch" einstellen.') : null) : null,
    con.length ? h('section.panel.stack', {}, h('h2', {}, `${plural(con.length, 'Angabe', 'Angaben')} auf zwei Geräten geändert`), h('p.muted', {}, 'Vorläufig gilt die neuere Fassung. Wähle, welche stimmt.'), con.slice(0, 60).map(c => conflict(c)), con.length > 1 ? h('div', {}, btn('Überall die neuere Fassung behalten', 'check', async () => { if (await confirm('Neuere Fassungen behalten?', `Gilt für alle ${con.length} Angaben.`, 'Behalten')) { for (const c of con) await resolve(c, c.win === 'a' ? 'ours' : 'theirs'); render(true); } })) : null) : null,
    nums.length ? h('section.panel.stack', {}, h('h2', {}, 'Doppelte Auftragsnummern'), nums.map(l => h('div.stack', {}, h('p.hinweis', { style: { margin: 0 } }, `Auftrag ${l[0].no} gibt es ${l.length}-mal. Gib einem davon eine neue Nummer.`), l.map(d => h('div.item', {}, h('a', { href: '#/beleg/' + d.id }, h('b', {}, S.customers.get(d.customerId).name), h('small.muted', {}, `${fmt(d.date)}, ${money(totals(d).net)} €${d.signature ? ', unterschrieben' : ''}`)), btn('Neue Nummer', 'edit', () => renumber(d))))))) : null,
    dups ? h('div.banner', { style: { margin: 0 } }, h('span', {}, h('b', {}, plural(dups, 'mögliche Dublette', 'mögliche Dubletten')), h('small', {}, 'Zum Beispiel, weil ein Kunde auf zwei Geräten angelegt wurde.')), btn('Prüfen', 'search', () => go('/dubletten'))) : null,
    dir ? h('section.panel.stack', {}, h('h2', {}, 'Abgleichen'), h('p', {}, `Liest die Dateien der anderen Geräte aus dem Ordner "${dir.name}" und legt die eigene dort ab.`), h('div.row', {}, btn('Jetzt abgleichen', 'check', () => viaFolder(dir, o.all), 'primary big'), btn('Woche sichern', 'lock', saveWeek)), h('small.muted', {}, 'Woche sichern gleicht ab und legt zusätzlich eine vollständige Sicherung an.'), allT, h('div', {}, btn('Anderen Ordner wählen', 'file', chooseDir, 'quiet')))
      : [canDir() ? h('section.panel.stack', {}, h('h2', {}, 'Mit Ordner verbinden'), h('p', {}, 'Wähle einmal den Abgleich-Ordner in iCloud Drive. Danach genügt auf diesem PC ein Klick.'), h('div', {}, btn('Ordner auswählen', 'file', chooseDir, 'primary big'))) : null,
        h('section.panel.stack', {}, h('h2', {}, '1. Einlesen'), h('p', {}, 'Wähle in iCloud Drive die Abgleichdateien der anderen Geräte aus, auch mehrere auf einmal.'), h('div', {}, readBtn)),
        h('section.panel.stack', {}, h('h2', {}, '2. Ablegen'), h('p', {}, `Im Teilen-Menü "In Dateien sichern" wählen, dann den Abgleich-Ordner in iCloud Drive. Die alte Datei "${fname(name)}" ersetzen.`), h('div', {}, writeBtn), allT, lo ? h('small.muted', {}, 'Zuletzt abgelegt am ' + when(lo)) : null)],
    h('section.panel', {}, h('h2', {}, 'Geräte'), h('div.item', {}, h('span', {}, h('b', {}, name), h('small.muted', {}, 'Dieses Gerät')), btn('Umbenennen', 'edit', async () => { if (await askName()) render(true); }, 'quiet')),
      list.map(([id, p]) => h('div.item', {}, h('span', {}, h('b', {}, p.name), h('small.muted', {}, `Stand vom ${when(p.created)}`)), h('button.iconbtn', { type: 'button', 'aria-label': p.name + ' entfernen', onclick: async () => { if (await confirm(`${p.name} entfernen?`, 'Nur nötig, wenn du das Gerät nicht mehr benutzt. Deine Daten bleiben erhalten.', 'Entfernen')) { const x = await peers(); delete x[id]; await local.set('syncPeers', x); render(true); } } }, icon('x')))), list.length ? null : h('p.muted', { style: { 'margin-top': '8px' } }, 'Noch kein anderes Gerät eingelesen.')));
}
async function chooseDir() { let d; try { d = await self.showDirectoryPicker({ id: 'mti-abgleich', mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return; throw new Error('Dieser Ordner lässt sich nicht verwenden. Lege in iCloud Drive einen eigenen Ordner an, z. B. "MTI-Abgleich".'); } await local.set('syncDir', d); await local.del('syncSeen'); render(true); }
const conflict = c => {
  const mk = (k, t, v) => h('button.fassung', { type: 'button', onclick: async () => { await resolve(c, k); render(true); } }, h('small.muted', {}, t + (c.win === (k === 'ours' ? 'a' : 'b') ? ', gilt gerade' : '')), h('span.pre', {}, show(c, v)));
  return h('div.konflikt', {}, h('p', {}, h('b', {}, who(c)), ': ' + (c.store === 'settings' ? LABEL.settings[c.rid] : LABEL[c.store][c.field])), h('div.grid2', {}, mk('ours', 'Von diesem Gerät', c.ours), mk('theirs', 'Von ' + c.from, c.theirs)), LONG.has(c.field) && c.ours && c.theirs ? btn('Beide Texte behalten', 'plus', async () => { await resolve(c, 'both'); render(true); }, 'quiet') : null);
};
async function renumber(d) { const n = nextNo(); if (!await confirm(`Neue Nummer ${n} vergeben?`, `Der Auftrag für ${S.customers.get(d.customerId).name} bekommt die Nummer ${n} und ein neues PDF.${d.signature ? ' Artikel, Preise und Unterschrift bleiben unverändert.' : ''} Falls du ihn schon verschickt hast, schicke bitte das neue PDF hinterher.`, 'Nummer ändern')) return; await storeDoc({ ...d, no: String(n) }); toast(`Der Auftrag hat jetzt die Nummer ${n}`); render(true); }
/** Hinweise für die Startseite. */
export async function syncBanner() {
  const c = (await openConflicts()).length, n = sameNumbers().length, t = await local.get('lastSync'), ps = await peers();
  if (c || n) return h('div.banner', {}, h('span', {}, h('b', {}, [c && plural(c, 'Angabe', 'Angaben') + ' auf zwei Geräten geändert', n && plural(n, 'doppelte Auftragsnummer', 'doppelte Auftragsnummern')].filter(Boolean).join(', ')), h('small', {}, 'Bitte einmal prüfen.')), btn('Ansehen', 'eye', () => go('/abgleich'), 'primary'));
  if (Object.keys(ps).length && t && Date.now() - t > 7 * 864e5) return h('div.banner', {}, h('span', {}, h('b', {}, `Letzter Abgleich vor ${Math.floor((Date.now() - t) / 864e5)} Tagen`)), btn('Abgleichen', 'check', () => go('/abgleich')));
  return null;
}
export async function orderHint() { const ps = Object.values(await peers()); if (!ps.length) return null; const t = Math.max(...ps.map(p => p.at)); return h('small.muted', {}, `Letzter Abgleich: ${when(t)}. Wurde seitdem auf einem anderen Gerät ein Auftrag geschrieben, gleiche zuerst ab, sonst ist die Nummer doppelt.`); }
