/* Reiseplaner: legt eine Route vom Start zum Ziel, sammelt unterwegs die lohnendsten Kunden ein und teilt sie auf die Tage auf.
   Wo ein Tag endet, ergibt sich aus der Route. Nur ausdrücklich gesetzte Orte sind fest. */
import { km, minutes } from './geo.js';
const fahrt = (a, b) => { if (!a || !b) return 0; const d = km(a, b); return d < .05 ? 2 : minutes(d); };
const PUFFER = 3;

/** days: [{ avail (Minuten), n, end (Ort oder null) }], start/goal: Orte oder null
    fix: Pflichtstopps { geo, dur, day (Nummer oder -1), time? }, cand: { geo, dur, v }. Liefert je Tag eine Liste der Stopps. */
export function reise({ days, start, goal, fix = [], cand = [] }) {
  const N = days.length, out = days.map(() => []), lose = [];
  // Feste Punkte in Tagesreihenfolge. "cut" ist ein gewünschter Übernachtungsort und schließt den Tag ab.
  let chain = [];
  for (let k = 0; k < N; k++) {
    const f = fix.filter(x => x.day === k); f.filter(x => !x.geo).forEach(x => out[k].push(x)); const g = f.filter(x => x.geo), timed = g.filter(x => x.time != null).sort((a, b) => a.time - b.time), free = g.filter(x => x.time == null);
    let l = timed.map(x => node(x, k)); for (const x of free) l = stelle(l, node(x, k), chain.at(-1)?.geo || start, days[k].end || null); chain.push(...l); if (days[k].end) chain.push({ geo: days[k].end, dur: 0, day: k, cut: true });
  }
  function node(x, day = -1, v = 1e6) { return { x, geo: x.geo, dur: x.dur, day, v, must: v === 1e6 }; }
  function stelle(l, n, a, b) { let bi = 0, bc = Infinity; for (let i = 0; i <= l.length; i++) { const p = l[i - 1]?.geo || a, q = l[i]?.geo || b, c = fahrt(p, n.geo) + fahrt(n.geo, q) - fahrt(p, q); if (c < bc) { bc = c; bi = i; } } return [...l.slice(0, bi), n, ...l.slice(bi)]; }
  const at = i => i < 0 ? start : i >= chain.length ? goal : chain[i].geo;
  /** Abschnitte zwischen festen Übernachtungsorten mit ihrem Zeitvorrat */
  const abschnitte = () => {
    const s = []; let a = 0, d0 = 0; const zu = (b, d1) => { const D = days.slice(d0, d1 + 1); let t = 0, n = 0; for (let i = a; i <= b; i++) if (i < chain.length || goal) t += fahrt(at(i - 1), at(i)) + (chain[i]?.x ? chain[i].dur + PUFFER : 0); for (let i = a; i < b; i++) if (chain[i]?.x) n++; s.push({ a, b, t, n, cap: D.reduce((x, y) => x + y.avail, 0) * .97, max: D.reduce((x, y) => x + y.n, 0) }); };
    chain.forEach((c, i) => { if (c.cut) { zu(i, c.day); a = i + 1; d0 = c.day + 1; } }); if (d0 < N) zu(chain.length, N - 1); return s;
  };
  // Pflichtstopps ohne Tag dorthin, wo sie am wenigsten Weg kosten
  const einfuegen = (n, S, grenze) => { let b = null; for (const s of S) { if (grenze && s.n >= s.max) continue; for (let i = s.a; i <= s.b; i++) { const p = at(i - 1), q = at(i), c = fahrt(p, n.geo) + (q ? fahrt(n.geo, q) - fahrt(p, q) : 0); const g = c + s.t / Math.max(1, s.cap) * 12; if ((!b || g < b.g) && (!grenze || s.t + c + n.dur + PUFFER <= s.cap)) b = { c, g, i, s }; } } return b; };
  for (const x of fix.filter(x => x.day < 0)) { if (!x.geo) { lose.push(x); continue; } const n = node(x), b = einfuegen(n, abschnitte()); chain.splice(b ? b.i : chain.length, 0, n); }
  // Kunden auswählen: Wert im Verhältnis zur zusätzlichen Zeit, Nachbarn zählen mit
  const pool = cand.map(x => ({ x, near: [], n: node(x, -1, x.v) })); for (const a of pool) for (const b of pool) if (a !== b && Math.abs(a.x.geo.lat - b.x.geo.lat) < .14 && Math.abs(a.x.geo.lon - b.x.geo.lon) < .22 && km(a.x.geo, b.x.geo) < 16) a.near.push(b);
  let grenzeUmweg = 25; const rest = new Set(pool), avg = days.reduce((a, d) => a + d.n, 0) / Math.max(1, N), waehle = quote => {
    for (let guard = 0; guard < 120; guard++) {
      const S = abschnitte(); let win = null;
      for (const p of rest) {
        if (quote && chain.reduce((a, c) => a + (c.x && km(c.geo, p.x.geo) < 32 ? 1 : 0), 0) >= quote) continue; const b = einfuegen(p.n, S, true); if (!b) continue;
        let w = p.x.v, k = 1; for (const q of p.near) if (rest.has(q) && k < 6) { w += q.x.v; k++; } if (b.c / k > grenzeUmweg) continue; const r = Math.max(w / (b.c + k * (p.x.dur + 8)), p.x.v / (b.c + p.x.dur)); if (!win || r > win.r) win = { r, b, p };
      }
      if (!win) return; chain.splice(win.b.i, 0, win.p.n); rest.delete(win.p); if (guard % 6 === 5) glaetten();
    }
  };
  /** Reihenfolge verbessern: einzelne Stopps versetzen und Teilstrecken umdrehen. Feste Punkte behalten ihre Ordnung. */
  function glaetten() {
    for (let r = 0; r < 5; r++) {
      let better = false;
      for (let i = 0; i < chain.length; i++) { const n = chain[i]; if (n.day >= 0) continue; const vor = fahrt(at(i - 1), n.geo) + (at(i + 1) ? fahrt(n.geo, at(i + 1)) - fahrt(at(i - 1), at(i + 1)) : 0); chain.splice(i, 1); const s = abschnitte().find(s => i >= s.a && i <= s.b), b = s && einfuegen(n, [s]); if (b && b.c < vor - .5) { chain.splice(b.i, 0, n); better = true; } else chain.splice(i, 0, n); }
      for (let i = 0; i < chain.length - 1; i++) { if (chain[i].day >= 0) continue; for (let j = i + 1; j < chain.length && chain[j].day < 0; j++) { const p = at(i - 1), q = at(j + 1), d = fahrt(p, chain[j].geo) - fahrt(p, chain[i].geo) + (q ? fahrt(chain[i].geo, q) - fahrt(chain[j].geo, q) : 0); if (d < -.5) { chain.splice(i, j - i + 1, ...chain.slice(i, j + 1).reverse()); better = true; } } }
      if (!better) return;
    }
  }
  // Erst breit übers Gebiet verteilen, dann freie Zeit füllen. So bleibt nicht die ganze Woche an einer Stadt hängen.
  glaetten(); waehle(Math.max(3, Math.ceil(avg * 1.25))); glaetten(); waehle(Math.ceil(avg * 2)); waehle(0); glaetten();
  // Abstecher, die sich für die paar Kunden nicht lohnen, wieder streichen und die Zeit anders nutzen
  for (let r = 0; r < 6; r++) {
    let w = null; for (let i = 0; i < chain.length; i++) for (let j = i; j < Math.min(chain.length, i + 6) && chain[j].day < 0; j++) { if (chain.slice(i, j + 1).some(c => c.must)) break; const p = at(i - 1), z = at(j + 1); let t = fahrt(p, chain[i].geo); for (let k = i; k < j; k++) t += fahrt(chain[k].geo, chain[k + 1].geo); if (z) t += fahrt(chain[j].geo, z) - fahrt(p, z); const e = t / (j - i + 1); if (e > 30 && (!w || e > w.e)) w = { e, i, n: j - i + 1 }; }
    if (!w) break; chain.splice(w.i, w.n); glaetten(); waehle(0);
  } glaetten();
  // Dünn besiedelte Gebiete: lieber weiter fahren als einen leeren Tag planen
  if (chain.filter(c => c.x).length < days.reduce((a, d) => a + d.n, 0) * .5) { grenzeUmweg = Infinity; waehle(0); glaetten(); }
  // Volle und leere Reiseabschnitte ausgleichen, solange der Weg dadurch kaum länger wird
  for (let r = 0; r < 60; r++) {
    const S = abschnitte(); if (S.length < 2) break; const last = s => Math.max(s.t / s.cap, s.n / s.max); let w = null;
    for (const A of S) for (let i = A.a; i < Math.min(A.b, chain.length); i++) {
      const n = chain[i]; if (n.day >= 0 || !n.x) continue; const p = at(i - 1), z = at(i + 1), spart = fahrt(p, n.geo) + (z ? fahrt(n.geo, z) - fahrt(p, z) : 0), dt = n.dur + PUFFER;
      for (const B of S) { if (B === A || last(B) >= last(A) || B.n >= B.max) continue; const b = einfuegen(n, [B], true); if (!b) continue; const vor = last(A) ** 2 * A.cap + last(B) ** 2 * B.cap, nach = Math.max((A.t - spart - dt) / A.cap, (A.n - 1) / A.max) ** 2 * A.cap + Math.max((B.t + b.c + dt) / B.cap, (B.n + 1) / B.max) ** 2 * B.cap, g = (vor - nach) * .6 - (b.c - spart); if (g > 2 && (!w || g > w.g)) w = { g, i, j: b.i }; }
    }
    if (!w) break; const [n] = chain.splice(w.i, 1); chain.splice(w.j > w.i ? w.j - 1 : w.j, 0, n);
  }
  glaetten();
  /* Auf die Tage aufteilen (kürzester Weg durch alle möglichen Schnitte) */
  const M = chain.length, INF = 1e12, f = Array.from({ length: N + 1 }, () => new Float64Array(M + 1).fill(INF)), von = Array.from({ length: N + 1 }, () => new Int16Array(M + 1)); f[0][0] = 0;
  for (let k = 0; k < N; k++) for (let i = 0; i <= M; i++) {
    if (f[k][i] >= INF) continue; let t = 0, n = 0, bad = 0, cut = false;
    for (let j = i; j <= M; j++) {
      if (j > i) { const c = chain[j - 1]; if (cut) break; t += fahrt(at(j - 2), c.geo) + (c.x ? c.dur + PUFFER : 0); if (c.x) n++; if (c.day >= 0 && c.day !== k) bad++; if (c.cut) cut = true; }
      if (days[k].end && !cut) continue; if (k === N - 1 && j < M) continue; const T = t + (k === N - 1 && goal ? fahrt(at(j - 1), goal) : 0), last = chain[j - 1], next = chain[j];
      const weg = !cut && next && last?.x ? -Math.min(40, fahrt(last.geo, next.geo)) * .35 : 0; // lieber dort schlafen, wo danach ohnehin eine längere Fahrt kommt
      const c = f[k][i] + bad * 1e8 + Math.max(0, T - days[k].avail) * 8 + Math.max(0, n - days[k].n) * 150 + (T / days[k].avail) ** 2 * 70 + (n / Math.max(1, days[k].n)) ** 2 * 40 + weg; if (c < f[k + 1][j]) { f[k + 1][j] = c; von[k + 1][j] = i; }
    }
  }
  for (let k = N, j = M; k > 0; k--) { const i = von[k][j]; out[k - 1].push(...chain.slice(i, j).filter(c => c.x).map(c => c.x)); j = i; }
  for (const x of lose) out.reduce((a, b) => b.length < a.length ? b : a).push(x);
  return out;
}
