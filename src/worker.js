// Rangoo — public website (Cloudflare Worker)
// This Worker has NO database or storage bindings, so it cannot write anything.
// It reads published pages through a service binding (env.STUDIO) to the Studio
// Worker's private read-only entrypoint "PublicReader", which only offers:
//   listPublished()      -> [{ id, data, updated_at }]   (published pages only)
//   listCategories()     -> [{ id, name, group, blurb, order }]   (visible, with published pages)
//   getPage(id)          -> { id, data, updated_at } | null   (published only)
//   getFile(id, name)    -> { body, contentType } | null  (art.svg, preview.webp, pin.webp, pin.jpg,
//                           sample.webp; the Studio resolves where legacy files live)
// All writes happen only in the Studio.

import { SITE, HABITATS, SEASONAL, MORE, THEME_EMOJI, AGES, FACT_FIELDS, FALLBACK_CATEGORIES } from './catalog.js';

const PUBLIC_FILES = { 'art.svg': 'image/svg+xml', 'preview.webp': 'image/webp', 'pin.webp': 'image/webp', 'pin.jpg': 'image/jpeg', 'sample.webp': 'image/webp' };
const INDEX_TTL = 300; // seconds the list of published pages and categories is cached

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
      if (path === '/feeds/pinterest/index.json') return renderBoards(await getIndex(env, ctx), url);

      let m;
      if ((m = path.match(/^\/habitat\/([a-z0-9-]+)$/))) return renderGroup(await getIndex(env, ctx), m[1], url);
      if ((m = path.match(/^\/category\/([a-z0-9-]+)$/))) return renderCategory(await getIndex(env, ctx), m[1], url);
      if ((m = path.match(/^\/theme\/([a-z0-9-]+)$/))) return renderTheme(await getIndex(env, ctx), m[1], url);
      if ((m = path.match(/^\/page\/([a-z0-9-]+)(\/print)?$/))) {
        // Pages used to have age versions picked with ?age=; those links go to the one page.
        if (url.searchParams.has('age')) return Response.redirect(url.origin + path, 301);
        return m[2] ? await renderPrint(env, ctx, m[1], url) : await renderPage(env, ctx, m[1], url);
      }
      if ((m = path.match(/^\/files\/([a-z0-9-]+)\/([a-z.]+)$/))) return await serveFile(env, ctx, m[1], m[2], request);
      if ((m = path.match(/^\/feeds\/pinterest\/([a-z0-9-]+)\.xml$/))) return renderFeed(await getIndex(env, ctx), m[1], url);

      return notFound(url);
    } catch (err) {
      console.error(err);
      return html(layout({ title: 'Something went wrong', url, body: `<section class="wrap narrow"><h1>Something went wrong</h1><p>Please try again in a minute.</p></section>` }), 500);
    }
  },
};

/* ---------------- data ---------------- */

let memIndex = null; // { at, data: { pages, categories } }

function isPublished(d) {
  return d && (d.published === true || String(d.status || '').toLowerCase() === 'published');
}

