/* Kleine Kartenansicht für OpenStreetMap-Kacheln: verschieben, zoomen (Finger, Mausrad, Knöpfe), Pins, Gruppen, Tourlinie.
   Der Kachelserver erfährt nur, welcher Kartenausschnitt angesehen wird. Pins werden ausschließlich hier gezeichnet. */
import { h } from './util.js';
const TILE = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, T = 256, MIN = 4, MAX = 18;
const X = lon => lon / 360 + .5, Y = lat => { const s = Math.sin(lat * Math.PI / 180); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createMap({ view, onTap, onView } = {}) {
  let cx = X(view?.lon ?? 10.2), cy = Y(view?.lat ?? 51.1), z = view?.z ?? 6, W = 0, H = 0, raf = 0, wantFit = null, anim = 0, zooming = false;
  let items = [], route = [], me = null, clusters = new Map(); const els = new Map(), levels = new Map();
  const tiles = h('div.kacheln', { 'aria-hidden': 'true' }), pins = h('div.pins'), ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), line = document.createElementNS(ns, 'polyline'); svg.append(line); svg.setAttribute('class', 'route'); svg.setAttribute('aria-hidden', 'true');
  const note = h('div.kartenhinweis', { hidden: true, role: 'status' }, 'Das Kartenbild braucht Internet. Deine Pins sind trotzdem da.');
  const zoomBtn = (t, l, d) => h('button', { type: 'button', 'aria-label': l, onclick: () => zoomTo(Math.round(z) + d) }, t);
  const el = h('div.karte', { role: 'region', 'aria-label': 'Karte' }, tiles, svg, pins, note, h('div.zoom', {}, zoomBtn('+', 'Näher heran', 1), zoomBtn('−', 'Weiter weg', -1)),
    h('div.quelle', {}, '© ', h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, 'OpenStreetMap'), '-Mitwirkende, Adressen: ', h('a', { href: 'https://www.geoapify.com/', target: '_blank', rel: 'noopener' }, 'Powered by Geoapify')));
  const size = () => T * 2 ** z, sx = x => (x - cx) * size() + W / 2, sy = y => (y - cy) * size() + H / 2;
  const redraw = () => { raf ||= requestAnimationFrame(() => { raf = 0; draw(); }); };

  function loadTiles() {
    const zi = clamp(Math.round(z), MIN, MAX), n = 2 ** zi, s = 2 ** (z - zi) * T, fx = cx * n, fy = cy * n;
    let L = levels.get(zi);
    if (L && (Math.abs(fx - L.ox) > 5000 || Math.abs(fy - L.oy) > 5000)) { L.el.remove(); levels.delete(zi); L = null; }
    if (!L) { L = { ox: Math.floor(fx), oy: Math.floor(fy), el: h('div.ebene'), t: new Map(), open: 0 }; levels.set(zi, L); tiles.append(L.el); }
    const x0 = Math.floor(fx - W / 2 / s), x1 = Math.floor(fx + W / 2 / s), y0 = Math.floor(fy - H / 2 / s), y1 = Math.floor(fy + H / 2 / s), need = new Set();
    for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(n - 1, x1); x++) {
      const k = x + '/' + y; need.add(k); if (L.t.has(k)) continue;
      const img = new Image(T, T); img.alt = ''; img.draggable = false; img.decoding = 'async'; img.referrerPolicy = 'strict-origin-when-cross-origin';
      img.style.left = (x - L.ox) * T + 'px'; img.style.top = (y - L.oy) * T + 'px'; L.open++; L.t.set(k, img);
      const done = ok => { L.open--; if (ok) { img.className = 'da'; note.hidden = true; } else { img.remove(); L.t.delete(k); note.hidden = false; } tidy(zi); };
      img.onload = () => done(true); img.onerror = () => done(false); img.src = TILE(zi, x, y); L.el.append(img);
    }
    for (const [k, img] of L.t) if (!need.has(k) && L.t.size > 80) { if (!img.className) { img.onload = img.onerror = null; L.open--; img.src = ''; } img.remove(); L.t.delete(k); }
    tidy(zi);
  }
  function tidy(cur) { const L = levels.get(cur); if (!L || cur !== clamp(Math.round(z), MIN, MAX)) return; if (L.open <= 0 || levels.size > 3) for (const [k, l] of levels) if (k !== cur) { for (const i of l.t.values()) { i.onload = i.onerror = null; } l.el.remove(); levels.delete(k); } }

  /** Gruppiert Pins, die auf dem Bildschirm näher als etwa 46 Pixel beieinander liegen. */
  function group(zi) {
    let g = clusters.get(zi); if (g) return g; const s = T * 2 ** zi, D = 46, grid = new Map(), out = [];
    for (const it of items) {
      if (it.solo) { out.push({ x: it.x, y: it.y, list: [it], id: it.id }); continue; }
      const px = it.x * s, py = it.y * s, gx = Math.floor(px / D), gy = Math.floor(py / D); let best = null, bd = D * D;
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const c of grid.get((gx + a) + ',' + (gy + b)) || []) { const d = (c.px - px) ** 2 + (c.py - py) ** 2; if (d < bd) { bd = d; best = c; } }
      if (best) best.list.push(it); else { const c = { px, py, x: it.x, y: it.y, list: [it] }, k = gx + ',' + gy; grid.has(k) ? grid.get(k).push(c) : grid.set(k, [c]); out.push(c); }
    }
    for (const c of out) { if (c.list.length > 1) { c.x = c.list.reduce((a, i) => a + i.x, 0) / c.list.length; c.y = c.list.reduce((a, i) => a + i.y, 0) / c.list.length; } c.id = c.list.length > 1 ? `g${zi}:${c.list[0].id}:${c.list.length}` : c.list[0].id; }
    clusters.set(zi, out); return out;
  }
  function draw() {
    if (!W || !H) return;
    for (const [zi, L] of levels) L.el.style.transform = `translate(${sx(L.ox / 2 ** zi)}px,${sy(L.oy / 2 ** zi)}px) scale(${2 ** (z - zi)})`;
    if (!zooming) { loadTiles(); const zi = clamp(Math.round(z), MIN, MAX), L = levels.get(zi); L.el.style.transform = `translate(${sx(L.ox / 2 ** zi)}px,${sy(L.oy / 2 ** zi)}px) scale(${2 ** (z - zi)})`; }
    const seen = new Set();
    for (const c of group(clamp(Math.round(z), MIN, MAX))) {
      const px = sx(c.x), py = sy(c.y); if (px < -40 || py < -10 || px > W + 40 || py > H + 60) continue; seen.add(c.id);
      let e = els.get(c.id); if (!e) { e = c.list.length > 1 ? cluster(c) : pin(c.list[0]); els.set(c.id, e); pins.append(e); }
      e.style.transform = `translate(${px.toFixed(1)}px,${py.toFixed(1)}px)`;
    }
    for (const [k, e] of els) if (!seen.has(k)) { e.remove(); els.delete(k); }
    meEl.hidden = !me; if (me) meEl.style.transform = `translate(${sx(X(me.lon))}px,${sy(Y(me.lat))}px)`;
    line.setAttribute('points', route.map(p => `${sx(X(p.lon)).toFixed(1)},${sy(Y(p.lat)).toFixed(1)}`).join(' '));
  }
  const meEl = h('div.ich', { hidden: true, title: 'Dein Standort' }); pins.append(meEl);
  const pin = i => h('button.pin', { type: 'button', class: i.cls || '', 'aria-label': i.label, title: i.label, onclick: e => { e.stopPropagation(); i.on?.(i); } }, h('i', {}, i.text ?? ''));
  function cluster(c) {
    const bad = c.list.filter(i => i.warn).length;
    return h('button.gruppe', { type: 'button', style: { '--p': Math.round(bad / c.list.length * 100) + '%' }, 'aria-label': `${c.list.length} Kunden, davon ${bad} überfällig`, onclick: e => { e.stopPropagation(); const w = Math.max(...c.list.map(i => i.x)) - Math.min(...c.list.map(i => i.x)), hh = Math.max(...c.list.map(i => i.y)) - Math.min(...c.list.map(i => i.y)); if (z >= MAX - .5 || Math.max(w, hh) < 2e-8) api.onGroup?.(c.list); else fit(c.list, MAX); } }, h('span', {}, c.list.length));
  }

  /* Bewegung */
  const moved = () => { onView?.({ lat: lat(cy), lon: (cx - .5) * 360, z }); };
  const lat = y => (2 * Math.atan(Math.exp((.5 - y) * 2 * Math.PI)) - Math.PI / 2) * 180 / Math.PI;
  function zoomAt(px, py, nz) { nz = clamp(nz, MIN, MAX); const a = 1 / size(); z = nz; const b = 1 / size(); cx += (px - W / 2) * (a - b); cy += (py - H / 2) * (a - b); cy = clamp(cy, 0, 1); redraw(); }
  function glide(tx, ty, tz, ms = 220) {
    cancelAnimationFrame(anim); if (!W || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { cx = tx; cy = ty; z = tz; zooming = false; redraw(); return moved(); }
    const x0 = cx, y0 = cy, z0 = z, s = performance.now(); zooming = Math.round(tz) !== Math.round(z) || tz !== z;
    const f = n => { const t = clamp((n - s) / ms, 0, 1), e = 1 - (1 - t) ** 3; z = z0 + (tz - z0) * e; const k = tz === z0 ? e : (2 ** -z0 - 2 ** -z) / (2 ** -z0 - 2 ** -tz); cx = x0 + (tx - x0) * k; cy = y0 + (ty - y0) * k; if (t < 1) anim = requestAnimationFrame(f); else { cx = tx; cy = ty; z = tz; zooming = false; moved(); } draw(); }; anim = requestAnimationFrame(f);
  }
  function zoomTo(nz, px = W / 2, py = H / 2) { nz = clamp(nz, MIN, MAX); const a = 1 / size(), b = 1 / (T * 2 ** nz); glide(cx + (px - W / 2) * (a - b), cy + (py - H / 2) * (a - b), nz); }
  function fit(pts, max = 14) {
    const p = pts.map(i => i.x != null ? i : { x: X(i.lon), y: Y(i.lat) }); if (!p.length) return; if (!W) { wantFit = [pts, max]; return; }
    const a = Math.min(...p.map(i => i.x)), b = Math.max(...p.map(i => i.x)), c = Math.min(...p.map(i => i.y)), d = Math.max(...p.map(i => i.y));
    const nz = clamp(Math.floor(Math.min(Math.log2(Math.max(40, W - 90) / T / Math.max(b - a, 1e-9)), Math.log2(Math.max(40, H - 110) / T / Math.max(d - c, 1e-9)))), MIN, max); glide((a + b) / 2, (c + d) / 2, nz);
  }
  const pts = new Map(); let start = null, dragged = false, vel = null, lastTap = null, pinch = null;
  const at = e => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  el.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('.zoom,.quelle')) return; cancelAnimationFrame(anim); zooming = false; const p = at(e); pts.set(e.pointerId, p);
    if (pts.size === 1) { start = p; dragged = false; vel = null; } if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; dragged = true; for (const id of pts.keys()) try { el.setPointerCapture(id); } catch { } }
  });
  el.addEventListener('pointermove', e => {
    const o = pts.get(e.pointerId); if (!o) return; const p = at(e);
    if (pts.size === 1) {
      if (!dragged) { if (Math.hypot(p.x - start.x, p.y - start.y) < 7) return; dragged = true; try { el.setPointerCapture(e.pointerId); } catch { } }
      cx -= (p.x - o.x) / size(); cy = clamp(cy - (p.y - o.y) / size(), 0, 1); const n = performance.now(); vel = { x: (p.x - o.x) / Math.max(1, n - (vel?.t || n - 16)), y: (p.y - o.y) / Math.max(1, n - (vel?.t || n - 16)), t: n }; pts.set(e.pointerId, p); redraw();
    } else if (pinch) {
      pts.set(e.pointerId, p); const [a, b] = [...pts.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; zooming = true;
      cx -= (mx - pinch.mx) / size(); cy = clamp(cy - (my - pinch.my) / size(), 0, 1); pinch.mx = mx; pinch.my = my; zoomAt(mx, my, pinch.z + Math.log2((Math.hypot(a.x - b.x, a.y - b.y) || 1) / pinch.d));
    }
  });
  const up = e => {
    if (!pts.delete(e.pointerId)) return; const p = at(e);
    if (pinch) { if (pts.size < 2) { const { mx, my } = pinch; pinch = null; zoomTo(Math.round(z), mx, my); } return; }
    if (dragged) { if (vel && performance.now() - vel.t < 60 && Math.hypot(vel.x, vel.y) > .25) glide(cx - vel.x * 160 / size(), clamp(cy - vel.y * 160 / size(), 0, 1), z, 380); else moved(); return; }
    if (e.type === 'pointercancel' || e.target.closest('button,a')) return;
    const n = performance.now(); if (lastTap && n - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) { lastTap = null; return zoomTo(Math.round(z) + 1, p.x, p.y); }
    lastTap = { ...p, t: n }; onTap?.({ lat: lat(cy + (p.y - H / 2) / size()), lon: (cx + (p.x - W / 2) / size() - .5) * 360 });
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('click', e => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);
  let wt; el.addEventListener('wheel', e => { e.preventDefault(); cancelAnimationFrame(anim); const p = at(e); zooming = true; zoomAt(p.x, p.y, z - clamp(e.deltaY * (e.deltaMode ? 30 : 1) * (e.ctrlKey ? .01 : .0035), -1, 1)); clearTimeout(wt); wt = setTimeout(() => zoomTo(Math.round(z), p.x, p.y), 160); }, { passive: false });
  new ResizeObserver(() => { const w = el.clientWidth, hh = el.clientHeight; if (w === W && hh === H) return; W = w; H = hh; svg.setAttribute('width', W); svg.setAttribute('height', H); if (wantFit && W) { const f = wantFit; wantFit = null; fit(...f); } redraw(); }).observe(el);
  const api = {
    el, fit, redraw, get zoom() { return z; },
    set(list) { items = list.map(i => ({ ...i, x: X(i.lon), y: Y(i.lat) })); clusters = new Map(); for (const e of els.values()) e.remove(); els.clear(); redraw(); },
    route(p) { route = p; redraw(); }, me(p) { me = p; redraw(); }, center(p, nz = z) { if (!W) { cx = X(p.lon); cy = Y(p.lat); z = nz; } else glide(X(p.lon), Y(p.lat), nz, 350); }
  };
  return api;
}
