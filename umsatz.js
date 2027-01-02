/* Umsätze je Kunde und Jahr, Top-Kunden, Soft-Seat-Marker und Hinweis auf vergessene umsatzstarke Kunden */
import { h, icon, today, fmt, addMonths, plural, cmp, stamp } from './util.js';
import { S, info, onChange, visitsOf, documentsOf } from './db.js';
import { btn, act, select, choice, empty, progressive, territories, shareFile, toast } from './ui.js';
import { top } from './views.js';
import { money } from './orders.js';
import { ordersOf } from './historie.js';
import { geoOf, km } from './geo.js';
import { writeXlsx } from './xlsx.js';

export const STARK = 1000, MONATE = 12, lastYear = () => String(+today().slice(0, 4) - 1);
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
let cache = new WeakMap(); onChange(() => { cache = new WeakMap(); });
/** Soft-Seats samt Zubehör haben Artikelnummern ab 990. */
const isSoft = i => !i.haendler && (/^990\d{3}/.test(String(i.sku || '').replace(/\D/g, '')) || /soft.?seat/i.test(i.name || ''));
/** Umsatz und Zahl der Aufträge je Jahr, dazu der Anteil der Soft-Seats an allen bestellten Positionen. */
export function rev(c) {
  let r = cache.get(c); if (r) return r; r = { y: {}, n: {}, pos: 0, soft: 0 }; const pos = i => { r.pos++; if (isSoft(i)) r.soft++; };
  for (const e of ordersOf(c)) { const y = e.date.slice(0, 4); if (y) { r.y[y] = r2((r.y[y] || 0) + (e.sum || 0)); r.n[y] = (r.n[y] || 0) + 1; } e.items.forEach(pos); }
  for (const e of c.history || []) if (e.loose) e.items.forEach(pos); cache.set(c, r); return r;
}
export const sumOf = (c, ys) => { const y = rev(c).y; return r2((ys.length ? ys : Object.keys(y)).reduce((a, k) => a + (y[k] || 0), 0)); };
export const countOf = (c, ys) => { const n = rev(c).n; return (ys.length ? ys : Object.keys(n)).reduce((a, k) => a + (n[k] || 0), 0); };
/** Mindestens 80 % der bestellten Positionen sind Soft-Seats. */
export const softSeat = c => { const r = rev(c); return r.pos > 0 && r.soft / r.pos >= .8; };
export const softTag = c => softSeat(c) ? h('span.marke', { title: 'Bestellt fast nur Soft-Seats, Werkzeug spielt kaum eine Rolle' }, 'Soft-Seat') : null;
export function years() { const s = new Set([lastYear(), today().slice(0, 4)]); for (const c of S.customers.values()) for (const y in rev(c).y) s.add(y); return [...s].sort().reverse(); }
export const yearText = ys => { if (!ys.length) return 'alle Jahre'; const l = [...ys].sort(); return l.length > 2 && +l.at(-1) - +l[0] === l.length - 1 ? `${l[0]} bis ${l.at(-1)}` : l.join(' und '); };
/** Jahre an- und abwählen. Leere Auswahl heißt alle Jahre. */
export function yearChoice(get, set) {
  const box = h('div.choice.scroll', { role: 'group', 'aria-label': 'Jahre' }), ys = years();
  const draw = () => { const on = get(); box.replaceChildren(...ys.map(y => h('button', { type: 'button', 'aria-pressed': String(on.includes(y)), onclick: () => { set(on.includes(y) ? on.filter(x => x !== y) : [...on, y]); draw(); } }, y)), h('button', { type: 'button', 'aria-pressed': String(!on.length), onclick: () => { set([]); draw(); } }, 'Alle Jahre')); }; draw(); return box;
}