function titleize(slug) {
  return slug.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

function slugify(v) {
  return str(v).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const GROUPS = [...HABITATS, SEASONAL, MORE];
const GROUP_BY_ID = new Map(GROUPS.map(g => [g.id, g]));
const AGE_BY_KEY = new Map(AGES.map(a => [a.key, a]));
const FALLBACK_BY_ID = new Map(FALLBACK_CATEGORIES.map(c => [c.id, c]));
const SEASON_RE = /seasonal|holiday|christmas|gingerbread|halloween|diwali|easter|thanksgiving|hanukkah|valentine|new-year|(^|-)(holi|eid)(-|$)/;

// "Ages 4-6", "4–6" and "4-6" are all the key "4-6". Anything else is ''.
function ageKey(value) {
  const k = str(value).replace(/^ages?\s*/i, '').replace(/\s*[-–—]\s*/g, '-').toLowerCase();
  if (k === 'adult') return 'adults';
  return AGE_BY_KEY.has(k) ? k : '';
}

function ageText(key) { return AGE_BY_KEY.get(key)?.label || ''; }

// Which group a Studio category belongs to: its own group name, else what its ID says.
function groupOf(c) {
  const g = slugify(c.group);
  if (g !== MORE.id && GROUP_BY_ID.has(g)) return g;
  if (SEASON_RE.test(g) || SEASON_RE.test(c.id)) return SEASONAL.id;
  return HABITATS.find(h => c.id === h.id || c.id.startsWith(h.id + '-'))?.id || MORE.id;
}

function toCategory(c) {
  const fallback = FALLBACK_BY_ID.get(c.id);
  return {
    id: c.id,
    name: str(c.name) || fallback?.name || titleize(c.id),
    blurb: str(c.blurb) || fallback?.blurb || '',
    group: groupOf(c),
    order: Number(c.order) || 0,
  };
}

// Turn a Studio record into what the site needs. Null if it has no public artwork.
function normalize(id, d, updatedAt, categoryIds) {
  let files = d.files || {}, altText = d.altText, sampleReviewed = d.sampleReviewed, legacyAge = d.defaultVersion;
  // Older records kept one artwork per age; the default version is the page's artwork now.
  if (d.versions && Object.keys(d.versions).length) {
    const ready = Object.keys(d.versions).filter(k => d.versions[k]?.ready === true);
    if (!ready.length) return null;
    legacyAge = ready.includes(d.defaultVersion) ? d.defaultVersion : ready[0];
    const v = d.versions[legacyAge];
    files = v.files || {};
    altText = v.altText;
    sampleReviewed = v.sampleReviewed;
  }
  const has = (key, name) => Boolean(files[key] || files[name]);

  const category = slugify(d.category || d.categoryId)
    || [...categoryIds].sort((a, b) => b.length - a.length).find(c => id.startsWith(c + '-'))
    || MORE.id;
  const rest = id.startsWith(category + '-') ? id.slice(category.length + 1) : id;
  const name = str(d.name || d.title || d.animal) || titleize(rest);
  const facts = d.facts && typeof d.facts === 'object' ? d.facts : {};
  const theme = str(d.theme).toLowerCase();
  return {
    id,
    name,
    category,
    categoryName: str(d.categoryName),
    age: ageKey(d.age) || ageKey(legacyAge),
    subject: str(d.subject),
    theme,
    themeSlug: slugify(theme),
    seoTitle: str(d.seoTitle),
    altText: str(altText) || `${name} coloring page`,
    hasPreview: has('preview', 'preview.webp'),
    hasPin: has('pin', 'pin.webp'),
    hasPinJpg: has('pinJpg', 'pin.jpg'),
    hasSample: has('sample', 'sample.webp') && sampleReviewed !== false,
    pinTitle: str(d.pinTitle),
    pinDescription: str(d.pinDescription),
    board: str(d.pinterestBoard),
    intro: str(facts.intro || d.intro),
    facts: Object.fromEntries(FACT_FIELDS.map(([k]) => [k, str(facts[k])])),
    version: String(d.publishedAt || updatedAt || '').replace(/[^0-9]/g, '').slice(0, 14),
    publishedAt: d.publishedAt || updatedAt || '',
    tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
  };
}

function str(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(' ');
  return String(v).trim();
}

// All published pages (light fields only) and the Studio's categories. Cached in memory
// and in the edge cache so busy days don't read every row from D1 on every visit.
async function getIndex(env, ctx) {
  const now = Date.now();
  if (env.LOCAL_DEV) return loadIndexFromDb(env);
  if (memIndex && now - memIndex.at < 60_000) return memIndex.data;

  const cache = caches.default;
  const key = new Request('https://cache.rangoo.internal/index-v4');
  const hit = await cache.match(key);
  if (hit) {
    const data = await hit.json();
    memIndex = { at: now, data };
    return data;
  }
  const data = await loadIndexFromDb(env);
  if (data.fallback) return data; // don't keep the stand-in category list around
  memIndex = { at: now, data };
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(data), {
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${INDEX_TTL}` },
  })));
  return data;
}

function studio(env) {
  if (!env.STUDIO) throw new Error('Service binding STUDIO not set');
  return env.STUDIO;
}

async function loadCategories(env) {
  try {
    const list = await studio(env).listCategories();
    if (!Array.isArray(list)) throw new Error('listCategories did not return a list');
    return { list: list.filter(c => c && /^[a-z0-9-]+$/.test(c.id)), fallback: false };
  } catch (err) {
    console.error('Using the built-in category list:', err);
    return { list: FALLBACK_CATEGORIES, fallback: true };
  }
}

async function loadIndexFromDb(env) {
  const [rows, cats] = await Promise.all([studio(env).listPublished(), loadCategories(env)]);
  const categories = cats.list.map(toCategory).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const ids = new Set([...categories.map(c => c.id), ...FALLBACK_BY_ID.keys()]);
  const pages = [];
  for (const r of rows || []) {
    const d = typeof r.data === 'string' ? safeJson(r.data) : r.data;
    if (!d || !isPublished(d) || !/^[a-z0-9-]+$/.test(r.id)) continue;
    const p = normalize(r.id, d, r.updated_at, ids);
    if (!p) continue;
    const { facts, ...light } = p;
    pages.push({ ...light, intro: p.intro.slice(0, 220) });
  }
  pages.sort((a, b) => a.name.localeCompare(b.name));
  return { pages, categories, fallback: cats.fallback };
}

function safeJson(t) { try { return JSON.parse(t); } catch { return null; } }

async function getPage(env, id, categories) {
  const r = await studio(env).getPage(id);
  if (!r) return null;
  const d = typeof r.data === 'string' ? safeJson(r.data) : r.data;
  if (!d || !isPublished(d)) return null;
  return normalize(id, d, r.updated_at, new Set([...categories.map(c => c.id), ...FALLBACK_BY_ID.keys()]));
}

/* ---------------- files (via the Studio) ---------------- */

async function serveFile(env, ctx, id, name, request) {
  const type = PUBLIC_FILES[name];
  if (!type) return new Response('Not found', { status: 404 });
  const params = new URL(request.url).searchParams;
  const cache = caches.default;
  const cacheKey = new Request(new URL(`/files/${id}/${name}?v=${params.get('v') || ''}`, request.url).toString());
  const hit = env.LOCAL_DEV ? null : await cache.match(cacheKey);
  if (hit) return hit;

  // The Studio only hands out files of published pages.
  const obj = await studio(env).getFile(id, name);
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

function fileUrl(p, name) {
  return `/files/${p.id}/${name}${p.version ? `?v=${p.version}` : ''}`;
}

function imgUrl(p) {
  return fileUrl(p, p.hasPreview ? 'preview.webp' : 'art.svg');
}

// The picture used for sharing. Never the colored sample.
function pinUrl(p) {
  return p.hasPinJpg ? fileUrl(p, 'pin.jpg') : p.hasPin ? fileUrl(p, 'pin.webp') : imgUrl(p);
}

// The page's full title: the Studio's SEO title when it has one, with the theme added if missing.
function pageTitle(p) {
  const theme = titleize(p.themeSlug);
  const lacksTheme = t => theme && !slugify(t).includes(p.themeSlug);
  if (p.seoTitle) return lacksTheme(p.seoTitle) ? `${theme} ${p.seoTitle}` : p.seoTitle;
  if (!theme) return `${p.name} Coloring Page + Fun Facts for Kids`;
  // "Polar bear (Christmas)" reads better as "Christmas Polar bear".
  const name = p.name.replace(/\s*\(([^)]*)\)$/, (all, inner) => (slugify(inner) === p.themeSlug ? '' : all));
  return `${lacksTheme(name) ? `${theme} ` : ''}${name} Coloring Page + Facts for Kids`;
}

function themeBadge(p) {
  if (!p.themeSlug) return '';
  return `<span class="badge theme"><span aria-hidden="true">${THEME_EMOJI[p.themeSlug] || '🎉'}</span> ${esc(titleize(p.themeSlug))}</span>`;
}

function ageBadge(p) {
  return p.age ? `<span class="badge">${esc(ageText(p.age))}</span>` : '';
}

function layout({ title, description, url, body, canonical, image, imageAlt, jsonLd, scripts = '' }) {
  const fullTitle = !title ? `${SITE.name}: ${SITE.tagline}` : title.includes(SITE.name) ? title : `${title} | ${SITE.name}`;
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
<link rel="stylesheet" href="/assets/style.css?v=12">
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
    <nav aria-label="Habitats">${[...HABITATS, SEASONAL].map(h => `<a href="/habitat/${h.id}">${esc(h.name)}</a>`).join('')}</nav>
  </div>
</footer>
<script src="/assets/app.js?v=13" defer></script>
${scripts}
</body>
</html>`;
}

function card(p) {
  return `<a class="card" href="/page/${p.id}">
  <span class="thumb"><img src="${imgUrl(p)}" alt="${esc(p.altText)}" loading="lazy" width="300" height="400"></span>
  <span class="card-t">${esc(p.name)}</span>
  <span class="card-m">${esc(p.categoryName)} ${ageBadge(p)} ${themeBadge(p)}</span>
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

// Pages with the category name the Studio uses now.
function named(data) {
  const byId = new Map(data.categories.map(c => [c.id, c]));
  const pages = data.pages.map(p => {
    const c = byId.get(p.category);
    return { ...p, categoryName: c?.name || p.categoryName || FALLBACK_BY_ID.get(p.category)?.name || (p.category === MORE.id ? '' : titleize(p.category)) };
  });
  return { pages, categories: data.categories, byId };
}

function countByCategory(pages) {
  const m = new Map();
  for (const p of pages) m.set(p.category, (m.get(p.category) || 0) + 1);
  return m;
}

function countText(n) { return n ? `${n} page${n === 1 ? '' : 's'}` : 'Coming soon'; }

function newest(pages) {
  return [...pages].sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
}

// Themes that have published pages, biggest first.
function themesOf(pages) {
  const m = new Map();
  for (const p of pages) if (p.themeSlug) m.set(p.themeSlug, (m.get(p.themeSlug) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// What a group holds: its categories, and for Seasonal / More the pages that reach it another way.
function groupContents(data, id) {
  const cats = data.categories.filter(c => c.group === id);
  const inCats = new Set(cats.map(c => c.id));
  // More also lists pages whose category is hidden or deleted.
  const loose = id === MORE.id ? data.pages.filter(p => !data.byId.has(p.category)) : [];
  const themes = id === SEASONAL.id ? themesOf(data.pages) : [];
  const pages = data.pages.filter(p => inCats.has(p.category) || loose.includes(p) || (id === SEASONAL.id && p.themeSlug));
  // A category that only repeats a theme (Christmas and christmas) gets one tile, the theme's.
  const repeats = c => themes.some(([slug]) => slug === slugify(c.name) && data.pages.every(p => p.category !== c.id || p.themeSlug === slug));
  return { cats: cats.filter(c => !repeats(c)), loose, themes, pages };
}

function categoryTile(c, n) {
  return `<a class="tile${n ? '' : ' soon'}" href="/category/${c.id}">
      <span class="tile-t">${esc(c.name)}</span>
      <span class="tile-b">${esc(c.blurb)}</span>
      <span class="tile-m">${countText(n)}</span>
    </a>`;
}

function themeTile([slug, n]) {
  return `<a class="tile" href="/theme/${slug}">
      <span class="tile-e" aria-hidden="true">${THEME_EMOJI[slug] || '🎉'}</span>
      <span class="tile-t">${esc(titleize(slug))}</span>
      <span class="tile-m">${countText(n)}</span>
    </a>`;
}

// ?age= filter chips for category and theme pages.
function ageFilter(list, base, url) {
  const ages = AGES.map(a => a.key).filter(k => list.some(p => p.age === k));
  const age = ageKey(url.searchParams.get('age'));
  const chips = ages.length > 1 || age ? `<div class="chips" role="group" aria-label="Filter by age">
    <a class="chip${age ? '' : ' on'}" href="${base}">All ages</a>
    ${ages.map(a => `<a class="chip${a === age ? ' on' : ''}" href="${base}?age=${a}">${esc(ageText(a))}</a>`).join('')}
  </div>` : '';
  return { chips, list: age ? list.filter(p => p.age === age) : list };
}

/* ---------------- pages ---------------- */

function renderHome(index, url) {
  const data = named(index);
  const counts = countByCategory(data.pages);
  const groupTile = g => {
    const n = groupContents(data, g.id).pages.length;
    return `<a class="tile${n ? '' : ' soon'}" href="/habitat/${g.id}">
      <span class="tile-e" aria-hidden="true">${g.emoji}</span>
      <span class="tile-t">${esc(g.name)}</span>
      <span class="tile-m">${countText(n)}</span>
    </a>`;
  };
  const extra = groupContents(data, MORE.id).pages.length ? groupTile(MORE) : '';
  const habitats = `<section class="wrap">
  <h2>Explore by habitat</h2>
  <div class="tiles">${HABITATS.map(groupTile).join('')}${extra}</div>
</section>`;
  const s = groupContents(data, SEASONAL.id);
  const seasonal = s.pages.length ? `<section class="wrap">
  <h2><a href="/habitat/${SEASONAL.id}">${SEASONAL.emoji} ${esc(SEASONAL.name)}</a></h2>
  <p class="lead">${esc(SEASONAL.blurb)}</p>
  <div class="tiles">${s.themes.map(themeTile).join('')}${s.cats.map(c => categoryTile(c, counts.get(c.id) || 0)).join('')}</div>
</section>` : '';
  const december = new Date().getUTCMonth() === 11;
  const body = `
<section class="hero">
  <div class="wrap">
    <h1>${esc(SITE.tagline)}</h1>
    <p>${esc(SITE.blurb)}</p>
  </div>
</section>
${december ? seasonal + habitats : habitats + seasonal}
<section class="wrap">
  <h2>Newest pages</h2>
  ${grid(newest(data.pages).slice(0, 12))}
</section>`;
  return layout({
    url, body,
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE.name, url: url.origin, potentialAction: { '@type': 'SearchAction', target: `${url.origin}/search?q={q}`, 'query-input': 'required name=q' } },
  });
}

function renderGroup(index, id, url) {
  const g = GROUP_BY_ID.get(id);
  if (!g) return notFound(url);
  const data = named(index);
  const counts = countByCategory(data.pages);
  const { cats, loose, themes, pages } = groupContents(data, id);
  const tiles = themes.map(themeTile).join('') + cats.map(c => categoryTile(c, counts.get(c.id) || 0)).join('');
  const trail = [['Home', '/'], [g.name, '']];
  const body = `<section class="wrap">
  ${crumbs(trail)}
  <h1>${g.emoji} ${esc(g.name)}</h1>
  <p class="lead">${esc(g.blurb)}</p>
  ${tiles ? `<div class="tiles">${tiles}</div>` : ''}
  ${loose.length ? `${tiles ? '<h2>More pages</h2>' : ''}${grid(loose)}` : ''}
  ${!pages.length && !tiles ? `<p class="empty">${id === SEASONAL.id ? 'Holiday pages are coming soon.' : 'Pages for this habitat are coming soon.'}</p>` : ''}
</section>`;
  const lower = g.name.toLowerCase();
  return html(layout({
    title: `${g.name} coloring pages`,
    description: id === SEASONAL.id ? `${g.blurb}. Free to print.` : `Free printable ${lower} coloring pages with fun facts for kids. ${g.blurb}`,
    url, body,
    jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbLd(trail, url.origin, `${url.origin}/habitat/${id}`)] },
  }));
}

function renderCategory(index, id, url) {
  const data = named(index);
  const c = data.byId.get(id);
  if (!c) {
    // Hidden or deleted in the Studio: its published pages are listed under More.
    if (data.pages.some(p => p.category === id)) return Response.redirect(`${url.origin}/habitat/${MORE.id}`, 302);
    return notFound(url);
  }
  const g = GROUP_BY_ID.get(c.group);
  const { chips, list } = ageFilter(data.pages.filter(p => p.category === id), `/category/${id}`, url);
  const trail = [['Home', '/'], [g.name, `/habitat/${g.id}`], [c.name, '']];
  const body = `<section class="wrap">
  ${crumbs(trail)}
  <h1>${esc(c.name)}</h1>
  <p class="lead">${esc(c.blurb)}</p>
  ${chips}
  ${grid(list)}
</section>`;
  return html(layout({
    title: `${c.name} coloring pages`,
    description: `Free printable ${c.name.toLowerCase()} coloring pages, each with a kid-friendly fact sheet. ${c.blurb}`,
    url, body, canonical: `${url.origin}/category/${id}`,
    jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbLd(trail, url.origin, `${url.origin}/category/${id}`)] },
  }));
}

function renderTheme(index, slug, url) {
  const data = named(index);
  const all = data.pages.filter(p => p.themeSlug === slug);
  if (!all.length) return notFound(url);
  const name = titleize(slug);
  const { chips, list } = ageFilter(all, `/theme/${slug}`, url);
  const trail = [['Home', '/'], [SEASONAL.name, `/habitat/${SEASONAL.id}`], [name, '']];
  const body = `<section class="wrap">
  ${crumbs(trail)}
  <h1>${THEME_EMOJI[slug] || '🎉'} ${esc(name)} coloring pages</h1>
  <p class="lead">Free ${esc(name)} coloring pages, each with fun facts for kids.</p>
  ${chips}
  ${grid(list)}
</section>`;
  return html(layout({
    title: `${name} coloring pages`,
    description: `Free printable ${name} coloring pages with fun facts for kids.`,
    url, body, canonical: `${url.origin}/theme/${slug}`,
    jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbLd(trail, url.origin, `${url.origin}/theme/${slug}`)] },
  }));
}

function renderSearch(index, url) {
  const data = named(index);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const results = words.length ? data.pages.filter(p => {
    const group = GROUP_BY_ID.get(data.byId.get(p.category)?.group);
    const hay = [p.name, p.seoTitle, p.subject, p.theme, p.intro, p.categoryName, group?.name, ...(p.tags || [])].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  }) : [];
  const body = `<section class="wrap">
  <h1>${q ? `Results for “${esc(q)}”` : 'Search'}</h1>
  ${q ? `<p class="lead">${results.length} page${results.length === 1 ? '' : 's'} found.</p>${grid(results)}` : '<p class="lead">Type an animal, plant or place in the search box.</p>'}
</section>`;
  return layout({ title: q ? `Search: ${q}` : 'Search', url, body });
}

async function renderPage(env, ctx, id, url) {
  const data = named(await getIndex(env, ctx));
  const p = await getPage(env, id, data.categories);
  if (!p) return notFound(url);
  const c = data.byId.get(p.category);
  const g = GROUP_BY_ID.get(c ? c.group : MORE.id);
  const categoryName = c?.name || p.categoryName || FALLBACK_BY_ID.get(p.category)?.name || '';
  const more = data.pages.filter(x => x.category === p.category && x.id !== p.id).slice(0, 4);
  const facts = FACT_FIELDS.filter(([k]) => p.facts[k]).map(([k, label]) =>
    `<div class="fact fact-${k}"><h3>${esc(label)}</h3><p>${esc(p.facts[k])}</p></div>`).join('');
  const pageUrl = `${url.origin}/page/${p.id}`;
  const title = pageTitle(p);
  const heading = title.replace(/\s*coloring page(\s*\+.*)?$/i, '') || title;
  const sample = p.hasSample ? fileUrl(p, 'sample.webp') : '';
  const sampleAlt = `Colored example: ${p.altText}`;
  const pinText = [p.pinTitle, p.pinDescription].filter(Boolean).join('. ') || `${p.name} coloring page and facts for kids`;
  const pinLink = 'https://www.pinterest.com/pin/create/button/'
    + `?url=${encodeURIComponent(pageUrl)}`
    + `&media=${encodeURIComponent(url.origin + pinUrl(p))}`
    + `&description=${encodeURIComponent(pinText.slice(0, 500))}`;
  const pageData = {
    id: p.id, name: p.name, intro: p.intro,
    category: categoryName, habitat: c && g.id !== MORE.id ? g.name : '',
    facts: FACT_FIELDS.filter(([k]) => p.facts[k]).map(([k, label]) => [k, label, p.facts[k]]),
    site: SITE.name, siteUrl: SITE.domain,
    age: ageText(p.age), svg: fileUrl(p, 'art.svg'), sample,
  };
  const sampleCard = sample ? `<figure class="sample" id="sample">
        <button type="button" class="sample-zoom" aria-haspopup="dialog" aria-label="Enlarge the colored example">
          <img src="${sample}" alt="${esc(sampleAlt)}" width="600" height="800">
        </button>
        <figcaption>Colored example</figcaption>
      </figure>
      <dialog class="sample-dlg" id="sample-dlg" aria-label="Colored example">
        <form method="dialog"><button class="btn" autofocus>✕ Close</button></form>
        <img src="${sample}" alt="${esc(sampleAlt)}">
      </dialog>` : '';
  const trail = [
    ['Home', '/'],
    [g.name, `/habitat/${g.id}`],
    ...(c ? [[c.name, `/category/${c.id}`]] : []),
    [p.name, ''],
  ];
  const theme = p.themeSlug ? `<a class="badge-link" href="/theme/${p.themeSlug}">${themeBadge(p)}</a>` : '';
  const body = `<article class="wrap page">
  ${crumbs(trail)}
  <div class="page-grid">
    <div class="page-art">
      <div class="art-box" id="art-box">
        <img src="${imgUrl(p)}" alt="${esc(p.altText)}" width="600" height="800">
      </div>
      ${sampleCard}
      <div class="actions">
        <button class="btn primary" id="dl" type="button">⬇️ Download PDF <small>(fact sheet + coloring page)</small></button>
        <button class="btn" id="png" type="button">🖼️ Download PNG</button>
        <a class="btn" id="print" href="/page/${p.id}/print" target="_blank" rel="noopener">🖨️ Print</a>
        <button class="btn" id="paint" type="button" aria-haspopup="dialog">🎨 Color it on screen</button>
        <a class="btn" id="pin" href="${esc(pinLink)}" target="_blank" rel="noopener">📌 Save to Pinterest</a>
      </div>
      <p class="status" id="status" role="status" aria-live="polite"></p>
    </div>
    <div class="page-facts">
      <h1>${esc(heading)}</h1>
      <p class="meta">${esc(categoryName)} ${ageBadge(p)} ${theme}</p>
      ${p.intro ? `<p class="lead">${esc(p.intro)}</p>` : ''}
      <div class="facts">${facts}</div>
    </div>
  </div>
  ${more.length ? `<section class="more"><h2>More ${esc(categoryName || 'pages')}</h2>${grid(more)}</section>` : ''}
</article>
<script type="application/json" id="page-data">${JSON.stringify(pageData).replace(/</g, '\\u003c')}</script>`;
  return html(layout({
    title,
    description: (p.intro || `Free printable ${p.name} coloring page with fun facts for kids.`).slice(0, 160),
    url, body, image: pinUrl(p), imageAlt: p.altText, canonical: pageUrl,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'LearningResource', name: title,
          description: p.intro, learningResourceType: 'Coloring page',
          ...(p.age ? { educationalLevel: ageText(p.age) } : {}),
          about: { '@type': 'Thing', name: p.subject || p.name },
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

async function renderPrint(env, ctx, id, url) {
  const p = await getPage(env, id, (await getIndex(env, ctx)).categories);
  const file = p && await studio(env).getFile(id, 'art.svg');
  if (!file || !file.body) return notFound(url);
  const orientation = isLandscape(await new Response(file.body).text()) ? 'landscape' : 'portrait';
  const src = fileUrl(p, 'art.svg');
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
<img id="art" src="${src}" alt="${esc(p.altText)}">
<p>${esc(p.name)} · ${esc(SITE.domain)}</p>
<script>
const art = document.getElementById('art');
if (art.complete && art.naturalWidth) window.print();
else art.addEventListener('load', () => window.print(), { once: true });
</script>
</body>
</html>`);
}

function xml(body, type = 'application/xml') {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
    headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'public, max-age=3600' },
  });
}

