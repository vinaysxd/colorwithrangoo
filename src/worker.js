// Rangoo — public website (Cloudflare Worker)
// This Worker has NO database or storage bindings, so it cannot write anything.
// It reads published pages through a service binding (env.STUDIO) to the Studio
// Worker's private read-only entrypoint "PublicReader", which only offers:
//   listPublished()      -> [{ id, data, updated_at }]   (published pages only)
//   getPage(id)          -> { id, data, updated_at } | null   (published only)
//   getFile(id, name)    -> { body, contentType } | null  (art.svg / preview.webp / pin.webp / sample.webp)
//   (getFile takes an optional third argument: the age version key)
// All writes happen only in the Studio.

import { SITE, HABITATS, CATEGORIES, FACT_FIELDS, AGE_VERSIONS } from './catalog.js';

const PUBLIC_FILES = { 'art.svg': 'image/svg+xml', 'preview.webp': 'image/webp', 'pin.webp': 'image/webp', 'sample.webp': 'image/webp' };
const INDEX_TTL = 300; // seconds the list of published pages is cached

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });

      if (path === '/') return html(renderHome(await getIndex(env, ctx), url));
      if (path === '/robots.txt') return text(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`);
      if (path === '/sitemap.xml') return renderSitemap(await getIndex(env, ctx), url);
      if (path === '/search') return html(renderSearch(await getIndex(env, ctx), url));

      let m;
      if ((m = path.match(/^\/habitat\/([a-z0-9-]+)$/))) return html(renderHabitat(await getIndex(env, ctx), m[1], url));
      if ((m = path.match(/^\/category\/([a-z0-9-]+)$/))) return html(renderCategory(await getIndex(env, ctx), m[1], url));
      if ((m = path.match(/^\/page\/([a-z0-9-]+)$/))) return renderPage(env, ctx, m[1], url);
      if ((m = path.match(/^\/page\/([a-z0-9-]+)\/print$/))) return await renderPrint(env, m[1], url);
      if ((m = path.match(/^\/files\/([a-z0-9-]+)\/([a-z.]+)$/))) return serveFile(env, ctx, m[1], m[2], request);

      return notFound(url);
    } catch (err) {
      console.error(err);
      return html(layout({ title: 'Something went wrong', url, body: `<section class="wrap narrow"><h1>Something went wrong</h1><p>Please try again in a minute.</p></section>` }), 500);
    }
  },
};

/* ---------------- data ---------------- */

let memIndex = null; // { at, pages }

function isPublished(d) {
  return d && (d.published === true || String(d.status || '').toLowerCase() === 'published');
}

function titleize(slug) {
  return slug.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

const CAT_BY_ID = new Map(CATEGORIES.map(c => [c.id, c]));
const HAB_BY_ID = new Map(HABITATS.map(h => [h.id, h]));
const CATS_LONGEST_FIRST = [...CATEGORIES].sort((a, b) => b.id.length - a.id.length);

const AGE_BY_KEY = new Map(AGE_VERSIONS.map(a => [a.key, a]));

// "Ages 6-8", "6–8" and "6-8" are all the key "6-8". Anything else is ''.
function ageKey(text) {
  const k = String(text || '').replace(/^ages\s*/i, '').replace('–', '-').trim();
  return AGE_BY_KEY.has(k) ? k : '';
}

function ageText(key) { return AGE_BY_KEY.get(key)?.age || key; }

// The public versions of a record, in AGE_VERSIONS order. `ver` is the key to ask
// the Studio for; it is '' for records saved before versions existed.
function readVersions(d, name) {
  const read = (key, ver, label, files, altText, hasSample) => ({
    key, ver, label,
    hasPreview: Boolean(files.preview || files['preview.webp']),
    hasPin: Boolean(files.pin || files['pin.webp']),
    hasSample,
    altText: str(altText) || `${name} coloring page`,
  });
  if (!d.versions) return [read(ageKey(d.age), '', str(d.age), d.files || {}, d.altText, false)];
  return AGE_VERSIONS.filter(a => d.versions[a.key]?.ready === true).map(a => {
    const v = d.versions[a.key];
    const files = v.files || {};
    return read(a.key, a.key, str(v.label) || `${a.age}, ${a.level}`, files, v.altText,
      Boolean(files.sample || files['sample.webp']) && v.sampleReviewed === true);
  });
}

// Turn a Studio record into what the site needs. Null if it has no public version.
function normalize(id, d, updatedAt) {
  let category = d.category || d.categoryId || null;
  if (category && !CAT_BY_ID.has(category)) {
    const bySlug = String(category).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    category = CAT_BY_ID.has(bySlug) ? bySlug : null;
  }
  if (!category) category = CATS_LONGEST_FIRST.find(c => id.startsWith(c.id + '-'))?.id || 'other';
  const rest = category !== 'other' && id.startsWith(category + '-') ? id.slice(category.length + 1) : id;
  const name = String(d.name || d.title || d.animal || titleize(rest)).trim();
  const facts = d.facts && typeof d.facts === 'object' ? d.facts : {};
  const versions = readVersions(d, name);
  if (!versions.length) return null;
  const main = versions.find(v => v.key === d.defaultVersion) || versions[0];
  // Age keys for filtering and badges. An old record with some other age keeps its text.
  const ages = versions.map(v => v.key || str(d.age)).filter(Boolean);
  return {
    id,
    name,
    category,
    age: d.versions ? ageText(main.key) : d.age || '',
    ages,
    versions,
    defaultVersion: main.key,
    intro: str(facts.intro || d.intro),
    facts: Object.fromEntries(FACT_FIELDS.map(([k]) => [k, str(facts[k])])),
    version: String(d.publishedAt || updatedAt || '').replace(/[^0-9]/g, '').slice(0, 14),
    updatedAt: updatedAt || '',
    publishedAt: d.publishedAt || updatedAt || '',
    tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
  };
}

function str(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(' ');
  return String(v).trim();
}

// All published pages (light fields only). Cached in memory and in the edge cache
// so busy days don't read every row from D1 on every visit.
async function getIndex(env, ctx) {
  const now = Date.now();
  if (env.LOCAL_DEV) return loadIndexFromDb(env);
  if (memIndex && now - memIndex.at < 60_000) return memIndex.pages;

  const cache = caches.default;
  const key = new Request('https://cache.rangoo.internal/index-v3');
  const hit = await cache.match(key);
  if (hit) {
    const pages = await hit.json();
    memIndex = { at: now, pages };
    return pages;
  }
  const pages = await loadIndexFromDb(env);
  memIndex = { at: now, pages };
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(pages), {
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${INDEX_TTL}` },
  })));
  return pages;
}

