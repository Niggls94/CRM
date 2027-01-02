import { h, add, icon, $, uid, today, debounce, norm, cmp, bytes, safeName, tick } from './util.js';
import { S, putAll, purge, blob, KINDS, matches, info, visitsOf } from './db.js';

export function toast(msg, action, fn) {
  $('#toast')?.remove();
  const t = h('div', { id: 'toast', role: 'status' }, h('span', {}, msg), action && h('button', { type: 'button', onclick: () => { t.remove(); fn(); } }, action));
  document.body.append(t); setTimeout(() => t.remove(), action ? 8000 : 3500);
}
export const fail = e => { console.error(e); toast(e?.name === 'QuotaExceededError' ? 'Der Speicher auf diesem Gerät ist voll. Bitte Platz schaffen und erneut speichern.' : e?.message || 'Das hat nicht geklappt.'); };
/** Klick-Behandlung mit Fehlermeldung und Schutz vor Doppeltipp */
export const act = fn => async e => {
  const b = e?.currentTarget; if (b?.dataset?.busy) return; if (b?.dataset) b.dataset.busy = 1;
  try { await fn(e); } catch (x) { fail(x); } finally { if (b?.dataset) delete b.dataset.busy; }
};
export const btn = (label, ic, fn, cls = '') => h('button.btn', { type: 'button', class: cls, onclick: act(fn) }, ic && icon(ic), h('span', {}, label));
export function dialog(title, body, actions = [], cls = '') {
  return new Promise(res => {
    let val; const d = h('dialog', { class: cls, 'aria-label': title, onclose: () => { d.remove(); res(val); }, oncancel: () => { val = undefined; } });
    const close = v => { val = v; d.close(); };
    const b = typeof body === 'function' ? body(close) : body;
    add(d, [h('div.dhead', {}, h('h2', {}, title), h('button.iconbtn', { type: 'button', 'aria-label': 'Schließen', onclick: () => close() }, icon('x'))), h('div.dbody', {}, b),
      actions.length > 0 && h('div.dfoot', {}, actions.map(([l, v, c]) => h('button.btn', { type: 'button', class: c || '', onclick: () => close(v) }, l)))]);
    document.body.append(d); d.showModal();
  });
}
export const confirm = (title, text, yes = 'Ja', danger) => dialog(title, h('p', {}, text), [['Abbrechen', false], [yes, true, danger ? 'danger' : 'primary']]);
export function progress(title) {
  const bar = h('progress', { max: 1, value: 0 }), d = h('dialog', { oncancel: e => e.preventDefault(), 'aria-label': title }, h('div.dbody', {}, h('h2', {}, title), bar, h('p.muted', {}, 'Bitte die App geöffnet lassen.')));
  document.body.append(d); d.showModal(); return { set: v => { bar.value = v; }, done: () => { d.close(); d.remove(); } };
}

