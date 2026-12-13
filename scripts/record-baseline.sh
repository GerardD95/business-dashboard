#!/usr/bin/env bash
# Writes the weekly metrics snapshot to the PRIVATE registry: metrics/YYYY-MM-DD.md (needs gh auth with write access to it).
# Run after scripts/collect-metrics.sh. Usage: scripts/record-baseline.sh
set -euo pipefail
cd "$(dirname "$0")/.."
REG="GerardD95/business-portfolio-registry"; D=$(date -u +%F); F="metrics/$D.md"
TMP=$(mktemp)
{
  echo "# Metrics snapshot $D"
  echo
  echo "Source: cookie-free counters (visits/page views/referrer buckets, include owner and bot visits) and the public GitHub API. Search impressions need Search Console (not connected unless noted)."
  echo
  echo "| Product | Weekly visits | Total visits | Total page views | search / github / social / other / direct | Stars | Search impressions |"
  echo "|---|---|---|---|---|---|---|"
  jq -r '.github as $g | .products[] | select(.url != null and .slug != "business-dashboard")
    | .metrics as $m
    | "| \(.slug) | \($m.weekly_visitors // 0) | \($m.total_visits // 0) | \($m.total_pageviews // 0) | \($m.referrers.search // 0) / \($m.referrers.github // 0) / \($m.referrers.social // 0) / \($m.referrers.other // 0) / \($m.referrers.direct // 0) | \([.repos[] | $g[.].stargazers // $g[.].stars // 0] | add) | \($m.search_impressions // 0) |"' data/dashboard.json
} > "$TMP"
SHA=$(gh api "repos/$REG/contents/$F" --jq .sha 2>/dev/null || true)
gh api -X PUT "repos/$REG/contents/$F" -f message="Metrics snapshot $D" -f content="$(base64 < "$TMP" | tr -d '\n')" ${SHA:+-f sha="$SHA"} --silent
rm -f "$TMP"; echo "Wrote $REG:$F"
