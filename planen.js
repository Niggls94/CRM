/* Tourvorschläge: Welche Gebiete waren lange nicht dran, und wie sieht eine sinnvolle Tour über mehrere Tage aus? Rechnet nur auf dem Gerät. */
import { h, icon, tick, today, fmt, fmtLong, kw, monday, addDays, addMonths, daysBetween, weekday, plural, cmp, uid } from './util.js';
import { S, put, putAll, purge, local, info, setting, territorySuggester } from './db.js';
import { btn, act, field, input, choice, select, toggle, dialog, confirm, customerPicker, progress, toast } from './ui.js';
import { go, render } from './main.js';
import { top, tel } from './views.js';
import { docsOf, TYPES } from './orders.js';
import { createMap } from './map.js';
import { geoOf, places, place, km, ortId, lookupPlace } from './geo.js';
import { understand } from './wunsch.js';
import { apptsOn, apptsOf, apptDialog, tourOf, stopsOf, schedule, fill, best, pack, planned, placeDialog, ortDialog, cityPlaces, hm, phoneOf } from './tours.js';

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

/* ---------- Planung aus freiem Text ---------- */
let wunsch = '';
const BSP = 'Zum Beispiel: Nächste Woche Sonntag bis Donnerstag ins Ruhrgebiet. Von Sonntag bis Mittwoch übernachte ich in Oberhausen, von Mittwoch bis Donnerstag in Paderborn. Auf der Rückfahrt muss ich in Mannheim bei einem Kunden vorbei.';
/** Liest den Text und füllt daraus die Planung. Antworten auf Rückfragen kommen über "ans" dazu. */
function fromText(raw, ans = { orte: {}, kunde: {} }) {
  const R = regions(), all = customersOf().filter(c => !c.inactive), ps = places(), r = understand(raw, { regions: R.list, cities: cityPlaces(all), hotels: ps.filter(p => p.kind === 'hotel' && geoOf(p)), homes: ps.filter(p => p.kind !== 'hotel'), customers: all, geoOf, ortId, ...ans });
  const id = r.regions[0]; if (!id) { const f = r.ask.find(a => a.type === 'ort'); return f ? { ask: f, raw, ans } : null; }
  start(id); Object.assign(st, { base: r.base, mo: r.mo, days: r.days, cfg: r.cfg, extra: r.regions.slice(1), must: r.must.map(m => ({ c: m.c, day: m.day != null ? addDays(r.mo, m.day) : '', n: m.n })), show: true, text: { raw, ans, note: r.note, ask: r.ask, appts: r.appts }, o: { ...(r.n ? { n: String(r.n) } : {}), ...(r.way ? { way: true } : {}) } });
  if (r.days.every(k => addDays(r.mo, k) < today())) st.text.note.push('Diese Tage sind schon vorbei. Bitte die Woche ändern.');
  return { id };
}
/** Ort, den die App nicht kennt: erst nach dem Antippen beim Kartendienst suchen. */
async function sucheOrt(name) { if (!setting('geoKey')) { toast('Der Kartendienst ist noch nicht eingerichtet.'); return null; } const p = await lookupPlace(name); if (!p) toast(`"${name}" wurde nicht gefunden.`); return p; }
async function plane(raw, ans) {
  if (raw.trim().length < 8) return toast('Schreib kurz, wann du wohin willst.'); let r = fromText(raw, ans);
  if (r?.ask) { const n = r.ask.name; if (await confirm(`"${n}" kenne ich nicht`, `Soll ich den Kartendienst nach diesem Ort fragen? Gesendet wird nur "${n}".`, 'Suchen')) { const p = await sucheOrt(n); if (p) { const a = { orte: { ...r.ans.orte, [n]: { name: p.name, geo: p } }, kunde: r.ans.kunde }; r = fromText(raw, a); } } }
  if (!r?.id) return toast('Ich habe kein Gebiet und keinen Ort mit Kunden in der Nähe erkannt. Nenne zum Beispiel "Bodensee" oder "Berlin".');
  const p = '/planen/' + r.id; if (location.hash === '#' + p) await render(true); else go(p);
}
export function wunschPanel() {
  const t = h('textarea', { rows: 4, placeholder: BSP, 'aria-label': 'Was hast du vor?', oninput: e => { wunsch = e.target.value; } }); t.value = wunsch;
  return h('section.panel.stack', {}, h('div', {}, h('h2', {}, 'Was hast du vor?'), h('small.muted', {}, 'Schreib oder diktiere Woche, Tage, Gebiet, Übernachtungen und Stopps. Der Text bleibt auf diesem Gerät.')), t, h('div', {}, btn('Tour daraus planen', 'route', async () => { const p = progress('Tour wird berechnet'); try { await tick(); await plane(wunsch).finally(() => p.done()); } finally { p.done(); } }, 'primary')));
}
/** Zeigt über der Planung, was aus dem Text geworden ist, und stellt offene Fragen. */
function textInfo() {
  const x = st.text, t = h('textarea', { rows: 3, 'aria-label': 'Dein Text' }); t.value = x.raw; const neu = (k, key, v) => plane(x.raw, { orte: { ...x.ans.orte }, kunde: { ...x.ans.kunde }, [k]: { ...x.ans[k], [key]: v } });
  const tag = d => d != null ? ` am ${weekday(addDays(st.mo, d))}` : '', wer = async (a, l) => { const c = await dialog(`Welcher Kunde${a.city ? ' in ' + a.city : ''}?`, close => h('div.stack', {}, l.length ? h('div.list', {}, l.map(c => h('button.line', { type: 'button', onclick: () => close(c) }, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [c.street, c.city].filter(Boolean).join(', ')))))) : null, l.length ? btn('Anderer Kunde', 'search', () => close('?'), 'quiet') : customerPicker(close, { focus: true }))); return c === '?' ? dialog('Welcher Kunde?', close => customerPicker(close, { focus: true })) : c; };
  const frage = a => a.type === 'ort' ? h('div.item', {}, h('span', {}, h('b', {}, `"${a.name}" kenne ich nicht`), h('small.muted', {}, 'Zum Suchen geht nur dieses Wort an den Kartendienst.')), btn('Ort suchen', 'search', async () => { const p = await sucheOrt(a.name); if (p) await neu('orte', a.name, { name: p.name, geo: p }); }))
    : h('div.item', {}, h('span', {}, h('b', {}, `Welcher Kunde${a.city ? ' in ' + a.city : ''}${tag(a.day)}?`), h('small.muted', {}, a.list.length ? `${a.list.length} kommen in Frage` : 'Dort habe ich keinen Kunden gefunden. Lege ihn an oder wähle ihn aus.')), btn('Auswählen', 'people', async () => { const c = await wer(a, a.list.map(id => S.customers.get(id)).filter(Boolean)); if (c) await neu('kunde', a.key, c.id); }, 'primary'), a.list.length ? null : btn('Anlegen', 'plus', () => go('/kunde/neu'), 'quiet'));
  const termin = a => { const c = S.customers.get(a.c), d = addDays(st.mo, a.day); return c && !apptsOf(a.c).some(y => y.date === d) ? h('div.item', {}, h('span', {}, h('b', {}, `${c.name}, ${weekday(d)} um ${a.time}`), h('small.muted', {}, 'Als festen Termin eintragen? Dann wird die Tour darum herum geplant.')), btn('Eintragen', 'cal', async () => { await put('appointments', { id: uid(), customerId: a.c, title: '', date: d, time: a.time, dur: tourDur(), note: a.n || '' }); await render(true); }, 'primary')) : null; };
  const offen = [...x.ask.map(frage), ...x.appts.map(termin)].filter(Boolean);
  return h('section.panel.stack', {}, h('h2', {}, offen.length ? 'Dazu brauche ich noch etwas' : 'So habe ich dich verstanden'), offen.length ? h('div', {}, offen) : null, x.note.map(n => h('p.hinweis', { style: { margin: 0 } }, n)), h('small.muted', {}, 'Prüfe unten den Ablauf. Alles lässt sich dort ändern.'),
    h('details', {}, h('summary', {}, 'Meinen Text ansehen oder ändern'), h('div.stack', { style: { 'margin-top': '8px' } }, t, h('div', {}, btn('Neu lesen', 'check', async () => { wunsch = t.value; await plane(t.value, x.ans); })))));
}

