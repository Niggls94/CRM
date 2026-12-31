/* Versteht einen frei geschriebenen Reiseplan. Arbeitet mit festen Regeln nur auf dem Gerät, der Text verlässt es nicht. */
import { norm, today, monday, addDays, daysBetween, kw, toDate } from './util.js';
import { nameKey } from './db.js';
import { km } from './geo.js';

/* Größere Städte mit ungefährer Lage, damit bekannte Orte ohne Internet gefunden werden. */
const STAEDTE = `Aachen 50.78 6.08;Aalen 48.84 10.09;Ansbach 49.30 10.57;Aschaffenburg 49.98 9.15;Augsburg 48.37 10.90;Baden-Baden 48.76 8.24;Bad Homburg 50.23 8.62;Bad Kreuznach 49.85 7.87;Bamberg 49.89 10.89;Bautzen 51.18 14.42;Bayreuth 49.95 11.58;Bergisch Gladbach 50.99 7.13;Berlin 52.52 13.40;Biberach 48.10 9.79;Bielefeld 52.02 8.53;Bocholt 51.84 6.62;Bochum 51.48 7.22;Bonn 50.74 7.10;Bottrop 51.52 6.93;Brandenburg an der Havel 52.41 12.56;Braunschweig 52.27 10.52;Bregenz 47.50 9.75;Bremen 53.08 8.80;Bremerhaven 53.55 8.58;Celle 52.62 10.08;Chemnitz 50.83 12.92;Coburg 50.26 10.96;Cottbus 51.76 14.33;Cuxhaven 53.86 8.69;Darmstadt 49.87 8.65;Dessau 51.83 12.24;Dortmund 51.51 7.47;Dresden 51.05 13.74;Duisburg 51.43 6.76;Düren 50.80 6.48;Düsseldorf 51.23 6.78;Eisenach 50.98 10.32;Emden 53.37 7.21;Erfurt 50.98 11.03;Erlangen 49.60 11.00;Essen 51.46 7.01;Esslingen 48.74 9.31;Flensburg 54.78 9.44;Frankfurt am Main 50.11 8.68;Frankfurt (Oder) 52.35 14.55;Freiburg 48.00 7.85;Freudenstadt 48.46 8.41;Friedrichshafen 47.66 9.48;Fulda 50.55 9.68;Fürth 49.48 10.99;Garmisch-Partenkirchen 47.49 11.10;Gelsenkirchen 51.52 7.09;Gera 50.88 12.08;Gießen 50.58 8.68;Görlitz 51.15 14.99;Göttingen 51.53 9.93;Greifswald 54.09 13.39;Gummersbach 51.03 7.56;Gütersloh 51.91 8.38;Hagen 51.36 7.47;Halberstadt 51.90 11.05;Halle 51.48 11.97;Hamburg 53.55 9.99;Hameln 52.10 9.36;Hamm 51.68 7.82;Hanau 50.13 8.92;Hannover 52.37 9.73;Heidelberg 49.40 8.69;Heidenheim 48.68 10.15;Heilbronn 49.14 9.22;Herford 52.12 8.67;Herne 51.54 7.22;Hildesheim 52.15 9.95;Hof 50.31 11.91;Ingolstadt 48.76 11.42;Iserlohn 51.38 7.70;Jena 50.93 11.59;Kaiserslautern 49.44 7.77;Karlsruhe 49.01 8.40;Kassel 51.31 9.48;Kempten 47.73 10.32;Kiel 54.32 10.13;Kleve 51.79 6.14;Koblenz 50.36 7.59;Köln 50.94 6.96;Konstanz 47.66 9.17;Krefeld 51.33 6.56;Landau 49.20 8.11;Landshut 48.54 12.15;Leipzig 51.34 12.37;Leverkusen 51.03 6.98;Limburg 50.39 8.06;Lindau 47.55 9.69;Lingen 52.52 7.32;Lippstadt 51.67 8.34;Lörrach 47.61 7.66;Lübeck 53.87 10.69;Lüdenscheid 51.22 7.63;Ludwigsburg 48.90 9.19;Ludwigshafen 49.48 8.44;Lüneburg 53.25 10.41;Magdeburg 52.13 11.63;Mainz 50.00 8.27;Mannheim 49.49 8.47;Marburg 50.81 8.77;Memmingen 47.98 10.18;Meschede 51.35 8.28;Minden 52.29 8.92;Moers 51.45 6.63;Mönchengladbach 51.19 6.44;Mülheim 51.43 6.88;München 48.14 11.58;Münster 51.96 7.63;Neubrandenburg 53.56 13.26;Neumünster 54.07 9.98;Neuss 51.20 6.69;Nürnberg 49.45 11.08;Oberhausen 51.47 6.86;Offenbach 50.10 8.77;Offenburg 48.47 7.94;Oldenburg 53.14 8.21;Osnabrück 52.28 8.05;Paderborn 51.72 8.75;Passau 48.57 13.45;Pforzheim 48.89 8.70;Pirmasens 49.20 7.60;Plauen 50.50 12.13;Potsdam 52.40 13.06;Radolfzell 47.74 8.97;Rastatt 48.86 8.21;Ravensburg 47.78 9.61;Recklinghausen 51.61 7.20;Regensburg 49.02 12.10;Remscheid 51.18 7.19;Reutlingen 48.49 9.21;Rosenheim 47.86 12.13;Rostock 54.09 12.13;Saarbrücken 49.23 7.00;Salzgitter 52.15 10.33;Schweinfurt 50.05 10.23;Schwerin 53.63 11.41;Siegen 50.87 8.02;Sigmaringen 48.09 9.22;Singen 47.76 8.84;Solingen 51.17 7.08;Speyer 49.32 8.43;Stade 53.60 9.48;Stralsund 54.31 13.09;Stuttgart 48.78 9.18;Suhl 50.61 10.69;Trier 49.76 6.64;Tübingen 48.52 9.06;Tuttlingen 47.98 8.82;Überlingen 47.77 9.17;Ulm 48.40 9.99;Unna 51.53 7.69;Villingen-Schwenningen 48.06 8.49;Weiden 49.68 12.16;Weimar 50.98 11.33;Wesel 51.66 6.62;Wetzlar 50.56 8.50;Wiesbaden 50.08 8.24;Wilhelmshaven 53.53 8.11;Witten 51.44 7.34;Wittenberg 51.87 12.65;Wolfsburg 52.42 10.79;Worms 49.63 8.36;Wuppertal 51.26 7.18;Würzburg 49.79 9.95;Zwickau 50.72 12.49`.split(';').map(x => { const m = x.match(/^(.+) ([\d.]+) ([\d.]+)$/); return { name: m[1], geo: { lat: +m[2], lon: +m[3] } }; });
/* Gegenden mit Mittelpunkt und Umkreis in Straßenkilometern */
const GEGEND = `Ruhrgebiet 51.48 7.10 55;Ruhrpott 51.48 7.10 55;Bodensee 47.65 9.35 70;Allgäu 47.72 10.30 65;Schwarzwald 48.25 8.20 90;Sauerland 51.25 8.10 65;Münsterland 51.96 7.55 65;Ostwestfalen 51.95 8.70 65;Eifel 50.35 6.75 70;Harz 51.75 10.70 65;Rheinland 50.95 6.90 75;Rhein-Main 50.08 8.60 65;Rhein-Neckar 49.45 8.55 50;Pfalz 49.35 7.95 65;Saarland 49.38 6.95 55;Niederrhein 51.60 6.40 60;Emsland 52.70 7.35 60;Ostfriesland 53.40 7.45 60;Nordsee 53.60 8.40 130;Ostsee 54.10 11.90 170;Thüringen 50.90 11.05 110;Sachsen-Anhalt 51.95 11.70 110;Sachsen 51.05 13.20 130;Brandenburg 52.40 13.40 140;Mecklenburg 53.75 12.30 150;Schleswig-Holstein 54.20 9.80 110;Franken 49.65 10.70 110;Oberbayern 47.95 11.70 100;Niederbayern 48.65 12.85 90;Oberpfalz 49.35 12.15 80;Hessen 50.55 9.00 130;Oberschwaben 47.95 9.65 60;Schwäbische Alb 48.45 9.40 80;Hohenlohe 49.25 9.75 50;Lausitz 51.55 14.35 75;Westerwald 50.55 7.85 50`.split(';').map(x => { const m = x.match(/^(.+) ([\d.]+) ([\d.]+) (\d+)$/); return { name: m[1], geo: { lat: +m[2], lon: +m[3] }, r: +m[4] }; });

