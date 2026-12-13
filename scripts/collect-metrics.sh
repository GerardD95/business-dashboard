#!/usr/bin/env bash
# Reads the cookie-free visit counters (public counter namespace, written by each site's count.js) and updates
# products[].metrics in data/dashboard.json (weekly_visitors, history, notes). No account or secret needed.
# Cumulative snapshots go to data/metrics-history.json (aggregate numbers only). Usage: scripts/collect-metrics.sh
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="data/dashboard.json"; HIST="data/metrics-history.json"
NS="gd95-4f6e452b"; API="https://abacus.jasoncameron.dev/get/$NS"
[ -f "$HIST" ] || echo '{}' > "$HIST"
TODAY=$(date -u +%F)

get() { curl -s -m 20 "$API/$1" | jq -r '.value // 0' 2>/dev/null || echo 0; }

for slug in $(jq -r '.products[] | select(.url != null and .slug != "business-dashboard") | .slug' "$OUT"); do
  pv=$(get "$slug-pv"); visits=$(get "$slug-visits")
  refs='{}'
  for b in search github social other direct; do refs=$(jq --arg b "$b" --argjson v "$(get "$slug-ref-$b")" '.[$b]=$v' <<<"$refs"); done
  snap=$(jq -n --arg d "$TODAY" --argjson pv "$pv" --argjson v "$visits" --argjson r "$refs" '{date:$d,pv:$pv,visits:$v,refs:$r}')
  # one snapshot per day (latest wins), keep 120 days
  jq --arg s "$slug" --argjson snap "$snap" '.[$s] = (((.[$s] // []) | map(select(.date != $snap.date))) + [$snap] | .[-120:])' "$HIST" > "$HIST.tmp" && mv "$HIST.tmp" "$HIST"
  echo "$slug pv=$pv visits=$visits refs=$(jq -c . <<<"$refs")"
done

# Derive metrics: weekly_visitors = visits gained over the last 7 days (counted from 0 while the counter is younger than 7 days).
jq --slurpfile h "$HIST" --arg today "$TODAY" '
  def daysago(d): ((($today + "T00:00:00Z") | fromdateiso8601) - ((d + "T00:00:00Z") | fromdateiso8601)) / 86400;
  def weekly(s): . as $all | [range(0; ($all | length))] as $i
    | ($all | last) as $cur
    | ($all | map(select(daysago(.date) >= 7)) | last // {visits: 0}) as $base
    | ($cur.visits - $base.visits);
  ($h[0]) as $H
  | .products |= map(
      if $H[.slug] then
        ($H[.slug]) as $s | ($s | last) as $c
        | ($s | weekly(.)) as $w
        | ([range(0; 12)] | map(. as $k
            | ($s | map(select(daysago(.date) >= 7 * $k)) | last) as $e
            | ($s | map(select(daysago(.date) >= 7 * ($k + 1))) | last // {visits: 0}) as $b
            | if $e == null then empty else ($e.visits - $b.visits) end) | reverse) as $hist
        | .metrics = ((.metrics // {}) + {weekly_visitors: $w, history: $hist,
            total_visits: $c.visits, total_pageviews: $c.pv, referrers: $c.refs})
        | .metrics.notes = (if ((.metrics.notes // "") == "" or ((.metrics.notes // "") | startswith("Counter:")))
            then "Counter: \($c.visits) visits / \($c.pv) page views since \($s[0].date); referrers search \($c.refs.search), github \($c.refs.github), social \($c.refs.social), other \($c.refs.other), direct \($c.refs.direct). Includes owner/bot visits; no search data without Search Console."
            else .metrics.notes end)
      else . end)' "$OUT" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
echo "Updated metrics in $OUT"
