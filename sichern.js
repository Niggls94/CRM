/* Tag sichern mit einem Tipp (iPad, iPhone) und Wochensicherung am PC. Beides nutzt die verschlüsselten Dateien aus Abgleich und Sicherung. */
import { h, icon, today, fmt, iso, addDays, toDate, daysBetween, plural, tick } from './util.js';
import { S, local, onChange } from './db.js';
import { btn, dialog, progress, shareFile, toast } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { createBackup } from './backup.js';
import { makeFile, fname, canDir, askName, syncFolder, peers } from './sync.js';
import { openItems, isLate } from './besuch.js';
import { tourOf, stopsOf } from './tours.js';

const KEEP = 4, when = t => { const d = new Date(t), day = iso(d), z = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); return day === today() ? `heute um ${z}` : day === addDays(today(), -1) ? `gestern um ${z}` : `am ${fmt(day)} um ${z}`; };
let changes = 0; onChange(() => { changes++; });

/* ---------- iPad und iPhone ---------- */
async function build(all) { const p = progress('Dein Tag wird gesichert'), c = changes; try { await tick(); return { ...await makeFile(all, p.set), c }; } finally { p.done(); } }
async function handOver(x) {
  if (!await shareFile(x.b, fname(await local.get('devName')), 'application/octet-stream')) return false;
  await local.set('lastSyncOut', x.created); await local.set('lastSync', Date.now()); await local.set('lastDay', Date.now()); if (x.c === changes) await local.set('dirty', false); toast('Gesichert'); render(true); return true;
}
export async function saveDay(all = false) { if (!await local.get('devName') && !await askName()) return false; return handOver(await build(all)); }
/** Grün: alles gesichert. Gelb: seit der letzten Sicherung hat sich etwas geändert. */
async function state() {
  const last = await local.get('lastDay') || await local.get('lastSyncOut'), dirty = await local.get('dirty'); if (!last) return { ok: false, text: 'Noch nie gesichert' }; if (!dirty) return { ok: true, text: 'Gesichert ' + when(last) };
  const n = daysBetween(iso(new Date(last)), today()); return { ok: false, text: !n ? `Seit ${nowFmt(last)} hat sich etwas geändert` : n === 1 ? 'Seit gestern nicht gesichert' : `Seit ${n} Tagen nicht gesichert` };
}
const nowFmt = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
async function dayPanel() {
  const s = await state(), ps = Object.values(await peers()), at = Math.max(0, ...ps.map(p => p.at)), alt = at && Math.floor((Date.now() - at) / 864e5), dr = (await local.drafts()).length;
  return h('section.panel.stack.tagsichern', { class: s.ok ? 'gut' : 'faellig' }, h('div.row.between', {}, h('span.sicherstand', {}, icon(s.ok ? 'check' : 'bell'), h('b', {}, s.text)), btn('Tag sichern', 'lock', () => saveDay(), s.ok ? 'big' : 'primary big')),
    dr ? h('small.muted', {}, 'Angefangene Berichte und Belege kommen erst mit, wenn du sie speicherst.') : null,
    h('div.row', { style: { gap: 0 } }, ps.length ? btn(alt > 9 ? `Vom PC holen, zuletzt vor ${alt} Tagen` : 'Neuen Stand vom PC holen', 'file', () => go('/abgleich'), 'quiet') : null, btn('So geht es', 'eye', () => go('/sichern'), 'quiet')));
}
/** Abends, wenn alles abgeschlossen ist, einmal am Tag von selbst anbieten. Die Datei entsteht, während die Frage offen ist, dann genügt ein Tipp. */
export async function offerDay() {
  if (canDir() || !S.customers.size || !await local.get('devName') || !await local.get('dirty') || await local.get('tagAngebot') === today()) return; const t = today(), vs = [...S.visits.values()].filter(v => v.date === t);
  if (!vs.length || !(isLate() || stopsOf(tourOf(t)).some(s => s.c)) || (await openItems(t)).length || document.querySelector('dialog[open]') || !/^#?(\/heute)?$/.test(location.hash)) return;
  await local.set('tagAngebot', t); let x = null; const b = btn('Wird vorbereitet …', 'lock', async () => { if (!x) return; if (await handOver(x)) close(true); }, 'primary big wide'); b.disabled = true; let close;
  const shown = dialog('Geschafft für heute', c => { close = c; return h('div.stack', {}, h('p', {}, `${plural(vs.length, 'Besuch ist', 'Besuche sind')} abgeschlossen. Willst du deinen Tag jetzt sichern?`), b, btn('Später', 'x', () => c(false), 'quiet wide')); });
  const c = changes; makeFile(false).then(r => { x = { ...r, c }; b.disabled = false; b.querySelector('span').textContent = 'Jetzt sichern'; }, e => { b.querySelector('span').textContent = 'Hat nicht geklappt'; console.warn(e); }); await shown;
}
export async function guideView() {
  const n = fname(await local.get('devName') || 'iPad'), li = (...x) => h('li', {}, x);
  return h('div.stack', {}, top('Tag sichern', '/heute'),
    h('section.panel.stack', {}, h('h2', {}, 'Jeden Tag'), h('ol.schritte', {}, li('Auf der Startseite ', h('b', {}, 'Tag sichern'), ' antippen.'), li('Im Teilen-Menü ', h('b', {}, 'MTI sichern'), ' antippen. Fertig.')), h('p.muted', {}, `Es entsteht eine verschlüsselte Datei mit dem Namen "${n}". Sie enthält alles, was der PC noch nicht hat, auch von mehreren Tagen. Du musst also unterwegs nichts nachholen.`)),
    h('section.panel.stack', {}, h('h2', {}, 'Einmal einrichten: Kurzbefehl "MTI sichern"'), h('ol.schritte', {}, li('Die Apple-App ', h('b', {}, 'Kurzbefehle'), ' öffnen und oben auf ', h('b', {}, '+'), ' tippen.'), li('Nach der Aktion ', h('b', {}, 'Datei sichern'), ' suchen und sie hinzufügen.'), li('Die Aktion aufklappen. ', h('b', {}, 'Nach Speicherort fragen'), ' ausschalten, als Ordner deinen Abgleich-Ordner in iCloud Drive wählen und ', h('b', {}, 'Überschreiben, falls Datei vorhanden'), ' einschalten.'), li('Den Kurzbefehl ', h('b', {}, 'MTI sichern'), ' nennen.'), li('Über das i-Symbol ', h('b', {}, 'Im Share-Sheet anzeigen'), ' einschalten. Der Kurzbefehl soll dann Dateien aus dem Share-Sheet verwenden.'), li('Hier "Tag sichern" antippen und "MTI sichern" wählen. Beim ersten Mal den Zugriff mit ', h('b', {}, 'Immer erlauben'), ' bestätigen.')), h('p.muted', {}, 'Je nach iPadOS heißen die Punkte etwas anders.')),
    h('section.panel.stack', {}, h('h2', {}, 'Ohne Kurzbefehl'), h('p', {}, `Im Teilen-Menü "In Dateien sichern" wählen, dann den Abgleich-Ordner. Die alte Datei "${n}" ersetzen.`)),
    h('section.panel.stack', {}, h('h2', {}, 'Am PC, einmal in der Woche'), h('p', {}, 'Wenn du wieder am PC bist, klickst du dort auf "Woche sichern". Er liest alles ein und legt zusätzlich eine vollständige Sicherung an.')));
}

/* ---------- PC ---------- */
const lastFriday = () => { const t = today(), d = toDate(t).getDay(); return addDays(t, -((d + 2) % 7)); };
/** Fällig ab Freitag, und danach so lange, bis gesichert ist. Nach einer Dienstreise also beim ersten Start am PC. */
async function weekPanel() {
  const last = await local.get('lastWeek'), day = last && iso(new Date(last)), due = !day || day < lastFriday(); if (!due) return null; const fr = lastFriday() === today(), ps = Object.values(await peers());
  return h('section.panel.stack.tagsichern.faellig', {}, h('div.row.between', {}, h('span.sicherstand', {}, icon('bell'), h('span', {}, h('b', {}, fr ? 'Heute ist Freitag: Zeit für die Wochensicherung' : 'Die Wochensicherung steht noch aus'), h('small.muted', {}, last ? `Zuletzt ${when(last)}` : 'Auf diesem PC noch nie gemacht'))), btn('Woche sichern', 'lock', saveWeek, 'primary big')),
    h('small.muted', {}, `Liest zuerst die Dateien deiner anderen Geräte ein${ps.length ? ` (${ps.map(p => p.name).join(', ')})` : ''} und legt dann eine vollständige Sicherung in iCloud Drive ab.`));
}
export async function saveWeek() {
  const dir = await local.get('syncDir'); if (!dir) return go('/abgleich'); if (!await syncFolder(dir)) return;
  const c = changes, name = `Wochensicherung_${today()}.mticrm`, p = progress('Vollständige Sicherung wird erstellt'); let sub, size;
  try { const b = await createBackup(p.set); size = b.size; sub = await dir.getDirectoryHandle('Sicherungen', { create: true }); const w = await (await sub.getFileHandle(name, { create: true })).createWritable(); await w.write(b); await w.close(); if ((await (await sub.getFileHandle(name)).getFile()).size !== size) throw new Error('Die Sicherung wurde nicht vollständig geschrieben. Bitte noch einmal versuchen.'); } finally { p.done(); }
  // Nur die eigenen älteren Wochensicherungen aufräumen, damit iCloud nicht vollläuft
  const old = []; for await (const e of sub.values()) if (e.kind === 'file' && /^Wochensicherung_\d{4}-\d\d-\d\d\.mticrm$/.test(e.name)) old.push(e.name); for (const n of old.sort().slice(0, -KEEP)) await sub.removeEntry(n).catch(e => console.warn(e));
  const now = Date.now(); await local.set('lastWeek', now); await local.set('lastBackup', now); if (c === changes) await local.set('dirty', false);
  const ps = Object.values(await peers()), alt = ps.filter(x => now - x.created > 2 * 864e5);
  await dialog('Alles gesichert', h('div.stack', {}, h('p', {}, `Die vollständige Sicherung liegt in "${dir.name}", Ordner "Sicherungen". Die letzten ${KEEP} bleiben dort stehen.`), ps.length ? h('div', {}, h('b', {}, 'Eingelesener Stand'), ps.map(x => h('p', {}, `${x.name}: ${when(x.created)}`))) : null, alt.length ? h('p.hinweis', { style: { margin: 0 } }, `${alt.map(x => x.name).join(' und ')}: seit mehr als 2 Tagen keine neue Datei. Hast du dort seitdem gearbeitet, tippe dort auf "Tag sichern", warte kurz auf iCloud und sichere hier noch einmal.`) : null), [['Fertig', true, 'primary']]); render(true);
}
/** Passender Bereich für die Startseite. Ohne verbundenen Ordner bleibt es am PC beim bisherigen Hinweis. */
export async function savePanel() { if (!S.customers.size) return null; if (!canDir()) return dayPanel(); return await local.get('syncDir') ? weekPanel() : null; }
export const ownsBackup = async () => !canDir() || !!await local.get('syncDir');

