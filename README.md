# Business Dashboard

Live status page for the Business Models Portfolio (internal, non-commercial, `noindex`).
Live: https://gerardd95.github.io/business-dashboard/

Static vanilla JS (`index.html`, `app.js`, `style.css`, `theme.js` for the theme menu). It loads `data/dashboard.json` and, in the browser, live-checks each site's HTTP status and reads repo stats (stars, issues, last commit, latest workflow run) from the public GitHub API (cached 10 min; falls back to the `github` block in the JSON when rate-limited).

## Data flow
1. **Registry sync (coordinator, daily):** `scripts/sync-from-registry.sh --push` reads the PRIVATE `GerardD95/business-portfolio-registry` `registry.json` through `gh` auth, strips it to the sanitized shape, writes `data/dashboard.json`, and with `--push` commits and pushes. Existing `metrics` and `verdict` values per product (matched by `slug`) and the `github` block are preserved. Requires `gh` and `jq`.
   The same sync copies the registry's `owner_tasks` wholesale (registry wins; never edit them here). They render read-only as "Your tasks" above Products: open tasks oldest first with age (amber after 14 days), done tasks under a "Done (n)" disclosure, open count in the header badge and in the healthy banner line.
2. **Metrics (coordinator):** edit `products[].metrics` / `products[].verdict` in `data/dashboard.json` (e.g. `jq '(.products[]|select(.slug=="pricing-watch")|.metrics.weekly_visitors)=120' ...`), then commit and push. Sync keeps them.
3. **GitHub refresh (automatic):** `.github/workflows/refresh.yml` runs every 6 h (and on demand) and rewrites the `github` block + `github_refreshed_at`. Traffic API is not public, so it is skipped.
4. **Auto-discovery (automatic):** the same run lists public `GerardD95` repos with topic `business-portfolio` (excluding this repo, archived repos and repos also topic-tagged `infrastructure`). A repo that is not yet in any product's `repos` (and whose name is not an existing `slug`) is added as a provisional product with `provisional: true`: `slug` = repo name, `name` title-cased, `problem` = repo description, `repos` = [repo]. If its Pages/homepage URL answers HTTP 200 it becomes `stage: live` with `url` and `launched` = today; otherwise `stage: building`. Provisional `building` entries are promoted once Pages answers 200. `scripts/sync-from-registry.sh` keeps provisional products that the registry does not know yet; once the registry has an entry with the same slug (or listing the same repo) the registry entry replaces it and the flag disappears. The UI shows an "auto-discovered" warning on provisional products. Test offline with `DISCOVERY_FIXTURE=file.json scripts/refresh-github-stats.sh` (file = JSON array shaped like `users/<owner>/repos`); set `SKIP_DISCOVERY=1` to disable.

5. **Visit counters (automatic, no login):** each site loads a tiny `count.js` that sends anonymous, cookie-free increments (`<slug>-pv`, `<slug>-visits`, `<slug>-ref-<search|github|social|other|direct>`) to the free public counter `abacus.jasoncameron.dev` (namespace in `scripts/collect-metrics.sh`). `.github/workflows/metrics.yml` runs `scripts/collect-metrics.sh` daily: it appends a cumulative snapshot to `data/metrics-history.json` and sets `metrics.weekly_visitors`, `metrics.history`, `total_visits`, `total_pageviews`, `referrers` and a `Counter:` note per live product (a note not starting with `Counter:` is never overwritten). Sync keeps all of it by slug. Counts include owner and some bot visits; search impressions still need Search Console (`metrics.search_impressions` is set manually). Counter keys are publicly writable, so treat numbers as indicative.

6. **Weekly baseline (coordinator):** run `scripts/collect-metrics.sh && scripts/record-baseline.sh` to write `metrics/YYYY-MM-DD.md` into the private registry. `templates/` holds the site kit (counter + IndexNow) every new product must include.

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
    "next_action": "optional short owner-facing to-do, shown as Next: ... (sync copies it from the registry idea's next_action)",
    "provisional": "true only for auto-discovered products; omitted otherwise",
    "metrics": {
      "weekly_visitors": 0,
      "search_impressions": 0,
      "conversions": 0,
      "revenue": 0,
      "notes": "optional short text",
      "history": "optional [numbers]: weekly_visitors per week, oldest to newest, drives the sparkline"
    }
  }],
  "activity": [{ "date": "YYYY-MM-DD", "product": "slug", "text": "decision_log entry without date" }],
  "rejected": [{ "name": "Idea", "lesson": "why" }],
  "owner_tasks": [{ "id": "kebab-case", "title": "short imperative", "why": "what it unlocks", "status": "open|done",
      "added": "YYYY-MM-DD", "done_on": "YYYY-MM-DD|null", "product": "slug|null", "link": "https://… or null" }],
  "github": { "owner/repo": { "stars": 0, "open_issues": 0, "pushed_at": "", "archived": false,
      "last_commit": "ISO", "last_commit_message": "", "workflow": { "status": "completed", "conclusion": "success", "updated_at": "ISO" } } },
  "github_refreshed_at": "ISO-8601 UTC"
}
```
Writing tips: `decision_log` entries are shown to the owner, so write outcomes in plain language ("Pricing Watch: redesign shipped; waiting for review"), not builder process. Optional `metrics.history` is a list of weekly visitor numbers used for the sparkline and trend. The 6-hourly Action commits a GitHub stats snapshot, so the page shows CI/commit data even when the browser is rate-limited (banner then says CI is not verified live).

Notes: `verdict: null` shows no verdict word (status is computed: site down / CI failing / gate due within 7 days / review overdue / at-risk verdict raise attention; `at risk` is implied after day 90 with $0 and <100 weekly visitors). Zero visitors and impressions render greyed with an "Analytics not connected" hint. Totals (products per stage, revenue, visitors) are computed in the browser. Killed ideas go in `rejected` (sync also moves `stage: killed` entries there, using the last decision_log entry as the lesson).

## Local preview
`python3 -m http.server` then open http://localhost:8000.
