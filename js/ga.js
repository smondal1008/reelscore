// Google Analytics 4 (gtag.js), on every page of moodnflix.com (privacy policy: "Browsing without signing in").
// Not on preview or *.vercel.app addresses, and admin pages (/admin…) send nothing.
// Page views in the app (it changes pages without reloading) are counted by GA's own "page changes based on
// browser history events", which is on by default in the web data stream's enhanced measurement.
(function () {
  var ID = 'G-7XW2DHT6MC'; // GA4: account MoodnFlix (417660681), property 566282212, web stream "MoodnFlix website"
  if (!/^(www\.)?moodnflix\.com$/.test(location.hostname) || !/^G-[A-Z0-9]{6,}$/.test(ID)) return;
  var off = 'ga-disable-' + ID;
  function adminCheck() { window[off] = /^\/admin(\/|$)/.test(location.pathname); }
  adminCheck();
  ['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k];
    history[k] = function () { var r = orig.apply(this, arguments); adminCheck(); return r; };
  });
  window.addEventListener('popstate', adminCheck);
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', ID);
  // Custom events: window.mfTrack(name, params). Parameters are short labels and ids, never personal details.
  window.mfTrack = function (name, params) { try { if (!window[off]) window.gtag('event', name, params || {}); } catch (e) {} };
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
  document.head.appendChild(s);
})();
