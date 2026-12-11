# Claude Code prompt for the Studio (repo of the "colorstudio" Worker)

Paste everything between the lines into Claude Code, inside your Studio repo.

---

In this repo (Cloudflare Worker "colorstudio": src/worker.js + public/index.html + wrangler.jsonc; D1 binding DB with table studio_docs; R2 binding FILES; page files are stored at pages/<pageId>/art.svg, original.*, preview.webp), make two changes. Keep "name": "colorstudio" in wrangler.jsonc unchanged.

1. READ-ONLY ENTRYPOINT FOR THE PUBLIC WEBSITE
   - Create src/public-reader.js with exactly this code:

```js
// Add this file to the Studio repo as src/public-reader.js.
// It is a private, read-only entrypoint for the public Rangoo website.
// It is NOT reachable from the internet: only Workers that have a service binding
// to "colorstudio" with entrypoint "PublicReader" can call it.
// It never writes: it only runs SELECT queries and R2 get().

import { WorkerEntrypoint } from 'cloudflare:workers';

const PUBLIC_FILES = new Set(['art.svg', 'preview.webp', 'pin.webp']);
const ID_RE = /^[a-z0-9-]{1,120}$/;

function isPublished(d) {
  return d && (d.published === true || String(d.status || '').toLowerCase() === 'published');
}

function parse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export class PublicReader extends WorkerEntrypoint {
  // All published pages: [{ id, data, updated_at }]
  async listPublished() {
    const { results } = await this.env.DB.prepare(
      "SELECT id, data, updated_at FROM studio_docs WHERE collection = 'pages'"
    ).all();
    const out = [];
    for (const r of results) {
      const d = parse(r.data);
      if (isPublished(d) && ID_RE.test(r.id)) out.push({ id: r.id, data: d, updated_at: r.updated_at });
    }
    return out;
  }

  // One published page, or null.
  async getPage(id) {
    if (!ID_RE.test(String(id))) return null;
    const r = await this.env.DB.prepare(
      "SELECT id, data, updated_at FROM studio_docs WHERE collection = 'pages' AND id = ?"
    ).bind(id).first();
    if (!r) return null;
    const d = parse(r.data);
    return isPublished(d) ? { id: r.id, data: d, updated_at: r.updated_at } : null;
  }

  // The coloring SVG or preview of a published page, or null.
  async getFile(id, name) {
    if (!ID_RE.test(String(id)) || !PUBLIC_FILES.has(name)) return null;
    if (!(await this.getPage(id))) return null;
    if (!this.env.FILES) return null;
    const obj = await this.env.FILES.get(`pages/${id}/${name}`);
    if (!obj) return null;
    return {
      body: obj.body,
      contentType: obj.httpMetadata?.contentType || (name.endsWith('.svg') ? 'image/svg+xml' : 'image/webp'),
    };
  }
}
```

   - In src/worker.js add this line near the top, next to the other imports:
     export { PublicReader } from './public-reader.js';
   - Do not change the default export or any existing route. This entrypoint is only reachable through a service binding, not from the internet.

2. PUBLISH BUTTON (public/index.html)
   - In each page's editor, add a "🌍 Publish to website" button and a status badge.
   - The button is enabled only when the page has an uploaded SVG (s.files.svg exists) and facts.intro is not empty. When disabled, show a short reason under it, such as "Upload the traced SVG first".
   - Clicking Publish sets: status = "Published", published = true, publishedAt = new Date().toISOString(). Then save the page with the existing save function right away (not debounced).
   - When a page is published, the button becomes "Unpublish". It sets published = false and status = "Ready", keeps publishedAt, and saves right away.
   - Add "Published" (and "Ready" if it is missing) to the status dropdown, and keep it in step with the published flag.
   - Show a green badge "Live on website" on published pages, and on their cards in the page list.
   - After every successful "⬆️ Upload to Studio", make sure the page's files object uses the keys svg, original and preview, for example s.files = { svg: {url, bytes, uploadedAt}, original: {…}, preview: {…} }, and save it.
   - If a published page gets a new upload, set publishedAt to the current time so the website shows the new picture.

Run node --check on the JS files, commit with the message "Add PublicReader entrypoint and Publish button", and push.

---
