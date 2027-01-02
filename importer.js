/* Einlesen von Excel- und CSV-Listen in vier Schritten: Datei, Spalten, Abgleich mit der Kartei, Ergebnis */
import { h, norm, uid, iso, fmt, plural, tick } from './util.js';
import { S, putAll, purge, contactsOf, visitsOf, filesOf, documentsOf, nameKey, streetKey, phoneKey, presort } from './db.js';
import { btn, field, select, choice, toast, pick, progress, territories, COLORS, progressive, confirm } from './ui.js';
import { readTable } from './xlsx.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { samePerson } from './oldorders.js';
import { landOf } from './plz.js';
import { parseHistory, mergeHistory } from './historie.js';

const FIELDS = [['name', 'Firma', /^(firma|firmenname|kunde|kundenname|kundenname 1|name|unternehmen|einrichtung|name 1)$/], ['nameB', 'Firma, zweiter Teil', /^(kundenname 2|firmenname 2)$/], ['name2', 'Zusatz', /^(zusatz|firma 2|name 2|abteilung|namenszusatz|kundenname zusatz|kundenzusatz|kundenname 3|name 3)$/], ['number', 'Kundennummer', /^(kunden ?(nr|nummer|no)|kdnr|kd nr|kundennr|debitor.*|nummer|nr)$/],
  ['street', 'Straße und Hausnummer', /^(strasse.*|str|str nr|anschrift|adresse)$/], ['house', 'Hausnummer (eigene Spalte)', /^(hausnummer|haus nr|hausnr|hnr)$/], ['zip', 'PLZ', /^(plz|postleitzahl)$/], ['city', 'Ort', /^(ort|stadt|wohnort)$/], ['zipcity', 'PLZ und Ort zusammen', /^(plz ort|plz und ort|plz stadt)$/], ['city2', 'Ort, falls oben keiner steht', /^ort 2$/],
  ['shipZipcity', 'Lieferadresse: PLZ und Ort', /^liefer.*(plz|postleitzahl).*ort.*$/], ['shipZip', 'Lieferadresse: PLZ', /^liefer.*(plz|postleitzahl)$/], ['shipCity', 'Lieferadresse: Ort', /^(liefer.* ort|lieferort)$/], ['shipName', 'Lieferadresse: Firma', /^liefer.*(firma|name)$/], ['shipStreet', 'Lieferadresse: Straße', /^liefer(adresse|anschrift|strasse).*$/],
  ['phone', 'Telefon', /^(?!.* ap$)(telefon.*|tel|tel .*|festnetz.*|rufnummer.*|.*telefon ?(nr|nummer).*)$/], ['fax', 'Fax', /^(tele)?fax.*$/], ['email', 'E-Mail', /^(?!.* ap$)(e ?mail.*|mail.*)$/], ['territory', 'Gebiet', /^(gebiet|region|bezirk|tour|verkaufsgebiet)$/], ['klass', 'Kundenklasse', /^(klasse|kundenklasse|abc.*|kategorie)$/], ['rhythmWeeks', 'Rhythmus in Wochen', /^(rhythmus.*|besuchsrhythmus.*)$/],
  ['visitMode', 'Besuchsart', /^(besuchsart|termin|terminart)$/], ['visitHint', 'Hinweis zum Besuch', /^(hinweis.*|besuchshinweis)$/], ['last', 'Letzter Besuch', /^(letzter besuch|zuletzt besucht|letzter kontakt)$/], ['lastAct', 'Letzter Vorgang', /^(letzter vorgang|letzte aktion|letzter auftrag|letzte rechnung)$/], ['formerAD', 'Ehemaliger Außendienst', /^(ehemalig.*|ehem .*|frueherer (ad|aussendienst.*))$/],
  ['hItems', 'Bestellungen: Artikel', /^(gefuehrte artikel.*|artikel.*)$/], ['hNo', 'Bestellungen: Rechnungsnummer', /^rechnungs? ?(nummer|nr).*$/], ['hDate', 'Bestellungen: Auftragsdatum', /^auftrags? ?dat.*$/], ['hSum', 'Bestellungen: Umsatz', /^(umsatz.*|umsaetze.*)$/], ['notes', 'Notizen', /^(notiz.*|bemerkung.*|info.*|kommentar.*)$/],
  ['cName', 'Ansprechpartner: Name', /^(ansprechpartner.*|kontakt|kontaktperson|ap|zhd.*|z hd.*)$/], ['cRole', 'Ansprechpartner: Funktion', /^(funktion|position)$/], ['cPhone', 'Ansprechpartner: Telefon', /^(telefon ap|durchwahl)$/], ['cMobile', 'Handy', /^(.*handy.*|.*mobil.*)$/], ['cEmail', 'Ansprechpartner: E-Mail', /^(e ?mail ap)$/]];
/** Diese Ziele dürfen mehrere Spalten haben, es geht keine verloren. */
const MULTI = new Set(['phone', 'fax', 'email', 'cName', 'cPhone', 'cMobile', 'cEmail', 'notes']);
const guess = t => { const n = norm(t); return /mobil|handy/.test(n) ? 'cMobile' : FIELDS.find(f => f[2].test(n))?.[0] || ''; };
const mode = s => { const n = norm(s); return !n ? '' : /^nur spontan|ohne termin|unangemeldet/.test(n) ? 'nurspontan' : /nur|ausschliess/.test(n) && /termin/.test(n) ? 'termin' : /bevorzugt|moeglichst/.test(n) ? 'bevorzugt' : /spontan/.test(n) ? 'spontan' : /^(ja|termin)$/.test(n) ? 'termin' : null; };
function parseDate(s) { let m = String(s).match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/), y, mo, d; if (m) [d, mo, y] = [+m[1], +m[2], +m[3] + (m[3].length < 3 ? 2000 : 0)]; else if (m = String(s).match(/^(\d{4})-(\d\d)-(\d\d)/)) [y, mo, d] = [+m[1], +m[2], +m[3]]; else return ''; const x = new Date(y, mo - 1, d, 12); return x.getMonth() === mo - 1 && x.getDate() === d ? iso(x) : ''; }