const TAG = { sonntag: 6, montag: 0, dienstag: 1, mittwoch: 2, donnerstag: 3, freitag: 4, samstag: 5, sonnabend: 5, so: 6, mo: 0, di: 1, mi: 2, do: 3, fr: 4, sa: 5 }, NAME = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
const ZAHL = { ein: 1, eine: 1, einen: 1, einer: 1, eins: 1, zwei: 2, drei: 3, vier: 4, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 }, num = s => +s || ZAHL[norm(s)] || 0, Z = '(\\d{1,2}|einen?|eine[rn]?|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)';
const MON = ['januar', 'februar', 'maerz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const LANG = '(?:sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend)(?:s|abend|morgen|nachmittag|vormittag|früh)?', KURZ = '(?:So|Mo|Di|Mi|Do|Fr|Sa)';
const tagOf = s => { const n = norm(s); return TAG[n] ?? TAG[Object.keys(TAG).find(k => k.length > 2 && n.startsWith(k))]; };
const STOP = new Set('hotel hotels woche wochen kw kalenderwoche nacht naechte naechten naehe weg rueckfahrt rueckweg heimfahrt heimweg hinfahrt hinweg anreise abreise kunde kunden kundin termin termine gebiet gebiete gebieten region raum gegend umgebung umkreis hause haus zuhause ort orte stadt tag tage tagen uhr anschluss januar februar maerz april mai juni juli august september oktober november dezember route tour touren reise planung stopp zwischenstopp besuch besuche einem einer dem der den die das meinem meiner meinen gleichen selben dort ordnung ruhe summe richtung mitte sueden norden westen osten sued nord west ost bedarf fall ferienwohnung pension unterkunft abend morgen frueh mittag nachmittag vormittag lieferung abholung ware sitze muster mustersitze auftrag angebot'.split(' '));
export function lev(a, b, max = 2) { if (Math.abs(a.length - b.length) > max) return 9; let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; } return p[b.length]; }

