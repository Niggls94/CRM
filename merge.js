/* Kunden zusammenlegen: passende Einträge vorschlagen, das Ergebnis vorher zeigen, ohne Verlust verbinden und rückgängig machen.
   Abweichende Angaben gehen in die Notizen. Der Stand davor bleibt nur auf diesem Gerät, bis das nächste Mal abgeglichen wird. */
import { h, norm, plural, tick, cmp, icon } from './util.js';
import { S, tx, load, put, putAll, purge, local, blob, contactsOf, visitsOf, filesOf, nameKey, streetKey, phoneKey, reloadOthers, matches, VISIT_MODES } from './db.js';
import { btn, dialog, confirm, toast, progress, progressive, searchList, terrTag, empty } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { docsOf } from './orders.js';
import { mergeHistory } from './historie.js';
import { person, samePerson } from './oldorders.js';
import { joinMerk, openMerk, merkText } from './merken.js';
import { geoText } from './geo.js';

/* ---------- Doppelte Kunden ---------- */
const pairId = (a, b) => 'nodup:' + [a, b].sort().join('|');
export function findDups() {
  const all = [...S.customers.values()], m = new Map(), out = new Map(), add = (k, c) => { if (k) m.has(k) ? m.get(k).push(c) : m.set(k, [c]); }, WHY = { a: 'gleicher Name', n: 'gleiche Kundennummer', s: 'gleiche Anschrift', t: 'gleiche Telefonnummer' };
  for (const c of all) { const nk = nameKey(c.name); if (nk) add('a' + nk, c); if (c.number) add('n' + String(c.number).trim().toLowerCase(), c); if (c.street && c.zip) add('s' + streetKey(c.street) + c.zip, c); if (phoneKey(c.phone)) add('t' + phoneKey(c.phone), c); }
  for (const [k, l] of m) if (l.length > 1 && l.length < 13) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const [a, b] = [l[i], l[j]], id = pairId(a.id, b.id); if (k[0] === 'a' && a.zip && b.zip && a.zip !== b.zip && norm(a.city) !== norm(b.city)) continue; if (S.settings.get(id)?.value) continue;
    const p = out.get(id); if (p) p.why.push(WHY[k[0]]); else out.set(id, { id, a, b, why: [WHY[k[0]]] });
  }
  return [...out.values()].sort((x, y) => y.why.length - x.why.length || cmp(x.a.name, y.a.name));
}
const weight = c => visitsOf(c.id).length * 3 + docsOf(c.id).length * 2 + contactsOf(c.id).length + ['number', 'street', 'zip', 'phone', 'email', 'territoryId', 'klass'].filter(k => c[k]).length;
/* ---------- Ergebnis berechnen ---------- */
const sig = c => [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), adrKey = c => streetKey(c.street || '') + (c.zip || '') + norm(c.city), shipSig = c => [c.shipName, c.shipStreet, [c.shipZip, c.shipCity].filter(Boolean).join(' ')].filter(Boolean).join(', ');
const telKey = s => s.replace(/\D/g, '').replace(/^(0049|49)?0?/, '') || s, parts = (...v) => v.flatMap(x => String(x || '').split(/[,;]/)).map(x => x.trim()).filter(Boolean);
const uniq = (l, key) => { const o = []; for (const v of l) if (!o.some(x => key(x) === key(v))) o.push(v); return o; };
const TEXT = { name: 'Firma', name2: 'Zusatz', number: 'Kundennummer', formerAD: 'Ehemaliger AD', klass: 'Klasse', visitHint: 'Besuchshinweis', rhythmWeeks: 'Besuchsrhythmus in Wochen', visitMode: 'Besuchsart' };
const OWN = new Set(['id', '_f', '_h', 'createdAt', 'updatedAt', 'dev', 'demo', 'importId', 'geo', 'merk', 'inactive', 'notes', 'history', 'lastAct', 'lastVisitImport', 'callAt', 'territoryId', 'terrAuto', 'phone', 'phoneMore', 'email', 'emailMore', 'street', 'zip', 'city', 'shipName', 'shipStreet', 'shipZip', 'shipCity', ...Object.keys(TEXT)]);
const anrede = s => /^\s*(herrn?|hr\.?)\s/i.test(s || '') ? 'Herr' : /^\s*(frau|fr\.?)\s/i.test(s || '') ? 'Frau' : '';
/** Dieselbe Person nur, wenn die Anrede nicht widerspricht. Bei "Frau Meier" und "Birgit Meier" müssen auch Telefon oder E-Mail passen. */
function sameContact(x, k) {
  const a = anrede(x.name), b = anrede(k.name); if (!person(x.name) || (a && b && a !== b)) return false; if (person(x.name) === person(k.name)) return true;
  const t = c => [c.phone, c.mobile].map(phoneKey).filter(Boolean), m = c => String(c.email || '').trim().toLowerCase(); return samePerson(x.name, k.name) && ((!!m(x) && m(x) === m(k)) || t(x).some(n => t(k).includes(n)));
}
function joinContact(x, k) {
  const u = { ...x }, more = [], a = anrede(x.name) || anrede(k.name), long = person(k.name).length > person(x.name).length ? k.name : x.name; u.name = a && !anrede(long) ? `${a} ${long}` : long;
  const nums = () => [u.phone, u.mobile].filter(Boolean).map(telKey); for (const [f, l] of [['phone', 'Weiteres Telefon'], ['mobile', 'Weiteres Handy']]) if (k[f] && !nums().includes(telKey(k[f]))) { if (!u[f]) u[f] = k[f]; else more.push(`${l}: ${k[f]}`); }
  for (const [f, l] of [['email', 'Weitere E-Mail'], ['role', 'Weitere Funktion']]) if (k[f]) { if (!u[f]) u[f] = k[f]; else if (norm(u[f]) !== norm(k[f])) more.push(`${l}: ${k[f]}`); }
  u.note = [u.note, k.note, ...more].filter(Boolean).reduce((s, t) => s.includes(t) ? s : s ? s + '\n' + t : t, ''); return u;
}
/** Rechnet das Ergebnis aus, ohne etwas zu speichern. Vorschau und Zusammenlegen benutzen dieselbe Rechnung. */
export function planMerge(keepId, dropIds) {
  const a = S.customers.get(keepId), drops = [dropIds].flat().map(id => S.customers.get(id)); if (!a || !drops.length || drops.some(b => !b || b === a)) throw new Error('Diese Kunden gibt es so nicht mehr.');
  const up = { ...a }, ks = contactsOf(keepId).map(k => ({ ...k })), ch = new Set(), map = new Map(), gone = [], list = [], rests = [], hs = new Set(docsOf(keepId).map(d => d.hash).filter(Boolean)), T = id => S.territories.get(id)?.name;
  for (const b of drops) {
    const c = { ...up }, rest = [];
    if (!c.street && !c.zip && !c.city) Object.assign(up, { street: b.street || '', zip: b.zip || '', city: b.city || '', geo: b.geo }); else if (sig(b) && adrKey(c) !== adrKey(b)) { if ((!c.street || !c.zip) && (!c.zip || !b.zip || c.zip === b.zip)) { up.street ||= b.street; up.zip ||= b.zip; up.city ||= b.city; } if ((b.street && streetKey(up.street || '') !== streetKey(b.street)) || (b.zip && up.zip !== b.zip) || (b.city && norm(up.city) !== norm(b.city))) rest.push('Adresse: ' + sig(b)); }
    if (b.geo?.lat != null && b.geo.key === geoText(up) && (up.geo?.lat == null || up.geo.key !== geoText(up))) up.geo = b.geo;
    if (!shipSig(c)) Object.assign(up, { shipName: b.shipName || '', shipStreet: b.shipStreet || '', shipZip: b.shipZip || '', shipCity: b.shipCity || '' }); else if (shipSig(b) && norm(shipSig(c)) !== norm(shipSig(b))) rest.push('Lieferadresse: ' + shipSig(b));
    for (const k in TEXT) if (b[k]) { if (!c[k]) up[k] = b[k]; else if (norm(c[k]) !== norm(b[k])) rest.push(`${TEXT[k]}: ${k === 'visitMode' ? VISIT_MODES[b[k]] || b[k] : b[k]}`); }
    if (T(b.territoryId)) { if (!T(c.territoryId) || (c.terrAuto && !b.terrAuto)) { up.territoryId = b.territoryId; up.terrAuto = !!b.terrAuto; } else if (b.territoryId !== c.territoryId && !b.terrAuto) rest.push('Gebiet: ' + T(b.territoryId)); else if (b.territoryId === c.territoryId && !b.terrAuto) up.terrAuto = false; }
    for (const k of ['lastVisitImport', 'lastAct', 'callAt']) if ((b[k] || '') > (c[k] || '')) up[k] = b[k];
    if (!b.inactive !== !c.inactive) { rest.push(`${b.name} war als ${b.inactive ? 'inaktiv' : 'aktiv'} geführt`); up.inactive = false; }
    for (const [k, m, key] of [['phone', 'phoneMore', telKey], ['email', 'emailMore', s => s.toLowerCase()]]) { const l = uniq(parts(c[k], c[m], b[k], b[m]), key); up[k] = l[0] || ''; up[m] = l.slice(1).join(', '); }
    if (b.merk?.length) up.merk = joinMerk(c.merk, b.merk);
    if (b.history?.length) up.history = mergeHistory(b.history, c.history);
    for (const k in b) if (!OWN.has(k) && b[k] !== '' && b[k] != null && (c[k] === '' || c[k] == null)) up[k] = b[k];
    up.notes = [c.notes, b.notes && !String(c.notes || '').includes(b.notes) ? b.notes : '', rest.length ? `Aus zusammengelegtem Eintrag:\n${rest.join('\n')}` : ''].filter(Boolean).join('\n'); rests.push(...rest);
    gone.push(['customers', b.id, keepId]);
    for (const k of contactsOf(b.id)) { const i = ks.findIndex(x => sameContact(x, k)); if (i < 0) { ks.push({ ...k, customerId: keepId, order: ks.length }); ch.add(k.id); } else { ks[i] = joinContact(ks[i], k); ch.add(ks[i].id); map.set(k.id, ks[i].id); gone.push(['contacts', k.id, ks[i].id]); } }
    // Derselbe Altbeleg auf zwei Geräten eingelesen: nur einmal behalten
    for (const d of docsOf(b.id)) if (d.hash) { if (hs.has(d.hash)) { gone.push(['documents', d.id]); if (S.files.has(d.fileId)) gone.push(['files', d.fileId]); } else hs.add(d.hash); }
  }
  const ids = new Set(drops.map(b => b.id)), weg = new Set(gone.map(g => g[1]));
  list.push(['customers', up], ...ks.filter(k => ch.has(k.id)).map(k => ['contacts', k]));
  for (const s of ['visits', 'followups', 'files', 'documents', 'appointments']) for (const r of S[s].values()) if (ids.has(r.customerId) && !weg.has(r.id)) list.push([s, { ...r, customerId: keepId, ...(map.has(r.contactId) ? { contactId: map.get(r.contactId) } : {}) }]);
  for (const t of S.tours.values()) if (t.stops?.some(s => ids.has(s.c))) { const seen = new Set(t.stops.some(s => s.c === keepId) ? [keepId] : []); list.push(['tours', { ...t, stops: t.stops.flatMap(s => { if (!ids.has(s.c)) return [s]; if (seen.has(keepId)) return []; seen.add(keepId); return [{ ...s, c: keepId }]; }) }]); }
  return { a, up, ks, drops, rests, list, gone };
}

