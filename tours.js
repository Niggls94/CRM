/* Karte, Tourenplanung, Kalender. Feste Termine stehen in "appointments", eine Tour je Tag in "tours" (Kennung tour-JJJJ-MM-TT). */
import { missing, missingPanel } from './umsatz.js';
import { dayTag, isClosed } from './besuch.js';
import { h, icon, norm, today, fmt, fmtLong, kw, monday, addDays, addMonths, daysBetween, weekday, toDate, uid, plural, cmp, safeName } from './util.js';
import { S, put, putAll, purge, local, matches, info, contactsOf, setting, setSetting, VISIT_MODES } from './db.js';
import { merkHint } from './merken.js';
import { btn, act, field, input, choice, select, toggle, empty, customerPicker, dialog, confirm, toast, shareFile } from './ui.js';
import { go, render } from './main.js';
import { top, tel, mapsLink, loadF, inTerr, terrChips, stateText, followRow, F } from './views.js';
import { createMap } from './map.js';
import { geoOf, geoText, geoMissing, geoFailed, geocodeAll, lookup, lookupPlace, places, place, ortId, savePlace, km, minutes, QUALITY } from './geo.js';

const min = t => { const [a, b] = String(t || '0:0').split(':').map(Number); return a * 60 + (b || 0); };
export const hm = m => { m = Math.max(0, Math.round(m)); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const five = m => Math.ceil(m / 5) * 5;
const work = () => setting('work');
const customersOf = () => [...S.customers.values()];
export const apptsOn = d => [...S.appointments.values()].filter(a => a.date === d && (!a.customerId || S.customers.has(a.customerId))).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
export const apptsOf = cid => [...S.appointments.values()].filter(a => a.customerId === cid).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
export const apptTitle = a => S.customers.get(a.customerId)?.name || a.title || 'Termin';
export const phoneOf = c => c.phone || contactsOf(c.id).map(k => k.phone || k.mobile).find(Boolean) || '';

/* ---------- Rechnen ---------- */
const tourId = d => 'tour-' + d;
export function tourOf(d) {
  const t = S.tours.get(tourId(d)), home = places()[0]?.id || '';
  return { id: tourId(d), date: d, startId: home, endId: home, from: work().from, to: work().to, stops: [], ...t };
}
/** Stopps eines Tages: alle festen Termine mit Uhrzeit plus die eingeplanten Kunden ohne feste Zeit, in Reihenfolge. */
export function stopsOf(t) {
  const ap = apptsOn(t.date).filter(a => a.time), fixed = a => { const c = S.customers.get(a.customerId); return { key: 'a' + a.id, a, c, geo: c && geoOf(c), time: min(a.time), dur: +a.dur || work().dur }; };
  const out = [], used = new Set();
  for (const s of t.stops || []) {
    if (s.a) { const a = ap.find(x => x.id === s.a); if (a && !used.has(a.id)) { used.add(a.id); out.push(fixed(a)); } }
    else { const c = S.customers.get(s.c); if (c && !ap.some(a => a.customerId === c.id)) out.push({ key: 'c' + c.id, c, geo: geoOf(c), dur: s.dur || work().dur, ownDur: s.dur, n: s.n }); }
  }
  const neu = ap.filter(a => !used.has(a.id)).map(fixed);
  if (!neu.length && sorted(out)) return out;
  return order([...out, ...neu], t);
}
const sorted = l => { let p = -1; for (const s of l) if (s.time != null) { if (s.time < p) return false; p = s.time; } return true; };
const legs = new Map();
function leg(a, b) {
  if (!a || !b) return { km: 0, min: 0, unknown: true }; const k = `${a.lat},${a.lon},${b.lat},${b.lon}`; let r = legs.get(k);
  if (!r) { if (legs.size > 2e5) legs.clear(); const d = km(a, b); legs.set(k, r = { km: d, min: d < .05 ? 2 : minutes(d) }); } return r;
}
const pos = id => { const p = place(id); return p && geoOf(p); };
/** Zeitplan. Liefert je Stopp Fahrzeit, Ankunft, Beginn und Ende. */
export function schedule(stops, t) {
  let last = pos(t.startId), now = min(t.from), kmS = 0, drive = 0, late = 0, wait = 0; const start = last, rows = []; let depart = now;
  stops.forEach((s, i) => {
    const l = s.geo ? leg(last, s.geo) : { km: 0, min: 0, unknown: !!s.c };
    if (!i && s.time != null) { depart = Math.max(now, Math.floor((s.time - l.min) / 5) * 5); now = depart; }
    const arrive = now + l.min, begin = s.time != null ? Math.max(arrive, s.time) : i || l.min ? five(arrive) : arrive, over = s.time != null ? Math.max(0, arrive - s.time) : 0;
    rows.push({ s, travel: l.min, km: l.km, unknown: l.unknown, arrive, begin, end: begin + s.dur, late: over, wait: begin - arrive });
    now = begin + s.dur; kmS += l.km; drive += l.min; late += over; wait += begin - arrive; if (s.geo) last = s.geo;
  });
  const end = pos(t.endId), l = stops.length ? leg(last, end) : { km: 0, min: 0 };
  return { rows, depart, back: now + l.min, backLeg: l, km: kmS + l.km, drive: drive + l.min, late, wait, over: Math.max(0, now + l.min - min(t.to)), start, end };
}
const cost = (st, t) => { if (!sorted(st)) return 1e9; const r = schedule(st, t); return r.late * 200 + r.over * 25 + r.drive + r.wait * .15; };
const insert = (l, i, s) => [...l.slice(0, i), s, ...l.slice(i)];
export function best(l, s, t) { let b = null, bc = Infinity; for (let i = 0; i <= l.length; i++) { const x = insert(l, i, s), c = cost(x, t); if (c < bc) { bc = c; b = x; } } return { l: b || [...l, s], c: bc }; }
/** Reihenfolge: feste Termine nach Uhrzeit, alles andere dort, wo es am wenigsten Weg kostet. */
export function order(stops, t) {
  let l = stops.filter(s => s.time != null).sort((a, b) => a.time - b.time); const flex = stops.filter(s => s.time == null);
  while (flex.length) { let bi = 0, bb = null; flex.forEach((s, i) => { const x = best(l, s, t); if (!bb || x.c < bb.c) { bb = x; bi = i; } }); l = bb.l; flex.splice(bi, 1); }
  for (let round = 0, c = cost(l, t); round < 6; round++) {
    let better = false;
    for (const s of [...l]) if (s.time == null) { const x = best(l.filter(y => y !== s), s, t); if (x.c < c - .01) { l = x.l; c = x.c; better = true; } }
    for (let i = 0; i < l.length - 1; i++) for (let j = i + 1; j < l.length; j++) { const x = [...l.slice(0, i), ...l.slice(i, j + 1).reverse(), ...l.slice(j + 1)], n = cost(x, t); if (n < c - .01) { l = x; c = n; better = true; } }
    if (!better) break;
  }
  return l;
}
export const pack = l => l.map(s => s.a ? { a: s.a.id } : { c: s.c.id, ...(s.ownDur ? { dur: s.ownDur } : {}), ...(s.n ? { n: s.n } : {}) });
const saveTour = (t, stops) => put('tours', { id: t.id, date: t.date, startId: t.startId, endId: t.endId, from: t.from, to: t.to, stops: stops ? pack(stops) : t.stops });

/** Schon für heute oder später verplante Kunden. */
export function planned(except) {
  const u = new Set(), d0 = today(), skip = d => except instanceof Set ? except.has(d) : d === except; for (const a of S.appointments.values()) if (a.date >= d0 && !skip(a.date) && a.customerId) u.add(a.customerId);
  for (const t of S.tours.values()) if (t.date >= d0 && !skip(t.date)) for (const s of t.stops || []) if (s.c) u.add(s.c); return u;
}
/** Wie dringend ist ein Besuch an diesem Tag? 0 heißt: nicht vorschlagen. */
function worth(c, d) {
  if (c.inactive || c.visitMode === 'termin') return 0; const i = info(c); let v = 0;
  if (i.last && daysBetween(i.last, d) < 14) return i.next && i.next <= d ? 60 : 0;
  if (i.due) { const o = daysBetween(i.due, d); v = o >= 0 ? 100 + Math.min(o / 3.5, 60) : o >= -14 ? 70 : 0; if (!v) { const f = daysBetween(i.last, d) / (i.weeks * 7); v = f < .6 ? 0 : 40 * f; } }
  else v = i.last ? Math.min(60, daysBetween(i.last, d) / 6) : 60;
  if (i.next && i.next <= addDays(d, 7)) v += 60;
  return v * ({ A: 1.25, B: 1.1 }[c.klass] || 1) * ({ bevorzugt: .7, spontan: 1, nurspontan: 1.1 }[c.visitMode] || .9);
}
function pool(d, filter, used) { return customersOf().filter(c => !used.has(c.id) && geoOf(c) && filter(c)).map(c => ({ c, geo: geoOf(c), key: 'c' + c.id, dur: work().dur, v: worth(c, d) })).filter(x => x.v > 0); }
/** Beste Ergänzungen für eine Tour, die in den Arbeitstag passen und keinen festen Termin gefährden. */
function suggest(l, t, cand, n = 8) {
  const have = new Set(l.map(s => s.c?.id)), pts = [pos(t.startId), ...l.map(s => s.geo), pos(t.endId)].filter(Boolean), free = cand.filter(x => !have.has(x.c.id)), base = schedule(l, t);
  const anchored = l.some(s => s.geo), near = x => { let s = 0; for (const y of free) if (y !== x && Math.abs(y.geo.lat - x.geo.lat) < .14 && Math.abs(y.geo.lon - x.geo.lon) < .2 && km(x.geo, y.geo) < 18) s += y.v; return Math.min(s, 700); };
  const rough = free.map(x => { let d = pts.length ? Infinity : 0; for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, leg(pts[i], x.geo).min + leg(x.geo, pts[i + 1]).min - leg(pts[i], pts[i + 1]).min); if (pts.length === 1) d = leg(pts[0], x.geo).min * 2; return { x, d, r: anchored ? x.v / (d + 20) : x.v / (d / 2 + 60) }; }).sort((a, b) => b.r - a.r).slice(0, 70);
  // Ohne festen Anker zählt, wie viele lohnende Kunden rundherum liegen. So entsteht eine Tour in einer Gegend statt kreuz und quer.
  if (!anchored) { for (const o of rough) o.r = (o.x.v + near(o.x)) / (o.d / 2 + 60); rough.sort((a, b) => b.r - a.r); }
  const out = [];
  for (const o of rough) { if (out.length >= n) break; const b = best(l, o.x, t), r = schedule(b.l, t); if (r.late > base.late + .5 || r.over > base.over + .5) continue; out.push({ ...o.x, l: b.l, extra: Math.max(0, r.drive - base.drive) }); }
  return out;
}
export function fill(l, t, cand, target) {
  const n = () => l.filter(s => s.c).length;
  while (n() < target) { const s = suggest(l, t, cand, 1)[0]; if (!s) break; l = s.l; }
  return order(l, t);
}

