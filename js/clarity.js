// Microsoft Clarity (session replay and heatmaps), on moodnflix.com only (privacy policy: "Browsing without signing in").
// Not on preview or *.vercel.app addresses, and never on admin pages (/admin…): it is not started there, and it is stopped
// if the app moves into admin without a reload.
(function () {
  var ID = 'zmoed8qpjl'; // Clarity project for moodnflix.com
  if (!/^(www\.)?moodnflix\.com$/.test(location.hostname) || !/^[a-z0-9]{8,12}$/.test(ID)) return;
  var inAdmin = function () { return /^\/admin(\/|$)/.test(location.pathname); };
  if (inAdmin()) return;
  // Starts once the page has finished loading and settled (3 s after the load event), or at the first scroll, tap or key press,
  // whichever comes first, so the recorder doesn't compete with the first screen. Calls made before then are queued by the stub.
  var started = false, evs = ['scroll', 'pointerdown', 'keydown', 'touchstart'];
  window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
  function start() {
    if (started) return; started = true;
    evs.forEach(function (ev) { window.removeEventListener(ev, start, true); });
    if (inAdmin()) return;
    var t = document.createElement('script'); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + ID;
    var y = document.getElementsByTagName('script')[0]; y.parentNode.insertBefore(t, y);
  }
  evs.forEach(function (ev) { window.addEventListener(ev, start, { capture: true, passive: true }); });
  function later() { setTimeout(start, 3000); }
  if (document.readyState === 'complete') later(); else window.addEventListener('load', later);
  ['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k];
    history[k] = function () { var r = orig.apply(this, arguments); if (inAdmin() && window.clarity) { try { window.clarity('stop'); } catch (e) {} } return r; };
  });
})();
