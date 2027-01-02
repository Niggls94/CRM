/* Mails und Bestellungen dem richtigen Kunden zuordnen und in der Akte ablegen.
   Liest PDFs mit Text, .eml-Dateien und eingefügten Text. Reine Scans werden über den Dateinamen zugeordnet. Nichts verlässt das Gerät. */
import { h, norm, uid, iso, today, fmt, plural, tick, safeName } from './util.js';
import { S, put, putAll, purge, contactsOf, setting, nameKey, streetKey, phoneKey } from './db.js';
import { btn, field, input, choice, toggle, dialog, toast, pick, progress, customerPicker, pdfPane } from './ui.js';
import { top } from './views.js';
import { clean, FORM, MAIL, readPages, segments, sortLines, parseName, samePerson, nicePerson } from './oldorders.js';
import { geocodeLater } from './geo.js';

const FREE = /@(gmx|web|t-online|gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|freenet|aol|posteo|mailbox|1und1|arcor|vodafone)\./i, MON = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];
const mailsIn = s => [...String(s).matchAll(new RegExp(MAIL.source, 'gu'))].map(m => m[0].toLowerCase());
const own = () => { const c = setting('company') || {}, f = (c.foot || []).flat().join(' '); return { dom: '@' + (String(c.mail || '').split('@')[1] || 'mti.eu').toLowerCase(), tel: phonesIn(f).map(p => phoneKey(p.s).slice(0, 8)) }; };
/** Telefonnummern einer Zeile, Fax ausgenommen. */
function phonesIn(line) {
  const out = []; for (const m of String(line).matchAll(/(?:\+\s?\d{2}|\b0)[\d\s\/().\-]{5,}\d/g)) { const s = clean(m[0]), d = s.replace(/\D/g, ''); if (d.length < 7 || d.length > 15 || /^\d{1,2}\.\d{1,2}\.\d{2,4}/.test(s)) continue; const before = line.slice(0, m.index); out.push({ s: s.replace(/^\+\s+/, '+').replace(/\(0\)\s*/, ''), fax: /fax[^\d]*$/i.test(before) }); } return out;
}
export function dateIn(s) {
  let m = String(s).match(/\b(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})\b/); if (m) return ok(m[3], +m[2], +m[1]); m = String(s).match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (m) return ok(m[1], +m[2], +m[3]);
  m = String(s).match(/\b(\d{1,2})\.?[\s\-]+(\p{L}{3,9})\.?[\s\-]+(\d{4})\b/u); if (m) { const k = m[2].toLowerCase().replace('mrz', 'mär').replace('mar', 'mär').replace('may', 'mai').replace('oct', 'okt').replace('dec', 'dez').slice(0, 3), i = MON.indexOf(k); if (i >= 0) return ok(m[3], i + 1, +m[1]); } return '';
  function ok(y, mo, d) { y = +y < 100 ? 2000 + +y : +y; const x = new Date(y, mo - 1, d, 12); return y > 1999 && y < 2100 && x.getMonth() === mo - 1 && x.getDate() === d ? iso(x) : ''; }
}

