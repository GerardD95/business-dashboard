(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const DAY = 864e5;
const STAGES = ['idea', 'approved', 'building', 'live', 'monitoring', 'improving', 'scaling', 'killed'];
const VERDICTS = {
  'on track': 'v-ok', 'watch': 'v-warn', 'at risk': 'v-bad', 'kill candidate': 'v-bad'
};

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
const num = (n) => (n == null ? '–' : Number(n).toLocaleString('en-US'));
const money = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
function ago(iso) {
  if (!iso) return '–';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : null);

function gateInfo(p, gates) {
  if (!p.launched) return null;
  const start = new Date(p.launched + 'T00:00:00');
  const days = Math.floor((Date.now() - start) / DAY);
  const next = gates.find((g) => g > days);
  return {
    days,
    next,
    date: next ? new Date(start.getTime() + next * DAY) : null,
    left: next ? next - days : null
  };
}

function verdictOf(p, g) {
  if (p.verdict) return p.verdict;
  const m = p.metrics || {};
  if (g && g.days >= 90 && !m.revenue && (m.weekly_visitors || 0) < 100) return 'at risk';
  return 'watch';
}

// Live health -----------------------------------------------------------
async function gh(path) {
  const key = 'gh:' + path;
  try {
    const c = JSON.parse(localStorage.getItem(key) || 'null');
    if (c && Date.now() - c.t < 10 * 60e3) return c.v;
  } catch (_) {}
  const r = await fetch('https://api.github.com/' + path, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error('gh ' + r.status);
  const v = await r.json();
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch (_) {}
  return v;
}

async function repoHealth(repo, fallback) {
  try {
    const [i, c, r] = await Promise.all([
      gh('repos/' + repo), gh('repos/' + repo + '/commits?per_page=1'), gh('repos/' + repo + '/actions/runs?per_page=1')
    ]);
    const run = (r.workflow_runs || [])[0];
    return {
      live: true, stars: i.stargazers_count, open_issues: i.open_issues_count, archived: i.archived,
      last_commit: c[0] && c[0].commit.committer.date,
      last_commit_message: c[0] && c[0].commit.message.split('\n')[0],
      workflow: run ? { status: run.status, conclusion: run.conclusion, updated_at: run.updated_at } : null
    };
  } catch (_) {
    return fallback ? { ...fallback, live: false } : null;
  }
}

async function httpCheck(url) {
  if (!safeUrl(url)) return { state: 'none' };
  const t0 = performance.now();
  try {
    const r = await fetch(url, { cache: 'no-store' });
    return { state: r.ok ? 'up' : 'down', code: r.status, ms: Math.round(performance.now() - t0) };
  } catch (_) {
    try {
      await fetch(url, { mode: 'no-cors', cache: 'no-store' });
      return { state: 'up', code: null, ms: Math.round(performance.now() - t0) };
    } catch (_) { return { state: 'down', code: null }; }
  }
}

function ci(w) {
  if (!w) return ['no runs', 'v-mut'];
  if (w.status !== 'completed') return [w.status.replace('_', ' '), 'v-warn'];
  return w.conclusion === 'success' ? ['passing', 'v-ok'] : [w.conclusion || 'unknown', 'v-bad'];
}

// Rendering --------------------------------------------------------------
function renderSummary(d) {
  const counts = {};
  d.products.forEach((p) => { counts[p.stage] = (counts[p.stage] || 0) + 1; });
  const stages = STAGES.filter((s) => counts[s]).map((s) => counts[s] + ' ' + s).join(' · ') || 'none';
  const rev = d.products.reduce((a, p) => a + ((p.metrics || {}).revenue || 0), 0);
  const vis = d.products.reduce((a, p) => a + ((p.metrics || {}).weekly_visitors || 0), 0);
  const tile = (n, l) => el('div', { class: 'tile' }, el('div', { class: 'n', text: n }), el('div', { class: 'l', text: l }));
  const s = $('summary');
  s.replaceChildren(
    tile(String(d.products.length), 'Products (' + stages + ')'),
    tile(money(rev), 'Total revenue'),
    tile(num(vis), 'Weekly visitors'),
    tile(String(d.rejected.length), 'Killed / rejected ideas')
  );
}

function row(grid, label, valueNode, cls) {
  grid.append(el('span', { text: label }));
  const v = typeof valueNode === 'string' ? el('span', { text: valueNode }) : valueNode;
  if (cls) v.className = cls;
  grid.append(v);
  return v;
}

function renderCard(p, d) {
  const g = gateInfo(p, d.stage_gates || [14, 45, 90, 180]);
  const verdict = verdictOf(p, g);
  const m = p.metrics || {};
  const links = el('div', { class: 'links' });
  if (safeUrl(p.url)) links.append(el('a', { href: p.url, target: '_blank', rel: 'noopener', text: 'Live site ↗' }));
  (p.repos || []).forEach((r) => links.append(el('a', { href: 'https://github.com/' + r, target: '_blank', rel: 'noopener', text: r.split('/')[1] + ' ↗' })));

  const gate = el('div', { class: 'gate' });
  if (g) {
    gate.textContent = g.next
      ? `Day ${g.days} · next gate: day ${g.next} on ${fmtDate(g.date)} (${g.left} d left)`
      : `Day ${g.days} · all stage gates passed`;
  } else gate.textContent = 'Not launched yet';

  const health = el('div', { class: 'grid' });
  const http = row(health, 'Site (HTTP)', 'checking…', 'v-mut');
  const dep = row(health, 'Last CI / deploy', '…', 'v-mut');
  const lc = row(health, 'Last commit', '…');
  const st = row(health, 'Stars', '…');
  const is = row(health, 'Open issues', '…');

  const mg = el('div', { class: 'grid' });
  row(mg, 'Weekly visitors', num(m.weekly_visitors || 0));
  row(mg, 'Search impressions', num(m.search_impressions || 0));
  row(mg, 'Conversions / interest', num(m.conversions || 0));
  row(mg, 'Revenue', money(m.revenue));

  const card = el('article', { class: 'card' },
    el('h3', {}, el('span', { text: p.name }), el('span', { class: 'badge', text: p.stage })),
    el('p', { text: p.problem }),
    el('p', { class: 'aud', text: 'For: ' + p.audience }),
    el('div', {}, el('span', { class: 'v-mut', text: 'Verdict: ' }), el('span', { class: 'verdict ' + (VERDICTS[verdict] || 'v-mut'), text: verdict })),
    gate, links,
    el('div', { class: 'sec', text: 'Health (live)' }), health,
    el('div', { class: 'sec', text: 'Metrics' }), mg,
    m.notes ? el('p', { class: 'aud', text: m.notes }) : null
  );

  // Async health fill-in
  httpCheck(p.url).then((h) => {
    if (h.state === 'none') { http.textContent = 'no URL'; return; }
    http.textContent = h.state === 'up' ? (h.code ? h.code + ' OK' : 'reachable') : (h.code ? h.code : 'unreachable');
    http.className = h.state === 'up' ? 'v-ok' : 'v-bad';
  });
  const repos = p.repos || [];
  Promise.all(repos.map((r) => repoHealth(r, (d.github || {})[r]))).then((hs) => {
    hs = hs.filter(Boolean);
    if (!hs.length) { [dep, lc, st, is].forEach((n) => { n.textContent = 'n/a'; }); return; }
    const worst = hs.map((h) => ci(h.workflow)).sort((a, b) => (a[1] === 'v-ok') - (b[1] === 'v-ok'))[0];
    dep.textContent = worst[0]; dep.className = worst[1];
    const last = hs.map((h) => h.last_commit).filter(Boolean).sort().pop();
    lc.textContent = ago(last); lc.className = '';
    st.textContent = num(hs.reduce((a, h) => a + (h.stars || 0), 0)); st.className = '';
    is.textContent = num(hs.reduce((a, h) => a + (h.open_issues || 0), 0)); is.className = '';
    card._commits = hs.map((h, i) => ({ repo: repos[i], h }));
    window.dispatchEvent(new CustomEvent('commits'));
  });
  return card;
}

function renderActivity(d, cards) {
  const items = (d.activity || []).map((a) => ({ date: a.date, text: a.text, tag: a.product, kind: 'decision' }));
  const draw = () => {
    const commits = [];
    cards.forEach((c) => (c._commits || []).forEach(({ repo, h }) => {
      if (h && h.last_commit) commits.push({ date: h.last_commit.slice(0, 10), text: h.last_commit_message || 'commit', tag: repo.split('/')[1], kind: 'commit' });
    }));
    const all = items.concat(commits).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
    $('activity').replaceChildren(...all.map((a) => el('li', {},
      el('span', { class: 'd', text: a.date }), document.createTextNode(a.text),
      el('span', { class: 'k', text: `${a.tag} · ${a.kind}` }))));
    if (!all.length) $('activity').append(el('li', { class: 'v-mut', text: 'No activity yet.' }));
  };
  draw();
  window.addEventListener('commits', draw);
}

function renderRejected(d) {
  $('rejected').replaceChildren(...d.rejected.map((r) => el('li', {},
    el('strong', { text: r.name }), r.lesson ? el('span', { class: 'lesson', text: ' — ' + r.lesson }) : null)));
  if (!d.rejected.length) $('rejected').append(el('li', { class: 'v-mut', text: 'None yet.' }));
}

async function main() {
  let d;
  try {
    const r = await fetch('data/dashboard.json?t=' + Math.floor(Date.now() / 6e4), { cache: 'no-store' });
    d = await r.json();
  } catch (e) {
    $('updated').textContent = 'Could not load data/dashboard.json';
    return;
  }
  d.products = d.products || []; d.rejected = d.rejected || [];
  $('updated').textContent = 'Registry synced ' + ago(d.generated_at) +
    (d.github_refreshed_at ? ' · GitHub stats refreshed ' + ago(d.github_refreshed_at) : '') + ' · live checks run now';
  renderSummary(d);
  const cards = d.products.map((p) => renderCard(p, d));
  $('products').replaceChildren(...cards);
  if (!cards.length) $('products').append(el('p', { class: 'v-mut', text: 'No products launched yet.' }));
  renderActivity(d, cards);
  renderRejected(d);
}
main();
})();
