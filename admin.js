import { h, icon, today, fmt, stamp, bytes, safeName, tick, plural, cmp } from './util.js';
import { S, local, setting, setSetting, info, contactsOf, visitsOf, followupsOf, filesOf, blob, RESULTS, VISIT_MODES, KINDS, purgeCustomer, purge } from './db.js';
import { btn, choice, field, input, select, toggle, confirm, dialog, toast, progress, shareFile, territories, pick } from './ui.js';
import { go, render, lock, newPin } from './main.js';
import { top } from './views.js';
import { createBackup, inspect, restore, setPassword, checkPassword } from './backup.js';
import { cardPdf } from './reports.js';
import { totals, docsOf, TYPES } from './orders.js';
import { apptsOf } from './tours.js';
import { writeXlsx, writeCsv } from './xlsx.js';
import { itemText } from './historie.js';
import { VIA } from './einnahmen.js';
import { zipFixes } from './plz.js';
import { ownsBackup } from './sichern.js';
import { Zip } from './zip.js';
import { loadDemo } from './demo.js';

export async function more() {
  const demo = [...S.customers.values()].filter(c => c.demo), est = await navigator.storage?.estimate?.().catch(() => null), last = await local.get('lastBackup'), nz = zipFixes().length;
  const l = (p, t, s, i) => h('a.line', { href: '#' + p }, h('span', {}, h('b', {}, t), h('small.muted', {}, s)), icon(i || 'right'));
  return h('div.stack', {}, top('Mehr'),
    h('div.list', {}, l('/umsatz', 'Umsatz', 'Direkte Aufträge und Nachbestellungen getrennt'), l('/anrufliste', 'Anrufliste für den Innendienst', 'Lange nicht betreute Kunden je Gebiet als Excel'), l('/top', 'Top-Kunden', 'Nach Umsatz, gesamt und je Gebiet, auch als Excel'), l('/belege', 'Angebote und Aufträge', plural(S.documents.size, 'Beleg', 'Belege')), l('/produkte', 'Produkte', plural(S.products.size, 'Produkt', 'Produkte') + ', Datenblätter'), l('/haendler', 'Händlerkataloge', 'Artikel von Partnern mit Bild und Preis suchen'), l('/datenblaetter', 'Datenblätter', plural([...S.files.values()].filter(f => f.kind === 'datenblatt').length, 'Datenblatt', 'Datenblätter') + ', zum Zeigen beim Kunden'), l('/gebiete', 'Gebiete', territories().map(t => t.name).join(', ') || 'Noch keine angelegt'), l('/ortung', 'Karte einrichten', 'Kartendienst, Startorte, Arbeitstag'), l('/mails', 'Mails und Bestellungen ablegen', 'Findet den passenden Kunden und legt sie in die Akte'), l('/altbelege', 'Alte Aufträge und Angebote einlesen', 'Legt aus PDFs Kunden mit Adresse und Ansprechpartner an'), l('/import', 'Excel- oder CSV-Liste einlesen', 'Erkennt Spalten und Bestellungen, ergänzt vorhandene Kunden'), l('/dubletten', 'Doppelte Kunden suchen', 'Zusammenlegen, ohne dass etwas verloren geht'), nz ? l('/plz', 'PLZ Schweiz und Österreich prüfen', `${plural(nz, 'Kunde hat', 'Kunden haben')} vielleicht eine 0 zu viel`) : null),
    h('div.list', {}, l('/abgleich', 'Geräte abgleichen', 'iPad, iPhone und PC über iCloud auf denselben Stand bringen'), l('/sichern', 'Tag sichern', 'Anleitung für iPad, iPhone und PC'), l('/sicherung', 'Vollständige Sicherung', last ? 'Zuletzt am ' + new Date(last).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'Noch keine Sicherung erstellt'), l('/uebergabe', 'Übergabe an die Firma', 'Excel, PDF-Karteien, Fotos und Dateien als ZIP'), l('/einstellungen', 'Einstellungen', 'Verkäufer, Besuchsrhythmus, PIN')),
    h('section.panel.stack', {}, h('h2', {}, 'Zum Ausprobieren'), demo.length ? [h('p', {}, `${plural(demo.length, 'erfundener Testkunde', 'erfundene Testkunden')} geladen.`), h('div', {}, btn('Testkunden entfernen', 'trash', async () => { if (await confirm('Testkunden entfernen?', 'Alle erfundenen Kunden mit ihren Berichten werden gelöscht. Deine eigenen Kunden bleiben.', 'Entfernen', true)) { for (const c of demo) await purgeCustomer(c.id); await purge([...S.products.values()].filter(p => p.demo).map(p => ['products', p.id])); await purge(territories().filter(t => t.demo && ![...S.customers.values()].some(c => c.territoryId === t.id)).map(t => ['territories', t.id])); toast('Testkunden entfernt'); render(); } }))] :
      [h('p', {}, '40 erfundene Kunden mit Besuchen anlegen. Du kannst sie später mit einem Tipp wieder entfernen.'), h('div', {}, btn('Testkunden laden', 'people', async () => { await loadDemo(40); toast('Testkunden geladen'); go('/heute'); }))]),
    h('div.row.between', {}, btn('App sperren', 'lock', lock), h('small.muted', {}, `${plural(S.customers.size, 'Kunde', 'Kunden')}${est?.usage ? ', belegt ' + bytes(est.usage) : ''}, Version 1.22.0`)));
}

