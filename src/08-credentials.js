/* Content Credentials (C2PA): reads the signed history inside a picture and checks it, offline.
   Written from the public C2PA specification. XR.credentials(bytes, im) -> null or a result (see the end of the file). */
{
  const sub = () => globalThis.crypto && crypto.subtle, u16 = XR.u16be, u32 = XR.u32be, same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
  const HASH = { sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' }, sha = async (alg, b) => { const n = HASH[alg || 'sha256']; if (!n) throw Error('unknown checksum type ' + alg); return new Uint8Array(await sub().digest(n, b)); };
  const join = a => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

  /* ---------- CBOR ---------- */
  XR.cbor = (b, at = 0) => {
    let p = at, left = 200000; const need = n => { if (n < 0 || p + n > b.length) throw Error('damaged data'); };
    const len = i => { if (i < 24) return i; const n = 1 << i - 24; if (i > 27) throw Error('damaged data'); need(n); let v = 0; for (let k = 0; k < n; k++) v = v * 256 + b[p++]; return v; };
    const item = depth => {
      if (depth > 40 || --left < 0) throw Error('data nested too deeply'); need(1); const h = b[p++], t = h >> 5, i = h & 31;
      if (t === 7) { if (i === 20) return false; if (i === 21) return true; if (i === 22 || i === 23) return null; if (i === 25) { const v = len(25), e = v >> 10 & 31, f = v & 1023, s = v >> 15 ? -1 : 1; return e === 31 ? NaN : s * (e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * f / 1024); } if (i === 26 || i === 27) { const n = i === 26 ? 4 : 8; need(n); const v = new DataView(b.buffer, b.byteOffset + p, n); p += n; return n === 4 ? v.getFloat32(0) : v.getFloat64(0); } if (i === 24) p++; return null; }
      if (i === 31) { const parts = []; while (need(1), b[p] !== 0xff) parts.push(item(depth + 1)); p++; if (t === 2) return join(parts); if (t === 3) return parts.join(''); if (t === 4) return parts; const o = Object.create(null); for (let k = 0; k + 1 < parts.length; k += 2) o[String(parts[k])] = parts[k + 1]; return o; }
      const n = len(i); if (t === 0) return n; if (t === 1) return -1 - n; if (t === 2) { need(n); p += n; return b.slice(p - n, p); } if (t === 3) { need(n); p += n; return XR.utf8(b.subarray(p - n, p)); }
      if (t === 4) { const a = []; for (let k = 0; k < n; k++) a.push(item(depth + 1)); return a; } if (t === 5) { const o = Object.create(null); for (let k = 0; k < n; k++) { const key = String(item(depth + 1)); o[key] = item(depth + 1); } return o; } return item(depth + 1); /* tag */
    };
    const v = item(0); return { value: v, end: p };
  };
  const cbBytes = b => { const n = b.length, h = n < 24 ? [0x40 | n] : n < 256 ? [0x58, n] : n < 65536 ? [0x59, n >> 8, n & 255] : [0x5a, n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255]; return join([h, b]); }, cbText = s => { const b = new TextEncoder().encode(s); return join([[0x60 | b.length], b]); };

  /* ---------- certificates (X.509 / DER) ---------- */
  const der = (b, p = 0, end = b.length) => { if (p + 2 > end) throw Error('damaged certificate'); const tag = b[p]; let q = p + 1, n = b[q++]; if (n & 128) { const k = n & 127; if (k > 4) throw Error('damaged certificate'); n = 0; for (let i = 0; i < k; i++) n = n * 256 + b[q++]; } if (q + n > end) throw Error('damaged certificate'); return { tag, start: p, body: q, end: q + n, raw: b.subarray(p, q + n), val: b.subarray(q, q + n), b }; };
  const kids = n => { const a = []; for (let p = n.body; p < n.end;) { const c = der(n.b, p, n.end); a.push(c); p = c.end; } return a; };
  const oid = n => { const v = n.val, a = [Math.min(2, v[0] / 40 | 0)]; a.push(v[0] - a[0] * 40); let x = 0; for (let i = 1; i < v.length; i++) { x = x * 128 + (v[i] & 127); if (!(v[i] & 128)) { a.push(x); x = 0; } } return a.join('.'); };
  const time = n => { const s = XR.latin1(n.val), m = s.match(n.tag === 0x17 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/ : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/); if (!m) return NaN; const y = n.tag === 0x17 ? +m[1] + (+m[1] < 50 ? 2000 : 1900) : +m[1]; return Date.UTC(y, m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)); };
  const names = n => { const o = {}; for (const set of kids(n)) for (const at of kids(set)) { const [t, v] = kids(at), k = { '2.5.4.3': 'cn', '2.5.4.10': 'o', '2.5.4.11': 'ou', '2.5.4.6': 'c' }[oid(t)]; if (k && !o[k]) o[k] = v.tag === 0x1e ? new TextDecoder('utf-16be').decode(v.val) : XR.utf8(v.val); } return o; };
  const readCert = raw => {
    const top = der(raw), [tbs, alg, sig] = kids(top), f = kids(tbs); let i = f[0].tag === 0xa0 ? 1 : 0; const c = { raw: top.raw, tbs: tbs.raw, alg, sig: sig.val.subarray(1), serial: f[i].val, issuer: f[i + 2].raw, subject: f[i + 4].raw, spki: f[i + 5].raw, spkiNode: f[i + 5], eku: [], ca: false };
    c.issuerName = names(f[i + 2]); c.name = names(f[i + 4]); const [from, to] = kids(f[i + 3]); c.from = time(from); c.to = time(to);
    const ex = f.find(x => x.tag === 0xa3); if (ex) for (const e of kids(kids(ex)[0])) { const k = kids(e), id = oid(k[0]), v = k[k.length - 1]; if (id === '2.5.29.37') c.eku = kids(der(v.val)).map(oid); if (id === '2.5.29.19') { const bc = kids(der(v.val)); c.ca = !!bc.length && bc[0].tag === 1 && bc[0].val[0] !== 0; } } return c;
  };
  const CURVE = { '1.2.840.10045.3.1.7': ['P-256', 32], '1.3.132.0.34': ['P-384', 48], '1.3.132.0.35': ['P-521', 66] };
  const curveOf = c => { const a = kids(kids(c.spkiNode)[0]); return oid(a[0]) === '1.2.840.10045.2.1' ? CURVE[oid(a[1])] : null; };
  const rawEC = (sig, n) => { const [r, s] = kids(der(sig)).map(x => { let v = x.val; while (v.length > 1 && v[0] === 0) v = v.subarray(1); const o = new Uint8Array(n); if (v.length > n) throw Error('damaged signature'); o.set(v, n - v.length); return o; }); return join([r, s]); };
  /* WebCrypto only accepts the plain RSA key label, so a PSS-labelled key is relabelled; the key itself is unchanged */
  const rsaKey = c => { const [a, k] = kids(c.spkiNode); if (oid(kids(a)[0]) === '1.2.840.113549.1.1.1') return c.spki; const id = [0x30, 13, 6, 9, 42, 134, 72, 134, 247, 13, 1, 1, 1, 5, 0], n = id.length + k.raw.length; return join([[0x30, 0x82, n >> 8, n & 255], id, k.raw]); };
  const check = async (kind, hash, cert, sig, data, salt) => {
    if (kind === 'ec') { const cv = curveOf(cert); if (!cv) return false; const k = await sub().importKey('spki', cert.spki, { name: 'ECDSA', namedCurve: cv[0] }, false, ['verify']); return sub().verify({ name: 'ECDSA', hash }, k, sig.length === cv[1] * 2 && sig[0] !== 0x30 ? sig : sig.length === cv[1] * 2 && salt === 'raw' ? sig : rawEC(sig, cv[1]), data); }
    if (kind === 'ed') { const k = await sub().importKey('spki', cert.spki, { name: 'Ed25519' }, false, ['verify']); return sub().verify('Ed25519', k, sig, data); }
    const name = kind === 'pss' ? 'RSA-PSS' : 'RSASSA-PKCS1-v1_5', k = await sub().importKey('spki', rsaKey(cert), { name, hash }, false, ['verify']); return sub().verify(kind === 'pss' ? { name, saltLength: salt || { 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 }[hash] } : name, k, sig, data);
  };
  const HOID = { '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512' };
  const sigAlg = (node, digest) => { const k = kids(node), id = oid(k[0]), m = { '1.2.840.10045.4.3.2': ['ec', 'SHA-256'], '1.2.840.10045.4.3.3': ['ec', 'SHA-384'], '1.2.840.10045.4.3.4': ['ec', 'SHA-512'], '1.2.840.113549.1.1.11': ['rsa', 'SHA-256'], '1.2.840.113549.1.1.12': ['rsa', 'SHA-384'], '1.2.840.113549.1.1.13': ['rsa', 'SHA-512'], '1.3.101.112': ['ed', ''], '1.2.840.113549.1.1.1': ['rsa', digest], '1.2.840.10045.2.1': ['ec', digest] }[id]; if (m) return m; if (id === '1.2.840.113549.1.1.10') { let h = 'SHA-1', salt = 20; if (k[1]) for (const x of kids(k[1])) { if (x.tag === 0xa0) h = HOID[oid(kids(kids(x)[0])[0])] || h; if (x.tag === 0xa2) salt = kids(x)[0].val.reduce((a, c) => a * 256 + c, 0); } return ['pss', h, salt]; } throw Error('unsupported signature type ' + id); };
  const signedBy = async (c, issuer) => { try { if (!same(c.issuer, issuer.subject)) return false; const [k, h, s] = sigAlg(c.alg); return await check(k, h, issuer, c.sig, c.tbs, s); } catch (e) { return false; } };
  let lists; const pem = t => [...t.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END/g)].map(m => { try { return readCert(XR.bytes(atob(m[1].replace(/\s/g, '')))); } catch (e) { return null; } }).filter(Boolean);
  XR.trustLists = again => !again && lists || (lists = Object.fromEntries(Object.entries(XR.TRUST || {}).map(([k, v]) => [k, pem(v)])));
  /* Follow the chain up from the signer. Returns the list it reaches, or null. Every link must verify and be in date when it was used. */
  const trace = async (chain, when, wanted) => {
    let c = chain[0]; const seen = [c], pool = chain.slice(1), L = XR.trustLists();
    for (let hop = 0; hop < 8; hop++) {
      for (const w of wanted) if ((L[w] || []).some(a => same(a.raw, c.raw)) && (hop > 0 || w === 'legacySigners' || !c.ca)) return { list: w, top: c, chain: seen };
      let up = null; for (const w of wanted) { for (const a of L[w] || []) if (await signedBy(c, a) && a.ca && when >= a.from && when <= a.to) { up = { list: w, top: a, chain: [...seen, a] }; break; } if (up) return up; }
      for (const n of pool) if (!seen.includes(n) && n.ca && when >= n.from && when <= n.to && await signedBy(c, n)) { up = n; break; } if (!up) return null; c = up; seen.push(c);
    } return null;
  };

  /* ---------- trusted timestamps (RFC 3161) ---------- */
  const timestamp = async (tok, candidates) => {
    let n = der(tok), k = kids(n); if (k[0].tag === 0x30) k = kids(n = k.find((x, i) => i > 0 && x.tag === 0x30)); const sd = kids(kids(k[1])[0]), encap = kids(sd[2]), tst = kids(encap[1])[0].val, info = kids(der(tst)), imprint = kids(info[2]), halg = HOID[oid(kids(imprint[0])[0])], want = imprint[1].val, gen = time(info.find(x => x.tag === 0x18));
    let ok = false; for (const c of candidates) if (halg && same(new Uint8Array(await sub().digest(halg, c)), want)) ok = true; if (!ok) return { time: gen, ok: false, why: 'the timestamp belongs to different data' };
    const certs = (sd.find(x => x.tag === 0xa0) ? kids(sd.find(x => x.tag === 0xa0)) : []).map(x => { try { return readCert(x.raw); } catch (e) { return null; } }).filter(Boolean), si = kids(kids(sd[sd.length - 1])[0]), sid = kids(si[1]), dh = HOID[oid(kids(si[2])[0])], attrs = si.find((x, i) => i > 2 && x.tag === 0xa0), rest = si.slice(attrs ? si.indexOf(attrs) + 1 : 3);
    const signer = certs.find(c => sid.length > 1 && same(c.issuer, sid[0].raw) && same(c.serial, sid[1].val)); if (!signer || !dh) return { time: gen, ok: false, why: 'the timestamp signer isn’t included' };
    let data = tst; if (attrs) { const md = kids(attrs).find(a => oid(kids(a)[0]) === '1.2.840.113549.1.9.4'); if (!md || !same(kids(kids(md)[1])[0].val, new Uint8Array(await sub().digest(dh, tst)))) return { time: gen, ok: false, why: 'the timestamp was altered' }; data = attrs.raw.slice(); data[0] = 0x31; }
    const [kind, h, salt] = sigAlg(rest[0], dh); if (!await check(kind, h, signer, rest[1].val, data, salt)) return { time: gen, ok: false, why: 'the timestamp signature is wrong' };
    const t = await trace([signer, ...certs.filter(c => c !== signer)], gen, ['tsa', 'legacy']); return { time: gen, ok: true, by: signer.name.o || signer.name.cn, trusted: !!t && signer.eku.includes('1.3.6.1.5.5.7.3.8') };
  };

  /* ---------- where the credentials sit in the file ---------- */
  const locate = (d, im) => {
    if (im.format === 'JPEG') { const runs = new Map(); let regions = []; for (const p of im.parts) { if (d[p.start] !== 0xff || d[p.start + 1] !== 0xeb || d[p.start + 4] !== 0x4a || d[p.start + 5] !== 0x50) continue; const inst = u16(d, p.start + 6), seq = u32(d, p.start + 8), b = d.subarray(p.start + 12, p.end); if (!runs.has(inst)) runs.set(inst, []); runs.get(inst).push({ seq, b, p }); }
      for (const r of runs.values()) { r.sort((a, b) => a.seq - b.seq); const bytes = join(r.map((x, i) => i ? x.b.subarray(8) : x.b)); if (XR.latin1(bytes, 4, 8) === 'jumb' && XR.indexOf(bytes.subarray(0, 80), 'c2pa') >= 0) return { bytes, regions: r.map(x => [x.p.start, x.p.end]) }; } return null; }
    if (im.format === 'PNG') { const c = (im.chunks || []).find(c => c.type === 'caBX'); return c ? { bytes: d.subarray(c.start, c.end), regions: [[c.start - 8, c.end + 4]] } : null; }
    if (im.format === 'WebP') { const p = im.parts.find(p => XR.latin1(d, p.start, p.start + 4) === 'C2PA'); if (!p) return null; const n = XR.u32le(d, p.start + 4); return { bytes: d.subarray(p.start + 8, p.start + 8 + n), regions: [[p.start, p.end]] }; }
    if (im.format === 'GIF') { const at = XR.indexOf(d, '\x21\xff\x0bC2PA_GIF'); if (at < 0) return null; const out = []; let p = at + 14; while (p < d.length && d[p]) { out.push(d.subarray(p + 1, p + 1 + d[p])); p += d[p] + 1; } return { bytes: join(out), regions: [[at, p + 1]] }; }
    if (im.format === 'TIFF') { const le = d[0] === 0x49, u2 = o => le ? XR.u16le(d, o) : u16(d, o), u4 = o => le ? XR.u32le(d, o) : u32(d, o); let o = u4(4); for (let g = 0; o && o + 2 < d.length && g < 20; g++) { const n = u2(o); for (let i = 0; i < n; i++) { const e = o + 2 + i * 12; if (u2(e) === 0xcd41) { const len = u4(e + 4), p = u4(e + 8); return { bytes: d.subarray(p, p + len), regions: [[p, p + len], [e, e + 12]] }; } } o = u4(o + 2 + n * 12); } return null; }
    if (d.length > 16 && XR.latin1(d, 4, 8) === 'ftyp') { for (const b of bmff(d)) if (b.type === 'uuid' && XR.hex(d.subarray(b.start + b.head, b.start + b.head + 16)) === 'd8fec3d61b0e483c92975828877ec481') { let p = b.start + b.head + 20, s = ''; while (d[p]) s += String.fromCharCode(d[p++]); p++; if (s === 'manifest' || s === 'original') return { bytes: d.subarray(p + 8, b.end), regions: [[b.start, b.end]] }; } }
    return null;
  };
  const bmff = d => { const out = []; let p = 0; while (p + 8 <= d.length) { let n = u32(d, p), head = 8; const type = XR.latin1(d, p + 4, p + 8); if (n === 1) { n = u32(d, p + 8) * 4294967296 + u32(d, p + 12); head = 16; } if (n === 0) n = d.length - p; if (n < head) break; out.push({ type, start: p, head, end: Math.min(d.length, p + n) }); p += n; } return out; };

  /* ---------- JUMBF boxes ---------- */
  const boxes = (b, p = 0, end = b.length, depth = 0) => {
    const out = []; if (depth > 12) return out;
    while (p + 8 <= end) { let n = u32(b, p), h = 8; const type = XR.latin1(b, p + 4, p + 8); if (n === 1) { n = u32(b, p + 8) * 4294967296 + u32(b, p + 12); h = 16; } if (n === 0) n = end - p; if (n < h || p + n > end) break; const x = { type, start: p, body: p + h, end: p + n, data: b.subarray(p + h, p + n) };
      if (type === 'jumb') { x.kids = boxes(b, x.body, x.end, depth + 1); const j = x.kids[0]; if (j && j.type === 'jumd') { x.kind = XR.latin1(j.data, 0, 4); const t = j.data[16]; if (t & 2) { let e = 17; while (e < j.data.length && j.data[e]) e++; x.label = XR.utf8(j.data.subarray(17, e)); } } x.kids = x.kids.slice(1); }
      out.push(x); p += n; } return out;
  };
  const content = x => { const k = x.kids || []; const c = k.find(y => y.type === 'cbor'); if (c) return XR.cbor(c.data).value; const j = k.find(y => y.type === 'json'); if (j) return JSON.parse(XR.utf8(j.data)); const f = k.find(y => y.type === 'bidb'); if (f) { const m = k.find(y => y.type === 'bfdb'); return { file: f.data, mime: m ? XR.latin1(m.data, 1).replace(/\0[\s\S]*$/, '') : '' }; } return null; };

  /* ---------- does the signature still match the picture? ---------- */
  const covered = (ranges, regions) => ranges.filter(([a, b]) => { let left = b - a; for (const [s, e] of regions) left -= Math.max(0, Math.min(b, e) - Math.max(a, s)); return left > 64; });
  const bindData = async (d, a, alg, loc, grown) => { const block = [Math.min(...loc.regions.map(x => x[0])), Math.max(...loc.regions.map(x => x[1]))], ex = (a.exclusions || []).map(e => grown && e.start === block[0] ? block : [e.start, e.start + e.length]).sort((x, y) => x[0] - y[0]), parts = []; let p = 0; for (const [s, e] of ex) { if (s < p || e > d.length || !(e >= s)) return { ok: false }; parts.push(d.subarray(p, s)); p = e; } parts.push(d.subarray(p)); return { ok: same(await sha(a.alg || alg, join(parts)), a.hash), gaps: covered(ex, loc.regions) }; };
  const jpegBoxes = (d, im, loc) => { const out = [], NAME = m => m === 0xd8 ? 'SOI' : m === 0xd9 ? 'EOI' : m === 0xda ? 'SOS' : m === 0xdb ? 'DQT' : m === 0xc4 ? 'DHT' : m === 0xdd ? 'DRI' : m === 0xfe ? 'COM' : m >= 0xe0 && m < 0xf0 ? 'APP' + (m - 0xe0) : m >= 0xc0 && m < 0xd0 ? 'SOF' + (m - 0xc0) : m >= 0xd0 && m < 0xd8 ? 'RST' + (m - 0xd0) : 'x' + m.toString(16); let p = 0;
    while (p + 2 <= d.length && d[p] === 0xff) { const m = d[p + 1]; let e = p + 2; if (m !== 0xd8 && m !== 0xd9 && !(m >= 0xd0 && m < 0xd8)) e += u16(d, p + 2); if (m === 0xda || m >= 0xd0 && m < 0xd8) while (e < d.length && !(d[e] === 0xff && d[e + 1] !== 0)) e++; const name = loc.regions.some(([s, x]) => p >= s && p < x) ? 'C2PA' : NAME(m), last = out[out.length - 1]; if (name === 'C2PA' && last && last.name === name) last.end = e; else out.push({ name, start: p, end: e }); p = e; if (m === 0xd9) break; } if (p < d.length) out.push({ name: 'c2pa.after', start: p, end: d.length }); return out; };
  const bindBoxes = async (d, a, alg, im, loc) => { let list; if (im.format === 'JPEG') list = jpegBoxes(d, im, loc); else if (im.format === 'PNG') list = [{ name: 'PNGh', start: 0, end: 8 }, ...im.chunks.map(c => ({ name: c.type === 'caBX' ? 'C2PA' : c.type, start: c.start - 8, end: c.end + 4 }))]; else return { unsupported: true };
    let i = 0; for (const g of a.boxes || []) { const s = i; for (const n of g.names) { if (!list[i] || list[i].name !== n) return { ok: false }; i++; } if (g.names.length === 1 && g.names[0] === 'C2PA') continue; if (g.excluded || !same(await sha(g.alg || a.alg || alg, d.subarray(list[s].start, list[i - 1].end)), g.hash)) return { ok: false }; } return { ok: i === list.length && list[i - 1].end >= d.length, gaps: [] }; };
  const bindBmff = async (d, a, alg, label, loc) => { if (a.merkle) return { unsupported: true }; const v2 = !/\.bmff$/.test(label), parts = [], gone = []; for (const b of bmff(d)) { let skip = false; for (const x of a.exclusions || []) { if (x.xpath.split('/').length > 2) return { unsupported: true }; if (x.xpath !== '/' + b.type) continue; if (x.subset || x.flags && x.flags.length) return { unsupported: true }; if (x.length != null && x.length !== b.end - b.start) continue; if ((x.data || []).every(q => same(d.subarray(b.start + q.offset, b.start + q.offset + q.value.length), q.value))) skip = true; } if (skip) { if (!/^(ftyp|free|skip|mfra)$/.test(b.type)) gone.push([b.start, b.end]); continue; } if (v2) { const o = new Uint8Array(8); new DataView(o.buffer).setUint32(4, b.start); parts.push(o); } parts.push(d.subarray(b.start, b.end)); } return { ok: same(await sha(a.alg || alg, join(parts)), a.hash), gaps: covered(gone, loc.regions) }; };

  const COSE = { '-7': ['ec', 'SHA-256'], '-35': ['ec', 'SHA-384'], '-36': ['ec', 'SHA-512'], '-37': ['pss', 'SHA-256'], '-38': ['pss', 'SHA-384'], '-39': ['pss', 'SHA-512'], '-8': ['ed', ''] };
  const agent = x => !x ? null : typeof x === 'string' ? x : [x.name, x.version].filter(Boolean).join(' ') || null;
  const list = x => Array.isArray(x) ? x : x == null ? [] : [x];

  const readManifest = async (box, all, state) => {
    const find = l => (box.kids || []).find(k => k.label === l), store = find('c2pa.assertions'), cb = (box.kids || []).find(k => /^c2pa\.claim(\.v2)?$/.test(k.label || '')), sg = find('c2pa.signature'), m = { id: box.label, problems: [], actions: [], ingredients: [], thumbs: [], extra: [] }, bad = (code, text) => m.problems.push({ code, text });
    if (!cb || !sg) { bad('claim', 'The signed statement or its signature is missing.'); return m; }
    const claimBytes = cb.kids.find(k => k.type === 'cbor').data, claim = XR.cbor(claimBytes).value; m.alg = claim.alg || 'sha256'; const gi = list(claim.claim_generator_info)[0]; m.tool = agent(gi) || String(claim.claim_generator || '').split(/[ (]/)[0].replace(/_/g, ' ').replace(/\//, ' ') || null; m.title = claim['dc:title'] || null;
    /* the signature itself */
    try {
      const cose = XR.cbor(sg.kids.find(k => k.type === 'cbor').data).value, prot = cose[0], ph = prot.length ? XR.cbor(prot).value : {}, un = cose[1] || {}, a = COSE[String(ph['1'] ?? un['1'])], sig = cose[3], x5 = list(ph['33'] ?? ph.x5chain ?? un['33'] ?? un.x5chain), tbs = ctx => join([[0x84], cbText(ctx), cbBytes(prot), [0x40], cbBytes(claimBytes)]);
      if (!x5.length) throw Error('it carries no certificate'); const chain = x5.map(readCert), who = chain[0]; m.signer = { name: who.name.cn || who.name.o || 'unnamed', org: who.name.o || null, issuer: who.issuerName.o || who.issuerName.cn || null, from: who.from, to: who.to };
      if (!a) { m.unsupported = true; throw Error('its signature type isn’t supported here'); } let ok; try { ok = await check(a[0], a[1], who, sig, tbs('Signature1'), a[0] === 'ec' ? 'raw' : undefined); } catch (e) { if (a[0] === 'ed') { m.unsupported = true; throw Error('this browser can’t check Ed25519 signatures'); } throw e; } m.sigOk = ok; if (!ok) bad('signature', 'The signature doesn’t match the signed statement. It was altered or forged.');
      const tk = (un.sigTst2 || un.sigTst || {}).tstTokens; if (tk && tk[0]) try { m.stamp = await timestamp(tk[0].val, [un.sigTst2 ? join([[0x84], cbText('CounterSignature'), cbBytes(prot), [0x40], cbBytes(cbBytes(sig))]) : tbs('CounterSignature')]); } catch (e) { m.stamp = { ok: false, why: 'the timestamp couldn’t be read' }; }
      const proven = m.stamp && m.stamp.ok && m.stamp.trusted, when = proven ? m.stamp.time : state.now; m.inDate = when >= who.from && when <= who.to; const good = who.eku.some(e => ['1.3.6.1.5.5.7.3.4', '1.3.6.1.5.5.7.3.36', '1.3.6.1.4.1.62558.2.1'].includes(e)) && !who.ca, t = ok && good ? await trace(chain, when, ['official', 'legacySigners', 'legacy']) : null; m.trust = !t || !m.inDate ? null : t.list === 'official' ? 'official' : 'legacy';
      if (!t && ok && good && !proven) { const old = await trace(chain, (who.from + Math.min(who.to, state.now)) / 2, ['official', 'legacySigners', 'legacy']); if (old && state.now > who.to) m.expired = old.list === 'official' ? 'official' : 'legacy'; } else if (t && !m.inDate) m.expired = t.list === 'official' ? 'official' : 'legacy';
    } catch (e) { if (m.sigOk === undefined) bad(m.unsupported ? 'unsupported' : 'signature', `The signature couldn’t be checked: ${e.message}.`); }
    /* every signed part of the statement */
    const refs = [...list(claim.assertions), ...list(claim.created_assertions), ...list(claim.gathered_assertions)], gone = new Set(list(claim.redacted_assertions)), got = new Map(); for (const k of store ? store.kids : []) if (k.label) got.set(k.label, k);
    for (const r of refs) { const label = String(r.url || '').split('/').pop(), k = got.get(label); if (!k) { if (![...state.redacted, ...gone].some(g => g.endsWith(label))) bad('assertion', `A signed part (“${label}”) is missing.`); continue; } let ok = false; try { ok = same(await sha(r.alg || m.alg, state.bytes.subarray(k.body, k.end)), r.hash); } catch (e) { } if (!ok) bad('assertion', `A signed part (“${label}”) was changed after signing.`); k.signed = ok; }
    if (refs.length > 1 && refs.every(r => got.has(String(r.url || '').split('/').pop())) && [...got.values()].every(k => !k.signed) && m.sigOk) { m.problems = []; bad('unsupported', 'It uses an early trial version of the format that can’t be checked.'); }
    for (const [label, k] of got) {
      if (!k.signed) continue; let v; try { v = content(k); } catch (e) { continue; } if (!v) continue; const base = label.replace(/__\d+$/, '');
      if (/^c2pa\.actions/.test(base)) for (const a of list(v.actions)) m.actions.push({ what: String(a.action || ''), when: a.when ? String(a.when) : null, tool: agent(a.softwareAgent), source: a.digitalSourceType ? String(a.digitalSourceType).split('/').pop() : null, note: a.description || a.parameters && a.parameters.description || a.reason || null });
      else if (/^c2pa\.ingredient/.test(base)) { const ref = v.activeManifest || v.c2pa_manifest; m.ingredients.push({ title: v['dc:title'] || null, format: v['dc:format'] || null, relation: v.relationship || null, ref: ref && ref.url ? String(ref.url).split('/c2pa/').pop().split('/')[0].replace(/^self#jumbf=/, '') : null, hash: ref && ref.hash, alg: ref && ref.alg }); }
      else if (/^c2pa\.hash\.(data|boxes|bmff)/.test(base)) m.binding = { base, v }; else if (/^c2pa\.thumbnail/.test(base) && v.file) m.thumbs.push({ label, bytes: v.file.slice(), mime: v.mime });
      else if (base === 'stds.schema-org.CreativeWork') m.author = list(v.author).map(a => a && a.name).filter(Boolean).join(', ') || null; else if (/^cawg\.identity/.test(base)) m.extra.push('A named identity is attached. This app doesn’t check it.');
      else if (/training-mining/.test(base)) { const e = v.entries || {}; if (Object.values(e).some(x => x && x.use === 'notAllowed')) m.extra.push('The creator asks that it isn’t used to train AI.'); } else if (/^stds\.(exif|iptc)|^c2pa\.metadata|^cawg\.metadata/.test(base)) m.meta = Object.assign(m.meta || {}, v);
    }
    return m;
  };

  /* -> { status, manifests, active, gaps, remote } ; status: verified | legacy | expired | unknown-signer | changed | forged | unchecked | damaged */
  XR.credentials = async (d, im, opt = {}) => {
    const loc = locate(d, im); if (!loc) return null; const out = { status: 'damaged', manifests: [], active: null, size: loc.bytes.length, gaps: [] };
    if (!sub()) { out.status = 'unchecked'; out.why = 'this browser page has no access to the signature checker'; return out; }
    let top; try { top = boxes(loc.bytes).find(x => x.label === 'c2pa'); } catch (e) { } if (!top || !top.kids.length) return out;
    const state = { bytes: loc.bytes, now: opt.now || Date.now(), redacted: [] }; for (const b of top.kids) { const c = (b.kids || []).find(k => /^c2pa\.claim/.test(k.label || '')); try { state.redacted.push(...list(XR.cbor(c.kids.find(k => k.type === 'cbor').data).value.redacted_assertions)); } catch (e) { } }
    for (const b of top.kids.slice(0, 60)) if (b.label) { try { out.manifests.push(await readManifest(b, top.kids, state)); } catch (e) { out.manifests.push({ id: b.label, problems: [{ code: 'claim', text: 'This part of the history is damaged.' }], actions: [], ingredients: [], thumbs: [], extra: [] }); } const m = out.manifests[out.manifests.length - 1]; m.kind = b.kind; m.box = b; }
    if (!out.manifests.length) return out; const a = out.active = out.manifests[out.manifests.length - 1], byId = new Map(out.manifests.map(m => [m.id, m]));
    for (const m of out.manifests) for (const g of m.ingredients) { const t = g.ref && byId.get(g.ref); g.manifest = t ? t.id : null; if (g.ref && !t) m.problems.push({ code: 'history', text: `The earlier version “${g.title || g.ref}” is listed but its record is missing.` }); }
    /* an "update" record doesn't cover pixels itself; its parent does */
    let h = a; for (let i = 0; i < 20 && h && !h.binding; i++) { const p = h.ingredients.find(g => g.relation === 'parentOf' && g.manifest); h = p && byId.get(p.manifest); } let bind = null; const has0 = c => a.problems.some(p => p.code === c);
    if (h && h.binding) { const { base, v } = h.binding; try { bind = base === 'c2pa.hash.data' ? await bindData(d, v, h.alg, loc, h !== a) : base === 'c2pa.hash.boxes' ? await bindBoxes(d, v, h.alg, im, loc) : await bindBmff(d, v, h.alg, base.replace(/\.v\d$/, x => x), loc); } catch (e) { bind = { ok: false }; } }
    if (has0('unsupported')) out.bindUnknown = true; else if (!bind) a.problems.push({ code: 'binding', text: 'The record isn’t tied to this picture’s contents, so it could have been copied from another file.' }); else if (bind.unsupported) out.bindUnknown = true; else if (!bind.ok) a.problems.push({ code: 'content', text: 'The picture was changed after it was signed.' }); else if ((bind.gaps || []).some(([s, e]) => im.parts.some(p => p.kind === 'pixels' && p.start < e && p.end > s))) a.problems.push({ code: 'binding', text: 'The signature skips part of the picture itself, so it doesn’t protect what you see.' }); out.gaps = bind && bind.gaps || []; if (h && h !== a && h.sigOk === false) a.problems.push({ code: 'signature', text: 'The record that covers the pixels has a wrong signature.' });
    const has = c => a.problems.some(p => p.code === c);
    out.status = has('claim') ? 'damaged' : has('signature') || has('assertion') ? 'forged' : has('content') || has('binding') ? 'changed' : has('unsupported') || out.bindUnknown ? 'unchecked' : a.trust === 'official' ? 'verified' : a.trust === 'legacy' ? 'legacy' : a.expired ? 'expired' : 'unknown-signer';
    out.history = out.manifests.filter(m => m !== a && m.problems.length).length; for (const m of out.manifests) { delete m.box; delete m.binding; } return out;
  };
}
