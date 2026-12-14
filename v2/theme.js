// Theme switcher. Loaded in <head> so the saved theme applies before first paint.
(() => {
  'use strict';
  const SYS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
  const THEMES = [
    { id: 'standard', name: 'Standard', note: 'Light/dark auto', p: { bg: '#f6f6f4', panel: '#ffffff', ink: '#18181a', acc: '#2563eb', dot: '#1f9d55', font: SYS } },
    { id: 'pink', name: 'Pink Paper', note: 'Financial paper', font: 'Libre+Franklin:wght@400;500;600;700&family=Playfair+Display:wght@400;700&family=IBM+Plex+Mono:wght@400;500',
      p: { bg: '#fff1e5', ink: '#33302e', acc: '#0d7680', dot: '#990f3d', font: '"Playfair Display", Georgia, serif', topRule: '#33302e', nameColor: '#33302e', weight: 700 } },
    { id: 'broadsheet', name: 'Broadsheet', note: 'B&W newspaper', font: 'Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;0,8..60,700;1,8..60,400&family=IBM+Plex+Mono:wght@400;500',
      p: { bg: '#f5f0e6', ink: '#141210', acc: '#141210', dot: '#2a6a2c', font: '"Source Serif 4", Georgia, serif', rule: true, weight: 700 } },
    { id: 'terminal', name: 'Terminal', note: 'Market terminal', font: 'IBM+Plex+Mono:wght@400;500;600;700',
      p: { bg: '#000000', ink: '#ffa028', acc: '#3fd2ff', dot: '#4af626', font: '"IBM Plex Mono", ui-monospace, monospace', mono: true, bar: '#1a3a8f' } },
    { id: 'midnight', name: 'Midnight', note: 'Quiet dark', font: 'Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500',
      p: { bg: '#08090a', ink: '#f7f8f8', acc: '#7c85ff', dot: '#4cb782', font: '"Inter", ' + SYS, weight: 600 } }
  ];
  const ALIAS = { boardroom: 'pink', amber: 'terminal' };
  const KEY = 'v2:theme';
  const read = () => { try { return localStorage.getItem(KEY) || 'standard'; } catch (_) { return 'standard'; } };
  const write = (v) => { try { localStorage.setItem(KEY, v); } catch (_) {} };
  const dayIndex = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
  const daily = () => THEMES[dayIndex() % THEMES.length];
  const resolve = (choice) => (choice === 'daily' ? daily() : THEMES.find((t) => t.id === (ALIAS[choice] || choice)) || THEMES[0]);
  const loaded = new Set();
  function loadFont(t) {
    if (!t.font || loaded.has(t.id)) return;
    loaded.add(t.id);
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=' + t.font + '&display=swap';
    document.head.append(l);
  }
  function apply(choice) {
    const t = resolve(choice);
    const root = document.documentElement;
    if (t.id === 'standard') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t.id);
    loadFont(t);
    return t;
  }
  apply(read());

  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function preview(t) {
    const p = t.p, box = h('span', 'tprev');
    box.style.background = p.bg; box.style.fontFamily = p.font; box.style.color = p.ink;
    if (p.topRule) box.style.borderTop = '4px solid ' + p.topRule;
    if (p.bar) { const bar = h('span', 'pbar'); bar.style.background = p.bar; box.append(bar); }
    const name = h('span', 'pn', p.mono ? t.name.toUpperCase() + ' <GO>' : t.name);
    name.style.color = p.nameColor || p.ink; if (p.weight) name.style.fontWeight = p.weight;
    if (p.mono) { name.style.fontSize = '13px'; name.style.position = 'relative'; name.style.color = '#fff'; }
    if (p.rule) { name.style.borderBottom = '2px solid ' + p.ink; name.style.paddingBottom = '3px'; }
    const l1 = h('span', 'pl'), l2 = h('span', 'pl');
    [l1, l2].forEach((l) => { l.style.background = p.ink; });
    if (p.mono) l1.style.marginTop = '14px';
    const bars = h('span', 'pb');
    [10, 16, 12, 24, 30].forEach((ht, i) => { const b = h('i'); b.style.height = ht + 'px'; b.style.background = i > 2 ? p.acc : p.ink; b.style.opacity = i > 2 ? '1' : '.3'; if (p.mono || p.rule || p.topRule) b.style.borderRadius = '0'; bars.append(b); });
    const dot = h('span', 'pd'); dot.style.background = p.dot; if (p.mono) dot.style.borderRadius = '0';
    box.append(name, l1, l2, bars, dot);
    return box;
  }
  function build() {
    const menu = document.getElementById('tmenu'); if (!menu) return;
    const choice = read();
    const isDaily = choice === 'daily';
    const cur = resolve(choice);
    const grid = h('div', 'tgrid');
    grid.setAttribute('role', 'radiogroup'); grid.setAttribute('aria-label', 'Theme');
    THEMES.forEach((t) => {
      const b = h('button', 'tcard');
      b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(t.id === cur.id));
      b.setAttribute('aria-label', t.name + ', ' + t.note);
      b.append(preview(t), h('span', 'tnote', t.note));
      b.addEventListener('click', () => { write(t.id); apply(t.id); build(); });
      grid.append(b);
    });
    const sw = h('button', 'tswitch'); sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(isDaily));
    sw.setAttribute('aria-label', 'Different theme every day');
    const txt = h('span'); txt.append('Different theme every day', h('small', '', isDaily ? `Today: ${cur.name}. Tomorrow: ${THEMES[(dayIndex() + 1) % THEMES.length].name}.` : 'Rotates through all ' + THEMES.length + ' by date'));
    const row = h('label', 'tdaily'); row.append(txt, sw);
    sw.addEventListener('click', (e) => { e.preventDefault(); const v = isDaily ? cur.id : 'daily'; write(v); apply(v); build(); });
    menu.replaceChildren(h('p', 'tmenu-h', 'Appearance'), grid, row);
  }
  document.addEventListener('DOMContentLoaded', () => {
    const det = document.getElementById('themes'); if (!det) return;
    build();
    det.addEventListener('toggle', () => { if (det.open) THEMES.forEach(loadFont); });
    document.addEventListener('click', (e) => { if (det.open && !det.contains(e.target)) det.open = false; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && det.open) { det.open = false; det.querySelector('summary').focus(); } });
  });
})();