/* ---------- Karte ---------- */
let mapView = null, mapF = '', selected = '', jump = null;
const COLOR = { overdue: 'rot', soon: 'gelb', ok: 'gruen', never: 'blau', none: 'blau', inactive: 'grau' };
const nearView = c => { const same = n => customersOf().find(x => geoOf(x) && x.zip && String(x.zip).slice(0, n) === String(c.zip || '-').slice(0, n)); const g = geoOf(c) || geoOf(same(5) || same(3) || same(2) || {}); return g ? { lat: g.lat, lon: g.lon, z: 14 } : null; };
export async function mapPage(mode, id) {
  await loadF(); const setC = mode === 'setzen' && S.customers.get(id), showC = mode === 'kunde' && S.customers.get(id); if (showC) selected = id;
  const sheet = h('div.karteninfo'), count = h('span.muted', { role: 'status' }), first = !mapView && !setC && !showC;
  const m = createMap({ view: (setC || showC) && nearView(setC || showC) || mapView, onView: v => { if (!setC) mapView = v; }, onTap: p => setC ? placePin(p) : show(null) });
  async function placePin(p) { if (!await confirm('Pin hier setzen?', setC.name, 'Pin setzen')) return; await put('customers', { id: setC.id, geo: { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), q: 'manuell', key: geoText(setC) } }); mapView = { ...p, z: Math.max(14, m.zoom) }; toast('Pin gesetzt'); go('/karte/kunde/' + setC.id); }
  const shown = () => customersOf().filter(c => inTerr(c) && !c.inactive && geoOf(c) && (!mapF || (mapF === 'spontan' ? ['spontan', 'nurspontan'].includes(c.visitMode) : info(c).status === mapF)));
  const draw = () => {
    const l = shown(); count.textContent = plural(l.length, 'Kunde', 'Kunden') + ' auf der Karte';
    m.set([...l.map(c => { const s = info(c).status; return { ...pt(c), id: c.id, cls: COLOR[s] + (c.id === selected ? ' aktiv' : ''), solo: c.id === selected, warn: s === 'overdue', text: c.klass, label: `${c.name}, ${stateText(c)[1]}`, on: () => show(c) }; }),
      ...places().filter(geoOf).map(p => ({ ...pt(p), id: p.id, cls: 'ort', solo: true, text: p.name[0], label: p.name, on: () => toast(p.name) }))]);
  };
  const pt = o => { const g = geoOf(o); return { lat: g.lat, lon: g.lon }; };
  function show(c) { if (!c && !selected) return; selected = c?.id || ''; draw(); sheet.replaceChildren(...(c ? [card(c)] : [])); }
  m.onGroup = l => dialog(plural(l.length, 'Kunde', 'Kunden') + ' an dieser Stelle', close => h('div.list', {}, l.map(i => { const c = S.customers.get(i.id); return h('button.line', { type: 'button', onclick: () => { close(); show(c); } }, h('span', {}, h('b', {}, c.name), h('small.muted', {}, stateText(c)[1]))); })));
  const card = c => {
    const i = info(c), [k, st] = stateText(c), ph = phoneOf(c), g = geoOf(c);
    return h('div.panel.stack', {}, h('div.row.between', { style: { 'flex-wrap': 'nowrap', 'align-items': 'flex-start' } }, h('div', {}, h('h2', {}, c.name), h('p.muted', {}, [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '))), h('button.iconbtn', { type: 'button', 'aria-label': 'Schließen', onclick: () => show(null) }, icon('x'))),
      h('dl.facts', { style: { margin: 0 } }, [['Ansprechpartner', contactsOf(c.id).slice(0, 2).map(x => x.name).join(', ')], ['Letzter Besuch', fmt(i.visit)], ['Letzter Vorgang', fmt(i.act)], ['Status', h('span', { class: k }, st)], ['Nächste Wiedervorlage', fmt(i.next)], ['Besuchsart', VISIT_MODES[c.visitMode]]].filter(x => x[1]).map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b)))),
      c.visitHint && h('p.hinweis', { style: { margin: 0 } }, c.visitHint), merkHint(c),
      h('div.row', {}, btn('Akte', 'people', () => go('/kunde/' + c.id), 'primary'), ph && h('a.btn', { href: tel(ph) }, icon('phone'), 'Anrufen'), h('a.btn', { href: mapsLink(c), target: '_blank', rel: 'noopener' }, icon('nav'), 'Navigation'), btn('Zur Tour', 'plus', () => addToTour(c))),
      h('div.row.between', {}, h('small.muted', {}, 'Position: ' + QUALITY[g?.q]), btn('Pin verschieben', 'edit', () => go('/karte/setzen/' + c.id), 'quiet')));
  };
  draw(); if (selected && S.customers.has(selected) && !setC) sheet.append(card(S.customers.get(selected)));
  if (first) m.fit(shown().length ? shown().map(pt) : [{ lat: 47.4, lon: 6.2 }, { lat: 54.8, lon: 14.8 }], 12);
  const miss = customersOf().filter(c => !c.inactive && geoMissing(c)).length;
  if (jump) { const j = jump; jump = null; m.fit(j, 14); }
  /** Zeigt Kunden auf der Karte. Blenden Filter sie aus, werden die Filter gelöst. */
  const aim = async (cs, sel) => {
    const g = cs.filter(geoOf); if (sel) selected = sel.id; if (!g.length) return toast(sel ? 'Dieser Kunde hat noch keinen Punkt auf der Karte.' : 'Diese Kunden haben noch keinen Punkt auf der Karte. Hole sie über "Einrichten".');
    const vis = new Set(shown()); if (g.some(c => !vis.has(c))) { mapF = ''; F.terr = ''; await local.set('terr', ''); jump = g.map(pt); return render(true); }
    if (sel) show(sel); else show(null); m.fit(g.map(pt), 14);
  };
  function suche() {
    const inp = h('input', { type: 'search', placeholder: 'Ort, PLZ oder Kunde suchen', 'aria-label': 'Auf der Karte suchen', autocomplete: 'off', enterkeyhint: 'search' }), box = h('div.treffer'), el = h('div.search.kartensuche', {}, icon('search'), inp, box);
    const pickd = fn => act(async () => { box.replaceChildren(); inp.blur(); await fn(); }), line = (ic, t, sub, fn) => h('button.line', { type: 'button', class: ic === 'search' ? 'fern' : '', onclick: pickd(fn) }, icon(ic), h('span', {}, h('b', {}, t), sub && h('small.muted', {}, sub)));
    const place = async q => { const p = await lookupPlace(q); if (!p) return toast(`"${q}" wurde nicht gefunden.`); show(null); m.center(p, 12); const n = customersOf().filter(c => !c.inactive && geoOf(c) && km(p, geoOf(c)) < 26).length; toast(n ? `${p.name}: ${plural(n, 'Kunde', 'Kunden')} im Umkreis von etwa 20 km` : `${p.name}: keine Kunden in der Nähe`); };
    const drawT = () => {
      const q = inp.value.trim(), n = norm(q); if (n.length < 2) return box.replaceChildren(); const act = customersOf().filter(c => !c.inactive), out = [];
      if (/^\d+$/.test(q)) { const l = act.filter(c => String(c.zip || '').startsWith(q)); if (l.length) out.push(line('map', `PLZ ${q}${q.length < 5 ? '…' : ''}`, plural(l.length, 'Kunde', 'Kunden'), () => aim(l))); }
      else { const by = new Map(); for (const c of act) { const k = norm(c.city); if (k && (k.startsWith(n) || k.includes(' ' + n))) by.set(k, [...(by.get(k) || []), c]); } for (const [, l] of [...by].sort((a, b) => b[1].length - a[1].length).slice(0, 5)) out.push(line('map', l[0].city, plural(l.length, 'Kunde', 'Kunden'), () => aim(l))); }
      const cs = act.filter(c => matches(c, n.split(' '))), named = cs.filter(c => norm(c.name).includes(n)); for (const c of (named.length ? named : cs).slice(0, 7)) out.push(line('people', c.name, [c.zip, c.city].filter(Boolean).join(' ') + (geoOf(c) ? '' : ', noch nicht auf der Karte'), () => aim([c], c)));
      // Kundennamen nie an den Kartendienst schicken
      if (setting('geoKey') && !named.length && (/^\d{5}$/.test(q) || /^[\p{L}][\p{L}\s.\-()\/]*$/u.test(q)) && !act.some(c => norm(c.city) === n)) out.push(line('search', `Ort "${q}" auf der Karte zeigen`, 'Fragt den Kartendienst, gesendet wird nur dieser Ortsname', () => place(q)));
      box.replaceChildren(...(out.length ? out : [h('p.empty', {}, 'Nichts gefunden.')]));
    };
    inp.addEventListener('input', drawT); inp.addEventListener('focus', drawT); inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const b = box.querySelector('button'); b?.matches('.fern') ? b.focus() : b?.click(); } if (e.key === 'Escape') box.replaceChildren(); });
    el.addEventListener('focusout', () => setTimeout(() => { if (!el.contains(document.activeElement)) box.replaceChildren(); }, 180)); return el;
  }
  const locate = () => new Promise(res => { if (!navigator.geolocation) { toast('Dieses Gerät kennt seinen Standort nicht.'); return res(); } navigator.geolocation.getCurrentPosition(p => { const q = { lat: p.coords.latitude, lon: p.coords.longitude }; m.me(q); m.center(q, Math.max(12, Math.round(m.zoom))); res(); }, () => { toast('Der Standort ist nicht verfügbar. Bitte die Ortung für diese App erlauben.'); res(); }, { timeout: 12000, maximumAge: 60000, enableHighAccuracy: true }); });
  if (setC) return h('div.stack.kartenseite', {}, top('Pin setzen', '/kunde/' + id), h('p.hinweis', {}, `Verschiebe die Karte und tippe auf die richtige Stelle für ${setC.name} (${[setC.street, setC.zip, setC.city].filter(Boolean).join(' ')}).`), m.el);
  return h('div.stack.kartenseite', {}, top('Karte', showC ? '/kunde/' + id : null, btn('Mein Standort', 'nav', locate), btn('Einrichten', 'edit', () => go('/ortung'))),
    miss ? h('div.banner', { style: { margin: 0 } }, h('span', {}, h('b', {}, `${plural(miss, 'Adresse fehlt', 'Adressen fehlen')} noch auf der Karte`)), btn('Adressen suchen', 'search', () => go('/ortung'), 'primary')) : null,
    suche(), terrChips(() => { show(null); draw(); }), choice('Auswahl', [['', 'Alle'], ['overdue', 'Überfällig', '#b3261e'], ['soon', 'Bald fällig', '#d99b20'], ['ok', 'Im Plan', '#2d7547'], ['never', 'Kein Besuch erfasst', '#36457c'], ['spontan', 'Spontan möglich']], mapF, v => { mapF = v; show(null); draw(); }, { cls: 'scroll' }), h('div.kartenrahmen', {}, m.el, sheet), count);
}

