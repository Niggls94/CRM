/* Merkliste je Kunde: interessante Produkte und freie Notizen für den nächsten Besuch. Nur für den Verkäufer, nie im Bericht und nie in der Übergabe.
   Jeder Eintrag trägt seine eigene Änderungszeit t, damit zwei Geräte die Liste ohne Konflikt zusammenführen. */
import { h, uid, today, fmt, plural, debounce, icon } from './util.js';
import { S, put } from './db.js';
import { btn, act, dialog, input, field, toast } from './ui.js';
import { go } from './main.js';
import { sheetBtn } from './blatt.js';
import { productPicker } from './visit.js';
import { findDealer } from './katalog.js';

const all = c => (c?.merk || []).filter(x => !x.del), byAge = (a, b) => a.o - b.o || (a.id < b.id ? -1 : 1);
export const openMerk = c => all(c).filter(x => !x.done);
/** Kurzer Hinweis für Tour und Tagesübersicht, z. B. "3 Produkte zeigen, 1 Notiz". */
export const merkText = (c, vor) => { const l = openMerk(c).filter(x => !vor || x.at < vor), n = l.filter(x => !x.text).length, k = l.length - n; return [n && `${plural(n, 'Produkt', 'Produkte')} zeigen`, k && plural(k, 'Notiz', 'Notizen')].filter(Boolean).join(', '); };
/** vor: nur was vor diesem Tag gemerkt wurde, damit heute Aufgeschriebenes erst beim nächsten Besuch erscheint. */
export const merkHint = (c, vor) => { const t = merkText(c, vor); return t ? h('small.merkhinweis', {}, icon('eye'), t) : null; };
/** Für den Geräteabgleich: je Eintrag zählt die jüngste Fassung. Ergebnis ist unabhängig von der Reihenfolge. */
export function unionMerk(a, b) {
  const m = new Map(); for (const x of [...(a || []), ...(b || [])]) { const o = m.get(x.id); if (!o || x.t > o.t || (x.t === o.t && JSON.stringify(x) > JSON.stringify(o))) m.set(x.id, x); } return [...m.values()].sort(byAge);
}
const sameItem = (a, b) => !a.text && !b.text && (a.productId && b.productId ? a.productId === b.productId : a.sku && b.sku ? a.sku === b.sku : a.name === b.name);
/** Beim Zusammenlegen zweier Kunden: dasselbe offene Produkt steht danach nur einmal da, Bemerkungen bleiben beide. */
export function joinMerk(a, b) {
  const out = (a || []).map(x => ({ ...x })); for (const x of b || []) { const o = !x.del && !x.done && out.find(y => !y.del && !y.done && sameItem(x, y)); if (o) { if (x.note && !String(o.note || '').includes(x.note)) { o.note = [o.note, x.note].filter(Boolean).join(', '); o.t = Math.max(o.t, x.t) + 1; } } else if (!out.some(y => y.id === x.id)) out.push({ ...x }); } return out.sort(byAge);
}
async function change(cid, id, x) { const c = S.customers.get(cid); if (!c) return; const l = [...(c.merk || [])], i = l.findIndex(y => y.id === id); if (i < 0) return; l[i] = x.del ? { id, o: l[i].o, t: Math.max(Date.now(), l[i].t + 1), del: true } : { ...l[i], ...x, t: Math.max(Date.now(), l[i].t + 1) }; await put('customers', { id: cid, merk: l }); }
/** Merkt ein Produkt beim Kunden. false, wenn es schon offen auf der Liste steht. */
export async function addMerk(cid, p) { const x = { productId: p.id || '', sku: p.sku || '', name: p.name, note: '', ...(p.haendler ? { haendler: p.haendler } : {}) }; if (openMerk(S.customers.get(cid)).some(y => sameItem(y, x))) return false; await addTo(cid, x); return true; }
const addTo = (cid, x) => { const now = Date.now(); return put('customers', { id: cid, merk: [...(S.customers.get(cid).merk || []), { id: uid(), o: now, t: now, at: today(), ...x }] }); };
/** Steht ein gemerktes Produkt in einem neuen Beleg, gilt es als gezeigt. */
export function merkDone(cid, items, how) {
  const c = S.customers.get(cid), hit = openMerk(c).filter(x => items.some(i => sameItem(i, x))); if (!hit.length) return null; const ids = new Set(hit.map(x => x.id));
  return { id: cid, merk: c.merk.map(x => ids.has(x.id) ? { ...x, done: today(), how, t: Math.max(Date.now(), x.t + 1) } : x) };
}
/* Übergabe eines Produkts an das Auftragsformular */
let wartet = null;
export const giveItem = (cid, type, p) => { wartet = { cid, type, p }; };
export const takeItem = (cid, type) => { const w = wartet; wartet = null; return w && w.cid === cid && w.type === type ? w.p : null; };

