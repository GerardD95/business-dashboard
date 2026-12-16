// Cookie-free, account-free visit counter. Sends 3 anonymous increments to a public counter (no IP/UA/path stored by us):
//   <slug>-pv (page view), <slug>-visits (once per browser tab session), <slug>-ref-<bucket> (coarse referrer bucket, once per session).
// Skipped for localhost, headless browsers, Do-Not-Track and the owner's own browsers (open any page once with ?me=1 to opt out, ?me=0 to undo).
(function () {
  var s = document.currentScript, slug = s && s.getAttribute('data-key');
  var NS = 'gd95-4f6e452b';
  var h = location.hostname;
  if (!slug || h === 'localhost' || h === '127.0.0.1' || navigator.webdriver || navigator.doNotTrack === '1') return;
  try {
    var me = new URLSearchParams(location.search).get('me');
    if (me === '1') localStorage.setItem('gd95me', '1');
    if (me === '0') localStorage.removeItem('gd95me');
    if (localStorage.getItem('gd95me') === '1') return;
  } catch (e) {}
  function hit(k) { try { fetch('https://abacus.jasoncameron.dev/hit/' + NS + '/' + k, { mode: 'no-cors', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(function () {}); } catch (e) {} }
  hit(slug + '-pv');
  try {
    if (sessionStorage.getItem('gd95v')) return;
    sessionStorage.setItem('gd95v', '1');
  } catch (e) { return; }
  hit(slug + '-visits');
  var rh = ''; try { rh = new URL(document.referrer).hostname; } catch (e) {}
  var b = !rh || rh === h ? 'direct' : /(^|\.)(google|bing|duckduckgo|ecosia|yandex|brave|qwant|startpage|baidu|yahoo)\./.test(rh) ? 'search' : /(^|\.)github\.(com|io)$/.test(rh) ? 'github' : /(^|\.)(news\.ycombinator|reddit|lobste|dev\.to|hashnode|medium|linkedin|x|twitter|t|bsky|mastodon)\./.test(rh + '.') ? 'social' : 'other';
  hit(slug + '-ref-' + b);
})();