/* ---------- Gebiete zur Auswahl ---------- */
export async function planList() {
  const r = regions(), ohne = customersOf().filter(c => !c.inactive && !geoOf(c)).length;
  return h('div.stack', {}, top('Gebiet planen', '/kalender'), wunschPanel(), h('p.muted', {}, `Sortiert danach, wo es sich am meisten lohnt. Gezählt werden Kunden, bei denen seit über ${MONATE} Monaten kein Besuch, Auftrag oder Angebot war.`),
    ohne ? h('div.banner', { style: { margin: 0 } }, h('span', {}, h('b', {}, `${plural(ohne, 'Kunde ist', 'Kunden sind')} noch nicht auf der Karte`), h('small', {}, 'Ohne Punkt auf der Karte kann die App sie nicht in eine Tour legen.')), btn('Einrichten', 'map', () => go('/ortung'))) : null,
    r.list.length ? h('div.list', {}, r.list.map(g => h('a.line', { href: '#/planen/' + g.id, style: { '--c': g.color || 'transparent' } }, h('span', {}, h('b', {}, g.name), h('small.muted', {}, `${plural(g.list.length, 'Kunde', 'Kunden')}${g.last ? ', letzte Aktivität ' + ago(g.last) : ''}`)), h('span.state', { class: g.open.length ? 'soon' : '' }, g.open.length ? `${g.open.length} lange nicht dran` : g.old.length ? 'schon verplant' : 'alles aktuell')))) : h('p.muted', {}, 'Lege zuerst Kunden an oder lies sie ein.'),
    r.lost ? h('small.muted', {}, `${plural(r.lost, 'Kunde hat', 'Kunden haben')} weder ein Gebiet noch einen Punkt auf der Karte und fehlen hier.`) : null, h('div', {}, btn('Gebiete bearbeiten', 'edit', () => go('/gebiete'), 'quiet')));
}

