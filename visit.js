import { h, icon, today, nowTime, fmt, fmtLong, kw, monday, addDays, addMonths, norm, cmp, debounce, uid, plural } from './util.js';
import { S, putAll, purge, local, contactsOf, visitsOf, documentsOf, followupsOf, filesOfVisit, RESULTS, VISIT_MODES, put } from './db.js';
import { btn, act, field, input, choice, toggle, customerPicker, searchList, pick, storeFiles, fileTile, shareFile, confirm, dialog, toast, select, territories, viewPdf } from './ui.js';
import { go, render, onLeave } from './main.js';
import { top } from './views.js';
import { docRow, docTitle as docTitleOf } from './orders.js';
import { merkPanels } from './merken.js';
import { isClosed, visitTag, beforeShare, lastContact, contactWatcher, saveContactData, showKartei } from './besuch.js';
import { reportVisits, reportPdf, reportName, metaLine } from './reports.js';

export async function chooseCustomer() {
  return h('div.stack', {}, top('Wen hast du besucht?', '/heute', btn('Neuer Kunde', 'plus', () => go('/kunde/neu/besuch'))), customerPicker(c => go('/besuch/neu/' + c.id), { focus: matchMedia('(pointer: fine)').matches }));
}
export async function visitForm(cid, vid) {
  let old = vid && S.visits.get(vid); if (old) cid = old.customerId; const c = S.customers.get(cid); if (!c || (vid && !old)) return h('div.panel.stack', {}, h('h1', {}, 'Diesen Eintrag gibt es nicht mehr'), btn('Zur Startseite', 'home', () => go('/heute')));
  if (vid) { const e = await local.get('draft:' + cid); if (e?.v?.id === vid) { vid = old = undefined; } } // angefangener Bericht, zu dem inzwischen ein Auftrag gespeichert ist
  const key = 'draft:' + (vid ? 'v' + vid : cid), saved = await local.get(key);
  // Ist der Besuch von heute schon angelegt (Zwischenstand oder Auftrag), geht es dort weiter statt mit einem zweiten Eintrag
  if (!vid && !saved) { const offen = visitsOf(cid).find(x => x.date === today() && !isClosed(x)); if (offen) return visitForm(null, offen.id); }
  const zu = old && isClosed(old);
  const v = saved?.v || { id: uid(), customerId: cid, date: today(), time: nowTime(), kind: 'besuch', contactId: '', contactName: '', result: '', isNew: false, demo: false, items: [], orderNo: '', note: '', internalNote: '', hideNote: false, contactPhone: '', contactEmail: '', closed: false, ...(old ? structuredClone(old) : {}) };
  const vor = !v.contactName && !v.contactId && !saved && !zu ? lastContact(cid) : null; if (vor) { v.contactId = vor.id; v.contactName = vor.name; v.contactPhone = vor.phone; v.contactEmail = vor.email; }
  const fu = saved?.fu || { date: '', text: '' }, doneF = new Set(saved?.doneF || []), ks = contactsOf(cid); let dirty = !!saved, done = false, saveContact = saved?.saveContact ?? true;
  const persist = async () => { later.cancel(); if (dirty && !done) await local.set(key, { cid, vid, v, fu, doneF: [...doneF], saveContact }); }, later = debounce(() => persist(), 350), ch = () => { dirty = true; later(); };
  onLeave(persist); const vis = () => { if (document.hidden) persist(); if (done || !note.isConnected) document.removeEventListener('visibilitychange', vis); }; 
  const set = k => x => { v[k] = x; ch(); };

  const person = id => { const k = S.contacts.get(id); return { phone: k?.phone || k?.mobile || '', email: k?.email || '' }; }; if (v.contactId && !v.contactPhone && !v.contactEmail) { const k = person(v.contactId); v.contactPhone = k.phone; v.contactEmail = k.email; }
  const watch = contactWatcher(cid, () => v.contactName, id => { if (id && !v.contactId && v.contactName) { v.contactId = id; ch(); } });
  const pf = input(v, 'contactPhone', { type: 'tel', change: ch, onchange: e => watch.changed('phone', e.target.value) }), ef = input(v, 'contactEmail', { type: 'email', autocapitalize: 'off', change: ch, onchange: e => watch.changed('email', e.target.value) }), setP = k => { pf.value = v.contactPhone = k.phone; ef.value = v.contactEmail = k.email; };
  const other = field('Name der Person', input(v, 'contactName', { change: () => { v.contactId = ''; ch(); }, autocapitalize: 'words' })), otherT = toggle('Beim Kunden als Ansprechpartner speichern', saveContact, x => { saveContact = x; ch(); });
  const showOther = b => { other.hidden = otherT.hidden = !b; }; const isOther = !v.contactId && (v.contactName || !ks.length); showOther(isOther);
  const cBox = ks.length ? choice('Ansprechpartner', [...ks.map(k => [k.id, k.name]), ['*', 'Andere Person']], v.contactId || (isOther ? '*' : ''), x => { v.contactId = x === '*' ? '' : x; v.contactName = x && x !== '*' ? S.contacts.get(x).name : ''; other.querySelector('input').value = ''; showOther(x === '*'); setP(person(v.contactId)); ch(); if (x === '*') other.querySelector('input').focus(); }) : null;

  const items = h('div'), drawI = () => items.replaceChildren(...v.items.map((it, n) => h('div.item', {}, h('span', {}, h('b', {}, it.name), it.sku && h('small.muted', {}, it.sku)), h('button.iconbtn', { type: 'button', 'aria-label': 'Menge verringern', onclick: () => { it.qty = Math.max(1, it.qty - 1); ch(); drawI(); } }, h('b', {}, '−')),
    h('input', { type: 'text', inputmode: 'numeric', value: it.qty, 'aria-label': 'Menge ' + it.name, onfocus: e => e.target.select(), oninput: e => { it.qty = Math.max(1, parseInt(e.target.value) || 1); ch(); } }), h('button.iconbtn', { type: 'button', 'aria-label': 'Menge erhöhen', onclick: () => { it.qty++; ch(); drawI(); } }, icon('plus')), h('button.iconbtn.danger', { type: 'button', 'aria-label': it.name + ' entfernen', onclick: () => { v.items.splice(n, 1); ch(); drawI(); } }, icon('x')))));
  drawI();
  const addItem = async () => { const p = await productPicker(); if (!p) return; const e = v.items.find(i => p.id ? i.productId === p.id : i.name === p.name); if (e) e.qty++; else v.items.push({ productId: p.id || '', sku: p.sku || '', name: p.name, qty: 1 }); ch(); drawI(); };

  const order = field('Auftragsnummer', input(v, 'orderNo', { inputmode: 'numeric', change: ch })); order.hidden = v.result !== 'bestellung';
  const note = input(v, 'note', { rows: 8, change: ch, placeholder: 'Tippe auf das Mikrofon der Tastatur und sprich deine Notiz.', class: 'note' }); document.addEventListener('visibilitychange', vis);
  const ph = h('div.files'), drawP = () => ph.replaceChildren(...filesOfVisit(v).map(f => fileTile(f, drawP))); drawP();
  const photo = async () => { const l = await pick('image/*'); if (!l.length) return; dirty = true; await persist(); await storeFiles(l, { customerId: cid, visitId: v.id, kind: 'foto', date: v.date, pending: true }); drawP(); };
  const fd = input(fu, 'date', { type: 'date', change: () => { ch(); fq.set(''); } }), base = () => today();
  const fq = choice('Wiedervorlage in', [['1w', '1 Woche'], ['2w', '2 Wochen'], ['1m', '1 Monat'], ['3m', '3 Monate'], ['6m', '6 Monate'], ['12m', '1 Jahr']], '', k => { const n = parseInt(k); fd.value = fu.date = !k ? '' : k.endsWith('w') ? addDays(base(), n * 7) : addMonths(base(), n); ch(); }, { optional: true });
  const open = followupsOf(cid).filter(f => !f.done);
  const belege = () => documentsOf(cid).filter(d => d.visitId === v.id), dl = h('div.list'); dl.replaceChildren(...belege().map(d => docRow(d)));
  const schreibe = type => async () => { await watch.flush(); dirty = true; await persist(); go(`/beleg/neu/${type}/${cid}/besuch/${v.id}`); };
  const fehlt = () => { const streng = v.kind === 'besuch' && v.result !== 'nicht'; return [!v.result && 'Ergebnis', streng && !v.contactName.trim() && 'Ansprechpartner', streng && !v.note.trim() && 'Infotext'].filter(Boolean); };
  const abschliessen = async () => {
    await watch.flush(); const f = fehlt(); if (f.length) return toast(`Zum Abschließen fehlt noch: ${f.join(', ')}.`); if (!v.date) return toast('Bitte ein Datum wählen.'); if (fu.text.trim() && !fu.date) return toast('Bitte ein Datum für die Wiedervorlage wählen.');
    watch.changed('phone', v.contactPhone || ''); watch.changed('email', v.contactEmail || ''); await watch.flush(); // vorgeschlagene Angaben, die noch nicht in der Kartei stehen
    const k = S.contacts.get(v.contactId), ds = belege(), o = { phone: '', email: '' }, ohneT = ![k?.phone, k?.mobile, c.phone, v.contactPhone, ...ds.map(d => d.phone)].some(Boolean), ohneM = ![k?.email, c.email, v.contactEmail, ...ds.map(d => d.email)].some(Boolean);
    const ok = await dialog('Bericht eingetragen?', h('div.stack', {}, h('p', {}, h('b', {}, c.name), h('br'), [RESULTS[v.result], v.contactName.trim(), ...ds.map(d => docTitleOf(d))].filter(Boolean).join(', ')), v.note.trim() ? h('p.pre.muted', {}, v.note.trim().length > 220 ? v.note.trim().slice(0, 220) + ' …' : v.note.trim()) : null,
      ohneT || ohneM ? h('p', {}, `Für ${v.contactName.trim() || 'diesen Kunden'} ${ohneT && ohneM ? 'fehlen noch Telefonnummer und E-Mail-Adresse' : ohneT ? 'fehlt noch eine Telefonnummer' : 'fehlt noch eine E-Mail-Adresse'}. Wenn du sie hast, trage sie hier ein, sie kommt gleich in die Kundenkartei.`) : null, ohneT ? field('Telefonnummer (freiwillig)', input(o, 'phone', { type: 'tel' })) : null, ohneM ? field('E-Mail-Adresse (freiwillig)', input(o, 'email', { type: 'email', autocapitalize: 'off' })) : null), [['Noch nicht', false], ['Ja, Besuch abschließen', true, 'primary']]); if (!ok) return;
    for (const [kind, f] of [['phone', 'contactPhone'], ['email', 'contactEmail']]) if (o[kind].trim()) { v[f] = o[kind].trim(); const id = await saveContactData(cid, v.contactName, kind, v[f], v.contactName.trim() && (v.contactId || saveContact) ? 'person' : 'kunde'); if (id) v.contactId = id; }
    await save(true);
  };
  const save = async closed => {
    await watch.flush(); if (closed && fehlt().length) return toast(`Es fehlt noch: ${fehlt().join(', ')}.`); v.closed = closed; if (!v.date) return toast('Bitte ein Datum wählen.'); if (fu.text.trim() && !fu.date) return toast('Bitte ein Datum für die Wiedervorlage wählen.');
    const list = []; v.contactName = v.contactName.trim(); if (v.result !== 'bestellung') v.orderNo = ''; v.orderNo = v.orderNo.trim();
    if (!v.contactId && v.contactName && saveContact) { const k = contactsOf(cid).find(x => norm(x.name) === norm(v.contactName)); if (k) v.contactId = k.id; else { v.contactId = uid(); list.push(['contacts', { id: v.contactId, customerId: cid, name: v.contactName, role: '', phone: '', mobile: '', email: '', note: '', order: ks.length }]); } }
    list.push(['visits', v]); if (fu.date) list.push(['followups', { customerId: cid, visitId: v.id, date: fu.date, text: fu.text.trim(), done: false }]);
    for (const id of doneF) if (S.followups.has(id)) list.push(['followups', { id, done: true, doneAt: today() }]);
    for (const f of filesOfVisit(v)) list.push(['files', { ...f, pending: false, date: v.date }]);
    await putAll(list); done = true; later.cancel(); document.removeEventListener('visibilitychange', vis); await local.del(key); toast(closed ? zu ? 'Änderungen gespeichert' : `${c.name}: Besuch abgeschlossen` : 'Zwischenstand gespeichert, der Besuch ist noch offen'); location.replace(vid && zu ? '#/kunde/' + cid : '#/heute');
  };
  const discard = async () => {
    if (dirty && !await confirm('Eingaben verwerfen?', 'Alles, was du hier eingetragen hast, geht verloren.', 'Verwerfen', true)) return;
    done = true; later.cancel(); await purge(filesOfVisit(v).filter(f => f.pending).map(f => ['files', f.id])); await local.del(key); go('/kunde/' + cid);
  };
  const sec = (t, ...x) => h('section.panel.stack', {}, t && h('h2', {}, t), x), merk = merkPanels(cid, { date: v.date || today(), order: type => schreibe(type)() });
  return h('div.stack', {}, top(c.name, '/kunde/' + cid, old ? visitTag(old) : null, btn('Kartei ansehen', 'people', () => showKartei(cid))), c.visitHint || c.visitMode ? h('p.hinweis', {}, [VISIT_MODES[c.visitMode], c.visitHint].filter(Boolean).join('. ')) : null, zu ? null : merk.top,
    sec('', h('div.grid2', {}, choice('Kontaktart', [['besuch', 'Besuch'], ['telefon', 'Telefon']], v.kind, set('kind')), h('div.row', { style: { 'flex-wrap': 'nowrap' } }, input(v, 'date', { type: 'date', change: ch, 'aria-label': 'Datum' }), input(v, 'time', { type: 'time', change: ch, 'aria-label': 'Uhrzeit' }))), cBox && h('div.field', {}, h('span.lab', {}, 'Ansprechpartner'), cBox), vor?.from ? h('small.muted', {}, `${v.contactName} ist vom ${vor.from.replace(/^letzter /, 'letzten ').replace(/^letztes /, 'letzten ')} übernommen. Du kannst das ändern.`) : null, other, h('div.grid2', {}, field('Telefon', pf), field('E-Mail', ef)), otherT),
    sec('Ergebnis', choice('Ergebnis', Object.entries(RESULTS), v.result, x => { v.result = x; order.hidden = x !== 'bestellung'; ch(); }, { cls: 'four' }), order, h('div.row', { style: { gap: '32px' } }, toggle('Neukunde', v.isNew, set('isNew')), toggle('Demo gezeigt', v.demo, set('demo')))),
    sec('Auftrag und Angebot', h('div.grid2', {}, btn('Auftrag schreiben', 'plus', schreibe('auftrag')), btn('Angebot schreiben', 'plus', schreibe('angebot'))), belege().length ? dl : h('small.muted', {}, 'Deine Eingaben hier bleiben erhalten. Nach dem Speichern kommst du zurück zu diesem Bericht.')),
    sec('Infotext für den Tagesbericht', field('Steht wortwörtlich im Tagesbericht', note), h('details', { open: !!v.internalNote }, h('summary', { style: { padding: '10px 0', cursor: 'pointer' } }, 'Interne Notiz, die nie im Bericht steht'), input(v, 'internalNote', { rows: 3, change: ch, 'aria-label': 'Interne Notiz' }))),
    sec('Produkte und Menge', items, h('div', {}, btn('Produkt hinzufügen', 'plus', addItem))), sec('Fotos', ph, h('div', {}, btn('Foto aufnehmen oder auswählen', 'camera', photo))),
    merk.bottom, sec('Wiedervorlage', open.length ? h('div', {}, open.map(f => toggle(`Erledigt: ${fmt(f.date)} ${f.text || ''}`, doneF.has(f.id), x => { x ? doneF.add(f.id) : doneF.delete(f.id); ch(); }))) : null, fq, h('div.grid2', {}, field('Neue Wiedervorlage am', fd), field('Worum geht es?', input(fu, 'text', { change: ch })))),
    vid ? h('div', {}, btn('Bericht löschen', 'trash', async () => { if (await confirm('Bericht löschen?', 'Der Bericht und seine Fotos werden endgültig gelöscht.', 'Löschen', true)) { done = true; later.cancel(); await local.del(key); await purge([['visits', vid], ...filesOfVisit(v).map(f => ['files', f.id])]); go('/kunde/' + cid); } }, 'quiet danger')) : null,
    h('div.savebar', {}, btn('Verwerfen', '', discard), zu ? btn('Wieder öffnen', 'edit', () => save(false)) : btn('Zwischenspeichern', 'file', () => save(false)), zu ? btn('Änderungen speichern', 'check', () => save(true), 'primary big') : btn('Besuch abschließen', 'check', abschliessen, 'primary big')));
}
export function productPicker() {
  const n = {}; for (const v of S.visits.values()) for (const i of v.items || []) if (i.productId) n[i.productId] = (n[i.productId] || 0) + 1;
  const all = [...S.products.values()].map(p => ({ p, s: norm([p.sku, p.name, p.group].join(' ')) + ' ' + String(p.sku).replace(/\D/g, '') })).sort((a, b) => (n[b.p.id] || 0) - (n[a.p.id] || 0) || cmp(a.p.name, b.p.name)); let typed = '';
  return dialog('Produkt auswählen', close => {
    let el; el = searchList('Name oder Artikelnummer', w => { const r = all.filter(x => w.every(y => x.s.includes(y))).map(x => x.p); typed = el?.querySelector('input').value.trim() || ''; return typed ? [...r, { free: typed }] : r; },
      p => p.free ? h('button.line', { type: 'button', onclick: () => close({ name: p.free }) }, h('span', {}, h('b', {}, `"${p.free}" so übernehmen`), h('small.muted', {}, 'ohne es bei den Produkten anzulegen'))) : h('button.line', { type: 'button', onclick: () => close(p) }, h('span', {}, h('b', {}, p.name), h('small.muted', {}, [p.sku, p.group].filter(Boolean).join(', ')))), { focus: true });
    return h('div.stack', {}, el, all.length ? null : h('p.muted', {}, 'Noch keine Produkte angelegt. Du kannst den Namen einfach eintippen.'));
  });
}

