# Rangoo — public website (Cloudflare Worker)

The public site at colorandlearn.<your-subdomain>.workers.dev.

## How it stays read-only
This Worker has **no database and no storage connection**. It can only call three read
functions in your Studio (`listPublished`, `getPage`, `getFile`) through a private
service binding. Every write happens in the Studio, so the website can't change anything.
Only pages you publish in the Studio appear on the site.

## Setup (in this order)
1. **Update the Studio first.** Paste the prompt in `STUDIO-PROMPT.md` into Claude Code in
   your Studio repo. Wait until Cloudflare finishes deploying `colorstudio`.
2. **Create a new GitHub repo** called `colorandlearn` and upload everything in this folder:
   `public`, `src`, `studio-addon`, `wrangler.jsonc`, `README.md`, `STUDIO-PROMPT.md`.
3. **Deploy it.** Cloudflare → Workers & Pages → Create → Import a repository → pick
   `colorandlearn`. Keep the deploy command `npx wrangler deploy`.
   You don't need any secrets or a database ID.
4. **Open the site** at `https://colorandlearn.<your-subdomain>.workers.dev`.
5. **Publish a page** in the Studio. It shows on the website within about 5 minutes.

## Adding habitats and categories
Edit `src/catalog.js`, commit and push. A page joins a category when its ID starts with
the category ID, for example `forest-animals-red-fox` goes into `forest-animals`.

## Files
- `src/worker.js`: routes, page HTML, sitemap, image proxy.
- `src/catalog.js`: habitats, categories and fact labels.
- `public/assets/app.js`: PDF maker (jsPDF + svg2pdf, fonts embedded) and on-screen coloring.
- `public/assets/style.css`, `public/fonts`, `public/vendor`.
- `studio-addon/public-reader.js`: a copy of the code the Studio prompt adds.