function renderSitemap(index, url) {
  const data = named(index);
  const o = url.origin;
  const counts = countByCategory(data.pages);
  const urls = [
    `${o}/`,
    ...HABITATS.map(h => `${o}/habitat/${h.id}`),
    ...(groupContents(data, SEASONAL.id).pages.length ? [`${o}/habitat/${SEASONAL.id}`] : []),
    ...data.categories.filter(c => counts.get(c.id)).map(c => `${o}/category/${c.id}`),
    ...themesOf(data.pages).map(([slug]) => `${o}/theme/${slug}`),
  ].map(u => `<url><loc>${esc(u)}</loc></url>`);
  for (const p of data.pages) {
    const lm = p.publishedAt ? `<lastmod>${esc(String(p.publishedAt).slice(0, 10))}</lastmod>` : '';
    urls.push(`<url><loc>${esc(`${o}/page/${p.id}`)}</loc>${lm}</url>`);
  }
  return xml(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
}

/* ---------------- Pinterest feeds ---------------- */

// Boards named on published pages. A page is in its board's feed once it has a pin.jpg.
function boardsOf(pages) {
  const m = new Map();
  for (const p of pages) {
    const slug = slugify(p.board);
    if (!slug) continue;
    if (!m.has(slug)) m.set(slug, { slug, name: p.board, pages: [] });
    if (p.hasPinJpg) m.get(slug).pages.push(p);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function renderBoards(index, url) {
  const boards = boardsOf(index.pages).map(b => ({
    name: b.name, slug: b.slug, feed: `${url.origin}/feeds/pinterest/${b.slug}.xml`, pins: b.pages.length,
  }));
  return Response.json({ boards }, { headers: { 'cache-control': 'public, max-age=3600' } });
}

function renderFeed(index, slug, url) {
  const board = boardsOf(index.pages).find(b => b.slug === slug);
  if (!board) return new Response('Not found', { status: 404 });
  const items = newest(board.pages).slice(0, 200).map(p => {
    const link = `${url.origin}/page/${p.id}`;
    const image = url.origin + fileUrl(p, 'pin.jpg');
    const date = new Date(p.publishedAt);
    return `<item>
<title>${esc(p.pinTitle || pageTitle(p))}</title>
<link>${esc(link)}</link>
<guid isPermaLink="true">${esc(link)}</guid>
<description>${esc(p.pinDescription || p.intro || p.altText)}</description>
${p.publishedAt && !isNaN(date) ? `<pubDate>${date.toUTCString()}</pubDate>\n` : ''}<enclosure url="${esc(image)}" length="0" type="image/jpeg"/>
<media:content url="${esc(image)}" medium="image" type="image/jpeg"/>
</item>`;
  }).join('\n');
  return xml(`<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
<channel>
<title>${esc(`${board.name} | ${SITE.name}`)}</title>
<link>${esc(url.origin)}</link>
<description>${esc(`${board.name}: coloring pages from ${SITE.name}`)}</description>
${items}
</channel>
</rss>`, 'application/rss+xml');
}

function notFoundHtml(url) {
  return layout({ title: 'Page not found', url, body: `<section class="wrap narrow"><h1>We couldn’t find that page</h1><p>It may not be published yet. <a href="/">Go to the home page</a> or try the search box.</p></section>` });
}
function notFound(url) { return html(notFoundHtml(url), 404); }
