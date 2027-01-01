/* Alte Auftrags- und Angebots-PDFs einlesen: Felder erkennen, zu Kunden bündeln, prüfen lassen, ablegen.
   Alles läuft auf dem Gerät. Dazu: doppelte Kunden finden und ohne Verlust zusammenlegen. */
import { h, norm, uid, iso, fmt, today, plural, tick, safeName, cmp } from './util.js';
import { S, put, putAll, purge, local, contactsOf, visitsOf, filesOf, nameKey, streetKey, phoneKey } from './db.js';
import { btn, field, input, choice, toggle, dialog, confirm, toast, pick, progress, progressive, empty, customerPicker, pdfLib, pdfPane } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { dec, money, totals, nextNo, docsOf } from './orders.js';
import { mergeHistory } from './historie.js';

export const clean = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
export const MAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/u;
const DUMMY = /^(angebot|bitte mit bildern|angebot,? bitte mit bildern|wie lieferadresse|dito|siehe links|s\. ?o\.?|-+)$/i;
const phoneOk = s => { s = clean(s).replace(/^(tel(efon)?|mobil|handy)[.:\s]*/i, ''); return /^49\d{8,}$/.test(s) ? '+' + s : s; };
/** "Frau Meier" und "Birgit Meier" sind beim selben Kunden dieselbe Person. */
export const samePerson = (a, b) => { a = person(a); b = person(b); if (!a || !b) return false; const [x, y] = a.length < b.length ? [a, b] : [b, a]; return a === b || (!x.includes(' ') && y.split(' ').at(-1) === x); };
const person = s => norm(s).replace(/^(herrn?|frau|hr|fr)\s+/, '').trim();

/* ---------- PDF lesen ---------- */
let worker;
export async function readPages(data, info) {
  const lib = await pdfLib(); worker ??= new lib.PDFWorker(); const task = lib.getDocument({ data, worker, isEvalSupported: false }), d = await task.promise, pages = [];
  try {
    if (info) { const c = (await d.getMetadata().catch(() => null))?.info?.CreationDate?.match(/^D:(\d{4})(\d{2})(\d{2})/); if (c) info.date = `${c[1]}-${c[2]}-${c[3]}`; }
    for (let i = 1; i <= Math.min(d.numPages, 20); i++) {
      const p = await d.getPage(i), v = p.getViewport({ scale: 1 }), r = p.streamTextContent().getReader(), t = [];
      for (; ;) { const { value, done } = await r.read(); if (done) break; for (const x of value.items) if (x.str?.trim()) t.push({ s: x.str.normalize('NFC').trim(), x: x.transform[4], y: v.height - x.transform[5], w: x.width, h: Math.abs(x.transform[3]) || x.height, r: x.transform[4] + x.width }); }
      pages.push({ w: v.width, t }); p.cleanup();
    }
  } finally { await task.destroy(); }
  return pages;
}
const joinLine = l => clean(l.sort((a, b) => Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x).reduce((o, i, n) => o + (n && !(Math.abs(l[n - 1].y - i.y) <= 4 && i.x - l[n - 1].r < i.h * .13) ? ' ' : '') + i.s, ''));