/** ctx: { regions: [{id,name,list}], cities: [{id,name,geo,n}], hotels, homes, customers, geoOf, cand: {ort: geo}, kunde: {ort: id} } */
export function understand(raw, ctx) {
  const note = [], ask = [], t0 = today(), now = monday(t0); let text = ' ' + String(raw).normalize('NFC').replace(/\bz\.\s?B\./gi, 'zum Beispiel').replace(/[„“”"]/g, ' ').replace(/\s+/g, ' ') + ' ';
  /* Woche */
  let mo = '', m; const wk = s => { const d = monday(s); if (!mo) mo = d; return d; };
  text = text.replace(/\b(\d{1,2})\.\s?(?:(\d{1,2})\.|(januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\b)\s?((?:20)?\d{2}\b)?/gi, (x, d, a, b, y) => {
    const mm = a ? +a : MON.indexOf(norm(b)) + 1; if (mm < 1 || mm > 12 || +d < 1 || +d > 31) return x; let yy = y ? +(y.length === 2 ? '20' + y : y) : +t0.slice(0, 4), iso = `${yy}-${String(mm).padStart(2, '0')}-${String(d).padStart(2, '0')}`; if (!y && iso < addDays(t0, -7)) iso = `${yy + 1}${iso.slice(4)}`;
    const wd = (toDate(iso).getDay() + 6) % 7; if (wd < 5) wk(iso); else if (!mo) mo = addDays(monday(iso), 7); return ` ${Object.keys(TAG).find(k => TAG[k] === wd && k.length > 2)} `;
  });
  // "vom 12. bis Donnerstag" bleibt stehen, "12. bis 14. Januar" braucht den Monat für beide Tage
  text = text.replace(/\b(?:KW|Kalenderwoche|Woche)\s?(\d{1,2})\b|\b(\d{1,2})\.\s?(?:KW|Kalenderwoche)\b/gi, (x, a, b) => { const n = +(a || b); for (let i = 0; i < 54; i++) { const d = addDays(now, 7 * i); if (kw(d) === n) { mo ||= d; return ' '; } } return x; });
  if (!mo) { if (/(?<!\p{L})übernächste[rn]?\s+Woche\b/iu.test(text)) mo = addDays(now, 14); else if (/\bnächste[rn]?\s+Woche\b|\bkommende[rn]?\s+Woche\b/i.test(text)) mo = addDays(now, 7); else if (/\bdiese[rn]?\s+Woche\b/i.test(text)) mo = now; else if ((m = text.match(new RegExp('\\bin\\s+' + Z + '\\s+Wochen\\b', 'i')))) mo = addDays(now, 7 * num(m[1])); }
  if (!mo) { mo = addDays(now, 7); note.push('Keine Woche genannt, ich nehme die nächste.'); }
  text = text.replace(/(?<!\p{L})(über)?nächste[rn]?\s+Woche\b|\b(kommende|diese)[rn]?\s+Woche\b/giu, ' ').replace(new RegExp(`\\b(${KURZ})\\.?\\s?(-|–|bis)\\s?(${KURZ})\\b\\.?`, 'g'), (x, a, b, c) => ` ${long(a)} bis ${long(c)} `);
  function long(k) { return Object.keys(TAG).find(x => TAG[x] === TAG[k.toLowerCase()] && x.length > 2); }

  /* Orte erkennen */
  const names = new Map(), put = (n, v) => { const k = norm(n); if (k && !names.has(k)) names.set(k, v); };
  for (const p of ctx.hotels) { put(p.name, { id: p.id, name: p.name, geo: ctx.geoOf(p) }); }
  for (const c of ctx.cities) put(c.name, c); for (const c of STAEDTE) put(c.name, c); for (const [k, v] of Object.entries(ctx.orte || {})) put(k, v);
  for (const [k, v] of [...names]) { const s = k.replace(/ (am|an der|im|in|ob der|vor der) .+$/, ''); if (s !== k && !names.has(s) && !STOP.has(s)) names.set(s, v); }
  const areas = [...ctx.regions.map(r => ({ k: norm(r.name.replace(/^Raum /, '')), r, own: !r.id.startsWith('lage-') })).filter(a => a.own && a.k), ...GEGEND.map(g => ({ k: norm(g.name), g }))];
  const regOf = (geo, r = 45) => { let b = null, bn = 0; for (const g of ctx.regions) { let n = 0; for (const c of g.list) { const p = ctx.geoOf(c); if (p && km(p, geo) < r) n++; } if (n > bn) { bn = n; b = g; } } return b; };

  /* In Aussagen zerlegen */
  const parts = text.replace(/\b(\d{1,2})\.(?=\s?(?:und|bis|Kunde))/g, '$1').split(/[.!?;\n]+\s|,|\s(?=(?:und|dann|danach|anschließend|anschliessend|darauf|sowie)\s)|\s(?=ich\s+(?:will|möchte|werde|muss|würde|übernachte|schlafe|fahre|bleibe|reise|starte|beginne|bin|habe)\b)|\s(?=(?:übernachte|schlafe|bleibe)\s)|\s(?=(?:da|weil|denn)\s)/i).map(s => s.trim()).filter(Boolean);
  const cl = parts.map(s => {
    const n = norm(s), o = { s, n, days: [], range: null, places: [], areas: [], unknown: [] }; let rest = s;
    rest = rest.replace(new RegExp(`\\b(${LANG})\\b\\s*(?:früh|abend|morgen|mittag)?\\s*(?:bis(?:\\s+(?:zum|einschließlich))?|-|–|auf(?:\\s+den)?)\\s*(${LANG})\\b`, 'gi'), (x, a, b) => { o.range = [tagOf(a), tagOf(b)]; return ' '; });
    if (!o.range) for (const x of rest.matchAll(new RegExp(`\\b(${LANG})\\b`, 'gi'))) o.days.push(tagOf(x[1]));
    o.until = /\bbis\s+(?:zum\s+)?\S*tag/i.test(rest); o.last = !!(new RegExp(`\\bbis\\s+(?:zum\\s+|einschließlich\\s+)?${LANG}\\b`, 'i')).test(rest);
    // Orte: nach einem Verhältniswort, längster Name zuerst
    const w = s.split(/[\s,()]+/).filter(Boolean); let okPrev = false;
    for (let i = 0; i < w.length; i++) {
      const pre = norm(w[i]); if (!/^(in|im|ins|bei|nach|aus|ab|ueber|von|um|an|am|raum|richtung|bis|zu|zum|zur|durch|naehe)$/.test(pre) && !(okPrev && /^(und|oder)$/.test(pre))) {
        // "KW 2 Bodensee": bekannte Namen auch ohne Verhältniswort, wenn sie nicht zugleich ein normales Wort sind
        if (!/^\p{Lu}/u.test(w[i]) || (i && /^(in|im|ins|bei|nach|aus|ab|ueber|von|um|an|am|raum|richtung|bis|zu|zum|zur|durch|naehe|der|die|das|den|dem|und|oder)$/.test(norm(w[i - 1])))) continue; const a = areas.find(x => x.k === pre) || (pre.length > 7 && areas.find(x => x.k.length > 7 && lev(x.k, pre) < 3)); if (a) { o.areas.push(a); okPrev = true; } else if (names.has(pre) && !/^(essen|hof|halle|singen|weiden|stade|hagen|celle|witten|lingen|landau|worms|wesel|gera|unna|suhl|speyer)$/.test(pre)) { const p = names.get(pre); if (!o.places.some(x => x.p === p)) o.places.push({ p, pre: '', i }); okPrev = true; } continue; }
      let j = i + 1; while (/^(der|die|das|den|dem|naehe|von|raum|gebiet|region|gegend|umgebung|richtung|stadt|hotel)$/.test(norm(w[j] || '')) && j < i + 4) j++;
      let hit = null, len = 0; for (let k = Math.min(5, w.length - j); k > 0 && !hit; k--) { const q = norm(w.slice(j, j + k).join(' ')); if (!q || STOP.has(q)) continue; const a = areas.find(x => x.k === q) || (q.length > 7 && k < 3 && areas.find(x => x.k.length > 7 && lev(x.k, q) < 3)); if (a) hit = { a }; else if (names.has(q)) hit = { p: names.get(q) }; else if (k < 3 && q.length > 6) { const f = [...names].find(([x]) => x.length > 6 && lev(x, q, 1) < 2); if (f) hit = { p: f[1] }; } if (hit) len = k; }
      if (hit?.a) o.areas.push(hit.a); else if (hit) { if (!o.places.some(x => x.p === hit.p)) o.places.push({ p: hit.p, pre, i: j }); }
      else if (/^(in|bei|nach|ueber|um|raum|ab|naehe)$/.test(pre) && /^\p{Lu}[\p{L}\-]{2,}$/u.test(w[j] || '') && !STOP.has(norm(w[j])) && tagOf(w[j]) === undefined && !/^(ich|wir)$/i.test(w[j])) { const u = [w[j]]; if (/^(Bad|Sankt|St\.|Neu|Groß|Klein)$/.test(w[j]) && w[j + 1]) u.push(w[j + 1]); o.unknown.push({ t: u.join(' '), pre }); }
      okPrev = !!hit; if (hit) i = j + len - 1;
    }
    // Kunde beim Namen genannt
    o.kunden = []; if (n.length > 5) { const nn = ' ' + n + ' '; for (const c of ctx.customers) { const k = c._k ??= norm(c.name).replace(/\b(gmbh|mbh|ggmbh|ag|kg|ev|e v|co|gug)\b/g, '').replace(/\s+/g, ' ').trim(); if (k.length > 5 && k !== norm(c.city) && !names.has(k) && !areas.some(a => a.k === k) && nn.includes(' ' + k + ' ')) o.kunden.push(c); } const mx = Math.max(0, ...o.kunden.map(c => c._k.length)); o.kunden = o.kunden.filter(c => c._k.length === mx); }
    if (o.kunden.length) { o.unknown = o.unknown.filter(u => !o.kunden[0]._k.includes(norm(u.t))); o.places = o.places.filter(x => !o.kunden[0]._k.includes(norm(x.p.name)) || o.kunden.length > 1); }
    o.stay = /uebernacht|schlaf|naechte|\bnacht\b|\bhotel\b|\bbleib|unterkunft|\bpension\b/.test(n); o.home = /nach hause|\bheim(fahr|weg|reise|zu|waerts)?|rueckfahrt|rueckweg|rueckreise|\bzurueck\b|\babreise/.test(n);
    o.arrive = /\banreis|\breise\b.*\ban\b|\bfahre?\b.*\b(hin|los)\b.*sonntag|sonntag.*\b(hin|los)\b/.test(n) || /anreis/.test(n); o.start = /\b(starte?n?|beginne?n?|losgeh|los)\b/.test(n); o.move = /\b(weiter|runter|hoch|rueber|dann nach|danach nach|anschliessend nach)\b/.test(n);
    o.what = /abhol|abzuhol|mitnehm/.test(n) ? 'Abholen' : /liefer|abgeb|abzugeb|vorbeibring|\bbring/.test(n) ? 'Abliefern' : ''; o.visit = !!o.what || /\bvorbei|besuch|\bkunden?\b|\btermin|\bstopp|zwischenstopp|\bhalt|anschau|vorstell|\bgespraech/.test(n);
    o.one = /\bein(en|em|er)? (?:\w+ )?kunden?\b(?!s)/.test(n) || /\bdem kunden\b/.test(n); o.many = !o.one && /\bkunden\b/.test(n);
    const nk = s.match(new RegExp(`(?:\\b(?:nur|höchstens|maximal|max\\.?|bis zu|etwa|ca\\.?)\\s+)?${Z}(?:\\s*(?:bis|oder|-|,)?\\s*${Z})?\\s+(?:\\p{L}+\\s+)?(?:Kunden|Besuche|Stopps)`, 'iu')); o.count = nk ? num(nk[2] || nk[1]) : 0; if (o.count === 1 && !/nur|höchstens|maximal/i.test(s)) o.count = 0;
    o.nights = 0; const nn = s.match(new RegExp(Z + '\\s+(?:\\p{L}+\\s+)?(?:Nächte|Nacht|Übernachtung(?:en)?)', 'iu')); if (nn) o.nights = num(nn[1]); o.tage = 0; const tg = s.match(new RegExp(Z + '\\s+(?:\\p{L}+\\s+)?Tage?\\b', 'iu')); if (tg) o.tage = num(tg[1]);
    const u = s.match(/\b(?:um|gegen)\s+(\d{1,2})(?:[:.](\d{2}))?\s?(?:Uhr)?\b/i), ab = s.match(/\bab\s+(\d{1,2})(?:[:.](\d{2}))?\s?Uhr/i), bs = s.match(/\bbis\s+(?:um\s+)?(\d{1,2})(?:[:.](\d{2}))?\s?Uhr/i), tm = x => x && +x[1] < 24 ? `${x[1].padStart(2, '0')}:${x[2] || '00'}` : ''; o.at = tm(u); o.from = tm(ab); o.to = tm(bs); return o;
  });
  // Teilsätze ohne eigenen Ort gehören zum vorherigen ("da hier ein Kunde einen Besuch wünscht")
  const C = []; for (const c of cl) { const p = C.at(-1); if (p && !c.places.length && !c.areas.length && !c.range && !c.days.length && !c.unknown.length && !c.kunden.length && !c.stay && !c.home && !c.count && !c.tage) { for (const k of ['visit', 'one', 'many']) p[k] ||= c[k]; p.what ||= c.what; p.at ||= c.at; continue; } C.push(c); }
  // "erst in Berlin und dann in Leipzig übernachten": die Übernachtung gilt für beide
  C.forEach((c, i) => { const x = C[i + 1]; if (c.places.length && !c.stay && !c.visit && !c.home && !c.start && x?.stay && x.places.length && /\b(erst|zuerst|zunaechst)\b/.test(c.n)) c.stay = true; });

  // "Mittwoch bis Donnerstag bei Paderborn" neben einer anderen Übernachtung ist auch eine
  if (C.some(c => c.stay)) for (const c of C) if (c.range && c.places.length && c.places[0].pre !== 'nach' && !c.areas.length && !c.visit && !c.home && C.some(x => x !== c && x.range)) c.stay = true;
  for (const c of C) if (c.places.length && !c.home && !c.visit && (c.arrive || c.days.includes(6)) && c.days.every(d => d === 6)) { c.stay = true; if (c.days.length) c.hin = true; }
  const daheim = /jeden (abend|tag) [^.]*(nach hause|heim)|taeglich [^.]*nach hause|ohne uebernachtung|nicht uebernacht/.test(norm(text));

  /* Reisetage: Sonntag vor der Woche ist -1 */
  const idx = (d, first) => d === 6 ? -1 : d === 5 ? (first ? -1 : 4) : d, span = [], days = new Set();
  for (const c of C) { if (c.range) { const [a, b] = c.range; if (b >= 5 && a !== b) note.push('Samstag und Sonntag plane ich nicht als Besuchstage.'); if (a === 5) note.push('Bei Anreise am Samstag trägt die App die Anreise am Sonntag ein.'); c.r = [idx(a, true), b === 6 || b === 5 ? 4 : b]; if (c.r[1] >= c.r[0]) span.push(...c.r); else c.r = null; } for (const d of c.days) { if (d < 5) { days.add(d); span.push(d); } else if (c.arrive || c.stay || c.start || c.areas.length) { span.push(-1); c.sun = true; } } }
  let first = span.length ? Math.min(...span) : null, last = span.length ? Math.max(...span) : null; const T = C.find(c => c.tage > 0 && c.tage < 6), N = C.reduce((a, c) => a + (c.stay ? c.nights : 0), 0), ret = C.find(c => c.home && (c.days.some(d => d < 5) || c.r)); if (ret) last = Math.max(...ret.days.filter(d => d < 5), ret.r ? ret.r[1] : -1);
  if (first === null) { first = 0; last = (T ? T.tage : N ? N + 1 : 3) - 1; if (!N || !T) note.push(`Keine Wochentage genannt, ich nehme ${last ? `${NAME[0]} bis ${NAME[Math.min(4, last)]}` : NAME[0]}.`); } else if (T && !C.some(c => c.range)) last = Math.min(4, Math.max(0, first) + T.tage - 1); else if (first === last && N) last = Math.min(4, Math.max(0, first) + (T ? T.tage : N + (first < 0 ? 0 : 1)) - 1);
  if (last < 0) { last = N ? Math.min(4, N - 1) : 3; note.push(`Kein Tag für die Heimfahrt genannt, ich nehme ${NAME[last]}.`); } if (last > 4) last = 4;

  /* Übernachtungen: night[k] ist die Nacht nach Tag k */
  const goal = [], night = {}, idOf = p => p.id?.startsWith('place:') ? p.id : ctx.ortId(p.name, p.geo); let cursor = first, lastPlace = null; const stays = C.filter(c => c.stay || (c.move && c.places.length && !c.visit)); let openEnd = null;
  for (const c of C) {
    if (c.home && !c.stay && c.places.length && c.places[0].pre !== 'nach' && /\b(von|ab|aus)\b/.test(c.n) && ['von', 'ab', 'aus'].includes(c.places[0].pre) && !c.visit) { const d = c.days.find(x => x < 5) ?? last, p = c.places[0].p; if (!night[d - 1] || night[d - 1] !== idOf(p)) night[d - 1] = idOf(p); c.used = true; continue; }
    if (c.places.length && !c.stay && !c.visit && !c.home && (/\b(ende|enden|endet|ankommen|ankomme|ziel|aufhoeren|schluss|letzt\w* tag|abschluss|landen|rauskommen)\b|\bbis (runter |rueber |hoch )?(nach|in)\b|\bsein\b/.test(c.n) || (c.move && !c.days.some(d => d < 5) && !C.slice(0, C.indexOf(c)).some(x => x.days.some(d => d < 5) && !x.start)) || (c.places.some(x => x.pre === 'nach') && c.places.some(x => ['von', 'ab', 'aus'].includes(x.pre))) || c.places.some(x => x.pre === 'bis') || (last > first && c.days.includes(last) && c.places.at(-1).pre === 'nach' && !c.start && !c.many))) {
      const von = c.places.find(x => ['von', 'ab', 'aus'].includes(x.pre)) || (c.places.length > 1 && (c.start || c.places[1].pre === 'bis') ? c.places[0] : null); if (von) { night[Math.max(0, first) - 1] = idOf(von.p); lastPlace = von.p; }
      const z = c.places.filter(x => x !== von); const d = c.days.filter(x => x < 5).at(-1); if (z.length) { if (d != null && d < last && !/\bende\b|ziel/.test(c.n)) night[d] = idOf(z[0].p); else goal.push(...z.map(x => idOf(x.p))); lastPlace = z[0].p; } c.used = true; continue;
    }
    if (c.start && c.places.length && !c.stay) { const d = c.days.find(x => x < 5) ?? Math.max(0, first), p = c.places[0].p; night[d - 1] = idOf(p); lastPlace = p; cursor = Math.max(cursor, d); c.used = true; if (openEnd === null) openEnd = d; continue; }
    if (!stays.includes(c)) continue; const p = c.places.filter(x => x.pre !== 'von' || !c.home).at(-1)?.p || (c.unknown.length ? null : lastPlace); if (!p) { if (c.unknown.length) c.lost = true; continue; }
    let a, b; const ds = c.hin ? [] : c.days.map(d => idx(d, true)).filter(d => d < 5);
    if (c.r) [a, b] = [c.r[0], c.r[1] - 1]; else if (c.last && ds.length) { a = ds.length > 1 ? ds[0] : cursor; b = ds.at(-1) - 1; } else if (ds.length && c.nights > 1) { a = ds[0]; b = a + c.nights - 1; } else if (ds.length && /\bab\b|\bseit\b|weiter/.test(c.n)) { a = ds[0]; b = last - 1; } else if (ds.length) { a = Math.min(...ds); b = Math.max(...ds); } else if (c.hin) { a = b = -1; } else if (c.move) { const v = C.slice(0, C.indexOf(c)).reverse().find(x => x.days.some(d => d < 5)); a = b = v ? Math.max(...v.days.filter(d => d < 5)) : cursor; } else if (/letzte[nr]?\s+(nacht|naechte)/.test(c.n)) { a = b = last - 1; } else if (c.nights) { a = cursor; b = a + c.nights - 1; } else { a = cursor; b = last - 1; c.open = true; }
    if (a === b + 1) b = a; for (let k = a; k <= b && k < 5; k++) night[k] = idOf(p); lastPlace = p; c.used = true; c.span = [a, b]; if (!c.open) cursor = Math.max(cursor, b + 1);
  }
  // Mehrere Orte ohne Zeitangabe gleichmäßig verteilen
  const op = C.filter(c => c.open && c.places.length); if (op.length > 1) { const k0 = Math.min(...op.map(c => c.span[0])), len = last - k0, per = Math.max(1, Math.ceil(len / op.length)); op.forEach((c, i) => { for (let k = k0 + i * per; k < (i === op.length - 1 ? last : k0 + (i + 1) * per) && k < last; k++) night[k] = idOf(c.places.at(-1).p); }); note.push('Der Tag für den Ortswechsel fehlt, ich habe die Nächte gleichmäßig verteilt.'); }
  const lastNight = Math.max(-2, ...Object.keys(night).map(Number)); if (lastNight >= last && lastNight < 4 && !ret && !C.some(c => c.r && c.r[1] === last)) last = lastNight + 1;
  const d0 = Math.max(0, first), out = []; for (let k = d0; k <= last; k++) out.push(k);
  const cfg = {}, C_ = k => cfg[k] ??= {}; if (night[d0 - 1]) C_(d0).start = night[d0 - 1]; else if (/\b(morgens|frueh)\b.*\b(los|zuhause|ab)\b|\bvon (zuhause|zu hause|daheim)\b/.test(norm(text)) && ctx.homes[0]) C_(d0).start = ctx.homes[0].id;
  for (const k of out) if (k !== last && night[k]) C_(k).end = night[k];
  const start = cfg[d0]?.start; if (cfg[d0]) delete cfg[d0].start;

  const rueck = C.find(c => c.home && c.days.some(d => d === last)); if (rueck && goal.length && ctx.homes[0] && last > d0) { C_(last - 1).end = goal[0]; goal.length = 0; }
  const heim = daheim && ctx.homes[0]; if (!goal.length && ctx.homes[0] && (heim || C.some(c => c.home) || (last > d0 && night[last - 1]))) goal.push(ctx.homes[0].id);

  /* Besuche, Schwerpunkte, Zahlen, Zeiten */
  const must = [], appts = [], focusPlaces = [], areasHit = [...new Set(C.flatMap(c => c.areas))]; let way = /auf dem weg|unterwegs/.test(norm(text)) && /kunden/.test(norm(text)), nAll = 0;
  const kPick = (c, day, list, city) => {
    const n = [c.what, ''].filter(Boolean).join(''), key = city ? norm(city.name) : 'k' + list[0]._k, sel = ctx.kunde?.[key], hit = sel ? list.find(x => x.id === sel) || ctx.customers.find(x => x.id === sel) : list.length === 1 ? list[0] : null;
    if (!hit) { ask.push({ type: 'kunde', key, city: city?.name || '', geo: city?.geo, list: list.map(x => x.id), day }); return; } if (c.at && day != null) appts.push({ c: hit.id, day, time: c.at, n }); else must.push({ c: hit.id, day, n });
  };
  for (const c of C) {
    const ds = c.r ? null : c.days.filter(d => d < 5), day = ds?.length ? ds[0] : c.home ? last : null;
    if (c.count) { if (day != null && !/\b(pro|je|am) tag\b|taeglich/.test(c.n)) for (const d of ds) { if (c.places.length && !c.stay) C_(d).fn = String(Math.min(10, c.count)); else C_(d).n = String(Math.min(10, c.count)); } else if (/\b(pro|je|am) tag\b|taeglich|hoechstens|maximal/.test(c.n)) nAll = Math.min(10, c.count); }
    if (c.from || c.to) for (const k of day != null ? ds.length ? ds : [day] : out) { if (c.from) C_(k).from = c.from; if (c.to) C_(k).to = c.to; }
    if (c.kunden.length) { kPick(c, day, c.kunden, null); continue; }
    const free = c.places.filter(() => !c.used); if (!free.length) continue;
    for (const { p } of free) {
      if (ctx.homes.some(x => norm(x.city) === norm(p.name)) && c.home) continue; const at = ctx.customers.filter(x => { const g = ctx.geoOf(x); return norm(x.city) === norm(p.name) || (g && km(g, p.geo) < 14); });
      if (c.one || c.what || c.at || (c.home && !c.many) || (/\bvorbei\b|termin/.test(c.n) && !c.many)) { if (at.length) kPick(c, day, at, p); else ask.push({ type: 'leer', key: norm(p.name), city: p.name, day, list: [] , ...(ctx.kunde?.[norm(p.name)] ? { done: must.push({ c: ctx.kunde[norm(p.name)], day, n: c.what }) } : {}) }); }
      else if (day != null) { for (const d of ds) C_(d).focus = ctx.ortId(p.name, p.geo); focusPlaces.push(p); } else focusPlaces.push(p);
    }
  }
  for (const u of C.flatMap(c => c.unknown)) if (!ask.some(a => a.type === 'ort' && a.name === u.t)) ask.push({ type: 'ort', name: u.t });

  if (!goal.length && !start && focusPlaces.length === 1 && !Object.values(cfg).some(c => c.focus) && !Object.keys(night).length) goal.push(ctx.ortId(focusPlaces[0].name, focusPlaces[0].geo));

  /* Gebiete */
  const regs = []; const addR = r => { if (r && !regs.includes(r)) regs.push(r); };
  for (const a of areasHit) { if (a.r) addR(a.r); else { const rs = ctx.regions.map(r => ({ r, n: r.list.filter(c => { const p = ctx.geoOf(c); return p && km(p, a.g.geo) < a.g.r; }).length })).filter(x => x.n > 2 || (x.n && x.n >= x.r.list.length / 2)).sort((x, y) => y.n - x.n).slice(0, 4); rs.forEach(x => addR(x.r)); if (!rs.length) note.push(`Im Gebiet ${a.g.name} habe ich keine Kunden mit Punkt auf der Karte gefunden.`); } }
  const spots = [...focusPlaces, ...C.filter(c => c.used).flatMap(c => c.places.map(x => x.p))]; for (const p of spots) if (p.geo) addR(regOf(p.geo));
  if (!regs.length && must.length) { const g = ctx.geoOf(ctx.customers.find(c => c.id === must[0].c)); if (g) addR(regOf(g)); }
  const n0 = Object.keys(night).map(Number).sort((a, b) => a - b)[0]; return { base: n0 != null ? night[n0] : focusPlaces[0] ? ctx.ortId(focusPlaces[0].name, focusPlaces[0].geo) : '', mo, days: out, start: heim ? ctx.homes[0].id : start, goal: [...new Set(goal)], heim: heim ? true : undefined, cfg, must, appts, ask: ask.filter(a => !a.done), note: [...new Set(note)], regions: regs.map(r => r.id), n: nAll, way, more: false };
}