/* ---------- Speichern und rückgängig machen ---------- */
const UNDO = 'undo:', bare = ({ geo, _f, _h, updatedAt, dev, ...x }) => JSON.stringify(Object.entries(x).sort((p, q) => p[0] < q[0] ? -1 : 1));
/** Legt Kunden zusammen. Nichts geht verloren: Abweichende Angaben wandern in die Notizen. */
export async function mergeCustomers(keepId, dropIds) {
  const p = planMerge(keepId, dropIds), dr = await local.drafts(), d = p.drops.find(b => dr.some(x => x.cid === b.id));
  if (d) throw new Error(`Bei "${d.name}" ist noch ein angefangener Bericht oder Beleg offen. Bitte zuerst fertigstellen oder verwerfen.`);
  const keys = [...p.list.map(([s, r]) => [s, r.id]), ...p.gone], seen = new Set(), before = [], blobs = [];
  for (const [s, id] of keys) if (!seen.has(s + id) && S[s].has(id)) { seen.add(s + id); before.push([s, structuredClone(S[s].get(id))]); }
  for (const [s, id] of p.gone) if (s === 'files') { const data = await blob(id); if (data) blobs.push({ id, data }); }
  const prev = await local.get(UNDO + keepId), subs = {}; for (const b of p.drops) { const u = await local.get(UNDO + b.id); if (u) subs[b.id] = u; }
  const u = { at: Date.now(), names: p.drops.map(b => b.name), before, blobs, gone: p.gone.map(g => [g[0], g[1]]), after: {}, prev, subs };
  await local.set(UNDO + keepId, u); await putAll(p.list); await purge(p.gone);
  for (const [s, r] of p.list) { const n = S[s].get(r.id); if (n) u.after[s + n.id] = s === 'customers' || s === 'contacts' ? bare(n) : n.updatedAt; } await local.set(UNDO + keepId, u); for (const b of p.drops) await local.del(UNDO + b.id);
  return S.customers.get(keepId);
}
/** Sobald ein anderes Gerät den neuen Stand kennen kann, geht es nicht mehr zurück. Dann wird der alte Stand gelöscht. */
async function undoOf(id) {
  const last = Math.max(await local.get('lastSyncOut') || 0, ...Object.values(await local.get('syncPeers') || {}).map(p => p.at || 0));
  const all = await tx('local', 'readonly', t => t.objectStore('local').getAllKeys(IDBKeyRange.bound(UNDO, UNDO + '\uffff'))); let out = null;
  for (const k of all) { const u = await local.get(k); if (!u) continue; if (u.at <= last || !S.customers.has(k.slice(UNDO.length))) await local.del(k); else if (k === UNDO + id) out = u; } return out;
}
const changedSince = u => u.before.some(([s, r]) => (s === 'customers' || s === 'contacts') && u.after[s + r.id] && S[s].has(r.id) && bare(S[s].get(r.id)) !== u.after[s + r.id]);
export async function undoMerge(keepId) {
  const u = await undoOf(keepId); if (!u) throw new Error('Das geht nicht mehr, weil seitdem abgeglichen wurde.');
  const gone = new Set(u.gone.map(([s, id]) => s + id)), raw = [], moved = [];
  for (const [s, r] of u.before) { const n = S[s].get(r.id); if (gone.has(s + r.id)) raw.push([s, r]); else if (!n) continue; else if (s === 'customers' || s === 'contacts' || n.updatedAt === u.after[s + r.id]) raw.push([s, r]); else if (s !== 'tours') moved.push([s, { ...n, customerId: r.customerId, ...('contactId' in r ? { contactId: r.contactId } : {}) }]); }
  await tx([...new Set(raw.map(x => x[0])), 'purged', 'blobs', 'local'], 'readwrite', t => {
    for (const [s, r] of raw) t.objectStore(s).put(r); for (const b of u.blobs) t.objectStore('blobs').put(b); for (const [, id] of u.gone) t.objectStore('purged').delete(id);
    const l = t.objectStore('local'); if (u.prev) l.put({ id: UNDO + keepId, v: u.prev }); else l.delete(UNDO + keepId); for (const [id, v] of Object.entries(u.subs || {})) l.put({ id: UNDO + id, v }); l.put({ id: 'dirty', v: true });
  });
  await load(); if (moved.length) await putAll(moved); reloadOthers();
}
async function askUndo(id) {
  const u = await undoOf(id); if (!u) return toast('Das geht nicht mehr, weil seitdem abgeglichen wurde.');
  if (changedSince(u) && !await confirm('Trotzdem rückgängig machen?', 'Du hast seit dem Zusammenlegen Kundendaten oder Ansprechpartner geändert. Diese Änderungen gehen dabei verloren. Neue Besuche und Belege bleiben erhalten.', 'Rückgängig machen', true)) return;
  await undoMerge(id); toast('Die Kunden sind wieder getrennt'); render(true);
}
/** Hinweis in der Kartei, solange sich das Zusammenlegen zurücknehmen lässt. */
export async function undoPanel(id) {
  const u = await undoOf(id); if (!u) return null; const d = new Date(u.at);
  return h('div.item.rueck', {}, h('span', {}, h('b', {}, `Zusammengelegt mit ${u.names.join(' und ')}`), h('small.muted', {}, `${d.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}. Rückgängig geht bis zum nächsten Sichern oder Abgleichen.`)), btn('Rückgängig', 'back', () => askUndo(id)));
}

