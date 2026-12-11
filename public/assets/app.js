/* Rangoo — page scripts: PDF maker, PNG download and on-screen coloring. */
(function () {
  'use strict';
  const dataEl = document.getElementById('page-data');
  if (!dataEl) return;
  const page = JSON.parse(dataEl.textContent);
  // The age version on screen. Pages without versions have just one.
  let current = page.versions.find((v) => v.key === page.current) || page.versions[0];
  const statusEl = document.getElementById('status');
  const say = (msg) => { if (statusEl) statusEl.textContent = msg || ''; };

  /* ---------- shared helpers ---------- */
  const loaded = {};
  function loadScript(src) {
    if (!loaded[src]) {
      loaded[src] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src; s.async = true;
        s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
        document.head.appendChild(s);
      });
    }
    return loaded[src];
  }

  const svgTexts = {}; // by URL
  function getSvgText(url) {
    if (!svgTexts[url]) {
      svgTexts[url] = fetch(url).then((r) => {
        if (!r.ok) throw new Error('Could not load the coloring page');
        return r.text();
      });
      svgTexts[url].catch(() => { delete svgTexts[url]; });
    }
    return svgTexts[url];
  }

  // Parse SVG text into an <svg> element with a usable viewBox and size.
  function parseSvg(text) {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg') throw new Error('Bad SVG');
    svg.querySelectorAll('script, foreignObject').forEach((n) => n.remove());
    let vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || vb.some((n) => !isFinite(n)) || vb[2] <= 0 || vb[3] <= 0) {
      const w = parseFloat(svg.getAttribute('width')) || 1000;
      const h = parseFloat(svg.getAttribute('height')) || 1000;
      vb = [0, 0, w, h];
      svg.setAttribute('viewBox', vb.join(' '));
    }
    return { svg, vb, ratio: vb[3] / vb[2] };
  }

  function bufToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  /* ---------- PDF maker (fixed layout, fonts embedded) ---------- */
  const FONT_FILES = [
    ['/fonts/Poppins-Regular.ttf', 'Poppins', 'normal'],
    ['/fonts/Poppins-SemiBold.ttf', 'Poppins', 'bold'],
    ['/fonts/ArchivoBlack-Regular.ttf', 'ArchivoBlack', 'normal'],
  ];
  let fontsPromise = null;
  function getFonts() {
    if (!fontsPromise) {
      fontsPromise = Promise.all(FONT_FILES.map(([url]) => fetch(url).then((r) => {
        if (!r.ok) throw new Error('Could not load fonts');
        return r.arrayBuffer();
      }).then(bufToBase64)));
      fontsPromise.catch(() => { fontsPromise = null; });
    }
    return fontsPromise;
  }

  const C = { green: [47, 93, 58], green2: [63, 122, 76], gold: [242, 167, 59], gold2: [255, 239, 207], ink: [31, 42, 34], muted: [93, 107, 96], line: [230, 223, 207], leaf: [237, 245, 234] };

  function factSheet(doc, age) {
    const W = 210, M = 15, inner = W - 2 * M;
    // Try normal sizes first; shrink a little if the facts are long.
    for (let scale = 1; scale >= 0.72; scale -= 0.04) {
      const ops = [];
      const ok = layoutFacts(doc, scale, ops, W, M, inner, age);
      if (ok || scale <= 0.73) { ops.forEach((op) => op()); return; }
    }
  }

  function layoutFacts(doc, s, ops, W, M, inner, age) {
    const bodyPt = 11.5 * s, labelPt = 12 * s, introPt = 13 * s;
    const lh = (pt) => pt * 0.3528 * 1.38; // line height in mm
    // Header band
    ops.push(() => {
      doc.setFillColor(...C.green); doc.rect(0, 0, W, 42, 'F');
      doc.setFillColor(...C.gold); doc.rect(0, 42, W, 2.2, 'F');
      doc.setFont('ArchivoBlack', 'normal'); doc.setTextColor(255, 255, 255);
      const title = doc.splitTextToSize(page.name, inner);
      doc.setFontSize(title.length > 1 ? 24 : 30);
      doc.text(title.slice(0, 2), M, title.length > 1 ? 18 : 22);
      doc.setFont('Poppins', 'normal'); doc.setFontSize(11); doc.setTextColor(225, 240, 228);
      doc.text([page.category, age].filter(Boolean).join('  ·  ') || 'Fact sheet', M, 35);
    });
    let y = 54;
    if (page.intro) {
      doc.setFont('Poppins', 'normal'); doc.setFontSize(introPt);
      const lines = doc.splitTextToSize(page.intro, inner);
      const yy = y;
      ops.push(() => { doc.setFont('Poppins', 'normal'); doc.setFontSize(introPt); doc.setTextColor(...C.ink); doc.text(lines, M, yy + introPt * 0.3528); });
      y += lines.length * lh(introPt) + 6;
    }
    // Fact boxes: two columns, "activity" full width at the end.
    const gap = 6, colW = (inner - gap) / 2, pad = 4.5;
    const boxes = page.facts.map(([key, label, text]) => ({ key, label, text, full: key === 'activity' }));
    const measure = (b, w) => {
      doc.setFont('Poppins', 'normal'); doc.setFontSize(bodyPt);
      b.lines = doc.splitTextToSize(b.text, w - 2 * pad);
      b.h = pad + lh(labelPt) + b.lines.length * lh(bodyPt) + pad - 1;
    };
    const rows = [];
    let pending = [];
    boxes.forEach((b) => {
      if (b.full) { if (pending.length) rows.push(pending); pending = []; rows.push([b]); }
      else { pending.push(b); if (pending.length === 2) { rows.push(pending); pending = []; } }
    });
    if (pending.length) rows.push(pending);
    rows.forEach((row) => {
      const w = row.length === 1 && row[0].full ? inner : colW;
      row.forEach((b) => measure(b, w));
      const h = Math.max(...row.map((b) => b.h));
      const yy = y;
      row.forEach((b, i) => {
        const x = M + i * (colW + gap);
        ops.push(() => {
          const hot = b.key === 'wow' || b.key === 'know';
          doc.setDrawColor(...(hot ? C.gold : C.line)); doc.setLineWidth(0.6);
          doc.setFillColor(...(hot ? C.gold2 : b.key === 'activity' ? C.leaf : [255, 255, 255]));
          doc.roundedRect(x, yy, w, h, 3.5, 3.5, 'FD');
          doc.setFont('Poppins', 'bold'); doc.setFontSize(labelPt); doc.setTextColor(...C.green2);
          doc.text(b.label, x + pad, yy + pad + labelPt * 0.3528);
          doc.setFont('Poppins', 'normal'); doc.setFontSize(bodyPt); doc.setTextColor(...C.ink);
          doc.text(b.lines, x + pad, yy + pad + lh(labelPt) + bodyPt * 0.3528 + 0.6);
        });
      });
      y += h + gap;
    });
    ops.push(() => footer(doc, 'Fact sheet'));
    return y <= 280;
  }

  function footer(doc, label) {
    doc.setFont('Poppins', 'normal'); doc.setFontSize(9); doc.setTextColor(...C.muted);
    doc.text(page.site + '  ·  ' + page.siteUrl, 15, 289);
    doc.text(label, 195, 289, { align: 'right' });
  }

  async function coloringPage(doc, svgText) {
    doc.addPage('a4', 'portrait');
    doc.setFont('ArchivoBlack', 'normal'); doc.setFontSize(20); doc.setTextColor(...C.ink);
    doc.text(doc.splitTextToSize(page.name, 120)[0], 15, 18);
    doc.setFont('Poppins', 'normal'); doc.setFontSize(11); doc.setTextColor(...C.muted);
    doc.text('My name: ______________________', 195, 18, { align: 'right' });
    const { svg, ratio } = parseSvg(svgText);
    const boxX = 15, boxY = 26, boxW = 180, boxH = 255;
    let w = boxW, h = boxW * ratio;
    if (h > boxH) { h = boxH; w = boxH / ratio; }
    const x = boxX + (boxW - w) / 2, y = boxY + (boxH - h) / 2;
    // svg2pdf reads computed styles, so the SVG must be in the document.
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:800px;overflow:hidden;';
    const node = document.importNode(svg, true);
    node.setAttribute('width', '800'); node.setAttribute('height', String(Math.round(800 * ratio)));
    holder.appendChild(node);
    document.body.appendChild(holder);
    try { await doc.svg(node, { x, y, width: w, height: h }); }
    finally { holder.remove(); }
    footer(doc, 'Coloring page');
  }

  async function buildPdf(version) {
    await loadScript('/vendor/jspdf.umd.min.js');
    await loadScript('/vendor/svg2pdf.umd.min.js');
    const [fonts, svgText] = await Promise.all([getFonts(), getSvgText(version.svg)]);
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    FONT_FILES.forEach(([url, family, style], i) => {
      const file = url.split('/').pop();
      doc.addFileToVFS(file, fonts[i]);
      doc.addFont(file, family, style);
    });
    doc.setProperties({ title: page.name + ' coloring page and facts', creator: page.site, subject: 'Coloring page' });
    factSheet(doc, version.age);
    await coloringPage(doc, svgText);
    return doc;
  }

  const dl = document.getElementById('dl');
  if (dl) dl.addEventListener('click', async () => {
    dl.disabled = true;
    say('Preparing your PDF…');
    try {
      const version = current;
      const doc = await buildPdf(version);
      doc.save(version.file + '-rangoo.pdf');
      say('Your PDF is downloading. Page 1 is the fact sheet, page 2 is the coloring page.');
    } catch (e) {
      console.error(e);
      say('Sorry, the PDF could not be made on this device. Please try again, or try another browser.');
    } finally {
      dl.disabled = false;
    }
  });

  /* ---------- PNG download (A4 at 300 dpi) ---------- */
  async function buildPng(version) {
    const { svg, vb, ratio } = parseSvg(await getSvgText(version.svg));
    const landscape = vb[2] > vb[3];
    const W = landscape ? 3508 : 2480, H = landscape ? 2480 : 3508;
    // Fit inside 5% margins without cropping.
    const boxW = W * 0.9, boxH = H * 0.9;
    let w = boxW, h = boxW * ratio;
    if (h > boxH) { h = boxH; w = boxH / ratio; }
    // Draw the SVG at its final size so the lines stay sharp.
    svg.setAttribute('width', String(Math.round(w))); svg.setAttribute('height', String(Math.round(h)));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('Could not draw the picture')); i.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      return await new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not save the picture'))), 'image/png');
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  const png = document.getElementById('png');
  if (png) png.addEventListener('click', async () => {
    png.disabled = true;
    say('Preparing your picture…');
    try {
      const version = current;
      saveBlob(await buildPng(version), version.file + '-rangoo.png');
      say('Your picture is downloading.');
    } catch (e) {
      console.error(e);
      say('Sorry, the picture could not be made on this device. Please try again, or use Download PDF.');
    } finally {
      png.disabled = false;
    }
  });

  /* ---------- on-screen coloring ---------- */
  const PALETTE = [
    ['Red', '#e53935'], ['Orange', '#fb8c00'], ['Yellow', '#fdd835'], ['Light green', '#9ccc65'],
    ['Green', '#43a047'], ['Dark green', '#2e7d32'], ['Sky blue', '#4fc3f7'], ['Blue', '#1e88e5'],
    ['Purple', '#8e24aa'], ['Pink', '#f48fb1'], ['Light brown', '#c8a27a'], ['Brown', '#8d5a3b'],
    ['Dark brown', '#5d4037'], ['Gray', '#9e9e9e'], ['Dark gray', '#546e7a'], ['Black', '#263238'],
    ['Cream', '#fff3d6'], ['White', '#ffffff'],
  ];
  const paintBtn = document.getElementById('paint');
  const LEAVE_MSG = 'Leave without saving your picture?';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let hasUnsavedPainting = () => false;
  let studio = null;            // the open studio, if any
  let studioPushed = false;     // we added a history entry for it
  let leaveApproved = false;    // the person already said yes to leaving

  // The studio is a full-screen dialog. Closing it throws the painting away,
  // which is why leaving asks first when there is something unsaved.
  function openStudio() {
    if (studio) return;
    const version = current;
    const el = document.createElement('div');
    el.className = 'studio';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Coloring studio');
    el.innerHTML = '<header class="studio-bar"><h2 class="studio-title"></h2>'
      + '<button type="button" class="sbtn studio-close">✕ Close</button></header>'
      + '<aside class="studio-tools" aria-label="Coloring tools"></aside>'
      + '<div class="studio-area"><p class="studio-msg">Loading the picture…</p></div>';
    const title = el.querySelector('.studio-title');
    title.textContent = page.name;
    if (version.key && page.versions.length > 1) {
      const small = document.createElement('small'); small.textContent = version.age;
      title.append(' ', small);
    }
    const root = document.documentElement;
    const me = studio = {
      el, panel: el.querySelector('.studio-tools'), area: el.querySelector('.studio-area'),
      cleanups: [], closePops: () => false, inerted: [], prevOverflow: root.style.overflow,
    };
    document.body.appendChild(el);
    // Everything behind the dialog stays out of reach of the keyboard and screen readers.
    [...document.body.children].forEach((n) => { if (n !== el && !n.inert) { n.inert = true; me.inerted.push(n); } });
    root.style.overflow = 'hidden';
    // One history entry, so the phone's Back button closes the studio instead of leaving the page.
    history.pushState({ studio: 1 }, '');
    studioPushed = true; leaveApproved = false;
    document.addEventListener('keydown', onStudioKey, true);
    window.addEventListener('popstate', onStudioPop);
    el.querySelector('.studio-close').addEventListener('click', requestClose);
    requestAnimationFrame(() => el.classList.add('open'));
    el.querySelector('.studio-close').focus({ preventScroll: true });
    startPainter(version, () => studio === me, me).catch((e) => {
      console.error(e);
      if (studio !== me) return;
      me.area.innerHTML = '<p class="studio-msg">Sorry, the picture could not be loaded. Please close and try again.</p>';
    });
  }

  function onStudioKey(e) {
    if (e.key !== 'Escape' || !studio) return;
    e.preventDefault(); e.stopPropagation();
    if (!studio.closePops()) requestClose(); // Esc closes an open pop-up first
  }

  function requestClose() {
    if (!studio) return;
    if (hasUnsavedPainting() && !window.confirm(LEAVE_MSG)) return;
    leaveApproved = true;
    if (studioPushed) history.back(); // onStudioPop finishes the job
    else teardownStudio();
  }

  function onStudioPop() {
    if (!studio) return;
    if (!leaveApproved && hasUnsavedPainting() && !window.confirm(LEAVE_MSG)) {
      history.pushState({ studio: 1 }, ''); // stay: put the entry back
      return;
    }
    studioPushed = false; leaveApproved = false;
    teardownStudio();
  }

  function teardownStudio() {
    const s = studio;
    studio = null;
    hasUnsavedPainting = () => false;
    s.cleanups.forEach((fn) => fn());
    document.removeEventListener('keydown', onStudioKey, true);
    window.removeEventListener('popstate', onStudioPop);
    s.inerted.forEach((n) => { n.inert = false; });
    document.documentElement.style.overflow = s.prevOverflow;
    s.el.classList.remove('open'); s.el.classList.add('closing');
    if (reducedMotion.matches) s.el.remove(); else setTimeout(() => s.el.remove(), 160);
    if (paintBtn) paintBtn.focus({ preventScroll: true });
  }

  if (paintBtn) paintBtn.addEventListener('click', openStudio);

  async function startPainter(version, stillWanted, host) {
    const text = await getSvgText(version.svg);
    const { svg, ratio } = parseSvg(text);
    const W = 1400, H = Math.max(1, Math.round(W * ratio));
    svg.setAttribute('width', String(W)); svg.setAttribute('height', String(H));
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    const img = await new Promise((resolve, reject) => {
      const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('img')); i.src = url;
    });

    if (!stillWanted()) { URL.revokeObjectURL(url); return; }

    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    canvas.setAttribute('aria-label', 'Coloring canvas. Pick a color, then tap a space to fill it.');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(img, 0, 0, W, H);
    URL.revokeObjectURL(url);

    const src = ctx.getImageData(0, 0, W, H);
    const N = W * H;
    const lum = new Uint8Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) lum[i] = (src.data[j] * 0.299 + src.data[j + 1] * 0.587 + src.data[j + 2] * 0.114) | 0;
    // A pixel is "line" if it is darker than LINE. Lines are then thickened by GAP pixels
    // (only for deciding where paint may flow), which seals small gaps in traced outlines.
    const LINE = 200, GAP = 3;
    function thicken(gap) {
      const base = new Uint8Array(N), tmp = new Uint8Array(N), w = new Uint8Array(N);
      for (let i = 0; i < N; i++) base[i] = lum[i] < LINE ? 1 : 0;
      if (!gap) return base;
      for (let y = 0; y < H; y++) {
        const row = y * W; let count = 0;
        for (let x = -gap; x < W; x++) {
          const add = x + gap, rem = x - gap - 1;
          if (add < W && base[row + add]) count++;
          if (rem >= 0 && base[row + rem]) count--;
          if (x >= 0) tmp[row + x] = count > 0 ? 1 : 0;
        }
      }
      for (let x = 0; x < W; x++) {
        let count = 0;
        for (let y = -gap; y < H; y++) {
          const add = y + gap, rem = y - gap - 1;
          if (add < H && tmp[add * W + x]) count++;
          if (rem >= 0 && tmp[rem * W + x]) count--;
          if (y >= 0) w[y * W + x] = count > 0 ? 1 : 0;
        }
      }
      return w;
    }
    const wall = thicken(GAP);   // for Fill: seals gaps up to ~6 px
    const BRUSH_GAP = 2;
    let brushWall = null;        // for the brush: lighter, so fur strokes don't box it in (made on first use)
    const fill = new Uint8ClampedArray(N * 3).fill(255);
    const out = ctx.createImageData(W, H);
    const undo = [];
    let color = PALETTE[0][1];
    let changed = false; // painted since the last save
    hasUnsavedPainting = () => changed && fill.some((c) => c !== 255);

    function render(indices) {
      const d = out.data;
      const list = indices || null;
      const n = list ? list.length : N;
      for (let k = 0; k < n; k++) {
        const i = list ? list[k] : k, j = i * 4, f = i * 3, l = lum[i] / 255;
        d[j] = fill[f] * l; d[j + 1] = fill[f + 1] * l; d[j + 2] = fill[f + 2] * l; d[j + 3] = 255;
      }
      ctx.putImageData(out, 0, 0);
    }
    render();

    function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

    function seedAt(x, y, wl = wall) {
      if (!wl[y * W + x]) return y * W + x;
      for (let r = 1; r <= 10; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && !wl[yy * W + xx]) return yy * W + xx;
      }
      return -1;
    }

    // Tiny spaces (an eye, a spot) can disappear under the thickened lines.
    // For those, flood using the real lines, but only if the space stays small.
    function smallSpace(start) {
      if (lum[start] < LINE) return null;
      const cap = Math.round(N * 0.004);
      const seen = new Uint8Array(N); const stack = [start]; seen[start] = 1; const out = [];
      while (stack.length) {
        const i = stack.pop(); out.push(i);
        if (out.length > cap) return null;
        const x = i % W;
        for (const n of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (n >= 0 && n < N && !seen[n] && lum[n] >= LINE) { seen[n] = 1; stack.push(n); }
      }
      for (const i of out.slice()) { const x = i % W; for (const n of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (n >= 0 && n < N && !seen[n] && lum[n] >= 70) { seen[n] = 1; out.push(n); } }
      return out;
    }

    function floodRegion(seed, wl = wall, gap = GAP) {
      const seen = new Uint8Array(N);
      const stack = [seed]; seen[seed] = 1;
      const region = [];
      while (stack.length) {
        const i = stack.pop(); region.push(i);
        const x = i % W;
        const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W];
        for (const n of nb) if (n >= 0 && n < N && !seen[n] && !wl[n]) { seen[n] = 1; stack.push(n); }
      }
      // Grow back into the thickened band right up to the real line (and its soft edge),
      // a few pixels only, so no white halo is left and paint never flows through a gap.
      let edge = region;
      for (let pass = 0; pass < gap + 2; pass++) {
        const next = [];
        for (const i of edge) {
          const x = i % W;
          for (const n of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
            if (n >= 0 && n < N && !seen[n] && lum[n] >= (pass < gap + 1 ? LINE : 70)) { seen[n] = 1; next.push(n); }
          }
        }
        for (const n of next) region.push(n);
        edge = next;
      }
      return region;
    }

    function paintAt(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      const x = Math.floor((clientX - r.left) * W / r.width), y = Math.floor((clientY - r.top) * H / r.height);
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const click = y * W + x;
      let region = wall[click] ? smallSpace(click) : null;
      let seed = click;
      if (!region) { seed = seedAt(x, y); if (seed < 0) return; }
      const rgb = hexToRgb(color);
      const f0 = seed * 3;
      if (fill[f0] === rgb[0] && fill[f0 + 1] === rgb[1] && fill[f0 + 2] === rgb[2]) return;
      if (!region) region = floodRegion(seed);
      if (region.length > N * 0.97) return;
      const idx = Int32Array.from(region);
      const prev = new Uint8ClampedArray(idx.length * 3);
      for (let k = 0; k < idx.length; k++) {
        const f = idx[k] * 3; prev[k * 3] = fill[f]; prev[k * 3 + 1] = fill[f + 1]; prev[k * 3 + 2] = fill[f + 2];
        fill[f] = rgb[0]; fill[f + 1] = rgb[1]; fill[f + 2] = rgb[2];
      }
      undo.push({ idx, prev });
      changed = true;
      if (undo.length > 30) undo.shift();
      render(idx);
      undoBtn.disabled = false;
    }

    /* ----- brush ----- */
    const SIZES = [['Small', 10], ['Medium', 22], ['Big', 44]]; // brush diameter in canvas pixels
    let mode = 'fill';          // 'fill' | 'brush' | 'eraser'
    let size = SIZES[1][1];
    let inside = true;          // stay inside the lines
    let stroke = null;          // { allowed, touched, idx[], prev[], last:{x,y}, rgb, minX.. }

    function toCanvas(e) {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
    }

    function startStroke(p) {
      const x = Math.floor(p.x), y = Math.floor(p.y);
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      let allowed = null;
      if (inside) {
        const click = y * W + x;
        if (!brushWall) brushWall = thicken(BRUSH_GAP);
        let region = brushWall[click] ? smallSpace(click) : null;
        if (!region) { const seed = seedAt(x, y, brushWall); if (seed < 0) return; region = floodRegion(seed, brushWall, BRUSH_GAP); }
        allowed = new Uint8Array(N);
        for (const i of region) allowed[i] = 1;
      }
      stroke = { allowed, touched: new Uint8Array(N), idx: [], prev: [], last: p,
        rgb: mode === 'eraser' ? [255, 255, 255] : hexToRgb(color) };
      changed = true;
      stamp(p.x, p.y);
      flush();
    }

    let dirty = null;
    function stamp(cx, cy) {
      const rad = size / 2, r2 = rad * rad, s = stroke, d = out.data;
      const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(W - 1, Math.ceil(cx + rad));
      const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(H - 1, Math.ceil(cy + rad));
      for (let y = y0; y <= y1; y++) {
        const dy = y - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x - cx;
          if (dx * dx + dy * dy > r2) continue;
          const i = y * W + x;
          if (s.touched[i] || (s.allowed && !s.allowed[i])) continue;
          s.touched[i] = 1;
          const f = i * 3;
          s.idx.push(i); s.prev.push(fill[f], fill[f + 1], fill[f + 2]);
          fill[f] = s.rgb[0]; fill[f + 1] = s.rgb[1]; fill[f + 2] = s.rgb[2];
          const j = i * 4, l = lum[i] / 255;
          d[j] = fill[f] * l; d[j + 1] = fill[f + 1] * l; d[j + 2] = fill[f + 2] * l;
        }
      }
      if (!dirty) dirty = [x0, y0, x1, y1];
      else { dirty[0] = Math.min(dirty[0], x0); dirty[1] = Math.min(dirty[1], y0); dirty[2] = Math.max(dirty[2], x1); dirty[3] = Math.max(dirty[3], y1); }
    }

    let raf = 0;
    function flush() {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!dirty) return;
        const [x0, y0, x1, y1] = dirty; dirty = null;
        ctx.putImageData(out, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
      });
    }

    function moveStroke(p) {
      if (!stroke) return;
      const a = stroke.last, dx = p.x - a.x, dy = p.y - a.y;
      const dist = Math.hypot(dx, dy), step = Math.max(1, size / 4);
      const n = Math.ceil(dist / step);
      for (let k = 1; k <= n; k++) stamp(a.x + dx * k / n, a.y + dy * k / n);
      stroke.last = p;
      flush();
    }

    function endStroke() {
      if (!stroke) return;
      if (stroke.idx.length) {
        undo.push({ idx: Int32Array.from(stroke.idx), prev: Uint8ClampedArray.from(stroke.prev) });
        if (undo.length > 30) undo.shift();
        undoBtn.disabled = false;
      }
      stroke = null;
    }

    // UI: tools on the left (a narrow icon rail on phones), the picture on the right.
    const { panel, area } = host;
    panel.innerHTML = ''; area.innerHTML = '';
    const railQuery = window.matchMedia('(max-width: 767px), (max-height: 500px)');
    const tip = document.createElement('p'); tip.className = 'studio-tip'; tip.setAttribute('role', 'status');
    const TIPS = {
      fill: 'Pick a color, then tap any space in the picture to fill it.',
      brush: 'Pick a color and paint with your finger or mouse.',
      eraser: 'Rub over any color to wipe it away.',
    };

    // Icon and words on bigger screens; icon only on the phone rail (the name stays as aria-label and tooltip).
    function sbtn(icon, label, cls, fn, words = true) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sbtn ' + cls;
      b.setAttribute('aria-label', label); b.title = label;
      if (icon) { const i = document.createElement('span'); i.className = 'ico'; i.setAttribute('aria-hidden', 'true'); i.textContent = icon; b.appendChild(i); }
      if (words) { const l = document.createElement('span'); l.className = 'lbl'; l.textContent = label; b.appendChild(l); }
      if (fn) b.addEventListener('click', fn);
      return b;
    }

    // Pop-ups beside the phone rail. On bigger screens their contents simply sit in the panel.
    const pops = [];
    function closePops(focusBack) {
      let any = false;
      pops.forEach(({ pop, trigger }) => {
        if (!pop.classList.contains('open')) return;
        any = true; pop.classList.remove('open'); trigger.setAttribute('aria-expanded', 'false');
        if (focusBack) trigger.focus();
      });
      return any;
    }
    function makePop(pop, trigger) {
      trigger.setAttribute('aria-haspopup', 'true'); trigger.setAttribute('aria-expanded', 'false');
      trigger.addEventListener('click', () => {
        const open = !pop.classList.contains('open');
        closePops();
        if (!open) return;
        pop.classList.add('open'); trigger.setAttribute('aria-expanded', 'true');
        if (railQuery.matches) {
          const t = trigger.getBoundingClientRect();
          pop.style.top = Math.max(52, Math.min(t.top, window.innerHeight - pop.offsetHeight - 8)) + 'px';
        }
      });
      pops.push({ pop, trigger });
    }
    host.closePops = () => closePops(true);
    // A tap outside an open pop-up closes it (and does not paint).
    host.el.addEventListener('pointerdown', (e) => {
      if (!pops.some((p) => p.pop.classList.contains('open'))) return;
      if (e.target.closest('.s-pop, [aria-haspopup]')) return;
      closePops();
      if (e.target === canvas) { e.stopPropagation(); e.preventDefault(); }
    }, true);

    const colorBtn = sbtn('', 'Color', 'csw', null, false);
    const pal = document.createElement('div'); pal.className = 's-pal s-pop'; pal.setAttribute('role', 'group'); pal.setAttribute('aria-label', 'Colors');
    function showColor(name, hex) {
      colorBtn.style.background = hex;
      colorBtn.setAttribute('aria-label', 'Color: ' + name + '. Choose a color'); colorBtn.title = 'Color: ' + name;
    }
    showColor(PALETTE[0][0], PALETTE[0][1]);
    PALETTE.forEach(([name, hex], i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sw'; b.style.background = hex; b.title = name;
      b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
      b.addEventListener('click', () => {
        color = hex;
        pal.querySelectorAll('.sw').forEach((s) => s.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', 'true');
        showColor(name, hex);
        closePops(true);
        if (mode === 'eraser') setMode('brush');
      });
      pal.appendChild(b);
    });
    makePop(pal, colorBtn);

    const modes = document.createElement('div'); modes.className = 's-tgrp'; modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'Tool');
    const modeBtns = {};
    [['fill', '🪣', 'Fill'], ['brush', '🖌️', 'Brush'], ['eraser', '🩹', 'Eraser']].forEach(([m, icon, label]) => {
      const b = sbtn(icon, label, 'tool', () => { closePops(); setMode(m); });
      modes.appendChild(b); modeBtns[m] = b;
    });

    const opts = document.createElement('div'); opts.className = 's-opts s-pop';
    const sizes = document.createElement('div'); sizes.className = 's-sizes'; sizes.setAttribute('role', 'group'); sizes.setAttribute('aria-label', 'Brush size');
    const sizeBtn = sbtn('', 'Brush size', 'szbtn', null, false);
    const sizeDot = document.createElement('span'); sizeDot.className = 'dot'; sizeDot.setAttribute('aria-hidden', 'true');
    sizeBtn.appendChild(sizeDot);
    const showSize = () => { sizeDot.style.width = sizeDot.style.height = Math.round(6 + size / 3) + 'px'; };
    showSize();
    const sizeBtns = [];
    SIZES.forEach(([name, px]) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sbtn size';
      b.setAttribute('aria-label', name + ' brush'); b.title = name;
      const dot = document.createElement('span'); dot.className = 'dot';
      dot.style.width = dot.style.height = Math.round(6 + px / 3) + 'px';
      b.appendChild(dot);
      b.addEventListener('click', () => { size = px; sizeBtns.forEach(([bb, p]) => bb.setAttribute('aria-pressed', String(p === px))); showSize(); sizeRing(); });
      sizes.appendChild(b); sizeBtns.push([b, px]);
    });
    sizeBtns.forEach(([bb, p]) => bb.setAttribute('aria-pressed', String(p === size)));
    const lab = document.createElement('label'); lab.className = 's-inside';
    const chk = document.createElement('input'); chk.type = 'checkbox'; chk.checked = true; chk.setAttribute('role', 'switch');
    chk.addEventListener('change', () => { inside = chk.checked; });
    lab.append(chk, document.createTextNode(' Stay inside the lines'));
    opts.append(sizes, lab);
    makePop(opts, sizeBtn);

    function setMode(m) {
      mode = m;
      Object.entries(modeBtns).forEach(([k, b]) => b.setAttribute('aria-pressed', String(k === m)));
      opts.hidden = sizeBtn.hidden = m === 'fill';
      tip.textContent = TIPS[m];
      canvas.style.touchAction = m === 'fill' ? 'manipulation' : 'none';
      canvas.style.cursor = m === 'fill' ? 'crosshair' : 'none';
      ring.hidden = m === 'fill';
      ring.classList.toggle('eraser', m === 'eraser');
      ring.classList.remove('show');
      sizeRing();
    }

    const undoBtn = sbtn('↩️', 'Undo', 'undo', () => {
      const step = undo.pop(); if (!step) return;
      for (let k = 0; k < step.idx.length; k++) {
        const f = step.idx[k] * 3; fill[f] = step.prev[k * 3]; fill[f + 1] = step.prev[k * 3 + 1]; fill[f + 2] = step.prev[k * 3 + 2];
      }
      changed = true;
      render(step.idx); undoBtn.disabled = undo.length === 0;
    });
    undoBtn.disabled = true;
    const moreBtn = sbtn('⋯', 'More', 'morebtn', null, false);
    const more = document.createElement('div'); more.className = 's-more s-pop';
    more.appendChild(sbtn('🔄', 'Start again', 'again', () => { closePops(); fill.fill(255); undo.length = 0; undoBtn.disabled = true; render(); }));
    more.appendChild(sbtn('💾', 'Save picture', 'save', () => {
      closePops();
      canvas.toBlob((blob) => {
        if (!blob) return;
        saveBlob(blob, version.file + '-my-coloring.png');
        changed = false;
      }, 'image/png');
    }));
    makePop(more, moreBtn);

    // The colored example: a small floating card in the corner of the picture area.
    let exampleCard = null;
    if (version.sample) {
      const card = exampleCard = document.createElement('figure'); card.className = 'ex-card'; card.hidden = true;
      const zoom = document.createElement('button'); zoom.type = 'button'; zoom.className = 'ex-zoom';
      zoom.setAttribute('aria-label', 'Make the example bigger or smaller'); zoom.setAttribute('aria-pressed', 'false');
      const im = new Image(); im.alt = 'Colored example of ' + page.name; im.src = version.sample;
      zoom.appendChild(im);
      const x = document.createElement('button'); x.type = 'button'; x.className = 'ex-x'; x.setAttribute('aria-label', 'Close the example');
      card.append(zoom, x);
      const exBtn = sbtn('🖼️', 'Show example', 'ex', null);
      exBtn.setAttribute('aria-pressed', 'false');
      const showExample = (on) => { card.hidden = !on; exBtn.setAttribute('aria-pressed', String(on)); if (!on) { card.classList.remove('big'); zoom.setAttribute('aria-pressed', 'false'); } };
      exBtn.addEventListener('click', () => { closePops(); showExample(card.hidden); });
      x.addEventListener('click', () => showExample(false));
      zoom.addEventListener('click', () => zoom.setAttribute('aria-pressed', String(card.classList.toggle('big'))));
      // No picture, no button.
      im.addEventListener('error', () => { exBtn.remove(); card.remove(); });
      more.appendChild(exBtn);
    }
    const wrap = document.createElement('div'); wrap.className = 'canvas-wrap'; wrap.appendChild(canvas);

    /* ----- circle cursor for brush and eraser ----- */
    const ring = document.createElement('div'); ring.className = 'brush-ring'; ring.setAttribute('aria-hidden', 'true');
    wrap.appendChild(ring);
    let ringRaf = 0, ringAt = null, flashTimer = 0;
    function sizeRing() {
      const d = size * (canvas.getBoundingClientRect().width / W);
      ring.style.width = ring.style.height = d + 'px';
    }
    function moveRing(e) {
      ringAt = { x: e.clientX, y: e.clientY };
      if (ringRaf) return;
      ringRaf = requestAnimationFrame(() => {
        ringRaf = 0;
        const r = wrap.getBoundingClientRect();
        ring.style.left = (ringAt.x - r.left) + 'px';
        ring.style.top = (ringAt.y - r.top) + 'px';
      });
    }
    function showRing(e) {
      ring.classList.toggle('touch', e.pointerType === 'touch');
      moveRing(e);
      ring.classList.add('show');
    }
    function hideRing() { ring.classList.remove('show'); }
    function flashRing() {
      clearTimeout(flashTimer);
      ring.classList.add('flash');
      flashTimer = setTimeout(() => ring.classList.remove('flash'), 300);
    }
    if (window.ResizeObserver) new ResizeObserver(sizeRing).observe(canvas);
    // Mouse and pen show the ring on hover; touch only while painting.
    const hover = (e) => { if (mode !== 'fill' && e.pointerType !== 'touch') showRing(e); };
    canvas.addEventListener('pointerenter', hover);
    canvas.addEventListener('pointermove', hover);
    canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hideRing(); });

    let activeId = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (mode === 'fill') { e.preventDefault(); paintAt(e.clientX, e.clientY); return; }
      if (activeId !== null) { endStroke(); activeId = null; hideRing(); return; } // a second finger stops painting
      e.preventDefault();
      activeId = e.pointerId;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      startStroke(toCanvas(e));
      showRing(e);
      if (stroke && inside) flashRing();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activeId || !stroke) return;
      if (e.pointerType === 'touch') moveRing(e);
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (evs.length ? evs : [e])) moveStroke(toCanvas(ev));
    });
    const stop = (e) => { if (e.pointerId === activeId) { endStroke(); activeId = null; if (e.pointerType === 'touch') hideRing(); } };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('lostpointercapture', stop);

    setMode('fill');
    panel.append(modes, colorBtn, sizeBtn, opts, pal, undoBtn, moreBtn, more, tip);
    area.appendChild(wrap);
    if (exampleCard) area.appendChild(exampleCard);

    // Show the whole picture: size the canvas element (not its pixels) to fit the area.
    function fit() {
      const cs = getComputedStyle(area);
      const w = area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = area.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      if (w < 1 || h < 1) return;
      const k = Math.min(w / W, h / H);
      canvas.style.width = Math.floor(W * k) + 'px';
      canvas.style.height = Math.floor(H * k) + 'px';
    }
    fit();
    if (window.ResizeObserver) { const ro = new ResizeObserver(fit); ro.observe(area); host.cleanups.push(() => ro.disconnect()); }
    window.addEventListener('resize', fit);
    window.addEventListener('orientationchange', fit);
    host.cleanups.push(() => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('orientationchange', fit);
      cancelAnimationFrame(raf); cancelAnimationFrame(ringRaf); clearTimeout(flashTimer);
    });
  }

  /* ---------- age versions ---------- */
  const sampleBox = document.getElementById('sample');
  const sampleImg = sampleBox && sampleBox.querySelector('img');
  if (sampleImg) {
    // Hide the example rather than show a broken picture.
    sampleImg.addEventListener('error', () => { sampleBox.hidden = true; });
    if (sampleImg.getAttribute('src') && sampleImg.complete && !sampleImg.naturalWidth) sampleBox.hidden = true;
  }

  function showVersion(v) {
    current = v;
    const art = document.querySelector('#art-box img');
    art.src = v.img; art.alt = v.alt;
    document.getElementById('print').href = v.print;
    document.getElementById('pin').href = v.pin;
    const age = document.getElementById('age');
    if (age) age.textContent = v.age;
    if (sampleBox) {
      sampleBox.hidden = !v.sample;
      sampleImg.alt = 'Colored example: ' + v.alt;
      if (v.sample) sampleImg.src = v.sample; else sampleImg.removeAttribute('src');
    }
    verButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ver === v.key)));
    say('');
    const url = new URL(location.href);
    url.searchParams.set('age', v.key);
    history.replaceState(null, '', url);
  }

  const verButtons = [...document.querySelectorAll('.ver-switch button')];
  verButtons.forEach((b) => b.addEventListener('click', () => {
    const v = page.versions.find((x) => x.key === b.dataset.ver);
    if (!v || v === current) return;
    showVersion(v);
  }));
})();