/* ---------- Karte einrichten ---------- */
export async function geoSetup() {
  const o = { key: setting('geoKey') || '' }, w = { ...work() }, all = customersOf().filter(c => !c.inactive), miss = all.filter(geoMissing), bad = all.filter(geoFailed), noAdr = all.filter(c => !geoText(c)), rough = all.filter(c => geoOf(c)?.q === 'ort');
  const run = async () => {
    let stop = false; const bar = h('progress', { max: miss.length, value: 0 }), txt = h('p', { role: 'status' }, `0 von ${miss.length}`), d = h('dialog', { oncancel: e => { e.preventDefault(); stop = true; }, 'aria-label': 'Adressen werden gesucht' }, h('div.dbody', { style: { 'padding-top': '20px' } }, h('h2', {}, 'Adressen werden gesucht'), bar, txt, h('div.row.end', {}, btn('Anhalten', 'x', () => { stop = true; }))));
    document.body.append(d); d.showModal(); let r; try { r = await geocodeAll(miss, n => { bar.value = n; txt.textContent = `${n} von ${miss.length}`; }, () => stop || !d.isConnected); } finally { d.remove(); render(true); }
    toast(`${r.n - r.miss} Adressen gefunden${r.miss ? `, ${r.miss} nicht gefunden` : ''}`);
  };
  const row = c => h('div.item', {}, h('span', {}, h('a', { href: '#/kunde/' + c.id }, h('b', {}, c.name)), h('small.muted', {}, [c.street, c.zip, c.city].filter(Boolean).join(' '))), btn('Pin setzen', 'nav', () => go('/karte/setzen/' + c.id)));
  return h('div.stack', {}, top('Karte einrichten', '/karte'),
    h('section.panel.stack', {}, h('h2', {}, 'Was die App ins Internet sendet'), h('p', {}, 'Damit aus einer Adresse ein Punkt auf der Karte wird, fragt die App den Dienst Geoapify auf seinem EU-Server. Gesendet wird nur Straße, Hausnummer, PLZ und Ort. Firmenname, Ansprechpartner, Telefon und Notizen bleiben hier. Das Ergebnis speichert die App auf deinem Gerät, jede Adresse wird nur einmal gefragt. Suchst du auf der Karte einen Ort ohne Kunden, wird nur der Ortsname gesendet.'), h('p', {}, 'Das Kartenbild kommt von OpenStreetMap. Dort ist nur sichtbar, welchen Ausschnitt du ansiehst.')),
    h('section.panel.stack', {}, h('h2', {}, '1. Schlüssel für den Kartendienst'), setting('geoKey') ? h('p.ok', {}, 'Ein Schlüssel ist eingetragen.') : h('ol.schritte', {}, h('li', {}, 'Kostenloses Konto anlegen auf ', h('a', { href: 'https://myprojects.geoapify.com/', target: '_blank', rel: 'noopener' }, 'myprojects.geoapify.com')), h('li', {}, 'Dort ein Projekt anlegen, der Name ist egal'), h('li', {}, 'Den API-Schlüssel (API Key) kopieren und hier einfügen')),
      field('API-Schlüssel', input(o, 'key', { autocapitalize: 'off', spellcheck: 'false' })), h('div', {}, btn('Schlüssel prüfen und speichern', 'check', async () => { const k = o.key.trim(); if (!k) { await setSetting('geoKey', ''); return render(true); } const r = await lookup('Marktplatz, 76530 Baden-Baden', k); await setSetting('geoKey', k); toast(r.lat ? 'Der Schlüssel funktioniert' : 'Schlüssel gespeichert'); render(true); }, 'primary'))),
    h('section.panel.stack', {}, h('h2', {}, '2. Startorte'), h('p.muted', {}, 'Zuhause, Büro und Hotels. Der erste Ort ist als Start und Ziel voreingestellt.'), h('div.list', {}, places().map(p => h('button.line', { type: 'button', onclick: act(async () => { if (await placeDialog(p)) render(true); }) }, h('span', {}, h('b', {}, p.name), h('small.muted', {}, [p.street, p.zip, p.city].filter(Boolean).join(' '))), h('span.state', { class: geoOf(p) ? '' : 'overdue' }, geoOf(p) ? QUALITY[p.geo.q] : 'nicht auf der Karte')))), h('div', {}, btn('Startort hinzufügen', 'plus', async () => { if (await placeDialog()) render(true); }))),
    h('section.panel.stack', {}, h('h2', {}, '3. Kundenadressen'), h('p', {}, `${all.filter(geoOf).length} von ${plural(all.length, 'Kunde', 'Kunden')} sind auf der Karte.`), miss.length ? [h('details', {}, h('summary', {}, 'Genau diese Angaben werden gesendet'), h('p.pre.vorschau', {}, [...new Set(miss.map(geoText))].slice(0, 300).join('\n') + (miss.length > 300 ? '\n…' : ''))), h('div', {}, btn(plural(miss.length, 'Adresse suchen', 'Adressen suchen'), 'search', () => setting('geoKey') ? run() : toast('Bitte zuerst den Schlüssel eintragen.'), 'primary big')), miss.length > 200 ? h('small.muted', {}, `Dauert etwa ${Math.ceil(miss.length / 240)} Minuten. Die App muss dabei offen bleiben.`) : null] : all.length ? h('p.muted', {}, 'Alle Adressen sind abgefragt. Neue und geänderte Adressen sucht die App beim Speichern von selbst.') : null),
    bad.length || noAdr.length ? h('section.panel', {}, h('h2', {}, 'Nicht gefunden'), h('p.muted', {}, 'Prüfe die Adresse in der Akte oder setze den Pin selbst.'), [...bad, ...noAdr].slice(0, 100).map(row)) : null,
    rough.length ? h('details.panel', {}, h('summary', {}, h('b', {}, `${rough.length} nur ungefähr gefunden (Ortsmitte)`)), rough.slice(0, 100).map(row)) : null,
    h('section.panel.stack', {}, h('h2', {}, 'Arbeitstag'), h('div.grid2', {}, field('Abfahrt frühestens', input(w, 'from', { type: 'time' })), field('Zurück bis', input(w, 'to', { type: 'time' })), field('Dauer je Besuch in Minuten', input(w, 'dur', { inputmode: 'numeric' }))), h('div', {}, btn('Arbeitstag speichern', 'check', async () => { if (!w.from || !w.to || min(w.to) <= min(w.from)) return toast('Bitte prüfe die Uhrzeiten.'); await setSetting('work', { from: w.from, to: w.to, dur: Math.max(5, parseInt(w.dur) || 30) }); toast('Gespeichert'); }))));
}
export async function placeDialog(p, kind) {
  const o = { name: '', kind: kind || (places().some(x => x.kind === 'zuhause') ? places().some(x => x.kind === 'büro') ? 'hotel' : 'büro' : 'zuhause'), street: '', zip: '', city: '', ...p }, NAMES = { zuhause: 'Zuhause', büro: 'Büro', hotel: 'Hotel' };
  const r = await dialog(p ? 'Startort bearbeiten' : 'Neuer Startort', h('div.stack', {}, choice('Art', Object.entries(NAMES), o.kind, v => { o.kind = v; }), field('Bezeichnung', input(o, 'name', { placeholder: 'z. B. Hotel Konstanz' }), 'Leer lassen für die Art als Namen.'), field('Straße und Hausnummer', input(o, 'street')), h('div.grid2', {}, field('PLZ', input(o, 'zip', { inputmode: 'numeric' })), field('Ort', input(o, 'city')))), [p ? ['Löschen', 'del', 'quiet danger'] : ['Abbrechen', false], ['Speichern', 'ok', 'primary']]);
  if (r === 'del') { if (await confirm('Startort löschen?', p.name, 'Löschen', true)) { await purge([['settings', p.id]]); return true; } return; }
  if (r !== 'ok') return; if (!geoText(o)) { toast('Bitte PLZ oder Ort eintragen.'); return; }
  const v = { id: p?.id || 'place:' + uid(), name: o.name.trim() || NAMES[o.kind], kind: o.kind, street: o.street.trim(), zip: o.zip.trim(), city: o.city.trim(), geo: geoOf(o) || null };
  if (!v.geo && setting('geoKey')) try { v.geo = await lookup(geoText(v), setting('geoKey')); if (v.geo.q === 'keine') toast('Diese Adresse hat der Kartendienst nicht gefunden.'); } catch (e) { toast(e.message); }
  await savePlace(v); return v;
}

