/* Camera and editing details (EXIF, XMP, IPTC), file sizes, ZIP contents. */
{
  const TAG = { 0x10e: 'description', 0x10f: 'make', 0x110: 'model', 0x112: 'orientation', 0x131: 'software', 0x132: 'modified', 0x13b: 'artist', 0x8298: 'copyright', 0x829a: 'exposure', 0x829d: 'aperture', 0x8827: 'iso', 0x9003: 'taken', 0x9004: 'digitised', 0x9010: 'zone', 0x9209: 'flash', 0x920a: 'focal', 0x9286: 'userComment', 0xa405: 'focal35', 0xa430: 'owner', 0xa431: 'serial', 0xa433: 'lensMake', 0xa434: 'lens', 0x9c9b: 'xpTitle', 0x9c9c: 'xpComment', 0x9c9d: 'xpAuthor', 0x9c9e: 'xpKeywords', 0x9c9f: 'xpSubject' };
  XR.readExif = (d, at) => {
    const b = d.subarray(at.start, at.end), le = b[0] === 0x49, u2 = o => le ? XR.u16le(b, o) : XR.u16be(b, o), u4 = o => le ? XR.u32le(b, o) : XR.u32be(b, o), R = { all: [] }, seen = new Set();
    if (u2(2) !== 42) return null; const SZ = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
    const val = o => { const t = u2(o + 2), n = u4(o + 4), len = (SZ[t] || 1) * n, p = len > 4 ? u4(o + 8) : o + 8; if (p + len > b.length || n > 1e6) return null; if (t === 2) return XR.utf8(b.subarray(p, p + n)).replace(/\0[\s\S]*$/, '').trim(); if (t === 7 || t === 1) return b.slice(p, p + n); const a = []; for (let i = 0; i < Math.min(n, 64); i++) { const q = p + i * SZ[t]; a.push(t === 3 ? u2(q) : t === 4 ? u4(q) : t === 9 ? u4(q) | 0 : t === 5 ? u4(q) / (u4(q + 4) || 1) : t === 10 ? (u4(q) | 0) / ((u4(q + 4) | 0) || 1) : t === 8 ? u2(q) << 16 >> 16 : b[q]); } return a.length === 1 ? a[0] : a; };
    const walk = (o, dir) => {
      if (!o || seen.has(o) || o + 2 > b.length) return; seen.add(o); const n = u2(o); if (n > 500) return;
      for (let i = 0, e = o + 2; i < n && e + 12 <= b.length; i++, e += 12) {
        const tag = u2(e), v = val(e); if (v === null) continue;
        if (tag === 0x8769) { walk(v, 'exif'); continue; } if (tag === 0x8825) { walk(v, 'gps'); continue; } if (dir === 'thumb') { if (tag === 0x201) R.tOff = v; if (tag === 0x202) R.tLen = v; continue; }
        if (dir === 'gps') { R.gps = R.gps || {}; R.gps[tag] = v; continue; }
        const k = TAG[tag]; if (k) R[k] = /^xp/.test(k) ? new TextDecoder('utf-16le').decode(v).replace(/\0+$/, '') : k === 'userComment' ? (XR.startsWith(v, 'UNICODE') ? new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(v.subarray(8)) : XR.utf8(v.subarray(8))).replace(/\0/g, '').trim() : v;
        if (dir === 'main') { if (tag === 0x100) R.w = v; if (tag === 0x101) R.h = v; } R.all.push([k || '0x' + tag.toString(16), v instanceof Uint8Array ? `(${v.length} bytes)` : String(v).slice(0, 300)]);
      } if (dir === 'main') { const nx = u4(o + 2 + n * 12); if (nx) walk(nx, 'thumb'); }
    }; walk(u4(4), 'main');
    if (R.tOff && R.tLen && R.tOff + R.tLen <= b.length) R.thumb = { start: at.start + R.tOff, end: at.start + R.tOff + R.tLen };
    if (R.gps && Array.isArray(R.gps[2]) && Array.isArray(R.gps[4])) { const f = (a, r, neg) => (a[0] + a[1] / 60 + a[2] / 3600) * (r === neg ? -1 : 1), la = f(R.gps[2], R.gps[1], 'S'), lo = f(R.gps[4], R.gps[3], 'W'); if (isFinite(la) && isFinite(lo) && (la || lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) R.place = { lat: +la.toFixed(6), lon: +lo.toFixed(6), alt: typeof R.gps[6] === 'number' ? Math.round(R.gps[6]) : null }; } return R;
  };
  XR.readXmp = x => { const g = n => { const m = x.match(new RegExp(`${n}="([^"]*)"`)) || x.match(new RegExp(`<${n}[^>]*>\\s*(?:<rdf:\\w+>\\s*<rdf:li[^>]*>)?([^<]+)`)); return m ? m[1].trim() : null; }; return { tool: g('xmp:CreatorTool'), created: g('xmp:CreateDate'), modified: g('xmp:ModifyDate'), creator: g('dc:creator'), title: g('dc:title'), description: g('dc:description'), rights: g('dc:rights'), source: g('Iptc4xmpExt:DigitalSourceType') || g('digitalSourceType'), motion: /MotionPhoto="1"|MicroVideo="1"/.test(x), edits: (x.match(/stEvt:action/g) || []).length }; };
  XR.readIptc = (d, at) => { const N = { 5: 'title', 25: 'keywords', 55: 'date', 80: 'author', 90: 'city', 101: 'country', 105: 'headline', 110: 'credit', 116: 'copyright', 120: 'caption' }, o = {}; for (let p = at.start; p + 5 < at.end; p++) if (d[p] === 0x1c && d[p + 1] === 2) { const n = XR.u16be(d, p + 3), k = N[d[p + 2]]; if (n < 0x8000 && p + 5 + n <= at.end) { if (k) o[k] = (o[k] ? o[k] + ', ' : '') + XR.utf8(d.subarray(p + 5, p + 5 + n)); p += 4 + n; } } return o; };

  XR.zipList = (b, start = 0) => {
    const e = XR.lastIndexOf(b, 'PK\x05\x06'), out = [];
    if (e >= start) { const n = XR.u16le(b, e + 10), cs = XR.u32le(b, e + 12), co = XR.u32le(b, e + 16), real = e - cs, base = real - co; let p = real; for (let i = 0; i < n && p + 46 <= b.length && XR.startsWith(b, 'PK\x01\x02', p); i++) { const nl = XR.u16le(b, p + 28), xl = XR.u16le(b, p + 30), cl = XR.u16le(b, p + 32); out.push({ name: XR.utf8(b.subarray(p + 46, p + 46 + nl)), method: XR.u16le(b, p + 10), locked: !!(b[p + 8] & 1), csize: XR.u32le(b, p + 20), size: XR.u32le(b, p + 24), at: base + XR.u32le(b, p + 42) }); p += 46 + nl + xl + cl; } if (out.length) return out; }
    for (let p = start; p + 30 < b.length && XR.startsWith(b, 'PK\x03\x04', p);) { const nl = XR.u16le(b, p + 26), xl = XR.u16le(b, p + 28), cs = XR.u32le(b, p + 18); out.push({ name: XR.utf8(b.subarray(p + 30, p + 30 + nl)), method: XR.u16le(b, p + 8), locked: !!(b[p + 6] & 1), csize: cs, size: XR.u32le(b, p + 22), at: p }); if (b[p + 6] & 8) break; p += 30 + nl + xl + cs; } return out;
  };
  XR.zipRead = (b, f) => { if (f.locked) throw Error('This item is locked with a password'); const s = f.at + 30 + XR.u16le(b, f.at + 26) + XR.u16le(b, f.at + 28); if (f.method === 0) return b.slice(s, s + f.csize); if (f.method !== 8) throw Error('This item uses a compression type that can’t be opened here'); const r = XR.inflateRaw(b, s, { maxOut: 1 << 28 }); if (r.status !== 'ok') throw Error('This item is damaged'); return r.out; };
  XR.tarList = b => { const out = []; let p = 0; while (p + 512 <= b.length && XR.startsWith(b, 'ustar', p + 257)) { const n = parseInt(XR.latin1(b, p + 124, p + 136).replace(/\0.*$/s, '').trim() || '0', 8); if (isNaN(n)) break; out.push({ name: XR.latin1(b, p, p + 100).replace(/\0.*$/s, ''), size: n, tar: [p + 512, p + 512 + n] }); p += 512 * (1 + Math.ceil(n / 512)); } return out; };

  /* True length of a file that starts at o, or 0 if it can't be worked out. */
  XR.fileSize = (d, o) => {
    const b = d.subarray(o), at = s => XR.startsWith(b, s), ok = n => n > 0 && n <= b.length ? n : 0;
    try {
      const img = XR.sniff(b); if (img && !['TIFF', 'ICO', 'HEIF'].includes(img)) { const q = b.length > 6e7 ? b.subarray(0, 6e7) : b; if (img === 'BMP') { const n = XR.u32le(b, 2); return ok(n) || ok(XR.u32le(b, 10) + (Math.abs(XR.u32le(b, 18) * XR.u16le(b, 28) + 31) >> 5) * 4 * Math.abs(XR.u32le(b, 22) | 0)); } if (img === 'PNG') { let p = 8; while (p + 12 <= q.length) { const n = XR.u32be(q, p), t = XR.latin1(q, p + 4, p + 8); p += n + 12; if (t === 'IEND') return ok(p); } return 0; } return ok(XR.parseImage(q).end); }
      if (at('PK\x03\x04')) { const e = XR.indexOf(b, 'PK\x05\x06'); return e < 0 ? 0 : ok(e + 22 + XR.u16le(b, e + 20)); }
      if (at('7z\xbc\xaf\x27\x1c')) return ok(32 + XR.u32le(b, 12) + XR.u32le(b, 16) * 4294967296 + XR.u32le(b, 20)); if (at('\x1f\x8b')) { const r = XR.gunzip(b, 0, { maxOut: 1 << 26 }); return r.status === 'ok' ? ok(r.end) : 0; }
      if (at('%PDF')) { const e = XR.lastIndexOf(b, '%%EOF'); return e < 0 ? 0 : ok(Math.min(b.length, e + 5 + (b[e + 5] === 13 ? 1 : 0) + (b[e + 5] === 10 || b[e + 6] === 10 ? 1 : 0))); }
      if (at('RIFF')) return ok(8 + XR.u32le(b, 4)); if (b[0] === 0x78) { const r = XR.inflateZlib(b, 0, { maxOut: 1 << 26 }); return r.status === 'ok' ? ok(r.end) : 0; }
      if (at('\x7fELF')) { const L = b[4] === 2, le = b[5] === 1; if (!le) return 0; const so = L ? XR.u32le(b, 40) : XR.u32le(b, 32), n = XR.u16le(b, L ? 60 : 48); return ok(so + n * (L ? 64 : 40)); }
      if (XR.startsWith(b, 'ustar', 257)) { const t = XR.tarList(b); return t.length ? ok(Math.min(b.length, t[t.length - 1].tar[0] + Math.ceil(t[t.length - 1].size / 512) * 512 + 1024)) : 0; }
    } catch (e) { } return 0;
  };
  /* Open one layer: returns [{name, bytes|error, size}] for containers, or null. */
  XR.unpack = b => {
    if (XR.startsWith(b, 'PK\x03\x04')) return XR.zipList(b).map(f => { try { return { name: f.name, size: f.size, locked: f.locked, bytes: f.name.endsWith('/') ? null : XR.zipRead(b, f) }; } catch (e) { return { name: f.name, size: f.size, locked: f.locked, error: e.message }; } });
    if (XR.startsWith(b, 'ustar', 257)) return XR.tarList(b).map(f => ({ name: f.name, size: f.size, bytes: b.slice(...f.tar) }));
    if (XR.startsWith(b, '\x1f\x8b')) { const r = XR.gunzip(b, 0, { maxOut: 1 << 28 }); return r.status === 'bad' ? null : [{ name: r.name || 'unpacked', size: r.out.length, bytes: r.out }]; }
    if (b[0] === 0x78 && XR.u16be(b, 0) % 31 === 0) { const r = XR.inflateZlib(b, 0, { maxOut: 1 << 28 }); return r.status === 'bad' || !r.out.length ? null : [{ name: 'unpacked', size: r.out.length, bytes: r.out }]; }
    if (b[0] === 0x5d) { const r = XR.unlzma(b, 0, { maxOut: 1 << 26 }); return r.status === 'ok' ? [{ name: 'unpacked', size: r.out.length, bytes: r.out }] : null; } return null;
  };
}
