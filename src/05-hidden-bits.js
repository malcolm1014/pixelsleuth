/* zsteg-style search of the lowest bits of every pixel.
   Based on the behaviour of zsteg (MIT, Andrey "Zed" Zaikin). */
{
  const PRINT = c => c >= 32 && c < 127 || c === 9 || c === 10 || c === 13;
  /* Length in bytes of the readable character at i, or 0. Besides plain ASCII it accepts accented Latin letters and typographic
     punctuation in UTF-8, so a message isn't cut off at the first "é" or long dash. */
  const charLen = (d, i) => { const a = d[i], b = d[i + 1], c = d[i + 2]; if (PRINT(a)) return 1; if (a === 0xc2 && b >= 0xa1 && b < 0xc0 || a >= 0xc3 && a <= 0xc9 && b >= 0x80 && b < 0xc0) return 2; return a === 0xe2 && (b === 0x80 && c >= 0x90 && c <= 0xa6 || b === 0x82 && c === 0xac) ? 3 : 0; };
  const textEnd = (d, i) => { let n; while (i < d.length && (n = charLen(d, i))) i += n; return i; };
  const unaccent = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x00-\x7f]/g, '~'); /* for scoring only */
  const mostlyPlain = t => (t.match(/[^\x00-\x7f]/g) || []).length <= t.length * .25;
  let sieve = new Uint8Array(0);
  const primes = n => { if (sieve.length <= n) { sieve = new Uint8Array(n + 1).fill(1); sieve[0] = sieve[1] = 0; for (let i = 2; i * i <= n; i++) if (sieve[i]) for (let j = i * i; j <= n; j += i) sieve[j] = 0; } return sieve; };
  const bitList = (n, mask) => { const a = []; for (let i = 15; i >= 0; i--) if (mask ? mask >> i & 1 : i < n) a.push(i); return a; };

  /* opt: {channels:'rgb' | 'r3g2b3' | 'i' (palette index), bits, mask, msb, order:'xy'|'bY'.., limit, prime, shift, align, invert, keepZeros} */
  XR.extractBits = (im, opt) => {
    const px = im.px, limit = opt.limit || 2 ** 31, order = opt.order || 'xy', byteMode = /b/i.test(order), A = order[0], B = order[1];
    const plan = []; if (byteMode) plan.push([0, bitList(opt.bits, opt.mask)]); else if (/\d/.test(opt.channels)) for (const m of opt.channels.matchAll(/([rgbai])(\d)/g)) plan.push(['rgbai'.indexOf(m[1]), bitList(+m[2])]); else for (const c of opt.channels) plan.push(['rgbai'.indexOf(c), bitList(opt.bits, opt.mask)]);
    const w = byteMode ? im.rows.stride : px.w, h = byteMode ? im.rows.count : px.h, per = plan.reduce((n, p) => n + p[1].length, 0), size = Math.min(limit, Math.ceil((w * h * per + (opt.shift || 0)) / 8) + 1), out = new Uint8Array(size);
    let n = 0, cur = 0, k = 0; const msb = opt.msb, push = b => { cur |= msb ? b << k : b << 7 - k; if (++k === 8) { out[n++] = cur; cur = k = 0; } };
    for (let i = 0; i < (opt.shift || 0); i++) push(0);
    const xs = /x|b/.test(order), ys = /y/.test(order), rowFirst = /[xb]/i.test(A), O = rowFirst ? h : w, I = rowFirst ? w : h, P = opt.prime ? primes(w * h) : null, src = byteMode ? im.bytes : px.data, idx = px && px.index; let count = 0;
    outer: for (let a = 0; a < O; a++) for (let b = 0; b < I; b++) {
      if (P && !P[count++]) continue; let x = rowFirst ? b : a, y = rowFirst ? a : b; if (!xs) x = w - 1 - x; if (!ys) y = h - 1 - y;
      const o = byteMode ? im.rows.off + (h - 1 - y) * w + x : (y * w + x) * 4;
      for (const [c, list] of plan) {
        const v = byteMode ? src[o] : c === 4 ? idx[o >> 2] : src[o + c]; let L = list; if (opt.align && k + L.length > 8) L = L.slice(k + L.length - 8);
        for (const q of L) { push(v >> q & 1); if (n >= size) break outer; }
      }
      if (opt.align && n && k < 8 && per && k + per > 8) { cur = k = 0; }
    }
    let r = out.subarray(0, n); if (!opt.keepZeros) { let e = n; while (e && !r[e - 1]) e--; r = r.subarray(0, e); } if (opt.invert) r = r.map(x => x ^ 255); return r;
  };

  /* How likely is a run of characters to be real writing and not chance? 0 none, 1 weak, 2 fair, 3 strong. */
  XR.textConfidence = t => {
    const n = t.length; if (n < 6) return 0; const set = new Set(t), words = (t.match(/[A-Za-z]{3,}/g) || []).join('').length / n, plain = (t.match(/[A-Za-z0-9 ]/g) || []).length / n, run = Math.max(...(t.match(/(.)\1*/gs) || ['']).map(x => x.length));
    for (let p = 1; p <= 12; p++) { let same = 0; for (let i = p; i < n; i++) if (t[i] === t[i - p]) same++; if (same / (n - p) > .7) return n > 40 && set.size > 9 && words > .5 ? 2 : 0; }
    if (set.size < 5) return 0; const vowels = (t.match(/[aeiouAEIOU]/g) || []).length / Math.max(1, (t.match(/[A-Za-z]/g) || []).length), english = words > .55 && vowels > .2 && vowels < .6;
    if (n >= 20 && set.size >= 8 && plain > .75 && run < 6) return 3; if (n >= 32 && set.size >= 10 && plain > .55 && run < 8) return 2;
    if (n >= 11 && plain > .85 && english && run < 4) return 2; return n >= 8 ? 1 : 0;
  };
  /* Reading several bits per colour turns smooth photo areas into printable nonsense such as "33DDUUfwww".
     So for those reads a run of characters must also look like something a person wrote. */
  const PAIRS = new Set('th he in er an re nd at on nt ha es st en ed to it ou ea hi is or ti as te et ng of al de se le sa si ar ve ra ld ur ec cr me ne ro ll ss us ut ic ch om ma la li io co ce ho wh yo no so be we pa pe sw wo rd ke ey fl ag ta il el ri mo ns tr un ac ca lo do go am em im di da pl ee ot rt wa fo fr ai sh su up ge id ni wi if ay ck av ev ie ly os ow ol ab bl bo ad ex op po pr rs ty ir ig gh ht tt ul um mu na uc ct ts sp ci bu by'.split(' '));
  XR.looksWritten = (t, strict) => {
    /* smooth areas give neighbours in the alphabet ("cddeef") and textures repeat ("ichichich"); writing does neither */
    let near = 0; const tri = new Set(); for (let i = 1; i < t.length; i++) { if (Math.abs(t.charCodeAt(i) - t.charCodeAt(i - 1)) <= 1) near++; if (i > 1) tri.add(t.slice(i - 2, i + 1)); } if (near > t.length * .3 || t.length > 12 && tri.size < (t.length - 2) * .55) return false;
    let pairs = 0, good = 0, low = 0, flip = 0; for (const w of t.split(/[^A-Za-z]+/)) for (let i = 1; i < w.length; i++) { pairs++; if (PAIRS.has(w.slice(i - 1, i + 1).toLowerCase())) good++; if (w[i - 1] >= 'a') { low++; if (w[i] < 'a') flip++; } }
    const letters = (t.match(/[A-Za-z ]/g) || []).length / t.length; if (pairs >= 8 && good / pairs >= (strict || t.length < 16 ? .75 : .6) && letters >= .8 && flip <= low * .3 && new Set(t.toLowerCase().replace(/[^a-z]/g, '')).size >= 7) return true;
    if (/https?:\/\/[a-z0-9-]+\.[a-z]{2}/i.test(t)) return true; const flag = t.match(/[A-Za-z0-9_]{2,20}\{[A-Za-z0-9_!@$.?-]{5,}\}/); if (flag && !strict && flag[0].length > t.length * .6) return true;
    const b = (t.match(/[A-Za-z0-9+/]{32,}/) || [''])[0]; return b.length >= t.trim().length * .8 && new Set(b).size >= 20 && /[a-z]/.test(b) && /[A-Z]/.test(b) && /[0-9]/.test(b) && [...b].filter((c, i) => i && Math.abs(c.charCodeAt(0) - b.charCodeAt(i - 1)) <= 2).length < b.length * .2;
  };
  XR.isBase64 = t => {   /* linear scan — a regex here backtracks catastrophically on long metadata */
    const s = t.replace(/\s+/g, ''); const n = s.length; if (n < 16 || n > 5e6 || n % 4) return false;
    let pad = 0; for (let i = 0; i < n; i++) { const c = s.charCodeAt(i); if (c === 61) { if (i < n - 2) return false; pad++; } else if (!(c >= 65 && c <= 90 || c >= 97 && c <= 122 || c >= 48 && c <= 57 || c === 43 || c === 47)) return false; }
    return pad <= 2 && /[A-Z]/.test(s) && /[a-z]/.test(s);
  };

  const wbstego = (d, im, usual = true) => {
    if (d.length < 7) return null; const avail = im.format === 'BMP' ? im.imagedata.length >> 3 : 3 * im.width * (im.height >> 3), u24 = o => d[o] | d[o + 1] << 8 | d[o + 2] << 16, s1 = u24(0); if (!s1 || s1 > avail) return null;
    let z = 0; for (let i = 3; i < d.length; i++) if (!d[i]) z++; if (z > 10 && d.length - 3 - z < 4) return null;
    const make = (size, e, even) => {
      const r = { tool: 'wbStego', size, even, conf: 1 }; const ext = XR.latin1(e, 0, 3);
      if (e[0] === 0 && e[1] === 255) { r.enc = [null, 'Blowfish', 'Twofish', 'CAST128', 'Rijndael'][e[3]] || 'an unknown cipher'; r.conf = e[3] > 0 && e[3] < 5 ? 3 : 2; } /* \x00\xff is a strong 2-byte wbStego 4.x marker */
      else if (e[0] & 0xc0 && !/^[\x20-\x7e]{3}$/.test(ext)) { r.mix = !!(e[0] & 64); if (e[0] & 128) { r.enc = 'wbStego 2.x/3.x'; /* encrypted 2.x/3.x control-byte header: flag it, but only when the declared size is valid AND bounded, so a chance size-match on pixel noise stays improbable even in large images */ if (size >= 4 && size <= 8192 && usual) r.conf = 2; } }
      else { r.ext = ext.trim(); r.mix = !!(e[0] & 64) && !/^[A-Za-z0-9]{1,3} *$/.test(ext); if (/^[\x20-\x7e]{3}$/.test(ext) && !/[*?]/.test(ext)) { const b = e.subarray(3); r.data = b; let p = 0; const m = Math.min(b.length, size); for (let i = 0; i < m; i++) if (PRINT(b[i])) p++; r.conf = p === m && m > 5 ? 3 : /^(txt|htm|bmp|jpg|png|gif|zip|exe|doc|pdf|asc|ans)$/i.test(r.ext) ? 3 : 1; } } return r;
    };
    const s2 = u24(3); if (s2 && s2 < avail) { const sp = avail / (s2 + 5) - 1; if (sp > 0) { const o = []; let er = 0; for (let i = 6; i < d.length; i++) if (er < 1) { o.push(d[i]); er += sp; } else er--; if (o.length > 4) return make(s2, Uint8Array.from(o), true); } }
    return make(s1, d.subarray(3), false);
  };

  /* Look at one block of recovered bytes and say what it is, or null. */
  XR.judge = (d, ctx = {}) => {
    if (d.length < 5) return null; let same = true; for (let i = 1; i < d.length; i++) if (d[i] !== d[0]) { same = false; break; } if (same) return null;
    const os = XR.indexOf(d, 'OPENSTEGO'); if (os >= 0) { const o = os + 9; return { kind: 'tool', conf: 3, tool: 'OpenStego', offset: os, size: XR.u32le(d, o + 1), encrypted: d[o + 8] === 1, name: XR.latin1(d, o + 9, o + 9 + d[o + 6]) }; }
    if (ctx.extra && !d[0] && !d[1] && d[3] === 0xed && d[4] === 0xcd && d[5] === 1) return { kind: 'tool', conf: 3, tool: 'Camouflage', offset: 0, size: XR.u32le(d, 0x1a) };
    if (ctx.wb) { const w = wbstego(d, ctx.im, ctx.usual); if (w && w.conf >= 2) return { kind: 'tool', offset: 0, ...w }; if (w) ctx.weakWb = w; }
    const all = textEnd(d, 0) === d.length;
    if (all) { const t = XR.utf8(d); const c = mostlyPlain(t) ? XR.textConfidence(unaccent(t)) : 0; if (c || ctx.extra) return { kind: 'text', conf: ctx.extra ? Math.max(2, c) : c, offset: 0, text: t }; }
    const f = XR.identify(d); if (f && !/^Unix path|^HTML document (header|footer)$|^Copyright/i.test(f.description)) { const n = f.sig.sig ? f.sig.sig.length : 2; const zip = /^zlib|^gzip|^lzma/i.test(f.description); return { kind: 'file', conf: zip ? 2 : /portable \(PE\)|^PC bitmap, Windows 3.x format,.*\d x \d+ x (1|4|8|24|32)$/.test(f.description) ? 3 : n >= 4 ? 3 : n === 3 ? 2 : 1, offset: 0, what: f.description }; }
    for (let i = d.indexOf(0x78); i >= 0 && i < d.length - 2; i = d.indexOf(0x78, i + 1)) if ([0x9c, 0xda, 1].includes(d[i + 1])) { const z = XR.inflateZlib(d, i, { maxOut: 1 << 16 }); if (z.status !== 'bad' && z.out.length >= 4) { const inner = XR.identify(z.out), tx = Array.from(z.out.subarray(0, 64)).every(PRINT); if (z.status === 'ok' || inner || tx && z.out.length > 12) return { kind: 'zlib', conf: 3, offset: i, what: inner ? inner.description : 'compressed data', preview: XR.latin1(z.out, 0, 80) }; } }
    let best = null; for (let i = 0; i < d.length; i++) { const j = textEnd(d, i); if (j - i >= 8) { const t = XR.utf8(d.subarray(i, j)), c = mostlyPlain(t) ? XR.textConfidence(unaccent(t)) : 0; if (!best || c > best.conf) best = { kind: 'text', conf: c, offset: i, text: t }; } i = j; } return best && best.conf ? best : null;
  };

  XR.scanBits = (d, im, opt = {}) => {
    const out = [], seen = new Set(), add = (data, title, ctx, spec) => { const key = XR.latin1(data, 0, Math.min(4096, data.length)); if (!data.length || seen.has(key)) return; seen.add(key); const r = XR.judge(data, ctx); const usual = spec && !spec.prime && /^(xy|xY|bY)$/.test(spec.order), fine = spec && (spec.bits === 1 || spec.mask <= 2); if (r && r.kind === 'text' && spec && !(fine && (usual && !spec.mask || r.text.length >= 20))) { if (!XR.looksWritten(unaccent(r.text), spec.bits > 4 || spec.mask > 8)) r.conf = Math.min(1, r.conf); } if (r && r.kind === 'text' && r.conf === 2 && r.text.length >= 16 && XR.looksWritten(unaccent(r.text), true)) r.conf = 3; if (r) out.push({ ...r, id: title, spec, where: ctx.where, bytes: spec ? null : data }); else if (ctx.always) out.push({ kind: 'raw', conf: ctx.always, id: title, where: ctx.where, bytes: data, offset: 0 }); };
    im.bytes = d;
    for (const x of im.extra) add(x.data, x.name, { extra: true, where: x.why, always: 2 });
    (im.chunks || []).forEach((c, i) => { if (c.end - c.start < 5 || /^(IDAT|IHDR|IEND|tEXt|zTXt|iTXt|eXIf|iCCP|fdAT|caBX)$/.test(c.type)) return; const known = /^(PLTE|tRNS|pHYs|gAMA|cHRM|sRGB|sBIT|bKGD|hIST|tIME|acTL|fcTL|sPLT|cICP|mDCV|cLLI)$/.test(c.type); const b = d.slice(c.start, c.end), r = XR.judge(b, {}); if (r && (r.conf === 3 || !known && r.conf > 1)) add(b, `chunk:${i}:${c.type}`, { where: `inside the ${c.type} block` }); else if (!known) out.push({ kind: 'raw', conf: 1, id: `chunk:${i}:${c.type}`, where: `inside a non-standard "${c.type}" block`, bytes: b, offset: 0 }); });
    if (im.lastRow) { const r = im.lastRow, n = r[r.length - 1]; if (n > 0 && n <= r.length - 9) { const o = r.length - n - 8; if (r[o] === 17 && r[o + 1] === 107 && r[o + 2] >= 1 && r[o + 2] <= 8) out.push({ kind: 'tool', conf: 3, tool: 'steganography-png', id: 'last row', where: 'in the picture’s last row', size: XR.u32be(r, o + 3), name: XR.latin1(r, o + 7, o + 7 + n), offset: 0 }); } }
    if (!im.px || opt.skipPixels) return out;
    const isB = im.format === 'BMP', deep = opt.deep, orders = opt.orders || (deep ? ['xy', 'yx', 'XY', 'YX', 'Xy', 'yX', 'xY', 'Yx'] : isB ? ['xY', 'xy'] : ['xy']), limit = opt.limit || 256;
    if (isB && im.rows && !(opt.orders && !opt.orders.includes('bY'))) orders.unshift('bY'); const channels = (opt.channels || ['r', 'g', 'b', 'rgb', 'bgr', ...(im.px.alpha ? ['a', 'rgba', 'abgr'] : []), ...(im.px.index ? ['i'] : [])]), bits = opt.bits || (deep ? [1, 2, 3, 4, 5, 6, 7, 8] : [1, 2, 3, 4]), masks = opt.masks || (deep ? [2, 4, 8, 16, 32, 64, 128] : []);
    const specs = []; for (const prime of deep ? [false, true] : [!!opt.prime]) for (const order of orders) for (const b of [...bits.map(bits => ({ bits })), ...masks.map(mask => ({ mask }))]) for (const c of /b/i.test(order) ? [''] : channels) for (const msb of [false, true]) if (!(c === 'i' && (b.bits || 0) > 4)) specs.push({ ...b, channels: c, msb, order, prime });
    let done = 0; for (const s of specs) {
      const title = [s.mask ? 'bit ' + (Math.log2(s.mask) + 1) : 'b' + s.bits, s.channels, s.msb ? 'msb' : 'lsb', s.order, s.prime && 'prime'].filter(Boolean).join(',');
      const wb = !s.msb && !s.prime && s.bits === 1 && (isB ? /b/i.test(s.order) : s.channels === 'bgr');
      add(XR.extractBits(im, { ...s, limit }), title, { wb, usual: /^(xy|bY)$/.test(s.order), im, where: 'in the lowest bits of the pixels' }, s); if (opt.progress && ++done % 64 === 0) opt.progress(done / specs.length);
    }
    return out;
  };
  /* Everything a hit contains, not only its first 256 bytes. */
  XR.recover = (d, im, hit) => {
    im.bytes = d;
    if (hit.spec && hit.kind === 'text') for (let limit = 4096; ; limit *= 8) { const b = XR.extractBits(im, { ...hit.spec, keepZeros: true, limit }); const e = textEnd(b, hit.offset); if (e < b.length - 3 || b.length < limit) return b.subarray(hit.offset, e); } /* read only as far as the message goes */
    let b = hit.spec ? XR.extractBits(im, { ...hit.spec, keepZeros: true }) : hit.bytes; if (hit.kind === 'raw' || !b) return b;
    if (hit.kind === 'text') return b.subarray(hit.offset, textEnd(b, hit.offset));
    if (hit.kind === 'zlib') return XR.inflateZlib(b, hit.offset).out;
    if (hit.tool === 'wbStego' && !hit.enc && !hit.mix) { const n = hit.size, av = im.format === 'BMP' ? im.imagedata.length >> 3 : 3 * im.width * (im.height >> 3); if (!hit.even) return b.subarray(6, 3 + n); const sp = av / (n + 5) - 1, o = []; let er = 0; for (let i = 6; i < b.length && o.length < n; i++) if (er < 1) { o.push(b[i]); er += sp; } else er--; return Uint8Array.from(o.slice(3)); }
    if (hit.kind === 'file') { const n = XR.fileSize(b, 0); if (n) return b.subarray(0, n); } return b.subarray(hit.offset);
  };
  XR.blockSize = im => { /* zsteg: is this a small picture enlarged into big squares? */
    if (!im.px) return null; const { w, h, data } = im.px, at = (x, y) => { const o = (y * w + x) * 4; return data[o] << 16 | data[o + 1] << 8 | data[o + 2]; }, c0 = at(0, 0); let dx = 1, dy = 1; while (dx < w && at(dx, 0) === c0) dx++; while (dy < h && at(0, dy) === c0) dy++;
    if (dx < 2 && dy < 2 || (dx === 1 || dx === w) && (dy === 1 || dy === h)) return null; for (let y = 0; y <= Math.min(dy * 3, h - dy); y += dy) for (let x = 0; x <= Math.min(dx * 3, w - dx); x += dx) { const c = at(x, y); for (let j = 0; j < dy; j++) for (let i = 0; i < dx; i++) if (at(x + i, y + j) !== c) return null; } return [dx, dy];
  };

  /* ---- Statistical tests: do the lowest bits look disturbed even if nothing readable is found? ---- */
  const channel = (px, c) => { const n = px.w * px.h, o = new Int16Array(n); for (let i = 0; i < n; i++) o[i] = px.data[i * 4 + c]; return o; };
  const rs = (v, w, h) => {
    const f = (a, b, c, d) => Math.abs(a - b) + Math.abs(b - c) + Math.abs(c - d), p = x => x ^ 1, q = x => (x + 1 ^ 1) - 1;
    const count = inv => { let R = 0, S = 0, Rn = 0, Sn = 0, N = 0; for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x + 3 < w; x += 4) { let a = v[o + x], b = v[o + x + 1], c = v[o + x + 2], d = v[o + x + 3]; if (inv) { a ^= 1; b ^= 1; c ^= 1; d ^= 1; } const z = f(a, b, c, d), m = f(a, p(b), p(c), d), k = f(a, q(b), q(c), d); if (m > z) R++; else if (m < z) S++; if (k > z) Rn++; else if (k < z) Sn++; N++; } return [(R - S) / N, (Rn - Sn) / N]; };
    const [d0, n0] = count(false), [d1, n1] = count(true), a = 2 * (d1 + d0), b = n0 - n1 - d1 - 3 * d0, c = d0 - n0; let x; if (Math.abs(a) < 1e-9) x = -c / b; else { if (n0 > .02 && d0 < .08 * n0) return 1; /* no trace of the natural pattern left */ const D = Math.max(0, b * b - 4 * a * c); const r1 = (-b + Math.sqrt(D)) / (2 * a), r2 = (-b - Math.sqrt(D)) / (2 * a); x = Math.abs(r1) < Math.abs(r2) ? r1 : r2; } const r = x / (x - .5); return isFinite(r) ? r : null;
  };
  const lgam = x => { const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, .1208650973866179e-2, -.5395239384953e-5]; let y = x, t = x + 5.5; t -= (x + .5) * Math.log(t); let s = 1.000000000190015; for (const c of g) s += c / ++y; return -t + Math.log(2.5066282746310005 * s / x); };
  const gammaQ = (a, x) => { if (x <= 0) return 1; if (x < a + 1) { let s = 1 / a, d = s, n = a; for (let i = 0; i < 500; i++) { d *= x / ++n; s += d; if (d < s * 1e-10) break; } return 1 - s * Math.exp(-x + a * Math.log(x) - lgam(a)); } let b = x + 1 - a, c = 1e300, d = 1 / b, h = d; for (let i = 1; i < 500; i++) { const k = -i * (i - a); b += 2; d = 1 / (k * d + b || 1e-300); c = b + k / c || 1e-300; const e = d * c; h *= e; if (Math.abs(e - 1) < 1e-10) break; } return h * Math.exp(-x + a * Math.log(x) - lgam(a)); };
  XR.chiPairs = hist => { let chi = 0, k = 0; for (let i = 0; i < hist.length; i += 2) { const m = (hist[i] + hist[i + 1]) / 2; if (m > 4) { chi += (hist[i] - m) ** 2 / m; k++; } } return k > 3 ? gammaQ((k - 1) / 2, chi / 2) : 0; };
  XR.lsbStats = im => {
    const px = im.px; if (!px || px.depth !== 8 || px.w * px.h < 10000 || px.index) return null; const est = [], N = px.w * px.h; let colours = new Set(); for (let i = 0; i < N && colours.size < 3000; i += Math.max(1, N / 60000 | 0)) colours.add(px.data[i * 4] << 16 | px.data[i * 4 + 1] << 8 | px.data[i * 4 + 2]); if (colours.size < 1500) return { unsuitable: 'It has too few colours (such as a drawing or screenshot) for this test to mean anything.' };
    for (let c = 0; c < 3; c++) { const r = rs(channel(px, c), px.w, px.h); if (r !== null) est.push(r); } if (est.length < 3) return { unsuitable: 'The measurement did not settle on an answer for this picture.' };
    const front = []; for (const part of [.02, .05, .1, .25, .5, 1]) { const h = new Uint32Array(256), e = Math.floor(N * part) * 4; for (let i = 0; i < e; i += 4) { h[px.data[i]]++; h[px.data[i + 1]]++; h[px.data[i + 2]]++; } front.push([part, XR.chiPairs(h)]); }
    return { channels: est, estimate: Math.max(0, est.slice().sort((a, b) => a - b)[1]), min: Math.min(...est), front };
  };
}
