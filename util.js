export const $ = (s, r = document) => r.querySelector(s);
export const uid = () => crypto.randomUUID ? crypto.randomUUID() :
  [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Baut DOM-Elemente. Texte landen immer als Textknoten, nie als HTML. */
export function h(tag, props, ...kids) {
  const [t, ...cls] = tag.split('.');
  const el = document.createElement(t || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'style') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b);
    else if (['value', 'checked', 'disabled', 'selected', 'multiple', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
export function add(el, kids) {
  for (const k of [kids].flat(9)) if (k != null && k !== false && k !== '') el.append(k.nodeType ? k : String(k));
  return el;
}
const P = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10', people: 'M4 4h16v16H4zM4 9h16M8 13h8M8 16h5', report: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7',
  box: 'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9', more: 'M4 6h16M4 12h16M4 18h16', plus: 'M12 5v14M5 12h14', back: 'M15 5l-7 7 7 7',
  phone: 'M5 4h4l2 5-2.500 1.500a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A15 15 0 013 6a2 2 0 012-2', mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  nav: 'M12 21s7-6.500 7-12a7 7 0 00-14 0c0 5.500 7 12 7 12zM12 11.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  share: 'M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1', camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 17a3.500 3.500 0 100-7 3.500 3.500 0 000 7', file: 'M6 3h8l4 4v14H6zM14 3v5h4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', check: 'M5 12l5 5L19 7', bell: 'M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4', lock: 'M6 11h12v10H6zM8 11V8a4 4 0 018 0v3',
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', route: 'M6 21a2.500 2.500 0 100-5 2.500 2.500 0 000 5M18 8a2.500 2.500 0 100-5 2.500 2.500 0 000 5M8.500 18.500H15a3.500 3.500 0 000-7H9a3.500 3.500 0 010-6h6.500',
  umsatz: 'M4 20h16M7 17v-5M12 17V6M17 17v-8',
  x: 'M6 6l12 12M18 6L6 18', search: 'M10.500 17a6.500 6.500 0 100-13 6.500 6.500 0 000 13M20 20l-5-5', right: 'M9 5l7 7-7 7', left: 'M15 5l-7 7 7 7', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zM12 15a3 3 0 100-6 3 3 0 000 6'
};
export function icon(n) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', P[n] || P.file); s.append(p); return s;
}

/* Datum: überall ISO-Text in Ortszeit (JJJJ-MM-TT) */
const p2 = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const today = () => iso(new Date());
export const nowTime = () => { const d = new Date(); return p2(d.getHours()) + ':' + p2(d.getMinutes()); };
export const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
export const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
export const addMonths = (s, n) => { const d = toDate(s), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return iso(d); };
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
export const fmt = s => s ? s.split('-').reverse().join('.') : '';
const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
export const weekday = s => WD[toDate(s).getDay()];
export const fmtLong = s => toDate(s).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const monday = s => addDays(s, -((toDate(s).getDay() + 6) % 7));
export function kw(s) {
  const th = toDate(addDays(monday(s), 3)), j = toDate(monday(th.getFullYear() + '-01-04'));
  return Math.round((toDate(monday(s)) - j) / 6048e5) + 1;
}
export const stamp = () => { const d = new Date(); return `${iso(d)}_${p2(d.getHours())}${p2(d.getMinutes())}`; };

export const norm = s => String(s ?? '').toLowerCase().replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/đ/g, 'd').replace(/ı/g, 'i').replace(/æ/g, 'ae').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export const bytes = n => n > 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
export const safeName = s => String(s || '').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[^\w .\-]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'Ohne Namen';
export const cmp = new Intl.Collator('de', { numeric: true, sensitivity: 'base' }).compare;
export const debounce = (f, ms) => { let t; const g = (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; g.cancel = () => clearTimeout(t); return g; };
export const tick = () => new Promise(r => setTimeout(r));
export const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