/** Orte, in denen Kunden sitzen, der mit den meisten zuerst. Die Lage ist die Mitte dieser Kunden. */
export function cityPlaces(list) {
  const by = new Map(); for (const c of list) { const g = geoOf(c), k = norm(c.city); if (g && k) by.set(k, [...(by.get(k) || []), { g, n: c.city }]); }
  return [...by.values()].map(l => { const mid = k => l.map(x => x.g[k]).sort((a, b) => a - b)[l.length >> 1], geo = { lat: mid('lat'), lon: mid('lon') }; return { id: ortId(l[0].n, geo), name: l[0].n, geo, n: l.length }; }).sort((a, b) => b.n - a.n || cmp(a.name, b.name));
}
/** Übernachtungsort wählen: gespeichertes Hotel, Ort mit Kunden oder irgendein Ort über den Kartendienst. */
export function ortDialog() {
  const all = cityPlaces(customersOf()), hotels = places().filter(p => p.kind === 'hotel');
  return dialog('Wo übernachtest du?', close => {
    const inp = h('input', { type: 'search', placeholder: 'Ort eingeben, z. B. Leipzig', 'aria-label': 'Ort', autocomplete: 'off' }), list = h('div.list'), line = (t, sub, fn) => h('button.line', { type: 'button', onclick: act(fn) }, h('span', {}, h('b', {}, t), h('small.muted', {}, sub)));
    const draw = () => {
      const q = inp.value.trim(), n = norm(q), hit = x => !n || norm(x.name).includes(n) || norm(x.city || '').includes(n), cs = all.filter(hit).slice(0, 12), out = [...hotels.filter(hit).map(p => line(p.name, 'gespeichertes Hotel', () => close(p.id))), ...cs.map(c => line(c.name, `${plural(c.n, 'Kunde', 'Kunden')}, Hotel noch offen`, () => close(c.id)))];
      if (n.length > 1 && setting('geoKey') && /^[\p{L}][\p{L}\s.\-()\/]*$/u.test(q) && !all.some(c => norm(c.name) === n)) out.push(line(`"${q}" suchen`, 'Fragt den Kartendienst, gesendet wird nur dieser Ortsname', async () => { const p = await lookupPlace(q); if (!p) return toast(`"${q}" wurde nicht gefunden.`); close(ortId(p.name, p)); }));
      list.replaceChildren(...(out.length ? out : [h('p.empty', {}, 'Nichts gefunden.')]));
    }; inp.addEventListener('input', draw); draw();
    return h('div.stack', {}, h('div.search', {}, icon('search'), inp), list, h('div', {}, btn('Hotel mit Adresse eintragen', 'plus', async () => { const p = await placeDialog(null, 'hotel'); if (p?.id) close(p.id); }, 'quiet')));
  });
}