/* ---------- Tour für ein Gebiet ---------- */
let st = null; // Eingaben bleiben erhalten, wenn man zwischendurch eine Akte öffnet
function start(id, date) {
  const first = date || addDays(monday(today()), 7), mo = monday(first), i = Math.min(4, daysBetween(mo, first));
  st = { id, mo, days: date ? [...new Set([i, i < 4 ? i + 1 : i - 1])].sort() : [0, 1, 2], must: [], out: [], extra: [], cfg: {}, redo: false, show: false, text: null, o: {} };
}
const night = (a, b) => !!a && !!b && daysBetween(a, b) === 1, tourDur = () => setting('work').dur, isHome = id => { const p = place(id); return !id || (!!p && p.kind !== 'hotel'); };
const planDays = () => st.days.map(i => ({ i, d: addDays(st.mo, i) })).filter(x => x.d >= today());
/** Ablauf der Reise: Jeder Tag beginnt dort, wo der Vortag geendet hat. Alles, was nicht eingestellt ist, wird sinnvoll vorbelegt. */
function trip(o, base) {
  const ds = planDays(), out = [];
  ds.forEach(({ i, d }, k) => {
    const t = S.tours.get('tour-' + d), was = !st.redo && t?.stops?.length ? t : {}, c = st.cfg[i] || {}, before = k && night(ds[k - 1].d, d) ? out[k - 1] : null, on = night(d, ds[k + 1]?.d), startId = before ? before.endId : c.start ?? (was.startId || base.start);
    out.push({ i, d, first: !before, startId, endId: c.end ?? (was.endId ? was.endId : !on ? o.home : !isHome(startId) ? startId : base.stay), n: +(c.n || o.n), focus: c.focus || '', fn: +c.fn || 0, from: c.from, to: c.to });
  }); return out;
}
/** Vorbelegung: Liegt das Gebiet weit weg, beginnt der erste Tag schon vor Ort. */
function defaults(cities, home) {
  const b = place(st.base), c = b ? { id: st.base, geo: geoOf(b) } : cities[0]; if (!c) return { start: home, stay: home }; const p = place(home), dist = p && geoOf(p) ? km(geoOf(p), c.geo) : Infinity;
  const hotel = places().filter(x => x.kind === 'hotel' && geoOf(x)).map(x => ({ x, d: km(geoOf(x), c.geo) })).filter(x => x.d < 45).sort((a, b) => a.d - b.d)[0]?.x, stay = b ? st.base : hotel?.id || c.id;
  return { start: dist > 250 ? stay : home, stay: dist > 70 ? stay : home };
}
/** Verteilt Pflichtstopps und füllt die Tage mit Kunden auf, die am längsten nicht dran waren. */
function compute(g, R, o, plan) {
  const acts = R.acts, ds = plan.map(x => x.d), busy = planned(st.redo ? new Set(ds) : ''), out = new Set(st.out), res = new Map();
  for (const d of ds) for (const a of apptsOn(d)) if (a.customerId) busy.add(a.customerId);
  for (const x of plan) { const t = { ...tourOf(x.d), startId: x.startId, endId: x.endId }; if (x.from) t.from = x.from; if (x.to) t.to = x.to; res.set(x.d, { t, n: x.n, l: stopsOf(t).filter(s => s.a || (!out.has(s.c.id) && (!st.redo || s.n))) }); }
  for (const m of [...st.must].sort((a, b) => !!b.day - !!a.day)) {
    const c = S.customers.get(m.c); if (!c || !ds.length) continue; const s = { key: 'c' + c.id, c, geo: geoOf(c), dur: tourDur(), n: m.n }, fixed = ds.includes(m.day), at = ds.find(d => res.get(d).l.some(y => y.c?.id === c.id)), there = at && res.get(at).l.find(y => y.c?.id === c.id);
    if (there && (there.a || !fixed || at === m.day)) { there.n = [...new Set([there.n, m.n].filter(Boolean))].join(', '); there.must = true; continue; }
    if (there) { res.get(at).l = res.get(at).l.filter(y => y !== there); s.n = s.n || there.n; }
    let win = null; for (const d of fixed ? [m.day] : ds) { const x = res.get(d), b = best(x.l, s, x.t), r0 = schedule(x.l, x.t), r = schedule(b.l, x.t), k = r.drive - r0.drive + (r.over - r0.over) * 25 + (r.late - r0.late) * 200; if (!win || k < win.k - .5) win = { d, l: b.l, k }; }
    res.get(win.d).l = win.l; s.must = true; busy.add(c.id);
  }
  const old = new Set(g.old.map(c => c.id)), t0 = today(), used = new Set([...busy, ...[...res.values()].flatMap(x => x.l.filter(s => s.c).map(s => s.c.id))]);
  const val = (c, fresh) => {
    if (c.visitMode === 'termin' || out.has(c.id) || !geoOf(c)) return 0; const a = acts.get(c.id).date, i = info(c); let v = 0;
    if (!fresh) v = a ? 110 + Math.min(60, (daysBetween(a, t0) - 365) / 12) : 100; else if (o.more && daysBetween(a, t0) > 120) v = daysBetween(a, t0) / 6;
    if (v && i.next && i.next <= addDays(ds.at(-1) || t0, 7)) v += 60; return v * ({ A: 1.25, B: 1.1 }[c.klass] || 1) * (c.visitMode === 'bevorzugt' ? .8 : 1);
  };
  const mk = (c, v, way) => ({ c, geo: geoOf(c), key: 'c' + c.id, dur: tourDur(), v, way }), have = new Set(g.list.map(c => c.id)), cand = g.list.map(c => mk(c, val(c, !old.has(c.id)))).filter(x => x.v > 0);
  // Kunden aus anderen Gebieten nur, wenn sie an einer Fahrt von Ort zu Ort fast auf der Strecke liegen
  if (o.way) for (const r of R.list) for (const c of r.old) if (!have.has(c.id)) { const v = val(c) * .75; if (v) cand.push(mk(c, v, true)); }
  const passt = (x, t) => { if (!x.way) return true; const a = geoOf(place(t.startId)), b = geoOf(place(t.endId)); return !!a && !!b && km(a, b) > 40 && km(a, x.geo) + km(x.geo, b) - km(a, b) < 45; };
  const fokus = new Map(plan.map(x => [x.d, x.focus && geoOf(place(x.focus))])), nah = (x, p) => km(x.geo, p) < 40;
  // Umweg eines Kunden zu einem Tag: Er kommt an den Tag, an dem du ohnehin in seine Nähe fährst
  const umweg = (x, d) => { const q = res.get(d), p = [geoOf(place(q.t.startId)), ...q.l.map(y => y.geo), geoOf(place(q.t.endId))].filter(Boolean); if (!p.length) return 0; if (p.length === 1) return 2 * km(p[0], x.geo); let m = Infinity; for (let i = 0; i < p.length - 1; i++) m = Math.min(m, km(p[i], x.geo) + km(x.geo, p[i + 1]) - km(p[i], p[i + 1])); return m; };
  const offen = [...ds].sort((a, b) => !!fokus.get(b) - !!fokus.get(a) || a.localeCompare(b)), spaeter = new Set(offen);
  const lauf = (d, ok) => {
    const x = res.get(d), p = fokus.get(d), y = plan.find(q => q.d === d), ende = geoOf(place(x.t.endId)), weiter = p && (y.fn || (ende && !isHome(x.t.endId) && km(p, ende) > 50)), anderer = k => [...fokus].some(([z, q]) => z !== d && spaeter.has(z) && q && nah(k, q) && !(p && nah(k, p)));
    const take = (f, n) => { const da = new Set(x.l.map(s => s.c?.id)); x.l = fill(x.l, x.t, cand.filter(k => !used.has(k.c.id) && !da.has(k.c.id) && passt(k, x.t) && !anderer(k) && f(k) && ok(k)), n); };
    if (p) take(k => nah(k, p), Math.min(x.n, weiter ? x.l.filter(s => s.c).length + (y.fn || Math.ceil(x.n / 2)) : x.n)); if (!p || weiter) take(k => !p || !nah(k, p), x.n); for (const s of x.l) if (s.c) used.add(s.c.id);
  };
  for (const d of offen) { spaeter.delete(d); lauf(d, k => { const u = umweg(k, d); return u < 40 || ![...spaeter].some(e => umweg(k, e) < u - 40); }); }
  // Was übrig bleibt, nur noch mit vertretbarem Umweg
  for (const d of [...ds].sort()) lauf(d, k => umweg(k, d) < 80);
  return { res, left: g.old.filter(c => !used.has(c.id) && c.visitMode !== 'termin' && !out.has(c.id)) };
}

