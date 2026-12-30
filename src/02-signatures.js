/* Port of binwalk 2.3's signature engine (MIT, (c) 2010-2015 Craig Heffner).
   Runs binwalk's own signature files, held in data/ and bundled as XR.MAGIC. */
{
  const pyInt = s => {
    s = s.trim(); const neg = s[0] === '-', t = neg ? s.slice(1) : s; let v;
    if (/^0[xX][0-9a-fA-F]+$/.test(t) || /^0[oO][0-7]+$/.test(t) || /^0[bB][01]+$/.test(t) || /^([1-9]\d*|0+)$/.test(t)) v = BigInt(t); else return null;
    if (neg) v = -v; return v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v;
  };
  const unescape = s => s.replace(/\\(x[0-9a-fA-F]{2}|[0-7]{1,3}|[\s\S])/g, (m, e) => {
    if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', v: '\v' }[e] ?? m;
  });
  /* + - * / ** ^ and parentheses, with Python's precedence. Anything else gives null, as in binwalk. */
  const math = expr => {
    const t = expr.match(/0[xX][0-9a-fA-F]+|\d+|\*\*|[-+*/^()]|\S/g) || []; let i = 0; const bad = {};
    const atom = () => { const x = t[i++]; if (x === '(') { const v = xor(); if (t[i++] !== ')') throw bad; return v; } const v = x === undefined ? null : pyInt(x); if (v === null) throw bad; return Number(v); };
    const unary = () => t[i] === '-' ? (i++, -unary()) : t[i] === '+' ? (i++, unary()) : pow();
    const pow = () => { const a = atom(); if (t[i] === '**') { i++; return a ** unary(); } return a; };
    const mul = () => { let a = unary(); while (t[i] === '*' || t[i] === '/') a = t[i++] === '*' ? a * unary() : a / unary(); return a; };
    const add = () => { let a = mul(); while (t[i] === '+' || t[i] === '-') a = t[i++] === '+' ? a + mul() : a - mul(); return a; };
    const xor = () => { let a = add(); while (t[i] === '^') { i++; a = Number(BigInt(a) ^ BigInt(add())); } return a; };
    try { const v = xor(); return i === t.length ? v : null; } catch (e) { return null; }
  };
  const fmt = (f, v) => f.replace(/%([-0 #+]*)(\d*)(?:\.(\d+))?l*([a-zA-Z%])/g, (m, fl, w, pr, c) => {
    let s; if (c === '%') return '%';
    if (c === 's') { s = String(v); if (pr !== undefined) s = s.slice(0, +pr); }
    else if (c === 'c') s = typeof v === 'string' ? v : String.fromCharCode(Number(v) & 255);
    else {
      if (typeof v === 'number') v = Math.trunc(v); const neg = v < 0; if (neg) v = -v;
      s = c === 'x' || c === 'X' ? v.toString(16) : c === 'o' ? v.toString(8) : v.toString();
      if (c === 'X') s = s.toUpperCase(); if (pr) s = s.padStart(+pr, '0');
      if (fl.includes('#') && /x/i.test(c)) s = '0' + c + s;
      if (fl.includes('0') && !fl.includes('-') && w) s = s.padStart(+w - neg, '0'); if (neg) s = '-' + s;
    }
    if (w) s = fl.includes('-') ? s.padEnd(+w) : s.padStart(+w); return s;
  });
  const OPS = ['**', '<<', '>>', '&', '|', '*', '+', '-', '/', '~', '^'];
  const SIZE = { byte: 1, short: 2, long: 4, date: 4, quad: 8 };
  const parseLine = line => {
    const m = line.replace(/\\ /g, '\\x20').match(/^(\S+)\s+(\S+)\s+(\S+)(?:\s+([\s\S]*))?$/); if (!m) throw Error('Bad signature: ' + line);
    const L = { text: line, tags: {}, level: (m[1].match(/>/g) || []).length };
    const off = m[1].replace(/>/g, ''), oi = pyInt(off); L.offset = oi === null ? off : oi;
    let type = m[2]; for (const o of OPS) if (type.includes(o)) { const k = type.indexOf(o); L.op = o; L.opv = type.slice(k + o.length); type = type.slice(0, k); const n = pyInt(L.opv); if (n !== null) L.opv = n; break; }
    L.signed = true; if (type[0] === 'u') { L.signed = false; type = type.slice(1); }
    L.le = false; if (type.startsWith('be')) type = type.slice(2); else if (type.startsWith('le')) { L.le = true; type = type.slice(2); }
    let val = m[3]; L.cond = '='; if ('=!><&|^~'.includes(val[0])) { L.cond = val[0]; val = val.slice(1); }
    L.type = type;
    if (val === 'x') L.value = null;
    else if (type === 'string') { if (val.includes('*')) { const p = val.split('*'); val = p[0]; for (const n of p.slice(1)) val = val.repeat(Number(pyInt(n))); } L.value = unescape(val); }
    else if (type === 'regex') { L.regex = true; val = val.replace(/\\.|\[[^\]]*\]|\./g, m => m === '.' ? '[^\\n]' : m); /* Python's dot matches \r */ L.value = new RegExp(val, 'g'); L.anchored = new RegExp('^(?:' + val + ')'); }
    else { L.value = pyInt(val); if (L.value === null) throw Error('Bad value: ' + line); }
    if (type === 'string') L.size = L.value ? L.value.length : 128; else if (type === 'regex') L.size = 128; else if (SIZE[type]) L.size = SIZE[type]; else throw Error('Bad type: ' + line);
    L.format = (m[4] || '').replace(/%ll/g, '%l');
    L.format = L.format.replace(/\{.*?\}/g, t => { t = t.slice(1, -1); const c = t.indexOf(':'); if (c < 0) L.tags[t] = true; else L.tags[t.slice(0, c)] = t.slice(c + 1); return ''; }).trim();
    return L;
  };
  const load = files => {
    const sigs = [];
    for (const f of files) {
      let sig = null;
      for (let line of XR.MAGIC[f].split('\n')) {
        line = line.split('#')[0].trim(); if (!line || line[0] === '!') continue;
        const L = parseLine(line);
        if (L.level === 0) { sig = { id: sigs.length, file: f, lines: [L], title: L.format, offset: L.offset, weight: Number(L.tags.confidence ?? L.size) }; sigs.push(sig); }
        else if (sig) sig.lines.push(L);
      }
    }
    for (const s of sigs) {
      const L = s.lines[0]; if (L.regex) { s.re = L.value; continue; }
      if (L.type === 'string') s.sig = L.value;
      else { let v = BigInt.asUintN(L.size * 8, BigInt(L.value)), a = []; for (let i = 0; i < L.size; i++) { a.push(Number(v & 255n)); v >>= 8n; } if (!L.le) a.reverse(); s.sig = String.fromCharCode(...a); }
    }
    return sigs.sort((a, b) => b.weight - a.weight);   /* longest signatures win, as in binwalk */
  };
  const cache = {};
  XR.signatures = (set = 'default') => cache[set] || (cache[set] = load(Object.keys(XR.MAGIC).filter(f => (f === 'binarch') === (set === 'opcodes')).sort()));

  const read = (d, o, size, le, signed) => {
    if (o < 0 || o + size > d.length) return 0;
    if (size === 1) return signed ? d[o] << 24 >> 24 : d[o];
    if (size === 2) { const v = le ? XR.u16le(d, o) : XR.u16be(d, o); return signed ? v << 16 >> 16 : v; }
    if (size === 4) { const v = le ? XR.u32le(d, o) : XR.u32be(d, o); return signed ? v | 0 : v; }
    const a = BigInt(le ? XR.u32le(d, o) : XR.u32be(d, o)), b = BigInt(le ? XR.u32le(d, o + 4) : XR.u32be(d, o + 4)), v = le ? b << 32n | a : a << 32n | b;
    return signed ? BigInt.asIntN(64, v) : v;
  };
  const doMath = (d, base, e) => {
    if (e.includes('.') && e.includes('(')) {
      const rep = {};
      for (let i = e.indexOf('.'); i !== -1; i = e.indexOf('.', i + 1)) {
        const s = e.slice(0, i).lastIndexOf('(') + 1, t = e[i + 1], key = e.slice(s, i) + '.' + t; if (key in rep) continue;
        const o = math(e.slice(s, i)) + base; rep[key] = t === 'b' || t === 'B' ? read(d, o, 1, 0, 1) : read(d, o, /s/i.test(t) ? 2 : 4, t === 's' || t === 'l', 1);
      }
      for (const k in rep) e = e.split(k).join(String(rep[k]));
    }
    return math(e);
  };
  const int = (a, b, f) => { const r = f(BigInt(a), BigInt(b)); return r >= -9007199254740991n && r <= 9007199254740991n ? Number(r) : r; };
  const operate = (v, op, o) => {
    switch (op) {
      case '&': return int(v, o, (a, b) => a & b); case '|': return int(v, o, (a, b) => a | b); case '^': return int(v, o, (a, b) => a ^ b);
      case '<<': return int(v, o, (a, b) => a << b); case '>>': return int(v, o, (a, b) => a >> b); case '**': return int(v, o, (a, b) => a ** b);
      case '*': return int(v, o, (a, b) => a * b); case '+': return int(v, o, (a, b) => a + b); case '-': return int(v, o, (a, b) => a - b);
      case '/': return Number(v) / Number(o); case '~': return ~o;
    }
  };
  const test = (L, v) => {
    const w = L.value; if (w === null) return true; if (L.regex) return L.anchored.test(v);
    switch (L.cond) {
      case '=': return v == w; case '>': return v > w; case '<': return v < w; case '!': return v != w;
      case '~': return v == ~w; case '^': return int(v, w, (a, b) => a ^ b) != 0; case '&': return int(v, w, (a, b) => a & b) != 0; case '|': return int(v, w, (a, b) => a | b) != 0;
    }
  };
  const analyze = (d, sig, offset) => {
    const desc = [], tags = {}; let maxLevel = 0, prevEnd = 0;
    for (let n = 0; n < sig.lines.length; n++) {
      const L = sig.lines[n]; if (L.level > maxLevel) continue;
      let lo = L.offset; if (typeof lo !== 'number') lo = Math.trunc(doMath(d, offset, lo.replace(/&\+/g, prevEnd + '+').replace(/&/g, prevEnd + '+')) ?? 0);
      const start = offset + lo; let v;
      if (L.type === 'string' || L.regex) {
        const s = Math.max(0, start), len = L.value === null && tags.strlen !== undefined && L.tags.string ? Number(tags.strlen) : L.size;
        v = XR.latin1(d, s, Math.min(d.length, Math.max(s, start + len)));
        if (L.value === null && !(tags.strlen !== undefined && L.tags.string)) v = v.split('\0')[0].split('\r')[0].split('\n')[0];
      } else v = read(d, start, L.size, L.le, L.signed);
      if (L.op) v = operate(v, L.op, typeof L.opv === 'string' ? doMath(d, offset, L.opv) ?? 0 : L.opv);
      if (test(L, v)) {
        if (L.type === 'date') { const t = new Date(Number(v) * 1000); v = isNaN(t) ? 'invalid timestamp' : t.toISOString().slice(0, 19).replace('T', ' '); }
        const s = fmt(L.format, v); if (s) desc.push(s);
        for (const k in L.tags) { let t = L.tags[k]; if (typeof t === 'string') { t = fmt(t, v); const i = pyInt(t); if (i !== null) t = i; } tags[k] = t; }
        if (tags.invalid) return null;
        const nx = sig.lines[n + 1]; if (nx && nx.level > L.level) prevEnd = lo + (L.type === 'string' ? v.length : L.size);
        maxLevel = L.level + 1;
      } else { if (L.level === 0) break; maxLevel = L.level; }
    }
    const text = desc.join(' ').replace(/.\\b/g, '');
    return text && /^[ -~]*$/.test(text) ? { offset, description: text, tags, sig } : null;
  };

  /* All raw matches in d. Tables keyed on the first byte keep this to one pass. */
  const candidates = (d, sigs, onlyStart) => {
    const table = sigs.table || (sigs.table = (() => { const t = Array.from({ length: 65536 }, () => null); for (const s of sigs) if (s.sig) { const a = s.sig.charCodeAt(0); if (s.sig.length === 1) for (let b = 0; b < 256; b++) (t[a << 8 | b] = t[a << 8 | b] || []).push(s); else { const k = a << 8 | s.sig.charCodeAt(1); (t[k] = t[k] || []).push(s); } } return t; })());
    const hits = new Map(), end = new Map(); const add = (s, o) => { let a = hits.get(s.id); if (!a) hits.set(s.id, a = []); a.push(o); };
    if (onlyStart) { for (const s of sigs) if (s.sig && XR.startsWith(d, s.sig, s.offset)) add(s, 0); return hits; }
    for (let i = 0; i < d.length; i++) {
      const l = table[d[i] << 8 | (i + 1 < d.length ? d[i + 1] : 0)]; if (!l) continue;
      for (const s of l) if (i >= (end.get(s.id) || 0) && XR.startsWith(d, s.sig, i)) { end.set(s.id, i + s.sig.length); add(s, i - s.offset); }
    }
    let text; for (const s of sigs) if (s.re) { text = text ?? XR.latin1(d); s.re.lastIndex = 0; let m; while ((m = s.re.exec(text))) { add(s, m.index - s.offset); if (!m[0].length) s.re.lastIndex++; } }
    return hits;
  };

  const plugin = (d, r) => {
    const t = r.description.toLowerCase(), o = r.offset;
    if (t.startsWith('zlib')) return XR.inflateZlib(d, o, { stop: Math.min(d.length, o + 33792) }).status !== 'bad';
    if (t.startsWith('gzip')) { const p = o + 10; let q = p; if (d[o + 3] & 0x1c) { while (q < d.length && d[q]) q++; q++; } return XR.inflateRaw(d, q, { stop: Math.min(d.length, o + 33792) }).status !== 'bad'; }
    if (t.startsWith('lzma compressed data')) {
      const stop = Math.min(d.length, o + 65536); if (XR.unlzma(d, o, { stop, maxOut: 1 << 22 }).status !== 'bad') return true;
      const x = XR.concat([d.subarray(o, o + 5), new Uint8Array(8).fill(255), d.subarray(o + 5, stop)]); if (XR.unlzma(x, 0, { maxOut: 1 << 22 }).status === 'bad') return false;
      r.description = [...r.description.split(',').slice(0, -1), ' missing uncompressed size'].join(','); r.nosize = true; return true;
    }
    if (t.startsWith('jffs2 filesystem')) { const c = (XR.crc32(d, o, o + 8, 0) ^ 0xffffffff) >>> 0; return c === (d[o] === 0x19 ? XR.u32be(d, o + 8) : XR.u32le(d, o + 8)); }
    if (t.startsWith('posix tar archive')) {
      let p = o; while (XR.startsWith(d, 'ustar', p + 257)) { const n = parseInt(XR.latin1(d, p + 124, p + 136).split('\0')[0].trim() || '0', 8); if (isNaN(n)) break; p += 512 * (Math.ceil(n / 512) + 1); if (p >= d.length) break; }
      r.tags.jump = p; r.end = Math.min(p, d.length); return true;
    }
    if (r.description.startsWith('ASCII cpio archive')) {
      const g = re => { const m = r.description.match(re); return m && m[1]; }, name = g(/file name: "([^"]*)"/) || '', nl = pyInt(g(/file name length: "([^"]*)"/) || '?'), fs = pyInt(g(/file size: "([^"]*)"/) || '?');
      if (nl === null || fs === null || nl !== name.length + 1) return false; r.tags.jump = 110 + fs + nl; return true;
    }
    return true;
  };

  /* onlyStart: match at offset 0 only. loose: allow results that claim to run past the end of d. */
  XR.scan = (d, opt = {}) => {
    const sigs = XR.signatures(opt.set), hits = candidates(d, sigs, opt.onlyStart), found = [], taken = new Set(), once = new Set();
    for (const s of sigs) {
      for (const o of hits.get(s.id) || []) {
        if (o < 0 || o >= d.length || taken.has(o)) continue;
        const r = analyze(d, s, o); if (!r) continue;
        if (r.tags.once) { if (once.has(s.title)) continue; once.add(s.title); }
        taken.add(o); found.push(r);
      }
    }
    found.sort((a, b) => a.offset - b.offset);
    const out = []; let skip = 0, many = null;
    for (const r of found) {
      if (r.offset < skip) continue;
      r.offset += Number(r.tags.adjust || 0);
      let ok = opt.loose || !(r.tags.size && Number(r.tags.size) + r.offset > d.length); if (ok) ok = plugin(d, r);
      const jump = r.tags.end ? d.length : Number(r.tags.jump || 0);
      if (ok && !opt.loose && Number(r.tags.jump || 0) + r.offset > d.length && !/^POSIX tar/.test(r.description)) ok = false;
      if (r.tags.location !== undefined && r.tags.location !== r.offset) ok = false;
      if (!ok) continue;
      let show = true; if (r.sig.id === many) show = false; else many = r.tags.many ? r.sig.id : null;
      if (show) out.push(r); if (jump > 0 && !opt.dumb) skip = r.offset + jump;
    }
    return out;
  };
  XR.identify = d => XR.scan(d, { onlyStart: true, loose: true })[0] || null;
}
