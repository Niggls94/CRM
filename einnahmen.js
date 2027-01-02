/* Eigene Umsätze, getrennt nach direkten Aufträgen und Nachbestellungen über die Zentrale, und das Eintragen von Nachbestellungen */
import { h, icon, uid, today, fmt, plural, tick, cmp, safeName } from './util.js';
import { S, putAll, put } from './db.js';
import { btn, field, input, choice, toast, pick, progress, dialog, customerPicker, pdfPane, empty, progressive } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { totals, money, dec, docTitle } from './orders.js';
import { readOrder, clean } from './oldorders.js';
import { readMail, judge, parseEml } from './mails.js';
import { geocodeLater } from './geo.js';

/** Vorher lässt sich nicht zuordnen, wer bestellt hat. Deshalb zählt die Auswertung erst ab hier. */
export const START = '2027-01-01';
export const VIA = { direkt: 'Direkt bei mir', zentrale: 'Nachbestellung über Zentrale' };
const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'], r2 = x => Math.round((x + Number.EPSILON) * 100) / 100, eur = n => money(n) + ' €';
const mine = () => [...S.documents.values()].filter(d => d.type === 'auftrag' && d.date >= START && S.customers.has(d.customerId)).map(d => ({ d, net: totals(d).net, z: d.via === 'zentrale' }));
export const split = l => { const s = { direkt: 0, zentrale: 0, nd: 0, nz: 0 }; for (const x of l) if (x.z) { s.zentrale += x.net; s.nz++; } else { s.direkt += x.net; s.nd++; } s.direkt = r2(s.direkt); s.zentrale = r2(s.zentrale); s.sum = r2(s.direkt + s.zentrale); s.n = s.nd + s.nz; return s; };