/* ---------- Eingang lesen ---------- */
/** .eml: Kopfzeilen, Text und Anhänge. */
export function parseEml(bytes) {
  const latin = new TextDecoder('latin1').decode(bytes), raw = b => Uint8Array.from(b, c => c.charCodeAt(0)), dec = (b, cs) => { try { return new TextDecoder(cs || 'utf-8').decode(b); } catch { return new TextDecoder().decode(b); } };
  const qp = s => raw(s.replace(/=\r?\n/g, '').replace(/=([\dA-F]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16)))), b64 = s => { try { return raw(atob(s.replace(/[^A-Za-z\d+/=]/g, ''))); } catch { return new Uint8Array(); } };
  const word = s => s.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, c, e, t) => dec(/b/i.test(e) ? b64(t) : qp(t.replace(/_/g, ' ')), c)), files = []; let text = '', html = '';
  const split = s => { const m = s.match(/\r?\n\r?\n/), i = m ? m.index : s.length, H = {}; for (const l of s.slice(0, i).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const j = l.indexOf(':'); if (j > 0) H[l.slice(0, j).toLowerCase()] ??= l.slice(j + 1).trim(); } return [H, m ? s.slice(i + m[0].length) : '']; };
  const walk = (s, depth) => {
    const [H, body] = split(s), ct = H['content-type'] || 'text/plain', bd = ct.match(/boundary="?([^";]+)"?/i)?.[1]; if (/^multipart/i.test(ct) && bd && depth < 8) { for (const p of body.split('--' + bd).slice(1)) if (!p.startsWith('--')) walk(p.replace(/^\r?\n/, ''), depth + 1); return H; }
    const enc = H['content-transfer-encoding'] || '', b = /base64/i.test(enc) ? b64(body) : /quoted/i.test(enc) ? qp(body) : raw(body), cs = ct.match(/charset="?([^";\s]+)/i)?.[1], cd = H['content-disposition'] || '', fn = word((cd + ';' + ct).match(/(?:file)?name\*?="?([^";]+)"?/i)?.[1] || '').replace(/^utf-8''/i, '');
    if (/^message\/rfc822/i.test(ct)) { walk(dec(b, 'latin1'), depth + 1); return H; } if (/attachment/i.test(cd) || (fn && !/^text\/(plain|html)/i.test(ct))) { let n = fn; try { n = decodeURIComponent(fn); } catch { } files.push({ name: n || 'Anhang', mime: ct.split(';')[0].trim().toLowerCase(), data: b, inline: /inline/i.test(cd) || !!H['content-id'] }); }
    else if (/^text\/html/i.test(ct)) html ||= dec(b, cs); else if (/^text\//i.test(ct)) text += (text ? '\n' : '') + dec(b, cs); return H;
  };
  const H = walk(latin, 0); if (!text.trim() && html) { const d = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, '\n$&'), 'text/html'); d.querySelectorAll('style,script,head').forEach(x => x.remove()); text = d.body?.textContent || ''; }
  const utf = s => { const t = word(s || ''); return /[\x80-\xff]/.test(t) && t === (s || '') ? dec(raw(t)) : t; };
  return { from: utf(H.from), to: utf(H.to), subject: utf(H.subject), date: H.date || '', text: text.replace(/\r/g, '').replace(/\u00a0/g, ' ').replace(/\n[ \t]*(\n[ \t]*){2,}/g, '\n\n').trim(), files };
}
export const mailText = m => [`Von: ${m.from}`, `Gesendet: ${m.date}`, `An: ${m.to}`, `Betreff: ${m.subject}`, '', m.text].join('\n');
/** Macht aus jeder Quelle Zeilen und zusammenhängende Textblöcke. */
async function source(file) {
  const buf = await file.arrayBuffer(), e = { file, name: clean(file.name), files: [], lines: [], blocks: [], text: '', made: '', scan: false, tel: [] };
  e.hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (/\.eml$/i.test(file.name) || file.type === 'message/rfc822') { const m = parseEml(new Uint8Array(buf)); e.kind = 'eml'; e.text = mailText(m); e.files = m.files.filter(f => !(f.inline && /^image\//.test(f.mime))); }
  else if (/\.txt$/i.test(file.name) || file.type === 'text/plain') { e.kind = 'txt'; e.text = new TextDecoder().decode(buf).normalize('NFC'); }
  else {
    e.kind = 'pdf'; const info = {}, pages = await readPages(new Uint8Array(buf), info); e.made = info.date || ''; e.scan = !pages.some(p => p.t.length);
    for (const p of pages) { const g = segments(p.t), rows = []; for (const s of g) { const r = rows.at(-1); if (r && Math.abs(r[0].y - s.y) <= 3) r.push(s); else rows.push([s]); } e.lines.push(...rows.map(r => clean(r.sort((a, b) => a.x - b.x).map(s => s.s).join('  ')))); const used = new Set(); for (const s of g) { if (used.has(s)) continue; const b = [s]; used.add(s); for (const x of g) if (!used.has(x) && Math.abs(x.x - s.x) < 5 && x.y > b.at(-1).y && x.y - b.at(-1).y < Math.max(s.h, x.h) * 1.75) { b.push(x); used.add(x); } e.blocks.push(b.map(x => x.s)); b.forEach((x, i) => { x.above = b[i - 1]?.s || ''; }); }
      for (const r of rows) r.forEach((x, i) => e.tel.push([x.s, (r[i - 1]?.s || '') + ' ' + x.above])); }
    e.text = e.lines.join('\n');
  }
  if (e.kind !== 'pdf') { e.lines = e.text.split('\n').map(clean); e.tel = e.lines.map(l => [l, '']); let b = []; for (const l of [...e.lines, '']) { if (l) b.push(l); else if (b.length) { e.blocks.push(b); b = []; } } } return e;
}
/** Liest Absender, Betreff, Datum, Ansprechpartner, Telefon und Anschrift heraus. */
export async function readMail(file) {
  const e = await source(file), o = own(), L = e.lines, all = L.join('\n'), hd = re => L.map(l => l.match(re)?.[1]).filter(Boolean).map(clean);
  const froms = hd(/^(?:Von|From):\s*(.+)$/i), from = froms.find(f => mailsIn(f).some(m => !m.endsWith(o.dom))) || '', name = parseName(file.name.replace(/\.(eml|txt)$/i, '.pdf'));
  e.mails = [...new Set([...mailsIn(from), ...mailsIn(all)])].filter(m => !m.endsWith(o.dom)); e.email = e.mails.find(m => !/^(invoice|rechnung|noreply|no-reply|buchhaltung)/i.test(m)) || e.mails[0] || ''; if (e.email && (!from || !mailsIn(from).includes(e.email)) && mailsIn(from)[0]) e.email = mailsIn(from)[0];
  e.phones = e.tel.flatMap(([l, lab]) => /fax|\bihre\b|bestellnummer|\bUID\b|konto|iban/i.test(lab) ? [] : phonesIn(l)).filter(p => !p.fax && !o.tel.some(t => t && phoneKey(p.s).startsWith(t.slice(0, 7)))).map(p => p.s).filter((p, i, a) => a.findIndex(q => phoneKey(q) === phoneKey(p)) === i);
  e.subject = hd(/^(?:Betreff|Subject):\s*(.+)$/i)[0] || (e.blocks.some(b => /^Bestellung$/i.test(b[0]) || b.some(l => /^Bestellnummer/i.test(l))) ? 'Bestellung ' + (all.match(/Bestellnummer[\s\S]{0,120}?\b([A-Z\d]{0,4}\/?\d{6,}(?:-\d+)?)/)?.[1] || '') : '').trim();
  const di = froms.length && from ? L.findIndex(l => l.includes(from)) : -1, near = di >= 0 ? L.slice(Math.max(0, di - 4), di + 6) : L, dl = near.map(l => l.match(/^(?:Gesendet|Datum|Date|Sent):?\s+(.+)$/i)?.[1]).find(x => x && dateIn(x)) || L.map(l => l.match(/^(?:Gesendet|Datum|Date|Sent):?\s+(.+)$/i)?.[1]).find(x => x && dateIn(x)) || L.map(l => l.match(/Datum\D{0,20}(.+)$/i)?.[1]).find(x => x && dateIn(x)) || L.find(l => dateIn(l)) || '';
  e.date = dateIn(dl); if (!e.date || e.date > today()) e.date = e.made && e.made <= today() ? e.made : today(); e.dateSure = !!dateIn(dl) || !!e.made;
  // Ansprechpartner: beschriftetes Feld, Name unter dem Gruß, Name im Absender
  const isName = s => /^(?:(?:Herrn?|Frau|Hr\.|Fr\.)\s+)?(?:(?:Dr|Prof|Dipl)\.?(?:-\p{L}+\.?)?\s+)*\p{Lu}[\p{L}\-']+(?:\s+(?:von|van|de|zu|der))?(?:\s+\p{Lu}[\p{L}\-'.]*){0,2}$/u.test(s) && !new RegExp(`(?:^|\\s)${FORM}(?:\\s|$)`, 'i').test(s) && !/einkauf|technik|purchasing|verwaltung|zentral|service|leitung|haus|info|abteilung|klinik|heim|stadt|gemeinde|material|bestell|auftrag|grüße|(?:straße|str\.?|weg|platz|allee|ring|gmbh)$/i.test(s), flip = s => { const m = s.match(/^(\p{Lu}[\p{L}\-]+),\s*(\p{Lu}[\p{L}\-]+)$/u); return m ? `${m[2]} ${m[1]}` : s; };
  const lab = L.map((l, i) => { const m = l.match(/Ansprechpartner(?:in|:in)?(?:\/Telefon)?\s*:?\s*(.*)$/i); return m && m[1]; }).filter(Boolean).map(s => flip(clean(s.split(/\/|\s{2,}|\d/)[0]))).find(isName) || e.blocks.flatMap(b => b.map((l, i) => /^Ansprechpartner/i.test(l) ? flip(clean((b[i + 1] || '').split(/\/|\d/)[0])) : '')).find(s => s && isName(s));
  let sig = ''; const gi = L.map((l, i) => /(mit\s+)?(freundlichen|besten|herzlichen|vielen)\s+gr(ü|ue)(ß|ss)en?|(beste|viele|liebe|freundliche|herzliche)\s+gr(ü|ue)(ß|ss)e|^(MfG|VG|LG|(best|kind) regards)/i.test(l) ? i : -1).filter(i => i >= 0); for (const i of gi) { for (const l of L.slice(i + 1, i + 9)) { const s = clean(l.replace(/^(im auftrag|i\.\s?a\.|i\.\s?v\.|ppa\.|gez\.)\s*/i, '')); if (s && isName(s) && s.includes(' ')) { sig = s; break; } } if (sig) break; }
  const disp = flip(clean(from.replace(/<.*$|\(.*$/g, '').replace(/["']/g, ''))); e.contact = nicePerson(sig || lab || (isName(disp) && disp.includes(' ') ? disp : '') || name.contact || fromMail(e.email) || '');
  // Anschrift: Block mit PLZ-Zeile, der nicht unsere eigene ist
  let adr = null; for (const b of e.blocks) { const zi = b.findIndex(l => /^(?:(?:D|DE|A|CH)\s?-\s?)?\d{4,5}\s+\p{L}/iu.test(l)); if (zi < 1 || b.slice(0, zi).some(l => /^MTI\b/.test(l))) continue; const cut = b.slice(0, zi).findLastIndex(l => /gr(ü|ue)(ß|ss)e|regards|^im auftrag/i.test(l) || (e.contact && samePerson(l, e.contact))), up = b.slice(Math.max(cut + 1, zi - 4), zi).filter(l => !/:$/.test(l) && !/^(von|an|betreff|gesendet|tel|fax)/i.test(l)), f = up.findIndex(l => new RegExp(`(?:^|\\s)${FORM}(?:\\s|$)`, 'i').test(l)), A = sortLines({ name: (up.length > 1 ? up.slice(0, -1) : []).slice(f > 0 ? f - (up[f].length > 45 ? 1 : 0) : 0), street: up.slice(-1), city: [b[zi].replace(/^((D|DE|A|CH)\s?-\s?)/i, '')] }); if (A.name && A.street) { adr = A; if (!A.contact || !e.contact) break; } }
  e.adr = { name: '', name2: '', street: '', zip: '', city: '' }; if (name.zip && name.name) for (const k in e.adr) e.adr[k] = name[k] || ''; if (adr && (!e.adr.zip || adr.zip === e.adr.zip)) for (const k in e.adr) e.adr[k] ||= adr[k]; e.fromFile = !!name.zip; e.fname = name; return e;
}

/** "max.muster@…" ergibt "Max Muster", Sammeladressen wie "einkauf.nord@…" nicht. */
function fromMail(m) { const x = m.match(/^(\p{L}{3,})\.(\p{L}{3,}(?:-\p{L}+)?)@/u); return x && !/einkauf|purchas|info|technik|service|bestell|rechnung|invoice|verwaltung|office|buchhalt|zentral|haus/i.test(m.split('@')[0]) ? x.slice(1).map(w => w.replace(/(^|-)\p{L}/gu, c => c.toUpperCase())).join(' ') : ''; }

/* ---------- Kunden finden ---------- */
/** Bewertet jeden Kunden nach Übereinstimmungen. Je eindeutiger ein Merkmal, desto mehr zählt es. */
export function findCustomer(e) {
  const text = e.lines.join('\n'), file = [e.fname.name, e.fname.street, e.fname.zip, e.fname.city].join(' '), hay = nameKey(text + ' ' + file), sk = streetKey(text + ' ' + file), num = new Set([...text.matchAll(/Kunden-?\s?(?:nummer|nr\.?)\s*:?\s*([A-Z]?\d{3,})/gi)].map(m => m[1])), ph = new Set(e.phones.map(phoneKey).filter(Boolean)), ms = new Set(e.mails), doms = new Set(e.mails.filter(m => !FREE.test(m)).map(m => m.split('@')[1])), refs = new Set([...text.matchAll(/\b[A-Z]0?\d{5,7}\b/g)].map(m => m[0])), byRef = new Map(), zips = new Set([...(text + ' ' + file).matchAll(/(?<!\d)\d{5}(?!\d)/g)].map(m => m[0])), ct = norm(text);
  if (refs.size) for (const d of S.documents.values()) if (d.ref && refs.has(d.ref)) byRef.set(d.customerId, d.ref);
  const out = []; for (const c of S.customers.values()) {
    const why = [], ks = contactsOf(c.id), add = (p, w) => { s += p; why.push(w); }; let s = 0; if (c.number && num.has(String(c.number).trim())) add(100, 'Kundennummer'); if (byRef.has(c.id)) add(90, `Angebot ${byRef.get(c.id)}`);
    const em = [c.email, ...String(c.emailMore || '').split(','), ...ks.map(k => k.email)].filter(Boolean).map(x => x.toLowerCase().trim()); if (em.some(x => ms.has(x))) add(85, 'E-Mail-Adresse'); else if (em.some(x => !FREE.test(x) && doms.has(x.split('@')[1]))) add(40, 'E-Mail-Endung');
    if ([c.phone, ...String(c.phoneMore || '').split(','), ...ks.flatMap(k => [k.phone, k.mobile])].some(p => p && ph.has(phoneKey(p)))) add(60, 'Telefonnummer'); const z = c.zip && zips.has(String(c.zip)); if (z && c.street && /\d/.test(c.street) && sk.includes(streetKey(c.street))) add(55, 'Anschrift');
    const nk = nameKey(c.name); if (nk.length > 5 && hay.includes(nk)) add(z ? 60 : 40, 'Firmenname'); else if (s && z) s += 4; if (ks.some(k => { const n = norm(k.name).replace(/^(herrn?|frau)\s+/, ''); return n.includes(' ') && ct.includes(n); })) add(25, 'Ansprechpartner'); if (s) out.push({ c, s: s - (c.inactive ? 5 : 0), why });
  }
  return out.sort((a, b) => b.s - a.s).slice(0, 4);
}
export const judge = e => { e.hits = findCustomer(e); const [a, b] = e.hits; e.sure = !!a && a.s >= 60 && (!b || a.s - b.s >= 25); e.act = e.sure ? a.c.id : a || !(e.adr.name && (e.adr.zip || e.adr.city)) ? '' : 'neu'; };

/* ---------- Oberfläche ---------- */
export async function mailsView() {
  const box = h('div.stack'); let list = []; start(); return h('div.stack', {}, top('Mails und Bestellungen', '/mehr'), box);
  function start() {
    list = []; const o = { t: '' };
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Dateien auswählen'), h('p', {}, 'PDF oder gespeicherte Mail (.eml). Die App sucht den passenden Kunden und du bestätigst kurz, bevor etwas abgelegt wird.'), h('p.muted', {}, 'Bei eingescannten Seiten kann die App den Text nicht lesen. Sie ordnet dann nach dem Dateinamen zu, wenn dort Firma und Ort stehen.'), h('div', {}, btn('Dateien auswählen', 'file', async () => { const fs = await pick('application/pdf,.pdf,.eml,message/rfc822'); await load(fs); }, 'primary big'))),
      h('section.panel.stack', {}, h('h2', {}, 'Oder Mail einfügen'), h('p.muted', {}, 'In Mail den ganzen Text kopieren, am besten mit Absender und Signatur, und hier einfügen.'), field('Text der Mail', input(o, 't', { rows: 7 })), h('div', {}, btn('Kunden suchen', 'search', async () => { if (o.t.trim().length < 20) return toast('Bitte zuerst den Text der Mail einfügen.'); await load([new File([o.t], 'Mail.txt', { type: 'text/plain' })]); }))));
  }
  async function load(fs) {
    if (!fs.length) return; const ok = fs.filter(f => /\.(pdf|eml|txt)$/i.test(f.name) || /pdf|rfc822|text\/plain/.test(f.type)), p = progress(plural(ok.length, 'Datei wird', 'Dateien werden') + ' gelesen'), have = new Set([...S.files.values(), ...S.documents.values()].map(f => f.hash).filter(Boolean)); let twice = 0;
    try { for (const [i, f] of ok.entries()) { let e; try { e = await readMail(f); } catch (x) { console.warn(x.message); toast(`${f.name} ließ sich nicht lesen.`); continue; } if (have.has(e.hash)) { twice++; continue; } have.add(e.hash); judge(e); list.push(e); p.set((i + 1) / ok.length); if (i % 5 === 4) await tick(); } } finally { p.done(); }
    if (twice) toast(`${plural(twice, 'Datei ist', 'Dateien sind')} schon abgelegt und wurde${twice > 1 ? 'n' : ''} übersprungen.`); else if (ok.length < fs.length) toast('Es gehen nur PDF- und .eml-Dateien.'); if (list.length) review();
  }
  function ready() { return list.filter(e => e.act && e.act !== 'weg'); }
  function review() {
    const y = scrollY, sum = h('p'), draw = () => { const n = ready().length, off = list.filter(e => !e.act).length; sum.textContent = `${n} von ${list.length} zugeordnet.${off ? ` Bei ${off} wähle bitte den Kunden aus.` : ''}`; }; draw();
    list.sort((a, b) => !!a.act - !!b.act || !!a.sure - !!b.sure);
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Bitte prüfen'), sum), ...list.map(e => card(e, draw)), h('div.savebar', {}, btn('Abbrechen', '', start), btn('In den Akten ablegen', 'check', save, 'primary big'))); scrollTo(0, y);
  }
  function card(e, draw) {
    const el = h('section.panel.stack'), fresh = () => { el.replaceChildren(...body()); draw(); }; el.append(...body()); return el;
    function body() {
      const c = S.customers.get(e.act), opts = e.hits.slice(0, 3).map(x => x.c), hit = e.hits.find(x => x.c === c); if (c && !opts.includes(c)) opts.unshift(c);
      const known = c && contactsOf(c.id).some(k => samePerson(k.name, e.contact)); if (e.addK === undefined) e.addK = true;
      return [h('div.row.between', { style: { 'flex-wrap': 'nowrap', 'align-items': 'flex-start' } }, h('div', {}, h('h2', {}, title(e)), h('p.muted', {}, [e.kind === 'txt' ? '' : e.name, e.files.length ? plural(e.files.length, 'Anhang', 'Anhänge') : ''].filter(Boolean).join(', '))), btn('Ansehen', 'eye', () => view(e))),
        h('p', {}, [fmt(e.date) + (e.dateSure ? '' : ' (nicht erkannt, bitte prüfen)'), e.contact, e.email, e.phones[0]].filter(Boolean).join(', ')), e.scan ? h('p.hinweis', { style: { margin: 0 } }, e.fromFile ? 'Eingescannte Seite: Kunde nach dem Dateinamen gesucht.' : 'Eingescannte Seite ohne lesbaren Text. Bitte über "Ansehen" nachschauen und den Kunden wählen.') : null,
        h('p', {}, c ? [h('b', {}, `Kommt in die Akte von ${c.name}`), h('small.muted', {}, [[c.zip, c.city].filter(Boolean).join(' '), hit?.why.length ? 'erkannt an: ' + hit.why.join(', ') : ''].filter(Boolean).join(', '))] : e.act === 'neu' ? [h('b', {}, `Neuer Kunde: ${e.adr.name}`), h('small.muted', {}, [e.adr.name2, e.adr.street, e.adr.zip, e.adr.city].filter(Boolean).join(' '))] : e.act === 'weg' ? h('span.muted', {}, 'Wird nicht abgelegt') : h('b.soon', {}, e.hits.length ? 'Nicht eindeutig. Welcher Kunde ist es?' : 'Kein passender Kunde gefunden')),
        choice('Zuordnung', [...opts.map(x => [x.id, [x.name, x.city].filter(Boolean).join(', ')]), ['such', 'Anderer Kunde'], ['neu', 'Neu anlegen'], ['weg', 'Auslassen']], e.act, async v => { const old = e.act; if (v === 'such') { const x = await dialog('Welcher Kunde ist es?', close => customerPicker(close, { focus: true })); e.act = x ? x.id : old; } else if (v === 'neu') e.act = await editNew(e) ? 'neu' : old; else e.act = v; fresh(); }),
        c && e.contact && !known ? toggle(`${e.contact} als Ansprechpartner ergänzen`, e.addK, v => { e.addK = v; }, [e.email, e.phones[0]].filter(Boolean).join(', ')) : null, h('div', {}, btn('Titel und Datum ändern', 'edit', async () => { const o = { t: title(e), d: e.date }; if (await dialog('Titel und Datum', h('div.stack', {}, field('Titel', input(o, 't')), field('Datum', input(o, 'd', { type: 'date' }))), [['Abbrechen', false], ['Übernehmen', true, 'primary']]) && o.d) { e.title = o.t.trim(); e.date = o.d; e.dateSure = true; fresh(); } }, 'quiet'))].filter(Boolean);
    }
  }
  function title(e) { return e.title || e.subject || (e.kind === 'txt' ? 'Mail' : e.name.replace(/\.(pdf|eml)$/i, '').replace(/_/g, ' ')); }
  function pane(e) { return e.kind === 'pdf' ? pdfPane(() => e.file.arrayBuffer()) : h('div.pre.mailtext', {}, e.text); }
  async function view(e) { const p = pane(e); await dialog(title(e), p, [['Schließen', false]], 'xl'); p.stop?.(); }
  async function editNew(e) {
    const o = { ...e.adr, contact: e.contact, phone: e.phones[0] || '', email: e.email }, p = pane(e), ok = await dialog('Neuen Kunden anlegen', h('div.nebeneinander', {}, h('div.stack', {}, h('div.grid2', {}, [['name', 'Firma'], ['name2', 'Zusatz'], ['street', 'Straße und Hausnummer'], ['zip', 'PLZ'], ['city', 'Ort'], ['contact', 'Ansprechpartner'], ['phone', 'Telefon'], ['email', 'E-Mail']].map(([k, l]) => field(l, input(o, k))))), h('div.pdfneben', {}, p)), [['Abbrechen', false], ['Übernehmen', true, 'primary']], 'xl'); p.stop?.();
    if (!ok) return false; if (!o.name.trim()) { toast('Bitte den Firmennamen eintragen.'); return false; } for (const k in e.adr) e.adr[k] = clean(o[k]); e.contact = clean(o.contact); e.email = clean(o.email); e.phones = [clean(o.phone), ...e.phones.slice(1)].filter(Boolean); return true;
  }
  async function save() {
    const l = ready(); if (!l.length) return toast('Bitte zuerst einen Kunden zuordnen.'); const made = [], added = [], p = progress('Mails werden abgelegt'); let n = 0;
    try {
      for (const e of l) {
        let cid = e.act; if (cid === 'neu') { const same = made.map(id => S.customers.get(id)).find(c => c && nameKey(c.name) === nameKey(e.adr.name) && c.zip === e.adr.zip); if (same) cid = same.id; else { cid = uid(); made.push(cid); await put('customers', { id: cid, number: '', ...e.adr, phone: e.phones[0] || '', email: e.email, territoryId: '', klass: '', rhythmWeeks: '', visitMode: '', visitHint: '', notes: '', inactive: false, lastVisitImport: '', shipName: '', shipStreet: '', shipZip: '', shipCity: '' }); } }
        const ks = contactsOf(cid); if (e.contact && e.addK !== false && !ks.some(k => samePerson(k.name, e.contact))) { const id = uid(); added.push(['contacts', id]); await put('contacts', { id, customerId: cid, name: e.contact, role: '', phone: e.phones[0] || '', mobile: '', email: e.email, note: '', order: ks.length }); }
        const t = safeName(title(e)).slice(0, 90), parts = [{ name: t + (e.kind === 'pdf' ? '.pdf' : '.txt'), mime: e.kind === 'pdf' ? 'application/pdf' : 'text/plain', data: e.kind === 'pdf' ? await e.file.arrayBuffer() : new TextEncoder().encode(e.text).buffer, hash: e.hash }, ...e.files.map(f => ({ name: safeName(f.name), mime: f.mime, data: f.data.slice().buffer }))];
        for (const x of parts) { const id = uid(); added.push(['files', id]); await putAll([['files', { id, customerId: cid, kind: 'mail', date: e.date, name: x.name, mime: x.mime, size: x.data.byteLength, thumb: '', ...(x.hash ? { hash: x.hash } : {}) }]], [{ id, data: x.data }]); }
        p.set(++n / l.length);
      }
    } finally { p.done(); } for (const id of made) geocodeLater(id); const cs = [...new Set(added.filter(a => a[0] === 'files').map(a => S.files.get(a[1])?.customerId))].map(id => S.customers.get(id)).filter(Boolean);
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, `${plural(n, 'Mail', 'Mails')} abgelegt`), made.length ? h('p', {}, `${plural(made.length, 'Kunde', 'Kunden')} neu angelegt.`) : null, h('div.list', {}, cs.map(c => h('a.line', { href: '#/kunde/' + c.id }, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [c.zip, c.city].filter(Boolean).join(' ')))))),
      h('div.row', {}, btn('Weitere einlesen', 'file', start, 'primary'), btn('Rückgängig machen', 'trash', async () => { await purge(added.filter(([s, id]) => S[s].has(id))); await purge(made.filter(id => S.customers.has(id) && ![...S.visits.values(), ...S.documents.values(), ...S.files.values()].some(x => x.customerId === id)).map(id => ['customers', id])); toast('Rückgängig gemacht'); start(); }, 'quiet danger')))); scrollTo(0, 0);
  }
}
