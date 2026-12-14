(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const DAY = 864e5, TIMEOUT = 8000, REFRESH_MS = 5 * 60e3, SPAN = 14;
const GATE_RULES = {
  14: 'Indexed by Google/Bing, no critical defects, audience review passed. If missed: fix, re-check at day 28.',
  45: 'Weekly visitors rising (trend, not absolute) plus some engagement. If missed: pivot once.',
  90: 'Revenue above $0, or 100+ weekly uniques with engagement. If neither: kill.',
  180: 'Revenue covers its own costs and trends up. If not: kill or archive as a free asset.'
};
const STAGE_ORDER = ['scaling', 'improving', 'monitoring', 'live', 'building', 'approved', 'idea', 'killed'];
const LEVEL_RANK = { bad: 0, warn: 1, idle: 2, ok: 3 };
const BAD_VERDICTS = ['at risk', 'kill candidate'];
const SOURCES = ['search', 'github', 'social', 'other', 'direct'];
const LS = { seen: 'v2:lastSeen', last: 'v2:last' };

// helpers -------------------------------------------------------------------
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
  return e;
}
const svg = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const num = (n) => Number(n || 0).toLocaleString('en-GB');
const money = (n) => '$' + Number(n || 0).toLocaleString('en-GB', { maximumFractionDigits: 2 });
const isDateOnly = (s) => /^\d{4}-\d\d-\d\d$/.test(s || '');
const toDate = (s) => new Date(isDateOnly(s) ? s + 'T12:00:00' : s);
const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const ymd = (d) => d.toISOString().slice(0, 10);
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : null);
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} } };
function ago(iso) {
  if (!iso) return 'unknown';
  const s = (Date.now() - toDate(iso)) / 1000;
  if (isDateOnly(iso)) { const d = Math.round((new Date(ymd(new Date()) + 'T12:00:00') - toDate(iso)) / DAY); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' d ago'; }
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  const d = Math.round(s / 86400); return d === 1 ? 'yesterday' : d + ' d ago';
}
const short = (iso) => (iso ? fmtDate(toDate(iso)) : '–');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// live checks (unchanged logic from the current page) --------------------------
async function timed(url, opts = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}
async function gh(path) {
  const key = 'gh:' + path; const c = store.get(key);
  if (c && Date.now() - c.t < 4 * 60e3) return c.v;
  const r = await timed('https://api.github.com/' + path, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error('gh ' + r.status);
  const v = await r.json(); store.set(key, { t: Date.now(), v }); return v;
}
function snapshotRepo(repo, d) { const f = (d.github || {})[repo]; return f ? { repo, ...f, stale: true, asOf: d.github_refreshed_at } : { repo, unavailable: true }; }
async function repoHealth(repo, d) {
  try {
    const [i, c, r] = await Promise.all([gh('repos/' + repo), gh('repos/' + repo + '/commits?per_page=1'), gh('repos/' + repo + '/actions/runs?per_page=1')]);
    const run = (r.workflow_runs || [])[0];
    return { repo, stars: i.stargazers_count, open_issues: i.open_issues_count, last_commit: c[0] && c[0].commit.committer.date,
      last_commit_message: c[0] && c[0].commit.message.split('\n')[0], workflow: run ? { status: run.status, conclusion: run.conclusion } : null };
  } catch (_) { return snapshotRepo(repo, d); }
}
async function siteCheck(url) {
  if (!safeUrl(url)) return { state: 'none' };
  try { const r = await timed(url, { cache: 'no-store' }); return { state: r.ok ? 'up' : 'down', code: r.status }; }
  catch (_) { try { await timed(url, { mode: 'no-cors', cache: 'no-store' }); return { state: 'up', code: null }; } catch (_) { return { state: 'down', code: null }; } }
}
async function checkProduct(p, d) { const [site, repos] = await Promise.all([siteCheck(p.url), Promise.all((p.repos || []).map((r) => repoHealth(r, d)))]); return { site, repos }; }
const snapshotHealth = (p, d) => ({ pending: true, site: { state: 'unknown' }, repos: (p.repos || []).map((r) => snapshotRepo(r, d)) });

// evaluation ------------------------------------------------------------------
function gateInfo(p, gates) {
  if (!p.launched) return null;
  const start = new Date(p.launched + 'T00:00:00');
  const days = Math.max(0, Math.floor((Date.now() - start) / DAY));
  const next = gates.find((g) => g > days);
  return { start, days, next, date: next ? new Date(start.getTime() + next * DAY) : null, left: next ? next - days : null };
}
function verdictOf(p, g) {
  if (p.verdict) return p.verdict;
  const m = p.metrics || {};
  if (g && g.days >= 90 && !m.revenue && (m.weekly_visitors || 0) < 100) return 'at risk';
  return null;
}
function ciState(h) {
  const repos = h.repos.filter((r) => !r.unavailable);
  if (!repos.length) return { s: 'idle', t: 'unavailable' };
  const runs = repos.map((r) => r.workflow).filter(Boolean);
  const snap = repos.some((r) => r.stale);
  const failing = runs.find((w) => w.status === 'completed' && w.conclusion !== 'success');
  if (failing) return { s: 'bad', t: 'failing' };
  if (runs.some((w) => w.status !== 'completed')) return { s: 'warn', t: 'running' };
  return runs.length ? { s: 'ok', t: snap ? 'passing (snapshot)' : 'passing', snap } : { s: 'idle', t: 'no runs' };
}
function evaluate(p, d, h) {
  const gates = d.stage_gates || [14, 45, 90, 180];
  const g = gateInfo(p, gates);
  const verdict = verdictOf(p, g);
  const ci = ciState(h);
  const site = h.site.state === 'up' ? { s: 'ok', t: h.site.code ? String(h.site.code) : 'up' }
    : h.site.state === 'down' ? { s: 'bad', t: h.site.code ? String(h.site.code) : 'down' }
    : h.site.state === 'none' ? { s: 'idle', t: 'no site' } : { s: 'idle', t: 'checking' };
  const issues = [];
  if (site.s === 'bad') issues.push({ sev: 'bad', text: 'Site is down' });
  if (ci.s === 'bad') issues.push({ sev: 'bad', text: 'CI / deploy failing' });
  if (BAD_VERDICTS.includes(verdict)) issues.push({ sev: 'bad', text: verdict === 'kill candidate' ? 'Kill candidate: decide kill or pivot' : 'At risk: below gate bar' });
  if (g && g.next && g.left <= 7) issues.push({ sev: 'warn', text: `Day ${g.next} gate in ${plural(g.left, 'day')}` });
  if (p.next_review && new Date(p.next_review + 'T23:59:59') < Date.now()) issues.push({ sev: 'warn', text: 'Review overdue' });
  if (p.provisional) issues.push({ sev: 'warn', text: 'Auto-discovered, not in registry yet' });
  issues.sort((a, b) => (a.sev === 'bad' ? 0 : 1) - (b.sev === 'bad' ? 0 : 1));
  const fresh = !d.github_refreshed_at || Date.now() - new Date(d.github_refreshed_at) < 26 * 36e5;
  const verified = !h.pending && h.site.state !== 'unknown' && h.repos.every((r) => !r.stale || fresh);
  const level = issues.length ? issues[0].sev : verified ? 'ok' : 'idle';
  return { g, gates, verdict, issues, level, site, ci, verified };
}

// traffic: metrics-history holds cumulative counter snapshots per day ----------
function dailySeries(snaps) {
  const out = {}; let prev = null;
  (snaps || []).slice().sort((a, b) => a.date.localeCompare(b.date)).forEach((s) => {
    const refs = s.refs || {}, pr = prev ? prev.refs || {} : {};
    const day = { visits: Math.max(0, (s.visits || 0) - (prev ? prev.visits || 0 : 0)), refs: {} };
    SOURCES.forEach((k) => { day.refs[k] = Math.max(0, (refs[k] || 0) - (pr[k] || 0)); });
    out[s.date] = day; prev = s;
  });
  return out;
}
function lastDays(n) { const t = new Date(); return Array.from({ length: n }, (_, i) => ymd(new Date(t.getTime() - (n - 1 - i) * DAY))); }
function histDays(series, span = SPAN) {
  // only the days the counter has actually reported, within the window
  const all = lastDays(span);
  const i = all.findIndex((d) => series[d]);
  return i < 0 ? [] : all.slice(i);
}
function bars(series, opts = {}) {
  const span = opts.days || SPAN;
  const days = histDays(series, span);
  const w = opts.w || 84, h = opts.h || 18, gap = opts.gap ?? 1.5;
  if (!days.length) return el('span', { class: 'nodata', text: opts.empty || 'no data yet' });
  // fixed slot width so a short history draws a few honest bars on the right, not a row of empty dashes
  const slot = (w + gap) / span, bw = slot - gap;
  const vals = days.map((d) => series[d] || { visits: 0, refs: {} });
  const max = Math.max(1, ...vals.map((v) => v.visits));
  const s = svg('svg', { class: 'bars' + (opts.cls ? ' ' + opts.cls : ''), viewBox: `0 0 ${w} ${h}`, width: w, height: h, role: 'img',
    'aria-label': `Visits per day, last ${days.length} day${days.length === 1 ? '' : 's'}: ` + vals.map((v) => v.visits).join(', ') });
  vals.forEach((v, i) => {
    const x = w - (days.length - i) * slot + gap;
    if (!v.visits) { s.append(svg('rect', { x, y: h - 1.5, width: bw, height: 1.5, class: 'b0' })); return; }
    const total = Math.max(2, (v.visits / max) * (h - 1));
    const sum = SOURCES.reduce((a, k) => a + (v.refs[k] || 0), 0) || v.visits;
    const sh = Math.min(total, ((v.refs.search || 0) / sum) * total);
    if (total - sh > 0) s.append(svg('rect', { x, y: h - total, width: bw, height: total - sh, class: 'bo' }));
    if (sh > 0) s.append(svg('rect', { x, y: h - sh, width: bw, height: sh, class: 'bs' }));
  });
  return s;
}
function mergeSeries(list) {
  const out = {};
  list.forEach((s) => Object.entries(s).forEach(([d, v]) => {
    const o = out[d] || (out[d] = { visits: 0, refs: Object.fromEntries(SOURCES.map((k) => [k, 0])) });
    o.visits += v.visits; SOURCES.forEach((k) => { o.refs[k] += v.refs[k]; });
  }));
  return out;
}
function track(g, gates, big) {
  // equal segments per gate interval, filled by progress inside the current one
  const wrap = el('div', { class: 'track' + (big ? ' big' : ''), role: 'img', 'aria-label': g ? (g.next ? `Day ${g.days}, next gate day ${g.next}` : `Day ${g.days}, all gates passed`) : 'Not launched' });
  const bounds = [0, ...gates];
  for (let i = 0; i < gates.length; i++) {
    const a = bounds[i], b = bounds[i + 1];
    const f = !g ? 0 : g.days >= b ? 1 : g.days <= a ? 0 : (g.days - a) / (b - a);
    const seg = el('span', { class: 'seg' + (g && g.next === b ? ' cur' : '') });
    const fill = el('i'); fill.style.width = Math.max(f > 0 ? 6 : 0, f * 100) + '%';
    seg.append(fill);
    if (big) seg.append(el('b', { text: 'Day ' + b }), el('small', { text: g ? fmtDate(new Date(g.start.getTime() + b * DAY)) : '' }));
    wrap.append(seg);
  }
  return wrap;
}

// rendering -----------------------------------------------------------------------
let D = null, HIST = {}, SERIES = {}, lastSeen = null;
const names = () => Object.fromEntries((D.products || []).map((p) => [p.slug, p.name]));

function healthTitle(ev, h) {
  const last = h.repos.map((r) => r.last_commit).filter(Boolean).sort().pop();
  return `Site ${ev.site.t} · CI ${ev.ci.t}` + (last ? ` · last commit ${ago(last)}` : '');
}
function stageCell(p, ev) {
  const g = ev.g;
  const txt = !g ? (p.stage || '–') : g.next ? `Day ${g.days}/${g.next}` : `Day ${g.days}`;
  const when = g && g.next ? fmtDate(g.date) : '';
  return el('div', { class: 'c c-stage' }, track(g, ev.gates), el('span', { class: 'st-t' }, el('b', { text: txt }), when ? el('span', { text: ' · verdict ' + when }) : null));
}
function visitsCell(p) {
  const m = p.metrics || {};
  const w = m.weekly_visitors || 0;
  return el('div', { class: 'c c-vis num' + (w ? '' : ' zero') }, String(num(w)));
}
function searchCell(p) {
  const r = (p.metrics || {}).referrers;
  const tot = r ? SOURCES.reduce((a, k) => a + (r[k] || 0), 0) : 0;
  if (!tot) return el('div', { class: 'c c-src num zero', title: 'No visits counted yet' }, '–');
  const pct = Math.round(((r.search || 0) / tot) * 100);
  return el('div', { class: 'c c-src num' + (pct ? ' pos' : ' zero'), title: SOURCES.map((k) => `${k} ${r[k] || 0}`).join(' · ') }, pct + '%');
}

function buildRow(p, h, ev, open) {
  const m = p.metrics || {};
  const row = el('details', { class: 'row lv-' + ev.level, role: 'listitem' });
  row.dataset.slug = p.slug;
  if (open) row.open = true;
  const series = SERIES[p.slug] || {};
  const sub = ev.issues.length ? el('span', { class: 'issue ' + ev.issues[0].sev, text: ev.issues.map((i) => i.text).join(' · ') })
    : el('span', { class: 'desc', text: p.problem || '' });
  const sum = el('summary', {},
    el('span', { class: 'hdot ' + ev.level, title: healthTitle(ev, h), 'aria-label': 'Health: ' + healthTitle(ev, h) }),
    el('div', { class: 'c c-name' }, el('span', { class: 'nm', text: p.name }), sub),
    stageCell(p, ev),
    el('div', { class: 'c c-trend' }, bars(series)),
    visitsCell(p),
    searchCell(p),
    el('div', { class: 'c c-rev num' + (m.revenue ? ' pos' : ' zero') }, money(m.revenue)),
    el('span', { class: 'chev', 'aria-hidden': 'true' }));
  row.append(sum, detail(p, h, ev, series));
  return row;
}

function kv(k, v, cls) { return el('div', { class: 'kv' + (cls ? ' ' + cls : '') }, el('dt', { text: k }), el('dd', {}, v)); }

function detail(p, h, ev, series) {
  const m = p.metrics || {};
  const g = ev.g;
  const box = el('div', { class: 'more' });

  // column 1: what it is
  const links = el('div', { class: 'links' });
  if (safeUrl(p.url)) links.append(el('a', { class: 'lnk pri', href: p.url, target: '_blank', rel: 'noopener', text: 'Open site ↗' }));
  (p.repos || []).forEach((r) => {
    const nm = r.split('/')[1];
    const lbl = (p.repos.length === 1) ? 'Repo' : (nm.startsWith(p.slug + '-') ? nm.slice(p.slug.length + 1) : nm.split('-').pop());
    links.append(el('a', { class: 'lnk', href: 'https://github.com/' + r, target: '_blank', rel: 'noopener', text: lbl + ' ↗' }));
  });
  const about = el('div', { class: 'col' },
    el('h3', { text: 'Product' }),
    el('p', { class: 'prob', text: p.problem || 'No description yet.' }),
    p.audience ? el('p', { class: 'muted', text: 'For ' + p.audience }) : null,
    el('dl', {},
      kv('Stage', p.stage || '–'),
      kv('Launched', p.launched ? short(p.launched) : '–'),
      kv('Verdict', ev.verdict ? ev.verdict : 'none yet', ev.verdict ? '' : 'mut'),
      kv('Next', p.next_action || (g && g.next ? `day ${g.next} gate decides` : '–'), p.next_action ? '' : 'mut')),
    links);

  // column 2: traffic
  const r = m.referrers || {};
  const tot = SOURCES.reduce((a, k) => a + (r[k] || 0), 0);
  const srcList = el('ul', { class: 'srcs' }, SOURCES.map((k) => {
    const v = r[k] || 0; const li = el('li', { class: v ? '' : 'mut' }, el('span', { text: k }), el('i', {}, el('b')), el('span', { class: 'num', text: num(v) }));
    li.querySelector('b').style.width = (tot ? (v / tot) * 100 : 0) + '%';
    if (k === 'search') li.classList.add('is-s');
    return li;
  }));
  const traffic = el('div', { class: 'col' },
    el('h3', { text: 'Traffic' }),
    el('div', { class: 'tr-top' },
      el('div', {}, el('div', { class: 'big num' + ((m.weekly_visitors || 0) ? '' : ' zero'), text: num(m.weekly_visitors) }), el('div', { class: 'muted sm', text: 'visitors, 7 days' })),
      el('div', {}, el('div', { class: 'big num' + (m.total_visits ? '' : ' zero'), text: num(m.total_visits) }), el('div', { class: 'muted sm', text: `visits since launch · ${num(m.total_pageviews)} views` }))),
    bars(series, { w: 260, h: 44, gap: 3, cls: 'lg', empty: 'The counter has not reported any days yet.' }),
    (() => { const dd = histDays(series); return !dd.length ? null : dd.length < SPAN ? el('div', { class: 'axis short' }, el('span', { text: `${plural(dd.length, 'day')} of data so far, since ${fmtDate(toDate(dd[0]))}` })) : el('div', { class: 'axis' }, el('span', { text: fmtDate(toDate(dd[0])) }), el('span', { text: 'today' })); })(),
    tot ? srcList : el('p', { class: 'muted sm', text: m.total_visits == null ? 'Counter not reporting yet for this product.' : 'No visits counted yet.' }),
    el('dl', {}, kv('Search impressions', num(m.search_impressions), m.search_impressions ? '' : 'mut'), kv('Interest signals', num(m.conversions), m.conversions ? '' : 'mut'), kv('Revenue', money(m.revenue), m.revenue ? '' : 'mut')),
    el('p', { class: 'muted xs', text: 'Counter includes your own and bot visits. Search impressions need Search Console data.' }));

  // column 3: gates + health
  const repos = h.repos.filter((x) => !x.unavailable);
  const stale = repos.find((x) => x.stale);
  const healthDl = el('dl', {},
    kv('Site', el('span', { class: 'st ' + ev.site.s, text: ev.site.t })),
    kv('CI', el('span', { class: 'st ' + ev.ci.s, text: ev.ci.t })),
    ...repos.map((x) => kv(repos.length > 1 ? x.repo.split('/')[1] : 'Last commit', el('span', {}, el('span', { text: x.last_commit ? ago(x.last_commit) : '–' }), x.last_commit_message ? el('span', { class: 'muted cm', text: ' ' + x.last_commit_message }) : null))),
    kv('Stars · issues', `${num(repos.reduce((a, x) => a + (x.stars || 0), 0))} · ${num(repos.reduce((a, x) => a + (x.open_issues || 0), 0))}`));
  const gatesCol = el('div', { class: 'col' },
    el('h3', { text: 'Stage gates' }),
    g ? track(g, ev.gates, true) : el('p', { class: 'muted', text: 'Not launched yet.' }),
    g ? el('p', { class: 'rule' }, g.next ? el('b', { text: `Day ${g.next} · ${fmtDate(g.date)} · ${plural(g.left, 'day')} left. ` }) : el('b', { text: 'All gates passed. ' }), g.next ? GATE_RULES[g.next] || '' : '') : null,
    p.next_review ? el('p', { class: 'muted sm', text: 'Next review ' + short(p.next_review) }) : null,
    el('h3', { text: 'Health' }), healthDl,
    stale ? el('p', { class: 'muted xs', text: `GitHub live check rate-limited; snapshot from ${ago(stale.asOf)}.` }) : null);

  box.append(el('div', { class: 'cols' }, about, traffic, gatesCol));

  const own = (D.activity || []).filter((a) => a.product === p.slug).slice(0, 6);
  if (own.length) box.append(el('div', { class: 'plog' }, el('h3', { text: 'History' }), el('ol', {}, own.map((a) => el('li', {}, el('time', { text: short(a.date) }), el('span', { text: a.text }))))));
  if (m.notes) box.append(el('p', { class: 'notes muted xs', text: m.notes }));
  return box;
}

function setFavicon(color) {
  $('favicon').href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" fill="${color}"/></svg>`)}`;
}
const openTasks = () => (D.owner_tasks || []).filter((t) => t.status !== 'done');

function renderState(items, mode) {
  const flagged = items.filter((i) => i.ev.issues.length);
  const bad = items.some((i) => i.ev.level === 'bad');
  const tn = openTasks().length;
  const taskTxt = tn ? `${plural(tn, 'task')} for you` : 'nothing needs you';
  let lvl, main, sub, title, fav;
  if (mode === 'pending') { lvl = 'idle'; main = 'Checking sites and CI…'; sub = 'Showing saved data meanwhile'; title = 'Portfolio'; fav = '#9a9a94'; }
  else if (flagged.length) {
    lvl = bad ? 'bad' : 'warn'; main = `${flagged.length} of ${items.length} need${flagged.length === 1 ? 's' : ''} attention · ${taskTxt}`;
    sub = flagged.map((i) => `${i.p.name}: ${i.ev.issues[0].text}`).join(' · ');
    title = `${bad ? '●' : '▲'} ${flagged.length} · Portfolio`; fav = bad ? '#d93636' : '#c98a00';
  } else if (items.every((i) => i.ev.verified)) {
    const snap = items.some((i) => i.h.repos.some((r) => r.stale));
    lvl = 'ok'; main = `All ${items.length} healthy · ${taskTxt}`;
    sub = 'Every site answers, CI green' + (snap ? ` (GitHub rate-limited: CI from the ${ago(D.github_refreshed_at)} snapshot)` : ''); title = (tn ? `(${tn}) ` : '') + '✓ Portfolio'; fav = '#1f9d55';
  } else {
    const sitesOk = items.every((i) => i.ev.site.s === 'ok' || i.ev.site.t === 'no site');
    lvl = sitesOk ? 'ok' : 'idle';
    main = (sitesOk ? `All ${items.length} sites up` : 'Some checks incomplete') + ' · ' + taskTxt;
    sub = `GitHub is rate-limiting live CI checks; the snapshot from ${ago(D.github_refreshed_at)} shows nothing failing`;
    title = (tn ? `(${tn}) ` : '') + 'Portfolio'; fav = sitesOk ? '#1f9d55' : '#9a9a94';
  }
  $('sdot').className = 'sdot ' + lvl;
  $('smain').textContent = main; $('ssub').textContent = sub;
  document.title = title; setFavicon(fav);
}

function renderKpis(items) {
  const ps = D.products;
  const rev = ps.reduce((a, p) => a + ((p.metrics || {}).revenue || 0), 0);
  const vis = ps.reduce((a, p) => a + ((p.metrics || {}).weekly_visitors || 0), 0);
  const withVis = ps.filter((p) => (p.metrics || {}).weekly_visitors).length;
  const refs = Object.fromEntries(SOURCES.map((k) => [k, ps.reduce((a, p) => a + (((p.metrics || {}).referrers || {})[k] || 0), 0)]));
  const rtot = SOURCES.reduce((a, k) => a + refs[k], 0);
  const sp = rtot ? Math.round((refs.search / rtot) * 100) : 0;
  const gs = items.map((i) => i.ev.g).filter((g) => g && g.date);
  const nextG = gs.sort((a, b) => a.date - b.date)[0];
  const dueSame = nextG ? gs.filter((g) => +g.date === +nextG.date || Math.abs(g.date - nextG.date) < 2 * DAY).length : 0;
  const all = mergeSeries(Object.values(SERIES));
  const kpi = (label, value, note, extra, cls) => el('div', { class: 'kpi' + (cls ? ' ' + cls : '') }, el('div', { class: 'k-l', text: label }), el('div', { class: 'k-v num', text: value }), extra || null, el('div', { class: 'k-n', text: note }));
  $('kpis').replaceChildren(
    kpi('Revenue', money(rev), rev ? 'all products, total' : 'nothing on sale yet', null, rev ? '' : 'zero'),
    kpi('Visitors · 7 days', num(vis), `${withVis} of ${ps.length} products had visitors`, bars(all, { w: 120, h: 22, gap: 2 }), vis ? '' : 'zero'),
    kpi('From search', rtot ? sp + '%' : '–', rtot ? `${num(refs.search)} of ${num(rtot)} counted visits` : 'no visits counted yet', null, sp ? 'pos' : 'zero'),
    kpi('Next verdict', nextG ? fmtDate(nextG.date) : '–', nextG ? `in ${plural(nextG.left, 'day')} · ${plural(dueSame, 'product')}` : 'no gates pending'));
}

function renderTasks() {
  const all = Array.isArray(D.owner_tasks) ? D.owner_tasks : [];
  const nm = names();
  const open = openTasks().slice().sort((a, b) => (a.added || '9').localeCompare(b.added || '9'));
  const done = all.filter((t) => t.status === 'done').sort((a, b) => (b.done_on || '').localeCompare(a.done_on || ''));
  const ul = $('tasks');
  const wasOpen = !!ul.querySelector('details[open]');
  const item = (t, isDone) => {
    const url = safeUrl(t.link);
    const days = isDateOnly(t.added) ? Math.max(0, Math.floor((Date.now() - new Date(t.added + 'T00:00:00')) / DAY)) : null;
    const age = isDone ? (t.done_on ? 'done ' + short(t.done_on) : 'done') : days == null ? '' : days === 0 ? 'today' : `${days} d`;
    return el('li', { class: 'task' + (isDone ? ' done' : ''), id: t.id ? 'task-' + t.id : null },
      el('span', { class: 'tbox', 'aria-hidden': 'true' }),
      el('div', { class: 'tmain' }, el('span', { class: 'tt', text: t.title || t.id || 'Untitled task' }), t.why ? el('span', { class: 'tw', text: t.why }) : null),
      t.product ? el('span', { class: 'tag', text: nm[t.product] || t.product }) : el('span'),
      el('span', { class: 'tage' + (!isDone && days >= 7 ? ' old' : ''), title: t.added ? 'Added ' + t.added : '', text: age }),
      url && !isDone ? el('a', { class: 'lnk', href: url, target: '_blank', rel: 'noopener', text: url.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '') + ' ↗' }) : el('span'));
  };
  ul.replaceChildren(...open.map((t) => item(t, false)));
  if (!open.length) ul.append(el('li', { class: 'task none' }, el('span', { class: 'tbox ok', 'aria-hidden': 'true' }), el('span', { class: 'tt', text: 'Nothing needs you right now.' })));
  if (done.length) { const det = el('details', { class: 'tdone' }, el('summary', { text: `Done (${done.length})` }), el('ul', { class: 'tasks' }, done.map((t) => item(t, true)))); det.open = wasOpen; ul.append(el('li', {}, det)); }
  $('taskn').textContent = open.length || '';
  $('tasks-wrap').classList.toggle('has-open', open.length > 0);
}

