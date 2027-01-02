import { guideView } from './sichern.js';
import { sheetsView } from './blatt.js';
import { topView } from './umsatz.js';
import { $, h, icon, today } from './util.js';
import { S, load, unload, local, onChange, purge } from './db.js';
import { toast, fail, btn, dialog, field, input, act } from './ui.js';
import * as V from './views.js';
import * as B from './visit.js';
import * as A from './admin.js';
import { importView } from './importer.js';
import * as O from './orders.js';
import * as T from './tours.js';
import { planList, planPage } from './planen.js';
import { oldOrders, duplicates } from './oldorders.js';
import { incomeView, reorderView } from './einnahmen.js';
import { callView } from './anrufliste.js';
import { dealerView } from './katalog.js';
import { zipView } from './plz.js';
import { syncView } from './sync.js';
import { mailsView } from './mails.js';
import { setPin, checkPin, checkPassword, setPassword, restore } from './backup.js';

const routes = [
  [/^\/heute$/, V.home], [/^\/kunden$/, V.customers], [/^\/kunde\/neu(?:\/(\w+))?$/, w => V.editCustomer(null, w)], [/^\/kunde\/([\w-]+)$/, V.customer], [/^\/kunde\/([\w-]+)\/bearbeiten$/, V.editCustomer],
  [/^\/besuch$/, B.chooseCustomer], [/^\/besuch\/neu\/([\w-]+)$/, c => B.visitForm(c)], [/^\/besuch\/([\w-]+)$/, v => B.visitForm(null, v)],
  [/^\/bericht\/(tag|woche)(?:\/([\d-]{10}))?$/, (k, d) => B.report(k, d || today())],
  [/^\/belege$/, O.documents], [/^\/beleg\/kunde\/(auftrag|angebot)$/, O.chooseDocCustomer], [/^\/beleg\/neu\/(auftrag|angebot)\/([\w-]+)(?:\/besuch\/([\w-]+))?$/, O.newDoc], [/^\/beleg\/([\w-]+)$/, O.editDoc],
  [/^\/top$/, topView], [/^\/sichern$/, guideView], [/^\/datenblaetter$/, sheetsView], [/^\/planen$/, planList], [/^\/planen\/([\w-]+)$/, planPage],
  [/^\/altbelege$/, oldOrders], [/^\/dubletten$/, duplicates], [/^\/plz$/, zipView], [/^\/haendler$/, dealerView], [/^\/umsatz$/, incomeView], [/^\/nachbestellung(?:\/([\w-]+))?$/, reorderView], [/^\/anrufliste$/, callView], [/^\/abgleich$/, syncView], [/^\/mails$/, mailsView],
  [/^\/karte$/, () => T.mapPage()], [/^\/karte\/(kunde|setzen)\/([\w-]+)$/, T.mapPage], [/^\/ortung$/, T.geoSetup], [/^\/tour\/([\d-]{10})$/, T.tourPage], [/^\/kalender(?:\/(woche|monat)(?:\/([\d-]{10}))?)?$/, T.calendar], [/^\/hotelwoche\/([\d-]{10})$/, T.hotelWeek],
  [/^\/produkte$/, V.products], [/^\/produkt\/(neu|[\w-]+)$/, V.product], [/^\/gebiete$/, V.territoriesView], [/^\/gebiete\/vorschlaege$/, V.suggestions], [/^\/gebiete\/pruefen$/, V.checkTerr],
  [/^\/mehr$/, A.more], [/^\/sicherung$/, A.backupView], [/^\/uebergabe$/, A.handover], [/^\/einstellungen$/, A.settings], [/^\/import$/, importView]
];
const NAV = [['/heute', 'home', 'Heute'], ['/kunden', 'people', 'Kunden'], ['/karte', 'map', 'Karte'], ['/kalender', 'cal', 'Kalender'], ['/bericht/tag', 'report', 'Berichte'], ['/umsatz', 'umsatz', 'Umsatz'], ['/mehr', 'more', 'Mehr'], ['/besuch', 'plus', 'Besuch']];
const scroll = new Map(); let cur = '', unlocked = false, leaving = null, seq = 0;

