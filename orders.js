/* Angebote und Aufträge: Preise, Formular, Unterschrift, PDF nach Vorlage, Ablage beim Kunden und im Tagesbericht */
import { h, icon, today, nowTime, fmt, uid, norm, cmp, plural, debounce, safeName } from './util.js';
import { S, put, putAll, purge, local, blob, setting, setSetting, contactsOf, visitsOf, documentsOf, sheetsOf } from './db.js';
import { btn, act, field, input, choice, select, toggle, empty, customerPicker, searchList, shareFile, confirm, dialog, toast, pick, viewPdf } from './ui.js';
import { go, render, onLeave } from './main.js';
import { top } from './views.js';
import { viaPanel, VIA } from './einnahmen.js';
import { takeItem, merkDone } from './merken.js';
import { sheetBtn, sheetPicker, showSheets } from './blatt.js';
import { lastContact, contactWatcher, showKartei } from './besuch.js';
import { orderHint } from './sync.js';
import { Pdf, loadFonts, wrap } from './pdf.js';

export const FREI_AB = 500;
export const TYPES = { auftrag: 'Auftrag', angebot: 'Angebot' };
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
/** "1.234,50", "43,9" oder "43.9" als Zahl; leer oder unlesbar ergibt null. */
export const dec = s => {
  let t = String(s ?? '').replace(/[€%\s]/g, ''); if (t === '') return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : null;
};
export const money = n => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const unit = n => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
/** Staffelpreis: höchste erreichte Staffel; unter der kleinsten gilt deren Preis. */
export function tierPrice(tiers, qty) {
  if (!tiers?.length) return null;
  const t = [...tiers].sort((a, b) => a[0] - b[0]); let p = t[0][1];
  for (const [min, price] of t) if (qty >= min) p = price;
  return p;
}
const priceOf = it => it.manual ? dec(it.price) : tierPrice(it.tiers, it.qty);
const discOf = s => Math.min(100, dec(s) || 0);
export function totals(d) {
  const lines = d.items.map(it => { const p = priceOf(it), rab = discOf(it.disc); return { ...it, unitPrice: p, rab, net: p == null ? null : r2(it.qty * p * (1 - rab / 100)) }; });
  const sub = r2(lines.reduce((a, l) => a + (l.net || 0), 0)), rab = discOf(d.disc), off = r2(sub * rab / 100), net = d.fixNet != null ? d.fixNet : r2(sub - off);
  const frei = d.delivery === 'frei' || (d.delivery !== 'unfrei' && net >= FREI_AB);
  return { lines, sub, rab, off, net, frei };
}
const docs = () => [...S.documents.values()];
export const docsOf = cid => documentsOf(cid).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
export const docTitle = d => d.type === 'auftrag' ? d.via === 'zentrale' && !d.no ? ['Nachbestellung', d.ref].filter(Boolean).join(' ') : `Auftrag ${d.no || d.ref || 'ohne Nummer'}` : ['Angebot', d.ref].filter(Boolean).join(' ');
/** Eingelesene Altbelege zählen nur mit, wenn ihre Nummer zur laufenden Reihe passt. */
export const nextNo = () => Math.max(setting('nextOrderNo') || 350, ...docs().filter(d => d.type === 'auftrag' && (!d.imported || +d.no < (setting('nextOrderNo') || 350) + 500)).map(d => (parseInt(d.no) || 0) + 1));
const addrOf = c => ({
  ship: c.shipStreet || c.shipCity || c.shipName ? { name: c.shipName || c.name, name2: '', street: c.shipStreet || '', zip: c.shipZip || '', city: c.shipCity || '' } : { name: c.name, name2: c.name2 || '', street: c.street || '', zip: c.zip || '', city: c.city || '' },
  bill: { name: c.name, name2: c.name2 || '', street: c.street || '', zip: c.zip || '', city: c.city || '' }
});
const sameAddr = (a, b) => ['name', 'name2', 'street', 'zip', 'city'].every(k => (a[k] || '').trim() === (b[k] || '').trim());

export const docRow = (d, withName) => {
  const c = S.customers.get(d.customerId);
  return h('a.line', { href: '#/beleg/' + d.id }, h('span', {}, h('b', {}, docTitle(d), withName ? ', ' + (c?.name || '') : ''), h('small.muted', {}, [fmt(d.date), d.items.length > 0 && plural(d.items.length, 'Position', 'Positionen'), d.via === 'zentrale' && 'über Zentrale', d.signature && 'unterschrieben'].filter(Boolean).join(', '))), h('span.state', {}, money(totals(d).net) + ' €'));
};

