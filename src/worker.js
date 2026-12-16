// Rangoo — public website (Cloudflare Worker)
// This Worker has NO database or storage bindings, so it cannot write anything.
// It reads published pages through a service binding (env.STUDIO) to the Studio
// Worker's private read-only entrypoint "PublicReader", which only offers:
//   listPublished()      -> [{ id, data, updated_at }]   (published pages only)
//   listCategories()     -> [{ id, name, group, blurb, order }]   (visible, with published pages)
//   getPage(id)          -> { id, data, updated_at } | null   (published only)
//   getFile(id, name)    -> { body, contentType } | null  (art.svg, preview.webp, pin.webp, pin.jpg,
//                           sample.webp; the Studio resolves where legacy files live)
//   lastUpdated()        -> when a published page last changed
// All writes happen only in the Studio.

import { SITE, HABITATS, THEMES, MORE, THEME_EMOJI, FACT_FIELDS, FACT_CARDS, EXTRA_FACTS, ANIMAL_EMOJI, THING_EMOJI, TINTS } from './catalog.js';
import { colourGroups, findsOf } from './sheet-data.js';

const PUBLIC_FILES = { 'art.svg': 'image/svg+xml', 'preview.webp': 'image/webp', 'pin.webp': 'image/webp', 'pin.jpg': 'image/jpeg', 'sample.webp': 'image/webp' };
const INDEX_TTL = 300; // seconds the list of published pages and categories is cached at most

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });

      // Ages are not shown any more: old age addresses still lead somewhere.
      if (/^\/ages?(\/|$)/.test(path)) return Response.redirect(url.origin + '/', 301);
      if (url.searchParams.has('age')) {
        const to = new URL(url); to.searchParams.delete('age');
        return Response.redirect(to.href, 301);
      }
      if (path === '/') return html(renderHome(await getIndex(env, ctx), url));
      if (path === '/robots.txt') return text(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`);
      if (path === '/sitemap.xml') return renderSitemap(await getIndex(env, ctx), url);
      if (path === '/search') return renderSearch(await getIndex(env, ctx), url);
      if (Object.hasOwn(TEXT_PAGES, path)) { await getIndex(env, ctx); return html(TEXT_PAGES[path](url)); }
      if (path === '/find') return redirectToNumber(url);
      if (path === '/feeds/pinterest/bulk.csv') return renderBulkCsv(await getIndex(env, ctx), url);
      if (path === '/feeds/pinterest/index.json') return renderBoards(await getIndex(env, ctx), url);

      let m;
      if ((m = path.match(/^\/(\d{1,7})$/))) return renderNumber(await getIndex(env, ctx), Number(m[1]), url);
      if ((m = path.match(/^\/habitat\/([a-z0-9-]+)$/))) return renderGroup(await getIndex(env, ctx), m[1], url);
      if ((m = path.match(/^\/category\/([a-z0-9-]+)$/))) return renderCategory(await getIndex(env, ctx), m[1], url);
      // a season is listed once, as a category: old theme addresses lead there
      if ((m = path.match(/^\/theme\/([a-z0-9-]+)$/))) return Response.redirect(`${url.origin}/category/${m[1]}${url.search}`, 301);
      if ((m = path.match(/^\/page\/([a-z0-9-]+)(\/print)?$/))) {
        return m[2] ? await renderPrint(env, ctx, m[1], url) : await renderPage(env, ctx, m[1], url);
      }
      if ((m = path.match(/^\/files\/([a-z0-9-]+)\/([a-z.]+)$/))) return await serveFile(env, ctx, m[1], m[2], request);
      if ((m = path.match(/^\/feed\/([a-z0-9-]+)\.xml$/))) return await renderRss(env, await getIndex(env, ctx), m[1], url);
      if ((m = path.match(/^\/feeds\/pinterest\/([a-z0-9-]+)\.xml$/))) return renderFeed(await getIndex(env, ctx), m[1], url);

      return notFound(url);
    } catch (err) {
      console.error(err);
      return html(layout({ title: 'Something went wrong', url, body: `<section class="wrap narrow"><h1>Something went wrong</h1><p>Please try again in a minute.</p></section>` }), 500);
    }
  },
};

// Plain pages of text, linked from every footer.
const TEXT_PAGES = {
  '/about': (url) => renderAbout(url),
  '/contact': (url) => renderContact(url),
  '/privacy': (url) => renderPrivacy(url),
  '/terms': (url) => renderTerms(url),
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

const HABITAT_BY_ID = new Map(HABITATS.map(h => [h.id, h]));
const SEASON_RE = /seasonal|holiday|(^|-)themes?(-|$)|christmas|gingerbread|halloween|diwali|easter|thanksgiving|hanukkah|valentine|new-year|(^|-)(holi|eid)(-|$)/;

// The groups the current pages use, for the footer. Set whenever the index is read.
let navGroups = [];

// Which group a Studio category belongs to: its group name, else what its ID says.
function groupOf(c) {
  const g = slugify(c.group);
  if (g === MORE.id) return MORE.id;
  if (g === THEMES.id || SEASON_RE.test(g) || SEASON_RE.test(c.id)) return THEMES.id;
  if (g) return g;
  return HABITATS.find(h => c.id === h.id || c.id.startsWith(h.id + '-'))?.id || MORE.id;
}

function toCategory(c) {
  const group = groupOf(c);
  return {
    id: c.id,
    name: str(c.name) || titleize(c.id),
    blurb: str(c.blurb),
    group,
    groupName: str(c.group) || titleize(group),
    order: Number(c.order) || 0,
  };
}

function groupById(data, id) {
  if (id === THEMES.id) return THEMES;
  if (id === MORE.id) return MORE;
  if (HABITAT_BY_ID.has(id)) return HABITAT_BY_ID.get(id);
  const c = data.categories.find(x => x.group === id);
  return c ? { id, name: c.groupName, blurb: '', emoji: MORE.emoji } : null;
}

// Habitats that have pages: the known ones in their usual order, then any the Studio added.
function habitatGroups(data) {
  const ids = [...HABITATS.map(h => h.id), ...new Set(data.categories.map(c => c.group))];
  return [...new Set(ids)].filter(id => id !== THEMES.id && id !== MORE.id)
    .map(id => groupById(data, id)).filter(g => g && groupContents(data, g.id).pages.length);
}

// Turn a Studio record into what the site needs. PublicReader already gives one artwork.
function normalize(id, d, updatedAt, categoryIds) {
  const files = d.files || {};
  const has = (key, name) => Boolean(files[key] || files[name]);
  const category = slugify(d.category || d.categoryId)
    || [...categoryIds].sort((a, b) => b.length - a.length).find(c => id.startsWith(c + '-'))
    || MORE.id;
  const rest = id.startsWith(category + '-') ? id.slice(category.length + 1) : id;
  const name = str(d.name || d.title || d.animal) || titleize(rest);
  const facts = d.facts && typeof d.facts === 'object' ? d.facts : {};
  const theme = str(d.theme).toLowerCase();
  const picture = Number(d.picture_number);
  return {
    id,
    picture_number: Number.isInteger(picture) && picture > 0 ? picture : 0,
    name,
    category,
    categoryName: str(d.categoryName),
    subject: str(d.subject) || name.toLowerCase(),
    theme,
    themeSlug: slugify(theme),
    seoTitle: str(d.seoTitle),
    altText: str(d.altText) || `${name} coloring page`,
    metaDescription: str(d.metaDescription),
    hasPreview: has('preview', 'preview.webp'),
    hasPin: has('pin', 'pin.webp'),
    hasPinJpg: has('pinJpg', 'pin.jpg'),
    hasSample: has('sample', 'sample.webp') && d.sampleReviewed !== false,
    pinTitle: str(d.pinTitle),
    pinDescription: str(d.pinDescription),
    board: str(d.pinterestBoard),
    intro: str(facts.intro || d.intro),
    facts: Object.fromEntries(FACT_FIELDS.map(([k]) => [k, str(facts[k])])),
    activity: str(facts.activity),
    colours: colourGroups(list(facts.colors)),
    // saved by every change in the Studio, so new artwork gets a new address
    version: String(updatedAt || d.publishedAt || '').replace(/[^0-9]/g, '').slice(0, 14),
    publishedAt: d.publishedAt || updatedAt || '',
    tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
  };
}

// The Studio saves lists either as arrays or as one comma separated text.
function list(v) {
  return (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(Boolean);
}

function str(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(' ');
  return String(v).trim();
}

// All published pages (light fields only) and the Studio's categories. Cached in memory and in
// the edge cache, and rebuilt as soon as the Studio says a published page changed.
async function getIndex(env, ctx) {
  const data = await cachedIndex(env, ctx);
  navGroups = habitatGroups(named(data));
  if (groupContents(named(data), THEMES.id).pages.length) navGroups = [...navGroups, THEMES];
  return data;
}

async function cachedIndex(env, ctx) {
  if (env.LOCAL_DEV) return loadIndexFromDb(env);
  const now = Date.now();
  const stamp = await lastUpdated(env);
  if (memIndex && memIndex.stamp === stamp && now - memIndex.at < INDEX_TTL * 1000) return memIndex.data;

  // The stamp is part of the key: any different answer from the Studio means a fresh index.
  const cache = caches.default;
  const key = new Request(`https://cache.rangoo.internal/index-v7?u=${encodeURIComponent(stamp)}`);
  const hit = await cache.match(key);
  if (hit) {
    const data = await hit.json();
    memIndex = { at: now, stamp, data };
    return data;
  }
  const data = await loadIndexFromDb(env);
  if (data.derived) return data; // don't keep the stand-in category list around
  memIndex = { at: now, stamp, data };
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(data), {
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${INDEX_TTL}` },
  })));
  return data;
}

async function lastUpdated(env) {
  try { return String((await studio(env).lastUpdated()) || ''); }
  catch (err) { console.error('lastUpdated failed:', err); return ''; }
}

function studio(env) {
  if (!env.STUDIO) throw new Error('Service binding STUDIO not set');
  return env.STUDIO;
}

// The Studio's categories, or null when it cannot list them.
async function loadCategories(env) {
  try {
    const found = await studio(env).listCategories();
    if (!Array.isArray(found)) throw new Error('listCategories did not return a list');
    return found.filter(c => c && /^[a-z0-9-]+$/.test(c.id));
  } catch (err) {
    console.error('Deriving categories from the pages:', err);
    return null;
  }
}

// Stand-in for listCategories: the categories the published pages name.
function categoriesFromPages(pages) {
  const m = new Map();
  for (const p of pages) if (p.category !== MORE.id && !m.has(p.category)) m.set(p.category, { id: p.category, name: p.categoryName });
  return [...m.values()];
}

async function loadIndexFromDb(env) {
  const [rows, cats] = await Promise.all([studio(env).listPublished(), loadCategories(env)]);
  const ids = new Set((cats || []).map(c => c.id));
  const pages = [];
  for (const r of rows || []) {
    const d = typeof r.data === 'string' ? safeJson(r.data) : r.data;
    if (!d || !isPublished(d) || !/^[a-z0-9-]+$/.test(r.id)) continue;
    const { facts, colours, activity, ...light } = normalize(r.id, d, r.updated_at, ids);
    pages.push({ ...light, intro: light.intro.slice(0, 220) });
  }
  pages.sort((a, b) => a.name.localeCompare(b.name));
  const categories = (cats || categoriesFromPages(pages)).map(toCategory)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return { pages, categories, derived: !cats };
}

function safeJson(t) { try { return JSON.parse(t); } catch { return null; } }

async function getPage(env, id, categories) {
  const r = await studio(env).getPage(id);
  if (!r) return null;
  const d = typeof r.data === 'string' ? safeJson(r.data) : r.data;
  if (!d || !isPublished(d)) return null;
  const p = normalize(id, d, r.updated_at, new Set(categories.map(c => c.id)));
  // the checklist is worked out from the Studio's own fields, like its printed sheet
  return { ...p, record: { emoji: d.emoji, checklist: d.checklist, around: d.around, facts: d.facts, subjectType: d.subjectType, mainType: d.mainType, cardLines: d.cardLines, questions: d.questions, wowFirst: d.wowFirst } };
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
  // "Polar bear (Christmas)" reads better as "Christmas Polar bear".
  const name = p.name.replace(/\s*\(([^)]*)\)$/, (all, inner) => (slugify(inner) === p.themeSlug ? '' : all));
  return `${lacksTheme(name) ? `${theme} ` : ''}${name} Coloring Page + Fun Facts`;
}

// What the page is called on screen: the subject, with its theme where there is one.
function heading(p) {
  return pageTitle(p).replace(/\s*colou?ring page\b.*$/i, '').trim() || p.name;
}

function themeBadge(p) {
  if (!p.themeSlug) return '';
  return `<span class="badge theme"><span aria-hidden="true">${THEME_EMOJI[p.themeSlug] || '🎉'}</span> ${esc(titleize(p.themeSlug))}</span>`;
}

// a picture's permanent number, always written "Rangoo #42"
const pictureLabel = n => `${SITE.name} #${n}`;
// typed with or without leading zeros, "#" or "Rangoo"
const parsePicture = v => { const m = String(v || '').trim().match(/^(?:rangoo\s*)?#?\s*(\d{1,7})$/i); return m ? Number(m[1]) : 0; };

function numBadge(p) {
  return p.picture_number ? `<span class="badge num">${pictureLabel(p.picture_number)}</span>` : '';
}

function numberForm(id, big) {
  return `<form class="find${big ? ' find-big' : ''}" action="/find" method="get">
      <label class="sr" for="${id}">Find a picture by its ${SITE.name} number</label>
      <span class="find-row"><input id="${id}" name="n" type="text" inputmode="numeric" pattern="([Rr]angoo ?)?#? ?[0-9]{1,7}" maxlength="16" required placeholder="${SITE.name} # (e.g. 42)" aria-describedby="${id}-hint">
      <button type="submit">Go</button></span>
      <span class="find-hint" id="${id}-hint">Type the ${SITE.name} # printed on your sheet (e.g. 42)</span>
    </form>`;
}

function layout({ title, description, url, body, canonical, image, imageAlt, jsonLd, feed, scripts = '', finder = true }) {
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
${feed ? `<link rel="alternate" type="application/rss+xml" title="${esc(feed[1])}" href="${esc(url.origin + feed[0])}">` : ''}
<meta property="og:site_name" content="${esc(SITE.name)}">
<meta property="og:title" content="${esc(title || SITE.name)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(canon)}">
${image ? `<meta property="og:image" content="${esc(url.origin + image)}">${imageAlt ? `<meta property="og:image:alt" content="${esc(imageAlt)}">` : ''}<meta name="twitter:card" content="summary_large_image">` : ''}
<meta name="twitter:title" content="${esc(title || SITE.name)}">
<meta name="theme-color" content="#2f5d3a">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/ArchivoBlack-Regular.ttf" as="font" type="font/ttf" crossorigin>
<link rel="stylesheet" href="/assets/style.css?v=23">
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
    ${finder ? numberForm('num-top') : ''}
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="wrap">
    <p>${esc(SITE.footer)}</p>
    <nav aria-label="Footer">${navGroups.map(g => `<a href="/habitat/${g.id}">${esc(g.name)}</a>`).join('')}</nav>
    ${siteLinks()}
  </div>
</footer>
<script src="/assets/app.js?v=23" defer></script>
${scripts}
</body>
</html>`;
}

// About, Contact, Privacy, Terms and the email, under every page and the print view.
function siteLinks() {
  return `<nav class="site-links" aria-label="About this site"><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="mailto:${esc(SITE.email)}">${esc(SITE.email)}</a></nav>`;
}

function card(p) {
  return `<a class="card" href="/page/${p.id}">
  <span class="thumb"><img src="${imgUrl(p)}" alt="${esc(p.altText)}" loading="lazy" width="300" height="400"></span>
  <span class="card-t">${esc(heading(p))}</span>
  <span class="card-m">${esc(p.categoryName)} ${numBadge(p)} ${themeBadge(p)}</span>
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
  // A theme (season) is listed like a category. One with no Studio category of its name gets a
  // stand-in, so /category/<theme> always exists.
  const categories = [...data.categories];
  for (const p of data.pages) {
    if (p.themeSlug && !categories.some(c => c.id === p.themeSlug)) {
      categories.push({ id: p.themeSlug, name: titleize(p.themeSlug), blurb: '', group: THEMES.id, groupName: THEMES.name, order: 0 });
    }
  }
  const byId = new Map(categories.map(c => [c.id, c]));
  const pages = data.pages.map(p => {
    const c = byId.get(p.category);
    return { ...p, categoryName: c?.name || p.categoryName || (p.category === MORE.id ? '' : titleize(p.category)) };
  });
  return { pages, categories, byId };
}

// A page is listed under its category and, when it has a theme, under that too.
const listedIn = (p, id) => p.category === id || p.themeSlug === id;

function countByCategory(pages) {
  const m = new Map();
  for (const p of pages) for (const id of new Set([p.category, p.themeSlug])) if (id) m.set(id, (m.get(id) || 0) + 1);
  return m;
}

function countText(n) { return n ? `${n} page${n === 1 ? '' : 's'}` : 'Coming soon'; }

function newest(pages) {
  return [...pages].sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
}

// What a group holds: its categories and the pages listed in them.
function groupContents(data, id) {
  const cats = data.categories.filter(c => c.group === id && data.pages.some(p => listedIn(p, c.id)));
  // More also lists pages whose category is hidden or deleted.
  const loose = id === MORE.id ? data.pages.filter(p => !data.byId.has(p.category)) : [];
  const pages = data.pages.filter(p => cats.some(c => listedIn(p, c.id)) || loose.includes(p));
  return { cats, loose, pages };
}

function categoryTile(c, n) {
  return `<a class="tile${n ? '' : ' soon'}" href="/category/${c.id}">${THEME_EMOJI[c.id] ? `
      <span class="tile-e" aria-hidden="true">${THEME_EMOJI[c.id]}</span>` : ''}
      <span class="tile-t">${esc(c.name)}</span>
      <span class="tile-b">${esc(c.blurb)}</span>
      <span class="tile-m">${countText(n)}</span>
    </a>`;
}

/* ---------------- pages ---------------- */

function renderHome(index, url) {
  const data = named(index);
  const counts = countByCategory(data.pages);
  const groupTile = g => `<a class="tile" href="/habitat/${g.id}">
      <span class="tile-e" aria-hidden="true">${g.emoji}</span>
      <span class="tile-t">${esc(g.name)}</span>
      <span class="tile-m">${countText(groupContents(data, g.id).pages.length)}</span>
    </a>`;
  const extra = groupContents(data, MORE.id).pages.length ? [MORE] : [];
  const groups = [...habitatGroups(data), ...extra];
  const habitats = groups.length ? `<section class="wrap">
  <h2>Explore by habitat</h2>
  <div class="tiles">${groups.map(groupTile).join('')}</div>
</section>` : '';
  const t = groupContents(data, THEMES.id);
  const themes = t.pages.length ? `<section class="wrap">
  <h2><a href="/habitat/${THEMES.id}">${THEMES.emoji} ${esc(THEMES.name)}</a></h2>
  <p class="lead">${esc(THEMES.blurb)}</p>
  <div class="tiles">${t.cats.map(c => categoryTile(c, counts.get(c.id) || 0)).join('')}</div>
</section>` : '';
  const december = new Date().getUTCMonth() === 11;
  const body = `
<section class="hero">
  <div class="wrap">
    <h1>${esc(SITE.tagline)}</h1>
    <p>${esc(SITE.blurb)}</p>
  </div>
</section>
${december ? themes + habitats : habitats + themes}
<section class="wrap">
  <h2>Newest pages</h2>
  ${grid(newest(data.pages).slice(0, 12))}
</section>`;
  return layout({
    url, body, feed: ['/feed/all.xml', `${SITE.name}: new coloring pages`],
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE.name, url: url.origin, potentialAction: { '@type': 'SearchAction', target: `${url.origin}/search?q={q}`, 'query-input': 'required name=q' } },
  });
}

function renderGroup(index, id, url) {
  const data = named(index);
  const g = groupById(data, id);
  if (!g) return notFound(url);
  const counts = countByCategory(data.pages);
  const { cats, loose, pages } = groupContents(data, id);
  const tiles = cats.map(c => categoryTile(c, counts.get(c.id) || 0)).join('');
  const trail = [['Home', '/'], [g.name, '']];
  const body = `<section class="wrap">
  ${crumbs(trail)}
  <h1>${g.emoji} ${esc(g.name)}</h1>
  <p class="lead">${esc(g.blurb)}</p>
  ${tiles ? `<div class="tiles">${tiles}</div>` : ''}
  ${loose.length ? `${tiles ? '<h2>More pages</h2>' : ''}${grid(loose)}` : ''}
  ${!pages.length && !tiles ? '<p class="empty">Pages here are coming soon.</p>' : ''}
</section>`;
  const lower = g.name.toLowerCase();
  return html(layout({
    title: id === THEMES.id ? 'Holiday and theme coloring pages' : `${g.name} coloring pages`,
    description: id === THEMES.id ? `${g.blurb}. Free to print.` : `Free printable ${lower} coloring pages with fun facts. ${g.blurb}`.trim(),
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
  const inCategory = data.pages.filter(p => listedIn(p, id));
  if (!inCategory.length) return notFound(url);
  const g = groupById(data, c.group);
  const season = c.group === THEMES.id;
  const lead = c.blurb || (season ? `Free ${c.name} coloring pages, each with fun facts.` : '');
  const trail = [['Home', '/'], [g.name, `/habitat/${g.id}`], [c.name, '']];
  const body = `<section class="wrap">
  ${crumbs(trail)}
  <h1>${THEME_EMOJI[id] ? `${THEME_EMOJI[id]} ` : ''}${esc(c.name)} coloring pages</h1>
  <p class="lead">${esc(lead)}</p>
  ${grid(inCategory)}
</section>`;
  return html(layout({
    title: `${c.name} coloring pages`,
    description: `Free printable ${season ? c.name : c.name.toLowerCase()} coloring pages, each with an easy-to-read fact sheet. ${c.blurb}`.trim(),
    url, body, canonical: `${url.origin}/category/${id}`, feed: [`/feed/${id}.xml`, `${c.name} coloring pages`],
    jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbLd(trail, url.origin, `${url.origin}/category/${id}`)] },
  }));
}

function renderSearch(index, url) {
  const data = named(index);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const number = parsePicture(q);
  const numbered = number && data.pages.find(p => p.picture_number === number);
  if (numbered) return redirect(`${url.origin}/page/${numbered.id}`, 302);
  const words = number ? [] : q.toLowerCase().split(/\s+/).filter(Boolean);
  const results = words.length ? data.pages.filter(p => {
    const group = groupById(data, data.byId.get(p.category)?.group);
    const hay = [p.name, p.seoTitle, p.subject, p.theme, p.intro, p.categoryName, group?.name, ...(p.tags || [])].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  }) : [];
  let found = `<p class="lead">Type an animal, plant, place or ${SITE.name} number in the search box.</p>`;
  if (number) found = `<p class="lead">No picture with that number (${pictureLabel(number)}).</p>`;
  else if (q) found = `<p class="lead">${results.length} page${results.length === 1 ? '' : 's'} found.</p>${grid(results)}`;
  const body = `<section class="wrap">
  <h1>${q ? `Results for “${esc(q)}”` : 'Search'}</h1>
  ${found}
</section>`;
  return html(layout({ title: q ? `Search: ${q}` : 'Search', url, body }));
}

function redirect(to, status) {
  // not kept for ever: the number of a page is the Studio's to change
  return new Response(null, { status, headers: { location: to, 'cache-control': 'public, max-age=3600' } });
}

// The number box: /find?n=42 -> /42
function redirectToNumber(url) {
  const n = parsePicture(url.searchParams.get('n'));
  return redirect(n ? `${url.origin}/${n}` : `${url.origin}/`, 302);
}

// /42, the short address printed on the sheets
function renderNumber(index, num, url) {
  const page = num && index.pages.find(p => p.picture_number === num);
  if (page) return redirect(`${url.origin}/page/${page.id}`, 301);
  const body = `<section class="wrap narrow soon-page">
  <h1>No picture with that number</h1>
  <p>We couldn’t find ${pictureLabel(num)}. Check the number printed on your sheet and try again.</p>
  ${numberForm('num-soon', true)}
  <p><a href="/">See all coloring pages</a></p>
</section>`;
  // the box under the message is the only one here, so the header leaves its own out
  const res = html(layout({ title: 'No picture with that number', url, body, finder: false }), 404);
  res.headers.set('cache-control', 'public, max-age=60');
  return res;
}

/* ---------------- about, contact, terms, privacy ---------------- */

const mail = () => `<a href="mailto:${esc(SITE.email)}">${esc(SITE.email)}</a>`;

function textPage(url, title, description, content) {
  return layout({ title, description, url, body: `<section class="wrap narrow prose">\n  <h1>${esc(title)}</h1>\n  ${content}\n</section>` });
}

function renderAbout(url) {
  return textPage(url, `About ${SITE.name}`, `${SITE.name} makes free coloring pages with fun facts, for home and classroom use.`, `
  <p>${esc(SITE.name)} makes free coloring pages with fun facts. Each page has a drawing to color and a fact sheet about what’s in it. You can download it as a PDF, print it, or color it on screen. Pages are free for home and classroom use.</p>
  <h2>Who makes ${esc(SITE.name)}</h2>
  <p>${esc(SITE.name)} is made by [PLACEHOLDER: your name or team] in [PLACEHOLDER: city and country]. [PLACEHOLDER: why you started it.] The drawings and texts are AI-assisted and reviewed before they are published.</p>
  <h2>New pages</h2>
  <p>We add new pages regularly. Have an idea for one? <a href="/contact">Tell us</a>.</p>`);
}

function renderContact(url) {
  return textPage(url, 'Contact', `Email ${SITE.name} with page ideas, mistakes in our facts or questions about classroom use.`, `
  <p>Email us at ${mail()}.</p>
  <p>You can write to us about:</p>
  <ul>
    <li>ideas for new pages</li>
    <li>mistakes in our facts</li>
    <li>using ${esc(SITE.name)} in your classroom</li>
  </ul>
  <p>We usually reply within 2–3 days. If you’re a child, please ask a grown-up to send the email.</p>`);
}

function renderTerms(url) {
  return textPage(url, 'Terms of use', `What you can and can’t do with ${SITE.name} coloring pages.`, `
  <p>Last updated: 14 December 2026</p>
  <p>These terms apply to ${esc(SITE.domain)} (${esc(SITE.name)}), run from Australia. By using the site you agree to them.</p>
  <h2>What you can do</h2>
  <ul>
    <li>Download, print and colour our pages for free, for personal, home and classroom use.</li>
    <li>Teachers can print copies for their students and use them in lessons.</li>
    <li>Share photos of your finished, coloured pages, for example on social media. A mention of ${esc(SITE.name)} is appreciated.</li>
    <li>Share links to our pages, including with our Pinterest button.</li>
  </ul>
  <h2>What you can’t do</h2>
  <ul>
    <li>Sell the pages, or include them in anything you sell (books, bundles, worksheets, products).</li>
    <li>Share, upload or republish the files elsewhere, including other websites and file-sharing sites.</li>
    <li>Remove the ${esc(SITE.name)} name or address from the pages.</li>
    <li>Copy the site’s pages or text in bulk, including by automated scraping.</li>
  </ul>
  <h2>Who owns the pages</h2>
  <p>The artwork, text and design on this site belong to ${esc(SITE.name)}. The artwork is AI-assisted and reviewed before it is published.</p>
  <h2>As-is</h2>
  <p>We check our pages and facts, but they may contain mistakes, and we can’t promise the site will always be available. To the extent the law allows, we provide the site as it is and aren’t responsible for any loss from using it. Nothing in these terms limits your rights under the Australian Consumer Law.</p>
  <h2>Links</h2>
  <p>Our site may link to other sites, such as Pinterest. We aren’t responsible for their content or privacy practices.</p>
  <h2>Changes</h2>
  <p>We may update these terms. The date at the top shows when they last changed.</p>
  <h2>Law</h2>
  <p>These terms are governed by the laws of New South Wales, Australia.</p>
  <h2>Questions</h2>
  <p>${mail()}</p>`);
}

function renderPrivacy(url) {
  return textPage(url, 'Privacy', `How ${SITE.name} treats your privacy: no tracking or advertising cookies, and anonymous page-view statistics.`, `
  <p>Last updated: 15 December 2026</p>
  <p>${esc(SITE.name)} is used by children and the grown-ups who print with them. We collect as little as possible.</p>
  <h2>Who we are</h2>
  <p>${esc(SITE.name)} (${esc(SITE.domain)}) is run by Vinay S, based in New South Wales, Australia. Contact: ${mail()}.</p>
  <h2>Children</h2>
  <p>You don’t need an account, name or email to use this site. We don’t knowingly collect personal information from children. Children should ask a grown-up before emailing us. If a child has sent us personal information, tell us and we will delete it.</p>
  <h2>For parents (United States: COPPA)</h2>
  <p>${esc(SITE.name)} is made for children. We do not ask children for personal information, and we don’t allow sign-ups, comments or uploads. If a child under 13 emails us, we use the email only to reply (or ask a parent to contact us) and then delete it. Parents can ask us to review or delete anything their child sent by emailing ${mail()}.</p>
  <h2>Cookies</h2>
  <p>This site sets no tracking or advertising cookies. Cloudflare, which protects the site, may set a strictly necessary security cookie if it needs to check that a visitor isn’t a bot.</p>
  <h2>Page-view statistics</h2>
  <p>We count page views with Cloudflare Web Analytics. It uses no cookies, the numbers are anonymous, and they are not used to follow anyone from site to site.</p>
  <h2>Do Not Track (California)</h2>
  <p>We don’t track visitors across websites, so we treat every visit the same, whether or not your browser sends a “Do Not Track” or Global Privacy Control signal. No third party collects personal information about your activity on our site for advertising or tracking.</p>
  <h2>Hosting</h2>
  <p>Cloudflare hosts and protects this site. To do that, it processes technical details your browser sends, such as your IP address, browser type, and the pages and searches you request. Cloudflare may process this outside Australia.</p>
  <h2>Coloring on screen</h2>
  <p>Your coloring stays on your device and is never sent to us. The coloring tool saves nothing in your browser’s storage.</p>
  <p>If you download or share your picture, it goes straight from your device to the app or site you choose. We never receive it.</p>
  <h2>If you email us</h2>
  <p>We receive your email address and message and use them only to reply. Our email is provided by Zoho, which may store it outside Australia. Emails from children, or with a child’s details, are deleted once we have replied. Other emails are deleted after 12 months, or sooner if you ask.</p>
  <h2>Pinterest and sharing links</h2>
  <p>“Save to Pinterest” and the Facebook, Pinterest, X and WhatsApp sharing links are plain links. Those services receive nothing from us unless you tap one, and then each has its own privacy policy.</p>
  <h2>Your choices</h2>
  <p>You can ask to see, correct or delete any information we hold about you or your child. Email ${mail()} and we’ll reply within 15 days.</p>
  <h2>Changes</h2>
  <p>If we change how the site works, for example by adding advertising, we’ll update this page and the date above.</p>
  <h2>Questions and complaints</h2>
  <p>Vinay S handles all privacy questions and grievances: ${mail()}. We reply within 15 days. If you’re not satisfied, you can complain to your local regulator:</p>
  <ul>
    <li>Australia: Office of the Australian Information Commissioner (<a href="https://www.oaic.gov.au">oaic.gov.au</a>)</li>
    <li>India: Data Protection Board of India</li>
    <li>United States: Federal Trade Commission (<a href="https://www.ftc.gov">ftc.gov</a>)</li>
  </ul>`);
}

/* ---------------- one page ---------------- */

// Swatch colours for the guide on screen; the printed sheet keeps empty circles to colour in.
const SWATCH = { white: '#ffffff', black: '#2b2b2b', orange: '#f57c1f', brown: '#8d5a3b', red: '#d9362e', yellow: '#fdd835', green: '#43a047', blue: '#1e88e5', grey: '#9e9e9e', gray: '#9e9e9e', pink: '#f48fb1', purple: '#8e24aa', violet: '#7e57c2', tan: '#d2b48c', gold: '#e6b422', golden: '#e6b422', cream: '#fff3d6', silver: '#c7ccd1', beige: '#e8dcc0', turquoise: '#26c6da' };

function swatch(name) {
  const hues = name.toLowerCase().match(/[a-z]+/g)?.map(w => w.replace(/ish$/, '')).filter(w => SWATCH[w]) || [];
  if (!hues.length) return '';
  const [a, b] = [SWATCH[hues[hues.length - 1]], SWATCH[hues[0]]];
  return hues.length > 1 && a !== b ? ` style="background:linear-gradient(135deg,${b} 50%,${a} 50%)"` : ` style="background:${a}"`;
}

/* ---------------- the fact section ---------------- */

// The Studio's subject type; a "mixed" page uses its main subject's. No type means animal.
function typeOf(d) {
  if (d.subjectType === 'mixed') return Object.hasOwn(FACT_CARDS, d.mainType) ? d.mainType : 'object';
  return Object.hasOwn(FACT_CARDS, d.subjectType) ? d.subjectType : 'animal';
}

/* "I grow to about 90 centimetres long, as long as a bicycle." has a comparison, shown on the
   card, and a measurement, kept for grown-ups. A size with no comparison is for grown-ups only. */
function sizeParts(text) {
  const found = text.match(/(?:\b(?:about|nearly|roughly|almost)\s+)?(?:\bas (?:tall|long|big|heavy|much|small|wide|high) as\b|\bthe size of\b|\b(?:taller|longer|bigger|heavier|smaller) than\b)[^.!?;]*/i)?.[0].trim() || '';
  const compare = /as much as/i.test(found) ? `weighs ${found}` : found;
  const measured = /(\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|fifty|hundred|half)\b).*?\b(cm|mm|m|km|kg|g|centi|milli|metres?|meters?|kilo|grams?|tonnes?|inch|feet|foot|pounds?)/i.test(text);
  return { compare: compare && compare[0].toUpperCase() + compare.slice(1), exact: measured || !compare ? text : '' };
}

// The longest name of the map that is a word of the text ("polar bear" before "bear"), else ''.
function emojiIn(map, text) {
  const name = Object.keys(map).sort((a, b) => b.length - a.length)
    .find(k => new RegExp(`(^|[^a-z])${k}(s|es)?([^a-z]|$)`).test(text));
  return name ? map[name] : '';
}

function subjectEmoji(p, group) {
  const texts = [p.subject, p.name].map(t => String(t || '').toLowerCase());
  return str(p.record.emoji)
    || texts.map(t => emojiIn(ANIMAL_EMOJI, t)).find(Boolean)
    || texts.map(t => emojiIn(THING_EMOJI, t)).find(Boolean)
    || THEME_EMOJI[p.themeSlug] || THEME_EMOJI[p.category] || (group && group.emoji) || '';
}

// The first that is configured: theme, category, habitat.
function tintStyle(p, group) {
  const tint = [p.themeSlug, p.category, group].map(k => TINTS[k]).find(Boolean);
  return tint ? ` style="--tint:${tint[0]};--tint-dark:${tint[1]}"` : '';
}

function factSection(p, group) {
  const raw = p.record.facts && typeof p.record.facts === 'object' ? p.record.facts : {};
  const type = typeOf(p.record);
  // card lines and the first-person "wow" apply only while the sentence they came from is unchanged
  const current = (x, of) => (x && !x.edited && str(x.of) === of ? str(x.line ?? x.text) : '');
  const size = sizeParts(str(raw.size));
  const cards = FACT_CARDS[type].map(([k, icon, label]) => [k, icon, label, current(p.record.cardLines?.[k], str(raw[k])) || (k === 'size' ? size.compare : str(raw[k]))]).filter(c => c[3]);
  const wow = current(p.record.wowFirst, str(raw.wow)) || str(raw.wow);
  const bubble = wow ? `<div class="wow">
      <p class="bubble">${esc(wow)}</p>
      ${subjectEmoji(p, group) ? `<span class="face" aria-hidden="true">${subjectEmoji(p, group)}</span>` : ''}
    </div>` : '';
  const row = cards.length ? `<ul class="fcards">${cards.map(([, icon, label, value]) =>
    `<li><span class="ic" aria-hidden="true">${icon}</span><h2>${esc(label)}</h2><p>${esc(value)}</p></li>`).join('')}</ul>` : '';
  const colours = p.colours.length ? `<section class="ideas">
      <h2>Colour ideas</h2>
      <ul>${p.colours.map(c => `<li><span class="dot" aria-hidden="true"${swatch(c.name) || swatch(c.parts)}></span><span><strong>${esc(c.name)}</strong> ${esc(c.parts)}</span></li>`).join('')}</ul>
    </section>` : '';
  // grown-ups get the full sentence of every card that shows less than all of it
  const shown = new Set(cards.map(c => c[0]));
  const extra = [
    ['Did you know?', str(raw.know)],
    ...cards.filter(([k, , , value]) => str(raw[k]) !== value).map(([k, , label]) => [k === 'size' ? 'Exact size' : label, str(raw[k])]),
    ...(shown.has('size') ? [] : [['Size', str(raw.size)]]),
    ...Object.entries(EXTRA_FACTS).filter(([k]) => !shown.has(k)).map(([k, label]) => [label, str(raw[k])]),
  ].filter(([, value]) => value);
  const questions = [].concat(p.record.questions || []).map(str).filter(Boolean).slice(0, 2);
  const grown = `<details class="grown" id="grown">
      <summary>For grown-ups</summary>
      <dl>${extra.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
      ${questions.length ? `<h3>Talk about it</h3><ul>${questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
      <button class="btn primary" id="dl-grown" type="button" hidden>⬇️ Download PDF</button>
    </details>`;
  return [bubble, row, colours, grown].filter(Boolean).join('\n      ');
}

async function renderPage(env, ctx, id, url) {
  const data = named(await getIndex(env, ctx));
  const p = await getPage(env, id, data.categories);
  if (!p) return notFound(url);
  const c = data.byId.get(p.category);
  const g = groupById(data, c ? c.group : MORE.id);
  const categoryName = c?.name || p.categoryName || '';
  const more = data.pages.filter(x => x.category === p.category && x.id !== p.id).slice(0, 4);
  const finds = findsOf({ t: p.name, c: categoryName }, p.record);
  const pageUrl = `${url.origin}/page/${p.id}`;
  const title = pageTitle(p);
  const h1 = heading(p);
  const sample = p.hasSample ? fileUrl(p, 'sample.webp') : '';
  const description = (p.metaDescription || p.intro || `Free printable ${p.name} coloring page with fun facts.`).slice(0, 160);
  const pinText = [p.pinTitle, p.pinDescription].filter(Boolean).join('. ') || `${p.name} coloring page and fun facts`;
  const pinLink = 'https://www.pinterest.com/pin/create/button/'
    + `?url=${encodeURIComponent(pageUrl)}`
    + `&media=${encodeURIComponent(url.origin + pinUrl(p))}`
    + `&description=${encodeURIComponent(pinText.slice(0, 500))}`;
  // everything the PDF, PNG and coloring scripts need
  const pageData = {
    id: p.id, picture_number: p.picture_number, name: p.name, subject: p.subject, category: categoryName,
    intro: p.intro, facts: p.facts, colours: p.colours, finds,
    activity: p.activity, listFromDrawing: Boolean(p.record.checklist?.length),
    site: SITE.domain, email: SITE.email, svg: fileUrl(p, 'art.svg'), sample,
  };
  const trail = [
    ['Home', '/'],
    [g.name, `/habitat/${g.id}`],
    ...(c ? [[c.name, `/category/${c.id}`]] : []),
    [h1, ''],
  ];
  const theme = p.themeSlug ? `<a class="badge-link" href="/category/${p.themeSlug}">${themeBadge(p)}</a>` : '';
  const body = `<div class="tinted"${tintStyle(p, g.id)}><article class="wrap page">
  ${crumbs(trail)}
  <div class="page-grid">
    <div class="page-art">
      <div class="art-box" id="art-box">
        <img id="art-img" src="${imgUrl(p)}" alt="${esc(p.altText)}" width="600" height="800">
      </div>
      ${sample ? `<button class="btn see" id="see" type="button" aria-pressed="false" data-sample="${sample}" data-alt="${esc(`Colored example: ${p.altText}`)}">See it coloured</button>` : ''}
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
      <h1>${esc(h1)}</h1>
      <p class="meta">${numBadge(p)} ${esc(categoryName)} ${theme}</p>
      ${p.intro ? `<p class="lead">${esc(p.intro)}</p>` : ''}
      ${factSection(p, g)}
    </div>
  </div>
  ${more.length ? `<section class="more"><h2>More ${esc(categoryName || 'pages')}</h2>${grid(more)}</section>` : ''}
</article></div>
<script type="application/json" id="page-data">${JSON.stringify(pageData).replace(/</g, '\\u003c')}</script>`;
  const images = [url.origin + imgUrl(p), ...(sample ? [url.origin + sample] : [])];
  return html(layout({
    title, description, url, body, image: pinUrl(p), imageAlt: p.altText, canonical: pageUrl,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'LearningResource', name: title,
          description, learningResourceType: 'Coloring page',
          ...(p.picture_number ? { identifier: pictureLabel(p.picture_number) } : {}),
          about: { '@type': 'Thing', name: p.subject },
          isAccessibleForFree: true, image: images, url: pageUrl,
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
p small { font-size: 8pt; }
.numbox { flex: none; align-self: flex-end; box-sizing: border-box; width: 2cm; height: 2cm; margin: 0.5mm 1mm 2mm 0; border: 0.3mm solid #000; background: #fff; color: #000; display: flex; flex-direction: column; justify-content: center; line-height: 1.1; }
.numbox small { font-size: 9pt; }
.numbox b { font: bold 22pt Helvetica, Arial, sans-serif; }
.numbox b.wide { font-size: 16pt; }
.site-links { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 14px; padding: 2mm 0; }
.site-links a { color: #2f5d3a; padding: 6px 0; }
@media print { .site-links { display: none; } }
</style>
</head>
<body>
${p.picture_number ? `<div class="numbox"><small>${esc(SITE.name)}</small><b${p.picture_number > 999 ? ' class="wide"' : ''}>#${p.picture_number}</b></div>` : ''}
<img id="art" src="${src}" alt="${esc(p.altText)}">
<p>${p.picture_number ? `${pictureLabel(p.picture_number)} · ${esc(SITE.domain)}/${p.picture_number}` : `${esc(p.name)} · ${esc(SITE.domain)}`} <small>· Questions? ${esc(SITE.email)}</small></p>
${siteLinks()}
<script>
const art = document.getElementById('art');
if (art.complete && art.naturalWidth) window.print();
else art.addEventListener('load', () => window.print(), { once: true });
</script>
</body>
</html>`);
}

function xml(body, type = 'application/xml', maxAge = 3600) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
    headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': `public, max-age=${maxAge}` },
  });
}

function renderSitemap(index, url) {
  const data = named(index);
  const o = url.origin;
  const counts = countByCategory(data.pages);
  const groups = [...habitatGroups(data), THEMES, MORE].filter(g => groupContents(data, g.id).pages.length);
  const urls = [
    `${o}/`,
    ...Object.keys(TEXT_PAGES).map(path => `${o}${path}`),
    ...groups.map(g => `${o}/habitat/${g.id}`),
    ...data.categories.filter(c => counts.get(c.id)).map(c => `${o}/category/${c.id}`),
  ].map(u => `<url><loc>${esc(u)}</loc></url>`);
  for (const p of data.pages) {
    const lm = p.publishedAt ? `<lastmod>${esc(String(p.publishedAt).slice(0, 10))}</lastmod>` : '';
    urls.push(`<url><loc>${esc(`${o}/page/${p.id}`)}</loc>${lm}</url>`);
  }
  return xml(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, 'application/xml', 300);
}

/* ---------------- Pinterest feeds ---------------- */

// The picture of a pin: pin.jpg, else pin.webp.
function pinImage(p) {
  const name = p.hasPinJpg ? 'pin.jpg' : p.hasPin ? 'pin.webp' : '';
  return name ? { name, type: name.endsWith('.jpg') ? 'image/jpeg' : 'image/webp' } : null;
}

// A page goes on the board the Studio names, else on the board of its category.
const boardName = p => p.board || p.categoryName || THEMES.name;
const pinTitle = p => (p.pinTitle || pageTitle(p)).slice(0, 100);
const pinDescription = p => (p.pinDescription || p.metaDescription || p.intro || p.altText).slice(0, 500);

function boardsOf(index) {
  const m = new Map();
  for (const p of named(index).pages) {
    const slug = slugify(boardName(p));
    if (!slug || !pinImage(p)) continue;
    if (!m.has(slug)) m.set(slug, { slug, name: boardName(p), pages: [] });
    m.get(slug).pages.push(p);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function renderBoards(index, url) {
  const boards = boardsOf(index).map(b => ({
    name: b.name, slug: b.slug, feed: `${url.origin}/feeds/pinterest/${b.slug}.xml`, pins: b.pages.length,
  }));
  return Response.json({ boards }, { headers: { 'cache-control': 'public, max-age=3600' } });
}

function renderFeed(index, slug, url) {
  const board = boardsOf(index).find(b => b.slug === slug);
  if (!board) return new Response('Not found', { status: 404 });
  const items = newest(board.pages).slice(0, 200).map(p => {
    const link = `${url.origin}/page/${p.id}`;
    const pin = pinImage(p);
    const image = url.origin + fileUrl(p, pin.name);
    const date = new Date(p.publishedAt);
    return `<item>
<title>${esc(pinTitle(p))}</title>
<link>${esc(link)}</link>
<guid isPermaLink="true">${esc(link)}</guid>
<description>${esc(pinDescription(p))}</description>
${p.publishedAt && !isNaN(date) ? `<pubDate>${date.toUTCString()}</pubDate>\n` : ''}<enclosure url="${esc(image)}" length="0" type="${pin.type}"/>
<media:content url="${esc(image)}" medium="image" type="${pin.type}"/>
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

/* ---------------- RSS feeds: /feed/all.xml and /feed/<category>.xml ---------------- */

const FEED_ITEMS = 50;       // newest pages in a feed
const FEED_TTL = 900;        // seconds a feed may be cached (15 minutes)
const SIZE_LOOKUPS = 40;     // picture sizes looked up in one request; the rest follow on the next one
const memFeeds = new Map();  // address -> { stamp, at, body }: rebuilt when the Studio's stamp changes
const picSizes = new Map();  // "id/name/version" -> bytes, for the enclosure's length

async function picSize(env, p, name) {
  const key = `${p.id}/${name}/${p.version}`;
  if (picSizes.has(key)) return picSizes.get(key);
  try {
    const obj = await studio(env).getFile(p.id, name);
    if (!obj || !obj.body) return 0;
    const bytes = (await new Response(obj.body).arrayBuffer()).byteLength;
    picSizes.set(key, bytes);
    return bytes;
  } catch (err) { console.error('picture size failed:', p.id, err); return 0; }
}

async function renderRss(env, index, id, url) {
  const data = named(index);
  const all = id === 'all';
  const c = all ? null : data.byId.get(id);
  const pages = all ? data.pages : data.pages.filter(p => listedIn(p, id));
  if (!all && (!c || !pages.length)) return new Response('Not found', { status: 404 });

  const stamp = await lastUpdated(env), now = Date.now(), hit = memFeeds.get(url.pathname);
  const reply = body => xml(body, 'application/rss+xml', FEED_TTL);
  if (hit && stamp && hit.stamp === stamp && now - hit.at < FEED_TTL * 1000) return reply(hit.body);

  // only pages with a pin picture: a pin cannot be made without one
  const shown = newest(pages).filter(pinImage).slice(0, FEED_ITEMS);
  let lookups = SIZE_LOOKUPS;
  const sizes = await Promise.all(shown.map(p => {
    const name = pinImage(p).name;
    return picSizes.has(`${p.id}/${name}/${p.version}`) || lookups-- > 0 ? picSize(env, p, name) : 0;
  }));
  const items = shown.map((p, i) => {
    const link = `${url.origin}/page/${p.id}`, pin = pinImage(p), image = `${url.origin}/files/${p.id}/${pin.name}`;
    const date = new Date(p.publishedAt);
    return `<item>
<title>${esc(pinTitle(p))}</title>
<link>${esc(link)}</link>
<guid isPermaLink="true">${esc(link)}</guid>
<description>${esc(pinDescription(p))}</description>
${p.publishedAt && !isNaN(date) ? `<pubDate>${date.toUTCString()}</pubDate>\n` : ''}<enclosure url="${esc(image)}" type="${pin.type}" length="${sizes[i]}"/>
<media:content url="${esc(image)}" medium="image" type="${pin.type}"/>
</item>`;
  }).join('\n');
  const newestDate = shown.map(p => new Date(p.publishedAt)).find(d => !isNaN(d));
  const title = all ? `${SITE.name}: new coloring pages` : `${c.name} coloring pages | ${SITE.name}`;
  const body = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${esc(title)}</title>
<link>${esc(all ? url.origin + '/' : `${url.origin}/category/${id}`)}</link>
<description>${esc(all ? SITE.tagline : `Free ${c.name} coloring pages from ${SITE.name}`)}</description>
<language>en</language>
${newestDate ? `<lastBuildDate>${newestDate.toUTCString()}</lastBuildDate>\n` : ''}<atom:link href="${esc(url.origin + url.pathname)}" rel="self" type="application/rss+xml"/>
${items}
</channel>
</rss>`;
  // a feed with picture sizes still missing is not kept, so the next request fills them in
  if (stamp && sizes.every((n, i) => n || !pinImage(shown[i]))) memFeeds.set(url.pathname, { stamp, at: now, body });
  return reply(body);
}

// Pinterest's bulk upload file, one row per page with a pin picture.
function renderBulkCsv(index, url) {
  // a leading = + - @ would be read as a formula by spreadsheet programs
  const cell = v => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  const rows = newest(named(index).pages).filter(pinImage).map(p => [
    pinTitle(p), url.origin + fileUrl(p, pinImage(p).name), boardName(p), pinDescription(p), `${url.origin}/page/${p.id}`,
  ].map(cell).join(','));
  return new Response(['Title,Media URL,Pinterest board,Description,Link', ...rows].join('\r\n') + '\r\n', {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="rangoo-pins.csv"', 'cache-control': 'public, max-age=300' },
  });
}

function notFoundHtml(url) {
  return layout({ title: 'Page not found', url, body: `<section class="wrap narrow"><h1>We couldn’t find that page</h1><p>It may not be published yet. <a href="/">Go to the home page</a> or try the search box.</p></section>` });
}
function notFound(url) { return html(notFoundHtml(url), 404); }