/* Formularbausteine */
let fid = 0;
export function field(label, input, hint) { const id = input.id || 'f' + ++fid; input.id = id; return h('div.field', {}, h('label', { for: id }, label), input, hint && h('small.muted', {}, hint)); }
export const input = (o, k, p = {}) => h(p.rows ? 'textarea' : 'input', { type: p.rows ? null : 'text', autocomplete: 'off', value: o[k] ?? '', oninput: e => { o[k] = e.target.value; p.change?.(); }, ...p, change: null });
export function select(opts, val, fn, label) { return h('select', { 'aria-label': label, onchange: e => fn(e.target.value) }, opts.map(([v, t]) => h('option', { value: v, selected: v === (val ?? '') }, t))); }
/** Große Auswahlknöpfe. Erneutes Tippen wählt ab, wenn optional. */
export function choice(label, opts, val, fn, { optional, cls = '' } = {}) {
  const g = h('div.choice', { role: 'group', 'aria-label': label, class: cls });
  const draw = v => g.replaceChildren(...opts.map(([k, t, color]) => h('button', { type: 'button', 'aria-pressed': String(k === v), style: color ? { '--c': color } : null, onclick: () => { const n = optional && k === v ? '' : k; draw(n); fn(n); } }, color && h('i.dot'), t)));
  draw(val); g.set = draw; return g;
}
export const toggle = (label, val, fn, sub) => h('label.toggle', {}, h('input', { type: 'checkbox', checked: !!val, onchange: e => fn(e.target.checked) }), h('span', {}, label, sub && h('small.muted', {}, sub)));
export const empty = (t, ...x) => h('div.empty', {}, h('p', {}, t), x);
export const terrTag = id => { const t = S.territories.get(id); return t ? h('span.tag', { style: { '--c': t.color } }, h('i.dot'), t.name) : null; };
export const territories = () => [...S.territories.values()].sort((a, b) => cmp(a.name, b.name));
export const COLORS = ['#2f6fb5', '#c2412d', '#3a7d44', '#b7791f', '#7a4fa3', '#0f7f86', '#b83b78', '#5d6b2f', '#8a5a3c', '#4b5563'];
export function progressive(box, items, draw, n = 60) { // Liste stückweise aufbauen, damit 1500 Kunden flüssig laufen
  let i = 0; const end = h('div.sentinel');
  const more = () => { end.before(...items.slice(i, i + n).map(draw)); i += n; if (i >= items.length) { ob.disconnect(); end.remove(); } };
  const ob = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) more(); }, { rootMargin: '900px' });
  box.replaceChildren(end); more(); if (i < items.length) ob.observe(end);
}

