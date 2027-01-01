/* Tages-/Wochenbericht und PDF-Kartei */
import { ordersOf, itemText } from './historie.js';
import { docTitle, money } from './orders.js';
import { S, setting, RESULTS, VISIT_MODES, KINDS, contactsOf, visitsOf, followupsOf, filesOf, info } from './db.js';
import { fmt, kw, addDays, cmp } from './util.js';
import { Pdf, loadFonts, wrap } from './pdf.js';

export const itemsText = v => (v.items || []).map(i => `${i.qty} × ${i.name}`).join(', ');
export function reportVisits(from, to, terr) {
  return [...S.visits.values()].filter(v => v.date >= from && v.date <= to && (!terr || S.customers.get(v.customerId)?.territoryId === terr))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '') || a.createdAt - b.createdAt);
}
/** Graue Zeile unter der Notiz. Die Notiz selbst bleibt unverändert. */
export const metaLine = v => {
  const p = [v.kind === 'telefon' ? 'Telefonkontakt' : 'Besuch', RESULTS[v.result]].filter(Boolean).join(', ');
  return p + (v.result !== 'bestellung' && v.items?.length ? ': ' + itemsText(v) : '');
};
export async function reportPdf(visits, kind, from, to) {
  await loadFonts();
  const W = 841.89, H = 595.28, L = 28, R = W - 28, title = kind === 'woche' ? 'Wochenbericht' : 'Tagesbericht';
  const p = new Pdf(W, H, `${title} ${kind === 'woche' ? 'KW ' + kw(from) : fmt(from)}`);
  const cols = [['Datum', 52], ['Stadt', 82], ['Nk', 24], ['Kunde', 134], ['Demo', 34], ['Auftrags\nNr.', 44], ['Verkaufte\nProdukte', 96], ['Bemerkung', 0]];
  cols[7][1] = R - L - cols.reduce((a, c) => a + c[1], 0);
  const X = [L]; cols.forEach((c, i) => X.push(X[i] + c[1]));
  const sz = 8.5, lh = 10.6, ms = 7.2, bottom = H - 34;
  const cx = 92;
  p.text('Verkäufer: ' + setting('sellerName'), cx, 34, { f: 'b', size: 9, align: 'c', under: true });
  p.text('Verkäufercode: ' + String(setting('sellerCode')).replace(/^0+(?=\d)/, ''), cx, 47, { f: 'b', size: 9, align: 'c', under: true });
  p.text('Kalenderwoche: ' + kw(from), cx, 60, { f: 'b', size: 9, align: 'c', under: true });
  p.text(title, W / 2, 84, { f: 'b', size: 14, align: 'c', under: true });
  if (kind === 'woche') p.text(`${fmt(from)} bis ${fmt(to)}`, R, 84, { size: 9, align: 'r' });
  let y;
  const head = y0 => {
    y = y0; p.line(L, y, R, y, '#b9c0c4');
    cols.forEach(([t], i) => t.split('\n').forEach((s, k) => p.text(s, (X[i] + X[i + 1]) / 2, y + 12 + k * 10, { f: 'b', size: 8.5, align: 'c', color: '#333333' })));
    y += 28; p.line(L, y, R, y, '#8f999e', .8);
  };
  const grid = (a, b) => X.forEach(x => p.line(x, a, x, b, '#d5dadd', .4));
  let top = 92; head(top);
  const newPage = () => { grid(top, y); p.line(L, y, R, y, '#b9c0c4'); p.page(); top = 34; head(top); };
  visits.forEach((v, i) => {
    const c = S.customers.get(v.customerId) || {}, ct = setting('reportMeta');
    const w = k => cols[k][1] - 6;
    const cell = [[fmt(v.date)], wrap(c.city, w(1), sz), [v.isNew ? 'x' : ''], wrap([c.name, c.name2].filter(Boolean).join(' '), w(3), sz), [v.demo ? 'x' : ''], wrap(v.orderNo, w(5), sz),
      v.result === 'bestellung' ? (v.items || []).flatMap(t => wrap(`${t.qty} × ${t.name}`, w(6), sz)) : [], v.hideNote || !v.note ? [] : wrap(v.note, w(7), sz)].map(a => a.map(s => [s, sz, '#000000']));
    if (ct) {
      if (v.contactName) cell[3].push(...wrap(v.contactName, w(3), ms).map(s => [s, ms, '#5c666b']));
      cell[7].push(...wrap(metaLine(v), w(7), ms).map(s => [s, ms, '#5c666b']));
    }
    let left = Math.max(...cell.map(a => a.length)), start = 0;
    if (y + Math.min(left, 4) * lh + 9 > bottom) newPage();
    while (left > 0) { // sehr lange Notizen laufen auf der nächsten Seite weiter
      const fit = Math.max(1, Math.floor((bottom - y - 9) / lh)), k = Math.min(left, fit), rh = Math.max(k * lh + 9, 24);
      if (i % 2) p.rect(L, y, R - L, rh, '#f1f6f5');
      cell.forEach((a, ci) => a.slice(start, start + k).forEach(([s, size, color], li) => {
        const mid = ci === 2 || ci === 4 || ci === 5;
        p.text(s, mid ? (X[ci] + X[ci + 1]) / 2 : X[ci] + 3, y + 11 + li * lh, { size, color, align: mid ? 'c' : 'l' });
      }));
      y += rh; p.line(L, y, R, y, '#d5dadd', .4); start += k; left -= k;
      if (left > 0) newPage();
    }
  });
  grid(top, y); p.line(L, y, R, y, '#b9c0c4');
  p.pages.forEach((c, i) => { p.c = c; if (p.pages.length > 1) p.text(`Seite ${i + 1} von ${p.pages.length}`, R, H - 16, { size: 7.5, align: 'r', color: '#5c666b' }); });
  return p.bytes();
}