function renderLog(items) {
  const nm = names();
  const entries = (D.activity || []).filter((a) => nm[a.product]).map((a) => ({ ...a, kind: 'decision' }));
  items.forEach((i) => i.h.repos.forEach((r) => { if (r.last_commit && !r.stale) entries.push({ product: i.p.slug, date: r.last_commit, text: r.last_commit_message || 'commit', kind: 'commit' }); }));
  const key = (e) => (isDateOnly(e.date) ? e.date + 'T23:59:59Z' : e.date);
  entries.sort((a, b) => key(b).localeCompare(key(a)));
  const seenDay = lastSeen ? ymd(new Date(lastSeen)) : null;
  const isNew = (e) => lastSeen && (isDateOnly(e.date) ? e.date > seenDay : new Date(e.date) > lastSeen);
  const li = (e) => el('li', { class: isNew(e) ? 'new' : '' },
    el('time', { datetime: e.date, title: ago(e.date), text: short(e.date) }),
    el('span', { class: 'lp', text: nm[e.product] }),
    el('span', { class: 'lt' }, e.kind === 'commit' ? el('span', { class: 'kind', text: 'commit' }) : null, e.text));
  const SHOW = matchMedia('(max-width: 640px)').matches ? 5 : 8;
  const ol = $('log');
  const wasOpen = !!ol.querySelector('details[open]');
  ol.replaceChildren(...entries.slice(0, SHOW).map(li));
  if (!entries.length) ol.append(el('li', { class: 'empty', text: 'Nothing yet.' }));
  if (entries.length > SHOW) { const det = el('details', {}, el('summary', { text: `Show ${entries.length - SHOW} older` }), el('ol', { class: 'log' }, entries.slice(SHOW).map(li))); det.open = wasOpen; ol.append(el('li', { class: 'more-li' }, det)); }
  const nNew = entries.filter(isNew).length;
  $('logn').textContent = nNew ? `${nNew} new since ${ago(new Date(lastSeen).toISOString())}` : '';
}

