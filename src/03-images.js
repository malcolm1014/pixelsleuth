/* Image containers. XR.parseImage(bytes) returns:
   {format, width, height, parts:[{start,end,name,kind}], end, notes[], texts[], extra[], px?, ...}
   px = {w,h,depth,data(RGBA interleaved, native depth),alpha,index?}; end = where the picture really stops. */
{
  const L1 = XR.latin1;
  const MAXPX = 80e6;
  const png = d => {
    const im = { format: 'PNG', parts: [{ start: 0, end: 8, name: 'PNG signature', kind: 'header' }], notes: [], texts: [], extra: [], chunks: [], colour: '' };
    let p = 8, plte, trns; const idat = [];
    while (p + 12 <= d.length) {
      const len = XR.u32be(d, p), type = L1(d, p + 4, p + 8), s = p + 8, e = s + len;
      if (!/^[A-Za-z]{4}$/.test(type)) { im.notes.push({ id: 'structure', text: `Unreadable chunk at byte ${p}` }); break; }
      if (e + 4 > d.length) { im.notes.push({ id: 'cut', text: `The ${type} block is cut short` }); if (type === 'IDAT') idat.push(d.subarray(s)); p = d.length; break; }
      const c = { type, start: s, end: e, crcOk: XR.u32be(d, e) === XR.crc32(d, p + 4, e) }; im.chunks.push(c);
      if (!c.crcOk) im.notes.push({ id: 'crc', text: `Checksum of the ${type} block at byte ${p} is wrong` });
      im.parts.push({ start: p, end: e + 4, name: type + ' chunk', kind: type === 'IDAT' ? 'pixels' : /^(tEXt|zTXt|iTXt|eXIf|iCCP|tIME|caBX)$/.test(type) ? 'metadata' : 'header', type });
      const b = d.subarray(s, e);
      if (type === 'IHDR' && !im.width) { im.width = XR.u32be(b, 0); im.height = XR.u32be(b, 4); im.bits = b[8]; im.ct = b[9]; im.interlace = b[12]; }
      else if (type === 'PLTE') plte = b; else if (type === 'tRNS') trns = b; else if (type === 'IDAT') idat.push(b);
      else if (type === 'acTL') im.frames = XR.u32be(b, 0);
      else if (type === 'eXIf') im.exif = { start: s, end: e };
      else if (type === 'pHYs' && b[8] === 1) im.dpi = Math.round(XR.u32be(b, 0) * .0254);
      else if (type === 'tIME') im.modified = `${XR.u16be(b, 0)}-${String(b[2]).padStart(2, 0)}-${String(b[3]).padStart(2, 0)} ${String(b[4]).padStart(2, 0)}:${String(b[5]).padStart(2, 0)}`;
      else if (/^(tEXt|zTXt|iTXt)$/.test(type)) {
        const z = b.indexOf(0), key = L1(b, 0, z < 0 ? 0 : z); let v = '';
        if (type === 'tEXt') v = L1(b, z + 1); else if (type === 'zTXt') v = L1(XR.inflateZlib(b, z + 2, { maxOut: 1 << 24 }).out);
        else { const a = b.indexOf(0, z + 3), t = b.indexOf(0, a + 1), raw = b.subarray(t + 1); v = XR.utf8(b[z + 1] ? XR.inflateZlib(raw, 0, { maxOut: 1 << 24 }).out : raw); }
        im.texts.push({ key, value: v, where: type + ' block' });
      }
      p = e + 4; if (type === 'IEND') break;
    }
    im.end = p;
    if (!im.width || !im.height || !idat.length) return im;
    const nch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[im.ct], bpp = nch * im.bits, w = im.width, h = im.height;
    im.colour = { 0: 'greyscale', 2: 'full colour', 3: 'indexed palette', 4: 'greyscale with transparency', 6: 'full colour with transparency' }[im.ct] + `, ${im.bits} bits per channel`;
    if (!nch || w * h > MAXPX) { im.notes.push({ id: 'big', text: 'Too large to decode every pixel here' }); return im; }
    const passes = im.interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
    const dims = passes.map(([x, y, dx, dy]) => [Math.ceil((w - x) / dx), Math.ceil((h - y) / dy)]);
    const want = dims.reduce((n, [a, b]) => n + (a > 0 && b > 0 ? b * (1 + Math.ceil(a * bpp / 8)) : 0), 0);
    const z = XR.concat(idat), inf = XR.inflateZlib(z, 0, { maxOut: want + (1 << 24) }), raw = inf.out;
    if (inf.status !== 'ok') im.notes.push({ id: 'pixels', text: inf.status === 'bad' ? 'The compressed pixel data is damaged' : 'The pixel data ends early' });
    if (raw.length > want) im.extra.push({ name: 'extradata:imagedata', data: raw.slice(want), why: 'after the last row of pixels, inside the compressed picture data' });
    if (inf.status === 'ok' && inf.end < z.length) im.extra.push({ name: 'extradata:idat', data: z.slice(inf.end), why: 'after the compressed picture data, inside the PNG' });
    im.imagedata = raw;
    const px = im.bits === 16 ? new Uint16Array(w * h * 4) : new Uint8Array(w * h * 4), full = im.ct === 3 ? 255 : (1 << im.bits) - 1, index = im.ct === 3 ? new Uint8Array(w * h) : null;
    const bs = Math.max(1, bpp >> 3), pad = []; let q = 0;
    passes.forEach(([x0, y0, dx, dy], pi) => {
      const [pw, ph] = dims[pi]; if (pw <= 0 || ph <= 0) return; const rb = Math.ceil(pw * bpp / 8); let prev = new Uint8Array(rb);
      const spare = rb * 8 - pw * bpp;
      for (let y = 0; y < ph; y++) {
        const f = raw[q] || 0, row = new Uint8Array(rb); row.set(raw.subarray(q + 1, Math.min(raw.length, q + 1 + rb))); q += rb + 1;
        if (f === 1) for (let i = bs; i < rb; i++) row[i] += row[i - bs];
        else if (f === 2) for (let i = 0; i < rb; i++) row[i] += prev[i];
        else if (f === 3) for (let i = 0; i < rb; i++) row[i] += (i >= bs ? row[i - bs] : 0) + prev[i] >> 1;
        else if (f === 4) for (let i = 0; i < rb; i++) { const a = i >= bs ? row[i - bs] : 0, b = prev[i], c = i >= bs ? prev[i - bs] : 0, pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        if (spare) for (let i = 0; i < spare; i++) pad.push(row[rb - 1] >> (spare - 1 - i) & 1);
        for (let x = 0, o = ((y0 + y * dy) * w + x0) * 4; x < pw; x++, o += dx * 4) {
          const v = k => im.bits === 8 ? row[x * nch + k] : im.bits === 16 ? row[(x * nch + k) * 2] << 8 | row[(x * nch + k) * 2 + 1] : row[x * im.bits >> 3] >> (8 - im.bits - (x * im.bits & 7)) & full;
          let r, g, b, a = full;
          if (im.ct === 3) { const i = im.bits === 8 ? row[x] : row[x * im.bits >> 3] >> (8 - im.bits - (x * im.bits & 7)) & ((1 << im.bits) - 1); index[o >> 2] = i; r = plte ? plte[i * 3] : i; g = plte ? plte[i * 3 + 1] : i; b = plte ? plte[i * 3 + 2] : i; a = trns && i < trns.length ? trns[i] : 255; }
          else if (nch < 3) { r = g = b = v(0); if (nch === 2) a = v(1); } else { r = v(0); g = v(1); b = v(2); if (nch === 4) a = v(3); }
          px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a;
        }
        prev = row; if (pi === passes.length - 1 && y === ph - 1) im.lastRow = row;
      }
    });
    if (pad.some(x => x)) { const o = new Uint8Array(pad.length >> 3); pad.forEach((b, i) => { if (i >> 3 < o.length) o[i >> 3] |= b << (7 - (i & 7)); }); im.extra.push({ name: 'scanline extradata', data: o, why: 'in unused bits at the end of each row of pixels' }); }
    im.px = { w, h, depth: im.ct === 3 ? 8 : im.bits, data: px, alpha: nch === 2 || nch === 4 || !!trns, index }; return im;
  };

  const bmp = d => {
    const im = { format: 'BMP', notes: [], texts: [], extra: [], parts: [{ start: 0, end: 14, name: 'File header', kind: 'header' }] };
    const off = XR.u32le(d, 10), hs = XR.u32le(d, 14), v = o => XR.u32le(d, o) | 0;
    if (hs === 12) { im.width = XR.u16le(d, 18); im.height = XR.u16le(d, 20); im.bits = XR.u16le(d, 24); im.comp = 0; } else { im.width = v(18); im.height = v(22); im.bits = XR.u16le(d, 28); im.comp = XR.u32le(d, 30); }
    const top = im.height < 0; im.height = Math.abs(im.height); const { width: w, height: h, bits } = im, stride = (w * bits + 31 >> 5) * 4;
    im.colour = `${bits} bits per pixel`; im.parts.push({ start: 14, end: Math.min(off, d.length), name: 'Picture settings and palette', kind: 'header' });
    const pe = hs === 12 ? 3 : 4, po = 14 + hs, np = bits <= 8 ? (hs > 12 && XR.u32le(d, 46)) || 1 << bits : 0, hdrEnd = po + np * pe + (hs === 40 && im.comp === 3 ? 12 : 0);
    if (off > hdrEnd && off <= d.length && d.subarray(hdrEnd, off).some(x => x)) im.extra.push({ name: 'extradata:gap', data: d.slice(hdrEnd, off), offset: hdrEnd, why: 'in a gap between the header and the picture' });
    const size = im.comp === 0 || im.comp === 3 ? stride * h : XR.u32le(d, 34); im.end = Math.min(d.length, off + size); im.dataStart = off; im.stride = stride;
    im.parts.push({ start: off, end: im.end, name: 'Pixels', kind: 'pixels' });
    if (off + size > d.length) im.notes.push({ id: 'cut', text: 'The picture data ends early' });
    im.imagedata = d.subarray(off, im.end);
    if ((im.comp !== 0 && im.comp !== 3) || !w || !h || w * h > MAXPX || ![1, 4, 8, 16, 24, 32].includes(bits)) return im;
    const data = new Uint8Array(w * h * 4), index = bits <= 8 ? new Uint8Array(w * h) : null, used = w * bits, rowb = used + 7 >> 3, padB = []; let alpha = false;
    let m = [0x7c00, 0x3e0, 0x1f, 0]; if (bits === 32) m = [0xff0000, 0xff00, 0xff, 0]; if (im.comp === 3) m = [54, 58, 62].map(o => XR.u32le(d, o)).concat(hs >= 56 ? XR.u32le(d, 66) : 0);
    const mk = m.map(x => { if (!x) return null; let s = 0; while (!(x >>> s & 1)) s++; return [s, x >>> s]; });
    for (let y = 0; y < h; y++) {
      const ro = off + y * stride, vy = top ? y : h - 1 - y;
      for (let x = 0, o = vy * w * 4; x < w; x++, o += 4) {
        let r, g, b, a = 255;
        if (bits <= 8) { const i = d[ro + (x * bits >> 3)] >> (8 - bits - (x * bits & 7)) & ((1 << bits) - 1); index[o >> 2] = i; const e = po + i * pe; b = d[e]; g = d[e + 1]; r = d[e + 2]; }
        else if (bits === 24) { b = d[ro + x * 3]; g = d[ro + x * 3 + 1]; r = d[ro + x * 3 + 2]; }
        else { const q = bits === 16 ? XR.u16le(d, ro + x * 2) : XR.u32le(d, ro + x * 4), c = i => mk[i] ? q >>> mk[i][0] & mk[i][1] : 0;[r, g, b] = [c(0), c(1), c(2)]; if (mk[3]) { a = c(3); alpha = true; } else if (bits === 32) { a = d[ro + x * 4 + 3]; if (a) alpha = true; } }
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a;
      }
      for (let i = rowb; i < stride; i++) padB.push(d[ro + i] || 0);
    }
    if (padB.some(x => x)) im.extra.push({ name: 'scanline extradata', data: Uint8Array.from(padB), why: 'in the unused padding at the end of each row of pixels' });
    im.px = { w, h, depth: 8, data, alpha, index, native: bits >= 24 || bits <= 8 }; im.rows = { off, stride, count: h }; return im;
  };

  const gif = d => {
    const im = { format: 'GIF', notes: [], texts: [], extra: [], parts: [], width: XR.u16le(d, 6), height: XR.u16le(d, 8), frames: 0 };
    let p = 13, gct = null; if (d[10] & 128) { gct = p; p += 3 << (d[10] & 7) + 1; } im.parts.push({ start: 0, end: p, name: 'Header and palette', kind: 'header' });
    im.colour = `palette of up to ${2 << (d[10] & 7)} colours`;
    const sub = () => { const a = []; while (p < d.length && d[p]) { a.push(d.subarray(p + 1, p + 1 + d[p])); p += d[p] + 1; } p++; return XR.concat(a); };
    let done = false; while (p < d.length && !done) {
      const s = p, t = d[p++];
      if (t === 0x3b) { im.parts.push({ start: s, end: p, name: 'End marker', kind: 'header' }); done = true; }
      else if (t === 0x21) { const l = d[p++], b = sub(); if (l === 0xfe) im.texts.push({ key: 'Comment', value: L1(b), where: 'GIF comment' }); if (l === 1) im.texts.push({ key: 'Plain text', value: L1(b.subarray(12)), where: 'GIF text block' }); im.parts.push({ start: s, end: p, name: l === 0xfe ? 'Comment' : l === 0xff ? 'Application data' : 'Extension', kind: l === 0xf9 ? 'header' : 'metadata' }); }
      else if (t === 0x2c) {
        const x0 = XR.u16le(d, p), y0 = XR.u16le(d, p + 2), w = XR.u16le(d, p + 4), h = XR.u16le(d, p + 6), f = d[p + 8]; p += 9; let ct = gct; if (f & 128) { ct = p; p += 3 << (f & 7) + 1; }
        const min = d[p++], b = sub(); im.frames++; im.parts.push({ start: s, end: p, name: `Frame ${im.frames}`, kind: 'pixels' });
        if (im.frames === 1 && min <= 11 && ct !== null && w * h && im.width * im.height < MAXPX) {
          const idx = new Uint8Array(w * h), pre = new Uint16Array(4096), suf = new Uint8Array(4096), st = new Uint8Array(4097), clr = 1 << min; let sz = min + 1, next = clr + 2, old = -1, first = 0, n = 0, buf = 0, c = 0, q = 0;
          for (let i = 0; i < clr; i++) suf[i] = i;
          while (n < idx.length) {
            while (c < sz && q < b.length) { buf |= b[q++] << c; c += 8; } if (c < sz) break; let code = buf & (1 << sz) - 1; buf >>>= sz; c -= sz;
            if (code === clr) { sz = min + 1; next = clr + 2; old = -1; continue; } if (code === clr + 1) break;
            if (old < 0) { idx[n++] = first = suf[code]; old = code; continue; } const inc = code; let k = 0; if (code >= next) { if (code > next) break; st[k++] = first; code = old; }
            while (code > clr) { st[k++] = suf[code]; code = pre[code]; } first = suf[code]; st[k++] = first; while (k && n < idx.length) idx[n++] = st[--k];
            if (next < 4096) { pre[next] = old; suf[next++] = first; if (next === 1 << sz && sz < 12) sz++; } old = inc;
          }
          const W = im.width, H = im.height, data = new Uint8Array(W * H * 4), index = new Uint8Array(W * H), lace = []; if (f & 64) for (const [a, e] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = a; y < h; y += e) lace.push(y);
          for (let y = 0; y < h; y++) { const vy = (f & 64 ? lace[y] : y) + y0; if (vy < H) for (let x = 0; x < w && x + x0 < W; x++) { const o = vy * W + x + x0, i = idx[y * w + x]; index[o] = i; data.set([d[ct + i * 3], d[ct + i * 3 + 1], d[ct + i * 3 + 2], 255], o * 4); } }
          im.px = { w: W, h: H, depth: 8, data, alpha: false, index };
        }
      } else { im.notes.push({ id: 'structure', text: `Unexpected data at byte ${s}` }); p = s; break; }
    }
    im.end = Math.min(p, d.length); if (!done) im.notes.push({ id: 'cut', text: 'The GIF has no end marker' }); return im;
  };

  const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
  const APP = { 0xe0: 'JFIF header', 0xe1: 'Camera information (EXIF/XMP)', 0xe2: 'Colour profile', 0xed: 'Photoshop/IPTC information', 0xee: 'Adobe marker', 0xeb: 'Content credentials' };
  const jpeg = d => {
    const im = { format: 'JPEG', notes: [], texts: [], extra: [], parts: [{ start: 0, end: 2, name: 'Start marker', kind: 'header' }], segs: [], scans: [], qt: [] };
    let p = 2, eoi = false;
    while (p < d.length) {
      if (d[p] !== 0xff) { im.notes.push({ id: 'structure', text: `Unexpected data at byte ${p}` }); const n = d.indexOf(0xff, p); if (n < 0) { break; } im.parts.push({ start: p, end: n, name: 'Unexpected data', kind: 'odd' }); p = n; continue; }
      const m = d[p + 1]; if (m === 0xff) { p++; continue; } if (m === undefined) break; if (m === 0xd9) { im.parts.push({ start: p, end: p + 2, name: 'End marker', kind: 'header' }); p += 2; eoi = true; break; }
      if (m === 1 || m >= 0xd0 && m <= 0xd8 || m === 0) { p += 2; continue; }
      const len = XR.u16be(d, p + 2), s = p + 4, e = Math.min(d.length, p + 2 + len); if (len < 2) break; const seg = { m, at: p, start: s, end: e }; im.segs.push(seg);
      let name = APP[m] || (m >= 0xe0 && m < 0xf0 ? `Application data ${m - 0xe0}` : m === 0xfe ? 'Comment' : m === 0xdb ? 'Quality tables' : m === 0xc4 ? 'Decoding tables' : m === 0xda ? 'Pixels' : 'Picture settings'), kind = m >= 0xe0 && m < 0xf0 || m === 0xfe ? 'metadata' : m === 0xda ? 'pixels' : 'header';
      if (m === 0xe1 && XR.startsWith(d, 'Exif\0\0', s) && !im.exif) im.exif = { start: s + 6, end: e };
      if (m === 0xe1 && XR.startsWith(d, 'http://ns.adobe.com/xap/', s)) { const z = d.indexOf(0, s); im.xmp = (im.xmp || '') + XR.utf8(d.subarray(z + 1, e)); name = 'XMP information'; }
      if (m === 0xe2 && XR.startsWith(d, 'MPF\0', s)) { im.mpf = { start: s + 4, end: e }; name = 'Multi-picture index'; }
      if (m === 0xed) im.iptc = { start: s, end: e };
      if (m === 0xee && XR.startsWith(d, 'Adobe', s)) im.adobe = d[s + 11];
      if (m === 0xfe) im.texts.push({ key: 'Comment', value: XR.utf8(d.subarray(s, e)), where: 'JPEG comment' });
      if (m === 0xdb) for (let q = s; q < e;) { const pq = d[q] >> 4, t = new Uint16Array(64), id = d[q++] & 15; for (let i = 0; i < 64; i++) { t[ZZ[i]] = pq ? XR.u16be(d, q) : d[q]; q += pq + 1; } im.qt[id] = t; }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { im.sof = m; im.prec = d[s]; im.height = XR.u16be(d, s + 1); im.width = XR.u16be(d, s + 3); im.comps = []; for (let i = 0; i < d[s + 5]; i++) im.comps.push({ id: d[s + 6 + i * 3], h: d[s + 7 + i * 3] >> 4, v: d[s + 7 + i * 3] & 15, tq: d[s + 8 + i * 3] }); }
      p = e;
      if (m === 0xda) { const from = p; for (; p < d.length; p++) { p = d.indexOf(0xff, p); if (p < 0) { p = d.length; break; } const n = d[p + 1]; if (n !== 0 && !(n >= 0xd0 && n <= 0xd7) && n !== 0xff) break; } im.scans.push({ seg, start: from, end: p }); e === p || (seg.scanEnd = p); }
      im.parts.push({ start: seg.at, end: p, name, kind, m });
    }
    im.end = Math.min(p, d.length); if (!eoi) im.notes.push({ id: 'cut', text: 'The JPEG has no end marker, so it may be cut short' });
    im.progressive = im.sof === 0xc2; im.colour = im.comps ? (im.comps.length === 1 ? 'greyscale' : im.comps.length === 4 ? 'CMYK' : 'full colour') + (im.progressive ? ', progressive' : ', standard') : '';
    if (im.qt[0]) { let best = 100, err = 1e9; const std = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]; for (let q = 1; q <= 100; q++) { const sc = q < 50 ? 5000 / q : 200 - 2 * q; let s = 0; for (let i = 0; i < 64; i++) s += Math.abs(Math.min(255, Math.max(1, Math.floor((std[i] * sc + 50) / 100))) - im.qt[0][i]); if (s < err) { err = s; best = q; } } im.quality = best; }
    return im;
  };

  /* Decode JPEG to its raw frequency numbers (what steghide writes into). */
  XR.jpegCoefs = (d, im) => {
    if (im.coefs) return im.coefs; if (!im.comps || ![0xc0, 0xc1, 0xc2].includes(im.sof)) throw Error('This kind of JPEG is not supported');
    const hm = Math.max(...im.comps.map(c => c.h)), vm = Math.max(...im.comps.map(c => c.v)), mx = Math.ceil(im.width / 8 / hm), my = Math.ceil(im.height / 8 / vm);
    if (im.width * im.height > MAXPX) throw Error('This JPEG is too large to check here');
    const comps = im.comps.map(c => ({ ...c, bw: Math.ceil(im.width * c.h / (8 * hm)), bh: Math.ceil(im.height * c.v / (8 * vm)), sw: mx * c.h, sh: my * c.v, data: new Int16Array(mx * c.h * my * c.v * 64), pred: 0 }));
    const dc = [], ac = []; let ri = 0;
    const table = (counts, vals) => { const look = new Int32Array(65536).fill(-1); let code = 0, k = 0; for (let l = 1; l <= 16; l++) { for (let i = 0; i < counts[l - 1]; i++, k++) { const s = code << 16 - l; look.fill(l << 8 | vals[k], s, s + (1 << 16 - l)); code++; } code <<= 1; } return look; };
    for (const seg of im.segs) {
      const { m, start: s, end: e } = seg;
      if (m === 0xc4) for (let q = s; q < e;) { const t = d[q++], cn = d.subarray(q, q + 16), n = cn.reduce((a, b) => a + b, 0); (t >> 4 ? ac : dc)[t & 15] = table(cn, d.subarray(q + 16, q + 16 + n)); q += 16 + n; }
      if (m === 0xdd) ri = XR.u16be(d, s); if (m !== 0xda) continue;
      const n = d[s], sc = []; for (let i = 0; i < n; i++) { const c = comps.find(c => c.id === d[s + 1 + i * 2]); c.td = d[s + 2 + i * 2] >> 4; c.ta = d[s + 2 + i * 2] & 15; sc.push(c); }
      const ss = d[s + 1 + n * 2], se = d[s + 2 + n * 2], ah = d[s + 3 + n * 2] >> 4, al = d[s + 3 + n * 2] & 15, prog = im.sof === 0xc2; let p = e, buf = 0, cnt = 0, eob = 0;
      const fill = () => { while (cnt <= 16) { let b = 0; if (p < d.length) { b = d[p]; if (b === 0xff) { if (d[p + 1] === 0) p += 2; else b = 0; } else p++; } buf = buf << 8 | b; cnt += 8; } };
      const bits = k => { if (!k) return 0; fill(); cnt -= k; const v = buf >>> cnt & (1 << k) - 1; buf &= (1 << cnt) - 1; return v; };
      const huff = t => { fill(); const x = t[buf >>> cnt - 16 & 65535]; if (x < 0) throw Error('Damaged JPEG data'); cnt -= x >> 8; buf &= (1 << cnt) - 1; return x & 255; };
      const ext = k => { const v = bits(k); return k && v < 1 << k - 1 ? v - (1 << k) + 1 : v; };
      const block = (c, o) => {
        const D = c.data;
        if (!prog) { c.pred += ext(huff(dc[c.td])); D[o] = c.pred; for (let k = 1; k < 64; k++) { const rs = huff(ac[c.ta]), r = rs >> 4, z = rs & 15; if (!z) { if (r < 15) break; k += 15; continue; } k += r; D[o + ZZ[k & 63]] = ext(z); } return; }
        if (ss === 0) { if (!ah) { c.pred += ext(huff(dc[c.td])); D[o] = c.pred * (1 << al); } else if (bits(1)) D[o] |= 1 << al; return; }
        if (!ah) { if (eob) { eob--; return; } for (let k = ss; k <= se; k++) { const rs = huff(ac[c.ta]), r = rs >> 4, z = rs & 15; if (!z) { if (r < 15) { eob = (1 << r) - 1 + bits(r); break; } k += 15; continue; } k += r; D[o + ZZ[k & 63]] = ext(z) * (1 << al); } return; }
        const p1 = 1 << al; let k = ss; const refine = i => { if (bits(1) && !(Math.abs(D[i]) & p1)) D[i] += D[i] >= 0 ? p1 : -p1; };
        if (!eob) for (; k <= se; k++) {
          const rs = huff(ac[c.ta]); let r = rs >> 4, v = 0; if (rs & 15) v = bits(1) ? p1 : -p1; else if (r < 15) { eob = (1 << r) + bits(r); break; }
          for (; k <= se; k++) { const i = o + ZZ[k]; if (D[i]) refine(i); else { if (!r) { if (v) D[i] = v; break; } r--; } }
        }
        if (eob) { for (; k <= se; k++) { const i = o + ZZ[k]; if (D[i]) refine(i); } eob--; }
      };
      const single = n === 1, W = single ? sc[0].bw : mx, H = single ? sc[0].bh : my; for (const c of sc) c.pred = 0;
      for (let u = 0, N = W * H; u < N; u++) {
        if (ri && u && u % ri === 0) { cnt = buf = eob = 0; for (const c of sc) c.pred = 0; while (p < d.length - 1 && !(d[p] === 0xff && d[p + 1] >= 0xd0 && d[p + 1] <= 0xd7)) p++; p += 2; }
        const x = u % W, y = u / W | 0; if (single) block(sc[0], (y * sc[0].sw + x) * 64); else for (const c of sc) for (let j = 0; j < c.v; j++) for (let i = 0; i < c.h; i++) block(c, ((y * c.v + j) * c.sw + x * c.h + i) * 64);
      }
    }
    return im.coefs = comps;
  };

  /* Write a JPEG back out from (changed) frequency numbers, keeping its other segments. */
  XR.jpegWrite = (d, im, comps) => {
    const hm = Math.max(...comps.map(c => c.h)), vm = Math.max(...comps.map(c => c.v)), mx = Math.ceil(im.width / 8 / hm), my = Math.ceil(im.height / 8 / vm);
    if (im.prec !== 8) throw Error('Only 8-bit JPEGs can hold a message');
    const walk = (onDC, onAC) => {
      const pred = comps.map(() => 0), one = comps.length === 1, W = one ? comps[0].bw : mx, H = one ? comps[0].bh : my;
      const blk = (c, ci, o) => { const D = c.data, t = ci ? 1 : 0, diff = D[o] - pred[ci]; pred[ci] = D[o]; onDC(t, diff); let run = 0; for (let k = 1; k < 64; k++) { const v = D[o + ZZ[k]]; if (!v) { run++; continue; } while (run > 15) { onAC(t, 0xf0, 0); run -= 16; } onAC(t, run, v); run = 0; } if (run) onAC(t, 0, 0); };
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (one) blk(comps[0], 0, (y * comps[0].sw + x) * 64); else comps.forEach((c, ci) => { for (let j = 0; j < c.v; j++) for (let i = 0; i < c.h; i++) blk(c, ci, ((y * c.v + j) * c.sw + x * c.h + i) * 64); });
    };
    const sz = v => 32 - Math.clz32(Math.abs(v)), fd = [new Uint32Array(257), new Uint32Array(257)], fa = [new Uint32Array(257), new Uint32Array(257)];
    walk((t, v) => fd[t][sz(v)]++, (t, r, v) => fa[t][v ? r << 4 | sz(v) : r]++);
    const make = f0 => { /* JPEG Annex K.2 */
      const f = Float64Array.from(f0), size = new Uint8Array(257), next = new Int16Array(257).fill(-1), cn = new Uint8Array(300); f[256] = 1;
      for (; ;) { let a = -1, b = -1; for (let i = 0; i < 257; i++) if (f[i] && (a < 0 || f[i] <= f[a])) a = i; for (let i = 0; i < 257; i++) if (f[i] && i !== a && (b < 0 || f[i] <= f[b])) b = i; if (b < 0) break; f[a] += f[b]; f[b] = 0; for (; ;) { size[a]++; if (next[a] < 0) break; a = next[a]; } next[a] = b; for (; ;) { size[b]++; if (next[b] < 0) break; b = next[b]; } }
      for (let i = 0; i < 257; i++) if (size[i]) cn[size[i]]++;
      for (let i = 299; i > 16; i--) while (cn[i]) { let j = i - 2; while (!cn[j]) j--; cn[i] -= 2; cn[i - 1]++; cn[j + 1] += 2; cn[j]--; }
      let i = 16; while (i && !cn[i]) i--; if (i) cn[i]--; const vals = []; for (let l = 1; l < 257; l++) for (let j = 0; j < 256; j++) if (size[j] === l) vals.push(j);
      const code = {}, counts = cn.slice(1, 17); let c = 0, k = 0; for (let l = 1; l <= 16; l++) { for (let j = 0; j < counts[l - 1]; j++) code[vals[k++]] = [c++, l]; c <<= 1; } return { counts, vals, code };
    };
    const multi = comps.length > 1, td = [make(fd[0]), multi ? make(fd[1]) : null], ta = [make(fa[0]), multi ? make(fa[1]) : null];
    let out = new Uint8Array(d.length * 2 + 65536), n = 0, buf = 0, cnt = 0; const put = (c, l) => { while (l > 0) { const k = Math.min(l, 8 - cnt); buf = buf << k | c >>> l - k & (1 << k) - 1; cnt += k; l -= k; if (cnt === 8) { if (n + 2 > out.length) { const o = new Uint8Array(out.length * 2); o.set(out); out = o; } out[n++] = buf; if (buf === 255) out[n++] = 0; buf = cnt = 0; } } };
    const val = (v, k) => put(v < 0 ? v + (1 << k) - 1 : v, k);
    walk((t, v) => { const k = sz(v), h = td[t].code[k]; put(h[0], h[1]); val(v, k); }, (t, r, v) => { const k = v ? sz(v) : 0, h = ta[t].code[v ? r << 4 | k : r]; put(h[0], h[1]); if (k) val(v, k); });
    if (cnt) put((1 << 8 - cnt) - 1, 8 - cnt);
    const seg = (m, b) => Uint8Array.from([0xff, m, b.length + 2 >> 8, b.length + 2 & 255, ...b]), list = [Uint8Array.of(0xff, 0xd8)];
    for (const s of im.segs) if (!(s.m >= 0xc0 && s.m <= 0xcf) && s.m !== 0xda && s.m !== 0xdd) list.push(d.subarray(s.at, s.end));
    list.push(seg(0xc0, [8, im.height >> 8, im.height & 255, im.width >> 8, im.width & 255, comps.length, ...comps.flatMap(c => [c.id, c.h << 4 | c.v, c.tq])]));
    for (let t = 0; t < (multi ? 2 : 1); t++) { list.push(seg(0xc4, [t, ...td[t].counts, ...td[t].vals]), seg(0xc4, [16 | t, ...ta[t].counts, ...ta[t].vals])); }
    list.push(seg(0xda, [comps.length, ...comps.flatMap((c, i) => [c.id, i ? 0x11 : 0]), 0, 63, 0]), out.subarray(0, n), Uint8Array.of(0xff, 0xd9)); return XR.concat(list);
  };

  const riff = d => {
    const im = { format: 'WebP', notes: [], texts: [], extra: [], parts: [{ start: 0, end: 12, name: 'WebP header', kind: 'header' }], end: Math.min(d.length, 8 + XR.u32le(d, 4) + (XR.u32le(d, 4) & 1)), frames: 0 }; let p = 12;
    while (p + 8 <= im.end) {
      const t = L1(d, p, p + 4), len = XR.u32le(d, p + 4), s = p + 8, e = Math.min(d.length, s + len);
      if (t === 'VP8X') { im.width = 1 + (XR.u32le(d, s + 4) & 0xffffff); im.height = 1 + (XR.u32le(d, s + 7) & 0xffffff); }
      if (t === 'VP8 ' && !im.width) { im.width = XR.u16le(d, s + 6) & 0x3fff; im.height = XR.u16le(d, s + 8) & 0x3fff; } if (t === 'VP8L') { im.lossless = true; if (!im.width) { const v = XR.u32le(d, s + 1); im.width = 1 + (v & 0x3fff); im.height = 1 + (v >>> 14 & 0x3fff); } }
      if (t === 'EXIF') im.exif = { start: s + (XR.startsWith(d, 'Exif\0\0', s) ? 6 : 0), end: e }; if (t === 'XMP ') im.xmp = XR.utf8(d.subarray(s, e)); if (t === 'ANMF') im.frames++;
      im.parts.push({ start: p, end: e + (len & 1), name: t.trim() + ' block', kind: /^VP8 |VP8L|ANMF|ALPH/.test(t) ? 'pixels' : /EXIF|XMP|ICCP|C2PA/.test(t) ? 'metadata' : /VP8X|ANIM/.test(t) ? 'header' : 'odd' }); p = e + (len & 1);
    }
    im.colour = im.lossless ? 'lossless' : 'lossy'; return im;
  };
  const boxes = d => {
    const brand = L1(d, 8, 12), im = { format: /avi/.test(brand) ? 'AVIF' : 'HEIC', notes: [], texts: [], extra: [], parts: [] }; let p = 0;
    while (p + 8 <= d.length) { let n = XR.u32be(d, p); const t = L1(d, p + 4, p + 8); if (!/^[\w ]{4}$/.test(t)) break; if (n === 1) n = XR.u32be(d, p + 8) * 4294967296 + XR.u32be(d, p + 12); if (n === 0) n = d.length - p; if (n < 8) break; im.parts.push({ start: p, end: Math.min(d.length, p + n), name: t + ' box', kind: t === 'mdat' ? 'pixels' : 'header' }); p = Math.min(d.length, p + n); }
    im.end = p; const i = XR.indexOf(d, 'ispe'); if (i > 0) { let b = 0; for (let q = i; q > 0; q = XR.indexOf(d, 'ispe', q + 4)) { const w = XR.u32be(d, q + 8), h = XR.u32be(d, q + 12); if (w * h > b) { b = w * h; im.width = w; im.height = h; } } }
    const e = XR.indexOf(d, 'Exif\0\0'); if (e > 0) im.exif = { start: e + 6, end: d.length }; const x = XR.indexOf(d, '<x:xmpmeta'), y = XR.indexOf(d, '</x:xmpmeta>'); if (x > 0 && y > x) im.xmp = XR.utf8(d.subarray(x, y + 12)); return im;
  };
  XR.sniff = d => XR.startsWith(d, '\x89PNG\r\n\x1a\n') ? 'PNG' : XR.startsWith(d, '\xff\xd8\xff') ? 'JPEG' : /^GIF8[79]a/.test(L1(d, 0, Math.min(6, d.length))) ? 'GIF' : XR.startsWith(d, 'BM') && d.length > 26 && [12, 40, 52, 56, 64, 108, 124].includes(XR.u32le(d, 14)) ? 'BMP' : XR.startsWith(d, 'RIFF') && XR.startsWith(d, 'WEBP', 8) ? 'WebP' : XR.startsWith(d, 'ftyp', 4) && /hei|hev|mif|msf|avi/.test(L1(d, 8, 12)) ? 'HEIF' : XR.startsWith(d, 'II*\0') || XR.startsWith(d, 'MM\0*') ? 'TIFF' : XR.startsWith(d, '\0\0\x01\0') ? 'ICO' : null;
  XR.parseImage = d => {
    const t = XR.sniff(d), f = { PNG: png, JPEG: jpeg, GIF: gif, BMP: bmp, WebP: riff, HEIF: boxes }[t]; if (f) return f(d);
    const im = { format: t, notes: [], texts: [], extra: [], parts: [{ start: 0, end: d.length, name: t ? 'Whole file' : 'Unknown data', kind: t ? 'pixels' : 'odd' }], end: d.length };
    if (t === 'TIFF') im.exif = { start: 0, end: d.length }; if (t === 'ICO') { im.width = d[6] || 256; im.height = d[7] || 256; } return im;
  };
  XR.toBMP = px => {
    const st = px.w * 3 + 3 & ~3, out = new Uint8Array(54 + st * px.h), v = new DataView(out.buffer), sh = px.depth - 8; out[0] = 66; out[1] = 77; v.setUint32(2, out.length, true); v.setUint32(10, 54, true); v.setUint32(14, 40, true); v.setInt32(18, px.w, true); v.setInt32(22, px.h, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, st * px.h, true);
    const c = x => sh > 0 ? x >> sh : sh < 0 ? Math.round(x * 255 / ((1 << px.depth) - 1)) : x;
    for (let y = 0; y < px.h; y++) for (let x = 0; x < px.w; x++) { const s = (y * px.w + x) * 4, o = 54 + (px.h - 1 - y) * st + x * 3; out[o] = c(px.data[s + 2]); out[o + 1] = c(px.data[s + 1]); out[o + 2] = c(px.data[s]); } return out;
  };
}
