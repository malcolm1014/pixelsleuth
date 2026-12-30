{
  const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600); };

  /* ---- worker: run the forensic engine off the main thread ---- */
  const coreText = $('coresrc').textContent;
  const workerGlue = `
    /* steghide has no PNG support, so lossless covers become a BMP first */
    const asCover = b => { const im = XR.parseImage(b); if (im.format === 'JPEG' || im.format === 'BMP' || !im.px) return [b, im]; const c = XR.toBMP(im.px); return [c, XR.parseImage(c)]; };
    self.onmessage = async (e) => {
      const { cmd, id, bytes, name, deep, password, payload, payName, kind, look, full, text } = e.data;
      const send = (ok, data, transfer) => self.postMessage({ id, ok, data }, transfer || []);
      try {
        if (cmd === 'analyse') {
          let last = 0;
          const r = await XR.analyse(bytes, name, { deep, progress: (t, p) => { const now = Date.now(); if (t || now - last > 80) { last = now; self.postMessage({ id, progress: { t, p } }); } } });
          const blobs = r.report.blobsInline = undefined;
          for (const b of r.blobs) if (b.bytes.byteLength !== b.bytes.buffer.byteLength) b.bytes = b.bytes.slice(); /* pieces of one file share memory, which can’t be handed over twice */
          const transfer = [...new Set(r.blobs.map(b => b.bytes.buffer))];
          send(true, { report: r.report, blobs: r.blobs.map(b => ({ name: b.name, bytes: b.bytes })) }, transfer);
        } else if (cmd === 'password') {
          const im = XR.parseImage(bytes); const r = XR.steghideExtract(bytes, im, password);
          const t = r.data && r.data.length < 2e5 && Array.from(r.data).every(c => c > 8 && c < 127 || c > 127);
          send(true, { found: r.found, fits: r.fits, name: r.name, size: r.data && r.data.length, algo: r.algo, mode: r.mode, crcOk: r.crcOk, unsupported: r.unsupported, corrupt: r.corrupt, text: t ? XR.utf8(r.data) : null, bytes: r.data || null }, r.data ? [r.data.buffer] : []);
        } else if (cmd === 'capacity') {
          let [cover, im] = asCover(bytes), cap = 0, err = null; const format = XR.parseImage(bytes).format; try { cap = XR.steghideCapacity(cover, im); } catch (x) { err = x.message; } send(true, { cap, err, format });
        } else if (cmd === 'seal') {
          send(true, await XR.sealMake(bytes, { name, look: look && XR.lookPrint(look), full }));
        } else if (cmd === 'sealcheck') {
          send(true, await XR.sealCheck(text, bytes, look && XR.lookPrint(look)));
        } else if (cmd === 'label') {
          const file = XR.labelAI(bytes, kind); send(true, { file }, [file.buffer]);
        } else if (cmd === 'embed') {
          const [cover, im] = asCover(bytes); const r = await XR.steghideEmbed(cover, im, password, payName, payload); send(true, { file: r.file, changed: r.changed, format: im.format }, [r.file.buffer]);
        } else if (cmd === 'camsize') {
          const im = XR.parseImage(bytes); let e = null; try { e = im.exif && XR.readExif(bytes, im.exif); } catch (x) { } send(true, { w: im.width, h: im.height, format: im.format, model: e && [e.make, e.model].filter(Boolean).join(' ') || '' });
        } else if (cmd === 'camreset') { self.cam = { sum: XR.sensorSum(), print: null, w: 0, h: 0 }; send(true, {});
        } else if (cmd === 'camadd') {
          const im = XR.parseImage(bytes), z = XR.sensorNoise(bytes, im), c = self.cam; if (!c.sum.n) { c.w = im.width; c.h = im.height; } XR.sensorAdd(c.sum, z); c.print = null; send(true, { clipped: z.clipped });
        } else if (cmd === 'camtest') {
          /* own: this file is one of the reference photos, so take it out first or it would match itself */
          const c = self.cam, z = XR.sensorNoise(bytes, XR.parseImage(bytes), c.w, c.h); let print; if (e.data.own) { XR.sensorAdd(c.sum, z, -1); print = XR.sensorPrint(c.sum); XR.sensorAdd(c.sum, z); } else print = c.print || (c.print = XR.sensorPrint(c.sum)); const r = XR.sensorScore(print, z); send(true, { ...r, w: z.w, h: z.h, clipped: z.clipped });
        } else if (cmd === 'camdrop') { const c = self.cam; XR.sensorAdd(c.sum, XR.sensorNoise(bytes, XR.parseImage(bytes), c.w, c.h), -1); c.print = null; send(true, {});
        } else if (cmd === 'reporttext') {
          send(true, { text: XR.reportText(e.data.report) });
        }
      } catch (err) { send(false, { message: err.message || String(err) }); }
    };`;
  const workerURL = URL.createObjectURL(new Blob([coreText + '\n' + workerGlue], { type: 'text/javascript' }));
  let worker = new Worker(workerURL), nextId = 1, pending = new Map();
  const bootWorker = () => { worker = new Worker(workerURL); worker.onmessage = onMsg; };
  const onMsg = e => { const { id, ok, data, progress } = e.data, job = pending.get(id); if (!job) return; if (progress) { job.onProgress && job.onProgress(progress); return; } pending.delete(id); ok ? job.resolve(data) : job.reject(new Error(data.message)); };
  worker.onmessage = onMsg;
  const call = (cmd, payload, onProgress, transfer) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject, onProgress }); worker.postMessage({ cmd, id, ...payload }, transfer || []); });

  /* ---- tabs ---- */
  $('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const t = b.dataset.tab; [...$('tabs').children].forEach(x => x.classList.toggle('on', x === b)); for (const n of ['inspect', 'camera', 'hide', 'mark', 'seal', 'about']) $('tab-' + n).hidden = n !== t; });

  /* ---- file intake ---- */
  const drop = $('drop');
  const maxBytes = 120 * 1024 * 1024;
  let currentBytes = null, currentName = '', currentReport = null, currentBlobs = [];
  const handleFile = async (file) => {
    if (!file) return;
    if (file.size > maxBytes) { toast('That file is too large (over 120 MB).'); return; }
    const buf = await file.arrayBuffer();
    currentBytes = new Uint8Array(buf); currentName = file.name || 'picture';
    showPreview(file);
    runAnalysis(file.name || 'picture');
  };
  const showPreview = file => {
    const fig = $('preview'), img = $('pvimg');
    const url = URL.createObjectURL(file);
    img.onload = () => { fig.hidden = false; $('pvcap').textContent = `${img.naturalWidth} × ${img.naturalHeight}`; };
    img.onerror = () => { fig.hidden = true; URL.revokeObjectURL(url); };
    img.src = url;
  };
  $('pick').onclick = () => $('file').click();
  $('file').onchange = e => handleFile(e.target.files[0]);
  drop.addEventListener('click', e => { if (!e.target.closest('button')) $('file').click(); });
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); if (ev === 'dragleave' && drop.contains(e.relatedTarget)) return; drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) handleFile(f); });
  window.addEventListener('paste', e => { for (const it of e.clipboardData.items) if (it.type.startsWith('image/')) { handleFile(it.getAsFile()); break; } });

  /* a tiny built-in example: a PNG with a visible message hidden in its lowest bits + a zip after it */
  $('demo').onclick = async () => {
    const w = 128, h = 96, n = w * h; const raw = new Uint8Array(n * 3 + h);
    const msg = new TextEncoder().encode('You found me! This line was hidden in the blue channel. Nothing here left your computer. — PixelSleuth');
    let bit = 0;
    for (let y = 0; y < h; y++) { raw[y * (n / h * 3 + 1)]; }
    // build filtered scanlines manually (filter 0)
    const stride = w * 3, buf = new Uint8Array((stride + 1) * h);
    for (let y = 0; y < h; y++) { buf[y * (stride + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (stride + 1) + 1 + x * 3, t = (x + y) / (w + h); let r = 40 + 120 * t, g = 70 + 90 * (1 - t), b = 150 + 80 * Math.sin((x + y) / 9); b = Math.max(0, Math.min(255, b)) & 254; if (bit < msg.length * 8) { b |= msg[bit >> 3] >> (7 - (bit & 7)) & 1; bit++; } buf[o] = r & 255; buf[o + 1] = g & 255; buf[o + 2] = b; } }
    const zlib = await new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
    const chunk = (type, data) => { const c = new Uint8Array(12 + data.length), v = new DataView(c.buffer); v.setUint32(0, data.length); c.set(new TextEncoder().encode(type), 4); c.set(data, 8); let crc = 0xffffffff; const T = XRc; for (let i = 4; i < 8 + data.length; i++) crc = T[(crc ^ c[i]) & 255] ^ crc >>> 8; v.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0); return c; };
    const XRc = (() => { const T = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++)c = c & 1 ? 0xEDB88320 ^ c >>> 1 : c >>> 1; T[i] = c >>> 0; } return T; })();
    const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const png = new Blob([sig, chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(zlib)), chunk('IEND', new Uint8Array(0))]);
    const zipInner = await new Response(new Blob([new TextEncoder().encode('Secret note: the treasure is buried under the third palm tree.')]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
    // minimal stored-zip after the PNG
    const name = 'note.txt', content = new TextEncoder().encode('This text file was packed into a ZIP and stapled onto the end of the picture.');
    let crc = 0xffffffff; for (const b of content) crc = XRc[(crc ^ b) & 255] ^ crc >>> 8; crc = (crc ^ 0xffffffff) >>> 0;
    const le = (n, k) => { const a = []; for (let i = 0; i < k; i++) { a.push(n & 255); n >>>= 8; } return a; };
    const lf = new Uint8Array([0x50, 0x4b, 3, 4, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le(crc, 4), ...le(content.length, 4), ...le(content.length, 4), name.length, 0, 0, 0, ...new TextEncoder().encode(name), ...content]);
    const cd = new Uint8Array([0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le(crc, 4), ...le(content.length, 4), ...le(content.length, 4), name.length, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...new TextEncoder().encode(name)]);
    const eocd = new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0, 1, 0, 1, 0, ...le(cd.length, 4), ...le(lf.length, 4), 0, 0]);
    const full = new Blob([png, lf, cd, eocd]);
    handleFile(new File([full], 'example-with-secrets.png', { type: 'image/png' }));
  };

  /* ---- run analysis ---- */
  const LVL = { 3: '!', 2: '?', 1: 'i', 0: '✓' };
  async function runAnalysis(name) {
    $('result').hidden = true; $('work').hidden = false; $('barfill').style.width = '0%'; $('worktext').textContent = 'Reading the file…';
    const bytes = currentBytes.slice(), run = runAnalysis.n = (runAnalysis.n || 0) + 1, stale = () => run !== runAnalysis.n;
    try {
      const data = await call('analyse', { bytes: bytes.buffer ? bytes : bytes, name, deep: $('deep').checked }, prog => { if (stale()) return; if (prog.p != null) $('barfill').style.width = Math.round(prog.p * 100) + '%'; if (prog.t) $('worktext').textContent = prog.t + '…'; }, [bytes.buffer]);
      if (stale()) return; /* a newer picture was dropped in meanwhile */
      currentReport = data.report; currentBlobs = data.blobs;
      render(data.report);
      $('work').hidden = true; $('result').hidden = false;
      $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      if (stale()) return;
      $('worktext').textContent = 'Could not analyse this file: ' + err.message;
      $('barfill').style.width = '0%';
      bootWorker();
    }
  }

  let dl;
  const getDownloads = async () => { if (dl === undefined) dl = await (window.claude?.use ? claude.use('downloads') : null); return dl; };
  const saveBytes = async (bytes, name) => {
    const filename = String(name || 'file').replace(/[\\/]/g, '_');
    const d = await getDownloads();
    if (d) { try { await d.save({ filename, data: bytes }); toast('Saved ' + filename); return 'saved'; } catch (e) { if (e && /declin|cancel/i.test(e.message || '')) { toast('Not saved'); return 'declined'; } } }
    // fallback for the standalone/app build, where downloads isn't mediated
    try { const u = URL.createObjectURL(new Blob([bytes])); const a = document.createElement('a'); a.href = u; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); toast('Sent ' + filename + ' to your browser’s downloads'); return 'sent'; /* the browser never tells a page whether it kept the file */ } catch (e) { toast('This viewer blocked the download.'); return 'blocked'; }
  };
  const save = (i, fallbackName) => { const b = currentBlobs[i]; if (b) saveBytes(b.bytes, b.name || fallbackName || 'file'); };

  function render(r) {
    /* verdict */
    const v = r.verdict, vb = $('verdict'); vb.className = 'verdict v' + v.level;
    vb.innerHTML = `<div class="vicon">${LVL[v.level]}</div><div><h2>${esc(v.title)}</h2><p>${esc(v.text)}</p></div>`;

    renderOrigin(r); resetXray();

    /* findings */
    $('findings').innerHTML = r.findings.map(f => {
      let h = `<div class="finding l${f.level}"><div class="fhead"><span class="badge b${f.level}">${f.level === 3 ? 'found' : f.level === 2 ? 'check' : 'note'}</span><h3>${esc(f.title)}</h3></div><p class="means">${esc(f.means)}</p>`;
      if (f.text) h += `<div class="out"><div class="lbl">Hidden text</div><pre class="block">${esc(f.text)}</pre></div>`;
      if (f.decoded) h += `<div class="out"><div class="lbl">Decoded from Base64</div><pre class="block decoded">${esc(f.decoded)}</pre></div>`;
      if (f.place) h += `<div class="out"><div class="lbl">Location</div><p class="hint">${f.place.lat}, ${f.place.lon} — <a href="https://www.openstreetmap.org/?mlat=${f.place.lat}&mlon=${f.place.lon}#map=15/${f.place.lat}/${f.place.lon}" target="_blank" rel="noopener">open map in new tab</a></p></div>`;
      if (f.items && f.items.length) h += `<div class="items">${f.items.map(it => `<div class="it"><span class="nm">${esc(it.name)}</span><span class="sz">${it.error ? esc(it.error) : it.locked ? 'locked' : XRsize(it.size)}</span>${it.blob != null ? `<button class="btn ghost sm" data-save="${it.blob}" data-nm="${esc(it.name)}">Save</button>` : ''}</div>`).join('')}</div>`;
      if (f.todo) h += `<p class="todo">${esc(f.todo)}</p>`;
      const btns = [];
      if (f.blob != null) btns.push(`<button class="btn sm" data-save="${f.blob}">Save this${f.level === 3 && f.risky ? ' (be careful)' : ''}</button>`);
      if (f.blob != null && isHexable(f)) btns.push(`<button class="btn ghost sm" data-hex="${f.blob}">Peek (hex)</button>`);
      if (btns.length) h += `<div class="fbtns">${btns.join('')}</div><div class="hexpeek" data-for="${f.blob}"></div>`;
      if (f.tech) h += `<details class="tech"><summary>Technical detail</summary><div class="t">${esc(f.tech)}</div></details>`;
      return h + '</div>';
    }).join('') || '<div class="finding l1"><p class="means">Nothing to report.</p></div>';

    /* facts */
    $('facts').querySelector('tbody').innerHTML = r.facts.map(f => `<tr><td class="k">${esc(f.label)}</td><td class="v">${esc(f.value)}${f.help ? `<span class="help">${esc(f.help)}</span>` : ''}</td></tr>`).join('');

    renderStrings(r); renderMap(r); renderBits(r); renderSteg(r); renderExif(r); renderTech(r);
  }
  const XRsize = n => n < 1000 ? n + ' B' : n < 1e6 ? (n / 1e3).toFixed(1) + ' KB' : (n / 1e6).toFixed(1) + ' MB';
  const isHexable = f => /extra|unexplained|scrambled|key|program|disk|database/i.test(f.title + f.means) || !f.text;

  $('findings').addEventListener('click', e => {
    const s = e.target.closest('[data-save]'); if (s) { save(+s.dataset.save, s.dataset.nm); return; }
    const hx = e.target.closest('[data-hex]'); if (hx) { const i = +hx.dataset.hex, box = $('findings').querySelector(`.hexpeek[data-for="${i}"]`); if (box.dataset.open) { box.innerHTML = ''; box.dataset.open = ''; return; } box.innerHTML = `<div class="out"><div class="lbl">First bytes</div><pre class="block">${esc(hexdump(currentBlobs[i].bytes))}</pre></div>`; box.dataset.open = '1'; }
  });
  function hexdump(b, max = 256) {
    const n = Math.min(b.length, max), L = [];
    for (let o = 0; o < n; o += 16) { let hex = '', asc = ''; for (let i = 0; i < 16; i++) { if (o + i < n) { const c = b[o + i]; hex += c.toString(16).padStart(2, '0') + ' '; asc += c >= 32 && c < 127 ? String.fromCharCode(c) : '.'; } else hex += '   '; } L.push(o.toString(16).padStart(6, '0') + '  ' + hex + ' ' + asc); }
    if (b.length > max) L.push('… ' + (b.length - max) + ' more bytes'); return L.join('\n');
  }

  /* where it came from */
  let thumbURLs = [];
  function renderOrigin(r) {
    const o = r.origin, box = $('origin'); thumbURLs.forEach(u => URL.revokeObjectURL(u)); thumbURLs = []; box.hidden = !o; if (!o) return;
    const W = { proof: 'proof', strong: 'strong clue', some: 'clue', weak: 'weak clue' }, G = [['proof', 'Signature'], ['warn', 'Warning signs'], ['ai', 'Points to AI'], ['camera', 'Points to a camera'], ['edited', 'Changed or re-saved'], ['travel', 'How it travelled'], ['screen', 'Screenshot'], ['neutral', 'Signed record'], ['hint', 'Doesn’t count either way'], ['missing', 'Missing']];
    const SURE = { proven: 'Proven', strong: 'Strong evidence', some: 'Some evidence', none: 'No evidence' };
    let h = `<h2 class="sec">Where did this come from?</h2><div class="ocard k-${o.verdict.kind}"><span class="sure s-${o.verdict.sure}">${SURE[o.verdict.sure]}</span><h3>${esc(o.verdict.title)}</h3><p>${esc(o.verdict.text)}</p>`;
    if (o.evidence.length) h += `<details class="why" open><summary>Why it says that</summary>${G.map(([k, t]) => { const l = o.evidence.filter(e => e.side === k); return l.length ? `<h4>${t}</h4><ul>${l.map(e => `<li><span class="w w-${e.weight}">${W[e.weight]}</span><div><strong>${esc(e.title)}</strong><p>${esc(e.means)}</p>${e.tech ? `<p class="t">${esc(e.tech)}</p>` : ''}</div></li>`).join('')}</ul>` : ''; }).join('')}</details>`;
    if (o.steps.length) h += `<details class="why"${o.steps.length > 1 ? ' open' : ''}><summary>Its history, oldest first</summary><ol class="steps">${o.steps.map(s => `<li class="${s.sure}"><span class="d">${esc(s.when || 'Date unknown')}</span><strong>${esc(s.what)}</strong>${s.by ? `<span class="by">${esc(s.by)}</span>` : ''}<span class="by">${s.sure === 'signed' ? 'Backed by a valid signature' : 'Written in the file, not proven'}</span></li>`).join('')}</ol></details>`;
    const th = o.credentials && o.credentials.thumbs || []; if (th.length) h += `<details class="why"><summary>Earlier versions stored in the signed record (${th.length})</summary><p class="hint">Small copies kept by the programs that signed it. Compare them with the picture to see what changed.</p><div class="thumbs">${th.map((t, i) => { const b = currentBlobs[t.blob]; if (!b) return ''; const u = URL.createObjectURL(new Blob([b.bytes], { type: /png/.test(t.mime) ? 'image/png' : 'image/jpeg' })); thumbURLs.push(u); return `<figure><img src="${u}" alt="earlier version ${i + 1}"><figcaption>${esc(t.from || 'Earlier version')}</figcaption></figure>`; }).join('')}</div></details>`;
    if (/^(JPEG|PNG)$/.test(r.file.format)) h += `<details class="why" id="synthid"${o.verdict.sure === 'proven' ? '' : ' open'}><summary>One more check: SynthID</summary><p class="hint">SynthID is an invisible mark that Google puts in its AI pictures. OpenAI, NVIDIA and Kakao use it in some of theirs too. Only Google’s own page can read it, so this app can’t check it for you.${o.synthid ? ' The signed record already says this picture has one.' : ''}</p><ol class="todo-list"><li>Open Google’s checker with the button below.</li><li>Upload this same file there. Use the original, not a screenshot.</li><li>Read the answer with care: <strong>“found” is good evidence of AI. “Not found” doesn’t mean the picture is real</strong>, because most AI tools don’t add this mark.</li></ol><p class="warnline"><strong>This sends the picture to Google.</strong> Everything else in PixelSleuth stays on your computer. Don’t upload private, confidential or evidence pictures unless you’re allowed to.</p><p><a class="btn ghost linkbtn" href="https://synthid.com" target="_blank" rel="noopener noreferrer">Open Google’s SynthID checker</a></p></details>`;
    box.innerHTML = h + '</div>';
  }

  /* X-ray views: pictures of what the eye can’t see. They never change the verdict. */
  const VIEWS = {
    save: ['Re-save test', 'Saves the picture again as a JPEG and shows what changes. Parts that were added later can glow differently from their surroundings.', 'Edges, text and bright detail always glow. Only a difference between two similar areas means anything. This view says little about PNGs or pictures saved many times.'],
    noise: ['Grain', 'Removes the picture and leaves only the fine grain. A camera’s grain is spread evenly, so a pasted or retouched patch can look smoother or rougher.', 'Blurred backgrounds, dark areas and phone noise reduction also look smooth.'],
    light: ['Light and edges', 'Colours show which way the brightness changes. Lighting that points in different directions, or a sharp outline around one object, can reveal a cut-out.', 'Real scenes often have several lights.'],
    bits: ['Smallest details', 'Shows only the lowest bit of each colour. It should look like random static. Clear blocks, bands or a picture here can mean hidden data.', 'Flat or overexposed areas and drawings show patterns naturally.'],
    colour: ['Colour only', 'Removes brightness and boosts colour. Patched or painted areas can stand out as a different tint or blockier.', 'JPEG stores colour coarsely, so some blockiness is normal.'] };
  let xImg = null, xView = 'save', xRun = 0;
  $('xtabs').innerHTML = Object.entries(VIEWS).map(([k, v]) => `<button class="btn ghost sm" data-x="${k}">${v[0]}</button>`).join('');
  const resetXray = () => { xImg = null; xRun++; $('moreXray').open = false; const c = $('xcanvas'); c.width = c.height = 0; };
  const pixelsOf = (src, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, w, h); return [g.getImageData(0, 0, w, h), c]; };
  async function drawXray() {
    const run = ++xRun, v = VIEWS[xView]; [...$('xtabs').children].forEach(b => { const on = b.dataset.x === xView; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); $('xwhat').textContent = v[1]; $('xnote').textContent = 'Working…';
    try {
      if (!xImg) { const bmp = await createImageBitmap(new Blob([currentBytes])); if (run !== xRun) return; const k = Math.min(1, Math.sqrt(4e6 / (bmp.width * bmp.height))), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k)), [px, canvas] = pixelsOf(bmp, w, h); xImg = { px, canvas, w, h, small: k < 1 }; }
      const { px, canvas, w, h, small } = xImg, p = px.data, out = new ImageData(w, h), o = out.data; let other = null;
      if (xView === 'save') { const b = await new Promise(ok => canvas.toBlob(ok, 'image/jpeg', .9)); other = pixelsOf(await createImageBitmap(b), w, h)[0].data; if (run !== xRun) return; }
      const L = i => .299 * p[i] + .587 * p[i + 1] + .114 * p[i + 2];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, l = x ? i - 4 : i, r = x < w - 1 ? i + 4 : i, u = y ? i - w * 4 : i, d = y < h - 1 ? i + w * 4 : i; o[i + 3] = 255;
        if (xView === 'save') for (let c = 0; c < 3; c++) o[i + c] = Math.abs(p[i + c] - other[i + c]) * 14;
        else if (xView === 'noise') for (let c = 0; c < 3; c++) o[i + c] = 128 + (p[i + c] - (p[l + c] + p[r + c] + p[u + c] + p[d + c]) / 4) * 9;
        else if (xView === 'light') { const gx = L(r) - L(l), gy = L(d) - L(u); o[i] = 128 + gx * 3; o[i + 1] = 128 + gy * 3; o[i + 2] = 60 + Math.hypot(gx, gy) * 4; }
        else if (xView === 'bits') for (let c = 0; c < 3; c++) o[i + c] = (p[i + c] & 1) * 255;
        else { const g = L(i); for (let c = 0; c < 3; c++) o[i + c] = 128 + (p[i + c] - g) * 3; }
      }
      const cv = $('xcanvas'); cv.width = w; cv.height = h; cv.getContext('2d').putImageData(out, 0, 0); $('xnote').textContent = 'Be careful: ' + v[2] + (small ? ' This large picture was shrunk to draw the view, which hides some detail.' : '') + ' Use these views to decide where to look closer. They don’t prove anything on their own.';
    } catch (e) { if (run === xRun) $('xnote').textContent = 'This browser can’t draw this picture, so the X-ray views aren’t available for it.'; }
  }
  $('xtabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { xView = b.dataset.x; drawXray(); } });
  $('moreXray').addEventListener('toggle', () => { if ($('moreXray').open) drawXray(); });

  /* strings */
  let allStrings = [];
  function renderStrings(r) {
    allStrings = r.strings; $('strCount').textContent = `(${r.stringCount.toLocaleString('en-US')} found)`;
    $('moreStrings').open = false; drawStrings();
  }
  const ZN = { after: 'after end', pixels: 'in pixels', metadata: 'details', header: 'header', odd: 'odd' };
  function drawStrings() {
    const q = $('strFilter').value.toLowerCase(), all = $('strAll').checked;
    let list = allStrings.filter(s => (all || s.text.length >= 8 && !/^(.)\1+$/.test(s.text.trim())) && (!q || s.text.toLowerCase().includes(q)));
    const shown = list.slice(0, 600);
    $('strings').innerHTML = shown.map(s => `<div class="s"><span class="o">${s.offset}</span><span class="z">${ZN[s.zone] || s.zone}</span><span class="t">${esc(s.text.slice(0, 500))}</span></div>`).join('') || '<div class="s"><span class="t">No matching text.</span></div>';
    if (list.length > 600) $('strings').insertAdjacentHTML('beforeend', `<div class="s"><span class="t">… and ${list.length - 600} more. Narrow the filter to see them.</span></div>`);
  }
  $('strFilter').addEventListener('input', drawStrings); $('strAll').addEventListener('change', drawStrings);

  /* file map */
  function renderMap(r) {
    const total = Math.max(1, r.file.size);
    $('filemap').innerHTML = r.parts.map(p => { const w = Math.max(.15, (p.end - p.start) / total * 100); return `<div class="seg ${p.kind}" style="flex:${w}" title="${esc(p.name)} — bytes ${p.start} to ${p.end}"></div>`; }).join('');
    $('maplegend').innerHTML = [['header', 'Structure'], ['metadata', 'Details/notes'], ['pixels', 'Picture data'], ['extra', 'Unusual / extra']].map(([k, l]) => `<span><i class="seg ${k}" style="border:0"></i>${l}</span>`).join('');
    $('sigtable').querySelector('tbody').innerHTML = r.embedded.map(e => `<tr><td class="name">${e.offset} <span style="color:var(--faint)">0x${e.offset.toString(16)}</span></td><td class="desc">${esc(e.description)}</td><td><span class="st ${e.status}" title="${esc(e.why)}">${e.status}</span></td></tr>`).join('') || '<tr><td colspan="3">No signatures matched.</td></tr>';
  }

  /* bits */
  function renderBits(r) {
    const rows = r.bits.filter(b => b.conf >= 1 || b.kind === 'raw');
    $('bitsbox').innerHTML = rows.length ? rows.sort((a, b) => b.conf - a.conf).map(b => {
      const what = b.kind === 'tool' ? `${b.tool}${b.name ? ' — ' + esc(b.name) : ''}` : b.kind === 'file' ? esc(b.what || 'a file') : b.kind === 'zlib' ? 'compressed data' : b.text ? esc(b.text.slice(0, 160)) : (b.bytes ? 'extra data' : 'data');
      const conf = ['coincidence?', 'weak', 'fair', 'strong'][b.conf] || '';
      return `<div class="bitrow"><span class="code">${esc(b.id)}</span><span class="d">${what}</span><span class="c">${conf}</span></div>`;
    }).join('') : !r.bitsApply ? '<p class="hint">This scan needs exact pixel values, so it only works on PNG, BMP, GIF and lossless WebP pictures. It was not run on this file.</p>' : '<p class="hint">Nothing readable came out of the pixel bits. Turn on Deep scan to try harder, or the picture simply has nothing hidden there.</p>';
    if (r.stats && r.stats.unsuitable) $('bitsbox').insertAdjacentHTML('afterbegin', `<p class="hint">Statistical pixel test skipped: ${esc(r.stats.unsuitable)}</p>`);
    else if (r.stats) $('bitsbox').insertAdjacentHTML('afterbegin', `<p class="hint">Statistical estimate of overwritten pixel bits: <strong>${Math.round(r.stats.estimate * 100)}%</strong> (a clean photo is near 0%).</p>`);
  }

  /* steghide panel + manual password */
  function renderSteg(r) {
    const s = r.steghide; let h = '';
    if (s.error) h = `<p class="hint">${esc(s.error)}</p>`;
    else if (!s.possible) h = `<p class="hint">This picture is too small to carry a steghide message.</p>`;
    else {
      h += `<p class="hint">This picture could hold up to about <strong>${XRsize(s.capacity)}</strong> via steghide.</p>`;
      if (s.password != null) h += `<p class="hint" style="color:var(--orange)"><strong>A hidden file was found above</strong> using the password “${esc(s.password) || '(none)'}”.</p>`;
      else h += `<p class="hint">None of the ${64}+ most common passwords unlocked anything. If it’s protected, it needs the real password:</p>`;
      h += `<div class="toolrow"><input id="stegpw" placeholder="Try a password…" aria-label="steghide password" style="flex:1;min-width:140px;background:var(--panel2);border:1px solid var(--line2);color:var(--ink);border-radius:7px;padding:9px 11px;min-height:40px"><button class="btn sm" id="stegtry">Try</button></div><div id="stegres"></div>`;
    }
    $('stegbox').innerHTML = h;
    const tryBtn = $('stegtry'); if (tryBtn) { const go = async () => { const pw = $('stegpw').value; $('stegres').innerHTML = '<p class="hint">Checking…</p>'; try { const d = await call('password', { bytes: currentBytes.slice().buffer && currentBytes.slice(), name: currentName, password: pw }, null, []); if (!d.found) $('stegres').innerHTML = '<p class="hint">Nothing came out with that password.</p>'; else if (d.unsupported) $('stegres').innerHTML = `<p class="hint" style="color:var(--orange)">A message is there (encrypted with ${esc(d.algo)}), but this app can’t decrypt that cipher.</p>`; else { const idx = currentBlobs.push({ name: d.name || 'hidden.bin', bytes: new Uint8Array(d.bytes) }) - 1; $('stegres').innerHTML = `<p class="hint" style="color:var(--orange)"><strong>Unlocked “${esc(d.name || 'a file')}”</strong> (${XRsize(d.size)})${d.crcOk === false ? ' — but the checksum failed, so the password may be wrong' : ''}.</p>${d.text ? `<pre class="block">${esc(d.text)}</pre>` : ''}<div class="fbtns"><button class="btn sm" data-stegsave="${idx}">Save it</button></div>`; } } catch (e) { $('stegres').innerHTML = `<p class="hint">${esc(e.message)}</p>`; } }; tryBtn.onclick = go; $('stegpw').addEventListener('keydown', e => { if (e.key === 'Enter') go(); }); }
  }
  $('stegbox').addEventListener('click', e => { const b = e.target.closest('[data-stegsave]'); if (b) save(+b.dataset.stegsave); });

  /* exif + tech */
  function renderExif(r) {
    const G = r.everything || [];
    $('exif').innerHTML = G.map(g => `<h4>${esc(g.title)}</h4>${g.note ? `<p class="hint">${esc(g.note)}</p>` : ''}<div class="scroll"><table class="facts"><tbody>${g.rows.map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td class="v">${esc(v)}</td></tr>`).join('')}</tbody></table></div>`).join('') || '<p class="hint">No extra details are stored in this file.</p>';
    $('xmpbox').innerHTML = r.xmp ? `<h4>The same XMP notes, as stored</h4><pre class="block">${esc(r.xmp.slice(0, 6000))}</pre>` : '';
    $('moreExif').hidden = !G.length && !r.xmp;
  }
  function renderTech(r) {
    $('hashes').querySelector('tbody').innerHTML = Object.entries(r.hashes).filter(([, v]) => v).map(([k, v]) => `<tr><td class="k">${k}</td><td class="v" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px">${v}</td></tr>`).join('');
    const cv = $('entropy'), ctx = cv.getContext('2d'), draw = () => {
      const W = cv.clientWidth, H = 90, dpr = devicePixelRatio || 1; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const vals = r.entropy.values, n = vals.length, bw = W / n, col = getComputedStyle(document.documentElement).getPropertyValue('--orange');
      for (let i = 0; i < n; i++) { const hgt = vals[i] / 8 * (H - 4); ctx.fillStyle = vals[i] > 7.5 ? col : 'color-mix(in srgb,' + col + ' 45%,transparent)'; ctx.fillRect(i * bw, H - hgt, Math.max(1, bw - .5), hgt); }
    };
    draw(); if (renderTech.ro) renderTech.ro.disconnect(); renderTech.ro = new ResizeObserver(draw); renderTech.ro.observe(cv);
  }

  /* copy / save report */
  $('copy').onclick = async () => { const d = await call('reporttext', { report: currentReport }); try { await navigator.clipboard.writeText(d.text); toast('Report copied to clipboard'); } catch (e) { toast('Could not copy — use Save instead'); } };
  $('saveReport').onclick = async () => { const d = await call('reporttext', { report: currentReport }); saveBytes(new TextEncoder().encode(d.text), (currentName || 'report') + '.pixelsleuth.txt'); };

  /* ---- MATCH TO A CAMERA tab ---- */
  let camRefs = [], camAsk = [], camBusy = false;
  const camReady = () => { $('camGo').disabled = camBusy || camRefs.length < 10 || !camAsk.length; $('camRefInfo').textContent = camRefs.length ? `${camRefs.length} chosen.${camRefs.length < 10 ? ' At least 10 are needed.' : camRefs.length < 20 ? ' It can run, but 20 or more gives a firmer answer.' : ''}` : ''; $('camAskInfo').textContent = camAsk.length ? `${camAsk.length} chosen.` : ''; };
  $('camRefPick').onclick = () => $('camRefs').click(); $('camAskPick').onclick = () => $('camAsk').click();
  $('camRefs').onchange = e => { camRefs = [...e.target.files].slice(0, 60); camReady(); }; $('camAsk').onchange = e => { camAsk = [...e.target.files].slice(0, 40); camReady(); };
  $('camGo').onclick = async () => {
    camBusy = true; camReady(); $('camWork').hidden = false; $('camOut').innerHTML = ''; const refs = camRefs.slice(), ask = camAsk.slice(), total = refs.length * 3 + ask.length; let done = 0;
    const tick = t => { $('camFill').style.width = Math.round(++done / total * 100) + '%'; $('camText').textContent = t; }, read = async f => new Uint8Array(await f.arrayBuffer()), id = async b => crypto.subtle ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].join() : b.length + ':' + b.slice(-64).join();
    try {
      await call('camreset', {}); const list = [], out = [], left = [];
      for (const f of refs) { tick('Reading the known photos…'); const b = await read(f), key = await id(b); if (list.some(x => x.key === key)) { left.push([f.name, 'It’s the same file as another one.']); continue; } try { list.push({ f, key, ...await call('camsize', { bytes: b }) }); } catch (x) { left.push([f.name, 'It couldn’t be opened.']); } }
      const count = {}; list.forEach(x => count[x.w + 'x' + x.h] = (count[x.w + 'x' + x.h] || 0) + 1); const size = Object.entries(count).sort((a, b) => b[1] - a[1])[0], good = []; done = refs.length;
      for (const x of list) { tick('Learning the sensor’s pattern…'); if (x.w + 'x' + x.h !== size[0]) { left.push([x.f.name, `It’s ${x.w} × ${x.h}, a different size from most of the others.`]); continue; } try { await call('camadd', { bytes: await read(x.f) }); good.push(x); } catch (er) { left.push([x.f.name, er.message]); } }
      if (good.length < 10) throw Error(`Only ${good.length} of the known photos could be used, and it needs at least 10 of the same size.`); done = refs.length * 2;
      for (const x of good) { tick('Checking that the known photos match each other…'); x.score = (await call('camtest', { bytes: await read(x.f), own: true })).score; }
      const odd = good.filter(x => x.score < 25), fit = good.length - odd.length, sound = fit >= 8 && fit >= good.length * .6;
      if (sound) for (const x of odd) { await call('camdrop', { bytes: await read(x.f) }); left.push([x.f.name, 'Its pattern doesn’t match the others, so it was left out. It may be edited or from another camera.']); } done = refs.length * 3;
      if (sound) for (const f of ask) { tick('Comparing the pictures…'); try { const b = await read(f), key = await id(b), own = good.find(x => x.key === key && !odd.includes(x)), r = await call('camtest', { bytes: b, own: !!own }); out.push({ name: f.name, own: !!own, resized: r.w + 'x' + r.h !== size[0], ...r }); } catch (x) { out.push({ name: f.name, error: x.message }); } }
      const models = [...new Set(good.map(x => x.model).filter(Boolean))]; let h = '';
      if (!sound) h = `<div class="ocard k-changed"><h3>These known photos don’t share a clear pattern</h3><p>Only ${fit} of ${good.length} match the rest, so there’s nothing reliable to compare with and no picture was checked. The photos may be edited, sent through an app, from more than one camera, or processed too heavily by the phone. Try originals of plain, bright scenes.</p></div>`;
      else h = `<p class="hint">Built from ${fit} photos of ${size[0].replace('x', ' × ')} pixels${models.length ? ` (${esc(models.join(', '))})` : ''}. When each was tested against the rest, all ${fit} matched.${models.length > 1 ? ' <strong>The details name more than one camera model, so check your photos.</strong>' : ''}</p>` + out.map(r => { if (r.error) return `<div class="ocard"><h3>${esc(r.name)}</h3><p>${esc(r.error)}</p></div>`; const y = r.score >= 60, m = !y && r.score >= 25; return `<div class="ocard ${y ? 'k-camera' : m ? 'k-changed' : ''}"><span class="sure ${y ? 's-proven' : ''}">${y ? 'Strong match' : m ? 'Unclear' : 'No match found'}</span><h3>${esc(r.name)}</h3><p>${y ? 'Its hidden pattern fits this camera. That’s strong evidence the same camera took it. If another phone of the same model could be involved, test photos from that one too.' : m ? 'There’s a faint likeness, but not enough to rely on. Try the original file or add more known photos.' : 'The pattern wasn’t found. Either another camera took it, or editing, zooming, resizing or re-saving wiped the pattern out. It doesn’t mean the picture is AI.'}${r.own ? ' This file is also one of the known photos, so it was compared with the others only.' : ''}${r.resized ? ` It’s ${r.w} × ${r.h}, so it was stretched to the camera’s full size first. That only works if it wasn’t cropped.` : ''}</p><p class="hint">Score ${r.score.toFixed(0)}. 60 or more counts as a match.</p></div>`; }).join('');
      if (left.length) h += `<details class="why"><summary>${left.length} known photo${left.length > 1 ? 's' : ''} left out</summary><ul>${left.map(([n, w]) => `<li style="display:block"><strong>${esc(n)}</strong><p>${esc(w)}</p></li>`).join('')}</ul></details>`; $('camOut').innerHTML = h;
    } catch (x) { $('camOut').innerHTML = `<div class="ocard k-changed"><h3>It couldn’t compare them</h3><p>${esc(x.message)}</p></div>`; }
    $('camWork').hidden = true; camBusy = false; camReady();
  };

  /* ---- HIDE tab ---- */
  /* seal a photo */
  const greyOf = async f => { try { const b = await createImageBitmap(f), k = Math.min(1, 1024 / Math.max(b.width, b.height)), w = Math.round(b.width * k), h = Math.round(b.height * k), p = pixelsOf(b, w, h)[0].data, data = new Float32Array(w * h); b.close(); for (let i = 0; i < data.length; i++) data[i] = .299 * p[i * 4] + .587 * p[i * 4 + 1] + .114 * p[i * 4 + 2]; return { data, w, h }; } catch (e) { return null; } };
  let sealPic = null, chkRec = null, chkPic = null;
  $('sealPick').onclick = () => $('sealFile').click(); $('chkRecPick').onclick = () => $('chkRec').click(); $('chkPicPick').onclick = () => $('chkPic').click();
  $('sealFile').onchange = e => { const f = e.target.files[0]; if (!f) return; sealPic = f; $('sealInfo').textContent = `${f.name} (${XRsize(f.size)})`; $('sealOut').textContent = ''; $('sealGo').disabled = false; e.target.value = ''; };
  $('sealGo').onclick = async () => {
    const f = sealPic; $('sealGo').disabled = true; $('sealOut').textContent = 'Making the receipt…';
    try { const r = await call('seal', { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name, look: await greyOf(f), full: $('sealFull').checked }), out = f.name.replace(/\.[^.]+$/, '') + '.seal.json', how = await saveBytes(new TextEncoder().encode(JSON.stringify(r, null, 2)), out); $('sealOut').textContent = how === 'declined' || how === 'blocked' ? 'The receipt was made but not saved. Press the button to try again.' : `${how === 'saved' ? `Saved ${out}.` : `${out} was sent to your browser’s downloads.`} Now get it time-stamped below.${r.visualFingerprint ? '' : ' This browser couldn’t draw the photo, so the receipt can only match the exact original file, not a posted copy.'}`; } catch (x) { $('sealOut').textContent = 'Could not seal it: ' + x.message; } $('sealGo').disabled = false;
  };
  const chkReady = () => { $('chkInfo').textContent = [chkRec && 'Receipt: ' + chkRec.name, chkPic && 'Picture: ' + chkPic.name].filter(Boolean).join(' · '); $('chkGo').disabled = !(chkRec && chkPic); $('chkOut').innerHTML = ''; };
  $('chkRec').onchange = e => { chkRec = e.target.files[0] || chkRec; e.target.value = ''; chkReady(); }; $('chkPic').onchange = e => { chkPic = e.target.files[0] || chkPic; e.target.value = ''; chkReady(); };
  const SEALED = { exact: ['Exact match', 'This is the very same file, unchanged since the receipt was made.'], looks: ['Same picture, different file', 'It looks like the sealed photo, but the file isn’t the original. That’s what you’d expect from a copy that was shrunk or re-saved online. Small edits could go unnoticed, so compare it with the original by eye.'], maybe: ['Very similar, but something may have changed', 'It resembles the sealed photo, but not as closely as a plain copy would. It may have been edited, recoloured, altered with AI, cropped or shrunk a lot. Compare it with the original by eye.'], different: ['No match', 'It doesn’t look like the sealed photo. A copy that was cropped, turned or flipped can also end up here.'], unknown: ['Not the original file', 'The two can’t be compared by looks, because one of them couldn’t be drawn.'] };
  $('chkGo').onclick = async () => { $('chkGo').disabled = true; $('chkOut').innerHTML = '<p class="hint">Comparing…</p>'; try { const d = await call('sealcheck', { bytes: new Uint8Array(await chkPic.arrayBuffer()), text: await chkRec.text(), look: await greyOf(chkPic) }), [t, m] = SEALED[d.kind], r = d.receipt; $('chkOut').innerHTML = `<h4>${t}</h4><p>${m}</p><p class="hint">Receipt for ${esc(String(r.file.name))}. Its own clock says ${esc(String(r.madeByThisDevicesClock).slice(0, 16).replace('T', ' '))} UTC, which isn’t proof. Check the .ots file at opentimestamps.org for the real time, and to confirm the receipt wasn’t changed.${d.gap === null ? '' : ` Visual difference: ${d.gap} of 255.`}</p>`; } catch (x) { $('chkOut').innerHTML = `<p class="hint">Could not compare them: ${esc(x.message)}</p>`; } $('chkGo').disabled = false; };

  /* mark a picture as AI */
  let markPic = null, markName = '', markType = '';
  const drawMark = () => {
    const c = $('markView'), g = c.getContext('2d'), w = c.width = markPic.width, h = c.height = markPic.height, text = $('markKind').value === 'edited' ? 'Edited with AI' : 'AI-generated', style = $('markStyle').value; if (markType === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); } g.drawImage(markPic, 0, 0);
    const font = s => { g.font = `600 ${s}px system-ui, sans-serif`; }; g.textBaseline = 'middle'; let s = Math.max(11, Math.round(Math.min(w, h) * .038));
    if (style === 'all') { s = Math.max(12, Math.round(Math.min(w, h) * .055)); font(s); const step = g.measureText(text).width + s * 2.5, r = Math.hypot(w, h) / 2; g.save(); g.translate(w / 2, h / 2); g.rotate(-Math.PI / 6); g.lineWidth = Math.max(1, s / 14); g.fillStyle = 'rgba(255,255,255,.3)'; g.strokeStyle = 'rgba(0,0,0,.22)'; for (let y = -r, k = 0; y < r; y += s * 4, k++) for (let x = -r - (k % 2) * step / 2; x < r; x += step) { g.strokeText(text, x, y); g.fillText(text, x, y); } g.restore(); return; }
    font(s); let tw = g.measureText(text).width; const most = w * .9 - s * 1.2; if (tw > most) { s = Math.max(6, s * most / tw); font(s); tw = g.measureText(text).width; } const bw = tw + s * 1.2, bh = s * 1.8, m = Math.round(s * .6), x = style === 'left' ? m : w - bw - m, y = h - bh - m; g.fillStyle = 'rgba(0,0,0,.68)'; g.beginPath(); g.roundRect(x, y, bw, bh, s * .4); g.fill(); g.fillStyle = '#fff'; g.fillText(text, x + s * .6, y + bh / 2);
  };
  window.claude?.hot?.snapshot?.(() => ({ kind: $('markKind').value, style: $('markStyle').value })); window.claude?.hot?.ready?.(s => { if (s && s.kind) { $('markKind').value = s.kind; $('markStyle').value = s.style; } });
  $('markPick').onclick = () => $('markFile').click(); $('markKind').onchange = $('markStyle').onchange = () => { if (markPic) drawMark(); };
  $('markFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; $('markOut').textContent = ''; try { markPic = await createImageBitmap(f); markName = f.name; markType = f.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'; drawMark(); $('markInfo').textContent = `${f.name}, ${markPic.width} × ${markPic.height}`; $('markGo').disabled = false; } catch (x) { markPic = null; $('markGo').disabled = true; $('markView').width = $('markView').height = 0; $('markInfo').textContent = 'This browser can’t open that picture. Try a JPEG or PNG.'; } e.target.value = ''; };
  $('markGo').onclick = async () => {
    $('markGo').disabled = true; $('markOut').textContent = 'Saving…';
    try { const b = await new Promise(ok => $('markView').toBlob(ok, markType, .95)); if (!b) throw Error('the picture is too large for this browser'); const d = await call('label', { bytes: new Uint8Array(await b.arrayBuffer()), kind: $('markKind').value }, null, []), out = markName.replace(/\.[^.]+$/, '') + '-marked-ai' + (markType === 'image/jpeg' ? '.jpg' : '.png'), how = await saveBytes(new Uint8Array(d.file), out); $('markOut').textContent = how === 'declined' || how === 'blocked' ? 'The picture was made but not saved. Press the button to try again.' : how === 'saved' ? `Saved ${out}.` : `${out} was sent to your browser’s downloads.`; } catch (x) { $('markOut').textContent = 'Could not mark it: ' + x.message; }
    $('markGo').disabled = false;
  };

  let hideCover = null, hideCoverName = '', hidePayload = null, hidePayloadName = '';
  const hideReady = () => { $('hideGo').disabled = !(hideCover && (hidePayload || $('hideMsg').value) && $('hidePass').value); };
  $('hidePick').onclick = () => $('hideFile').click();
  $('hideFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; hideCover = new Uint8Array(await f.arrayBuffer()); hideCoverName = f.name; $('hideInfo').textContent = 'Checking capacity…'; try { const d = await call('capacity', { bytes: hideCover.slice(), name: f.name }, null, []); $('hideInfo').textContent = `${f.name} — ${d.format || 'unknown'} picture.`; $('hideCap').textContent = d.err ? d.err : `Room for about ${XRsize(d.cap)} of message.`; } catch (x) { $('hideCap').textContent = x.message; } hideReady(); };
  $('hidePayPick').onclick = () => $('hidePay').click();
  $('hidePay').onchange = async e => { const f = e.target.files[0]; if (!f) return; hidePayload = new Uint8Array(await f.arrayBuffer()); hidePayloadName = f.name; $('hidePayName').textContent = f.name + ' (' + XRsize(hidePayload.length) + ')'; $('hideMsg').value = ''; hideReady(); };
  $('hideMsg').addEventListener('input', () => { if ($('hideMsg').value) { hidePayload = null; $('hidePayName').textContent = ''; } hideReady(); });
  $('hidePass').addEventListener('input', hideReady);
  $('hideGo').onclick = async () => {
    const payload = hidePayload || new TextEncoder().encode($('hideMsg').value), payName = hidePayload ? hidePayloadName : 'message.txt';
    $('hideOut').textContent = 'Hiding…'; $('hideGo').disabled = true;
    try {
      const d = await call('embed', { bytes: hideCover.slice(), name: hideCoverName, password: $('hidePass').value, payName, payload: payload.slice() }, null, []);
      const base = hideCoverName.replace(/\.[^.]+$/, ''), isJpg = d.format === 'JPEG', out = new Uint8Array(d.file);
      const outName = base + '-hidden.' + (isJpg ? 'jpg' : 'bmp');
      const how = await saveBytes(out, outName);
      if (how === 'declined' || how === 'blocked') $('hideOut').textContent = 'The picture was made but not saved. Press the button to try again.'; else $('hideOut').innerHTML = `${how === 'saved' ? `Saved <strong>${esc(outName)}</strong>.` : `<strong>${esc(outName)}</strong> was sent to your browser’s downloads. If it isn’t there, the browser blocked it: allow downloads for this page and press the button again.`} It changed ${d.changed} pixel values. Keep your password — the message can only be read back with it (open the saved file in the Inspect tab and type the password under “Password-locked data”).`;
    } catch (x) { $('hideOut').textContent = 'Could not hide it: ' + x.message; }
    $('hideGo').disabled = false;
  };
}
