/* Adressen zu Koordinaten (Geoapify, EU-Server) und geschätzte Fahrzeiten.
   An den Dienst geht ausschließlich "Straße Hausnummer, PLZ Ort". Namen, Telefonnummern, Notizen und Kundennummern werden nie gesendet. */
import { S, putAll, put, setting } from './db.js';

const HOST = 'https://api-eu.geoapify.com/v1/geocode/search';
const WORT = /(stra(ß|ss)e|str\.?|weg|platz|allee|gasse|ring|damm|ufer|markt|chaussee|steig|wall|graben|pfad)(?![a-zäöüß])|^(am|an|auf|im|in|zum|zur|bei|hinter|unter|vor)\s/i;
const MITNR = /^(.*?[a-zäöüß.)]\s*\d{1,4}(?:\s*[a-z](?![a-zäöüß]))?(?:\s*[-\/+]\s*\d{1,4}(?:\s*[a-z](?![a-zäöüß]))?)?)(?![\d.a-zäöüß])/i;
/** Nur Straße und Hausnummer. Alles andere, was im Straßenfeld stehen kann (Namen, Station, Telefon, Postfach), fällt weg. */
const PERSON = /^(herrn?|frau|familie|fam\.?|z\.?\s?hd\.?(\s?v(on|\.))?)\s/i;
export function cleanStreet(s) {
  const seg = String(s || '').split(/[,;|\n]|\s-\s|\bc\/o\b/i).map(x => x.trim()).map(x => PERSON.test(x) ? x.match(/\S*(stra(ß|ss)e|str\.?|weg|platz|allee|gasse|ring|damm|ufer)\s*\d.*$/i)?.[0] || '' : x).filter(x => x && !/postfach|@/i.test(x));
  const c = seg.map(x => { const m = x.match(MITNR)?.[1]; return { nr: m && !/\d[\d\s\/-]{5,}/.test(m) ? m.trim() : '', w: WORT.test(m || x), x }; });
  return c.find(a => a.nr && a.w)?.nr || c.find(a => a.w && !/\d/.test(a.x))?.x || c.find(a => a.nr && !/\b(tel|fax|haus|station|raum|zimmer|etage|tor|halle|geb)/i.test(a.nr))?.nr || '';
}
const LAND = /(?<=\p{L})[\s,\-(]+(schweiz|suisse|switzerland|(ö|oe)sterreich|austria|liechtenstein|luxemburg|luxembourg)\)?$/iu;
/** Genau dieser Text wird an den Kartendienst gesendet. */
export const geoText = o => {
  const zip = String(o.zip || '').match(/\d{4,5}/)?.[0] || ''; let city = String(o.city || '').replace(/[^\p{L}\s.\-()\/]/gu, ' ').replace(/\s+/g, ' ').trim(); if (zip.length === 4) city = city.replace(LAND, '');
  return zip || city ? [cleanStreet(o.name ? String(o.street || '').replace(o.name, ',') : o.street), [zip, city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
};
export const geoOf = o => o?.geo?.lat != null && o.geo.key === geoText(o) ? o.geo : null;
export const geoMissing = o => { const k = geoText(o); return !!k && o.geo?.key !== k; };
export const geoFailed = o => o.geo?.q === 'keine' && o.geo.key === geoText(o);
export const QUALITY = { genau: 'genau', strasse: 'nur Straße gefunden', ort: 'nur Ort gefunden', manuell: 'von dir gesetzt' };

export async function lookup(text, key) {
  const zip = text.match(/(?:^|, )(\d{4,5})\b/)?.[1] || '', q = new URLSearchParams({ text, format: 'json', lang: 'de', limit: '1', apiKey: key });
  if (zip) q.set('filter', 'countrycode:' + (zip.length === 5 ? 'de' : 'at,ch,li,lu'));
  for (let i = 0; ; i++) {
    let r; try { r = await fetch(HOST + '?' + q, { credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' }); } catch { throw new Error('Keine Verbindung zum Kartendienst. Bitte Internet prüfen.'); }
    if (r.status === 401 || r.status === 403) throw new Error('Der Kartendienst nimmt den Schlüssel nicht an. Bitte prüfe ihn unter "Karte einrichten".');
    if (r.status === 429) { if (i < 3) { await new Promise(s => setTimeout(s, 1500 * (i + 1))); continue; } throw new Error('Das Tageslimit des Kartendienstes ist wohl erreicht. Morgen geht es an derselben Stelle weiter.'); }
    if (!r.ok) throw new Error(`Der Kartendienst meldet einen Fehler (${r.status}).`);
    const f = (await r.json()).results?.[0];
    if (!f || !Number.isFinite(+f.lat) || !Number.isFinite(+f.lon) || (zip && f.postcode && String(f.postcode).slice(0, 2) !== zip.slice(0, 2))) return { q: 'keine', key: text };
    return { lat: +(+f.lat).toFixed(6), lon: +(+f.lon).toFixed(6), q: ['building', 'amenity'].includes(f.result_type) ? 'genau' : f.result_type === 'street' ? 'strasse' : 'ort', key: text };
  }
}
/** Ort oder PLZ auf der Karte suchen. Gesendet wird nur der eingegebene Ortsname. */
export async function lookupPlace(name) {
  const q = new URLSearchParams({ text: name, type: /^\d{5}$/.test(name) ? 'postcode' : 'city', format: 'json', lang: 'de', limit: '1', filter: /^\d{5}$/.test(name) ? 'countrycode:de' : 'countrycode:de,at,ch,li,lu', apiKey: setting('geoKey') });
  let r; try { r = await fetch(HOST + '?' + q, { credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' }); } catch { throw new Error('Keine Verbindung zum Kartendienst. Bitte Internet prüfen.'); }
  if (!r.ok) throw new Error(`Der Kartendienst antwortet nicht (${r.status}).`); const f = (await r.json()).results?.[0]; return f && Number.isFinite(+f.lat) && Number.isFinite(+f.lon) ? { lat: +f.lat, lon: +f.lon, name: f.city || f.postcode || name } : null;
}
/** Sucht fehlende Koordinaten und speichert alle 20 Adressen, damit ein Abbruch nichts kostet. */
export async function geocodeAll(list, step = () => { }, stopped = () => false) {
  const key = setting('geoKey'), known = new Map(); if (!key) throw new Error('Es fehlt noch der Schlüssel für den Kartendienst.');
  for (const c of S.customers.values()) if (c.geo?.lat != null && c.geo.q !== 'manuell') known.set(c.geo.key, c.geo);
  let buf = [], n = 0, miss = 0; const flush = async () => { const b = buf; buf = []; if (b.length) await putAll(b.filter(([, r]) => S.customers.has(r.id))); };
  try {
    for (const c of list) {
      if (stopped()) break; const k = geoText(c); let g = known.get(k), t = Date.now();
      if (!g) { g = await lookup(k, key); known.set(k, g); await new Promise(r => setTimeout(r, Math.max(0, 230 - (Date.now() - t)))); }
      if (g.q === 'keine') miss++; buf.push(['customers', { id: c.id, geo: { ...g } }]); step(++n); if (buf.length >= 20) await flush();
    }
  } finally { await flush(); }
  return { n, miss };
}
/** Nach dem Speichern eines Kunden: neue Adresse still nachschlagen, wenn der Kartendienst eingerichtet ist. */
export function geocodeLater(id) { const c = S.customers.get(id); if (c && setting('geoKey') && geoMissing(c) && navigator.onLine) geocodeAll([c]).catch(e => console.warn(e.message)); }

/* Startorte liegen einzeln in den Einstellungen, damit sie sich später zwischen Geräten zusammenführen lassen. */
export const places = () => [...S.settings.values()].filter(s => s.id.startsWith('place:') && s.value).map(s => ({ ...s.value, id: s.id })).sort((a, b) => 'zuhause büro hotel'.indexOf(a.kind) - 'zuhause büro hotel'.indexOf(b.kind) || a.name.localeCompare(b.name));
/** Ein Ort ohne feste Adresse, z. B. "Leipzig, Hotel noch offen". Steckt samt Lage in der Kennung und braucht deshalb keinen eigenen Eintrag. */
export const ortId = (name, g) => `ort:${name}@${(+g.lat).toFixed(4)},${(+g.lon).toFixed(4)}`;
export const place = id => { const m = /^ort:(.+)@(-?[\d.]+),(-?[\d.]+)$/.exec(id || ''); if (m) return { id, name: m[1], kind: 'hotel', street: '', zip: '', city: m[1], geo: { lat: +m[2], lon: +m[3], q: 'manuell', key: geoText({ city: m[1] }) } }; const v = id && S.settings.get(id)?.value; return v ? { ...v, id } : null; };
export const savePlace = ({ id, ...v }) => put('settings', { id, value: v });

const rad = Math.PI / 180;
/** Straßenkilometer, geschätzt aus der Luftlinie. */
export function km(a, b) { const s = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2; return 12742 * Math.asin(Math.sqrt(s)) * 1.3; }
/** Fahrminuten: in der Stadt langsam, auf längeren Strecken schneller, plus Parken. */
export const minutes = k => k < .15 ? 2 : 4 + (Math.min(k, 10) / 35 + Math.max(0, Math.min(k, 50) - 10) / 65 + Math.max(0, k - 50) / 95) * 60;
