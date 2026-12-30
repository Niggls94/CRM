/* Eigener kleiner PDF-Schreiber: Text mit eingebetteter Schrift (Umlaute, polnische/türkische Namen usw.), Linien, Flächen, JPEG. */
let F;
export async function loadFonts() {
  if (F) return F;
  const [m, r, b] = await Promise.all([fetch('metrics.json').then(x => x.json()), ...['r', 'b'].map(k => fetch(`${k}.bin`).then(x => x.arrayBuffer()))]);
  m.r.data = new Uint8Array(r); m.b.data = new Uint8Array(b); return F = m;
}
const clean = s => String(s ?? '').replace(/\r/g, '').replace(/\t/g, '  ')  .replace(/\p{Extended_Pictographic}\p{Emoji_Modifier}?/gu, c => /^[\u00a9\u00ae\u2122\u2190-\u2193]/.test(c) ? c : '').replace(/[\u200b-\u200d\ufe0e\ufe0f\u2060]/g, '').replace(/[\u202f\u2007\u2009]/g, '\u00a0');
const gids = (s, f) => [...clean(s).normalize('NFC')].map(c => F[f].m[c.codePointAt(0)] ?? F[f].m[0x25A1] ?? 0);
export const width = (s, size, f = 'r') => gids(s, f).reduce((a, g) => a + F[f].w[g], 0) * size / 1000;
export function wrap(text, max, size, f = 'r') {
  const out = [];
  for (const para of clean(text).split('\n')) {
    let line = '';
    for (let w of (para.match(/[^ ]* |[^ ]+$/g) || [''])) {
      if (width((line + w).trimEnd(), size, f) <= max) { line += w; continue; }
      if (line.trim()) { out.push(line.trimEnd()); line = ''; }
      while (width(w.trimEnd(), size, f) > max) { let n = w.length; while (n > 1 && width(w.slice(0, n), size, f) > max) n--; out.push(w.slice(0, n)); w = w.slice(n); }
      line = w;
    }
    out.push(line.trimEnd());
  }
  return out;
}
const n = x => (Math.round(x * 100) / 100).toString();
const rgb = c => [1, 3, 5].map(i => n(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ');
export class Pdf {
  constructor(w = 595.28, h = 841.89, title = '') { this.w = w; this.h = h; this.title = title; this.pages = []; this.used = { r: new Set(), b: new Set() }; this.images = []; this.page(); }
  page() { this.c = []; this.pages.push(this.c); }
  /** y = Grundlinie, von oben gemessen */
  text(s, x, y, { size = 9, f = 'r', color = '#000000', align = 'l', under } = {}) {
    const w = width(s, size, f); if (align === 'r') x -= w; if (align === 'c') x -= w / 2;
    if (!clean(s)) return w;
    this.c.push(`BT /${f} ${n(size)} Tf ${rgb(color)} rg ${n(x)} ${n(this.h - y)} Td <${gids(s, f).map(g => (this.used[f].add(g), g).toString(16).padStart(4, '0')).join('')}> Tj ET`);
    if (under) this.line(x, y + size * .12, x + w, y + size * .12, color, size * .07);
    return w;
  }
  /** JPEG einbinden; liefert die Nummer für image() */
  addImage(data, w, h) { this.images.push({ data, w, h }); return 'I' + this.images.length; }
  image(name, x, y, w, h) { this.c.push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(this.h - y - h)} cm /${name} Do Q`); }
  rect(x, y, w, h, color) { this.c.push(`${rgb(color)} rg ${n(x)} ${n(this.h - y - h)} ${n(w)} ${n(h)} re f`); }
  line(x, y, x2, y2, color = '#cccccc', w = .5) { this.c.push(`${rgb(color)} RG ${n(w)} w ${n(x)} ${n(this.h - y)} m ${n(x2)} ${n(this.h - y2)} l S`); }
  bytes() {
    const enc = new TextEncoder(), parts = [], offs = []; let pos = 0, id = 0;
    const w = d => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); pos += u.length; };
    const obj = (i, d, s) => { offs[i] = pos; w(`${i} 0 obj\n`); if (s) { const u = typeof s === 'string' ? enc.encode(s) : s; w(d.replace(/>>$/, `/Length ${u.length}>>`) + '\nstream\n'); w(u); w('\nendstream'); } else w(d); w('\nendobj\n'); };
    w('%PDF-1.5\n%\u00e4\u00f6\u00fc\n');
    const cat = ++id, tree = ++id, info = ++id, fonts = {};
    for (const f of ['r', 'b']) {
      const m = F[f], [t0, cid, desc, file, uni] = [++id, ++id, ++id, ++id, ++id], nm = 'MTICRM+LiberationSans' + (f === 'b' ? '-Bold' : ''); fonts[f] = t0;
      obj(t0, `<</Type/Font/Subtype/Type0/BaseFont/${nm}/Encoding/Identity-H/DescendantFonts[${cid} 0 R]/ToUnicode ${uni} 0 R>>`);
      obj(cid, `<</Type/Font/Subtype/CIDFontType2/BaseFont/${nm}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ${desc} 0 R/CIDToGIDMap/Identity/W[0[${m.w.join(' ')}]]>>`);
      obj(desc, `<</Type/FontDescriptor/FontName/${nm}/Flags 32/FontBBox[${m.bbox.join(' ')}]/ItalicAngle 0/Ascent ${m.asc}/Descent ${m.desc}/CapHeight ${m.cap}/StemV ${f === 'b' ? 140 : 80}/FontFile2 ${file} 0 R>>`);
      obj(file, `<</Filter/FlateDecode/Length1 ${m.len}>>`, m.data);
      const rev = new Map(); for (const [c, g] of Object.entries(m.m)) if (!rev.has(g)) rev.set(g, +c);
      const e = [...rev].filter(([g]) => this.used[f].has(g)), hx = v => v.toString(16).padStart(4, '0'); let cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange\n';
      for (let i = 0; i < e.length; i += 100) { const p = e.slice(i, i + 100); cm += `${p.length} beginbfchar\n${p.map(([g, c]) => `<${hx(g)}> <${hx(c)}>`).join('\n')}\nendbfchar\n`; }
      obj(uni, '<<>>', cm + 'endcmap CMapName currentdict /CMap defineresource pop end end');
    }
    const xo = this.images.map((im, i) => { const o = ++id; obj(o, `<</Type/XObject/Subtype/Image/Width ${im.w}/Height ${im.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode>>`, im.data); return `/I${i + 1} ${o} 0 R`; }).join('');
    const kids = this.pages.map(c => { const s = ++id, p = ++id; obj(s, '<<>>', c.join('\n') || ' '); obj(p, `<</Type/Page/Parent ${tree} 0 R/MediaBox[0 0 ${n(this.w)} ${n(this.h)}]/Resources<</Font<</r ${fonts.r} 0 R/b ${fonts.b} 0 R>>/XObject<<${xo}>>>>/Contents ${s} 0 R>>`); return p; });
    obj(tree, `<</Type/Pages/Count ${kids.length}/Kids[${kids.map(k => k + ' 0 R').join(' ')}]>>`);
    obj(cat, `<</Type/Catalog/Pages ${tree} 0 R/Lang(de-DE)/ViewerPreferences<</DisplayDocTitle true>>>>`);
    obj(info, `<</Title<feff${[...this.title].map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>/Producer(MTI Kundenkartei)>>`);
    const x = pos; w(`xref\n0 ${id + 1}\n0000000000 65535 f \n${offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${id + 1}/Root ${cat} 0 R/Info ${info} 0 R>>\nstartxref\n${x}\n%%EOF`);
    const all = new Uint8Array(pos); let p = 0; for (const u of parts) { all.set(u, p); p += u.length; } return all;
  }
}