function studio(env) {
  if (!env.STUDIO) throw new Error('Service binding STUDIO not set');
  return env.STUDIO;
}

async function loadIndexFromDb(env) {
  const rows = await studio(env).listPublished();
  const pages = [];
  for (const r of rows || []) {
    const d = typeof r.data === 'string' ? safeJson(r.data) : r.data;
    if (!d || !isPublished(d) || !/^[a-z0-9-]+$/.test(r.id)) continue;
    const p = normalize(r.id, d, r.updated_at);
    if (!p) continue;
    pages.push({ id: p.id, name: p.name, category: p.category, ages: p.ages, versions: p.versions, defaultVersion: p.defaultVersion, intro: p.intro.slice(0, 220), version: p.version, publishedAt: p.publishedAt, tags: p.tags });
  }
  pages.sort((a, b) => a.name.localeCompare(b.name));
  return pages;
}

function safeJson(t) { try { return JSON.parse(t); } catch { return null; } }

async function getPage(env, id) {
  const r = await studio(env).getPage(id);
  if (!r) return null;
  const d = typeof r.data === 'string' ? safeJson(r.data) : r.data;
  if (!d || !isPublished(d)) return null;
  return normalize(id, d, r.updated_at);
}

/* ---------------- files (via the Studio) ---------------- */

async function serveFile(env, ctx, id, name, request) {
  const type = PUBLIC_FILES[name];
  if (!type) return new Response('Not found', { status: 404 });
  const params = new URL(request.url).searchParams;
  const ver = params.get('ver') || '';
  if (ver && !AGE_BY_KEY.has(ver)) return new Response('Not found', { status: 404 });
  const cache = caches.default;
  const cacheKey = new Request(new URL(`/files/${id}/${name}?ver=${ver}&v=${params.get('v') || ''}`, request.url).toString());
  const hit = env.LOCAL_DEV ? null : await cache.match(cacheKey);
  if (hit) return hit;

  // The Studio only hands out files of published pages.
  const obj = ver ? await studio(env).getFile(id, name, ver) : await studio(env).getFile(id, name);
  if (!obj || !obj.body) return new Response('Not found', { status: 404 });
  const res = new Response(obj.body, {
    headers: {
      'content-type': type,
      'cache-control': 'public, max-age=86400',
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
      ...(name.endsWith('.svg') ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } : {}),
    },
  });
  if (!env.LOCAL_DEV) ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