/* Erkennung am Inhalt: Es zählt, was in einer Zeile steht, nicht nur, wo sie steht. */
export const FORM = '(?:g?gmbh|ggmbh|mbh|ag|kg|kgaa|ohg|gbr|e\\.?\\s?v\\.?|e\\.?\\s?g\\.?|se|ug|co\\.?|stiftung|aör|kdör)';
const STR = '(?:stra(?:ß|ss)e|str\\.?|platz|weg|allee|gasse|ring|damm|ufer|kai|markt|hof|berg|graben|wall|chaussee|steig|pfad|höhe|park|tor)', NR = '\\d+\\s*[a-z]?(?:\\s*[-/+]\\s*\\d+\\s*[a-z]?)*', AM = '(?:Am|An der|An den|An dem|Auf der|Auf dem|Im|In der|In den|Zum|Zur|Alte[rs]?|Neue[rs]?|Hinter der|Vor dem|Unter den)';
const STREET = `(?:${AM}\\s+)?(?:(?!${FORM}(?:\\s|$))[\\p{L}.\\-]+\\s+)?${STR}\\s*${NR}|(?:${AM}\\s+)?[\\p{L}.\\-]*${STR}\\s*${NR}`;
const isStreet = l => new RegExp(`^(?:${STREET})\\b`, 'iu').test(l) || (new RegExp(`^${AM}\\s+[\\p{L}\\-]+(?:\\s+${NR})?$`, 'iu').test(l));
const WHO = /^(?:z\.?\s?hd\.?(?:\s?v(?:on|\.)?)?:?\s*)?(?:herrn?|frau|hr\.|fr\.|familie)\s+\p{L}/iu, TEL = /(?:(?:tel(?:efon)?|fon|mobil|handy|durchwahl)[.:\s]*)?(\+?\(?\d[\d\s\/().\-]{5,}\d)/i;
const telIn = l => { const m = l.match(TEL); return m && m[1].replace(/\D/g, '').length > 5 && !/^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(m[1].trim()) ? m : null; };
export const nicePerson = s => clean(s).replace(/^z\.?\s?hd\.?(\s?v(on|\.)?)?:?\s*/i, '').replace(/^herrn\s/i, 'Herr ').replace(/^hr\.\s*/i, 'Herr ').replace(/^fr\.\s*/i, 'Frau ');
/** Ordnet die Zeilen eines Adressblocks zu, auch wenn sie im falschen Feld stehen. */
export function sortLines(b) {
  const o = { name: '', name2: [], street: '', zip: '', city: '', contact: '', phone: '', shipDay: '' }; let first = true;
  for (const key of ['name', 'street', 'city', 'contact', 'phone', 'email', 'shipDay']) for (let l of b[key] || []) {
    l = clean(l.replace(MAIL, '')).replace(/^[,;\/ ]+|[,;\/ ]+$/g, ''); if (!l || DUMMY.test(l)) continue;
    const z = l.match(/^(.*?)[\s,]*(?:\b(?:D|DE|A|CH)[- ]+)?\b(\d{5}|\d{4}(?=\s+\p{Lu}))\b\s*[,]?\s*(\p{L}[\p{L}\s.\-()\/]*)$/iu), zipOk = z && !telIn(z[1]) && (z[2].length === 5 || key === 'city');
    if (zipOk && !o.zip) { o.zip = z[2]; o.city = clean(z[3]); l = clean(z[1]).replace(/[,;]+$/, ''); if (!l) continue; }
    if (WHO.test(l) || (key === 'contact' && !telIn(l)) || (key === 'contact' && /\p{L}{3}/u.test(l))) { const t = telIn(l); if (t && !o.phone) { o.phone = t[1]; l = l.replace(t[0], ''); } l = nicePerson(l).replace(/[,;\/ ]+$/, ''); if (!o.contact) o.contact = l; else if (l) o.contact += ', ' + l; continue; }
    const t = telIn(l); if (t && key !== 'name' && !isStreet(l) && (key === 'phone' || clean(l.replace(t[0], '')).length < 4)) { o.phone ||= l.replace(/^(tel(efon)?|fon|mobil|handy)[.:\s]*/i, ''); continue; }
    if (key === 'name' && first) { o.name = l; first = false; continue; } if (!o.street && (isStreet(l) || (key === 'street' && !/^\d+$/.test(l)))) { o.street = l; continue; }
    if (key === 'city' && !o.city) { if (/^\d{4,5}$/.test(l)) o.zip = l; else o.city = l; continue; } if (key === 'shipDay') { o.shipDay = l; continue; } if (key === 'phone') { o.phone ||= l; continue; }
    if (!o.name) { o.name = l; first = false; } else o.name2.push(l);
  }
  if (o.zip && !o.city && /, /.test(o.contact) && !WHO.test(o.contact)) [o.city, o.contact] = [o.contact.slice(0, o.contact.indexOf(', ')), o.contact.slice(o.contact.indexOf(', ') + 2)];
  return { ...o, name2: o.name2.join(', ') };
}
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
      const key = LAB.find(([, re]) => re.test(l.s))[0], y1 = labs[n + 1]?.y ?? end, v = inCol.filter(i => !isLab(i) && (n === 0 || i.y >= l.y - 3 * k) && i.y < y1 - 3 * k), rows = [];
      for (const i of v.sort((a, b) => a.y - b.y || a.x - b.x)) { const q = rows.at(-1); if (q && Math.abs(q[0].y - i.y) < 5 * k) q.push(i); else rows.push([i]); }
      o[key] = rows.map(joinLine).filter(Boolean);
    }); return o;
  };
  const L = block(left.x - 12 * k, right.x - 6 * k), R = block(right.x - 6 * k, 1e9), all = [...Object.values(L), ...Object.values(R)].flat();
  const SL = sortLines(L), SR = sortLines(R), adr = ({ name, name2, street, zip, city }) => ({ name, name2, street, zip, city });
  const ship = adr(SL), post = adr(SR), other = !!(post.name || post.street) && !!(post.street || post.zip) && (post.name + post.street + post.zip !== ship.name + ship.street + ship.zip), bill = other ? { ...post, name: post.name || ship.name } : { ...ship };
  if (!other) for (const k in bill) if (!bill[k] && post[k]) bill[k] = ship[k] = post[k];
  const mail = all.map(s => s.match(MAIL)?.[0]).find(Boolean) || '', noMail = l => clean((l || []).join(' ').replace(MAIL, '')).replace(/^[,;\/ ]+|[,;\/ ]+$/g, '');
  const at = re => { const l = find(re, i => i.y < left.y); return l ? joinLine(t.filter(i => i !== l && i.x > l.r - 2 && Math.abs(i.y - l.y) < 9 * k)) : ''; };
  const no = at(/^Auftrags-?Nr\.?:?$/i), dm = at(/^Datum:?$/i).match(/(\d{1,2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{2,4})/);
  let date = ''; if (dm) { const y = +dm[3] + (dm[3].length < 3 ? 2000 : 0), x = new Date(y, dm[2] - 1, +dm[1], 12); if (x.getMonth() === dm[2] - 1 && x.getDate() === +dm[1]) date = iso(x); }
  const isQ = all.some(s => /^angebot\b/i.test(s)) || t.some(i => /^Unser Angebot/i.test(i.s)), num = no.match(/\d+/)?.[0] || '';
  const cn = find(/^Kundenauftragsnummer$/i), custOrderNo = cn ? joinLine(t.filter(i => i !== cn && i.x >= cn.x - 4 * k && i.x < cn.x + 340 * k && i.y > cn.y + 4 * k && i.y < left.y - 8 * k && !/^(Verkäufer-?|Code\b)/i.test(i.s))) : '';
  const out = { type: num && !/angebot/i.test(no) ? 'auftrag' : 'angebot', sure: !!num || isQ, no: num, date, custOrderNo, ship, bill, other, contact: SL.contact || SR.contact, phone: phoneOk(SL.phone || SR.phone), email: mail, shipDay: SL.shipDay, shipNote: noMail(R.shipNote || L.shipNote), items: [], total: null, disc: '', delivery: 'unfrei' };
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
  const grenze = (y, c) => y - (c.c === 'name' || c.c === 'extra' ? 1.5 : 5) * k, rows = ys.map((y, n) => cells.filter(c => (n === 0 || c.y > grenze(y, c)) && c.y <= grenze(ys[n + 1] ?? 1e9, c))); const val = (r, c) => joinLine(r.filter(i => i.c === c));
  for (const r of rows) {
    const sku = val(r, 'sku'), qty = dec(val(r, 'qty')), cost = dec(val(r, 'cost')), ps = val(r, 'price'), nm = r.filter(i => i.c === 'name').sort((x, y) => x.y - y.y), big = nm[0]?.h || 0, name = joinLine(nm.filter(i => i.h > big * .9)).replace(/(\p{L}{20,}) (\p{Ll}{3,})/u, '$1$2'), small = joinLine(nm.filter(i => i.h <= big * .9)), extra = val(r, 'extra'), last = out.items.at(-1);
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
/** Fasst Textstücke zu Abschnitten zusammen, die auf einer Zeile dicht beieinander stehen. */
export function segments(t) {
  const out = []; for (const i of [...t].sort((a, b) => Math.abs(a.y - b.y) > 2 ? a.y - b.y : a.x - b.x)) { const q = out.at(-1); if (q && Math.abs(q.y - i.y) <= 2 && i.x - q.r < i.h * .9 && i.x >= q.x) { q.s = clean(q.s + (i.x - q.r < i.h * .13 ? '' : ' ') + i.s); q.r = i.r; } else out.push({ ...i }); } return out;
}
/** Angebote und Aufträge im Briefaufbau: Anschriftfeld oben links, Kopfdaten rechts, Tabelle mit Position und Menge. */
export function parseLetter(pages) {
  const { t, w } = pages[0], k = w / 595.3, g = segments(t), at = re => { const l = g.find(i => re.test(i.s)); if (!l) return ''; const rest = clean(l.s.replace(re, '')); return rest || g.filter(i => i !== l && Math.abs(i.y - l.y) <= 3 && i.x > l.x).sort((a, b) => a.x - b.x)[0]?.s || ''; }, under = re => { const l = g.find(i => re.test(i.s)); return l ? g.filter(i => i.y > l.y + 2 && i.y < l.y + 16 * k && Math.abs(i.x - l.x) < 12 * k)[0]?.s || '' : ''; };
  const zi = g.filter(i => i.y < 400 * k && /^(?:(?:D|DE|A|CH)[- ]+)?\d{4,5}\s+\p{L}/iu.test(i.s)).map(z => ({ z, up: g.filter(i => i.y < z.y && i.y > z.y - 95 * k && Math.abs(i.x - z.x) < 8 * k && i.h > z.h * .8 && i.h < z.h * 1.25).sort((a, b) => a.y - b.y) })).find(x => x.up.length); if (!zi) return null;
  // Nur der zusammenhängende Block direkt über der PLZ-Zeile
  const blk = [zi.z]; for (const i of [...zi.up].reverse()) { if (blk[0].y - i.y > zi.z.h * 2.4) break; blk.unshift(i); } const ls = blk.map(i => i.s), street = ls.length > 2 ? [ls.at(-2)] : [], A = sortLines({ name: ls.slice(0, ls.length > 2 ? -2 : -1), street, city: [ls.at(-1)] }); if (!A.name) return null;
  const kind = g.find(i => /^(Angebot|Auftragsbestätigung|Auftrag|Rechnung|Lieferschein|Gutschrift)\b/i.test(i.s) && i.h >= zi.z.h * 1.1) || g.find(i => /^(Angebot|Auftragsbestätigung|Auftrag|Rechnung|Lieferschein)$/i.test(i.s)), dm = (at(/^Datum:?/i).match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/) || g.map(i => i.s).join(' ').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/));
  const all = g.map(i => i.s), z = under(/^Ihre Zeichen/i), out = { type: /^Angebot/i.test(kind?.s || '') || all.some(x => /bieten wie folgt|Dieses Angebot/i.test(x)) ? 'angebot' : 'auftrag', sure: true, no: '', ref: at(/^Nummer:?/i) || at(/^(Angebots?|Auftrags?|Beleg)-?(nummer|nr\.?):?/i), number: (at(/^Kunden-?(nummer|nr\.?):?/i).match(/^[\w-]+$/) || [''])[0], custOrderNo: under(/^Ihre Bestellnummer/i), date: dm ? `${dm[3].length < 3 ? '20' + dm[3] : dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}` : '',
    ship: { name: A.name, name2: A.name2, street: A.street, zip: A.zip, city: A.city }, bill: { name: A.name, name2: A.name2, street: A.street, zip: A.zip, city: A.city }, other: false, contact: A.contact || (/^\p{L}[\p{L}.\-]*(\s+\p{L}[\p{L}.\-]*){1,3}$/u.test(z) ? nicePerson(z) : ''), phone: phoneOk(A.phone), email: all.map(x => x.match(MAIL)?.[0]).find(m => m && !/@mti\.eu$/i.test(m)) || '', shipDay: '', shipNote: '', items: [], total: null, disc: '', delivery: /frei Haus/i.test(under(/^Lieferbedingungen/i)) ? 'frei' : 'unfrei' };
  for (const p of pages) letterTable(p, out); return out;
}
function letterTable({ w, t }, out) {
  const k = w / 595.3, g = segments(t), P = g.find(i => /^Position\b/i.test(i.s)), B = P && g.find(i => /^Bezeichnung/i.test(i.s) && Math.abs(i.y - P.y) < 4 * k), E = P && g.find(i => /^Einzel/i.test(i.s) && Math.abs(i.y - P.y) < 6 * k), G = P && g.find(i => /^Gesamt/i.test(i.s) && Math.abs(i.y - P.y) < 6 * k); if (!P || !B || !E || !G) return;
  const end = g.filter(i => i.y > P.y && /^(Nettosumme|Zwischensumme|Endsumme|Summe|Übertrag|Zahlungskonditionen|Warenwert)/i.test(i.s)).sort((a, b) => a.y - b.y)[0]?.y ?? 780 * k, starts = g.filter(i => i.x < P.x + 25 * k && i.y > P.y + 8 * k && i.y < end - 2 && /^\d{1,3}$/.test(i.s)).sort((a, b) => a.y - b.y);
  starts.forEach((s, n) => {
    const r = g.filter(i => i.y >= s.y - 3 && i.y < (starts[n + 1]?.y ?? end) - 3 && i !== s), q = r.filter(i => i.x > P.x + 25 * k && i.x < B.x - 4 * k).map(i => i.s).join(' '), tx = r.filter(i => i.x >= B.x - 4 * k && i.x < E.x - 12 * k).sort((a, b) => a.y - b.y).map(i => i.s), num = c => r.filter(i => Math.abs(i.r - c.r) < 14 * k && i.x > E.x - 12 * k && Math.abs(i.y - s.y) < 4 * k && NUM.test(i.s))[0]?.s;
    const qty = dec((q.match(/[\d.]+(?:,\d+)?/) || [''])[0]) || 1, cost = dec(num(G)); let price = dec(num(E)); if (price == null) price = cost != null ? Math.round(cost / qty * 1000) / 1000 : null; const code = tx.length > 1 && /^[A-Z\d][A-Z\d .\-\/]*$/.test(tx[0]) ? tx.shift() : ''; if (!tx.length && !code) return;
    const disc = price && cost != null && cost < price * qty - .02 ? Math.round((1 - cost / (price * qty)) * 1e4) / 100 : 0;
    out.items.push({ productId: '', sku: code.replace(/^(\d{3})(\d{3})$/, '$1 - $2'), name: tx[0] || code, note: tx.slice(1).join(' '), tiers: [], check: '', qty, price: price == null ? '0' : String(price).replace('.', ','), manual: true, disc: disc ? String(disc).replace('.', ',') : '', extra: '' });
  });
  const ne = g.find(i => /^(Nettosumme|Warenwert netto|Summe netto)/i.test(i.s)); if (ne) out.total = dec(g.filter(i => Math.abs(i.y - ne.y) < 3 && i.x > ne.x && i !== ne && NUM.test(i.s)).at(-1)?.s) ?? out.total;
}
/** Zerlegt "Firma, Straße 1, 12345 Ort (Herr X).pdf", auch mit Unterstrichen und ohne Kommas. */
export function parseName(file, firm = '') {
  let s = file.normalize('NFC').replace(/\.pdf$/i, '').replace(/\s*(\(\d+\)|-?\s*kopie)$/i, ''); const m = s.match(/^(.*?)(?:^|[^\d])(?:(?:D|DE)\s?-\s?)?(\d{5})(?!\d)[\s_,]*(.*)$/), o = { name: '', name2: '', street: '', zip: '', city: '', contact: '', more: [], full: '', angebot: /angebot/i.test(s) };
  const nice = x => clean(x.replace(/(\d)\s?[_:]{1,2}\s?(?=\d)/g, '$1/').replace(/_/g, ' ').replace(/\b(GmbH|AG|SE|UG)\s+Co\b/gi, '$1 & Co')).replace(/^[\s,;()\-]+|[\s,;(\-]+$/g, '');
  const people = x => [...x.matchAll(/(?:\b(?:Herrn?|Frau)|\b(?:Hr|Fr)\.)\s*(?:(?:Dr|Prof|Dipl)\.?[\s-]*)*[\p{L}\-]+(?:\s+(?!(?:Herrn?|Frau|Hr|Fr|und|Tel|Angebot|Auftrag|vom)\b)[\p{Lu}][\p{L}\-]+)?/giu)].map(a => nicePerson(a[0].replace(/^(hr|fr)\.(?=\S)/i, '$1. ')));
  const tail = nice(m ? m[3] : s), ps = people(tail); o.contact = ps[0] || ''; o.more = ps.slice(1); if (!m) return o;
  o.zip = m[2]; o.city = nice(tail.replace(/[\s,(]*(?:\b(?:Herrn?|Frau)\b|\b(?:Hr|Fr)\.|\bangebot|\bauftrag|\bkopie|\d|\().*$/iu, ''));
  let pre = nice(m[1]).replace(/^(angebot|auftrag)\s*\d*\s*[-,]?\s*/i, ''); const seg = pre.split(/\s*,\s*/).filter(Boolean);
  if (seg.length > 1 && /\d/.test(seg.at(-1))) { o.street = seg.pop(); o.name = seg.shift(); o.name2 = seg.join(', '); }
  else { const f = clean(firm), known = f && pre.toLowerCase().startsWith(f.toLowerCase()) ? f.length : 0, q = pre.slice(known).match(new RegExp(`(?:^|\\s)(${STREET}|(?:${AM}\\s+)?[\\p{L}\\-]+\\s*${NR})$`, 'iu')); if (q) { o.street = q[1]; pre = nice(pre.slice(0, known + q.index)); } o.name = pre; }
  if (firm && norm(o.name).startsWith(norm(firm)) && norm(o.name) !== norm(firm)) {
    const n = clean(firm).split(/\s+/).length, rest = o.name.split(/\s+/).slice(n).join(' ');
    // "Molkerei" oder fehlende Rechtsform: Der vollständige Firmenname steht im Dateinamen
    if (n === 1 || new RegExp(`(?:^|\\s)${FORM}(?:\\s|$)`, 'i').test(rest)) o.full = o.name; else { o.name2 = clean([rest, o.name2].filter(Boolean).join(', ')); o.name = firm; }
  }
  return o;
}
export async function readOrder(file) {
  const e = { file, name: clean(file.name), warn: [], skip: false }, buf = await file.arrayBuffer();
  e.hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
  let d = null; try { const pages = await readPages(new Uint8Array(buf)); d = parsePages(pages) || parseLetter(pages); if (!d) e.warn.push(pages.some(p => p.t.length) ? 'Der Aufbau dieser Datei ist der App nicht bekannt.' : 'Die Datei enthält nur ein Bild, keinen lesbaren Text.'); } catch { e.warn.push('Diese Datei ließ sich nicht öffnen.'); e.broken = true; }
  e.read = !!d; const f = parseName(file.name, d?.bill.name); d ||= { type: f.angebot ? 'angebot' : 'auftrag', sure: true, no: '', date: '', custOrderNo: '', ship: null, bill: { name: '', name2: '', street: '', zip: '', city: '' }, other: false, contact: '', phone: '', email: '', shipDay: '', shipNote: '', items: [], total: null, disc: '', delivery: 'unfrei' };
  const b = d.bill; let used = false; const fits = !b.zip || b.zip === f.zip;
  if (!b.name && f.name) { b.name = f.name; b.name2 ||= f.name2; used = true; } if (fits && f.zip && (!b.street || !b.zip || !b.city)) { b.street ||= f.street; b.zip ||= f.zip; b.city ||= f.city; b.name2 ||= f.name2; used = true; } if (!d.contact && f.contact) { d.contact = f.contact; used = true; }
  if (f.full && fits) { b.name = f.full; used = true; } const sn = x => person(x).split(' ').at(-1); if (d.contact && f.contact && /^(Herr|Frau) /.test(f.contact) && !/^(Herr|Frau)\b/i.test(d.contact) && sn(f.contact) === sn(d.contact)) d.contact = f.contact.split(' ')[0] + ' ' + d.contact;
  e.more = f.more.filter(x => !samePerson(x, d.contact)); if (e.more.length) used = true; if (!d.other) d.ship = { ...b }; if (used) e.warn.push('Angaben aus dem Dateinamen ergänzt.');
  if (d.type === 'angebot' && !d.sure) e.warn.push('Ohne Auftragsnummer, deshalb als Angebot eingeordnet.');
  e.d = d; e.c = { ...b, number: d.number || '', contact: d.contact, phone: d.phone, email: d.email, ...(d.other ? { shipName: d.ship.name === b.name ? '' : d.ship.name, shipStreet: d.ship.street, shipZip: d.ship.zip, shipCity: d.ship.city } : {}) };
  if (e.read) { const sum = totals(d).net; if (!d.items.length) e.warn.push('Keine Artikel erkannt.'); else if (d.total != null && Math.abs(sum - d.total) > .05) e.warn.push(`Im PDF steht ${money(d.total)} € als Summe, die erkannten Artikel ergeben ${money(sum)} €.`); }
  return e;
}

/* ---------- Bündeln ---------- */
const sameFirm = (a, b) => nameKey(a.name) && nameKey(a.name) === nameKey(b.name) && (a.zip === b.zip || !a.zip || !b.zip);
const longer = (a, b) => norm(b).length > norm(a).length && norm(b).startsWith(norm(a));
const lacks = (c, e) => ['street', 'zip', 'city', 'phone', 'email', 'number'].some(k => e.c[k] && !c[k]) || (e.c.contact && !contactsOf(c.id).length) || longer(c.name, e.c.name);
const lack = e => [!e.c.name.trim() && 'Firma', !e.d.date && 'Datum'].filter(Boolean);
export function bundle(entries) {
  const gs = [], cust = [...S.customers.values()];
  const have = new Map([...S.documents.values()].filter(d => d.hash).map(d => [d.hash, d])), nos = new Map([...S.documents.values()].filter(d => d.type === 'auftrag').map(d => [String(+d.no), d])), seen = new Set();
  const list = [...entries].sort((a, b) => !!b.c.zip - !!a.c.zip || (b.d.date || '').localeCompare(a.d.date || ''));
  for (const e of list) {
    e.dup = ''; e.fill = ''; const od = have.get(e.hash), oc = od && S.customers.get(od.customerId);
    // Früher unvollständig eingelesen: fehlende Angaben nachtragen, den Beleg aber nicht doppelt ablegen
    if (oc && !seen.has(e.hash) && lacks(oc, e)) { e.fill = od.id; e.force = oc.id; } else if (od) e.dup = 'Diese Datei ist schon eingelesen.'; else if (seen.has(e.hash)) e.dup = 'Dieselbe Datei wurde zweimal ausgewählt.';
    else if (!e.fill && e.d.type === 'auftrag' && e.d.no && nos.has(String(+e.d.no))) { const x = nos.get(String(+e.d.no)), c = S.customers.get(x.customerId); if (c && nameKey(c.name) === nameKey(e.c.name) && x.date === e.d.date) e.dup = `Auftrag ${e.d.no} steht schon in der Kartei.`; }
    seen.add(e.hash); if (e.dup || e.skip || e.broken) continue;
    const fix = e.force && S.customers.has(e.force) ? e.force : '', m = gs.filter(g => fix || g.fix ? g.fix === fix : sameFirm(g.c, e.c)); let g = m.length === 1 || m[0]?.c.zip === e.c.zip ? m[0] : null; if (!g || (!fix && !nameKey(e.c.name))) gs.push(g = { c: { ...e.c }, list: [], ks: [], act: '', fix });
    g.list.push(e); if (e.act) g.act = e.act;
  }
  const num = new Map(); for (const g of gs) for (const e of g.list) if (e.d.type === 'auftrag' && e.d.no) num.set(+e.d.no, [...(num.get(+e.d.no) || []), e]);
  for (const g of gs) {
    g.list.sort((a, b) => (b.d.date || '').localeCompare(a.d.date || '')); g.c = {};
    for (const e of g.list) { for (const [k, v] of Object.entries(e.c)) if (v && !g.c[k]) g.c[k] = v; for (const [n, x] of [e.c.contact, ...(e.more || [])].entries()) { if (!x) continue; const k = g.ks.find(k => samePerson(k.name, x)), neu = { name: x, phone: n ? '' : e.c.phone || '', email: n ? '' : e.c.email || '' }; if (!k) g.ks.push(neu); else { if (person(x).length > person(k.name).length) k.name = x; k.phone ||= neu.phone; k.email ||= neu.email; } } }
    for (const k of ['name', 'name2', 'street', 'zip', 'city', 'phone', 'email', 'number']) g.c[k] ||= '';
    const m = cust.filter(c => sameFirm(c, g.c)), sure = S.customers.get(g.fix) || (g.c.number && cust.find(c => String(c.number || '').trim() === g.c.number)) || m.find(c => c.zip === g.c.zip) || (m.length === 1 ? m[0] : null), maybe = sure ? null : cust.find(c => (g.c.street && g.c.zip && c.zip === g.c.zip && streetKey(c.street || '') === streetKey(g.c.street)) || (phoneKey(g.c.phone) && phoneKey(c.phone) === phoneKey(g.c.phone)));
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
    if (old) { cid = old.id; before.push(structuredClone(old)); const up = { ...old }; for (const [k, v] of Object.entries(c)) if (v && !old[k] && !(/^(street|zip|city)$/.test(k) && (old.street || old.zip)) && !(k.startsWith('ship') && old.shipStreet)) up[k] = v; if (g.list.some(e => e.fill) && longer(old.name, c.name)) up.name = c.name; if (last > (old.lastVisitImport || '')) up.lastVisitImport = last; recs.push(['customers', up]); nUp++; }
    else { cid = uid(); fresh.push(cid); recs.push(['customers', { number: '', territoryId: '', klass: '', rhythmWeeks: '', visitMode: '', visitHint: '', notes: '', inactive: false, shipName: '', shipStreet: '', shipZip: '', shipCity: '', ...c, id: cid, lastVisitImport: last, importId }]); nNew++; }
    const ks = contactsOf(cid); g.ks.filter(k => !ks.some(x => samePerson(x.name, k.name))).forEach((k, i) => { const id = uid(); added.push(['contacts', id]); recs.push(['contacts', { id, customerId: cid, role: '', mobile: '', note: '', ...k, order: ks.length + i, importId }]); });
    await putAll(recs);
    for (const e of g.list) {
      if (e.fill) { const d = S.documents.get(e.fill), x = { id: d.id, ship: e.d.ship, bill: e.d.bill, contactName: d.contactName || e.d.contact, ref: d.ref || e.d.ref || '' }; if (!d.items.length && e.d.items.length) Object.assign(x, { items: e.d.items, disc: e.d.disc }); await put('documents', x); set(++n / all); continue; }
      const id = uid(), fileId = uid(), d = e.d, data = await e.file.arrayBuffer(); added.push(['documents', id], ['files', fileId]);
      await putAll([['files', { id: fileId, customerId: cid, kind: d.type, date: d.date, orderNo: d.type === 'auftrag' ? d.no : '', name: safeName(e.name.replace(/\.pdf$/i, '')) + '.pdf', mime: 'application/pdf', size: data.byteLength, thumb: '', docId: id, importId }],
        ['documents', { id, type: d.type, customerId: cid, date: d.date, no: d.type === 'auftrag' ? d.no : '', custOrderNo: d.custOrderNo, ref: d.ref || '', contactName: d.contact, phone: d.phone, email: d.email, ship: d.ship, bill: d.bill, shipDay: d.shipDay, shipNote: d.shipNote, items: d.items.map(i => ({ ...i, productId: skus.get(i.sku.replace(/\D/g, '')) || '' })), disc: d.disc, delivery: d.delivery, signature: '', inReport: '', visitId: '', imported: true, hash: e.hash, fileId, importId }]], [{ id: fileId, data }]);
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
      h('div', {}, g.list.map(e => h('div.item', {}, h('span', {}, docName(e), h('small.muted', {}, e.name), e.fill ? h('small', {}, 'Schon abgelegt, fehlende Angaben werden nachgetragen') : null, h('small.muted', {}, e.d.items.length ? `${plural(e.d.items.length, 'Artikel', 'Artikel')}, ${money(totals(e.d).net)} €` : 'keine Artikel')), btn('PDF ansehen', 'eye', () => showPdf(e, g))))),
      g.lack.length ? h('div.hinweis.row.between', {}, h('span', {}, `Es fehlt noch: ${g.lack.join(' und ')}.`), btn('Im PDF nachsehen und eintragen', 'edit', async () => { if (await edit(g)) review(true); }, 'primary')) : null, w.length ? h('ul.muted.kleinliste', {}, w.map(x => h('li', {}, x))) : null,
      g.hit ? h('p', {}, h('b', {}, g.why ? 'Vielleicht schon vorhanden: ' : 'Schon in der Kartei: '), `${g.hit.name}, ${[g.hit.zip, g.hit.city].filter(Boolean).join(' ')}${g.why ? ` (${g.why})` : ''}`) : null,
      choice('Was tun?', [...(g.hit ? [['merge', 'Zu diesem Kunden']] : []), ['new', 'Neu anlegen'], ['skip', 'Auslassen']], g.act, v => { g.act = v; g.list.forEach(e => { e.act = v; }); draw(); }));
  }
  function docName(e) { return [e.d.type === 'auftrag' ? ['Auftrag', e.d.no].filter(Boolean).join(' ') : 'Angebot', fmt(e.d.date) || 'ohne Datum'].join(', '); }
  /** Original-PDF groß ansehen, ohne die Prüfung zu verlassen. */
  async function showPdf(e, g) {
    const v = pdfPane(() => e.file.arrayBuffer()), r = await dialog(e.name, v, [['Schließen', false], ...(g ? [['Angaben ändern', true, 'primary']] : [])], 'xl'); v.stop(); if (r && await edit(g, e)) review(true);
  }
  async function edit(g, first) {
    const o = { ...g.c, contact: g.ks[0]?.name || '' }, ds = g.list.map(e => ({ e, type: e.d.type, no: e.d.no, date: e.d.date, on: true }));
    const felder = h('div.grid2'), wahl = h('div'), pdf = h('div.stack.pdfneben'); let fix = g.fix || '', pane;
    const drawP = e => { pane?.stop(); pane = pdfPane(() => e.file.arrayBuffer(), () => dialog(e.name, pdfPane(() => e.file.arrayBuffer()), [['Zurück zu den Angaben', false, 'primary']], 'xl')); pdf.replaceChildren(g.list.length > 1 ? choice('Beleg', g.list.map((x, i) => [String(i), docName(x)]), String(g.list.indexOf(e)), v => drawP(g.list[+v]), { cls: 'scroll' }) : '', pane); }; drawP(first || g.list.find(e => lack(e).length) || g.list[0]);
    const drawW = () => { const c = S.customers.get(fix); wahl.replaceChildren(c ? h('div.item', {}, h('span', {}, h('small.muted', {}, 'Kommt in die Akte von'), h('b', {}, c.name), h('small.muted', {}, [c.zip, c.city].filter(Boolean).join(' '))), btn('Lösen', 'x', () => { fix = ''; drawW(); }, 'quiet')) : S.customers.size ? btn('Vorhandenen Kunden zuordnen', 'people', async () => { const c = await dialog('Welcher Kunde ist es?', close => customerPicker(close, { focus: true })); if (!c) return; fix = c.id; for (const k of ['name', 'name2', 'street', 'zip', 'city', 'number']) o[k] = c[k] || ''; drawF(); drawW(); }) : ''); };
    const drawF = () => felder.replaceChildren(...[['name', 'Firma'], ['name2', 'Zusatz'], ['street', 'Straße und Hausnummer'], ['zip', 'PLZ'], ['city', 'Ort'], ['contact', 'Ansprechpartner'], ['phone', 'Telefon'], ['email', 'E-Mail'], ['number', 'Kundennummer']].map(([k, l]) => field(l, input(o, k)))); drawF(); drawW();
    const ok = await dialog('Angaben ändern', h('div.nebeneinander', {}, h('div.stack', {}, wahl, felder,
      ds.map(x => h('div.panel.stack', {}, h('b', {}, x.e.name), choice('Art', [['auftrag', 'Auftrag'], ['angebot', 'Angebot']], x.type, v => { x.type = v; }), h('div.grid2', {}, field('Auftragsnummer', input(x, 'no', { inputmode: 'numeric' })), field('Datum', input(x, 'date', { type: 'date' }))), toggle('Diesen Beleg einlesen', true, v => { x.on = v; })))), pdf), [['Abbrechen', false], ['Übernehmen', true, 'primary']], 'xl'); pane.stop();
    if (!ok) return false; const F = ['name', 'name2', 'street', 'zip', 'city', 'phone', 'email', 'number'];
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
  const up = { ...a }, rest = [], N = { name: 'Firma', name2: 'Zusatz', number: 'Kundennummer', formerAD: 'Ehemaliger AD', klass: 'Klasse', visitHint: 'Besuchshinweis' }, adrKey = c => streetKey(c.street || '') + (c.zip || '') + norm(c.city), sig = c => [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), shipSig = c => [c.shipName, c.shipStreet, c.shipZip, c.shipCity].filter(Boolean).join(' ');
  if (!a.street && !a.zip && !a.city) Object.assign(up, { street: b.street, zip: b.zip, city: b.city, geo: b.geo }); else if (sig(b) && adrKey(a) !== adrKey(b)) { if ((!a.street || !a.zip) && (!a.zip || !b.zip || a.zip === b.zip)) { up.street ||= b.street; up.zip ||= b.zip; up.city ||= b.city; } if (adrKey(up) !== adrKey(b)) rest.push('Adresse: ' + sig(b)); }
  if (!shipSig(a)) Object.assign(up, { shipName: b.shipName || '', shipStreet: b.shipStreet || '', shipZip: b.shipZip || '', shipCity: b.shipCity || '' }); else if (shipSig(b) && norm(shipSig(a)) !== norm(shipSig(b))) rest.push('Lieferadresse: ' + shipSig(b));
  for (const k in N) if (b[k]) { if (!a[k]) up[k] = b[k]; else if (norm(a[k]) !== norm(b[k])) rest.push(`${N[k]}: ${b[k]}`); }
  if (b.territoryId && a.terrAuto && !b.terrAuto) { up.territoryId = b.territoryId; up.terrAuto = false; } else if (!a.territoryId && b.terrAuto) up.terrAuto = true;
  for (const k of ['territoryId', 'rhythmWeeks', 'visitMode']) up[k] ||= b[k] || ''; if ((b.lastVisitImport || '') > (a.lastVisitImport || '')) up.lastVisitImport = b.lastVisitImport; if (!b.inactive) up.inactive = false;
  for (const [k, m, key] of [['phone', 'phoneMore', s => s.replace(/\D/g, '').replace(/^(0049|49)?0?/, '') || s], ['email', 'emailMore', s => s.toLowerCase()]]) { const l = []; for (const v of [a[k], a[m], b[k], b[m]].flatMap(x => String(x || '').split(/[,;]/)).map(x => x.trim())) if (v && !l.some(x => key(x) === key(v))) l.push(v); up[k] = l[0] || ''; up[m] = l.slice(1).join(', '); }
  if ((b.lastAct || '') > (a.lastAct || '')) up.lastAct = b.lastAct; if (b.history?.length) up.history = mergeHistory(b.history, a.history);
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