/* ---------- Sicherung ---------- */
export async function backupBanner() {
  if (await ownsBackup()) return null;
  const last = await local.get('lastBackup'), dirty = await local.get('dirty'); if (!dirty || !S.customers.size || (last && Date.now() - last < 20 * 36e5)) return null;
  const d = last && Math.floor((Date.now() - last) / 864e5);
  return h('div.banner', {}, h('span', {}, h('b', {}, last ? `Letzte Sicherung ${d < 1 ? 'gestern' : `vor ${plural(d, 'Tag', 'Tagen')}`}` : 'Noch keine Sicherung'), h('small', {}, last ? 'Seitdem hat sich etwas geändert.' : 'Deine Daten liegen bisher nur auf diesem Gerät.')), btn('Jetzt sichern', 'lock', doBackup, 'primary'));
}
async function doBackup() {
  const p = progress('Sicherung wird verschlüsselt'); let b; try { b = await createBackup(p.set); } finally { p.done(); }
  await local.set('dirty', false); const n = `MTI-Kundenkartei_${stamp()}.mticrm`; let ok = false;
  try { ok = await shareFile(b, n, 'application/octet-stream'); } finally { if (!ok) await local.set('dirty', true); }
  if (ok) { await local.set('lastBackup', Date.now()); toast('Sicherung erstellt'); render(true); }
}
export async function restoreFlow() {
  const [f] = await pick('', false); if (!f) return false; const o = { pw: '' };
  if (!await dialog('Sicherung öffnen', h('div.stack', {}, h('p', {}, `${f.name} (${bytes(f.size)})`), field('Passwort dieser Sicherung', input(o, 'pw', { type: 'password', autocomplete: 'current-password' }))), [['Abbrechen', false], ['Prüfen', true, 'primary']])) return false;
  let p = progress('Sicherung wird geprüft'), m; try { m = await inspect(f, o.pw, p.set); } finally { p.done(); }
  const n = m.stores.customers.length, own = S.customers.size;
  if (!await confirm('Sicherung einspielen?', `Stand ${new Date(m.created).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} mit ${plural(n, 'Kunde', 'Kunden')} und ${plural(m.stores.visits.length, 'Bericht', 'Berichten')}. ${own ? `Alles, was jetzt auf diesem Gerät ist (${plural(own, 'Kunde', 'Kunden')}), wird dadurch ersetzt. Nur hier erfasste neue Einträge gehen verloren.` : ''}`, 'Einspielen', !!own)) return false;
  p = progress('Sicherung wird eingespielt'); try { await restore(f, o.pw, p.set); } finally { p.done(); } return true;
}
export async function backupView() {
  const last = await local.get('lastBackup');
  return h('div.stack', {}, top('Sicherung', '/mehr'),
    h('section.panel.stack', {}, h('h2', {}, last ? 'Zuletzt gesichert am ' + new Date(last).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'Noch keine Sicherung'), h('p', {}, 'Die Sicherung enthält alles: Kunden, Berichte, Fotos, Dateien und Einstellungen. Sie ist verschlüsselt. Speichere sie am besten in iCloud Drive.'), h('div', {}, btn('Jetzt sichern', 'lock', doBackup, 'primary big'))),
    h('section.panel.stack', {}, h('h2', {}, 'Sicherung einspielen'), h('p', {}, 'Ersetzt alle Daten auf diesem Gerät durch den Stand der Sicherung. Endgültig gelöschte Kunden kommen dabei nicht zurück.'), h('div', {}, btn('Sicherung auswählen', 'file', async () => { if (await restoreFlow()) location.reload(); }))),
    h('section.panel.stack', {}, h('h2', {}, 'Sicherungs-Passwort'), h('p', {}, 'Gilt für neue Sicherungen. Ältere lassen sich weiter mit dem alten Passwort öffnen.'), h('div', {}, btn('Passwort ändern', 'edit', async () => {
      const o = { old: '', a: '', b: '' }; if (!await dialog('Passwort ändern', h('div.stack', {}, field('Bisheriges Passwort', input(o, 'old', { type: 'password' })), field('Neues Passwort', input(o, 'a', { type: 'password', autocomplete: 'new-password' }), 'Mindestens 10 Zeichen'), field('Neues Passwort wiederholen', input(o, 'b', { type: 'password', autocomplete: 'new-password' }))), [['Abbrechen', false], ['Ändern', true, 'primary']])) return;
      if (!await checkPassword(o.old)) return toast('Das bisherige Passwort ist falsch.'); if (o.a.length < 10) return toast('Bitte mindestens 10 Zeichen verwenden.'); if (o.a !== o.b) return toast('Die neuen Passwörter sind verschieden.'); await setPassword(o.a); toast('Passwort geändert');
    }))));
}