/* ---------------- rendering helpers ---------------- */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=120', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' },
  });
}
function text(body) { return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } }); }

function defaultVersion(p) {
  return p.versions.find(v => v.key === p.defaultVersion) || p.versions[0];
}

// The version asked for with ?age=, if the page has it, else the default one.
function pickVersion(p, url) {
  const age = url.searchParams.get('age');
  return p.versions.find(v => v.ver && v.ver === age) || defaultVersion(p);
}

function fileUrl(p, v, name) {
  const q = [v.ver && `ver=${v.ver}`, p.version && `v=${p.version}`].filter(Boolean).join('&');
  return `/files/${p.id}/${name}${q ? `?${q}` : ''}`;
}

function imgUrl(p, v = defaultVersion(p)) {
  return fileUrl(p, v, v.hasPreview ? 'preview.webp' : 'art.svg');
}

function pinUrl(p, v = defaultVersion(p)) {
  return v.hasPin ? fileUrl(p, v, 'pin.webp') : imgUrl(p, v);
}

function layout({ title, description, url, body, canonical, image, imageAlt, jsonLd, scripts = '' }) {
  const fullTitle = title ? `${title} | ${SITE.name}` : `${SITE.name}: ${SITE.tagline}`;
  const desc = description || SITE.blurb;
  const canon = canonical || url.origin + url.pathname;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canon)}">
<meta property="og:site_name" content="${esc(SITE.name)}">
<meta property="og:title" content="${esc(title || SITE.name)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(canon)}">
${image ? `<meta property="og:image" content="${esc(url.origin + image)}">${imageAlt ? `<meta property="og:image:alt" content="${esc(imageAlt)}">` : ''}<meta name="twitter:card" content="summary_large_image">` : ''}
<meta name="theme-color" content="#2f5d3a">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/ArchivoBlack-Regular.ttf" as="font" type="font/ttf" crossorigin>
<link rel="stylesheet" href="/assets/style.css?v=10">
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="wrap top-in">
    <a class="logo" href="/" aria-label="${esc(SITE.name)} home"><span class="logo-mark" aria-hidden="true">🖍️</span><span>${esc(SITE.name)}</span></a>
    <form class="search" action="/search" method="get" role="search">
      <label class="sr" for="q">Search coloring pages</label>
      <input id="q" name="q" type="search" placeholder="Search: fox, owl, flowers…" value="${esc(url.pathname === '/search' ? url.searchParams.get('q') || '' : '')}">
      <button type="submit" aria-label="Search">🔍</button>
    </form>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="wrap">
    <p><strong>${esc(SITE.name)}</strong>. Free for home and classroom use.</p>
    <nav aria-label="Habitats">${HABITATS.map(h => `<a href="/habitat/${h.id}">${esc(h.name)}</a>`).join('')}</nav>
  </div>
</footer>
<script src="/assets/app.js?v=11" defer></script>
${scripts}
</body>
</html>`;
}

function card(p) {
  const cat = CAT_BY_ID.get(p.category);
  return `<a class="card" href="/page/${p.id}">
  <span class="thumb"><img src="${imgUrl(p)}" alt="${esc(defaultVersion(p).altText)}" loading="lazy" width="300" height="400"></span>
  <span class="card-t">${esc(p.name)}</span>
  <span class="card-m">${esc(cat?.name || '')}${p.ages.map(a => ` <span class="badge">${esc(ageText(a))}</span>`).join('')}</span>
</a>`;
}

function grid(pages) {
  if (!pages.length) return `<p class="empty">No pages here yet. New pages are added every week.</p>`;
  return `<div class="grid">${pages.map(card).join('')}</div>`;
}

function crumbs(items) {
  return `<nav class="crumbs" aria-label="Breadcrumb"><ol>${items.map((it, i) =>
    i === items.length - 1 ? `<li aria-current="page">${esc(it[0])}</li>` : `<li><a href="${it[1]}">${esc(it[0])}</a></li>`
  ).join('')}</ol></nav>`;
}

// Structured data for the same trail that crumbs() shows. The last item has no
// link on screen, so it takes the page's own address.
function breadcrumbLd(items, origin, pageUrl) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, href], i) => ({
      '@type': 'ListItem', position: i + 1, name, item: href ? origin + href : pageUrl,
    })),
  };
}

function countByCategory(pages) {
  const m = new Map();
  for (const p of pages) m.set(p.category, (m.get(p.category) || 0) + 1);
  return m;
}

/* ---------------- pages ---------------- */

function renderHome(pages, url) {
  const counts = countByCategory(pages);
  const latest = [...pages].sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt))).slice(0, 12);
  const habitatTiles = HABITATS.map(h => {
    const n = CATEGORIES.filter(c => c.habitat === h.id).reduce((s, c) => s + (counts.get(c.id) || 0), 0);
    return `<a class="tile${n ? '' : ' soon'}" href="/habitat/${h.id}">
      <span class="tile-e" aria-hidden="true">${h.emoji}</span>
      <span class="tile-t">${esc(h.name)}</span>
      <span class="tile-m">${n ? `${n} page${n === 1 ? '' : 's'}` : 'Coming soon'}</span>
    </a>`;
  }).join('');
  const body = `
