#!/usr/bin/env bash
# Reads the PRIVATE registry via gh auth and writes the sanitized data/dashboard.json.
# Preserves coordinator-written fields (metrics, verdict) and the Action-written "github" block.
# owner_tasks is copied wholesale from the registry each run (registry wins).
# Usage: scripts/sync-from-registry.sh [--push]
set -euo pipefail
cd "$(dirname "$0")/.."
REG_REPO="GerardD95/business-portfolio-registry"
OUT="data/dashboard.json"
[ -f "$OUT" ] || echo '{}' > "$OUT"

REG=$(gh api "repos/$REG_REPO/contents/registry.json" -H "Accept: application/vnd.github.raw")

jq -n --argjson reg "$REG" --slurpfile old "$OUT" --arg now "$(date -u +%FT%TZ)" '
  ($old[0] // {}) as $o
  | ($o.products // [] | map({key: .slug, value: .}) | from_entries) as $prev
  | ([ $reg.ideas[].slug ]) as $regslugs
  | ([ $reg.ideas[] | (.repo // "") | split(",")[] | gsub("^\\s+|\\s+$"; "") | select(length > 0) ]) as $regrepos
  | {
    schema_version: 1,
    generated_at: $now,
    stage_gates: [14, 45, 90, 180],
    products: ([ $reg.ideas[]
      | select(.stage != "killed" and .stage != "idea" and (.infrastructure != true))
      | . as $i
      | ($prev[$i.slug] // {}) as $p
      | {
          slug: $i.slug,
          name: ($i.name // $p.name // ($i.slug | split("-") | map(if IN("eu","cra","api","ai","seo","ui") then ascii_upcase else (.[0:1] | ascii_upcase) + .[1:] end) | join(" "))),
          problem: $i.problem,
          audience: $i.audience,
          stage: $i.stage,
          url: ($i.url // null),
          repos: [ ($i.repo // "") | split(",")[] | gsub("^\\s+|\\s+$"; "") | select(length > 0) ],
          launched: ($i.launched // null),
          next_review: ($i.next_review // null),
          verdict: ($p.verdict // null),
          next_action: ($p.next_action // null),
          metrics: ($p.metrics // {weekly_visitors: 0, search_impressions: 0, conversions: 0, revenue: 0, notes: ""})
        } ]
      + [ ($o.products // [])[] | select(.provisional == true)
          | select(([.slug] | inside($regslugs)) | not)
          | select(any(.repos[]; . as $r | $regrepos | index($r)) | not) ]),
    activity: ([ $reg.ideas[] | . as $i | ($i.decision_log // [])[]
      | { date: .[0:10], product: $i.slug, text: (.[11:]) } ]
      | sort_by(.date) | reverse | .[0:30]),
    rejected: ([ ($reg.rejected_ideas // [])[]
      | capture("^(?<n>[^(]*?)\\s*(\\((?<l>.*)\\))?$")
      | { name: .n, lesson: (.l // "") } ]
      + [ $reg.ideas[] | select(.stage == "killed")
          | { name: .slug, lesson: ((.decision_log // [])[-1] // "" | .[11:]) } ]),
    owner_tasks: ([ ($reg.owner_tasks // [])[]
      | { id, title, why: (.why // ""), status: (.status // "open"), added: (.added // null),
          done_on: (.done_on // null), product: (.product // null), link: (.link // null) } ]),
    github: ($o.github // {}),
    github_refreshed_at: ($o.github_refreshed_at // null)
  }' > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "Wrote $OUT"

if [ "${1:-}" = "--push" ]; then
  git add "$OUT"
  git diff --cached --quiet || { git commit -m "Sync dashboard data from registry" && git pull --rebase -q && git push -q; }
fi