/* Dateien */
export const pick = (accept, multiple = true) => new Promise(res => {
  const i = h('input', { type: 'file', accept, multiple, hidden: true, onchange: () => { res([...i.files]); i.remove(); }, oncancel: () => { res([]); i.remove(); } });
  document.body.append(i); i.click();
});
async function shrink(file, max, q) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const f = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * f)); c.height = Math.max(1, Math.round(img.naturalHeight * f));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); c.width = c.height = 0; return b;
  } finally { URL.revokeObjectURL(url); }
}
const dataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
/** Legt Dateien ab. Fotos werden auf 2000 Pixel verkleinert. */
export async function storeFiles(list, base) {
  const out = [];
  for (const f of list) {
    if (f.size > 60e6) { toast(`${f.name} ist größer als 60 MB und wurde nicht übernommen.`); continue; }
    let b = f, thumb = '', name = f.name, mime = f.type || 'application/octet-stream';
    if (mime.startsWith('image/') && mime !== 'image/svg+xml') {
      try { b = await shrink(f, 2000, .82); thumb = await dataUrl(await shrink(b, 220, .7)); mime = 'image/jpeg'; name = base.kind === 'foto' ? `Foto ${today()} ${String(out.length + 1).padStart(2, '0')}.jpg` : name.replace(/\.[^.]+$/, '') + '.jpg'; }
      catch { b = f; if (base.kind === 'foto') { toast(`${f.name} ist kein lesbares Bild.`); continue; } }
    }
    const id = uid(), rec = { date: today(), ...base, id, name, mime, size: b.size, thumb };
    await putAll([['files', rec]], [{ id, data: await b.arrayBuffer() }]); out.push(S.files.get(id));
  }
  return out;
}
/** Öffnet "Teilen"; wo das nicht geht (z. B. Windows), wird die Datei gespeichert. Liefert false bei Abbruch. */
export async function shareFile(data, name, mime) {
  const f = data instanceof File ? data : new File([data], name, { type: mime });
  const touch = navigator.maxTouchPoints > 0 && !/Windows/.test(navigator.userAgent);
  if (touch && navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return true; } catch (e) { if (e.name === 'AbortError') return false; if (e.name !== 'NotAllowedError') console.warn(e); else return await dialog('Datei ist fertig', close => h('div', {}, h('p', {}, `${name} (${bytes(f.size)})`), btn('Teilen oder sichern', 'share', async () => { try { await navigator.share({ files: [f] }); close(true); } catch (x) { if (x.name !== 'AbortError') { save(f, name); close(true); } } }, 'primary wide'))) === true; }
  }
  save(f, name); return true;
}
export function save(f, name) { const u = URL.createObjectURL(f), a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); toast(`${name} gespeichert`); }
let pdfjs;
export async function pdfLib() { pdfjs ??= await import('./pdf.min.js'); pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js'; return pdfjs; }
export async function viewPdf(data, box) {
  await pdfLib();
  const d = await pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false }).promise;
  const w = Math.min(box.clientWidth || 800, 1100), r = Math.min(2, devicePixelRatio || 1);
  for (let i = 1; i <= Math.min(d.numPages, 40); i++) {
    if (!box.isConnected) break;
    const p = await d.getPage(i), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: w / v0.width * r }), c = h('canvas.pdfpage', { width: v.width, height: v.height, role: 'img', 'aria-label': `Seite ${i}` });
    box.append(c); await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
  }
}
/** PDF mit Zoom. Merkt sich die gewählte Größe, zeichnet bei jeder Stufe scharf nach. */
let paneZoom = 0;
export function pdfPane(get, full) {
  const roll = h('div.pdfroll', {}, h('p.muted', {}, 'Wird geöffnet')), lab = h('span.stufe', { role: 'status' }), STEP = [.5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4]; let task, doc, z = 0, run = 0, dead = false;
  const draw = async () => {
    const my = ++run, W = Math.max(200, roll.clientWidth - 20), fx = roll.scrollWidth ? (roll.scrollLeft + roll.clientWidth / 2) / roll.scrollWidth : 0, fy = roll.scrollHeight ? (roll.scrollTop + roll.clientHeight / 2) / roll.scrollHeight : 0, again = !!roll.querySelector('canvas'); lab.textContent = Math.round(z * 100) + ' %';
    const cs = []; for (let i = 1; i <= Math.min(doc.numPages, 30); i++) { const p = await doc.getPage(i), v0 = p.getViewport({ scale: 1 }), w = W * z, ht = w * v0.height / v0.width, r = Math.min(Math.max(1, devicePixelRatio || 1), 2, Math.sqrt(15e6 / (w * ht))), v = p.getViewport({ scale: w / v0.width * r }), c = h('canvas.pdfseite', { width: Math.floor(v.width), height: Math.floor(v.height), role: 'img', 'aria-label': `Seite ${i}`, style: { width: w + 'px', height: ht + 'px' } }); if (my !== run || dead) return; cs.push([p, v, c]); }
    roll.replaceChildren(...cs.map(x => x[2])); if (again) { roll.scrollLeft = fx * roll.scrollWidth - roll.clientWidth / 2; roll.scrollTop = fy * roll.scrollHeight - roll.clientHeight / 2; }
    for (const [p, v, c] of cs) { if (my !== run || dead) return; await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; }
  };
  const to = d => { if (!doc) return; z = d > 0 ? STEP.find(s => s > z + .01) || 4 : [...STEP].reverse().find(s => s < z - .01) || .5; paneZoom = z; return draw(); };
  const el = h('div.pdfpane', {}, h('div.pdfleiste', {}, h('button.iconbtn', { type: 'button', 'aria-label': 'Kleiner', onclick: act(() => to(-1)) }, '−'), lab, h('button.iconbtn', { type: 'button', 'aria-label': 'Größer', onclick: act(() => to(1)) }, '+'), full ? btn('Ganz groß', 'eye', full, 'quiet') : null), roll);
  setTimeout(async () => { try { await pdfLib(); const data = await get(); if (dead) return; task = pdfjs.getDocument({ data, isEvalSupported: false }); doc = await task.promise; if (dead) return; z = paneZoom || Math.max(1, Math.min(2.5, 640 / roll.clientWidth)); await draw(); } catch (e) { if (dead) return; console.warn(e.message); roll.replaceChildren(h('p', {}, 'Diese Datei lässt sich nicht anzeigen.')); } }, 60);
  el.stop = () => { dead = true; task?.destroy().catch(() => { }); }; return el;
}
export async function openFile(f, redraw = () => { }) {
  const data = await blob(f.id); if (!data) return toast('Der Inhalt dieser Datei fehlt auf diesem Gerät.');
  let url; const box = h('div.viewer');
  if (/^image\//.test(f.mime)) { url = URL.createObjectURL(new Blob([data], { type: f.mime })); box.append(h('img', { src: url, alt: f.name })); }
  else if (f.mime === 'application/pdf' || /\.pdf$/i.test(f.name)) setTimeout(() => viewPdf(data, box).catch(e => { console.warn(e); box.append(h('p', {}, 'Die Vorschau klappt auf diesem Gerät nicht. Über "Teilen" lässt sich die Datei öffnen.')); }), 50);
  else if (/^text\/plain/.test(f.mime)) box.append(h('div.pre.mailtext', {}, new TextDecoder().decode(data)));
  else box.append(h('p', {}, 'Für diese Dateiart gibt es keine Vorschau. Über "Teilen" lässt sie sich in einer anderen App öffnen.'));
  const r = await dialog(f.name, close => h('div', {}, box, h('div.row.end', {},
    btn('Löschen', 'trash', async () => { if (await confirm('Datei löschen?', f.name, 'Löschen', true)) { await purge([['files', f.id]]); close('x'); } }, 'quiet danger'),
    btn('Bearbeiten', 'edit', async () => { await editFile(f); close('x'); }, 'quiet'),
    btn('Teilen', 'share', () => shareFile(data, safeName(f.name), f.mime), 'primary'))), [], 'large');
  if (url) URL.revokeObjectURL(url); if (r) redraw();
}
export async function editFile(f) {
  const o = { ...f };
  const ok = await dialog('Angaben zur Datei', h('div.stack', {}, field('Name', input(o, 'name')), field('Datum', input(o, 'date', { type: 'date' })),
    !f.productId && h('div.field', {}, h('span.lab', {}, 'Art'), choice('Art', ['datei', 'mail', 'foto', 'angebot', 'auftrag'].map(k => [k, KINDS[k]]), o.kind, v => { o.kind = v; })),
    !f.productId && field('Angebots- oder Auftragsnummer', input(o, 'orderNo', { inputmode: 'numeric' }))), [['Abbrechen', false], ['Speichern', true, 'primary']]);
  if (ok) await putAll([['files', { ...o, name: o.name.trim() || f.name, date: o.date || f.date }]]);
}
export const fileTile = (f, redraw) => h('button.file', { type: 'button', onclick: act(() => openFile(f, redraw)) }, f.thumb ? h('img', { src: f.thumb, alt: '', loading: 'lazy' }) : icon('file'), h('span', {}, h('b', {}, f.name), h('small.muted', {}, KINDS[f.kind], f.orderNo ? ' ' + f.orderNo : '', ', ', bytes(f.size))));

/** Suchfeld mit Trefferliste */
export function searchList(ph, find, draw, { focus, value = '' } = {}) {
  const list = h('div.list'), run = () => progressive(list, find(norm(inp.value).split(' ').filter(Boolean)), draw, 40);
  const inp = h('input', { type: 'search', placeholder: ph, 'aria-label': ph, value, autocomplete: 'off', oninput: debounce(run, 120) });
  run(); if (focus) setTimeout(() => inp.focus(), 60);
  return h('div.stack', {}, h('div.search', {}, icon('search'), inp), list);
}
export const customerLine = (c, on) => h('button.line', { type: 'button', onclick: () => on(c), style: { '--c': S.territories.get(c.territoryId)?.color || 'transparent' } }, h('span', {}, h('b', {}, c.name), h('small.muted', {}, [c.zip, c.city].filter(Boolean).join(' ') || 'ohne Ort')), c.klass && h('span.klass', {}, c.klass));
export function customerPicker(on, opt) {
  const recent = () => { const seen = new Set(), out = []; for (const v of [...S.visits.values()].sort((a, b) => b.createdAt - a.createdAt)) if (!seen.has(v.customerId) && S.customers.has(v.customerId)) { seen.add(v.customerId); out.push(S.customers.get(v.customerId)); if (out.length > 7) break; } return out; };
  const all = () => [...S.customers.values()].sort((a, b) => cmp(a.name, b.name));
  return searchList('Firma, Ort, PLZ oder Ansprechpartner', w => w.length ? all().filter(c => matches(c, w)) : [...new Set([...recent(), ...all()])], c => customerLine(c, on), opt);
}
export { h, icon, tick, info, visitsOf };
