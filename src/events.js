// Anonymous event counts: POST /e writes ONE Workers Analytics Engine data point per event.
// Nothing that could identify a person is read or stored: no cookie, no IP address, no user agent, no user id.
// The only detail taken from the request is the visitor's country, which Cloudflare provides (request.cf.country).
// The data point is  blobs = [type, page id or search words, country], doubles = [1], index = page id or type.

export const PAGE_EVENTS = ['view', 'download_pdf', 'download_png', 'print', 'color_online']; // carry a published page id
export const SEARCH_EVENTS = ['search', 'search_zero', 'search_abandoned'];                   // carry the search words (abandoned: typed, never run)
export const PLAIN_EVENTS = ['newsletter_signup'];                                              // carry nothing: the type alone is counted
export const EVENT_TYPES = [...PAGE_EVENTS, ...SEARCH_EVENTS, ...PLAIN_EVENTS];

const SITE_HOSTS = new Set(['colorwithrangoo.com', 'www.colorwithrangoo.com']);
const MAX_BODY = 2048;

// Lower case, no accents, letters and digits only, one space between words, at most 60 characters.
export function normalizeQuery(q) {
  return String(q ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60).trim();
}

// Searching for (or typing) an email address or a phone number is not counted: the words would identify someone.
const looksPersonal = raw => /@/.test(raw) || /\d{6,}/.test(raw.replace(/[\s().+-]/g, ''));

// Only the site's own pages may send events. (EVENT_ORIGINS, a comma-separated list, is for local testing and is not set in production.)
function originOk(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  let u;
  try { u = new URL(origin); } catch { return false; }
  if (u.protocol === 'https:' && !u.port && SITE_HOSTS.has(u.hostname)) return true;
  return String(env.EVENT_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean).includes(u.origin);
}

const reply = (status, headers = {}) => new Response(null, { status, headers: { 'cache-control': 'no-store', ...headers } });

// publishedIds: async () => Set of the ids of the published pages
export async function handleEvent(request, env, publishedIds) {
  if (request.method !== 'POST') return reply(405, { allow: 'POST' });
  if (!originOk(request, env)) return reply(403);
  const length = Number(request.headers.get('content-length') || 0);
  if (!length) return reply(411);
  if (length > MAX_BODY) return reply(413);

  let body;
  try { body = JSON.parse(await request.text()); } catch { return reply(400); }
  if (!body || typeof body !== 'object' || typeof body.type !== 'string' || !EVENT_TYPES.includes(body.type)) return reply(400);

  const type = body.type;
  let label, index = type;
  if (PAGE_EVENTS.includes(type)) {
    const id = body.id;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,120}$/.test(id) || !(await publishedIds()).has(id)) return reply(400);
    label = id;
    index = id.slice(0, 96); // an index may be at most 96 bytes
  } else if (PLAIN_EVENTS.includes(type)) {
    label = ''; // the type only: never an email address or anything else the visitor typed
  } else {
    if (typeof body.q !== 'string') return reply(400);
    if (looksPersonal(body.q)) return reply(204); // accepted, not recorded
    label = normalizeQuery(body.q);
    if (!label) return reply(400);
  }

  if (env.EVENTS) env.EVENTS.writeDataPoint({ blobs: [type, label, (request.cf && request.cf.country) || ''], doubles: [1], indexes: [index] });
  return reply(204);
}