/** Zwei zusammengehörige Bereiche: "Heute zeigen" mit dem, was vom letzten Mal stammt, und "Für den nächsten Besuch" zum Aufschreiben. Ohne date alles in einem. */
export function merkPanels(cid, { date = '', order } = {}) {
  const top = h('section.panel.stack.merkliste'), bottom = h('section.panel.stack.merkliste'), C = () => S.customers.get(cid), alt = x => date && x.at < date;
  const draw = () => { if (date) drawTop(); drawBottom(); }, upd = async (id, x) => { await change(cid, id, x); draw(); };
  const zeigen = async x => { await upd(x.id, { done: today(), how: '' }); toast(x.text ? 'Notiz erledigt' : 'Als gezeigt abgehakt', 'Zurücknehmen', () => upd(x.id, { done: '' })); };
  const beleg = (x, type) => async () => { wartet = { cid, type, p: { ...(S.products.get(x.productId) || (x.haendler && await findDealer(x.haendler, x.sku)) || {}), id: x.productId, sku: x.sku, name: x.name } }; await (order ? order(type) : go(`/beleg/neu/${type}/${cid}`)); };
  const bemerkung = async x => { const o = { v: x.text || x.note || '' }; if (await dialog(x.text ? 'Notiz ändern' : x.name, field(x.text ? 'Notiz' : 'Bemerkung', input(o, 'v', x.text ? { rows: 4 } : {})), [['Abbrechen', false], ['Speichern', true, 'primary']])) { const v = o.v.trim(); if (x.text && !v) return upd(x.id, { del: true }); await upd(x.id, x.text ? { text: v } : { note: v }); } };
  const weg = async x => { await upd(x.id, { del: true }); toast('Von der Liste entfernt', 'Zurücknehmen', () => upd(x.id, { ...x, del: false })); };
  const row = (x, neu) => h('div.merk', {}, h('div.row.between', { style: { 'flex-wrap': 'nowrap', 'align-items': 'flex-start' } }, h('span', {}, x.text ? h('span.pre', {}, x.text) : h('b', {}, x.name), x.sku && h('small.muted', {}, [x.sku, x.haendler].filter(Boolean).join(', ')), !neu && x.note && h('small', {}, x.note), !neu && h('small.muted', {}, 'gemerkt am ' + fmt(x.at))), h('span.merkknopf', {}, neu ? null : h('button.iconbtn', { type: 'button', 'aria-label': (x.text ? 'Notiz' : 'Bemerkung zu ' + x.name) + ' ändern', onclick: act(() => bemerkung(x)) }, icon('edit')), h('button.iconbtn.danger', { type: 'button', 'aria-label': (x.name || 'Notiz') + ' von der Liste entfernen', onclick: act(() => weg(x)) }, icon('x')))),
    neu && !x.text ? h('input', { type: 'text', value: x.note || '', placeholder: 'Bemerkung, zum Beispiel: in Weiß', 'aria-label': 'Bemerkung zu ' + x.name, autocomplete: 'off', oninput: debounce(e => change(cid, x.id, { note: e.target.value.trim() }), 250) }) : null,
    h('div.row', {}, neu && date ? null : btn(x.text ? 'Erledigt' : 'Gezeigt', 'check', () => zeigen(x)), !x.text && sheetBtn(x.productId), !x.text && !(neu && date) && [btn('In Auftrag', 'plus', beleg(x, 'auftrag'), 'quiet'), btn('In Angebot', 'plus', beleg(x, 'angebot'), 'quiet')]));
  const dazu = async () => { const p = await productPicker(); if (!p) return; if (!await addMerk(cid, p)) return toast('Dieses Produkt steht schon auf der Liste.'); draw(); };
  function drawTop() { const l = openMerk(C()).filter(alt); top.hidden = !l.length; top.replaceChildren(h('h2', {}, 'Heute zeigen'), h('small.muted', {}, 'Beim letzten Besuch gemerkt. Was du nicht abhakst, bleibt stehen.'), ...l.map(x => row(x))); }
  function drawBottom() {
    const c = C(), l = openMerk(c).filter(x => !alt(x)), fertig = all(c).filter(x => x.done).sort((a, b) => a.done < b.done ? 1 : -1), notiz = date && l.find(x => x.text), kids = [h('h2', {}, 'Für den nächsten Besuch'), h('small.muted', {}, 'Nur für dich, steht nie im Bericht.'), ...l.filter(x => x !== notiz).map(x => row(x, !!date)), h('div', {}, btn('Interessantes Produkt merken', 'plus', dazu))];
    if (date) { // Eine Notiz je Besuch, entsteht beim ersten Buchstaben
      let id = notiz?.id, lauf = Promise.resolve(); const sichern = debounce(e => { const v = e.target.value.trim(); lauf = lauf.then(async () => { if (!v) { if (id) await change(cid, id, { del: true }); id = null; } else if (id) await change(cid, id, { text: v }); else { await addTo(cid, { text: v }); id = S.customers.get(cid).merk.at(-1).id; } }).catch(e => console.warn(e)); }, 250);
      kids.push(field('Notiz für den nächsten Besuch', h('textarea', { rows: 3, placeholder: 'Zum Beispiel: Muster mitbringen', oninput: sichern }, notiz?.text || '')));
    } else kids.push(h('div', {}, btn('Notiz schreiben', 'edit', async () => { const o = { v: '' }; if (await dialog('Notiz für den nächsten Besuch', field('Notiz', input(o, 'v', { rows: 4 })), [['Abbrechen', false], ['Speichern', true, 'primary']]) && o.v.trim()) { await addTo(cid, { text: o.v.trim() }); draw(); } }, 'quiet')));
    if (fertig.length && !date) kids.push(h('details', {}, h('summary', {}, `Schon gezeigt oder erledigt (${fertig.length})`), fertig.map(x => h('div.item', {}, h('span', {}, x.text ? h('span.pre', {}, x.text) : h('b', {}, x.name), h('small.muted', {}, [`${x.text ? 'erledigt' : 'gezeigt'} am ${fmt(x.done)}`, x.how && 'mit ' + x.how, x.note].filter(Boolean).join(', '))), btn('Wieder merken', 'back', () => upd(x.id, { done: '', how: '' }), 'quiet')))));
    bottom.replaceChildren(...kids);
  }
  draw(); return { top, bottom };
}