<section class="hero">
  <div class="wrap">
    <h1>${esc(SITE.tagline)}</h1>
    <p>${esc(SITE.blurb)}</p>
  </div>
</section>
<section class="wrap">
  <h2>Explore by habitat</h2>
  <div class="tiles">${habitatTiles}</div>
</section>
<section class="wrap">
  <h2>Newest pages</h2>
  ${grid(latest)}
</section>`;
  return layout({
    url, body,
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE.name, url: url.origin, potentialAction: { '@type': 'SearchAction', target: `${url.origin}/search?q={q}`, 'query-input': 'required name=q' } },
  });
}

function renderHabitat(pages, id, url) {
  const h = HAB_BY_ID.get(id);
  if (!h) return notFoundHtml(url);
  const counts = countByCategory(pages);
  const cats = CATEGORIES.filter(c => c.habitat === id);
  const tiles = cats.length ? `<div class="tiles">${cats.map(c => {
    const n = counts.get(c.id) || 0;
    return `<a class="tile${n ? '' : ' soon'}" href="/category/${c.id}">
      <span class="tile-t">${esc(c.name)}</span>
      <span class="tile-b">${esc(c.blurb)}</span>
      <span class="tile-m">${n ? `${n} page${n === 1 ? '' : 's'}` : 'Coming soon'}</span>
    </a>`;
  }).join('')}</div>` : `<p class="empty">Pages for this habitat are coming soon.</p>`;
  const trail = [['Home', '/'], [h.name, '']];
  const body = `<section class="wrap">
  ${crumbs(trail)}
  <h1>${h.emoji} ${esc(h.name)}</h1>
  <p class="lead">${esc(h.blurb)}</p>
  ${tiles}
</section>`;
  return layout({
    title: `${h.name} coloring pages`,
    description: `Free printable ${h.name.toLowerCase()} coloring pages with fun facts for kids. ${h.blurb}`,
    url, body,
    jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbLd(trail, url.origin, `${url.origin}/habitat/${id}`)] },
  });
}

function renderCategory(pages, id, url) {
  const c = CAT_BY_ID.get(id);
  if (!c) return notFoundHtml(url);
  const h = HAB_BY_ID.get(c.habitat);
  let list = pages.filter(p => p.category === id);
  const ages = [...new Set(list.flatMap(p => p.ages))].sort();
  const asked = url.searchParams.get('age') || '';
  const age = ageKey(asked) || asked;
  if (age) list = list.filter(p => p.ages.includes(age));
  const chips = ages.length > 1 ? `<div class="chips" role="group" aria-label="Filter by age">
    <a class="chip${age ? '' : ' on'}" href="/category/${id}">All ages</a>
    ${ages.map(a => `<a class="chip${a === age ? ' on' : ''}" href="/category/${id}?age=${encodeURIComponent(a)}">${esc(ageText(a))}</a>`).join('')}
  </div>` : '';
  const trail = [['Home', '/'], [h?.name || 'More', h ? `/habitat/${h.id}` : '/'], [c.name, '']];
  const body = `<section class="wrap">
  ${crumbs(trail)}
  <h1>${esc(c.name)}</h1>
  <p class="lead">${esc(c.blurb)}</p>
  ${chips}
  ${grid(list)}
