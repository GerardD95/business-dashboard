#!/usr/bin/env bash
# Refreshes the "github" block of data/dashboard.json from the public GitHub API.
# Needs GH_TOKEN (or gh auth). Only public data is read.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="data/dashboard.json"
GH='{}'
for repo in $(jq -r '.products[].repos[]' "$OUT" | sort -u); do
  info=$(gh api "repos/$repo" 2>/dev/null || echo '{}')
  commit=$(gh api "repos/$repo/commits?per_page=1" 2>/dev/null || echo '[]')
  run=$(gh api "repos/$repo/actions/runs?per_page=1" 2>/dev/null || echo '{}')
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