export const go = p => { if (location.hash === '#' + p) render(); else location.hash = p; };
export async function render(keep) {
  if (!unlocked) return;
  const path = location.hash.slice(1) || '/heute', my = ++seq;
  if (cur && cur !== path) scroll.set(cur, scrollY);
  const r = routes.map(([re, f]) => [path.match(re), f]).find(([m]) => m);
  if (!r) return go('/heute');
  if (leaving && !keep) { const l = leaving; leaving = null; await l(); }
  let el; try { el = await r[1](...r[0].slice(1)); } catch (e) { fail(e); el = h('div.panel', {}, h('h2', {}, 'Diese Seite lässt sich nicht anzeigen'), h('p', {}, e.message)); }
  if (my !== seq || !unlocked) return;
  const y = keep ? scrollY : scroll.get(path) || 0; cur = path;
  const sec = ['/kunde', '/gebiet', '/top'].some(x => path.startsWith(x)) ? (path.startsWith('/gebiet') ? '/mehr' : '/kunden') : path.startsWith('/bericht') ? '/bericht/tag' : path.startsWith('/besuch') ? '/besuch' : path.startsWith('/beleg') ? '/kunden' : /^\/(karte|ortung)/.test(path) ? '/karte' : /^\/(kalender|tour|hotelwoche|planen)/.test(path) ? '/kalender' : path === '/heute' ? path : /^\/(umsatz|nachbestellung)/.test(path) ? '/umsatz' : '/mehr';
  const main = h('main', { tabindex: -1 }, el);
  $('#app').replaceChildren(h('nav', { 'aria-label': 'Hauptmenü' }, NAV.map(([p, i, t]) => h('a', { href: '#' + p, class: p === '/besuch' ? 'neu' : p === '/umsatz' ? 'nurbreit' : '', 'aria-current': sec === p ? 'page' : null }, icon(i), t))), main);
  scrollTo(0, y); if (!keep) main.focus({ preventScroll: true });
}
/** Seiten mit Eingaben melden hier, was beim Verlassen gesichert werden soll. */
export const onLeave = f => { leaving = f; };
addEventListener('hashchange', () => render());
onChange(other => { if (other && !leaving) render(true); });

/* PIN-Sperre */
function pad(title, sub, len, done, extra) {
  let v = '', busy = false; const dots = h('div.dots', { 'aria-hidden': 'true' }), msg = h('p', { role: 'alert' }, sub || '');
  const draw = () => dots.replaceChildren(...Array.from({ length: len || Math.max(4, v.length) }, (_, i) => h('i', { class: i < v.length ? 'on' : '' })));
  const finish = async () => { if (busy) return; busy = true; const r = await done(v).catch(e => e.message); v = ''; busy = false; draw(); if (typeof r === 'string') msg.textContent = r; };
  const key = k => { if (busy) return; if (k === 'x') v = v.slice(0, -1); else if (v.length < (len || 8)) v += k; draw(); if (len && v.length === len) setTimeout(finish, 60); };
  const el = h('div', { id: 'lock' }, h('div', {}, h('img.logo', { src: 'icon-192.png', alt: '' }), h('h1', {}, title), msg, dots,
    h('div.pad', {}, [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => h('button', { type: 'button', onclick: () => key(String(n)) }, n)), len ? h('span.leer') : h('button.klein', { type: 'button', onclick: () => v.length < 4 ? msg.textContent = 'Bitte mindestens 4 Ziffern.' : finish() }, 'Weiter'),
      h('button', { type: 'button', onclick: () => key('0') }, '0'), h('button.klein', { type: 'button', 'aria-label': 'Letzte Ziffer löschen', onclick: () => key('x') }, 'Löschen')), extra));
  el._key = e => { if ($('dialog[open]')) return; if (/^\d$/.test(e.key)) key(e.key); else if (e.key === 'Backspace') key('x'); else if (e.key === 'Enter' && !len) finish(); };
  addEventListener('keydown', el._key); draw(); $('#lock') && closeLock(); document.body.append(el); return el;
}
function closeLock() { const l = $('#lock'); if (l) { removeEventListener('keydown', l._key); l.remove(); } }
export function newPin(title = 'PIN festlegen') {
  return new Promise(res => {
    const first = m => pad(title, m || '4 bis 8 Ziffern', 0, async a => { pad('PIN wiederholen', '', a.length, async b => { if (a !== b) { first('Die beiden PINs waren verschieden. Bitte noch einmal.'); return; } await setPin(a); closeLock(); res(); }); });
    first();
  });
}
async function lock() {
  if (leaving) { const l = leaving; leaving = null; await l(); }
  unlocked = false; document.querySelectorAll('dialog').forEach(d => d.remove()); $('#app').replaceChildren(); unload();
  const p = await local.get('pin');
  pad('Kundenkartei', 'PIN eingeben', p.len, async v => {
    const f = await local.get('pinFails') || { n: 0, until: 0 }, wait = Math.ceil((f.until - Date.now()) / 1000);
    if (wait > 0) return `Zu viele Versuche. Bitte ${wait} Sekunden warten.`;
    if (await checkPin(v)) { await local.del('pinFails'); return enter(); }
    f.n++; if (f.n >= 5) f.until = Date.now() + Math.min(900, 30 * 2 ** (f.n - 5)) * 1000; await local.set('pinFails', f); return 'Die PIN ist falsch.';
  }, h('button.link', { type: 'button', onclick: act(forgot) }, 'PIN vergessen'));
}
export { lock };
async function forgot() {
  const o = { pw: '' };
  const ok = await dialog('PIN zurücksetzen', h('div.stack', {}, h('p', {}, 'Mit deinem Sicherungs-Passwort kannst du eine neue PIN festlegen.'), field('Sicherungs-Passwort', input(o, 'pw', { type: 'password', autocomplete: 'current-password' }))), [['Abbrechen', false], ['Weiter', true, 'primary']]);
  if (!ok) return; if (!await checkPassword(o.pw)) return toast('Das Sicherungs-Passwort ist falsch.');
  await newPin('Neue PIN festlegen'); await enter();
}
async function enter() {
  await load(); closeLock(); unlocked = true;
  // Fotos aus verworfenen Entwürfen aufräumen
  const dr = new Set((await local.drafts()).map(d => d.v?.id)), old = [...S.files.values()].filter(f => f.pending && !dr.has(f.visitId)); if (old.length) await purge(old.map(f => ['files', f.id]));
  await render();
}
let hidden = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hidden = Date.now(); return; }
  const m = S.settings.get('lockAfter')?.value ?? 5;
  if (unlocked && hidden && Date.now() - hidden >= m * 6e4) lock();
});