/* ---------- Termine ---------- */
export async function apptDialog(a = {}) {
  const neu = !a.id, o = { title: '', date: today(), time: '', dur: work().dur, note: '', customerId: '', ...a }; let r;
  const who = h('div'), title = field('Titel', input(o, 'title', { placeholder: 'z. B. Zahnarzt, Messe' }));
  const drawW = () => { const c = S.customers.get(o.customerId); title.hidden = !!c; who.replaceChildren(c ? h('div.item', {}, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [c.zip, c.city].filter(Boolean).join(' '))), btn('Ändern', 'edit', pickC, 'quiet')) : btn('Kunde wählen', 'people', pickC)); };
  const pickC = async () => { const c = await dialog('Kunde wählen', close => customerPicker(close, { focus: true })); if (c) { o.customerId = c.id; drawW(); } }; drawW();
  for (; ;) {
    r = await dialog(neu ? 'Neuer Termin' : 'Termin bearbeiten', h('div.stack', {}, who, title, h('div.grid2', {}, field('Datum', input(o, 'date', { type: 'date' })), field('Uhrzeit', input(o, 'time', { type: 'time' }), 'Leer lassen für ganztägig.'), field('Dauer in Minuten', input(o, 'dur', { inputmode: 'numeric' }))), field('Notiz', input(o, 'note', { rows: 2 })), neu ? null : h('div', {}, btn('In den Apple-Kalender', 'cal', () => shareIcs(S.appointments.get(a.id))))), [neu ? ['Abbrechen', false] : ['Löschen', 'del', 'quiet danger'], ['Speichern', 'ok', 'primary']]);
    if (r !== 'ok') break; if (!o.date) toast('Bitte ein Datum wählen.'); else if (!o.customerId && !o.title.trim()) toast('Bitte einen Kunden wählen oder einen Titel eintragen.'); else break;
  }
  if (r === 'del') { await purge([['appointments', a.id]]); toast('Termin gelöscht'); return true; }
  if (r !== 'ok') return; const id = a.id || uid(), s = await put('appointments', { id, customerId: o.customerId, title: o.customerId ? '' : o.title.trim(), date: o.date, time: o.time, dur: Math.max(5, parseInt(o.dur) || 30), note: o.note.trim() });
  const t = S.tours.get(tourId(o.date)); if (t && s.time) await saveTour(t, order(stopsOf(t), t));
  toast('Termin gespeichert', 'In den Kalender', () => shareIcs(s).catch(e => toast(e.message))); return true;
}
/** Kalenderdatei (iCalendar). Dieselbe Kennung sorgt dafür, dass ein geänderter Termin den alten ersetzt. */
function vevent(a) {
  const c = S.customers.get(a.customerId), esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1'), z = d => d.toISOString().replace(/[-:]|\.\d+/g, ''), day = d => d.replace(/-/g, '');
  const d0 = a.time && new Date(toDate(a.date).setHours(...a.time.split(':').map(Number), 0, 0)), desc = [a.note, c && contactsOf(c.id)[0]?.name, c && phoneOf(c)].filter(Boolean).join('\n');
  return ['BEGIN:VEVENT', `UID:${a.id}@mti-kundenkartei`, `DTSTAMP:${z(new Date())}`, `SEQUENCE:${Math.floor((a.updatedAt - a.createdAt) / 1000) || 0}`,
    ...(d0 ? [`DTSTART:${z(d0)}`, `DTEND:${z(new Date(+d0 + (a.dur || 30) * 6e4))}`] : [`DTSTART;VALUE=DATE:${day(a.date)}`, `DTEND;VALUE=DATE:${day(addDays(a.date, 1))}`]),
    `SUMMARY:${esc(apptTitle(a))}`, c && `LOCATION:${esc([c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '))}`, desc && `DESCRIPTION:${esc(desc)}`, 'END:VEVENT'].filter(Boolean);
}
export function ics(...list) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MTI//Kundenkartei//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...list.flatMap(vevent), 'END:VCALENDAR'];
  const enc = new TextEncoder(), foldL = l => { let out = '', n = 0; for (const ch of l) { const b = enc.encode(ch).length; if (n + b > 73) { out += '\r\n '; n = 1; } out += ch; n += b; } return out; };
  return L.map(foldL).join('\r\n') + '\r\n';
}
const shareIcs = (...list) => sendIcs(list, list.length > 1 ? `Termine ab ${list[0].date}.ics` : `Termin ${list[0].date} ${safeName(apptTitle(list[0]))}.ics`);
/** Merkt sich je Gerät, welche Termine in welcher Fassung schon übergeben wurden. */
async function sendIcs(list, name) { if (await shareFile(new TextEncoder().encode(ics(...list)), name, 'text/calendar') === false) return false; const m = await local.get('icsSent') || {}; for (const a of list) m[a.id] = a.updatedAt; for (const id in m) if (!S.appointments.has(id)) delete m[id]; await local.set('icsSent', m); return true; }
const icsOpen = async () => { const m = await local.get('icsSent') || {}; return [...S.appointments.values()].filter(a => a.time && a.date >= today() && m[a.id] !== a.updatedAt).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(a => ({ a, neu: !m[a.id] })); };
async function icsAll(redraw) {
  const l = await icsOpen(), on = new Set(l.map(x => x.a)); const ok = await dialog('In den Apple-Kalender', h('div.stack', {}, h('p', {}, 'Alle festen Termine, die noch nicht übergeben wurden, in einer Datei. Öffne sie auf dem iPad oder iPhone und tippe auf "Alle hinzufügen".'), h('div', {}, l.map(x => toggle(`${weekday(x.a.date)}, ${fmt(x.a.date)}, ${x.a.time}  ${apptTitle(x.a)}`, true, v => { v ? on.add(x.a) : on.delete(x.a); }, x.neu ? '' : 'Geändert, war schon übergeben. Prüfe, ob der alte Eintrag im Kalender noch steht.')))), [['Abbrechen', false], ['Übergeben', true, 'primary']]);
  if (!ok || !on.size) return; if (await sendIcs([...on], `Termine ab ${[...on][0].date}.ics`)) { toast(`${plural(on.size, 'Termin', 'Termine')} übergeben`); redraw(); }
}

