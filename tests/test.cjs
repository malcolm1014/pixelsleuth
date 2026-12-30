// Self-contained checks: node build.mjs && node tests/test.cjs [core.cjs] [folder of clean PNG/BMP pictures]
const fs = require('fs'), path = require('path'), vm = require('vm');
const corePath = path.resolve(process.argv[2] || path.join(__dirname, '../dist/core.cjs')), X = require(corePath);
let ok = 0, bad = 0; const T = (name, pass, extra) => { if (pass) ok++; else { bad++; console.log('FAIL', name, extra === undefined ? '' : extra); } };
let seed = 1; const rnd = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
// smooth, slightly noisy picture: the kind that used to trigger false text hits
const photo = (w, h, s) => { seed = s; const data = new Uint8ClampedArray(w * h * 4), a = [0, 1, 2].map(() => [rnd() * 3, rnd() * 3, rnd() * 6, 40 + rnd() * 150]); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = c === 3 ? 255 : a[c][3] + 45 * Math.sin(a[c][0] * x / 40 + a[c][1] * y / 40 + a[c][2]) + (rnd() + rnd() - 1) * 3; return { w, h, depth: 8, data: new Uint8Array(data.buffer) }; };
const plant = (px, text, bits) => { const b = X.bytes(text + '\0\x01\x02'); let k = 0; for (let i = 0; k < b.length * 8; i++) { if (i % 4 === 3) continue; for (let q = bits - 1; q >= 0 && k < b.length * 8; q--, k++) px.data[i] = px.data[i] & ~(1 << q) | (b[k >> 3] >> 7 - (k & 7) & 1) << q; } return px; };
const run = async (d, n, o) => (await X.analyse(d, n, o)).report, loud = r => r.findings.filter(f => f.level >= 2);
(async () => {
  for (let i = 1; i <= 12; i++) for (const deep of i < 5 ? [false, true] : [false]) { const r = await run(X.toBMP(photo(180, 130, i * 77)), 'clean.bmp', { deep }); T(`clean ${i} deep=${deep}`, !loud(r).length, loud(r).map(f => f.title + ' ' + f.tech + ' ' + (f.text || '').slice(0, 40))); }
  for (const bits of [1, 2, 3, 4]) for (const m of ['Meet me behind the old station at nine tonight.', 'the password is hunter2', 'flag{n0th1ng_t0_s33_h3r3}', 'QWxsIHRoYXQgZ2xpdHRlcnMgaXMgbm90IGdvbGQsIG15IGZyaWVuZC4=']) { const r = await run(X.toBMP(plant(photo(180, 130, bits * 31), m, bits)), 'planted.bmp'); T(`planted ${bits} bit "${m.slice(0, 16)}"`, r.findings.some(f => f.level === 3 && (f.text || '').includes(m))); }
  for (const m of ['Meet me at the café at nine – bring Zoë and the naïve one.', 'El niño está en el jardín, detrás del árbol']) { for (const bits of [1, 3]) { const r = await run(X.toBMP(plant(photo(180, 130, 40 + bits), utf(m), bits)), 'accents.bmp'); T(`accents ${bits} bit`, r.findings.some(f => f.text === m), r.findings.map(f => f.text)); }
    const r = await run(cat([X.toBMP(photo(80, 60, 3)), Buffer.from(m)]), 'after.bmp'); T('accents after the end', r.findings.some(f => f.text === m), r.findings.map(f => f.title + f.text)); }
  { const m = 'Long é message – '.repeat(700).trim(), r = await run(X.toBMP(plant(photo(400, 300, 8), utf('Start of a long story. ' + m), 1)), 'long.bmp'); T('long accented message is whole', r.findings.some(f => f.text === 'Start of a long story. ' + m), r.findings.map(f => (f.text || '').length)); }
  T('nonsense is not writing', !['33DDUUfwwwDDUU3344', 'ichichichichichichich', 'abeedcdfefedeeeefgii', 'wGTuGTuGTu7Su7T'].some(t => X.looksWritten(t))); T('long note does not crash', X.isBase64('QUJj'.repeat(400000)) === true);
  { const d = X.toBMP(photo(300, 200, 5)), r = await X.steghideEmbed(d, X.parseImage(d), 'zebra 9', 'a.txt', X.bytes('hello')), im = X.parseImage(r.file); T('steghide round trip', X.latin1(X.steghideExtract(r.file, im, 'zebra 9').data) === 'hello'); T('steghide wrong password', !X.steghideExtract(r.file, im, 'nope').found); }

  // the page's own worker, with real transfer rules
  const app = fs.readFileSync(path.join(__dirname, '../src/app.js'), 'utf8'), glue = app.match(/const workerGlue = `([\s\S]*?)`;/)[1], self = {}; let reply;
  self.postMessage = (m, t) => { if (!m.progress) reply = structuredClone(m, { transfer: t || [] }); }; new vm.Script(`(function(XR,self){${glue}})`).runInThisContext()(X, self);
  const ask = async data => { reply = null; await self.onmessage({ data: { id: 1, ...data } }); return reply; };
  const png = await toPNG(photo(200, 150, 9)), hid = await ask({ cmd: 'embed', bytes: png, password: 'pw', payName: 'n.txt', payload: X.bytes('from a png') });
  T('PNG cover becomes BMP', hid.ok && hid.data.format === 'BMP', hid.data); if (hid.ok) { const back = await ask({ cmd: 'password', bytes: hid.data.file, password: 'pw' }); T('message comes back', back.ok && back.data.text === 'from a png', back.data); }
  T('PNG capacity', (await ask({ cmd: 'capacity', bytes: png })).data.cap > 100);
  { const key = X.bytes('-----BEGIN RSA PRIVATE KEY-----\nabc\n'), im = X.parseImage(png), cut = im.end - 12, c = chunk('prVt', cat([key, key])), d = cat([png.subarray(0, cut), c, png.subarray(cut)]); const a = await ask({ cmd: 'analyse', bytes: d, name: 'k.png' }); T('two finds sharing memory reach the page', a.ok, a.data); T('both keys reported', a.ok && a.data.blobs.length >= 2, a.ok && a.data.report.findings.map(f => f.title)); }

  if (process.argv[3]) { let n = 0, hit = 0; for (const f of fs.readdirSync(process.argv[3])) { const r = await run(new Uint8Array(fs.readFileSync(path.join(process.argv[3], f))), f); n++; const l = loud(r).filter(x => x.kind !== 'note'); if (l.length) { hit++; console.log('  flagged', f, l[0].title, (l[0].text || '').slice(0, 40)); } } console.log(`clean folder: ${hit} of ${n} flagged`); }
  console.log(`${ok} passed, ${bad} failed`); process.exitCode = bad ? 1 : 0;
})();
function utf(s) { return Buffer.from(s, 'utf8').toString('latin1'); }
function cat(a) { return new Uint8Array(Buffer.concat(a.map(x => Buffer.from(x)))); }
function chunk(t, b) { const h = Buffer.alloc(4), body = cat([Buffer.from(t), b]), c = Buffer.alloc(4); h.writeUInt32BE(b.length); c.writeUInt32BE(X.crc32(body) >>> 0); return cat([h, body, c]); }
async function toPNG(px) { const raw = Buffer.alloc((px.w * 3 + 1) * px.h); for (let y = 0; y < px.h; y++) for (let x = 0; x < px.w; x++) for (let c = 0; c < 3; c++) raw[y * (px.w * 3 + 1) + 1 + x * 3 + c] = px.data[(y * px.w + x) * 4 + c]; const h = Buffer.alloc(13); h.writeUInt32BE(px.w); h.writeUInt32BE(px.h, 4); h[8] = 8; h[9] = 2; return cat([[137, 80, 78, 71, 13, 10, 26, 10], chunk('IHDR', h), chunk('IDAT', require('zlib').deflateSync(raw)), chunk('IEND', [])]); }
