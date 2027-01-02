/* Anrufliste für den Innendienst: lange nicht betreute Kunden eines Gebiets, gemischt aus Nachbestellung und Besuchswunsch */
import { h, icon, today, fmt, addMonths, plural, uid, stamp, safeName } from './util.js';
import { S, info, putAll, contactsOf, visitsOf } from './db.js';
import { btn, field, choice, select, toast, shareFile, dialog, customerPicker, empty, territories } from './ui.js';
import { top } from './views.js';
import { rev, softSeat, softTag, realVisit } from './umsatz.js';
import { ordersOf } from './historie.js';
import { planned } from './tours.js';
import { writeXlsx } from './xlsx.js';

const PAUSE = 3, A = { terr: null, n: '25', mon: '12', soft: 60, weg: new Set(), fest: [] };
const nums = c => { const o = [], key = s => s.replace(/\D/g, '').replace(/^(0049|49)?0?/, ''); for (const x of [c.phone, ...String(c.phoneMore || '').split(/[,;]/), ...contactsOf(c.id).flatMap(k => [k.phone, k.mobile])]) { const v = String(x || '').trim(); if (v && !/fax/i.test(v) && !o.some(y => key(y) === key(v))) o.push(v); } return o; };
const mails = c => [...new Set([c.email, ...String(c.emailMore || '').split(/[,;]/), ...contactsOf(c.id).map(k => k.email)].map(x => String(x || '').trim()).filter(Boolean))];
/** Letzter Kontakt: Besuch, Telefonat, Auftrag, Angebot oder Rechnung, das jüngste davon. */
const lastTouch = c => { let d = info(c).last; for (const v of visitsOf(c.id)) if (v.result !== 'nicht' && v.date > d) d = v.date; return d; };
/** Rangfolge nach früherem Umsatz und Zahl der Aufträge. Beides zählt als Platz in der Reihe, damit ein einzelner Großauftrag nicht alles bestimmt. */
export function candidates(terr, mon) {
  const grenze = addMonths(today(), -mon), pause = addMonths(today(), -PAUSE), plan = planned(), l = [];
  for (const c of S.customers.values()) {
    if (c.inactive || (terr === 'none' ? S.territories.has(c.territoryId) : c.territoryId !== terr) || plan.has(c.id) || (c.callAt || '') > pause) continue; const last = lastTouch(c); if (last > grenze || (!nums(c).length && !mails(c).length)) continue;
    const r = rev(c), sum = Object.values(r.y).reduce((a, b) => a + b, 0), n = Object.values(r.n).reduce((a, b) => a + b, 0); l.push({ c, last, sum, n, soft: softSeat(c) });
  }
  const platz = k => { const v = l.map(x => x[k]).sort((a, b) => a - b); return x => { let lo = 0, hi = v.length; while (lo < hi) { const m = lo + hi >> 1; if (v[m] < x) lo = m + 1; else hi = m; } return lo / (v.length || 1); }; }, ps = platz('sum'), pn = platz('n');
  for (const x of l) x.s = x.n || x.sum > 0 ? ps(x.sum) * .55 + pn(x.n) * .45 + .01 : 0; return l.sort((a, b) => b.s - a.s || (a.last < b.last ? -1 : a.last > b.last ? 1 : 0) || (a.c.id < b.c.id ? -1 : 1));
}
/** Mischt nach gewünschtem Anteil. Reicht eine Gruppe nicht, füllt die andere auf. */
export function mix(l, n, soft, weg = new Set(), fest = []) {
  const f = fest.filter(x => !weg.has(x.c.id)).slice(0, n), ids = new Set(f.map(x => x.c.id)), frei = l.filter(x => !weg.has(x.c.id) && !ids.has(x.c.id)), S1 = frei.filter(x => x.soft), S2 = frei.filter(x => !x.soft), rest = n - f.length, zs = Math.max(0, Math.round(n * soft / 100) - f.filter(x => x.soft).length), a = S1.slice(0, Math.min(zs, rest)), b = S2.slice(0, rest - a.length), c = S1.slice(a.length, a.length + rest - a.length - b.length);
  const out = [...f, ...a, ...b, ...c]; return { l: out, soft: out.filter(x => x.soft).length, ziel: Math.round(n * soft / 100), pool: frei.length + f.length };
}
const anlass = x => x.soft ? 'Nachbestellung Soft-Seat erfragen' : x.n ? 'Besuch anbieten, Bedarf erfragen' : 'Besuch anbieten';
const order1 = c => ordersOf(c).find(e => e.date), gekauft = c => { const e = ordersOf(c).find(e => e.items.length); return e ? e.items.slice(0, 3).map(i => [i.qty && i.qty + ' ×', i.sku, i.name].filter(Boolean).join(' ')).join('; ') + (e.items.length > 3 ? ' und weitere' : '') : ''; };
const person = c => { const k = contactsOf(c.id); return k.find(x => x.phone || x.mobile) || k.find(x => x.email) || k[0]; };
export function callSheet(l, name) {
  return { name: name.replace(/[\[\]:*?/\\']/g, '-').slice(0, 31), head: ['Nr.', 'Kundennummer', 'Firma', 'Straße', 'PLZ', 'Ort', 'Ansprechpartner', 'Telefon', 'Weitere Nummern', 'E-Mail', 'Anlass', 'Letzte Bestellung', 'Letzter Besuch', 'Zuletzt gekauft', 'Ergebnis', 'Besuch gewünscht', 'Bemerkung'],
    rows: l.map((x, i) => { const c = x.c, k = person(c), t = nums(c), vor = [k?.phone, k?.mobile].find(Boolean), t1 = vor && !/fax/i.test(vor) ? vor : t[0] || '', key = s => s.replace(/\D/g, '').replace(/^(0049|49)?0?/, ''); return [i + 1, c.number || '', [c.name, c.name2].filter(Boolean).join(', '), c.street || '', c.zip || '', c.city || '', [k?.name, k?.role].filter(Boolean).join(', '), t1, t.filter(y => key(y) !== key(t1)).join(', '), (k?.email && mails(c).includes(k.email) ? [k.email, ...mails(c).filter(m => m !== k.email)] : mails(c)).join(', '), anlass(x), fmt(order1(c)?.date || ''), fmt(realVisit(c)), gekauft(c), '', '', '']; }) };
}
export async function callView() {
  const ts = territories(); if (A.terr == null || (A.terr !== 'none' && !S.territories.has(A.terr))) A.terr = ts[0]?.id || 'none'; const erg = h('div.stack'), anteil = h('b'), name = () => A.terr === 'none' ? 'Ohne Gebiet' : S.territories.get(A.terr).name; let cur;
  const draw = () => {
    anteil.textContent = `${A.soft} % Soft-Seat, ${100 - A.soft} % andere Kunden`; const all = candidates(A.terr, +A.mon), r = mix(all, +A.n, A.soft, A.weg, A.fest); cur = r.l;
    if (!r.l.length) return erg.replaceChildren(empty('Für diese Auswahl gibt es keine passenden Kunden. Nimm einen kürzeren Zeitraum oder ein anderes Gebiet.'));
    const hin = [r.l.length < +A.n ? `Es passen nur ${plural(r.l.length, 'Kunde', 'Kunden')} zu dieser Auswahl.` : '', r.l.length === +A.n && r.soft < r.ziel ? `Es gibt nur ${r.soft} passende Soft-Seat-Kunden, der Rest ist mit anderen aufgefüllt.` : r.l.length === +A.n && r.soft > r.ziel && !A.fest.length ? `Es gibt nur ${r.l.length - r.soft} passende andere Kunden, der Rest ist mit Soft-Seat-Kunden aufgefüllt.` : ''].filter(Boolean).join(' ');
    erg.replaceChildren(h('section.panel.stack', {}, h('h2', {}, `${plural(r.l.length, 'Kunde', 'Kunden')}: ${r.soft} Soft-Seat, ${r.l.length - r.soft} andere`), hin ? h('p.hinweis', { style: { margin: 0 } }, hin) : null,
      h('div', {}, r.l.map(x => { const c = x.c, k = person(c), b = order1(c); return h('div.item.anruf', {}, h('span', {}, h('a', { href: '#/kunde/' + c.id }, h('b', {}, c.name)), h('small.muted', {}, [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')), h('small', {}, [k?.name, nums(c)[0], mails(c)[0]].filter(Boolean).join(', ')), h('small.muted', {}, [b ? `letzte Bestellung ${fmt(b.date)}` : 'keine Bestellung bekannt', x.n > 1 && `insgesamt ${x.n} Aufträge`, realVisit(c) ? `letzter Besuch ${fmt(realVisit(c))}` : 'kein Besuch eingetragen'].filter(Boolean).join(', ')), softTag(c)), h('button.iconbtn', { type: 'button', 'aria-label': c.name + ' austauschen', title: 'Austauschen', onclick: () => { A.weg.add(c.id); A.fest = A.fest.filter(y => y.c.id !== c.id); draw(); } }, icon('x'))); })),
      h('div.row', {}, btn('Kunden dazunehmen', 'plus', async () => { const c = await dialog('Wen dazunehmen?', close => customerPicker(close, { focus: true })); if (!c) return; if (cur.some(x => x.c.id === c.id)) return toast('Dieser Kunde steht schon auf der Liste.'); A.weg.delete(c.id); const v = rev(c); A.fest.push({ c, soft: softSeat(c), n: Object.values(v.n).reduce((a, b) => a + b, 0), last: '' }); draw(); }, 'quiet'), A.weg.size ? btn('Ausgetauschte zurückholen', 'back', () => { A.weg.clear(); draw(); }, 'quiet') : null)),
      h('div.savebar', {}, btn('Als Excel exportieren', 'share', exportieren, 'primary big')));
  };
  async function exportieren() {
    const l = cur; if (!await shareFile(writeXlsx([callSheet(l, 'Anrufliste ' + name())]), `Anrufliste ${safeName(name())} ${stamp()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) return;
    await putAll(l.map(x => ['customers', { id: x.c.id, callAt: today() }])); A.weg.clear(); A.fest = []; erg.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Liste ist fertig'), h('p', {}, `${plural(l.length, 'Kunde steht', 'Kunden stehen')} darauf. In den nächsten ${PAUSE} Monaten schlägt die App diese Kunden nicht noch einmal vor.`), h('div.row', {}, btn('Nächste Liste', 'people', draw, 'primary'), btn('Sperre wieder aufheben', 'back', async () => { await putAll(l.filter(x => S.customers.has(x.c.id)).map(x => ['customers', { id: x.c.id, callAt: '' }])); toast('Die Kunden können wieder vorgeschlagen werden'); draw(); }, 'quiet')))); scrollTo(0, 0);
  }
  const set = k => v => { A[k] = v; if (k === 'terr') { A.weg.clear(); A.fest = []; } draw(); }, regler = h('input', { type: 'range', min: 0, max: 100, step: 10, value: A.soft, 'aria-label': 'Anteil Soft-Seat-Kunden in Prozent', oninput: e => { A.soft = +e.target.value; draw(); } }); draw();
  return h('div.stack', {}, top('Anrufliste für den Innendienst', '/mehr'), h('section.panel.stack', {}, h('div.field', {}, h('span.lab', {}, 'Gebiet'), choice('Gebiet', [...ts.map(x => [x.id, x.name, x.color]), ['none', 'Ohne Gebiet']], A.terr, set('terr'), { cls: 'scroll' })), h('div.field', {}, h('span.lab', {}, 'Wie viele Kunden?'), choice('Wie viele Kunden?', ['20', '25', '30', '40', '50'].map(x => [x, x]), A.n, set('n'))), h('div.field', {}, h('span.lab', {}, 'Kein Besuch, Telefonat, Angebot oder Auftrag seit mindestens'), choice('Ohne Kontakt seit', [['6', '6 Monaten'], ['12', '12 Monaten'], ['18', '18 Monaten'], ['24', '24 Monaten']], A.mon, set('mon'))), h('div.field', {}, h('span.lab', {}, 'Mischung'), anteil, regler)),
    erg, h('small.muted', {}, `Nicht vorgeschlagen werden Kunden ohne Telefon und E-Mail, inaktive, schon eingeplante und solche, die in den letzten ${PAUSE} Monaten auf einer Liste standen. Die Excel-Datei ist nicht verschlüsselt.`));
}
