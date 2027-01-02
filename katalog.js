/* Händlerkataloge: fertige Katalogdatei einlesen, durchsuchen und Artikel in Angebot, Auftrag, Bericht und Merkliste übernehmen.
   Ein Katalog ist eine einzige Datei (Kennung, Länge, JSON, Bilder). Er liegt nur auf den Geräten und wird wie andere Dateien abgeglichen.
   Der Händlername steht nur in der App, nie auf einem Beleg. */
import { h, icon, norm, cmp, uid, today, fmt, plural, tick, debounce } from './util.js';
import { S, put, putAll, purge, blob, sheetsOf } from './db.js';
import { btn, act, dialog, confirm, toast, pick, progress, progressive, select, choice, field, input, customerPicker, empty } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';
import { unit } from './orders.js';
import { showSheets } from './blatt.js';
import { giveItem, addMerk } from './merken.js';

const MAGIC = 'MTIHK1', KIND = 'haendlerkatalog', num = s => String(s || '').replace(/\D/g, '');
export const catalogs = () => [...S.files.values()].filter(f => f.kind === KIND).sort((a, b) => cmp(a.haendler, b.haendler) || cmp(b.titel, a.titel));

/* ---------- Datei lesen ---------- */
/** Aufbau: 6 Zeichen Kennung, 4 Byte Länge, JSON, danach alle Bilder hintereinander. */
function parse(buf) {
  const u = new Uint8Array(buf); if (u.length < 12 || new TextDecoder().decode(u.subarray(0, 6)) !== MAGIC) return null;
  const n = new DataView(buf).getUint32(6), j = JSON.parse(new TextDecoder().decode(u.subarray(10, 10 + n))); if (j.format !== 'haendlerkatalog' || !Array.isArray(j.fam)) return null; return { j, base: 10 + n, buf };
}
const geladen = new Map(); // Datei-Kennung → Katalog im Speicher
function vergessen(id) { for (const u of geladen.get(id)?.urls.values() || []) URL.revokeObjectURL(u); geladen.delete(id); }
function aufbereiten(f, { j, base, buf }) {
  const urls = new Map(), K = { f, j, urls, cats: j.cats || [], items: [] };
  K.img = i => { if (i == null || !j.imgs[i]) return ''; let u = urls.get(i); if (!u) { const [o, n] = j.imgs[i]; urls.set(i, u = URL.createObjectURL(new Blob([new Uint8Array(buf, base + o, n)], { type: j.mime || 'image/webp' }))); } return u; };
  for (const m of j.fam) for (const v of m.v) { const name = [m.t, v.a].filter(Boolean).join(', '); K.items.push({ K, m, sku: v.n, name, v, price: v.p, img: v.i ?? m.i, cat: m.c, s1: norm(m.t + ' ' + (v.a || '')), s: norm([v.n, m.t, v.a, m.d, K.cats[m.c]].join(' ')) + ' ' + num(v.n) }); }
  return K;
}
/** Lädt alle Kataloge in den Speicher. Fehlt der Inhalt auf diesem Gerät, steht er in "fehlt". */
export async function loadCatalogs() {
  const fs = catalogs(), out = []; out.fehlt = []; for (const id of geladen.keys()) if (!fs.some(f => f.id === id)) vergessen(id);
  for (const f of fs) { let K = geladen.get(f.id); if (!K) { const b = await blob(f.id), p = b && parse(b); if (!p) { out.fehlt.push(f); continue; } geladen.set(f.id, K = aufbereiten(f, p)); await tick(); } K.f = f; out.push(K); } return out;
}
const veText = x => [x.v.ve && 'VE ' + x.v.ve, x.v.av && 'Auslaufartikel'].filter(Boolean).join(', '), preis = x => x.price > 0 ? unit(x.price) + ' €' : 'Preis auf Anfrage';
/** Nimmt den Händlernamen aus der Bezeichnung, denn die steht auf dem Beleg. */
const ohneHaendler = x => { let n = x.name; for (const w of new Set([x.K.f.haendler, x.K.j.haendler])) if (w) n = n.replace(new RegExp('(^|[^\\p{L}\\p{N}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'giu'), '$1'); return n.replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/^[\s,-]+|[\s,-]+$/g, '') || x.sku; };
/** So kommt ein Händlerartikel in Belege und Berichte. hint und haendler sind nur für die Anzeige in der App. */
const alsProdukt = x => ({ id: '', sku: x.sku, name: ohneHaendler(x), note: '', tiers: x.price > 0 ? [[1, x.price]] : [], check: '', haendler: x.K.f.haendler, hint: [x.v.e && 'Preis je ' + x.v.e, veText(x)].filter(Boolean).join(', ') });
/** Sucht einen gemerkten Händlerartikel wieder heraus, damit der aktuelle Preis gilt. */
export async function findDealer(haendler, sku) { for (const K of await loadCatalogs()) if (K.f.haendler === haendler) { const x = K.items.find(i => i.sku === sku); if (x) return alsProdukt(x); } return null; }

/* ---------- Bilder der eigenen Artikel ---------- */
/** Kleines Bild je eigenem Artikel: erst der Ausschnitt für genau diesen Artikel, dann der des Blatts, sonst das ganze Blatt. */
function ownPics() { const m = new Map(); for (const f of S.files.values()) if (f.kind === 'datenblatt') for (const id of [f.productId, ...(f.productIds || [])]) { const u = f.pics?.[id] || f.pic || f.thumb, r = f.pics?.[id] ? 3 : f.pic ? 2 : 1; if (id && u && !(m.get(id)?.r >= r)) m.set(id, { u, r }); } return m; }
const bild = (u, ganz) => h('span.artbild', { class: ganz ? 'ganz' : '' }, u ? h('img', { src: u, alt: '', loading: 'lazy' }) : null);

/* ---------- Suche ---------- */
const treffer = (items, w) => { if (!w.length) return items; const a = [], b = []; for (const x of items) if (w.every(y => x.s.includes(y))) (w.every(y => x.s1.includes(y)) ? a : b).push(x); return [...a, ...b]; };
const zeile = (x, on, mehr) => h('div.zeilemitblatt', {}, h('button.line', { type: 'button', onclick: () => on(x) }, bild(x.K.img(x.img)), h('span', { style: { flex: 1, 'min-width': 0 } }, h('b', {}, x.name), h('small.muted', {}, [x.sku, x.v.e && 'je ' + x.v.e, veText(x)].filter(Boolean).join(', ')), h('small.haendler', {}, x.K.f.haendler)), h('span.state', {}, preis(x))), mehr ? h('button.iconbtn', { type: 'button', 'aria-label': x.name + ' ansehen', title: 'Ansehen', onclick: () => mehr(x) }, icon('eye')) : null);
const katWahl = (Ks, val, on) => { const n = new Map(); for (const K of Ks) for (const x of K.items) { const k = K.cats[x.cat] || ''; n.set(k, (n.get(k) || 0) + 1); } const o = [...new Set(Ks.flatMap(K => K.cats))].filter(k => n.get(k)); return o.length ? select([['', 'Alle Kategorien'], ...o.map(k => [k, `${k} (${n.get(k)})`])], val, on, 'Kategorie') : null; };

/** Großes Bild, Beschreibung und alle Ausführungen eines Artikels. Gibt den gewählten Artikel zurück, wenn waehlen gesetzt ist. */
function ansehen(x, waehlen) {
  return dialog(x.m.t, close => h('div.stack', {}, x.K.img(x.img) ? h('div.grossbild', {}, h('img', { src: x.K.img(x.img), alt: x.m.t })) : null, x.m.d ? h('p.pre', {}, x.m.d) : null, h('small.muted', {}, [x.K.f.haendler, x.K.cats[x.cat], x.m.s && 'Katalogseite ' + x.m.s].filter(Boolean).join(', ')),
    h('div.list', {}, x.K.items.filter(y => y.m === x.m).map(y => h(waehlen ? 'button.line' : 'div.line', { ...(waehlen ? { type: 'button', onclick: () => close(y) } : {}), 'aria-current': y === x && x.m.v.length > 1 ? 'true' : null }, y.v.i != null && y.v.i !== x.img ? bild(y.K.img(y.v.i)) : null, h('span', { style: { flex: 1, 'min-width': 0 } }, h('b', {}, y.v.a || y.m.t), h('small.muted', {}, [y.sku, y.v.e && 'je ' + y.v.e, veText(y)].filter(Boolean).join(', '))), h('span.state', {}, preis(y)), waehlen ? icon('plus') : null)))), [], 'large');
}

/* ---------- Auswahl für Belege, Berichte und Merkliste ---------- */
let quelle = 'alle';
/** Ein Fenster für alle Artikel. used zählt, wie oft ein eigener Artikel schon vorkam, damit häufige oben stehen. */
export async function artikelPicker({ titel = 'Artikel wählen', used = {}, frei = ['als freie Position', 'Preis selbst eintragen'] } = {}) {
  let Ks = []; if (catalogs().length) { const neu = catalogs().some(f => !geladen.has(f.id)), p = neu && progress('Katalog wird geöffnet'); try { Ks = await loadCatalogs(); } finally { p && p.done(); } }
  const pics = ownPics(), eigene = [...S.products.values()].map(p => ({ p, s1: norm(p.name), s: norm([p.sku, p.name, p.group].join(' ')) + ' ' + num(p.sku) })).sort((a, b) => (used[b.p.id] || 0) - (used[a.p.id] || 0) || cmp(a.p.sku || 'z', b.p.sku || 'z')), namen = [...new Set(Ks.map(K => K.f.haendler))];
  if (quelle !== 'alle' && quelle !== 'mti' && !namen.includes(quelle)) quelle = 'alle'; let kat = '';
  return dialog(titel, close => {
    const list = h('div.list'), filter = h('div'), inp = h('input', { type: 'search', placeholder: 'Name oder Artikelnummer', 'aria-label': 'Name oder Artikelnummer', autocomplete: 'off', oninput: debounce(() => draw(), 130) });
    const mine = ({ p }) => h('div.zeilemitblatt', {}, h('button.line', { type: 'button', onclick: () => close(p) }, bild(pics.get(p.id)?.u, pics.get(p.id)?.r === 1), h('span', { style: { flex: 1, 'min-width': 0 } }, h('b', {}, p.name), h('small.muted', {}, [p.sku, p.group, p.lager && 'Lagerbereinigung'].filter(Boolean).join(', '))), h('span.state', {}, p.tiers?.length ? (p.tiers.length > 1 ? 'ab ' : '') + unit(Math.min(...p.tiers.map(t => t[1]))) + ' €' : 'ohne Preis')), pics.has(p.id) ? h('button.iconbtn', { type: 'button', 'aria-label': 'Datenblatt ' + p.name, title: 'Datenblatt', onclick: () => showSheets(sheetsOf(p.id), 0, { voll: true }) }, icon('eye')) : null);
    const nimm = x => close(alsProdukt(x)), draw = () => {
      const w = norm(inp.value).split(' ').filter(Boolean), typed = inp.value.trim(), K = Ks.filter(K => quelle === 'alle' || K.f.haendler === quelle), a = quelle === 'alle' || quelle === 'mti' ? treffer(eigene, w).filter(x => !kat || quelle !== 'mti' || x.p.group === kat) : [], b = quelle === 'mti' ? [] : treffer(K.flatMap(k => k.items), w).filter(x => !kat || x.K.cats[x.cat] === kat);
      const r = [...a, ...b, ...(typed ? [{ free: typed }] : [])]; if (r.length) progressive(list, r, x => x.free ? h('button.line', { type: 'button', onclick: () => close({ name: x.free }) }, h('span', {}, h('b', {}, `"${x.free}" ${frei[0]}`), h('small.muted', {}, frei[1]))) : x.p ? mine(x) : zeile(x, nimm, async x => { const y = await ansehen(x, true); if (y) nimm(y); }), 40); else list.replaceChildren(empty('Noch keine Artikel angelegt. Du kannst den Namen einfach eintippen.'));
    };
    const filtern = () => { const g = [...new Set(eigene.map(x => x.p.group).filter(Boolean))].sort(cmp); filter.replaceChildren(...[quelle === 'mti' ? g.length > 1 && select([['', 'Alle Produktgruppen'], ...g.map(x => [x, x])], kat, v => { kat = v; draw(); }, 'Produktgruppe') : quelle !== 'alle' ? katWahl(Ks.filter(K => K.f.haendler === quelle), kat, v => { kat = v; draw(); }) : null].filter(Boolean)); };
    filtern(); draw(); setTimeout(() => inp.focus(), 60);
    return h('div.stack', {}, namen.length ? choice('Welche Artikel?', [['alle', 'Alle'], ['mti', 'MTI'], ...namen.map(x => [x, x])], quelle, v => { quelle = v; kat = ''; filtern(); draw(); }) : null, h('div.search', {}, icon('search'), inp), filter, list);
  });
}

/* ---------- Bereich "Händlerkataloge" ---------- */
const A = { q: '', kat: '', h: '' };
export async function dealerView() {
  const fs = catalogs(), kopf = top('Händlerkataloge', '/mehr', btn('Katalog einlesen', 'file', importDealer, fs.length ? '' : 'primary'));
  if (!fs.length) return h('div.stack', {}, kopf, h('section.panel.stack', {}, h('h2', {}, 'Noch kein Katalog'), h('p', {}, 'Lies hier die vorbereitete Katalogdatei eines Händlers ein. Danach findest du seine Artikel mit Bild und Preis, auch ohne Internet.')));
  const p = fs.some(f => !geladen.has(f.id)) && progress('Katalog wird geöffnet'); let Ks; try { Ks = await loadCatalogs(); } finally { p && p.done(); }
  const namen = [...new Set(Ks.map(K => K.f.haendler))], list = h('div.list'), zahl = h('small.muted', { 'aria-live': 'polite' }), filter = h('div'); if (!namen.includes(A.h)) A.h = ''; const wahl = () => Ks.filter(K => !A.h || K.f.haendler === A.h);
  const draw = () => { const w = norm(A.q).split(' ').filter(Boolean), r = treffer(wahl().flatMap(K => K.items), w).filter(x => !A.kat || x.K.cats[x.cat] === A.kat); zahl.textContent = plural(r.length, 'Artikel', 'Artikel'); if (r.length) progressive(list, r, x => zeile(x, zeigen), 40); else list.replaceChildren(empty('Kein Artikel gefunden.')); }, filtern = () => { const k = katWahl(wahl(), A.kat, v => { A.kat = v; draw(); }); filter.replaceChildren(...(k ? [k] : [])); }; filtern(); draw();
  return h('div.stack', {}, kopf, Ks.fehlt.length ? h('p.hinweis', {}, `Der Inhalt von „${Ks.fehlt.map(f => f.titel).join('“, „')}“ fehlt auf diesem Gerät. Lies die Katalogdatei hier noch einmal ein oder gleiche die Geräte ab.`) : null,
    Ks.length ? [namen.length > 1 ? choice('Händler', [['', 'Alle'], ...namen.map(x => [x, x])], A.h, v => { A.h = v; A.kat = ''; filtern(); draw(); }) : null, h('div.search', {}, icon('search'), h('input', { type: 'search', value: A.q, placeholder: 'Name oder Artikelnummer', 'aria-label': 'Händlerartikel suchen', autocomplete: 'off', oninput: debounce(e => { A.q = e.target.value; draw(); }, 130) })), filter, zahl, list] : null,
    h('details.panel', {}, h('summary', {}, h('b', {}, `Kataloge verwalten (${fs.length})`)), fs.map(f => h('div.item', {}, h('span', {}, h('b', {}, f.titel), h('small.muted', {}, [f.haendler, plural(f.count, 'Artikel', 'Artikel'), f.gueltig && 'gültig ab ' + fmt(f.gueltig), 'eingelesen am ' + fmt(f.date)].filter(Boolean).join(', '))), h('span.row', {}, btn('Umbenennen', 'edit', () => umbenennen(f), 'quiet'), btn('Löschen', 'trash', () => loeschen(f), 'quiet danger'))))));
}
async function zeigen(x) {
  const y = x.m.v.length > 1 ? await ansehen(x, true) : x; if (!y) return;
  const r = await dialog(y.name, h('div.stack', {}, y.K.img(y.img) ? h('div.grossbild', {}, h('img', { src: y.K.img(y.img), alt: y.name })) : null, h('p', {}, h('b', {}, preis(y)), y.v.e ? ` je ${y.v.e}` : '', ' netto'), h('small.muted', {}, [y.sku, veText(y), y.K.f.haendler, y.K.cats[y.cat], y.m.s && 'Katalogseite ' + y.m.s].filter(Boolean).join(', ')), y.m.d ? h('p.pre', {}, y.m.d) : null), [['Merken', 'merk'], ['In Auftrag', 'auftrag'], ['In Angebot', 'angebot', 'primary']], 'large');
  if (!['merk', 'auftrag', 'angebot'].includes(r)) return; const c = await dialog('Für welchen Kunden?', close => customerPicker(close, { focus: true })); if (!c) return; const p = alsProdukt(y);
  if (r === 'merk') { toast(await addMerk(c.id, p) ? `Für den nächsten Besuch bei ${c.name} gemerkt` : 'Dieses Produkt steht schon auf der Liste.'); return; } giveItem(c.id, r, p); go(`/beleg/neu/${r}/${c.id}`);
}
async function umbenennen(f) { const o = { haendler: f.haendler, titel: f.titel }; if (!await dialog('Katalog umbenennen', h('div.stack', {}, field('Händler', input(o, 'haendler')), field('Name des Katalogs', input(o, 'titel'))), [['Abbrechen', false], ['Speichern', true, 'primary']])) return; if (!o.haendler.trim() || !o.titel.trim()) return toast('Bitte Händler und Name eintragen.'); await put('files', { id: f.id, haendler: o.haendler.trim(), titel: o.titel.trim() }); render(true); }
async function loeschen(f) { if (!await confirm('Katalog löschen?', `„${f.titel}“ mit ${plural(f.count, 'Artikel', 'Artikeln')} wird entfernt, nach dem nächsten Abgleich auch auf den anderen Geräten. Angebote und Aufträge bleiben unverändert.`, 'Löschen', true)) return; await purge([['files', f.id]]); vergessen(f.id); toast('Katalog gelöscht'); render(true); }
const hashOf = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].slice(0, 10).map(x => x.toString(16).padStart(2, '0')).join('');

/** Bietet an, Artikel zu entfernen, die zuvor versehentlich unter "Produkte" eingelesen wurden. Nur Kennungen, die der Katalog selbst nennt. */
async function aufraeumen(j) {
  const weg = new Set((j.ausProdukten || []).filter(id => S.products.has(id))); if (!weg.size) return;
  if (!await confirm('Doppelte Artikel entfernen?', `${plural(weg.size, 'Artikel', 'Artikel')} von ${j.haendler} ${weg.size === 1 ? 'steht' : 'stehen'} auch noch unter „Produkte“. Sie werden dort mit ihren Datenblättern entfernt, nach dem nächsten Abgleich auch auf den anderen Geräten. Deine übrigen Produkte, Angebote und Aufträge bleiben unverändert.`, 'Entfernen', true)) return;
  const p = progress('Artikel werden entfernt'), up = [], del = [...weg].map(id => ['products', id]); try {
    await tick(); for (const f of S.files.values()) if (f.kind === 'datenblatt') { const ids = [...new Set([f.productId, ...(f.productIds || [])])].filter(Boolean), rest = ids.filter(id => !weg.has(id)); if (rest.length === ids.length) continue; if (rest.length) up.push(['files', { id: f.id, productId: '', productIds: rest }]); else del.push(['files', f.id]); }
    if (up.length) await putAll(up); await purge(del);
  } finally { p.done(); } toast(`${plural(weg.size, 'Artikel', 'Artikel')} unter „Produkte“ entfernt`);
}
export async function importDealer() {
  const [file] = await pick('', false); if (!file) return; let p = progress('Katalog wird gelesen'), k, buf, hash; try { await tick(); buf = await file.arrayBuffer(); k = parse(buf); hash = await hashOf(buf); } catch (e) { console.warn(e.message); } finally { p.done(); }
  if (!k) return toast('Das ist keine Katalogdatei für diese App.'); const fs = catalogs(), j = k.j, count = j.fam.reduce((n, m) => n + m.v.length, 0), gleich = fs.find(f => f.hash === hash);
  if (gleich) { if (await blob(gleich.id)) { toast('Dieser Katalog ist schon eingelesen.'); return aufraeumen(j); } await putAll([['files', { id: gleich.id, size: buf.byteLength }]], [{ id: gleich.id, data: buf }]); toast('Der Inhalt ist jetzt auch auf diesem Gerät'); await aufraeumen(j); return render(true); }
  const o = { haendler: j.haendler, titel: j.titel }, alt = fs.find(f => norm(f.haendler) === norm(j.haendler)); let ersetzt = alt?.id || ''; const info = h('p.muted'), sagen = async () => {
    const f = S.files.get(ersetzt); if (!f) { info.textContent = 'Der Katalog kommt zu den vorhandenen dazu.'; return; } const b = await blob(f.id), q = b && parse(b); if (!q) { info.textContent = `„${f.titel}“ wird ersetzt.`; return; }
    const a = new Map(q.j.fam.flatMap(m => m.v.map(v => [v.n, v.p]))), n = new Map(j.fam.flatMap(m => m.v.map(v => [v.n, v.p]))); let neu = 0, pr = 0; for (const [s, x] of n) if (!a.has(s)) neu++; else if (a.get(s) !== x) pr++; info.textContent = `„${f.titel}“ wird ersetzt: ${neu} neue Artikel, ${[...a.keys()].filter(s => !n.has(s)).length} fallen weg, bei ${pr} ändert sich der Preis. Gespeicherte Angebote und Aufträge behalten ihre alten Preise.`;
  }; if (fs.length) await sagen();
  if (!await dialog('Katalog einlesen', h('div.stack', {}, h('p', {}, `${count.toLocaleString('de-DE')} Artikel in ${plural(j.cats.length, 'Kategorie', 'Kategorien')}${j.gueltig ? `, gültig ab ${fmt(j.gueltig)}` : ''}.`), field('Händler', input(o, 'haendler'), 'Steht nur in der App, nie auf Angeboten oder Aufträgen.'), field('Name des Katalogs', input(o, 'titel')), fs.length ? h('div.field', {}, h('span.lab', {}, 'Was passiert mit dem alten Katalog?'), choice('Alter Katalog', [...fs.map(f => [f.id, `„${f.titel}“ ersetzen`]), ['', 'Zusätzlich dazunehmen']], ersetzt, v => { ersetzt = v; sagen(); }), info) : null), [['Abbrechen', false], ['Einlesen', true, 'primary']])) return;
  if (!o.haendler.trim() || !o.titel.trim()) return toast('Bitte Händler und Name eintragen.'); p = progress('Katalog wird gespeichert'); try { await tick(); const id = 'haendler-' + uid(); await putAll([['files', { id, kind: KIND, haendler: o.haendler.trim(), titel: o.titel.trim(), gueltig: j.gueltig || '', count, name: o.titel.trim() + '.mtihaendler', mime: 'application/octet-stream', size: buf.byteLength, hash, thumb: '', date: today() }]], [{ id, data: buf }]); if (S.files.has(ersetzt)) { await purge([['files', ersetzt]]); vergessen(ersetzt); } } finally { p.done(); }
  toast(`${count.toLocaleString('de-DE')} Artikel sind jetzt in der App`); Object.assign(A, { q: '', kat: '', h: '' }); await aufraeumen(j); render(true);
}