</section>`;
  return layout({
    title: `${c.name} coloring pages`,
    description: `Free printable ${c.name.toLowerCase()} coloring pages, each with a kid-friendly fact sheet. ${c.blurb}`,
    url, body, canonical: `${url.origin}/category/${id}`,
    jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbLd(trail, url.origin, `${url.origin}/category/${id}`)] },
  });
}

function renderSearch(pages, url) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const results = words.length ? pages.filter(p => {
    const cat = CAT_BY_ID.get(p.category);
    const hay = [p.name, p.intro, cat?.name, HAB_BY_ID.get(cat?.habitat)?.name, ...(p.tags || [])].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  }) : [];
  const body = `<section class="wrap">
  <h1>${q ? `Results for “${esc(q)}”` : 'Search'}</h1>
  ${q ? `<p class="lead">${results.length} page${results.length === 1 ? '' : 's'} found.</p>${grid(results)}` : '<p class="lead">Type an animal, plant or place in the search box.</p>'}
</section>`;
  return layout({ title: q ? `Search: ${q}` : 'Search', url, body });
}

async function renderPage(env, ctx, id, url) {
  const p = await getPage(env, id);
  if (!p) return notFound(url);
  const c = CAT_BY_ID.get(p.category);
  const h = c && HAB_BY_ID.get(c.habitat);
  const index = await getIndex(env, ctx);
  const more = index.filter(x => x.category === p.category && x.id !== p.id).slice(0, 4);
  const facts = FACT_FIELDS.filter(([k]) => p.facts[k]).map(([k, label]) =>
    `<div class="fact fact-${k}"><h3>${esc(label)}</h3><p>${esc(p.facts[k])}</p></div>`).join('');
  const pageUrl = `${url.origin}/page/${p.id}`;
  // Everything on the page that differs between age versions. app.js swaps these.
  const versions = p.versions.map(v => ({
    key: v.key,
    age: v.ver ? ageText(v.key) : p.age,
    alt: v.altText,
    img: imgUrl(p, v),
    svg: fileUrl(p, v, 'art.svg'),
    sample: v.hasSample ? fileUrl(p, v, 'sample.webp') : '',
    print: `/page/${p.id}/print${v.ver ? `?age=${v.ver}` : ''}`,
    pin: 'https://www.pinterest.com/pin/create/button/'
      + `?url=${encodeURIComponent(pageUrl)}`
      + `&media=${encodeURIComponent(url.origin + pinUrl(p, v))}`
      + `&description=${encodeURIComponent(`${p.name} coloring page and facts for kids`)}`,
    file: v.ver ? `${p.id}-ages-${v.ver}` : p.id,
  }));
  const shown = versions[p.versions.indexOf(pickVersion(p, url))];
  const both = p.versions.length > 1;
  const pageData = {
    id: p.id, name: p.name, intro: p.intro,
    category: c?.name || '', habitat: h?.name || '',
    facts: FACT_FIELDS.filter(([k]) => p.facts[k]).map(([k, label]) => [k, label, p.facts[k]]),
    site: SITE.name, siteUrl: SITE.domain,
    current: shown.key, versions,
  };
  const switcher = both ? `<div class="ver-switch" role="group" aria-label="Choose an age version">${p.versions.map(v =>
    `<button type="button" data-ver="${v.key}" aria-pressed="${v.key === shown.key}">${esc(`${ageText(v.key)} (${AGE_BY_KEY.get(v.key).level})`)}</button>`).join('')}</div>` : '';
  const sample = versions.some(v => v.sample) ? `<figure class="sample" id="sample"${shown.sample ? '' : ' hidden'}>
        <img${shown.sample ? ` src="${shown.sample}"` : ''} alt="${esc(`Colored example: ${shown.alt}`)}" width="600" height="800">
        <figcaption>Colored example</figcaption>
      </figure>` : '';
  const trail = [['Home', '/'], ...(h ? [[h.name, `/habitat/${h.id}`]] : []), ...(c ? [[c.name, `/category/${c.id}`]] : []), [p.name, '']];
  const body = `<article class="wrap page">
  ${crumbs(trail)}
  <div class="page-grid">
    <div class="page-art">
      ${switcher}
      <div class="art-box" id="art-box">
        <img src="${shown.img}" alt="${esc(shown.alt)}" width="600" height="800">
      </div>
      ${sample}
      <div class="actions">
        <button class="btn primary" id="dl" type="button">⬇️ Download PDF <small>(fact sheet + coloring page)</small></button>
        <button class="btn" id="png" type="button">🖼️ Download PNG</button>
        <a class="btn" id="print" href="${shown.print}" target="_blank" rel="noopener">🖨️ Print</a>
        <button class="btn" id="paint" type="button">🎨 Color it on screen</button>
        <a class="btn" id="pin" href="${esc(shown.pin)}" target="_blank" rel="noopener">📌 Save to Pinterest</a>
      </div>
      <p class="status" id="status" role="status" aria-live="polite"></p>
    </div>
    <div class="page-facts">
      <h1>${esc(p.name)}</h1>
      <p class="meta">${esc(c?.name || '')}${shown.age ? `${c ? ' · ' : ''}<span id="age">${esc(shown.age)}</span>` : ''}</p>
      ${p.intro ? `<p class="lead">${esc(p.intro)}</p>` : ''}
      ${both ? '<p>Available in an easy version for ages 4–6 and a detailed version for ages 6–8.</p>' : ''}
      <div class="facts">${facts}</div>
    </div>
  </div>
  <section id="painter" class="painter" hidden aria-label="Color on screen"></section>
  ${more.length ? `<section class="more"><h2>More ${esc(c?.name || 'pages')}</h2>${grid(more)}</section>` : ''}