/* ---------- Auswählen und bestätigen ---------- */
const counts = c => [plural(visitsOf(c.id).length, 'Besuch', 'Besuche'), plural(docsOf(c.id).length, 'Beleg', 'Belege'), plural(contactsOf(c.id).length, 'Ansprechpartner', 'Ansprechpartner')].join(', ');
const aktiv = () => h('span.aktiv', {}, 'Gerade geöffnet');
const line = (c, open) => h('span', {}, h('b', {}, c.name), open && aktiv(), h('small.muted', {}, [c.name2, c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'ohne Adresse'), (c.number || c.phone) && h('small.muted', {}, [c.number && 'Kundennummer ' + c.number, c.phone].filter(Boolean).join(', ')), h('small.muted', {}, counts(c)));
const GEN = new Set('gmbh ggmbh mbh und co kg ag ohg gbr ev eg klinik klinikum kliniken krankenhaus haus heim pflege pflegeheim seniorenheim seniorenzentrum schule stadt gemeinde hotel der die das fuer für am im service services group gruppe deutschland international'.split(' '));
/** Kunden, die wahrscheinlich derselbe sind, die besten zuerst. */
export function similar(c) {
  const words = x => new Set(norm(`${x.name} ${x.name2 || ''}`).split(' ').filter(w => w.length > 3 && !GEN.has(w) && !norm(x.city).split(' ').includes(w))), mine = words(c), df = new Map(), out = [], tel = x => parts(x.phone, x.phoneMore).map(phoneKey).filter(Boolean), t = tel(c);
  for (const x of S.customers.values()) for (const w of words(x)) if (mine.has(w)) df.set(w, (df.get(w) || 0) + 1);
  for (const x of S.customers.values()) {
    if (x.id === c.id) continue; let s = 0; const near = (c.zip && x.zip === c.zip) || (c.city && norm(x.city) === norm(c.city)), w = [...words(x)].filter(y => mine.has(y) && df.get(y) < 13).length;
    if (c.number && String(x.number).trim() === String(c.number).trim()) s += 6; if (c.street && x.street && streetKey(x.street) === streetKey(c.street) && near) s += 5; if (t.length && tel(x).some(n => t.includes(n))) s += 4;
    if (nameKey(c.name) && nameKey(x.name) === nameKey(c.name)) s += near ? 5 : 2; if (w) s += near ? 3 + w : (!x.city && !x.zip) || (!c.city && !c.zip) ? 2 : 0; if (s > 1) out.push([s, x]);
  }
  return out.sort((a, b) => b[0] - a[0] || cmp(a[1].name, b[1].name)).slice(0, 8).map(x => x[1]);
}
/** Kunden zum Zusammenlegen ankreuzen. Der geöffnete Kunde steht fest oben und ist in der Liste gesperrt. */
async function pickMerge(c) {
  const sel = new Set(), sim = similar(c); let foot;
  const draw = x => x.id === c.id ? h('div.line.gesperrt', {}, line(x, true)) : h('button.line.wahl', { type: 'button', 'aria-pressed': String(sel.has(x.id)), style: { '--c': S.territories.get(x.territoryId)?.color || 'transparent' }, onclick: e => { const on = !sel.has(x.id); if (on) sel.add(x.id); else sel.delete(x.id); e.currentTarget.setAttribute('aria-pressed', String(on)); upd(); } }, line(x), h('i.haken', {}, icon('check')));
  const upd = () => { foot ||= box.closest('dialog')?.querySelector('.dfoot .primary'); if (foot) { foot.disabled = !sel.size; foot.textContent = sel.size > 1 ? `Weiter mit ${sel.size} Kunden` : 'Weiter'; } chosen.replaceChildren(...(sel.size ? [h('p', {}, h('b', {}, 'Ausgewählt: '), [...sel].map(id => S.customers.get(id)).map(x => [x.name, x.city].filter(Boolean).join(', ')).join('; '))] : [])); };
  const all = () => [...S.customers.values()].sort((a, b) => cmp(a.name, b.name)), chosen = h('div', { 'aria-live': 'polite' });
  const kopf = h('p.muted', {}), box = h('div.stack.zusammen', {}, h('div.item.offenkunde', {}, line(c, true)), chosen, kopf, searchList('Firma, Ort, PLZ oder Ansprechpartner', w => { kopf.textContent = w.length ? 'Tippe an, was dazugehört. Mehrere sind möglich.' : sim.length ? 'Ähnliche Kunden. Tippe an, was dazugehört, oder suche oben im Feld.' : 'Suche den zweiten Eintrag. Mehrere sind möglich.'; return w.length ? all().filter(x => matches(x, w)) : sim.length ? sim : all().filter(x => x.id !== c.id); }, draw, { focus: !sim.length }));
  setTimeout(upd); const ok = await dialog('Mit welchem Kunden zusammenlegen?', box, [['Abbrechen', false], ['Weiter', true, 'primary']]); return ok ? [...sel].map(id => S.customers.get(id)).filter(Boolean) : [];
}
/** Zeigt die fertige Kartei. "kommt dazu" steht bei allem, was im bleibenden Eintrag bisher fehlt. */
function preview(keepId, l) {
  const p = planMerge(keepId, l.filter(x => x.id !== keepId).map(x => x.id)), { a, up } = p, neu = () => h('span.dazu', {}, 'kommt dazu'), fact = (k, v) => v && h('div', {}, h('dt', {}, k), h('dd', {}, v)), one = (k, t, v = up[k]) => up[k] && fact(t, [v, !a[k] && [' ', neu()]]);
  const many = (v, old, key) => v.length > 0 && v.map(n => h('p', {}, n, !old.some(o => key(o) === key(n)) && [' ', neu()])), low = s => s.toLowerCase(), ids = l.map(x => x.id), gone = new Set(p.gone.map(g => g[1])), sum = f => ids.reduce((n, id) => n + f(id).filter(r => !gone.has(r.id)).length, 0), had = new Set(contactsOf(keepId).map(k => k.id)), doppelt = p.gone.filter(g => g[0] === 'documents').length;
  return h('div.ergebniskartei.stack', {}, h('h3', {}, 'So sieht die Kartei danach aus'), h('div', {}, h('b', {}, up.name), up.name2 && h('p', {}, up.name2), sig(up) && h('p', {}, sig(up), !sig(a) && [' ', neu()]), up.territoryId && terrTag(up.territoryId)),
    h('dl.facts', {}, one('number', 'Kundennummer'), fact('Telefon', many(parts(up.phone, up.phoneMore), parts(a.phone, a.phoneMore), telKey)), fact('E-Mail', many(parts(up.email, up.emailMore), parts(a.email, a.emailMore), low)), shipSig(up) && fact('Lieferadresse', [shipSig(up), !shipSig(a) && [' ', neu()]]), one('klass', 'Klasse'), one('visitMode', 'Besuchsart', VISIT_MODES[up.visitMode]), one('rhythmWeeks', 'Besuchsrhythmus', `alle ${up.rhythmWeeks} Wochen`), one('formerAD', 'Ehemaliger AD'), one('visitHint', 'Besuchshinweis')),
    p.ks.length ? h('div', {}, h('b', {}, `Ansprechpartner (${p.ks.length})`), p.ks.map(k => h('p', {}, [k.name, k.role, k.phone, k.mobile, k.email].filter(Boolean).join(', '), !had.has(k.id) && [' ', neu()], k.note && h('small.muted.pre', {}, k.note)))) : null,
    h('div', {}, h('b', {}, 'Verlauf'), h('p', {}, [plural(sum(visitsOf), 'Besuch', 'Besuche'), plural(sum(docsOf), 'Beleg', 'Belege'), plural(sum(filesOf), 'Datei', 'Dateien'), up.history?.length && plural(up.history.length, 'Eintrag in der Bestellhistorie', 'Einträge in der Bestellhistorie')].filter(Boolean).join(', ')), doppelt ? h('small.muted', {}, `${plural(doppelt, 'Beleg ist', 'Belege sind')} doppelt vorhanden und ${doppelt === 1 ? 'bleibt' : 'bleiben'} einmal erhalten.`) : null),
    openMerk(up).length ? h('div', {}, h('b', {}, 'Für den nächsten Besuch'), openMerk(up).length > openMerk(a).length && [' ', neu()], h('p', {}, merkText(up))) : null,
    up.notes ? h('div', {}, h('b', {}, 'Notizen'), up.notes !== (a.notes || '') && [' ', neu()], h('p.pre', {}, up.notes)) : null);
}
/** Zeigt alle gewählten Kunden und das Ergebnis. Gibt den bleibenden Kunden zurück. */
export async function mergeDialog(l, openId) {
  l = [...l].sort((a, b) => weight(b) - weight(a)); let keep = l[0].id; const erg = h('div'), opts = h('div.bleibt', { role: 'group', 'aria-label': 'Welcher Name und welche Adresse sollen oben stehen?' });
  const draw = () => { opts.replaceChildren(...l.map(c => h('button.line.wahl', { type: 'button', 'aria-pressed': String(c.id === keep), onclick: () => { keep = c.id; draw(); } }, line(c, c.id === openId), h('i.haken', {}, icon('check'))))); erg.replaceChildren(preview(keep, l)); }; draw();
  const ok = await dialog('Kunden zusammenlegen', h('div.stack', {}, h('p', {}, h('b', {}, 'Es geht nichts verloren. '), 'Wähle nur, welcher Name und welche Adresse oben stehen sollen. Alles andere kommt dazu.'), opts, erg), [['Abbrechen', false], ['Zusammenlegen', true, 'primary']]);
  if (!ok) return null; const r = await mergeCustomers(keep, l.filter(c => c.id !== keep).map(c => c.id)); toast('Kunden zusammengelegt', 'Rückgängig', () => askUndo(keep).catch(e => toast(e.message))); return r;
}
export async function mergeWith(c) { const l = await pickMerge(c); if (!l.length) return; const r = await mergeDialog([c, ...l], c.id); if (r) { go('/kunde/' + r.id); render(true); } }
export async function duplicates() {
  const l = findDups(), box = h('div.stack'), sure = p => nameKey(p.a.name) === nameKey(p.b.name) && p.a.zip && p.a.zip === p.b.zip && streetKey(p.a.street || '') === streetKey(p.b.street || '') && norm(p.a.name2) === norm(p.b.name2) && (!p.a.number || !p.b.number || p.a.number === p.b.number), ns = l.filter(sure).length;
  const all = async () => {
    if (!await confirm('Alle gleichen Kunden zusammenlegen?', `${plural(ns, 'Paar stimmt', 'Paare stimmen')} in Firma, Zusatz und Anschrift überein. Es bleibt jeweils der Eintrag mit mehr Verlauf, alle Angaben des anderen kommen dazu. In der Kartei kannst du es einzeln rückgängig machen, bis du das nächste Mal abgleichst.`, 'Zusammenlegen')) return;
    const p = progress('Kunden werden zusammengelegt'); let n = 0, open = 0; try { for (const x of l.filter(sure)) { const a = S.customers.get(x.a.id), b = S.customers.get(x.b.id); if (a && b) { const k = weight(b) > weight(a) ? b : a; try { await mergeCustomers(k.id, k === a ? b.id : a.id); n++; } catch { open++; } } p.set((n + open) / ns); await tick(); } } finally { p.done(); } toast(`${plural(n, 'Paar', 'Paare')} zusammengelegt${open ? `, ${open} mit offenem Entwurf ausgelassen` : ''}`); render(true);
  };
  progressive(box, l, p => h('section.panel.stack', {}, h('p.muted', {}, [...new Set(p.why)].join(', ')), [p.a, p.b].map(c => h('a.item', { href: '#/kunde/' + c.id }, line(c))), h('div.row', {}, btn('Zusammenlegen', 'check', async () => { if (await mergeDialog([p.a, p.b])) render(true); }, 'primary'), btn('Sind verschiedene Kunden', 'x', async () => { await put('settings', { id: p.id, value: true }); render(true); }))), 25);
  return h('div.stack', {}, top('Doppelte Kunden', '/mehr'), h('p', {}, l.length ? `${plural(l.length, 'mögliches Paar', 'mögliche Paare')} gefunden. Es wird nur zusammengelegt, was du bestätigst.` : ''), ns > 1 ? h('div', {}, btn(`${ns} Paare mit gleicher Firma und Anschrift zusammenlegen`, 'check', all)) : null, l.length ? box : empty('Keine doppelten Kunden gefunden.'));
}
