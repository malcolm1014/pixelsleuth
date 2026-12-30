/* steghide 0.5.1 compatible hide / extract / detect.
   Derived from steghide, (c) 1999-2003 Stefan Hetzl, GPL-2.0-or-later. */
{
  const ALGO = ['none', 'twofish', 'rijndael-128', 'rijndael-192', 'rijndael-256', 'saferplus', 'rc2', 'xtea', 'serpent', 'safer-sk64', 'safer-sk128', 'cast-256', 'loki97', 'gost', 'threeway', 'cast-128', 'blowfish', 'des', 'tripledes', 'enigma', 'arcfour', 'panama', 'wake'];
  const MODE = ['ecb', 'cbc', 'ofb', 'cfb', 'nofb', 'ncfb', 'ctr', 'stream'], MAGIC = 0x73688d;
  /* AES block cipher */
  const SB = new Uint8Array(256), IS = new Uint8Array(256); { let p = 1, q = 1; do { p = p ^ p << 1 ^ (p & 128 ? 0x11b : 0); p &= 255; q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9; const x = q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4); SB[p] = (x ^ 99) & 255; } while (p !== 1); SB[0] = 99; for (let i = 0; i < 256; i++) IS[SB[i]] = i; }
  const mul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; a = a << 1 ^ (a & 128 ? 0x11b : 0); b >>= 1; } return r & 255; }, M = [2, 3, 9, 11, 13, 14].reduce((o, k) => (o[k] = Uint8Array.from({ length: 256 }, (_, i) => mul(i, k)), o), {});
  const aes = key => {
    const nk = key.length / 4, nr = nk + 6, w = new Uint8Array(16 * (nr + 1)); w.set(key); let rc = 1;
    for (let i = nk; i < 4 * (nr + 1); i++) { let t = w.slice(i * 4 - 4, i * 4); if (i % nk === 0) { t = Uint8Array.of(SB[t[1]] ^ rc, SB[t[2]], SB[t[3]], SB[t[0]]); rc = mul(rc, 2); } else if (nk > 6 && i % nk === 4) t = t.map(x => SB[x]); for (let j = 0; j < 4; j++) w[i * 4 + j] = w[(i - nk) * 4 + j] ^ t[j]; }
    const xk = (s, r) => { for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i]; };
    return {
      enc: b => { let s = Uint8Array.from(b); xk(s, 0); for (let r = 1; r <= nr; r++) { const t = new Uint8Array(16); for (let i = 0; i < 16; i++) t[i] = SB[s[(i + (i & 3) * 4) & 15]]; if (r < nr) for (let c = 0; c < 16; c += 4) { const [a, b, e, f] = t.subarray(c, c + 4); t[c] = M[2][a] ^ M[3][b] ^ e ^ f; t[c + 1] = a ^ M[2][b] ^ M[3][e] ^ f; t[c + 2] = a ^ b ^ M[2][e] ^ M[3][f]; t[c + 3] = M[3][a] ^ b ^ e ^ M[2][f]; } xk(t, r); s = t; } return s; },
      dec: b => { let s = Uint8Array.from(b); xk(s, nr); for (let r = nr - 1; r >= 0; r--) { const t = new Uint8Array(16); for (let i = 0; i < 16; i++) t[(i + (i & 3) * 4) & 15] = IS[s[i]]; xk(t, r); if (r) for (let c = 0; c < 16; c += 4) { const [a, b, e, f] = t.subarray(c, c + 4); t[c] = M[14][a] ^ M[11][b] ^ M[13][e] ^ M[9][f]; t[c + 1] = M[9][a] ^ M[14][b] ^ M[11][e] ^ M[13][f]; t[c + 2] = M[13][a] ^ M[9][b] ^ M[14][e] ^ M[11][f]; t[c + 3] = M[11][a] ^ M[13][b] ^ M[9][e] ^ M[14][f]; } s = t; } return s; }
    };
  };
  const pw = s => new TextEncoder().encode(s);
  const key32 = p => { const a = XR.md5(p); return XR.concat([a, XR.md5(XR.concat([p, a]))]); };
  const decrypt = (c, pass, mode) => {
    const A = aes(key32(pass)), iv = mode === 'ecb' ? null : c.slice(0, 16), b = iv ? c.subarray(16) : c, out = new Uint8Array(b.length); let r = iv;
    for (let o = 0; o + 16 <= b.length; o += 16) {
      const x = b.subarray(o, o + 16);
      if (mode === 'ecb') out.set(A.dec(x), o); else if (mode === 'cbc') { const p = A.dec(x); for (let i = 0; i < 16; i++) out[o + i] = p[i] ^ r[i]; r = x; }
      else if (mode === 'cfb' || mode === 'ofb') for (let i = 0; i < 16; i++) { const k = A.enc(r)[0]; out[o + i] = x[i] ^ k; r = XR.concat([r.subarray(1), Uint8Array.of(mode === 'cfb' ? x[i] : k)]); }
      else { const k = A.enc(r); for (let i = 0; i < 16; i++) out[o + i] = x[i] ^ k[i]; if (mode === 'nofb') r = k; else if (mode === 'ncfb') r = x; else { r = r.slice(); for (let i = 15; i >= 0 && !(r[i] = r[i] + 1 & 255); i--); } }
    }
    return out;
  };
  const encryptCBC = (p, pass) => { const A = aes(key32(pass)), out = new Uint8Array(p.length + 16); let r = crypto.getRandomValues(new Uint8Array(16)); out.set(r); for (let o = 0; o < p.length; o += 16) { const x = p.slice(o, o + 16); for (let i = 0; i < 16; i++) x[i] ^= r[i]; r = A.enc(x); out.set(r, o + 16); } return out; };
  const seedOf = pass => { const h = XR.md5(pass); return (XR.u32le(h, 0) ^ XR.u32le(h, 4) ^ XR.u32le(h, 8) ^ XR.u32le(h, 12)) >>> 0; };
  /* steghide's Selector is a lazy Fisher-Yates shuffle driven by a small number generator. */
  const selector = (n, seed) => { const m = new Map(); let v = seed, j = 0; return () => { v = Math.imul(v, 1367208549) + 1 >>> 0; const k = j + Math.floor((n - j) * (v / 4294967296)), x = m.get(k) ?? k, y = m.get(j) ?? j; m.set(k, y); m.delete(j); j++; return x; }; };
  const crcM = b => { const T = crcM.T || (crcM.T = Uint32Array.from({ length: 256 }, (_, i) => { let c = i << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? c << 1 ^ 0x04c11db7 : c << 1; return c >>> 0; })); let c = 0xffffffff; for (const x of b) c = (c << 8 ^ T[c >>> 24 ^ x]) >>> 0; return ~c >>> 0; };

  /* The numbers steghide reads from a picture. */
  XR.stegSamples = (d, im) => {
    if (im.steg) return im.steg; let ev, spv, bits, set;
    if (im.format === 'JPEG') {
      const comps = XR.jpegCoefs(d, im); let n = 0; const each = f => { for (const c of comps) for (let y = 0; y < c.bh; y++) { const a = y * c.sw * 64, D = c.data; for (let i = a, e = a + c.bw * 64; i < e; i++) if (D[i]) f(c, i, D[i]); } };
      each(() => n++); ev = new Uint8Array(n); n = 0; each((c, i, v) => ev[n++] = v & 1); spv = 3; bits = 1;
      set = edits => { const cp = comps.map(c => ({ ...c, data: c.data.slice() })); let k = 0; comps.forEach((c, ci) => { for (let y = 0; y < c.bh; y++) { const a = y * c.sw * 64; for (let i = a, e = a + c.bw * 64; i < e; i++) if (c.data[i]) { if (edits.has(k)) { const v = c.data[i], m = Math.abs(v), w = m === 1 ? 2 : m - 1; cp[ci].data[i] = v < 0 ? -w : w; } k++; } } }); return XR.jpegWrite(d, im, cp); };
    } else if (im.format === 'BMP' && im.comp === 0 && [1, 4, 8, 24].includes(im.bits) && im.rows) {
      const { off, stride } = im.rows, w = im.width, h = im.height, b = im.bits; ev = new Uint8Array(w * h); spv = b === 8 ? 3 : 2; bits = b >= 8 ? 2 : 1;
      for (let y = 0, n = 0; y < h; y++) for (let x = 0; x < w; x++, n++) { const o = off + y * stride; if (b === 24) { const q = o + x * 3, B = d[q], G = d[q + 1], R = d[q + 2]; ev[n] = ((R ^ G) & 1) << 1 | (R ^ B) & 1; } else ev[n] = d[o + (x * b >> 3)] >> 8 - b - (x * b & 7) & (b === 8 ? 3 : 1); }
      set = b === 24 && (edits => { const out = d.slice(); for (const [n, x] of edits) { const q = off + (n / w | 0) * stride + n % w * 3; if (x === 3) out[q + 2] ^= 1; else if (x === 2) out[q + 1] ^= 1; else out[q] ^= 1; } return out; });
    } else throw Error('steghide only works with JPEG and uncompressed BMP pictures');
    return im.steg = { ev, spv, bits, set };
  };
  const reader = (S, seed) => { const next = selector(S.ev.length, seed), mod = (1 << S.bits) - 1; let used = 0, res = 0, have = 0; return { get left() { return Math.floor((S.ev.length - used - 1) / S.spv) * S.bits + have; }, bit() { if (!have) { let v = 0; for (let j = 0; j < S.spv; j++) v += S.ev[next()]; used += S.spv; res = v & mod; have = S.bits; } const b = res & 1; res >>= 1; have--; return b; }, num(k) { let v = 0; for (let i = 0; i < k; i++) v += this.bit() * 2 ** i; return v; } }; };
  const header = r => { if (r.left < 65 || r.num(24) !== MAGIC) return null; if (r.bit()) return null; const a = r.num(5), m = r.num(3), n = r.num(32); if (a > 22) return null; const bs = a ? 128 : 1, size = a ? Math.ceil(n / bs) * bs + (m === 0 ? 0 : 128) : n; return { algo: ALGO[a], mode: MODE[m], plainBits: n, size, fits: n > 10 && size <= r.left }; };
  XR.steghideExtract = (d, im, password) => {
    const S = XR.stegSamples(d, im), pass = pw(password), r = reader(S, seedOf(pass)), h = header(r); if (!h || !h.fits) return { found: false };
    if (h.algo !== 'none' && h.algo !== 'rijndael-128') return { found: true, ...h, unsupported: true };
    const raw = new Uint8Array(Math.ceil(h.size / 8)); for (let i = 0; i < h.size; i++) if (r.bit()) raw[i >> 3] |= 1 << (i & 7);
    let b = h.algo === 'none' ? raw : decrypt(raw, pass, h.mode), end = h.plainBits, p = 0;
    const bit = () => b[p >> 3] >> (p++ & 7) & 1, num = k => { let v = 0; for (let i = 0; i < k; i++) v += bit() * 2 ** i; return v; }, take = n => { const o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = num(8); return o; };
    if (bit()) { const n = num(32), z = XR.inflateZlib(take(end - p >> 3), 0, { maxOut: 1 << 28 }); if (z.status !== 'ok') return { found: true, ...h, corrupt: true }; b = z.out; end = n; p = 0; h.compressed = true; }
    let crc = null; if (bit()) crc = num(32); let name = []; for (let c; p + 8 <= end && (c = num(8));) name.push(c); if (end - p < 0 || (end - p) % 8) return { found: true, ...h, corrupt: true };
    const data = take((end - p) / 8); return { found: true, ...h, name: XR.utf8(Uint8Array.from(name)), data, crcOk: crc === null || crc === crcM(data) };
  };
  XR.steghideCapacity = (d, im) => { const S = XR.stegSamples(d, im); return Math.max(0, Math.floor((Math.floor((S.ev.length - 1) / S.spv) * S.bits - 65 - 256 - 34 - 128) / 8)); };
  XR.steghideEmbed = async (d, im, password, name, data) => {
    const S = XR.stegSamples(d, im); if (!S.set) throw Error('Convert this picture to a 24-bit BMP first'); const pass = pw(password);
    const W = () => { const a = []; return { a, num(v, k) { for (let i = 0; i < k; i++) { a.push(v % 2); v = Math.floor(v / 2); } }, put(b) { for (const x of b) for (let i = 0; i < 8; i++) a.push(x >> i & 1); }, bytes() { const o = new Uint8Array(Math.ceil(a.length / 8)); a.forEach((b, i) => { if (b) o[i >> 3] |= 1 << (i & 7); }); return o; } }; };
    const c = W(); c.num(1, 1); c.num(crcM(data), 32); c.put(pw(name.replace(/^.*[\\/]/, ''))); c.num(0, 8); c.put(data); const cb = c.bytes();
    const z = new Uint8Array(await new Response(new Blob([cb]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()), p = W();
    if (z.length + 4 < cb.length) { p.num(1, 1); p.num(c.a.length, 32); p.put(z); } else { p.num(0, 1); for (const b of c.a) p.a.push(b); }
    const n = p.a.length; const rnd = crypto.getRandomValues(new Uint8Array(16)); for (let i = 0; p.a.length % 128; i++) p.a.push(rnd[i >> 3] >> (i & 7) & 1);
    const m = W(); m.num(MAGIC, 24); m.num(0, 1); m.num(2, 5); m.num(1, 3); m.num(n, 32); m.put(encryptCBC(p.bytes(), pass)); const bits = m.a; if (S.bits === 2 && bits.length % 2) bits.push(0);
    const units = bits.length / S.bits; if (units * S.spv >= S.ev.length) throw Error('The message is too big for this picture');
    const next = selector(S.ev.length, seedOf(pass)), mod = (1 << S.bits) - 1, edits = new Map();
    for (let u = 0; u < units; u++) { const pos = []; let v = 0; for (let j = 0; j < S.spv; j++) { const q = next(); pos.push(q); v += S.ev[q]; } const want = S.bits === 1 ? bits[u] : bits[u * 2] | bits[u * 2 + 1] << 1, diff = want - v & mod; if (diff) { const q = pos[u % S.spv]; edits.set(q, S.ev[q] ^ (S.ev[q] + diff & mod)); } }
    return { file: S.set(edits), changed: edits.size, samples: S.ev.length };
  };
  /* Try every one of the 2^32 possible starting points, no password needed (the idea behind stegseek). */
  /* The first two units skip the shuffle's repeat check, which costs about 15 misses in n samples and doubles the speed. */
  XR.steghideSeek = (S, from, to, onHit, stopped = () => false) => {
    const { ev, spv, bits } = S, n = ev.length, mod = (1 << bits) - 1, units = 24 / bits, want = Array.from({ length: units }, (_, i) => MAGIC >> i * bits & mod), ks = new Int32Array(units * spv), xs = new Int32Array(units * spv);
    if (units * spv >= n) return; const w0 = want[0], w1 = want[1];
    for (let s = from; s < to; s++) {
      if ((s & 0xfffff) === 0 && stopped(s)) return; let v = s, j = 0, ok = true, e0 = 0;
      for (let t = 0; t < spv; t++) { v = Math.imul(v, 1367208549) + 1 | 0; e0 += ev[t + ((n - t) * ((v >>> 0) * 2.3283064365386963e-10) >>> 0)]; } if ((e0 & mod) !== w0) continue;
      e0 = 0; for (let t = spv; t < 2 * spv; t++) { v = Math.imul(v, 1367208549) + 1 | 0; e0 += ev[t + ((n - t) * ((v >>> 0) * 2.3283064365386963e-10) >>> 0)]; } if ((e0 & mod) !== w1) continue;
      v = s;
      for (let u = 0; u < units; u++) {
        let e = 0; for (let t = 0; t < spv; t++, j++) { v = Math.imul(v, 1367208549) + 1 >>> 0; const k = j + Math.floor((n - j) * (v / 4294967296)); let x = k; for (let i = j - 1; i >= 0; i--) if (ks[i] === k) { x = xs[i]; break; } let y = j; for (let i = j - 1; i >= 0; i--) if (ks[i] === j) { y = xs[i]; break; } ks[j] = k; xs[j] = y; e += ev[x]; }
        if ((e & mod) !== want[u]) { ok = false; break; }
      }
      if (ok) { const h = header(reader(S, s >>> 0)); if (h && h.fits) onHit({ seed: s >>> 0, ...h }); }
    }
  };
  XR.steghideSeed = p => seedOf(pw(p));
}
