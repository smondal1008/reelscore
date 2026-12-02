// Microsoft Clarity (session replay and heatmaps), on moodnflix.com only (privacy policy: "Browsing without signing in").
// Not on preview or *.vercel.app addresses, and never on admin pages (/admin…): it is not started there, and it is stopped
// if the app moves into admin without a reload.
(function () {
  var ID = 'zmoed8qpjl'; // Clarity project for moodnflix.com
  if (!/^(www\.)?moodnflix\.com$/.test(location.hostname) || !/^[a-z0-9]{8,12}$/.test(ID)) return;
  var inAdmin = function () { return /^\/admin(\/|$)/.test(location.pathname); };
  if (inAdmin()) return;
  (function (c, l, a, r, i, t, y) {
    c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
    t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i;
    y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
  })(window, document, 'clarity', 'script', ID);
  ['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k];
    history[k] = function () { var r = orig.apply(this, arguments); if (inAdmin() && window.clarity) { try { window.clarity('stop'); } catch (e) {} } return r; };
  });
})();
