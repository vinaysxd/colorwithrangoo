/* Rangoo — page scripts: PDF maker, PNG download and on-screen coloring. */
(function () {
  'use strict';
  const dataEl = document.getElementById('page-data');
  const packEl = document.getElementById('pack-data'); // a collection page: "Download all as one PDF"
  if (!dataEl && !packEl) return;
  let page = dataEl ? JSON.parse(dataEl.textContent) : null; // the page being drawn (the collection button steps through many)
  const statusEl = document.getElementById('status');
  const say = (msg) => { if (statusEl) statusEl.textContent = msg || ''; };
  const count = (type) => { if (window.rangooEvent && page) window.rangooEvent(type, page.id); }; // anonymous count (events.js)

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
    if (page.picture_number) return 'Rangoo #' + page.picture_number + ' · ' + page.site + '/' + page.picture_number;
    const subject = page.subject.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    return [subject, page.category, page.site].filter(Boolean).join(' · ');
  }

  // The square "Rangoo #42" box, top right of every sheet: 2 cm, set in from the corner. Points on the PDF.
  const BOX = { side: 20 * 72 / 25.4, right: 24, top: 18 };
  function drawNumberBox(doc) {
    const n = page.picture_number;
    if (!n) return;
    const s = BOX.side, x = doc.internal.pageSize.getWidth() - BOX.right - s, y = BOX.top, mid = x + s / 2, big = '#' + n;
    doc.setDrawColor(0); doc.setLineWidth(0.8); doc.setFillColor(255, 255, 255); doc.rect(x, y, s, s, 'FD');
    doc.setTextColor(0); doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text('Rangoo', mid, y + 16, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    let size = 24; doc.setFontSize(size);
    while (size > 10 && doc.getTextWidth(big) > s - 8) doc.setFontSize(--size);
    doc.text(big, mid, y + 42, { align: 'center' });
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
    return '<div class="pg fs' + (page.picture_number ? ' numbered' : '') + '"><div class="chapter">' + esc(page.category) + '</div><div class="h1 ' + (name.length > 12 ? 'long' : '') + '">' + esc(name) + '</div>'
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
    qr.addData('https://' + page.site + '/' + page.picture_number);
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

  // into: an open jsPDF to add this picture's two sheets to (the collection PDF), else a new one
  async function buildPdf(into) {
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
      const doc = into || new window.jspdf.jsPDF({ unit: 'pt', format: 'a4', compress: true });
      const first = into ? doc.getNumberOfPages() + 1 : 1; // this picture's first sheet
      if (into) doc.addPage('a4');
      else doc.setProperties({ title: page.name + ' coloring page and facts', creator: 'Rangoo', subject: 'Coloring page' });
      const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
      // the site address, then the email in smaller type, centered as one line
      const footer = () => {
        const main = footText(), ask = '  ·  Questions? ' + page.email;
        const style = (weight, size) => { doc.setFont('helvetica', weight); doc.setFontSize(size); };
        style('bold', 9); const a = doc.getTextWidth(main);
        style('normal', 7); const b = doc.getTextWidth(ask);
        const x = (W - a - b) / 2;
        doc.setTextColor(0);
        style('bold', 9); doc.text(main, x, H - 20);
        style('normal', 7); doc.text(ask, x + a, H - 20);
      };
      // page 1: fact sheet, rendered sharp (about 300 dpi)
      const cv = await window.html2canvas(fact, { scale: 3.125, backgroundColor: '#fff', width: PAGE_W, height: PAGE_H });
      doc.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, W, H);
      footer();
      // page 2: coloring page, kept as true vectors
      doc.addPage('a4');
      const QR = 18 * 72 / 25.4, qrX = W - 24 - QR, qrY = H - 14 - QR; // 18 mm, bottom right
      // a numbered sheet starts its picture under the number box
      const top = page.picture_number ? BOX.top + BOX.side + 6 : 22, boxW = W - 48;
      const boxH = page.picture_number ? qrY - 8 - top : H - top - 42; // the art stops above the code
      const vb = svg.getAttribute('viewBox').split(/[\s,]+/).map(Number);
      const r = Math.min(boxW / vb[2], boxH / vb[3]), w = vb[2] * r, h = vb[3] * r;
      // svg2pdf reads computed styles, so the SVG must be in the document.
      const node = document.importNode(svg, true);
      node.setAttribute('width', vb[2]); node.setAttribute('height', vb[3]);
      sheets.appendChild(node);
      await doc.svg(node, { x: (W - w) / 2, y: top + (boxH - h) / 2, width: w, height: h });
      footer();
      if (page.picture_number) drawQr(doc, qrX, qrY, QR);
      // the sheet count of this PDF, bottom left; not the picture's number
      const sheetsIn = doc.getNumberOfPages();
      for (let i = first; i <= sheetsIn; i++) {
        doc.setPage(i);
        drawNumberBox(doc);
        if (sheetsIn - first < 1) continue;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(0);
        doc.text((i - first + 1) + ' / ' + (sheetsIn - first + 1), 24, H - 20);
      }
      return doc;
    } finally {
      sheets.remove();
    }
  }

  // Characters a file name cannot hold are dropped.
  const fileName = (end) => page.name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() + end;

  // "For grown-ups" starts open beside the picture and closed under it.
  const grown = document.getElementById('grown');
  if (grown && window.matchMedia('(min-width: 821px)').matches) grown.open = true;
  // the bar under a phone's screen makes the same PDF
  const dlBar = document.getElementById('dl-bar');
  if (dlBar) dlBar.addEventListener('click', () => document.getElementById('dl').click());

  /* ---------- a collection: every page in one PDF (the first 30) ---------- */
  const dlAll = document.getElementById('dl-all');
  if (dlAll && packEl) {
    const pack = JSON.parse(packEl.textContent);
    dlAll.hidden = false;
    dlAll.addEventListener('click', async () => {
      dlAll.disabled = true;
      let doc = null, done = 0, skipped = 0;
      try {
        for (let i = 0; i < pack.pages.length; i++) {
          say('Making page ' + (i + 1) + ' of ' + pack.pages.length + '…');
          try {
            const res = await fetch('/page/' + pack.pages[i]);
            if (!res.ok) throw new Error('page ' + pack.pages[i] + ': ' + res.status);
            const el = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById('page-data');
            if (!el) throw new Error('no data for ' + pack.pages[i]);
            page = JSON.parse(el.textContent);
            // a picture that fails is left out; buildPdf only adds sheets once its art has loaded
            doc = await buildPdf(doc);
            done++;
          } catch (e) { console.error(e); skipped++; }
        }
        if (!doc) throw new Error('no pages');
        doc.setProperties({ title: pack.name + ' coloring pages', creator: 'Rangoo', subject: 'Coloring pages' });
        doc.save(pack.name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() + ' - Rangoo coloring pages.pdf');
        say('Your PDF is downloading: ' + done + ' picture' + (done === 1 ? '' : 's') + ', each with its fact sheet.' + (skipped ? ' ' + skipped + ' could not be added.' : ''));
      } catch (e) {
        console.error(e);
        say('Sorry, the PDF could not be made on this device. Please try again, or try another browser.');
      } finally {
        dlAll.disabled = false;
      }
    });
  }

  const dl = document.getElementById('dl');
  if (dl) dl.addEventListener('click', async () => {
    dl.disabled = true;
    say('Preparing your PDF…');
    try {
      const doc = await buildPdf();
      doc.save(fileName(' - Rangoo coloring page.pdf'));
      count('download_pdf');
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
      count('download_png');
      say('Your picture is downloading.');
    } catch (e) {
      console.error(e);
      say('Sorry, the picture could not be made on this device. Please try again, or use Download PDF.');
    } finally {
      png.disabled = false;
    }
  });

  /* ---------- on-screen coloring ---------- */
  // (the palette and every tool live in the shared painter)
  // Earlier versions remembered the colors used last. Nothing reads that now, so clear it.
  try { localStorage.removeItem('rangoo.recent'); } catch (_) { /* storage is blocked, so nothing was saved */ }

  // The coloring tool itself is the shared Rangoo painter (assets/rangoo-painter.js, loaded when it is
  // first opened). This file only adds what is the website's: the example, the branded picture, sharing.
  const paintBtn = document.getElementById('paint');
  let studio = null;            // the open painter, if any
  let studioLoading = false;

  async function openStudio() {
    if (studio || studioLoading) return;
    studioLoading = true;
    try { await loadScript('/assets/rangoo-painter.js?v=1'); }
    catch (e) { console.error(e); say('Sorry, the coloring tool could not be loaded. Please try again.'); return; }
    finally { studioLoading = false; }
    const me = studio = window.RangooPainter.open({
      title: page.name,
      label: 'Coloring studio',
      leaveMessage: 'Leave without saving your picture?',
      svg: getSvgText(page.svg),
      extras: siteExtras,
      onStart: () => count('color_online'),
      onClose: () => { if (studio === me) studio = null; if (paintBtn) paintBtn.focus({ preventScroll: true }); },
    });
  }
  if (paintBtn) paintBtn.addEventListener('click', openStudio);

  function siteExtras(api) {
    const { canvas, W, H, sbtn, closePops, more } = api;
    // The colored example: a small floating card in the corner of the picture area.
    let exampleCard = null;
    if (page.sample) {
      const card = exampleCard = document.createElement('figure'); card.className = 'ex-card'; card.hidden = true;
      const zoom = document.createElement('button'); zoom.type = 'button'; zoom.className = 'ex-zoom';
      zoom.setAttribute('aria-label', 'Make the example bigger or smaller'); zoom.setAttribute('aria-pressed', 'false');
      const im = new Image(); im.alt = 'Colored example of ' + page.name; im.width = 896; im.height = 1200; im.loading = 'lazy'; im.src = page.sample;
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
    /* ----- downloading and sharing: everything happens on this device, nothing is uploaded ----- */
    const number = page.picture_number;
    const credit = () => `Colored at ${page.site}` + (number ? ` \u00b7 Rangoo #${number}` : '');
    const exportName = () => ['rangoo', number, page.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''), 'colored'].filter(Boolean).join('-') + '.png';

    // The picture people keep: the painting, a very faint address in its bottom right corner, and a
    // white strip added underneath (so nothing covers the colouring) with the logo and the number.
    function brandedPicture() {
      const scale = Math.max(1, 1600 / Math.max(W, H));   // at least 1600 px on the long side
      const w = Math.round(W * scale), h = Math.round(H * scale), strip = Math.round(h * 0.075);
      const c = document.createElement('canvas'); c.width = w; c.height = h + strip;
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(canvas, 0, 0, w, h);

      // the faint mark: dark letters on a light corner, light letters on a dark one
      const small = Math.round(w * 0.018);
      x.font = `600 ${small}px Poppins, system-ui, sans-serif`;
      const wide = Math.ceil(x.measureText(page.site).width), left = w - small - wide, base = h - small;
      const under = x.getImageData(left, base - small, wide, small).data;
      let light = 0;
      for (let i = 0; i < under.length; i += 4) light += under[i] * 0.299 + under[i + 1] * 0.587 + under[i + 2] * 0.114;
      x.globalAlpha = 0.13; x.fillStyle = light / (under.length / 4) < 128 ? '#fff' : '#000';
      x.fillText(page.site, left, base);
      x.globalAlpha = 1;

      // the strip: logo on the left, address in the middle, number on the right
      const mid = h + strip / 2, pad = Math.round(w * 0.025), icon = Math.round(strip * 0.52);
      x.save();
      x.translate(pad, mid - icon / 2); x.scale(icon / 64, icon / 64);   // the site's icon (favicon.svg)
      x.fillStyle = '#2f5d3a'; x.fill(new Path2D('M14 0h36a14 14 0 0 1 14 14v36a14 14 0 0 1-14 14H14A14 14 0 0 1 0 50V14A14 14 0 0 1 14 0z'));
      x.fillStyle = '#f2a73b'; x.fill(new Path2D('M18 46 40 14l8 6-22 32-9 3z'));
      x.fillStyle = '#fff3d6'; x.fill(new Path2D('m17 55 1-9 8 6z'));
      x.restore();
      x.textBaseline = 'middle'; x.fillStyle = '#2f5d3a';
      x.font = `${Math.round(strip * 0.3)}px "Archivo Black", Poppins, sans-serif`;
      const nameAt = pad + icon + Math.round(strip * 0.14);
      x.fillText('Rangoo', nameAt, mid);
      const leftEnd = nameAt + x.measureText('Rangoo').width;
      let rightWide = 0;
      if (number) {
        x.font = `700 ${Math.round(strip * 0.26)}px Poppins, system-ui, sans-serif`; x.textAlign = 'right';
        x.fillText(`Rangoo #${number}`, w - pad, mid);
        rightWide = x.measureText(`Rangoo #${number}`).width + pad;
      }
      const line = `Colored at ${page.site}`, room = w - 2 * (Math.max(leftEnd, rightWide) + pad);
      let size = Math.round(strip * 0.24);
      do { x.font = `${size}px Poppins, system-ui, sans-serif`; } while (x.measureText(line).width > room && --size > 10);
      x.textAlign = 'center'; x.fillStyle = '#555';
      x.fillText(line, w / 2, mid);

      // made in one go (not with toBlob): phones only open the share sheet straight from the tap
      const data = atob(c.toDataURL('image/png').split(',')[1]);
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
      return new File([bytes], exportName(), { type: 'image/png' });
    }
    function download(file = brandedPicture()) { saveBlob(file, file.name); api.markSaved(); }
    async function share() {
      const file = brandedPicture();
      // The link goes inside the text: given separately, some apps send it and drop the picture.
      try { await navigator.share({ files: [file], title: page.name, text: `${credit()}\n${location.origin}/page/${page.id}` }); api.markSaved(); }
      catch (e) { if (e.name !== 'AbortError') { console.error(e); download(file); } } // closing the sheet does nothing
    }

    // The area itself. A computer downloads and gets links to the websites; a phone or tablet
    // shares the picture, or downloads it where sharing files is not possible.
    const computer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const sharesFiles = !computer && !!(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 'a.png', { type: 'image/png' })] }));
    const para = (cls, words) => { const e = document.createElement('p'); e.className = cls; e.textContent = words; return e; };
    const saveBox = document.createElement('div'); saveBox.className = 's-save'; saveBox.setAttribute('role', 'group'); saveBox.setAttribute('aria-label', 'Save or share');
    saveBox.append(sharesFiles
      ? sbtn('📤', 'Share', 'share main', () => { closePops(); share(); })
      : sbtn('💾', 'Download picture', 'save main', () => { closePops(); download(); }));
    if (computer) {
      // plain links to the websites themselves (web.whatsapp.com, not wa.me): no app is opened
      const q = encodeURIComponent, link = `${location.origin}/page/${page.id}`;
      const pin = document.getElementById('pin'); // the page's own Pinterest link, with its pin image
      const row = document.createElement('div'); row.className = 's-links';
      [['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${q(link)}`],
        ...(pin ? [['Pinterest', pin.href]] : []),
        ['X', `https://x.com/intent/tweet?text=${q(credit())}&url=${q(link)}`],
        ['WhatsApp', `https://web.whatsapp.com/send?text=${q(credit() + '\n' + link)}`],
      ].forEach(([name, href]) => {
        const a = document.createElement('a'); a.className = 'sbtn'; a.textContent = name; a.href = href;
        a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-label', `Share this page on ${name} (new tab)`);
        row.appendChild(a);
      });
      saveBox.append(para('s-save-sub', 'Share this page'), row, para('s-save-note', 'To post your picture on Instagram or Facebook, download it and upload it there.'));
    }
    more.appendChild(saveBox);
    return { area: exampleCard ? [exampleCard] : [] };
  }


  /* ---------- the colored example under the outline: hidden rather than shown broken ---------- */
  const ref = document.getElementById('ref');
  if (ref) {
    const img = ref.querySelector('img');
    if (img.complete && !img.naturalWidth) ref.hidden = true;
    else img.addEventListener('error', () => { ref.hidden = true; });
  }
})();

/* The header's drop-downs close on Escape and on a click outside them. They open and work without this. */
(function () {
  var all = function () { return document.querySelectorAll('.top .cats[open], .top .menu[open]'); };
  document.addEventListener('click', function (e) { all().forEach(function (d) { if (!d.contains(e.target)) d.open = false; }); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    all().forEach(function (d) { var inside = d.contains(document.activeElement); d.open = false; if (inside) d.querySelector('summary').focus(); });
  });
})();
