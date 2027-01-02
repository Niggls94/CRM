/* Produktdatenblätter: Paket einlesen, Artikeln zuordnen und dem Kunden im Vollbild mit Zoom zeigen */
import { h, icon, norm, cmp, today, plural, tick, safeName } from './util.js';
import { S, put, putAll, purge, blob, sheetsOf } from './db.js';
import { btn, act, dialog, confirm, toast, pick, progress, searchList, shareFile, pdfPane } from './ui.js';
import { go, render } from './main.js';
import { top } from './views.js';

export const digits = s => String(s || '').replace(/\D/g, '');
const title = f => f.name.replace(/\.(jpe?g|png|pdf)$/i, '');
export const allSheets = () => [...S.files.values()].filter(f => f.kind === 'datenblatt').sort((a, b) => cmp(a.name, b.name));
const prodsOf = f => [...new Set([...(f.productIds || []), f.productId])].map(id => S.products.get(id)).filter(Boolean);

/* ---------- Ansicht ---------- */
let schau = null, seite = 'voll';
const breit = () => innerWidth >= 900;
/** Bild zum Verschieben und Vergrößern: zwei Finger, Doppeltipp, Mausrad oder Knöpfe. */
function zoomBild(url, name, onSwipe) {
  const img = h('img', { src: url, alt: name, draggable: false }), el = h('div.zoomfeld', {}, img), pts = new Map(); let z = 1, x = 0, y = 0, start = null, last = 0, w0 = 0;
  const fit = () => { const W = el.clientWidth, H = el.clientHeight, s = Math.min(W / img.naturalWidth, H / img.naturalHeight) || 1; w0 = img.naturalWidth * s; img.style.width = w0 + 'px'; draw(); };
  const draw = () => { const mx = Math.max(0, (img.offsetWidth * z - el.clientWidth) / 2), my = Math.max(0, (img.offsetHeight * z - el.clientHeight) / 2); x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y)); img.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${z})`; };
  const to = (n, px = 0, py = 0) => { n = Math.max(1, Math.min(8, n)); x = px - (px - x) * n / z; y = py - (py - y) * n / z; z = n; draw(); }, rel = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
  const two = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };
  el.addEventListener('pointerdown', e => { el.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, rel(e)); start = { x, y, z, p: rel(e), t: Date.now(), n: pts.size, ...(pts.size === 2 ? two() : {}) }; });
  el.addEventListener('pointermove', e => { if (!pts.has(e.pointerId) || !start) return; pts.set(e.pointerId, rel(e)); if (pts.size === 2 && start.d) { const t = two(); z = Math.max(1, Math.min(8, start.z * t.d / start.d)); x = t.m[0] - (start.m[0] - start.x) * z / start.z; y = t.m[1] - (start.m[1] - start.y) * z / start.z; draw(); } else if (pts.size === 1 && !start.d) { const p = rel(e); x = start.x + p[0] - start.p[0]; y = start.y + p[1] - start.p[1]; draw(); } });
  const up = e => {
    if (!pts.has(e.pointerId)) return; const p = rel(e), s = start; pts.delete(e.pointerId); if (pts.size) { start = { x, y, z, p: [...pts.values()][0], t: 0, n: 2 }; return; } start = null; if (!s || s.n > 1 || e.type === 'pointercancel') return; const dx = p[0] - s.p[0], dy = p[1] - s.p[1];
    if (z === 1 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) return onSwipe(dx < 0 ? 1 : -1); if (Math.hypot(dx, dy) > 12) return; if (Date.now() - last < 330) { last = 0; to(z > 1.2 ? 1 : 2.5, ...p); } else last = Date.now();
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('wheel', e => { e.preventDefault(); to(z * (e.deltaY < 0 ? 1.2 : 1 / 1.2), ...rel(e)); }, { passive: false });
  img.onload = fit; const ob = new ResizeObserver(() => img.naturalWidth && fit()); ob.observe(el); el.step = n => to(z * (n > 0 ? 1.5 : 1 / 1.5)); el.stop = () => ob.disconnect(); return el;
}
export function closeSheet() { schau?.close(); }
const ib = (t, ic, fn) => h('button.iconbtn', { type: 'button', 'aria-label': t, title: t, onclick: act(fn) }, '+−'.includes(ic) ? ic : icon(ic));
/** Fenster, das im Vollbild oder auf breiten Bildschirmen neben dem Formular steht. Es ist immer nur eines offen. */
export function shell(label, { voll, tools = [], onEnd = () => { } } = {}) {
  closeSheet(); let mode = voll || !breit() ? 'voll' : label === 'Datenblatt' ? seite : 'neben'; const box = h('div.blattbild'), name = h('b'), zahl = h('small.muted'), d = h('dialog.blattschau', { 'aria-label': label });
  const wechsel = btn('', 'eye', () => { mode = mode === 'voll' ? 'neben' : 'voll'; if (label === 'Datenblatt') seite = mode; open(); }, 'quiet');
  const open = () => { if (d.open) { d.dataset.wechsel = 1; d.close(); } d.className = 'blattschau ' + mode; document.body.classList.toggle('mitblatt', mode === 'neben'); wechsel.querySelector('span').textContent = mode === 'voll' ? 'Daneben' : 'Vollbild'; wechsel.hidden = !breit() || voll; mode === 'voll' ? d.showModal() : d.show(); };
  const end = () => { onEnd(); document.body.classList.remove('mitblatt'); removeEventListener('hashchange', onHash); schau = null; d.remove(); }, onHash = () => d.close();
  d.addEventListener('close', () => { if (d.dataset.wechsel) { delete d.dataset.wechsel; return; } end(); });
  d.append(h('div.blattkopf', {}, h('span', {}, name, zahl), tools, wechsel, ib('Schließen', 'x', () => d.close())), box);
  document.body.append(d); schau = { close: () => { delete d.dataset.wechsel; d.open ? d.close() : end(); } }; addEventListener('hashchange', onHash); open(); return { d, box, name, zahl };
}
/** Zeigt Datenblätter. Im Vollbild oder auf breiten Bildschirmen auch neben dem Auftrag. */
export function showSheets(list, i = 0, { voll } = {}) {
  if (!list.length) return toast('Für diesen Artikel gibt es kein Datenblatt.'); let cur = null, url = '', my = 0;
  const free = () => { cur?.stop?.(); if (url) URL.revokeObjectURL(url); url = ''; cur = null; }, next = n => { if (list.length < 2) return; i = (i + n + list.length) % list.length; draw(); };
  const plus = ib('Größer', '+', () => cur?.step?.(1)), minus = ib('Kleiner', '−', () => cur?.step?.(-1));
  const s = shell('Datenblatt', { voll, onEnd: () => { my++; free(); }, tools: [minus, plus, list.length > 1 ? ib('Voriges', 'left', () => next(-1)) : null, list.length > 1 ? ib('Nächstes', 'right', () => next(1)) : null, ib('Teilen', 'share', async () => { const f = list[i], data = await blob(f.id); if (data) await shareFile(data, safeName(f.name), f.mime); })] });
  async function draw() {
    const f = list[i], run = ++my; free(); s.name.textContent = title(f); s.zahl.textContent = list.length > 1 ? `${i + 1} von ${list.length}` : ''; s.box.replaceChildren(); const data = await blob(f.id); if (run !== my) return;
    if (!data) return s.box.replaceChildren(h('p.blattleer', {}, 'Der Inhalt dieses Datenblatts fehlt auf diesem Gerät. Gleiche die Geräte ab.'));
    const pdf = f.mime === 'application/pdf'; for (const b of [plus, minus]) b.hidden = pdf; if (pdf) cur = pdfPane(async () => data.slice(0)); else { url = URL.createObjectURL(new Blob([data], { type: f.mime })); cur = zoomBild(url, title(f), next); } s.box.replaceChildren(cur);
  }
  s.d.addEventListener('keydown', e => { if (e.key === 'ArrowRight') next(1); if (e.key === 'ArrowLeft') next(-1); }); draw();
}
/** Auswahl aus allen Datenblättern, z. B. während eines Auftrags. */
export function sheetPicker(t = 'Datenblatt zeigen') {
  const all = allSheets().map(f => ({ f, s: norm([title(f), ...prodsOf(f).flatMap(p => [p.sku, p.name])].join(' ')) + ' ' + prodsOf(f).map(p => digits(p.sku)).join(' ') }));
  return dialog(t, close => searchList('Name oder Artikelnummer', w => all.filter(x => w.every(y => x.s.includes(y))).map(x => x.f), f => h('button.line.blattzeile', { type: 'button', onclick: () => close(f) }, h('span', {}, h('b', {}, title(f)), h('small.muted', {}, skuText(f))), f.thumb ? h('img', { src: f.thumb, alt: '' }) : icon('file')), { focus: matchMedia('(pointer: fine)').matches }));
}
const skuText = f => { const l = prodsOf(f); return l.length ? l.slice(0, 6).map(p => p.sku).filter(Boolean).join(', ') + (l.length > 6 ? ` und ${l.length - 6} weitere` : '') : 'Keinem Artikel zugeordnet'; };
export const sheetBtn = pid => { const l = pid ? sheetsOf(pid) : []; return l.length ? btn(l.length > 1 ? `Datenblätter (${l.length})` : 'Datenblatt', 'eye', () => showSheets(sheetsOf(pid)), 'quiet') : null; };

/* ---------- Übersicht ---------- */
let q = '', offen = false;
export async function sheetsView() {
  const all = allSheets(), list = h('div.blattgitter'), lose = all.filter(f => !prodsOf(f).length), draw = () => { const w = norm(q).split(' ').filter(Boolean), r = all.filter(f => { if (offen && prodsOf(f).length) return false; const s = norm([title(f), ...prodsOf(f).flatMap(p => [p.sku, p.name])].join(' ')) + ' ' + prodsOf(f).map(p => digits(p.sku)).join(' '); return w.every(y => s.includes(y)); }); list.replaceChildren(...(r.length ? r.map((f, i) => h('div.blattkarte', {}, h('button', { type: 'button', 'aria-label': title(f) + ' ansehen', onclick: () => showSheets(r, i, { voll: true }) }, f.thumb ? h('img', { src: f.thumb, alt: '', loading: 'lazy' }) : icon('file'), h('b', {}, title(f)), h('small.muted', {}, skuText(f))), btn('Artikel', 'edit', () => assign(f), 'quiet'))) : [h('p.muted', {}, all.length ? 'Kein Datenblatt gefunden.' : 'Noch keine Datenblätter eingelesen.')])); }; draw();
  return h('div.stack', {}, top('Datenblätter', '/mehr', btn('Einlesen', 'file', importSheets, all.length ? '' : 'primary')), all.length ? h('p.muted', {}, `${plural(all.length, 'Datenblatt', 'Datenblätter')}. Tippe eines an, um es groß zu zeigen. Mit zwei Fingern oder Doppeltipp vergrößerst du.`) : null,
    lose.length ? h('div', {}, btn(offen ? 'Alle zeigen' : `${lose.length} ohne Artikel zeigen`, 'search', () => { offen = !offen; render(true); }, 'quiet')) : null, h('div.search', {}, icon('search'), h('input', { type: 'search', value: q, placeholder: 'Name oder Artikelnummer', 'aria-label': 'Datenblätter suchen', oninput: e => { q = e.target.value; draw(); } })), list);
}
/** Zuordnung von Hand ändern */
async function assign(f) {
  const ids = new Set(prodsOf(f).map(p => p.id)), chosen = h('div'), all = [...S.products.values()].map(p => ({ p, s: norm([p.sku, p.name].join(' ')) + ' ' + digits(p.sku) })).sort((a, b) => cmp(a.p.sku, b.p.sku));
  const draw = () => chosen.replaceChildren(...[...ids].map(id => S.products.get(id)).filter(Boolean).map(p => h('div.item', {}, h('span', {}, h('b', {}, p.name), h('small.muted', {}, p.sku)), h('button.iconbtn', { type: 'button', 'aria-label': p.name + ' entfernen', onclick: () => { ids.delete(p.id); draw(); } }, icon('x')))), ids.size ? '' : h('p.muted', {}, 'Noch kein Artikel zugeordnet.')); draw();
  const r = await dialog(title(f), h('div.stack', {}, h('div', {}, h('b', {}, 'Gilt für diese Artikel'), chosen), h('b', {}, 'Artikel dazunehmen'), searchList('Name oder Artikelnummer', w => w.length ? all.filter(x => w.every(y => x.s.includes(y)) && !ids.has(x.p.id)).map(x => x.p) : [], p => h('button.line', { type: 'button', onclick: e => { ids.add(p.id); e.currentTarget.remove(); draw(); } }, h('span', {}, h('b', {}, p.name), h('small.muted', {}, p.sku)), icon('plus')))), [['Datenblatt löschen', 'del', 'quiet danger'], ['Speichern', 'ok', 'primary']]);
  if (r === 'ok') { await put('files', { id: f.id, productId: '', productIds: [...ids] }); render(true); } if (r === 'del' && await confirm('Datenblatt löschen?', `${title(f)} wird bei allen Artikeln entfernt.`, 'Löschen', true)) { await purge([['files', f.id]]); render(true); }
}
/** Löst ein Datenblatt von einem Artikel. Gelöscht wird es nur, wenn kein anderer Artikel es nutzt. */
export async function detach(pid) { const del = [], up = []; for (const f of sheetsOf(pid)) { const rest = (f.productIds || []).filter(x => x !== pid); if (rest.length) up.push(['files', { id: f.id, productIds: rest }]); else del.push(['files', f.id]); } await putAll(up); await purge(del); }

/* ---------- Paket einlesen ---------- */
const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Programmteil fehlt: ' + src)); document.head.append(s); });
export async function importSheets() {
  const [f] = await pick('', false); if (!f) return; if (!S.products.size) return toast('Bitte zuerst unter "Produkte" die Preisliste einlesen.');
  let p = progress('Datenblätter werden gelesen'), z, j; try { await tick(); if (!self.JSZip) await script('jszip.min.js'); z = await JSZip.loadAsync(f).catch(() => null); const m = z?.file('blaetter.json'); j = m && JSON.parse(await m.async('string')); } finally { p.done(); }
  if (j?.format !== 'mti-datenblaetter') return toast('Das ist keine Datei mit Datenblättern für diese App.');
  const by = new Map(); for (const x of S.products.values()) { const k = digits(x.sku); if (k) by.set(k, [...(by.get(k) || []), x.id]); } const idsOf = b => [...new Set(b.skus.flatMap((s, n) => b.ids?.[n] && S.products.has(b.ids[n]) ? [b.ids[n]] : by.get(digits(s)) || []))], withP = j.sheets.filter(b => idsOf(b).length), art = new Set(j.sheets.flatMap(idsOf));
  if (j.nurBilder && !allSheets().some(x => x.src)) return toast('Bitte zuerst die Datenblätter einlesen, danach diese Bilder.');
  const have = new Map(allSheets().filter(x => x.src).map(x => [x.src, x])), neu = j.sheets.filter(b => have.get(b.id)?.hash !== b.hash).length;
  if (j.nurBilder ? !await confirm('Produktbilder einlesen?', `Kleine Bilder für die Artikelauswahl, passend zu ${plural(j.sheets.filter(b => have.get(b.id)?.hash === b.hash).length, 'vorhandenen Datenblatt', 'vorhandenen Datenblättern')}. Die Datenblätter selbst bleiben unverändert.`, 'Einlesen') : !await confirm('Datenblätter einlesen?', `${plural(j.sheets.length, 'Datenblatt', 'Datenblätter')}, davon ${neu} neu. ${withP.length} passen zu ${plural(art.size, 'Artikel', 'Artikeln')}${withP.length < j.sheets.length ? `, ${j.sheets.length - withP.length} haben keinen passenden Artikel in der Preisliste. Du findest sie trotzdem unter "Datenblätter"` : ''}. Eigene Dateien an Artikeln bleiben.`, 'Einlesen')) return;
  p = progress('Datenblätter werden gespeichert'); let n = 0; try {
    for (const b of j.sheets) {
      const old = have.get(b.id), ids = idsOf(b); if (old?.hash === b.hash) { if (b.pic || b.pics) { const pics = b.pics && Object.fromEntries(b.skus.flatMap((s, n) => b.pics[s] ? (b.ids?.[n] && S.products.has(b.ids[n]) ? [b.ids[n]] : by.get(digits(s)) || []).map(id => [id, b.pics[s]]) : [])); await put('files', { id: old.id, pic: b.pic || '', ...(pics ? { pics } : {}) }); } const all = [...new Set([...(old.productIds || []), ...ids])]; if (all.length !== (old.productIds || []).length) await put('files', { id: old.id, productIds: all }); }
      else { const e = z.file(b.file); if (!e) continue; const data = await e.async('arraybuffer'); let id = `blatt-${b.id}-${b.hash}`; for (let k = 2; S.purged.has(id); k++) id = `blatt-${b.id}-${b.hash}-${k}`; await putAll([['files', { id, kind: 'datenblatt', productId: '', productIds: [...new Set([...(old?.productIds || []), ...ids])], src: b.id, hash: b.hash, name: b.name + b.file.slice(b.file.lastIndexOf('.')), mime: b.mime, size: data.byteLength, thumb: b.thumb || '', pic: b.pic || '', date: today() }]], [{ id, data }]); if (old) await purge([['files', old.id]]); }
      p.set(++n / j.sheets.length); if (n % 5 === 0) await tick();
    }
  } finally { p.done(); }
  toast(j.nurBilder ? 'Die Produktbilder sind jetzt in der App' : `${plural(n, 'Datenblatt ist', 'Datenblätter sind')} jetzt in der App`); go('/datenblaetter');
}
