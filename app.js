(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const DAY = 864e5, TIMEOUT = 8000, REFRESH_MS = 5 * 60e3;
const GATE_RULES = {
  14: 'Indexed by Google/Bing, no critical defects, audience review passed. If missed: fix, re-check at day 28.',
  45: 'Weekly visitors rising (trend, not absolute) plus some engagement. If missed: pivot once.',
  90: 'Revenue above $0, or 100+ weekly uniques with engagement. If neither: kill.',
  180: 'Revenue covers its own costs and trends up. If not: kill or archive as a free asset.'
};
const STAGE_ORDER = ['scaling', 'improving', 'monitoring', 'live', 'building', 'approved', 'idea', 'killed'];
const LEVEL_RANK = { bad: 0, warn: 1, idle: 2, ok: 3 };
const BAD_VERDICTS = ['at risk', 'kill candidate'];

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return e;
}
const svgEl = (tag, attrs) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const num = (n) => Number(n || 0).toLocaleString('en-US');
const money = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : null);
function ago(iso) {
  if (!iso) return 'unknown';
  const t = /^\d{4}-\d\d-\d\d$/.test(iso);
  const s = (Date.now() - new Date(t ? iso + 'T12:00:00' : iso)) / 1000;
  if (t && s < 86400 * 1.5) return 'today';
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}

