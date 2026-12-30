/* Alte Auftrags- und Angebots-PDFs einlesen: Felder erkennen, zu Kunden bündeln, prüfen lassen, ablegen.
   Alles läuft auf dem Gerät. Dazu: doppelte Kunden finden und ohne Verlust zusammenlegen. */
import { h, norm, uid, iso, fmt, today, plural, tick, safeName, cmp } from './util.js';
import { S, put, putAll, purge, local, contactsOf, visitsOf, filesOf, nameKey, streetKey, phoneKey } from './db.js';
import { btn, field, input, choice, toggle, dialog, confirm, toast, pick, progress, progressive, empty, customerPicker, pdfLib, viewPdf } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { dec, money, totals, nextNo, docsOf } from './orders.js';

const clean = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
const MAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/u;
const DUMMY = /^(angebot|bitte mit bildern|angebot,? bitte mit bildern|wie lieferadresse|dito|siehe links|s\. ?o\.?|-+)$/i;
const phoneOk = s => { s = clean(s).replace(/^(tel(efon)?|mobil|handy)[.:\s]*/i, ''); return /^49\d{8,}$/.test(s) ? '+' + s : s; };
const person = s => norm(s).replace(/^(herrn?|frau|hr|fr)\s+/, '').trim();

/* ---------- PDF lesen ---------- */
let worker;
async function readPages(data) {
  const lib = await pdfLib(); worker ??= new lib.PDFWorker(); const task = lib.getDocument({ data, worker, isEvalSupported: false }), d = await task.promise, pages = [];
  try {
    for (let i = 1; i <= Math.min(d.numPages, 20); i++) {
      const p = await d.getPage(i), v = p.getViewport({ scale: 1 }), r = p.streamTextContent().getReader(), t = [];
      for (; ;) { const { value, done } = await r.read(); if (done) break; for (const x of value.items) if (x.str?.trim()) t.push({ s: x.str.normalize('NFC').trim(), x: x.transform[4], y: v.height - x.transform[5], w: x.width, h: Math.abs(x.transform[3]) || x.height, r: x.transform[4] + x.width }); }
      pages.push({ w: v.width, t }); p.cleanup();
    }
  } finally { await task.destroy(); }
  return pages;
}
const joinLine = l => clean(l.sort((a, b) => Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x).map(i => i.s).join(' '));
/** Erkennt die Felder am Formular selbst: Jeder Wert steht rechts oder unterhalb seiner Beschriftung. */
export function parsePages(pages) {
  const { w, t } = pages[0], k = w / 906.3, find = (re, f = () => true) => t.filter(i => re.test(i.s) && f(i)).sort((a, b) => a.y - b.y)[0];
  const left = find(/^Lieferadresse:?$/i), right = find(/^(Post|Rechnungs)adresse:?$/i), tab = find(/^Artikel ?Nr\.?$/i); if (!left || !right || !tab) return null;
  const LAB = [['name', /^Firma:?$/i], ['street', /^Stra(ß|ss)e:?$/i], ['city', /^PLZ ?\/ ?Ort:?$/i], ['contact', /^Z\.? ?H(D|d)\.? ?v(on|\.)?:?$/i], ['phone', /^Telefon:?$/i], ['email', /^E-?Mail:?$/i], ['shipDay', /^Versandtag:?$/i], ['shipNote', /^Versandhinweis:?$/i]];
  const hint = find(/^Hiermit bestellen|^Unser Angebot/i), end = Math.min(tab.y, hint?.y ?? 1e9) - 6 * k;
  const isLab = i => LAB.some(([, re]) => re.test(i.s)), body = t.filter(i => i.y > left.y + 3 * k && i.y < end);
  const block = (x0, x1) => {
    const o = {}, inCol = body.filter(i => i.x >= x0 && i.x < x1), labs = inCol.filter(isLab).sort((a, b) => a.y - b.y);
    labs.forEach((l, n) => {
      const key = LAB.find(([, re]) => re.test(l.s))[0], y1 = labs[n + 1]?.y ?? end, v = inCol.filter(i => !isLab(i) && i.y >= l.y - 3 * k && i.y < y1 - 3 * k), rows = [];
      for (const i of v.sort((a, b) => a.y - b.y || a.x - b.x)) { const q = rows.at(-1); if (q && Math.abs(q[0].y - i.y) < 5 * k) q.push(i); else rows.push([i]); }
      o[key] = rows.map(joinLine).filter(Boolean);
    }); return o;
  };
  const L = block(left.x - 12 * k, right.x - 6 * k), R = block(right.x - 6 * k, 1e9), all = [...Object.values(L), ...Object.values(R)].flat();
  const adr = b => {
    const f = l => (l || []).filter(x => !DUMMY.test(x)), [name = '', ...rest] = f(b.name), c = f(b.city).join(' '), m = c.match(/^(?:(?:D|DE|A|CH)[- ]+)?(\d{4,5})\s*(.*)$/i);
    return { name, name2: rest.join(', '), street: f(b.street).join(', '), zip: m?.[1] || '', city: m ? m[2] : c };
  };
  const ship = adr(L), post = adr(R), other = !!(post.name || post.street) && !!(post.street || post.zip) && (post.name + post.street + post.zip !== ship.name + ship.street + ship.zip), bill = other ? { ...post, name: post.name || ship.name } : { ...ship };
  const mail = all.map(s => s.match(MAIL)?.[0]).find(Boolean) || '', noMail = l => clean((l || []).join(' ').replace(MAIL, '')).replace(/^[,;\/ ]+|[,;\/ ]+$/g, '');
  const at = re => { const l = find(re, i => i.y < left.y); return l ? joinLine(t.filter(i => i !== l && i.x > l.r - 2 && Math.abs(i.y - l.y) < 9 * k)) : ''; };
  const no = at(/^Auftrags-?Nr\.?:?$/i), dm = at(/^Datum:?$/i).match(/(\d{1,2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{2,4})/);
  let date = ''; if (dm) { const y = +dm[3] + (dm[3].length < 3 ? 2000 : 0), x = new Date(y, dm[2] - 1, +dm[1], 12); if (x.getMonth() === dm[2] - 1 && x.getDate() === +dm[1]) date = iso(x); }
  const isQ = all.some(s => /^angebot\b/i.test(s)) || t.some(i => /^Unser Angebot/i.test(i.s)), num = no.match(/\d+/)?.[0] || '';
  const cn = find(/^Kundenauftragsnummer$/i), custOrderNo = cn ? joinLine(t.filter(i => i !== cn && i.x >= cn.x - 4 * k && i.x < cn.x + 340 * k && i.y > cn.y + 4 * k && i.y < left.y - 8 * k && !/^(Verkäufer-?|Code\b)/i.test(i.s))) : '';
  const out = { type: num && !/angebot/i.test(no) ? 'auftrag' : 'angebot', sure: !!num || isQ, no: num, date, custOrderNo, ship, bill, other, contact: noMail(L.contact) || noMail(R.contact), phone: phoneOk(noMail(L.phone) || noMail(R.phone)), email: mail, shipDay: noMail(L.shipDay), shipNote: noMail(R.shipNote || L.shipNote), items: [], total: null, disc: '', delivery: 'unfrei' };
  for (const p of pages) parseTable(p, out); return out;
}
const NUM = /^-?\d[\d.]*(?:,\d+)?$/;
function parseTable({ w, t }, out) {
  const k = w / 906.3, hd = re => t.find(i => re.test(i.s)), a = hd(/^Artikel ?Nr\.?$/i); if (!a) return; const row = t.filter(i => Math.abs(i.y - a.y) < 6 * k);
  const g = re => row.find(i => re.test(i.s)), B = g(/^Artikelbeschreibung$/i), Z = g(/Zusatz$/i), K = g(/^Kosten$/i); let M = g(/^Menge$/i), P = g(/^Preis/i); const MP = g(/^Menge\s+Preis/i);
  if (MP) { M = { x: MP.x, w: MP.w * .36 }; P = { x: MP.x + MP.w * .43, w: MP.w * .57 }; } if (!B || !Z || !K || !M || !P) return;
  const RB = g(/^Rabatt$/i), cols = [['qty', M], ['price', P], ['cost', K], ...(RB ? [['disc', RB]] : [])], stop = t.filter(i => i.y > a.y && /^(Die Lieferung erfolgt|Einkäufer Unterschrift|Zwischensumme|Gesamt netto|Preise zuzüglich|Seite \d+ von \d+$|Postfach:)/i.test(i.s)).sort((x, y) => x.y - y.y)[0]?.y ?? 1e9;
  const cells = t.filter(i => i.y > a.y + 6 * k && i.y < stop - 3 * k && i.s !== '€').map(i => {
    if (i.x < B.x - 6 * k) return { ...i, c: 'sku' }; if (i.x < Z.x - 6 * k) return { ...i, c: 'name' }; const v = i.s.replace(/\s*[€%]$/, '');
    if (i.x > M.x - 14 * k && (NUM.test(v) || v === '?')) { const q = cols.map(([n, c]) => [n, Math.min(Math.abs(i.r - c.x - c.w), Math.abs(i.x + i.w / 2 - c.x - c.w / 2))]).sort((x, y) => x[1] - y[1])[0][0]; return { ...i, s: v, c: q }; }
    return { ...i, c: 'extra' };
  });
  // Jede Tabellenzeile beginnt dort, wo Artikelnummer, Menge oder Kosten stehen; weitere Textzeilen gehören dazu.
  const ys = []; for (const c of cells.filter(c => c.c !== 'name' && c.c !== 'extra').sort((x, y) => x.y - y.y)) if (!ys.length || c.y - ys.at(-1) > 5 * k) ys.push(c.y);
  const rows = ys.map((y, n) => cells.filter(c => c.y > y - 5 * k && c.y < (ys[n + 1] ?? 1e9) - 5 * k)); const val = (r, c) => joinLine(r.filter(i => i.c === c));
  for (const r of rows) {
    const sku = val(r, 'sku'), qty = dec(val(r, 'qty')), cost = dec(val(r, 'cost')), ps = val(r, 'price'), nm = r.filter(i => i.c === 'name').sort((x, y) => x.y - y.y), big = nm[0]?.h || 0, name = joinLine(nm.filter(i => i.h > big * .9)), small = joinLine(nm.filter(i => i.h <= big * .9)), extra = val(r, 'extra'), last = out.items.at(-1);
    if (!sku && qty == null) {
      if (!name && !extra) { if (cost > 0) out.total = cost; continue; }
      if (last && !cost) { last.note = clean([last.note, name, small].filter(Boolean).join(' ')); if (extra) last.extra = clean([last.extra, extra].filter(Boolean).join(' ')); continue; }
    }
    if (!name && !sku) continue; const n = qty || 1; let price = dec(ps), disc = dec(val(r, 'disc')) || 0;
    if (price == null || (cost != null && cost > 0 && !disc && Math.abs(price * n - cost) > .02)) price = cost != null ? Math.round(cost / n * 1000) / 1000 : null;
    out.items.push({ productId: '', sku, name: name || sku, note: small, tiers: [], check: '', qty: n, price: price == null ? '0' : String(price).replace('.', ','), manual: true, disc: disc ? String(disc).replace('.', ',') : '', extra });
  }
  const below = t.filter(i => i.y >= stop - 3 * k), gn = below.find(i => /^Gesamt netto$/i.test(i.s)); if (gn) out.total = dec(joinLine(below.filter(i => i !== gn && Math.abs(i.y - gn.y) < 4 * k && i.x > gn.x))) ?? out.total;
  const rb = below.find(i => /^Rabatt [\d,.]+ ?%$/i.test(i.s)); if (rb) out.disc = rb.s.replace(/[^\d,.]/g, ''); if (below.some(i => /erfolgt frei Haus/i.test(i.s))) out.delivery = 'frei';
}
/** Zerlegt "Firma, Straße 1, 12345 Ort (Herr X).pdf". Dient nur zum Füllen von Lücken. */
export function parseName(file, firm = '') {
  let s = file.normalize('NFC').replace(/\.pdf$/i, ''); const m = s.match(/^(.*?)(?:^|[^\d])(\d{5})(?!\d)[\s_,]*(.*)$/); const o = { name: '', name2: '', street: '', zip: '', city: '', contact: '', angebot: /angebot/i.test(s) };
  const nice = x => clean(x.replace(/(\d)[_:](?=\d)/g, '$1/').replace(/_/g, ' ')).replace(/^[\s,;()\-]+|[\s,;(\-]+$/g, ''); if (!m) return o;
  o.zip = m[2]; const after = nice(m[3]), pm = after.match(/\(?\b(Herrn?|Frau|Hr\.|Fr\.)\s+[^()\d,]+/i); if (pm) o.contact = nice(pm[0]).replace(/^Herrn /i, 'Herr ');
  o.city = nice((pm ? after.slice(0, pm.index) : after).replace(/\s*(angebot|auftrag|kopie|\d|\().*$/i, ''));
  let pre = nice(m[1]).replace(/^(angebot|auftrag)\s*\d*\s*[-,]?\s*/i, ''); const seg = pre.split(/\s*,\s*/).filter(Boolean), W = '(?:stra(?:ß|ss)e|str\\.?|platz|weg|allee|gasse|ring|damm|ufer|markt|hof|berg|graben|wall|chaussee|steig|pfad)';
  if (seg.length > 1 && /\d/.test(seg.at(-1))) { o.street = seg.pop(); o.name = seg.shift(); o.name2 = seg.join(', '); }
  else { const q = pre.match(new RegExp(`((?:(?:Am|An der|An den|Auf der|Auf dem|Im|In der|Zum|Zur|Alte[rs]?|Neue[rs]?)\\s+)?(?:[\\p{L}.\\-]*${W}|[\\p{L}\\-]+)\\s*\\d+\\s*[a-z]?(?:\\s*[-/+]\\s*\\d+\\s*[a-z]?)?)$`, 'iu')); if (q) { o.street = q[1]; pre = nice(pre.slice(0, q.index)); } o.name = pre; }
  if (firm && norm(o.name).startsWith(norm(firm)) && norm(o.name) !== norm(firm)) { const n = firm.split(/\s+/).length; o.name2 = clean([o.name.split(/\s+/).slice(n).join(' '), o.name2].filter(Boolean).join(', ')); o.name = firm; }
  return o;
}
export async function readOrder(file) {
  const e = { file, name: clean(file.name), warn: [], skip: false }, buf = await file.arrayBuffer();
  e.hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
  let d = null; try { const pages = await readPages(new Uint8Array(buf)); d = parsePages(pages); if (!d) e.warn.push(pages.some(p => p.t.length) ? 'Der Aufbau dieser Datei ist nicht wie dein Auftragsformular.' : 'Die Datei enthält nur ein Bild, keinen lesbaren Text.'); } catch { e.warn.push('Diese Datei ließ sich nicht öffnen.'); e.broken = true; }
  e.read = !!d; const f = parseName(file.name, d?.bill.name); d ||= { type: f.angebot ? 'angebot' : 'auftrag', sure: true, no: '', date: '', custOrderNo: '', ship: null, bill: { name: '', name2: '', street: '', zip: '', city: '' }, other: false, contact: '', phone: '', email: '', shipDay: '', shipNote: '', items: [], total: null, disc: '', delivery: 'unfrei' };
  const b = d.bill; let used = false; const fits = !b.zip || b.zip === f.zip;
  if (!b.name && f.name) { b.name = f.name; b.name2 ||= f.name2; used = true; } if (fits && f.zip && (!b.street || !b.zip || !b.city)) { b.street ||= f.street; b.zip ||= f.zip; b.city ||= f.city; b.name2 ||= f.name2; used = true; } if (!d.contact && f.contact) { d.contact = f.contact; used = true; }
  if (!d.other) d.ship = { ...b }; if (used) e.warn.push('Angaben aus dem Dateinamen ergänzt.');
  if (d.type === 'angebot' && !d.sure) e.warn.push('Ohne Auftragsnummer, deshalb als Angebot eingeordnet.');
  e.d = d; e.c = { ...b, contact: d.contact, phone: d.phone, email: d.email, ...(d.other ? { shipName: d.ship.name === b.name ? '' : d.ship.name, shipStreet: d.ship.street, shipZip: d.ship.zip, shipCity: d.ship.city } : {}) };
  if (e.read) { const sum = totals(d).net; if (!d.items.length) e.warn.push('Keine Artikel erkannt.'); else if (d.total != null && Math.abs(sum - d.total) > .05) e.warn.push(`Im PDF steht ${money(d.total)} € als Summe, die erkannten Artikel ergeben ${money(sum)} €.`); }
  return e;
}

/* ---------- Bündeln ---------- */
const sameFirm = (a, b) => nameKey(a.name) && nameKey(a.name) === nameKey(b.name) && (a.zip === b.zip || !a.zip || !b.zip);
const lack = e => [!e.c.name.trim() && 'Firma', !e.d.date && 'Datum'].filter(Boolean);
export function bundle(entries) {
  const gs = [], cust = [...S.customers.values()];
  const have = new Set([...S.documents.values()].map(d => d.hash).filter(Boolean)), nos = new Map([...S.documents.values()].filter(d => d.type === 'auftrag').map(d => [String(+d.no), d])), seen = new Set();
  const list = [...entries].sort((a, b) => !!b.c.zip - !!a.c.zip || (b.d.date || '').localeCompare(a.d.date || ''));
  for (const e of list) {
    e.dup = ''; if (have.has(e.hash)) e.dup = 'Diese Datei ist schon eingelesen.'; else if (seen.has(e.hash)) e.dup = 'Dieselbe Datei wurde zweimal ausgewählt.';
    else if (e.d.type === 'auftrag' && e.d.no && nos.has(String(+e.d.no))) { const x = nos.get(String(+e.d.no)), c = S.customers.get(x.customerId); if (c && nameKey(c.name) === nameKey(e.c.name) && x.date === e.d.date) e.dup = `Auftrag ${e.d.no} steht schon in der Kartei.`; }
    seen.add(e.hash); if (e.dup || e.skip || e.broken) continue;
    const fix = e.force && S.customers.has(e.force) ? e.force : '', m = gs.filter(g => fix || g.fix ? g.fix === fix : sameFirm(g.c, e.c)); let g = m.length === 1 || m[0]?.c.zip === e.c.zip ? m[0] : null; if (!g || (!fix && !nameKey(e.c.name))) gs.push(g = { c: { ...e.c }, list: [], ks: [], act: '', fix });
    g.list.push(e); if (e.act) g.act = e.act;
  }
  const num = new Map(); for (const g of gs) for (const e of g.list) if (e.d.type === 'auftrag' && e.d.no) num.set(+e.d.no, [...(num.get(+e.d.no) || []), e]);
  for (const g of gs) {
    g.list.sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '')); g.c = {};
    for (const e of g.list) { for (const [k, v] of Object.entries(e.c)) if (v && !g.c[k]) g.c[k] = v; if (e.c.contact && !g.ks.some(k => person(k.name) === person(e.c.contact))) g.ks.push({ name: e.c.contact, phone: e.c.phone || '', email: e.c.email || '' }); }
    for (const k of ['name', 'name2', 'street', 'zip', 'city', 'phone', 'email']) g.c[k] ||= '';
    const m = cust.filter(c => sameFirm(c, g.c)), sure = S.customers.get(g.fix) || m.find(c => c.zip === g.c.zip) || (m.length === 1 ? m[0] : null), maybe = sure ? null : cust.find(c => (g.c.street && g.c.zip && c.zip === g.c.zip && streetKey(c.street || '') === streetKey(g.c.street)) || (phoneKey(g.c.phone) && phoneKey(c.phone) === phoneKey(g.c.phone)));
    g.hit = sure || maybe || null; g.why = sure ? '' : maybe ? (streetKey(maybe.street || '') === streetKey(g.c.street) && g.c.street ? 'gleiche Anschrift' : 'gleiche Telefonnummer') : '';
    g.act = g.act === 'merge' && !g.hit ? '' : g.act; g.act ||= sure ? 'merge' : 'new';
    g.lack = [...new Set(g.list.flatMap(lack))]; g.warn = g.list.flatMap(e => [...e.warn, ...(num.get(+e.d.no)?.length > 1 && e.d.type === 'auftrag' ? [`Die Auftragsnummer ${e.d.no} kommt mehrfach vor.`] : [])].map(w => [e, w])); if (!g.c.zip) g.warn.unshift([null, 'Keine PLZ gefunden, der Kunde fehlt damit auf der Karte.']);
  }
  return gs.sort((a, b) => (b.lack.length > 0) - (a.lack.length > 0) || !!b.why - !!a.why || (b.warn.length > 0) - (a.warn.length > 0) || cmp(a.c.name, b.c.name));
}

/* ---------- Speichern ---------- */
export async function saveBundles(gs, set = () => { }) {
  const importId = uid(), now = today(), before = [], fresh = [], added = [], skus = new Map(); let n = 0, nNew = 0, nUp = 0; const all = gs.reduce((a, g) => a + g.list.length, 0);
  for (const p of S.products.values()) { const k = String(p.sku || '').replace(/\D/g, ''); if (k) skus.set(k, skus.has(k) ? null : p.id); }
  for (const g of gs) {
    const { contact, ...c } = g.c, last = g.list.map(e => e.d.date).filter(d => d <= now).sort().at(-1) || '', recs = [], old = g.act === 'merge' ? S.customers.get(g.hit.id) : null; let cid;
    if (old) { cid = old.id; before.push(structuredClone(old)); const up = { ...old }; for (const [k, v] of Object.entries(c)) if (v && !old[k] && !(/^(street|zip|city)$/.test(k) && (old.street || old.zip)) && !(k.startsWith('ship') && old.shipStreet)) up[k] = v; if (last > (old.lastVisitImport || '')) up.lastVisitImport = last; recs.push(['customers', up]); nUp++; }
    else { cid = uid(); fresh.push(cid); recs.push(['customers', { number: '', territoryId: '', klass: '', rhythmWeeks: '', visitMode: '', visitHint: '', notes: '', inactive: false, shipName: '', shipStreet: '', shipZip: '', shipCity: '', ...c, id: cid, lastVisitImport: last, importId }]); nNew++; }
    const ks = contactsOf(cid); g.ks.filter(k => !ks.some(x => person(x.name) === person(k.name))).forEach((k, i) => { const id = uid(); added.push(['contacts', id]); recs.push(['contacts', { id, customerId: cid, role: '', mobile: '', note: '', ...k, order: ks.length + i, importId }]); });
    await putAll(recs);
    for (const e of g.list) {
      const id = uid(), fileId = uid(), d = e.d, data = await e.file.arrayBuffer(); added.push(['documents', id], ['files', fileId]);
      await putAll([['files', { id: fileId, customerId: cid, kind: d.type, date: d.date, orderNo: d.type === 'auftrag' ? d.no : '', name: safeName(e.name.replace(/\.pdf$/i, '')) + '.pdf', mime: 'application/pdf', size: data.byteLength, thumb: '', docId: id, importId }],
        ['documents', { id, type: d.type, customerId: cid, date: d.date, no: d.type === 'auftrag' ? d.no : '', custOrderNo: d.custOrderNo, contactName: d.contact, phone: d.phone, email: d.email, ship: d.ship, bill: d.bill, shipDay: d.shipDay, shipNote: d.shipNote, items: d.items.map(i => ({ ...i, productId: skus.get(i.sku.replace(/\D/g, '')) || '' })), disc: d.disc, delivery: d.delivery, signature: '', inReport: '', visitId: '', imported: true, hash: e.hash, fileId, importId }]], [{ id: fileId, data }]);
      set(++n / all);
    }
  }
  return { nDocs: n, nNew, nUp, fresh, undo: async () => { const l = fresh.filter(id => S.customers.has(id)); await purge(added.filter(([s, id]) => S[s].has(id))); await putAll(before.filter(c => S.customers.has(c.id)).map(c => ['customers', c])); await purge(l.filter(id => !visitsOf(id).length && !filesOf(id).length && !docsOf(id).length && !contactsOf(id).length).map(id => ['customers', id])); } };
}

/* ---------- Oberfläche ---------- */
export async function oldOrders() {
  const box = h('div.stack'); let entries = []; start(); return h('div.stack', {}, top('Alte Belege einlesen', '/mehr'), box);
  function start() {
    entries = []; box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Aufträge und Angebote als PDF auswählen'), h('p', {}, 'Die App liest Firma, Adresse, Ansprechpartner, Telefon, E-Mail und Artikel aus und legt daraus Kunden an. Du kannst viele Dateien auf einmal wählen und prüfst alles, bevor etwas gespeichert wird.'), h('p.muted', {}, 'Die PDFs bleiben auf diesem Gerät. Das Datum des neuesten Belegs zählt als letzter Besuch.'), h('div', {}, btn('PDFs auswählen', 'file', () => load(), 'primary big'))));
  }
  async function load() {
    const fs = await pick('application/pdf,.pdf'); if (!fs.length) return; const pdf = fs.filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf'), p = progress(plural(pdf.length, 'PDF wird', 'PDFs werden') + ' gelesen');
    try { for (const [i, f] of pdf.entries()) { entries.push(await readOrder(f).catch(() => ({ file: f, name: f.name, broken: true, skip: true, warn: ['Diese Datei ließ sich nicht lesen.'], hash: uid(), c: { name: '', zip: '' }, d: { items: [], date: '' } }))); p.set((i + 1) / pdf.length); if (i % 5 === 4) await tick(); } } finally { p.done(); }
    if (pdf.length < fs.length) toast(`${plural(fs.length - pdf.length, 'Datei ist', 'Dateien sind')} kein PDF und wurde ausgelassen.`); if (entries.length) review(); else toast('Es war kein PDF dabei.');
  }
  function review(keepScroll) {
    const gs = bundle(entries), dup = entries.filter(e => e.dup), off = entries.filter(e => !e.dup && (e.skip || e.broken)), sum = h('p'), list = h('div.stack'), y = scrollY;
    const ready = () => gs.filter(g => g.act !== 'skip' && !g.lack.length), draw = () => { const r = ready(), open = gs.filter(g => g.act !== 'skip' && g.lack.length).length; sum.textContent = `${plural(r.reduce((a, g) => a + g.list.length, 0), 'Beleg', 'Belege')}: ${plural(r.filter(g => g.act === 'new').length, 'Kunde', 'Kunden')} neu, ${r.filter(g => g.act === 'merge').length} schon vorhanden.${open ? ` Bei ${open} fehlt noch etwas, diese bleiben sonst weg.` : ''}`; };
    progressive(list, gs, g => card(g, draw), 25); draw();
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Bitte prüfen'), sum, h('div', {}, btn('Weitere PDFs dazunehmen', 'plus', load))), list,
      dup.length || off.length ? h('details.panel', {}, h('summary', {}, h('b', {}, `${dup.length + off.length} nicht übernommen`)), [...dup, ...off].map(e => h('div.item', {}, h('span', {}, h('b', {}, e.name), h('small.muted', {}, e.dup || (e.broken ? e.warn[0] : 'Von dir ausgelassen'))), btn('PDF ansehen', 'eye', () => showPdf(e), 'quiet'), !e.dup && !e.broken ? btn('Doch einlesen', '', () => { e.skip = false; review(true); }, 'quiet') : null))) : '',
      h('div.savebar', {}, btn('Abbrechen', '', async () => { if (await confirm('Einlesen abbrechen?', 'Es wurde noch nichts gespeichert.', 'Abbrechen')) start(); }), btn('Jetzt übernehmen', 'check', async () => { const r = ready(); if (!r.length) return toast('Es gibt nichts zu übernehmen.'); const p = progress('Kunden und Belege werden angelegt'); let x; try { await tick(); x = await saveBundles(r, p.set); } finally { p.done(); } finish(x); }, 'primary big')));
    scrollTo(0, keepScroll ? y : 0);
  }
  function card(g, draw) {
    const c = g.c, w = [...new Set(g.warn.map(([e, t]) => g.list.length > 1 && e ? `${docName(e)}: ${t}` : t))];
    return h('section.panel.stack.altbeleg', {}, h('div.row.between', { style: { 'flex-wrap': 'nowrap', 'align-items': 'flex-start' } }, h('div', {}, h('h2', {}, c.name || 'Firma nicht erkannt'), c.name2 && h('p', {}, c.name2), h('p.muted', {}, [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'Keine Adresse erkannt')), btn('Ändern', 'edit', async () => { if (await edit(g)) review(true); }, 'quiet')),
      h('p', {}, [g.ks.map(k => k.name).join(', '), c.phone, c.email].filter(Boolean).join(', ') || h('span.muted', {}, 'Kein Ansprechpartner erkannt')), c.shipStreet ? h('p.muted', {}, `Lieferadresse: ${[c.shipName, c.shipStreet, c.shipZip, c.shipCity].filter(Boolean).join(' ')}`) : null,
      h('div', {}, g.list.map(e => h('div.item', {}, h('span', {}, docName(e), h('small.muted', {}, e.name), h('small.muted', {}, e.d.items.length ? `${plural(e.d.items.length, 'Artikel', 'Artikel')}, ${money(totals(e.d).net)} €` : 'keine Artikel')), btn('PDF ansehen', 'eye', () => showPdf(e, g))))),
      g.lack.length ? h('div.hinweis.row.between', {}, h('span', {}, `Es fehlt noch: ${g.lack.join(' und ')}.`), btn('Im PDF nachsehen und eintragen', 'edit', async () => { if (await edit(g)) review(true); }, 'primary')) : null, w.length ? h('ul.muted.kleinliste', {}, w.map(x => h('li', {}, x))) : null,
      g.hit ? h('p', {}, h('b', {}, g.why ? 'Vielleicht schon vorhanden: ' : 'Schon in der Kartei: '), `${g.hit.name}, ${[g.hit.zip, g.hit.city].filter(Boolean).join(' ')}${g.why ? ` (${g.why})` : ''}`) : null,
      choice('Was tun?', [...(g.hit ? [['merge', 'Zu diesem Kunden']] : []), ['new', 'Neu anlegen'], ['skip', 'Auslassen']], g.act, v => { g.act = v; g.list.forEach(e => { e.act = v; }); draw(); }));
  }
  function docName(e) { return [e.d.type === 'auftrag' ? ['Auftrag', e.d.no].filter(Boolean).join(' ') : 'Angebot', fmt(e.d.date) || 'ohne Datum'].join(', '); }
  function pdfBox(e) {
    const box = h('div.viewer', {}, h('p.muted', {}, 'Wird geöffnet'));
    setTimeout(async () => { try { const d = await e.file.arrayBuffer(); box.replaceChildren(); await viewPdf(d, box); } catch (x) { console.warn(x.message); box.replaceChildren(h('p', {}, 'Diese Datei lässt sich nicht anzeigen.')); } }, 60);
    return box;
  }
  /** Original-PDF groß ansehen, ohne die Prüfung zu verlassen. */
  async function showPdf(e, g) {
    const box = pdfBox(e), z = btn('Vergrößern', 'search', () => { const on = box.classList.toggle('gross'); z.lastChild.textContent = on ? 'Verkleinern' : 'Vergrößern'; });
    if (await dialog(e.name, h('div.stack', {}, h('div', {}, z), box), [['Schließen', false], ...(g ? [['Angaben ändern', true, 'primary']] : [])], 'large') && await edit(g, e)) review(true);
  }
  async function edit(g, first) {
    const o = { ...g.c, contact: g.ks[0]?.name || '' }, ds = g.list.map(e => ({ e, type: e.d.type, no: e.d.no, date: e.d.date, on: true }));
    const felder = h('div.grid2'), wahl = h('div'), pdf = h('div.stack.pdfneben'); let fix = g.fix || '';
    const drawP = e => pdf.replaceChildren(g.list.length > 1 ? choice('Beleg', g.list.map((x, i) => [String(i), docName(x)]), String(g.list.indexOf(e)), v => drawP(g.list[+v]), { cls: 'scroll' }) : '', pdfBox(e)); drawP(first || g.list.find(e => lack(e).length) || g.list[0]);
    const drawW = () => { const c = S.customers.get(fix); wahl.replaceChildren(c ? h('div.item', {}, h('span', {}, h('small.muted', {}, 'Kommt in die Akte von'), h('b', {}, c.name), h('small.muted', {}, [c.zip, c.city].filter(Boolean).join(' '))), btn('Lösen', 'x', () => { fix = ''; drawW(); }, 'quiet')) : S.customers.size ? btn('Vorhandenen Kunden zuordnen', 'people', async () => { const c = await dialog('Welcher Kunde ist es?', close => customerPicker(close, { focus: true })); if (!c) return; fix = c.id; for (const k of ['name', 'name2', 'street', 'zip', 'city']) o[k] = c[k] || ''; drawF(); drawW(); }) : ''); };
    const drawF = () => felder.replaceChildren(...[['name', 'Firma'], ['name2', 'Zusatz'], ['street', 'Straße und Hausnummer'], ['zip', 'PLZ'], ['city', 'Ort'], ['contact', 'Ansprechpartner'], ['phone', 'Telefon'], ['email', 'E-Mail']].map(([k, l]) => field(l, input(o, k)))); drawF(); drawW();
    const ok = await dialog('Angaben ändern', h('div.cols', {}, h('div.stack', {}, wahl, felder,
      ds.map(x => h('div.panel.stack', {}, h('b', {}, x.e.name), choice('Art', [['auftrag', 'Auftrag'], ['angebot', 'Angebot']], x.type, v => { x.type = v; }), h('div.grid2', {}, field('Auftragsnummer', input(x, 'no', { inputmode: 'numeric' })), field('Datum', input(x, 'date', { type: 'date' }))), toggle('Diesen Beleg einlesen', true, v => { x.on = v; })))), pdf), [['Abbrechen', false], ['Übernehmen', true, 'primary']], 'large');
    if (!ok) return false; const F = ['name', 'name2', 'street', 'zip', 'city', 'phone', 'email'];
    for (const x of ds) { const c = { ...x.e.c }; for (const k of F) if (o[k] !== g.c[k] || !c[k]) c[k] = clean(o[k]); if (o.contact !== (g.ks[0]?.name || '') && (!c.contact || person(c.contact) === person(g.ks[0]?.name || ''))) c.contact = clean(o.contact); x.e.c = c; x.e.act = ''; x.e.force = fix; x.e.skip = !x.on; Object.assign(x.e.d, { type: x.type, no: x.no.replace(/\D/g, ''), date: x.date, contact: c.contact }); }
    return true;
  }
  function finish(r) {
    const none = [...S.customers.values()].filter(c => !c.territoryId).length, dups = findDups().length;
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Fertig eingelesen'), h('p', {}, `${plural(r.nDocs, 'Beleg', 'Belege')} abgelegt, ${plural(r.nNew, 'Kunde', 'Kunden')} neu angelegt, ${r.nUp} ergänzt.`), h('p', {}, `Deine nächste Auftragsnummer ist ${nextNo()}.`),
      h('div.row', {}, btn('Kunden ansehen', 'people', () => go('/kunden'), 'primary'), dups ? btn(`${plural(dups, 'mögliche Dublette', 'mögliche Dubletten')} prüfen`, 'search', () => go('/dubletten')) : null, r.nNew ? btn('Adressen auf die Karte holen', 'map', () => go('/ortung')) : null, none && S.territories.size ? btn('Gebiete zuordnen', 'nav', () => go('/gebiete/vorschlaege')) : null, btn('Weitere PDFs einlesen', 'file', start)),
      h('p.muted', {}, 'Mach danach am besten eine neue Sicherung.'), h('div', {}, btn('Einlesen rückgängig machen', 'trash', async () => { if (!await confirm('Einlesen rückgängig machen?', 'Die eben eingelesenen Belege und neu angelegten Kunden werden wieder entfernt. Kunden mit neuen Besuchen bleiben.', 'Entfernen', true)) return; await r.undo(); toast('Einlesen rückgängig gemacht'); start(); }, 'quiet danger')))); scrollTo(0, 0);
  }
}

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
/** Legt zwei Kunden zusammen. Nichts geht verloren: Abweichende Angaben wandern in die Notizen. */
export async function mergeCustomers(keepId, dropId) {
  const a = S.customers.get(keepId), b = S.customers.get(dropId); if (!a || !b || a === b) throw new Error('Diese Kunden gibt es so nicht mehr.');
  if ((await local.drafts()).some(d => d.cid === dropId)) throw new Error(`Bei "${b.name}" ist noch ein angefangener Bericht oder Beleg offen. Bitte zuerst fertigstellen oder verwerfen.`);
  const up = { ...a }, rest = [], N = { name: 'Firma', name2: 'Zusatz', number: 'Kundennummer', phone: 'Telefon', email: 'E-Mail', klass: 'Klasse', visitHint: 'Besuchshinweis' }, adrKey = c => streetKey(c.street || '') + (c.zip || '') + norm(c.city), sig = c => [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), shipSig = c => [c.shipName, c.shipStreet, c.shipZip, c.shipCity].filter(Boolean).join(' ');
  if (!a.street && !a.zip && !a.city) Object.assign(up, { street: b.street, zip: b.zip, city: b.city, geo: b.geo }); else if (sig(b) && adrKey(a) !== adrKey(b)) { if ((!a.street || !a.zip) && (!a.zip || !b.zip || a.zip === b.zip)) { up.street ||= b.street; up.zip ||= b.zip; up.city ||= b.city; } if (adrKey(up) !== adrKey(b)) rest.push('Adresse: ' + sig(b)); }
  if (!shipSig(a)) Object.assign(up, { shipName: b.shipName || '', shipStreet: b.shipStreet || '', shipZip: b.shipZip || '', shipCity: b.shipCity || '' }); else if (shipSig(b) && norm(shipSig(a)) !== norm(shipSig(b))) rest.push('Lieferadresse: ' + shipSig(b));
  for (const k in N) if (b[k]) { if (!a[k]) up[k] = b[k]; else if (norm(a[k]) !== norm(b[k])) rest.push(`${N[k]}: ${b[k]}`); }
  for (const k of ['territoryId', 'rhythmWeeks', 'visitMode']) up[k] ||= b[k] || ''; if ((b.lastVisitImport || '') > (a.lastVisitImport || '')) up.lastVisitImport = b.lastVisitImport; if (!b.inactive) up.inactive = false;
  up.notes = [a.notes, b.notes && !String(a.notes || '').includes(b.notes) ? b.notes : '', rest.length ? `Aus zusammengelegtem Eintrag:\n${rest.join('\n')}` : ''].filter(Boolean).join('\n');
  const list = [['customers', up]], ks = contactsOf(keepId), gone = [['customers', dropId, keepId]], map = new Map();
  contactsOf(dropId).forEach((k, i) => { const x = ks.find(y => person(y.name) === person(k.name) && person(k.name)); if (x) { const u = { ...x }; for (const f of ['role', 'phone', 'mobile', 'email', 'note']) if (k[f]) { if (!u[f]) u[f] = k[f]; else if (norm(u[f]) !== norm(k[f])) u.note = [u.note, k[f]].filter(Boolean).join('\n'); } list.push(['contacts', u]); map.set(k.id, x.id); gone.push(['contacts', k.id, x.id]); } else list.push(['contacts', { ...k, customerId: keepId, order: ks.length + i }]); });
  // Derselbe Altbeleg auf zwei Geräten eingelesen: nur einmal behalten
  const hs = new Set(docsOf(keepId).map(d => d.hash).filter(Boolean)); for (const d of docsOf(dropId)) if (d.hash && hs.has(d.hash)) { gone.push(['documents', d.id]); if (S.files.has(d.fileId)) gone.push(['files', d.fileId]); }
  const weg = new Set(gone.map(g => g[1]));
  for (const s of ['visits', 'followups', 'files', 'documents', 'appointments']) for (const r of S[s].values()) if (r.customerId === dropId && !weg.has(r.id)) list.push([s, { ...r, customerId: keepId, ...(map.has(r.contactId) ? { contactId: map.get(r.contactId) } : {}) }]);
  for (const t of S.tours.values()) if (t.stops?.some(s => s.c === dropId)) { const has = t.stops.some(s => s.c === keepId); list.push(['tours', { ...t, stops: has ? t.stops.filter(s => s.c !== dropId) : t.stops.map(s => s.c === dropId ? { ...s, c: keepId } : s) }]); }
  await putAll(list); await purge(gone); return S.customers.get(keepId);
}
const line = c => h('span', {}, h('b', {}, c.name), h('small.muted', {}, [c.name2, c.street, [c.zip, c.city].filter(Boolean).join(' '), c.phone].filter(Boolean).join(', ')), h('small.muted', {}, [plural(visitsOf(c.id).length, 'Besuch', 'Besuche'), plural(docsOf(c.id).length, 'Beleg', 'Belege'), plural(contactsOf(c.id).length, 'Ansprechpartner', 'Ansprechpartner')].join(', ')));
export async function mergeDialog(a, b) {
  if (weight(b) > weight(a)) [a, b] = [b, a]; let keep = a.id;
  const ok = await dialog('Kunden zusammenlegen', h('div.stack', {}, h('p', {}, 'Welcher Eintrag soll bleiben? Seine Angaben haben Vorrang.'), choice('Welcher bleibt?', [[a.id, [a.name, a.city].filter(Boolean).join(', ') + (a.name === b.name && a.city === b.city ? ' (1)' : '')], [b.id, [b.name, b.city].filter(Boolean).join(', ') + (a.name === b.name && a.city === b.city ? ' (2)' : '')]], keep, v => { keep = v; }), h('div.item', {}, line(a)), h('div.item', {}, line(b)), h('p.muted', {}, 'Besuche, Belege, Dateien, Termine und Ansprechpartner kommen in eine Akte. Abweichende Angaben stehen danach in den Notizen. Das Zusammenlegen lässt sich nicht rückgängig machen.')), [['Abbrechen', false], ['Zusammenlegen', true, 'primary']]);
  if (!ok) return null; const r = await mergeCustomers(keep, keep === a.id ? b.id : a.id); toast('Kunden zusammengelegt'); return r;
}
export async function mergeWith(c) { const o = await dialog('Mit welchem Kunden zusammenlegen?', close => customerPicker(close, { focus: true })); if (!o) return; if (o.id === c.id) return toast('Das ist derselbe Kunde.'); const r = await mergeDialog(c, o); if (r) { go('/kunde/' + r.id); render(true); } }
export async function duplicates() {
  const l = findDups(), box = h('div.stack'), sure = p => nameKey(p.a.name) === nameKey(p.b.name) && p.a.zip && p.a.zip === p.b.zip && streetKey(p.a.street || '') === streetKey(p.b.street || '') && norm(p.a.name2) === norm(p.b.name2) && (!p.a.number || !p.b.number || p.a.number === p.b.number), ns = l.filter(sure).length;
  const all = async () => {
    if (!await confirm('Alle gleichen Kunden zusammenlegen?', `${plural(ns, 'Paar stimmt', 'Paare stimmen')} in Firma, Zusatz und Anschrift überein. Es bleibt jeweils der Eintrag mit mehr Verlauf. Das lässt sich nicht rückgängig machen.`, 'Zusammenlegen')) return;
    const p = progress('Kunden werden zusammengelegt'); let n = 0, open = 0; try { for (const x of l.filter(sure)) { const a = S.customers.get(x.a.id), b = S.customers.get(x.b.id); if (a && b) { const k = weight(b) > weight(a) ? b : a; try { await mergeCustomers(k.id, k === a ? b.id : a.id); n++; } catch { open++; } } p.set((n + open) / ns); await tick(); } } finally { p.done(); } toast(`${plural(n, 'Paar', 'Paare')} zusammengelegt${open ? `, ${open} mit offenem Entwurf ausgelassen` : ''}`); render(true);
  };
  progressive(box, l, p => h('section.panel.stack', {}, h('p.muted', {}, [...new Set(p.why)].join(', ')), [p.a, p.b].map(c => h('a.item', { href: '#/kunde/' + c.id }, line(c))), h('div.row', {}, btn('Zusammenlegen', 'check', async () => { if (await mergeDialog(p.a, p.b)) render(true); }, 'primary'), btn('Sind verschiedene Kunden', 'x', async () => { await put('settings', { id: p.id, value: true }); render(true); }))), 25);
  return h('div.stack', {}, top('Doppelte Kunden', '/mehr'), h('p', {}, l.length ? `${plural(l.length, 'mögliches Paar', 'mögliche Paare')} gefunden. Es wird nur zusammengelegt, was du bestätigst.` : ''), ns > 1 ? h('div', {}, btn(`${ns} Paare mit gleicher Firma und Anschrift zusammenlegen`, 'check', all)) : null, l.length ? box : empty('Keine doppelten Kunden gefunden.'));
}
