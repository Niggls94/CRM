/* Einlesen von Excel- und CSV-Listen in vier Schritten: Datei, Spalten, Dubletten, Ergebnis */
import { h, norm, uid, iso, plural, tick } from './util.js';
import { S, putAll, purge, dupIndex, contactsOf, visitsOf, nameKey } from './db.js';
import { btn, field, select, choice, toast, pick, progress, territories, COLORS, progressive, confirm } from './ui.js';
import { readTable } from './xlsx.js';
import { go, render } from './main.js';
import { top } from './views.js';

const FIELDS = [['name', 'Firma', /^(firma|firmenname|kunde|kundenname|name|unternehmen|einrichtung|name 1)$/], ['name2', 'Zusatz', /^(zusatz|firma 2|name 2|abteilung|namenszusatz)$/], ['number', 'Kundennummer', /^(kunden ?(nr|nummer|no)|kdnr|kd nr|kundennr|debitor.*|nummer|nr)$/],
  ['street', 'Straße und Hausnummer', /^(strasse.*|str|anschrift|adresse)$/], ['house', 'Hausnummer (eigene Spalte)', /^(hausnummer|haus nr|hausnr|hnr)$/], ['zip', 'PLZ', /^(plz|postleitzahl)$/], ['city', 'Ort', /^(ort|stadt|wohnort)$/], ['zipcity', 'PLZ und Ort zusammen', /^(plz ort|plz und ort|plz stadt)$/],
  ['phone', 'Telefon', /^(telefon.*|tel|festnetz|telefonnummer|tel nr)$/], ['email', 'E-Mail', /^(e ?mail.*|mail)$/], ['territory', 'Gebiet', /^(gebiet|region|bezirk|tour|verkaufsgebiet)$/], ['klass', 'Kundenklasse', /^(klasse|kundenklasse|abc.*|kategorie)$/], ['rhythmWeeks', 'Rhythmus in Wochen', /^(rhythmus.*|besuchsrhythmus.*)$/],
  ['visitMode', 'Besuchsart', /^(besuchsart|termin|terminart)$/], ['visitHint', 'Hinweis zum Besuch', /^(hinweis.*|besuchshinweis)$/], ['last', 'Letzter Besuch', /^(letzter besuch|zuletzt besucht|letzter kontakt)$/], ['notes', 'Notizen', /^(notiz.*|bemerkung.*|info.*|kommentar.*)$/],
  ['cName', 'Ansprechpartner: Name', /^(ansprechpartner.*|kontakt|kontaktperson|ap|zhd.*|z hd.*)$/], ['cRole', 'Ansprechpartner: Funktion', /^(funktion|position)$/], ['cPhone', 'Ansprechpartner: Telefon', /^(telefon ap|durchwahl)$/], ['cMobile', 'Ansprechpartner: Handy', /^(handy.*|mobil.*)$/], ['cEmail', 'Ansprechpartner: E-Mail', /^(e ?mail ap)$/]];
const guess = t => FIELDS.find(f => f[2].test(norm(t)))?.[0] || '';
const mode = s => { const n = norm(s); return !n ? '' : /^nur spontan|ohne termin|unangemeldet/.test(n) ? 'nurspontan' : /nur|ausschliess/.test(n) && /termin/.test(n) ? 'termin' : /bevorzugt|moeglichst/.test(n) ? 'bevorzugt' : /spontan/.test(n) ? 'spontan' : /^(ja|termin)$/.test(n) ? 'termin' : null; };
function parseDate(s) { let m = String(s).match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/), y, mo, d; if (m) [d, mo, y] = [+m[1], +m[2], +m[3] + (m[3].length < 3 ? 2000 : 0)]; else if (m = String(s).match(/^(\d{4})-(\d\d)-(\d\d)/)) [y, mo, d] = [+m[1], +m[2], +m[3]]; else return ''; const x = new Date(y, mo - 1, d, 12); return x.getMonth() === mo - 1 && x.getDate() === d ? iso(x) : ''; }

