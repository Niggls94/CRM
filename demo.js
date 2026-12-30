/* Erfundene Testkunden. Namen, Anschriften und Nummern sind frei ausgedacht; Telefonnummern stammen aus dem für Film und Test reservierten Bereich. */
import { uid, today, addDays } from './util.js';
import { putAll, S } from './db.js';
import { geoText } from './geo.js';
const ORT = { Radolfzell: [47.741, 8.971], Friedrichshafen: [47.662, 9.479], Konstanz: [47.668, 9.165], Lindau: [47.556, 9.69], Essen: [51.456, 7.012], Dortmund: [51.514, 7.465], Bochum: [51.482, 7.216], Duisburg: [51.435, 6.763], Oldenburg: [53.144, 8.214], Emden: [53.367, 7.208], Bremerhaven: [53.55, 8.59] };
const TERR = [['Bodensee', '#2f6fb5', '78, 88', [['78315', 'Radolfzell'], ['88045', 'Friedrichshafen'], ['78462', 'Konstanz'], ['88131', 'Lindau']]], ['Ruhrgebiet', '#c2412d', '44, 45, 46, 47', [['45127', 'Essen'], ['44135', 'Dortmund'], ['44787', 'Bochum'], ['47051', 'Duisburg']]], ['Nordsee', '#0f7f86', '26, 27', [['26121', 'Oldenburg'], ['26721', 'Emden'], ['27568', 'Bremerhaven']]]];
const ART = ['Seniorenzentrum', 'Klinik', 'Grundschule', 'Pflegeheim', 'Realschule', 'Reha-Zentrum', 'Kindertagesstätte', 'Wohnstift'], NAM = ['Musterhöhe', 'Beispielpark', 'Testhausen', 'Am Probeweg', 'Lindenmuster', 'Fantasia', 'Übungstal', 'Sankt Nirgendwo'], P = ['Herr Muster', 'Frau Beispiel', 'Herr Probst-Test', 'Frau Übung', 'Herr Yıldız-Test', 'Frau Wójcik-Test'];
const NOTE = ['Hausmeister angetroffen. Es sind noch genug Toilettensitze da, er meldet sich im Frühjahr. Kalender dagelassen.', 'Auf die Preisänderung hingewiesen, daraufhin hat sie gleich bestellt.\nLieferung bitte an den Hintereingang.', 'Am Empfang angemeldet, der Haustechniker hatte keine Zeit. Visitenkarte mit Bitte um Rückruf hinterlassen.', 'Möchte 30 Stück, braucht dafür ein Angebot. Wenn es diese Woche kommt, bestellt er noch diese Woche.'];
export async function loadDemo(n = 40) {
  const out = [], t = today(); let seed = 7; const rnd = m => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * m); };
  const terr = TERR.map(([name, color, zips, z]) => { const e = [...S.territories.values()].find(x => x.name === name), id = e?.id || uid(); if (!e) out.push(['territories', { id, name, color, zips, demo: true }]); return { id, z }; });
  const prod = [['T-01', 'Test-Toilettensitz weiß ohne Deckel'], ['T-02', 'Test-Toilettensitz weiß mit Deckel'], ['T-03', 'Test-Reiniger 500 ml']].map(([sku, name]) => { const id = uid(); out.push(['products', { id, sku, name, group: 'Testprodukte', note: '', demo: true }]); return { productId: id, sku, name }; });
  for (let i = 0; i < n; i++) {
    const q = terr[rnd(3)], [zip, city] = q.z[rnd(q.z.length)], id = uid(), kid = uid(), who = P[rnd(P.length)];
    out.push(['customers', { id, name: `${ART[rnd(8)]} ${NAM[rnd(8)]} ${i + 1}`, name2: '', number: String(90001 + i), street: `Testweg ${1 + rnd(90)}`, zip, city, phone: '030 23125 ' + String(rnd(1000)).padStart(3, '0'), email: `kunde${i + 1}@example.com`, territoryId: i % 13 === 5 ? '' : q.id, klass: 'ABC'[rnd(3)], rhythmWeeks: '', visitMode: ['termin', 'bevorzugt', 'spontan', 'nurspontan'][rnd(4)], visitHint: i % 6 ? '' : 'Nur vormittags, Eingang über den Hof', notes: '', inactive: false, lastVisitImport: '', demo: true }]);
    const kd = out.at(-1)[1], g = ORT[city]; kd.geo = { lat: +(g[0] + (rnd(400) - 200) / 1e4).toFixed(6), lon: +(g[1] + (rnd(600) - 300) / 1e4).toFixed(6), q: 'genau', key: geoText(kd) };
    out.push(['contacts', { id: kid, customerId: id, name: who, role: 'Haustechnik', phone: '', mobile: '', email: '', order: 0 }]);
    const vs = [...(i < 5 ? [0] : []), 20 + rnd(500)]; if (i % 9 === 8) vs.length = 0;
    for (const d of vs) { const k = rnd(4), res = ['kein', 'bestellung', 'nicht', 'angebot'][k], nr = String(200 + i); out.push(['visits', { id: uid(), customerId: id, date: addDays(t, -d), time: `${String(8 + i % 9).padStart(2, '0')}:15`, kind: k === 0 && i % 2 ? 'telefon' : 'besuch', contactId: kid, contactName: who, result: res, isNew: i % 11 === 0, demo: i % 5 === 0, items: k === 1 || k === 3 ? [{ ...prod[rnd(3)], qty: k === 3 ? 30 : 5 }] : [], orderNo: k === 1 ? nr : '', note: NOTE[k], internalNote: '', hideNote: false }]); }
    if (i % 7 === 2) out.push(['followups', { id: uid(), customerId: id, date: addDays(t, rnd(9) - 2), text: 'Wegen Angebot nachfragen', done: false }]);
  }
  await putAll(out); return n;
}
