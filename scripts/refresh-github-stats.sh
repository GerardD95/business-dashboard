#!/usr/bin/env bash
# Refreshes the "github" block of data/dashboard.json from the public GitHub API.
# Needs GH_TOKEN (or gh auth). Only public data is read.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="data/dashboard.json"
OWNER="GerardD95"
SELF="business-dashboard"
TOPIC="business-portfolio"

# gh api that prints a fallback (not the error body) on failure
api() { local fb="$1" out; shift; out=$(gh api "$@" 2>/dev/null) && echo "$out" || echo "$fb"; }

# Auto-discover public repos with the topic that are not yet on the dashboard.
# Repos whose topics include "infrastructure" (and this repo) are excluded.
if [ "${SKIP_DISCOVERY:-0}" != "1" ]; then
  REPOS=$(gh api "users/$OWNER/repos?per_page=100&type=owner" --paginate 2>/dev/null | jq -s 'add // []' || echo '[]')
  [ -n "${DISCOVERY_FIXTURE:-}" ] && REPOS=$(cat "$DISCOVERY_FIXTURE")
  title() { echo "$1" | awk -F- '{for(i=1;i<=NF;i++){w=$i; if(w ~ /^(eu|cra|api|ai|seo|ui)$/) w=toupper(w); else w=toupper(substr(w,1,1)) substr(w,2); printf "%s%s",(i>1?" ":""),w}}'; }
  page_url() { # echoes the Pages URL only if it answers 200
    local u
    u=$(gh api "repos/$OWNER/$1/pages" --jq .html_url 2>/dev/null || true)
    case "$u" in https://*) ;; *) u="";; esac
    [ -z "$u" ] && u=$(jq -r --arg n "$1" '.[]|select(.name==$n)|.homepage // empty' <<<"$REPOS")
    case "$u" in https://*) [ "$(curl -s -o /dev/null -m 15 -w '%{http_code}' "$u")" = "200" ] && echo "$u";; esac
  }
  for name in $(jq -r --arg self "$SELF" --arg t "$TOPIC" '.[]|select(.private==false and .archived==false and .name!=$self and (.topics//[]|index($t)) and ((.topics//[]|index("infrastructure"))|not))|.name' <<<"$REPOS"); do
    full="$OWNER/$name"
    exists=$(jq -r --arg r "$full" --arg n "$name" '[.products[]|select(.slug==$n or (.repos|index($r)))]|length' "$OUT")
    url=$(page_url "$name")
    if [ "$exists" = "0" ]; then
      desc=$(jq -r --arg n "$name" '.[]|select(.name==$n)|.description // ""' <<<"$REPOS")
      jq --arg slug "$name" --arg name "$(title "$name")" --arg desc "$desc" --arg full "$full" --arg url "$url" --arg today "$(date -u +%F)" '
        .products += [{slug:$slug, name:$name, problem:$desc, audience:"", stage:(if $url!="" then "live" else "building" end),
          url:(if $url!="" then $url else null end), repos:[$full], launched:(if $url!="" then $today else null end), next_review:null,
          verdict:null, provisional:true, metrics:{weekly_visitors:0,search_impressions:0,conversions:0,revenue:0,notes:""}}]' "$OUT" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
      echo "Discovered $full ($([ -n "$url" ] && echo live || echo building))"
    elif [ -n "$url" ]; then
      # Provisional entries still marked building: promote once Pages answers 200
      jq --arg n "$name" --arg url "$url" --arg today "$(date -u +%F)" '.products |= map(if .slug==$n and .provisional==true and .stage=="building" then .stage="live"|.url=$url|.launched=$today else . end)' "$OUT" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
    fi
  done
fi

GH='{}'
for repo in $(jq -r '.products[].repos[]' "$OUT" | sort -u); do
  info=$(api '{}' "repos/$repo")
  commit=$(api '[]' "repos/$repo/commits?per_page=1")
  run=$(api '{}' "repos/$repo/actions/runs?per_page=1")
  entry=$(jq -n --argjson i "$info" --argjson c "$commit" --argjson r "$run" '{
    stars: ($i.stargazers_count // 0),
    open_issues: ($i.open_issues_count // 0),
    pushed_at: ($i.pushed_at // null),
    archived: ($i.archived // false),
    last_commit: ($c[0].commit.committer.date // null),
    last_commit_message: ($c[0].commit.message // "" | split("\n")[0]),
    workflow: (($r.workflow_runs // [])[0] // null | if . then {status, conclusion, updated_at} else null end)
  }')
  GH=$(jq --arg k "$repo" --argjson v "$entry" '. + {($k): $v}' <<<"$GH")
done
jq --argjson gh "$GH" --arg now "$(date -u +%FT%TZ)" '.github = $gh | .github_refreshed_at = $now' "$OUT" > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "Refreshed GitHub stats"
