# Business Dashboard

Live status page for the Business Models Portfolio (internal, non-commercial, `noindex`).
Live: https://gerardd95.github.io/business-dashboard/

Static vanilla JS (`index.html`, `app.js`, `style.css`). It loads `data/dashboard.json` and, in the browser, live-checks each site's HTTP status and reads repo stats (stars, issues, last commit, latest workflow run) from the public GitHub API (cached 10 min; falls back to the `github` block in the JSON when rate-limited).

## Data flow
1. **Registry sync (coordinator, daily):** `scripts/sync-from-registry.sh --push` reads the PRIVATE `GerardD95/business-portfolio-registry` `registry.json` through `gh` auth, strips it to the sanitized shape, writes `data/dashboard.json`, and with `--push` commits and pushes. Existing `metrics` and `verdict` values per product (matched by `slug`) and the `github` block are preserved. Requires `gh` and `jq`.
2. **Metrics (coordinator):** edit `products[].metrics` / `products[].verdict` in `data/dashboard.json` (e.g. `jq '(.products[]|select(.slug=="pricing-watch")|.metrics.weekly_visitors)=120' ...`), then commit and push. Sync keeps them.
3. **GitHub refresh (automatic):** `.github/workflows/refresh.yml` runs every 6 h (and on demand) and rewrites the `github` block + `github_refreshed_at`. Traffic API is not public, so it is skipped.

Never commit secrets or private registry details (source, next-step plans, internal notes) here; the repo is public.

## Schema of `data/dashboard.json`
```json
{
  "schema_version": 1,
  "generated_at": "ISO-8601 UTC, set by sync",
  "stage_gates": [14, 45, 90, 180],
  "products": [{
    "slug": "pricing-watch",
    "name": "Pricing Watch",
    "problem": "one line",
    "audience": "one line",
    "stage": "idea|approved|building|live|monitoring|improving|scaling|killed",
    "url": "https://… live site or null",
    "repos": ["owner/repo"],
    "launched": "YYYY-MM-DD or null",
    "next_review": "YYYY-MM-DD or null",
    "verdict": "on track | watch | at risk | kill candidate | null",
    "metrics": {
      "weekly_visitors": 0,
      "search_impressions": 0,
      "conversions": 0,
      "revenue": 0,
      "notes": "optional short text"
    }
  }],
  "activity": [{ "date": "YYYY-MM-DD", "product": "slug", "text": "decision_log entry without date" }],
  "rejected": [{ "name": "Idea", "lesson": "why" }],
  "github": { "owner/repo": { "stars": 0, "open_issues": 0, "pushed_at": "", "archived": false,
      "last_commit": "ISO", "last_commit_message": "", "workflow": { "status": "completed", "conclusion": "success", "updated_at": "ISO" } } },
  "github_refreshed_at": "ISO-8601 UTC"
}
```
Notes: `verdict: null` defaults to `watch` (or `at risk` after day 90 with $0 and <100 weekly visitors). Totals (products per stage, revenue, visitors) are computed in the browser. Killed ideas go in `rejected` (sync also moves `stage: killed` entries there, using the last decision_log entry as the lesson).

## Local preview
`python3 -m http.server` then open http://localhost:8000.