/* ---------- Liste ---------- */
let lf = '';
export async function documents() {
  const list = h('div.list'), draw = () => {
    const r = docs().filter(d => (!lf || d.type === lf) && S.customers.has(d.customerId)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    if (r.length) list.replaceChildren(...r.map(d => docRow(d, true))); else list.replaceChildren(empty('Noch nichts erfasst.'));
  }; draw();
  return h('div.stack', {}, top('Angebote und Aufträge', '/mehr'),
    h('div.grid2', {}, btn('Neuer Auftrag', 'plus', () => go('/beleg/kunde/auftrag'), 'primary big'), btn('Neues Angebot', 'plus', () => go('/beleg/kunde/angebot'), 'big')), h('div.row', {}, btn('Nachbestellung eintragen', 'file', () => go('/nachbestellung')), btn('Alte Belege einlesen', 'file', () => go('/altbelege'))),
    choice('Art', [['', 'Alle'], ['auftrag', 'Aufträge'], ['angebot', 'Angebote']], lf, v => { lf = v; draw(); }), list);
}
export async function chooseDocCustomer(type) {
  return h('div.stack', {}, top(`${TYPES[type]} für wen?`, '/belege'), customerPicker(c => go(`/beleg/neu/${type}/${c.id}`), { focus: matchMedia('(pointer: fine)').matches }));
}

/* ---------- Formular ---------- */
export const newDoc = (type, cid, visitId) => docForm(type, cid, null, visitId);
export const editDoc = id => S.documents.get(id)?.imported ? oldDoc(S.documents.get(id)) : docForm(null, null, id);
/** Eingelesener Altbeleg: Das Original-PDF bleibt unverändert, deshalb nur ansehen, teilen oder löschen. */
async function oldDoc(d) {
  const c = S.customers.get(d.customerId), t = totals(d), box = h('div.viewer'), data = d.fileId && await blob(d.fileId);
  if (d.fileId) setTimeout(() => data ? viewPdf(data, box).catch(() => { box.textContent = 'Die Vorschau klappt auf diesem Gerät nicht.'; }) : box.replaceChildren('Der Inhalt dieser Datei fehlt auf diesem Gerät.'), 40);
  return h('div.stack', {}, top(`${docTitle(d)}, ${c?.name || ''}`, '/kunde/' + d.customerId), h('p.muted', {}, d.fileId ? `Eingelesener Beleg vom ${fmt(d.date)}. Das Original bleibt unverändert.` : `Von Hand eingetragen, ${fmt(d.date)}`),
    h('section.panel', {}, h('h2', {}, d.fixNet != null ? `Netto ${money(t.net)} €` : 'Artikel'), t.lines.length ? t.lines.map(l => h('div.item', {}, h('span', {}, h('b', {}, `${l.qty} × ${l.name}`), h('small.muted', {}, [l.sku, l.extra, `je ${unit(l.unitPrice || 0)} €`].filter(Boolean).join(', '))), h('b', {}, money(l.net || 0) + ' €'))) : h('p.muted', {}, d.fileId ? 'Keine Artikel erkannt.' : 'Ohne Artikel eingetragen.'), t.lines.length ? h('div.row.between', { style: { 'margin-top': '10px' } }, h('b', {}, 'Gesamt netto'), h('b', {}, money(t.net) + ' €')) : null),
    d.type === 'auftrag' ? viaPanel(d) : null, d.fileId ? h('section.panel', {}, box) : null, h('div.row', {}, d.fileId ? btn('PDF teilen', 'share', () => shareDoc(d), 'primary') : null, btn('Beleg löschen', 'trash', async () => { if (await confirm(`${docTitle(d)} löschen?`, 'Der Beleg und sein PDF werden endgültig gelöscht. Der Kunde bleibt.', 'Löschen', true)) { await removeDoc(d); go('/kunde/' + d.customerId); } }, 'quiet danger')));
}
async function docForm(type, cid, id, visitId) {
  const old = id && S.documents.get(id); if (old) { cid = old.customerId; type = old.type; }
  const c = S.customers.get(cid); if (!c || (id && !old)) return h('div.panel.stack', {}, h('h1', {}, 'Diesen Beleg gibt es nicht mehr'), btn('Zur Übersicht', 'report', () => go('/belege')));
  const key = 'draft:doc:' + (id || type + ':' + cid), saved = await local.get(key), ks = contactsOf(cid), vd = visitId && (await local.drafts()).find(x => !x.doc && x.v?.id === visitId)?.v || S.visits.get(visitId), lc = lastContact(cid), k0 = vd?.contactName ? { name: vd.contactName, phone: vd.contactPhone, email: vd.contactEmail } : lc || ks[0];
  const d = saved?.d || (old ? structuredClone(old) : { id: uid(), type, customerId: cid, date: today(), no: type === 'auftrag' ? String(nextNo()) : '', custOrderNo: '', contactName: k0?.name || '', phone: k0?.phone || k0?.mobile || c.phone || '', email: k0?.email || c.email || '', ...addrOf(c), shipDay: '', shipNote: '', items: [], disc: '', delivery: 'auto', signature: '', inReport: 'besuch' });
  if (visitId && vd) { d.visitId = visitId; d.inReport = vd.kind || 'besuch'; if (!saved && vd.date) d.date = vd.date; }
  const zurueck = d.visitId && (await local.drafts()).some(x => !x.doc && !x.vid && x.v?.id === d.visitId) ? '/besuch/neu/' + cid : d.visitId && S.visits.has(d.visitId) && (visitId || S.visits.get(d.visitId).closed === false) ? '/besuch/' + d.visitId : '', watch = contactWatcher(cid, () => d.contactName);
  let dirty = !!saved, done = false;
  const persist = async () => { later.cancel(); if (dirty && !done) await local.set(key, { doc: true, cid, vid: id, type, d }); }, later = debounce(() => persist(), 350);
  const sigBox = h('div'), sum = h('div'), items = h('div.stack');
  /** Jede Änderung am Inhalt macht eine vorhandene Unterschrift ungültig. */
  const ch = () => { dirty = true; if (d.signature) { d.signature = ''; drawSig(); toast('Inhalt geändert: Bitte neu unterschreiben lassen.'); } drawSum(); later(); };
  onLeave(persist);
  const inp = (o, k, label, p = {}) => field(label, input(o, k, { ...p, change: ch }));

  const drawSum = () => {
    const t = totals(d), row = (a, b, strong) => h('div.row.between', {}, h(strong ? 'b' : 'span', {}, a), h(strong ? 'b' : 'span', {}, b));
    sum.replaceChildren(t.rab ? row('Zwischensumme', money(t.sub) + ' €') : '', t.rab ? row(`Rabatt ${unit(t.rab)} %`, '−' + money(t.off) + ' €') : '', row('Gesamt netto', money(t.net) + ' €', true),
      h('p.hinweis', {}, t.frei ? 'Lieferung frei Haus.' : d.delivery === 'unfrei' ? 'Lieferung unfrei ab Werk.' : `Lieferung unfrei ab Werk. Ab ${FREI_AB} € frei Haus, es fehlen ${money(FREI_AB - t.net)} €.`));
    [...items.children].forEach((el, n) => { const l = t.lines[n]; if (!l) return; el.querySelector('.netto').textContent = l.net == null ? 'Preis fehlt' : money(l.net) + ' €'; const pi = el.querySelector('.preis'); if (!l.manual && document.activeElement !== pi) pi.value = l.unitPrice == null ? '' : unit(l.unitPrice); });
  };
  const drawItems = () => {
    items.replaceChildren(...d.items.map((it, n) => {
      const qty = h('input', { type: 'text', inputmode: 'numeric', value: it.qty, onfocus: e => e.target.select(), oninput: e => { it.qty = Math.max(1, parseInt(e.target.value) || 1); ch(); } });
      const price = h('input.preis', { type: 'text', inputmode: 'decimal', value: it.manual ? it.price : (tierPrice(it.tiers, it.qty) == null ? '' : unit(tierPrice(it.tiers, it.qty))), placeholder: 'Preis', onfocus: e => e.target.select(), oninput: e => { it.manual = true; it.price = e.target.value; ch(); } });
      const staffel = it.tiers?.length > 1 ? 'Staffel: ' + it.tiers.map(([m, p]) => `ab ${m} Stück ${unit(p)} €`).join(', ') : '';
      return h('div.panel.stack', {},
        h('div.row.between', { style: { 'flex-wrap': 'nowrap' } }, h('span', {}, h('b', {}, it.name), h('small.muted', {}, [it.sku, staffel].filter(Boolean).join('. '))), h('button.iconbtn.danger', { type: 'button', 'aria-label': it.name + ' entfernen', onclick: () => { d.items.splice(n, 1); drawItems(); ch(); } }, icon('x'))),
        it.check && h('p.hinweis', {}, 'Aus der Preisliste: ' + it.check),
        h('div.zahlen', {}, field('Menge', qty), field('Preis je Stück €', price), field('Rabatt %', input(it, 'disc', { inputmode: 'decimal', change: ch }))),
        field('Zusatz (Farbe, Größe, Hinweis)', input(it, 'extra', { change: ch })),
        h('div.row.between', {}, it.manual && it.tiers?.length ? btn('Listenpreis', 'check', () => { it.manual = false; it.price = ''; drawItems(); ch(); }, 'quiet') : null, sheetBtn(it.productId), h('b.netto', { style: { 'margin-left': 'auto' } })));
    }));
    drawSum();
  };
  const addItem = async () => {
    const p = await productPicker(); if (!p) return;
    aufnehmen(p); drawItems(); ch(); setTimeout(() => items.lastElementChild?.querySelector('input').focus(), 80);
  };
  const aufnehmen = p => d.items.push({ productId: p.id || '', sku: p.sku || '', name: p.name, note: p.note || '', tiers: p.tiers || [], check: p.check || '', qty: 1, price: '', manual: !p.tiers?.length, disc: '', extra: '' });
  const drawSig = () => sigBox.replaceChildren(d.signature ? h('div.stack', {}, h('img.sig', { src: d.signature, alt: 'Unterschrift des Kunden' }), h('div.row', {}, btn('Neu unterschreiben', 'edit', sign), btn('Unterschrift entfernen', 'trash', () => { d.signature = ''; dirty = true; drawSig(); later(); }, 'quiet danger'))) : h('div', {}, btn('Kunde unterschreibt', 'edit', sign, 'big')));
  async function sign() {
    if (!d.items.length) return toast('Bitte zuerst die Artikel eintragen.');
    const s = await signaturePad(`${money(totals(d).net)} € netto`); if (s) { d.signature = s; dirty = true; drawSig(); later(); }
  }
  drawItems(); drawSig(); const gemerkt = !old && takeItem(cid, type); if (gemerkt && !d.items.some(i => gemerkt.id ? i.productId === gemerkt.id : i.name === gemerkt.name)) { aufnehmen(gemerkt); drawItems(); ch(); }

  const addrFields = (a) => [inp(a, 'name', 'Firma'), inp(a, 'name2', 'Zusatz'), inp(a, 'street', 'Straße'), h('div.grid2', {}, inp(a, 'zip', 'PLZ', { inputmode: 'numeric' }), inp(a, 'city', 'Ort'))];
  const problem = () => {
    if (!d.items.length) return 'Bitte mindestens einen Artikel hinzufügen.';
    const t = totals(d), miss = t.lines.find(l => l.unitPrice == null); if (miss) return `Bei "${miss.name}" fehlt der Preis.`;
    if (!d.date) return 'Bitte ein Datum wählen.';
    if (d.type === 'auftrag') { d.no = String(d.no).trim(); if (!/^\d+$/.test(d.no)) return 'Bitte eine Auftragsnummer eintragen.'; if (docs().some(x => x.id !== d.id && x.type === 'auftrag' && +x.no === +d.no)) return `Auftrag ${d.no} gibt es schon. Frei ist ${nextNo()}.`; }
  };
  const save = async share => {
    await watch.flush(); const p = problem(); if (p) return toast(p);
    await storeDoc(d); done = true; later.cancel(); await local.del(key);
    toast(`${docTitle(d)} gespeichert`); if (share) await shareDoc(S.documents.get(d.id)); if (zurueck) location.replace('#' + zurueck); else if (old) render(); else location.replace('#/beleg/' + d.id);
  };
  const preview = async () => { const p = problem(); if (p) return toast(p); const data = await docPdf(d), box = h('div.viewer'); setTimeout(() => viewPdf(data, box).catch(() => { box.textContent = 'Die Vorschau klappt auf diesem Gerät nicht.'; }), 40); await dialog(docTitle(d), box, [], 'large'); };
  const discard = async () => { if (dirty && !await confirm('Änderungen verwerfen?', 'Alles, was du seit dem letzten Speichern eingetragen hast, geht verloren.', 'Verwerfen', true)) return; done = true; later.cancel(); await local.del(key); go(zurueck || (old ? '/kunde/' + cid : '/belege')); };
  const sec = (t, ...x) => h('section.panel.stack', {}, t && h('h2', {}, t), x);
  return h('div.stack', {}, top(`${old ? docTitle(old) : 'Neu: ' + TYPES[d.type]}, ${c.name}`, zurueck || '/kunde/' + cid, btn('Kartei ansehen', 'people', () => showKartei(cid))), zurueck ? h('p.muted', {}, 'Gehört zum Besuchsbericht. Nach dem Speichern geht es dort weiter.') : null,
    !setting('company') ? h('p.hinweis', {}, 'Die Firmendaten und das Logo fehlen noch. Lies unter "Mehr", "Produkte" zuerst die Katalogdatei ein.') : null,
    sec('', h('div.grid2', {}, d.type === 'auftrag' ? inp(d, 'no', 'Auftragsnummer', { inputmode: 'numeric' }) : null, inp(d, 'date', 'Datum', { type: 'date' }), inp(d, 'custOrderNo', 'Kundenauftragsnummer')), d.type === 'auftrag' ? h('div.field', {}, h('span.lab', {}, 'Auftragsart, für deinen Umsatz'), choice('Auftragsart', Object.entries(VIA), d.via || 'direkt', v => { d.via = v; dirty = true; later(); })) : null, d.type === 'auftrag' && !old ? await orderHint() : null),
    h('h2', {}, 'Artikel'), items, h('div.grid2', {}, btn('Artikel hinzufügen', 'plus', addItem, 'big'), btn('Datenblatt zeigen', 'eye', async () => { const f = await sheetPicker(); if (f) showSheets([f]); }, 'big')),
    sec('Summe', inp(d, 'disc', 'Rabatt auf die Gesamtsumme in %', { inputmode: 'decimal' }), h('div.field', {}, h('span.lab', {}, 'Lieferung'), choice('Lieferung', [['auto', `Automatisch (ab ${FREI_AB} € frei Haus)`], ['unfrei', 'Unfrei ab Werk'], ['frei', 'Frei Haus']], d.delivery, v => { d.delivery = v; ch(); })), sum),
    sec('Ansprechpartner', ks.length > 1 ? select([['', 'Ansprechpartner wählen'], ...ks.map(k => [k.id, k.name])], ks.find(k => k.name === d.contactName)?.id || '', v => { const k = S.contacts.get(v); if (!k) return; d.contactName = k.name; d.phone = k.phone || k.mobile || c.phone || ''; d.email = k.email || c.email || ''; ch(); persist().then(() => render(true)); }, 'Ansprechpartner') : null, h('div.grid2', {}, inp(d, 'contactName', 'Z. Hd. von'), inp(d, 'phone', 'Telefon', { type: 'tel', onchange: e => watch.changed('phone', e.target.value) }), inp(d, 'email', 'E-Mail', { type: 'email', onchange: e => watch.changed('email', e.target.value) }))),
    h('details.panel', { open: !sameAddr(d.ship, d.bill) }, h('summary', {}, h('b', {}, 'Liefer- und Rechnungsadresse')), h('div.cols', { style: { 'margin-top': '14px' } }, h('div.stack', {}, h('h2', {}, 'Lieferadresse'), addrFields(d.ship)), h('div.stack', {}, h('h2', {}, 'Rechnungsadresse'), addrFields(d.bill))),
      h('div.stack', { style: { 'margin-top': '14px' } }, inp(d, 'shipDay', 'Versandtag'), inp(d, 'shipNote', 'Versandhinweis'))),
    sec('Unterschrift', sigBox),
    zurueck ? null : sec('Tagesbericht', choice('Im Tagesbericht', [['besuch', 'Als Besuch'], ['telefon', 'Als Telefonat'], ['', 'Nicht aufnehmen']], d.inReport, v => { d.inReport = v; dirty = true; later(); })),
    old ? h('div', {}, btn('Beleg löschen', 'trash', async () => { if (await confirm(`${docTitle(old)} löschen?`, 'Der Beleg und sein PDF werden endgültig gelöscht. Ein Besuchsbericht dazu bleibt bestehen.', 'Löschen', true)) { done = true; later.cancel(); await local.del(key); await removeDoc(old); go('/kunde/' + cid); } }, 'quiet danger')) : null,
    old ? h('div.row', {}, btn('Gespeichertes PDF teilen', 'share', () => shareDoc(S.documents.get(id)))) : null,
    h('div.savebar', {}, btn('Verwerfen', '', discard), btn('Ansehen', 'eye', preview), btn('Speichern', 'check', () => save(false)), btn('Speichern und teilen', 'share', () => save(true), 'primary')));
}

const fileName = d => d.imported && S.files.get(d.fileId)?.name || safeName(`${d.type === 'auftrag' ? 'Auftrag ' + d.no : 'Angebot'} ${d.ship.name || ''} ${fmt(d.date)}`) + '.pdf';
export async function shareDoc(d) {
  const f = d.fileId && S.files.get(d.fileId), data = f ? await blob(f.id) : await docPdf(d);
  await shareFile(data, fileName(d), 'application/pdf');
}
/** Speichert Beleg, PDF beim Kunden und den Eintrag für den Tagesbericht in einem Schritt. */
export async function storeDoc(d) {
  const data = await docPdf(d), old = S.documents.get(d.id), fileId = uid(), list = [];
  // Gehört der Beleg zu einem angefangenen Bericht, bekommen beide denselben Besuch
  const entwurf = (await local.drafts()).filter(x => !x.doc && x.cid === d.customerId && x.v), dr = entwurf.find(x => x.v.id === d.visitId) || (!d.visitId && !old ? entwurf.find(x => x.v.date === d.date && !x.vid) : null);
  let visitId = old?.visitId && S.visits.has(old.visitId) ? old.visitId : d.visitId || dr?.v.id || '';
  if (d.inReport) {
    // Alle Belege eines Tages landen im selben Besuch, damit der Kunde nur einmal im Tagesbericht steht.
    const v = (visitId && S.visits.get(visitId)) || (!visitId && visitsOf(d.customerId).find(x => x.date === d.date && x.result !== 'nicht')) || { closed: false, id: visitId || uid(), customerId: d.customerId, date: d.date, time: d.date === today() ? nowTime() : '', kind: d.inReport, contactId: contactsOf(d.customerId).find(k => k.name === d.contactName)?.id || '', contactName: d.contactName, result: '', isNew: false, demo: false, items: [], orderNo: '', note: '', internalNote: '', hideNote: false };
    visitId = v.id;
    const neu = x => fromDocs(x, [...docs().filter(y => y.id !== d.id && y.visitId === v.id), d]);
    list.push(['visits', { ...v, date: d.date, ...neu(v) }]);
    if (dr) { const { key, ...x } = dr, n = neu(x.v), its = n.items ? [...n.items, ...x.v.items.filter(a => !x.v.fromDoc && !n.items.some(b => a.productId ? a.productId === b.productId : a.name === b.name))] : x.v.items; await local.set(key, { ...x, v: { ...x.v, ...n, items: its, ...(x.v.contactName || !d.contactName ? {} : { contactName: d.contactName, contactId: contactsOf(d.customerId).find(k => k.name === d.contactName)?.id || '', contactPhone: d.phone || '', contactEmail: d.email || '' }) } }); }
  }
  list.push(['files', { id: fileId, customerId: d.customerId, kind: d.type, date: d.date, orderNo: d.no || '', name: fileName(d), mime: 'application/pdf', size: data.length, thumb: '', docId: d.id }]);
  list.push(['documents', { ...d, fileId, visitId }]);
  if (d.type === 'auftrag' && +d.no >= (setting('nextOrderNo') || 350)) list.push(['settings', { id: 'nextOrderNo', value: +d.no + 1 }]);
  const gezeigt = !old && merkDone(d.customerId, d.items, docTitle(d)); if (gezeigt) list.push(['customers', gezeigt]);
  await putAll(list, [{ id: fileId, data: data.buffer }]);
  if (old?.fileId && S.files.has(old.fileId)) await purge([['files', old.fileId]]);
}
/** Ergebnis, Artikel und Auftragsnummern eines Besuchs aus seinen Belegen. Aufträge gehen vor Angeboten. */
function fromDocs(v, list) {
  const orders = list.filter(x => x.type === 'auftrag').sort((a, b) => a.no - b.no), use = orders.length ? orders : list;
  if (!use.length) return { orderNo: '' };
  const items = use.flatMap(x => x.items.map(i => ({ productId: i.productId, sku: i.sku, name: i.name, qty: i.qty })));
  if (!orders.length && v.result === 'bestellung' && !v.fromDoc) return {};
  return { result: orders.length ? 'bestellung' : 'angebot', orderNo: orders.map(x => x.no).join(', '), items, fromDoc: true };
}
async function removeDoc(d) {
  const v = d.visitId && S.visits.get(d.visitId);
  if (v) await put('visits', { id: v.id, ...fromDocs(v, docs().filter(x => x.id !== d.id && x.visitId === v.id)) });
  await purge([['documents', d.id], ...(d.fileId && S.files.has(d.fileId) ? [['files', d.fileId]] : [])]);
}

function productPicker() {
  const n = {}; for (const d of docs()) for (const i of d.items) if (i.productId) n[i.productId] = (n[i.productId] || 0) + 1;
  const all = [...S.products.values()].map(p => ({ p, s: norm([p.sku, p.name, p.group].join(' ')) + ' ' + String(p.sku).replace(/\D/g, '') })).sort((a, b) => (n[b.p.id] || 0) - (n[a.p.id] || 0) || cmp(a.p.sku || 'z', b.p.sku || 'z'));
  let el, typed = ''; const blatt = new Set(); for (const f of S.files.values()) if (f.kind === 'datenblatt') for (const id of [f.productId, ...(f.productIds || [])]) blatt.add(id);
  return dialog('Artikel wählen', close => {
    el = searchList('Name oder Artikelnummer', w => { const r = all.filter(x => w.every(y => x.s.includes(y))).map(x => x.p); typed = el?.querySelector('input').value.trim() || ''; return typed ? [...r, { free: typed }] : r; },
      p => p.free ? h('button.line', { type: 'button', onclick: () => close({ name: p.free }) }, h('span', {}, h('b', {}, `"${p.free}" als freie Position`), h('small.muted', {}, 'Preis selbst eintragen'))) : h('div.zeilemitblatt', {}, h('button.line', { type: 'button', onclick: () => close(p) }, h('span', {}, h('b', {}, p.name), h('small.muted', {}, [p.sku, p.group, p.lager && 'Lagerbereinigung'].filter(Boolean).join(', '))), h('span.state', {}, p.tiers?.length ? (p.tiers.length > 1 ? 'ab ' : '') + unit(Math.min(...p.tiers.map(t => t[1]))) + ' €' : 'ohne Preis')), blatt.has(p.id) ? h('button.iconbtn', { type: 'button', 'aria-label': 'Datenblatt ' + p.name, title: 'Datenblatt', onclick: () => showSheets(sheetsOf(p.id), 0, { voll: true }) }, icon('eye')) : null), { focus: true });
    return el;
  });
}

/* ---------- Unterschrift ---------- */
function signaturePad(amount) {
  const cv = h('canvas.sigpad', { width: 900, height: 300, 'aria-label': 'Unterschriftsfeld' }), g = cv.getContext('2d'); let last = null, length = 0;
  const clear = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 300); length = 0; }; clear();
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * 900 / r.width, (e.clientY - r.top) * 300 / r.height]; };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); last = pos(e); });
  cv.addEventListener('pointermove', e => { if (!last) return; const p = pos(e); g.strokeStyle = '#101a4a'; g.lineWidth = 3.5; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke(); length += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p; });
  for (const ev of ['pointerup', 'pointercancel']) cv.addEventListener(ev, () => { last = null; });
  return dialog('Unterschrift', close => h('div.stack', {}, h('p', {}, `Einkäufer Unterschrift, ${amount}`), cv,
    h('div.row.between', {}, btn('Löschen', 'trash', clear), h('div.row', {}, btn('Abbrechen', '', () => close()), btn('Übernehmen', 'check', () => length < 60 ? toast('Bitte zuerst unterschreiben.') : close(cv.toDataURL('image/jpeg', .9)), 'primary')))), [], 'large');
}