// Live checks (8 s timeout each) ------------------------------------------
async function timed(url, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}
async function gh(path) {
  const key = 'gh:' + path;
  try {
    const c = JSON.parse(localStorage.getItem(key) || 'null');
    if (c && Date.now() - c.t < 4 * 60e3) return c.v;
  } catch (_) {}
  const r = await timed('https://api.github.com/' + path, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error('gh ' + r.status);
  const v = await r.json();
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch (_) {}
  return v;
}
async function repoHealth(repo, d) {
  try {
    const [i, c, r] = await Promise.all([gh('repos/' + repo), gh('repos/' + repo + '/commits?per_page=1'), gh('repos/' + repo + '/actions/runs?per_page=1')]);
    const run = (r.workflow_runs || [])[0];
    return {
      repo, stars: i.stargazers_count, open_issues: i.open_issues_count,
      last_commit: c[0] && c[0].commit.committer.date,
      last_commit_message: c[0] && c[0].commit.message.split('\n')[0],
      workflow: run ? { status: run.status, conclusion: run.conclusion } : null
    };
  } catch (_) {
    const f = (d.github || {})[repo];
    return f ? { repo, ...f, stale: true, asOf: d.github_refreshed_at } : { repo, unavailable: true };
  }
}
async function siteCheck(url) {
  if (!safeUrl(url)) return { state: 'none' };
  try {
    const r = await timed(url, { cache: 'no-store' });
    return { state: r.ok ? 'up' : 'down', code: r.status };
  } catch (_) {
    try { await timed(url, { mode: 'no-cors', cache: 'no-store' }); return { state: 'up', code: null }; }
    catch (_) { return { state: 'down', code: null }; }
  }
}
async function checkProduct(p, d) {
  const [site, repos] = await Promise.all([siteCheck(p.url), Promise.all((p.repos || []).map((r) => repoHealth(r, d)))]);
  return { site, repos };
}

// Status logic ---------------------------------------------------------------
function gateInfo(p, gates) {
  if (!p.launched) return null;
  const start = new Date(p.launched + 'T00:00:00');
  const days = Math.max(0, Math.floor((Date.now() - start) / DAY));
  const next = gates.find((g) => g > days);
  return { days, next, date: next ? new Date(start.getTime() + next * DAY) : null, left: next ? next - days : null };
}
function verdictOf(p, g) {
  if (p.verdict) return p.verdict;
  const m = p.metrics || {};
  if (g && g.days >= 90 && !m.revenue && (m.weekly_visitors || 0) < 100) return 'at risk';
  return null;
}
function ciState(h) {
  const repos = (h && h.repos || []).filter((r) => !r.unavailable);
  if (!h) return { s: 'idle', t: '…' };
  if (!repos.length) return { s: 'idle', t: 'unavailable' };
  const runs = repos.map((r) => r.workflow).filter(Boolean);
  const failing = runs.find((w) => w.status === 'completed' && w.conclusion !== 'success');
  if (failing) return { s: 'bad', t: 'failing' };
  if (runs.some((w) => w.status !== 'completed')) return { s: 'warn', t: 'running' };
  return runs.length ? { s: 'ok', t: 'passing' } : { s: 'idle', t: 'no runs' };
}
function evaluate(p, d, h) {
  const gates = d.stage_gates || [14, 45, 90, 180];
  const g = gateInfo(p, gates);
  const verdict = verdictOf(p, g);
  const issues = [];
  const ci = ciState(h);
  const site = !h ? { s: 'idle', t: '…' } : h.site.state === 'up' ? { s: 'ok', t: h.site.code ? String(h.site.code) : 'up' }
    : h.site.state === 'down' ? { s: 'bad', t: h.site.code ? String(h.site.code) : 'down' } : { s: 'idle', t: 'no site' };
  if (site.s === 'bad') issues.push({ sev: 'bad', text: 'Site is down' });
  if (ci.s === 'bad') issues.push({ sev: 'bad', text: 'CI / deploy failing' });
  if (BAD_VERDICTS.includes(verdict)) issues.push({ sev: 'bad', text: verdict === 'kill candidate' ? 'Kill candidate: decide kill or pivot' : 'At risk: below gate bar' });
  if (g && g.next && g.left <= 7) issues.push({ sev: 'warn', text: `Day ${g.next} gate in ${g.left} d (${fmtDate(g.date)})` });
  if (p.next_review && new Date(p.next_review + 'T23:59:59') < Date.now()) issues.push({ sev: 'warn', text: 'Review overdue (' + p.next_review + ')' });
  if (p.provisional) issues.push({ sev: 'warn', text: 'Auto-discovered: not in the registry yet' });
  issues.sort((a, b) => (a.sev === 'bad' ? 0 : 1) - (b.sev === 'bad' ? 0 : 1));
  let level = issues.length ? issues[0].sev : (h ? 'ok' : 'idle');
  let reason;
  if (issues.length) reason = issues.map((i) => i.text).join(' · ');
  else {
    const v = verdict ? verdict[0].toUpperCase() + verdict.slice(1) + ' · ' : '';
    if (!g) reason = 'Not launched yet';
    else if (g.next && g.days < 14) reason = `${v}Day ${g.days}: too early to judge · gate d${g.next} in ${g.left} d`;
    else if (g.next) reason = `${v}Day ${g.days} · next gate d${g.next} in ${g.left} d`;
    else reason = `${v}Day ${g.days} · all gates passed`;
  }
  return { g, gates, verdict, issues, level, reason, site, ci };
}

// Rendering ------------------------------------------------------------------
function sparkline(history) {
  const w = 120, h = 26;
  const s = svgEl('svg', { class: 'spark', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Weekly visitors trend' });
  const pts = Array.isArray(history) ? history.filter((n) => typeof n === 'number') : [];
  if (pts.length < 2) {
    s.append(svgEl('line', { x1: 0, y1: h - 2, x2: w, y2: h - 2, stroke: 'currentColor', 'stroke-opacity': '.25', 'stroke-dasharray': '3 4', 'stroke-width': 2 }));
    return s;
  }
  const max = Math.max(...pts, 1);
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * w, h - 3 - (v / max) * (h - 8)]);
  s.append(svgEl('path', { d: xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
  return s;
}
function trendOf(history) {
  const pts = Array.isArray(history) ? history.filter((n) => typeof n === 'number') : [];
  if (pts.length < 2) return { text: 'no trend yet', cls: '' };
  const dlt = pts[pts.length - 1] - pts[pts.length - 2];
  return dlt === 0 ? { text: 'flat vs last week', cls: '' } : { text: (dlt > 0 ? '▲ +' : '▼ ') + num(dlt) + ' vs last week', cls: dlt > 0 ? 'up' : 'down' };
}
function gateBar(g, gates) {
  const max = gates[gates.length - 1];
  const pct = (x) => Math.min(100, (x / max) * 100);
  const bar = el('div', { class: 'bar' });
  const fill = el('div', { class: 'fill' }); fill.style.width = pct(g.days) + '%';
  bar.append(fill);
  gates.forEach((x) => {
    const t = el('div', { class: 'tick' }); t.style.left = pct(x) + '%';
    const l = el('div', { class: 'tl', text: 'd' + x }); l.style.left = pct(x) + '%';
    bar.append(t, l);
  });
  const rule = el('div', { class: 'rule' });
  if (g.next) rule.append(el('b', { text: `Gate d${g.next} · ${fmtDate(g.date)} · ${g.left} d left: ` }), el('span', { text: GATE_RULES[g.next] || '' }));
  else rule.append(el('b', { text: 'All stage gates passed' }));
  return el('div', { class: 'gate' }, bar, rule);
}
function cell(cls, label, text) {
  return el('div', { class: 'cell ' + cls }, el('i'), el('span', { class: 'k', text: label }), text);
}
function repoLabel(r, p) {
  if ((p.repos || []).length === 1) return 'Repo';
  const name = r.split('/')[1];
  return 'Repo: ' + (name.startsWith(p.slug + '-') ? name.slice(p.slug.length + 1) : name.split('-').pop());
}

function buildRow(p, d, h, ev, open) {
  const m = p.metrics || {};
  const row = el('details', { class: 'row ' + ev.level });
  row.dataset.slug = p.slug;
  if (open) row.open = true;
  const repos = (h && h.repos || []).filter((r) => !r.unavailable);
  const last = repos.map((r) => r.last_commit).filter(Boolean).sort().pop();
  const zero = !m.weekly_visitors;
  row.append(el('summary', {},
    el('div', { class: 'pn' }, el('span', { class: 'name', text: p.name }), el('span', { class: 'stage', text: p.stage })),
    el('div', { class: 'reason', text: ev.reason }),
    cell(ev.site.s, 'Site', ev.site.t),
    cell(ev.ci.s, 'CI', ev.ci.t),
    cell('nodot', 'Commit', last ? ago(last) : (h ? '–' : '…')),
    cell('nodot' + (zero ? ' mut' : ''), 'Visitors', zero ? '–' : num(m.weekly_visitors)),
    cell('nodot' + (m.revenue ? '' : ' mut'), 'Revenue', m.revenue ? money(m.revenue) : '$0'),
    el('span', { class: 'chev', 'aria-hidden': 'true' })));

  const more = el('div', { class: 'more' });
  more.append(el('p', { text: p.problem || 'No description yet.' }));
  if (p.audience) more.append(el('p', { class: 'aud', text: 'For ' + p.audience }));
  if (ev.g) more.append(gateBar(ev.g, ev.gates));
  const trend = trendOf(m.history);
  const metric = (k, v, extra) => el('div', { class: 'm' }, el('div', { class: 'v' + (v === '0' || v === '$0' ? ' zero' : ''), text: v }), el('div', { class: 'k', text: k }), extra);
  more.append(el('div', { class: 'metrics' },
    metric('Visitors / week', num(m.weekly_visitors), el('div', {}, sparkline(m.history), el('div', { class: 'trend ' + trend.cls, text: trend.text }))),
    metric('Search impressions', num(m.search_impressions)), metric('Interest signals', num(m.conversions)), metric('Revenue', money(m.revenue))));
  if (zero && !m.search_impressions) more.append(el('span', { class: 'todo', text: '⚠ Analytics not connected: zeros mean no data, not no traffic' }));
  if (m.notes) more.append(el('p', { class: 'aud', text: m.notes }));
  const chips = el('div', { class: 'chips' });
  if (repos.length) {
    chips.append(el('span', { class: 'chip', text: '★ ' + num(repos.reduce((a, r) => a + (r.stars || 0), 0)) }),
      el('span', { class: 'chip', text: num(repos.reduce((a, r) => a + (r.open_issues || 0), 0)) + ' open issues' }));
    const st = repos.find((r) => r.stale);
    if (st) chips.append(el('span', { class: 'chip', text: 'GitHub live check unavailable (rate-limited): snapshot as of ' + ago(st.asOf) }));
  } else if (h) chips.append(el('span', { class: 'chip', text: 'GitHub stats unavailable' }));
  more.append(chips);
  const links = el('div', { class: 'links' });
  if (safeUrl(p.url)) links.append(el('a', { class: 'btn primary', href: p.url, target: '_blank', rel: 'noopener', text: 'Open site ↗' }));
  (p.repos || []).forEach((r) => links.append(el('a', { class: 'btn', href: 'https://github.com/' + r, target: '_blank', rel: 'noopener', text: repoLabel(r, p) + ' ↗' })));
  more.append(links);
  row.append(more);
  return row;
}

function setFavicon(level) {
  const c = { ok: '#2da44e', warn: '#d4a72c', bad: '#e5484d', idle: '#8b949e' }[level];
  $('favicon').href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="${c}"/></svg>`)}`;
}
function renderBanner(items, pending, extraNote) {
  const b = $('banner');
  const flagged = items.filter((i) => i.ev.issues.length);
  const bad = items.some((i) => i.ev.level === 'bad');
  const level = pending ? 'idle' : flagged.length ? (bad ? 'bad' : 'warn') : 'ok';
  b.className = 'banner ' + (pending ? 'load' : level);
  if (pending) { $('bmain').textContent = `Checking ${items.length} product${items.length === 1 ? '' : 's'}…`; $('bsub').textContent = ''; }
  else if (!flagged.length) { $('bmain').textContent = 'All healthy · nothing needs you'; $('bsub').textContent = extraNote || ''; }
  else {
    $('bmain').textContent = `${flagged.length} of ${items.length} need${flagged.length === 1 ? 's' : ''} attention`;
    $('bsub').textContent = flagged.map((i) => `${i.p.name}: ${i.ev.issues[0].text}`).join(' · ');
  }
  const n = flagged.length;
  document.title = pending ? 'Portfolio status' : n ? `● ${n} issue${n === 1 ? '' : 's'} · Portfolio` : '✓ Portfolio';
  setFavicon(pending ? 'idle' : level);
}

function renderActivity(d, items) {
  const entries = [];
  (d.activity || []).forEach((a) => entries.push({ slug: a.product, ts: a.date, text: a.text, kind: 'decision' }));
  items.forEach((i) => (i.h ? i.h.repos : []).forEach((r) => {
    if (r.last_commit) entries.push({ slug: i.p.slug, ts: r.last_commit, text: r.last_commit_message || 'commit', kind: 'commit' });
  }));
  const key = (e) => (e.ts.length === 10 ? e.ts + 'T23:59:59Z' : e.ts);
  entries.sort((a, b) => key(b).localeCompare(key(a)));
  const names = Object.fromEntries(items.map((i) => [i.p.slug, i.p.name]));
  const seen = new Set(), latest = [], rest = [];
  entries.forEach((e) => { if (!names[e.slug]) return; (seen.has(e.slug) ? rest : latest).push(e); seen.add(e.slug); });
  const li = (e) => el('li', {}, el('b', { text: names[e.slug] }), el('span', { class: 'ev' }, el('span', { class: 'kind', text: e.kind }), e.text), el('span', { class: 't', text: ago(e.ts) }));
  const ul = $('activity');
  ul.replaceChildren(...latest.map(li));
  if (!latest.length) ul.append(el('li', { class: 'empty', text: 'Nothing yet. Decisions and commits will show up here.' }));
  if (rest.length) ul.append(el('li', {}, el('details', {}, el('summary', { text: `Show history (${rest.length})` }), el('ul', { class: 'hist' }, ...rest.map(li)))));
}

// Main -------------------------------------------------------------------------
let timer = null, busy = false;
const prevLevel = {};
async function load(manual) {
  if (busy) return; busy = true;
  const btn = $('refresh'); btn.classList.add('spin'); btn.textContent = 'Refreshing…';
  if (manual) Object.keys(localStorage).filter((k) => k.startsWith('gh:')).forEach((k) => localStorage.removeItem(k));
  try {
    let d;
    try {
      const r = await timed('data/dashboard.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
    } catch (e) {
      $('banner').className = 'banner bad';
      $('bmain').textContent = 'Status unavailable'; $('bsub').textContent = navigator.onLine ? 'Could not load data/dashboard.json. Retrying every 5 min.' : 'You appear to be offline.';
      setFavicon('bad'); document.title = '● Portfolio status unavailable';
      $('products').replaceChildren(el('div', { class: 'error', role: 'alert', text: 'Could not load the dashboard data. Press Refresh to retry.' }));
      return;
    }
    d.products = d.products || []; d.rejected = d.rejected || [];
    const open = new Set([...document.querySelectorAll('.row[open]')].map((r) => r.dataset.slug));
    const sorted = (items) => items.slice().sort((a, b) => LEVEL_RANK[a.ev.level] - LEVEL_RANK[b.ev.level] || STAGE_ORDER.indexOf(a.p.stage) - STAGE_ORDER.indexOf(b.p.stage));
    const draw = (items, pending) => {
      const rows = sorted(items);
      renderBanner(rows, pending, d.stage_gates ? '' : '');
      const keepOpen = new Set([...document.querySelectorAll('.row[open]')].map((r) => r.dataset.slug));
      open.forEach((s) => keepOpen.add(s));
      $('products').replaceChildren(...rows.map((i) => {
        const row = buildRow(i.p, d, i.h, i.ev, keepOpen.has(i.p.slug));
        if (!pending && prevLevel[i.p.slug] && prevLevel[i.p.slug] !== i.ev.level && i.ev.level === 'bad') row.classList.add('changed');
        return row;
      }));
      if (!rows.length) $('products').replaceChildren(el('p', { class: 'empty', text: 'No products launched yet. They appear after the next registry sync.' }));
      renderActivity(d, rows);
    };
    const rev = d.products.reduce((a, p) => a + ((p.metrics || {}).revenue || 0), 0);
    const vis = d.products.reduce((a, p) => a + ((p.metrics || {}).weekly_visitors || 0), 0);
    const byStage = {};
    d.products.forEach((p) => { byStage[p.stage] = (byStage[p.stage] || 0) + 1; });
    const stages = STAGE_ORDER.filter((s) => byStage[s]).map((s) => `${byStage[s]} ${s}`).join(', ') || 'none';
    $('totals').replaceChildren(document.createTextNode('Portfolio: '), el('b', { text: `${d.products.length} products` }), ` (${stages}) · revenue `, el('b', { text: money(rev) }), ' · ', el('b', { text: num(vis) }), ' weekly visitors');
    const age = d.generated_at ? Date.now() - new Date(d.generated_at) : 0;
    $('updated').dataset.t = Date.now();
    $('updated').dataset.reg = (d.generated_at ? 'registry ' + ago(d.generated_at) : '') + (age > 3 * DAY ? ' (stale!)' : '');
    tick();
    $('rejected').replaceChildren(...d.rejected.map((r) => el('li', {}, el('strong', { text: r.name }), r.lesson ? el('span', { text: r.lesson }) : null)));
    if (!d.rejected.length) $('rejected').append(el('li', { class: 'empty', text: 'Nothing killed yet.' }));
    $('rejn').textContent = `(${d.rejected.length})`;

    draw(d.products.map((p) => ({ p, h: null, ev: evaluate(p, d, null) })), true);
    const items = await Promise.all(d.products.map(async (p) => { const h = await checkProduct(p, d); return { p, h, ev: evaluate(p, d, h) }; }));
    draw(items, false);
    items.forEach((i) => { prevLevel[i.p.slug] = i.ev.level; });
    const stale = items.some((i) => i.h.repos.some((r) => r.stale));
    if (stale && !items.some((i) => i.ev.issues.length)) $('bsub').textContent = 'GitHub live stats rate-limited: showing the latest snapshot.';
  } finally {
    busy = false; btn.classList.remove('spin'); btn.textContent = 'Refresh';
  }
}
function tick() {
  const u = $('updated'); if (!u.dataset.t) return;
  const s = Math.round((Date.now() - u.dataset.t) / 1000);
  u.textContent = 'checked ' + (s < 10 ? 'just now' : s < 90 ? s + ' s ago' : Math.round(s / 60) + ' min ago') + (u.dataset.reg ? ' · ' + u.dataset.reg : '');
}
$('refresh').addEventListener('click', () => load(true));
setInterval(tick, 15000);
setInterval(() => load(false), REFRESH_MS);
window.addEventListener('online', () => load(true));
load(false);
})();