/* ---------- Übergabe und DSGVO ---------- */
export function tables(cs, internal) {
  const T = id => S.territories.get(id)?.name || '', all = f => cs.flatMap(c => f(c).map(x => [c, x])), jn = b => b ? 'ja' : '';
  return [
    { name: 'Kunden', head: ['Kundennummer', 'Firma', 'Zusatz', 'Straße', 'PLZ', 'Ort', 'Telefon', 'Weitere Telefonnummern', 'E-Mail', 'Weitere E-Mail-Adressen', 'Lieferadresse', 'Gebiet', 'Ehemaliger AD', 'Klasse', 'Rhythmus (Wochen)', 'Besuchsart', 'Hinweis zum Besuch', 'Letzter Besuch', 'Letzter Vorgang', 'Nächste Wiedervorlage', 'Inaktiv', 'Notizen'], rows: cs.map(c => { const i = info(c); return [c.number, c.name, c.name2, c.street, c.zip, c.city, c.phone, c.phoneMore, c.email, c.emailMore, [c.shipName, c.shipStreet, [c.shipZip, c.shipCity].filter(Boolean).join(' ')].filter(Boolean).join(', '), T(c.territoryId), c.formerAD, c.klass, i.weeks || '', VISIT_MODES[c.visitMode] || '', c.visitHint, fmt(i.visit), fmt(i.act), fmt(i.next), jn(c.inactive), c.notes]; }) },
    { name: 'Ansprechpartner', head: ['Kundennummer', 'Firma', 'Ort', 'Name', 'Funktion', 'Telefon', 'Handy', 'E-Mail', 'Notiz'], rows: all(c => contactsOf(c.id)).map(([c, k]) => [c.number, c.name, c.city, k.name, k.role, k.phone, k.mobile, k.email, k.note]) },
    { name: 'Besuche', head: ['Datum', 'Uhrzeit', 'Kundennummer', 'Firma', 'Ort', 'Kontaktart', 'Ansprechpartner', 'Ergebnis', 'Neukunde', 'Demo', 'Auftragsnummer', 'Produkte', 'Abgeschlossen', 'Notiz', ...(internal ? ['Interne Notiz'] : [])], rows: all(c => visitsOf(c.id)).sort((a, b) => b[1].date.localeCompare(a[1].date)).map(([c, v]) => [fmt(v.date), v.time, c.number, c.name, c.city, v.kind === 'telefon' ? 'Telefon' : 'Besuch', v.contactName, RESULTS[v.result], jn(v.isNew), jn(v.demo), v.orderNo, (v.items || []).map(i => `${i.qty} × ${i.name}`).join('; '), jn(v.closed !== false), v.hideNote && !internal ? '' : v.note, ...(internal ? [v.internalNote] : [])]) },
    { name: 'Belege', head: ['Datum', 'Art', 'Auftragsart', 'Auftragsnummer', 'Kundennummer', 'Firma', 'Ort', 'Positionen', 'Gesamt netto', 'Lieferung', 'Unterschrieben'], rows: all(c => docsOf(c.id)).map(([c, d]) => { const t = totals(d); return [fmt(d.date), TYPES[d.type], d.type === 'auftrag' ? VIA[d.via || 'direkt'] : '', d.no, c.number, c.name, c.city, t.lines.map(l => `${l.qty} × ${l.name}`).join('; '), t.net, t.frei ? 'frei Haus' : 'unfrei', jn(d.signature)]; }) },
    { name: 'Bestellhistorie', head: ['Datum', 'Rechnungsnummer', 'Kundennummer', 'Firma', 'Ort', 'Artikel', 'Umsatz'], rows: all(c => c.history || []).map(([c, e]) => [fmt(e.date), e.no, c.number, c.name, c.city, e.items.map(itemText).join('; '), e.sum ?? '']) },
    { name: 'Wiedervorlagen', head: ['Datum', 'Kundennummer', 'Firma', 'Ort', 'Text', 'Erledigt am'], rows: all(c => followupsOf(c.id)).map(([c, f]) => [fmt(f.date), c.number, c.name, c.city, f.text, f.done ? fmt(f.doneAt) : '']) },
    { name: 'Termine', head: ['Datum', 'Uhrzeit', 'Kundennummer', 'Firma', 'Ort', 'Notiz'], rows: all(c => apptsOf(c.id)).map(([c, a]) => [fmt(a.date), a.time, c.number, c.name, c.city, a.note]) },
    { name: 'Dateien', head: ['Datum', 'Kundennummer', 'Firma', 'Art', 'Nummer', 'Name'], rows: all(c => filesOf(c.id)).map(([c, f]) => [fmt(f.date), c.number, c.name, KINDS[f.kind], f.orderNo, f.name]) }
  ];
}
const folder = c => safeName([c.name, c.city, c.number].filter(Boolean).join(' '));
async function addFiles(z, dir, fs) { for (const f of fs) { const d = await blob(f.id); if (d) z.add(`${dir}/${KINDS[f.kind]}/${f.date} ${safeName(f.name)}`, d); } }
export async function customerZip(c) {
  const p = progress('Export wird erstellt'); let b; try {
    const z = new Zip(); z.add('Kundenkartei.pdf', await cardPdf(c, { internal: true }));
    const clean = r => { const { _f, _h, dev, thumb, ...x } = r; return x; };
    z.add('Daten.json', JSON.stringify({ kunde: clean(c), ansprechpartner: contactsOf(c.id).map(clean), besuche: visitsOf(c.id).map(clean), wiedervorlagen: followupsOf(c.id).map(clean), belege: docsOf(c.id).map(clean), termine: apptsOf(c.id).map(clean), touren: [...S.tours.values()].filter(t => t.stops?.some(s => s.c === c.id)).map(t => t.date), dateien: filesOf(c.id).map(clean) }, null, 2));
    z.add('Daten.xlsx', await writeXlsx(tables([c], true)).arrayBuffer()); await addFiles(z, 'Dateien', filesOf(c.id)); b = z.blob();
  } finally { p.done(); } await shareFile(b, `Datenauskunft ${folder(c)}.zip`, 'application/zip');
}
export async function buildHandover(cs, o, set = () => { }) {
  const z = new Zip(), t = tables(cs, o.internal); z.add('Kundenkartei.xlsx', await writeXlsx(t).arrayBuffer()); for (const s of t) z.add(`CSV/${s.name}.csv`, writeCsv(s));
  const names = new Set(); let n = 0;
  for (const c of cs) { let d = folder(c); for (let i = 2; names.has(d.toLowerCase()); i++) d = folder(c) + ' ' + i; names.add(d.toLowerCase()); if (o.pdf) z.add(`Karteien/${d}/Kundenkartei.pdf`, await cardPdf(c, o)); if (o.files) await addFiles(z, `Karteien/${d}`, filesOf(c.id)); if (++n % 10 === 0) { set(n / cs.length); await tick(); } }
  if (o.files) for (const p of S.products.values()) await addFiles(z, `Produkte/${safeName([p.sku, p.name].filter(Boolean).join(' '))}`, [...S.files.values()].filter(f => f.productId === p.id));
  if (o.files) await addFiles(z, 'Produkte', [...S.files.values()].filter(f => f.productIds && !f.productId));
  return z.blob();
}
export async function handover() {
  const o = { terr: '', pdf: true, files: true, internal: false }, cs = () => [...S.customers.values()].filter(c => !o.terr || c.territoryId === o.terr).sort((a, b) => cmp(a.name, b.name)), info2 = h('p.muted'), draw = () => { const l = cs(), s = l.flatMap(c => filesOf(c.id)).reduce((a, f) => a + f.size, 0); info2.textContent = plural(l.length, 'Kunde', 'Kunden') + (o.files && s ? `, Fotos und Dateien etwa ${bytes(s)}` : ''); }; draw();
  return h('div.stack', {}, top('Übergabe an die Firma', '/mehr'), h('section.panel.stack', {}, h('p', {}, 'Erstellt eine ZIP-Datei mit allen Kunden als Excel und CSV, dazu je Kunde ein Ordner mit PDF-Kartei, Fotos und Dateien.'), territories().length ? field('Gebiet', select([['', 'Alle Gebiete'], ...territories().map(t => [t.id, t.name])], '', v => { o.terr = v; draw(); })) : null,
    toggle('PDF-Kartei je Kunde', o.pdf, v => { o.pdf = v; }), toggle('Fotos und Dateien', o.files, v => { o.files = v; draw(); }), toggle('Interne und ausgeblendete Notizen mitgeben', o.internal, v => { o.internal = v; }), info2,
    h('p.hinweis', {}, 'Diese Datei ist nicht verschlüsselt, damit die Firma sie öffnen kann. Gib sie nur auf einem sicheren Weg weiter.'),
    h('div', {}, btn('ZIP erstellen', 'share', async () => { const l = cs(); if (!l.length) return toast('Es gibt keine Kunden zum Übergeben.'); const p = progress('Übergabe wird erstellt'); let b; try { b = await buildHandover(l, o, p.set); } finally { p.done(); } await shareFile(b, `MTI-Uebergabe_${stamp()}.zip`, 'application/zip'); }, 'primary big'))));
}

