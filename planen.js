/* Tourvorschläge: Welche Gebiete waren lange nicht dran, und wie sieht eine sinnvolle Tour über mehrere Tage aus? Rechnet nur auf dem Gerät. */
import { h, icon, tick, today, fmt, fmtLong, kw, monday, addDays, addMonths, daysBetween, weekday, plural, cmp } from './util.js';
import { S, putAll, local, info, setting, territorySuggester } from './db.js';
import { btn, act, field, input, choice, select, toggle, dialog, customerPicker, progress, toast } from './ui.js';
import { go, render } from './main.js';
import { top, tel } from './views.js';
import { docsOf, TYPES } from './orders.js';
import { createMap } from './map.js';
import { geoOf, places, place, km } from './geo.js';
import { apptsOn, apptsOf, apptDialog, tourOf, stopsOf, schedule, fill, best, pack, planned, placeDialog, hm, phoneOf } from './tours.js';

const MONATE = 12;
const customersOf = () => [...S.customers.values()];
/** Letzte Aktivität je Kunde: Besuch vor Ort, Auftrag oder Angebot. Telefonate zählen nicht. Alle auf einmal, damit es auch mit 1500 Kunden schnell bleibt. */
function activities() {
  const t = today(), m = new Map(customersOf().map(c => [c.id, { date: c.lastVisitImport || '', what: c.lastVisitImport ? 'Besuch' : '' }])), take = (id, d, w) => { const a = m.get(id); if (a && d && d <= t && d >= a.date) { a.date = d; a.what = w; } };
  for (const v of S.visits.values()) if (v.kind === 'besuch' && v.result !== 'nicht') take(v.customerId, v.date, 'Besuch');
  for (const d of S.documents.values()) take(d.customerId, d.date, TYPES[d.type] || 'Beleg'); return m;
}
const ago = d => { const n = Math.floor(daysBetween(d, today()) / 30.44); return n < 1 ? 'diesen Monat' : n < 24 ? `vor ${plural(n, 'Monat', 'Monaten')}` : `vor ${Math.floor(n / 12)} Jahren`; };
const actText = a => a.date ? `${a.what} ${ago(a.date)} (${fmt(a.date)})` : 'kein Besuch oder Beleg erfasst';
const bigCity = l => { const n = {}; for (const c of l) if (c.city) n[c.city] = (n[c.city] || 0) + 1; return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };

