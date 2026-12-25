// Rangoo — public website (Cloudflare Worker)
// This Worker has NO database or storage bindings, so it cannot write any content. (EVENTS, an Analytics Engine
// binding, only counts: see events.js.)
// It reads published pages through a service binding (env.STUDIO) to the Studio
// Worker's private read-only entrypoint "PublicReader", which only offers:
//   listPublished()      -> [{ id, data, updated_at }]   (published pages only)
//   listCategories()     -> [{ id, name, group, blurb, order }]   (visible, with published pages)
//   getPage(id)          -> { id, data, updated_at } | null   (published only)
//   getFile(id, name)    -> { body, contentType } | null  (art.svg, preview.webp, pin.webp, pin.jpg,
//                           sample.webp; the Studio resolves where legacy files live)
//   lastUpdated()        -> when a published page last changed
//   listBooks()          -> Live printed books [{ id, title, subtitle, ageRange, coverImageKey, pageCount, printedPages, samplePageIds, blurb, buyUrl, price }]
//   getBookFile(id, name)-> { body, contentType } | null  (a Live book's cover.webp only, never its PDFs)
// All writes happen only in the Studio.

import { SITE, THEMES, THEME_EMOJI, HABITAT_EMOJI, FACT_FIELDS, FACT_CARDS, EXTRA_FACTS, ANIMAL_EMOJI, TINTS, POPULAR_PAGES } from './catalog.js';
import { buildIndex, search, nameMatches } from './search.js';
import { comingSoon, nextDate } from './festivals.js';
import { REDIRECTS } from './redirects.js';
import { colourGroups, findsOf } from './sheet-data.js';
import { handleEvent, normalizeQuery } from './events.js';
import { CATEGORIES, CROSS, placeOf, trailOf } from './taxonomy.js';

const PUBLIC_FILES = { 'art.svg': 'image/svg+xml', 'preview.webp': 'image/webp', 'pin.webp': 'image/webp', 'pin.jpg': 'image/jpeg', 'sample.webp': 'image/webp' };
const INDEX_TTL = 300; // seconds the list of published pages and categories is cached at most

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      // anonymous event counts (see events.js); a failure here is never shown to anyone
      if (path === '/e') return await handleEvent(request, env, () => publishedIds(env, ctx)).catch(err => { console.error('event failed:', err); return new Response(null, { status: 503 }); });
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });

      // Ages are not shown any more: old age addresses still lead somewhere.
      if (/^\/ages?(\/|$)/.test(path)) return Response.redirect(url.origin + '/', 301);
      // (the collection pages use ?age= themselves, to narrow a list)
      if (url.searchParams.has('age') && !path.startsWith('/category/')) {
        const to = new URL(url); to.searchParams.delete('age');
        return Response.redirect(to.href, 301);
      }
      await loadBrand(env);
      // browsers ask for this address by themselves
      if (path === '/favicon.ico') return brand.ico ? env.ASSETS.fetch(new Request(`${url.origin}/brand/favicon.ico`)) : notFound(url);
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
      if (path === '/books') return renderBooks(await getIndex(env, ctx), url);
      if ((m = path.match(/^\/books\/([a-z0-9-]+)\/cover\.webp$/))) return await serveBookCover(env, m[1]);
      if ((m = path.match(/^\/books\/([a-z0-9-]+)$/))) return renderBook(await getIndex(env, ctx), m[1], url);
      if (path === '/categories') return renderCategories(await getIndex(env, ctx), url);
      // the older lists of everything lead to the category hub
      if (path === '/collections' || path === '/collections/habitats') return redirect(`${url.origin}/categories${url.search}`, 301);
      if ((m = path.match(/^\/collections\/([a-z]+)$/))) return renderCollections(await getIndex(env, ctx), m[1], url);
      if ((m = path.match(/^\/habitat\/([a-z0-9-]+)$/))) return movedHabitat(m[1], url);
      if ((m = path.match(/^\/category\/([a-z0-9-]+)$/))) return renderCategory(await getIndex(env, ctx), m[1], url);
      // a season is listed once, as a category: old theme addresses lead there
      if ((m = path.match(/^\/theme\/([a-z0-9-]+)$/))) return Response.redirect(`${url.origin}/category/${m[1]}${url.search}`, 301);
      if ((m = path.match(/^\/page\/([a-z0-9-]+)(\/print)?$/))) {
        return m[2] ? await renderPrint(env, ctx, m[1], url) : await renderPage(env, ctx, m[1], url);
      }
      if ((m = path.match(/^\/files\/([a-z0-9-]+)\/([a-z.]+)$/))) return await serveFile(env, ctx, m[1], m[2], request);
      if (path === '/feed' || path === '/feed/' || path === '/feeds' || path === '/feeds/') return renderFeedIndex(await getIndex(env, ctx), url);
      if ((m = path.match(/^\/feed\/([a-z0-9-]+)\.xml$/))) return await renderRss(env, await getIndex(env, ctx), m[1], url);
      if ((m = path.match(/^\/feeds\/pinterest\/([a-z0-9-]+)\.xml$/))) return renderFeed(await getIndex(env, ctx), m[1], url);

      return notFound(url);
    } catch (err) {
      console.error(err);
      return html(layout({ title: 'Something went wrong', url, body: `<section class="wrap narrow"><h1>Something went wrong</h1><p>Please try again in a minute.</p></section>` }), 500);
    }
  },
};