function renderRejected() {
  const r = D.rejected || [];
  $('rejected').replaceChildren(...(r.length ? r.map((x) => el('li', {}, el('b', { text: x.name }), x.lesson ? el('span', { text: x.lesson }) : null)) : [el('li', { class: 'empty', text: 'Nothing killed yet.' })]));
  $('rejn').textContent = r.length;
}

const sortRows = (items) => items.slice().sort((a, b) => LEVEL_RANK[a.ev.level] - LEVEL_RANK[b.ev.level]
  || ((b.p.metrics || {}).revenue || 0) - ((a.p.metrics || {}).revenue || 0)
  || ((b.p.metrics || {}).weekly_visitors || 0) - ((a.p.metrics || {}).weekly_visitors || 0)
  || STAGE_ORDER.indexOf(a.p.stage) - STAGE_ORDER.indexOf(b.p.stage));

function paint(items, mode) {
  const rows = sortRows(items);
  const open = new Set([...document.querySelectorAll('.row[open]')].map((r) => r.dataset.slug));
  renderState(rows, mode);
  renderKpis(rows);
  renderTasks();
  const head = el('div', { class: 'thead', 'aria-hidden': 'true' },
    el('span'), el('span', { text: 'Product' }), el('span', { text: 'Stage' }), el("span", { text: `${SPAN} days` }),
    el('span', { class: 'r', text: '7 d' }), el('span', { class: 'r', text: 'Search' }), el('span', { class: 'r', text: 'Revenue' }), el('span'));
  $('products').replaceChildren(...(rows.length ? [head, ...rows.map((i) => buildRow(i.p, i.h, i.ev, open.has(i.p.slug)))] : [el('p', { class: 'empty', text: 'No products launched yet.' })]));
  $('prodn').textContent = rows.length;
  renderLog(rows);
  renderRejected();
}