/* ---------- Einstellungen ---------- */
export async function settings() {
  const r = { ...setting('rhythm') }, o = { n: setting('sellerName'), c: setting('sellerCode'), no: String(setting('nextOrderNo')) };
  const save = async () => { for (const k in r) r[k] = Math.min(520, Math.max(1, parseInt(r[k]) || 1)); await setSetting('rhythm', r); await setSetting('sellerName', o.n.trim()); await setSetting('sellerCode', o.c.trim()); await setSetting('nextOrderNo', Math.max(1, parseInt(o.no) || 350)); toast('Einstellungen gespeichert'); go('/mehr'); };
  return h('div.stack', {}, top('Einstellungen', '/mehr'), h('section.panel.stack', {}, h('h2', {}, 'Darstellung'), choice('Darstellung', [['hell', 'Hell'], ['dunkel', 'Dunkel'], ['auto', 'Wie das Gerät']], self.thema.get(), v => self.thema.set(v)), h('small.muted', {}, 'Gilt sofort und nur auf diesem Gerät.')), h('section.panel.stack', {}, h('h2', {}, 'Verkäufer'), h('div.grid2', {}, field('Name', input(o, 'n')), field('Verkäufercode', input(o, 'c')), field('Nächste Auftragsnummer', input(o, 'no', { inputmode: 'numeric' }), 'Schon vergebene Nummern überspringt die App.'))),
    h('section.panel.stack', {}, h('h2', {}, 'Besuchsrhythmus in Wochen'), h('div.grid2', {}, ['A', 'B', 'C'].map(k => field('Klasse ' + k, input(r, k, { inputmode: 'numeric' })))), toggle('Telefonkontakte zählen als Besuch', setting('phoneCounts'), v => setSetting('phoneCounts', v), 'Ein Eintrag mit "Nicht erreicht" zählt nie als Besuch.')),
    h('section.panel.stack', {}, h('h2', {}, 'Berichte'), toggle('Graue Zusatzzeile im PDF', setting('reportMeta'), v => setSetting('reportMeta', v), 'Zeigt Ansprechpartner, Kontaktart und Ergebnis klein unter Kunde und Notiz.')),
    h('section.panel.stack', {}, h('h2', {}, 'PIN'), field('Sperren, wenn die App im Hintergrund war', select([['0', 'sofort'], ['1', 'nach 1 Minute'], ['5', 'nach 5 Minuten'], ['15', 'nach 15 Minuten'], ['60', 'nach 1 Stunde']], String(setting('lockAfter')), v => setSetting('lockAfter', +v))), h('div', {}, btn('PIN ändern', 'lock', async () => { await newPin('Neue PIN'); toast('PIN geändert'); }))),
    h('div.savebar', {}, btn('Speichern', 'check', save, 'primary big')));
}