/** Gebiete mit Auswertung: zuerst die eigenen, übrige Kunden nach PLZ, Nachbarn und Lage. */
export function regions() {
  const acts = activities(), border = addMonths(today(), -MONATE), busy = planned(''), all = customersOf().filter(c => !c.inactive), by = new Map([...S.territories.values()].map(t => [t.id, { id: t.id, name: t.name, color: t.color, list: [] }])), rest = [], sug = territorySuggester();
  for (const c of all) { const g = by.get(c.territoryId); if (g) g.list.push(c); else rest.push(c); }
  const known = [...by.values()].flatMap(g => g.list.filter(geoOf).map(c => ({ g, p: geoOf(c) }))), loose = []; let lost = 0;
  const add = []; for (const c of rest) {
    const p = geoOf(c), s = c.zip && sug(String(c.zip)); let g = s && by.get(s.id);
    if (!g && p) { const near = known.map(k => ({ g: k.g, d: Math.abs(k.p.lat - p.lat) < .4 && Math.abs(k.p.lon - p.lon) < .6 ? km(k.p, p) : 1e9 })).filter(x => x.d < 35).sort((a, b) => a.d - b.d).slice(0, 5), n = new Map(); for (const x of near) n.set(x.g, (n.get(x.g) || 0) + 1); g = [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; }
    if (g) add.push([g, c]); else if (p) loose.push({ c, p }); else lost++;
  }
  for (const [g, c] of add) g.list.push(c);
  // Übrige Kunden: immer dort beginnen, wo die meisten dicht beieinander liegen
  const near = loose.map(a => loose.filter(b => Math.abs(a.p.lat - b.p.lat) < .6 && Math.abs(a.p.lon - b.p.lon) < .9 && km(a.p, b.p) < 60)); const left = new Set(loose), out = [...by.values()];
  while (left.size) { let bi = -1, bn = 0; loose.forEach((x, i) => { if (left.has(x)) { let n = 0; for (const y of near[i]) if (left.has(y)) n++; if (n > bn) { bn = n; bi = i; } } }); const l = near[bi].filter(y => left.has(y)); l.forEach(y => left.delete(y)); out.push({ id: 'lage-' + loose[bi].c.id, name: `Raum ${bigCity(l.map(x => x.c)) || 'ohne Namen'}`, color: '', list: l.map(x => x.c) }); }
  for (const g of out) {
    g.old = g.list.filter(c => { const a = acts.get(c.id); return !a.date || a.date < border; }); g.open = g.old.filter(c => !busy.has(c.id)); g.never = g.old.filter(c => !acts.get(c.id).date).length;
    g.last = g.list.reduce((m, c) => { const a = acts.get(c.id).date; return a > m ? a : m; }, ''); g.score = g.open.length * (.5 + g.open.length / Math.max(1, g.list.length));
  }
  return { list: out.filter(g => g.list.length).sort((a, b) => b.score - a.score || cmp(a.name, b.name)), acts, lost };
}

/* ---------- Startseite ---------- */
function hint(rs, later) {
  const t = today(), free = g => !(later[g.id] > t);
  for (const a of [...S.appointments.values()].filter(a => a.customerId && a.date >= t && a.date <= addDays(t, 28)).sort((a, b) => a.date.localeCompare(b.date))) {
    const g = rs.find(g => g.list.some(c => c.id === a.customerId)), c = S.customers.get(a.customerId); if (!g || !c || !free(g) || g.open.length < 3 || stopsOf(tourOf(a.date)).filter(s => s.c).length > 2) continue;
    return { g, date: a.date, text: `Am ${weekday(a.date)}, ${fmt(a.date)}, hast du einen Termin bei ${c.name}${c.city ? ' in ' + c.city : ''}. Dazu passen ${g.open.length} Kunden im selben Gebiet, die seit über ${MONATE} Monaten nicht dran waren.` };
  }
  const g = rs.find(g => free(g) && g.open.length >= 3); return g && { g, text: `${g.open.length} von ${plural(g.list.length, 'Kunde', 'Kunden')} hatten seit über ${MONATE} Monaten weder Besuch noch Auftrag oder Angebot.${g.last ? ` Letzte Aktivität im Gebiet ${ago(g.last)}.` : ''}` };
}
/** Karte für die Startseite. Rechnet erst, wenn die Seite schon steht. */
export function suggestPanel() {
  const box = h('div', { hidden: true });
  const draw = async () => {
    const later = await local.get('gebietSpaeter') || {}, x = hint(regions().list, later); if (!x) { box.hidden = true; return; }
    const names = x.g.open.slice().sort((a, b) => ({ A: 0, B: 1 }[a.klass] ?? 2) - ({ A: 0, B: 1 }[b.klass] ?? 2)).slice(0, 3).map(c => c.name).join(', ');
    box.hidden = false; box.replaceChildren(h('section.panel.stack.vorschlag', { style: { '--c': x.g.color || 'var(--linie)' } }, h('div', {}, h('small.muted', {}, 'Vorschlag'), h('h2', {}, `Tour im ${x.g.id.startsWith('lage-') ? '' : 'Gebiet '}${x.g.name}`)), h('p', {}, x.text), h('small.muted', {}, `Zum Beispiel ${names}`),
      h('div.row', {}, btn('Tour planen', 'route', () => { start(x.g.id, x.date); go('/planen/' + x.g.id); }, 'primary'), btn('Andere Gebiete', 'map', () => go('/planen')), btn('Später', 'x', async () => { await local.set('gebietSpaeter', { ...later, [x.g.id]: addDays(today(), 14) }); await draw(); toast(`${x.g.name} wird 14 Tage nicht vorgeschlagen`, 'Rückgängig', async () => { await local.set('gebietSpaeter', later); await draw(); }); }, 'quiet'))));
  };
  setTimeout(() => draw().catch(e => console.error(e)), 30); return box;
}

/* ---------- Gebiete zur Auswahl ---------- */
export async function planList() {
  const r = regions(), ohne = customersOf().filter(c => !c.inactive && !geoOf(c)).length;
  return h('div.stack', {}, top('Gebiet planen', '/kalender'), h('p.muted', {}, `Sortiert danach, wo es sich am meisten lohnt. Gezählt werden Kunden, bei denen seit über ${MONATE} Monaten kein Besuch, Auftrag oder Angebot war.`),
    ohne ? h('div.banner', { style: { margin: 0 } }, h('span', {}, h('b', {}, `${plural(ohne, 'Kunde ist', 'Kunden sind')} noch nicht auf der Karte`), h('small', {}, 'Ohne Punkt auf der Karte kann die App sie nicht in eine Tour legen.')), btn('Einrichten', 'map', () => go('/ortung'))) : null,
    r.list.length ? h('div.list', {}, r.list.map(g => h('a.line', { href: '#/planen/' + g.id, style: { '--c': g.color || 'transparent' } }, h('span', {}, h('b', {}, g.name), h('small.muted', {}, `${plural(g.list.length, 'Kunde', 'Kunden')}${g.last ? ', letzte Aktivität ' + ago(g.last) : ''}`)), h('span.state', { class: g.open.length ? 'soon' : '' }, g.open.length ? `${g.open.length} lange nicht dran` : g.old.length ? 'schon verplant' : 'alles aktuell')))) : h('p.muted', {}, 'Lege zuerst Kunden an oder lies sie ein.'),
    r.lost ? h('small.muted', {}, `${plural(r.lost, 'Kunde hat', 'Kunden haben')} weder ein Gebiet noch einen Punkt auf der Karte und fehlen hier.`) : null, h('div', {}, btn('Gebiete bearbeiten', 'edit', () => go('/gebiete'), 'quiet')));
}

/* ---------- Tour für ein Gebiet ---------- */
let st = null; // Eingaben bleiben erhalten, wenn man zwischendurch eine Akte öffnet
function start(id, date) {
  const first = date || addDays(monday(today()), 7), mo = monday(first), i = Math.min(4, daysBetween(mo, first));
  st = { id, mo, days: date ? [...new Set([i, i < 4 ? i + 1 : i - 1])].sort() : [0, 1, 2], must: [], out: [], show: false };
}
const night = (a, b) => daysBetween(a, b) === 1;
/** Verteilt Pflichtstopps und füllt die Tage mit Kunden auf, die am längsten nicht dran waren. */
function compute(g, acts, o) {
  const ds = st.days.map(i => addDays(st.mo, i)).filter(d => d >= today()), busy = planned(''), out = new Set(st.out), res = new Map();
  ds.forEach((d, i) => { const t = tourOf(d), away = o.stay !== 'heim', H = o.stay === 'offen' ? '' : o.stay; t.startId = away && i && night(ds[i - 1], d) ? H : o.home; t.endId = away && ds[i + 1] && night(d, ds[i + 1]) ? H : o.home; res.set(d, { t, l: stopsOf(t).filter(s => s.a || !out.has(s.c.id)) }); });
  for (const m of [...st.must].sort((a, b) => !!b.day - !!a.day)) {
    const c = S.customers.get(m.c); if (!c || !ds.length) continue; const s = { key: 'c' + c.id, c, geo: geoOf(c), dur: tourDur(), n: m.n }, there = [...res.values()].map(x => x.l.find(y => y.c?.id === c.id)).find(Boolean);
    if (there) { there.n = [...new Set([there.n, m.n].filter(Boolean))].join(', '); there.must = true; continue; }
    let win = null; for (const d of ds.includes(m.day) ? [m.day] : ds) { const x = res.get(d), b = best(x.l, s, x.t), r0 = schedule(x.l, x.t), r = schedule(b.l, x.t), k = r.drive - r0.drive + (r.over - r0.over) * 25 + (r.late - r0.late) * 200; if (!win || k < win.k - .5) win = { d, l: b.l, k }; }
    res.get(win.d).l = win.l; s.must = true; busy.add(c.id);
  }
  const old = new Set(g.old.map(c => c.id)), t0 = today(), used = new Set([...busy, ...[...res.values()].flatMap(x => x.l.filter(s => s.c).map(s => s.c.id))]);
  const val = c => {
    if (c.visitMode === 'termin' || out.has(c.id) || !geoOf(c)) return 0; const a = acts.get(c.id).date, i = info(c); let v = 0;
    if (old.has(c.id)) v = a ? 110 + Math.min(60, (daysBetween(a, t0) - 365) / 12) : 100; else if (o.more && daysBetween(a, t0) > 120) v = daysBetween(a, t0) / 6;
    if (v && i.next && i.next <= addDays(ds.at(-1) || t0, 7)) v += 60; return v * ({ A: 1.25, B: 1.1 }[c.klass] || 1) * (c.visitMode === 'bevorzugt' ? .8 : 1);
  };
  const cand = g.list.map(c => ({ c, geo: geoOf(c), key: 'c' + c.id, dur: tourDur(), v: val(c) })).filter(x => x.v > 0);
  for (const d of [...ds].sort((a, b) => res.get(b).l.length - res.get(a).l.length || a.localeCompare(b))) { const x = res.get(d); x.l = fill(x.l, x.t, cand.filter(k => !used.has(k.c.id)), +o.n); for (const s of x.l) if (s.c) used.add(s.c.id); }
  return { ds, res, left: g.old.filter(c => !used.has(c.id) && c.visitMode !== 'termin' && !out.has(c.id)), old };
}
const tourDur = () => setting('work').dur;

export async function planPage(id) {
  if (!st || st.id !== id) start(id); const R = regions(), g = R.list.find(x => x.id === id); if (!g) return h('div.stack', {}, top('Gebiet planen', '/planen'), h('p.muted', {}, 'Dieses Gebiet gibt es nicht mehr.'));
  const ps = places(), homes = ps.filter(p => p.kind !== 'hotel'), hotels = ps.filter(p => p.kind === 'hotel'), key = 'gebietsplan', o = { home: homes[0]?.id || '', stay: 'offen', n: '8', more: false, ...await local.get(key) };
  if (!place(o.home)) o.home = homes[0]?.id || ''; if (!['heim', 'offen'].includes(o.stay) && !place(o.stay)) o.stay = 'offen';
  const again = () => render(true), set = k => async v => { o[k] = v; await local.set(key, o); if (st.show) again(); }, dates = () => st.days.map(i => addDays(st.mo, i)), box = h('div.stack');
  const week = n => async () => { st.mo = addDays(st.mo, n); st.must.forEach(m => { if (m.day) m.day = addDays(m.day, n); }); again(); };
  const daySel = h('div.choice', { role: 'group', 'aria-label': 'Tage' }, [0, 1, 2, 3, 4].map(i => { const d = addDays(st.mo, i), on = st.days.includes(i); return h('button', { type: 'button', 'aria-pressed': String(on), disabled: d < today(), onclick: act(() => { st.days = on ? st.days.filter(x => x !== i) : [...st.days, i].sort(); again(); }) }, `${weekday(d).slice(0, 2)} ${fmt(d).slice(0, 6)}`); }));
  const mustDialog = async () => {
    const c = await dialog('Welcher Kunde?', close => customerPicker(close, { focus: true })); if (!c) return; const m = { art: 'Abliefern', note: '', day: '' };
    if (!await dialog(c.name, h('div.stack', {}, choice('Anlass', ['Abliefern', 'Abholen', 'Besuch'].map(x => [x, x]), m.art, v => { m.art = v; }), field('Notiz', input(m, 'note', { placeholder: 'z. B. 20 Sitze' })), field('Tag', select([['', 'Egal, wie es am besten passt'], ...dates().map(d => [d, `${weekday(d)}, ${fmt(d)}`])], '', v => { m.day = v; })), h('small.muted', {}, 'Gibt es eine feste Uhrzeit, trage stattdessen einen festen Termin ein.')), [['Abbrechen', false], ['Übernehmen', true, 'primary']])) return;
    st.must = [...st.must.filter(x => x.c !== c.id), { c: c.id, day: m.day, n: [m.art === 'Besuch' ? '' : m.art, m.note.trim()].filter(Boolean).join(': ') }]; st.out = st.out.filter(x => x !== c.id); again();
  };
  const fixed = dates().flatMap(d => apptsOn(d).map(a => [d, a]));
  const calls = g.old.filter(c => c.visitMode === 'termin' && !apptsOf(c.id).some(a => a.date >= today())).sort((a, b) => R.acts.get(a.id).date.localeCompare(R.acts.get(b.id).date));
  function result() {
    const r = compute(g, R.acts, o), days = r.ds.map(d => ({ d, ...r.res.get(d), s: schedule(r.res.get(d).l, r.res.get(d).t) })), total = days.reduce((a, x) => a + x.l.filter(s => s.c).length, 0), m = createMap({});
    if (!r.ds.length) return [h('p.hinweis', {}, 'Wähle mindestens einen Tag ab heute.')];
    const pins = days.flatMap(x => x.l.filter(s => s.geo).map(s => ({ lat: s.geo.lat, lon: s.geo.lon, id: x.d + s.key, solo: true, cls: 'nr' + (s.a ? ' fest' : ''), text: weekday(x.d).slice(0, 2), label: `${weekday(x.d)}: ${s.c.name}`, on: () => go('/kunde/' + s.c.id) }))); m.set(pins); if (pins.length) m.fit(pins, 12); m.el.classList.add('klein');
    const why = s => s.n ? s.n : s.a ? 'fester Termin' : s.must ? 'von dir eingetragen' : actText(R.acts.get(s.c.id));
    const row = x => (y, i) => h('div.stopp', { class: y.s.a ? 'fest' : '' }, h('span.nr', {}, i + 1), h('a.stopptext', { href: y.s.c ? '#/kunde/' + y.s.c.id : '#/tour/' + x.d, style: { color: 'inherit', 'text-decoration': 'none' } }, h('b', {}, y.s.c?.name || y.s.a.title || 'Termin'), h('small', {}, [`${y.s.time != null ? '' : 'etwa '}${hm(y.begin)}`, y.s.c?.city, y.s.c && !y.s.geo ? 'noch nicht auf der Karte' : ''].filter(Boolean).join(', ')), h('small.muted', {}, why(y.s)), y.s.c?.visitMode === 'bevorzugt' && !y.s.a ? h('small.soon', {}, 'Termin bevorzugt, vorher anrufen') : null),
      y.s.a ? null : h('button.iconbtn', { type: 'button', 'aria-label': `${y.s.c.name} weglassen`, onclick: act(() => { const c = y.s.c.id; const was = { must: st.must, out: st.out }; st.must = st.must.filter(q => q.c !== c); st.out = [...st.out, c]; again(); toast(`${y.s.c.name} weggelassen`, 'Rückgängig', () => { Object.assign(st, was); again(); }); }) }, icon('x')));
    const nights = days.map(x => x.t.endId && place(x.t.endId)?.kind === 'hotel');
    return [h('section.panel.stack', {}, h('h2', {}, `${plural(total, 'Kunde', 'Kunden')} an ${plural(days.length, 'Tag', 'Tagen')}`), h('small.muted', {}, 'Fahrzeiten sind geschätzt, ohne Verkehr. Lässt du einen Kunden weg, rückt der nächste passende nach.'), m.el),
      ...days.map((x, i) => h('section.panel.stack', {}, h('div', {}, h('h2', {}, fmtLong(x.d)), h('small.muted', {}, x.l.length ? `${hm(x.s.depart)} bis ${hm(x.s.back)}, etwa ${Math.round(x.s.km)} km${nights[i] ? ', abends ' + place(x.t.endId).name : !x.t.endId ? ', ohne Weg zur Unterkunft' : ''}` : 'Kein passender Kunde')), x.s.over > 5 ? h('p.hinweis', { style: { margin: 0 } }, `Der Tag endet etwa ${Math.round(x.s.over)} Minuten nach ${x.t.to} Uhr.`) : null, x.l.length ? h('div', {}, x.s.rows.map(row(x))) : null)),
      r.left.length ? h('p.muted', {}, `${plural(r.left.length, 'weiterer Kunde war', 'weitere Kunden waren')} lange nicht dran, ${r.left.length === 1 ? 'passt' : 'passen'} aber nicht mehr hinein${r.left.some(c => !geoOf(c)) ? ' oder fehlen noch auf der Karte' : ''}.`) : null,
      h('div.savebar', {}, btn('In den Kalender übernehmen', 'check', () => save(days), 'primary big'))];
  }
  async function save(days) {
    const f = days.filter(x => x.l.length); if (!f.length) return toast('Es ist noch kein Kunde eingeplant.');
    const before = f.map(x => { const t = tourOf(x.d); return ['tours', { id: t.id, date: t.date, startId: t.startId, endId: t.endId, from: t.from, to: t.to, stops: t.stops }]; }), notes = f.flatMap(x => x.l.filter(s => s.a && s.n && !String(s.a.note || '').includes(s.n)).map(s => ['appointments', { id: s.a.id, note: [s.a.note, s.n].filter(Boolean).join('\n') }]));
    await putAll([...f.map(x => ['tours', { id: x.t.id, date: x.d, startId: x.t.startId, endId: x.t.endId, from: x.t.from, to: x.t.to, stops: pack(x.l) }]), ...notes]); const mo = st.mo; st = null; go('/kalender/woche/' + mo);
    toast('Touren stehen im Kalender', 'Rückgängig', async () => { await putAll(before); render(true); });
  }
  if (st.show) { box.append(...result().filter(Boolean)); }
  const plan = async () => { if (!st.days.length) return toast('Bitte mindestens einen Tag wählen.'); const p = progress('Tour wird berechnet'); try { await tick(); st.show = true; await render(true); } finally { p.done(); } box.scrollIntoView?.(); document.querySelector('.ergebnis')?.scrollIntoView({ block: 'start' }); };
  box.classList.add('ergebnis');
  return h('div.stack', {}, top(g.name, '/planen'), h('p', {}, h('b', {}, `${g.old.length} von ${plural(g.list.length, 'Kunde', 'Kunden')} lange nicht dran`), h('small.muted', {}, `Über ${MONATE} Monate ohne Besuch, Auftrag oder Angebot${g.never ? `, davon ${g.never} ganz ohne Eintrag` : ''}${g.old.length > g.open.length ? `. Schon verplant: ${g.old.length - g.open.length}` : ''}`)),
    h('section.panel.stack', {}, h('div.datenav', { style: { 'grid-template-columns': '46px 1fr 46px', padding: 0 } }, h('button.iconbtn', { type: 'button', 'aria-label': 'Woche zurück', disabled: st.mo <= monday(today()), onclick: act(week(-7)) }, icon('left')), h('div', {}, h('b', {}, `KW ${kw(st.mo)}`), h('small.muted', {}, `${fmt(st.mo)} bis ${fmt(addDays(st.mo, 4))}`)), h('button.iconbtn', { type: 'button', 'aria-label': 'Woche vor', onclick: act(week(7)) }, icon('right'))), daySel,
      h('div.grid2', {}, field('Start und Ziel', h('div.row', { style: { 'flex-wrap': 'nowrap' } }, h('div', { style: { flex: 1, 'min-width': 0 } }, select([['', 'Kein Ort'], ...homes.map(p => [p.id, p.name])], o.home, set('home'), 'Start und Ziel')), homes.length ? null : btn('Neu', 'plus', async () => { const p = await placeDialog(null, 'zuhause'); if (p) { await set('home')(p.id); again(); } }))),
        field('Übernachtung', h('div.row', { style: { 'flex-wrap': 'nowrap' } }, h('div', { style: { flex: 1, 'min-width': 0 } }, select([['heim', 'Jeden Abend nach Hause'], ['offen', 'Vor Ort, Hotel noch offen'], ...hotels.map(p => [p.id, p.name])], o.stay, set('stay'), 'Übernachtung')), btn('Neu', 'plus', async () => { const p = await placeDialog(null, 'hotel'); if (p) { await set('stay')(p.id); again(); } }))),
        field('Höchstens je Tag', select(Array.from({ length: 8 }, (_, i) => [String(i + 3), `${i + 3} Kunden`]), o.n, set('n'), 'Höchstens je Tag'))),
      toggle('Freie Zeit mit weiteren Kunden füllen', o.more, set('more'), `Nimmt auch Kunden, die vor 4 bis ${MONATE} Monaten dran waren.`)),
    h('section.panel.stack', {}, h('h2', {}, 'Das muss auf jeden Fall mit'), fixed.map(([d, a]) => h('div.item', {}, h('span', {}, h('b', {}, S.customers.get(a.customerId)?.name || a.title), h('small.muted', {}, `${weekday(d)}, ${a.time || 'ganztägig'}, steht im Kalender`)))), st.must.map(m => { const c = S.customers.get(m.c); return c && h('div.item', {}, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [m.n, c.city, m.day ? weekday(m.day) : 'Tag egal'].filter(Boolean).join(', '))), h('button.iconbtn', { type: 'button', 'aria-label': c.name + ' entfernen', onclick: act(() => { st.must = st.must.filter(x => x !== m); again(); }) }, icon('x'))); }), !fixed.length && !st.must.length ? h('p.muted', {}, 'Hier trägst du ein, wo du etwas abliefern oder abholen musst. Der Rest der Tour wird darum herum geplant.') : null,
      h('div.row', {}, btn('Abliefern oder abholen', 'plus', mustDialog), btn('Fester Termin', 'cal', async () => { if (await apptDialog({ date: dates()[0] || today() })) again(); }, 'quiet'))),
    calls.length ? h('section.panel.stack', {}, h('h2', {}, 'Vorher anrufen'), h('small.muted', {}, 'Diese Kunden besuchst du nur mit Termin. Trage den Termin ein, dann wird die Tour darum herum geplant.'), h('div', {}, calls.slice(0, st.calls ? 200 : 6).map(c => { const ph = phoneOf(c); return h('div.item', {}, h('span', {}, h('a', { href: '#/kunde/' + c.id }, h('b', {}, c.name)), h('small.muted', {}, [c.city, actText(R.acts.get(c.id))].filter(Boolean).join(', '))), ph ? h('a.btn.quiet', { href: tel(ph), 'aria-label': c.name + ' anrufen' }, icon('phone'), 'Anrufen') : h('small.muted', {}, 'keine Nummer'), btn('Termin', 'plus', async () => { if (await apptDialog({ customerId: c.id, date: dates()[0] || today() })) again(); }, 'quiet')); })), calls.length > 6 && !st.calls ? h('div', {}, btn(`Alle ${calls.length} zeigen`, 'people', () => { st.calls = true; again(); }, 'quiet')) : null) : null,
    st.show ? null : h('div.savebar', {}, btn('Tour vorschlagen', 'route', plan, 'primary big')), box);
}