// main ------------------------------------------------------------------------
let busy = false;
async function load(manual) {
  if (busy) return; busy = true;
  const btn = $('refresh'); btn.textContent = 'Refreshing…'; btn.disabled = true;
  if (manual) Object.keys(localStorage).filter((k) => k.startsWith('gh:')).forEach((k) => localStorage.removeItem(k));
  try {
    if (!D) { const c = store.get(LS.last); if (c && c.d && c.d.products) { D = c.d; HIST = c.h || {}; prep(); paintSnapshot(); } }
    let d;
    try {
      const [r, rh] = await Promise.all([timed('../data/dashboard.json?t=' + Date.now(), { cache: 'no-store' }), timed('../data/metrics-history.json?t=' + Date.now(), { cache: 'no-store' }).catch(() => null)]);
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
      HIST = rh && rh.ok ? await rh.json().catch(() => ({})) : HIST;
      store.set(LS.last, { d, h: HIST });
    } catch (e) {
      if (!D) {
        $('sdot').className = 'sdot bad'; $('smain').textContent = 'Status unavailable';
        $('ssub').textContent = navigator.onLine ? 'Could not load the dashboard data. Press Refresh to retry.' : 'You appear to be offline.';
        setFavicon('#d93636'); document.title = '● Portfolio unavailable';
        $('products').replaceChildren(el('p', { class: 'empty', role: 'alert', text: 'Could not load data/dashboard.json.' }));
      } else $('ssub').textContent = 'Could not refresh; showing the last saved copy.';
      return;
    }
    D = d; prep();
    const u = $('updated'); u.dataset.t = Date.now();
    const age = D.generated_at ? Date.now() - new Date(D.generated_at) : 0;
    u.dataset.reg = D.generated_at ? 'registry ' + ago(D.generated_at) + (age > 3 * DAY ? ' (stale)' : '') : '';
    tick();
    paintSnapshot();
    const items = await Promise.all(D.products.map(async (p) => { const h = await checkProduct(p, D); return { p, h, ev: evaluate(p, D, h) }; }));
    paint(items, 'live');
  } finally { busy = false; btn.textContent = 'Refresh'; btn.disabled = false; }
}
function prep() {
  D.products = D.products || []; D.rejected = D.rejected || [];
  SERIES = Object.fromEntries(D.products.map((p) => [p.slug, dailySeries(HIST[p.slug])]));
}
function paintSnapshot() { paint(D.products.map((p) => { const h = snapshotHealth(p, D); return { p, h, ev: evaluate(p, D, h) }; }), 'pending'); }
function tick() {
  const u = $('updated'); if (!u.dataset.t) return;
  const s = Math.round((Date.now() - u.dataset.t) / 1000);
  u.textContent = 'checked ' + (s < 10 ? 'just now' : s < 90 ? s + ' s ago' : Math.round(s / 60) + ' min ago') + (u.dataset.reg ? ' · ' + u.dataset.reg : '');
}
// "since your last visit": remember the previous visit, advance it after 30 s on the page
{ const prev = store.get(LS.seen); lastSeen = prev ? new Date(prev) : null; setTimeout(() => store.set(LS.seen, Date.now()), 30e3); }
$('refresh').addEventListener('click', () => load(true));
setInterval(tick, 15000);
setInterval(() => load(false), REFRESH_MS);
window.addEventListener('online', () => load(true));
load(false);
})();
