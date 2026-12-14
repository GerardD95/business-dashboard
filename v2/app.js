(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const DAY = 864e5, TIMEOUT = 8000, REFRESH_MS = 5 * 60e3;
const DATA = '../data/dashboard.json', HISTORY = '../data/metrics-history.json';
const GATE_RULES = {
  14: 'Indexed by Google/Bing, no critical defects, audience review passed. If missed: fix, re-check at day 28.',
  45: 'Weekly visitors rising (trend, not absolute) plus some engagement. If missed: pivot once.',
  90: 'Revenue above $0, or 100+ weekly uniques with engagement. If neither: kill.',
  180: 'Revenue covers its own costs and trends up. If not: kill or archive as a free asset.'
};
const STAGE_ORDER = ['scaling', 'improving', 'monitoring', 'live', 'building', 'approved', 'idea', 'killed'];
const PRE_STAGES = ['idea', 'approved', 'building', 'live'];
const LEVEL_RANK = { bad: 0, warn: 1, idle: 2, ok: 3 };
const LABEL = { ok: 'OK', warn: 'Attention', bad: 'Problem' };
const BAD_VERDICTS = ['at risk', 'kill candidate'];
const COLORS = { bad: '#C2321F', warn: '#C98A12', ok: '#23784A', idle: '#8A9598', unk: '#C98A12' };
const SEEN_KEY = 'v2:seen';

// Helpers ----------------------------------------------------------------------
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null && k !== false) e.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return e;
}
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const num = (n) => Number(n || 0).toLocaleString('en-GB');
const money = (n) => '$' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : (many || one + 's')}`;
const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : null);
const isDateOnly = (s) => /^\d{4}-\d\d-\d\d$/.test(s || '');
const toDate = (iso) => new Date(isDateOnly(iso) ? iso + 'T12:00:00' : iso);
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayDiff = (iso) => Math.round((startOfDay(Date.now()) - startOfDay(toDate(iso))) / DAY);
function ago(iso) {
  if (!iso) return 'unknown';
  if (isDateOnly(iso)) { const n = dayDiff(iso); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' d ago'; }
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  const n = dayDiff(iso);
  return n <= 1 ? 'yesterday' : n + ' d ago';
}
function absTime(iso) {
  const d = toDate(iso);
  if (isDateOnly(iso)) return fmtDate(d);
  return fmtDate(d) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
function dayLabel(iso) {
  const n = dayDiff(iso);
  if (n === 0) return 'Today';
  if (n === 1) return 'Yesterday';
  const d = toDate(iso);
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
}
const shortHost = (u) => u.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '');

// Live checks (8 s timeout each) ---------------------------------------------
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
const snapshotHealth = (p, d) => ({ pending: true, site: { state: 'unknown' }, repos: (p.repos || []).map((r) => snapshotRepo(r, d)) });

// Status logic (same rules as the current page) -------------------------------
function gateInfo(p, gates) {
  if (!p.launched) return null;
  const start = new Date(p.launched + 'T00:00:00');
  const days = Math.max(0, Math.floor((Date.now() - start) / DAY));
  const next = gates.find((g) => g > days);
  return { days, start, next, date: next ? new Date(start.getTime() + next * DAY) : null, left: next ? next - days : null };
}
function verdictOf(p, g) {
  if (p.verdict) return p.verdict;
  const m = p.metrics || {};
  if (g && g.days >= 90 && !m.revenue && (m.weekly_visitors || 0) < 100) return 'at risk';
  return null;
}
const hasAnalytics = (p) => { const m = p.metrics || {}; return !!(m.weekly_visitors || m.search_impressions || m.conversions || m.revenue); };
const hasCounter = (p) => { const m = p.metrics || {}; return Array.isArray(m.history) || m.total_visits != null || /^Counter:/.test(m.notes || ''); };
function verifiedHealth(h) {
  return !!h && !h.pending && h.site.state !== 'unknown' && h.repos.every((r) => !r.stale && !r.unavailable);
}
function ciState(h) {
  const repos = h.repos.filter((r) => !r.unavailable);
  if (!repos.length) return { s: 'idle', t: 'unavailable' };
  const runs = repos.map((r) => r.workflow).filter(Boolean);
  const snap = repos.some((r) => r.stale);
  const failing = runs.find((w) => w.status === 'completed' && w.conclusion !== 'success');
  if (failing) return { s: 'bad', t: 'failing', snap };
  if (runs.some((w) => w.status !== 'completed')) return { s: 'warn', t: 'running', snap };
  return runs.length ? { s: snap ? 'idle' : 'ok', t: 'passing', snap } : { s: 'idle', t: 'no runs', snap };
}
function evaluate(p, d, h) {
  const gates = d.stage_gates || [14, 45, 90, 180];
  const g = gateInfo(p, gates);
  const verdict = verdictOf(p, g);
  const issues = [];
  const ci = ciState(h);
  const site = h.site.state === 'up' ? { s: 'ok', t: h.site.code ? 'up (' + h.site.code + ')' : 'up' }
    : h.site.state === 'down' ? { s: 'bad', t: h.site.code ? 'down (' + h.site.code + ')' : 'down' }
    : h.site.state === 'none' ? { s: 'idle', t: 'no site' } : { s: 'idle', t: 'checking' };
  if (site.s === 'bad') issues.push({ sev: 'bad', text: 'Site is down' });
  if (ci.s === 'bad') issues.push({ sev: 'bad', text: 'CI / deploy failing' });
  if (BAD_VERDICTS.includes(verdict)) issues.push({ sev: 'bad', text: verdict === 'kill candidate' ? 'Kill candidate: decide kill or pivot' : 'At risk: below gate bar' });
  if (g && g.next && g.left <= 7) issues.push({ sev: 'warn', text: `Day ${g.next} gate in ${plural(g.left, 'day')} (${fmtDate(g.date)})` });
  if (p.next_review && new Date(p.next_review + 'T23:59:59') < Date.now()) issues.push({ sev: 'warn', text: 'Review overdue (' + fmtDate(toDate(p.next_review)) + ')' });
  if (p.provisional) issues.push({ sev: 'warn', text: 'Auto-discovered: not in the registry yet' });
  issues.sort((a, b) => (a.sev === 'bad' ? 0 : 1) - (b.sev === 'bad' ? 0 : 1));
  const verified = verifiedHealth(h);
  const level = issues.length ? issues[0].sev : verified ? 'ok' : 'idle';
  const label = issues.length ? LABEL[issues[0].sev] : verified ? 'OK' : '';
  let calm = null;
  if (!g) calm = 'Not launched yet';
  else if (g.next) calm = `Day ${g.days} of ${g.next}, verdict due ${fmtDate(g.date)}`;
  else calm = `Day ${g.days}, all stage gates passed`;
  const reason = issues.length ? issues.map((i) => i.text).join('; ') : (verdict ? verdict[0].toUpperCase() + verdict.slice(1) + '. ' : '') + calm;
  return { g, gates, verdict, issues, level, label, reason, calm, site, ci, verified };
}

// Visuals ------------------------------------------------------------------------
// The route: launch and each gate are equally spaced stations; the marker sits
// between stations in proportion to the days travelled on that leg.
function route(p, ev) {
  const wrap = el('div', { class: 'route' });
  const g = ev.g;
  if (!g) {
    const at = Math.max(0, PRE_STAGES.indexOf(p.stage));
    const stops = PRE_STAGES.map((s) => ({ label: s, sub: '' }));
    return drawRoute(wrap, stops, at, at, `Stage: ${p.stage}. Not launched yet.`);
  }
  const gates = ev.gates;
  const stops = [{ label: 'Launch', sub: fmtDate(g.start) }].concat(gates.map((x) => ({
    label: 'Day ' + x, sub: fmtDate(new Date(g.start.getTime() + x * DAY)), gate: x
  })));
  // position in "station units"
  let pos = gates.length, nextIdx = -1;
  for (let i = 0; i < gates.length; i++) {
    const from = i ? gates[i - 1] : 0, to = gates[i];
    if (g.days < to) { pos = i + (g.days - from) / (to - from); nextIdx = i + 1; break; }
  }
  const aria = g.next ? `Day ${g.days}. Next gate day ${g.next} on ${fmtDate(g.date)}, ${plural(g.left, 'day')} left.` : `Day ${g.days}. All gates passed.`;
  return drawRoute(wrap, stops, pos, nextIdx, aria, g);
}
function drawRoute(wrap, stops, pos, nextIdx, aria, g) {
  const n = stops.length - 1;
  const pct = (x) => (x / n) * 100;
  const track = el('div', { class: 'track', role: 'img', 'aria-label': aria });
  const done = el('div', { class: 'done' }); done.style.width = pct(pos) + '%';
  track.append(el('div', { class: 'rest' }), done);
  stops.forEach((s, i) => {
    const st = el('div', { class: 'stop' + (i <= pos ? ' past' : '') + (i === nextIdx ? ' next' : '') + (i === 0 ? ' first' : '') + (i === n ? ' last' : '') });
    st.style.left = pct(i) + '%';
    st.append(el('span', { class: 'pin' }), el('span', { class: 'lab' }, el('b', { text: s.label }), s.sub ? el('span', { text: s.sub }) : null));
    if (s.gate && GATE_RULES[s.gate]) st.title = `Day ${s.gate} gate: ${GATE_RULES[s.gate]}`;
    track.append(st);
  });
  const here = el('div', { class: 'here', title: g ? 'Today: day ' + g.days : 'Current stage' }); here.style.left = pct(pos) + '%';
  track.append(here);
  wrap.append(track);
  return wrap;
}
function sparkline(history, label) {
  const w = 120, h = 28;
  const s = svgEl('svg', { class: 'spark', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': label });
  const pts = Array.isArray(history) ? history.filter((n) => typeof n === 'number') : [];
  if (pts.length < 2) {
    s.append(svgEl('line', { x1: 0, y1: h - 2, x2: w, y2: h - 2, stroke: 'currentColor', 'stroke-opacity': '.35', 'stroke-dasharray': '2 4', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
    return s;
  }
  const max = Math.max(...pts, 1);
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * w, h - 3 - (v / max) * (h - 8)]);
  s.append(svgEl('path', { d: xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
  return s;
}
function trendOf(history) {
  const pts = Array.isArray(history) ? history.filter((n) => typeof n === 'number') : [];
  if (pts.length < 2) return { text: 'No trend yet: needs two weeks of data', cls: '' };
  const dlt = pts[pts.length - 1] - pts[pts.length - 2];
  return dlt === 0 ? { text: 'Flat vs last week', cls: '' } : { text: (dlt > 0 ? '▲ +' : '▼ ') + num(dlt) + ' vs last week', cls: dlt > 0 ? 'up' : 'down' };
}
// Daily counter snapshots from metrics-history.json (cumulative visits per day)
function dailyBars(snaps) {
  const box = el('div', { class: 'daily' });
  box.style.width = Math.max(140, Math.min(snaps.length, 14) * 34) + 'px';
  const max = Math.max(1, ...snaps.map((s) => s.visits || 0));
  const bars = el('div', { class: 'bars', role: 'img', 'aria-label': 'Counted visits so far, per daily snapshot: ' + snaps.map((s) => `${fmtDate(toDate(s.date))} ${s.visits || 0}`).join(', ') });
  snaps.slice(-14).forEach((s) => {
    const v = s.visits || 0;
    const b = el('span', { class: 'b' + (v ? '' : ' z'), title: `${fmtDate(toDate(s.date))}: ${plural(v, 'visit')}, ${plural(s.pv || 0, 'page view')} so far` });
    b.style.height = v ? Math.max(8, (v / max) * 100) + '%' : '2px';
    bars.append(b);
  });
  box.append(bars, el('div', { class: 'bars-x' }, el('span', { text: fmtDate(toDate(snaps[Math.max(0, snaps.length - 14)].date)) }), el('span', { text: fmtDate(toDate(snaps[snaps.length - 1].date)) })));
  return box;
}
function referrerBar(refs) {
  const keys = ['search', 'github', 'social', 'other', 'direct'];
  const total = keys.reduce((a, k) => a + (refs[k] || 0), 0);
  const box = el('div', { class: 'refs' });
  if (!total) { box.append(el('p', { class: 'quiet', text: 'No referrers yet: nobody has arrived from anywhere.' })); return box; }
  const bar = el('div', { class: 'refbar', role: 'img', 'aria-label': 'Where visits came from: ' + keys.map((k) => `${k} ${refs[k] || 0}`).join(', ') });
  keys.forEach((k) => { if (refs[k]) { const s = el('span', { class: 'r-' + k }); s.style.flexGrow = refs[k]; bar.append(s); } });
  const leg = el('ul', { class: 'reflegend' });
  keys.forEach((k) => leg.append(el('li', { class: refs[k] ? '' : 'z' }, el('i', { class: 'r-' + k }), `${k[0].toUpperCase() + k.slice(1)} ${num(refs[k] || 0)}`)));
  box.append(bar, leg);
  return box;
}
function repoLabel(r, p) {
  if ((p.repos || []).length === 1) return 'Repo';
  const name = r.split('/')[1];
  return 'Repo: ' + (name.startsWith(p.slug + '-') ? name.slice(p.slug.length + 1) : name.split('-').pop());
}
function stat(cls, label, value, title) {
  return el('div', { class: 'st ' + cls, title }, el('span', { class: 'k', text: label }), el('span', { class: 'v' }, el('i', { 'aria-hidden': 'true' }), value));
}

// Product line ------------------------------------------------------------------
function buildLine(p, d, h, ev, ctx) {
  const m = p.metrics || {};
  const row = el('details', { class: 'line ' + ev.level });
  row.dataset.slug = p.slug;
  if (ctx.open.has(p.slug)) row.open = true;
  const repos = h.repos.filter((r) => !r.unavailable);
  const last = repos.map((r) => r.last_commit).filter(Boolean).sort().pop();

  const links = el('span', { class: 'ql' });
  if (safeUrl(p.url)) links.append(el('a', { href: p.url, target: '_blank', rel: 'noopener', text: 'site ↗' }));
  (p.repos || []).forEach((r) => {
    const lbl = repoLabel(r, p);
    links.append(el('a', { href: 'https://github.com/' + r, target: '_blank', rel: 'noopener', text: ((p.repos || []).length === 1 || lbl.slice(6) === 'site' ? 'repo' : lbl.slice(6)) + ' ↗' }));
  });

  const id = el('div', { class: 'id' },
    el('div', { class: 'nm' }, el('h3', { text: p.name }), ev.label ? el('span', { class: 'lbl ' + ev.level, text: ev.label }) : null),
    el('div', { class: 'sub' }, el('span', { class: 'stage', text: p.stage }), links));

  const v = m.weekly_visitors || 0;
  const stats = el('div', { class: 'stats' },
    stat(ev.site.s, 'Site', ev.site.t),
    stat(ev.ci.s, 'CI', ev.ci.t + (ev.ci.snap ? '*' : ''), ev.ci.snap ? 'GitHub live check unavailable; last 6-hourly snapshot (' + ago(d.github_refreshed_at) + ')' : null),
    stat('nodot', 'Commit', last ? ago(last) : '–', last ? absTime(last) : null),
    stat('nodot num' + (v ? '' : ' zero'), 'Visitors/wk', ctx.analytics || v ? num(v) : '–', hasCounter(p) ? null : 'Counter not reporting yet'),
    stat('nodot num' + (m.revenue ? '' : ' zero'), 'Revenue', money(m.revenue)));

  const now = el('div', { class: 'now' },
    el('p', { class: 'reason ' + (ev.issues.length ? ev.level : '') , text: ev.reason }),
    el('p', { class: 'next' + (p.next_action ? '' : ' none') }, el('b', { text: 'Next: ' }), p.next_action || (ev.g && ev.g.next ? `no step set; the day ${ev.g.next} gate decides` : 'no step set')));

  const sum = el('summary', {}, id, stats, route(p, ev), now, el('span', { class: 'chev', 'aria-hidden': 'true' }));
  row.append(sum);

  // detail
  const more = el('div', { class: 'more' });
  const about = el('div', { class: 'about' }, el('p', { class: 'prob', text: p.problem || 'No description yet.' }));
  if (p.audience) about.append(el('p', { class: 'aud', text: 'For ' + p.audience }));
  if (ev.g) {
    const rule = el('p', { class: 'rule' });
    if (ev.g.next) rule.append(el('b', { text: `Day ${ev.g.next} gate, ${fmtDate(ev.g.date)}, ${plural(ev.g.left, 'day')} left. ` }), GATE_RULES[ev.g.next] || '');
    else rule.append(el('b', { text: 'All stage gates passed.' }));
    about.append(rule);
  }
  if (p.next_review) about.append(el('p', { class: 'aud', text: 'Next review ' + fmtDate(toDate(p.next_review)) + (p.verdict ? '. Verdict: ' + p.verdict : '') }));
  more.append(about);

  const trend = trendOf(m.history);
  const met = (k, val, zeroHint, extra) => el('div', { class: 'm' + (val === '0' || val === '$0' ? ' zero' : '') },
    el('div', { class: 'v', text: val }), el('div', { class: 'k', text: k }), (val === '0' || val === '$0') && zeroHint ? el('div', { class: 'hint', text: zeroHint }) : null, extra);
  const counter = hasCounter(p);
  more.append(el('div', { class: 'metrics' },
    met('Visitors this week', num(m.weekly_visitors), counter ? 'Counter is live; nobody came yet' : 'Counter not reporting yet',
      el('div', { class: 'tr' }, sparkline(m.history, 'Weekly visitors trend'), el('span', { class: 'trend ' + trend.cls, text: trend.text }))),
    met('Search impressions', num(m.search_impressions), 'Needs Search Console data'),
    met('Interest signals', num(m.conversions), 'No sign-ups or clicks to buy yet'),
    met('Revenue', money(m.revenue), 'Nothing on sale yet or no sales')));

  const traffic = el('div', { class: 'traffic' });
  if (m.total_visits != null || m.total_pageviews != null) {
    traffic.append(el('p', { class: 'tot' }, el('b', { text: plural(m.total_visits || 0, 'visit') }), ' and ', el('b', { text: plural(m.total_pageviews || 0, 'page view') }), ' counted since launch'));
  }
  const snaps = (ctx.history || {})[p.slug];
  if (Array.isArray(snaps) && snaps.length) traffic.append(el('div', { class: 'tblock' }, el('h4', { text: 'Visits counted so far, by day' }), dailyBars(snaps)));
  if (m.referrers) traffic.append(el('div', { class: 'tblock' }, el('h4', { text: 'Where visits came from' }), referrerBar(m.referrers)));
  if (!hasAnalytics(p)) traffic.append(el('p', { class: 'todo', text: counter ? 'All zeros: the counter works but has not seen a visitor yet.' : 'Analytics not connected: zeros mean no data, not no traffic.' }));
  if (m.notes) traffic.append(el('p', { class: 'note', text: m.notes }));
  if (traffic.childNodes.length) more.append(traffic);

  const chips = el('div', { class: 'chips' });
  if (repos.length) {
    chips.append(el('span', { class: 'chip', text: '★ ' + num(repos.reduce((a, r) => a + (r.stars || 0), 0)) + ' stars' }),
      el('span', { class: 'chip', text: plural(repos.reduce((a, r) => a + (r.open_issues || 0), 0), 'open issue') }));
    repos.forEach((r) => { if (r.last_commit_message) chips.append(el('span', { class: 'chip wide', title: absTime(r.last_commit) }, el('b', { text: r.repo.split('/')[1] + ': ' }), r.last_commit_message)); });
    const st = repos.find((r) => r.stale);
    if (st) chips.append(el('span', { class: 'chip warnchip', text: 'Live GitHub check unavailable (rate-limited): snapshot as of ' + ago(st.asOf) }));
  } else chips.append(el('span', { class: 'chip', text: 'GitHub stats unavailable' }));
  more.append(chips);

  const big = el('div', { class: 'links' });
  if (safeUrl(p.url)) big.append(el('a', { class: 'btn primary', href: p.url, target: '_blank', rel: 'noopener', text: 'Open site ↗' }));
  (p.repos || []).forEach((r) => big.append(el('a', { class: 'btn', href: 'https://github.com/' + r, target: '_blank', rel: 'noopener', text: repoLabel(r, p) + ' ↗' })));
  more.append(big);
  row.append(more);
  return row;
}

// Banner ----------------------------------------------------------------------------
function setFavicon(color) {
  $('favicon').href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="${color}"/></svg>`)}`;
}
function renderBanner(items, mode, d) {
  const b = $('banner');
  const flagged = items.filter((i) => i.ev.issues.length);
  const bad = items.some((i) => i.ev.level === 'bad');
  const tn = openTasks(d).length;
  const youLine = tn ? `${plural(tn, 'task')} waiting for you` : 'nothing needs you';
  let cls, main, sub = '', title, fav;
  if (mode === 'pending') {
    cls = 'load'; main = flagged.length ? `${flagged.length} of ${items.length} flagged in the saved snapshot` : 'Showing saved data';
    sub = 'Running live checks…'; title = 'Portfolio status'; fav = COLORS.idle;
  } else if (flagged.length) {
    cls = bad ? 'bad' : 'warn';
    main = `${flagged.length} of ${items.length} need${flagged.length === 1 ? 's' : ''} attention`;
    sub = flagged.map((i) => `${i.p.name}: ${i.ev.issues[0].text}`).join('; ');
    title = `${bad ? '●' : '⚠'} ${flagged.length} issue${flagged.length === 1 ? '' : 's'} · Portfolio`; fav = bad ? COLORS.bad : COLORS.warn;
  } else if (items.every((i) => i.ev.verified)) {
    cls = 'ok'; main = 'All healthy, ' + youLine; title = '✓ Portfolio'; fav = COLORS.ok;
    sub = `${plural(items.length, 'site')} up, CI green`;
  } else {
    const sitesOk = items.every((i) => i.ev.site.s === 'ok' || i.ev.site.t === 'no site');
    const ciSnap = items.some((i) => i.h.repos.some((r) => r.stale || r.unavailable));
    cls = 'unk';
    main = (sitesOk ? `${items.length === 1 ? 'Site' : 'All ' + items.length + ' sites'} up` : 'Site checks incomplete') + (ciSnap ? ', CI not verified live' : '');
    sub = (ciSnap ? `GitHub live stats are rate-limited. Showing the snapshot from ${ago(d.github_refreshed_at)}; nothing in it is failing.` : 'Some checks did not complete.') + (tn ? ` ${plural(tn, 'task')} waiting for you.` : '');
    title = '◐ Portfolio · not fully verified'; fav = COLORS.unk;
  }
  b.className = 'top ' + cls;
  $('bmain').textContent = main; $('bsub').textContent = sub;
  document.title = title; setFavicon(fav);
}

// Figures ------------------------------------------------------------------------------
function renderFigures(d, rows) {
  const ps = d.products;
  const sum = (k) => ps.reduce((a, p) => a + ((p.metrics || {})[k] || 0), 0);
  const rev = sum('revenue'), vis = sum('weekly_visitors'), imp = sum('search_impressions'), conv = sum('conversions');
  const withVis = ps.filter((p) => (p.metrics || {}).weekly_visitors).length;
  const lastWeek = ps.reduce((a, p) => { const h = (p.metrics || {}).history; return a + (Array.isArray(h) && h.length > 1 ? h[h.length - 2] : 0); }, 0);
  const anyTrend = ps.some((p) => Array.isArray((p.metrics || {}).history) && p.metrics.history.length > 1);
  const fig = (label, value, note, zero) => el('div', { class: 'fig' + (zero ? ' zero' : '') }, el('dt', { text: label }), el('dd', {}, el('span', { class: 'big', text: value }), el('span', { class: 'fn', text: note })));
  $('figures').replaceChildren(
    fig('Revenue', money(rev), rev ? 'across all products' : 'No sales yet. Nothing is on sale.', !rev),
    fig('Visitors this week', num(vis), vis ? `${withVis} of ${ps.length} products had any${anyTrend ? `, ${vis - lastWeek >= 0 ? '+' : ''}${num(vis - lastWeek)} vs last week` : '; first week, no trend yet'}` : 'Nobody counted yet. Counters include your own visits.', !vis),
    fig('Search impressions', num(imp), imp ? 'from Search Console' : 'Not indexed yet, or no Search Console data.', !imp),
    fig('Interest signals', num(conv), conv ? 'sign-ups and buy clicks' : 'No sign-ups or buy clicks yet.', !conv));

  const byStage = {};
  ps.forEach((p) => { byStage[p.stage] = (byStage[p.stage] || 0) + 1; });
  const stages = STAGE_ORDER.filter((s) => byStage[s]).map((s) => `${byStage[s]} ${s}`).join(', ') || 'none';
  const t = $('totals');
  t.replaceChildren(el('p', {}, el('b', { text: plural(ps.length, 'product') }), ` (${stages}), revenue `, el('b', { text: money(rev) }), ', ', el('b', { text: num(vis) }), ' weekly visitors.'));
  const calm = rows.filter((r) => !r.ev.issues.length && r.ev.calm);
  if (calm.length >= 2 && calm.length === rows.filter((r) => !r.ev.issues.length).length) {
    const same = calm.every((r) => r.ev.calm === calm[0].ev.calm);
    const gs = calm.map((r) => r.ev.g);
    if (same) t.append(el('p', { class: 'tnote', text: `All ${calm.length} healthy products: ${calm[0].ev.calm.replace(/^Day/, 'day')}.` }));
    else if (gs.every((g) => g) && gs.some((g) => g.date)) t.append(el('p', { class: 'tnote', text: `Healthy products are on day ${Math.min(...gs.map((g) => g.days))} to ${Math.max(...gs.map((g) => g.days))}. First verdict due ${fmtDate(new Date(Math.min(...gs.filter((g) => g.date).map((g) => +g.date))))}.` }));
  }
  if (!rows.some((r) => hasAnalytics(r.p))) t.append(el('p', { class: 'todo', text: 'Next: connect analytics. No product reports visitors or impressions yet, so no gate can be judged.' }));
}

// What changed ------------------------------------------------------------------------
let seenPrev = null;
function readSeen() {
  try { seenPrev = JSON.parse(localStorage.getItem(SEEN_KEY) || 'null'); } catch (_) { seenPrev = null; }
}
function writeSeen() {
  if (!lastData) return;
  const vis = {};
  lastData.products.forEach((p) => { vis[p.slug] = (p.metrics || {}).total_visits || 0; });
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ t: Date.now(), vis })); } catch (_) {}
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
  const since = seenPrev && seenPrev.t;
  // date-only decisions count as new only when dated after the day of the last visit
  const isNew = (e) => !!since && (isDateOnly(e.ts) ? startOfDay(toDate(e.ts)) > startOfDay(since) : new Date(e.ts) > since);
  const li = (e) => el('li', { class: 'fe' + (isNew(e) ? ' new' : '') },
    el('b', { text: names[e.slug] }), el('span', { class: 'kind ' + e.kind, text: e.kind }),
    isDateOnly(e.ts) ? null : el('span', { class: 't', title: absTime(e.ts), text: toDate(e.ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ', ' + ago(e.ts) }),
    el('span', { class: 'tx', text: e.text }));
  const grouped = (list) => {
    const out = [];
    let cur = null;
    list.forEach((e) => {
      const day = isDateOnly(e.ts) ? e.ts : new Date(e.ts).toLocaleDateString('sv-SE');
      if (day !== cur) { cur = day; out.push(el('li', { class: 'day', text: dayLabel(day) })); }
      out.push(li(e));
    });
    return out;
  };
  const ul = $('activity');
  ul.replaceChildren(...grouped(latest));
  if (!latest.length) ul.append(el('li', { class: 'empty', text: 'Nothing yet. Decisions and commits will show up here.' }));
  if (rest.length) ul.append(el('li', { class: 'histwrap' }, el('details', {}, el('summary', { text: `Earlier entries (${rest.length})` }), el('ul', { class: 'hist' }, ...grouped(rest)))));

  // since your last visit
  const s = $('since');
  if (!since) { s.textContent = 'Latest entry per product. Next time, anything new since this visit is marked.'; return; }
  const nNew = entries.filter((e) => names[e.slug] && isNew(e)).length;
  let dv = 0;
  d.products.forEach((p) => { dv += ((p.metrics || {}).total_visits || 0) - ((seenPrev.vis || {})[p.slug] || 0); });
  s.textContent = `Since your last visit ${ago(new Date(since).toISOString())}: ${nNew ? plural(nNew, 'new entry', 'new entries') : 'no new entries'}, ${dv > 0 ? '+' + plural(dv, 'visit') : 'no new visits'} counted.`;
}

// Owner tasks (read-only; state lives in the registry) ----------------------------------
const openTasks = (d) => (d.owner_tasks || []).filter((t) => t.status !== 'done');
function taskAge(added) {
  if (!isDateOnly(added || '')) return null;
  const days = Math.max(0, Math.floor((Date.now() - new Date(added + 'T00:00:00')) / DAY));
  return { days, text: days === 0 ? 'added today' : days === 1 ? 'waiting 1 day' : `waiting ${days} days` };
}
function taskItem(t, names, done) {
  const meta = el('div', { class: 'tk-meta' });
  if (t.product) meta.append(el('span', { class: 'chip', text: names[t.product] || t.product }));
  if (done) { if (isDateOnly(t.done_on || '')) meta.append(el('span', { class: 'tk-age', text: 'done ' + fmtDate(toDate(t.done_on)) })); }
  else {
    const age = taskAge(t.added);
    if (age) meta.append(el('span', { class: 'tk-age' + (age.days >= 14 ? ' old' : ''), title: 'Added ' + fmtDate(toDate(t.added)), text: age.text }));
  }
  const url = safeUrl(t.link);
  if (url && !done) meta.append(el('a', { class: 'tk-link', href: url, target: '_blank', rel: 'noopener', text: 'Open ' + shortHost(url) + ' ↗' }));
  return el('li', Object.assign({ class: 'tk' + (done ? ' done' : '') }, t.id ? { id: 'task-' + t.id } : {}),
    el('div', { class: 'tk-main' }, el('span', { class: 'tk-title', text: t.title || t.id || 'Untitled task' }), t.why ? el('span', { class: 'tk-why', text: 'Unlocks: ' + t.why }) : null), meta);
}
function renderTasks(d) {
  const all = Array.isArray(d.owner_tasks) ? d.owner_tasks : [];
  const names = Object.fromEntries((d.products || []).map((p) => [p.slug, p.name]));
  const open = openTasks(d).slice().sort((a, b) => (a.added || '9').localeCompare(b.added || '9'));
  const done = all.filter((t) => t.status === 'done').sort((a, b) => (b.done_on || '').localeCompare(a.done_on || ''));
  const sec = $('you');
  sec.className = 'you ' + (open.length ? 'has' : 'none');
  $('task-h').textContent = open.length ? (open.length === 1 ? 'One thing waits for you' : `${open.length} things wait for you`) : 'Nothing waits for you';
  const ul = $('tasks');
  ul.replaceChildren(...open.map((t) => taskItem(t, names, false)));
  ul.hidden = !open.length;
  const dw = $('tasks-done');
  const wasOpen = !!dw.querySelector('details[open]');
  dw.replaceChildren();
  if (done.length) {
    const det = el('details', { class: 'done-list' }, el('summary', { text: `Done (${done.length})` }), el('ul', { class: 'tasks' }, ...done.map((t) => taskItem(t, names, true))));
    det.open = wasOpen;
    dw.append(det);
  } else if (!open.length) dw.append(el('p', { class: 'quiet', text: 'Payments, logins, domains and the Impressum show up here when they block something.' }));
  const n = $('taskn');
  n.hidden = !open.length;
  n.textContent = open.length;
  n.setAttribute('aria-label', `${open.length} open`);
}

// Main ------------------------------------------------------------------------------------
let busy = false, lastData = null, history = null;
const prevLevel = {};
const sortRows = (items) => items.slice().sort((a, b) => LEVEL_RANK[a.ev.level] - LEVEL_RANK[b.ev.level] || STAGE_ORDER.indexOf(a.p.stage) - STAGE_ORDER.indexOf(b.p.stage) || ((a.p.launched || '') < (b.p.launched || '') ? -1 : 1));

function paint(d, items, mode) {
  const rows = sortRows(items);
  const open = new Set([...document.querySelectorAll('.line[open]')].map((r) => r.dataset.slug));
  const analytics = d.products.some(hasAnalytics);
  const ctx = { open, analytics, history };
  renderBanner(rows, mode, d);
  renderFigures(d, rows);
  const built = rows.map((i) => {
    const row = buildLine(i.p, d, i.h, i.ev, ctx);
    if (mode !== 'pending' && prevLevel[i.p.slug] && prevLevel[i.p.slug] !== i.ev.level && i.ev.level === 'bad') row.classList.add('changed');
    return row;
  });
  $('products').replaceChildren(...(rows.length ? built : [el('p', { class: 'empty', text: 'No products launched yet. They appear after the next registry sync.' })]));
  renderActivity(d, rows);
}
function paintSnapshot(d) {
  d.products = d.products || []; d.rejected = d.rejected || [];
  renderTasks(d);
  paint(d, d.products.map((p) => { const h = snapshotHealth(p, d); return { p, h, ev: evaluate(p, d, h) }; }), 'pending');
}
async function loadHistory() {
  try {
    const r = await timed(HISTORY + '?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) history = await r.json();
  } catch (_) { /* optional */ }
}
async function load(manual) {
  if (busy) return; busy = true;
  const btn = $('refresh'); btn.classList.add('spin'); btn.textContent = 'Refreshing…'; btn.setAttribute('aria-busy', 'true');
  if (manual) Object.keys(localStorage).filter((k) => k.startsWith('gh:')).forEach((k) => localStorage.removeItem(k));
  try {
    let d = null;
    if (!lastData) {
      try { d = JSON.parse(localStorage.getItem('v2dash:last') || 'null'); } catch (_) {}
      if (d && d.products) { lastData = d; paintSnapshot(d); }
    }
    const hp = loadHistory();
    try {
      const r = await timed(DATA + '?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
      try { localStorage.setItem('v2dash:last', JSON.stringify(d)); } catch (_) {}
    } catch (e) {
      if (!lastData) {
        $('banner').className = 'top bad';
        $('bmain').textContent = 'Status unavailable';
        $('bsub').textContent = navigator.onLine ? 'Could not load data/dashboard.json. Retrying every 5 min.' : 'You appear to be offline.';
        setFavicon(COLORS.bad); document.title = '● Portfolio status unavailable';
        $('products').replaceChildren(el('div', { class: 'error', role: 'alert', text: 'Could not load the dashboard data. Press Refresh to retry.' }));
      } else { $('bsub').textContent = 'Could not refresh; showing the last saved copy.'; }
      return;
    }
    await hp;
    d.products = d.products || []; d.rejected = d.rejected || [];
    lastData = d;
    const age = d.generated_at ? Date.now() - new Date(d.generated_at) : 0;
    $('updated').dataset.t = Date.now();
    $('updated').dataset.reg = d.generated_at ? 'registry ' + ago(d.generated_at) + (age > 3 * DAY ? ' (stale!)' : '') : '';
    $('updated').title = d.generated_at ? 'Registry synced ' + absTime(d.generated_at) : '';
    $('updated').classList.toggle('stale', age > 3 * DAY);
    tick();
    $('rejected').replaceChildren(...d.rejected.map((r) => el('li', {}, el('strong', { text: r.name }), r.lesson ? el('span', { text: r.lesson }) : null)));
    if (!d.rejected.length) $('rejected').append(el('li', { class: 'empty', text: 'Nothing killed yet.' }));
    $('rejn').textContent = `(${d.rejected.length})`;
    paintSnapshot(d);
    const items = await Promise.all(d.products.map(async (p) => { const h = await checkProduct(p, d); return { p, h, ev: evaluate(p, d, h) }; }));
    paint(d, items, 'live');
    items.forEach((i) => { prevLevel[i.p.slug] = i.ev.level; });
  } finally {
    busy = false; btn.classList.remove('spin'); btn.textContent = 'Refresh'; btn.removeAttribute('aria-busy');
  }
}
function tick() {
  const u = $('updated'); if (!u.dataset.t) return;
  const s = Math.round((Date.now() - u.dataset.t) / 1000);
  u.replaceChildren(el('span', { text: 'checked ' + (s < 10 ? 'just now' : s < 90 ? s + ' s ago' : Math.round(s / 60) + ' min ago') }), u.dataset.reg ? el('span', { text: u.dataset.reg }) : null);
}
readSeen();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') writeSeen(); });
window.addEventListener('pagehide', writeSeen);
$('refresh').addEventListener('click', () => load(true));
setInterval(tick, 15000);
setInterval(() => load(false), REFRESH_MS);
window.addEventListener('online', () => load(true));
load(false);
})();
