/* Rangoo — page scripts: PDF maker, PNG download and on-screen coloring. */
(function () {
  'use strict';
  const dataEl = document.getElementById('page-data');
  if (!dataEl) return;
  const page = JSON.parse(dataEl.textContent);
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

  /* ---------- the printable PDF, laid out like the Studio's (public/pdf.js there) ---------- */
  // A4: fact sheet + coloring page. The sheet is 794x1123 px, which is A4 at 96 dpi.
  const PAGE_W = 794, PAGE_H = 1123;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function footText() {
    if (page.num) return 'Page #' + page.num + ' · ' + page.site + '/' + page.num;
    const subject = page.subject.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    return [subject, page.category, page.site].filter(Boolean).join(' · ');
  }

  function factHTML() {
    const f = page.facts, name = page.name;
    const rows = [['Home', 'home'], ['Food', 'food'], ['Size', 'size'], ['Skill', 'skill'], ['Wow!', 'wow']].filter(([, k]) => f[k])
      .map(([l, k]) => '<div class="fr"><span class="lb">' + l + '</span><span>' + esc(f[k]) + '</span></div>').join('');
    const cols = page.colours.map((c) => '<div><span class="cd"></span>' + esc(c.name) + '<small>' + esc(c.parts) + '</small></div>').join('');
    const finds = page.finds.map((x) => '<span><i></i><b>' + esc(x) + '</b></span>').join('');
    const FOODW = /\b(berry|berries|nut|nuts|acorn|acorns|grass|grasses|leaf|leaves|seed|seeds|fruit|fruits|mushroom|mushrooms|apple|apples|root|roots|bark|twig|twigs|insect|insects|fish|worm|worms|clover|corn)\b/i;
    const act = page.activity;
    let actTitle = (!act || (/\b(food|foods|eat|eats|eating|diet|meal|meals)\b/i.test(act) && page.finds.some((x) => !FOODW.test(x))))
      ? 'Find them! Tick each one you spot in the picture.' : act;
    // a list read from the drawing needs a heading that asks to find things
    if (page.listFromDrawing && !/\b(find|spot)\b/i.test(act)) actTitle = 'Can you find these?';
    const know = String(f.know || '').replace(/^\s*did you know\s*[?:,.\-–—]*\s*/i, '');
    const knowT = know.charAt(0).toUpperCase() + know.slice(1);
    return '<div class="pg fs"><div class="chapter">' + esc(page.category) + '</div><div class="h1 ' + (name.length > 12 ? 'long' : '') + '">' + esc(name) + '</div>'
      + '<p class="intro">' + esc(page.intro) + '</p><div class="rows">' + rows + '</div>'
      + (knowT ? '<div class="bx"><h4>Did you know?</h4><p>' + esc(knowT) + '</p></div>' : '')
      + (cols ? '<div class="bx"><h4>Color guide</h4><p class="hint">Color each circle, then use these colors on the next page.</p><div class="swg">' + cols + '</div></div>' : '')
      + '<div class="bx"><h4>' + esc(actTitle) + '</h4>' + (finds ? '<div class="fl">' + finds + '</div>' : '') + '</div></div>';
  }

  // Measures every label with the font: 3 columns only if all fit, else 2; smaller type only as a last resort.
  function layoutFinds(pg) {
    const box = pg.querySelector('.fl');
    if (!box) return;
    const labels = [...box.querySelectorAll('b')].map((b) => b.textContent), inner = box.clientWidth, ctx = document.createElement('canvas').getContext('2d');
    const fits = (cols, px) => {
      ctx.font = '600 ' + px + 'px Poppins, sans-serif';
      const room = (inner - 14 * (cols - 1)) / cols - 30 - 10 - 6;
      return labels.every((t) => ctx.measureText(t).width <= room);
    };
    const MIN = 13.4; /* 10pt */
    let cols = 3, px = 19;
    if (!fits(3, px)) { cols = 2; while (px > MIN && !fits(2, px)) px = Math.max(MIN, px - 0.5); }
    box.style.gridTemplateColumns = 'repeat(' + cols + ',minmax(0,1fr))';
    box.style.fontSize = px + 'px';
  }

  // Shrinks the fact page step by step until it fits above the footer.
  function fitFact(pg) {
    layoutFinds(pg);
    const limit = PAGE_H - 46;
    const over = () => { const last = pg.lastElementChild; return !!last && last.offsetTop + last.offsetHeight > limit; };
    const setF = (r, i) => { pg.style.setProperty('--rf', r + 'px'); pg.style.setProperty('--if', i + 'px'); pg.style.setProperty('--bf', (r - 0.5) + 'px'); };
    setF(19, 21);
    for (let k = 0; k <= 4 && over(); k++) setF(19 - k, 21 - k);
    for (let r = 14; r >= 10 && over(); r--) setF(r, Math.max(r + 2, 12));
  }

  // The fonts must be there before labels are measured.
  async function sheetFonts() {
    try {
      await Promise.all(['600 19px Poppins', '400 19px Poppins', '700 19px Poppins', '400 58px "Archivo Black"'].map((f) => document.fonts.load(f)));
      await document.fonts.ready;
    } catch (e) { /* fine */ }
  }

  // A square QR code of the page's short address, drawn as vectors.
  function drawQr(doc, x, y, side) {
    const qr = window.qrcode(0, 'M');
    qr.addData('https://' + page.site + '/' + page.num);
    qr.make();
    const n = qr.getModuleCount(), m = side / n;
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!qr.isDark(r, c)) continue;
        let run = 1; // neighbours as one bar, so no hairlines show between them
        while (c + run < n && qr.isDark(r, c + run)) run++;
        doc.rect(x + c * m, y + r * m, run * m, m + 0.05, 'F');
        c += run - 1;
      }
    }
  }

  async function buildPdf() {
    await Promise.all(['/vendor/jspdf.umd.min.js', '/vendor/html2canvas.min.js', '/vendor/qrcode.min.js'].map(loadScript));
    await loadScript('/vendor/svg2pdf.umd.min.js'); // needs jsPDF
    const { svg } = parseSvg(await getSvgText(page.svg));
    const sheets = document.createElement('div');
    sheets.style.cssText = 'position:fixed;left:-10000px;top:0';
    sheets.innerHTML = factHTML();
    document.body.appendChild(sheets);
    try {
      await sheetFonts();
      const fact = sheets.querySelector('.pg');
      fitFact(fact);
      const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4', compress: true });
      doc.setProperties({ title: page.name + ' coloring page and facts', creator: 'Rangoo', subject: 'Coloring page' });
      const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
      const footer = () => { doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(0); doc.text(footText(), W / 2, H - 20, { align: 'center' }); };
      // page 1: fact sheet, rendered sharp (about 300 dpi)
      const cv = await window.html2canvas(fact, { scale: 3.125, backgroundColor: '#fff', width: PAGE_W, height: PAGE_H });
      doc.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, W, H);
      footer();
      // page 2: coloring page, kept as true vectors
      doc.addPage('a4');
      const QR = 18 * 72 / 25.4, qrX = W - 24 - QR, qrY = H - 14 - QR; // 18 mm, bottom right
      const top = 22, boxW = W - 48;
      const boxH = page.num ? qrY - 8 - top : H - top - 42; // the art stops above the code
      const vb = svg.getAttribute('viewBox').split(/[\s,]+/).map(Number);
      const r = Math.min(boxW / vb[2], boxH / vb[3]), w = vb[2] * r, h = vb[3] * r;
      // svg2pdf reads computed styles, so the SVG must be in the document.
      const node = document.importNode(svg, true);
      node.setAttribute('width', vb[2]); node.setAttribute('height', vb[3]);
      sheets.appendChild(node);
      await doc.svg(node, { x: (W - w) / 2, y: top + (boxH - h) / 2, width: w, height: h });
      footer();
      if (page.num) drawQr(doc, qrX, qrY, QR);
      return doc;
    } finally {
      sheets.remove();
    }
  }

  // Characters a file name cannot hold are dropped.
  const fileName = (end) => page.name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() + end;

  const dl = document.getElementById('dl');
  if (dl) dl.addEventListener('click', async () => {
    dl.disabled = true;
    say('Preparing your PDF…');
    try {
      const doc = await buildPdf();
      doc.save(fileName(' - Rangoo coloring page.pdf'));
      say('Your PDF is downloading. Page 1 is the fact sheet, page 2 is the coloring page.');
    } catch (e) {
      console.error(e);
      say('Sorry, the PDF could not be made on this device. Please try again, or try another browser.');
    } finally {
      dl.disabled = false;
    }
  });

  /* ---------- PNG download (A4 at 300 dpi) ---------- */
  async function buildPng() {
    const { svg, vb, ratio } = parseSvg(await getSvgText(page.svg));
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
      saveBlob(await buildPng(), fileName(' - Rangoo coloring page.png'));
      say('Your picture is downloading.');
    } catch (e) {
      console.error(e);
      say('Sorry, the picture could not be made on this device. Please try again, or use Download PDF.');
    } finally {
      png.disabled = false;
    }
  });

  /* ---------- on-screen coloring ---------- */
  // Base colors, each with five shades from light to dark. The middle one is picked first.
  const BASES = [
    ['Red', ['#ffcdd2', '#ef9a9a', '#e53935', '#c62828', '#8e1b1b']],
    ['Orange', ['#ffe0b2', '#ffb74d', '#fb8c00', '#ef6c00', '#bf4b00']],
    ['Yellow', ['#fff3c4', '#fff176', '#fdd835', '#fbc02d', '#e0a100']],
    ['Lime', ['#f0f4c3', '#dce775', '#c0ca33', '#9e9d24', '#6d6b10']],
    ['Green', ['#c8e6c9', '#81c784', '#43a047', '#2e7d32', '#1b5e20']],
    ['Teal', ['#b2dfdb', '#4db6ac', '#00897b', '#00695c', '#004d40']],
    ['Sky blue', ['#e1f5fe', '#b3e5fc', '#4fc3f7', '#29b6f6', '#0288d1']],
    ['Blue', ['#bbdefb', '#64b5f6', '#1e88e5', '#1565c0', '#0d3c78']],
    ['Purple', ['#e1bee7', '#ba68c8', '#8e24aa', '#6a1b9a', '#4a126b']],
    ['Pink', ['#fce4ec', '#f8bbd0', '#f48fb1', '#ec407a', '#c2185b']],
    ['Brown', ['#e8d0b0', '#c8a27a', '#8d5a3b', '#6d4c41', '#4e342e']],
    ['Grey', ['#ffffff', '#cfd8dc', '#9e9e9e', '#546e7a', '#263238']],
  ];
  const GREY_NAMES = ['White', 'Light grey', 'Grey', 'Dark grey', 'Black'];
  const shadeName = (base, i) => (base === 'Grey' ? GREY_NAMES[i]
    : ['Very light ', 'Light ', '', 'Dark ', 'Very dark '][i] + (i === 2 ? base : base.toLowerCase()));
  // Ages 2–4: ten big colors and nothing else.
  const SIMPLE = [
    ['Red', '#e53935'], ['Orange', '#fb8c00'], ['Yellow', '#fdd835'], ['Green', '#43a047'], ['Blue', '#1e88e5'],
    ['Purple', '#8e24aa'], ['Pink', '#f48fb1'], ['Brown', '#8d5a3b'], ['Black', '#263238'], ['White', '#ffffff'],
  ];

  /* The Color guide names colors in words ("Golden-brown", "Black or cream"); these turn them into paint. */
  const NAMED = {
    'bright red': '#e53935', 'dark brown': '#4e342e', 'warm brown': '#9c5a2e', 'golden-brown': '#b7791f',
    'grey-brown': '#8d7b6f', 'brown-grey': '#8d7b6f', 'cream': '#fff3d6', 'soft cream': '#fff3d6',
    'creamy white': '#fff8e7', 'cream-white': '#fff8e7', 'pearly white': '#f7f4ee', 'golden sandy yellow': '#e6bd5c',
    'golden-yellow': '#f5c018', 'soft orange': '#ffb74d', 'shiny metallic gold': '#d4af37', 'golden tan': '#c99a55',
    'light tan': '#e3c9a0', 'deep green': '#1b5e20', 'slate grey': '#607080', 'jet black': '#111111',
    'dark-black': '#111111', 'shiny black': '#1c1c1c', 'pinkish': '#f8a5bd',
  };
  const EXTRA_HUES = { black: '#263238', white: '#ffffff', tan: '#d2b48c', gold: '#e6b422', golden: '#e6b422', cream: '#fff3d6', silver: '#c7ccd1', beige: '#e8dcc0', turquoise: '#26c6da', violet: '#7e57c2' };
  function hexFor(name) {
    const key = name.toLowerCase().replace(/gray/g, 'grey').trim();
    if (NAMED[key]) return NAMED[key];
    const words = (key.match(/[a-z]+/g) || []).map((w) => w.replace(/ish$/, ''));
    const shade = words.some((w) => /^(light|pale|soft|pastel|creamy|pearly)$/.test(w)) ? 1
      : words.some((w) => /^(dark|deep)$/.test(w)) ? 3 : 2;
    if (/\bsky[ -]blue\b/.test(key)) return BASES.find((b) => b[0] === 'Sky blue')[1][shade];
    for (let i = words.length - 1; i >= 0; i--) { // the last color word wins: "sandy brown" is brown
      const base = BASES.find((b) => b[0].toLowerCase() === words[i]);
      if (base) return base[1][shade];
      if (Object.hasOwn(EXTRA_HUES, words[i])) return EXTRA_HUES[words[i]];
    }
    return ''; // no color word in it, so no swatch
  }
  // "Black and white" is two swatches.
  function pictureColors(guide) {
    const out = [];
    (guide || []).forEach((g) => {
      g.name.split(/\s+(?:and|or)\s+/i).forEach((part) => {
        const hex = hexFor(part);
        if (!hex || out.some((c) => c.hex === hex)) return;
        out.push({ hex, name: part.charAt(0).toUpperCase() + part.slice(1) + (g.parts ? ': ' + g.parts : '') });
      });
    });
    return out;
  }

  /* The last six colors painted with, kept on this device. Storage can be blocked or full. */
  const RECENT_KEY = 'rangoo.recent';
  let recent = [];
  function loadRecent() {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY));
      if (Array.isArray(saved)) recent = saved.filter((c) => c && /^#[0-9a-f]{6}$/i.test(c.hex) && typeof c.name === 'string').slice(0, 6);
    } catch (_) { /* keep what this visit has */ }
  }
  function saveRecent() {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch (_) { /* remembered until the page closes */ }
  }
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
    startPainter(() => studio === me, me).catch((e) => {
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

  async function startPainter(stillWanted, host) {
    const text = await getSvgText(page.svg);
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
    let color = '#e53935', colorName = 'Red';
    let noteUsed = () => {}; // fills the "Recently used" row, where there is one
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
      noteUsed(color, colorName);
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
        rgb: mode === 'eraser' ? [255, 255, 255] : hexToRgb(color),
        used: mode === 'eraser' ? null : [color, colorName] };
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
        if (stroke.used) noteUsed(...stroke.used);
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

    // The palette: always on screen, never over the picture. It depends on the page's age.
    const simple = page.age === '2-4';
    const canMix = ['6-8', '8-12', 'adults'].includes(page.age); // own-color picker for ages 6+
    const pal = document.createElement('div'); pal.className = 's-pal' + (simple ? ' simple' : '');
    pal.setAttribute('role', 'group'); pal.setAttribute('aria-label', 'Colors');
    let custom = null, customInput = null;

    function markColor() {
      pal.querySelectorAll('.sw[data-hex]').forEach((s) => s.setAttribute('aria-pressed', String(s.dataset.hex === color)));
    }
    function pick(name, hex) {
      color = hex; colorName = name;
      if (custom) custom.classList.remove('on');
      markColor();
      closePops();
      if (mode === 'eraser') setMode('brush');
    }
    function swatch(name, hex) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sw'; b.style.background = hex; b.title = name; b.dataset.hex = hex;
      b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', String(hex === color));
      b.addEventListener('click', () => pick(name, hex));
      return b;
    }
    function row(cls, label) {
      const r = document.createElement('div'); r.className = 's-row ' + cls;
      r.setAttribute('role', 'group'); r.setAttribute('aria-label', label);
      return r;
    }
    function section(title, r) {
      const s = document.createElement('div'); s.className = 's-sec';
      const h = document.createElement('h3'); h.textContent = title;
      s.append(h, r);
      return s;
    }

    if (simple) {
      const all = row('s-simple', 'Colors');
      SIMPLE.forEach(([name, hex]) => all.appendChild(swatch(name, hex)));
      pal.appendChild(all);
    } else {
      const mine = document.createElement('div'); mine.className = 's-mine';
      const forPicture = pictureColors(page.colours);
      if (forPicture.length) {
        const r = row('s-picture', 'Colours for this picture');
        forPicture.forEach((c) => r.appendChild(swatch(c.name, c.hex)));
        mine.appendChild(section('Colours for this picture', r));
      }
      const recentRow = row('s-recent', 'Recently used');
      const recentSec = section('Recently used', recentRow);
      const showRecent = () => {
        recentRow.replaceChildren(...recent.map((c) => swatch(c.name, c.hex)));
        recentSec.hidden = !recent.length;
        mine.hidden = !recent.length && !forPicture.length;
      };
      noteUsed = (hex, name) => {
        if (recent[0] && recent[0].hex === hex) return;
        recent = [{ hex, name }, ...recent.filter((c) => c.hex !== hex)].slice(0, 6);
        saveRecent();
        showRecent();
      };
      loadRecent(); showRecent();
      mine.appendChild(recentSec);

      const bases = row('s-base', 'Base colors');
      const shades = row('s-shades', 'Shades');
      const openBase = (i) => {
        const [name, hexes] = BASES[i];
        shades.setAttribute('aria-label', 'Shades of ' + name.toLowerCase());
        shades.replaceChildren(...hexes.map((hex, k) => swatch(shadeName(name, k), hex)));
        [...bases.querySelectorAll('.base')].forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
      };
      BASES.forEach(([name, hexes], i) => {
        const b = document.createElement('button');
        const label = name === 'Grey' ? 'Grey, black and white' : name;
        b.type = 'button'; b.className = 'sw base'; b.title = label;
        b.setAttribute('aria-label', label + ' shades');
        b.style.background = name === 'Grey' ? 'linear-gradient(135deg, #fff 33%, #9e9e9e 33% 66%, #263238 66%)' : hexes[2];
        b.addEventListener('click', () => { openBase(i); pick(shadeName(name, 2), hexes[2]); });
        bases.appendChild(b);
      });
      if (canMix) {
        custom = document.createElement('label'); custom.className = 'sw custom'; custom.title = 'Pick your own color';
        customInput = document.createElement('input'); customInput.type = 'color'; customInput.value = color;
        customInput.setAttribute('aria-label', 'Pick your own color');
        const mix = () => { pick('My color', customInput.value.toLowerCase()); custom.classList.add('on'); };
        customInput.addEventListener('input', mix);
        customInput.addEventListener('change', mix);
        custom.appendChild(customInput);
        bases.appendChild(custom);
      }
      openBase(0);
      const picks = document.createElement('div'); picks.className = 's-picks'; // the shades stay beside or below these
      picks.append(mine, bases);
      pal.append(picks, shades);
    }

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
        saveBlob(blob, fileName(' - my Rangoo coloring.png'));
        changed = false;
      }, 'image/png');
    }));
    makePop(more, moreBtn);

    // The colored example: a small floating card in the corner of the picture area.
    let exampleCard = null;
    if (page.sample) {
      const card = exampleCard = document.createElement('figure'); card.className = 'ex-card'; card.hidden = true;
      const zoom = document.createElement('button'); zoom.type = 'button'; zoom.className = 'ex-zoom';
      zoom.setAttribute('aria-label', 'Make the example bigger or smaller'); zoom.setAttribute('aria-pressed', 'false');
      const im = new Image(); im.alt = 'Colored example of ' + page.name; im.src = page.sample;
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
    panel.append(modes, sizeBtn, opts, undoBtn, moreBtn, more, tip);
    // Big screens: inside the side panel, under the tools. Phones: its own strip beside or below the picture.
    const bigQuery = window.matchMedia('(min-width: 768px) and (min-height: 501px)');
    const placePalette = () => { if (bigQuery.matches) panel.insertBefore(pal, undoBtn); else host.el.appendChild(pal); };
    placePalette();
    bigQuery.addEventListener('change', placePalette);
    host.cleanups.push(() => bigQuery.removeEventListener('change', placePalette));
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

  /* ---------- "See it coloured" swaps the outline for the sample ---------- */
  const see = document.getElementById('see');
  const art = document.getElementById('art-img');
  if (see && art) {
    const outline = { src: art.getAttribute('src'), alt: art.alt };
    const show = (on) => {
      see.setAttribute('aria-pressed', String(on));
      see.textContent = on ? 'See the outline' : 'See it coloured';
      art.src = on ? see.dataset.sample : outline.src;
      art.alt = on ? see.dataset.alt : outline.alt;
    };
    see.addEventListener('click', () => show(see.getAttribute('aria-pressed') !== 'true'));
    // Hide the button rather than show a broken picture.
    art.addEventListener('error', () => {
      if (see.getAttribute('aria-pressed') !== 'true') return;
      show(false);
      see.hidden = true;
    });
  }
})();