{
  const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600); };

  /* ---- worker: run the forensic engine off the main thread ---- */
  const coreText = $('coresrc').textContent;
  const workerGlue = `
    /* steghide has no PNG support, so lossless covers become a BMP first */
    const asCover = b => { const im = XR.parseImage(b); if (im.format === 'JPEG' || im.format === 'BMP' || !im.px) return [b, im]; const c = XR.toBMP(im.px); return [c, XR.parseImage(c)]; };
    self.onmessage = async (e) => {
      const { cmd, id, bytes, name, deep, password, payload, payName } = e.data;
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
        } else if (cmd === 'embed') {
          const [cover, im] = asCover(bytes); const r = await XR.steghideEmbed(cover, im, password, payName, payload); send(true, { file: r.file, changed: r.changed, format: im.format }, [r.file.buffer]);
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
  $('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const t = b.dataset.tab; [...$('tabs').children].forEach(x => x.classList.toggle('on', x === b)); for (const n of ['inspect', 'hide', 'about']) $('tab-' + n).hidden = n !== t; });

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
    $('exif').querySelector('tbody').innerHTML = r.exif.length ? r.exif.map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td class="v">${esc(v)}</td></tr>`).join('') : '<tr><td class="v">No camera/EXIF details are stored in this file.</td></tr>';
    $('xmpbox').innerHTML = r.xmp ? `<h4>XMP block (editing history &amp; rights)</h4><pre class="block">${esc(r.xmp.slice(0, 6000))}</pre>` : '';
    $('moreExif').hidden = !r.exif.length && !r.xmp;
  }
  function renderTech(r) {
    $('hashes').querySelector('tbody').innerHTML = Object.entries(r.hashes).filter(([, v]) => v).map(([k, v]) => `<tr><td class="k">${k}</td><td class="v" style="font-family:Geist Mono,monospace;font-size:12px">${v}</td></tr>`).join('');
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

  /* ---- HIDE tab ---- */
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
