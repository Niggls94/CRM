/* Schlanker ZIP-Schreiber ohne Kompression. Teile werden als Blob abgelegt, damit große Exporte den iPad-Speicher schonen. */
const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = u => { let c = ~0; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
const enc = new TextEncoder();
export class Zip {
  parts = []; dir = []; off = 0; names = new Set();
  add(name, data) {
    const u = typeof data === 'string' ? enc.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
    let n = name; for (let i = 2; this.names.has(n.toLowerCase()); i++) n = name.replace(/(\.[^./]+)?$/, ` ${i}$1`);
    this.names.add(n.toLowerCase());
    const nb = enc.encode(n), d = new Date(), c = crc(u);
    const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
    const head = (sig, central) => {
      const b = new DataView(new ArrayBuffer(central ? 46 : 30)); let p = 0;
      const w2 = v => { b.setUint16(p, v, true); p += 2; }, w4 = v => { b.setUint32(p, v, true); p += 4; };
      w4(sig); if (central) w2(20); w2(20); w2(0x800); w2(0); w2(time); w2(date); w4(c); w4(u.length); w4(u.length); w2(nb.length); w2(0);
      if (central) { w2(0); w2(0); w2(0); w4(0); w4(this.off); }
      return new Uint8Array(b.buffer);
    };
    this.dir.push(head(0x02014b50, true), nb);
    this.parts.push(new Blob([head(0x04034b50), nb, u]));
    this.off += 30 + nb.length + u.length;
    if (this.off > 3.9e9) throw new Error('Der Export ist größer als 4 GB. Bitte nach Gebiet aufteilen.');
  }
  blob(type = 'application/zip') {
    const n = this.dir.length / 2, size = this.dir.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, n, true); e.setUint16(10, n, true); e.setUint32(12, size, true); e.setUint32(16, this.off, true);
    return new Blob([...this.parts, ...this.dir, e.buffer], { type });
  }
}
