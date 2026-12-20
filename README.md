# Rangoo — public website (Cloudflare Worker)

The public site at colorandlearn.<your-subdomain>.workers.dev.

## How it stays read-only
This Worker has **no database and no storage connection**. It can only call five read
functions in your Studio (`listPublished`, `listCategories`, `getPage`, `getFile`, `lastUpdated`) through a private
service binding. Every write happens in the Studio, so the website can't change anything.
Only pages you publish in the Studio appear on the site.

### Anonymous counts
`POST /e` (`src/events.js`) writes one **Workers Analytics Engine** data point per event, in the dataset `rangoo_events`
(binding `EVENTS`): `blobs = [type, page id or search words, country]`, `doubles = [1]`, `index = page id or type`.
Types: `view`, `download_pdf`, `download_png`, `print`, `color_online`, `search`, `search_zero`, `search_abandoned`
(words typed in a search box, settled for 1 second, then left without searching: sent once, never per keystroke, and dropped if the search is run). No cookie, IP address, user agent
or user id is read or stored, and only requests from colorwithrangoo.com are accepted. Browsers send the events with
`navigator.sendBeacon` (`public/assets/events.js`). It only counts: the site still cannot change any content.
Cloudflare keeps the data for three months. The numbers are read in the **Studio** (`/admin/analytics`, behind the Studio login), not on this site.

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

## Categories, themes and Pinterest
- Categories are managed in the Studio (name, group, blurb, order, hidden). A group named after
  a habitat puts the category there; a holiday group or ID goes under Seasonal; anything else,
  and pages of hidden or deleted categories, are listed under More.
- A habitat shows only when it has published pages. Habitat blurbs and emoji are in `src/catalog.js`.
- A page with a theme is also listed at `/theme/<theme>`, under Themes on the home page.
- A page with a number (`num`) has the short address `/<num>`, printed with a QR code on its PDF.
- Pinterest RSS feeds are at `/feeds/pinterest/<board>.xml`; `/feeds/pinterest/index.json` lists
  the boards. A page is on the board the Studio names, else on its category's board.
  `/feeds/pinterest/bulk.csv` lists every pin for Pinterest's bulk upload.

## Files
- `src/worker.js`: routes, page HTML, sitemap, image proxy.
- `src/events.js`: the anonymous event counter (`POST /e`).
- `src/catalog.js`: site name and domain, habitat looks, fact labels.
- `src/sheet-data.js`: the Studio's colour guide and checklist rules.
- `public/assets/events.js`: sends the anonymous counts from the browser.
- `public/assets/app.js`: PDF maker (same layout as the Studio's `pdf.js`) and on-screen coloring.
- `public/assets/style.css`, `public/fonts`, `public/vendor`.
- `studio-addon/public-reader.js`: a copy of the code the Studio prompt adds.
