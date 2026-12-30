/* Seal a photo: a receipt that ties a file's exact and visual fingerprints to its details before a website strips them.
   XR.lookPrint(grey) -> 64 hex digits that survive shrinking and re-saving. XR.sealMake(...) -> receipt. XR.sealCheck(...) -> result.
   A receipt has no signature. It becomes evidence only when an outside service has time-stamped the receipt file. */
{
  const N = 32, K = 16, C = Array.from({ length: K }, (_, u) => Float64Array.from({ length: N }, (_, x) => Math.cos((2 * x + 1) * u * Math.PI / (2 * N))));
  XR.lookPrint = ({ data, w, h, stride = w }) => {
    const sum = new Float64Array(N * N), cnt = new Float64Array(N * N); if (w < N || h < N) return null; for (let y = 0; y < h; y++) { const r = Math.floor(y * N / h) * N; for (let x = 0; x < w; x++) { const i = r + Math.floor(x * N / w); sum[i] += data[y * stride + x]; cnt[i]++; } } for (let i = 0; i < sum.length; i++) sum[i] /= cnt[i];
    const co = []; for (let v = 0; v < K; v++) for (let u = 0; u < K; u++) { let t = 0; for (let y = 0; y < N; y++) { let a = 0; for (let x = 0; x < N; x++) a += sum[y * N + x] * C[u][x]; t += a * C[v][y]; } co.push(t); }
    if (Math.max(...co.slice(1).map(Math.abs)) < 200) return null; /* a blank picture has nothing to compare */
    const mid = co.slice(1).sort((a, b) => a - b)[127]; let s = ''; for (let i = 0; i < 256; i += 4) s += ((i && co[i] > mid ? 8 : 0) | (co[i + 1] > mid ? 4 : 0) | (co[i + 2] > mid ? 2 : 0) | (co[i + 3] > mid ? 1 : 0)).toString(16); return s;
  };
  XR.lookGap = (a, b) => { let n = 0; for (let i = 0; i < 64; i++) for (let v = parseInt(a[i], 16) ^ parseInt(b[i], 16); v; v &= v - 1) n++; return n; };
  const sha = async d => XR.hex(new Uint8Array(await crypto.subtle.digest('SHA-256', d)));
  const SAFE = new Set(['Camera maker', 'Camera model', 'Software', 'Shutter time (s)', 'F-number', 'ISO', 'Taken', 'Focal length (mm)', 'Focal length, 35 mm equivalent', 'Lens model', 'Flash']);
  XR.sealMake = async (d, { name = '', look = null, full = false, now = Date.now() } = {}) => {
    const im = XR.parseImage(d); if (im.format === 'unknown') throw Error('That file isn’t a picture this app knows'); const rep = (await XR.origin({ d, im, name: '', ex: im.exif ? XR.readExif(d, im.exif) : null, x: im.xmp ? XR.readXmp(im.xmp) : {}, xmpText: im.xmp || '', now })).verdict, all = XR.everything(d, im, { xmpText: im.xmp || '' }), det = {};
    for (const g of all) for (const [k, v] of g.rows) if (full ? g.title !== 'How the file was packed' : SAFE.has(k) && /^(Camera and file|How the photo was taken)$/.test(g.title)) (det[g.title] = det[g.title] || {})[k] = v;
    return { type: 'PixelSleuth seal', version: 1, madeByThisDevicesClock: new Date(now).toISOString(), file: { name, bytes: d.length, format: im.format, width: im.width, height: im.height, sha256: await sha(d) }, visualFingerprint: look, privateDetails: full ? 'included' : 'left out of this receipt; the exact fingerprint still covers them inside the original', details: det, originCheck: rep.title, note: 'This receipt proves nothing until an outside service time-stamps it. Then it shows the original file existed by that time. It does not show the picture is genuine.' };
  };
  XR.sealCheck = async (text, d, look) => {
    let r; try { r = JSON.parse(text); } catch (e) { } if (!r || r.type !== 'PixelSleuth seal' || !r.file || !/^[0-9a-f]{64}$/.test(r.file.sha256)) throw Error('That isn’t a PixelSleuth receipt'); const same = await sha(d) === r.file.sha256, ok = typeof r.visualFingerprint === 'string' && /^[0-9a-f]{64}$/.test(r.visualFingerprint), gap = ok && look ? XR.lookGap(look, r.visualFingerprint) : null;
    /* Measured on 97 pictures: web-size copies differ by 14 at most, very small ones by 26, and a recoloured, retouched version by 22. */
    return { kind: same ? 'exact' : gap === null ? 'unknown' : gap <= 16 ? 'looks' : gap <= 70 ? 'maybe' : 'different', gap, receipt: r };
  };
}