// The logo and icons the site owner puts in public/brand/ (logo.png, icon-32.png, icon-180.png ...).
// Without them the header shows the name as text and the page keeps its svg icon.
let brand = { at: 0, logo: null, icons: [], ico: false };
const ICON_SIZES = [16, 32, 48, 96, 180, 192, 512];
async function loadBrand(env) {
  if (!env.ASSETS || Date.now() - brand.at < 600000) return;
  brand = { ...brand, at: Date.now() }; // one look every 10 minutes
  const get = async (name, type = /image\/png/) => {
    try {
      const r = await env.ASSETS.fetch(new Request(`https://assets.invalid/brand/${name}`));
      return r.ok && type.test(r.headers.get('content-type') || '') ? new Uint8Array(await r.arrayBuffer()) : null;
    } catch { return null; }
  };
  const png = b => b && b.length > 24 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const [logo, ico, ...icons] = await Promise.all([get('logo.png'), get('favicon.ico', /image\//), ...ICON_SIZES.map(s => get(`icon-${s}.png`))]);
  const size = png(logo) ? new DataView(logo.buffer, logo.byteOffset) : null; // the picture's size is in its first bytes
  brand = {
    at: Date.now(),
    logo: size ? { width: size.getUint32(16), height: size.getUint32(20) } : null,
    icons: ICON_SIZES.filter((s, i) => png(icons[i])),
    ico: Boolean(ico && ico.length),
  };
}

// Plain pages of text, linked from every footer.
const TEXT_PAGES = {
  '/about': (url) => renderAbout(url),
  '/contact': (url) => renderContact(url),
  '/privacy': (url) => renderPrivacy(url),
  '/terms': (url) => renderTerms(url),
};

/* ---------------- data ---------------- */

let memIndex = null; // { at, data: { pages, categories } }

// The ids of the published pages, for the event counter. A recent index is used as it is: no call to the Studio per event.
async function publishedIds(env, ctx) {
  const data = memIndex && Date.now() - memIndex.at < INDEX_TTL * 1000 ? memIndex.data : await cachedIndex(env, ctx);
  return new Set(data.pages.map(p => p.id));
}

function isPublished(d) {
  return d && (d.published === true || String(d.status || '').toLowerCase() === 'published');
}

function titleize(slug) {
  return slug.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

function slugify(v) {
  return str(v).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const SEASON_RE = /seasonal|holiday|(^|-)themes?(-|$)|christmas|gingerbread|halloween|diwali|easter|thanksgiving|hanukkah|valentine|new-year|(^|-)(holi|eid)(-|$)/;

// The page's tags: the Studio's attribute names, each a list of lower case values.
const ATTR_KEYS = ['subjectType', 'animalGroup', 'habitat', 'festival', 'season', 'age', 'difficulty', 'style', 'region', 'topic'];
function attrsOf(raw) {
  const out = {};
  if (raw && typeof raw === 'object') for (const k of ATTR_KEYS) { const v = asList(raw[k]); if (v.length) out[k] = v; }
  return out;
}

// Every picture's ALT text holds "[subject] coloring page": the Studio's description is kept after it.
function altText(subject, described) {
  const phrase = `${subject} coloring page`;
  if (described.toLowerCase().includes(phrase.toLowerCase())) return described;
  const lead = phrase[0].toUpperCase() + phrase.slice(1);
  return described ? `${lead}: ${described}` : lead;
}

// Turn a Studio record into what the site needs. PublicReader already gives one artwork.
function normalize(id, d, updatedAt, categoryIds) {
  const files = d.files || {};
  const has = (key, name) => Boolean(files[key] || files[name]);
  const category = slugify(d.category || d.categoryId)
    || [...categoryIds].sort((a, b) => b.length - a.length).find(c => id.startsWith(c + '-'))
    || '';
  const rest = id.startsWith(category + '-') ? id.slice(category.length + 1) : id;
  const name = str(d.name || d.title || d.animal) || titleize(rest);
  const facts = d.facts && typeof d.facts === 'object' ? d.facts : {};
  const theme = str(d.theme).toLowerCase();
  const picture = Number(d.picture_number);
  const place = placeOf(d, category, asList(d.attrs?.style));
  return {
    id,
    main: place.main,
    taxTags: place.tags,
    picture_number: Number.isInteger(picture) && picture > 0 ? picture : 0,
    name,
    category,
    categoryName: str(d.categoryName),
    subject: str(d.subject) || name.toLowerCase(),
    theme,
    themeSlug: slugify(theme),
    attrs: attrsOf(d.attrs),
    emoji: str(d.emoji),
    seoTitle: str(d.seoTitle),
    altText: altText(str(d.subject) || name.toLowerCase(), str(d.altText)),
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
    tags: Array.isArray(d.tags) ? d.tags.map(String).filter(t => t !== 'Lower-competition') : [],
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
  const [data, found] = await Promise.all([cachedIndex(env, ctx), getBooks(env)]);
  liveBooks = found;
  return data;
}

// The Studio's Live printed books. Kept for a couple of minutes; a Studio that cannot answer means no books.
let liveBooks = [], booksMem = { at: 0, list: [] };
async function getBooks(env) {
  if (!env.LOCAL_DEV && Date.now() - booksMem.at < 120000) return booksMem.list;
  let list = [];
  try {
    const found = await studio(env).listBooks();
    list = (Array.isArray(found) ? found : []).filter(b => b && /^[a-z0-9-]+$/.test(b.id) && str(b.title) && /^https:\/\//.test(str(b.buyUrl))).map(cleanBook);
  } catch (err) { console.error('listBooks failed (no books shown):', err); }
  booksMem = { at: Date.now(), list };
  return list;
}

function cleanBook(b) {
  const n = v => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);
  return {
    id: b.id, title: str(b.title), subtitle: str(b.subtitle), ageRange: str(b.ageRange), blurb: str(b.blurb),
    price: str(b.price).slice(0, 20), buyUrl: str(b.buyUrl), hasCover: Boolean(str(b.coverImageKey)),
    pageCount: n(b.pageCount), printedPages: n(b.printedPages), samplePageIds: asList(b.samplePageIds).filter(x => /^[a-z0-9-]+$/.test(x)),
  };
}

async function cachedIndex(env, ctx) {
  if (env.LOCAL_DEV) return loadIndexFromDb(env);
  const now = Date.now();
  const stamp = await lastUpdated(env);
  if (memIndex && memIndex.stamp === stamp && now - memIndex.at < INDEX_TTL * 1000) return memIndex.data;

  // The stamp is part of the key: any different answer from the Studio means a fresh index.
  const cache = caches.default;
  const key = new Request(`https://cache.rangoo.internal/index-v11?u=${encodeURIComponent(stamp)}`);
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

// The Studio's collections, or null when it cannot list them.
async function loadCollections(env) {
  try {
    const found = await studio(env).listCollections();
    if (!Array.isArray(found)) throw new Error('listCollections did not return a list');
    return found.filter(c => c && /^[a-z0-9-]+$/.test(c.id) && str(c.name));
  } catch (err) {
    console.error('Deriving collections from the categories:', err);
    return null;
  }
}

// Stand-in for listCategories: the categories the published pages name.
function categoriesFromPages(pages) {
  const m = new Map();
  for (const p of pages) if (p.category && !m.has(p.category)) m.set(p.category, { id: p.category, name: p.categoryName });
  return [...m.values()];
}

async function loadIndexFromDb(env) {
  const [rows, cats, collections] = await Promise.all([studio(env).listPublished(), loadCategories(env), loadCollections(env)]);
  const ids = new Set([...(cats || []).map(c => c.id), ...(collections || []).map(c => c.id)]);
  const pages = [];
  for (const r of rows || []) {
    const d = typeof r.data === 'string' ? safeJson(r.data) : r.data;
    if (!d || !isPublished(d) || !/^[a-z0-9-]+$/.test(r.id)) continue;
    const { facts, colours, activity, ...light } = normalize(r.id, d, r.updated_at, ids);
    // the words of the facts, for the search only
    const body = Object.values(facts).join(' ').slice(0, 700);
    pages.push({ ...light, intro: light.intro.slice(0, 220), body });
  }
  pages.sort((a, b) => a.name.localeCompare(b.name));
  const categories = (cats || categoriesFromPages(pages)).map(c => ({ id: c.id, name: str(c.name) || titleize(c.id), blurb: str(c.blurb), group: str(c.group) }));
  return { pages, categories, collections, derived: !cats || !collections };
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

// What every grid and card shows: the colored sample, or the outline where a page has no sample.
// The page itself leads with the outline (the sheet that is printed).
const thumbUrl = p => (p.hasSample ? fileUrl(p, 'sample.webp') : imgUrl(p));
const thumbAlt = p => (p.hasSample ? `Colored example: ${p.altText}` : p.altText);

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

/* ---------------- icons: inline stroke drawings, never emoji, in the site's chrome ---------------- */

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
  printer: '<path d="M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"/><path d="M7 14h10v6H7z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2-.6-1.2.1-2.5 1.5-2.5H17a4 4 0 0 0 4-4c0-5-4-9.5-9-9.5z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  pin: '<path d="M12 21s-6-5.6-6-10.5a6 6 0 0 1 12 0C18 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.2"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  home: '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
  food: '<path d="M7 3v6a2 2 0 0 0 2 2v10M11 3v6a2 2 0 0 1-2 2M7 3v6M17 3c-2 2-3 4.5-3 7a3 3 0 0 0 3 3v8"/>',
  ruler: '<path d="m4 16 12-12 4 4L8 20z"/><path d="m9 7 2 2M12 4l2 2M6 10l2 2"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  layers: '<path d="m12 4 8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4"/>',
  bowl: '<path d="M4 11h16a8 8 0 0 1-16 0zM9 7c0-1 1-1.5 1-3M14 7c0-1 1-1.5 1-3"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7"/>',
  box: '<path d="m4 8 8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8"/>',
  map: '<path d="m4 6 5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14"/>',
  sprout: '<path d="M12 20v-8M12 12c0-4 3-6 7-6 0 4-3 6-7 6zM12 14c0-3-2-5-6-5 0 3 2 5 6 5z"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  tree: '<path d="M12 21v-5M12 3l5 7h-3l4 6H6l4-6H7z"/>',
  wave: '<path d="M3 9c3 0 3-2 6-2s3 2 6 2 3-2 6-2M3 14c3 0 3-2 6-2s3 2 6 2 3-2 6-2M3 19c3 0 3-2 6-2s3 2 6 2 3-2 6-2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9 4.5l3 2 3-2M9 19.5l3-2 3 2"/>',
  mountain: '<path d="m3 19 6-11 4 6 3-4 5 9z"/>',
  paw: '<circle cx="7" cy="10" r="1.8"/><circle cx="12" cy="7" r="1.8"/><circle cx="17" cy="10" r="1.8"/><path d="M12 12c-3 0-5 3-5 5 0 2 2 2.5 5 2.5s5-.5 5-2.5c0-2-2-5-5-5z"/>',
  leaf: '<path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14zM5 19c3-4 6-7 9-9"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h13"/>',
};
const icon = (name, size = 20) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.star}</svg>`;

// the drawing for each card field of a fact section
const FIELD_ICON = {
  home: 'home', food: 'food', size: 'ruler', madeOf: 'layers', whereSeen: 'pin', madeFrom: 'bowl', whenEaten: 'calendar', taste: 'smile',
  favourite: 'heart', skill: 'star', goes: 'route', carries: 'box', whereIs: 'map', findThere: 'search', bestTime: 'calendar', grows: 'sprout', needs: 'drop',
};
const HABITAT_ICON = { forest: 'tree', jungle: 'leaf', ocean: 'wave', arctic: 'snow', desert: 'sun', farm: 'paw', grassland: 'sprout', mountains: 'mountain', home: 'home', garden: 'sprout', 'river-wetlands': 'drop' };
const TINT_NAMES = ['peach', 'mint', 'sky', 'butter', 'aqua'];

function collectionIcon(c) {
  if (c.icon) return c.icon;
  if (isFestival(c)) return 'calendar';
  if (isTheme(c)) return HABITAT_ICON[c.id] || 'tree';
  if (c.kind === 'habitat') return HABITAT_ICON[asList(c.filter.habitat)[0] || c.id] || 'tree';
  return { topic: 'book', age: 'star', style: 'palette', subject: 'paw' }[c.kind] || 'leaf';
}

function layout({ title, description, url, body, canonical, image, imageAlt, jsonLd, feed, robots = '', bodyClass = '', scripts = '' }) {
  const fullTitle = !title ? `${SITE.name}: ${SITE.tagline}` : title.includes(SITE.name) ? title : `${title} | ${SITE.name}`;
  const desc = description || SITE.blurb;
  const canon = canonical || url.origin + url.pathname;
  const q = url.pathname === '/search' ? url.searchParams.get('q') || '' : '';
  const logoW = brand.logo ? Math.round(52 * brand.logo.width / brand.logo.height) : 0;
  const catLinks = CATEGORIES.map(c => `<li><a href="/category/${c.id}"${url.pathname === `/category/${c.id}` ? ' aria-current="page"' : ''}>${icon(c.icon, 20)}<span>${esc(c.name)}</span></a></li>`).join('');
  // the same menu twice: a drop-down on wide screens, a section of the hamburger on narrow ones
  const cats = cls => `<details class="${cls}"><summary>Categories</summary><div class="cats-panel"><ul>${catLinks}</ul><a class="cats-all" href="/categories">All categories</a></div></details>`;
  const books = liveBooks.length ? '<a href="/books">Books</a>' : ''; // only while at least one book is Live
  const footBooks = liveBooks.length ? '<a href="/books">Books</a>' : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canon)}">
${robots ? `<meta name="robots" content="${esc(robots)}">` : ''}
${feed ? `<link rel="alternate" type="application/rss+xml" title="${esc(feed[1])}" href="${esc(url.origin + feed[0])}">` : ''}
<meta property="og:site_name" content="${esc(SITE.name)}">
<meta property="og:title" content="${esc(title || SITE.name)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(canon)}">
${image ? `<meta property="og:image" content="${esc(url.origin + image)}">${imageAlt ? `<meta property="og:image:alt" content="${esc(imageAlt)}">` : ''}` : ''}
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(title || SITE.name)}">
<meta name="twitter:description" content="${esc(desc)}">
${image ? `<meta name="twitter:image" content="${esc(url.origin + image)}">${imageAlt ? `<meta name="twitter:image:alt" content="${esc(imageAlt)}">` : ''}` : ''}
<meta name="theme-color" content="#FFF9F0">
${brand.icons.length || brand.ico
  ? (brand.ico ? '<link rel="icon" href="/brand/favicon.ico" sizes="48x48">\n' : '') + brand.icons.filter(s => s <= 192).map(s => `<link rel="icon" type="image/png" sizes="${s}x${s}" href="/brand/icon-${s}.png">`).join('\n') + (brand.icons.includes(180) ? '\n<link rel="apple-touch-icon" href="/brand/icon-180.png">' : '')
  : '<link rel="icon" href="/favicon.svg" type="image/svg+xml">'}
<link rel="preload" href="/fonts/Fredoka-SemiBold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/Nunito-Regular.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/Nunito-Bold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/style.css?v=36">
<link rel="stylesheet" href="/assets/rangoo-painter.css?v=2">
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/" aria-label="${esc(SITE.name)} home">${brand.logo ? `<img src="/brand/logo.png" alt="" width="${logoW}" height="52" fetchpriority="high">` : ''}<span class="wordmark">${esc(SITE.name)}</span></a>
    <nav class="main-nav" aria-label="Main">${cats('cats')}<a href="/category/festivals">Festivals</a><a href="/about">About</a>${books}</nav>
    <form class="hsearch" action="/search" method="get" role="search">
      <label class="sr" for="q">Search coloring pages</label>
      <input id="q" name="q" type="search" placeholder="Search or page #" value="${esc(q)}">
      <button type="submit" aria-label="Search">${icon('search', 20)}</button>
    </form>
    <a class="icon-btn search-link" href="/search" aria-label="Search">${icon('search', 24)}</a>
    <details class="menu">
      <summary class="icon-btn" aria-label="Menu">${icon('menu', 24)}</summary>
      <nav aria-label="Menu">${cats('cats-m')}<a href="/category/festivals">Festivals</a><a href="/search">Search</a><a href="/about">About</a>${books}</nav>
    </details>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="wrap">${signup('foot', 'For parents — new coloring pages in your inbox')}</div>
  <div class="wrap foot-cols">
    <nav aria-labelledby="foot-cat-h">
      <h2 id="foot-cat-h"><a href="/categories">Categories</a></h2>
      <ul class="foot-cats">${CATEGORIES.map(c => `<li><a href="/category/${c.id}">${esc(c.name)}</a></li>`).join('')}</ul>
    </nav>
    <nav aria-labelledby="foot-site-h">
      <h2 id="foot-site-h">${esc(SITE.name)}</h2>
      <ul>${[footBooks, '<a href="/about">About</a>', '<a href="/contact">Contact</a>', '<a href="/privacy">Privacy</a>', '<a href="/terms">Terms</a>'].filter(Boolean).map(a => `<li>${a}</li>`).join('')}</ul>
    </nav>
  </div>
  <div class="wrap foot-in">
    <p>${esc(SITE.footer)}</p>
  </div>
</footer>
<script src="/assets/events.js?v=2" defer></script>
<script src="/assets/signup.js?v=1" defer></script>
<script src="/assets/app.js?v=29" defer></script>
${scripts}
</body>
</html>`;
}

// Parent newsletter signup. The browser posts straight to MailerLite (see /assets/signup.js): the site stores nothing.
// One component for the footer and the card on a coloring page; id keeps the field ids unique when both are on a page.
function signup(id, heading, variant = '') {
  return `<section class="signup ${variant}" aria-labelledby="su-${id}-h">
  <h2 id="su-${id}-h">${esc(heading)}</h2>
  <p class="su-sub">Free printable pages and seasonal packs. No spam, unsubscribe anytime.</p>
  <form class="signup-form" method="post" novalidate hidden>
    <div class="su-row">
      <div class="su-f"><label for="su-${id}-email">Email</label>
        <input id="su-${id}-email" name="email" type="email" inputmode="email" autocomplete="email" required aria-required="true" aria-describedby="su-${id}-err" placeholder="you@example.com"></div>
      <div class="su-f"><label for="su-${id}-country">Country</label>
        <select id="su-${id}-country" name="country" autocomplete="country-name"><option value="">Choose…</option><option>Australia</option><option>India</option><option>United States</option><option>United Kingdom</option><option>Canada</option><option>Other</option></select></div>
      <button class="btn rust" type="submit">Send me new pages</button>
    </div>
    <div class="su-trap" aria-hidden="true"><label>Leave this empty<input name="website" type="text" tabindex="-1" autocomplete="off"></label></div>
    <p class="su-err" id="su-${id}-err" role="alert"></p>
  </form>
  <p class="su-ok" role="status" aria-live="polite"></p>
  <p class="su-priv"><a href="/privacy#email-updates">Privacy</a></p>
</section>`;
}

// About, Contact, Privacy, Terms and the email, under every page and the print view.
function siteLinks() {
  return `<nav class="site-links" aria-label="About this site"><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="mailto:${esc(SITE.email)}">${esc(SITE.email)}</a></nav>`;
}

// The line under a page card: its collection, then its age and difficulty tags.
function cardMeta(p) {
  const a = p.attrs || {};
  const { category, sub } = trailOf(p);
  const place = [category?.name, sub?.name].filter(Boolean).join(' › ') || p.categoryName;
  return [place, ...asList(a.age).slice(0, 1).map(v => tagLabel('age', v)), ...asList(a.difficulty).slice(0, 1).map(v => tagLabel('difficulty', v))].filter(Boolean).join(' · ');
}

function card(p) {
  return `<a class="card" href="/page/${p.id}">
  <span class="thumb"><img src="${thumbUrl(p)}" alt="${esc(thumbAlt(p))}" loading="lazy" decoding="async" width="600" height="804">${p.picture_number ? `<span class="pill">#${p.picture_number}</span>` : ''}</span>
  <span class="card-t">${esc(heading(p))}</span>
  <span class="card-m">${esc(cardMeta(p))}</span>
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

/* ---------------- collections ---------------- */

const asList = v => [].concat(v ?? []).map(x => String(x).trim().toLowerCase()).filter(Boolean);

// A saved filter: AND across attributes, OR within one. "category" is the page's home collection.
function fits(p, filter) {
  for (const [key, wanted] of Object.entries(filter || {})) {
    const want = asList(wanted);
    if (!want.length) continue;
    const have = key === 'category' ? [p.category] : key === 'subject' ? asList(p.subject) : key === 'theme' ? [p.themeSlug] : asList(p.attrs?.[key]);
    if (!want.some(v => have.includes(v))) return false;
  }
  return true;
}

const namedCache = new WeakMap();

// The pages with their home collection's name, and every collection with the pages that fit it:
//   indexable: enough pages to be found through a search engine (the Studio's minimum, 8 unless set)
//   listed:    indexable and at least 4 pages, so it is shown on the home page and in the footer
function named(data) {
  const hit = namedCache.get(data);
  if (hit) return hit;
  const legacy = data.categories || [];
  // Without the Studio's collections each category stands in as one
  const raw = data.collections || legacy.map(c => ({
    id: c.id, name: c.name, kind: SEASON_RE.test(c.group) || SEASON_RE.test(c.id) ? 'festival' : 'habitat',
    filter: { category: [c.id] }, intro: c.blurb, pinterestFeed: true,
  }));
  const studioCols = raw.map(c => ({
    id: c.id, name: str(c.name), kind: str(c.kind) || 'custom', filter: c.filter || {}, intro: str(c.intro), parent: str(c.parent),
    feed: c.pinterestFeed !== false, min: Number(c.minPagesToIndex) > 0 ? Number(c.minPagesToIndex) : 8,
  }));
  const own = new Map(studioCols.map(c => [c.id, c])); // a Studio collection with the same id gives its intro
  const taxed = (t, more) => ({ id: t.id, name: t.name, seo: t.seo, tax: true, filter: {}, parent: '', intro: own.get(t.id)?.intro || '', feed: false, min: 8, ...more });
  const cols = [
    // a main category is indexed as soon as it has a page; sub-collections and tags need 8
    ...CATEGORIES.map(m => taxed(m, { kind: 'main', icon: m.icon, min: 1, has: p => p.main === m.id })),
    ...CATEGORIES.flatMap(m => m.subs.map(t => taxed(t, {
      kind: t.festival ? 'festival' : 'sub', icon: t.festival ? 'calendar' : m.icon, parent: m.id, dates: t.festival, has: p => p.taxTags.includes(t.tag),
    }))),
    ...CROSS.map(t => taxed(t, { kind: 'tag', icon: 'heart', has: p => p.taxTags.includes(t.tag) })),
  ];
  const ids = new Set([...cols.map(c => c.id), ...Object.keys(REDIRECTS.collections)]);
  for (const c of studioCols) if (!ids.has(c.id)) { cols.push(c); ids.add(c.id); }
  // A theme ("River") with no collection of its name is listed like one, under the same rules
  for (const slug of new Set(data.pages.map(p => p.themeSlug).filter(Boolean))) {
    if (!ids.has(slug)) { cols.push({ id: slug, name: titleize(slug), kind: 'theme', filter: { theme: [slug] }, intro: '', parent: '', feed: false, min: 8 }); ids.add(slug); }
  }
  const byId = new Map(cols.map(c => [c.id, c]));
  const legacyName = new Map(legacy.map(c => [c.id, c.name]));
  // the older category's own name, which the Pinterest boards are called after
  const pages = data.pages.map(p => ({ ...p, categoryName: own.get(p.category)?.name || legacyName.get(p.category) || (p.category ? titleize(p.category) : '') }));
  for (const c of cols) {
    c.pages = pages.filter(c.has || (p => fits(p, c.filter)));
    c.n = c.pages.length;
    c.indexable = c.n >= c.min;
    c.listed = c.indexable && c.n >= 4;
    c.festivals = c.dates ? [c.dates] : asList(c.filter.festival).length ? asList(c.filter.festival) : [c.id];
  }
  // the Studio's collections as they were: their feeds keep their addresses
  for (const c of studioCols) c.pages = pages.filter(p => fits(p, c.filter));
  const out = { pages, collections: cols, byId, categories: legacy, studioCols };
  namedCache.set(data, out);
  return out;
}

// What decides the section of a collection is its kind, never its name:
//   festival: a real festival or holiday (the Studio's kind "festival", or a festival attribute filter). Only these are under "Festivals".
//   theme:    the listing the site makes for a page's free-text theme ("river"). It is not a festival; with 8 or more pages it is
//             listed with the habitats, with fewer it stays reachable by its address but is left out of every list.
const isFestival = c => c.kind === 'festival' || (c.kind !== 'theme' && asList(c.filter.festival).length > 0);
const isTheme = c => c.kind === 'theme';
// shown in the menus, on the home page and in lists: a theme needs at least 4 published pages (and to be indexable), like every listed collection
const shownTheme = c => !isTheme(c) || c.listed;
const byCount = (a, b) => b.n - a.n || a.name.localeCompare(b.name);

function countText(n) { return n ? `${n} page${n === 1 ? '' : 's'}` : 'Coming soon'; }

function newest(pages) {
  return [...pages].sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
}

// The pictures of a collection's card: coloured samples first, then newest, and from as many different
// sub-collections as there are. Four make the collage; with fewer, one or two are shown.
function cardPictures(c) {
  const ranked = newest(c.pages).sort((a, b) => Number(b.hasSample) - Number(a.hasSample));
  const seen = new Set();
  const varied = ranked.filter(p => !seen.has(p.taxTags[0]) && seen.add(p.taxTags[0]));
  const picked = [...varied, ...ranked.filter(p => !varied.includes(p))].slice(0, 4);
  return picked.length === 4 ? picked : picked.slice(0, 2);
}

// The one card for a category or collection, wherever they are listed. The whole card is the link,
// so the tags of its sub-collections are words, not links of their own.
function collectionTile(c) {
  const pictures = cardPictures(c);
  const main = CATEGORIES.find(m => m.id === c.id);
  const subs = main ? main.subs.map(t => [t.name, c.pages.filter(p => p.taxTags.includes(t.tag)).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
  return `<a class="ccard" href="/category/${c.id}">
    <span class="collage n${pictures.length}">${pictures.map(p => `<img src="${thumbUrl(p)}" alt="" width="600" height="804" loading="lazy" decoding="async">`).join('') || icon(collectionIcon(c), 44)}</span>
    <span class="ccard-t">${esc(c.name)}</span>
    <span class="ccard-n${c.n ? '' : ' soon'}">${countText(c.n)}</span>
    ${subs.length ? `<span class="ccard-tags">${subs.map(([name]) => `<span>${esc(name)}</span>`).join('')}</span>` : ''}
  </a>`;
}

/* ---------------- pages ---------------- */

const themeOrder = (a, b) => comingSoon(b.festivals) - comingSoon(a.festivals) || byCount(a, b);
const short = (text, n) => text.length > n ? text.slice(0, n - 1).trimEnd() + '…' : text;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// habitats shown as "Coming soon" when there is no collection of them yet
const HABITAT_FILL = ['jungle', 'ocean', 'arctic', 'desert', 'farm', 'grassland', 'mountains'];

// Pages that list collections: the landing lists under /collections.
const LANDINGS = {
  age: { name: 'By age', blurb: 'Coloring pages picked for each age.', pick: c => c.kind === 'age' || asList(c.filter.age).length > 0 },
  world: { name: 'Around the world', blurb: 'Coloring pages from countries and cultures around the world.', pick: c => asList(c.filter.region).length > 0 },
  teachers: { name: 'For teachers', blurb: 'Printable sets for the classroom, each one a single PDF.', pick: c => c.kind === 'topic' || asList(c.filter.topic).length > 0 },
};

// the 10 main categories, in the taxonomy's order, with or without pages
const mainsOf = data => CATEGORIES.map(m => data.byId.get(m.id));

const categoryGrid = data => tiles(mainsOf(data));

// /categories: the hub every category hangs from.
function renderCategories(index, url) {
  const data = named(index);
  const title = 'Free Printable Coloring Pages by Category';
  const description = `Browse ${data.pages.length} free printable coloring pages by category: ${CATEGORIES.map(c => c.name).join(', ')}.`;
  const trail = [['Home', '/'], ['Categories', '']];
  const pageUrl = `${url.origin}/categories`;
  const body = `<section class="wrap sec">
  ${crumbs(trail)}
  <h1>${title}</h1>
  <p class="lead">Pick a category. Every page is free to print and comes with a fact sheet.</p>
  ${categoryGrid(data)}
</section>`;
  return html(layout({
    title, description: description.length > 160 ? `Free printable coloring pages in ${CATEGORIES.length} categories, each with a fact sheet. Download, print or color on screen.` : description,
    url, body, canonical: pageUrl,
    jsonLd: { '@context': 'https://schema.org', '@graph': [
      { '@type': 'CollectionPage', name: title, url: pageUrl, mainEntity: { '@type': 'ItemList', numberOfItems: CATEGORIES.length, itemListElement: CATEGORIES.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, url: `${url.origin}/category/${c.id}` })) } },
      breadcrumbLd(trail, url.origin, pageUrl),
    ] },
  }));
}

function tiles(list, variant = '') { return `<div class="ccards${variant ? ` ${variant}` : ''}">${list.map(collectionTile).join('')}</div>`; }

// The pictures for the home page grid: the coloured sample where a page has one, else the outline
function homeCard(p) {
  return `<a class="card" href="/page/${p.id}">
  <span class="thumb"><img src="${thumbUrl(p)}" alt="${esc(thumbAlt(p))}" width="600" height="804" decoding="async"></span>
  <span class="card-t">${esc(heading(p))}</span>
</a>`;
}

function renderHome(index, url) {
  const data = named(index);
  const now = new Date();

  // Popular: the hand-kept list (see catalog.js), else the newest pages under their own name
  const byPage = new Map(data.pages.map(p => [p.id, p]));
  const picked = POPULAR_PAGES.map(id => byPage.get(id)).filter(Boolean).slice(0, 12);
  // coloured samples first (colour catches the eye), newest first within each group
  const showcase = picked.length ? picked : newest(data.pages).sort((a, b) => Number(b.hasSample) - Number(a.hasSample)).filter(p => p.hasSample || p.hasPreview).slice(0, 12);

  // festivals in the next 8 weeks that have pages, soonest first
  const coming = data.collections.filter(c => c.dates && c.n).map(c => ({ c, d: nextDate(c.festivals, now) })).filter(x => x.d).sort((a, b) => a.d - b.d).slice(0, 5);
  // six pages, taken in turn from the three soonest; with no festival near, the season pages
  const shownAlready = new Set(showcase.map(p => p.id));
  const fresh = c => newest(c.pages).sort((a, b) => shownAlready.has(a.id) - shownAlready.has(b.id));
  const lists = (coming.length ? coming.slice(0, 3).map(x => x.c) : [data.byId.get('seasons')]).map(fresh);
  const seasonal = [];
  for (let i = 0; seasonal.length < 6 && lists.some(l => i < l.length); i++) for (const l of lists) if (l[i] && seasonal.length < 6 && !seasonal.includes(l[i])) seasonal.push(l[i]);
  const seasonalSection = seasonal.length ? `<section class="wrap sec" aria-labelledby="season-h">
  <div class="sec-head"><h2 id="season-h">Seasonal now</h2><a class="more-link" href="/category/festivals">All festivals &amp; seasons</a></div>
  ${coming.length ? `<p class="chips dated">${coming.map(({ c, d }, i) => `<a class="chip ${TINT_NAMES[i % 5]}" href="/category/${c.id}"><b>${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}</b> ${esc(c.name)}</a>`).join('')}</p>` : ''}
  <div class="grid six">${seasonal.map(homeCard).join('')}</div>
</section>` : '';

  // the biggest sub-collections and tags: those with enough pages to be indexed
  const sets = data.collections.filter(c => c.kind !== 'main' && c.listed).sort(byCount).slice(0, 6);
  const collectionsSection = sets.length ? `<section class="wrap sec" aria-labelledby="col-h">
  <div class="sec-head"><h2 id="col-h">Collections</h2></div>
  ${tiles(sets, 'six')}
</section>` : '';

  const packs = data.collections.some(c => c.indexable && LANDINGS.teachers.pick(c)) ? '/collections/teachers' : '/categories';
  const body = `
<section class="hero">
  <div class="wrap hero-in">
    <h1>Color the world, learn something new</h1>
    <p class="hero-lead">Free printable coloring pages, each with a fact sheet.</p>
    <form class="hero-search" action="/search" method="get" role="search">
      <label class="sr" for="hq">Search coloring pages</label>
      <input id="hq" name="q" type="search" placeholder="Search fox, Holi, penguin, or #42">
      <button type="submit" aria-label="Search">${icon('search', 24)}</button>
    </form>
  </div>
</section>
<section class="wrap sec home-grid" aria-labelledby="new-h">
  <div class="sec-head"><h2 id="new-h">${picked.length ? 'Popular pages' : 'New pages'}</h2><a class="more-link" href="/feed/all.xml">RSS</a></div>
  ${showcase.length ? `<div class="grid six">${showcase.map(homeCard).join('')}</div>` : grid([])}
</section>
${seasonalSection}
<section class="wrap sec" aria-labelledby="cat-h">
  <div class="sec-head"><h2 id="cat-h">Browse by category</h2><a class="more-link" href="/categories">All categories</a></div>
  ${categoryGrid(data)}
</section>
${collectionsSection}
<section class="band">
  <div class="wrap band-in">
    <div><h2>For teachers and parents</h2><p>Print a whole set for the classroom, or download every page in a collection as one PDF.</p></div>
    <a class="btn light" href="${packs}">Browse printable packs</a>
  </div>
</section>`;
  return layout({
    url, body, feed: ['/feed/all.xml', `${SITE.name}: new coloring pages`],
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE.name, url: url.origin, potentialAction: { '@type': 'SearchAction', target: `${url.origin}/search?q={q}`, 'query-input': 'required name=q' } },
  });
}

// The old habitat pages (/habitat/forest, /habitat/seasonal) lead to their category.
function movedHabitat(id, url) {
  if (id === 'more') return redirect(`${url.origin}/`, 301);
  const to = id === THEMES.id ? 'festivals' : REDIRECTS.collections[id] || id;
  return redirect(`${url.origin}/category/${to}`, 301);
}

// /collections/<age|world|teachers>: lists of indexable collections.
function renderCollections(index, key, url) {
  const data = named(index);
  const g = Object.hasOwn(LANDINGS, key) ? LANDINGS[key] : null;
  if (!g) return notFound(url);
  // the main categories lead
  const members = data.collections.filter(c => c.n && c.indexable && g.pick(c)).sort((a, b) => (b.kind === 'main') - (a.kind === 'main') || byCount(a, b));
  if (!members.length) return notFound(url);
  const trail = [['Home', '/'], [g.name, '']];
  const body = `<section class="wrap sec">
  ${crumbs(trail)}
  <h1>${esc(g.name)}</h1>
  <p class="lead">${esc(g.blurb)}</p>
  ${tiles(members)}
</section>`;
  const path = `/collections/${key}`;
  return html(layout({
    title: `${g.name}: coloring pages`,
    description: `${g.blurb} Free to print, each page with a fact sheet.`,
    url, body, canonical: `${url.origin}${path}`,
    jsonLd: { '@context': 'https://schema.org', '@graph': [breadcrumbLd(trail, url.origin, `${url.origin}${path}`)] },
  }));
}

// What a visitor can narrow a collection by: ?age=4-6, ?difficulty=easy, ?style=cute
const FILTERS = { age: 'Age', difficulty: 'Difficulty', style: 'Style' };
const PACK_MAX = 30; // pages in "Download all as one PDF"

// How a tag reads on screen: "Ages 4–6", "Easy", "Holi", "India".
function tagLabel(key, value) {
  if (key === 'age') return `Ages ${String(value).replace('-', '–')}`;
  return titleize(String(value).trim().replace(/\s+/g, '-'));
}

// "Ages 2–8+" from the age tags of some pages, or ''.
function ageRange(pages) {
  let lo = Infinity, hi = 0, plus = false;
  for (const p of pages) for (const a of asList(p.attrs?.age)) {
    const m = a.match(/^(\d+)(?:-(\d+)|(\+))?$/);
    if (!m) continue;
    lo = Math.min(lo, +m[1]); hi = Math.max(hi, +(m[2] || m[1])); if (m[3]) plus = true;
  }
  if (lo === Infinity) return '';
  return plus ? `Ages ${lo}–${hi}+` : lo === hi ? `Age ${lo}` : `Ages ${lo}–${hi}`;
}

// A collection page's title and heading, the broad search it is for: "Forest Animals" ->
// "Free Printable Forest Animal Coloring Pages". Only these plurals are made singular ("Christmas" stays).
const SINGULAR = Object.fromEntries(['animal', 'bird', 'insect', 'flower', 'plant', 'tree', 'scene', 'holiday', 'festival', 'dinosaur', 'pet', 'vehicle', 'fruit', 'vegetable', 'letter', 'number', 'mandala', 'season'].map(w => [`${w}s`, w]));
const SMALL_WORDS = new Set(['and', 'or', 'of', 'the', 'for', 'in', 'on']);
const titleCase = text => text.split(/\s+/).filter(Boolean).map((w, i) => (i && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
function searchTitle(name) {
  // a name the Studio suggested already says it: "Easy coloring pages for ages 4–6"
  if (/colou?ring pages/i.test(name)) return `Free Printable ${titleCase(name)}`;
  const words = name.split(/\s+/).map(w => SINGULAR[w.toLowerCase()] || w).join(' ');
  return `Free Printable ${titleCase(words)} Coloring Pages`;
}

function renderCategory(index, id, url) {
  const data = named(index);
  if (Object.hasOwn(REDIRECTS.collections, id)) return redirect(`${url.origin}/category/${REDIRECTS.collections[id]}${url.search}`, 301);
  const c = data.byId.get(id);
  // a category of the taxonomy always has its address, so that a redirect never ends on an error
  if (!c || (!c.n && !c.tax)) return notFound(url);
  const chosen = {};
  for (const k of Object.keys(FILTERS)) {
    const v = (url.searchParams.get(k) || '').trim().toLowerCase().slice(0, 12);
    if (v) chosen[k] = v;
  }
  const filtered = Object.keys(chosen).length > 0;
  const shown = filtered ? c.pages.filter(p => Object.entries(chosen).every(([k, v]) => asList(p.attrs?.[k]).includes(v))) : c.pages;
  const parent = c.parent && data.byId.get(c.parent);
  const trail = [['Home', '/'], ...(parent ? [[parent.name, `/category/${parent.id}`]] : []), [c.name, '']];
  const plain = `${url.origin}/category/${id}`;

  // narrowing: one row of buttons for each kind of tag the pages here differ in
  const natural = (a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b);
  const href = (k, v) => {
    const q = new URLSearchParams();
    for (const [kk, vv] of Object.entries(chosen)) if (kk !== k) q.set(kk, vv);
    if (chosen[k] !== v) q.set(k, v);
    return `/category/${id}${q.size ? `?${q}` : ''}`;
  };
  const rows = Object.entries(FILTERS).map(([k, label]) => {
    const values = [...new Set(c.pages.flatMap(p => asList(p.attrs?.[k])))].sort(natural);
    if (values.length < 2 && !chosen[k]) return '';
    return `<div class="fgroup" role="group" aria-label="${label}"><b>${label}</b>${values.map(v => `<a class="chip" role="button" href="${href(k, v)}" rel="nofollow" aria-pressed="${chosen[k] === v}">${esc(tagLabel(k, v))}</a>`).join('')}</div>`;
  }).join('');
  const filterBar = rows ? `<div class="filterbar" aria-label="Filter these pages">${rows}</div>` : '';

  const ages = ageRange(c.pages);
  const lead = c.intro || `Free ${c.seo || c.name} coloring pages, each with fun facts.`;
  const packed = shown.slice(0, PACK_MAX);
  const heading1 = c.seo ? `Free Printable ${c.seo} Coloring Pages` : searchTitle(c.name);
  // the Studio's intro is added only when it still fits a search result's description
  const summary = c.n ? `${heading1}: ${c.n} page${c.n === 1 ? '' : 's'} to download and print, each with a fun fact sheet.` : `${heading1}, each with a fun fact sheet. Coming soon.`;
  const metaDesc = c.intro && `${summary} ${c.intro}`.length <= 160 ? `${summary} ${c.intro}` : summary;
  // a main category links to its sub-collections; a sub-collection to its neighbours and its category;
  // anything else (a tag, a theme) to the main categories
  const main = c.kind === 'main' ? c : parent;
  const linked = main ? CATEGORIES.find(m => m.id === main.id).subs.map(t => data.byId.get(t.id)).filter(k => k.id !== id && k.n) : mainsOf(data).filter(k => k.n);
  const chip = (k, i) => `<a class="chip ${TINT_NAMES[i % 5]}" href="/category/${k.id}">${esc(k.name)} <span class="chip-n">${k.n}</span></a>`;
  const up = parent ? `<a class="chip" href="/category/${parent.id}">All ${esc(parent.name)}</a>` : '';
  const related = linked.length || up ? `<nav class="subnav" aria-labelledby="rel-h"><h2 id="rel-h">${c.kind === 'main' ? `Explore ${esc(c.name)}` : parent ? `More in ${esc(parent.name)}` : 'Browse categories'}</h2>${c.kind === 'main' ? tiles(linked, 'six strip') : `<p class="chips">${up}${linked.map(chip).join('')}</p>`}</nav>` : '';
  const body = `<section class="wrap sec">
  ${crumbs(trail)}
  <h1>${esc(heading1)}</h1>
  <p class="lead">${esc(lead)}</p>
  <p class="stat">${c.n ? `${c.n} free page${c.n === 1 ? '' : 's'}${ages ? ` · ${ages}` : ''}` : 'Coming soon'}</p>
  ${related}
  <div class="pack">
    <button class="btn rust" id="dl-all" type="button" hidden>${icon('download', 22)} Download all as one PDF</button>
    <p class="status" id="status" role="status" aria-live="polite">${shown.length > PACK_MAX ? `The PDF holds the first ${PACK_MAX} pages.` : ''}</p>
  </div>
  ${filterBar}
  <p class="showing">Showing ${shown.length} of ${c.n} page${c.n === 1 ? '' : 's'}</p>
  ${filtered && !shown.length ? `<p class="empty">No pages match that yet. <a href="/category/${id}">See all ${esc(c.name)} pages</a>.</p>` : grid(shown)}
  <aside class="about-box" aria-labelledby="about-h">
    <h2 id="about-h">About these pages</h2>
    <p>These ${esc(c.seo || c.name)} coloring pages are free for home and classroom use. Each page has a drawing to color and a fact sheet about what is in it. Download one page as a PDF, or the whole set as a single PDF.</p>
  </aside>
</section>
<script type="application/json" id="pack-data">${JSON.stringify({ name: c.name, pages: packed.map(p => p.id) })}</script>`;
  const indexed = c.indexable && !filtered;
  const labels = Object.entries(chosen).map(([k, v]) => tagLabel(k, v)).join(', ');
  return html(layout({
    title: `${heading1}${filtered ? ` (${labels})` : ''}`,
    description: metaDesc,
    // the newest page's picture, for sharing
    ...(c.pages.length ? { image: pinUrl(newest(c.pages)[0]), imageAlt: newest(c.pages)[0].altText } : {}),
    url, body, canonical: plain, robots: indexed ? '' : 'noindex,follow',
    feed: feedSources(data).some(f => f.id === id && f.pages.some(pinImage)) ? [`/feed/${id}.xml`, `${c.name} coloring pages`] : null,
    jsonLd: { '@context': 'https://schema.org', '@graph': [
      ...(indexed ? [{
        '@type': 'CollectionPage', name: heading1, description: metaDesc, url: plain,
        mainEntity: { '@type': 'ItemList', numberOfItems: c.n, itemListElement: newest(c.pages).slice(0, 50).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${url.origin}/page/${p.id}`, name: heading(p) })) },
      }] : []),
      breadcrumbLd(trail, url.origin, plain),
    ] },
  }));
}

/* ---------------- search ---------------- */

const searchIndexes = new WeakMap(); // the cached list of pages -> its search index, rebuilt with the list

function searchIndexOf(index) {
  let built = searchIndexes.get(index);
  if (built) return built;
  const data = named(index);
  const inCollections = new Map();
  for (const c of data.collections) for (const p of c.pages) inCollections.set(p.id, [...(inCollections.get(p.id) || []), c.name]);
  built = buildIndex(data.pages.map(p => {
    const a = p.attrs || {};
    const names = [p.categoryName, ...(inCollections.get(p.id) || []), ...asList(a.festival), ...asList(a.habitat)];
    const others = Object.entries(a).filter(([k]) => !['festival', 'habitat'].includes(k)).flatMap(([, v]) => asList(v));
    return {
      id: p.id, date: p.publishedAt,
      fields: [[5, `${p.name} ${heading(p)}`], [4, p.subject], [3, names.join(' ')], [2, [...others, p.theme, ...(p.tags || [])].join(' ')], [1, `${p.intro} ${p.body}`]],
    };
  }));
  searchIndexes.set(index, built);
  return built;
}

function renderSearch(index, url) {
  const data = named(index);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const number = parsePicture(q);
  const numbered = number && data.pages.find(p => p.picture_number === number);
  if (numbered) return redirect(`${url.origin}/page/${numbered.id}`, 302);
  const popular = () => [...data.collections].filter(c => c.n && shownTheme(c)).sort((a, b) => b.listed - a.listed || byCount(a, b)).slice(0, 6);
  const pagesById = new Map(data.pages.map(p => [p.id, p]));
  let found = `<p class="lead">Type an animal, plant, place or ${SITE.name} number in the search box.</p>`;
  let hits = null; // how many pages a text search found, for the anonymous counts
  if (number) found = `<p class="lead">No picture with that number (${pictureLabel(number)}).</p>`;
  else if (q) {
    const { full, close, terms: wanted } = search(searchIndexOf(index), q);
    hits = full.length + close.length;
    const collections = wanted.length ? data.collections.filter(c => c.n && nameMatches(c.name, wanted)).sort(byCount).slice(0, 3) : [];
    const lead = collections.length ? `<h2>Collections</h2>${tiles(collections)}<h2>Pages</h2>` : '';
    if (full.length) found = `${lead}<p class="lead">${full.length} page${full.length === 1 ? '' : 's'} found.</p>${grid(full.map(id => pagesById.get(id)))}`;
    else if (close.length) found = `${lead}<p class="lead">No page matches every word. Closest matches:</p>${grid(close.slice(0, 12).map(id => pagesById.get(id)))}`;
    else found = `${collections.length ? `<h2>Collections</h2>${tiles(collections)}` : ''}<p class="lead">No pages found. Try one of these collections:</p>${tiles(popular())}`;
  } else found += `<h2>Popular collections</h2>${tiles(popular())}`;
  const body = `<section class="wrap">
  <h1>${q ? `Results for “${esc(q)}”` : 'Search'}</h1>
  ${found}
</section>${hits === null ? '' : `
<script type="application/json" id="search-data">${JSON.stringify({ q: normalizeQuery(q), n: hits }).replace(/</g, '\\u003c')}</script>`}`;
  return html(layout({ title: q ? `Search: ${q}` : 'Search', url, body, robots: 'noindex,follow' }));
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
  const res = html(layout({ title: 'No picture with that number', url, body, robots: 'noindex', finder: false }), 404);
  res.headers.set('cache-control', 'public, max-age=60');
  return res;
}

/* ---------------- about, contact, terms, privacy ---------------- */

const mail = () => `<a href="mailto:${esc(SITE.email)}">${esc(SITE.email)}</a>`;

function textPage(url, title, description, content) {
  return layout({ title, description, url, body: `<section class="wrap narrow prose">\n  <h1>${esc(title)}</h1>\n  ${content}\n</section>` });
}

// A mascot pose: WebP with a PNG fallback. Only the hero one is loaded eagerly.
function mascot(pose, alt = '', eager = false) {
  return `<picture><source srcset="/brand/mascot/rangoo-${pose}.webp" type="image/webp"><img src="/brand/mascot/rangoo-${pose}.png" alt="${esc(alt)}" width="480" height="480" ${eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"'}></picture>`;
}

const FAQ = [
  ['Is Rangoo free?', 'Yes. Every page is free to download, print and color.'],
  ['Can I use the pages in my classroom?', 'Yes. Print as many copies as your class needs.'],
  ['Can I share the pages?', 'Please share the link to the page. Don’t sell the pages or put them in products without asking us.'],
  ['How often are new pages added?', 'Every week, with extra pages before festivals and holidays.'],
  ['Do you track children or use cookies?', 'No. There are no accounts, no cookies and no ads that track anyone.'],
];

function renderAbout(url) {
  const { maker, city, social } = SITE;
  const link = (name, href) => href ? `<a href="${esc(href)}" rel="me noopener" target="_blank">${name}</a>` : name;
  const madeBy = maker && city ? `${esc(SITE.name)} is made by ${esc(maker)} in ${esc(city)}. ` : '';
  const body = `
<section class="about-hero">
  <div class="wrap about-hero-in">
    <div class="about-hero-text">
      <p class="eyebrow">ABOUT</p>
      <h1>Meet ${esc(SITE.name)}</h1>
      <p class="hero-lead">${esc(SITE.name)} makes free coloring pages with real facts inside. Every page has a drawing to color and a fact sheet about what’s in it. Download it as a PDF, print it, or color it on screen, free for home and classroom use.</p>
    </div>
    <div class="mascot m-hero">${mascot('wave', 'Rangoo the red panda waving hello', true)}</div>
  </div>
</section>
<div class="wrap about">
  <section class="a-row" aria-labelledby="story-h">
    <div class="a-card"><h2 id="story-h">The Rangoo story</h2>
      <p>${esc(SITE.name)} is a curious little red panda from the Himalayan forests who never goes anywhere without a crayon. “Rang” means colour, and ${esc(SITE.name)} believes the whole world is worth coloring: wild animals, faraway places, festivals and seasons.</p></div>
    <div class="mascot">${mascot('read')}</div>
  </section>
  <section class="a-card" aria-labelledby="who-h">
    <h2 id="who-h">Who makes ${esc(SITE.name)}</h2>
    <p>${madeBy}I wanted coloring pages that teach something, so every drawing comes with real facts. ${esc(SITE.name)} is growing into a family brand with more to come, and the pages will always stay free.</p>
  </section>
  <section class="a-row" aria-labelledby="check-h">
    <div class="a-card"><h2 id="check-h">How we check every page</h2>
      <ul class="a-list">
        <li>Facts are checked against trusted sources before a page goes live.</li>
        <li>Every drawing is checked so colors stay inside the lines, on paper and on screen.</li>
        <li>The drawings and texts are AI-assisted, and every page is reviewed by a person before it is published.</li>
      </ul></div>
    <div class="mascot">${mascot('magnify')}</div>
  </section>
  <section class="a-card" aria-labelledby="num-h">
    <h2 id="num-h">Page numbers</h2>
    <p>Every page has its own number and QR code, so a printed sheet always leads back to the right page here. Type the number into the search box to find it.</p>
  </section>
  <section class="a-row peek-row" aria-labelledby="faq-h">
    <div class="mascot m-peek">${mascot('peek')}</div>
    <div class="a-card"><h2 id="faq-h">Questions</h2>
      <div class="faq">${FAQ.map(([q, ans]) => `<details><summary>${esc(q)}</summary><p>${esc(ans)}</p></details>`).join('')}</div></div>
  </section>
  <section class="a-row" aria-labelledby="req-h">
    <div class="a-card"><h2 id="req-h">Request a page</h2>
      <p>Is there an animal, place or festival you’d love to color? Tell us and ${esc(SITE.name)} might draw it next.</p>
      <p><a class="btn rust" href="/contact">Suggest a page</a></p></div>
    <div class="mascot">${mascot('crayon')}</div>
  </section>
  <p class="a-note">${mascot('sleep')}<span>Made with crayons and curiosity. Follow ${esc(SITE.name)} on ${link('Pinterest', social.pinterest)} and ${link('Instagram', social.instagram)}.</span></p>
</div>`;
  return layout({
    title: `About ${SITE.name}`, description: `${SITE.name} makes free coloring pages with real facts inside, for home and classroom use.`, url, body,
    jsonLd: { '@context': 'https://schema.org', '@graph': [
      { '@type': 'Organization', name: SITE.name, url: url.origin, logo: `${url.origin}/brand/logo.png`, ...(social.pinterest || social.instagram ? { sameAs: [social.pinterest, social.instagram].filter(Boolean) } : {}) },
      { '@type': 'FAQPage', mainEntity: FAQ.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } })) },
    ] },
  });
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
    <li>Download, print and color our pages for free, for personal, home and classroom use.</li>
    <li>Teachers can print copies for their students and use them in lessons.</li>
    <li>Share photos of your finished, colored pages, for example on social media. A mention of ${esc(SITE.name)} is appreciated.</li>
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
  <p>Last updated: 24 December 2026</p>
  <p>${esc(SITE.name)} is used by children and the grown-ups who print with them. We collect as little as possible.</p>
  <h2>Who we are</h2>
  <p>${esc(SITE.name)} (${esc(SITE.domain)}) is run by Vinay S, based in New South Wales, Australia. Contact: ${mail()}.</p>
  <h2>Children</h2>
  <p>You don’t need an account, name or email to use this site. We don’t knowingly collect personal information from children. Children should ask a grown-up before emailing us. If a child has sent us personal information, tell us and we will delete it.</p>
  <h2>For parents (United States: COPPA)</h2>
  <p>${esc(SITE.name)} is made for children. We do not ask children for personal information, and we don’t allow children to sign up, comment or upload. The only sign-up is the email list for parents, below. If a child under 13 emails us, we use the email only to reply (or ask a parent to contact us) and then delete it. Parents can ask us to review or delete anything their child sent by emailing ${mail()}.</p>
  <h2 id="email-updates">Email updates (for parents)</h2>
  <p>Parents can sign up to get new coloring pages by email. If you do, we collect your email address and your country. We use them only to send you new-page updates. Your country lets us send content that is relevant where you live, such as seasonal packs.</p>
  <p>We use MailerLite to store the list and send the emails. The sign-up form sends your details from your browser straight to MailerLite. They don’t pass through, or get stored on, this website. You’ll be asked to confirm your email address before you’re added, and every email has an unsubscribe link, so you can stop at any time. We collect no information about children for this list. It is for parents only. To have your details deleted, unsubscribe or email ${mail()}.</p>
  <h2>Cookies</h2>
  <p>This site sets no tracking or advertising cookies. Cloudflare, which protects the site, may set a strictly necessary security cookie if it needs to check that a visitor isn’t a bot.</p>
  <h2>Page-view statistics</h2>
  <p>We count page views with Cloudflare Web Analytics. It uses no cookies, the numbers are anonymous, and they are not used to follow anyone from site to site.</p>
  <h2>Anonymous counts of what is used</h2>
  <p>We also keep simple counts of how the site is used: which picture was viewed, downloaded, printed or coloured on screen, the words typed into the search box, and the country the visit came from. Each count is saved on its own, with no cookie, no IP address, no device details and no user ID, so it can’t be linked to a person or followed from one visit to the next. We use the counts to see which pictures are loved and which are missing. What you type is not recorded as you type, and nothing is kept per keystroke. A search you run is counted, and so are the words you typed and then left without searching, once. Searches that look like an email address or a phone number are not counted. The counts are deleted after three months.</p>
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

// The face beside the wow fact: the page's own emoji, else an animal in its subject or name, else its theme, else none.
function subjectEmoji(p) {
  const texts = [p.subject, p.name].map(t => String(t || '').toLowerCase());
  return p.emoji || texts.map(t => emojiIn(ANIMAL_EMOJI, t)).find(Boolean) || THEME_EMOJI[p.themeSlug] || '';
}

function factSection(p, finds) {
  const raw = p.record.facts && typeof p.record.facts === 'object' ? p.record.facts : {};
  const type = typeOf(p.record);
  // card lines and the first-person "wow" apply only while the sentence they came from is unchanged
  const current = (x, of) => (x && !x.edited && str(x.of) === of ? str(x.line ?? x.text) : '');
  const size = sizeParts(str(raw.size));
  const cards = FACT_CARDS[type].map(([k, , label]) => [k, label, current(p.record.cardLines?.[k], str(raw[k])) || (k === 'size' ? size.compare : str(raw[k]))]).filter(c => c[2]);
  const wow = current(p.record.wowFirst, str(raw.wow)) || str(raw.wow);

  // "Meet the badger": the facts on small tiles, and the wow fact in a box of its own
  const face = subjectEmoji(p);
  const subject = String(p.subject || '').toLowerCase();
  const meetName = subject && subject.length <= 24 ? `Meet the ${subject}` : 'Fun facts';
  const tilesHtml = cards.length ? `<ul class="ftiles">${cards.map(([k, label, value], i) =>
    `<li class="ftile ${TINT_NAMES[i % 5]}"><span class="ficon">${icon(FIELD_ICON[k] || 'star', 22)}</span><h3>${esc(label)}</h3><p>${esc(value)}</p></li>`).join('')}</ul>` : '';
  const wowBox = wow ? `<div class="wowbox"><span class="wow-star">${icon('star', 28)}</span><div><h3>Wow!</h3><p>${esc(wow)}</p></div></div>` : '';
  const meet = tilesHtml || wowBox ? `<section class="meet" aria-labelledby="meet-h">
      <h2 id="meet-h">${face ? `<span class="face" aria-hidden="true">${face}</span> ` : ''}${esc(meetName)}</h2>
      ${tilesHtml}
      ${wowBox}
    </section>` : '';
  const colours = p.colours.length ? `<section class="colors" aria-labelledby="col-h">
      <h2 id="col-h">Colors to use</h2>
      <ul class="swatches">${p.colours.map(c => `<li><span class="dot" aria-hidden="true"${swatch(c.name) || swatch(c.parts)}></span><span><strong>${esc(c.name)}</strong> ${esc(c.parts)}</span></li>`).join('')}</ul>
    </section>` : '';
  const find = finds.length ? `<section class="finds" aria-labelledby="find-h">
      <h2 id="find-h">Can you find these?</h2>
      <ul>${finds.map(f => `<li><label><input type="checkbox"><span>${esc(f)}</span></label></li>`).join('')}</ul>
    </section>` : '';
  // grown-ups get what the cards do not say: the exact size, and facts with no card of their own
  const shown = new Set(cards.map(c => c[0]));
  const extra = [
    ['Did you know?', str(raw.know)],
    ...cards.filter(([k, , value]) => k === 'size' && str(raw[k]) !== value).map(([k]) => ['Exact size', str(raw[k])]),
    ...(shown.has('size') ? [] : [['Size', str(raw.size)]]),
    ...Object.entries(EXTRA_FACTS).filter(([k]) => !shown.has(k)).map(([k, label]) => [label, str(raw[k])]),
  ].filter(([, value]) => value);
  const questions = [].concat(p.record.questions || []).map(str).filter(Boolean).slice(0, 2);
  const grown = extra.length || questions.length ? `<details class="grown" id="grown">
      <summary>For grown-ups</summary>
      <dl>${extra.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
      ${questions.length ? `<h3>Talk about it</h3><ul>${questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
    </details>` : '';
  return [meet, colours, find, grown].filter(Boolean).join('\n    ');
}

// The collection (if listed on its own) that is exactly one tag: Christmas, Holi, India...
function tagCollection(data, key, value) {
  const exact = key === 'festival' && data.byId.get(value);
  if (exact && exact.indexable) return exact;
  return data.collections.find(c => c.indexable && Object.entries(c.filter).filter(([, v]) => asList(v).length).length === 1
    && asList(c.filter[key]).length === 1 && asList(c.filter[key])[0] === value);
}

// Tags under the heading: a link when there is a big enough collection of it, else plain text.
function tagList(data, p) {
  const a = p.attrs || {};
  const tag = (label, col) => col ? `<a class="chip tag" href="/category/${col.id}">${esc(label)}</a>` : `<span class="chip tag">${esc(label)}</span>`;
  const out = [];
  const festivals = asList(a.festival);
  for (const f of festivals) out.push(tag(tagLabel('festival', f), tagCollection(data, 'festival', f)));
  // a theme that is not a festival ("River")
  if (!festivals.length && p.themeSlug) { const col = data.byId.get(p.themeSlug); out.push(tag(titleize(p.themeSlug), col && col.indexable ? col : null)); }
  for (const v of asList(a.age)) out.push(tag(tagLabel('age', v), tagCollection(data, 'age', v)));
  for (const v of asList(a.difficulty)) out.push(tag(tagLabel('difficulty', v), tagCollection(data, 'difficulty', v)));
  for (const v of asList(a.region).filter(r => r !== 'global')) out.push(tag(tagLabel('region', v), tagCollection(data, 'region', v)));
  return out.join(' ');
}

// The list turned so that it starts just after this page: every page then gets links from its neighbours,
// not only the newest few from everywhere.
function after(pages, id) {
  const i = pages.findIndex(x => x.id === id);
  return i < 0 ? pages : [...pages.slice(i + 1), ...pages.slice(0, i)];
}

const MORE_IN = 6, ALSO_LIKE = 4;

// The animal a page shows (as its emoji), worked out once per page: the patterns are built once, longest name first.
const ANIMAL_PATTERNS = Object.keys(ANIMAL_EMOJI).sort((a, b) => b.length - a.length).map(k => [new RegExp(`(^|[^a-z])${k}(s|es)?([^a-z]|$)`), ANIMAL_EMOJI[k]]);
const animals = new WeakMap();
function animalOf(x) {
  if (!animals.has(x)) { const text = `${x.subject} ${x.name}`.toLowerCase(); animals.set(x, ANIMAL_PATTERNS.find(([re]) => re.test(text))?.[1] || ''); }
  return animals.get(x);
}

// Siblings from the same main category, those of the same sub-collection first.
function siblings(data, p) {
  const { category, sub } = trailOf(p);
  if (!category) return [];
  const all = after(data.pages.filter(x => x.main === category.id), p.id);
  const near = x => Boolean(sub && x.taxTags.includes(sub.tag));
  return [...all.filter(near), ...all.filter(x => !near(x))].slice(0, MORE_IN);
}

// Pages that share something with this one: the same animal counts most, then festival, sub-collection and
// the Scenes and Cute tags. Too few of those: the next pages along fill the row.
function alsoLike(data, p, taken) {
  const mine = animalOf(p), festivals = asList(p.attrs?.festival);
  const score = x => (x.subject === p.subject || (mine && animalOf(x) === mine) ? 100 : 0)
    + (festivals.some(f => asList(x.attrs?.festival).includes(f)) ? 20 : 0)
    + x.taxTags.filter(t => p.taxTags.includes(t)).length * 10
    + (x.main && x.main === p.main ? 1 : 0); // between equals, and to fill the row: the same category
  const skip = new Set([p.id, ...taken.map(x => x.id)]);
  const others = after(data.pages, p.id).filter(x => !skip.has(x.id));
  return others.map(x => [x, score(x)]).sort((a, b) => b[1] - a[1]).map(([x]) => x).slice(0, ALSO_LIKE);
}

async function renderPage(env, ctx, id, url) {
  const data = named(await getIndex(env, ctx));
  const p = await getPage(env, id, [...data.categories, ...data.studioCols]);
  if (!p) {
    const moved = REDIRECTS.pages[id];
    return moved ? redirect(`${url.origin}/page/${moved}${url.search}`, 301) : notFound(url);
  }
  const categoryName = data.pages.find(x => x.id === p.id)?.categoryName || p.categoryName || '';
  const { category, sub } = trailOf(p);
  // the index's copy of this page carries the same fields the other pages are compared on
  const listed = data.pages.find(x => x.id === p.id) || p;
  const more = siblings(data, listed);
  const also = alsoLike(data, listed, more);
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
  // the trail follows the page's home collection
  const trail = [
    ['Home', '/'],
    ...(category ? [[category.name, `/category/${category.id}`]] : []),
    ...(sub ? [[sub.name, `/category/${sub.id}`]] : []),
    [h1, ''],
  ];
  const upLinks = [sub, category].filter(Boolean).map(x => `<a href="/category/${x.id}">All ${esc(x.name)} pages</a>`).join('');
  const home = [category, sub].filter(Boolean).map(x => `<a href="/category/${x.id}">${esc(x.name)}</a>`).join(' › ') || esc(categoryName);
  const body = `<article class="wrap pv-wrap">
  ${crumbs(trail)}
  <div class="pv">
    <div class="pv-art">
      <div class="art-card" id="art-box">
        <img id="art-img" src="${imgUrl(p)}" alt="${esc(p.altText)}" width="600" height="804" loading="eager" fetchpriority="high">
      </div>
      ${sample ? `<figure class="ref" id="ref">
        <img src="${sample}" alt="${esc(`Colored example: ${p.altText}`)}" width="600" height="804" decoding="async">
        <figcaption><b>Colored example</b>For ideas. The download and print are the outline above.</figcaption>
      </figure>` : ''}
    </div>
    <div class="pv-info">
      <p class="meta">${p.picture_number ? `<span class="pill-dark">#${p.picture_number}</span>` : ''} ${home}</p>
      <h1>${esc(h1)} Coloring Page</h1>
      ${p.intro ? `<p class="lead">${esc(p.intro)}</p>` : ''}
      <button class="dl-main" id="dl" type="button">${icon('download', 28)}<span>Download free PDF<small>Coloring page + fact sheet, A4</small></span></button>
      <div class="subs">
        <a class="btn sub" id="print" href="/page/${p.id}/print" target="_blank" rel="noopener">${icon('printer', 20)} Print</a>
        <button class="btn sub" id="png" type="button">${icon('image', 20)} PNG</button>
        <button class="btn sub" id="paint" type="button" aria-haspopup="dialog">${icon('palette', 20)} Color online</button>
        <a class="btn sub" id="pin" href="${esc(pinLink)}" target="_blank" rel="noopener">${icon('pin', 20)} Pinterest</a>
      </div>
      <p class="status" id="status" role="status" aria-live="polite"></p>
      ${signup('card', 'Enjoyed this? Parents, get new pages by email', 'card')}
      <p class="tags">${tagList(data, p)}</p>
      ${factSection(p, finds)}
    </div>
  </div>
  ${more.length ? `<section class="more" aria-labelledby="more-h"><h2 id="more-h">More in ${esc(category.name)}</h2><div class="grid six">${more.map(card).join('')}</div><p class="uplinks">${upLinks}</p></section>` : ''}
  ${also.length ? `<section class="more" aria-labelledby="also-h"><h2 id="also-h">You might also like</h2>${grid(also)}</section>` : ''}
</article>
<div class="sticky-bar"><button class="dl-main" id="dl-bar" type="button">${icon('download', 24)}<span>Download free PDF</span></button></div>
<script type="application/json" id="page-data">${JSON.stringify(pageData).replace(/</g, '\\u003c')}</script>`;
  const images = [url.origin + imgUrl(p), ...(sample ? [url.origin + sample] : [])];
  return html(layout({
    title, description, url, body, image: pinUrl(p), imageAlt: p.altText, canonical: pageUrl, bodyClass: 'has-bar',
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
  const data = named(await getIndex(env, ctx));
  const p = await getPage(env, id, [...data.categories, ...data.studioCols]);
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
try { navigator.sendBeacon('/e', new Blob([JSON.stringify({ type: 'print', id: ${JSON.stringify(p.id)} })], { type: 'application/json' })); } catch (e) { /* counting never blocks printing */ }
const art = document.getElementById('art');
if (art.complete && art.naturalWidth) window.print();
else art.addEventListener('load', () => window.print(), { once: true });
</script>
</body>
</html>`);
}

/* ---------------- printed books (Live books from the Studio) ---------------- */

const BOOK_NOTE = 'Printed books are an optional extra. Every coloring page stays free to download and print online.';

// "Ages 4-8" / "4 to 8" / "3+" -> { min, max } for the structured data
function ageBounds(text) {
  const m = String(text).match(/(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})/) || String(text).match(/(\d{1,2})\s*\+/);
  return m ? { min: Number(m[1]), max: m[2] ? Number(m[2]) : undefined } : null;
}

// "$9.99" -> { price: '9.99', currency: 'USD' }; nothing when the price is not a plain amount
function priceParts(text) {
  const t = String(text).trim();
  const m = t.match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!m) return null;
  const code = (t.match(/\b(USD|GBP|EUR|INR|CAD|AUD)\b/i) || [])[1];
  const currency = code ? code.toUpperCase() : t.includes('£') ? 'GBP' : t.includes('€') ? 'EUR' : t.includes('₹') ? 'INR' : t.includes('$') ? 'USD' : '';
  return currency ? { price: m[1].replace(',', '.'), currency } : null;
}

const coverUrl = b => `/books/${b.id}/cover.webp`;
const pagesText = n => `${n} coloring page${n === 1 ? '' : 's'}`;

function buyButton(b, cls = '') {
  return `<a class="btn rust buy ${cls}" href="${esc(b.buyUrl)}" target="_blank" rel="noopener">${icon('book', 20)} Buy printed book<span class="sr"> (opens in a new tab)</span></a>`;
}

function bookCover(b, size, eager) {
  return b.hasCover
    ? `<img class="bk-img" src="${coverUrl(b)}" alt="Cover of ${esc(b.title)}" width="600" height="804"${eager ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}>`
    : `<span class="bk-img bk-none" role="img" aria-label="${esc(b.title)}">${icon('book', size)}</span>`;
}

function renderBooks(index, url) {
  const books = liveBooks;
  const head = `<section class="about-hero books-hero"><div class="wrap">
    <p class="eyebrow">PRINTED BOOKS</p><h1>${esc(SITE.name)} printed coloring books</h1>
    <p class="hero-lead">${books.length ? 'Pages from the site, bound into a real book with a fact sheet for every picture.' : 'Optional printed versions of the pages you already know.'}${books.length ? ' ' + esc(BOOK_NOTE) : ''}</p></div></section>`;
  const cards = books.map(b => `<article class="bk-card">
      <a class="bk-cover" href="/books/${b.id}" tabindex="-1" aria-hidden="true">${bookCover(b, 64)}</a>
      <div class="bk-body">
        <h2><a href="/books/${b.id}">${esc(b.title)}</a></h2>
        ${b.subtitle ? `<p class="bk-sub">${esc(b.subtitle)}</p>` : ''}
        <p class="bk-meta">${[b.pageCount ? pagesText(b.pageCount) : '', b.ageRange].filter(Boolean).map(esc).join(' · ')}</p>
        ${b.blurb ? `<p class="bk-blurb">${esc(b.blurb.length > 170 ? b.blurb.slice(0, 167).replace(/\s+\S*$/, '') + '…' : b.blurb)}</p>` : ''}
        <p class="bk-buyrow">${b.price ? `<span class="bk-price">${esc(b.price)}</span>` : ''}${buyButton(b)}</p>
        <a class="bk-more" href="/books/${b.id}">See inside</a>
      </div></article>`).join('');
  const body = `${head}<div class="wrap sec">${books.length
    ? `<div class="bk-grid">${cards}</div>`
    : `<div class="a-card bk-empty"><h2>Printed books coming soon</h2><p>We are putting the first ${esc(SITE.name)} coloring books together. Until then, every page on the site is free to print at home.</p><p><a class="btn rust" href="/">Browse the free coloring pages</a></p></div>`}
    <p class="bk-note">${esc(BOOK_NOTE)}</p></div>`;
  return html(layout({
    title: 'Printed Coloring Books',
    description: books.length ? `Printed ${SITE.name} coloring books with a fact sheet for every picture. ${BOOK_NOTE}` : `Printed ${SITE.name} coloring books are coming soon. Every coloring page stays free online.`,
    url, body, robots: books.length ? '' : 'noindex,follow',
    image: books.length && books[0].hasCover ? coverUrl(books[0]) : '', imageAlt: books.length && books[0].hasCover ? `Cover of ${books[0].title}` : '',
    jsonLd: books.length ? { '@context': 'https://schema.org', '@graph': [
      { '@type': 'CollectionPage', name: `${SITE.name} printed coloring books`, url: `${url.origin}/books`, isPartOf: { '@type': 'WebSite', name: SITE.name, url: url.origin } },
      { '@type': 'ItemList', itemListElement: books.map((b, i) => ({ '@type': 'ListItem', position: i + 1, url: `${url.origin}/books/${b.id}`, name: b.title })) },
      breadcrumbLd([['Home', '/'], ['Books', '']], url.origin, `${url.origin}/books`),
    ] } : null,
  }));
}

function renderBook(index, id, url) {
  const b = liveBooks.find(x => x.id === id);
  if (!b) return notFound(url);
  const data = named(index), byId = new Map(data.pages.map(p => [p.id, p]));
  const samples = b.samplePageIds.map(x => byId.get(x)).filter(p => p && (p.hasPreview || p.hasPin)).slice(0, 4);
  const trail = [['Home', '/'], ['Books', '/books'], [b.title, '']];
  const facts = [b.pageCount ? pagesText(b.pageCount) : '', b.ageRange, b.printedPages ? `${b.printedPages} printed pages` : ''].filter(Boolean);
  const body = `<div class="wrap sec">
  ${crumbs(trail)}
  <article class="bk-one">
    <div class="bk-bigcover">${bookCover(b, 120, true)}</div>
    <div class="bk-info">
      <p class="eyebrow">PRINTED BOOK</p>
      <h1>${esc(b.title)}</h1>
      ${b.subtitle ? `<p class="bk-sub">${esc(b.subtitle)}</p>` : ''}
      ${facts.length ? `<ul class="bk-facts">${facts.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
      ${b.blurb ? `<p class="bk-full">${esc(b.blurb)}</p>` : ''}
      <p class="bk-buyrow">${b.price ? `<span class="bk-price big">${esc(b.price)}</span>` : ''}${buyButton(b, 'big')}</p>
      <p class="bk-note">${esc(BOOK_NOTE)} The Buy button opens the printer's shop in a new tab.</p>
    </div>
  </article>
  ${samples.length ? `<section class="sec" aria-labelledby="bk-in"><h2 id="bk-in">A few pages from inside</h2>
    <p class="bk-note">These pages are also free to print on the site.</p>
    <ul class="bk-samples">${samples.map(p => `<li><a href="/page/${p.id}"><img src="${imgUrl(p)}" alt="${esc(p.altText)}" width="600" height="804" loading="lazy" decoding="async"><span>${esc(heading(p))}</span></a></li>`).join('')}</ul></section>` : ''}
</div>`;
  const pp = priceParts(b.price), ages = ageBounds(b.ageRange);
  const desc = (b.blurb || `${b.title}, a printed ${SITE.name} coloring book.`).slice(0, 300);
  return html(layout({
    title: `${b.title}: Printed Coloring Book`,
    description: desc.length > 155 ? desc.slice(0, 152).replace(/\s+\S*$/, '') + '…' : desc,
    url, body, image: b.hasCover ? coverUrl(b) : '', imageAlt: b.hasCover ? `Cover of ${b.title}` : '',
    jsonLd: { '@context': 'https://schema.org', '@graph': [
      { '@type': ['Product', 'Book'], '@id': `${url.origin}/books/${b.id}#book`, name: b.title, ...(b.subtitle ? { alternateName: b.subtitle } : {}),
        description: b.blurb || desc, url: `${url.origin}/books/${b.id}`, ...(b.hasCover ? { image: `${url.origin}${coverUrl(b)}` } : {}),
        brand: { '@type': 'Brand', name: SITE.name }, author: { '@type': 'Organization', name: SITE.name, url: url.origin }, bookFormat: 'https://schema.org/Paperback',
        inLanguage: 'en', isAccessibleForFree: false, ...(b.printedPages ? { numberOfPages: b.printedPages } : {}),
        ...(ages ? { audience: { '@type': 'PeopleAudience', suggestedMinAge: ages.min, ...(ages.max ? { suggestedMaxAge: ages.max } : {}) } } : {}),
        ...(pp ? { offers: { '@type': 'Offer', url: b.buyUrl, price: pp.price, priceCurrency: pp.currency, availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition' } } : {}) },
      breadcrumbLd(trail, url.origin, `${url.origin}/books/${b.id}`),
    ] },
  }));
}

// A Live book's cover picture. The Studio only hands out the cover, never the book's PDFs.
async function serveBookCover(env, id) {
  if (!liveBooks.some(b => b.id === id) && !(await getBooks(env)).some(b => b.id === id)) return new Response('Not found', { status: 404 });
  const obj = await studio(env).getBookFile(id, 'cover.webp');
  if (!obj || !obj.body) return new Response('Not found', { status: 404 });
  return new Response(obj.body, { headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });
}

function xml(body, type = 'application/xml', maxAge = 3600) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
    headers: { 'content-type': `${type}; charset=utf-8`, 'cache-control': `public, max-age=${maxAge}` },
  });
}

function renderSitemap(index, url) {
  const data = named(index);
  const o = url.origin;
  const indexable = data.collections.filter(c => c.indexable);
  const urls = [
    `${o}/`,
    `${o}/categories`,
    ...Object.keys(TEXT_PAGES).map(path => `${o}${path}`),
    ...(liveBooks.length ? [`${o}/books`, ...liveBooks.map(b => `${o}/books/${b.id}`)] : []),
    ...Object.entries(LANDINGS).filter(([, g]) => indexable.some(g.pick)).map(([k]) => `${o}/collections/${k}`),
    ...indexable.map(c => `${o}/category/${c.id}`),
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

/* The pages of a collection's feed: the pages whose home category it is. A collection that is not a
   category of its own (a festival or a filter) holds the pages that fit its filter. Theme listings and a
   collection the Studio switched off for Pinterest have no feed. Published pages only (all the site knows). */
function feedPages(data, c) {
  if (!c || !c.feed || c.kind === 'theme') return [];
  const own = data.pages.filter(p => p.category === c.id);
  return own.length ? own : c.pages;
}
/* Every feed there can be: the Studio's collections, plus each page category that is not a collection
   of its own (the newer categories such as Alphabet A-Z). { id, name, pages, link } */
function feedSources(data) {
  const linkOf = id => { const to = REDIRECTS.collections[id] || id; return data.byId.has(to) ? `/category/${to}` : '/'; };
  const out = data.studioCols.map(c => ({ id: c.id, name: c.name, pages: feedPages(data, c), link: linkOf(c.id) }));
  const seen = new Set(out.map(c => c.id));
  for (const p of data.pages) {
    if (!p.category || seen.has(p.category)) continue;
    seen.add(p.category);
    out.push({ id: p.category, name: p.categoryName || titleize(p.category), pages: data.pages.filter(q => q.category === p.category), link: linkOf(p.category) });
  }
  // and one for each category of the taxonomy that has none yet
  for (const c of data.collections) if (c.tax && c.n && !seen.has(c.id) && !Object.hasOwn(REDIRECTS.collections, c.id)) out.push({ id: c.id, name: c.name, pages: c.pages, link: `/category/${c.id}` });
  return out;
}

/* /feed/ and /feeds: every feed there is, with its name and number of items */
function renderFeedIndex(index, url) {
  const data = named(index);
  const row = (path, name, pages) => ({ path, name, n: Math.min(pages.filter(pinImage).length, FEED_ITEMS), total: pages.filter(pinImage).length });
  const rows = [row('/feed/all.xml', 'All new coloring pages', data.pages)]
    .concat(feedSources(data).map(c => row(`/feed/${c.id}.xml`, c.name, c.pages)).filter(r => r.total > 0).sort((a, b) => a.name.localeCompare(b.name)));
  const list = rows.map(r => `<tr><td>${esc(r.name)}</td><td><a href="${esc(r.path)}">${esc(url.origin + r.path)}</a></td><td>${r.n}${r.total > r.n ? ` <span class="note">(newest ${r.n} of ${r.total})</span>` : ''}</td></tr>`).join('\n');
  const body = `<section class="wrap narrow"><h1>RSS feeds</h1>
<p>One feed for every category with published pages (${rows.length} in all). Each feed lists the newest ${FEED_ITEMS} pages, each with its title, link, description, date and picture. Copy the address into Pinterest, or any feed reader.</p>
<table class="feed-table" style="width:100%;text-align:left;border-collapse:collapse;word-break:break-all"><thead><tr><th>Category</th><th>Feed address</th><th>Items</th></tr></thead><tbody>
${list}
</tbody></table></section>`;
  return html(layout({ title: 'RSS feeds', url, robots: 'noindex', body }), 200);
}

async function renderRss(env, index, id, url) {
  const data = named(index);
  const all = id === 'all';
  const c = all ? null : feedSources(data).find(x => x.id === id);
  const pages = all ? data.pages : c ? c.pages : [];
  // no empty feeds: a collection needs at least one published page that has a pin picture
  if (all ? !pages.some(pinImage) : (!c || !pages.some(pinImage))) return new Response('Not found', { status: 404 });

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
<link>${esc(url.origin + (all ? '/' : c.link))}</link>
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
  return layout({ title: 'Page not found', url, robots: 'noindex', body: `<section class="wrap narrow"><h1>We couldn’t find that page</h1><p>It may not be published yet. <a href="/">Go to the home page</a> or try the search box.</p></section>` });
}
function notFound(url) { return html(notFoundHtml(url), 404); }