/* ---------- PDF nach Vorlage ---------- */
const b64 = s => Uint8Array.from(atob(s.slice(s.indexOf(',') + 1)), c => c.charCodeAt(0));
export async function docPdf(d) {
  await loadFonts();
  const co = setting('company') || {}, t = totals(d), order = d.type === 'auftrag';
  const W = 595.28, H = 841.89, L = 40, R = W - 40, BLAU = '#327ea1', GRAU = '#e0e0e0', LINIE = '#b0b0b0';
  const p = new Pdf(W, H, `${docTitle(d)} ${d.ship.name || ''}`);
  const logo = co.logo && p.addImage(b64(co.logo), co.lw, co.lh);
  const box = (x, y, w, h_) => { p.line(x, y, x + w, y, LINIE); p.line(x, y + h_, x + w, y + h_, LINIE); p.line(x, y, x, y + h_, LINIE); p.line(x + w, y, x + w, y + h_, LINIE); };
  const fit = (s, x, y, max, o = {}) => { let size = o.size || 9.5; while (size > 6.5 && wrap(s, max, size, o.f).length > 1) size -= .5; p.text(wrap(s, max, size, o.f)[0] || '', x, y, { ...o, size }); };
  const head = () => {
    if (logo) p.image(logo, L, 28, 96, 96 * co.lh / co.lw);
    if (co.web) p.text(co.web, 250, 58, { f: 'b', size: 11, color: '#1a3fbf', under: true });
    if (co.mail) p.text(co.mail, 250, 72, { f: 'b', size: 11, color: '#1a3fbf', under: true });
    box(385, 40, R - 385, 32); p.line(385, 56, R, 56, LINIE); p.line(470, 40, 470, 72, LINIE);
    p.text('Auftrags-Nr.:', 388, 52, { f: 'b', size: 11 }); p.text(order ? d.no : '', R - 4, 52, { size: 9.5, align: 'r' });
    p.text('Datum', 388, 68, { f: 'b', size: 11 }); p.text(fmt(d.date).replace(/(\d{2})(\d{2})$/, '$2'), R - 4, 68, { size: 9.5, align: 'r' });
    p.line(L, 108, R, 108, BLAU, 1.8);
  };
  head();
  // Kopfzeile Kunde / Verkäufer
  let y = 132;
  p.rect(L, y, R - L, 24, GRAU); box(L, y, R - L, 24); p.line(300, y, 300, y + 24, LINIE); p.line(352, y, 352, y + 24, LINIE);
  p.text('Kundenauftragsnummer', L + 3, y + 9, { size: 7.5 }); fit(d.custOrderNo, L + 3, y + 20, 250);
  p.text('Verkäufer-', 303, y + 9, { size: 7.5 }); p.text('Code ' + setting('sellerCode'), 303, y + 20, { size: 8.5 });
  p.text('Verkäufer', 355, y + 9, { size: 7.5 }); p.text(setting('sellerName'), 388, y + 20, { size: 9.5 });
  y += 24;
  const MID = 300, other = !sameAddr(d.ship, d.bill);
  p.text('Lieferadresse:', L + 3, y + 13, { f: 'b', size: 12 }); p.text('Rechnungsadresse:', MID + 3, y + 13, { f: 'b', size: 12 }); box(L, y, R - L, 18); y += 18;
  const bill = other ? d.bill : {};
  const rows = [['Firma', d.ship.name, other ? bill.name : order ? 'wie Lieferadresse' : 'Angebot'],
    ['', d.ship.name2, other ? bill.name2 : order ? '' : 'Bitte mit Bildern'],
    ['Straße', d.ship.street, bill.street], ['PLZ/Ort', [d.ship.zip, d.ship.city].filter(Boolean).join(' '), [bill.zip, bill.city].filter(Boolean).join(' ')],
    ['Z.HD.von:', d.contactName, ''], ['Telefon:', d.phone, ''], ['E-Mail:', d.email, '']];
  if (!order && other) rows.splice(4, 0, ['', '', 'Angebot, bitte mit Bildern']);
  for (const [lab, a, b] of rows) {
    p.line(L, y + 17, R, y + 17, LINIE, .4); if (lab) { p.text(lab, L + 3, y + 9, { f: 'b', size: 7 }); if (['Firma', 'Straße', 'PLZ/Ort'].includes(lab)) p.text(lab, MID + 3, y + 9, { f: 'b', size: 7 }); }
    fit(a, L + 58, y + 13, MID - L - 62); fit(b, MID + 58, y + 13, R - MID - 62); y += 17;
  }
  p.text('Versandtag:', L + 3, y + 9, { f: 'b', size: 7 }); fit(d.shipDay, L + 58, y + 13, MID - L - 62);
  p.text('Versandhinweis:', MID + 3, y + 9, { f: 'b', size: 7 }); fit(d.shipNote, MID + 68, y + 13, R - MID - 72); y += 17;
  for (const x of [L, MID, R]) p.line(x, 156, x, y, LINIE); p.line(L, y, R, y, LINIE);
  y += 15; p.text(order ? 'Hiermit bestellen wir gemäß den umseitig aufgeführten Verkaufs-, Liefer- und Zahlungsbedingungen:' : 'Unser Angebot für Sie:', L, y, { size: 8.5 }); y += 10;

  // Artikel
  const withDisc = t.lines.some(l => l.rab);
  const cols = [['Artikel Nr.', 62, 'l'], ['Artikelbeschreibung', 0, 'l'], ['Zusatz', withDisc ? 100 : 122, 'l'], ['Menge', 38, 'c'], ['Preis/St.', 48, 'r'], ...(withDisc ? [['Rabatt', 40, 'r']] : []), ['Kosten', 62, 'r']];
  cols[1][1] = R - L - cols.reduce((a, c) => a + c[1], 0);
  const X = [L]; cols.forEach((c, i) => X.push(X[i] + c[1]));
  const cell = (i, s, yy, o = {}) => { const a = cols[i][2]; p.text(s, a === 'l' ? X[i] + 4 : a === 'r' ? X[i + 1] - 4 : (X[i] + X[i + 1]) / 2, yy, { size: 8.5, align: a, ...o }); };
  const tableHead = () => { p.rect(L, y, R - L, 20, BLAU); cols.forEach(([n], i) => cell(i, n, y + 13, { f: 'b', size: 9, color: '#ffffff' })); y += 20; };
  const newPage = () => { p.page(); head(); y = 122; };
  tableHead();
  for (const l of t.lines) {
    const desc = wrap(l.name, cols[1][1] - 8, 8.5).map(s => [s, 8.5, '#000000']);
    if (l.note) desc.push(...wrap(l.note, cols[1][1] - 8, 7).map(s => [s, 7, '#555555']));
    const extra = wrap(l.extra || '', cols[2][1] - 8, 8.5), n = Math.max(desc.length, extra.length), rh = Math.max(20, n * 10.5 + 9);
    if (y + Math.min(rh, 600) > H - 110) { newPage(); tableHead(); }
    cell(0, l.sku || '', y + 12); desc.forEach(([s, size, color], i) => cell(1, s, y + 12 + i * 10.5, { size, color })); extra.forEach((s, i) => cell(2, s, y + 12 + i * 10.5));
    cell(3, String(l.qty), y + 12); cell(4, unit(l.unitPrice), y + 12); if (withDisc) cell(5, l.rab ? unit(l.rab) + ' %' : '', y + 12);
    cell(cols.length - 1, money(l.net) + ' €', y + 12);
    X.forEach(x => p.line(x, y, x, y + rh, '#cccccc', .4)); y += rh; p.line(L, y, R, y, '#cccccc', .4);
  }
  // Summen, Konditionen, Unterschrift und Firmenangaben bleiben zusammen
  const need = (t.rab ? 40 : 0) + 24 + 14 + (order ? 0 : 14) + 62 + 14 + 56;
  if (y + need > H - 24) newPage();
  const sumRow = (a, b, strong) => { p.text(a, R - 72, y + 13, { size: 9, align: 'r', f: strong ? 'b' : 'r' }); p.text(b, R - 4, y + 13, { size: strong ? 10 : 9, align: 'r', f: strong ? 'b' : 'r' }); y += strong ? 22 : 16; };
  p.line(L, y, R, y, '#000000', .8);
  if (t.rab) { sumRow('Zwischensumme', money(t.sub) + ' €'); sumRow(`Rabatt ${unit(t.rab)} %`, '-' + money(t.off) + ' €'); }
  sumRow('Gesamt netto', money(t.net) + ' €', true); y += 2;
  const lineBox = (s, f = 'r') => { box(L + 6, y, R - L - 12, 14); p.text(s, L + 9, y + 10, { size: 8.5, f }); y += 14; };
  lineBox(`Die Lieferung erfolgt ${t.frei ? 'frei Haus' : 'unfrei ab Werk'} - Verpackung frei`);
  if (!order && !(d.delivery === 'unfrei')) lineBox(`Ab ${FREI_AB} € Auftragswert liefern wir frei Haus.`, 'b');
  box(L + 6, y, R - L - 12, 62); p.text('Einkäufer Unterschrift', L + 9, y + 10, { size: 8.5 });
  if (d.signature) p.image(p.addImage(b64(d.signature), 900, 300), L + 120, y + 2, 174, 58);
  y += 62; lineBox('Preise zuzüglich der gesetzlichen MwSt. - Zahlbar rein netto 30 Tage nach Rechnungsdatum');
  if (co.foot) {
    const fx = [L, 150, 300, 430];
    co.foot.forEach((col, i) => col.forEach((s, k) => p.text(s, fx[i], H - 66 + k * 10, { size: 7.5 })));
  }
  if (p.pages.length > 1) p.pages.forEach((pg, i) => { p.c = pg; p.text(`Seite ${i + 1} von ${p.pages.length}`, R, H - 14, { size: 7, align: 'r', color: '#555555' }); });
  return p.bytes();
}