</article>
<script type="application/json" id="page-data">${JSON.stringify(pageData).replace(/</g, '\\u003c')}</script>`;
  return html(layout({
    title: `${p.name} coloring page and facts`,
    description: (p.intro || `Free printable ${p.name} coloring page with fun facts for kids.`).slice(0, 160),
    url, body, image: pinUrl(p), imageAlt: defaultVersion(p).altText, canonical: pageUrl,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'LearningResource', name: `${p.name} coloring page and facts`,
          description: p.intro, learningResourceType: 'Coloring page', educationalLevel: both ? p.versions.map(v => `Ages ${v.key}`) : p.age || 'Ages 4-8',
          isAccessibleForFree: true, image: url.origin + imgUrl(p), url: pageUrl,
        },
        breadcrumbLd(trail, url.origin, pageUrl),
      ],
    },
  }));
}

/* ---------------- print view ---------------- */

// True when the drawing is wider than it is tall (viewBox, else width/height).
function isLandscape(svgText) {
  const tag = svgText.match(/<svg\b[^>]*>/i)?.[0] || '';
  const attr = n => tag.match(new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`))?.[1] || '';
  const vb = attr('viewBox').trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return vb[2] > vb[3];
  return (parseFloat(attr('width')) || 1000) > (parseFloat(attr('height')) || 1000);
}

async function renderPrint(env, id, url) {
  const p = await getPage(env, id);
  const v = p && pickVersion(p, url);
  const file = v && await (v.ver ? studio(env).getFile(id, 'art.svg', v.ver) : studio(env).getFile(id, 'art.svg'));
  if (!file || !file.body) return notFound(url);
  const orientation = isLandscape(await new Response(file.body).text()) ? 'landscape' : 'portrait';
  const src = fileUrl(p, v, 'art.svg');
  return html(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(p.name)} | ${esc(SITE.name)}</title>
<style>
@page { size: A4 ${orientation}; margin: 10mm; }
html, body { margin: 0; padding: 0; height: 100%; background: #fff; color: #333; }
body { display: flex; flex-direction: column; overflow: hidden; font: 10pt system-ui, sans-serif; text-align: center; }
img { flex: 1 1 0; min-height: 0; width: 100%; object-fit: contain; }
p { margin: 2mm 0 0; }
</style>
</head>
<body>
<img id="art" src="${src}" alt="${esc(v.altText)}">
<p>${esc(p.name)} · ${esc(SITE.domain)}</p>
<script>
const art = document.getElementById('art');
if (art.complete && art.naturalWidth) window.print();
else art.addEventListener('load', () => window.print(), { once: true });
</script>
</body>
</html>`);
}

function renderSitemap(pages, url) {
  const o = url.origin;
  const counts = countByCategory(pages);
  const urls = [
    `${o}/`,
    ...HABITATS.map(h => `${o}/habitat/${h.id}`),
    ...CATEGORIES.filter(c => counts.get(c.id)).map(c => `${o}/category/${c.id}`),
  ].map(u => `<url><loc>${esc(u)}</loc></url>`);
  for (const p of pages) {
    const lm = p.publishedAt ? `<lastmod>${esc(String(p.publishedAt).slice(0, 10))}</lastmod>` : '';
    urls.push(`<url><loc>${esc(`${o}/page/${p.id}`)}</loc>${lm}</url>`);
  }
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}

function notFoundHtml(url) {
  return layout({ title: 'Page not found', url, body: `<section class="wrap narrow"><h1>We couldn’t find that page</h1><p>It may not be published yet. <a href="/">Go to the home page</a> or try the search box.</p></section>` });
}
function notFound(url) { return html(notFoundHtml(url), 404); }
