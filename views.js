import { h, icon, today, fmt, fmtLong, kw, norm, cmp, addDays, addMonths, weekday, plural, debounce, uid } from './util.js';
import { S, put, putAll, purge, purgeCustomer, local, info, matches, contactsOf, visitsOf, followupsOf, filesOf, filesOfVisit, sheetsOf, setting, VISIT_MODES, KINDS, territorySuggester, dupIndex, presort } from './db.js';
import { btn, act, field, input, select, choice, toggle, empty, territories, COLORS, progressive, pick, storeFiles, fileTile, confirm, dialog, toast } from './ui.js';
import { go, render, onLeave } from './main.js';
import { metaLine, itemsText } from './reports.js';
import { customerZip, backupBanner } from './admin.js';
import { docsOf, docRow, importCatalog, dec, unit, money, TYPES } from './orders.js';
import { todayPanel, customerDates } from './tours.js';
import { suggestPanel, wunschPanel } from './planen.js';
import { merkPanels } from './merken.js';
import { mergeWith, undoPanel } from './merge.js';
import { visitTag, openPanel, isClosed } from './besuch.js';
import { historyPanel } from './historie.js';
import { sheetBtn, sheetPicker, detach } from './blatt.js';
import { softTag, softSeat, sumOf, countOf, yearChoice, yearText } from './umsatz.js';
import { listOf } from './importer.js';
import { savePanel, offerDay } from './sichern.js';
import { syncBanner } from './sync.js';
import { geoOf, geocodeLater } from './geo.js';

