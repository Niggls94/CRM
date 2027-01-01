/* Bestellhistorie und letzter Vorgang: trennt die Sammelspalten der Innendienst-Liste in einzelne Aufträge und zeigt sie in der Kartei */
import { h, fmt, plural, daysBetween } from './util.js';
import { progressive } from './ui.js';
import { docsOf, docTitle, totals, money } from './orders.js';

const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
/** "1.158,50", "233,4", "1158" oder "233.4" als Zahl, auch negativ (Gutschrift). Unlesbares ergibt null. */
export function amount(s) {
  let t = String(s ?? '').replace(/EUR|[€\s']/gi, ''); if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t); return Number.isFinite(n) ? r2(n) : null;
}
const split = s => s ? String(s).split(/\(\s*\*\s*\)/).map(x => x.replace(/\s+/g, ' ').trim()) : [];
const article = s => { const m = s.match(/^(\d[\d.\-/]{2,})\s+(.*)$/); return m ? { sku: m[1], name: m[2] } : /^\d{4,}$/.test(s) ? { sku: s, name: '' } : { sku: '', name: s }; };
/** Ordnet Artikel, Rechnungsnummern, Daten und Umsätze der Reihe nach einander zu. Was sich nicht sicher zuordnen lässt, bleibt als Hinweis erhalten. */
export function parseHistory({ items, nos, dates, sums }, parseDate) {
  const C = { items: split(items), nos: split(nos), dates: split(dates), sums: split(sums) }, rest = [], list = [], by = new Map();
  const used = Object.values(C).filter(a => a.length); if (!used.length) return { list, rest };
  const n = (C.dates.length || C.nos.length || C.sums.length || C.items.length), fit = k => C[k].length === n, L = { nos: 'Rechnungsnummern', sums: 'Umsätze' };
  for (const k of ['nos', 'sums']) if (C[k].length && !fit(k)) rest.push(`${L[k]} ohne sichere Zuordnung: ${C[k].join(', ')}`);
  for (let i = 0; i < n; i++) {
    const raw = C.dates[i] || '', date = raw ? parseDate(raw) : '', no = fit('nos') ? C.nos[i] : '', v = fit('sums') ? C.sums[i] : '', sum = amount(v), it = fit('items') && C.items[i] ? article(C.items[i]) : null;
    if (raw && !date) rest.push(`Auftragsdatum nicht lesbar: ${raw}`); if (v && sum == null) rest.push(`Umsatz nicht lesbar: ${v}`); if (!date && !no && sum == null && !it) continue;
    const key = no ? no + '|' + date : '', o = key && by.get(key);
    if (o) { if (it) o.items.push(it); if (sum != null) o.sum = r2((o.sum || 0) + sum); } else { const e = { date, no, sum, items: it ? [it] : [] }; list.push(e); if (key) by.set(key, e); }
  }
  if (C.items.length && !fit('items')) { const s = new Map(); for (const x of C.items) if (x) { const a = article(x); s.set(a.sku + a.name, a); } list.push({ loose: true, date: '', no: '', sum: null, items: [...s.values()] }); rest.push('Die Zahl der Artikel passt nicht zur Zahl der Aufträge'); }
  return { list: list.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0), rest };
}
const keyOf = e => e.loose ? 'lose' : e.no ? e.no + '|' + e.date : `${e.date}|${e.sum}|${e.items.map(i => i.sku + i.name).join()}`;
/** Führt zwei Stände zusammen, ohne Aufträge zu verdoppeln. Der neuere Stand b hat Vorrang. */
export function mergeHistory(a = [], b = []) {
  const m = new Map((a || []).map(e => [keyOf(e), e])); for (const e of b || []) { const o = m.get(keyOf(e)); m.set(keyOf(e), o ? { ...o, ...e, sum: e.sum ?? o.sum, items: e.items.length ? e.items : o.items } : e); }
  return [...m.values()].sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
}
/** Alle Bestellungen eines Kunden, neueste zuerst. Steht ein Auftrag aus der App später auch in der Liste, zählt er nur einmal. */
export function ordersOf(c) {
  const l = (c.history || []).filter(e => !e.loose).map(e => ({ ...e }));
  for (const d of docsOf(c.id)) {
    if (d.type !== 'auftrag' || !d.date) continue; const net = totals(d).net;
    const o = l.find(e => !e.doc && e.date && e.sum != null && Math.abs(e.sum - net) < .02 && net && daysBetween(d.date, e.date) >= -7 && daysBetween(d.date, e.date) <= 60);
    if (o) o.doc = d; else l.push({ date: d.date, no: '', sum: net, doc: d, items: d.items.map(i => ({ sku: i.sku || '', name: i.name, qty: i.qty })), own: true });
  }
  return l.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
}
export const itemText = i => [i.qty && i.qty + ' ×', i.sku, i.name].filter(Boolean).join(' ');
export function yearSums(l) { const m = new Map(); for (const e of l) { const y = e.date.slice(0, 4) || 'ohne Datum', x = m.get(y) || { y, n: 0, sum: 0 }; x.n++; x.sum = r2(x.sum + (e.sum || 0)); m.set(y, x); } return [...m.values()].sort((a, b) => a.y < b.y ? 1 : -1); }
export function articles(c, l = ordersOf(c)) {
  const m = new Map(); for (const e of [...l, ...(c.history || []).filter(x => x.loose)]) for (const i of e.items) { const k = i.sku.replace(/\D/g, '') || i.name; if (!k) continue; const x = m.get(k) || { ...i, n: 0, last: '' }; if (!e.loose) x.n++; if (e.date > x.last) x.last = e.date; if (!x.name) x.name = i.name; m.set(k, x); }
  return [...m.values()].sort((a, b) => b.n - a.n || (a.last < b.last ? 1 : -1));
}
export function historyPanel(c) {
  const l = ordersOf(c), art = articles(c, l); if (!l.length && !art.length) return null;
  const box = h('div'), ys = yearSums(l), sum = r2(l.reduce((a, e) => a + (e.sum || 0), 0));
  progressive(box, l, e => h('div.eintrag', {}, h('header', {}, h('b', {}, fmt(e.date) || 'Ohne Datum'), h('span', {}, [e.no && 'Rechnung ' + e.no, e.own && docTitle(e.doc)].filter(Boolean).join(', ')), h('span', { style: { 'margin-left': 'auto', 'font-weight': 600 } }, e.sum != null ? money(e.sum) + ' €' : '')), e.items.map(i => h('p', {}, itemText(i))), e.doc ? h('p', {}, h('a', { href: '#/beleg/' + e.doc.id }, `${docTitle(e.doc)} ansehen`)) : null), 6);
  return h('section.panel.stack', {}, h('h2', {}, 'Bestellhistorie'),
    l.length ? h('p', {}, `${plural(l.length, 'Auftrag', 'Aufträge')}, zusammen ${money(sum)} €`) : null,
    ys.length ? h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Jahr'), h('th', {}, 'Aufträge'), h('th', {}, 'Umsatz'))), h('tbody', {}, ys.map(y => h('tr', {}, h('td', {}, y.y), h('td', {}, String(y.n)), h('td', {}, money(y.sum) + ' €')))))) : null,
    art.length ? h('details', {}, h('summary', {}, h('b', {}, `Geführte Artikel (${art.length})`)), art.map(i => h('div.item', {}, h('span', {}, h('b', {}, [i.sku, i.name].filter(Boolean).join(' ')), h('small.muted', {}, i.n ? `${i.n} × bestellt${i.last ? ', zuletzt ' + fmt(i.last) : ''}` : 'laut Liste'))))) : null,
    l.length ? h('details', { open: l.length < 6 }, h('summary', {}, h('b', {}, `Einzelne Aufträge (${l.length})`)), box) : null);
}