export async function planPage(id) {
  if (!st || st.id !== id) start(id); const R = regions(), main = R.list.find(x => x.id === id); if (!main) return h('div.stack', {}, top('Gebiet planen', '/planen'), h('p.muted', {}, 'Dieses Gebiet gibt es nicht mehr.'));
  const gs = [main, ...R.list.filter(x => x !== main && st.extra.includes(x.id))], sum = k => gs.flatMap(x => x[k]), g = { name: gs.map(x => x.name).join(' und '), list: sum('list'), old: sum('old'), open: sum('open'), never: gs.reduce((a, x) => a + x.never, 0) };
  const ps = places(), homes = ps.filter(p => p.kind !== 'hotel'), hotels = ps.filter(p => p.kind === 'hotel'), key = 'gebietsplan', o = { home: homes[0]?.id || '', n: '8', more: false, way: false, ...await local.get(key), ...st.o }; if (!place(o.home)) o.home = homes[0]?.id || '';
  const cities = cityPlaces(g.old.length ? g.old : g.list), plan = trip(o, defaults(cities, o.home)), byDay = new Map(plan.map(x => [x.d, x]));
  const again = () => render(true), set = k => async v => { const x = { ...await local.get(key), [k]: v }; if (st.o) delete st.o[k]; await local.set(key, x); again(); }, dates = () => plan.map(x => x.d), box = h('div.stack.ergebnis'), nameOf = x => place(x)?.name || 'offen';
  const conf = (i, k) => v => { st.cfg[i] = { ...st.cfg[i], [k]: v }; again(); };
  const week = n => () => { st.mo = addDays(st.mo, n); st.must.forEach(m => { if (m.day) m.day = addDays(m.day, n); }); again(); };
  const daySel = h('div.choice', { role: 'group', 'aria-label': 'Tage' }, [0, 1, 2, 3, 4].map(i => { const d = addDays(st.mo, i), on = st.days.includes(i); return h('button', { type: 'button', 'aria-pressed': String(on), disabled: d < today(), onclick: act(() => { st.days = on ? st.days.filter(x => x !== i) : [...st.days, i].sort(); again(); }) }, `${weekday(d).slice(0, 2)} ${fmt(d).slice(0, 6)}`); }));
  const where = (val, label, i, k, leer) => {
    const opts = leer ? [['', leer]] : [...homes, ...hotels].map(p => [p.id, p.name]), add = (x, t) => { if (x && !opts.some(y => y[0] === x)) opts.push([x, t]); }; if (val || !leer) add(val, nameOf(val)); cities.slice(0, 8).forEach(c => add(c.id, c.name)); if (!val && !leer) opts.unshift(['', 'Kein Ort']);
    return select([...opts, ['?', leer ? 'Anderer Ort …' : 'Anderer Ort oder Hotel …']], val, async v => { try { if (v === '?') { v = await ortDialog(); if (!v) return again(); } conf(i, k)(v); } catch (e) { toast(e.message); } }, label);
  };
  const clock = (x, k, label) => h('input', { type: 'time', value: x[k] || tourOf(x.d)[k], 'aria-label': `${label}, ${weekday(x.d)}`, onchange: e => e.target.value && conf(x.i, k)(e.target.value) });
  const dayRow = x => h('div.tagplan', {}, h('div', {}, h('b', {}, `${weekday(x.d)}, ${fmt(x.d).slice(0, 6)}`), h('small.muted', {}, x.first ? isHome(x.startId) ? `Du fährst morgens ab ${nameOf(x.startId)} los` : `Du bist schon vor Ort, Anreise am ${weekday(addDays(x.d, -1))}` : `Start in ${nameOf(x.startId)}`)),
    h('div.tagfelder', {}, x.first ? field('Start morgens', where(x.startId, `Start, ${weekday(x.d)}`, x.i, 'start')) : null, field('Abends', where(x.endId, `Abends, ${weekday(x.d)}`, x.i, 'end')), field('Höchstens', select(Array.from({ length: 10 }, (_, i) => [String(i + 1), plural(i + 1, 'Kunde', 'Kunden')]), String(x.n), conf(x.i, 'n'), `Kunden, ${weekday(x.d)}`)), field('Schwerpunkt', where(x.focus, `Schwerpunkt, ${weekday(x.d)}`, x.i, 'focus', 'Egal')), field('Los um', clock(x, 'from', 'Los um')), field('Schluss um', clock(x, 'to', 'Schluss um'))));
  const putMust = (c, day, n = '') => { st.must = [...st.must.filter(x => x.c !== c), { c, day, n }]; st.out = st.out.filter(x => x !== c); again(); };
  const pickC = t => dialog(t, close => customerPicker(close, { focus: true }));
  const mustDialog = async () => {
    const c = await pickC('Welcher Kunde?'); if (!c) return; const m = { art: 'Abliefern', note: '', day: '' };
    if (!await dialog(c.name, h('div.stack', {}, choice('Anlass', ['Abliefern', 'Abholen', 'Besuch'].map(x => [x, x]), m.art, v => { m.art = v; }), field('Notiz', input(m, 'note', { placeholder: 'z. B. 20 Sitze' })), field('Tag', select([['', 'Egal, wie es am besten passt'], ...dates().map(d => [d, `${weekday(d)}, ${fmt(d)}`])], '', v => { m.day = v; })), h('small.muted', {}, 'Gibt es eine feste Uhrzeit, trage stattdessen einen festen Termin ein.')), [['Abbrechen', false], ['Übernehmen', true, 'primary']])) return;
    putMust(c.id, m.day, [m.art === 'Besuch' ? '' : m.art, m.note.trim()].filter(Boolean).join(': '));
  };
  const more = async () => { const x = await dialog('Welches Gebiet dazu?', close => h('div.list', {}, R.list.filter(y => !gs.includes(y)).map(y => h('button.line', { type: 'button', style: { '--c': y.color || 'transparent' }, onclick: () => close(y.id) }, h('span', {}, h('b', {}, y.name), h('small.muted', {}, `${plural(y.list.length, 'Kunde', 'Kunden')}, ${y.open.length} lange nicht dran`)))))); if (x) { st.extra.push(x); again(); } };
  const fixed = dates().flatMap(d => apptsOn(d).map(a => [d, a])), had = dates().filter(d => stopsOf(tourOf(d)).some(s => !s.a));
  const calls = g.old.filter(c => c.visitMode === 'termin' && !apptsOf(c.id).some(a => a.date >= today())).sort((a, b) => R.acts.get(a.id).date.localeCompare(R.acts.get(b.id).date));
  function result() {
    if (!plan.length) return [h('p.hinweis', {}, 'Wähle mindestens einen Tag ab heute.')];
    const r = compute(g, R, o, plan), days = plan.map(x => { const y = r.res.get(x.d); return { ...x, ...y, s: schedule(y.l, y.t) }; }), total = days.reduce((a, x) => a + x.l.filter(s => s.c).length, 0), m = createMap({}), G = id => { const p = place(id); return p && geoOf(p); };
    const pins = days.flatMap(x => x.l.filter(s => s.geo).map(s => ({ lat: s.geo.lat, lon: s.geo.lon, id: x.d + s.key, solo: true, cls: 'nr' + (s.a ? ' fest' : ''), text: weekday(x.d).slice(0, 2), label: `${weekday(x.d)}: ${s.c.name}`, on: () => go('/kunde/' + s.c.id) }))), orte = [...new Set(days.flatMap(x => [x.startId, x.endId]))].filter(G).map(p => ({ ...G(p), lat: G(p).lat, lon: G(p).lon, id: 'o' + p, solo: true, cls: 'ort', text: nameOf(p)[0], label: nameOf(p), on: () => toast(nameOf(p)) }));
    m.set([...orte, ...pins]); m.route(days.flatMap(x => [G(x.startId), ...x.l.map(s => s.geo), G(x.endId)]).filter(Boolean)); if (pins.length || orte.length) m.fit(pins.length ? pins : orte, 12); m.el.classList.add('klein');
    const why = s => s.n ? s.n : s.a ? 'fester Termin' : actText(R.acts.get(s.c.id)) + (s.way ? ', liegt auf dem Weg' : '');
    const move = async (x, s) => { const d = await dialog(s.c.name, close => h('div.stack', {}, h('p', {}, 'Auf welchen Tag soll der Besuch?'), days.filter(y => y.d !== x.d).map(y => btn(`${weekday(y.d)}, ${fmt(y.d)}`, 'cal', () => close(y.d), 'wide')))); if (d) putMust(s.c.id, d, s.n || ''); };
    const row = x => (y, i) => h('div.stopp', { class: y.s.a ? 'fest' : '' }, h('span.nr', {}, i + 1), h('a.stopptext', { href: y.s.c ? '#/kunde/' + y.s.c.id : '#/tour/' + x.d, style: { color: 'inherit', 'text-decoration': 'none' } }, h('b', {}, y.s.c?.name || y.s.a.title || 'Termin'), h('small', {}, [`${y.s.time != null ? '' : 'etwa '}${hm(y.begin)}`, y.s.c?.city, y.s.c && !y.s.geo ? 'noch nicht auf der Karte' : ''].filter(Boolean).join(', ')), h('small.muted', {}, why(y.s)), y.late > 1 ? h('small.overdue', {}, `Kommt etwa ${Math.round(y.late)} Minuten zu spät`) : null, y.s.c?.visitMode === 'bevorzugt' && !y.s.a ? h('small.soon', {}, 'Termin bevorzugt, vorher anrufen') : null),
      y.s.a ? null : h('span.auf', {}, days.length > 1 ? h('button.iconbtn', { type: 'button', 'aria-label': `${y.s.c.name} auf anderen Tag legen`, onclick: act(() => move(x, y.s)) }, icon('cal')) : null, h('button.iconbtn', { type: 'button', 'aria-label': `${y.s.c.name} weglassen`, onclick: act(() => { const c = y.s.c.id, was = { must: st.must, out: st.out }; st.must = st.must.filter(q => q.c !== c); st.out = [...st.out, c]; again(); toast(`${y.s.c.name} weggelassen`, 'Rückgängig', () => { Object.assign(st, was); again(); }); }) }, icon('x'))));
    return [h('section.panel.stack', {}, h('h2', {}, `${plural(total, 'Kunde', 'Kunden')} an ${plural(days.length, 'Tag', 'Tagen')}`), h('small.muted', {}, 'Fahrzeiten sind geschätzt, ohne Verkehr. Lässt du einen Kunden weg, rückt der nächste passende nach.'), m.el),
      ...days.map(x => h('section.panel.stack', {}, h('div.row.between', {}, h('div', {}, h('h2', {}, fmtLong(x.d)), h('small.muted', {}, `${nameOf(x.startId)} bis ${nameOf(x.endId)}`), h('small.muted', {}, x.l.length ? `${hm(x.s.depart)} bis ${hm(x.s.back)}, etwa ${Math.round(x.s.km)} km` : 'Kein passender Kunde')), btn('Kunde', 'plus', async () => { const c = await pickC(`Kunde für ${weekday(x.d)}`); if (c) putMust(c.id, x.d); }, 'quiet')), x.s.over > 5 && x.l.length ? h('p.hinweis', { style: { margin: 0 } }, `Der Tag endet etwa ${Math.round(x.s.over)} Minuten nach ${x.t.to} Uhr.`) : null, x.l.length ? h('div', {}, x.s.rows.map(row(x))) : null)),
      r.left.length ? h('p.muted', {}, `${plural(r.left.length, 'weiterer Kunde war', 'weitere Kunden waren')} lange nicht dran, ${r.left.length === 1 ? 'passt' : 'passen'} aber nicht mehr hinein${r.left.some(c => !geoOf(c)) ? ' oder fehlen noch auf der Karte' : ''}.`) : null,
      h('div.savebar', {}, btn('In den Kalender übernehmen', 'check', () => save(days), 'primary big'))];
  }
  async function save(days) {
    if (!days.some(x => x.l.length)) return toast('Es ist noch kein Kunde eingeplant.');
    const before = days.map(x => { const t = tourOf(x.d); return ['tours', { id: t.id, date: t.date, startId: t.startId, endId: t.endId, from: t.from, to: t.to, stops: t.stops }]; }), recs = [], fresh = [];
    for (const x of days) {
      recs.push(['tours', { id: x.t.id, date: x.d, startId: x.startId, endId: x.endId, from: x.t.from, to: x.t.to, stops: pack(x.l) }]);
      for (const s of x.l) if (s.a && s.n && !String(s.a.note || '').includes(s.n)) { before.push(['appointments', { id: s.a.id, note: s.a.note || '' }]); recs.push(['appointments', { id: s.a.id, note: [s.a.note, s.n].filter(Boolean).join('\n') }]); }
      if (!x.first) continue; const d = addDays(x.d, -1), was = apptsOn(d).find(a => !a.customerId && a.title.startsWith('Anreise')), title = 'Anreise ' + nameOf(x.startId);
      if (isHome(x.startId) || d < today()) continue; if (was) { if (was.title !== title) { before.push(['appointments', { id: was.id, title: was.title }]); recs.push(['appointments', { id: was.id, title }]); } }
      else { const id = uid(); fresh.push(['appointments', id]); recs.push(['appointments', { id, customerId: '', title, date: d, time: '', dur: 60, note: '' }]); }
    }
    await putAll(recs); const mo = st.mo, keep = st; st = null; go('/kalender/woche/' + mo);
    toast('Touren stehen im Kalender', 'Rückgängig', async () => { await putAll(before); if (fresh.length) await purge(fresh); st = keep; go('/planen/' + keep.id); });
  }
  if (st.show) box.append(...result().filter(Boolean));
  const make = async () => { if (!plan.length) return toast('Bitte mindestens einen Tag wählen.'); const p = progress('Tour wird berechnet'); try { await tick(); st.show = true; await render(true); } finally { p.done(); } document.querySelector('.ergebnis')?.scrollIntoView({ block: 'start' }); };
  return h('div.stack', {}, top(g.name, '/planen'), st.text ? textInfo() : null, h('p', {}, h('b', {}, `${g.old.length} von ${plural(g.list.length, 'Kunde', 'Kunden')} lange nicht dran`), h('small.muted', {}, `Über ${MONATE} Monate ohne Besuch, Auftrag oder Angebot${g.never ? `, davon ${g.never} ganz ohne Eintrag` : ''}${g.old.length > g.open.length ? `. Schon verplant: ${g.old.length - g.open.length}` : ''}`)),
    h('section.panel.stack', {}, h('div.datenav', { style: { 'grid-template-columns': '46px 1fr 46px', padding: 0 } }, h('button.iconbtn', { type: 'button', 'aria-label': 'Woche zurück', disabled: st.mo <= monday(today()), onclick: act(week(-7)) }, icon('left')), h('div', {}, h('b', {}, `KW ${kw(st.mo)}`), h('small.muted', {}, `${fmt(st.mo)} bis ${fmt(addDays(st.mo, 4))}`)), h('button.iconbtn', { type: 'button', 'aria-label': 'Woche vor', onclick: act(week(7)) }, icon('right'))), daySel),
    plan.length ? h('section.panel.stack', {}, h('h2', {}, 'Dein Ablauf'), h('small.muted', {}, 'Stelle für jeden Tag ein, wo du abends bist. Der nächste Tag beginnt dann dort.'), homes.length ? null : h('div', {}, btn('Zuhause eintragen', 'plus', async () => { const p = await placeDialog(null, 'zuhause'); if (p) await set('home')(p.id); })), plan.map(dayRow)) : null,
    h('section.panel.stack', {}, h('h2', {}, 'Welche Kunden'), gs.length > 1 ? h('div', {}, gs.slice(1).map(x => h('div.item', {}, h('span', {}, h('b', {}, x.name), h('small.muted', {}, `${x.open.length} lange nicht dran`)), h('button.iconbtn', { type: 'button', 'aria-label': x.name + ' entfernen', onclick: act(() => { st.extra = st.extra.filter(y => y !== x.id); again(); }) }, icon('x'))))) : null,
      R.list.length > gs.length ? h('div', {}, btn('Weiteres Gebiet dazunehmen', 'plus', more)) : null, toggle('Kunden auf dem Weg mitnehmen', o.way, set('way'), 'Auch aus anderen Gebieten, wenn der Umweg klein ist. Hilft bei Fahrten von Ort zu Ort und auf der Heimfahrt.'), toggle('Freie Zeit mit weiteren Kunden füllen', o.more, set('more'), `Nimmt auch Kunden, die vor 4 bis ${MONATE} Monaten dran waren.`),
      had.length ? toggle('Vorhandene Touren dieser Tage ersetzen', st.redo, v => { st.redo = v; again(); }, `Für ${had.map(d => weekday(d)).join(', ')} gibt es schon eine Tour. Ohne Haken bleiben diese Kunden drin. Feste Termine bleiben immer.`) : null),
    h('section.panel.stack', {}, h('h2', {}, 'Das muss auf jeden Fall mit'), fixed.map(([d, a]) => h('div.item', {}, h('span', {}, h('b', {}, S.customers.get(a.customerId)?.name || a.title), h('small.muted', {}, `${weekday(d)}, ${a.time || 'ganztägig'}, steht im Kalender`)))), st.must.map(m => { const c = S.customers.get(m.c); return c && h('div.item', {}, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [m.n, c.city, m.day && byDay.has(m.day) ? weekday(m.day) : 'Tag egal'].filter(Boolean).join(', '))), h('button.iconbtn', { type: 'button', 'aria-label': c.name + ' entfernen', onclick: act(() => { st.must = st.must.filter(x => x !== m); again(); }) }, icon('x'))); }), !fixed.length && !st.must.length ? h('p.muted', {}, 'Hier trägst du ein, wo du etwas abliefern oder abholen musst. Der Rest der Tour wird darum herum geplant.') : null,
      h('div.row', {}, btn('Abliefern oder abholen', 'plus', mustDialog), btn('Fester Termin', 'cal', async () => { if (await apptDialog({ date: dates()[0] || today() })) again(); }, 'quiet'))),
    calls.length ? h('section.panel.stack', {}, h('h2', {}, 'Vorher anrufen'), h('small.muted', {}, 'Diese Kunden besuchst du nur mit Termin. Trage den Termin ein, dann wird die Tour darum herum geplant.'), h('div', {}, calls.slice(0, st.calls ? 200 : 6).map(c => { const ph = phoneOf(c); return h('div.item', {}, h('span', {}, h('a', { href: '#/kunde/' + c.id }, h('b', {}, c.name)), h('small.muted', {}, [c.city, actText(R.acts.get(c.id))].filter(Boolean).join(', '))), ph ? h('a.btn.quiet', { href: tel(ph), 'aria-label': c.name + ' anrufen' }, icon('phone'), 'Anrufen') : h('small.muted', {}, 'keine Nummer'), btn('Termin', 'plus', async () => { if (await apptDialog({ customerId: c.id, date: dates()[0] || today() })) again(); }, 'quiet')); })), calls.length > 6 && !st.calls ? h('div', {}, btn(`Alle ${calls.length} zeigen`, 'people', () => { st.calls = true; again(); }, 'quiet')) : null) : null,
    st.show ? null : h('div.savebar', {}, btn('Tour vorschlagen', 'route', make, 'primary big')), box);
}