/* ---------- Tages- und Wochenbericht ---------- */
export async function report(kind, date) {
  const from = kind === 'woche' ? monday(date) : date, to = kind === 'woche' ? addDays(from, 6) : date, step = kind === 'woche' ? 7 : 1; let terr = '', vs, pdf;
  const box = h('div'), make = () => { pdf = reportPdf(vs, kind, from, to); pdf.catch(() => { }); };
  const draw = () => {
    vs = reportVisits(from, to, terr); share.disabled = view.disabled = !vs.length; if (!vs.length) return box.replaceChildren(h('div.panel', {}, h('p.muted', {}, kind === 'woche' ? 'In dieser Woche ist noch nichts erfasst.' : 'An diesem Tag ist noch nichts erfasst.')));
    make();
    box.replaceChildren(h('div.panel', {}, h('h2', {}, plural(vs.length, 'Eintrag', 'Einträge')), vs.map(v => { const c = S.customers.get(v.customerId) || {}, note = h('p.pre', { class: v.hideNote ? 'muted' : '' }, v.hideNote ? 'Notiz steht nicht im Bericht.' : v.note || 'Ohne Notiz'); return h('div.eintrag', {}, h('header', {}, kind === 'woche' && h('b', {}, fmt(v.date)), h('b', {}, c.name), h('span', {}, c.city), visitTag(v), h('span.muted', {}, [v.contactName, metaLine(v), v.orderNo && 'Auftrag ' + v.orderNo].filter(Boolean).join(', ')), h('a.iconbtn', { href: '#/besuch/' + v.id, 'aria-label': 'Bericht bearbeiten' }, icon('edit'))), note, v.note ? toggle('Notiz im Bericht zeigen', !v.hideNote, async x => { await put('visits', { id: v.id, hideNote: !x }); draw(); }) : null); })));
  };
  const nav = d => go(`/bericht/${kind}/${d}`), name = () => reportName(kind, from).replace('.pdf', terr ? `_${S.territories.get(terr).name}.pdf` : '.pdf');
  const share = btn('PDF teilen', 'share', async () => { if (!await beforeShare(from, to)) return; if (await shareFile(await pdf, name(), 'application/pdf')) toast('Bericht übergeben'); }, 'primary big');
  const view = btn('PDF ansehen', 'eye', async () => { const b = h('div.viewer'), d = await pdf; setTimeout(() => viewPdf(d, b).catch(() => { b.textContent = 'Die Vorschau klappt auf diesem Gerät nicht.'; }), 40); await dialog(name(), b, [], 'large'); }, 'big');
  draw();
  return h('div.stack', {}, top(kind === 'woche' ? 'Wochenbericht' : 'Tagesbericht'), h('div.row.between', {}, choice('Zeitraum', [['tag', 'Tag'], ['woche', 'Woche']], kind, k => go(`/bericht/${k}/${date}`)), territories().length ? h('div', { style: { width: '220px' } }, select([['', 'Alle Gebiete'], ...territories().map(t => [t.id, t.name])], '', x => { terr = x; draw(); }, 'Gebiet')) : null),
    h('div.panel.datenav', {}, h('button.iconbtn', { type: 'button', 'aria-label': 'Früher', onclick: act(() => nav(addDays(date, -step))) }, icon('left')), h('div', {}, h('b', {}, kind === 'woche' ? `Kalenderwoche ${kw(from)}` : fmtLong(date)), h('small.muted', {}, kind === 'woche' ? `${fmt(from)} bis ${fmt(to)}` : 'Kalenderwoche ' + kw(date))), h('input', { type: 'date', value: date, 'aria-label': 'Datum wählen', onchange: e => e.target.value && nav(e.target.value) }), h('button.iconbtn', { type: 'button', 'aria-label': 'Später', onclick: act(() => nav(addDays(date, step))) }, icon('right'))),
    box, h('div.savebar', {}, view, share));
}
