/* Excel (.xlsx) und CSV lesen und schreiben */
import { Zip } from './zip.js';
const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Programmteil fehlt: ' + src)); document.head.append(s); });
const col = r => { let n = 0; for (const c of r.replace(/\d+/g, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
const colName = i => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

export async function readTable(file) {
  const buf = await file.arrayBuffer(), u = new Uint8Array(buf);
  if (u[0] === 0xD0 && u[1] === 0xCF) throw new Error('Das ist das alte Excel-Format (.xls) oder eine kennwortgeschützte Datei. Bitte in Excel oder Numbers als .xlsx speichern und erneut auswählen.');
  if (u[0] === 0x50 && u[1] === 0x4B) return readXlsx(buf);
  let txt; try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { txt = new TextDecoder('windows-1252').decode(buf); }
  return [{ name: file.name, rows: parseCsv(txt.replace(/^\uFEFF/, '')) }];
}
export function parseCsv(t) {
  const first = t.split(/\r?\n/, 5).join('\n'), cnt = c => first.split(c).length;
  const sep = [';', '\t', ','].sort((a, b) => cnt(b) - cnt(a))[0];
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && !f) q = true;
    else if (c === sep) { row.push(f.trim()); f = ''; }
    else if (c === '\n') { row.push(f.trim()); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f.trim()); rows.push(row); }
  return rows.filter(r => r.some(Boolean));
}
async function readXlsx(buf) {
  if (!self.JSZip) await script('jszip.min.js');
  const z = await JSZip.loadAsync(buf);
  const xml = async p => { const f = z.file(p.replace(/^\//, '')); return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml') : null; };
  const tags = (d, n) => d ? [...d.getElementsByTagNameNS('*', n)] : [];
  const wb = await xml('xl/workbook.xml'); if (!wb) throw new Error('Diese Datei ist keine Excel-Tabelle.');
  const rel = Object.fromEntries(tags(await xml('xl/_rels/workbook.xml.rels'), 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const text = n => tags(n, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('').replace(/_x([0-9A-Fa-f]{4})_/g, (_, c) => String.fromCharCode(parseInt(c, 16))).replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n');
  const ss = tags(await xml('xl/sharedStrings.xml'), 'si').map(text);
  const st = await xml('xl/styles.xml');
  const custom = Object.fromEntries(tags(st, 'numFmt').map(n => [n.getAttribute('numFmtId'), n.getAttribute('formatCode')]));
  const xfs = st ? tags(tags(st, 'cellXfs')[0], 'xf').map(x => +x.getAttribute('numFmtId')) : [];
  const isDate = s => { const f = xfs[s]; return (f >= 14 && f <= 17) || f === 22 || (custom[f] && /[dyjt]/i.test(custom[f].replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))); };
  const d1904 = tags(wb, 'workbookPr')[0]?.getAttribute('date1904') === '1';
  const out = [];
  for (const s of tags(wb, 'sheet')) {
    const t = rel[s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')] || rel[s.getAttribute('r:id')];
    const d = t && await xml(t.startsWith('/') ? t : 'xl/' + t), rows = [];
    for (const r of tags(d, 'row')) {
      const row = [];
      for (const c of tags(r, 'c')) {
        const i = c.getAttribute('r') ? col(c.getAttribute('r')) : row.length, ty = c.getAttribute('t'), v = tags(c, 'v')[0]?.textContent;
        let x = ty === 's' ? ss[+v] : ty === 'inlineStr' ? text(c) : ty === 'e' ? '' : ty === 'b' ? (v === '1' ? 'ja' : 'nein') : v ?? '';
        if (!ty || ty === 'n') if (x !== '') {
          const n = Number(x);
          if (isDate(+c.getAttribute('s'))) x = new Date(Date.UTC(1899, 11, 30) + (Math.floor(n) + (d1904 ? 1462 : 0)) * 864e5).toISOString().slice(0, 10).split('-').reverse().join('.');
          else x = String(Number.isInteger(n) ? n : +n.toFixed(8)).replace('.', ',');
        }
        while (row.length < i) row.push(''); row[i] = String(x ?? '').trim();
      }
      if (row.some(Boolean)) rows.push(row);
    }
    if (rows.length) out.push({ name: s.getAttribute('name'), rows });
  }
  if (!out.length) throw new Error('In dieser Datei stehen keine Daten.');
  return out;
}

const X = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** sheets: [{name, head:[…], rows:[[…]]}] */
export function writeXlsx(sheets) {
  const z = new Zip(), H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'http://schemas.openxmlformats.org/';
  z.add('[Content_Types].xml', H + `<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  z.add('_rels/.rels', H + `<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.add('xl/workbook.xml', H + `<workbook xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${NS}officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${X(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  z.add('xl/_rels/workbook.xml.rels', H + `<Relationships xmlns="${NS}package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdS" Type="${NS}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  z.add('xl/styles.xml', H + `<styleSheet xmlns="${NS}spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((s, i) => {
    const w = s.head.map((t, c) => Math.min(60, Math.max(10, t.length + 2, ...s.rows.slice(0, 200).map(r => String(r[c] ?? '').length + 2))));
    const cell = (v, r, c, st) => v === '' || v == null ? '' : typeof v === 'number' ? `<c r="${colName(c)}${r}" s="${st}"><v>${v}</v></c>` : `<c r="${colName(c)}${r}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${X(String(v).slice(0, 32000))}</t></is></c>`;
    z.add(`xl/worksheets/sheet${i + 1}.xml`, H + `<worksheet xmlns="${NS}spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${w.map((x, c) => `<col min="${c + 1}" max="${c + 1}" width="${x}" customWidth="1"/>`).join('')}</cols><sheetData>${[s.head, ...s.rows].map((r, ri) => `<row r="${ri + 1}">${r.map((v, c) => cell(v, ri + 1, c, ri ? 0 : 1)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A1:${colName(s.head.length - 1)}${s.rows.length + 1}"/></worksheet>`);
  });
  return z.blob('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
export const writeCsv = s => '\uFEFF' + [s.head, ...s.rows].map(r => r.map(v => /[";\n\r]/.test(v ?? '') ? `"${String(v).replace(/"/g, '""')}"` : v ?? '').join(';')).join('\r\n');