/* ---------- Telefonnummern und E-Mail-Adressen ---------- */
const MAIL = /[^\s;,<>()"'|]+@[^\s;,<>()"'|]+\.[a-zA-Z]{2,}/g, digits = s => s.replace(/\D/g, '').length;
/** Spalte mit Telefonnummern: trennt mehrere Nummern in einer Zelle, lässt die Schreibweise stehen. */
function phoneCell(v, isFax) {
  const out = []; let fixed = 0, rest = [];
  for (const a of v.replace(MAIL, ' ').split(/[;|\n]|,(?=\s*[+(]?0)|\b(?:oder|und)\b/i)) for (const b of a.split(/\s*\/\s*(?=(?:\+|00|0\d{2,}))/).reduce((l, x) => { l.length && digits(l.at(-1)) < 6 ? l[l.length - 1] += '/' + x : l.push(x); return l; }, [])) {
    let t = b.replace(/\s+/g, ' ').trim().replace(/^(telefon|tel|fon)\b[.:\s]*/i, '').replace(/^[,\/:\s]+|[,\/:\s]+$/g, ''); if (!t) continue; if (digits(t) < 3) { if (/\p{L}/u.test(t)) rest.push(t); continue; }
    if (/^[1-9]\d{8,13}$/.test(t)) { fixed++; t = /^49\d{9,}$/.test(t) ? '+' + t : '0' + t; } out.push(isFax && !/fax/i.test(t) ? t + ' (Fax)' : t);
  }
  return { out, fixed, rest };
}
/** Freitext: findet Nummern, die mit 0 oder + beginnen, aber keine Datums- oder Zeitangaben. */
function phonesIn(t) {
  const out = []; for (const m of t.replace(MAIL, ' ').matchAll(/(^|[^\w.,+\/-])((?:\+\d{2}|\(?0\d{1,5}\)?)[\d \/().-]{3,}[\d*])/g)) { const x = m[2].trim(), n = digits(x); if (n < 7 || n > 15 || /^\d{1,2}\.\s?\d{1,2}\./.test(x) || /^\d{2}\.\d{2}\s*-/.test(x) || /^\d{2}\.\d{2}$/.test(x)) continue; out.push(/fax\W*$/i.test(t.slice(0, m.index + m[1].length)) ? x + ' (Fax)' : x); } return out;
}
const pKey = s => phoneKey(s) || norm(s).replace(/ /g, ''), addTo = (l, v, key) => { if (v && !l.some(x => key(x) === key(v))) l.push(v); }, lower = s => s.toLowerCase().trim();
export const listOf = s => String(s || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
const CO = /\b(g?gmbh|mbh|e\.? ?v\.?|ag|kg|ohg|gbr|stiftung)(?=\W|$)/i;
const plzOrt = s => { const m = s.match(/^(?:(D|DE|A|AT|CH)[- ])?(\d{4,5})\b[\s,]*(.*)$/i); return m ? [m[2], m[3]] : ['', s]; };
const join = (a, b) => [a, b].filter(Boolean).join('\n');

/** Wandelt Tabellenzeilen in Kunden um. Zeilen mit demselben Kunden werden zu einem mit mehreren Ansprechpartnern. */
export function buildRows(rows, head, map) {
  const out = [], idx = new Map(), nums = new Map(), warn = []; let skipped = 0, zero = 0, abroad = 0, fixed = 0, firm = 0;
  rows.slice(head + 1).forEach((r, ri) => {
    const o = {}, line = head + ri + 2, ph = [], em = [], fax = [], mob = [], cn = [], W = t => warn.push(`Zeile ${line}: ${t}`), note = t => { o.notes = join(o.notes, t); };
    const cells = []; map.forEach((k, c) => { const v = String(r[c] ?? '').trim(); if (k && v) cells.push([k, v, rows[head][c] || 'Spalte ' + (c + 1)]); });
    const grab = v => { for (const m of v.match(MAIL) || []) addTo(em, m, lower); for (const p of phonesIn(v)) (/\(Fax\)$/.test(p) ? fax : ph).push(p); };
    for (const [k, v, t] of cells) {
      if (k === 'phone' || k === 'fax' || k === 'cPhone' || k === 'cMobile') { for (const m of v.match(MAIL) || []) addTo(em, m, lower); const x = phoneCell(v, k === 'fax'); fixed += x.fixed; (k === 'fax' ? fax : k === 'phone' ? ph : mob).push(...x.out.map(n => k === 'cMobile' || k === 'cPhone' ? [n, k] : n)); if (x.rest.length) note(`${t}: ${x.rest.join(', ')}`); }
      else if (k === 'email' || k === 'cEmail') { const m = v.match(MAIL) || []; for (const x of m) k === 'cEmail' && !o.cEmail ? o.cEmail = x : addTo(em, x, lower); const rest = v.replace(MAIL, ' ').replace(/[\s;,<>()"'|]+/g, ' ').trim(); if (rest) { const p = phonesIn(v); ph.push(...p); if (!p.length) note(`${t}: ${rest}`); } }
      else if (k === 'cName') cn.push(v); else if (k === '+notes') { note(`${t}: ${v}`); grab(v); } else if (k === 'notes') { o.notes = o.notes ? `${v}\n${o.notes}` : v; grab(v); }
      else { o[k] = o[k] ? `${o[k]} ${v}` : v; if (k === 'name2' || k === 'nameB' || k === 'visitHint') grab(v); }
    }
    const nameParts = [o.name, o.nameB, o.name2].filter(Boolean).map(norm); if (!o.name && o.nameB) { o.name = o.nameB; o.nameB = ''; }
    if (!o.name) { if (cells.length) { skipped++; W('ohne Firmennamen, nicht übernommen'); } return; }
    if (o.nameB && !(' ' + norm(o.name) + ' ').includes(' ' + norm(o.nameB) + ' ')) o.name += ' ' + o.nameB; o.name = o.name.replace(/\s+/g, ' '); if (o.name2) o.name2 = o.name2.replace(/\s+/g, ' ');
    if (o.zipcity) { const [z, c] = plzOrt(o.zipcity); o.zip ||= z; o.city ||= c; }
    if (o.shipZipcity) { const [z, c] = plzOrt(o.shipZipcity); o.shipZip ||= z; o.shipCity ||= c; }
    if (o.city2) { if (!o.city) o.city = o.city2; else if (norm(o.city2).startsWith(norm(o.city) + ' ')) o.city = o.city2; else if (!(' ' + norm(o.city) + ' ').includes(' ' + norm(o.city2) + ' ')) note('Ort 2: ' + o.city2); }
    for (const k of ['zip', 'shipZip']) if (o[k]) { o[k] = o[k].replace(/^D[- ]/i, '').replace(/\s/g, ''); if (/^\d{4}$/.test(o[k])) { if (landOf(o.city || o.shipCity, ph)) abroad++; else { zero++; o[k] = '0' + o[k]; } } }
    if (o.house) o.street = [o.street, o.house].filter(Boolean).join(' ');
    const sameShip = (!o.shipStreet || streetKey(o.shipStreet) === streetKey(o.street)) && (!o.shipZip || o.shipZip === o.zip) && (o.shipStreet || !o.shipCity || norm(o.shipCity) === norm(o.city)) && (!o.shipName || nameKey(o.shipName) === nameKey(o.name)); if (sameShip) for (const k of ['shipName', 'shipStreet', 'shipZip', 'shipCity']) o[k] = '';
    const kl = o.klass?.toUpperCase().match(/^[ABC]$/)?.[0] || ''; if (o.klass && !kl) { W(`Klasse "${o.klass}" ist nicht A, B oder C, steht jetzt in den Notizen`); note('Klasse: ' + o.klass); }
    let vm = mode(o.visitMode); if (vm === null) { o.visitHint = [o.visitHint, o.visitMode].filter(Boolean).join(', '); vm = ''; }
    const day = (k, l) => { const d = o[k] ? parseDate(o[k]) : ''; if (o[k] && !d) { W(`Datum "${o[k]}" nicht erkannt, steht jetzt in den Notizen`); note(`${l}: ${o[k]}`); } return d; }, last = day('last', 'Letzter Besuch'), lastAct = day('lastAct', 'Letzter Vorgang');
    const hist = parseHistory({ items: o.hItems, nos: o.hNo, dates: o.hDate, sums: o.hSum }, parseDate); for (const t of hist.rest) { W(t); if (!/^Die Zahl/.test(t)) note(t); }
    const contacts = [], addC = k => { const x = contacts.find(y => samePerson(y.name, k.name)); if (!x) contacts.push(k); else for (const f in k) if (k[f] && !x[f]) x[f] = k[f]; };
    for (const v of cn) for (const part of v.split(/\s*(?:[\/;,\n]|\bund\b|\bu\.)\s*(?=(?:Herrn?|Frau|Hr|Fr)\b)|\n|;/)) {
      const ms = part.match(MAIL) || [], ps = phonesIn(part); let n = part.replace(MAIL, ' '); for (const p of ps) n = n.replace(p.replace(/ \(Fax\)$/, ''), ' '); n = n.replace(/\b(tel|telefon|mobil|handy|fax|e-?mail)\b[.:]*/gi, ' ').replace(/[\s,;:()-]+$/, '').replace(/\s+/g, ' ').trim().replace(/^Herrn\b/, 'Herr');
      const nk = norm(n); if (!nk) { ph.push(...ps); ms.forEach(m => addTo(em, m, lower)); continue; }
      if (nameParts.some(x => x === nk || (CO.test(n) && x.includes(nk)))) { firm++; ph.push(...ps); ms.forEach(m => addTo(em, m, lower)); continue; }
      if (CO.test(n)) { note('Ansprechpartner laut Liste: ' + n); ph.push(...ps); ms.forEach(m => addTo(em, m, lower)); continue; }
      addC({ name: n, role: '', phone: ps[0] || '', mobile: '', email: ms[0] || '' }); ph.push(...ps.slice(1)); ms.slice(1).forEach(m => addTo(em, m, lower));
    }
    if (!contacts.length && (o.cRole || o.cEmail)) contacts.push({ name: 'Ohne Namen', role: '', phone: '', mobile: '', email: '' });
    if (contacts[0]) { contacts[0].role ||= o.cRole || ''; contacts[0].email ||= o.cEmail || ''; }
    for (const [n, k] of mob) { const f = k === 'cMobile' ? 'mobile' : 'phone'; if (contacts.length === 1 && !contacts[0][f]) contacts[0][f] = n; else ph.push(n); }
    const phones = []; for (const p of [...ph, ...fax]) if (!contacts.some(k => [k.phone, k.mobile].some(x => x && pKey(x) === pKey(p)))) addTo(phones, p, pKey);
    const c = { name: o.name, name2: o.name2 || '', number: o.number || '', street: o.street || '', zip: o.zip || '', city: o.city || '', klass: kl, rhythmWeeks: parseInt(o.rhythmWeeks) || '', visitMode: vm || '', visitHint: o.visitHint || '', lastVisitImport: last, lastAct, formerAD: o.formerAD || '', shipName: o.shipName || '', shipStreet: o.shipStreet || '', shipZip: o.shipZip || '', shipCity: o.shipCity || '', notes: o.notes || '' };
    const key = nameKey(c.name) + '|' + c.zip + '|' + norm(c.street) + '|' + norm(c.name2), bn = c.number && nums.get(lower(c.number)), k2 = idx.get(key);
    const same = bn && (nameKey(bn.c.name) === nameKey(c.name) || (bn.c.zip === c.zip && streetKey(bn.c.street) === streetKey(c.street))) ? bn : k2 && (!c.number || !k2.c.number || c.number === k2.c.number) ? k2 : null;
    if (same) { same.lines.push(line); for (const k of contacts) { const x = same.contacts.find(y => samePerson(y.name, k.name)); if (!x) same.contacts.push(k); else for (const f in k) if (k[f] && !x[f]) x[f] = k[f]; } phones.forEach(p => addTo(same.phones, p, pKey)); em.forEach(m => addTo(same.emails, m, lower)); same.history = mergeHistory(same.history, hist.list); if (c.notes && !same.c.notes.includes(c.notes)) same.c.notes = join(same.c.notes, c.notes); for (const k of ['lastAct', 'lastVisitImport']) if (c[k] > same.c[k]) same.c[k] = c[k]; for (const k in c) if (!same.c[k] && c[k]) same.c[k] = c[k]; same.terr ||= o.territory || ''; return; }
    const e = { c, phones, emails: em, history: hist.list, contacts, terr: o.territory || '', lines: [line] }; idx.set(key, e); if (c.number && !bn) nums.set(lower(c.number), e); out.push(e);
  });
  if (zero) warn.unshift(`${plural(zero, 'vierstellige PLZ', 'vierstellige PLZ')} um die führende 0 ergänzt (Excel lässt sie weg)`);
  if (abroad) warn.unshift(`${plural(abroad, 'Adresse', 'Adressen')} aus der Schweiz oder Österreich erkannt, die PLZ bleibt vierstellig`);
  if (fixed) warn.unshift(`${plural(fixed, 'Telefonnummer', 'Telefonnummern')} um die führende 0 ergänzt (Excel lässt sie weg)`);
  if (firm) warn.unshift(`Bei ${plural(firm, 'Ansprechpartner', 'Ansprechpartnern')} stand nur der Firmenname, das wurde weggelassen`);
  for (const e of out) { e.c.phone = e.phones[0] || ''; e.c.phoneMore = e.phones.slice(1).join(', '); e.c.email = e.emails[0] || ''; e.c.emailMore = e.emails.slice(1).join(', '); e.c.history = e.history; }
  return { list: out, warn, skipped };
}

/* ---------- Mit der Kartei zusammenführen ---------- */
const zk = z => String(z || '').replace(/^0(?=\d{4}$)/, ''); // 08590 und 8590 gelten beim Vergleichen als gleich
const adrText = (s, z, c) => [s, [z, c].filter(Boolean).join(' ')].filter(Boolean).join(', '), adrKey = (s, z, c) => streetKey(s || '') + '|' + (zk(z) || norm(c));
/** Ergänzt einen vorhandenen Kunden. Vorhandenes bleibt stehen, Abweichendes geht in die Notizen. added nennt, was dazukommt. */
export function mergeInto(old, ks, e, territoryId = '') {
  const up = { ...old }, c = e.c, added = [], rest = [], A = t => { if (!added.includes(t)) added.push(t); };
  const on = nameKey(old.name), nn = nameKey(c.name), both = nameKey(`${old.name} ${old.name2 || ''}`);
  if (on !== nn) { if (nn === both || (nn.startsWith(both) && old.name2)) { up.name = c.name; up.name2 = ''; A('voller Name'); } else if (on && nn.startsWith(on)) { up.name = c.name; A('voller Name'); } else if (!on.startsWith(nn)) rest.push('Name laut Liste: ' + c.name); }
  for (const [k, l] of [['number', 'Kundennummer'], ['name2', 'Zusatz'], ['klass', 'Klasse'], ['formerAD', 'ehemaliger AD'], ['rhythmWeeks', 'Rhythmus'], ['visitMode', 'Besuchsart'], ['visitHint', 'Besuchshinweis']]) if (c[k]) { if (!up[k]) { if (k === 'name2' && nameKey(up.name).includes(nameKey(c.name2))) continue; up[k] = c[k]; A(l); } else if (norm(up[k]) !== norm(c[k]) && ['number', 'name2', 'formerAD', 'visitHint'].includes(k)) rest.push(`${l} laut Liste: ${c[k]}`); }
  const ownShip = [old.shipStreet, old.shipZip, old.shipCity], own = adrKey(old.street, old.zip, old.city), eq = (s, z, x) => adrKey(s, z, x) === own || (old.shipStreet && adrKey(s, z, x) === adrKey(...ownShip));
  if (!old.street && (!old.zip || !c.zip || zk(old.zip) === zk(c.zip))) { for (const k of ['street', 'zip', 'city']) if (c[k] && !up[k]) { up[k] = c[k]; A('Adresse'); } }
  else if (c.street && streetKey(c.street) === streetKey(old.street) && (!old.zip || !old.city) && (!old.zip || !c.zip || zk(old.zip) === zk(c.zip))) { for (const k of ['zip', 'city']) if (c[k] && !up[k]) { up[k] = c[k]; A('Adresse'); } }
  else if ((c.street || c.zip) && !eq(c.street, c.zip, c.city)) rest.push('Adresse laut Liste: ' + adrText(c.street, c.zip, c.city));
  if (c.shipStreet || c.shipCity || c.shipZip) { if (!old.shipStreet && !old.shipCity && !old.shipZip) { if (adrKey(c.shipStreet, c.shipZip, c.shipCity) !== adrKey(up.street, up.zip, up.city)) { for (const k of ['shipName', 'shipStreet', 'shipZip', 'shipCity']) up[k] = c[k] || ''; A('Lieferadresse'); } } else if (!eq(c.shipStreet, c.shipZip, c.shipCity)) rest.push('Lieferadresse laut Liste: ' + adrText(c.shipStreet, c.shipZip, c.shipCity)); }
  const contacts = [], all = [...ks]; for (const k of e.contacts) { const x = all.find(y => samePerson(y.name, k.name)); if (!x) { contacts.push(k); all.push(k); A('Ansprechpartner'); continue; } const u = { ...x }; let ch = false; for (const f of ['role', 'phone', 'mobile', 'email']) if (k[f]) { if (!u[f]) { u[f] = k[f]; ch = true; } else if (f === 'phone' || f === 'mobile' ? pKey(u[f]) !== pKey(k[f]) && !e.phones.includes(k[f]) : f === 'email' && lower(u[f]) !== lower(k[f])) (f === 'email' ? (e.xMail ??= []) : (e.xPhone ??= [])).push(k[f]); } if (ch && x.id) { contacts.push(u); all[all.indexOf(x)] = u; A('Angaben zum Ansprechpartner'); } }
  const ph = [up.phone, ...listOf(up.phoneMore)].filter(Boolean), em = [up.email, ...listOf(up.emailMore)].filter(Boolean), np = ph.length, nm = em.length, kp = all.flatMap(k => [k.phone, k.mobile]).filter(Boolean).map(pKey), km = all.map(k => lower(k.email || '')).filter(Boolean);
  for (const p of [...e.phones, ...(e.xPhone || [])]) if (!kp.includes(pKey(p))) addTo(ph, p, pKey); for (const m of [...e.emails, ...(e.xMail || [])]) if (!km.includes(lower(m))) addTo(em, m, lower);
  if (ph.length > np) { up.phone = ph[0]; up.phoneMore = ph.slice(1).join(', '); A(plural(ph.length - np, 'Telefonnummer', 'Telefonnummern')); } if (em.length > nm) { up.email = em[0]; up.emailMore = em.slice(1).join(', '); A(plural(em.length - nm, 'E-Mail-Adresse', 'E-Mail-Adressen')); }
  const noT = old.terrAuto || !S.territories.has(old.territoryId); if (territoryId && noT) { up.territoryId = territoryId; if (old.terrAuto) up.terrAuto = false; } if (e.terr && noT) A('Gebiet'); if ((c.lastVisitImport || '') > (old.lastVisitImport || '')) { up.lastVisitImport = c.lastVisitImport; A('letzter Besuch'); } if ((c.lastAct || '') > (old.lastAct || '')) { up.lastAct = c.lastAct; A('letzter Vorgang ' + fmt(c.lastAct)); }
  if (e.history.length) { const n = (old.history || []).filter(x => !x.loose).length; up.history = mergeHistory(old.history, e.history); const d = up.history.filter(x => !x.loose).length - n; if (d) A(plural(d, 'Auftrag', 'Aufträge')); else if (up.history.length > (old.history || []).length) A('Artikel'); }
  const have = new Set(String(old.notes || '').split('\n').map(norm)), add = [...String(c.notes || '').split('\n'), ...rest].filter(t => t.trim() && !have.has(norm(t))); if (add.length) { up.notes = [old.notes, ...add].filter(Boolean).join('\n'); A('Notizen'); }
  return { up, contacts, added, rest };
}
export async function runImport(list, set = () => { }) {
  const importId = uid(), recs = [], tm = new Map(territories().map(t => [norm(t.name), t.id])), now = new Map(), cons = new Map(), before = new Map(), beforeK = new Map(), fresh = [], freshK = [], leer = new Set(); let nNew = 0, nUp = 0, nSkip = 0, nOrders = 0, ci = tm.size;
  for (const e of list) {
    if (e.act === 'skip') { nSkip++; continue; } nOrders += e.history.filter(x => !x.loose).length;
    let territoryId = ''; if (e.terr) { const k = norm(e.terr), k2 = k.replace(/^gebiet /, ''), hit = [k, k2, 'gebiet ' + k2].find(x => tm.has(x)); if (hit) territoryId = tm.get(hit); else { territoryId = uid(); tm.set(k, territoryId); recs.push(['territories', { id: territoryId, name: e.terr.replace(/^Gebiet\s+/i, ''), color: COLORS[ci++ % COLORS.length], zips: '', importId }]); } }
    if (e.act === 'merge') {
      const id = e.dup.c.id, old = now.get(id) || S.customers.get(id), ks = cons.get(id) || contactsOf(id); if (!before.has(id)) before.set(id, structuredClone(S.customers.get(id)));
      const m = mergeInto(old, ks, e, territoryId), kl = [...ks]; now.set(id, m.up);
      for (const k of m.contacts) { if (k.id) { if (!beforeK.has(k.id) && S.contacts.has(k.id)) beforeK.set(k.id, structuredClone(S.contacts.get(k.id))); kl[kl.findIndex(x => x.id === k.id)] = k; } else { const n = { note: '', ...k, id: uid(), customerId: id, order: kl.length, importId }; freshK.push(n.id); kl.push(n); } } cons.set(id, kl); nUp++; if (!e.terr) leer.add(id);
    } else { const id = uid(); fresh.push(id); if (!e.terr) leer.add(id); recs.push(['customers', { ...e.c, id, territoryId, inactive: false, importId }]); e.contacts.forEach((k, i) => recs.push(['contacts', { note: '', ...k, id: uid(), customerId: id, order: i, importId }])); nNew++; }
  }
  for (const c of now.values()) recs.push(['customers', c]); for (const l of cons.values()) for (const k of l) recs.push(['contacts', k]);
  await putAll(recs); const sorted = await presort(leer); set(1);
  const undo = async () => {
    const back = (s, m) => [...m.values()].filter(r => S[s].has(r.id)).map(r => { const cur = S[s].get(r.id), x = { ...r }; for (const k in cur) if (!(k in r)) x[k] = Array.isArray(cur[k]) ? [] : ''; return [s, x]; });
    await putAll(sorted.filter(id => S.customers.get(id)?.terrAuto).map(id => ['customers', { id, territoryId: '', terrAuto: false }]));
    await putAll([...back('customers', before), ...back('contacts', beforeK)]); await purge(freshK.filter(id => S.contacts.has(id)).map(id => ['contacts', id]));
    const l = fresh.filter(id => S.customers.has(id) && !visitsOf(id).length && !filesOf(id).length && !documentsOf(id).length); await purge(l.flatMap(id => [['customers', id], ...contactsOf(id).map(k => ['contacts', k.id])])); await purge(territories().filter(t => t.importId === importId && ![...S.customers.values()].some(c => c.territoryId === t.id)).map(t => ['territories', t.id]));
  };
  return { importId, nNew, nUp, nSkip, nOrders, nSorted: sorted.length, terr: recs.filter(r => r[0] === 'territories').length, undo };
}
const STOP = new Set(['gmbh', 'ggmbh', 'haus', 'herr', 'frau', 'firma', 'gesellschaft', 'stiftung', 'verein', 'fuer', 'und', 'der', 'die', 'das', 'von', 'zentrum', 'betriebs', 'verwaltung', 'deutschland', 'deutsche', 'stadt']);
const words = c => new Set(norm(`${c.name} ${c.name2 || ''}`).split(' ').filter(w => w.length > 3 && !STOP.has(w) && !norm(c.city).split(' ').includes(w)));
const alike = (a, b) => { const x = nameKey(a.name), y = nameKey(b.name); if (x && y && (x.startsWith(y) || y.startsWith(x))) return true; const w = words(b); return [...words(a)].some(t => w.has(t)); };
/** Sucht zu jedem Kunden der Liste den passenden in der Kartei: über Kundennummer, Anschrift (auch Lieferadresse), Name mit PLZ und Telefonnummer. */
function matcher(list) {
  const m = new Map(), put = (k, c) => { if (!k) return; const l = m.get(k); if (!l) m.set(k, [c]); else if (!l.includes(c)) l.push(c); };
  const adr = (s, z, c) => s && /\d/.test(s) ? [z && 's' + streetKey(s) + '|' + zk(z), c && 'c' + streetKey(s) + '|' + norm(c).split(' ')[0]].filter(Boolean) : [];
  const keys = (c, tel) => ({ num: c.number ? ['n' + lower(String(c.number))] : [], adr: [...adr(c.street, c.zip, c.city), ...adr(c.shipStreet, c.shipZip, c.shipCity)], name: nameKey(c.name) && c.zip ? ['a' + nameKey(c.name) + zk(c.zip), c.name2 && 'a' + nameKey(c.name + c.name2) + zk(c.zip)].filter(Boolean) : [], tel: tel.map(phoneKey).filter(Boolean).map(p => 't' + p) });
  const telOf = c => [c.phone, ...listOf(c.phoneMore), ...(c.id ? contactsOf(c.id).flatMap(k => [k.phone, k.mobile]) : [])].filter(Boolean), add = c => { for (const l of Object.values(keys(c, telOf(c)))) for (const k of l) put(k, c); }; for (const c of list) add(c);
  const P = { num: 100, name: 55, adr: 50, tel: 20 }, WHY = { num: 'gleiche Kundennummer', adr: 'gleiche Adresse', name: 'gleicher Name und gleiche PLZ', tel: 'gleiche Telefonnummer' };
  return { add, find(c) {
    const hit = new Map(); for (const [t, l] of Object.entries(keys(c, telOf(c)))) for (const k of l) for (const x of m.get(k) || []) { const h = hit.get(x) || { c: x, t: new Set() }; h.t.add(t); hit.set(x, h); }
    let best = null; for (const h of hit.values()) { h.alike = alike(c, h.c); h.clash = !!(c.number && h.c.number && lower(String(c.number)) !== lower(String(h.c.number))); h.s = [...h.t].reduce((a, t) => a + P[t], 0) + (h.alike ? 15 : 0) - (h.clash ? 90 : 0); if (!best || h.s > best.s) best = h; }
    if (!best) return null; best.why = [...best.t].map(t => WHY[t]).join(', ') + (best.clash ? ', aber andere Kundennummer' : best.alike ? '' : ', aber anderer Name'); best.sure = !best.clash && (best.t.has('num') || best.t.has('adr') || best.t.has('name')); return best;
  } };
}
export function checkDups(list) {
  const ix = matcher(S.customers.values()), own = matcher([]), taken = new Map();
  for (const e of list) { const d = ix.find(e.c); e.dup = d && { c: d.c, sure: d.sure, why: d.why, s: d.s, t: d.t }; e.act = d?.sure ? 'merge' : 'new'; e.check = !!d && (!d.sure || !d.alike || (d.t.size === 1 && d.t.has('name') && e.c.street && d.c.street && streetKey(e.c.street) !== streetKey(d.c.street))) && !(d.s < 0); if (d?.s < 0) e.dup = null; }
  // Auf denselben vorhandenen Kunden darf nur eine Zeile zielen, außer die Kundennummer stimmt
  for (const e of [...list].filter(e => e.act === 'merge').sort((a, b) => b.dup.s - a.dup.s)) { const f = taken.get(e.dup.c.id); if (!f) taken.set(e.dup.c.id, e); else if (!e.dup.t.has('num') && !(!f.c.number !== !e.c.number && streetKey(f.c.street) === streetKey(e.c.street) && alike(f.c, e.c))) { e.act = 'new'; e.check = true; e.dup.sure = false; e.dup.why += `. Zeile ${f.lines[0]} passt besser zu diesem Kunden`; } }
  for (const e of list) { if (!e.dup) { const d = own.find(e.c); if (d && !d.clash && d.s > 30) { e.dup = { c: d.c, why: d.why, inFile: true, sure: false }; e.check = true; } } own.add(e.c); }
}
export async function importView() {
  const box = h('div.stack'); step1(); return h('div.stack', {}, top('Liste einlesen', '/mehr'), box);
  function step1() {
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Datei auswählen'), h('p', {}, 'Geeignet sind Excel-Dateien (.xlsx) und CSV-Dateien. Eine Numbers-Tabelle vorher als Excel exportieren. Die Datei bleibt auf diesem Gerät.'), h('div', {}, btn('Datei auswählen', 'file', async () => { const [f] = await pick('', false); if (!f) return; const p = progress('Datei wird gelesen'); let t; try { await tick(); t = await readTable(f); } finally { p.done(); } step2(t); }, 'primary big'))));
  }
  function step2(tabs) {
    let ti = 0, head, map; tabs.forEach((t, i) => { if (t.rows.length > tabs[ti].rows.length) ti = i; });
    const init = () => { const r = tabs[ti].rows; let best = -1; r.slice(0, 15).forEach((x, i) => { const s = x.filter(guess).length; if (s > best) { best = s; head = i; } }); remap(); };
    const remap = () => { const w = Math.max(...tabs[ti].rows.slice(0, 50).map(r => r.length)), used = new Set(); map = Array.from({ length: w }, (_, c) => { const g = guess(tabs[ti].rows[head][c]); if (!g || (used.has(g) && !MULTI.has(g))) return ''; used.add(g); return g; }); };
    const draw = () => {
      const r = tabs[ti].rows, ex = c => { const l = []; for (const x of r.slice(head + 1)) { if (x[c]) l.push(x[c]); if (l.length > 2) break; } return l.join(' | ').replace(/\s+/g, ' ').slice(0, 90); };
      box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Spalten zuordnen'), h('p', {}, 'Die App hat deine Spalten schon zugeordnet. Links steht deine Spalte mit Beispielen, rechts wohin sie gehört. Ändere nur, was nicht passt.'), h('div.grid2', {}, tabs.length > 1 && field('Tabellenblatt', select(tabs.map((t, i) => [String(i), `${t.name} (${t.rows.length} Zeilen)`]), String(ti), v => { ti = +v; init(); draw(); })), field('Zeile mit den Überschriften', select(r.slice(0, 15).map((x, i) => [String(i), `${i + 1}: ${x.filter(Boolean).slice(0, 4).join(', ').slice(0, 50)}`]), String(head), v => { head = +v; remap(); draw(); }))),
        h('div', {}, map.map((k, c) => (r[head][c] || ex(c)) ? h('div.item', {}, h('span', {}, h('b', {}, r[head][c] || `Spalte ${c + 1}`), h('small.muted', {}, ex(c) || 'leer')), h('div', { style: { flex: '1 1 230px' } }, select([['', 'Nicht übernehmen'], ...FIELDS.map(f => [f[0], f[1]]), ['+notes', 'In die Notizen schreiben']], k, v => { map[c] = v; }, `Ziel für ${r[head][c]}`))) : null))),
        h('div.savebar', {}, btn('Andere Datei', 'back', step1), btn('Weiter zur Prüfung', 'right', () => { if (!map.includes('name')) return toast('Bitte eine Spalte als "Firma" zuordnen.'); step3(buildRows(r, head, map), () => draw()); }, 'primary big')));
    };
    init(); draw();
  }
  function step3(res, prev) {
    const { list, warn } = res; if (!list.length) return toast('Unter den Überschriften stehen keine Kunden.'); checkDups(list);
    const chk = list.filter(e => e.dup && e.check), sicher = list.filter(e => e.dup && !e.check), nt = [...new Set(list.map(e => e.terr).filter(Boolean))], ohne = list.filter(e => !e.terr).length, nO = list.reduce((a, e) => a + e.history.filter(x => !x.loose).length, 0), sum = h('p'), dl = h('div'), sl = h('div');
    const draw = () => { const n = a => list.filter(e => e.act === a).length; sum.textContent = `${n('new')} neu anlegen, ${n('merge')} ergänzen, ${n('skip')} überspringen.${nO ? ` Dabei ${plural(nO, 'Auftrag', 'Aufträge')} für die Bestellhistorie.` : ''}`; };
    const where = c => [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const row = e => { const d = e.dup.c, neu = h('p.muted'), show = () => { const m = e.act === 'merge' && mergeInto(d, contactsOf(d.id), e); neu.textContent = m ? m.added.length ? 'Kommt dazu: ' + m.added.join(', ') : 'Es ist schon alles eingetragen.' : ''; }; show(); return h('div.eintrag', {}, h('p', {}, h('b', {}, e.c.name), ` (Zeile ${e.lines[0]})`, h('br'), where(e.c)), h('p', {}, h('span.muted', {}, e.dup.inFile ? 'In derselben Datei: ' : 'In der Kartei: '), d.name, h('br'), where(d)), h('p.muted', {}, e.dup.why + '.'), neu, choice('Was tun?', [...(e.dup.inFile ? [] : [['merge', 'Vorhandenen ergänzen']]), ['new', 'Neu anlegen'], ['skip', 'Überspringen']], e.act, v => { e.act = v; show(); draw(); })); };
    const drawD = () => { progressive(dl, chk, row, 30); progressive(sl, sicher, row, 30); };
    draw(); drawD(); const alle = (l, a) => () => { l.forEach(e => { if (a !== 'merge' || !e.dup.inFile) e.act = a; }); draw(); drawD(); };
    box.replaceChildren(...[h('section.panel.stack', {}, h('h2', {}, `${plural(list.length, 'Kunde', 'Kunden')} gefunden`), sum, h('p', {}, nt.length ? `Gebiete aus der Liste: ${nt.join(', ')}. ` : 'Die Liste enthält keine Gebiete. ', ohne && nt.length ? `${plural(ohne, 'Kunde hat', 'Kunden haben')} kein Gebiet. Die App sortiert sie danach nach PLZ ein und markiert sie mit "(prüfen)".` : ''), warn.length ? h('details', {}, h('summary', { style: { cursor: 'pointer', padding: '8px 0' } }, plural(warn.length, 'Hinweis', 'Hinweise')), h('ul', {}, warn.slice(0, 300).map(w => h('li', {}, w)))) : null),
      chk.length ? h('section.panel', {}, h('h2', {}, `Bitte kurz ansehen (${chk.length})`), h('p.muted', {}, 'Hier passt etwas nicht ganz zusammen, zum Beispiel gleiche Adresse, aber anderer Name. Die App hat schon etwas vorgeschlagen.'), h('div.row', { style: { margin: '10px 0' } }, btn('Alle ergänzen', '', alle(chk, 'merge')), btn('Alle neu anlegen', '', alle(chk, 'new')), btn('Alle überspringen', '', alle(chk, 'skip'))), dl) : null,
      sicher.length ? h('details.panel', {}, h('summary', {}, h('b', {}, `Sicher erkannt, wird ergänzt (${sicher.length})`)), h('p.muted', { style: { margin: '10px 0' } }, 'Vorhandenes bleibt stehen. Weicht etwas ab, steht es danach in den Notizen.'), sl) : null,
      h('div.savebar', {}, btn('Zurück', 'back', prev), btn('Jetzt einlesen', 'check', async () => { const p = progress('Kunden werden eingelesen'); let r; try { await tick(); r = await runImport(list, p.set); } finally { p.done(); } step4(r); }, 'primary big'))].filter(Boolean));
    scrollTo(0, 0);
  }
  function step4(r) {
    const none = [...S.customers.values()].filter(c => !c.territoryId).length;
    box.replaceChildren(...[h('section.panel.stack', {}, h('h2', {}, 'Fertig eingelesen'), h('p', {}, `${plural(r.nNew, 'Kunde', 'Kunden')} neu angelegt, ${r.nUp} ergänzt, ${r.nSkip} übersprungen.${r.nOrders ? ` ${plural(r.nOrders, 'Auftrag steht', 'Aufträge stehen')} jetzt in der Bestellhistorie.` : ''}${r.terr ? ` ${plural(r.terr, 'Gebiet', 'Gebiete')} neu angelegt.` : ''}`), r.nSorted ? h('p', {}, `${plural(r.nSorted, 'Kunde', 'Kunden')} ohne Gebiet nach PLZ einsortiert und mit "(prüfen)" markiert.`) : null, h('div.row', {}, btn('Kunden ansehen', 'people', () => go('/kunden'), 'primary'), btn('Weitere Liste einlesen', 'file', step1), r.nSorted ? btn('Gebiete prüfen', 'nav', () => go('/gebiete/pruefen')) : null, none && S.territories.size ? btn(`${plural(none, 'Kunde', 'Kunden')} ohne Gebiet zuordnen`, 'nav', () => go('/gebiete/vorschlaege')) : null),
      r.nNew || r.nUp ? h('div', {}, btn('Einlesen rückgängig machen', 'trash', async () => { if (!await confirm('Einlesen rückgängig machen?', `Neu angelegte Kunden werden entfernt, ergänzte Kunden bekommen ihren Stand von vorher zurück. Kunden, bei denen inzwischen ein Besuch oder Beleg steht, bleiben.`, 'Rückgängig machen', true)) return; await r.undo(); toast('Einlesen rückgängig gemacht'); render(); }, 'quiet danger')) : null)); scrollTo(0, 0].filter(Boolean));
  }
}
