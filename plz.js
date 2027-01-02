/* Vierstellige PLZ aus der Schweiz und Österreich: beim Einlesen erkennen und irrtümlich ergänzte Nullen nach Bestätigung entfernen */
import { h, plural, cmp } from './util.js';
import { S, put, putAll, contactsOf, setting } from './db.js';
import { btn, toast, terrTag, empty } from './ui.js';
import { render } from './main.js';
import { top } from './views.js';
import { geocodeAll, geoFailed } from './geo.js';

const ORT = [['Schweiz', /schweiz|suisse|switzerland|svizzera/i], ['Schweiz', /(^|[\s(,\-/])CH([\s),]|$)/], ['Österreich', /österreich|oesterreich|austria/i], ['Liechtenstein', /liechtenstein/i], ['Luxemburg', /luxemb/i]], TEL = { 41: 'Schweiz', 43: 'Österreich', 423: 'Liechtenstein', 352: 'Luxemburg' };
const telLand = l => { for (const p of l) { const m = String(p || '').replace(/[\s()/.\-]/g, '').match(/^(?:\+|00)(423|352|41|43)\d/); if (m) return TEL[m[1]]; } return ''; };
const ortLand = s => ORT.find(([, r]) => r.test(s || ''))?.[0] || '';
/** Land laut Ort oder Vorwahl, leer heißt Deutschland oder unbekannt. */
export const landOf = (city, phones = []) => ortLand(city) || telLand(phones);
/** Kunden, deren PLZ mit 0 beginnt, obwohl die Adresse im Ausland liegt oder der Kartendienst sie nicht findet. */
export function zipFixes() {
  const out = []; for (const c of S.customers.values()) {
    const zip = /^0[1-9]\d{3}$/.test(c.zip || ''), ship = /^0[1-9]\d{3}$/.test(c.shipZip || ''); if ((!zip && !ship) || S.settings.get('plzok:' + c.id)?.value) continue;
    const ks = contactsOf(c.id), tel = [c.phone, ...String(c.phoneMore || '').split(','), ...ks.flatMap(k => [k.phone, k.mobile])].map(x => String(x || '').trim()), a = zip ? ortLand(c.city) : '', b = ship ? ortLand(c.shipCity) : '', t = a || b ? '' : telLand(tel), mail = [c.email, c.emailMore, ...ks.map(k => k.email)].join(',').match(/\.(ch|at|li|lu)(?=,|\s|$)/i)?.[1];
    const why = a || b ? `${a || b} steht beim Ort` : t ? `Telefonvorwahl aus ${t === 'Schweiz' ? 'der Schweiz' : t}` : mail ? `E-Mail-Adresse endet auf .${mail.toLowerCase()}` : zip && geoFailed(c) ? 'Der Kartendienst findet diese Adresse nicht' : ''; if (!why) continue;
    out.push({ c, why, sure: !!(a || b || t), zip: zip && (a || !b) ? c.zip.slice(1) : '', ship: ship && (b || !a) ? c.shipZip.slice(1) : '' });
  }
  return out.sort((x, y) => y.sure - x.sure || cmp(x.c.name, y.c.name));
}
export async function zipView() {
  const l = zipFixes(), sel = new Set(l.filter(x => x.sure).map(x => x.c.id)); let b;
  const label = () => { b.querySelector('span').textContent = sel.size ? `${plural(sel.size, 'PLZ', 'PLZ')} korrigieren` : 'Nichts ausgewählt'; b.disabled = !sel.size; };
  const save = async () => {
    const x = l.filter(x => sel.has(x.c.id)); await putAll(x.map(({ c, zip, ship }) => ['customers', { id: c.id, ...(zip ? { zip } : {}), ...(ship ? { shipZip: ship } : {}) }])); toast(`${plural(x.length, 'PLZ', 'PLZ')} korrigiert`);
    if (setting('geoKey') && navigator.onLine) geocodeAll(x.filter(y => y.zip).map(y => S.customers.get(y.c.id))).catch(e => console.warn(e.message)); render(true);
  };
  b = btn('', 'check', save, 'primary'); label();
  return h('div.stack', {}, top('PLZ Schweiz und Österreich', '/mehr'), l.length ? [h('p', {}, 'Dort haben Postleitzahlen vier Stellen. Beim Einlesen der Liste wurde eine 0 davorgesetzt. Kreuze an, was korrigiert werden soll.'),
    h('section.panel', {}, l.map(x => h('div.item', {}, h('label.toggle', { style: { flex: '1 1 260px' } }, h('input', { type: 'checkbox', checked: sel.has(x.c.id), onchange: e => { e.target.checked ? sel.add(x.c.id) : sel.delete(x.c.id); label(); } }), h('span', {}, h('b', {}, x.c.name), h('small', {}, [x.zip && `${x.c.zip} ${x.c.city || ''} wird ${x.zip}`, x.ship && `Lieferadresse ${x.c.shipZip} ${x.c.shipCity || ''} wird ${x.ship}`].filter(Boolean).join(', ')), h('small.muted', {}, x.why), x.c.terrAuto && h('small.muted', {}, 'Gebiet bitte prüfen: ', terrTag(x.c.territoryId)))), btn('PLZ stimmt so', 'x', async () => { await put('settings', { id: 'plzok:' + x.c.id, value: true }); render(true); }, 'quiet')))), h('div', {}, b)] : empty('Alle Postleitzahlen sehen richtig aus.'));
}