const V = { m: '', art: '', zeit: 'monat' };
export async function incomeView() {
  const all = mine(), now = today().slice(0, 7), first = START.slice(0, 7); if (!V.m || V.m < first) V.m = now < first ? first : now; const box = h('div.stack');
  const shift = n => { let [y, m] = V.m.split('-').map(Number); m += n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } return `${y}-${String(m).padStart(2, '0')}`; };
  const name = m => `${MON[+m.slice(5) - 1]} ${m.slice(0, 4)}`, vgl = (a, b, t) => b ? `${a >= b ? '+' : '−'}${Math.abs(Math.round((a - b) / b * 100))} % gegenüber ${t}` : '';
  const tile = (t, s, sub) => h('section.panel.stack.einnahme', {}, h('h2', {}, t), h('p.betrag', {}, eur(s.sum)), h('div', {}, h('div.row.between', {}, h('span', {}, h('i.farbe.direkt'), 'Direkt'), h('b', {}, eur(s.direkt))), h('div.row.between', {}, h('span', {}, h('i.farbe.zentrale'), 'Nachbestellungen'), h('b', {}, eur(s.zentrale)))), h('small.muted', {}, [plural(s.nd, 'Auftrag', 'Aufträge') + ' direkt', plural(s.nz, 'Nachbestellung', 'Nachbestellungen'), sub].filter(Boolean).join(', ')));
  const draw = () => {
    const y = V.m.slice(0, 4), im = m => all.filter(x => x.d.date.startsWith(m)), M = split(im(V.m)), Y = split(im(y)), pm = shift(-1), py = String(+y - 1), bis = today().slice(0, 4) === y ? today().slice(4) : '-12-31', PY = split(all.filter(x => x.d.date.startsWith(py) && x.d.date.slice(4) <= bis)), months = MON.map((_, i) => split(im(`${y}-${String(i + 1).padStart(2, '0')}`))), max = Math.max(...months.map(x => x.sum), 1);
    const zeit = V.zeit === 'jahr' ? y : V.m, l = im(zeit).filter(x => !V.art || (V.art === 'zentrale') === x.z).sort((a, b) => cmp(b.d.date, a.d.date) || b.d.createdAt - a.d.createdAt), ter = new Map(); for (const x of im(zeit)) { const t = S.territories.get(S.customers.get(x.d.customerId).territoryId), k = t?.id || ''; ter.set(k, { t, l: [...(ter.get(k)?.l || []), x] }); }
    const list = h('div.list'); if (l.length) progressive(list, l, ({ d, net, z }) => { const c = S.customers.get(d.customerId); return h('a.line', { href: '#/beleg/' + d.id, style: { '--c': z ? 'var(--zentrale)' : 'var(--direkt)' } }, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [fmt(d.date), docTitle(d), c.city].filter(Boolean).join(', '))), h('span.state', {}, h('b', {}, eur(net)), h('small', {}, z ? 'Nachbestellung' : 'Direkt'))); }); else list.replaceChildren(empty('In diesem Zeitraum ist noch nichts eingetragen.'));
    box.replaceChildren(h('div.panel.monatwahl', {}, h('button.iconbtn', { type: 'button', 'aria-label': 'Früherer Monat', disabled: V.m <= first, onclick: () => { V.m = shift(-1); draw(); } }, icon('left')), h('b', {}, name(V.m)), h('button.iconbtn', { type: 'button', 'aria-label': 'Späterer Monat', disabled: V.m >= now, onclick: () => { V.m = shift(1); draw(); } }, icon('right'))),
      h('div.grid2', {}, tile(name(V.m), M, pm >= first ? vgl(M.sum, split(im(pm)).sum, name(pm)) : ''), tile('Jahr ' + y, Y, vgl(Y.sum, PY.sum, `dem gleichen Zeitraum ${py}`))),
      h('section.panel.stack', {}, h('h2', {}, `Umsatz je Monat ${y}`), h('div.saeulen', { role: 'group', 'aria-label': `Umsatz je Monat ${y}` }, months.map((s, i) => { const m = `${y}-${String(i + 1).padStart(2, '0')}`; return h('button', { type: 'button', disabled: m > now, 'aria-pressed': String(m === V.m), 'aria-label': `${MON[i]}: direkt ${eur(s.direkt)}, Nachbestellungen ${eur(s.zentrale)}`, onclick: () => { V.m = m; V.zeit = 'monat'; draw(); } }, h('small', {}, s.sum ? Math.round(s.sum).toLocaleString('de-DE') : ''), h('span.saeule', {}, s.zentrale ? h('i.zentrale', { style: { height: s.zentrale / max * 100 + '%' } }) : null, s.direkt ? h('i.direkt', { style: { height: s.direkt / max * 100 + '%' } }) : null), h('span', {}, MON[i].slice(0, 3))); })), h('small.muted.legende', {}, h('span', {}, h('i.farbe.direkt'), 'Direkt'), h('span', {}, h('i.farbe.zentrale'), 'Nachbestellungen'), h('span', {}, 'Beträge netto in Euro'))),
      choice('Zeitraum', [['monat', name(V.m)], ['jahr', 'Ganzes Jahr ' + y]], V.zeit, v => { V.zeit = v; draw(); }),
      ter.size ? h('section.panel.stack', {}, h('h2', {}, 'Nach Gebiet'), h('div.scroll', {}, h('table.betraege', {}, h('thead', {}, h('tr', {}, ['Gebiet', 'Direkt', 'Nach­bestellungen', 'Zusammen'].map(x => h('th', {}, x)))), h('tbody', {}, [...ter.values()].map(x => ({ n: x.t?.name || 'Ohne Gebiet', s: split(x.l) })).sort((a, b) => b.s.sum - a.s.sum).map(x => h('tr', {}, h('td', {}, x.n), h('td', {}, eur(x.s.direkt)), h('td', {}, eur(x.s.zentrale)), h('td', {}, h('b', {}, eur(x.s.sum))))))))) : '',
      h('h2', {}, 'Einzelne Aufträge'), choice('Auftragsart', [['', 'Alle'], ['direkt', 'Direkt'], ['zentrale', 'Nachbestellungen']], V.art, v => { V.art = v; draw(); }), list);
  }; draw();
  return h('div.stack', {}, top('Umsatz'), h('div.grid2', {}, btn('Nachbestellung eintragen', 'file', () => go('/nachbestellung'), 'primary big'), btn('Neuer Auftrag', 'plus', () => go('/beleg/kunde/auftrag'), 'big')), box, h('small.muted', {}, `Gezählt wird ab dem ${fmt(START)}. Ältere Umsätze aus der Excel-Liste stehen weiter in der Kundenkartei und bei den Top-Kunden.`));
}