export async function cardPdf(c, { internal = false } = {}) {
  await loadFonts();
  const p = new Pdf(595.28, 841.89, 'Kundenkartei ' + c.name), L = 45, R = 550, W = R - L; let y = 50;
  const need = h => { if (y + h > 800) { p.page(); y = 50; } };
  const para = (t, o = {}, x = L, w = W) => { const s = o.size || 9.5; for (const l of wrap(t, w, s, o.f)) { need(s * 1.35); p.text(l, x, y, o); y += s * 1.35; } };
  const h2 = t => { need(44); y += 14; p.text(t, L, y, { f: 'b', size: 11.5, color: '#36457c' }); y += 5; p.line(L, y, R, y, '#9aa6c8', .8); y += 14; };
  const row = (k, v) => { if (!v) return; need(14); p.text(k, L, y, { size: 9.5, color: '#5c666b' }); para(String(v), {}, L + 120, W - 120); };
  para(c.name, { f: 'b', size: 17 }); if (c.name2) para(c.name2, { size: 11 }); y += 6;
  const i = info(c), t = S.territories.get(c.territoryId);
  row('Kundennummer', c.number); row('Anschrift', [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '));
  row('Lieferadresse', [c.shipName, c.shipStreet, [c.shipZip, c.shipCity].filter(Boolean).join(' ')].filter(Boolean).join(', ')); row('Telefon', [c.phone, c.phoneMore].filter(Boolean).join(', ')); row('E-Mail', [c.email, c.emailMore].filter(Boolean).join(', ')); row('Gebiet', t?.name); row('Kundenklasse', c.klass && `${c.klass}${i.weeks ? `, alle ${i.weeks} Wochen` : ''}`);
  row('Besuchsart', VISIT_MODES[c.visitMode]); row('Hinweis zum Besuch', c.visitHint); row('Letzter Besuch', fmt(i.visit)); row('Letzter Vorgang', fmt(i.act)); row('Ehemaliger AD', c.formerAD); if (c.inactive) row('Status', 'inaktiv');
  const ks = contactsOf(c.id); if (ks.length) { h2('Ansprechpartner'); for (const k of ks) { para([k.name, k.role].filter(Boolean).join(', '), { f: 'b' }); const d = [k.phone, k.mobile, k.email, k.note].filter(Boolean).join(', '); if (d) para(d); y += 3; } }
  if (c.notes) { h2('Notizen'); para(c.notes); }
  const ol = ordersOf(c); if (ol.length) { h2('Bestellhistorie'); for (const e of ol) { need(28); para([fmt(e.date), e.no && 'Rechnung ' + e.no, e.own && docTitle(e.doc), e.sum != null && money(e.sum) + ' €'].filter(Boolean).join('  '), { f: 'b' }); if (e.items.length) para(e.items.map(itemText).join('; ')); y += 3; } }
  const fu = followupsOf(c.id).filter(f => !f.done); if (fu.length) { h2('Offene Wiedervorlagen'); fu.forEach(f => para(`${fmt(f.date)}  ${f.text || ''}`)); }
  const vs = visitsOf(c.id); if (vs.length) {
    h2('Besuche und Berichte');
    for (const v of vs) {
      need(30); para(`${fmt(v.date)}${v.time ? ' ' + v.time : ''}  ${metaLine(v)}`, { f: 'b' });
      const m = [v.contactName, v.orderNo && 'Auftrag ' + v.orderNo, v.isNew && 'Neukunde', v.demo && 'Demo', v.result === 'bestellung' && itemsText(v)].filter(Boolean).join(', '); if (m) para(m, { color: '#5c666b' });
      if (v.note && (internal || !v.hideNote)) para(v.note); if (internal && v.internalNote) para('Intern: ' + v.internalNote, { color: '#5c666b' }); y += 6;
    }
  }
  const fs = filesOf(c.id); if (fs.length) { h2('Dateien und Fotos'); for (const f of fs.sort((a, b) => cmp(b.date, a.date))) para(`${fmt(f.date)}  ${KINDS[f.kind]}  ${f.orderNo ? f.orderNo + '  ' : ''}${f.name}`); }
  p.pages.forEach((pg, k) => { p.c = pg; p.text(`Kundenkartei ${c.name}`.slice(0, 80), L, 822, { size: 7.5, color: '#5c666b' }); p.text(`Seite ${k + 1} von ${p.pages.length}`, R, 822, { size: 7.5, align: 'r', color: '#5c666b' }); });
  return p.bytes();
}
export const reportName = (kind, from) => kind === 'woche' ? `Wochenbericht_KW${String(kw(from)).padStart(2, '0')}_${fmt(from)}-${fmt(addDays(from, 6))}.pdf` : `Tagesbericht_${fmt(from)}.pdf`;