export const back = (to, label = 'Zurück') => h('a.iconbtn', { href: '#' + to, 'aria-label': label }, icon('back'));
export const top = (title, backTo, ...x) => h('div.top', {}, backTo && back(backTo), h('h1', {}, title), x);
export const F = { q: '', terr: '', klass: '', mode: '', status: '', sort: 'name', years: [lastYear0()], min: '', art: '', visit: '', act: '', ad: '' }; let loaded;
function lastYear0() { return String(new Date().getFullYear() - 1); }
export const loadF = async () => { if (!loaded) { loaded = 1; F.terr = await local.get('terr') || ''; } if (F.terr && F.terr !== 'none' && !S.territories.has(F.terr)) F.terr = ''; };
export const inTerr = c => !F.terr || (F.terr === 'none' ? !c.territoryId : c.territoryId === F.terr);
export const terrChips = redraw => { const t = territories(); return t.length ? choice('Gebiet', [['', 'Alle Gebiete'], ...t.map(x => [x.id, x.name, x.color]), ['none', 'Ohne Gebiet']], F.terr, v => { F.terr = v; local.set('terr', v); redraw(); }, { cls: 'scroll' }) : null; };
export const stateText = c => { const i = info(c); return { overdue: ['overdue', `fällig seit ${fmt(i.due)}`], soon: ['soon', `fällig ${fmt(i.due)}`], ok: ['', `${i.what} ${fmt(i.last)}`], none: ['', `${i.what} ${fmt(i.last)}`], never: ['', 'kein Besuch erfasst'], inactive: ['', 'inaktiv'] }[i.status]; };
export const mapsLink = c => { const q = encodeURIComponent([c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')); return /iPad|iPhone|Mac/.test(navigator.userAgent) ? 'https://maps.apple.com/?daddr=' + q : 'https://www.google.com/maps/dir/?api=1&destination=' + q; };
export const tel = s => 'tel:' + String(s).replace(/[^\d+]/g, '').replace(/^49(?=\d{6,})/, '+49');

/* ---------- Heute ---------- */
export async function home() {
  await loadF(); const t = today(), box = h('div.stack');
  const vs = [...S.visits.values()].filter(v => v.date === t).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const drafts = (await local.drafts()).filter(d => S.customers.has(d.cid)), banner = [await syncBanner(), await backupBanner()], offen = await openPanel(), sichern = await savePanel(); setTimeout(() => offerDay().catch(e => console.warn(e)), 500);
  const lists = h('div.cols');
  const draw = () => {
    const end = addDays(t, 7), fu = [...S.followups.values()].filter(f => !f.done && f.date <= end && S.customers.has(f.customerId) && inTerr(S.customers.get(f.customerId))).sort((a, b) => a.date.localeCompare(b.date));
    const over = [...S.customers.values()].filter(c => inTerr(c) && info(c).status === 'overdue').length;
    lists.replaceChildren(
      h('section.panel', {}, h('h2', {}, 'Wiedervorlagen bis ' + fmt(end)), fu.length ? h('div', {}, fu.map(f => followRow(f, true))) : h('p.muted', {}, 'Keine offenen Wiedervorlagen.')),
      h('section.panel.stack', {}, h('h2', {}, vs.length ? `Besuche heute, ${vs.filter(isClosed).length} von ${vs.length} abgeschlossen` : 'Besuche heute'), vs.length ? h('div.list', {}, vs.map(v => { const c = S.customers.get(v.customerId); return h('a.line', { href: '#/besuch/' + v.id, style: { '--c': S.territories.get(c?.territoryId)?.color || 'transparent' } }, h('span', {}, h('b', {}, c?.name || ''), h('small.muted', {}, [v.time, c?.city].filter(Boolean).join(' '))), h('span.state', {}, visitTag(v), h('small', {}, metaLine(v).split(':')[0]))); })) : h('p.muted', {}, 'Noch kein Besuch erfasst.'),
        over ? btn(plural(over, 'Kunde ist überfällig', 'Kunden sind überfällig'), 'bell', () => { Object.assign(F, LEER(), { terr: F.terr, status: 'overdue', sort: 'due' }); go('/kunden'); }, 'wide') : null));
  };
  draw();
  return h('div.stack', {}, h('div.top', {}, h('div', { style: { flex: 1 } }, h('h1', {}, fmtLong(t)), h('p.muted', {}, 'Kalenderwoche ' + kw(t)))), banner, offen,
    drafts.map(d => h('div.banner', {}, h('span', {}, h('b', {}, `Angefangen: ${d.doc ? TYPES[d.type] : 'Bericht'}, ${S.customers.get(d.cid).name}`), h('small', {}, 'Deine Eingaben sind noch da.')), btn('Weiterschreiben', 'edit', () => go(d.doc ? (d.vid ? '/beleg/' + d.vid : `/beleg/neu/${d.type}/${d.cid}`) : d.vid ? '/besuch/' + d.vid : '/besuch/neu/' + d.cid)))),
    h('div.grid2', {}, btn('Besuch erfassen', 'plus', () => go('/besuch'), 'primary big'), btn(`Tagesbericht (${plural(vs.length, 'Eintrag', 'Einträge')})`, 'report', () => go('/bericht/tag/' + t), 'big')), sichern,
    S.customers.size ? null : h('div.panel.stack', {}, h('h2', {}, 'So geht es los'), h('p', {}, 'Lege deine Kunden einzeln an oder lies deine Excel-Liste ein. Zum Ausprobieren gibt es unter "Mehr" erfundene Testkunden.'), h('div.row', {}, h('div.row', { style: { 'justify-content': 'center' } }, btn('Alte Aufträge einlesen', 'file', () => go('/altbelege'), 'primary'), btn('Excel-Liste einlesen', 'file', () => go('/import'))), btn('Kunden anlegen', 'plus', () => go('/kunde/neu')))),
    S.customers.size ? todayPanel(() => render(true)) : null, S.customers.size ? wunschPanel() : null, S.customers.size ? suggestPanel() : null, terrChips(draw), lists);
}
export function followRow(f, name) {
  const c = S.customers.get(f.customerId), late = f.date < today();
  return h('div.item', {}, h('button.iconbtn', { type: 'button', 'aria-label': f.done ? 'Wieder öffnen' : 'Als erledigt markieren', title: 'Erledigt', onclick: act(async () => { await put('followups', { ...f, done: !f.done, doneAt: f.done ? '' : today() }); render(true); if (!f.done) toast('Wiedervorlage erledigt', 'Rückgängig', async () => { await put('followups', { id: f.id, done: false, doneAt: '' }); render(true); }); }) }, icon('check')),
    h('span', {}, name && h('a', { href: '#/kunde/' + c.id }, h('b', {}, c.name)), h('small', { class: late && !f.done ? 'overdue' : 'muted' }, weekday(f.date) + ', ' + fmt(f.date)), f.text && h('div.pre', {}, f.text)),
    h('button.iconbtn', { type: 'button', 'aria-label': 'Wiedervorlage bearbeiten', onclick: act(async () => { if (await followDialog(f.customerId, f)) render(true); }) }, icon('edit')));
}
export async function followDialog(customerId, f) {
  const o = { date: addDays(today(), 7), text: '', ...f }, d = input(o, 'date', { type: 'date' });
  const r = await dialog(f ? 'Wiedervorlage ändern' : 'Neue Wiedervorlage', h('div.stack', {}, field('Datum', d), h('div.choice', {}, [['1 Woche', 7], ['2 Wochen', 14], ['1 Monat', 30], ['3 Monate', 91]].map(([t, n]) => h('button', { type: 'button', onclick: () => { d.value = o.date = addDays(today(), n); } }, t))), field('Worum geht es?', input(o, 'text', { rows: 3 }))), [f ? ['Löschen', 'del', 'quiet danger'] : ['Abbrechen', false], ['Speichern', 'ok', 'primary']]);
  if (r === 'del') { await purge([['followups', f.id]]); return true; }
  if (r === 'ok') { if (!o.date) { toast('Bitte ein Datum wählen.'); return; } await put('followups', { done: false, ...o, customerId }); return true; }
}

/* ---------- Kundenliste ---------- */
const LEER = () => ({ q: '', terr: '', klass: '', mode: '', status: '', min: '', art: '', visit: '', act: '', ad: '', years: [lastYear0()] });
/** "6", "12", "24": länger her als so viele Monate oder gar nicht; "nie": nichts eingetragen; "neu": in den letzten 3 Monaten. */
const alter = (d, v) => !v || (v === 'nie' ? !d : v === 'neu' ? d >= addMonths(today(), -3) : d <= addMonths(today(), -v));
const SORT = {
  name: ['Name', (a, b) => cmp(a.name, b.name)], city: ['Ort', (a, b) => cmp(a.city || 'zz', b.city || 'zz')], zip: ['PLZ', (a, b) => cmp(a.zip || 'z', b.zip || 'z')],
  rev: ['Umsatz, höchster zuerst', (a, b) => sumOf(b, F.years) - sumOf(a, F.years)], revlow: ['Umsatz, niedrigster zuerst', (a, b) => sumOf(a, F.years) - sumOf(b, F.years)], count: ['Meiste Aufträge', (a, b) => countOf(b, F.years) - countOf(a, F.years)],
  due: ['Fälligkeit', (a, b) => (info(a).due || '9').localeCompare(info(b).due || '9')], last: ['Zuletzt besucht', (a, b) => info(b).visit.localeCompare(info(a).visit)], lange: ['Am längsten nicht besucht', (a, b) => (info(a).visit || '9').localeCompare(info(b).visit || '9')],
  act: ['Letzter Vorgang, neuester zuerst', (a, b) => info(b).act.localeCompare(info(a).act)], actold: ['Letzter Vorgang, ältester zuerst', (a, b) => (info(a).act || '9').localeCompare(info(b).act || '9')]
};
let filterAuf = false;
export async function customers() {
  await loadF(); const list = h('div.list'), count = h('p.muted', { role: 'status' }), nF = h('b'), jahre = h('div.field');
  const usesRev = () => ['rev', 'revlow', 'count'].includes(F.sort) || F.min;
  const draw = () => {
    const w = norm(F.q).split(' ').filter(Boolean), U = usesRev(), min = F.min === '0' ? 0 : +F.min;
    let r = [...S.customers.values()].filter(c => inTerr(c) && (!F.klass || (F.klass === '-' ? !c.klass : c.klass === F.klass)) && (!F.mode || c.visitMode === F.mode) && (F.status === 'terr' ? c.terrAuto : F.status ? info(c).status === F.status : !c.inactive || w.length) && matches(c, w)
      && (!F.ad || norm(c.formerAD) === F.ad) && (!F.art || (F.art === 'soft') === softSeat(c)) && alter(info(c).visit, F.visit) && alter(info(c).act, F.act) && (!F.min || (F.min === '0' ? sumOf(c, F.years) <= 0 : sumOf(c, F.years) > min)));
    r.sort((a, b) => SORT[F.sort][1](a, b) || cmp(a.name, b.name)); jahre.hidden = !U;
    count.textContent = plural(r.length, 'Kunde', 'Kunden') + (U && r.length ? `, zusammen ${money(r.reduce((a, c) => a + sumOf(c, F.years), 0))} € Umsatz (${yearText(F.years)})` : '');
    const n = ['klass', 'mode', 'status', 'min', 'art', 'visit', 'act', 'ad'].filter(k => F[k]).length; nF.textContent = n ? `Filter (${n} aktiv)` : 'Filter'; weg.hidden = !n;
    if (!r.length) list.replaceChildren(empty(S.customers.size ? 'Kein Kunde passt zu dieser Auswahl.' : 'Noch keine Kunden angelegt.', S.customers.size ? btn('Auswahl zurücksetzen', 'x', () => { Object.assign(F, LEER()); local.set('terr', ''); render(); }) : btn('Excel-Liste einlesen', 'file', () => go('/import'))));
    else progressive(list, r, c => {
      const i = info(c), [k, t] = ['last', 'lange'].includes(F.sort) || F.visit ? ['', i.visit ? 'Besuch ' + fmt(i.visit) : 'kein Besuch erfasst'] : ['act', 'actold'].includes(F.sort) || F.act ? ['', i.act ? 'Vorgang ' + fmt(i.act) : 'kein Vorgang'] : stateText(c);
      return h('a.line', { href: '#/kunde/' + c.id, style: { '--c': S.territories.get(c.territoryId)?.color || 'transparent' } }, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [[c.zip, c.city].filter(Boolean).join(' '), contactsOf(c.id)[0]?.name].filter(Boolean).join(', '), c.terrAuto && S.territories.has(c.territoryId) ? ` ${S.territories.get(c.territoryId).name} (prüfen)` : ''), softTag(c)), h('span.state', { class: U ? '' : k }, U ? [h('b', {}, money(sumOf(c, F.years)) + ' €'), h('small', {}, plural(countOf(c, F.years), 'Auftrag', 'Aufträge'))] : t), c.klass ? h('span.klass', { title: 'Kundenklasse' }, c.klass) : null);
    });
  };
  const set = k => v => { F[k] = v; draw(); }, noT = [...S.customers.values()].filter(c => !c.territoryId).length, ads = new Map(); for (const c of S.customers.values()) if (c.formerAD) ads.set(norm(c.formerAD), c.formerAD);
  if (F.ad && !ads.has(F.ad)) F.ad = ''; const weg = h('div', {}, btn('Alle Filter zurücksetzen', 'x', () => { Object.assign(F, LEER(), { q: F.q, terr: F.terr, years: F.years }); render(true); }, 'quiet'));
  jahre.append(h('span.lab', {}, 'Umsatz aus welchen Jahren? Auch mehrere'), yearChoice(() => F.years, set('years'))); draw();
  const Z = [['', 'Egal'], ['neu', 'In den letzten 3 Monaten'], ['6', 'Länger als 6 Monate her'], ['12', 'Länger als 12 Monate her'], ['24', 'Länger als 2 Jahre her'], ['nie', 'Nichts eingetragen']];
  return h('div.stack', {}, top('Kunden', null, btn('Top-Kunden', 'report', () => go('/top')), btn('Neuer Kunde', 'plus', () => go('/kunde/neu'), 'primary')),
    h('div.search', {}, icon('search'), h('input', { type: 'search', value: F.q, placeholder: 'Firma, Ort, PLZ, Ansprechpartner', 'aria-label': 'Kunden suchen', autocomplete: 'off', oninput: debounce(e => { F.q = e.target.value; draw(); }, 130) })), terrChips(draw),
    field('Sortieren nach', select(Object.entries(SORT).map(([k, v]) => [k, v[0]]), F.sort, set('sort'), 'Sortierung')), jahre,
    h('details.panel', { open: filterAuf, ontoggle: e => { filterAuf = e.target.open; } }, h('summary', {}, nF), h('div.stack', { style: { 'margin-top': '12px' } }, h('div.grid2', {},
      field('Umsatz', select([['', 'Egal'], ['100', 'Über 100 €'], ['500', 'Über 500 €'], ['1000', 'Über 1.000 €'], ['2500', 'Über 2.500 €'], ['5000', 'Über 5.000 €'], ['10000', 'Über 10.000 €'], ['0', 'Kein Umsatz']], F.min, set('min'), 'Umsatz')),
      field('Produkte', select([['', 'Egal'], ['soft', 'Überwiegend Soft-Seat'], ['andere', 'Nicht überwiegend Soft-Seat']], F.art, set('art'), 'Produkte')), field('Letzter Besuch', select(Z, F.visit, set('visit'), 'Letzter Besuch')), field('Letzter Vorgang', select(Z, F.act, set('act'), 'Letzter Vorgang')),
      field('Status', select([['', 'Jeder Status'], ['overdue', 'Überfällig'], ['soon', 'Bald fällig'], ['ok', 'Im Plan'], ['never', 'Kein Besuch erfasst'], ['inactive', 'Inaktiv'], ['terr', 'Gebiet prüfen']], F.status, set('status'), 'Status')), field('Kundenklasse', select([['', 'Alle Klassen'], ['A', 'Klasse A'], ['B', 'Klasse B'], ['C', 'Klasse C'], ['-', 'Ohne Klasse']], F.klass, set('klass'), 'Kundenklasse')),
      field('Besuchsart', select([['', 'Alle Besuchsarten'], ...Object.entries(VISIT_MODES)], F.mode, set('mode'), 'Besuchsart')), ads.size ? field('Ehemaliger AD', select([['', 'Alle'], ...[...ads].sort((a, b) => cmp(a[1], b[1]))], F.ad, set('ad'), 'Ehemaliger AD')) : null), weg)),
    noT && S.territories.size && F.terr === 'none' ? btn(`${plural(noT, 'Kunde', 'Kunden')} nach PLZ vorsortieren`, 'nav', sortNow, 'primary') : null, count, list);
}

/* ---------- Kundenkartei ---------- */
let histFilter = '';
export async function customer(id) {
  const c = S.customers.get(id); if (!c) return h('div.panel.stack', {}, h('h1', {}, 'Diesen Kunden gibt es nicht mehr'), btn('Zu den Kunden', 'people', () => go('/kunden')));
  const i = info(c), t = S.territories.get(c.territoryId), [sk, st] = stateText(c), adr = [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean), redraw = () => render(true);
  const fact = (k, v) => v && h('div', {}, h('dt', {}, k), h('dd', {}, v)), link = (href, ic, tx) => h('a.btn', { href, target: href.startsWith('http') ? '_blank' : null, rel: 'noopener' }, icon(ic), tx);
  const ks = contactsOf(id), fu = followupsOf(id), open = fu.filter(f => !f.done);
  const phone = c.phone || ks.find(k => k.phone || k.mobile)?.phone || ks.find(k => k.mobile)?.mobile;
  const addFiles = async (accept, kind) => {
    const l = await pick(accept); if (!l.length) return; const o = { customerId: id, kind, date: today(), orderNo: '' };
    if (kind !== 'foto') { const ok = await dialog(plural(l.length, 'Datei', 'Dateien') + ' ablegen', h('div.stack', {}, h('div.field', {}, h('span.lab', {}, 'Was ist das?'), choice('Art', ['datei', 'mail', 'angebot', 'auftrag', 'foto'].map(k => [k, KINDS[k]]), o.kind, v => { o.kind = v; })), field('Datum', input(o, 'date', { type: 'date' })), field('Angebots- oder Auftragsnummer', input(o, 'orderNo', { inputmode: 'numeric' }))), [['Abbrechen', false], ['Ablegen', true, 'primary']]); if (!ok) return; }
    const r = await storeFiles(l, { ...o, date: o.date || today() }); if (r.length) toast(plural(r.length, 'Datei abgelegt', 'Dateien abgelegt')); redraw();
  };
  const hist = h('div'), drawH = () => {
    const ev = [...(histFilter && histFilter !== 'besuch' ? [] : visitsOf(id).map(v => ({ d: v.date + (v.time || ''), v }))), ...filesOf(id).filter(f => histFilter ? f.kind === histFilter : !f.visitId).map(f => ({ d: f.date, f }))].sort((a, b) => b.d.localeCompare(a.d));
    if (!ev.length) return hist.replaceChildren(h('p.muted', { style: { padding: '14px 0' } }, 'Hier gibt es noch keine Einträge.'));
    progressive(hist, ev, e => e.v ? visitEntry(e.v, redraw) : h('div.eintrag', {}, h('header', {}, h('b', {}, fmt(e.f.date)), h('span', {}, KINDS[e.f.kind], e.f.orderNo ? ' ' + e.f.orderNo : '')), h('div.files', {}, fileTile(e.f, redraw))), 25);
  }; drawH();
  return h('div.stack', {}, h('div.top', { style: { 'margin-bottom': 0 } }, back('/kunden', 'Zu den Kunden'), h('span', { style: { flex: 1 } }), btn('Bearbeiten', 'edit', () => go(`/kunde/${id}/bearbeiten`))),
    h('article.kartei', { style: { '--c': t?.color || '#6b7488' } }, h('div.reiter', {}, t ? t.name + (c.terrAuto ? ' (prüfen)' : '') : 'Ohne Gebiet'),
      h('div.kopf', {}, h('div', {}, h('h1', {}, c.name), softTag(c), c.name2 && h('p', {}, c.name2), adr.map(a => h('p', {}, a))), c.klass && h('span.klass', { title: 'Kundenklasse ' + c.klass }, c.klass)),
      h('dl.facts', {}, fact('Status', i.status === 'none' ? '' : h('span', { class: sk }, i.status === 'ok' ? 'im Plan, nächster Besuch bis ' + fmt(i.due) : st)), fact('Letzter Besuch', fmt(i.visit)), fact('Letzter Vorgang', fmt(i.act)), fact('Besuchsrhythmus', i.weeks ? `alle ${i.weeks} Wochen` : ''), fact('Nächste Wiedervorlage', fmt(i.next)), fact('Kundennummer', c.number), fact('Telefon', c.phone), fact('Weitere Telefonnummern', c.phoneMore && listOf(c.phoneMore).map((n, k) => [k ? h('br') : '', h('a', { href: tel(n) }, n)])), fact('E-Mail', c.email), fact('Weitere E-Mail-Adressen', c.emailMore && listOf(c.emailMore).map((n, k) => [k ? h('br') : '', h('a', { href: 'mailto:' + encodeURIComponent(n).replace('%40', '@') }, n)])), fact('Ehemaliger AD', c.formerAD), fact('Besuchsart', VISIT_MODES[c.visitMode])),
      (c.shipStreet || c.shipCity) && h('p', {}, h('b', {}, 'Lieferadresse: '), [c.shipName, c.shipStreet, [c.shipZip, c.shipCity].filter(Boolean).join(' ')].filter(Boolean).join(', ')),
      c.terrAuto && t && h('div.hinweis', {}, h('p', {}, `Das Gebiet ${t.name} hat die App nach der PLZ gewählt.`), h('div.row', { style: { 'margin-top': '8px' } }, btn('Gebiet stimmt', 'check', async () => { await put('customers', { id, terrAuto: false }); redraw(); }), btn('Anderes Gebiet', 'edit', () => go(`/kunde/${id}/bearbeiten`), 'quiet'))),
      c.visitHint && h('p.hinweis', {}, c.visitHint),
      h('div.row', {}, btn('Besuch erfassen', 'plus', () => go('/besuch/neu/' + id), 'primary'), phone && link(tel(phone), 'phone', 'Anrufen'), adr.length > 0 && link(mapsLink(c), 'nav', 'Route'), geoOf(c) && btn('Karte', 'map', () => go('/karte/kunde/' + id)), c.email && link('mailto:' + encodeURIComponent(c.email).replace('%40', '@'), 'mail', 'E-Mail'))),
    await undoPanel(id), merkPanels(id).bottom, h('section.panel.stack', {}, h('h2', {}, 'Angebote und Aufträge'), h('div.grid2', {}, btn('Neuer Auftrag', 'plus', () => go('/beleg/neu/auftrag/' + id), 'primary'), btn('Neues Angebot', 'plus', () => go('/beleg/neu/angebot/' + id))), h('div', {}, btn('Nachbestellung eintragen', 'file', () => go('/nachbestellung/' + id), 'quiet')), h('div.list', {}, docsOf(id).map(d => docRow(d)))), historyPanel(c),
    h('div.cols', {}, customerDates(c, redraw), h('section.panel', {}, h('h2', {}, 'Ansprechpartner'), ks.length ? ks.map(k => h('div.item', {}, h('span', {}, h('b', {}, k.name), k.role && h('small.muted', {}, k.role), k.note && h('small.pre', {}, k.note), k.email && h('small', {}, h('a', { href: 'mailto:' + encodeURIComponent(k.email).replace('%40', '@') }, k.email))), [k.phone, k.mobile].filter(Boolean).map(n => link(tel(n), 'phone', n)))) : h('p.muted', {}, 'Noch niemand eingetragen.')),
      h('section.panel', {}, h('div.row.between', {}, h('h2', {}, 'Wiedervorlagen'), btn('Neu', 'plus', async () => { if (await followDialog(id)) redraw(); }, 'quiet')), open.length ? open.map(f => followRow(f)) : h('p.muted', {}, 'Keine offenen Wiedervorlagen.')),
      c.notes && h('section.panel', {}, h('h2', {}, 'Notizen'), h('p.pre', {}, c.notes))),
    h('section.panel', {}, h('div.row.between', {}, h('h2', {}, 'Verlauf'), h('div.row', {}, btn('Foto', 'camera', () => addFiles('image/*', 'foto')), btn('Datei', 'file', () => addFiles('', 'datei')))),
      choice('Verlauf filtern', [['', 'Alles'], ['besuch', 'Besuche und Berichte'], ['angebot', 'Angebote'], ['auftrag', 'Aufträge'], ['mail', 'Mails'], ['foto', 'Fotos'], ['datei', 'Dateien']], histFilter, v => { histFilter = v; drawH(); }, { cls: 'scroll' }), hist),
    h('section.panel', {}, h('h2', {}, 'Verwalten und Datenschutz'), h('p.muted', { style: { 'margin-bottom': '10px' } }, 'Auf Anfrage alle Daten dieses Kunden herausgeben oder endgültig löschen.'), h('div.row', {}, btn('Daten exportieren', 'share', () => customerZip(c)), btn('Mit anderem Kunden zusammenlegen', 'people', () => mergeWith(c)), btn('Endgültig löschen', 'trash', () => delCustomer(c), 'quiet danger'))));
}
function visitEntry(v, redraw) {
  const fs = filesOfVisit(v).filter(f => !f.pending), x = [v.contactName, v.orderNo && 'Auftrag ' + v.orderNo, v.isNew && 'Neukunde', v.demo && 'Demo'].filter(Boolean).join(', ');
  return h('div.eintrag', {}, h('header', {}, h('b', {}, fmt(v.date)), h('span', {}, metaLine(v)), visitTag(v), x && h('span.muted', {}, x), h('a.iconbtn', { href: '#/besuch/' + v.id, 'aria-label': 'Bericht bearbeiten' }, icon('edit'))),
    v.result === 'bestellung' && v.items?.length ? h('p', {}, itemsText(v)) : null, v.note && h('p.pre', {}, v.note), v.internalNote && h('p.pre.muted', {}, 'Intern: ' + v.internalNote), fs.length ? h('div.files', {}, fs.map(f => fileTile(f, redraw))) : null);
}
async function delCustomer(c) {
  const o = { t: '' }, ok = await dialog('Kunde endgültig löschen', h('div.stack', {}, h('p', {}, `${c.name} wird mit allen Ansprechpartnern, Besuchsberichten, Terminen, Belegen, Wiedervorlagen, Fotos und Dateien gelöscht. Das lässt sich nicht rückgängig machen.`), h('p', {}, 'Ältere Sicherungen, die du schon gespeichert hast, und verschickte PDFs enthalten die Daten weiterhin. Lösche sie bei einer DSGVO-Anfrage ebenfalls und erstelle danach eine neue Sicherung.'), field('Zum Bestätigen LÖSCHEN eintippen', input(o, 't', { autocapitalize: 'characters' }))), [['Abbrechen', false], ['Endgültig löschen', true, 'danger']]);
  if (!ok) return; if (o.t.trim().toUpperCase() !== 'LÖSCHEN') return toast('Nicht gelöscht: Das Wort LÖSCHEN fehlte.');
  await purgeCustomer(c.id); toast('Kunde endgültig gelöscht'); go('/kunden');
}

/* ---------- Kunde bearbeiten ---------- */
export async function editCustomer(id, then) {
  const old = id && S.customers.get(id); if (id && !old) return customer(id);
  const key = 'edit:' + (id || 'neu'), saved = await local.get(key);
  const blank = { name: '', name2: '', number: '', street: '', zip: '', city: '', phone: '', phoneMore: '', email: '', emailMore: '', territoryId: '', formerAD: '', klass: '', rhythmWeeks: '', visitMode: '', visitHint: '', notes: '', inactive: false, lastVisitImport: '', lastAct: '', shipName: '', shipStreet: '', shipZip: '', shipCity: '' };
  const o = saved?.o || { ...blank, ...old }, ks = saved?.ks || (id ? contactsOf(id).map(k => ({ ...k })) : [{ id: uid(), name: '' }]); let dirty = !!saved, done = false;
  const persist = async () => { if (dirty && !done) await local.set(key, { o, ks }); }, later = debounce(persist, 500), ch = () => { dirty = true; later(); hintT(); };
  const inp = (k, p = {}) => input(o, k, { ...p, change: ch });
  const kb = h('div.stack'), drawK = () => kb.replaceChildren(...ks.map((k, n) => h('div.panel.stack', {}, h('div.grid2', {}, [['name', 'Name'], ['role', 'Funktion'], ['phone', 'Telefon', 'tel'], ['mobile', 'Handy', 'tel'], ['email', 'E-Mail', 'email'], ['note', 'Notiz']].map(([f, l, ty]) => field(l, input(k, f, { type: ty || 'text', change: ch })))), h('div.row.end', { style: { 'margin-top': 0 } }, btn('Entfernen', 'trash', () => { ks.splice(n, 1); ch(); drawK(); }, 'quiet danger')))));
  drawK();
  const tb = h('div'), hint = h('div'), sug = territorySuggester();
  const drawT = () => tb.replaceChildren(choice('Gebiet', territories().map(t => [t.id, t.name, t.color]), o.territoryId, v => { o.territoryId = v; o.terrAuto = false; ch(); }, { optional: true }));
  function hintT() { const s = !o.territoryId && sug(o.zip); hint.replaceChildren(...(s ? [btn(`Vorschlag: ${S.territories.get(s.id)?.name}`, 'check', () => { o.territoryId = s.id; o.terrAuto = false; ch(); drawT(); }), h('small.muted', {}, s.why)] : [])); }
  drawT(); hintT(); onLeave(persist);
  const save = async () => {
    if (!o.name.trim()) return toast('Bitte einen Firmennamen eintragen.');
    for (const k of Object.keys(blank)) if (typeof o[k] === 'string') o[k] = o[k].trim();
    o.rhythmWeeks = Math.max(0, parseInt(o.rhythmWeeks) || 0) || '';
    const d = dupIndex().find(o, id);
    if (d && (!id || o.name !== old.name || o.zip !== old.zip || o.number !== old.number) && !await confirm('Gibt es diesen Kunden schon?', `${d.c.name}, ${[d.c.zip, d.c.city].filter(Boolean).join(' ')} (${d.why})`, 'Trotzdem speichern')) return;
    const cid = id || uid(), keep = ks.filter(k => k.name?.trim() || k.phone || k.mobile || k.email).map((k, n) => ({ ...k, name: k.name?.trim() || 'Ohne Namen', order: n, customerId: cid }));
    const list = [['customers', { ...o, id: cid }], ...keep.map(k => ['contacts', k])], weg = id ? contactsOf(id).filter(k => !keep.some(x => x.id === k.id)).map(k => ['contacts', k.id]) : [];
    done = true; later.cancel(); await putAll(list); await purge(weg); await local.del(key); toast('Kunde gespeichert'); geocodeLater(cid);
    if (then === 'besuch') location.replace('#/besuch/neu/' + cid); else location.replace('#/kunde/' + cid);
  };
  const cancel = async () => { done = true; later.cancel(); await local.del(key); go(id ? '/kunde/' + id : '/kunden'); };
  return h('div.stack', {}, top(id ? 'Kunde bearbeiten' : 'Neuer Kunde', id ? '/kunde/' + id : '/kunden'), saved && h('div.banner', {}, h('span', {}, 'Deine noch nicht gespeicherten Eingaben wurden wiederhergestellt.'), btn('Verwerfen', 'x', async () => { done = true; later.cancel(); await local.del(key); render(); })),
    h('section.panel.stack', {}, h('div.grid2', {}, field('Firma', inp('name')), field('Zusatz', inp('name2')), field('Kundennummer', inp('number')), field('Straße und Hausnummer', inp('street')), field('PLZ', inp('zip', { inputmode: 'numeric', maxlength: 10 })), field('Ort', inp('city')), field('Telefon', inp('phone', { type: 'tel' })), field('E-Mail', inp('email', { type: 'email' })), field('Weitere Telefonnummern', inp('phoneMore'), 'Mehrere mit Komma trennen.'), field('Weitere E-Mail-Adressen', inp('emailMore'), 'Mehrere mit Komma trennen.'), field('Ehemaliger AD', inp('formerAD')))),
    h('details.panel', { open: !!(o.shipStreet || o.shipCity) }, h('summary', {}, h('b', {}, 'Abweichende Lieferadresse')), h('p.muted', { style: { margin: '10px 0' } }, 'Nur ausfüllen, wenn an eine andere Anschrift als oben geliefert wird.'), h('div.grid2', {}, field('Firma (Lieferung)', inp('shipName')), field('Straße (Lieferung)', inp('shipStreet')), field('PLZ (Lieferung)', inp('shipZip', { inputmode: 'numeric' })), field('Ort (Lieferung)', inp('shipCity')))),
    h('section.panel.stack', {}, h('h2', {}, 'Gebiet'), territories().length ? tb : h('p.muted', {}, 'Noch keine Gebiete angelegt.'), hint, h('div.row', {}, btn('Neues Gebiet', 'plus', async () => { const t = await terrDialog(); if (t) { o.territoryId = t.id; o.terrAuto = false; ch(); await persist(); render(true); } }, 'quiet'))),
    h('section.panel.stack', {}, h('h2', {}, 'Klasse und Besuch'), choice('Kundenklasse', ['A', 'B', 'C'].map(k => [k, `${k}, alle ${setting('rhythm')[k]} Wochen`]), o.klass, v => { o.klass = v; ch(); }, { optional: true }), h('div.grid2', {}, field('Eigener Rhythmus in Wochen', inp('rhythmWeeks', { inputmode: 'numeric' }), 'Leer lassen, um den Rhythmus der Klasse zu nutzen.'), field('Letzter Besuch vor der App', inp('lastVisitImport', { type: 'date' })), field('Letzter Vorgang laut Liste', inp('lastAct', { type: 'date' }), 'Neue Aufträge und Angebote aus der App zählen von selbst.')),
      choice('Besuchsart', Object.entries(VISIT_MODES), o.visitMode, v => { o.visitMode = v; ch(); }, { optional: true }), field('Hinweis zum Besuch', inp('visitHint', { rows: 2, placeholder: 'z. B. dienstags vormittags, Eingang Hof' }))),
    h('h2', {}, 'Ansprechpartner'), kb, btn('Weiterer Ansprechpartner', 'plus', () => { ks.push({ id: uid(), name: '' }); drawK(); }), h('section.panel.stack', {}, field('Notizen', inp('notes', { rows: 5 })), toggle('Inaktiver Kunde', o.inactive, v => { o.inactive = v; ch(); }, 'Bleibt in der Kartei, taucht aber nicht mehr als fällig auf.')),
    h('div.savebar', {}, btn('Abbrechen', '', cancel), btn('Speichern', 'check', save, 'primary big')));
}

/* ---------- Gebiete ---------- */
export async function terrDialog(t) {
  const used = territories().map(x => x.color), o = { name: '', zips: '', color: COLORS.find(c => !used.includes(c)) || COLORS[0], ...t }, n = t ? [...S.customers.values()].filter(c => c.territoryId === t.id).length : 0;
  const r = await dialog(t ? 'Gebiet bearbeiten' : 'Neues Gebiet', h('div.stack', {}, field('Name', input(o, 'name', { placeholder: 'z. B. Bodensee' })), h('div.field', {}, h('span.lab', {}, 'Farbe'), choice('Farbe', COLORS.map((c, i) => [c, h('span', {}, String(i + 1)), c]), o.color, v => { o.color = v; })), field('PLZ-Anfänge für Vorschläge', input(o, 'zips', { placeholder: 'z. B. 78, 88, 79' }), 'Freiwillig. Bestehende Zuordnungen ändern sich dadurch nie.')), [t ? ['Löschen', 'del', 'quiet danger'] : ['Abbrechen', false], ['Speichern', 'ok', 'primary']]);
  if (r === 'ok') { if (!o.name.trim()) { toast('Bitte einen Namen eintragen.'); return; } if (territories().some(x => x.id !== t?.id && norm(x.name) === norm(o.name))) { toast('Dieses Gebiet gibt es schon.'); return; } return put('territories', { ...o, name: o.name.trim() }); }
  if (r === 'del' && await confirm('Gebiet löschen?', n ? `${plural(n, 'Kunde bleibt', 'Kunden bleiben')} erhalten und ${n === 1 ? 'steht' : 'stehen'} danach ohne Gebiet da.` : t.name, 'Löschen', true)) { await putAll([...S.customers.values()].filter(c => c.territoryId === t.id).map(c => ['customers', { ...c, territoryId: '', ...(c.terrAuto ? { terrAuto: false } : {}) }])); await purge([['territories', t.id]]); return true; }
}
export async function territoriesView() {
  const cnt = {}; let none = 0; for (const c of S.customers.values()) c.territoryId ? cnt[c.territoryId] = (cnt[c.territoryId] || 0) + 1 : none++;
  const l = territories(), auto = [...S.customers.values()].filter(c => c.terrAuto && S.territories.has(c.territoryId)).length;
  return h('div.stack', {}, top('Gebiete', '/mehr', btn('Neues Gebiet', 'plus', async () => { if (await terrDialog()) render(true); }, 'primary')),
    l.length ? h('div.list', {}, l.map(t => h('button.line', { type: 'button', style: { '--c': t.color }, onclick: act(async () => { if (await terrDialog(t)) render(true); }) }, h('span', {}, h('b', {}, t.name), t.zips && h('small.muted', {}, 'PLZ ' + t.zips)), h('span.state', {}, plural(cnt[t.id] || 0, 'Kunde', 'Kunden'))))) : h('div.panel', {}, empty('Lege Gebiete wie Bodensee oder Ruhrgebiet an. Beim Einlesen deiner Excel-Liste entstehen sie auch von selbst.')),
    none && l.length ? btn(`${plural(none, 'Kunde', 'Kunden')} ohne Gebiet nach PLZ vorsortieren`, 'nav', sortNow, 'primary') : null, auto ? btn(`${plural(auto, 'Gebiet', 'Gebiete')} prüfen`, 'check', () => go('/gebiete/pruefen')) : null, none && l.length ? btn('Einzeln von Hand zuordnen', 'edit', () => go('/gebiete/vorschlaege'), 'quiet') : null);
}
async function sortNow() {
  const ids = await presort(), rest = [...S.customers.values()].filter(c => !S.territories.has(c.territoryId)).length; if (!ids.length) return toast('Dafür fehlen noch Kunden mit Gebiet in der Nähe oder eine gültige PLZ.');
  toast(`${plural(ids.length, 'Kunde', 'Kunden')} einsortiert${rest ? `, ${rest} nicht zuordenbar` : ''}`, 'Rückgängig', async () => { await putAll(ids.filter(id => S.customers.get(id)?.terrAuto).map(id => ['customers', { id, territoryId: '', terrAuto: false }])); render(true); }); render(true);
}
/** Von der App gewählte Gebiete durchsehen. Ändern oder bestätigen entfernt die Markierung. */
export async function checkTerr() {
  const all = [...S.customers.values()].filter(c => c.terrAuto && S.territories.has(c.territoryId)), ok = async (l, x = {}) => { await putAll(l.map(c => ['customers', { id: c.id, terrAuto: false, ...x }])); render(true); };
  return h('div.stack', {}, top('Gebiete prüfen', '/gebiete'), all.length ? h('p', {}, 'Diese Kunden hat die App nach PLZ einsortiert. Sie zählen schon ganz normal zum Gebiet. Du kannst sie in Ruhe bestätigen oder ändern.') : h('div.panel', {}, empty('Alles geprüft.')),
    territories().map(t => { const l = all.filter(c => c.territoryId === t.id).sort((a, b) => cmp(a.zip, b.zip)); if (!l.length) return null; const box = h('div.list');
      progressive(box, l, c => h('div.line', { style: { '--c': t.color } }, h('a', { href: '#/kunde/' + c.id, style: { flex: '1 1 0', color: 'inherit', 'min-width': 0 } }, h('b', {}, c.name), h('small.muted', { style: { display: 'block' } }, [c.zip, c.city].filter(Boolean).join(' '))), h('div', { style: { width: '150px', flex: 'none' } }, select([...territories().map(x => [x.id, x.name]), ['', 'Ohne Gebiet']], t.id, v => ok([c], { territoryId: v }), 'Gebiet für ' + c.name)), h('button.iconbtn', { type: 'button', 'aria-label': 'Gebiet stimmt: ' + c.name, title: 'Stimmt', onclick: act(() => ok([c])) }, icon('check'))), 40);
      return h('details.panel', { open: l.length < 9 }, h('summary', {}, h('b', {}, `${t.name} (${l.length})`), h('small.muted', { style: { display: 'block' } }, `PLZ ${l[0].zip} bis ${l.at(-1).zip}`)), h('div', { style: { margin: '12px 0' } }, btn(`Alle ${l.length} bestätigen`, 'check', async () => { if (await confirm('Alle bestätigen?', `${plural(l.length, 'Kunde bleibt', 'Kunden bleiben')} im Gebiet ${t.name}, ohne den Zusatz "(prüfen)".`, 'Bestätigen')) ok(l); })), box); }));
}
export async function suggestions() {
  const sg = territorySuggester(), rows = [...S.customers.values()].filter(c => !c.territoryId).sort((a, b) => cmp(a.zip || '', b.zip || '')).map(c => ({ c, s: sg(c.zip), v: '' })); for (const r of rows) r.v = r.s?.id || '';
  const list = h('div.list'); progressive(list, rows, r => h('div.line', {}, h('span', {}, h('b', {}, r.c.name), h('small.muted', {}, [r.c.zip, r.c.city].filter(Boolean).join(' '), r.s ? `, ${r.s.why}` : ', kein Vorschlag')), h('div', { style: { width: '190px', flex: 'none' } }, select([['', 'Ohne Gebiet'], ...territories().map(t => [t.id, t.name])], r.v, v => { r.v = v; }, 'Gebiet für ' + r.c.name))), 40);
  return h('div.stack', {}, top('Kunden ohne Gebiet', '/gebiete'), h('p', {}, 'Prüfe die Vorschläge. Erst mit "Zuordnung übernehmen" werden sie gespeichert.'), rows.length ? list : h('div.panel', {}, empty('Alle Kunden haben ein Gebiet.')),
    rows.length ? h('div.savebar', {}, btn('Zuordnung übernehmen', 'check', async () => { const l = rows.filter(r => r.v); await putAll(l.map(r => ['customers', { ...r.c, territoryId: r.v, ...(r.c.terrAuto ? { terrAuto: false } : {}) }])); toast(plural(l.length, 'Kunde zugeordnet', 'Kunden zugeordnet')); go('/gebiete'); }, 'primary big')) : null);
}

/* ---------- Produkte ---------- */
let pq = '';
export async function products() {
  const list = h('div.list'), sheets = {}; for (const f of S.files.values()) for (const id of new Set([f.productId, ...(f.productIds || [])])) if (id) sheets[id] = (sheets[id] || 0) + 1;
  const draw = () => { const w = norm(pq).split(' ').filter(Boolean), r = [...S.products.values()].filter(p => { const s = norm([p.sku, p.name, p.group].join(' ')) + ' ' + String(p.sku).replace(/\D/g, ''); return w.every(x => s.includes(x)); }).sort((a, b) => cmp(a.group || '', b.group || '') || cmp(a.name, b.name)); if (r.length) progressive(list, r, p => h('a.line', { href: '#/produkt/' + p.id }, h('span', {}, h('b', {}, p.name), h('small.muted', {}, [p.sku, p.group].filter(Boolean).join(', '))), h('span.state', {}, [p.tiers?.length ? unit(Math.min(...p.tiers.map(t => t[1]))) + ' €' : '', sheets[p.id] ? plural(sheets[p.id], 'Datenblatt', 'Datenblätter') : ''].filter(Boolean).join(', ')))); else list.replaceChildren(empty(S.products.size ? 'Kein Produkt gefunden.' : 'Noch keine Produkte angelegt. Mit "Preisliste einlesen" holst du den Katalog 2027 in die App.')); }; draw();
  return h('div.stack', {}, top('Produkte', '/mehr', btn('Neues Produkt', 'plus', () => go('/produkt/neu'), 'primary')), h('div', {}, btn('Preisliste einlesen', 'file', async () => { if (await importCatalog()) render(true); })), h('div.search', {}, icon('search'), h('input', { type: 'search', value: pq, placeholder: 'Name oder Artikelnummer', 'aria-label': 'Produkte suchen', oninput: debounce(e => { pq = e.target.value; draw(); }, 130) })), list);
}
export async function product(id) {
  const p = id === 'neu' ? null : S.products.get(id); if (id !== 'neu' && !p) return products();
  const o = { sku: '', name: '', group: '', note: '', ...p, preise: (p?.tiers || []).map(([m, v]) => `${m}: ${unit(v)}`).join('\n') }, groups = [...new Set([...S.products.values()].map(x => x.group).filter(Boolean))].sort(cmp), fs = p ? sheetsOf(id) : [];
  const save = async () => { if (!o.name.trim()) { toast('Bitte einen Namen eintragen.'); return; } const s = o.sku.replace(/\s/g, ''); if (s && [...S.products.values()].some(x => x.id !== p?.id && x.sku.replace(/\s/g, '') === s)) { toast('Diese Artikelnummer gibt es schon.'); return; } const tiers = [];
    for (const line of o.preise.split('\n').map(x => x.trim()).filter(Boolean)) { const m = line.includes(':') ? line.split(':') : ['1', line], q = parseInt(m[0]), v = dec(m[1]); if (!q || v == null) { toast(`Preiszeile nicht lesbar: ${line}`); return; } tiers.push([q, v]); }
    const { preise, ...rest } = o, r = await put('products', { ...rest, tiers, check: tiers.length ? '' : o.check || '', name: o.name.trim(), sku: o.sku.trim(), group: o.group.trim() }); toast('Produkt gespeichert'); return r; };
  return h('div.stack', {}, top(p ? p.name : 'Neues Produkt', '/produkte'), h('section.panel.stack', {}, h('div.grid2', {}, field('Name', input(o, 'name')), field('Artikelnummer', input(o, 'sku', { placeholder: 'z. B. 990 - 001' })), field('Gruppe', h('div', {}, input(o, 'group', { list: 'groups', 'aria-label': 'Gruppe' }), h('datalist', { id: 'groups' }, groups.map(g => h('option', { value: g })))))), field('Beschreibung', input(o, 'note', { rows: 4 })), field('Preise in Euro', input(o, 'preise', { rows: 3, placeholder: '10: 47,90' }), 'Je Zeile "ab Menge: Preis". Bei nur einem Preis reicht die Zahl.'), p?.check ? h('p.hinweis', {}, 'Aus der Preisliste: ' + p.check) : null),
    h('section.panel', {}, h('div.row.between', {}, h('h2', {}, 'Datenblätter und Dateien'), p && sheetBtn(p.id), p && btn('Vorhandenes zuordnen', 'search', async () => { const f = await sheetPicker('Welches Datenblatt?'); if (f) { await put('files', { id: f.id, productIds: [...new Set([...(f.productIds || []), f.productId, p.id].filter(Boolean))], productId: '' }); render(true); } }, 'quiet'), btn('Hinzufügen', 'plus', async () => { const l = await pick(''); if (!l.length) return; const r = await save(); if (!r) return; await storeFiles(l, { productId: r.id, kind: 'datenblatt' }); if (p) render(true); else location.replace('#/produkt/' + r.id); })), fs.length ? h('div.files', {}, fs.map(f => fileTile(f, () => render(true)))) : h('p.muted', {}, 'Noch keine Datenblätter.')),
    h('div.savebar', {}, p && btn('Löschen', 'trash', async () => { if (await confirm('Produkt löschen?', 'In bestehenden Berichten bleibt der Produktname stehen.', 'Löschen', true)) { await detach(id); await purge([['products', id]]); go('/produkte'); } }, 'quiet danger'), btn('Speichern', 'check', async () => { if (await save()) go('/produkte'); }, 'primary big')));
}