/* ---------- Top-Kunden ---------- */
const T = { terr: '', years: null, n: '50' };
const ranking = (terr, ys) => [...S.customers.values()].filter(c => !terr || (terr === 'none' ? !S.territories.has(c.territoryId) : c.territoryId === terr)).map(c => ({ c, sum: sumOf(c, ys), n: countOf(c, ys) })).filter(x => x.sum > 0).sort((a, b) => b.sum - a.sum || cmp(a.c.name, b.c.name));
const cut = (l, n) => n === 'alle' ? l : l.slice(0, +n);
export async function topView() {
  T.years ??= [lastYear()]; if (T.terr && T.terr !== 'none' && !S.territories.has(T.terr)) T.terr = ''; const sum = h('div'), list = h('div.list');
  const draw = () => {
    const all = ranking(T.terr, T.years), l = cut(all, T.n), a = r2(l.reduce((x, y) => x + y.sum, 0)), b = r2(all.reduce((x, y) => x + y.sum, 0));
    sum.replaceChildren(h('p', {}, h('b', {}, `${plural(l.length, 'Kunde', 'Kunden')}, zusammen ${money(a)} €`), h('small.muted', { style: { display: 'block' } }, `Umsatz ${yearText(T.years)}${b && l.length < all.length ? `. Das sind ${Math.round(a / b * 100)} % des Umsatzes ${T.terr ? 'in diesem Gebiet' : 'aller Kunden'} (${money(b)} €)` : ''}`)));
    if (!l.length) return list.replaceChildren(empty('Für diese Auswahl gibt es keine Umsätze. Die Zahlen kommen aus deiner Excel-Liste und den Aufträgen in der App.'));
    progressive(list, l.map((x, i) => ({ ...x, i: i + 1 })), ({ c, sum: s, n, i }) => { const v = info(c), t = S.territories.get(c.territoryId); return h('a.line', { href: '#/kunde/' + c.id, style: { '--c': t?.color || 'transparent' } }, h('span.rang', {}, i), h('span', { style: { flex: 1, 'min-width': 0 } }, h('b', {}, c.name), h('small.muted', {}, [[c.zip, c.city].filter(Boolean).join(' '), T.terr ? '' : t?.name, v.visit ? 'Besuch ' + fmt(v.visit) : 'kein Besuch erfasst', c.inactive && 'inaktiv'].filter(Boolean).join(', ')), softTag(c)), h('span.state', {}, h('b', {}, money(s) + ' €'), h('small', {}, plural(n, 'Auftrag', 'Aufträge')))); });
  };
  const set = k => v => { T[k] = v; draw(); }; draw();
  return h('div.stack', {}, top('Top-Kunden', '/kunden'), h('section.panel.stack', {}, h('div.field', {}, h('span.lab', {}, 'Gebiet'), choice('Gebiet', [['', 'Alle Gebiete'], ...territories().map(x => [x.id, x.name, x.color]), ['none', 'Ohne Gebiet']], T.terr, set('terr'), { cls: 'scroll' })), h('div.field', {}, h('span.lab', {}, 'Jahre, auch mehrere'), yearChoice(() => T.years, set('years'))), h('div.field', {}, h('span.lab', {}, 'Wie viele?'), choice('Wie viele?', [['20', 'Top 20'], ['50', 'Top 50'], ['100', 'Top 100'], ['alle', 'Alle']], T.n, set('n')))),
    sum, list, h('section.panel.stack', {}, h('h2', {}, 'Als Excel'), h('div.row', {}, btn('Diese Liste', 'share', () => exportTop(false), 'primary'), territories().length ? btn('Gesamt und jedes Gebiet', 'share', () => exportTop(true)) : null), h('small.muted', {}, 'Beim zweiten Knopf bekommt jedes Gebiet ein eigenes Tabellenblatt. Die Datei ist nicht verschlüsselt.')));
}
/** Tabellenblätter für den Export. Excel erlaubt höchstens 31 Zeichen und keine Schrägstriche im Blattnamen. */
export function topSheets(terrs, ys, n) {
  const used = new Set(), cols = [...(ys.length ? ys : years())].sort(), nameOf = t => { const b = (!t ? 'Alle Gebiete' : t === 'none' ? 'Ohne Gebiet' : S.territories.get(t)?.name || 'Gebiet').replace(/[\[\]:*?/\\']/g, '-').slice(0, 27); let x = b; for (let i = 2; used.has(x.toLowerCase()); i++) x = b + ' ' + i; used.add(x.toLowerCase()); return x; };
  return terrs.map(t => ({ name: nameOf(t), head: ['Rang', 'Kundennummer', 'Firma', 'Straße', 'PLZ', 'Ort', 'Gebiet', ...cols.map(y => 'Umsatz ' + y), ...(cols.length > 1 ? ['Umsatz zusammen'] : []), 'Aufträge', 'Letzter Besuch', 'Letzter Vorgang', 'Überwiegend Soft-Seat', 'Telefon'],
    rows: cut(ranking(t, ys), n).map(({ c, sum, n: k }, i) => { const v = info(c), y = rev(c).y; return [i + 1, c.number || '', c.name, c.street || '', c.zip || '', c.city || '', S.territories.get(c.territoryId)?.name || '', ...cols.map(x => y[x] || 0), ...(cols.length > 1 ? [sum] : []), k, fmt(v.visit), fmt(v.act), softSeat(c) ? 'ja' : '', c.phone || '']; }) }));
}
async function exportTop(all) {
  const s = topSheets(all ? ['', ...territories().map(t => t.id)] : [T.terr], T.years, T.n).filter(x => x.rows.length); if (!s.length) return toast('Für diese Auswahl gibt es keine Umsätze.');
  await shareFile(writeXlsx(s), `Top-Kunden ${T.n === 'alle' ? '' : T.n + ' '}${yearText(T.years)}_${stamp()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

/* ---------- Hinweis in der Tourenplanung ---------- */
/** Nur echte Besuche vor Ort. Das Datum eingelesener Altbelege zählt hier nicht als Besuch. */
export function realVisit(c) {
  let d = c.lastVisitImport || ''; if (d && documentsOf(c.id).some(x => x.imported && x.date === d)) d = '';
  for (const v of visitsOf(c.id)) if (v.kind === 'besuch' && v.result !== 'nicht' && v.date > d) d = v.date; return d;
}
/** Umsatzstarke, lange nicht besuchte Kunden, die in der Tour fehlen. paths: Wegpunkte je Tag. inArea: gehört zum geplanten Gebiet. */
export function missing(paths, skip, inArea, near = 30) {
  const old = addMonths(today(), -MONATE), y = lastYear(), out = [];
  for (const c of S.customers.values()) {
    if (c.inactive || skip.has(c.id) || sumOf(c, [y]) <= STARK) continue; const visit = realVisit(c); if (visit > old) continue; const g = geoOf(c); let way = Infinity;
    if (g) for (const p of paths) { if (p.length === 1) way = Math.min(way, 2 * km(p[0], g)); for (let i = 0; i < p.length - 1; i++) way = Math.min(way, km(p[i], g) + km(g, p[i + 1]) - km(p[i], p[i + 1])); }
    const close = way <= near; if (!close && !inArea(c)) continue; out.push({ c, visit, way, close, sum: sumOf(c, [y]) });
  }
  return out.sort((a, b) => b.close - a.close || b.sum - a.sum);
}
export function missingPanel(list, { add, appt, drop, open, toggle }) {
  if (!list.length) return null; const near = list.filter(x => x.close), far = list.filter(x => !x.close), y = lastYear();
  const row = x => h('div.item', {}, h('span', {}, h('a', { href: '#/kunde/' + x.c.id }, h('b', {}, x.c.name)), h('small', {}, `${money(x.sum)} € Umsatz ${y}`), h('small.muted', {}, [x.c.city, x.visit ? 'letzter Besuch ' + fmt(x.visit) : 'kein Besuch eingetragen', x.way === Infinity ? 'noch nicht auf der Karte' : x.way < 1 ? 'liegt direkt am Weg' : `etwa ${Math.round(x.way)} km Umweg`, x.c.visitMode === 'termin' && 'nur mit Termin'].filter(Boolean).join(', ')), softTag(x.c)),
    h('div.row', { style: { gap: '4px', 'margin-top': 0 } }, x.c.visitMode === 'termin' ? btn('Termin', 'cal', () => appt(x.c)) : btn('Einplanen', 'plus', () => add(x.c)), drop ? h('button.iconbtn', { type: 'button', 'aria-label': x.c.name + ' diesmal nicht', title: 'Diesmal nicht', onclick: act(() => drop(x.c)) }, icon('x')) : null));
  const show = open ? near : near.slice(0, 5);
  return h('section.panel.stack.fehlt', {}, h('h2', {}, icon('bell'), near.length ? `${plural(near.length, 'wichtiger Kunde fehlt', 'wichtige Kunden fehlen')} in deiner Tour` : 'Wichtige Kunden im Gebiet, aber weiter weg'), h('small.muted', {}, `Über ${money(STARK).replace(',00', '')} € Umsatz im Jahr ${y} und seit mindestens ${MONATE} Monaten kein Besuch eingetragen.`), show.length ? h('div', {}, show.map(row)) : null, near.length > show.length ? h('div', {}, btn(`Alle ${near.length} zeigen`, 'people', toggle, 'quiet')) : null,
    far.length ? h('details', {}, h('summary', {}, `Im selben Gebiet, aber weiter weg (${far.length})`), h('div', {}, far.slice(0, 100).map(row))) : null);
}