/** Wandelt Tabellenzeilen in Kunden um. Zeilen mit demselben Kunden werden zu einem mit mehreren Ansprechpartnern. */
export function buildRows(rows, head, map) {
  const out = [], idx = new Map(), warn = []; let skipped = 0, zero = 0;
  rows.slice(head + 1).forEach((r, ri) => {
    const o = {}, line = head + ri + 2; map.forEach((k, c) => { const v = String(r[c] ?? '').trim(); if (!k || !v) return; if (k === '+notes') o.notes = [o.notes, `${rows[head][c] || 'Spalte ' + (c + 1)}: ${v}`].filter(Boolean).join('\n'); else o[k] = k === 'notes' && o[k] ? `${v}\n${o[k]}` : o[k] ? `${o[k]} ${v}` : v; });
    if (!o.name) { if (Object.keys(o).length) { skipped++; warn.push(`Zeile ${line}: ohne Firmennamen, nicht übernommen`); } return; }
    if (o.zipcity) { const m = o.zipcity.match(/^(?:D[- ])?(\d{4,5})\s+(.*)$/); if (m) { o.zip ||= m[1]; o.city ||= m[2]; } else o.city ||= o.zipcity; }
    if (o.zip) { o.zip = o.zip.replace(/^D[- ]/i, '').replace(/\s/g, ''); if (/^\d{4}$/.test(o.zip)) { zero++; o.zip = '0' + o.zip; } }
    if (o.house) o.street = [o.street, o.house].filter(Boolean).join(' ');
    const kl = o.klass?.toUpperCase().match(/^[ABC]$/)?.[0] || ''; if (o.klass && !kl) { warn.push(`Zeile ${line}: Klasse "${o.klass}" ist nicht A, B oder C, steht jetzt in den Notizen`); o.notes = [o.notes, 'Klasse: ' + o.klass].filter(Boolean).join('\n'); }
    let vm = mode(o.visitMode); if (vm === null) { o.visitHint = [o.visitHint, o.visitMode].filter(Boolean).join(', '); vm = ''; }
    const last = o.last ? parseDate(o.last) : ''; if (o.last && !last) { warn.push(`Zeile ${line}: Datum "${o.last}" nicht erkannt, steht jetzt in den Notizen`); o.notes = [o.notes, 'Letzter Besuch: ' + o.last].filter(Boolean).join('\n'); }
    const contact = o.cName || o.cPhone || o.cMobile || o.cEmail || o.cRole ? { name: o.cName || 'Ohne Namen', role: o.cRole || '', phone: o.cPhone || '', mobile: o.cMobile || '', email: o.cEmail || '' } : null;
    const c = { name: o.name, name2: o.name2 || '', number: o.number || '', street: o.street || '', zip: o.zip || '', city: o.city || '', phone: o.phone || '', email: o.email || '', klass: kl, rhythmWeeks: parseInt(o.rhythmWeeks) || '', visitMode: vm || '', visitHint: o.visitHint || '', lastVisitImport: last, notes: o.notes || '' };
    const key = nameKey(c.name) + '|' + c.zip + '|' + norm(c.street) + '|' + norm(c.name2), same = idx.get(key);
    if (same && (!c.number || !same.c.number || c.number === same.c.number)) { same.lines.push(line); if (contact && !same.contacts.some(k => norm(k.name) === norm(contact.name))) same.contacts.push(contact); if (c.notes && !same.c.notes.includes(c.notes)) same.c.notes = [same.c.notes, c.notes].filter(Boolean).join('\n'); for (const k in c) if (!same.c[k] && c[k]) same.c[k] = c[k]; return; }
    const e = { c, contacts: contact ? [contact] : [], terr: o.territory || '', lines: [line] }; idx.set(key, e); out.push(e);
  });
  if (zero) warn.unshift(`${plural(zero, 'vierstellige PLZ', 'vierstellige PLZ')} um die führende 0 ergänzt (Excel lässt sie weg)`);
  return { list: out, warn, skipped };
}
export async function runImport(list, set = () => { }) {
  const importId = uid(), recs = [], created = [], tm = new Map(territories().map(t => [norm(t.name), t.id])); let nNew = 0, nUp = 0, nSkip = 0, ci = tm.size;
  for (const e of list) {
    if (e.act === 'skip') { nSkip++; continue; }
    let territoryId = ''; if (e.terr) { const k = norm(e.terr); if (!tm.has(k)) { const id = uid(); tm.set(k, id); recs.push(['territories', { id, name: e.terr, color: COLORS[ci++ % COLORS.length], zips: '', importId }]); } territoryId = tm.get(k); }
    if (e.act === 'merge') { const old = S.customers.get(e.dup.c.id), up = { ...old }; for (const [k, v] of Object.entries({ ...e.c, territoryId })) if (v && !old[k]) up[k] = v; if (e.c.notes && old.notes && !old.notes.includes(e.c.notes)) up.notes = old.notes + '\n' + e.c.notes; recs.push(['customers', up]); const ks = contactsOf(old.id); e.contacts.filter(k => !ks.some(x => norm(x.name) === norm(k.name))).forEach((k, i) => recs.push(['contacts', { ...k, id: uid(), customerId: old.id, order: ks.length + i, importId }])); nUp++; }
    else { const id = uid(); created.push(id); recs.push(['customers', { ...e.c, id, territoryId, inactive: false, importId }]); e.contacts.forEach((k, i) => recs.push(['contacts', { ...k, id: uid(), customerId: id, order: i, importId }])); nNew++; }
  }
  await putAll(recs); set(1); return { importId, nNew, nUp, nSkip, terr: recs.filter(r => r[0] === 'territories').length };
}
export function checkDups(list) {
  const ix = dupIndex(), own = dupIndex([]);
  for (const e of list) { e.dup = ix.find(e.c); if (!e.dup) { const d = own.find(e.c); if (d) e.dup = { ...d, inFile: true, sure: false }; } own.add(e.c); e.act = e.dup?.sure ? 'merge' : 'new'; }
}
export async function importView() {
  const box = h('div.stack'); step1(); return h('div.stack', {}, top('Liste einlesen', '/mehr'), box);
  function step1() {
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Datei auswählen'), h('p', {}, 'Geeignet sind Excel-Dateien (.xlsx) und CSV-Dateien. Eine Numbers-Tabelle vorher als Excel exportieren. Die Datei bleibt auf diesem Gerät.'), h('div', {}, btn('Datei auswählen', 'file', async () => { const [f] = await pick('', false); if (!f) return; const p = progress('Datei wird gelesen'); let t; try { await tick(); t = await readTable(f); } finally { p.done(); } step2(t); }, 'primary big'))));
  }
  function step2(tabs) {
    let ti = 0, head, map; tabs.forEach((t, i) => { if (t.rows.length > tabs[ti].rows.length) ti = i; });
    const init = () => { const r = tabs[ti].rows; let best = -1; r.slice(0, 15).forEach((x, i) => { const s = x.filter(guess).length; if (s > best) { best = s; head = i; } }); remap(); };
    const remap = () => { const w = Math.max(...tabs[ti].rows.slice(0, 50).map(r => r.length)), used = new Set(); map = Array.from({ length: w }, (_, c) => { const g = guess(tabs[ti].rows[head][c]); if (!g || used.has(g)) return ''; used.add(g); return g; }); };
    const draw = () => {
      const r = tabs[ti].rows, ex = c => { const l = []; for (const x of r.slice(head + 1)) { if (x[c]) l.push(x[c]); if (l.length > 2) break; } return l.join(' | ').slice(0, 90); };
      box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Spalten zuordnen'), h('p', {}, 'Links steht deine Spalte mit Beispielen, rechts wohin sie gehört.'), h('div.grid2', {}, tabs.length > 1 && field('Tabellenblatt', select(tabs.map((t, i) => [String(i), `${t.name} (${t.rows.length} Zeilen)`]), String(ti), v => { ti = +v; init(); draw(); })), field('Zeile mit den Überschriften', select(r.slice(0, 15).map((x, i) => [String(i), `${i + 1}: ${x.filter(Boolean).slice(0, 4).join(', ').slice(0, 50)}`]), String(head), v => { head = +v; remap(); draw(); }))),
        h('div', {}, map.map((k, c) => (r[head][c] || ex(c)) ? h('div.item', {}, h('span', {}, h('b', {}, r[head][c] || `Spalte ${c + 1}`), h('small.muted', {}, ex(c) || 'leer')), h('div', { style: { flex: '1 1 230px' } }, select([['', 'Nicht übernehmen'], ...FIELDS.map(f => [f[0], f[1]]), ['+notes', 'In die Notizen schreiben']], k, v => { map[c] = v; }, `Ziel für ${r[head][c]}`))) : null))),
        h('div.savebar', {}, btn('Andere Datei', 'back', step1), btn('Weiter zur Prüfung', 'right', () => { if (!map.includes('name')) return toast('Bitte eine Spalte als "Firma" zuordnen.'); step3(buildRows(r, head, map), () => draw()); }, 'primary big')));
    };
    init(); draw();
  }
  function step3(res, prev) {
    const { list, warn } = res; if (!list.length) return toast('Unter den Überschriften stehen keine Kunden.'); checkDups(list);
    const dups = list.filter(e => e.dup), nt = [...new Set(list.map(e => e.terr).filter(Boolean))], ohne = list.filter(e => !e.terr).length, sum = h('p'), dl = h('div');
    const draw = () => { const n = a => list.filter(e => e.act === a).length; sum.textContent = `${n('new')} neu anlegen, ${n('merge')} ergänzen, ${n('skip')} überspringen.`; };
    const drawD = () => progressive(dl, dups, e => { const d = e.dup.c; return h('div.eintrag', {}, h('p', {}, h('b', {}, `${e.c.name}, ${[e.c.zip, e.c.city].filter(Boolean).join(' ')}`), ` (Zeile ${e.lines[0]})`), h('p.muted', {}, `${e.dup.inFile ? 'In derselben Datei' : 'In der Kartei'}: ${d.name}, ${[d.zip, d.city].filter(Boolean).join(' ')}. ${e.dup.why}.`), choice('Was tun?', [...(e.dup.inFile ? [] : [['merge', 'Vorhandenen ergänzen']]), ['new', 'Neu anlegen'], ['skip', 'Überspringen']], e.act, v => { e.act = v; draw(); })); }, 30);
    draw(); drawD();
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, `${plural(list.length, 'Kunde', 'Kunden')} gefunden`), sum, h('p', {}, nt.length ? `Gebiete aus der Liste: ${nt.join(', ')}. ` : 'Die Liste enthält keine Gebiete. ', ohne && nt.length ? `${plural(ohne, 'Kunde hat', 'Kunden haben')} kein Gebiet. Dafür schlägt die App danach eines nach PLZ vor.` : ''), warn.length ? h('details', {}, h('summary', { style: { cursor: 'pointer', padding: '8px 0' } }, plural(warn.length, 'Hinweis', 'Hinweise')), h('ul', {}, warn.slice(0, 300).map(w => h('li', {}, w)))) : null),
      dups.length ? h('section.panel', {}, h('h2', {}, `${plural(dups.length, 'mögliche Dublette', 'mögliche Dubletten')}`), h('p.muted', {}, '"Ergänzen" füllt nur leere Felder und fügt fehlende Ansprechpartner hinzu. Vorhandenes bleibt stehen.'), h('div.row', { style: { margin: '10px 0' } }, btn('Alle überspringen', '', () => { dups.forEach(e => { e.act = 'skip'; }); draw(); drawD(); }), btn('Alle neu anlegen', '', () => { dups.forEach(e => { e.act = 'new'; }); draw(); drawD(); })), dl) : null,
      h('div.savebar', {}, btn('Zurück', 'back', prev), btn('Jetzt einlesen', 'check', async () => { const p = progress('Kunden werden angelegt'); let r; try { await tick(); r = await runImport(list, p.set); } finally { p.done(); } step4(r); }, 'primary big')));
    scrollTo(0, 0);
  }
  function step4(r) {
    const none = [...S.customers.values()].filter(c => !c.territoryId).length;
    box.replaceChildren(h('section.panel.stack', {}, h('h2', {}, 'Fertig eingelesen'), h('p', {}, `${plural(r.nNew, 'Kunde', 'Kunden')} neu angelegt, ${r.nUp} ergänzt, ${r.nSkip} übersprungen.${r.terr ? ` ${plural(r.terr, 'Gebiet', 'Gebiete')} neu angelegt.` : ''}`), h('div.row', {}, btn('Kunden ansehen', 'people', () => go('/kunden'), 'primary'), btn('Weitere Liste einlesen', 'file', step1), none && S.territories.size ? btn(`${plural(none, 'Kunde', 'Kunden')} ohne Gebiet zuordnen`, 'nav', () => go('/gebiete/vorschlaege')) : null),
      r.nNew ? h('div', {}, btn('Neu angelegte wieder entfernen', 'trash', async () => { const l = [...S.customers.values()].filter(c => c.importId === r.importId && !visitsOf(c.id).length); if (!await confirm('Einlesen rückgängig machen?', `${plural(l.length, 'neu angelegter Kunde wird', 'neu angelegte Kunden werden')} entfernt. Ergänzte Angaben bei vorhandenen Kunden bleiben.`, 'Entfernen', true)) return; await purge(l.flatMap(c => [['customers', c.id], ...contactsOf(c.id).map(k => ['contacts', k.id])])); await purge(territories().filter(t => t.importId === r.importId && ![...S.customers.values()].some(c => c.territoryId === t.id)).map(t => ['territories', t.id])); toast('Einlesen rückgängig gemacht'); render(); }, 'quiet danger')) : null)); scrollTo(0, 0);
  }
}
