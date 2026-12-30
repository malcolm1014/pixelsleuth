/* Byte helpers, checksums and decompressors. No dependencies. */
XR.latin1 = (b, s = 0, e = b.length) => {
  let out = '';
  for (let i = s; i < e; i += 8192) out += String.fromCharCode.apply(null, b.subarray(i, Math.min(e, i + 8192)));
  return out;
};
XR.bytes = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };
XR.utf8 = b => new TextDecoder('utf-8', { fatal: false }).decode(b);
XR.u16le = (b, o) => b[o] | b[o + 1] << 8;
XR.u16be = (b, o) => b[o] << 8 | b[o + 1];
XR.u32le = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
XR.u32be = (b, o) => (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0;
XR.concat = list => {
  const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
  let p = 0; for (const x of list) { out.set(x, p); p += x.length; }
  return out;
};
XR.startsWith = (b, sig, o = 0) => { for (let i = 0; i < sig.length; i++) if (b[o + i] !== sig.charCodeAt(i)) return false; return true; };
XR.indexOf = (b, sig, from = 0, end = b.length) => {
  const c0 = sig.charCodeAt(0);
  for (let i = b.indexOf(c0, from); i !== -1 && i + sig.length <= end; i = b.indexOf(c0, i + 1)) if (XR.startsWith(b, sig, i)) return i;
  return -1;
};
XR.lastIndexOf = (b, sig, from = b.length - sig.length) => { for (let i = from; i >= 0; i--) if (XR.startsWith(b, sig, i)) return i; return -1; };

{
  const T = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[i] = c >>> 0; }
  XR.crc32 = (b, s = 0, e = b.length, init = 0xFFFFFFFF) => { let c = init; for (let i = s; i < e; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
}

XR.md5 = msg => {
  const K = XR.md5.K || (XR.md5.K = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0));
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const n = msg.length, len = ((n + 8 >> 6) + 1) * 64, m = new Uint8Array(len);
  m.set(msg); m[n] = 128;
  new DataView(m.buffer).setUint32(len - 8, (n * 8) >>> 0, true);
  new DataView(m.buffer).setUint32(len - 4, Math.floor(n / 536870912), true);
  const w = new Int32Array(m.buffer);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  for (let o = 0; o < w.length; o += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g; const r = i >> 4;
      if (r === 0) { f = b & c | ~b & d; g = i; } else if (r === 1) { f = d & b | ~d & c; g = (5 * i + 1) & 15; }
      else if (r === 2) { f = b ^ c ^ d; g = (3 * i + 5) & 15; } else { f = c ^ (b | ~d); g = (7 * i) & 15; }
      f = (f + a + K[i] + w[o + g]) | 0; a = d; d = c; c = b;
      const s = S[r * 4 + (i & 3)]; b = (b + (f << s | f >>> (32 - s))) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  return new Uint8Array(new Int32Array([a0, b0, c0, d0]).buffer);
};
XR.hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

/* Inflate. Returns {out, end, status}: 'ok', 'truncated' (ran out of input or hit maxOut) or 'bad'. */
{
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CL = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  const build = lens => {
    const count = new Uint16Array(16), symbol = new Uint16Array(lens.length), offs = new Uint16Array(16);
    for (const l of lens) count[l]++;
    let left = 1; const used = lens.length - count[0]; count[0] = 0;
    for (let i = 1; i < 16; i++) { left = left * 2 - count[i]; if (left < 0) return null; }
    for (let i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
    for (let i = 0; i < lens.length; i++) if (lens[i]) symbol[offs[lens[i]]++] = i;
    return { count, symbol, left, used };
  };
  const FL = new Uint8Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280), FD = new Uint8Array(30).fill(5);
  const EOFS = { t: 1 }, BAD = { b: 1 }, FULL = { f: 1 };
  let fixed;
  XR.inflateRaw = (src, pos = 0, opt = {}) => {
    const stop = opt.stop ?? src.length, maxOut = opt.maxOut ?? 1 << 29;
    let out = new Uint8Array(Math.min(maxOut, Math.max(1024, (stop - pos) * 4))), n = 0, buf = 0, cnt = 0, status = 'ok';
    const need = k => { if (n + k > maxOut) throw FULL; if (n + k > out.length) { const o = new Uint8Array(Math.min(maxOut, Math.max(out.length * 2, n + k))); o.set(out.subarray(0, n)); out = o; } };
    const bits = k => { while (cnt < k) { if (pos >= stop) throw EOFS; buf |= src[pos++] << cnt; cnt += 8; } const v = buf & ((1 << k) - 1); buf >>>= k; cnt -= k; return v; };
    const sym = h => {
      let code = 0, first = 0, idx = 0;
      for (let l = 1; l < 16; l++) {
        if (!cnt) { if (pos >= stop) throw EOFS; buf = src[pos++]; cnt = 8; }
        code |= buf & 1; buf >>>= 1; cnt--;
        const c = h.count[l]; if (code - c < first) return h.symbol[idx + code - first];
        idx += c; first = (first + c) << 1; code <<= 1;
      }
      throw BAD;
    };
    try {
      for (let last = 0; !last;) {
        last = bits(1); const type = bits(2);
        if (type === 0) {
          buf = cnt = 0; if (pos + 4 > stop) throw EOFS;
          const len = XR.u16le(src, pos); if ((len ^ 0xffff) !== XR.u16le(src, pos + 2)) throw BAD;
          pos += 4; const k = Math.min(len, stop - pos); need(k); out.set(src.subarray(pos, pos + k), n); n += k; pos += k; if (k < len) throw EOFS;
        } else if (type < 3) {
          let L, D;
          if (type === 1) { fixed = fixed || [build(FL), build(FD)];[L, D] = fixed; }
          else {
            const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Uint8Array(19);
            if (nl > 286 || nd > 30) throw BAD;
            for (let i = 0; i < nc; i++) cl[CL[i]] = bits(3);
            const C = build(cl); if (!C || C.left) throw BAD;
            const lens = new Uint8Array(nl + nd);
            for (let i = 0; i < nl + nd;) {
              const s = sym(C); if (s < 16) { lens[i++] = s; continue; }
              let v = 0, r; if (s === 16) { if (!i) throw BAD; v = lens[i - 1]; r = 3 + bits(2); } else r = s === 17 ? 3 + bits(3) : 11 + bits(7);
              if (i + r > nl + nd) throw BAD; while (r--) lens[i++] = v;
            }
            if (!lens[256]) throw BAD;
            L = build(lens.subarray(0, nl)); D = build(lens.subarray(nl));
            if (!L || !D || (L.left && L.used !== 1) || (D.left && D.used > 1)) throw BAD;
          }
          for (; ;) {
            let s = sym(L); if (s < 256) { need(1); out[n++] = s; continue; }
            if (s === 256) break; s -= 257; if (s > 28) throw BAD;
            const len = LB[s] + bits(LE[s]), ds = sym(D); if (ds > 29) throw BAD;
            const dist = DB[ds] + bits(DE[ds]); if (dist > n) throw BAD;
            need(len); for (let i = 0; i < len; i++, n++) out[n] = out[n - dist];
          }
        } else throw BAD;
      }
    } catch (e) { if (e === EOFS || e === FULL) status = 'truncated'; else if (e === BAD) status = 'bad'; else throw e; }
    return { out: out.subarray(0, n), end: pos - (cnt >> 3), status };
  };
}
XR.adler32 = b => { let a = 1, c = 0; for (let i = 0; i < b.length;) { const e = Math.min(b.length, i + 3800); for (; i < e; i++) { a += b[i]; c += a; } a %= 65521; c %= 65521; } return (c * 65536 + a) >>> 0; };
XR.inflateZlib = (b, pos = 0, opt = {}) => {
  const stop = opt.stop ?? b.length;
  if (stop - pos < 2) return { out: new Uint8Array(0), end: stop, status: 'truncated' };
  if ((b[pos] & 15) !== 8 || b[pos] >> 4 > 7 || XR.u16be(b, pos) % 31 || b[pos + 1] & 32) return { out: new Uint8Array(0), end: pos, status: 'bad' };
  const r = XR.inflateRaw(b, pos + 2, opt);
  if (r.status === 'ok') { if (r.end + 4 > stop) r.status = 'truncated'; else { if (XR.u32be(b, r.end) !== XR.adler32(r.out)) r.status = 'bad'; r.end += 4; } }
  return r;
};
XR.gunzip = (b, pos = 0, opt = {}) => {
  const f = b[pos + 3]; let p = pos + 10, name = '';
  if (f & 4) p += 2 + XR.u16le(b, p);
  if (f & 8) { const s = p; while (p < b.length && b[p]) p++; name = XR.latin1(b, s, p); p++; }
  if (f & 16) { while (p < b.length && b[p]) p++; p++; }
  if (f & 2) p += 2;
  const r = XR.inflateRaw(b, p, opt); r.name = name;
  if (r.status === 'ok') { if (r.end + 8 <= b.length && XR.u32le(b, r.end) !== XR.crc32(r.out)) r.status = 'bad'; r.end = Math.min(b.length, r.end + 8); }
  return r;
};

/* LZMA1 ".lzma" streams (what binwalk calls "LZMA compressed data"). */
XR.unlzma = (src, pos = 0, opt = {}) => {
  const stop = opt.stop ?? src.length, maxOut = opt.maxOut ?? 1 << 24, bad = { out: new Uint8Array(0), end: pos, status: 'bad' };
  if (stop - pos < 14) return { ...bad, status: 'truncated' };
  let d = src[pos]; if (d >= 225) return bad;
  const lc = d % 9; d = (d - lc) / 9; const lp = d % 5, pb = (d - lp) / 5; if (lc + lp > 4) return bad;
  const dict = XR.u32le(src, pos + 1);
  if (dict !== 0xffffffff) { let t = dict - 1 >>> 0; t |= t >>> 2; t |= t >>> 3; t |= t >>> 4; t |= t >>> 8; t |= t >>> 16; if ((t + 1 >>> 0) !== dict) return bad; }
  const lo = XR.u32le(src, pos + 5), hi = XR.u32le(src, pos + 9), known = !(lo === 0xffffffff && hi === 0xffffffff), size = known ? hi * 4294967296 + lo : Infinity;
  if (known && size >= 2 ** 38) return bad;
  let p = pos + 13; if (src[p++] !== 0) return bad;
  const END = {}, BAD = {}, FULL = {}; let range = 0xffffffff, code = 0, n = 0, out = new Uint8Array(65536), status = 'ok';
  const byte = () => { if (p >= stop) throw END; return src[p++]; };
  const P = k => new Uint16Array(k).fill(1024);
  const bit = (t, i) => {
    if (range < 0x1000000) { range = (range << 8) >>> 0; code = ((code << 8) | byte()) >>> 0; }
    const bound = (range >>> 11) * t[i];
    if (code < bound) { range = bound; t[i] += (2048 - t[i]) >> 5; return 0; }
    range -= bound; code -= bound; t[i] -= t[i] >> 5; return 1;
  };
  const direct = k => { let r = 0; while (k--) { if (range < 0x1000000) { range = (range << 8) >>> 0; code = ((code << 8) | byte()) >>> 0; } range >>>= 1; const b = code >= range ? 1 : 0; if (b) code -= range; r = r * 2 + b; } return r; };
  const tree = (t, o, k) => { let m = 1; for (let i = 0; i < k; i++) m = m << 1 | bit(t, o + m); return m - (1 << k); };
  const rtree = (t, o, k) => { let m = 1, s = 0; for (let i = 0; i < k; i++) { const b = bit(t, o + m); m = m << 1 | b; s |= b << i; } return s; };
  const lenDec = () => ({ c: P(2), low: P(128), mid: P(128), high: P(256) });
  const getLen = (L, ps) => !bit(L.c, 0) ? 2 + tree(L.low, ps << 3, 3) : !bit(L.c, 1) ? 10 + tree(L.mid, ps << 3, 3) : 18 + tree(L.high, 0, 8);
  const lit = P(768 << (lc + lp)), isM = P(192), isR = P(12), g0 = P(12), g1 = P(12), g2 = P(12), r0l = P(192), slot = [P(64), P(64), P(64), P(64)], spec = P(128), align = P(16), LM = lenDec(), LR = lenDec();
  const put = b => { if (n >= maxOut) throw FULL; if (n === out.length) { const o = new Uint8Array(n * 2); o.set(out); out = o; } out[n++] = b; };
  let st = 0, r0 = 0, r1 = 0, r2 = 0, r3 = 0;
  try {
    for (let i = 0; i < 4; i++) code = ((code << 8) | byte()) >>> 0;
    while (n < size) {
      const ps = n & ((1 << pb) - 1);
      if (!bit(isM, (st << 4) + ps)) {
        const o = 768 * (((n & ((1 << lp) - 1)) << lc) + ((n ? out[n - 1] : 0) >> (8 - lc))); let m = 1;
        if (st >= 7) { let mb = out[n - r0 - 1]; while (m < 256) { const b = mb >> 7 & 1; mb <<= 1; const x = bit(lit, o + ((1 + b) << 8) + m); m = m << 1 | x; if (x !== b) break; } }
        while (m < 256) m = m << 1 | bit(lit, o + m);
        put(m & 255); st = st < 4 ? 0 : st < 10 ? st - 3 : st - 6; continue;
      }
      let len;
      if (bit(isR, st)) {
        if (!n) throw BAD;
        if (!bit(g0, st)) { if (!bit(r0l, (st << 4) + ps)) { st = st < 7 ? 9 : 11; put(out[n - r0 - 1]); continue; } }
        else { let x; if (!bit(g1, st)) x = r1; else { if (!bit(g2, st)) x = r2; else { x = r3; r3 = r2; } r2 = r1; } r1 = r0; r0 = x; }
        len = getLen(LR, ps); st = st < 7 ? 8 : 11;
      } else {
        r3 = r2; r2 = r1; r1 = r0; len = getLen(LM, ps); st = st < 7 ? 7 : 10;
        const s = tree(slot[Math.min(len - 2, 3)], 0, 6);
        if (s < 4) r0 = s; else { const k = (s >> 1) - 1; r0 = (2 | s & 1) * 2 ** k; if (s < 14) r0 += rtree(spec, r0 - s, k); else { r0 += direct(k - 4) * 16; r0 += rtree(align, 0, 4); } }
        if (r0 === 0xffffffff) { if (known) throw BAD; break; }
      }
      if (r0 >= n || r0 >= Math.max(dict, 4096)) throw BAD;
      while (len-- && n < size) put(out[n - r0 - 1]);
    }
  } catch (e) { if (e === END || e === FULL) status = 'truncated'; else if (e === BAD) status = 'bad'; else throw e; }
  return { out: out.subarray(0, n), end: p, status };
};

/* Shannon entropy (0 to 8 bits per byte) in equal blocks. */
XR.entropy = (b, s = 0, e = b.length) => {
  if (e <= s) return 0; const c = new Uint32Array(256); for (let i = s; i < e; i++) c[b[i]]++;
  let h = 0; for (const x of c) if (x) { const p = x / (e - s); h -= p * Math.log2(p); } return h;
};
XR.entropyBlocks = (b, want = 160) => { const size = Math.max(256, Math.ceil(b.length / want)), out = []; for (let o = 0; o < b.length; o += size) out.push(XR.entropy(b, o, Math.min(b.length, o + size))); return { size, values: out }; };

XR.strings = (b, min = 6, max = 20000) => {
  const out = []; const ok = c => c >= 32 && c < 127 || c === 9;
  for (let i = 0; i < b.length && out.length < max;) {
    if (ok(b[i])) { let j = i; while (j < b.length && ok(b[j])) j++; if (j - i >= min) out.push({ offset: i, text: XR.latin1(b, i, Math.min(j, i + 4000)), enc: 'ascii' }); i = j + 1; if (j - i < 2) continue; } else i++;
  }
  for (let i = 0; i + 1 < b.length && out.length < max;) {
    if (ok(b[i]) && b[i + 1] === 0) { let j = i, t = ''; while (j + 1 < b.length && ok(b[j]) && b[j + 1] === 0) { t += String.fromCharCode(b[j]); j += 2; } if (t.length >= min) out.push({ offset: i, text: t.slice(0, 4000), enc: 'utf-16' }); i = j + 1; } else i++;
  }
  return out.sort((a, c) => a.offset - c.offset);
};
