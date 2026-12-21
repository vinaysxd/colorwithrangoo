// Rangoo painter: the full-screen coloring tool (Fill, Brush, Eraser, Undo, Zoom, the palette).
// ONE source, shared by the Color & Learn website and the Studio. Edit it only in
// Project Rangoo/rangoo-painter/src/, then run: node rangoo-painter/sync.mjs
// Needs rangoo-painter.css. Plain script, no build step; it adds RangooPainter to window.
//
//   const h = RangooPainter.open({
//     title: 'Name of the page',
//     svg: svgText | Promise<svgText>,        // the line art
//     label: 'Coloring studio',               // aria-label of the dialog
//     closeLabel: '✕ Close',
//     leaveMessage: 'Leave without saving your picture?',   // asked when closing with unsaved colouring
//     history: true,                          // the phone's Back button closes it
//     onStart(), onClose(),                   // the picture is shown / the layer is gone
//     extras(api) -> { area: [elements over the picture] },  // the host's own buttons, see below
//   });
//   h.close({ force: true })                  // close without asking
//
// extras(api) runs once the picture is ready: api.more is the More pop-up (add buttons with
// api.sbtn(icon, label, cls, fn)), api.bar the header's button group (api.closeBtn is in it),
// api.setFill(rgb) paints from a colour array, api.markSaved() / api.hasChanges() track unsaved colouring.
(function () {
  'use strict';
  if (window.RangooPainter) return;

  const GREYS = [['White', '#ffffff'], ['Light grey', '#cfd8dc'], ['Grey', '#9e9e9e'], ['Dark grey', '#546e7a'], ['Black', '#263238']];
  const shaded = (name, hexes) => ({ name, main: 2,
    shades: hexes.map((hex, i) => [['Very light ', 'Light ', '', 'Dark ', 'Very dark '][i] + (i === 2 ? name : name.toLowerCase()), hex]) });
  const PALETTE = [
    shaded('Red', ['#ffcdd2', '#ef9a9a', '#e53935', '#c62828', '#8e1b1b']),
    shaded('Orange', ['#ffe0b2', '#ffb74d', '#fb8c00', '#ef6c00', '#bf4b00']),
    shaded('Yellow', ['#fff3c4', '#fff176', '#fdd835', '#fbc02d', '#e0a100']),
    shaded('Light green', ['#f1f8e9', '#c5e1a5', '#8bc34a', '#7cb342', '#558b2f']),
    shaded('Dark green', ['#81c784', '#43a047', '#2e7d32', '#1b5e20', '#0d3b12']),
    shaded('Sky blue', ['#e1f5fe', '#b3e5fc', '#4fc3f7', '#29b6f6', '#0288d1']),
    shaded('Blue', ['#bbdefb', '#64b5f6', '#1e88e5', '#1565c0', '#0d3c78']),
    shaded('Purple', ['#e1bee7', '#ba68c8', '#8e24aa', '#6a1b9a', '#4a126b']),
    shaded('Pink', ['#fce4ec', '#f8bbd0', '#f48fb1', '#ec407a', '#c2185b']),
    shaded('Brown', ['#e8d0b0', '#c8a27a', '#8d5a3b', '#6d4c41', '#4e342e']),
    { name: 'Grey', shades: GREYS, main: 2 },   // grey, black and white all open the greys
    { name: 'Black', shades: GREYS, main: 4 },
    { name: 'White', shades: GREYS, main: 0 },  // paints white, so it also wipes color away
  ];

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let current = null; // the open painter, if any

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

  function open(config) {
    if (current) return current.handle;
    const el = document.createElement('div');
    el.className = 'studio';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', config.label || 'Coloring studio');
    el.innerHTML = '<header class="studio-bar"><h2 class="studio-title"></h2>'
      + '<div class="studio-actions"><button type="button" class="sbtn studio-close"></button></div></header>'
      + '<aside class="studio-tools" aria-label="Coloring tools"></aside>'
      + '<div class="studio-area"><p class="studio-msg">Loading the picture…</p></div>';
    el.querySelector('.studio-title').textContent = config.title || '';
    const closeBtn = el.querySelector('.studio-close');
    closeBtn.textContent = config.closeLabel || '✕ Close';
    const root = document.documentElement;
    const useHistory = config.history !== false;
    let pushed = false, approved = false;
    const me = current = {
      el, panel: el.querySelector('.studio-tools'), area: el.querySelector('.studio-area'),
      bar: el.querySelector('.studio-actions'), closeBtn,
      cleanups: [], closePops: () => false, hasUnsaved: () => false, inerted: [], prevOverflow: root.style.overflow,
    };
    document.body.appendChild(el);
    // Everything behind the dialog stays out of reach of the keyboard and screen readers.
    [...document.body.children].forEach((n) => { if (n !== el && !n.inert) { n.inert = true; me.inerted.push(n); } });
    root.style.overflow = 'hidden';
    // One history entry, so the phone's Back button closes the studio instead of leaving the page.
    if (useHistory) { history.pushState({ studio: 1 }, ''); pushed = true; }

    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      if (!me.closePops()) requestClose(); // Esc closes an open pop-up first
    };
    const leave = () => !me.hasUnsaved() || window.confirm(config.leaveMessage || 'Leave without saving your picture?');
    function requestClose(force) {
      if (current !== me) return;
      if (!force && !leave()) return;
      approved = true;
      if (pushed) history.back(); // onPop finishes the job
      else teardown();
    }
    function onPop() {
      if (current !== me) return;
      if (!approved && !leave()) { history.pushState({ studio: 1 }, ''); return; } // stay: put the entry back
      pushed = false; approved = false;
      teardown();
    }
    function teardown() {
      current = null;
      me.hasUnsaved = () => false;
      me.cleanups.forEach((fn) => fn());
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('popstate', onPop);
      me.inerted.forEach((n) => { n.inert = false; });
      root.style.overflow = me.prevOverflow;
      el.classList.remove('open'); el.classList.add('closing');
      if (reducedMotion.matches) el.remove(); else setTimeout(() => el.remove(), 160);
      if (config.onClose) config.onClose();
    }
    document.addEventListener('keydown', onKey, true);
    if (useHistory) window.addEventListener('popstate', onPop);
    closeBtn.addEventListener('click', () => requestClose());
    requestAnimationFrame(() => el.classList.add('open'));
    closeBtn.focus({ preventScroll: true });
    startPainter(() => current === me, me, config).then(() => { if (current === me && config.onStart) config.onStart(); }).catch((e) => {
      console.error(e);
      if (current !== me) return;
      me.area.innerHTML = '<p class="studio-msg">Sorry, the picture could not be loaded. Please close and try again.</p>';
    });
    me.handle = { el, close: (o) => requestClose(!!(o && o.force)) };
    return me.handle;
  }

  async function startPainter(stillWanted, host, config) {
    const { svg, ratio } = parseSvg(await config.svg);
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
    // A pixel is "line" if it is darker than LINE. Lines are thickened by GAP pixels only to
    // decide where one space ends and the next begins, which seals small gaps in traced outlines.
    const LINE = 200, GAP = 3;
    const SPECK = 30;   // a white spot smaller than this is not a space of its own
    const UNDER = 2;    // color runs this far under a line, so no pale rim is left beside it
    const SMALL = 0.004; // share of the page: a closed shape up to this size is always one space
    const POCKET = 600; // a smaller piece cut off only by the thickening joins the space beside it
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

    // The fill map: which space every pixel belongs to. The picture on screen is not changed by
    // it; it only says where color goes (and color is multiplied by the line art when drawn).
    function spaceMap(gap) {
      const wall = thicken(gap), map = new Int32Array(N), queue = new Int32Array(N);
      const white = new Uint8Array(N), dark = new Uint8Array(N), free = new Uint8Array(N);
      for (let i = 0; i < N; i++) { white[i] = lum[i] >= LINE ? 1 : 0; dark[i] = 1 - white[i]; free[i] = 1 - wall[i]; }
      let count = 0, tail = 0;
      // Spaces grow from the queued pixels into every unclaimed neighbour that "open" allows:
      // as far as they can, or (with "end") one step from the pixels queued before it.
      // Written out flat, because it runs millions of times.
      const grow = (head, open, end) => {
        for (; head < (end || tail); head++) {
          const i = queue[head], l = map[i], x = i % W;
          let n = i - 1;
          if (x > 0 && !map[n] && open[n]) { map[n] = l; queue[tail++] = n; }
          n = i + 1;
          if (x < W - 1 && !map[n] && open[n]) { map[n] = l; queue[tail++] = n; }
          n = i - W;
          if (n >= 0 && !map[n] && open[n]) { map[n] = l; queue[tail++] = n; }
          n = i + W;
          if (n < N && !map[n] && open[n]) { map[n] = l; queue[tail++] = n; }
        }
      };
      const around = (i) => { const x = i % W; return [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W < N ? i + W : -1]; };
      // 1. A small shape closed by the real lines (an eye, a bow, a stripe) is one space, however
      //    narrow its waist. A white spot smaller than SPECK is not a space at all.
      const specks = [], large = [];
      for (let s = 0; s < N; s++) {
        if (map[s] || !white[s]) continue;
        const from = tail;
        map[s] = count + 1; queue[tail++] = s;
        grow(from, white);
        if (tail - from >= SPECK && tail - from <= N * SMALL) { count++; continue; }
        const spot = queue.slice(from, tail); tail = from; // set aside: not a space yet
        for (const i of spot) map[i] = -1;
        (spot.length < SPECK ? specks : large).push(spot);
      }
      for (const spot of large) for (const i of spot) map[i] = 0;
      // 2. the big ones are split as the thickened lines see them, which closes small gaps in outlines
      const first = tail;
      for (let s = 0; s < N; s++) {
        if (!free[s] || map[s]) continue;
        const from = tail;
        map[s] = ++count; queue[tail++] = s;
        grow(from, free);
      }
      // 3. back out over their white, right up to the real lines; two spaces meet half way in a gap
      grow(first, white);
      for (const spot of large) { // a big shape that was too thin all over for the thickened lines
        if (map[spot[0]]) continue;
        count++;
        for (const i of spot) if (!map[i]) { map[i] = count; queue[tail++] = i; }
      }
      // a crumb pinched off a big space (no line between them) would stay white: give it back
      const size = new Int32Array(count + 1), crumbs = new Map();
      for (let k = first; k < tail; k++) size[map[queue[k]]]++;
      for (let k = first; k < tail; k++) {
        const i = queue[k], l = map[i];
        if (size[l] >= POCKET) continue;
        if (!crumbs.has(l)) crumbs.set(l, []);
        crumbs.get(l).push(i);
      }
      for (const [l, px] of [...crumbs].sort((a, b) => a[1].length - b[1].length)) {
        let to = 0;
        for (const i of px) if (white[i]) for (const n of around(i)) if (n >= 0 && white[n] && map[n] > 0 && map[n] !== l && (!to || size[map[n]] > size[to])) to = map[n];
        if (!to) continue;
        for (const i of px) map[i] = to;
        size[to] += px.length;
        if (crumbs.has(to)) for (const i of px) crumbs.get(to).push(i);
      }
      // 4. a speck takes the color of the nearest space
      for (const spot of specks) {
        const seen = new Set(spot); let edge = spot, to = 0;
        for (let step = 0; step < 12 && !to && edge.length; step++) {
          const next = [];
          for (const i of edge) for (const n of around(i)) {
            if (n < 0 || seen.has(n)) continue;
            seen.add(n); next.push(n);
            if (map[n] > 0 && !to) to = map[n];
          }
          edge = next;
        }
        for (const i of spot) { map[i] = to; if (to) queue[tail++] = i; }
      }
      // 5. a little way under the lines
      for (let step = 0, from = 0; step < UNDER; step++) {
        const end = tail;
        grow(from, dark, end);
        from = end;
      }
      // the pixels of each space, listed once so that a tap is instant
      const start = new Int32Array(count + 2);
      for (let i = 0; i < N; i++) if (map[i] > 0) start[map[i] + 1]++;
      for (let l = 1; l <= count + 1; l++) start[l] += start[l - 1];
      const cells = new Int32Array(start[count + 1]), at = start.slice();
      for (let i = 0; i < N; i++) if (map[i] > 0) cells[at[map[i]]++] = i;
      return { map, count, pixels: (l) => cells.subarray(start[l], start[l + 1]) };
    }
    // for Fill: seals gaps up to ~6 px. Made just after the picture is shown (or by an earlier tap).
    let fillMap = null;
    const spaces = () => fillMap || (fillMap = spaceMap(GAP));
    const BRUSH_GAP = 2;
    let brushSpaces = null;         // for the brush: lighter, so fur strokes don't box it in (made on first use)
    const fill = new Uint8ClampedArray(N * 3).fill(255);
    const out = ctx.createImageData(W, H);
    const undo = [];
    let color = PALETTE[0].shades[PALETTE[0].main][1];
    let changed = false; // painted since the last save
    host.hasUnsaved = () => changed && fill.some((c) => c !== 255);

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

    // The tapped pixel, or for a tap on a line the nearest pixel that belongs to a space.
    function seedAt(x, y, m) {
      if (m.map[y * W + x]) return y * W + x;
      for (let r = 1; r <= 10; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && m.map[yy * W + xx]) return yy * W + xx;
      }
      return -1;
    }

    function paintAt(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      const x = Math.floor((clientX - r.left) * W / r.width), y = Math.floor((clientY - r.top) * H / r.height);
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const m = spaces();
      const seed = seedAt(x, y, m);
      if (seed < 0) return;
      const rgb = hexToRgb(color);
      const f0 = seed * 3;
      if (fill[f0] === rgb[0] && fill[f0 + 1] === rgb[1] && fill[f0 + 2] === rgb[2]) return;
      const idx = m.pixels(m.map[seed]);
      if (idx.length > N * 0.97) return;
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
        if (!brushSpaces) brushSpaces = spaceMap(BRUSH_GAP);
        const seed = seedAt(x, y, brushSpaces); if (seed < 0) return;
        allowed = new Uint8Array(N);
        for (const i of brushSpaces.pixels(brushSpaces.map[seed])) allowed[i] = 1;
      }
      stroke = { allowed, touched: new Uint8Array(N), idx: [], prev: [], last: p, began: performance.now(),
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
    // a second finger means "zoom": what the first one has only just painted is taken back
    function cancelStroke() {
      if (!stroke) return;
      if (performance.now() - stroke.began > 350) { endStroke(); return; }
      stroke.idx.forEach((i, k) => { for (let c = 0; c < 3; c++) fill[i * 3 + c] = stroke.prev[k * 3 + c]; });
      const idx = stroke.idx; stroke = null; dirty = null;
      render(idx);
    }

    // UI: tools on the left (a narrow icon rail on phones), the picture on the right.
    const { panel, area } = host;
    panel.innerHTML = ''; area.innerHTML = '';
    const railQuery = window.matchMedia('(max-width: 767px), (max-height: 500px)');
    const tip = document.createElement('p'); tip.className = 'studio-tip'; tip.setAttribute('role', 'status');
    const TIPS = {
      fill: 'Pick a color, then tap any space in the picture to fill it. Use Zoom for the small ones.',
      brush: 'Pick a color and paint with your finger or mouse.',
      eraser: 'Rub over any color to wipe it away.',
      zoom: 'Pinch or use + and − to zoom, and drag to move. Pick a color or a tool to paint again.',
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

    // The palette: always on screen, never over the picture.
    const pal = document.createElement('div'); pal.className = 's-pal';
    pal.setAttribute('role', 'group'); pal.setAttribute('aria-label', 'Colors');
    const mains = document.createElement('div'); mains.className = 's-row s-main';
    mains.setAttribute('role', 'group'); mains.setAttribute('aria-label', 'Main colors');
    const shades = document.createElement('div'); shades.className = 's-row s-shades';
    shades.setAttribute('role', 'group');
    const custom = document.createElement('label'); custom.className = 'sw custom'; custom.title = 'Pick your own color';
    const customInput = document.createElement('input'); customInput.type = 'color'; customInput.value = color;
    customInput.setAttribute('aria-label', 'Pick your own color');
    custom.appendChild(customInput);
    let mixed = false; // the person has chosen a color of their own

    function markColor(own) {
      pal.querySelectorAll('.sw[data-hex]').forEach((s) => s.setAttribute('aria-pressed', String(!own && s.dataset.hex === color)));
      custom.classList.toggle('on', !!own);
    }
    function pick(hex, own) {
      color = hex;
      markColor(own);
      closePops();
      setZoom(false);
      if (mode === 'eraser') setMode('brush');
    }
    function swatch(name, hex, onTap) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sw'; b.style.background = hex; b.title = name; b.dataset.hex = hex;
      b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', String(hex === color));
      b.addEventListener('click', onTap);
      return b;
    }
    const mainBtns = PALETTE.map((c) => {
      const [name, hex] = c.shades[c.main];
      const b = swatch(name, hex, () => { openShades(c); pick(hex); });
      mains.appendChild(b);
      return b;
    });
    // The shade row of one main color; a dot marks whose it is.
    function openShades(c) {
      shades.setAttribute('aria-label', 'Shades of ' + (c.shades === GREYS ? 'grey' : c.name.toLowerCase()));
      shades.replaceChildren(...c.shades.map(([name, hex]) => swatch(name, hex, () => pick(hex))));
      mainBtns.forEach((b, i) => b.classList.toggle('open', PALETTE[i] === c));
    }
    function mix() {
      mixed = true;
      custom.classList.add('mixed'); custom.style.setProperty('--own', customInput.value);
      pick(customInput.value.toLowerCase(), true);
    }
    customInput.addEventListener('input', mix);
    customInput.addEventListener('change', mix);
    // Tapping the button again goes back to your own color, even if the picker is closed unchanged.
    customInput.addEventListener('click', () => { if (mixed) mix(); });
    mains.appendChild(custom);
    openShades(PALETTE[0]);
    pal.append(mains, shades);

    const modes = document.createElement('div'); modes.className = 's-tgrp'; modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'Tool');
    const modeBtns = {};
    [['fill', '🪣', 'Fill'], ['brush', '🖌️', 'Brush'], ['eraser', '🩹', 'Eraser']].forEach(([m, icon, label]) => {
      const b = sbtn(icon, label, 'tool', () => { closePops(); setZoom(false); setMode(m); });
      modes.appendChild(b); modeBtns[m] = b;
    });
    // Zoom is its own mode: while it is on, fingers only look around and nothing can be painted.
    let zooming = false;
    const zoomModeBtn = sbtn('🔍', 'Zoom', 'zoomtool', () => { closePops(); setZoom(!zooming); });
    modes.appendChild(zoomModeBtn);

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

    // shows the tool in use; "mode" keeps the paint tool while Zoom is on
    function setMode(m) {
      mode = m;
      Object.entries(modeBtns).forEach(([k, b]) => b.setAttribute('aria-pressed', String(!zooming && k === m)));
      zoomModeBtn.setAttribute('aria-pressed', String(zooming));
      opts.hidden = sizeBtn.hidden = m === 'fill';
      tip.textContent = TIPS[zooming ? 'zoom' : m];
      area.classList.toggle('zooming', zooming);
      if (m !== 'fill' && !brushSpaces) setTimeout(() => { if (stillWanted() && !brushSpaces) brushSpaces = spaceMap(BRUSH_GAP); }, 30); // ready before the first stroke
      canvas.style.cursor = zooming ? 'grab' : m === 'fill' ? 'crosshair' : 'none';
      ring.hidden = zooming || m === 'fill';
      ring.classList.toggle('eraser', m === 'eraser');
      ring.classList.remove('show');
      sizeRing();
    }
    function setZoom(on) {
      if (on === zooming) return;
      endStroke(); activeId = null; tap = null; pinch = null; drag = null; pointers.clear();
      zooming = on;
      setMode(mode);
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
    makePop(more, moreBtn);

    // What the host app adds: buttons in the More pop-up, layers over the picture, buttons in the bar.
    let extraArea = [];
    if (config.extras) {
      const api = {
        canvas, W, H, host, more, sbtn, closePops, makePop, undoBtn, bar: host.bar, closeBtn: host.closeBtn,
        lum, spaces,                                  // the picture's brightness and its space map, for hosts that colour it themselves
        hasChanges: () => changed && fill.some((c) => c !== 255),
        markSaved: () => { changed = false; },        // downloaded, shared or saved: closing no longer asks
        setFill(rgb) { fill.set(rgb); undo.length = 0; undoBtn.disabled = true; changed = false; render(); }, // start again from these colours (RGB triples, 255 = white)
        render: () => render(),
      };
      extraArea = (config.extras(api) || {}).area || [];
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
    const hover = (e) => { if (!zooming && mode !== 'fill' && e.pointerType !== 'touch') showRing(e); };
    canvas.addEventListener('pointerenter', hover);
    canvas.addEventListener('pointermove', hover);
    canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hideRing(); });

    /* ----- zoom: the canvas is scaled inside its frame; taps map back through its on-screen box ----- */
    const MAX_ZOOM = 6;
    const view = { k: 1, x: 0, y: 0 };
    const zoomBar = document.createElement('div'); zoomBar.className = 's-zoom'; zoomBar.setAttribute('role', 'group'); zoomBar.setAttribute('aria-label', 'Zoom');
    const zoomOutBtn = sbtn('−', 'Zoom out', 'zout', () => zoomBy(1 / 1.5), false);
    const zoomInBtn = sbtn('+', 'Zoom in', 'zin', () => zoomBy(1.5), false);
    const zoomFitBtn = sbtn('', 'Fit', 'zfit', () => { view.k = 1; applyView(); });
    zoomBar.append(zoomOutBtn, zoomInBtn, zoomFitBtn);
    const badge = document.createElement('p'); badge.className = 's-badge'; badge.textContent = '🔍 Zoom'; badge.setAttribute('role', 'status');
    function applyView() {
      const w = wrap.clientWidth, h = wrap.clientHeight;
      view.x = Math.min(0, Math.max(w - w * view.k, view.x));   // the picture always covers its frame
      view.y = Math.min(0, Math.max(h - h * view.k, view.y));
      canvas.style.transform = view.k === 1 ? '' : `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
      zoomOutBtn.disabled = zoomFitBtn.disabled = view.k <= 1; zoomInBtn.disabled = view.k >= MAX_ZOOM;
      sizeRing();
    }
    // zooms so that the point of the picture under (cx, cy) stays there
    function zoomAt(k, cx, cy) {
      const r = wrap.getBoundingClientRect(), px = cx - r.left, py = cy - r.top;
      k = Math.min(MAX_ZOOM, Math.max(1, k));
      view.x = px - (px - view.x) * k / view.k; view.y = py - (py - view.y) * k / view.k; view.k = k;
      applyView();
    }
    function zoomBy(f) { const r = wrap.getBoundingClientRect(); zoomAt(view.k * f, r.left + r.width / 2, r.top + r.height / 2); }
    // The wheel zooms only in Zoom mode. In paint mode it is left alone, except that a trackpad
    // pinch (which arrives as ctrl + wheel) does nothing, like a finger pinch.
    area.addEventListener('wheel', (e) => {
      const pinching = e.ctrlKey || e.metaKey;
      if (!zooming) { if (pinching) e.preventDefault(); return; }
      e.preventDefault();
      const d = Math.max(-100, Math.min(100, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY));
      zoomAt(view.k * Math.exp(-d * (pinching ? 0.01 : 0.002)), e.clientX, e.clientY);
    }, { passive: false });

    /* ----- fingers and mouse ----- */
    const pointers = new Map();   // every finger on the picture area
    let activeId = null;          // the one painting with the brush
    let tap = null;               // the one that will fill when it lifts
    let drag = null, pinch = null; // Zoom mode: moving and pinching
    const pair = () => {
      const [a, b] = [...pointers.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const startDrag = (id) => { const p = pointers.get(id); drag = { id, x: p.x, y: p.y, vx: view.x, vy: view.y }; canvas.style.cursor = 'grabbing'; };
    area.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('.s-zoom, .ex-card')) return;
      e.preventDefault();
      if (e.isPrimary) pointers.clear(); // a new touch: forget any finger whose "up" never arrived
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
      if (pointers.size > 1) {
        // Two fingers never paint. In paint mode that is all; in Zoom mode they pinch.
        tap = null; drag = null;
        if (activeId !== null) { cancelStroke(); activeId = null; hideRing(); }
        if (zooming && pointers.size === 2) {
          const p = pair(), r = wrap.getBoundingClientRect();
          pinch = { d: p.d, k: view.k, px: (p.x - r.left - view.x) / view.k, py: (p.y - r.top - view.y) / view.k };
        }
        return;
      }
      if (zooming) { startDrag(e.pointerId); return; }
      if (e.target !== canvas) return;
      // Fill happens when the finger lifts, so that the first finger of a pinch does not fill.
      if (mode === 'fill') { tap = { id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
      activeId = e.pointerId;
      startStroke(toCanvas(e));
      showRing(e);
      if (stroke && inside) flashRing();
    });
    area.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (zooming) {
        if (pinch && pointers.size > 1) {
          const p = pair(), r = wrap.getBoundingClientRect();
          view.k = Math.min(MAX_ZOOM, Math.max(1, pinch.k * p.d / pinch.d));
          view.x = p.x - r.left - pinch.px * view.k; view.y = p.y - r.top - pinch.py * view.k;
          applyView();
        } else if (drag && e.pointerId === drag.id) {
          view.x = drag.vx + e.clientX - drag.x; view.y = drag.vy + e.clientY - drag.y;
          applyView();
        }
        return;
      }
      if (e.pointerId !== activeId || !stroke) return;
      if (e.pointerType === 'touch') moveRing(e);
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (evs.length ? evs : [e])) moveStroke(toCanvas(ev));
    });
    const stop = (e) => {
      if (!pointers.delete(e.pointerId)) return;
      if (tap && e.pointerId === tap.id) {
        if (e.type === 'pointerup') paintAt(tap.x, tap.y);
        tap = null;
      }
      if (e.pointerId === activeId) { endStroke(); activeId = null; if (e.pointerType === 'touch') hideRing(); }
      if (!zooming) return;
      if (drag && e.pointerId === drag.id) { drag = null; canvas.style.cursor = 'grab'; }
      if (pointers.size < 2 && pinch) { pinch = null; if (pointers.size) startDrag(pointers.keys().next().value); } // the finger left can go on dragging
    };
    area.addEventListener('pointerup', stop);
    area.addEventListener('pointercancel', stop);
    area.addEventListener('lostpointercapture', stop);

    setMode('fill');
    panel.append(modes, sizeBtn, opts, undoBtn, moreBtn, more, tip);
    // Big screens: inside the side panel, under the tools. Phones: its own strip beside or below the picture.
    const bigQuery = window.matchMedia('(min-width: 768px) and (min-height: 501px)');
    const placePalette = () => { if (bigQuery.matches) panel.insertBefore(pal, undoBtn); else host.el.appendChild(pal); };
    placePalette();
    bigQuery.addEventListener('change', placePalette);
    host.cleanups.push(() => bigQuery.removeEventListener('change', placePalette));
    area.appendChild(wrap);
    area.append(zoomBar, badge);
    requestAnimationFrame(() => setTimeout(() => { if (stillWanted()) spaces(); }, 30)); // after the first paint
    extraArea.forEach((n) => area.appendChild(n));

    // Show the whole picture: size the canvas element (not its pixels) to fit the area.
    function fit() {
      const cs = getComputedStyle(area);
      const w = area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = area.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      if (w < 1 || h < 1) return;
      const k = Math.min(w / W, h / H);
      const was = parseFloat(canvas.style.width) || 0, ratio = was ? Math.floor(W * k) / was : 1;
      canvas.style.width = Math.floor(W * k) + 'px';
      canvas.style.height = Math.floor(H * k) + 'px';
      view.x *= ratio; view.y *= ratio;   // the zoom level stays through a change of size
      applyView();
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

  window.RangooPainter = { open };
})();
