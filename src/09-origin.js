/* Where did this picture come from? Gathers evidence and weighs it. XR.origin(...) -> { verdict, evidence, steps, credentials }.
   Only a checked signature counts as proof. Everything else is a clue, and says how easily it could be faked. */
{
  const AI_TOOL = /stable[ -]?diffusion|midjourney|\bdall[-·• ]?e\b|comfyui|novelai|automatic1111|invokeai|\bfirefly\b|openai|chatgpt|gpt-image|\bimagen[ -]?\d|\bgemini\b|nano banana|black forest labs|\bflux[ .-]?(1|2|pro|dev|schnell|kontext)|leonardo\.ai|ideogram|\bgrok\b|\bsdxl\b|dreamstudio|playground ai|recraft|made with google ai|ai generated/i;
  XR.AI_TOOL = AI_TOOL;
  const EDITOR = /photoshop|lightroom|gimp|affinity|pixelmator|snapseed|picsart|canva|facetune|vsco|capture one|darktable|rawtherapee|luminar|paint\.net|acorn|photopea|pixlr|polarr|meitu|faceapp|remini|topaz|photodirector|photoscape|coreldraw|paintshop/i;
  const AI_SIZE = new Set('1024x1024 1024x1536 1536x1024 1024x1792 1792x1024 832x1216 1216x832 896x1152 1152x896 768x1344 1344x768 640x1536 1536x640 512x512 768x768 1408x768 768x1408 1280x896 896x1280 928x1232 1232x928 1456x816 816x1456'.split(' '));

  /* ---------- pixels from JPEG frequency numbers ---------- */
  const COS = Array.from({ length: 8 }, (_, u) => Float32Array.from({ length: 8 }, (_, x) => Math.cos((2 * x + 1) * u * Math.PI / 16) * (u ? .5 : Math.SQRT1_2 / 2)));
  const plane = (d, im, ci, bx0 = 0, by0 = 0) => {
    const c = XR.jpegCoefs(d, im)[ci], q = im.qt[c.tq], W = c.sw * 8, H = c.sh * 8, out = new Float32Array(W * H), t = new Float32Array(64); if (!q) throw Error('no quality table');
    for (let by = by0; by < c.sh; by++) for (let bx = bx0; bx < c.sw; bx++) { const o = (by * c.sw + bx) * 64; t.fill(0); for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { const k = c.data[o + v * 8 + u] * q[v * 8 + u]; if (k) for (let x = 0; x < 8; x++) t[v * 8 + x] += k * COS[u][x]; }
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 128; for (let v = 0; v < 8; v++) s += t[v * 8 + x] * COS[v][y]; out[(by * 8 + y) * W + bx * 8 + x] = s; } } return { data: out, w: W, h: H, hs: c.h, vs: c.v };
  };

  XR.jpegPlane = plane;
  /* ---------- invisible marks some generators add (dwtDct method of the open-source invisible-watermark library) ---------- */
  const MARKS = [
    ['Stable Diffusion', Array.from('StableDiffusionV1').flatMap(c => c.charCodeAt(0).toString(2).padStart(8, '0').split('').map(Number))],
    ['Stable Diffusion XL', '101100111110110010010000011110111011000110011110'.split('').map(Number)],
    ['FLUX', '001010101111111010000111100111001111010100101110'.split('').map(Number)]];
  XR.WATERMARKS = MARKS;
  XR.watermark = (d, im) => {
    const w = im.width, h = im.height; if (w * h < 256 * 256 || w * h > 9e6) return null; let U;
    if (im.px) { const p = im.px.data; U = (x, y) => { const i = (y * w + x) * 4, r = p[i], g = p[i + 1], b = p[i + 2]; return .492 * (b - (.299 * r + .587 * g + .114 * b)); }; }
    else if (im.format === 'JPEG' && im.comps && im.comps.length === 3) { const c = plane(d, im, 1), sx = im.comps[0].h / c.hs, sy = im.comps[0].v / c.vs; U = (x, y) => .8718 * (c.data[(y / sy | 0) * c.w + (x / sx | 0)] - 128); } else return null;
    const W = w >> 2 << 2, H = h >> 2 << 2, bw = W / 2 >> 2, bh = H / 2 >> 2, N = bw * bh; let top = null;
    /* older tools worked on whole numbers centred on 128, newer ones on fractions centred on 0.5 */
    for (const mid of [128, .5]) {
      const bits = new Uint8Array(N), get = mid === 128 ? (x, y) => Math.round(U(x, y) + 128) : (x, y) => U(x, y) + .5;
      for (let j = 0, n = 0; j < bh; j++) for (let i = 0; i < bw; i++, n++) { let best = 0; for (let k = 1; k < 16; k++) { const X = (i * 4 + (k & 3)) * 2, Y = (j * 4 + (k >> 2)) * 2, v = Math.abs((get(X, Y) + get(X + 1, Y) + get(X, Y + 1) + get(X + 1, Y + 1)) / 2); if (v > best) best = v; } bits[n] = best % 36 > 18 ? 1 : 0; }
      for (const [name, mark] of MARKS) { const L = mark.length, one = new Float64Array(L), all = new Float64Array(L); for (let n = 0; n < N; n++) { one[n % L] += bits[n]; all[n % L]++; } let ok = 0, a = 0, b = 0, nb = 0; for (let k = 0; k < L; k++) { const r = one[k] / all[k]; if ((r > .498 ? 1 : 0) === mark[k]) ok++; if (mark[k]) a += r; else { b += r; nb++; } } const m = { name, bits: L, match: ok / L, gap: a / (L - nb) - b / nb, blocks: N }; if (!top || m.gap > top.gap) top = m; }
    }
    /* how far the gap between the ones and the zeros is beyond what chance gives */
    top.sigma = top.gap * Math.sqrt(N) ; top.found = top.sigma > 8 && top.gap > .06; return top;
  };

  /* ---------- was a JPEG saved more than once? ----------
     Saving at one quality and again at another leaves a comb-like rhythm in the frequency numbers. */
  const STD = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99], FREQ = [1, 8, 16, 9, 2, 3, 10, 17, 24];
  const table = q => STD.map(v => Math.min(255, Math.max(1, Math.floor((v * (q < 50 ? 5000 / q : 200 - 2 * q) + 50) / 100))));
  XR.resaved = (d, im) => {
    const c = XR.jpegCoefs(d, im)[0], q2 = im.qt[c.tq], n = c.sw * c.sh; if (!q2 || n < 1500) return null; const M = 24, hist = FREQ.map(() => new Float64Array(M + 9)); let zero = 0;
    for (let b = 0; b < n; b++) for (let f = 0; f < 9; f++) { const v = Math.abs(c.data[b * 64 + FREQ[f]]); if (v < M + 9) hist[f][v]++; }
    /* for a given first step size, how many original values land in each slot */
    const comb = (a, b) => { const o = new Float64Array(M + 9); for (let k = 0; k * a <= (M + 9) * b; k++) { const x = k * a / b, r = Math.round(x), tie = Math.abs(x - Math.floor(x) - .5) < 1e-9; if (tie) { const lo = Math.floor(x); if (lo < M + 9) o[lo] += .5; if (lo + 1 < M + 9) o[lo + 1] += .5; } else if (r < M + 9) o[r]++; } return o.map(v => v * a / b); };
    const use = []; for (let f = 0; f < 9; f++) { const h = hist[f], s = new Float64Array(M + 9); let mass = 0; for (let v = 2; v <= M; v++) { let a = 0, w = 0; for (let k = -4; k <= 4; k++) { const i = Math.abs(v + k); if (i < 2) continue; a += h[i]; w++; } s[v] = a / w; mass += h[v]; } if (mass > 400) use.push({ f, h, s, mass }); else zero++; } if (use.length < 2) return null;
    let best = { score: 0 }; for (let q = 30; q <= 97; q++) { const t1 = table(q); let num = 0, den = 0, xx = 0, k = 0; for (const { f, h, s, mass } of use) { const a = t1[FREQ[f]], b = q2[FREQ[f]]; if (a === b) continue; const e = comb(a, b); let flat = 0; const sm = v => { let t = 0, w = 0; for (let i = -4; i <= 4; i++) { const j = Math.abs(v + i); if (j < 2 || j > M + 8) continue; t += e[j]; w++; } return t / w || 1; }; for (let v = 3; v <= M; v++) { if (s[v] < 8) break; const x = e[v] / sm(v) - 1, y = h[v] / s[v] - 1, w = Math.sqrt(s[v]); num += w * x * y; den += w * x * x; xx += w * y * y; flat += x * x; k++; } } if (k < 8 || den < 1e-6) continue; const corr = num / Math.sqrt(den * xx || 1), gain = num / den; if (corr > best.score) best = { score: corr, quality: q, gain, strength: Math.sqrt(xx / k) }; }
    best.found = best.score > .8 && best.gain > .35 && best.gain < 1.8; return best;
  };

  /* ---------- does the built-in preview show the same picture? ---------- */
  const tiny = (d, im) => { const c = XR.jpegCoefs(d, im)[0]; return { w: c.bw, h: c.bh, at: (x, y) => c.data[(y * c.sw + x) * 64] }; };
  XR.previewMatch = (d, im, thumb) => {
    const t = tiny(thumb, XR.parseImage(thumb)), m = tiny(d, im), tr = t.w / t.h, a = [], b = []; if (t.w < 8 || t.h < 6 || Math.abs(im.width / im.height - tr) / tr > .06) return null;
    for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) { let s = 0, n = 0; const x0 = Math.floor(x * m.w / t.w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * m.w / t.w)), y0 = Math.floor(y * m.h / t.h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * m.h / t.h)); for (let j = y0; j < y1 && j < m.h; j++) for (let i = x0; i < x1 && i < m.w; i++) { s += m.at(i, j); n++; } if (n) { a.push(s / n); b.push(t.at(x, y)); } }
    const mean = v => v.reduce((p, c) => p + c, 0) / v.length, ma = mean(a), mb = mean(b); let xy = 0, xx = 0, yy = 0; for (let i = 0; i < a.length; i++) { xy += (a[i] - ma) * (b[i] - mb); xx += (a[i] - ma) ** 2; yy += (b[i] - mb) ** 2; } return xx > a.length * 4 && yy > a.length * 4 ? xy / Math.sqrt(xx * yy) : null;
  };

  /* ---------- logos that AI services print in the corner ---------- */
  const corner = (d, im, size) => { /* bottom right part of the picture as RGB */
    const w = Math.min(size, im.width), h = Math.min(size, im.height), x0 = im.width - w, y0 = im.height - h, o = new Float32Array(w * h * 3);
    if (im.px) { const p = im.px.data; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y + y0) * im.width + x + x0) * 4, k = (y * w + x) * 3; o[k] = p[i]; o[k + 1] = p[i + 1]; o[k + 2] = p[i + 2]; } return { o, w, h }; }
    if (im.format !== 'JPEG' || !im.comps || ![1, 3].includes(im.comps.length) || im.width * im.height > 3e7) return null; const m = im.comps[0], P = im.comps.map((c, i) => { const sx = c.h / m.h, sy = c.v / m.v; return { sx, sy, ...plane(d, im, i, Math.floor(x0 * sx / 8), Math.floor(y0 * sy / 8)) }; });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = P.map(q => q.data[((y + y0) * q.sy | 0) * q.w + ((x + x0) * q.sx | 0)]), k = (y * w + x) * 3, Y = v[0], b = v.length > 1 ? v[1] - 128 : 0, r = v.length > 1 ? v[2] - 128 : 0; o[k] = Y + 1.402 * r; o[k + 1] = Y - .344 * b - .714 * r; o[k + 2] = Y + 1.772 * b; } return { o, w, h };
  };
  /* Google's four-pointed star: see-through white, so just inside its outline is always a little lighter than just outside */
  const star = c => {
    const { o, w, h } = c, L = new Float32Array(w * h); for (let i = 0; i < L.length; i++) L[i] = .299 * o[i * 3] + .587 * o[i * 3 + 1] + .114 * o[i * 3 + 2]; let best = null;
    for (const S of [40, 48, 56, 64, 72, 80, 96, 112, 128, 144, 192]) { const R = S / 2, g = Math.max(1.5, S / 24), pts = []; if (S + 8 > Math.min(w, h)) continue;
      for (const [qx, qy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) for (let k = 0; k < 10; k++) { const t = (18 + k * 6) * Math.PI / 180, at = q => [Math.round(qx * (R - q * Math.cos(t))), Math.round(qy * (R - q * Math.sin(t)))]; pts.push([...at(R + g), ...at(R - g)]); }
      const off = pts.map(([a, b, x, y]) => [b * w + a, y * w + x]), m = Math.ceil(R) + 2; for (let y = m; y < h - m; y++) for (let x = Math.max(m, w - h + y - 3); x <= Math.min(w - m - 1, w - h + y + 3); x++) { /* always as far from the right edge as from the bottom */ const at = y * w + x; let up = 0, sum = 0, sq = 0, low = 0; for (let i = 0; i < 40; i++) { const out = L[at + off[i][1]], v = (L[at + off[i][0]] - out) / Math.max(30, 255 - out); if (v > .02) up++; else if (++low > 5) break; const q = Math.min(1, v); sum += q; sq += q * q; } if (low > 5) continue; const mean = sum / 40, sd = Math.sqrt(Math.max(0, sq / 40 - mean * mean)), score = up / 40 * mean / (sd + .03); if (!best || score > best.score) best = { score, up: up / 40, mean, size: S, x: w - x, y: h - y }; } }
    return best;
  };
  /* DALL-E 2: five touching squares in the corner, yellow, cyan, green, red, blue */
  const squares = (c, W) => { for (const k of new Set([16, Math.round(W / 64)])) { if (k < 4 || k * 5 > c.w || k > c.h) continue; const cols = []; for (let q = 0; q < 5; q++) { const m = [0, 0, 0], s = [0, 0, 0]; let n = 0; for (let y = c.h - k + 2; y < c.h - 2; y++) for (let x = c.w - k * (5 - q) + 2; x < c.w - k * (4 - q) - 2; x++, n++) for (let j = 0; j < 3; j++) { const v = c.o[(y * c.w + x) * 3 + j]; m[j] += v; s[j] += v * v; } if (n < 4) break; const a = m.map(v => v / n); if (s.some((v, j) => v / n - a[j] ** 2 > 400)) break; cols.push(a); } if (cols.length < 5) continue; const d = 60, [y, cy, g, r, b] = cols; if (y[0] > y[2] + d && y[1] > y[2] + d && cy[1] > cy[0] + d && cy[2] > cy[0] + d && g[1] > g[0] + d && g[1] > g[2] + d && r[0] > r[1] + d && r[0] > r[2] + d && b[2] > b[0] + d && b[2] > b[1] + d) return true; } return false; };
  XR.logo = (d, im) => { if (im.width < 200 || im.height < 200) return null; const c = corner(d, im, Math.min(420, Math.round(Math.min(im.width, im.height) * .3))); if (!c) return null; const s = star(c); return { star: s, isStar: !!s && s.score >= 1.4, squares: squares(c, im.width) }; };

  /* China's label can say made with AI (1), possibly (2) or suspected (3) */
  XR.aigc = t => { const m = String(t).replace(/&quot;|&#34;/g, '"').match(/TC260:AIGC|["']AIGC["']\s*:|<AIGC>|\bAIGC\s*=/i); if (!m) return null; const f = String(t).replace(/&quot;|&#34;/g, '"').slice(m.index, m.index + 1500).match(/\bLabel\b["'\\\s]*[:=>][\s"'\\]*([0-9])/i); return { level: f ? +f[1] : 0 }; };

  const day = t => new Date(t).toISOString().slice(0, 10), exDay = s => { const m = String(s || '').match(/^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d:\d\d))?/); return m && +m[1] > 1900 ? `${m[1]}-${m[2]}-${m[3]}${m[4] ? ' ' + m[4] : ''}` : null; };
  const ACT = { 'c2pa.created': 'Created', 'c2pa.placed': 'Another picture was added', 'c2pa.opened': 'Opened for editing', 'c2pa.edited': 'Edited', 'c2pa.cropped': 'Cropped', 'c2pa.resized': 'Resized', 'c2pa.color_adjustments': 'Colours adjusted', 'c2pa.filtered': 'Filter applied', 'c2pa.drawing': 'Drawn on', 'c2pa.converted': 'Converted to another format', 'c2pa.published': 'Published', 'c2pa.transcoded': 'Re-saved', 'c2pa.repackaged': 'Repackaged', 'c2pa.orientation': 'Rotated', 'c2pa.watermarked': 'Watermark added', 'c2pa.redacted': 'Part of the record was removed', 'c2pa.edited.metadata': 'Details edited', 'c2pa.unknown': 'Something was done that the tool couldn’t name' };
  const SRC = { trainedAlgorithmicMedia: 'made with AI', compositeWithTrainedAlgorithmicMedia: 'partly made with AI', compositeSynthetic: 'includes AI or computer-made parts', algorithmicMedia: 'made by a computer program', digitalCapture: 'taken with a camera', computationalCapture: 'taken with a camera', compositeCapture: 'combined from several camera shots', negativeFilm: 'scanned from film', positiveFilm: 'scanned from film', print: 'scanned from a print', digitalCreation: 'made by a person in a program', humanEdits: 'edited by a person', digitalArt: 'digital art', virtualRecording: 'recorded from a virtual scene', screenCapture: 'a screenshot' };
  const isAI = s => s === 'trainedAlgorithmicMedia', isPart = s => s === 'compositeWithTrainedAlgorithmicMedia' || s === 'compositeSynthetic', isCam = s => /^(digitalCapture|computationalCapture|compositeCapture)$/.test(s || '');

  XR.origin = async ({ d, im, name = '', ex, x = {}, ip = {}, xmpText = '', now }) => {
    const ev = [], steps = [], add = (side, weight, title, means, tech) => ev.push({ side, weight, title, means, tech }), e = ex || {}, str = v => typeof v === 'string' ? v : '', known = im.format !== 'unknown'; let cred = null;
    try { cred = await XR.credentials(d, im, { now }); } catch (er) { cred = { status: 'damaged', manifests: [], active: null, gaps: [], why: er.message }; }

    /* 1. the signed record */
    let signed = null; if (cred) {
      const a = cred.active, who = a && a.signer ? a.signer.org || a.signer.name : 'an unknown signer', good = cred.status === 'verified' || cred.status === 'legacy', tech = a && a.signer ? `signer ${a.signer.name}; issued by ${a.signer.issuer}; valid ${day(a.signer.from)} to ${day(a.signer.to)}; status ${cred.status}` : `status ${cred.status}`;
      const reach = new Set(), walk = m => { if (!m || reach.has(m)) return; reach.add(m); m.ingredients.forEach(g => walk(cred.manifests.find(k => k.id === g.manifest))); }; walk(a); const ok = m => m === a ? !['forged', 'damaged', 'unchecked'].includes(cred.status) : m.sigOk && !m.problems.length, srcs = [...reach].filter(ok).flatMap(m => m.actions.map(k => ({ ...k, m })));
      /* the first signed step decides what it began as */ let root = a; for (let i = 0; i < 60; i++) { const g = root && root.ingredients.find(k => k.relation === 'parentOf' && k.manifest); if (!g) break; root = cred.manifests.find(m => m.id === g.manifest); }
      const aiAll = srcs.some(s => s.m === root && isAI(s.source) && s.what === 'c2pa.created'), aiPart = srcs.some(s => isAI(s.source) || isPart(s.source)), cam = srcs.some(s => isCam(s.source)); signed = { good, who, aiAll: aiAll && !cam, aiPart, cam };
      if (cred.status === 'verified') add('proof', 'proof', `Signed by ${who}, and unchanged since`, 'The file carries a digital signature. The app checked it, checked that the picture still matches it exactly, and traced the signer to the official Content Credentials trust list.', tech);
      else if (cred.status === 'legacy') add('proof', 'proof', `Signed by ${who}, and unchanged since`, 'The signature is valid and the picture still matches it. The signer is on the older trust list, which was used until the official one replaced it in 2026.', tech);
      else if (cred.status === 'expired') add('neutral', 'some', `Signed by ${who}, but the signer’s certificate has run out`, 'The signature fits and the picture matches it, but there’s no trusted timestamp to show it was signed while the certificate was valid.', tech);
      else if (cred.status === 'unknown-signer') add('neutral', 'weak', `Signed by someone calling themselves “${who}”`, 'The signature fits, but the signer isn’t on any trust list this app knows. Anyone can make a certificate with any name on it, so this doesn’t prove who made the picture.', tech);
      else if (cred.status === 'changed') add('warn', 'strong', 'The signed record doesn’t match the picture', (a && a.problems.find(p => ['content', 'binding'].includes(p.code)) || {}).text + ' That can be an edit, a program that re-saved the file carelessly, or a record copied from another picture.', tech);
      else if (cred.status === 'forged') add('warn', 'strong', 'The signed record has been tampered with', a.problems.map(p => p.text).slice(0, 3).join(' ') + ' Don’t believe what it says.', tech);
      else add('neutral', 'weak', 'There’s a signed record this app couldn’t check', (a && a.problems.map(p => p.text).join(' ')) || (cred.why ? `Reason: ${cred.why}.` : cred.bindUnknown ? 'It protects this kind of file in a way the app doesn’t support yet.' : 'It’s damaged or incomplete.'), tech);
      if (cred.history) add('warn', 'some', 'An earlier entry in the signed history doesn’t check out', 'The latest signature is separate from this, but part of what happened before it can’t be trusted.');
      if (good && cred.gaps.length) add('neutral', 'weak', 'Some of the file’s details aren’t covered by the signature', 'The picture itself is protected, but details such as the date or location could have been changed.');
      if (signed.aiPart || signed.aiAll) { const t = srcs.find(s => isAI(s.source) || isPart(s.source)); add('ai', good ? 'proof' : 'strong', `The record says it was ${SRC[t.source]}`, `Recorded by ${t.tool || t.m.tool || 'the program that signed it'}.${good ? '' : ' The signature can’t confirm this, but there’s little reason to fake it.'}`, `digitalSourceType ${t.source}`); }
      else if (cam) add('camera', good ? 'proof' : 'weak', 'The record says it was taken with a camera', good ? `${who} vouches for this. It says how the picture was captured, not that the scene was genuine: a photo of a screen or a staged scene would be signed too.` : 'The signature can’t confirm it.', 'digitalSourceType ' + srcs.find(s => isCam(s.source)).source);
      if (srcs.some(s => /synthid/i.test(s.note || ''))) add('ai', good ? 'proof' : 'some', 'The record says a SynthID watermark was added', 'That’s an invisible mark for AI pictures, made by Google. Only Google’s own checker can read the mark itself, so this app relies on the signed record.');
      for (const m of cred.manifests.filter(m => reach.has(m) && ok(m)).slice(0, 12)) { const when = m.stamp && m.stamp.ok ? day(m.stamp.time) : null, acts = [...new Set(m.actions.map(k => (ACT[k.what] || k.what.replace(/^[\w-]+\./, '').replace(/[_.]/g, ' ') || 'Changed') + (SRC[k.source] ? ` (${SRC[k.source]})` : '')))]; steps.push({ when, what: acts.join(', ') || 'Signed', by: [m.tool, m.signer && `signed by ${m.signer.org || m.signer.name}`].filter(Boolean).join(', '), sure: good && m.sigOk ? 'signed' : 'claimed' }); }
    }

    /* 2. AI labels and settings */
    const texts = im.texts || [], sd = texts.find(t => /^(parameters|prompt|workflow|dream|sd-metadata|invokeai_metadata|generation_data)$/i.test(t.key)), all = [str(e.description), str(e.userComment), str(e.xpComment), x.description || '', ...texts.map(t => String(t.value).slice(0, 4000))].join('\n'), tools = [e.software, e.make, e.model, e.artist, x.tool, x.creator, ip.credit, ip.author, (xmpText.match(/photoshop:Credit(?:="|>)([^"<]*)/) || [])[1], ...texts.filter(t => /^(software|source|author|creator|title)$/i.test(t.key)).map(t => t.value)].filter(v => typeof v === 'string'), src = (xmpText.match(/digitalsourcetype\/(\w+)/i) || [])[1] || str(x.source).split('/').pop();
    if (sd) add('ai', 'strong', 'It carries an AI generator’s settings', 'Programs such as Stable Diffusion and ComfyUI save the prompt and settings inside the picture. Hardly anyone would add these to a real photo.', `text field “${sd.key}”`);
    else if (/Steps: \d+, Sampler:|"sampler"\s*:|"class_type"\s*:/.test(all)) add('ai', 'strong', 'It carries an AI generator’s settings', 'The notes in the file hold the settings of an AI picture generator.');
    if (isAI(src) || isPart(src)) add('ai', 'strong', `The file is labelled as ${SRC[src]}`, 'This is the news industry’s standard label for AI pictures. AI tools add it themselves.', 'DigitalSourceType ' + src); else if (isCam(src)) add('camera', 'weak', 'The file is labelled as taken with a camera', 'It’s only a label. Anyone can write it.', 'DigitalSourceType ' + src);
    const tool = tools.find(t => AI_TOOL.test(t)); if (tool) add('ai', /edited with google ai/i.test(tool) ? 'some' : 'strong', `The file names an AI tool: ${tool.slice(0, 60)}`, 'AI tools write their name into the pictures they make or edit. It can be removed, but is rarely added to a picture that didn’t come from one.');
    if (/\bJob ID: [0-9a-f]{8}-[0-9a-f-]{27}|--(?:v|niji|ar|stylize|chaos|seed) [\d:.]+/.test(all)) add('ai', 'strong', 'Its notes hold a Midjourney command', 'Midjourney saves the prompt and job number in the picture’s description.');
    const cn = XR.aigc(xmpText + '\n' + all); if (cn) add('ai', cn.level === 1 ? 'strong' : 'some', cn.level === 1 ? 'China’s official AI label says it was made with AI' : cn.level === 2 ? 'China’s official AI label says it may be AI' : cn.level === 3 ? 'China’s official AI label says it’s suspected to be AI' : 'It has China’s official AI label, but the app couldn’t read what it says', cn.level === 1 ? 'Chinese rules require AI services to put this label inside the files they make.' : cn.level === 2 || cn.level === 3 ? 'Websites add this version when they aren’t sure, so it isn’t the same as the maker saying so.' : 'Chinese rules require a label like this on AI content.', `AIGC label value ${cn.level || 'unreadable'}`);
    let logo = null; if (known) try { logo = XR.logo(d, im); } catch (er) { }
    if (logo && logo.isStar) add('ai', 'some', 'There’s a star logo in the corner, like the one Gemini adds', 'Google’s Gemini prints a see-through four-pointed star near the bottom right of pictures it makes. Look for it yourself: the app matched its shape, and anyone can paste a logo onto a picture.', `centre ${logo.star.x} px from the right and ${logo.star.y} px from the bottom; match ${logo.star.score.toFixed(1)}`);
    if (logo && logo.squares) add('ai', 'some', 'The corner has the five coloured squares DALL·E 2 used', 'OpenAI’s older picture maker put this strip in the bottom right corner. It’s easy to copy or crop, so it’s a clue and not proof.');
    if (/^Signature: [A-Za-z0-9+/=]{40,}/.test(str(e.description)) && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(str(e.artist))) add('ai', 'some', 'Its details follow the pattern left by Grok', 'It has a coded signature in the description and a random ID as the author.');
    let mark = null; if (known) try { mark = XR.watermark(d, im); } catch (er) { } if (mark && mark.found) add('ai', 'strong', `An invisible ${mark.name} watermark is in the pixels`, 'The software hides this pattern in the colours of pictures it makes. The app read it back bit by bit, and a chance match is extremely unlikely.', `${mark.bits}-bit mark; signal ${mark.sigma.toFixed(0)} times chance level`);

    /* 3. camera evidence */
    const has = t => e.all && e.all.some(([k]) => k === t), make = str(e.make), cam = [make, str(e.model).replace(make, '').trim()].filter(Boolean).join(' ') , realCam = !!cam && !tool, settings = [e.exposure, e.aperture, e.iso].filter(v => v != null).length, mk = has('0x927c'); let match = null, sameSize = null;
    if (e.thumb && im.format === 'JPEG') try { match = XR.previewMatch(d, im, d.subarray(e.thumb.start, e.thumb.end)); } catch (er) { }
    const pw = +(e.all && (e.all.find(([k]) => k === '0xa002') || [])[1]), ph = +(e.all && (e.all.find(([k]) => k === '0xa003') || [])[1]); if (pw && ph) sameSize = pw === im.width && ph === im.height || pw === im.height && ph === im.width;
    const made = im.format !== 'JPEG' || !(im.notes || []).length; let points = 0; if (realCam) {
      points = 1 + (settings >= 2) + (mk ? 1 : 0) + (match > .8 ? 1 : 0) + (sameSize === true ? 1 : 0) + (e.lens || e.serial ? 1 : 0);
      add('camera', settings >= 2 && mk ? 'some' : 'weak', `The details name a camera: ${cam}`, `${settings >= 2 ? 'They include exposure settings' : 'They don’t include exposure settings'}${mk ? ' and the maker’s own private notes, which few programs copy correctly' : ''}. Details like these can be copied from another photo, so this is a clue and not proof.`);
      if (match > .8) add('camera', 'weak', 'The built-in preview matches the picture', 'Cameras store a tiny copy inside the photo. Here it shows the same picture, so the main image wasn’t swapped out carelessly.', `similarity ${match.toFixed(2)}`);
    }
    if (match !== null && match < .35) add('warn', 'strong', 'The built-in preview shows a different picture', 'The tiny copy stored inside doesn’t look like the main picture. The picture may have been replaced or heavily edited while the old details were kept.', `similarity ${match.toFixed(2)}`);
    if (realCam && sameSize === false) add('edited', 'some', 'It isn’t the size the camera recorded', `The details say ${pw} × ${ph}, but the picture is ${im.width} × ${im.height}. It was resized or cropped after it was taken.`);

    /* 4. editing and re-saving */
    const editor = [e.software, x.tool, ...texts.filter(t => t.key === 'Software').map(t => t.value)].find(t => EDITOR.test(t || '')), ps = !editor && (/photoshop:|stEvt:/i.test(xmpText) || (im.segs || []).some(s => s.m === 0xec && XR.startsWith(d, 'Ducky', s.start)));
    if (editor) add('edited', 'some', `It was saved with ${String(editor).slice(0, 60)}`, 'This is an editing program. It could mean anything from a simple crop to a complete change.'); else if (ps) add('edited', 'some', 'Adobe software has handled this file', 'It left its own notes in the file.');
    if (x.edits > 1) add('edited', 'some', `Its editing log lists ${x.edits} steps`, 'The program recorded each save or change. You can read the log under “All camera & editing details”.');
    let twice = null; if (im.format === 'JPEG') try { twice = XR.resaved(d, im); } catch (er) { } if (twice && twice.found) add('edited', 'some', 'It has been saved as a JPEG more than once', `The numbers inside show traces of an earlier save at about quality ${twice.quality} of 100. The picture isn’t the first version. Websites and messaging apps do this to every picture, so it’s normal for anything shared online.`, `rhythm match ${twice.score.toFixed(2)}`);

    /* 5. how it travelled */
    const fb = im.iptc && XR.indexOf(d, 'FBMD', im.iptc.start, im.iptc.end) >= 0; if (fb) add('travel', 'strong', 'It was downloaded from Facebook or Instagram', 'Those sites stamp their own code into every picture they serve. They also remove the camera details.', 'FBMD tag');
    const FILES = [[/^IMG-\d{8}-WA\d{4}/i, 'travel', 'WhatsApp'], [/^WhatsApp Image/i, 'travel', 'WhatsApp'], [/^photo_\d{4}-\d\d-\d\d_\d\d-/, 'travel', 'Telegram'], [/^signal-\d{4}-/, 'travel', 'Signal'], [/^FB_IMG_\d+/, 'travel', 'Facebook'], [/^Snapchat-\d+/, 'travel', 'Snapchat'], [/^Screen ?shot|^Screenshot|^Bildschirmfoto|^Captura de/i, 'screen', ''], [/^ChatGPT Image|^DALL[·. -]?E /i, 'ai', 'ChatGPT'], [/^Gemini_Generated_Image/i, 'ai', 'Gemini'], [/^Firefly[ _]/, 'ai', 'Adobe Firefly'], [/_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(_\d)?\.\w+$/, 'ai', 'Midjourney'], [/^ComfyUI_\d+/, 'ai', 'ComfyUI'], [/^grok[-_ ]/i, 'ai', 'Grok']], fn = FILES.find(([re]) => re.test(name));
    if (fn && fn[1] === 'ai') add('ai', 'weak', `The file name is the kind ${fn[2]} uses`, 'File names are easy to change, so this is only a hint.', name); else if (fn && fn[1] === 'travel') add('travel', 'weak', `The file name is the kind ${fn[2]} uses`, 'Messaging apps shrink pictures and remove most of their details, which is why there may be little left to check.', name);
    const shot = fn && fn[1] === 'screen' || /^screenshot$/i.test(str(e.userComment).trim()) || src === 'screenCapture'; if (shot) add('screen', /^screenshot$/i.test(str(e.userComment).trim()) ? 'some' : 'weak', 'It’s a screenshot', 'A screenshot shows what was on a screen. It carries nothing about where that picture came from.');
    if (!cam && !ev.some(v => v.side === 'ai') && AI_SIZE.has(im.width + 'x' + im.height)) add('hint', 'weak', `${im.width} × ${im.height} is a common size for AI pictures`, 'Plenty of ordinary pictures are this size too, so the app doesn’t count it.');
    if (known && !cam && !cred) add('missing', 'weak', 'There are no camera details', 'Original photos nearly always have them. Websites, messaging apps and screenshots remove them, so their absence proves nothing.');

    /* 6. timeline from ordinary details */
    const t0 = exDay(e.taken), t1 = exDay(e.modified) || exDay(x.modified) || exDay(im.modified); if (t0) steps.unshift({ when: t0, what: cam ? 'Taken' : 'Made', by: cam || '', sure: 'claimed' }); if (t1 && t1 !== t0) steps.push({ when: t1, what: 'Last changed', by: str(e.software) || x.tool || '', sure: 'claimed' }); if (fb) steps.push({ when: null, what: 'Uploaded to and downloaded from Facebook or Instagram', by: '', sure: 'claimed' });

    /* 7. weigh it */
    const n = (s, ...w) => ev.filter(v => v.side === s && w.includes(v.weight)).length, aiStrong = n('ai', 'strong', 'proof'), aiSome = n('ai', 'some'), warn = n('warn', 'strong'), changed = n('edited', 'some'), V = (kind, sure, title, text) => ({ kind, sure, title, text });
    const caveat = 'It could still be staged, edited or shared with a false story.'; let v;
    if (signed && signed.good && signed.aiAll) v = V('ai', 'proven', 'Made with AI — proven by signature', `${signed.who} signed this picture as AI-made, and it hasn’t changed since.`);
    else if (signed && signed.good && signed.aiPart) v = V('ai-part', 'proven', 'AI was used on this picture — proven by signature', `The signed history from ${signed.who} says AI made or changed at least part of it.`);
    else if (cred && cred.status === 'forged') v = V('tampered', 'strong', 'Its proof of origin has been tampered with', `The signed record inside doesn’t check out, so nothing it says can be trusted.${aiStrong ? ' There are also signs of AI.' : ''}`);
    else if (aiStrong) v = V('ai', 'strong', 'Strong signs it was made or edited with AI', 'The file itself points to an AI tool. These marks can be faked in theory, but there’s rarely a reason to.');
    else if (signed && signed.good && signed.cam) v = V('camera', 'proven', 'Taken with a camera — proven by signature', `${signed.who} signed it as a camera picture, and it hasn’t changed since. ${caveat}`);
    else if (signed && signed.good) v = V('signed', 'proven', `Signed by ${signed.who}`, 'The signature proves who signed it and that it hasn’t changed since. The record doesn’t say whether it began as a photo or as AI.');
    else if (cred && cred.status === 'changed') v = V('changed', 'strong', 'It was changed after it was signed', 'The signed record belongs to an earlier version or to another picture, so it doesn’t vouch for what you see.');
    else if (warn) v = V('changed', 'some', 'Its details don’t fit the picture', 'The details inside seem to belong to a different picture. Don’t rely on them.');
    else if (aiSome) v = V('ai', 'some', 'Some signs of AI', 'There are clues that point to an AI tool, but they aren’t certain.');
    else if (points >= 4 && !changed) v = V('camera', 'some', 'Consistent with an original camera photo', `The camera details fit together and nothing suggests editing. This isn’t proof, because details can be copied. ${caveat}`);
    else if (points >= 2) v = V('camera', 'some', changed ? 'Looks like a camera photo that was edited or re-saved' : 'Probably a camera photo', `It has camera details${changed ? ', and signs that it was changed after it was taken. That can be as simple as a crop' : ', though not a complete set'}. ${caveat}`);
    else if (editor || ps) v = V('edited', 'some', 'It was edited, but there’s no sign of what it began as', 'An editing program saved this file. Nothing left inside shows whether it began as a photo, a drawing or AI.');
    else if (shot) v = V('screen', 'some', 'It’s a screenshot', 'The app can’t tell where the picture on the screen came from.');
    else v = V('unknown', 'none', 'Can’t tell where it came from', `The file has nothing that shows whether it’s a photo, AI-made or something else. ${ev.some(k => k.side === 'travel') ? 'It passed through an app that removes those details.' : 'That’s normal for pictures saved from websites, social media or messages.'} Try to get the original file from whoever made it.`);
    const order = { proof: 0, strong: 1, some: 2, weak: 3 }; ev.sort((a, b) => order[a.weight] - order[b.weight]);
    if (cred) cred = { status: cred.status, signer: cred.active && cred.active.signer || null, trust: cred.active && cred.active.trust || null, manifests: cred.manifests.map(m => ({ id: m.id, tool: m.tool, title: m.title, signer: m.signer, stamp: m.stamp, sigOk: m.sigOk, trust: m.trust, problems: m.problems, actions: m.actions, ingredients: m.ingredients.map(g => ({ title: g.title, relation: g.relation, manifest: g.manifest })), extra: m.extra, author: m.author })), thumbs: cred.status === 'forged' ? [] : cred.manifests.filter(m => m.sigOk && !m.problems.some(p => p.code === 'signature')).flatMap(m => m.thumbs.map(t => ({ ...t, from: m.title || m.tool }))).slice(0, 12) };
    return { verdict: v, evidence: ev, steps, credentials: cred, watermark: mark, logo: logo && { star: logo.isStar, squares: logo.squares }, synthid: !!cred && (cred.manifests || []).some(m => m.actions.some(k => /synthid/i.test(k.note || ''))), resaved: twice, preview: match, points };
  };
}
