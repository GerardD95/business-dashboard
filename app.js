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
const LABEL = { ok: 'OK', warn: 'ATTENTION', bad: 'PROBLEM' };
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
const isDateOnly = (s) => /^\d{4}-\d\d-\d\d$/.test(s);
function ago(iso) {
  if (!iso) return 'unknown';
  const s = (Date.now() - new Date(isDateOnly(iso) ? iso + 'T12:00:00' : iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}
function absTime(iso) {
  const d = new Date(isDateOnly(iso) ? iso + 'T12:00:00' : iso);
  if (isDateOnly(iso)) return fmtDate(d);
  return fmtDate(d) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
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
function snapshotRepo(repo, d) {
  const f = (d.github || {})[repo];
  return f ? { repo, ...f, stale: true, asOf: d.github_refreshed_at } : { repo, unavailable: true };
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
  } catch (_) { return snapshotRepo(repo, d); }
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
// Instant first paint: committed snapshot only, nothing live yet
const snapshotHealth = (p, d) => ({ pending: true, site: { state: 'unknown' }, repos: (p.repos || []).map((r) => snapshotRepo(r, d)) });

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
const hasAnalytics = (p) => { const m = p.metrics || {}; return !!(m.weekly_visitors || m.search_impressions || m.conversions || m.revenue); };
function verifiedHealth(h) {
  return !!h && !h.pending && h.site.state !== 'unknown' && h.repos.every((r) => !r.stale && !r.unavailable);
}
function ciState(h) {
  const repos = h.repos.filter((r) => !r.unavailable);
  if (!repos.length) return { s: 'idle', t: 'unavailable' };
  const runs = repos.map((r) => r.workflow).filter(Boolean);
  const snap = repos.some((r) => r.stale) ? ' ' : '';
  const failing = runs.find((w) => w.status === 'completed' && w.conclusion !== 'success');
  if (failing) return { s: 'bad', t: 'failing' + snap };
  if (runs.some((w) => w.status !== 'completed')) return { s: 'warn', t: 'running' + snap };
  return runs.length ? { s: snap ? 'idle' : 'ok', t: 'passing' + snap } : { s: 'idle', t: 'no runs' };
}
function evaluate(p, d, h) {
  const gates = d.stage_gates || [14, 45, 90, 180];
  const g = gateInfo(p, gates);
  const verdict = verdictOf(p, g);
  const issues = [];
  const ci = ciState(h);
  const site = h.site.state === 'up' ? { s: 'ok', t: h.site.code ? String(h.site.code) : 'up' }
    : h.site.state === 'down' ? { s: 'bad', t: h.site.code ? String(h.site.code) : 'down' }
    : h.site.state === 'none' ? { s: 'idle', t: 'no site' } : { s: 'idle', t: 'checking' };
  if (site.s === 'bad') issues.push({ sev: 'bad', text: 'Site is down' });
  if (ci.s === 'bad') issues.push({ sev: 'bad', text: 'CI / deploy failing' });
  if (BAD_VERDICTS.includes(verdict)) issues.push({ sev: 'bad', text: verdict === 'kill candidate' ? 'Kill candidate: decide kill or pivot' : 'At risk: below gate bar' });
  if (g && g.next && g.left <= 7) issues.push({ sev: 'warn', text: `Day ${g.next} gate in ${g.left} d (${fmtDate(g.date)})` });
  if (p.next_review && new Date(p.next_review + 'T23:59:59') < Date.now()) issues.push({ sev: 'warn', text: 'Review overdue (' + p.next_review + ')' });
  if (p.provisional) issues.push({ sev: 'warn', text: 'Auto-discovered: not in the registry yet' });
  issues.sort((a, b) => (a.sev === 'bad' ? 0 : 1) - (b.sev === 'bad' ? 0 : 1));
  const verified = verifiedHealth(h);
  const level = issues.length ? issues[0].sev : verified ? 'ok' : 'idle';
  const label = issues.length ? LABEL[issues[0].sev] : verified ? 'OK' : '';
  let calm = null, reason = null;
  if (issues.length) reason = issues.map((i) => i.text).join(' · ');
  else {
    const v = verdict ? verdict[0].toUpperCase() + verdict.slice(1) + ' · ' : '';
    if (!g) calm = 'Not launched yet';
    else if (g.next) calm = `Day ${g.days} of ${g.next} · verdict due ${fmtDate(g.date)}`;
    else calm = `Day ${g.days} · all stage gates passed`;
    reason = v + calm;
    calm = v ? null : calm; // only collapse identical, verdict-free lines
  }
  return { g, gates, verdict, issues, level, label, reason, calm, site, ci, verified };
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
function cell(cls, label, text, title) {
  const c = el('div', { class: 'cell ' + cls }, el('i'), el('span', { class: 'k', text: label }), text);
  if (title) c.title = title;
  return c;
}
function repoLabel(r, p) {
  if ((p.repos || []).length === 1) return 'Repo';
  const name = r.split('/')[1];
  return 'Repo: ' + (name.startsWith(p.slug + '-') ? name.slice(p.slug.length + 1) : name.split('-').pop());
}

function buildRow(p, d, h, ev, ctx) {
  const m = p.metrics || {};
  const row = el('details', { class: 'row ' + ev.level });
  row.dataset.slug = p.slug;
  if (ctx.open.has(p.slug)) row.open = true;
  const repos = h.repos.filter((r) => !r.unavailable);
  const last = repos.map((r) => r.last_commit).filter(Boolean).sort().pop();

  const links = el('div', { class: 'ql' });
  if (safeUrl(p.url)) links.append(el('a', { href: p.url, target: '_blank', rel: 'noopener', text: 'site ↗' }));
  (p.repos || []).forEach((r) => links.append(el('a', { href: 'https://github.com/' + r, target: '_blank', rel: 'noopener', text: ((p.repos || []).length === 1 ? 'repo' : (repoLabel(r, p).slice(6) === 'site' ? 'repo' : repoLabel(r, p).slice(6))) + ' ↗' })));
  const pn = el('div', { class: 'pn' },
    el('div', {}, el('span', { class: 'name', text: p.name }), ev.label ? el('span', { class: 'lbl', text: ev.label }) : null),
    el('div', { class: 'sub' }, el('span', { text: p.stage }), links),
    p.next_action ? el('div', { class: 'next', text: 'Next: ' + p.next_action }) : null);

  const rs = el('div', { class: 'reasoncell' });
  rs.append(el('div', { class: 'reason', text: (ctx.collapseCalm && ev.calm && ev.g && ev.g.next) ? `Day ${ev.g.days}/${ev.g.next}` : ev.reason }));
  if (ev.g && ev.g.next) {
    const pb = el('div', { class: 'pbar', 'aria-hidden': 'true' }, el('div', {}));
    pb.append(el('span', { class: 'tick' }));
    pb.firstChild.style.width = Math.min(100, (ev.g.days / ev.g.next) * 100) + '%';
    pb.title = `Day ${ev.g.days} of ${ev.g.next}`;
    rs.append(pb);
  }

  const sum = el('summary', {}, pn, rs,
    cell(ev.site.s, 'Site', ev.site.t),
    cell(ev.ci.s, 'CI', ev.ci.t, ev.ci.t.includes('snapshot') ? 'GitHub live check unavailable; last 6-hourly snapshot (' + ago(d.github_refreshed_at) + ')' : ''),
    cell('nodot', 'Commit', last ? ago(last) : '–', last ? absTime(last) : ''));
  if (ctx.analytics) {
    sum.append(cell('nodot' + (m.weekly_visitors ? '' : ' mut'), 'Visitors', m.weekly_visitors ? num(m.weekly_visitors) : '–'),
      cell('nodot' + (m.revenue ? '' : ' mut'), 'Revenue', m.revenue ? money(m.revenue) : '$0'));
  }
  sum.append(el('span', { class: 'chev', 'aria-hidden': 'true' }));
  row.append(sum);

  const more = el('div', { class: 'more' });
  more.append(el('p', { text: p.problem || 'No description yet.' }));
  if (p.audience) more.append(el('p', { class: 'aud', text: 'For ' + p.audience }));
  if (ev.g) more.append(gateBar(ev.g, ev.gates));
  const trend = trendOf(m.history);
  const metric = (k, v, extra) => el('div', { class: 'm' }, el('div', { class: 'v' + (v === '0' || v === '$0' ? ' zero' : ''), text: v }), el('div', { class: 'k', text: k }), extra);
  more.append(el('div', { class: 'metrics' },
    metric('Visitors / week', num(m.weekly_visitors), el('div', {}, sparkline(m.history), el('div', { class: 'trend ' + trend.cls, text: trend.text }))),
    metric('Search impressions', num(m.search_impressions)), metric('Interest signals', num(m.conversions)), metric('Revenue', money(m.revenue))));
  if (!hasAnalytics(p)) more.append(el('span', { class: 'todo', text: '⚠ Analytics not connected: zeros mean no data, not no traffic' }));
  if (m.notes) more.append(el('p', { class: 'aud', text: m.notes }));
  const chips = el('div', { class: 'chips' });
  if (repos.length) {
    chips.append(el('span', { class: 'chip', text: '★ ' + num(repos.reduce((a, r) => a + (r.stars || 0), 0)) }),
      el('span', { class: 'chip', text: num(repos.reduce((a, r) => a + (r.open_issues || 0), 0)) + ' open issues' }));
    const st = repos.find((r) => r.stale);
    if (st) chips.append(el('span', { class: 'chip', text: 'Live GitHub check unavailable (rate-limited): snapshot as of ' + ago(st.asOf) }));
  } else chips.append(el('span', { class: 'chip', text: 'GitHub stats unavailable' }));
  more.append(chips);
  const big = el('div', { class: 'links' });
  if (safeUrl(p.url)) big.append(el('a', { class: 'btn primary', href: p.url, target: '_blank', rel: 'noopener', text: 'Open site ↗' }));
  (p.repos || []).forEach((r) => big.append(el('a', { class: 'btn', href: 'https://github.com/' + r, target: '_blank', rel: 'noopener', text: repoLabel(r, p) + ' ↗' })));
  more.append(big);
  row.append(more);
  return row;
}

function setFavicon(color) {
  $('favicon').href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="${color}"/></svg>`)}`;
}
function renderBanner(items, mode, d) {
  const b = $('banner');
  const flagged = items.filter((i) => i.ev.issues.length);
  const bad = items.some((i) => i.ev.level === 'bad');
  let cls, main, sub = '', title, fav;
  if (mode === 'pending') {
    cls = 'load'; main = flagged.length ? `${flagged.length} of ${items.length} flagged in the saved snapshot` : 'Showing saved data';
    sub = 'Running live checks…'; title = 'Portfolio status'; fav = '#8b949e';
  } else if (flagged.length) {
    cls = bad ? 'bad' : 'warn';
    main = `${flagged.length} of ${items.length} need${flagged.length === 1 ? 's' : ''} attention`;
    sub = flagged.map((i) => `${i.p.name}: ${i.ev.issues[0].text}`).join(' · ');
    title = `${bad ? '●' : '⚠'} ${flagged.length} issue${flagged.length === 1 ? '' : 's'} · Portfolio`; fav = bad ? '#e5484d' : '#d4a72c';
  } else if (items.every((i) => i.ev.verified)) {
    const tn = openTasks(d).length;
    cls = 'ok'; main = 'All healthy · ' + (tn ? `${tn} task${tn === 1 ? '' : 's'} for you below` : 'nothing needs you'); title = '✓ Portfolio'; fav = '#2da44e';
    sub = `${items.length} site${items.length === 1 ? '' : 's'} up, CI green`;
  } else {
    const sitesOk = items.every((i) => i.ev.site.s === 'ok' || i.ev.site.t === 'no site');
    const ciSnap = items.some((i) => i.h.repos.some((r) => r.stale || r.unavailable));
    cls = 'unk';
    main = (sitesOk ? 'Sites up' : 'Site checks incomplete') + (ciSnap ? ' · CI not verified live' : '');
    sub = ciSnap ? `GitHub live stats are rate-limited. Showing the snapshot from ${ago(d.github_refreshed_at)}; nothing in it is failing.` : 'Some checks did not complete.';
    title = '◐ Portfolio · not fully verified'; fav = '#b08800';
  }
  b.className = 'banner ' + cls;
  $('bmain').textContent = main; $('bsub').textContent = sub;
  document.title = title; setFavicon(fav);
}

function renderTotals(d, rows) {
  const rev = d.products.reduce((a, p) => a + ((p.metrics || {}).revenue || 0), 0);
  const vis = d.products.reduce((a, p) => a + ((p.metrics || {}).weekly_visitors || 0), 0);
  const byStage = {};
  d.products.forEach((p) => { byStage[p.stage] = (byStage[p.stage] || 0) + 1; });
  const stages = STAGE_ORDER.filter((s) => byStage[s]).map((s) => `${byStage[s]} ${s}`).join(', ') || 'none';
  const t = $('totals');
  t.replaceChildren(el('div', {}, el('b', { text: `${d.products.length} products` }), ` (${stages}) · revenue `, el('b', { text: money(rev) }), ' · ', el('b', { text: num(vis) }), ' weekly visitors'));
  const calm = rows.filter((r) => !r.ev.issues.length && r.ev.calm);
  if (calm.length >= 2 && calm.length === rows.filter((r) => !r.ev.issues.length).length) {
    const same = calm.every((r) => r.ev.calm === calm[0].ev.calm);
    const gs = calm.map((r) => r.ev.g);
    if (same) t.append(el('div', { class: 'tnote', text: `All ${calm.length} healthy rows: ${calm[0].ev.calm.replace(/^Day (\d+) of (\d+) · verdict due/, 'day $1 of $2, verdict due')}` }));
    else if (gs.every((g) => g)) t.append(el('div', { class: 'tnote', text: `Day ${Math.min(...gs.map((g) => g.days))}–${Math.max(...gs.map((g) => g.days))}: first verdict due ${fmtDate(new Date(Math.min(...gs.filter((g) => g.date).map((g) => +g.date))))}` }));
  }
  if (!rows.some((r) => hasAnalytics(r.p))) t.append(el('div', { class: 'todo', text: '⚠ Next: connect analytics. No product reports visitors or impressions yet, so no gate can be judged.' }));
}

function renderActivity(d, items) {
  const entries = [];
  (d.activity || []).forEach((a) => entries.push({ slug: a.product, ts: a.date, text: a.text, kind: 'decision' }));
  items.forEach((i) => i.h.repos.forEach((r) => {
    if (r.last_commit) entries.push({ slug: i.p.slug, ts: r.last_commit, text: r.last_commit_message || 'commit', kind: 'commit' });
  }));
  const key = (e) => (isDateOnly(e.ts) ? e.ts + 'T23:59:59Z' : e.ts);
  entries.sort((a, b) => key(b).localeCompare(key(a)));
  const names = Object.fromEntries(items.map((i) => [i.p.slug, i.p.name]));
  const seen = new Set(), latest = [], rest = [];
  entries.forEach((e) => { if (!names[e.slug]) return; (seen.has(e.slug) ? rest : latest).push(e); seen.add(e.slug); });
  const varied = new Set(latest.map((e) => e.kind)).size > 1;
  const li = (e, tag) => withToggle(el('li', { class: 'fe', title: 'Click to expand' }, el('b', { text: names[e.slug] }),
    el('span', { class: 'ev' }, tag ? el('span', { class: 'kind', text: e.kind }) : null, e.text), el('span', { class: 't', title: ago(e.ts), text: absTime(e.ts) })));
  function withToggle(n) { n.addEventListener('click', () => n.classList.toggle('open')); return n; }
  const ul = $('activity');
  ul.replaceChildren(...latest.map((e) => li(e, varied)));
  if (!latest.length) ul.append(el('li', { class: 'empty', text: 'Nothing yet. Decisions and commits will show up here.' }));
  if (rest.length) ul.append(el('li', {}, el('details', {}, el('summary', { text: `Show history (${rest.length})` }), el('ul', { class: 'hist' }, ...rest.map((e) => li(e, true))))));
}

// Owner tasks (read-only; state lives in the registry) ------------------------
const openTasks = (d) => (d.owner_tasks || []).filter((t) => t.status !== 'done');
function taskAge(added) {
  if (!isDateOnly(added || '')) return null;
  const days = Math.max(0, Math.floor((Date.now() - new Date(added + 'T00:00:00')) / DAY));
  return { days, text: days === 0 ? 'added today' : `open ${days} d` };
}
function taskItem(t, names, done) {
  const meta = el('div', { class: 'tk-meta' });
  if (t.product) meta.append(el('span', { class: 'chip', text: names[t.product] || t.product }));
  if (done) { if (isDateOnly(t.done_on || '')) meta.append(el('span', { class: 'tk-age', text: 'done ' + fmtDate(new Date(t.done_on + 'T12:00:00')) })); }
  else {
    const age = taskAge(t.added);
    if (age) meta.append(el('span', { class: 'tk-age' + (age.days >= 14 ? ' old' : ''), title: 'Added ' + t.added, text: age.text }));
  }
  const url = safeUrl(t.link);
  if (url && !done) meta.append(el('a', { href: url, target: '_blank', rel: 'noopener', text: url.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '') + ' ↗' }));
  return el('li', Object.assign({ class: 'tk' + (done ? ' done' : '') }, t.id ? { id: 'task-' + t.id } : {}),
    el('div', {}, el('span', { class: 'tk-title', text: t.title || t.id || 'Untitled task' }), t.why ? el('span', { class: 'tk-why', text: t.why }) : null), meta);
}
function renderTasks(d) {
  const all = Array.isArray(d.owner_tasks) ? d.owner_tasks : [];
  const names = Object.fromEntries((d.products || []).map((p) => [p.slug, p.name]));
  const open = openTasks(d).slice().sort((a, b) => (a.added || '9').localeCompare(b.added || '9'));
  const done = all.filter((t) => t.status === 'done').sort((a, b) => (b.done_on || '').localeCompare(a.done_on || ''));
  const ul = $('tasks');
  const wasOpen = !!ul.querySelector('details[open]');
  ul.replaceChildren(...open.map((t) => taskItem(t, names, false)));
  if (!open.length) ul.append(el('li', { class: 'empty', text: 'Nothing needs you right now.' }));
  if (done.length) {
    const det = el('details', {}, el('summary', { text: `Done (${done.length})` }), el('ul', {}, ...done.map((t) => taskItem(t, names, true))));
    det.open = wasOpen;
    ul.append(el('li', {}, det));
  }
  const n = $('taskn');
  n.hidden = false; n.className = 'badge' + (open.length ? '' : ' zero');
  n.textContent = open.length; n.setAttribute('aria-label', `${open.length} open`);
}

// Main -------------------------------------------------------------------------
let busy = false, lastData = null;
const prevLevel = {};
const sortRows = (items) => items.slice().sort((a, b) => LEVEL_RANK[a.ev.level] - LEVEL_RANK[b.ev.level] || STAGE_ORDER.indexOf(a.p.stage) - STAGE_ORDER.indexOf(b.p.stage));

function paint(d, items, mode) {
  const rows = sortRows(items);
  const open = new Set([...document.querySelectorAll('.row[open]')].map((r) => r.dataset.slug));
  const analytics = d.products.some(hasAnalytics);
  const list = $('products');
  list.className = 'list' + (analytics ? '' : ' noan');
  const ctx = { open, analytics, collapseCalm: rows.filter((r) => !r.ev.issues.length && r.ev.calm).length >= 2 && new Set(rows.filter((r) => !r.ev.issues.length).map((r) => r.ev.calm)).size === 1 };
  renderBanner(rows, mode, d);
  renderTotals(d, rows);
  const head = el('div', { class: 'thead', 'aria-hidden': 'true' }, el('span', { text: 'Product' }), el('span', { text: 'Status' }), el('span', { text: 'Site' }), el('span', { text: 'CI' }), el('span', { text: 'Last commit' }));
  if (analytics) head.append(el('span', { text: 'Visitors' }), el('span', { text: 'Revenue' }));
  head.append(el('span'));
  const built = rows.map((i) => {
    const row = buildRow(i.p, d, i.h, i.ev, ctx);
    if (mode !== 'pending' && prevLevel[i.p.slug] && prevLevel[i.p.slug] !== i.ev.level && i.ev.level === 'bad') row.classList.add('changed');
    return row;
  });
  list.replaceChildren(...(rows.length ? [head, ...built] : [el('p', { class: 'empty', text: 'No products launched yet. They appear after the next registry sync.' })]));
  renderActivity(d, rows);
}

async function load(manual) {
  if (busy) return; busy = true;
  const btn = $('refresh'); btn.classList.add('spin'); btn.textContent = 'Refreshing…';
  if (manual) Object.keys(localStorage).filter((k) => k.startsWith('gh:')).forEach((k) => localStorage.removeItem(k));
  try {
    let d = null;
    // instant paint from the last saved copy while the fresh one loads
    if (!lastData) {
      try { d = JSON.parse(localStorage.getItem('dash:last') || 'null'); } catch (_) {}
      if (d && d.products) { lastData = d; paintSnapshot(d); }
    }
    try {
      const r = await timed('data/dashboard.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
      try { localStorage.setItem('dash:last', JSON.stringify(d)); } catch (_) {}
    } catch (e) {
      if (!lastData) {
        $('banner').className = 'banner bad';
        $('bmain').textContent = 'Status unavailable'; $('bsub').textContent = navigator.onLine ? 'Could not load data/dashboard.json. Retrying every 5 min.' : 'You appear to be offline.';
        setFavicon('#e5484d'); document.title = '● Portfolio status unavailable';
        $('products').replaceChildren(el('div', { class: 'error', role: 'alert', text: 'Could not load the dashboard data. Press Refresh to retry.' }));
      } else { $('bsub').textContent = 'Could not refresh; showing the last saved copy.'; }
      return;
    }
    d.products = d.products || []; d.rejected = d.rejected || [];
    lastData = d;
    const age = d.generated_at ? Date.now() - new Date(d.generated_at) : 0;
    $('updated').dataset.t = Date.now();
    $('updated').dataset.reg = (d.generated_at ? 'registry ' + ago(d.generated_at) : '') + (age > 3 * DAY ? ' (stale!)' : '');
    tick();
    $('rejected').replaceChildren(...d.rejected.map((r) => el('li', {}, el('strong', { text: r.name }), r.lesson ? el('span', { text: r.lesson }) : null)));
    if (!d.rejected.length) $('rejected').append(el('li', { class: 'empty', text: 'Nothing killed yet.' }));
    $('rejn').textContent = `(${d.rejected.length})`;
    renderTasks(d);
    paintSnapshot(d);
    const items = await Promise.all(d.products.map(async (p) => { const h = await checkProduct(p, d); return { p, h, ev: evaluate(p, d, h) }; }));
    paint(d, items, 'live');
    items.forEach((i) => { prevLevel[i.p.slug] = i.ev.level; });
  } finally {
    busy = false; btn.classList.remove('spin'); btn.textContent = 'Refresh';
  }
}
function paintSnapshot(d) {
  d.products = d.products || []; d.rejected = d.rejected || [];
  renderTasks(d);
  paint(d, d.products.map((p) => { const h = snapshotHealth(p, d); return { p, h, ev: evaluate(p, d, h) }; }), 'pending');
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