/* ---------- Katalog einlesen ---------- */
export async function importCatalog() {
  const [f] = await pick('.json,application/json', false); if (!f) return false;
  let j; try { j = JSON.parse(await f.text()); } catch { j = null; }
  if (j?.format !== 'mti-katalog' || !Array.isArray(j.products)) { toast('Das ist keine Katalogdatei.'); return false; }
  if (!await confirm('Katalog einlesen?', `${plural(j.products.length, 'Artikel', 'Artikel')} für ${j.year}. Artikel aus einem früher eingelesenen Katalog werden mit den neuen Preisen überschrieben. Selbst angelegte Produkte und gespeicherte Belege bleiben unverändert.`, 'Einlesen')) return false;
  const str = x => String(x ?? '');
  const list = j.products.filter(x => x.id && x.name).map(x => ['products', { id: str(x.id), sku: str(x.sku), name: str(x.name), group: str(x.group), note: str(x.note), tiers: (x.tiers || []).map(([a, b]) => [+a, +b]), lager: !!x.lager, check: str(x.check) }]);
  const co = j.company;
  if (co) list.push(['settings', { id: 'company', value: { web: str(co.web), mail: str(co.mail), logo: str(co.logo), lw: +co.lw, lh: +co.lh, foot: co.foot || [] } }]);
  await putAll(list.filter(([s, r]) => s !== 'products' || !S.purged.has(r.id)));
  toast(`${list.length - (co ? 1 : 0)} Artikel eingelesen`); return true;
}
