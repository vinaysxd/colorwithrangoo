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
