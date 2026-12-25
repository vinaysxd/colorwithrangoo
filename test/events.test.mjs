import assert from 'node:assert/strict';
import { handleEvent, normalizeQuery, EVENT_TYPES } from '../src/events.js';

const IDS = new Set(['forest-animals-fox', 'christmas-reindeer']);
let ids = 0;
const published = async () => { ids++; return IDS; };
const points = [];
const env = { EVENTS: { writeDataPoint: p => points.push(p) } };
const post = (body, { origin = 'https://colorwithrangoo.com', method = 'POST', country = 'AU', raw, headers = {} } = {}) => {
  const text = raw ?? JSON.stringify(body);
  const req = new Request('https://colorwithrangoo.com/e', { method, body: method === 'POST' ? text : undefined, headers: { ...(origin ? { origin } : {}), 'content-type': 'application/json', 'content-length': String(new TextEncoder().encode(text).length), ...headers } });
  Object.defineProperty(req, 'cf', { value: { country } });
  return req;
};
const run = (req, e = env) => handleEvent(req, e, published);

// every type is accepted with the right field, writes ONE data point of the right shape, and answers 204
for (const type of ['view', 'download_pdf', 'download_png', 'print', 'color_online']) {
  points.length = 0;
  const r = await run(post({ type, id: 'forest-animals-fox' }));
  assert.equal(r.status, 204, type); assert.equal(points.length, 1);
  assert.deepEqual(points[0], { blobs: [type, 'forest-animals-fox', 'AU'], doubles: [1], indexes: ['forest-animals-fox'] });
}
for (const type of ['search', 'search_zero', 'search_abandoned']) {
  points.length = 0;
  const r = await run(post({ type, q: '  Elephant   in the SNOW!  ' }));
  assert.equal(r.status, 204); assert.deepEqual(points, [{ blobs: [type, 'elephant in the snow', 'AU'], doubles: [1], indexes: [type] }]);
}
assert.equal(EVENT_TYPES.length, 9);

// nothing identifying is in the data point or the answer
const r = await run(post({ type: 'view', id: 'christmas-reindeer' }, { headers: { 'user-agent': 'Mozilla/5.0 secret', 'cf-connecting-ip': '203.0.113.9', cookie: 'a=b' } }));
assert.equal(r.headers.get('set-cookie'), null);
assert.ok(!JSON.stringify(points.at(-1)).match(/Mozilla|203\.0\.113|a=b/), 'no user agent, IP or cookie is stored');
assert.deepEqual(Object.keys(points.at(-1)).sort(), ['blobs', 'doubles', 'indexes']);
assert.equal(points.at(-1).blobs.length, 3);

// refused, and nothing written
const refused = async (req, status, e = env) => { const n = points.length; const x = await run(req, e); assert.equal(x.status, status); assert.equal(points.length, n, 'nothing written'); };
await refused(post({ type: 'view', id: 'forest-animals-fox' }, { origin: 'https://evil.example' }), 403);
await refused(post({ type: 'view', id: 'forest-animals-fox' }, { origin: 'https://colorwithrangoo.com.evil.example' }), 403);
await refused(post({ type: 'view', id: 'forest-animals-fox' }, { origin: 'http://colorwithrangoo.com' }), 403);
await refused(post({ type: 'view', id: 'forest-animals-fox' }, { origin: null }), 403);
await refused(post({ type: 'view', id: 'forest-animals-fox' }, { method: 'GET' }), 405);
await refused(post({ type: 'sneeze', id: 'forest-animals-fox' }), 400);
await refused(post({ id: 'forest-animals-fox' }), 400);
await refused(post({ type: 'view' }), 400);
await refused(post({ type: 'view', id: 'not-a-published-page' }), 400);
await refused(post({ type: 'view', id: 'Bad Id!' }), 400);
await refused(post({ type: 'view', id: 'a'.repeat(5000) }), 413);
await refused(post({ type: 'search' }), 400);
await refused(post({ type: 'search', q: '!!!' }), 400);
await refused(post({ type: 'search', q: 5 }), 400);
await refused(post(null, { raw: 'not json' }), 400);
await refused(post(null, { raw: '[1,2]' }), 400);
await refused(post({ type: 'view', id: 'forest-animals-fox' }, { headers: { 'content-length': '0' } }), 411);

// a www address works too, and the test list of origins only counts when it is set
await refused(post({ type: 'view', id: 'forest-animals-fox' }, { origin: 'http://127.0.0.1:8787' }), 403);
points.length = 0;
assert.equal((await run(post({ type: 'view', id: 'forest-animals-fox' }, { origin: 'https://www.colorwithrangoo.com' }))).status, 204); assert.equal(points.length, 1);
assert.equal((await run(post({ type: 'view', id: 'forest-animals-fox' }, { origin: 'http://127.0.0.1:8787' }), { ...env, EVENT_ORIGINS: 'http://127.0.0.1:8787' })).status, 204);

// the search words: at most 60 characters, and an email address or phone number is accepted but not recorded
points.length = 0;
await run(post({ type: 'search', q: 'x'.repeat(200) })); assert.equal(points[0].blobs[1].length, 60);
for (const type of ['search', 'search_abandoned']) for (const q of ['mum@example.com', 'call 0412 345 678', '+61 412-345-678']) { const n = points.length; assert.equal((await run(post({ type, q }))).status, 204); assert.equal(points.length, n, type + ' ' + q + ' is not recorded'); }
await run(post({ type: 'search', q: '42' })); assert.equal(points.at(-1).blobs[1], '42', 'a picture number is fine');

// no binding (local dev): still 204, nothing breaks
assert.equal((await run(post({ type: 'view', id: 'forest-animals-fox' }), {})).status, 204);

assert.equal(normalizeQuery('Pokémon!  Élan'), 'pokemon elan');
assert.equal(normalizeQuery('  狐狸  '), '狐狸');
assert.equal(normalizeQuery(undefined), '');
// the list of pages is not asked for when the request is already refused
ids = 0; await run(post({ type: 'view', id: 'forest-animals-fox' }, { origin: 'https://evil.example' })); assert.equal(ids, 0);
console.log('ok: events: validation, origin check, one anonymous data point, 204');