/* Erster Start */
async function setup() {
  const o = { a: '', b: '' };
  const pwBox = () => [field('Sicherungs-Passwort', input(o, 'a', { type: 'password', autocomplete: 'new-password' }), 'Mindestens 10 Zeichen, zum Beispiel drei Wörter.'), field('Passwort wiederholen', input(o, 'b', { type: 'password', autocomplete: 'new-password' }))];
  $('#app').replaceChildren(h('div.start.stack', {}, h('img.logo', { src: 'icon-192.png', alt: 'MTI' }), h('h1', {}, 'Kundenkartei einrichten'),
    h('p', {}, 'Deine Kundendaten werden nur auf diesem Gerät gespeichert. Damit bei einem Defekt oder Verlust nichts verloren geht, erstellt die App verschlüsselte Sicherungen. Lege dafür ein Passwort fest.'),
    h('div.panel.stack', {}, pwBox(), h('p.hinweis', {}, 'Schreib dir das Passwort auf und bewahre es getrennt vom iPad auf. Ohne dieses Passwort lässt sich keine Sicherung öffnen.'),
      btn('Weiter zur PIN', '', async () => { if (o.a.length < 10) return toast('Bitte mindestens 10 Zeichen verwenden.'); if (o.a !== o.b) return toast('Die beiden Passwörter sind verschieden.'); await setPassword(o.a); await newPin(); await start(); }, 'primary big wide')),
    btn('Vorhandene Sicherung einspielen', 'file', async () => { if (await A.restoreFlow()) { await newPin(); await start(); } }, 'wide')));
}
async function start() {
  try { await navigator.storage?.persist?.(); } catch { }
  await enter(); if (!location.hash) history.replaceState(null, '', '#/heute');
}
function watchUpdates() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then(r => {
    const offer = w => toast('Eine neue Fassung der App ist bereit.', 'Jetzt laden', async () => { if (leaving) await leaving(); navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); w.postMessage('aktivieren'); });
    if (r.waiting && navigator.serviceWorker.controller) offer(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine) r.update().catch(() => { }); });
  }).catch(e => console.warn('Offline-Speicher nicht verfügbar', e));
}
watchUpdates();
(async () => {
  try { if (!crypto.subtle) throw new Error('Die App braucht eine sichere Adresse, die mit https:// beginnt.'); if (await local.get('pin')) await lock(); else await setup(); }
  catch (e) { $('#app').replaceChildren(h('div.start.stack', {}, h('h1', {}, 'Die App kann nicht starten'), h('p', {}, e?.message || String(e)), h('p.muted', {}, 'Im privaten Modus speichern manche Browser keine Daten. Bitte die App normal vom Startbildschirm öffnen.'))); }
})();
