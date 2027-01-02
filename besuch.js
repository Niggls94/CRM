/* Besuche abschließen, an offene erinnern, Ansprechpartner vorschlagen, Kontaktdaten übernehmen und die Kartei neben dem Bericht zeigen */
import { h, icon, today, nowTime, fmt, weekday, addDays, plural, uid } from './util.js';
import { S, putAll, local, blob, info, setting, contactsOf, visitsOf, filesOf, phoneKey, VISIT_MODES, KINDS } from './db.js';
import { btn, act, dialog, pdfPane, fileTile } from './ui.js';
import { go } from './main.js';
import { tel } from './views.js';
import { metaLine, itemsText } from './reports.js';
import { docsOf, docTitle, money, totals, TYPES } from './orders.js';
import { samePerson } from './oldorders.js';
import { historyPanel } from './historie.js';
import { tourOf, stopsOf } from './tours.js';
import { shell } from './blatt.js';
import { softTag } from './umsatz.js';

/* ---------- Abgeschlossen oder offen ---------- */
/** Berichte aus früheren App-Versionen haben keine Angabe und gelten als abgeschlossen. */
export const isClosed = v => v.closed !== false;
export const visitTag = v => isClosed(v) ? h('span.fertig', {}, icon('check'), 'Abgeschlossen') : h('span.offen', {}, 'Noch offen');
export const visitOn = (cid, d) => visitsOf(cid).filter(v => v.date === d).sort((a, b) => isClosed(a) - isClosed(b))[0];
export const dayTag = (cid, d) => { const v = cid && visitOn(cid, d); return v ? visitTag(v) : null; };
/** Alles, was an diesem Tag noch fehlt: offene Berichte, angefangene Eingaben und geplante Kunden ohne Bericht. */
export async function openItems(from, to = from) {
  const t = today(), out = [], dr = (await local.drafts()).filter(d => S.customers.has(d.cid)), has = new Set();
  for (const v of S.visits.values()) if (v.date >= from && v.date <= to) { has.add(v.customerId + v.date); if (!isClosed(v) && S.customers.has(v.customerId)) out.push({ c: S.customers.get(v.customerId), date: v.date, what: dr.some(d => !d.doc && d.v?.id === v.id) ? 'Bericht angefangen' : v.note ? 'Bericht nicht abgeschlossen' : 'Bericht fehlt noch', to: '/besuch/' + v.id }); }
  for (const d of dr) { const day = d.doc ? d.d?.date : d.v?.date; if (!day || day < from || day > to) continue; if (d.doc) out.push({ c: S.customers.get(d.cid), date: day, what: `${TYPES[d.type]} angefangen`, to: d.vid ? '/beleg/' + d.vid : `/beleg/neu/${d.type}/${d.cid}` }); else if (!d.vid && !S.visits.has(d.v.id)) { has.add(d.cid + day); out.push({ c: S.customers.get(d.cid), date: day, what: 'Bericht angefangen', to: '/besuch/neu/' + d.cid }); } }
  for (let d = from; d <= to && d <= t; d = addDays(d, 1)) for (const s of stopsOf(tourOf(d))) if (s.c && !has.has(s.c.id + d)) { has.add(s.c.id + d); out.push({ c: s.c, date: d, what: 'War geplant, noch kein Bericht', to: '/besuch/neu/' + s.c.id, plan: true }); }
  return out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
}
const openList = (l, close) => h('div.list', {}, l.map(x => h('button.line', { type: 'button', onclick: () => { close?.(); go(x.to); } }, h('span', {}, h('b', {}, x.c.name), h('small.muted', {}, [x.date !== today() && `${weekday(x.date)}, ${fmt(x.date)}`, x.what].filter(Boolean).join(': '))), icon('right'))));
/** Fragt vor dem Teilen eines Berichts nach, wenn noch etwas offen ist. */
export async function beforeShare(from, to) {
  const l = await openItems(from, to < today() ? to : today()); if (!l.length) return true;
  return await dialog('Da ist noch etwas offen', close => h('div.stack', {}, h('p', {}, `${plural(l.length, 'Kunde ist', 'Kunden sind')} noch nicht abgeschlossen. Tippe einen an, um den Bericht zu ergänzen.`), openList(l, () => close(false))), [['Zurück', false], ['Trotzdem weiter', true, 'primary']]) === true;
}
/** Ab einer Stunde vor Feierabend */
export const isLate = () => { const [hh, mm] = setting('work').to.split(':').map(Number); return nowTime() >= `${String(Math.max(0, hh - 1)).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; };
/** Erinnerung auf der Startseite: Offenes von früheren Tagen immer, Heutiges ab einer Stunde vor Feierabend. */
export async function openPanel() {
  const t = today(), spaet = isLate();
  const l = [...(await openItems(addDays(t, -14), addDays(t, -1))).filter(x => !x.plan), ...(spaet ? await openItems(t) : [])]; if (!l.length) return null;
  return h('section.panel.stack.fehlt', {}, h('h2', {}, icon('bell'), `${plural(l.length, 'Besuch ist', 'Besuche sind')} noch nicht abgeschlossen`), openList(l));
}

/* ---------- Ansprechpartner ---------- */
/** Wer war zuletzt dabei? Der neuere von letztem Besuch und letztem Beleg. */
export function lastContact(cid) {
  const l = []; for (const v of visitsOf(cid)) if (v.contactName) l.push({ d: v.date, at: v.createdAt, name: v.contactName, id: v.contactId, phone: v.contactPhone, email: v.contactEmail, from: `letzter ${v.kind === 'telefon' ? 'Kontakt' : 'Besuch'} am ${fmt(v.date)}` });
  for (const d of docsOf(cid)) if (d.contactName) l.push({ d: d.date, at: d.createdAt, name: d.contactName, phone: d.phone, email: d.email, from: `letzte${d.type === 'auftrag' ? 'r Auftrag' : 's Angebot'} vom ${fmt(d.date)}` });
  const x = l.sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : b.at - a.at)[0], ks = contactsOf(cid); if (!x) return ks.length === 1 ? { id: ks[0].id, name: ks[0].name, phone: ks[0].phone || ks[0].mobile || '', email: ks[0].email || '', from: '' } : null;
  const k = ks.find(y => y.id === x.id) || ks.find(y => samePerson(y.name, x.name)); return { id: k?.id || '', name: k?.name || x.name.trim(), phone: k?.phone || k?.mobile || x.phone || '', email: k?.email || x.email || '', from: x.from };
}
const parts = s => String(s || '').split(/[,;]/).map(x => x.trim()).filter(Boolean), nein = new Set();
const known = (kind, cid) => { const c = S.customers.get(cid), ks = contactsOf(cid); return kind === 'phone' ? [c.phone, ...parts(c.phoneMore), ...ks.flatMap(k => [k.phone, k.mobile])].filter(Boolean).map(x => phoneKey(x) || x.replace(/\D/g, '')) : [c.email, ...parts(c.emailMore), ...ks.map(k => k.email)].filter(Boolean).map(x => x.toLowerCase().trim()); };
const keyOf = (kind, v) => kind === 'phone' ? phoneKey(v) || v.replace(/\D/g, '') : v.toLowerCase().trim();
const valid = (kind, v) => kind === 'phone' ? v.replace(/\D/g, '').length >= 5 : /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v);
/** Speichert Telefon oder E-Mail beim Ansprechpartner oder beim Kunden, ohne Vorhandenes zu überschreiben. */
export async function saveContactData(cid, name, kind, value, target) {
  const c = S.customers.get(cid), v = value.trim(); if (!v || known(kind, cid).includes(keyOf(kind, v))) return '';
  const more = kind === 'phone' ? 'phoneMore' : 'emailMore', toCustomer = () => putAll([['customers', c[kind] ? { id: cid, [more]: [...parts(c[more]), v].join(', ') } : { id: cid, [kind]: v }]]);
  if (target !== 'person' || !name?.trim()) { await toCustomer(); return ''; }
  const ks = contactsOf(cid), k = ks.find(x => samePerson(x.name, name)), mobil = kind === 'phone' && /^(\+49|0049|0)\s*\(?0?\)?\s*1[567]/.test(v.replace(/[\s/-]/g, '')), slots = kind === 'email' ? ['email'] : mobil ? ['mobile', 'phone'] : ['phone', 'mobile'];
  if (!k) { const id = uid(); await putAll([['contacts', { id, customerId: cid, name: name.trim(), role: '', phone: '', mobile: '', email: '', note: '', order: ks.length, [slots[0]]: v }]]); return id; }
  const s = slots.find(x => !k[x]); if (s) await putAll([['contacts', { id: k.id, [s]: v }]]); else await toCustomer(); return k.id;
}
/** Fragt gleich nach dem Eintippen, ob eine neue Telefonnummer oder E-Mail-Adresse in die Kartei soll. */
export function contactWatcher(cid, getName, onSaved = () => { }) {
  const pend = new Map(); let t, busy = null;
  const ask = async () => {
    for (const [kind, raw] of [...pend]) {
      pend.delete(kind); const v = raw.trim(), c = S.customers.get(cid), id = cid + kind + keyOf(kind, v); if (!c || !v || !valid(kind, v) || nein.has(id) || known(kind, cid).includes(keyOf(kind, v))) continue;
      const name = (getName() || '').trim(), k = name && contactsOf(cid).find(x => samePerson(x.name, name));
      const r = await dialog('In Kundenkartei übernehmen?', close => h('div.stack', {}, h('p', {}, kind === 'phone' ? 'Diese Telefonnummer' : 'Diese E-Mail-Adresse', ' ist noch nicht gespeichert: ', h('b', {}, v)), name ? btn(k ? `Ja, bei ${k.name}` : `Ja, bei ${name} als neuem Ansprechpartner`, 'check', () => close('person'), 'primary wide') : null, btn(name ? 'Ja, allgemein beim Kunden' : 'Ja, übernehmen', name ? 'people' : 'check', () => close('kunde'), name ? 'wide' : 'primary wide'), btn('Nein, nur hier verwenden', 'x', () => close('nein'), 'quiet wide')));
      if (r === 'person' || r === 'kunde') await onSaved(await saveContactData(cid, name, kind, v, r), kind); else nein.add(id);
    }
  };
  const flush = async () => { clearTimeout(t); while (busy) await busy; if (pend.size) { busy = ask(); try { await busy; } finally { busy = null; } } };
  return { changed: (kind, v) => { pend.set(kind, v); clearTimeout(t); t = setTimeout(() => flush().catch(e => console.warn(e)), 180); }, flush };
}

/* ---------- Kartei neben dem Bericht ---------- */
export function showKartei(cid) {
  const c = S.customers.get(cid); let pane = null; const s = shell('Kundenkartei', { onEnd: () => pane?.stop?.() }), name = s.name; let pos = 0;
  const showDoc = async (d, f) => {
    pos = s.box.firstChild?.scrollTop || 0; const id = d ? d.fileId : f.id, data = id && await blob(id), t = d ? docTitle(d) : f.name; name.textContent = t; pane?.stop?.(); pane = data ? pdfPane(async () => data.slice(0)) : null;
    s.box.replaceChildren(h('div.karteidoc', {}, h('div', {}, btn('Zurück zur Kartei', 'back', draw, 'quiet')), d ? h('p.muted', {}, [fmt(d.date), d.contactName, money(totals(d).net) + ' € netto'].filter(Boolean).join(', ')) : null, pane || h('div', {}, h('p.muted', {}, 'Das PDF fehlt auf diesem Gerät. Das sind die Artikel:'), (d?.items || []).map(i => h('p', {}, `${i.qty} × ${i.name}`)))));
  };
  function draw() {
    pane?.stop?.(); pane = null; name.textContent = c.name; const i = info(c), ks = contactsOf(cid), docs = docsOf(cid), vs = visitsOf(cid), fs = filesOf(cid).filter(f => !f.docId && !f.visitId), num = [c.phone, ...parts(c.phoneMore)].filter(Boolean), line = (k, v) => v && h('div', {}, h('dt', {}, k), h('dd', {}, v));
    const el = h('div.karteiseite', {}, h('section.panel.stack', {}, h('div', {}, h('b', {}, c.name), c.name2 && h('p', {}, c.name2), h('p.muted', {}, [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')), softTag(c)), c.visitHint || c.visitMode ? h('p.hinweis', { style: { margin: 0 } }, [VISIT_MODES[c.visitMode], c.visitHint].filter(Boolean).join('. ')) : null,
        h('dl.facts', { style: { margin: 0 } }, line('Kundennummer', c.number), line('Letzter Besuch', fmt(i.visit)), line('Letzter Vorgang', fmt(i.act)), line('Telefon', num.length > 0 && num.map(n => h('a', { href: tel(n), style: { display: 'block' } }, n))), line('E-Mail', [c.email, c.emailMore].filter(Boolean).join(', ')))),
      h('section.panel', {}, h('h2', {}, 'Angebote und Aufträge'), docs.length ? docs.map(d => h('button.line', { type: 'button', onclick: act(() => showDoc(d)) }, h('span', {}, h('b', {}, docTitle(d)), h('small.muted', {}, [fmt(d.date), d.items.slice(0, 3).map(x => `${x.qty} × ${x.name}`).join(', ')].filter(Boolean).join(': '))), h('span.state', {}, money(totals(d).net) + ' €'))) : h('p.muted', {}, 'Noch keine in der App.')),
      historyPanel(c), h('section.panel', {}, h('h2', {}, 'Ansprechpartner'), ks.length ? ks.map(k => h('div.item', {}, h('span', {}, h('b', {}, k.name), h('small.muted', {}, [k.role, k.phone, k.mobile, k.email].filter(Boolean).join(', ')), k.note && h('small.pre', {}, k.note)))) : h('p.muted', {}, 'Noch niemand eingetragen.')),
      c.notes && h('section.panel', {}, h('h2', {}, 'Notizen'), h('p.pre', {}, c.notes)),
      h('section.panel', {}, h('h2', {}, 'Besuche'), vs.length ? vs.slice(0, 60).map(v => h('div.eintrag', {}, h('header', {}, h('b', {}, fmt(v.date)), h('span', {}, metaLine(v)), v.contactName && h('span.muted', {}, v.contactName)), v.result === 'bestellung' && v.items?.length ? h('p', {}, itemsText(v)) : null, v.note && h('p.pre', {}, v.note), v.internalNote && h('p.pre.muted', {}, 'Intern: ' + v.internalNote))) : h('p.muted', {}, 'Noch kein Besuch erfasst.')),
      fs.length ? h('section.panel', {}, h('h2', {}, 'Dateien'), h('div.files', {}, fs.map(f => f.mime === 'application/pdf' ? h('button.file', { type: 'button', onclick: act(() => showDoc(null, f)) }, icon('file'), h('span', {}, h('b', {}, f.name), h('small.muted', {}, `${KINDS[f.kind]}, ${fmt(f.date)}`))) : fileTile(f, draw)))) : null);
    // Links innerhalb der App bleiben in diesem Fenster, damit der Bericht offen bleibt
    el.addEventListener('click', e => { const a = e.target.closest('a[href^="#"]'); if (!a) return; e.preventDefault(); const m = a.getAttribute('href').match(/^#\/beleg\/([\w-]+)$/), d = m && S.documents.get(m[1]); if (d) act(() => showDoc(d))(e); });
    s.box.replaceChildren(el); el.scrollTop = pos;
  }
  draw();
}
