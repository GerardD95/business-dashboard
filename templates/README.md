# Site kit for every new product (mandatory)

1. Copy `count.js` into the site root and include `<script src="count.js" data-key="<slug>" defer></script>` before `</body>` (`<slug>` = the product slug in the registry; use a root-relative or relative path that works on the project subpath). If a CSP is set (Cloudflare `_headers`), add `https://abacus.jasoncameron.dev` to `connect-src`. Mention the anonymous, cookie-free counter in the privacy text.
2. Generate an IndexNow key (`openssl rand -hex 16`), publish `<key>.txt` (content = the key) at the site root and copy `indexnow.mjs` to `scripts/`. After the deploy step add `node scripts/indexnow.mjs <dist dir>`. Verify `https://<site>/<key>.txt` returns the key.
3. Ensure sitemap.xml, robots.txt (Sitemap line), canonical, and JSON-LD exist. Add topics and homepage to the GitHub repo.
4. Add `/distribution/PLAN.md` and `DRAFTS.md` (ranked free channels, ready-to-post drafts).
The dashboard's `metrics.yml` picks the product up automatically once it has a live `url`.