/* ---------- Nachbestellung eintragen ---------- */
const GELD = /\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}/g;
/** Nettobetrag aus einer beliebigen Bestellung. sure nur, wenn ausdrücklich netto dabeisteht. */
export function netIn(lines) {
  const of = re => { for (let i = lines.length - 1; i >= 0; i--) if (re.test(lines[i]) && !/steuer|mwst|m w st|brutto|ust\b/i.test(lines[i])) { const m = lines[i].match(GELD) || (lines[i + 1] && !/\p{L}{3}/u.test(lines[i + 1].replace(/EUR/g, '')) ? lines[i + 1].match(GELD) : null); if (m) return dec(m.at(-1)); } return null; };
  const a = of(/netto\s?(summe|betrag|wert)?|summe\s+netto/i); if (a) return { net: a, sure: true }; const b = of(/gesamt(summe|betrag|wert|preis)?|warenwert|bestellwert|auftragswert|\bsumme\b|\btotal\b/i); return b ? { net: b, sure: false } : { net: null, sure: false };
}
async function read(file) {
  const [o, m] = await Promise.all([readOrder(file).catch(() => null), readMail(file)]), d = o?.d, nr = o?.read && d?.number ? [...S.customers.values()].find(c => String(c.number || '').trim() === d.number) : null; judge(m);
  const g = d?.total > 0 ? { net: d.total, sure: true } : d?.items?.length && totals(d).net > 0 ? { net: totals(d).net, sure: false } : netIn(m.lines), adr = { ...(o?.read && o.c.name ? o.c : m.adr) }; if (/^(bestellung|nachbestellung|auftrag|auftragsbestätigung|angebot|rechnung|lieferschein)\b[\s\d:.-]*$/i.test(adr.name || '')) { const [n, ...r] = String(adr.name2 || '').split(', '); adr.name = n; adr.name2 = r.join(', '); }
  return { file, hash: m.hash, scan: m.scan, cid: nr?.id || (m.act === 'neu' ? '' : m.act), sure: !!nr || m.sure, hits: m.hits.map(x => x.c), adr: { name: adr.name || '', name2: adr.name2 || '', street: adr.street || '', zip: adr.zip || '', city: adr.city || '' }, number: d?.number || '', phone: o?.c?.phone || m.phones[0] || '', email: o?.c?.email || m.email || '', contact: (o?.read && d.contact) || m.contact || '', date: (o?.read && d.date) || m.date || today(), net: g.net == null ? '' : money(g.net), netSure: g.sure, ref: (o?.read && (d.ref || d.no)) || '', items: d?.items || [] };
}
const leer = cid => ({ file: null, hash: '', cid: cid || '', sure: true, hits: [], adr: {}, number: '', phone: '', email: '', contact: '', date: today(), net: '', netSure: true, ref: '', items: [] });
export async function reorderView(cid) {
  const box = h('div.stack'); let list = []; start(); return h('div.stack', {}, top('Nachbestellung eintragen', cid && S.customers.has(cid) ? '/kunde/' + cid : '/umsatz'), box);
  function start() { list = []; box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'PDF aus der Mail'), h('p', {}, 'Sichere den Anhang in Mail zuerst mit „In Dateien sichern“ und wähle ihn dann hier aus. Die App liest Kunde, Datum und Nettobetrag, du prüfst kurz.'), h('div', {}, btn('PDF auswählen', 'file', load, 'primary big'))), h('section.panel.stack', {}, h('h2', {}, 'Ohne PDF'), h('p', {}, 'Nur Kunde, Datum und Betrag eintragen.'), h('div', {}, btn('Von Hand eintragen', 'edit', () => { list.push(leer(cid)); review(); })))); }
  async function load() {
    const fs = await pick('application/pdf,.pdf,.eml,message/rfc822'); if (!fs.length) return; const p = progress('Dateien werden gelesen'), pdfs = [], have = new Set([...S.documents.values()].map(d => d.hash).filter(Boolean)); let twice = 0, bad = 0;
    try {
      for (const f of fs) if (/\.eml$/i.test(f.name) || f.type === 'message/rfc822') pdfs.push(...parseEml(new Uint8Array(await f.arrayBuffer())).files.filter(a => /pdf/i.test(a.mime) || /\.pdf$/i.test(a.name)).map(a => new File([a.data], a.name, { type: 'application/pdf' }))); else if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') pdfs.push(f); else bad++;
      for (const [i, f] of pdfs.entries()) { try { const e = await read(f); if (have.has(e.hash)) twice++; else { have.add(e.hash); if (cid && !e.sure) { e.cid = cid; e.sure = true; } list.push(e); } } catch (x) { console.warn(x.message); bad++; } p.set((i + 1) / pdfs.length); await tick(); }
    } finally { p.done(); }
    if (twice) toast(`${plural(twice, 'PDF ist', 'PDFs sind')} schon eingetragen und wurde${twice > 1 ? 'n' : ''} übersprungen.`); else if (bad) toast(`${plural(bad, 'Datei ließ', 'Dateien ließen')} sich nicht lesen.`); else if (!pdfs.length) toast('In der Mail war kein PDF.'); if (list.length) review();
  }
  function review() {
    box.replaceChildren(...list.map(card), h('div.savebar', {}, btn('Abbrechen', '', start), btn('Weiteres PDF', 'plus', load), btn(list.length > 1 ? `${list.length} Nachbestellungen speichern` : 'Nachbestellung speichern', 'check', save, 'primary big'))); scrollTo(0, 0);
  }
  function card(e) {
    const el = h('section.panel.stack'), kd = h('div'), draw = () => { const c = S.customers.get(e.cid); kd.replaceChildren(c ? h('div.item', {}, h('span', {}, h('small.muted', {}, e.sure ? 'Kunde' : 'Vermutlich dieser Kunde, bitte prüfen'), h('b', { style: { display: 'block' } }, c.name), h('small.muted', {}, [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '))), btn('Anderer Kunde', 'search', wahl, 'quiet')) : h('div.stack', {}, h('p.hinweis', { style: { margin: 0 } }, e.adr.name ? `Nicht in der Kartei gefunden: ${[e.adr.name, e.adr.zip, e.adr.city].filter(Boolean).join(', ')}` : 'Bitte den Kunden wählen.'), e.hits.length ? choice('Vorschläge', e.hits.map(x => [x.id, [x.name, x.city].filter(Boolean).join(', ')]), '', v => { e.cid = v; e.sure = true; draw(); }) : null, h('div.row', {}, btn('Kunden wählen', 'search', wahl, 'primary'), e.adr.name ? btn('Als neuen Kunden anlegen', 'plus', neu) : null))); };
    const wahl = async () => { const c = await dialog('Welcher Kunde hat bestellt?', close => customerPicker(close, { focus: true })); if (c) { e.cid = c.id; e.sure = true; draw(); } };
    const neu = async () => { const o = { ...e.adr, phone: e.phone, email: e.email }; if (!await dialog('Neuen Kunden anlegen', h('div.grid2', {}, [['name', 'Firma'], ['name2', 'Zusatz'], ['street', 'Straße und Hausnummer'], ['zip', 'PLZ'], ['city', 'Ort'], ['phone', 'Telefon'], ['email', 'E-Mail']].map(([k, l]) => field(l, input(o, k)))), [['Abbrechen', false], ['Anlegen', true, 'primary']])) return; if (!o.name.trim()) return toast('Bitte eine Firma eintragen.'); const id = uid(); for (const k in o) o[k] = String(o[k]).trim(); await put('customers', { id, number: e.number, ...o, territoryId: '', klass: '', rhythmWeeks: '', visitMode: '', visitHint: '', notes: '', inactive: false, lastVisitImport: '', shipName: '', shipStreet: '', shipZip: '', shipCity: '' }); geocodeLater(id); e.cid = id; e.sure = true; draw(); };
    const netto = input(e, 'net', { inputmode: 'decimal', placeholder: 'zum Beispiel 1.250,00' }); draw();
    el.append(...[e.file ? h('div.row.between', {}, h('b', {}, e.file.name), btn('PDF ansehen', 'eye', async () => { const v = pdfPane(() => e.file.arrayBuffer()); await dialog(e.file.name, v, [['Schließen', false, 'primary']], 'xl'); v.stop(); }, 'quiet')) : h('h2', {}, 'Von Hand'), e.scan ? h('p.hinweis', { style: { margin: 0 } }, 'Das PDF ist nur ein Bild. Die App kann es nicht lesen, trage die Angaben bitte selbst ein.') : null, kd,
      h('div.grid2', {}, field('Nettobetrag in €', netto, e.net && !e.netSure ? 'Bitte prüfen, ob das der Nettobetrag ist.' : e.file && !e.net ? 'Im PDF nicht gefunden.' : ''), field('Datum', input(e, 'date', { type: 'date' })), field('Belegnummer (freiwillig)', input(e, 'ref'))), e.items.length ? h('details', {}, h('summary', {}, plural(e.items.length, 'Artikel erkannt', 'Artikel erkannt')), e.items.map(i => h('p', {}, `${i.qty} × ${[i.sku, i.name].filter(Boolean).join(' ')}`))) : null,
      list.length > 1 ? h('div', {}, btn('Diese auslassen', 'x', () => { list = list.filter(x => x !== e); review(); }, 'quiet')) : null].filter(Boolean)); return el;
  }
  async function save() {
    for (const e of list) { const n = S.customers.get(e.cid)?.name || e.file?.name || 'dieser Nachbestellung'; if (!S.customers.has(e.cid)) return toast(`Bitte den Kunden wählen${e.file ? ': ' + e.file.name : '.'}`); if (!(dec(e.net) > 0)) return toast(`Bei ${n} fehlt der Nettobetrag.`); if (!e.date) return toast(`Bei ${n} fehlt das Datum.`); if (e.date > today()) return toast(`Bei ${n} liegt das Datum in der Zukunft.`); }
    const skus = new Map(); for (const p of S.products.values()) { const k = String(p.sku || '').replace(/\D/g, ''); if (k) skus.set(k, skus.has(k) ? '' : p.id); } const l = list; list = [];
    for (const e of l) {
      const id = uid(), alt = e.hash && [...S.files.values()].find(f => f.hash === e.hash && f.customerId === e.cid), fileId = alt?.id || (e.file ? uid() : ''), recs = [], blobs = [], c = S.customers.get(e.cid), adr = { name: c.name, name2: c.name2 || '', street: c.street || '', zip: c.zip || '', city: c.city || '' }, ref = clean(e.ref);
      if (e.file) { const data = alt ? null : await e.file.arrayBuffer(); recs.push(['files', { ...(alt || {}), id: fileId, customerId: e.cid, kind: 'auftrag', date: e.date, orderNo: ref, name: alt?.name || safeName(e.file.name.replace(/\.pdf$/i, '')) + '.pdf', mime: 'application/pdf', size: alt?.size || data.byteLength, thumb: '', docId: id, hash: e.hash }]); if (data) blobs.push({ id: fileId, data }); }
      recs.push(['documents', { id, type: 'auftrag', via: 'zentrale', fixNet: dec(e.net), customerId: e.cid, date: e.date, no: '', ref, custOrderNo: '', contactName: e.contact, phone: e.phone, email: e.email, ship: adr, bill: adr, shipDay: '', shipNote: '', items: e.items.map(i => ({ ...i, productId: skus.get(String(i.sku || '').replace(/\D/g, '')) || '' })), disc: '', delivery: 'unfrei', signature: '', inReport: '', visitId: '', imported: true, hash: e.hash, fileId }]); await putAll(recs, blobs);
    }
    toast(plural(l.length, 'Nachbestellung gespeichert', 'Nachbestellungen gespeichert')); V.m = l.map(e => e.date.slice(0, 7)).sort().at(-1); go('/umsatz');
  }
}
/** Auftragsart und, bei Nachbestellungen, Betrag und Datum eines eingelesenen Belegs ändern. */
export function viaPanel(d) {
  const o = { net: d.fixNet == null ? '' : money(d.fixNet), date: d.date };
  return h('section.panel.stack', {}, h('h2', {}, 'Auftragsart'), choice('Auftragsart', Object.entries(VIA), d.via || 'direkt', async v => { await put('documents', { id: d.id, via: v }); toast('Geändert auf: ' + VIA[v]); render(true); }),
    d.fixNet != null ? [h('div.grid2', {}, field('Nettobetrag in €', input(o, 'net', { inputmode: 'decimal' })), field('Datum', input(o, 'date', { type: 'date' }))), h('div', {}, btn('Betrag und Datum speichern', 'check', async () => { if (!(dec(o.net) > 0) || !o.date) return toast('Bitte Betrag und Datum eintragen.'); await putAll([['documents', { id: d.id, fixNet: dec(o.net), date: o.date }], ...(S.files.has(d.fileId) ? [['files', { id: d.fileId, date: o.date }]] : [])]); toast('Gespeichert'); render(true); }))] : null);
}
