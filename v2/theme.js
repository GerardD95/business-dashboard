// Theme switcher. Loaded in <head> so the saved theme applies before first paint.
(() => {
  'use strict';
  const THEMES = [
    { id: 'standard', name: 'Standard', note: 'Follows your light/dark setting', sw: ['#f6f6f4', '#18181a', '#2563eb'] },
    { id: 'boardroom', name: 'Boardroom', note: 'Navy and white, IBM Plex', sw: ['#0c1a2e', '#ffffff', '#1a4fa0'], font: 'IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500' },
    { id: 'broadsheet', name: 'Broadsheet', note: 'Newspaper serif on cream', sw: ['#f3ede2', '#1b1813', '#b4441e'], font: 'Newsreader:ital,wght@0,400;0,600;1,500&family=IBM+Plex+Mono:wght@400;500' },
    { id: 'terminal', name: 'Terminal', note: 'Green phosphor hacker screen', sw: ['#050805', '#39ff7a', '#3fe6ff'], font: 'JetBrains+Mono:wght@400;600;700' },
    { id: 'amber', name: 'Amber CRT', note: '1980s amber monitor', sw: ['#0c0802', '#ffb000', '#fff1c9'], font: 'IBM+Plex+Mono:wght@400;500;600' },
    { id: 'midnight', name: 'Midnight', note: 'Deep blue, rounded, Space Grotesk', sw: ['#080c1a', '#e8ecf8', '#8b9dff'], font: 'Space+Grotesk:wght@400;500;600;700&family=Space+Mono' }
  ];
  const KEY = 'v2:theme';
  const read = () => { try { return localStorage.getItem(KEY) || 'standard'; } catch (_) { return 'standard'; } };
  const write = (v) => { try { localStorage.setItem(KEY, v); } catch (_) {} };
  const daily = () => { const d = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5); return THEMES[d % THEMES.length]; };
  const resolve = (choice) => (choice === 'daily' ? daily() : THEMES.find((t) => t.id === choice) || THEMES[0]);
  const loaded = new Set();
  function apply(choice) {
    const t = resolve(choice);
    const root = document.documentElement;
    if (t.id === 'standard') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t.id);
    if (t.font && !loaded.has(t.id)) {
      loaded.add(t.id);
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=' + t.font + '&display=swap';
      document.head.append(l);
    }
    return t;
  }
  apply(read());

  function swatch(t, node) {
    node.replaceChildren(...t.sw.map((c) => { const i = document.createElement('i'); i.style.background = c; return i; }));
    return node;
  }
  function build() {
    const menu = document.getElementById('tmenu'); if (!menu) return;
    const choice = read(); const cur = resolve(choice);
    swatch(cur, document.getElementById('tsw'));
    document.getElementById('tname').textContent = choice === 'daily' ? 'Daily: ' + cur.name : cur.name;
    const item = (id, name, note, sw) => {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(choice === id));
      const s = document.createElement('span'); s.className = 'sw'; swatch({ sw }, s);
      const txt = document.createElement('span'); txt.append(name); const sm = document.createElement('small'); sm.textContent = note; txt.append(sm);
      const chk = document.createElement('span'); chk.className = 'chk'; chk.textContent = '✓';
      b.append(s, txt, chk);
      b.addEventListener('click', () => { write(id); apply(id); build(); document.getElementById('themes').open = false; });
      return b;
    };
    const d = daily();
    menu.replaceChildren(...THEMES.map((t) => item(t.id, t.name, t.note, t.sw)), document.createElement('hr'),
      item('daily', 'Different every day', "Today: " + d.name, d.sw));
  }
  document.addEventListener('DOMContentLoaded', () => {
    build();
    const det = document.getElementById('themes');
    document.addEventListener('click', (e) => { if (det.open && !det.contains(e.target)) det.open = false; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && det.open) { det.open = false; det.querySelector('summary').focus(); } });
  });
})();