/* ---------- Tour ---------- */
export async function addToTour(c) {
  const o = { date: today() }, d = input(o, 'date', { type: 'date' }), days = [0, 1, 2, 3, 4, 5, 6, 7].map(n => addDays(today(), n)).filter(x => ![0, 6].includes(toDate(x).getDay())).slice(0, 5);
  const label = x => (x === today() ? 'Heute' : x === addDays(today(), 1) ? 'Morgen' : weekday(x)) + (stopsOf(tourOf(x)).length ? ` (${stopsOf(tourOf(x)).length})` : '');
  const r = await dialog(c.name + ' einplanen', h('div.stack', {}, choice('Tag', days.map(x => [x, label(x)]), o.date, v => { d.value = o.date = v; }), field('Datum', d)), [['Mit Uhrzeit', 'fix'], ['Zur Tour', 'ok', 'primary']]);
  if (!r || !o.date) return; if (r === 'fix') return apptDialog({ customerId: c.id, date: o.date });
  const t = tourOf(o.date), l = stopsOf(t); if (l.some(s => s.c?.id === c.id)) return toast('Dieser Kunde ist an dem Tag schon eingeplant.');
  await saveTour(t, best(l, { key: 'c' + c.id, c, geo: geoOf(c), dur: work().dur }, t).l); toast('Zur Tour hinzugefügt', 'Tour öffnen', () => go('/tour/' + o.date));
}
let target = 8, fromHere = true;
/** Ist der Besuch bei diesem Kunden an diesem Tag abgeschlossen? */
const zu = (cid, d) => { const l = cid ? [...S.visits.values()].filter(v => v.customerId === cid && v.date === d) : []; return l.length > 0 && l.every(isClosed); };
let fehltAuf = '';
export async function tourPage(d) {
  await loadF(); const t = tourOf(d), l = stopsOf(t), r = schedule(l, t), ps = places(), redraw = () => render(true), store = async x => { await saveTour(t, x); redraw(); }, n = l.filter(s => s.c).length;
  const set = k => async v => {
    if (v === '?') { v = await ortDialog(); if (!v) return redraw(); } const was = t[k]; t[k] = v; await saveTour(t, l);
    // Endet der Tag woanders, beginnt eine schon geplante Tour am nächsten Tag auch dort
    const nx = k === 'endId' && S.tours.get(tourId(addDays(d, 1))); if (nx?.stops?.length && nx.startId === was && nx.startId !== v) { await put('tours', { id: nx.id, startId: v }); toast(`${weekday(nx.date)} beginnt jetzt auch dort`); } redraw();
  }, days = [...S.visits.values()].filter(v => v.date === d), done = c => c && zu(c.id, d), done0 = days.map(v => v.customerId);
  const m = createMap({ view: mapView }), pts = [r.start, ...l.map(s => s.geo), r.end].filter(Boolean);
  m.set([...l.map((s, i) => s.geo && ({ lat: s.geo.lat, lon: s.geo.lon, id: s.key, solo: true, cls: 'nr' + (s.time != null ? ' fest' : ''), text: i + 1, label: `${i + 1}. ${s.c.name}`, on: () => stopDialog(s) })), ...[...new Set([t.startId, t.endId])].map(place).filter(p => p && geoOf(p)).map(p => ({ lat: p.geo.lat, lon: p.geo.lon, id: p.id, solo: true, cls: 'ort', text: p.name[0], label: p.name }))].filter(Boolean));
  m.route(l.length ? pts : []); if (pts.length) m.fit(pts, 13); m.el.classList.add('klein');
  const move = (i, k) => { const x = [...l]; [x[i], x[i + k]] = [x[i + k], x[i]]; if (!sorted(x)) return toast('Feste Termine bleiben in ihrer Reihenfolge.'); return store(x); };
  async function stopDialog(s) {
    const i = l.indexOf(s), row = r.rows[i], ph = s.c && phoneOf(s.c), o = { dur: s.dur };
    const a = await dialog(s.c?.name || apptTitle(s.a), close => h('div.stack', {}, s.c && h('p.muted', {}, [s.c.street, [s.c.zip, s.c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')), s.n && h('p.pre', {}, s.n), s.c?.visitHint && h('p.hinweis', { style: { margin: 0 } }, s.c.visitHint), s.a?.note && h('p.pre', {}, s.a.note),
      s.c && h('div.row', {}, btn('Besuch erfassen', 'plus', () => { close(); go('/besuch/neu/' + s.c.id); }, 'primary'), btn('Akte', 'people', () => { close(); go('/kunde/' + s.c.id); }), ph && h('a.btn', { href: tel(ph) }, icon('phone'), 'Anrufen'), h('a.btn', { href: mapsLink(s.c), target: '_blank', rel: 'noopener' }, icon('nav'), 'Navigation')),
      s.a ? btn('Termin bearbeiten', 'cal', () => close('appt')) : [btn('Feste Uhrzeit vereinbart', 'cal', () => close('fix')), field('Besuchsdauer in Minuten', input(o, 'dur', { inputmode: 'numeric' }))]), s.a ? [] : [['Aus der Tour nehmen', 'out', 'quiet danger'], ['Speichern', 'ok', 'primary']]);
    if (a === 'appt') { if (await apptDialog(s.a)) redraw(); } if (a === 'fix') { if (await apptDialog({ customerId: s.c.id, date: d, time: hm(row.begin), dur: s.dur })) redraw(); }
    if (a === 'out') await store(l.filter(x => x !== s)); if (a === 'ok') { const v = Math.max(5, parseInt(o.dur) || work().dur); s.ownDur = v === work().dur ? 0 : v; await store(l); }
  }
  const add = async () => { const c = await dialog('Kunde hinzufügen', close => customerPicker(close, { focus: true })); if (!c) return; if (l.some(s => s.c?.id === c.id)) return toast('Dieser Kunde ist schon in der Tour.'); await store(best(l, { key: 'c' + c.id, c, geo: geoOf(c), dur: work().dur }, t).l); };
  const cand = () => pool(d, inTerr, planned(d));
  const auto = async () => { const x = fill(l, t, cand(), target), k = x.filter(s => s.c).length - n; if (!k) return toast(n >= target ? `Es sind schon ${n} Kunden eingeplant.` : 'Es passt kein weiterer Kunde in den Tag.'); await store(x); toast(plural(k, 'Kunde ergänzt', 'Kunden ergänzt'), 'Rückgängig', async () => { await saveTour(t, l); redraw(); }); };
  const rows = r.rows.map((x, i) => { const s = x.s; return h('div.stopp', { class: s.time != null ? 'fest' : '' }, h('span.nr', {}, done(s.c) ? icon('check') : i + 1), h('button.stopptext', { type: 'button', onclick: act(() => stopDialog(s)) }, h('b', {}, s.c?.name || apptTitle(s.a)), h('small', {}, `${hm(x.begin)} bis ${hm(x.end)}`, s.time != null ? h('span.fix', {}, 'fester Termin') : '', s.c?.city ? ', ' + s.c.city : ''), h('small.muted', {}, x.unknown ? s.geo ? 'Fahrzeit unbekannt, Startort fehlt' : 'Fahrzeit unbekannt, Adresse fehlt auf der Karte' : s.geo ? `${Math.round(x.travel)} Min. Fahrt, ${Math.round(x.km)} km` : '', x.wait >= 15 ? `, ${Math.round(x.wait)} Min. Luft davor` : ''), s.n ? h('small.soon', {}, s.n) : null, merkHint(s.c, d), x.late > 1 ? h('small.overdue', {}, `Kommt etwa ${Math.round(x.late)} Minuten zu spät`) : null, s.c?.visitMode === 'bevorzugt' && s.time == null ? h('small.soon', {}, 'Termin bevorzugt, vorher anrufen') : null, dayTag(s.c?.id, d)),
    s.time == null ? h('span.auf', {}, i ? h('button.iconbtn', { type: 'button', 'aria-label': 'Nach oben', onclick: act(() => move(i, -1)) }, icon('up')) : null, i < l.length - 1 ? h('button.iconbtn', { type: 'button', 'aria-label': 'Nach unten', onclick: act(() => move(i, 1)) }, icon('down')) : null) : null); });
  const sg = h('div'), drawS = () => { const c = cand(), s = suggest(l, t, c, 8); sg.replaceChildren(s.length ? h('div.list', {}, s.map(x => { const [k, tx] = stateText(x.c); return h('div.line', { style: { '--c': S.territories.get(x.c.territoryId)?.color || 'transparent' } }, h('span', {}, h('a', { href: '#/kunde/' + x.c.id }, h('b', {}, x.c.name)), h('small.muted', {}, [x.c.city, `${Math.round(x.extra)} Min. mehr Fahrt`, VISIT_MODES[x.c.visitMode]].filter(Boolean).join(', ')), h('small', { class: k }, tx)), h('button.iconbtn', { type: 'button', 'aria-label': x.c.name + ' hinzufügen', onclick: act(() => store(x.l)) }, icon('plus'))); })) : h('p.muted', {}, customersOf().some(geoOf) ? 'Kein weiterer Kunde passt in diesen Tag.' : 'Sobald Kunden auf der Karte sind, stehen hier Vorschläge.')); }; drawS();
  const opts = [['', 'Kein Ort'], ...ps.map(p => [p.id, p.name]), ...[...new Set([t.startId, t.endId])].filter(x => x?.startsWith('ort:')).map(x => [x, place(x).name]), ['?', 'Anderer Ort …']], links = h('div.stack'), drawL = () => links.replaceChildren(choice('Navigation beginnt', [['h', 'Ab meinem Standort'], ['s', 'Ab Startort']], fromHere ? 'h' : 's', v => { fromHere = v === 'h'; drawL(); }), h('div.row', {}, stages(l, t).map(x => h('a.btn', { href: x.url, target: '_blank', rel: 'noopener' }, icon('nav'), x.label)))); drawL();
  return h('div.stack', {}, top('Tour', '/kalender/woche/' + d), h('div.datenav.panel', {}, h('a.iconbtn', { href: '#/tour/' + addDays(d, -1), 'aria-label': 'Tag zurück' }, icon('left')), h('div', {}, h('b', {}, fmtLong(d))), h('input', { type: 'date', value: d, 'aria-label': 'Datum wählen', onchange: e => e.target.value && go('/tour/' + e.target.value) }), h('a.iconbtn', { href: '#/tour/' + addDays(d, 1), 'aria-label': 'Tag vor' }, icon('right'))),
    ps.length ? null : h('div.banner', { style: { margin: 0 } }, h('span', {}, h('b', {}, 'Noch kein Startort'), h('small', {}, 'Trage Zuhause, Büro oder Hotel ein, damit Fahrzeiten stimmen.')), btn('Startort anlegen', 'plus', async () => { const p = await placeDialog(); if (p) { t.startId = t.endId = p.id; await saveTour(t, l); redraw(); } }, 'primary')),
    h('div.cols', {}, h('section.panel.stack', {}, h('div.grid2', { style: { 'grid-template-columns': 'repeat(2,1fr)' } }, field('Start', select(opts, t.startId, act2(set('startId')))), field('Ziel', select(opts, t.endId, act2(set('endId')))), field('Abfahrt ab', h('input', { type: 'time', value: t.from, onchange: e => e.target.value && act2(set('from'))(e.target.value) })), field('Zurück bis', h('input', { type: 'time', value: t.to, onchange: e => e.target.value && act2(set('to'))(e.target.value) }))),
      l.length ? h('p', {}, h('b', {}, `${plural(n, 'Kunde', 'Kunden')}, ${hm(r.depart)} bis ${hm(r.back)}`), h('small.muted', {}, `etwa ${Math.round(r.km)} km und ${Math.floor(r.drive / 60)} Std. ${Math.round(r.drive % 60)} Min. Fahrt, geschätzt ohne Verkehr`)) : null,
      r.over > 5 ? h('p.hinweis', { style: { margin: 0 } }, `Der Tag endet etwa ${Math.round(r.over)} Minuten nach ${t.to} Uhr.`) : null, n > 10 ? h('p.hinweis', { style: { margin: 0 } }, 'Mehr als 10 Kunden sind an einem Tag kaum zu schaffen.') : null,
      l.length ? h('div', {}, rows) : h('p.muted', {}, 'Noch nichts geplant. Trage zuerst feste Termine ein und fülle dann auf.'),
      h('div.row', {}, btn('Fester Termin', 'cal', async () => { if (await apptDialog({ date: d })) redraw(); }), btn('Kunde', 'plus', add), l.filter(s => s.time == null).length > 1 ? btn('Beste Reihenfolge', 'route', async () => { const x = order(l, t); if (x.every((s, i) => s === l[i])) return toast('Das ist schon die beste Reihenfolge.'); await store(x); }) : null)),
      h('div.stack', {}, m.el, l.some(s => s.c) ? h('section.panel.stack', {}, h('h2', {}, 'Google Maps'), links, h('small.muted', {}, 'Google bekommt dabei die Adressen dieser Tour, keine Namen.')) : null)),
    d >= today() && l.some(s => s.geo) ? missingPanel(missing([pts], new Set([...planned(), ...done0]), () => false, 25), { open: fehltAuf === d, toggle: () => { fehltAuf = d; redraw(); }, add: async c => { await store(best(l, { key: 'c' + c.id, c, geo: geoOf(c), dur: work().dur }, t).l); toast(`${c.name} ist eingeplant`); }, appt: async c => { if (await apptDialog({ customerId: c.id, date: d })) redraw(); } }) : null,
    h('section.panel.stack', {}, h('h2', {}, 'Auffüllen'), terrChips(redraw), h('div.row', {}, h('span', {}, 'Bis zu'), h('div', { style: { width: '92px' } }, select(Array.from({ length: 7 }, (_, i) => [String(i + 4), String(i + 4)]), String(target), v => { target = +v; }, 'Anzahl Kunden')), h('span', {}, 'Kunden'), btn('Automatisch auffüllen', 'check', auto, 'primary')), h('h2', {}, 'Vorschläge in der Nähe'), sg),
    l.some(s => !s.a) ? h('div', {}, btn('Tour leeren', 'trash', async () => { if (await confirm('Tour leeren?', 'Feste Termine bleiben im Kalender stehen.', 'Leeren', true)) await store(l.filter(s => s.a)); }, 'quiet danger')) : null);
}
const act2 = fn => async v => { try { await fn(v); } catch (e) { toast(e.message); } };
/** Google Maps nimmt am Handy höchstens drei Zwischenziele, am PC neun. Längere Touren werden in Etappen geteilt. */
export function stages(l, t, touch = navigator.maxTouchPoints > 0 && !/Windows/.test(navigator.userAgent)) {
  const adr = o => o.geo?.q === 'manuell' || !geoText(o).includes(',') ? (geoOf(o) ? `${o.geo.lat},${o.geo.lon}` : geoText(o)) : geoText(o), a = place(t.startId), e = place(t.endId);
  const p = [...l.map((s, i) => s.c && { q: adr(s.c), n: i + 1 }).filter(x => x?.q), ...(e ? [{ q: adr(e), n: 0, name: e.name }] : [])], size = touch ? 4 : 10, out = [];
  for (let i = 0; i < p.length; i += size) {
    const g = p.slice(i, i + size), q = new URLSearchParams({ api: '1', destination: g.at(-1).q, travelmode: 'driving' }), o = i ? p[i - 1].q : a && adr(a); if (o && !fromHere) q.set('origin', o); if (g.length > 1) q.set('waypoints', g.slice(0, -1).map(x => x.q).join('|'));
    const b = g[0].n, c = g.at(-1), txt = !b ? c.name : c.n ? (b === c.n ? `Stopp ${b}` : `Stopp ${b} bis ${c.n}`) : `Stopp ${b} bis ${c.name}`; out.push({ url: 'https://www.google.com/maps/dir/?' + q, label: p.length > size ? `Etappe ${out.length + 1}: ${txt}` : 'Ganze Tour öffnen' });
  }
  return out;
}

/* ---------- Kalender ---------- */
const follow = d => [...S.followups.values()].filter(f => !f.done && f.date === d && S.customers.has(f.customerId));
const apptRow = (a, redraw) => h('div.item', {}, h('b.zeit', {}, a.time || 'ganztägig'), h('button.stopptext', { type: 'button', onclick: act(async () => { if (await apptDialog(a)) redraw(); }) }, h('b', {}, apptTitle(a)), h('small.muted', {}, [S.customers.get(a.customerId)?.city, a.note].filter(Boolean).join(', '))), h('button.iconbtn', { type: 'button', 'aria-label': 'In den Apple-Kalender', title: 'In den Apple-Kalender', onclick: act(() => shareIcs(a)) }, icon('share')));
const tourLine = d => { const t = tourOf(d), l = stopsOf(t); if (!l.some(s => s.c)) return null; const r = schedule(l, t); return h('a.tourzeile', { href: '#/tour/' + d }, icon('route'), h('span', {}, h('b', {}, `Tour: ${plural(l.filter(s => s.c).length, 'Kunde', 'Kunden')}, ${hm(r.depart)} bis ${hm(r.back)}`), h('small.muted', {}, l.filter(s => s.c && !s.a).map(s => s.c.name).join(', ')))); };
export async function calendar(mode = 'woche', d = today()) {
  const redraw = () => render(true), sw = choice('Ansicht', [['woche', 'Woche'], ['monat', 'Monat']], mode, v => go(`/kalender/${v}/${d}`)), step = n => mode === 'woche' ? addDays(d, 7 * n) : addMonths(d.slice(0, 8) + '01', n), mo = monday(d), now = monday(today());
  const head = mode === 'woche' ? (mo === now ? 'Diese Woche' : mo === addDays(now, 7) ? 'Nächste Woche' : `Woche ${kw(mo)}`) : toDate(d).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const nav = h('div.datenav.panel', {}, h('a.iconbtn', { href: `#/kalender/${mode}/${step(-1)}`, 'aria-label': 'Zurück' }, icon('left')), h('div', {}, h('b', {}, head), mode === 'woche' ? h('small.muted', {}, `KW ${kw(mo)}, ${fmt(mo)} bis ${fmt(addDays(mo, 6))}`) : null), h('input', { type: 'date', value: d, 'aria-label': 'Datum wählen', onchange: e => e.target.value && go(`/kalender/${mode}/${e.target.value}`) }), h('a.iconbtn', { href: `#/kalender/${mode}/${step(1)}`, 'aria-label': 'Weiter' }, icon('right')));
  const bar = top('Kalender', null, btn('Neuer Termin', 'plus', async () => { if (await apptDialog({ date: mode === 'woche' && mo !== now ? mo : today() })) redraw(); }, 'primary'));
  if (mode === 'monat') {
    const a = monday(d.slice(0, 8) + '01'), end = addDays(addMonths(d.slice(0, 8) + '01', 1), -1), weeks = Math.ceil((daysBetween(a, end) + 1) / 7), cell = x => { const n = apptsOn(x).length, t = stopsOf(tourOf(x)).filter(s => s.c).length, f = follow(x).length; return h('a.tag-zelle', { href: '#/kalender/woche/' + x, class: (x.slice(0, 7) !== d.slice(0, 7) ? 'fremd ' : '') + (x === today() ? 'heute' : ''), 'aria-label': `${fmtLong(x)}: ${n} Termine, ${t} Kunden in der Tour, ${f} Wiedervorlagen` }, h('b', {}, +x.slice(8)), n ? h('span.m-termin', {}, `${n} Term.`) : null, t ? h('span.m-tour', {}, `Tour ${t}`) : null, f ? h('span.m-wv', {}, `${f} WV`) : null); };
    return h('div.stack', {}, bar, sw, nav, h('div.monat', {}, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(x => h('span.muted', {}, x)), Array.from({ length: weeks * 7 }, (_, i) => cell(addDays(a, i)))), h('small.muted', {}, 'Term. = feste Termine, Tour = Kunden in der Tour, WV = Wiedervorlagen'));
  }
  const day = x => { const ap = apptsOn(x), fu = follow(x), tl = tourLine(x), vis = [...new Map([...S.visits.values()].filter(v => v.date === x && S.customers.has(v.customerId)).map(v => [v.customerId, v])).values()], we = [0, 6].includes(toDate(x).getDay()); return h('section.panel.tagesblatt', { class: x === today() ? 'heute' : x < today() ? 'vorbei' : '' }, h('div.row.between', {}, h('h2', {}, weekday(x), h('span.muted', {}, ' ' + fmt(x).slice(0, 6))), h('div.row', { style: { gap: 0 } }, btn('Termin', 'plus', async () => { if (await apptDialog({ date: x })) redraw(); }, 'quiet'), x >= today() ? btn(tl ? 'Tour' : 'Tour planen', 'route', () => go('/tour/' + x), 'quiet') : null)), ap.map(a => apptRow(a, redraw)), tl, vis.length ? h('div', {}, vis.map(v => h('a.item.besuchszeile', { href: '#/besuch/' + v.id }, h('span', {}, h('b', {}, S.customers.get(v.customerId).name)), dayTag(v.customerId, x)))) : null, fu.length ? h('div', {}, fu.map(f => followRow(f, true))) : null, !ap.length && !fu.length && !tl && !vis.length && !we ? h('p.muted', {}, 'Nichts geplant') : null); };
  return h('div.stack', {}, bar, sw, nav, h('div.row', {}, (await icsOpen()).length ? btn(`${plural((await icsOpen()).length, 'Termin', 'Termine')} in den Apple-Kalender`, 'share', () => icsAll(redraw)) : null, btn('Gebiet planen', 'map', () => go('/planen')), btn('Hotelwoche planen', 'route', () => go('/hotelwoche/' + (d > today() || mo !== now ? mo : addDays(now, 7))))), Array.from({ length: 7 }, (_, i) => day(addDays(mo, i))));
}

/* ---------- Hotelwoche ---------- */
export async function hotelWeek(d) {
  await loadF(); const mo = monday(d), ps = places(), hotels = ps.filter(p => p.kind === 'hotel'), homes = ps.filter(p => p.kind !== 'hotel'), key = 'hotelwoche', o = { sun: '1', last: '4', home: homes[0]?.id || '', hotel: hotels.at(-1)?.id || '', n: '8', fill: true, ...await local.get(key) };
  if (!place(o.home)) o.home = homes[0]?.id || ''; if (!place(o.hotel)) o.hotel = hotels.at(-1)?.id || ''; const keep = () => local.set(key, o), set = k => v => { o[k] = v; keep(); drawD(); };
  const list = h('div'), daysOf = () => Array.from({ length: +o.last }, (_, i) => addDays(mo, i)), drawD = () => list.replaceChildren(...daysOf().map(x => { const a = apptsOn(x).filter(y => y.time && y.customerId); return h('div.item', {}, h('b.zeit', { style: { width: '104px' } }, weekday(x)), h('span', {}, a.length ? a.map(y => `${y.time} ${apptTitle(y)}`).join(', ') : h('span.muted', {}, 'noch kein fester Termin')), btn('Termin', 'plus', async () => { if (await apptDialog({ date: x })) drawD(); }, 'quiet')); })); drawD();
  const plan = async () => {
    if (!o.home || !o.hotel) return toast('Bitte Zuhause und Hotel auswählen.'); const ds = daysOf().filter(x => x >= today()); if (!ds.length) return toast('Diese Woche ist schon vorbei.');
    const out = new Map(), sun = addDays(mo, -1), busy = planned('');
    const T = x => ({ ...tourOf(x), startId: x === mo && o.sun !== '1' ? o.home : o.hotel, endId: x === ds.at(-1) ? o.home : o.hotel });
    // Tage mit festen Terminen zuerst, damit Kunden in deren Nähe nicht an einem anderen Tag landen
    for (const x of [...ds].sort((a, b) => stopsOf(T(b)).length - stopsOf(T(a)).length || a.localeCompare(b))) { const t = T(x); let l = stopsOf(t); if (o.fill) l = fill(l, t, pool(x, inTerr, busy), +o.n); l.forEach(s => s.c && busy.add(s.c.id)); out.set(x, [t, l]); }
    const recs = [...out.values()].map(([t, l]) => ['tours', { id: t.id, date: t.date, startId: t.startId, endId: t.endId, from: t.from, to: t.to, stops: pack(l) }]);
    if (o.sun === '1' && sun >= today() && !apptsOn(sun).some(a => a.title.startsWith('Anreise'))) recs.push(['appointments', { id: uid(), customerId: '', title: 'Anreise ' + place(o.hotel).name, date: sun, time: '', dur: 60, note: '' }]);
    await putAll(recs); const k = [...out.values()].reduce((a, [, l]) => a + l.filter(s => s.c).length, 0); toast(`${plural(ds.length, 'Tag', 'Tage')} mit ${plural(k, 'Kunden', 'Kunden')} geplant`); go('/kalender/woche/' + mo);
  };
  const pick = (l, k, kind) => h('div.row', { style: { 'flex-wrap': 'nowrap' } }, h('div', { style: { flex: 1 } }, select([['', 'Bitte wählen'], ...l.map(p => [p.id, p.name])], o[k], set(k), kind)), btn('Neu', 'plus', async () => { const p = await placeDialog(null, kind); if (p) { o[k] = p.id; await keep(); render(true); } }));
  return h('div.stack', {}, top('Hotelwoche planen', '/kalender/woche/' + mo), h('div.datenav.panel', {}, h('a.iconbtn', { href: '#/hotelwoche/' + addDays(mo, -7), 'aria-label': 'Woche zurück' }, icon('left')), h('div', {}, h('b', {}, `KW ${kw(mo)}`), h('small.muted', {}, `${fmt(mo)} bis ${fmt(addDays(mo, 4))}`)), h('input', { type: 'date', value: mo, 'aria-label': 'Woche wählen', onchange: e => e.target.value && go('/hotelwoche/' + e.target.value) }), h('a.iconbtn', { href: '#/hotelwoche/' + addDays(mo, 7), 'aria-label': 'Woche vor' }, icon('right'))),
    h('section.panel.stack', {}, h('div.grid2', {}, h('div.field', {}, h('span.lab', {}, 'Zuhause'), pick(homes, 'home', 'zuhause')), h('div.field', {}, h('span.lab', {}, 'Hotel'), pick(hotels, 'hotel', 'hotel'))),
      h('div.grid2', {}, h('div.field', {}, h('span.lab', {}, 'Anreise'), choice('Anreise', [['1', 'Sonntag'], ['0', 'Montag früh']], o.sun, set('sun'))), h('div.field', {}, h('span.lab', {}, 'Letzter Tag'), choice('Letzter Tag', [['3', 'Mittwoch'], ['4', 'Donnerstag'], ['5', 'Freitag']], o.last, set('last')))), h('small.muted', {}, 'Am letzten Tag endet die Tour zuhause.')),
    h('section.panel.stack', {}, h('h2', {}, 'Feste Termine'), list), h('section.panel.stack', {}, h('h2', {}, 'Auffüllen'), toggle('Tage automatisch mit Kunden auffüllen', o.fill, set('fill'), 'Überfällige zuerst, möglichst kurze Wege. Danach kannst du alles ändern.'), terrChips(() => { }), field('Kunden je Tag', h('div', { style: { width: '110px' } }, select(Array.from({ length: 7 }, (_, i) => [String(i + 4), String(i + 4)]), o.n, set('n'), 'Kunden je Tag')))),
    h('div.savebar', {}, btn('Woche planen', 'check', plan, 'primary big')));
}

/* ---------- Bausteine für Heute und die Akte ---------- */
export function todayPanel(redraw) {
  const d = today(), t = tourOf(d), l = stopsOf(t), whole = apptsOn(d).filter(a => !a.time), r = schedule(l, t);
  return h('section.panel.stack', {}, h('div.row.between', {}, h('h2', {}, 'Termine und Tour heute'), btn(l.length ? 'Tour öffnen' : 'Tour planen', 'route', () => go('/tour/' + d), 'quiet')), whole.map(a => apptRow(a, redraw)),
    l.length ? h('div', {}, r.rows.map((x, i) => h('a.stopp', { href: x.s.c ? '#/kunde/' + x.s.c.id : '#/tour/' + d, class: x.s.time != null ? 'fest' : '' }, h('span.nr', {}, zu(x.s.c?.id, d) ? icon('check') : i + 1), h('span.stopptext', {}, h('b', {}, x.s.c?.name || apptTitle(x.s.a)), h('small.muted', {}, [`${x.s.time != null ? '' : 'etwa '}${hm(x.begin)}`, x.s.c?.city, x.s.n].filter(Boolean).join(', ')), merkHint(x.s.c, d)), dayTag(x.s.c?.id, d)))) : whole.length ? null : h('p.muted', {}, 'Für heute ist nichts geplant.'));
}
export function customerDates(c, redraw) {
  const a = apptsOf(c.id).filter(x => x.date >= today()), ts = [...S.tours.values()].filter(t => t.date >= today() && t.stops?.some(s => s.c === c.id)).sort((x, y) => cmp(x.date, y.date));
  return h('section.panel', {}, h('div.row.between', {}, h('h2', {}, 'Termine'), h('div.row', { style: { gap: 0 } }, btn('Termin', 'plus', async () => { if (await apptDialog({ customerId: c.id })) redraw(); }, 'quiet'), btn('Zur Tour', 'route', async () => { await addToTour(c); redraw(); }, 'quiet'))),
    a.map(x => h('div.item', {}, h('button.stopptext', { type: 'button', onclick: act(async () => { if (await apptDialog(x)) redraw(); }) }, h('b', {}, `${weekday(x.date)}, ${fmt(x.date)}${x.time ? ', ' + x.time : ''}`), x.note && h('small.muted', {}, x.note)), h('button.iconbtn', { type: 'button', 'aria-label': 'In den Apple-Kalender', onclick: act(() => shareIcs(x)) }, icon('share')))), ts.map(t => h('div.item', {}, h('a', { href: '#/tour/' + t.date }, `Eingeplant in der Tour am ${fmt(t.date)}`))), !a.length && !ts.length ? h('p.muted', {}, 'Kein Termin geplant.') : null);
}
