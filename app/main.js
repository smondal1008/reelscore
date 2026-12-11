(function () {
  // ---------- constants ----------
  var SECTIONS = ['In theatres', 'Coming soon', 'On OTT', 'Older releases', 'TV shows'];
  var MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var PAL = [['#241C3A','#E8A33A'],['#14213D','#5BA3C7'],['#3A1414','#D94A3A'],['#14283A','#F2A7A0'],['#2E1612','#E8703A'],['#16231A','#8DBF6A'],['#2A1A33','#C77FD6'],['#2E2814','#E8C547'],['#24242A','#B9B4C2'],['#183A37','#9FD8CB'],['#33141E','#F2A7A0'],['#1E2A1A','#C7843F']];
  var VERD = {
    // One set of verdict words for every title (design board "Item 9"). Stored keys stay a / b / c, so saved verdicts and
    // scores carry over; films in theatres get a Theatre-or-OTT suggestion worked out from the mix (theatreCall).
    theatre: [['a','Must watch','Loved it'],['b','Liked it','Worth a watch'],['c','Meh','Not worth it']],
    ott: [['a','Must watch','Loved it'],['b','Liked it','Worth a watch'],['c','Meh','Not worth it']]
  };
  var VCOL = { a: 'var(--accent)', b: 'var(--text)', c: '#8E8899' };

  // Counts of films, songs, trailers and people are for signed-in admins only; everyone else sees the lists without the numbers.
  // Admins can switch to the visitor view (account menu); it is kept per browser. seeN() is true only in the admin view.
  function userView() { try { return localStorage.getItem('rs_userview') === '1'; } catch (e) { return false; } }
  function seeN() { return !!S.canEdit && !userView(); }

  // ---------- state ----------
  var S = {
    db: null, assets: null, user: null, uid: null, canEdit: false, canWrite: true,
    featured: Array.isArray(window.RS_FEATURED) ? window.RS_FEATURED.slice() : [], popOrder: [], people: {}, movies: [], byId: {}, verdicts: {}, reviews: {}, mine: { watchlist: [], following: [], faces: [], reminders: [], wtw: [], seen: [] }, mineLoaded: false,
    route: 'home', param: null, slide: 0, rtab: 'all', reviewDraft: {}, spoilerShown: {}, peopleQuery: '', peopleHits: [],
    browse: { status: 'All', lang: '', genre: '', year: '', ott: '', sort: 'new', page: 1 }, cat: { movies: { status: 'All', lang: '', genre: '', year: '', ott: '', sort: 'new', page: 1 }, tv: { status: 'All', lang: '', genre: '', year: '', ott: '', sort: 'new', page: 1 } }, ppl: { q: '', role: 'Female actors', langs: [], moreLangs: false, sort: 'popular', page: 1 }, gen: { genre: '', lang: '', page: 1 }, yr: { year: '', lang: '', page: 1 }, loaded: false, pending: false, adminStarted: false, planPick: {}
  };
  try { localStorage.removeItem('rs_lang'); } catch (e) {} // the old header language picker's saved choice
  try { S.city = localStorage.getItem('rs_city') || ''; } catch (e) { S.city = ''; }
  // A cookie keeps the city too, for browsers that clear or block local storage; a signed-in visitor's city also lives in
  // their profile, so it follows them to other devices.
  if (!S.city) { try { var cm = document.cookie.match(/(?:^|;\s*)rs_city=([^;]+)/); if (cm) S.city = decodeURIComponent(cm[1]); } catch (e) {} }
  // Cities for ticket booking links. Popular ones are always listed; any other city can be added per title.
  var POP_CITIES = ['Mumbai', 'Delhi-NCR', 'Bengaluru', 'Hyderabad', 'Chandigarh', 'Ahmedabad', 'Pune', 'Chennai', 'Kolkata', 'Kochi'];
  // Booking links by city. Older titles have a single bookingUrl, which was added for Bengaluru.
  function bookUrls(d) {
    var o = {}, src = d.bookingUrls || {};
    Object.keys(src).forEach(function (c) { var u = String(src[c] || '').trim(); if (u) o[c] = u; });
    if (d.bookingUrl && !o.Bengaluru && !('Bengaluru' in src)) o.Bengaluru = String(d.bookingUrl).trim();
    return o;
  }
  // Booking partners: the first is bookingPlatform + bookingUrls; a second one, if added in Admin, is moreBooking[0] { platform, urls }.
  function bookPartners(d) {
    var out = [{ platform: String(d.bookingPlatform || '').trim(), urls: bookUrls(d) }];
    (Array.isArray(d.moreBooking) ? d.moreBooking : []).forEach(function (p) {
      if (!p) return; var u = {}, src = p.urls || {};
      Object.keys(src).forEach(function (c) { var v = String(src[c] || '').trim(); if (v) u[c] = v; });
      out.push({ platform: String(p.platform || '').trim(), urls: u });
    });
    return out.filter(function (p) { return Object.keys(p.urls).some(function (c) { return !!safeUrl(p.urls[c]); }); });
  }
  // Every city with a link from any partner (the first partner's link wins for a city both cover).
  function allBookUrls(d) { var o = {}; bookPartners(d).forEach(function (p) { Object.keys(p.urls).forEach(function (c) { if (!o[c] && safeUrl(p.urls[c])) o[c] = p.urls[c]; }); }); return o; }
  // A link with no booking site named in Admin takes its name (and so its logo) from the address.
  function bookSiteOf(url) { var h = ''; try { h = new URL(url).hostname.toLowerCase(); } catch (e) {} return /bookmyshow/.test(h) ? 'BookMyShow' : /district\.in$/.test(h) ? 'District' : /pvr/.test(h) ? 'PVR INOX' : /ticketnew/.test(h) ? 'TicketNew' : ''; }
  function partnersFor(d, city) { return city ? bookPartners(d).filter(function (p) { return !!safeUrl(p.urls[city]); }).map(function (p) { var u = safeUrl(p.urls[city]); return { platform: p.platform || bookSiteOf(u), url: u }; }) : []; }
  function partnerNames(d) { return bookPartners(d).map(function (p) { return p.platform; }).filter(Boolean); }
  function hasBooking(d) { return bookPartners(d).length > 0; }
  function bookUrlFor(d) { var p = partnersFor(d, S.city)[0]; return p ? p.url : ''; }
  function citiesFor(d) { var u = allBookUrls(d); return POP_CITIES.filter(function (c) { return safeUrl(u[c]); }).concat(Object.keys(u).filter(function (c) { return POP_CITIES.indexOf(c) === -1 && safeUrl(u[c]); }).sort()); }
  function setCity(v) {
    S.city = v || '';
    try { if (S.city) localStorage.setItem('rs_city', S.city); else localStorage.removeItem('rs_city'); } catch (e) {}
    try { document.cookie = 'rs_city=' + (S.city ? encodeURIComponent(S.city) : '') + ';path=/;max-age=' + (S.city ? 31536000 : 0) + ';SameSite=Lax'; } catch (e) {}
    if (S.uid && S.db) { try { S.db.doc('data/users/' + S.uid + '/profile').edit([{ field: 'city', value: S.city }]).catch(function () {}); } catch (e) {} }
    S.lastDrawn = null; render(true);
  }
  function fillNavCity() {
    var sel = $('navCity'); if (!sel) return;
    var other = {}; S.movies.forEach(function (m) { Object.keys(allBookUrls(m.data)).forEach(function (c) { if (POP_CITIES.indexOf(c) === -1) other[c] = 1; }); });
    if (S.city && POP_CITIES.indexOf(S.city) === -1) other[S.city] = 1;
    var list = POP_CITIES.concat(Object.keys(other).sort()), want = list.join('|');
    if (sel.getAttribute('data-k') !== want) {
      sel.innerHTML = '';
      sel.appendChild(h('option', { value: '', text: 'City' }));
      list.forEach(function (c) { sel.appendChild(h('option', { value: c, text: c })); });
      sel.setAttribute('data-k', want);
    }
    sel.value = S.city; sel.classList.toggle('on', !!S.city);
  }
  // Book tickets: opens the link for the visitor's city. With no city chosen yet, asks for one first.
  // With two partners in the visitor's city, it opens a small chooser instead.
  function bookBtn(m, cls) {
    var d = m.data; if (!hasBooking(d)) return null;
    var nm = partnerNames(d), say = 'Book tickets' + (nm.length ? ' on ' + nm.join(' or ') : '');
    if (S.city) {
      var ps = partnersFor(d, S.city); if (!ps.length) return null;
      if (ps.length === 1) return h('a', { class: cls, href: ps[0].url, target: '_blank', rel: 'noopener', text: 'Book tickets', 'aria-label': 'Book tickets' + (ps[0].platform ? ' on ' + ps[0].platform : '') + ' in ' + S.city });
      return h('button', { type: 'button', class: cls, text: 'Book tickets', 'aria-haspopup': 'dialog', 'aria-label': say + ' in ' + S.city, on: { click: function (e) { e.preventDefault(); partnerChooser(m, S.city); } } });
    }
    return h('button', { type: 'button', class: cls, text: 'Book tickets', 'aria-label': say, on: { click: function (e) { e.preventDefault(); cityPicker(m); } } });
  }
  function modal(label, kids, onClose) {
    var prev = document.activeElement;
    var close = function () { ov.remove(); document.removeEventListener('keydown', esc); if (onClose) onClose(); else if (prev && prev.focus) prev.focus(); };
    var esc = function (e) { if (e.key === 'Escape') close(); };
    var box = h('div', { class: 'citybox', role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, kids(close));
    var ov = h('div', { class: 'cityov', on: { click: function (e) { if (e.target === ov) close(); } } }, [box]);
    document.body.appendChild(ov); document.addEventListener('keydown', esc);
    var first = box.querySelector('.citygrid a, .citygrid button'); if (first) first.focus();
    return close;
  }
  function partnerChooser(m, city) {
    var d = m.data, ps = partnersFor(d, city);
    modal('Choose where to book', function (close) { return [
      h('h2', { text: 'Book tickets' }),
      h('p', { class: 'note', text: d.title + ' in ' + city + '. Pick where to book.' }),
      h('div', { class: 'citygrid partners' }, ps.map(function (p) {
        return h('a', { class: 'btn primary', href: p.url, target: '_blank', rel: 'noopener', text: p.platform ? 'Book on ' + p.platform : 'Book tickets', on: { click: function () { close(); } } });
      })),
      h('button', { type: 'button', class: 'btn small', text: 'Close', on: { click: close } })]; });
  }
  function cityPicker(m) {
    var d = m.data, prev = document.activeElement;
    var close = function () { ov.remove(); document.removeEventListener('keydown', esc); if (prev && prev.focus) prev.focus(); };
    var esc = function (e) { if (e.key === 'Escape') close(); };
    var box = h('div', { class: 'citybox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose your city' }, [
      h('h2', { text: 'Choose your city' }),
      h('p', { class: 'note', text: 'Tickets for ' + d.title + (partnerNames(d).length ? ' on ' + partnerNames(d).join(' or ') : '') + '. We’ll remember your city; change it any time from City at the top.' }),
      h('div', { class: 'citygrid' }, citiesFor(d).map(function (c) {
        var ps = partnersFor(d, c);
        if (ps.length > 1) return h('button', { type: 'button', class: 'btn', text: c, on: { click: function () { ov.remove(); document.removeEventListener('keydown', esc); setCity(c); partnerChooser(m, c); } } });
        return h('a', { class: 'btn', href: ps[0] ? ps[0].url : '#', target: '_blank', rel: 'noopener', text: c, on: { click: function () { close(); setCity(c); } } });
      })),
      h('p', { class: 'note', text: 'Don’t see your city? Booking links for more cities are on the way.' }),
      h('button', { type: 'button', class: 'btn small', text: 'Close', on: { click: close } })]);
    var ov = h('div', { class: 'cityov', on: { click: function (e) { if (e.target === ov) close(); } } }, [box]);
    document.body.appendChild(ov); document.addEventListener('keydown', esc);
    var first = box.querySelector('.citygrid a'); if (first) first.focus();
  }
  // js/languages.js: one reader of a title's languages. langsOf = original + dubbed (filters), origLangs = original only (language pages, counts),
  // langOf = the main (first original) one, langTag = the card caption ("Tamil +1").
  function langsOf(d) { return window.MNF_LANGS.all(d); }
  function origLangs(d) { return window.MNF_LANGS.orig(d); }
  function dubLangs(d) { return window.MNF_LANGS.parse(d).dubbed; }
  // A dubbed language links to its /<language>-dubbed-movies page when 10+ films are dubbed into it (as scripts/build.mjs), else to the filtered Browse view.
  function dubHref(n) {
    if (!S._dubN || S._dubN.n !== S.movies.length) { var c = {}; S.movies.forEach(function (m) { if (!isTv(m)) dubLangs(m.data).forEach(function (l) { c[l] = (c[l] || 0) + 1; }); }); S._dubN = { n: S.movies.length, c: c }; }
    return S._dubN.c[n] >= 10 ? '/' + n.toLowerCase().replace(/[^a-z]+/g, '') + '-dubbed-movies' : browseHref({ status: 'All', lang: n }, 1);
  }
  function langTag(d) { return window.MNF_LANGS.label(d); }
  var $ = function (id) { return document.getElementById(id); };
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'text') el.textContent = v;
      else if (k === 'on') Object.keys(v).forEach(function (ev) { el.addEventListener(ev, v[ev]); });
      else if (k === 'style') el.setAttribute('style', v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c != null && c !== false) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  // Elements created with a 'data-bg' URL get it as their background once they are within ~1.5 screens of view.
  var bgIO = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { showBg(e.target); bgIO.unobserve(e.target); } });
  }, { rootMargin: '800px 400px' }) : null;
  function showBg(el) { var u = el.getAttribute('data-bg'); if (u) { el.style.backgroundImage = 'url("' + u.replace(/"/g, '%22') + '")'; el.removeAttribute('data-bg'); } }
  function watchBg(el) { if (bgIO) bgIO.observe(el); else showBg(el); }
  new MutationObserver(function (ms) {
    ms.forEach(function (mu) { mu.addedNodes.forEach(function (n) {
      if (n.nodeType !== 1) return;
      if (n.hasAttribute('data-bg')) watchBg(n);
      if (n.querySelectorAll) n.querySelectorAll('[data-bg]').forEach(watchBg);
    }); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  // A short message at the bottom. With undo, it carries an Undo button and stays up a little longer.
  function toast(t, undo) {
    var el = $('toast'); el.textContent = t; clearTimeout(toast._t);
    if (undo) el.appendChild(h('button', { type: 'button', class: 'toast-undo', text: 'Undo', on: { click: function () { clearTimeout(toast._t); el.hidden = true; undo(); } } }));
    el.hidden = false; toast._t = setTimeout(function () { el.hidden = true; }, undo ? 6000 : 2600);
  }
  function safeUrl(u) { if (typeof u === 'string' && /^http:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//.test(u)) u = 'https://' + u.slice(7); return (typeof u === 'string' && (/^\/_blob\//.test(u) || /^https:\/\//.test(u))) ? u : ''; }
  function hash(s) { var x = 0; for (var i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return x; }
  // Cloudinary serves the uploaded original unless the URL asks for a size. Ask for a modern format, automatic quality and
  // at most the width the slot needs (2x for sharp screens); never upscale. Other hosts are left alone.
  // fill: the phone banner's 4:5 crop, centred on what matters in the picture (Cloudinary's automatic gravity), so faces
  // aren't cut off the way a centre crop of a wide banner cuts them. Same rule in scripts/build.mjs (hero preload).
  function cld(u, w, fill) {
    var m = typeof u === 'string' && u.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/);
    if (!m || /^[a-z]{1,3}_[^/]*\//.test(m[2])) return u;
    return m[1] + 'f_auto,q_auto,' + (fill ? 'c_fill,g_auto,' + (typeof fill === 'string' ? fill : 'ar_4:5') : 'c_limit') + ',w_' + (w || 800) + '/' + m[2];
  }
  // Widths that fit this screen: posters at card size, banners at screen width (both times pixel density), in steps
  // so neighbouring sizes share Cloudinary's cache.
  var DPR = Math.min(window.devicePixelRatio || 1, 2), VW = Math.max(320, Math.min(window.innerWidth || 1280, 2560));
  var POSTER_W = Math.min(400, Math.ceil((VW < 600 ? 150 : 200) * DPR / 50) * 50);
  var PHONE = VW <= 600; // phones get the compact banner (app.css, max-width: 600px)
  function bannerW(max) { return Math.min(max || 1920, Math.ceil(VW * DPR / 320) * 320); }
  function artUrl(m, kind, w) {
    var url = safeUrl(kind === 'banner' ? (m.data.bannerUrl || '') : (m.data.posterUrl || ''));
    if (kind === 'banner') w = bannerW(w || 1280); else if (!w || w === 400) w = POSTER_W;
    return url ? cld(url, w) : '';
  }
  // Rows can hold hundreds of cards: their pictures load only as they come near the screen (see lazyBg below).
  // A banner's focus point set in Admin (Banner crop): every place that cuts the banner keeps that point in view.
  function bannerPos(m) { var f = heroFocus(m); return f ? ';background-position:' + f.x + '% ' + f.y + '%' : ''; }
  function artLazy(m, kind, w) {
    var url = artUrl(m, kind, w);
    if (!url) return { style: art(m, kind), bg: null };
    return { style: 'background-color:' + PAL[hash(m.id) % PAL.length][0] + (kind === 'banner' ? bannerPos(m) : ''), bg: url };
  }
  function art(m, kind, w) {
    var url = artUrl(m, kind, w);
    if (url) return 'background-image:url("' + url.replace(/"/g, '%22') + '")' + (kind === 'banner' ? bannerPos(m) : '');
    var p = PAL[hash(m.id) % PAL.length];
    var pos = kind === 'banner' ? '72% 30%' : (20 + hash(m.id + 'x') % 50) + '% ' + (25 + hash(m.id + 'y') % 30) + '%';
    var r = kind === 'banner' ? '22%' : '42%';
    return 'background-image:radial-gradient(circle at ' + pos + ', ' + p[1] + ' 0 ' + r + ', transparent calc(' + r + ' + 1px));background-color:' + p[0];
  }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function released(m) { return !!m.data.releaseDate && m.data.releaseDate <= today(); }
  // Not out yet: a future date, or listed as Coming soon. Undated titles in other sections count as released.
  function isUpcoming(m) { var d = m.data.releaseDate; return d ? d > today() : m.data.section === 'Coming soon'; }
  function isOtt(m) { return m.data.section === 'On OTT'; }
  // On a service now, whatever the stored section says. A film whose OTT date has passed often still sits in
  // Older releases or Coming soon because nothing rolls the section over, and its poster would lose the logo.
  function onOttNow(m) {
    var d = m.data; if (!String(d.platform || '').trim() || d.section === 'TV shows' || !released(m)) return false;
    var ott = /^\d{4}-\d{2}-\d{2}$/.test(d.ottReleaseDate || '') ? d.ottReleaseDate : '';
    if (d.nowPlaying === 'ott' || (ott && ott <= today())) return true;
    // A streaming link and no OTT date: the link itself says it is on the service. Not for a film still in cinemas,
    // whose link may be an announcement page, and not when the OTT date is still ahead.
    return !ott && !!safeUrl(d.platformUrl) && d.section !== 'In theatres' && d.nowPlaying !== 'theatres';
  }
  // Not out yet and going straight to streaming (Now playing "Direct to OTT") with its platform set: its cards show the
  // platform's logo too (home Coming soon row, Movies, Browse).
  function directSoon(m) { var d = m.data; return !!String(d.platform || '').trim() && d.nowPlaying === 'direct' && d.section !== 'TV shows' && !released(m); }
  function isTv(m) { return m.data.section === 'TV shows'; }
  // "2000–present", "2016–2019", or "2024"
  function tvYears(d) { var a = (d.releaseDate || '').slice(0, 4), b = String(d.endYear || '').trim(); if (!a) return b; return b ? (b === a ? a : a + '–' + b) : a + '–present'; }
  function fmtDate(iso, withYear) { if (!iso) return 'Date TBA'; if (/^\d{4}$/.test(iso)) return iso; var p = iso.split('-'); return (+p[2]) + ' ' + MONTHS[+p[1] - 1] + (withYear ? ' ' + p[0] : ''); }
  // The day a film started (or starts) streaming: its OTT Release Date; for straight-to-OTT films, the release date.
  // A theatre film marked Now on OTT with no OTT date has none (its release date is the theatre date).
  function streamDate(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d.ottReleaseDate || '') ? d.ottReleaseDate : d.nowPlaying === 'ott' ? '' : d.releaseDate || ''; }
  function isOld(m) { return m.data.section === 'Older releases'; }
  function statusLabel(m) {
    var d = m.data, rel = released(m);
    if (isTv(m)) return 'TV show' + (tvYears(d) ? ' · ' + tvYears(d) : '') + (d.platform ? ' · on ' + d.platform : '');
    if (isOtt(m)) return (rel ? 'Now on ' : 'On ') + (d.platform || 'OTT') + (rel ? '' : ' ' + fmtDate(d.releaseDate));
    if (isOld(m)) return 'Released ' + fmtDate(d.releaseDate, true) + (d.platform ? ' · on ' + d.platform : '');
    return rel ? 'In theatres' : 'Releases ' + fmtDate(d.releaseDate);
  }
  // Films in, or coming to, theatres (both verdict sets now use the same words; see VERD).
  function bigScreen(m) { return m.data.section === 'In theatres' || m.data.section === 'Coming soon'; }
  function vset(m) { return bigScreen(m) ? VERD.theatre : VERD.ott; }
  function inList(id) { return S.mine.watchlist.indexOf(id) !== -1; }
  function following(uid) { return S.mine.following.indexOf(uid) !== -1; }

  // Every title's verdict counts, built once per change of S.verdicts (a record is replaced, never edited in place) instead
  // of walking every user for every title: lists, cards and Tonight call score() thousands of times per draw.
  var scoreIdx = null;
  function scoreIndex() {
    var root = S.verdicts, ks = Object.keys(root), c = scoreIdx, ok = c && c.root === root && c.ks.length === ks.length;
    if (ok) for (var i = 0; i < ks.length; i++) if (c.ks[i] !== ks[i] || c.recs[i] !== root[ks[i]]) { ok = false; break; }
    if (ok) return c;
    var by = {}, recs = ks.map(function (u) { return root[u]; });
    ks.forEach(function (uid, i) {
      var v = (recs[i] && recs[i].v) || {};
      Object.keys(v).forEach(function (mid) { var x = v[mid]; if (x !== 'a' && x !== 'b' && x !== 'c') return; var e = by[mid] || (by[mid] = { a: 0, b: 0, c: 0, r: [] }); e[x]++; e.r.push(uid); });
    });
    return (scoreIdx = { root: root, ks: ks, recs: recs, by: by });
  }
  function score(mid, onlyUids) {
    if (!onlyUids) {
      var e = scoreIndex().by[mid], t = e ? e.a + e.b + e.c : 0;
      return { tot: t, n: { a: e ? e.a : 0, b: e ? e.b : 0, c: e ? e.c : 0 }, pct: t ? Math.round(100 * (e.a + e.b) / t) : null, raters: e ? e.r.slice() : [] };
    }
    var n = { a: 0, b: 0, c: 0 }, raters = [];
    Object.keys(S.verdicts).forEach(function (uid) {
      if (onlyUids && onlyUids.indexOf(uid) === -1) return;
      var v = (S.verdicts[uid].v || {})[mid];
      if (v && n[v] !== undefined) { n[v]++; raters.push(uid); }
    });
    var tot = n.a + n.b + n.c;
    return { tot: tot, n: n, pct: tot ? Math.round(100 * (n.a + n.b) / tot) : null, raters: raters };
  }
  // A score is shown once a title has this many verdicts; until then posters say "New". Three hid every score while
  // the site was new, since no title had reached three. One put a score on 192 titles, but a lone verdict can only
  // read 100% or 0%, and 71% of them said 100%. Two is the lowest number that can show a mixed result. The count is
  // shown beside the score on the title page, so a thin score reads as thin.
  var MIN_SHOW = 2;
  function shownPct(sc) { return sc.tot >= MIN_SHOW ? sc.pct : null; }
  // Films in theatres with a score: MoodnFlix's suggestion from the verdict mix. The biggest share decides (ties go to the
  // better one): mostly Must watch → Watch in theatres, mostly Liked it → Wait for OTT, mostly Meh → Skip it.
  function theatreCall(m) {
    if (m.data.section !== 'In theatres' || !released(m)) return null;
    var sc = score(m.id); if (shownPct(sc) === null) return null;
    var n = sc.n, k = n.a >= n.b && n.a >= n.c ? 'a' : n.b >= n.c ? 'b' : 'c';
    if (n[k] * 2 <= sc.tot) return null; // no clear call when no kind of verdict is more than half (design board 27)
    return { k: k, text: { a: 'Watch in theatres', b: 'Wait for OTT', c: 'Skip it' }[k], icon: { a: 'screen', b: 'tv', c: 'thumbdown' }[k] };
  }
  // Poster badge: the MoodnFlix % once a title has MIN_SHOW verdicts; before release, the release date; after release,
  // how long ago for the first AGO_DAYS days ("Today", "Yesterday", "3 days ago"), then "New" to NEW_DAYS; after that,
  // with no score yet, no badge. Null means no badge.
  var NEW_DAYS = 14, AGO_DAYS = 7;
  // On streaming rows and pages (ott), a theatre film that came to OTT later counts its days from the streaming date.
  function badgeText(m, sc, noNew, ott) {
    var pct = shownPct(sc || score(m.id));
    if (pct !== null) return pct + '%';
    if (!released(m)) return m.data.releaseDate ? fmtDate(m.data.releaseDate) : null;
    if (noNew) return null;
    var from = m.data.releaseDate, st = ott && !isTv(m) ? streamDate(m.data) : '';
    if (st && st > from && st <= today()) from = st;
    var n = daysSince(from);
    if (n < 0 || n >= NEW_DAYS) return null;
    if (n >= AGO_DAYS) return 'New';
    return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : n + ' days ago';
  }
  // Streaming pages: Browse or Movies showing On OTT, or Browse filtered to streaming services.
  function streamingPage() {
    return (S.route === 'browse' && S.browse && (S.browse.status === 'On OTT' || !!S.browse.ott)) || (S.route === 'movies' && S.cat && S.cat.movies && S.cat.movies.status === 'On OTT');
  }
  function myVerdict(mid) {
    if (S.uid && S.verdicts[S.uid]) return (S.verdicts[S.uid].v || {})[mid];
    return pendingV()[mid] || null;
  }
  // Rating signed out: the verdict is kept on this device and written once the visitor signs in. Signing in reloads
  // the page, so it has to outlive that, and the rules only let someone write their own verdicts document.
  var PENDV = 'mf_pending_verdicts', pendVCache = null;
  // Kept in memory as well: myVerdict runs once per card, and a page can hold hundreds.
  function pendingV() {
    if (pendVCache) return pendVCache;
    try { pendVCache = JSON.parse(localStorage.getItem(PENDV) || '{}') || {}; } catch (e) { pendVCache = {}; }
    return pendVCache;
  }
  function setPendingV(mid, val) {
    var p = pendingV();
    if (val) p[mid] = val; else delete p[mid];
    try {
      if (Object.keys(p).length) localStorage.setItem(PENDV, JSON.stringify(p)); else localStorage.removeItem(PENDV);
    } catch (e) {}
  }
  function clearPendingV() { pendVCache = {}; try { localStorage.removeItem(PENDV); } catch (e) {} }
  // Once signed in and the verdicts are loaded, the ones kept on the device go up and the device copy is cleared.
  function flushPendingV() {
    var p = pendingV(), ids = Object.keys(p);
    if (!ids.length || !S.uid || !S.db || !S.verdictsIn || writing.v) return;
    var cur = clone(S.verdicts[S.uid] || { v: {} }); cur.v = cur.v || {};
    ids.forEach(function (mid) { if (!cur.v[mid]) cur.v[mid] = p[mid]; });
    cur.at = new Date().toISOString();
    S.verdicts[S.uid] = cur; writing.v = true;
    S.db.doc('verdicts/' + S.uid).set(cur).then(function () {
      clearPendingV();
      writing.v = false;
      toast(ids.length === 1 ? 'Your rating is in.' : 'Your ' + ids.length + ' ratings are in.');
      render();
    }, function () { writing.v = false; });
  }

  // A review typed while signed out is kept on this device before the sign-in prompt goes up, because signing in
  // reloads the page and the typed text would otherwise be gone. Put back once, into the box it came from. Dropped
  // after a week, so a draft someone abandoned doesn't reappear months later.
  var RVD = 'mf_review_draft', RVD_DAYS = 7, rvdCache = null, rvdShown = {};
  function rvDrafts() {
    if (rvdCache) return rvdCache;
    try { rvdCache = JSON.parse(localStorage.getItem(RVD) || '{}') || {}; } catch (e) { rvdCache = {}; }
    return rvdCache;
  }
  function putRvDraft(mid, d) {
    var p = rvDrafts();
    p[mid] = { text: String(d.text || '').slice(0, 2000), spoiler: !!d.spoiler, where: d.where || '', via: d.via || '', at: Date.now() };
    try { localStorage.setItem(RVD, JSON.stringify(p)); } catch (e) {}
  }
  function rvDraft(mid) {
    var d = rvDrafts()[mid];
    if (!d || !d.text) return null;
    if (!d.at || Date.now() - d.at > RVD_DAYS * 864e5) { clearRvDraft(mid); return null; }
    return d;
  }
  function clearRvDraft(mid) {
    var p = rvDrafts();
    if (!(mid in p)) return;
    delete p[mid];
    try { if (Object.keys(p).length) localStorage.setItem(RVD, JSON.stringify(p)); else localStorage.removeItem(RVD); } catch (e) {}
  }

  // ---------- writes ----------
  var writing = {};
  function guard(p, ok) {
    return p.then(function () { if (ok) toast(ok); }).catch(function (e) {
      if (e && e.code === 'invalid_argument') toast('You don’t have permission to do that.');
      else if (e && e.code === 'quota_exceeded') toast('Storage is full.');
      else toast('Couldn’t save. Try again.');
    });
  }
  function trk(n, o) { try { if (window.mfTrack) window.mfTrack(n, o || {}); } catch (e) {} }
  // The sign-in is asked for after some use, not before it. An anonymous visitor can rate, plan, save and follow, and
  // everything is written under their anonymous account, so it counts; signing in later links that account and keeps
  // it all. Asked at the 6th action, again at the 15th, then every 30th, and never while they are signed in properly.
  // Six, not three: three can land inside the first minute, before there is anything worth losing. The gaps widen
  // after that (6, 15, 30, 60…) so a second ask doesn't follow a declined first one straight away.
  var ACTN = 'mf_actions';
  function tallyAction() {
    if (!S.anon) return;
    var n = 0;
    try { n = (+localStorage.getItem(ACTN) || 0) + 1; localStorage.setItem(ACTN, String(n)); } catch (e) { return; }
    if (n !== 6 && n !== 15 && !(n > 15 && n % 30 === 0)) return;
    setTimeout(function () {
      if (!S.anon || !window.reelSignIn) return;
      window.reelSignIn(n < 15 ? 'Sign in to keep your ratings and lists' : 'Sign in so you don’t lose your ratings and lists');
    }, 900);
  }
  // For the few things that need a name on them: an anonymous account is not enough.
  // `before` runs only when the sign-in is about to be asked for, so a caller can put anything it would lose in the
  // reload somewhere safe first.
  function namedUser(before, why) {
    if (S.uid && !S.anon) return true;
    if (before) { try { before(); } catch (e) {} }
    why = why || 'Sign in to post a review';
    if (window.reelSignIn) window.reelSignIn(why); else toast(why + '.');
    return false;
  }
  function needUser() { if (S.uid) { tallyAction(); return true; } if (!S.db || !S.uid) { if (window.reelSignIn) window.reelSignIn('Sign in to do that'); else toast('Sign in to do that.');return false; } return true; }
  function setVerdict(mid, val) {
    // Signed out: take the verdict now and ask for the sign-in after, rather than turning the first tap into a wall.
    if (!S.db || !S.uid) {
      var had = pendingV()[mid];
      setPendingV(mid, had === val ? '' : val);
      trk('verdict_set', { title_id: mid, verdict: had === val ? 'cleared' : val, source: 'signed_out' });
      render();
      if (had === val) return;
      toast('Kept on this device. Sign in to add it to the score.');
      if (window.reelSignIn) window.reelSignIn('Sign in to keep your rating');
      return;
    }
    if (writing.v || !verdictsReady()) return;
    tallyAction();
    var cur = clone(S.verdicts[S.uid] || { v: {} }); cur.v = cur.v || {};
    if (cur.v[mid] === val) delete cur.v[mid]; else cur.v[mid] = val;
    trk('verdict_set', { title_id: mid, verdict: cur.v[mid] || 'cleared', source: S.ts ? 'taste_setup' : S.route });
    cur.at = new Date().toISOString();
    S.verdicts[S.uid] = cur;
    // When each title was rated (for My List > Your verdicts, newest first). Kept in your private list document, one
    // key per title (merged in, never rewriting the rest); the public verdicts document stays as it is.
    if (cur.v[mid]) offListAfterRating(mid, cur.v[mid]);
    if (cur.v[mid]) { S.ratedAt = S.ratedAt || {}; S.ratedAt[mid] = cur.at; var ra = {}; ra[mid] = cur.at; S.db.doc('data/users/' + S.uid + '/profile').edit([{ field: 'ratedAt', value: ra }]).catch(function () {}); }
    if (S.route === 'tonight') { /* the Tonight page redraws itself */ }
    else if (S.route === 'home' && S.lastDrawn === 'home:') patchVerdicts(); else if (!patchTitleBits()) render();
    writing.v = true;
    guard(S.db.doc('verdicts/' + S.uid).set(cur)).then(function () { writing.v = false; });
  }
  // A season's verdict (series): kept in the same verdicts document as "<title id>#s<season>", so each season gets its own
  // score. Rating a season also rates the show when you haven't yet; counts of your verdicts skip these keys.
  function setSeasonVerdict(mid, n, val) {
    if (!needUser('verdict', mid)) return;
    if (writing.v || !verdictsReady()) return;
    var key = mid + '#s' + n, cur = clone(S.verdicts[S.uid] || { v: {} }); cur.v = cur.v || {};
    if (cur.v[key] === val) delete cur.v[key]; else cur.v[key] = val;
    var showToo = cur.v[key] && !cur.v[mid];
    if (showToo) cur.v[mid] = val;
    trk('verdict_set', { title_id: mid, season: n, verdict: cur.v[key] || 'cleared', source: S.route });
    cur.at = new Date().toISOString();
    S.verdicts[S.uid] = cur;
    if (showToo) { S.ratedAt = S.ratedAt || {}; S.ratedAt[mid] = cur.at; var ra = {}; ra[mid] = cur.at; S.db.doc('data/users/' + S.uid + '/profile').edit([{ field: 'ratedAt', value: ra }]).catch(function () {}); }
    render();
    writing.v = true;
    guard(S.db.doc('verdicts/' + S.uid).set(cur)).then(function () { writing.v = false; });
  }
  // A film you rate comes off My Watchlist (it's in Your verdicts now); series stay, as new seasons keep coming.
  // On My List the card shows the verdict for a moment first. Undo on the toast puts it back on the watchlist.
  function offListAfterRating(mid, v) {
    var m = S.byId[mid]; if (!m || isTv(m) || !S.mineLoaded || !inList(mid)) return;
    var t = m.data.title, w = qvTip(m, v);
    var off = function () {
      if (!inList(mid)) return;
      S.mine.watchlist = S.mine.watchlist.filter(function (x) { return x !== mid; }); saveMine(null);
      if (S.route === 'home' && S.lastDrawn === 'home:') { patchListButtons(); myListSwap(mid); } else render();
    };
    if (S.route === 'list') setTimeout(off, 1500); else off();
    toast('Rated ' + w + ' · taken off your watchlist', function () {
      if (!inList(mid)) { S.mine.watchlist.push(mid); saveMine(null); }
      if (S.route === 'home' && S.lastDrawn === 'home:') patchListButtons(); else render();
    });
  }
  // Once per account: films already rated before this change come off the watchlist too (series stay). Done from the
  // live page with the normal list save, then marked done in the profile (ratedOffDone) so it never runs again.
  function ratedCleanup() {
    if (!S.uid || !S.db || !S.loaded || !S.mineLoaded || !S.verdictsIn || S.ratedOffDone) return;
    S.ratedOffDone = true;
    var vv = (S.verdicts[S.uid] || {}).v || {};
    var off = S.mine.watchlist.filter(function (id) { return vv[id] && S.byId[id] && !isTv(S.byId[id]); });
    if (off.length) { S.mine.watchlist = S.mine.watchlist.filter(function (id) { return off.indexOf(id) === -1; }); saveMine(null); }
    S.db.doc('data/users/' + S.uid + '/profile').edit([{ field: 'ratedOffDone', value: true }]).catch(function () {});
  }
  // Home page: show a new verdict (and changed scores) on the cards already drawn, without rebuilding the page,
  // so images don't reload and rows keep their place.
  function patchVerdicts() {
    var v = $('view-home'); if (!v) return;
    v.querySelectorAll('.pc[data-id]').forEach(function (pc) {
      var id = pc.getAttribute('data-id'), my = myVerdict(id), b = pc.querySelector('.badge');
      pc.querySelectorAll('.qb[data-v]').forEach(function (q) { q.setAttribute('aria-pressed', String(my === q.getAttribute('data-v'))); });
      var cb = pc.querySelector('.pw > .addl'), m0 = S.byId[id]; if (cb && m0 && cb.hidden !== (!!my && !inList(id))) cb.parentNode.replaceChild(cornerBtn(m0), cb);
      if (b && b.lastChild && b.lastChild.nodeType === 3) {
        var m = S.byId[id], sc = score(id);
        var rs = pc.closest('section[aria-label]'), rl = rs ? rs.getAttribute('aria-label') : '';
        var bt = m ? badgeText(m, sc, false, rl === 'Released recently on OTT' || rl === 'Streaming this year' || /^New on /.test(rl)) : null; if (bt) b.lastChild.nodeValue = bt;
      }
    });
    var sub = v.querySelector('section[aria-label="Seen these? Give your verdict"] .sect-h .sub .rnote');
    if (sub) sub.textContent = rateNote();
  }
  function saveReview(mid, text, spoiler, where, via, season) {
    // A written review carries a name, so this one still needs a real account, unlike rating and the lists. Keep what
    // they typed before the prompt goes up: signing in reloads the page.
    if (!namedUser(text ? function () {
      putRvDraft(mid, { text: text, spoiler: spoiler, where: where, via: via });
      rvdShown[mid] = true;
    } : null) || writing.r) return;
    if (!S.reviewsIn) { toast('Loading reviews. Try again in a moment.'); return; }
    var cur = clone(S.reviews[S.uid] || { items: {} }); cur.items = cur.items || {};
    if (text) { cur.items[mid] = { text: text.slice(0, 2000), spoiler: !!spoiler, at: new Date().toISOString() }; if (where) cur.items[mid].where = where; if (via) cur.items[mid].via = String(via).slice(0, 40); if (+season > 0) cur.items[mid].season = +season; }
    else delete cur.items[mid];
    S.reviews[S.uid] = cur; S.reviewDraft[mid] = undefined; clearRvDraft(mid); render();
    writing.r = true;
    guard(S.db.doc('reviews/' + S.uid).set(cur), text ? 'Review posted' : 'Review removed').then(function () { writing.r = false; });
  }
  // Your list (watchlist, reminders, seen, following…) is one document, written whole. It must never be written
  // before the saved copy has loaded: the page starts with an empty list, and writing that would wipe the real one.
  // A tap that comes before it loads is kept and merged into the saved list when it arrives (mergeMine).
  // Saves go item by item (add this title, remove that one), worked out against the last copy read from Firestore,
  // so a save can never replace the whole list.
  function saveMine(msg) {
    if (!needUser()) return;
    // Your list hasn't loaded yet: the tap is kept and saved the moment it does. Don't say "Added" before it is.
    if (!S.mineLoaded) { S.minePending = true; S.pendingMsg = msg || S.pendingMsg; if (!S.pendTimer) S.pendTimer = setTimeout(function () { S.pendTimer = null; if (!S.mineLoaded) toast('Still loading your list. Your change will save once it loads.'); }, 6000); return; }
    if (writing.m) { writing.mAgain = msg || true; if (S.waitBox) showSaveWait(waitIds(mineDiff()).concat(S.waitIds || [])); return; }
    var ch = mineDiff();
    backupMine();
    if (!ch.length) { if (msg) toast(msg); return; }
    writing.m = true;
    var was = S.mineSynced; S.mineSynced = clone(S.mine);
    // Still not confirmed after a few seconds (offline, or a slow connection): say which titles aren't saved yet.
    var ids = waitIds(ch), slow = setTimeout(function () { if (writing.m) showSaveWait(ids); }, 4000);
    S.db.doc('data/users/' + S.uid + '/profile').edit(ch).then(function () {
      if (S.waitBox) {
        var left = (S.waitIds || []).filter(function (id) { return ids.indexOf(id) === -1; });
        if (left.length) showSaveWait(left); else hideSaveWait();
        toast('Saved ' + titlesOf(ids));
      } else if (msg) toast(msg);
    }, function (e) {
      S.mineSynced = was; hideSaveWait();
      toast(e && e.code === 'invalid_argument' ? 'You don’t have permission to do that.' : 'Couldn’t save. Try again.');
    }).then(function () {
      clearTimeout(slow);
      writing.m = false; if (writing.mAgain) { var again = writing.mAgain; writing.mAgain = null; saveMine(again === true ? null : again); }
    });
  }
  // The titles a save is about (watchlist, reminders, seen), for the "not saved yet" note.
  function waitIds(ch) {
    var out = [];
    ch.forEach(function (c) { if (['watchlist', 'reminders', 'seen'].indexOf(c.field) === -1) return; (c.add || []).concat(c.remove || []).forEach(function (id) { if (S.byId[id] && out.indexOf(id) === -1) out.push(id); }); });
    return out;
  }
  function titlesOf(ids) {
    var t = ids.map(function (id) { return S.byId[id] ? S.byId[id].data.title : null; }).filter(Boolean);
    if (!t.length) return 'your change';
    return t.length === 1 ? t[0] : t.length === 2 ? t[0] + ' and ' + t[1] : t[0] + ' and ' + (t.length - 1) + ' more';
  }
  function showSaveWait(ids) {
    var u = []; ids.forEach(function (id) { if (u.indexOf(id) === -1) u.push(id); }); S.waitIds = u;
    var off = navigator.onLine === false;
    var text = 'Not saved yet: ' + titlesOf(u) + '. ' + (off ? 'You’re offline; it will save when you’re back online.' : 'Your connection is slow; still trying.') + ' Keep this page open.';
    if (!S.waitBox) { S.waitBox = h('div', { class: 'savewait', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(S.waitBox); }
    S.waitBox.textContent = text;
  }
  function hideSaveWait() { if (S.waitBox && S.waitBox.parentNode) S.waitBox.parentNode.removeChild(S.waitBox); S.waitBox = null; S.waitIds = null; }
  window.addEventListener('offline', function () { if (S.waitBox) showSaveWait(S.waitIds || []); });
  window.addEventListener('online', function () { if (S.waitBox) showSaveWait(S.waitIds || []); });
  function mineDiff() {
    var base = S.mineSynced || {}, ch = [];
    MINE_KEYS.forEach(function (k) {
      var now = Array.isArray(S.mine[k]) ? S.mine[k] : [], was = Array.isArray(base[k]) ? base[k] : [];
      var add = now.filter(function (x) { return was.indexOf(x) === -1; }), rem = was.filter(function (x) { return now.indexOf(x) === -1; });
      if (add.length || rem.length) ch.push({ field: k, add: add, remove: rem });
    });
    if (Array.isArray(S.mine.apps) && JSON.stringify(S.mine.apps) !== JSON.stringify(base.apps || null)) ch.push({ field: 'apps', value: S.mine.apps });
    return ch;
  }
  // A copy of your watchlist and reminders in this browser, per account. It is never written back by itself: if the list
  // loads from Firestore with titles missing that this browser had, a bar offers to add them back (checkMineBackup).
  function bakKey() { return 'rs_listbak:' + S.uid; }
  function readBak() { try { var b = JSON.parse(localStorage.getItem(bakKey()) || 'null'); return b && Array.isArray(b.watchlist) ? b : null; } catch (e) { return null; } }
  function backupMine() {
    if (!S.uid || !S.mineLoaded || S.bakOffer) return;
    try { localStorage.setItem(bakKey(), JSON.stringify({ at: new Date().toISOString(), watchlist: S.mine.watchlist || [], reminders: S.mine.reminders || [] })); } catch (e) {}
  }
  function checkMineBackup() {
    var b = readBak(); if (!b) { backupMine(); return; }
    var miss = function (k) { var now = S.mine[k] || []; return (b[k] || []).filter(function (id) { return now.indexOf(id) === -1; }); };
    var mw = miss('watchlist'), mr = miss('reminders'), had = (b.watchlist || []).length, n = mw.length;
    // A big drop (not one or two titles taken off on another device): offer to add them back.
    if (n >= 3 && n >= had * 0.3) { showRestoreBar(mw, mr, b.at); return; }
    backupMine();
  }
  // The missing titles as a card (desktop, bottom right) or a bottom sheet (phones): each with a tickbox, poster, title and
  // where it is now. All ticked; Restore adds back the ticked ones (and their reminders). It never removes anything.
  // × hides it for now (it comes back next visit); Keep as it is makes the loaded list this browser's copy.
  function showRestoreBar(mw, mr, at) {
    if (S.bakOffer) return;
    S.bakOffer = true;
    var ids = mw.slice(); mr.forEach(function (id) { if (ids.indexOf(id) === -1) ids.push(id); });
    var on = {}; ids.forEach(function (id) { on[id] = true; });
    var known = ids.filter(function (id) { return S.byId[id]; }), unknown = ids.length - known.length;
    var when = at ? new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
    var nw = mw.length, nRem = mr.length;
    var prev = document.activeElement;
    var close = function () { document.removeEventListener('keydown', onKey, true); if (wrap.parentNode) wrap.parentNode.removeChild(wrap); if (prev && prev.focus) try { prev.focus({ preventScroll: true }); } catch (e) {} };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    var btn = h('button', { type: 'button', class: 'btn primary rbgo' });
    var count = function () { var n = ids.filter(function (id) { return on[id]; }).length; btn.textContent = n ? 'Restore ' + n + ' title' + (n === 1 ? '' : 's') : 'Nothing ticked'; btn.disabled = !n; };
    var rows = known.map(function (id) {
      var m = S.byId[id], d = m.data, pa = artLazy(m, 'poster', 80), cb = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Restore ' + d.title });
      cb.addEventListener('change', function () { on[id] = cb.checked; count(); });
      var thumb = h('span', { class: 'rbpost', style: pa.style + (pa.bg ? ';background-image:url("' + pa.bg.replace(/"/g, '%22') + '")' : '') });
      return h('label', { class: 'rbrow' }, [cb, thumb, h('span', { class: 'rbt' }, [h('b', { text: d.title }), h('small', { text: [langOf(d), isTv(m) ? 'Series' : 'Film', statusLabel(m)].filter(Boolean).join(' · ') })]),
        mr.indexOf(id) !== -1 ? h('span', { class: 'rbrem', text: '🔔 Reminder' }) : null]);
    });
    var title = nw ? nw + ' title' + (nw === 1 ? ' is' : 's are') + ' missing from your watchlist' : nRem + ' release reminder' + (nRem === 1 ? ' is' : 's are') + ' missing';
    var card = h('div', { class: 'restorebar', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'rbTitle' }, [
      h('div', { class: 'rbhead' }, [h('div', {}, [h('h2', { id: 'rbTitle', text: title }),
        h('p', { text: 'This browser saved ' + (ids.length === 1 ? 'it' : 'them') + (when ? ' on ' + when : '') + ', but ' + (ids.length === 1 ? 'it isn’t' : 'they aren’t') + ' in your list now. Untick any you don’t want back.' })]),
        h('button', { type: 'button', class: 'rbx', 'aria-label': 'Close for now', text: '×', on: { click: close } })]),
      h('div', { class: 'rblist' }, rows.concat(unknown ? [h('div', { class: 'rbmore', text: 'And ' + unknown + ' more title' + (unknown === 1 ? '' : 's') + ' (restored with the rest)' })] : [])),
      h('div', { class: 'rbacts' }, [btn, h('button', { type: 'button', class: 'btn', text: 'Keep as it is', on: { click: function () { close(); S.bakOffer = false; backupMine(); } } }),
        nRem ? h('span', { class: 'rbnote', text: nRem + ' of these had release reminder' + (nRem === 1 ? '' : 's') + '; they come back too.' }) : null])
    ]);
    btn.addEventListener('click', function () {
      var aw = 0, ar = 0; S.mine.reminders = S.mine.reminders || [];
      ids.forEach(function (id) {
        if (!on[id]) return;
        if (mw.indexOf(id) !== -1 && S.mine.watchlist.indexOf(id) === -1) { S.mine.watchlist.push(id); aw++; }
        if (mr.indexOf(id) !== -1 && S.mine.reminders.indexOf(id) === -1) { S.mine.reminders.push(id); ar++; }
      });
      close(); S.bakOffer = false; render();
      saveMine('Restored ' + aw + ' title' + (aw === 1 ? '' : 's') + (ar ? ' and ' + ar + ' reminder' + (ar === 1 ? '' : 's') : ''));
    });
    count();
    var wrap = h('div', { class: 'rbwrap' }, [h('div', { class: 'rbshade', on: { click: close } }), card]);
    document.body.appendChild(wrap);
    document.addEventListener('keydown', onKey, true);
    btn.focus({ preventScroll: true });
  }
  // The list keys a tap can add to. Before the saved list loads, everything in them came from taps on this page.
  var MINE_KEYS = ['watchlist', 'following', 'faces', 'reminders', 'wtw', 'nope', 'seen', 'unseen', 'loved', 'eps'];
  function mergeMine(saved, local) {
    var out = {};
    MINE_KEYS.forEach(function (k) {
      var a = Array.isArray(saved[k]) ? saved[k].slice() : [];
      (Array.isArray(local[k]) ? local[k] : []).forEach(function (id) { if (a.indexOf(id) === -1) a.push(id); });
      out[k] = a;
    });
    return out;
  }
  // Ratings and reviews are written whole too: wait until the saved ones have loaded.
  function verdictsReady() { if (S.verdictsIn) return true; toast('Loading your ratings. Try again in a moment.'); return false; }
  // Titles you've said you've seen (Seen it on a "Seen these?" card, Don't rate in Tonight's picks). Saved with
  // My List; the ones without a verdict show in "Seen, not rated" there.
  function isSeen(id) { return (S.mine.seen || []).indexOf(id) !== -1; }
  function markSeen(id, on) {
    if (!S.uid) return;
    S.mine.seen = S.mine.seen || [];
    var i = S.mine.seen.indexOf(id);
    if (on && i === -1) S.mine.seen.push(id); else if (!on && i !== -1) S.mine.seen.splice(i, 1); else return;
    if (S.mine.seen.length > 500) S.mine.seen = S.mine.seen.slice(-500);
    saveMine(null);
  }
  function hasReminder(id) { return (S.mine.reminders || []).indexOf(id) !== -1; }
  function toggleRemind(id) {
    if (!needUser()) return;
    S.mine.reminders = S.mine.reminders || [];
    var i = S.mine.reminders.indexOf(id), w = S.mine.watchlist.indexOf(id);
    // Setting a reminder also puts the title on the watchlist. Removing the reminder leaves the watchlist alone: the two
    // are separate choices (take it off the watchlist with the ✓ button).
    if (i === -1) { S.mine.reminders.push(id); if (w === -1) S.mine.watchlist.push(id); }
    else S.mine.reminders.splice(i, 1);
    trk(i === -1 ? 'reminder_set' : 'reminder_remove', { title_id: id, source: S.route });
    render(); saveMine(i === -1 ? (w === -1 ? 'Reminder set and added to your watchlist' : 'Reminder set') : 'Reminder removed. It’s still on your watchlist');
  }
  function toggleList(id) {
    if (!needUser()) return;
    var i = S.mine.watchlist.indexOf(id);
    if (i === -1) S.mine.watchlist.push(id); else S.mine.watchlist.splice(i, 1);
    trk(i === -1 ? 'watchlist_add' : 'watchlist_remove', { title_id: id, source: S.route });
    // On home, flip the + / ✓ buttons in place rather than redrawing every row (which made the page flicker).
    if (S.route === 'home' && S.lastDrawn === 'home:') { patchListButtons(); if (i !== -1) myListSwap(id); } else if (S.route === 'vids' && S.lastDrawn === 'vids:' + S.param) patchVidRows(); /* /songs, /interviews, /trailers: flip the + / ✓ in place, no redraw */ else render();
    saveMine(i === -1 ? 'Added to your watchlist' : 'Removed from your watchlist');
  }
  // Home "My List" row: the whole watchlist, newest addition first. It is the visitor's own list, so the language
  // picker (which narrows the other rows) does not apply here, as on the My List page.
  // Titles you gave a verdict to but haven't written a review for (released ones: that's when a review can be written),
  // the most recently rated first. Empty until your verdicts and the reviews have loaded. films: leave TV shows out.
  function unreviewedList(films) {
    if (!S.uid || !S.verdictsIn || !S.reviewsIn) return [];
    var vm = (S.verdicts[S.uid] || {}).v || {}, rv = (S.reviews[S.uid] || {}).items || {}, at = S.ratedAt || {};
    return Object.keys(vm).filter(function (id) {
      var m = S.byId[id]; return vm[id] && m && m.data.published !== false && released(m) && !(rv[id] && rv[id].text) && (!films || !isTv(m));
    }).sort(function (a, b) { return (at[b] || '').localeCompare(at[a] || '') || ((S.byId[b].data.releaseDate || '').localeCompare(S.byId[a].data.releaseDate || '')); })
      .map(function (id) { return S.byId[id]; });
  }
  function unreviewedRow(films, max) {
    var l = unreviewedList(films); if (!l.length) return null;
    return rowSection('Rated, not reviewed', l, Object.assign(function (m) { return actOpts(m); }, { max: max || 24 }),
      h('span', { class: 'sub' }, ['You rated these. Open one to say why · ' + l.length + (l.length === 1 ? ' film' : ' titles')]));
  }
  function myListRow() { return S.mine.watchlist.slice().reverse().map(function (id) { return S.byId[id]; }).filter(Boolean); }
  // Home: a title taken off the watchlist (from any row) flips, in the My List row, to the next watchlist title not shown there yet.
  // With none left, the card fades out (and the row goes when it is empty).
  function myListSwap(id) {
    var sec = Array.prototype.filter.call(document.querySelectorAll('#view-home section.sect'), function (x) { return x.getAttribute('aria-label') === 'My Watchlist'; })[0];
    if (!sec) return;
    var cards = Array.prototype.slice.call(sec.querySelectorAll('.pc[data-id]'));
    var card = cards.filter(function (c) { return c.getAttribute('data-id') === id; })[0]; if (!card) return;
    var shown = cards.map(function (c) { return c.getAttribute('data-id'); });
    var next = myListRow().filter(function (m) { return shown.indexOf(m.id) === -1; })[0];
    if (!next) {
      card.classList.add('pcgone');
      setTimeout(function () { if (card.parentNode) card.parentNode.removeChild(card); if (!sec.querySelector('.pc')) sec.remove(); }, 320);
      return;
    }
    var nc = posterCard(next); nc.classList.add('pcflip');
    var had = card.contains(document.activeElement);
    card.parentNode.replaceChild(nc, card);
    if (had) { var b = nc.querySelector('.addl'); if (b) b.focus({ preventScroll: true }); }
  }
  // The poster corner: + / ✓ (watchlist). A rated title that's off your watchlist gets no corner: the lit verdict in
  // its icon row already says it's rated (design board "Rated titles"). A rated title still on the list keeps its ✓.
  function cornerBtn(m) {
    var d = m.data, on = inList(m.id), gone = !!myVerdict(m.id) && !on;
    return h('button', { type: 'button', class: 'addl', 'aria-pressed': String(on), hidden: gone ? 'hidden' : null,
      'aria-label': on ? 'Remove ' + d.title + ' from my watchlist' : 'Add ' + d.title + ' to my watchlist',
      title: on ? 'In my watchlist' : 'Add to my watchlist', text: on ? '✓' : '+',
      on: { click: function (e) { e.preventDefault(); e.stopPropagation(); toggleList(m.id); } } });
  }
  // Redraw the corner of every drawn card of a title (after a verdict or watchlist change, without redrawing the page).
  function patchCorners(id) {
    Array.prototype.forEach.call(document.querySelectorAll('.pc[data-id] .pw > .addl'), function (b) {
      var cid = b.closest('.pc').getAttribute('data-id'); if (id && cid !== id) return;
      var m = S.byId[cid]; if (m) b.parentNode.replaceChild(cornerBtn(m), b);
    });
  }
  function patchListButtons() {
    var v = $('view-home'); if (!v) return;
    patchCorners(); patchVidRows();
    v.querySelectorAll('.pc[data-id] .addl:not([hidden])').forEach(function (b) {
      var id = b.closest('.pc').getAttribute('data-id'), m = S.byId[id]; if (!m) return;
      var on = inList(id), t = m.data.title;
      b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '✓' : '+';
      b.setAttribute('aria-label', on ? 'Remove ' + t + ' from my watchlist' : 'Add ' + t + ' to my watchlist');
      b.title = on ? 'In my watchlist' : 'Add to my watchlist';
    });
    // The hero's round + / ✓ button (the hero isn't redrawn on a watchlist change either).
    v.querySelectorAll('.roundadd[data-list]').forEach(function (b) {
      var id = b.getAttribute('data-list'), m = S.byId[id]; if (!m) return;
      var on = inList(id), t = m.data.title;
      b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '✓' : '+';
      b.setAttribute('aria-label', on ? 'Remove ' + t + ' from my watchlist' : 'Add ' + t + ' to my watchlist');
      b.title = on ? 'In my watchlist' : 'Add to my watchlist';
    });
  }
  function toggleFollow(uid) {
    if (!needUser() || uid === S.uid) return;
    var i = S.mine.following.indexOf(uid);
    if (i === -1) S.mine.following.push(uid); else S.mine.following.splice(i, 1);
    render(); saveMine(i === -1 ? 'Following' : 'Unfollowed');
  }
  function clone(o) { return JSON.parse(JSON.stringify(o || {})); }

  // ---------- names ----------
  // `fallback` is what shows for someone with no name: "Anonymous" on Questions, where people can post without signing in.
  function personEl(uid, cls, fallback) { return h('span', { 'data-uid': uid, 'data-fallback': fallback || null, class: cls || '', text: uid === S.uid ? 'You' : (fallback || 'Someone') }); }
  function avatarEl(uid, size) { return h('img', { 'data-ava': uid, alt: '', width: size || 34, height: size || 34, style: 'border-radius:50%;background:#2E2A38' }); }
  function fillNames() {
    if (!S.user) return;
    var ids = {};
    document.querySelectorAll('[data-uid],[data-ava]').forEach(function (el) { ids[el.getAttribute('data-uid') || el.getAttribute('data-ava')] = 1; });
    var list = Object.keys(ids); if (!list.length) return;
    S.user.profiles(list).then(function (ps) {
      document.querySelectorAll('[data-uid]').forEach(function (el) { var p = ps[el.getAttribute('data-uid')]; if (p && el.getAttribute('data-uid') !== S.uid) el.textContent = (p.name && p.name !== 'Someone' ? p.name : '') || el.getAttribute('data-fallback') || 'Someone'; });
      document.querySelectorAll('[data-ava]').forEach(function (el) { var p = ps[el.getAttribute('data-ava')]; if (p && p.avatarUrl) el.src = p.avatarUrl; });
    });
  }

  // ---------- routing (clean URLs: /, /browse, /browse/<section>, /my-list, /admin, /movie/<title-year>) ----------
  function slugify(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); }
  function movieSlug(m) {
    var own = slugify(m.data.slug); if (own) return own;
    var base = slugify(m.data.title) || m.id, y = (m.data.releaseDate || '').slice(0, 4);
    return /^\d{4}$/.test(y) ? base + '-' + y : base;
  }
  // Page titles: the same format the build writes into pre-rendered pages (scripts/build.mjs), so the title
  // search engines see does not change once the app has loaded. Keep the two in step.
  var dupTitles = { list: null, map: {} };
  function titleKey(m) { var d = m.data; return String(d.title || '').trim().toLowerCase() + '|' + (isTv(m) ? 'tv ' + tvYears(d) : (d.releaseDate || '').slice(0, 4)); }
  function movieTitleTag(m) {
    var ov = String(m.data.seoTitle || '').trim(); if (ov) return ov; // SEO title typed in Admin > Edit title
    if (dupTitles.list !== S.movies) { dupTitles = { list: S.movies, map: {} }; S.movies.forEach(function (x) { var k = titleKey(x); dupTitles.map[k] = (dupTitles.map[k] || 0) + 1; }); }
    var d = m.data, parts = [isTv(m) ? (tvYears(d) ? 'TV series ' + tvYears(d) : 'TV series') : (d.releaseDate || '').slice(0, 4)];
    if (dupTitles.map[titleKey(m)] > 1 && langOf(d)) parts.push(langOf(d));
    parts = parts.filter(Boolean);
    var base = d.title + (parts.length ? ' (' + parts.join(', ') + ')' : ''), tot = score(m.id).tot;
    // Same as scripts/build.mjs: a TV show whose title runs past 60 characters uses the first year only.
    var short = isTv(m) && tvYears(d) ? d.title + ' (' + ['TV series ' + String(tvYears(d)).slice(0, 4)].concat(parts.slice(1)).join(', ') + ')' : null;
    var tail = function (b) { return titleTail(b, { tv: isTv(m), upcoming: isUpcoming(m), theatres: d.section === 'In theatres', platform: !!String(d.platform || '').trim(),
      verdicts: tot, popular: d.popular === true || tot >= 20,
      songs: (d.videos || []).some(function (v) { return vidCat(v.kind) === 'songs' && !!ytId(safeUrl(v.url)); }),
      boxOffice: !isTv(m) && !!boFull(m), ottDate: !!d.ottReleaseDate && d.ottReleaseDate >= today(), tickets: btnOn('title', 'book') && hasBooking(d) }); };
    var full = tail(base);
    if (full.length <= 60 || !short) return full;
    var alt = tail(short);
    return alt.length <= 60 || alt.length < full.length ? alt : full;
  }
  // Same as scripts/build.mjs titleTail: the words after a title's name, picked by what its page actually has.
  function titleTail(base, o) {
    var say = function (ws) { return base + ' ' + (ws.length === 1 ? ws[0] : ws.slice(0, -1).join(', ') + ' & ' + ws[ws.length - 1]); };
    var drops = function (full, order) { var out = [full], c = full; order.forEach(function (w) { if (c.indexOf(w) !== -1 && c.length > 1) { c = c.filter(function (x) { return x !== w; }); out.push(c); } }); return out; };
    var cands = [], i, j;
    if (o.tv) cands = o.platform ? drops(['Review', 'Cast', 'Where to Watch'], ['Cast', 'Where to Watch']) : drops(['Review', 'Cast'], ['Cast']);
    else if (o.upcoming) cands = drops(o.songs ? ['Release Date', 'Songs', 'Trailer'] : ['Release Date', 'Cast', 'Trailer'], ['Trailer', 'Songs', 'Cast']);
    else if (o.theatres) {
      var order = ['Verdict', o.verdicts >= 3, 'Box Office', o.boxOffice, 'OTT Release Date', o.ottDate, 'Songs', o.songs, 'Tickets', o.tickets, 'Cast', true], ws = ['Review'];
      for (i = 0; i < order.length; i += 2) if (order[i + 1] && say(ws.concat(order[i])).length <= 60) ws.push(order[i]);
      cands = [ws];
    } else {
      var full = !o.platform ? ['Review', 'Cast', o.songs ? 'Songs' : 'Story']
        : o.popular ? ['Review', o.songs ? 'Songs' : 'Cast', 'Where to Watch']
        : o.verdicts >= 3 ? ['Review', 'Verdict'].concat(o.songs ? ['Songs'] : [], ['OTT'])
        : ['Review', 'Cast'].concat(o.songs ? ['Songs'] : [], ['OTT']);
      cands = drops(full, ['Cast', 'Songs', 'Story', 'Verdict', 'Where to Watch', 'OTT']);
    }
    var lims = [60, 65];
    for (j = 0; j < lims.length; j++) for (i = 0; i < cands.length; i++) { var t = say(cands[i]); if (t.length <= lims[j]) return t; }
    return (base + ' | MoodnFlix').length <= 60 ? base + ' | MoodnFlix' : base;
  }
  function personTitleTag(name) {
    var a = name + ' – Movies, TV Shows & Filmography | MoodnFlix', b = name + ' – Filmography | MoodnFlix';
    return a.length <= 60 ? a : b.length <= 60 ? b : name + ' | MoodnFlix';
  }
  // noindex on "not found" screens, so unknown URLs (which the server answers with the app) are not indexed.
  function setNoindex(on) {
    var el = document.querySelector('meta[name="robots"]');
    if (!on) { if (el && el.getAttribute('data-app')) el.remove(); return; }
    if (!el) { el = document.createElement('meta'); el.name = 'robots'; el.setAttribute('data-app', '1'); document.head.appendChild(el); }
    el.content = 'noindex';
  }

  // ?page=N on Browse and People, so every page of results has its own crawlable URL.
  function qPage() { var n = parseInt(new URLSearchParams(location.search).get('page'), 10); return n > 1 ? n : 1; }
  function sectionSlug(status) { for (var k in BROWSE_SECTIONS) if (BROWSE_SECTIONS[k] === status) return k; return ''; }
  // Language landing pages (same paths as scripts/build.mjs): /hindi-movies, /hindi-movies-2026, /hindi-movies-in-theatres,
  // /new-hindi-movies-on-ott, /upcoming-hindi-movies, /hindi-web-series. They open the Browse view with those filters.
  function parseLanding(path) {
    var dm = path.match(/^\/([a-z]+)-dubbed-movies$/);
    if (dm) { var DL = dm[1].charAt(0).toUpperCase() + dm[1].slice(1); return { path: path, lang: DL, dub: true, status: 'All', kind: 'movies', h1: DL + ' dubbed movies', title: DL + ' Dubbed Movies – Reviews, Verdicts & Where to Watch' }; }
    // Combination pages: /hindi-drama-movies (language + genre), /hindi-movies-2010s (language + decade), /netflix-tamil-movies (service + language).
    var cm = path.match(/^\/([a-z]+)-(drama|action|comedy|romance|thriller|horror|family|war|biopic|animated|mythological|sci-fi)-movies$/);
    if (cm) { var CL = cm[1].charAt(0).toUpperCase() + cm[1].slice(1), CG = cm[2].charAt(0).toUpperCase() + cm[2].slice(1); return { path: path, lang: CL, genre: CG, status: 'All', kind: 'movies', h1: CL + ' ' + cm[2] + ' movies', title: CL + ' ' + CG + ' Movies – Reviews, Verdicts & Where to Watch' }; }
    cm = path.match(/^\/([a-z]+)-movies-(\d{3})0s$/);
    if (cm) { var DL2 = cm[1].charAt(0).toUpperCase() + cm[1].slice(1), d0 = cm[2] + '0'; return { path: path, lang: DL2, year: d0 + '-' + cm[2] + '9', status: 'All', kind: 'movies', h1: DL2 + ' movies of the ' + d0 + 's', title: DL2 + ' Movies of the ' + d0 + 's – Best Films, Reviews & Verdicts' }; }
    // Every language on one service: /netflix-movies, /prime-video-movies, /jiohotstar-movies, /zee5-movies.
    cm = path.match(/^\/(netflix|prime-video|jiohotstar|zee5)-movies$/);
    if (cm) { var PN = ottName(cm[1]) === 'Prime Video' ? 'Amazon Prime Video' : ottName(cm[1]); return { path: path, ott: cm[1], status: 'All', kind: 'movies', h1: 'Indian movies on ' + PN, title: 'Indian Movies on ' + PN + ' – Reviews & Verdicts' }; }
    cm = path.match(/^\/netflix-([a-z]+)-movies$/);
    if (cm) { var NL = cm[1].charAt(0).toUpperCase() + cm[1].slice(1); return { path: path, lang: NL, ott: 'netflix', status: 'All', kind: 'movies', h1: NL + ' movies on Netflix', title: NL + ' Movies on Netflix – Reviews & Verdicts' }; }
    var m = path.match(/^\/(?:(upcoming|new)-)?([a-z]+)-(movies|web-series)(?:-(\d{4}|in-theatres|on-ott))?$/);
    if (!m) return null;
    var pre = m[1] || '', ls = m[2], kind = m[3], suf = m[4] || '';
    if (kind === 'web-series' && (pre || suf)) return null;
    if (pre === 'upcoming' && suf) return null;
    if ((pre === 'new') !== (suf === 'on-ott')) return null;
    var L = ls.charAt(0).toUpperCase() + ls.slice(1), year = /^\d{4}$/.test(suf) ? suf : '', mon = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
    if (kind === 'web-series') return { path: path, lang: L, status: 'TV shows', kind: 'series', h1: L + ' web series & TV shows', title: L + ' Web Series & TV Shows – Reviews & Where to Watch' };
    if (pre === 'upcoming') return { path: path, lang: L, status: 'Coming soon', kind: 'movies', h1: 'Upcoming ' + L + ' movies', title: 'Upcoming ' + L + ' Movies (' + new Date().getFullYear() + ') – Release Dates' };
    if (suf === 'on-ott') return { path: path, lang: L, status: 'On OTT', kind: 'movies', h1: 'New ' + L + ' movies on OTT', title: 'New ' + L + ' Movies on OTT (' + mon + ')' };
    if (suf === 'in-theatres') return { path: path, lang: L, status: 'In theatres', kind: 'movies', h1: L + ' movies in theatres', title: L + ' Movies in Theatres Now (' + mon + ')' };
    if (year) return { path: path, lang: L, status: 'All', kind: 'movies', year: year, h1: L + ' movies of ' + year, title: L + ' Movies ' + year + (+year > new Date().getFullYear() ? ' – Release Dates & Cast' : ' – Reviews, Verdicts & OTT') };
    return { path: path, lang: L, status: 'All', kind: 'movies', h1: L + ' movies', title: L + ' Movies – Reviews, Verdicts & Where to Watch' };
  }
  function bHref(B, page) { return B.landing ? B.landing.path + (page > 1 ? '?page=' + page : '') : browseHref(B, page); }
  function browseHref(o, page) {
    var q = [];
    if (o.lang) q.push('lang=' + encodeURIComponent(o.lang));
    if (o.genre) q.push('genre=' + encodeURIComponent(o.genre));
    if (o.year) q.push('year=' + o.year);
    if (o.ott) q.push('ott=' + encodeURIComponent(o.ott));
    if (o.q && String(o.q).trim()) q.push('q=' + encodeURIComponent(String(o.q).trim()));
    if (page > 1) q.push('page=' + page);
    var sec = sectionSlug(o.status);
    return '/browse' + (sec ? '/' + sec : '') + (q.length ? '?' + q.join('&') : '');
  }
  // Filtered lists point search engines at the plain list; plain pages 2+ keep their own URL.
  function listCanonical() {
    var page = qPage(), qs = new URLSearchParams(location.search);
    var filtered = qs.get('lang') || qs.get('genre') || qs.get('year') || qs.get('ott') || qs.get('q');
    if (location.pathname === '/browse/movies' && page < 2) return '/movies'; // the Movies page is the one for search engines
    return location.pathname + (page > 1 && !filtered ? '?page=' + page : '');
  }
  function syncListUrl(href) {
    if (href !== location.pathname + location.search) history.replaceState(null, '', href);
    setCanonical(listCanonical());
  }
  // Keep <link rel="canonical"> in step with the page shown; null removes it (private pages).
  function setCanonical(path) {
    var el = document.querySelector('link[rel="canonical"]');
    if (!path) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('link'); el.rel = 'canonical'; document.head.appendChild(el); }
    el.href = location.origin + path;
  }
  function movieUrl(m) { return typeof m === 'string' ? '/movie/' + m : (isTv(m) ? '/tv/' : '/movie/') + movieSlug(m); }
  function findMovie(key) {
    if (!key) return null;
    if (S.byId[key]) return S.byId[key];
    for (var i = 0; i < S.movies.length; i++) if (movieSlug(S.movies[i]) === key) return S.movies[i];
    for (var k = 0; k < S.movies.length; k++) if ((S.movies[k].data.slugHistory || []).indexOf(key) !== -1) return S.movies[k];
    for (var j = 0; j < S.movies.length; j++) if (slugify(S.movies[j].data.title) === key) return S.movies[j];
    if (seeN()) {
      var hid = Object.keys(S.hidden || {}).map(function (id) { return S.hidden[id]; }).concat(Object.keys(S.hiddenAdmin || {}).map(function (id) { return S.hiddenAdmin[id]; }));
      for (var q = 0; q < hid.length; q++) if (hid[q].id === key || movieSlug(hid[q]) === key || slugify(hid[q].data.title) === key) return hid[q];
    }
    return null;
  }
  // Hub page titles, the same as the pre-rendered hub pages (scripts/build.mjs HUBS).
  var BROWSE_TITLES = { All: 'Browse Indian Movies & Series | MoodnFlix', 'In theatres': 'Indian Movies in Theatres Now | MoodnFlix', 'Coming soon': 'Upcoming Indian Movies | MoodnFlix',
    'On OTT': 'Indian Movies on OTT | MoodnFlix', 'All movies': 'All Indian Movies | MoodnFlix', 'TV shows': 'Indian TV Shows & Series | MoodnFlix' };
  // Browse tab labels where the status value differs ("All" is every title, films and series).
  var BROWSE_TAB = { All: 'Movies & TV' };
  var PEOPLE_TITLE = 'Indian Actors & Filmmakers | MoodnFlix';
  var NEWS_TITLE = 'Indian Movie & OTT News | MoodnFlix';
  // News and the product blog share one database collection ("news"; kind "blog" for blog posts) and one page view.
  var POSTS = {
    news: { base: '/news', label: 'News', title: NEWS_TITLE, h1: 'News', lead: 'Release dates, streaming premieres and what’s new in Indian cinema and series, written by the MoodnFlix team.',
      what: 'story', all: 'See all news', more: 'More news', none: 'No stories yet. Check back soon.', back: 'Back to News', tag: 'MoodnFlix' },
    blog: { base: '/blog', label: 'Blog', title: 'MoodnFlix Blog: Product News & Updates', h1: 'Blog', lead: 'What’s new on MoodnFlix, how it works and what we’re building next, from the MoodnFlix team.',
      what: 'post', all: 'See all posts', more: 'More from the blog', none: 'No posts yet. Check back soon.', back: 'Back to the Blog', tag: 'Blog' },
    list: { base: '/lists', label: 'Lists', title: 'Lists', h1: 'Lists', lead: '', what: 'list', all: 'See all lists', more: 'More lists', none: 'No lists yet.', back: 'Back to Lists', tag: 'Lists' }
  };
  function postKind(p) { return p && p.kind === 'blog' ? 'blog' : p && p.kind === 'list' ? 'list' : 'news'; }
  // Movies (/movies, /movies/<section>) and TV Shows (/tv-shows): Browse split by kind. Titles match scripts/build.mjs.
  var MOVIES_TITLE = 'Indian Movies – Reviews, Verdicts & OTT | MoodnFlix', TV_TITLE = 'Indian TV Shows & Web Series | MoodnFlix';
  // Section slugs (same as scripts/build.mjs HUBS). The old slugs and /movies/<section> paths are 301s in vercel.json;
  // OLD_SECTIONS maps them for in-app navigation too.
  // Browse > All movies (/browse/movies) is every film; the "Older releases" section has no tab of its own.
  var MOVIE_SECTIONS = { 'movies-in-theatres': 'In theatres', 'movies-coming-soon': 'Coming soon', 'movies-on-ott': 'On OTT' };
  var BROWSE_SECTIONS = { 'movies': 'All movies', 'movies-in-theatres': 'In theatres', 'movies-coming-soon': 'Coming soon', 'movies-on-ott': 'On OTT', 'tv-shows': 'TV shows' };
  var OLD_SECTIONS = { 'in-theatres': 'movies-in-theatres', 'coming-soon': 'movies-coming-soon', 'on-ott': 'movies-on-ott', 'older-releases': 'movies' };
  function legacyHashToPath(hsh) {
    if (/^t-[A-Za-z0-9-]+$/.test(hsh)) return '/movie/' + hsh.slice(2);
    if (hsh === 'list') return '/my-list';
    if (hsh === 'browse') return '/browse';
    if (hsh === 'browse-older') return '/browse/movies';
    if (hsh === 'browse-ott') return '/browse/movies-on-ott';
    if (hsh === 'admin') return '/admin';
    if (hsh === 'home') return '/';
    return null;
  }
  // Where a title page was opened from, for its "← Back to …" link.
  function backLabel(f) {
    if (!f) return 'Back to home';
    var nm = function () { return String(f.docTitle || '').split(/ \(| – | \| /)[0].trim(); };
    switch (f.route) {
      case 'home': return 'Back to home';
      case 'browse': return f.status && f.status !== 'All' ? 'Back to ' + f.status : 'Back to Browse';
      case 'movies': return f.movStatus && f.movStatus !== 'All' ? 'Back to ' + f.movStatus : 'Back to Movies';
      case 'tvshows': return 'Back to TV Shows';
      case 'people': return 'Back to People';
      case 'list': return 'Back to My List';
      case 'genre': return 'Back to ' + genreBySlug(f.param) + ' movies';
      case 'year': return 'Back to ' + f.param + ' movies';
      case 'vids': return 'Back to ' + (VID_PAGES[f.param] ? VID_PAGES[f.param].h : 'videos');
      case 'about': return 'Back to About';
      case 'news': return f.param ? (nm() ? 'Back to ' + nm() : 'Back') : POSTS[f.kind || 'news'].back;
      case 'title': case 'person': case 'video': return nm() ? 'Back to ' + nm() : 'Back';
      default: return 'Back';
    }
  }
  function parseRoute() {
    var from = S.route && S.lastPath ? { route: S.route, param: S.param, kind: S.newsKind, status: S.browse && S.browse.status, movStatus: S.cat && S.cat.movies.status, path: S.lastPath + (S.lastSearch || ''), docTitle: document.title, pushed: !!S.pushed } : null;
    S.pushed = false;
    var hsh = (location.hash || '').replace(/^#/, '');
    var legacy = hsh && legacyHashToPath(hsh);
    if (legacy) history.replaceState(null, '', legacy);
    var path = decodeURIComponent(location.pathname).replace(/\/+$/, '') || '/';
    var mm;
    // Old section URLs (/browse/on-ott, /movies/in-theatres, …) move to the new /browse/<slug> addresses, as the 301s do.
    if ((mm = path.match(/^\/(browse|movies)\/([a-z-]+)$/)) && (OLD_SECTIONS[mm[2]] || (mm[1] === 'movies' && MOVIE_SECTIONS[mm[2]]))) {
      path = '/browse/' + (OLD_SECTIONS[mm[2]] || mm[2]);
      history.replaceState(null, '', path + location.search);
    }
    S.tvSeasonPage = 0;
    if ((mm = path.match(/^\/(?:movie|tv)\/([a-z0-9-]+)$/i))) { S.route = 'title'; S.param = mm[1].toLowerCase(); }
    else if ((mm = path.match(/^\/tv\/([a-z0-9-]+)\/season-(\d{1,2})$/i))) { S.route = 'title'; S.param = mm[1].toLowerCase(); S.tvSeasonPage = +mm[2]; S.srSeason = null; S.srScrolled = false; }
    else if ((mm = path.match(/^\/(?:movie|tv)\/([a-z0-9-]+)(\/(?:trailer|song|episode|video|interview)(?:\/[a-z0-9-]+)?)$/i))) { S.route = 'video'; S.param = mm[1].toLowerCase(); S.vpath = mm[2].toLowerCase(); }
    else if ((mm = path.match(/^\/person\/([a-z0-9-]+)(?:\/photo\/([A-Za-z0-9_-]{1,64}))?$/i))) { S.route = 'person'; S.param = mm[1].toLowerCase(); S.photoKey = mm[2] || ''; }
    else if (path === '/my-list') { S.route = 'list'; S.param = null; }
    else if (path === '/tonight') { S.route = 'tonight'; S.param = null; }
    else if (path === '/ott-release-dates') { S.route = 'ottdates'; S.param = null; var oq = new URLSearchParams(location.search); S.ottd = { plat: oq.get('ott') || '', lang: oq.get('lang') || '', kind: 'all', allTh: false }; }
    else if (path === '/trailers' || path === '/songs' || path === '/tv-promos' || path === '/interviews') { S.route = 'vids'; S.param = path.slice(1); S.vids = { lang: '', kind: '', n: 48, q: '', sort: /[?&]sort=views\b/.test(location.search) && path === '/songs' ? 'views' : '' }; }
    else if (path === '/people') { S.route = 'people'; S.param = null; S.ppl.page = qPage(); S.ppl.now = new URLSearchParams(location.search).get('now') === 'cinemas'; }
    else if ((mm = path.match(/^\/genre\/([a-z0-9-]+)$/i)) && genreBySlug(mm[1])) {
      S.route = 'genre'; S.param = mm[1].toLowerCase();
      var gq = new URLSearchParams(location.search);
      S.gen.genre = S.param; S.gen.lang = gq.get('lang') || ''; S.gen.page = qPage();
    }
    else if ((mm = path.match(/^\/category\/([a-z0-9-]+)$/))) { S.route = 'category'; S.param = mm[1]; }
    else if (AWARDS_PAGES && path === '/awards') { S.route = 'awards'; S.param = null; }
    else if (AWARDS_PAGES && (mm = path.match(/^\/awards\/([a-z0-9-]+)$/)) && (window.RS_AWARDS || { BY: {} }).BY[mm[1]] && !(window.RS_404 || document.querySelector('meta[name="rs-404"]'))) { if (S.param !== mm[1]) S.awYear = ''; S.route = 'awards'; S.param = mm[1]; }
    else if ((mm = path.match(/^\/year\/(\d{4})$/)) && +mm[1] >= 1900 && +mm[1] <= new Date().getFullYear() + 2) {
      S.route = 'year'; S.param = mm[1];
      S.yr.year = mm[1]; S.yr.lang = new URLSearchParams(location.search).get('lang') || ''; S.yr.page = qPage();
    }
    else if ((mm = parseLanding(path)) && !(window.RS_404 || document.querySelector('meta[name="rs-404"]'))) {
      S.route = 'browse'; S.param = null;
      S.browse = { status: mm.status, lang: mm.lang, genre: mm.genre || '', year: mm.year || '', ott: mm.ott || '', q: '', sort: (S.browse && S.browse.sort) || 'new', page: qPage(), landing: mm };
    }
    else if ((mm = path.match(/^\/browse(?:\/([a-z-]+))?$/))) {
      S.route = 'browse'; S.param = null; S.browse.status = (mm[1] && BROWSE_SECTIONS[mm[1]]) || 'All';
      var qs = new URLSearchParams(location.search);
      S.browse.lang = qs.get('lang') || ''; S.browse.genre = qs.get('genre') || ''; S.browse.year = /^\d{4}(-\d{4})?$/.test(qs.get('year') || '') ? qs.get('year') : ''; S.browse.ott = bVals(qs.get('ott')).filter(function (o) { return ottName(o); }).join(','); S.browse.q = qs.get('q') || ''; S.browse.page = qPage();
    }
    else if (path === '/movies') { S.route = 'movies'; S.param = null; catFromUrl(S.cat.movies, 'All'); }
    else if (path === '/tv-shows') { S.route = 'tvshows'; S.param = null; catFromUrl(S.cat.tv, 'All'); }
    else if ((mm = path.match(/^\/admin(\/.*)?$/))) { S.route = 'admin'; S.param = null; S.adminSub = (mm[1] || '').toLowerCase(); }
    else if ((mm = path.match(/^\/lists(?:\/([a-z0-9-]+))?$/i))) { S.route = 'lists'; S.param = mm[1] ? mm[1].toLowerCase() : null; }
    else if ((mm = path.match(/^\/(news|blog)(?:\/([a-z0-9-]+))?$/i))) { S.route = 'news'; S.newsKind = mm[1].toLowerCase(); S.param = mm[2] ? mm[2].toLowerCase() : null; }
    else if (path === '/about') { S.route = 'about'; S.param = null; }
    else if (path === '/privacy') { S.route = 'privacy'; S.param = null; }
    else if (path === '/terms') { S.route = 'terms'; S.param = null; }
    else if (path === '/contact') { S.route = 'contact'; S.param = null; }
    else if ((window.RS_404 || document.querySelector('meta[name="rs-404"]')) && path !== '/') { S.route = 'notfound'; S.param = path; }
    else { S.route = 'home'; S.param = null; if (path !== '/') history.replaceState(null, '', '/'); }
    if (S.route !== (S.heroCtx || 'home') && S.play) leaveHero();
    document.body.className = 'r-' + S.route + (seeN() ? '' : ' nocnt');
    stopHiddenMedia();
    document.querySelectorAll('.nav a.lnk').forEach(function (a) { var v = a.getAttribute('data-v'); a.setAttribute('aria-current', a.getAttribute('data-r') === S.route && (!v || v === S.param) && !(S.route === 'news' && S.newsKind === 'blog') ? 'page' : 'false'); });
    if (S.route === 'browse') document.title = S.browse.landing ? S.browse.landing.title : (BROWSE_TITLES[S.browse.status] || BROWSE_TITLES.All);
    else if (S.route === 'movies') document.title = S.cat.movies.status === 'All' ? MOVIES_TITLE : (BROWSE_TITLES[S.cat.movies.status] || MOVIES_TITLE);
    else if (S.route === 'tvshows') document.title = TV_TITLE;
    else if (S.route === 'people') document.title = PEOPLE_TITLE;
    else if (S.route === 'genre') document.title = genreTitle(genreBySlug(S.param));
    else if (S.route === 'year') document.title = yearTitle(S.param);
    else if (S.route === 'awards') document.title = awardsTitle(S.param ? AW.BY[S.param] : null);
    else if (S.route === 'category') document.title = catPageTitle(homeLayout().bySlug[S.param]);
    else if (S.route === 'vids') document.title = VID_PAGES[S.param].t;
    else if (S.route === 'notfound') document.title = 'Page not found | MoodnFlix';
    else if (S.route === 'about') document.title = 'About MoodnFlix & How Scores Work';
    else if (S.route === 'news') { if (!S.param) document.title = POSTS[S.newsKind].title; }
    else if (S.route === 'lists') { if (!S.param) document.title = LISTS_TITLE; } // a story's page keeps its own title until drawNews sets it
    else if (S.route === 'privacy') document.title = 'Privacy Policy | MoodnFlix';
    else if (S.route === 'terms') document.title = 'Terms of Service | MoodnFlix';
    else if (S.route === 'contact') document.title = 'Contact | MoodnFlix';
    else if (S.route === 'tonight') document.title = 'Tonight: what to watch now | MoodnFlix';
    else if (S.route === 'ottdates') document.title = OTTD_TITLE;
    else if (S.route !== 'title' && S.route !== 'person' && S.route !== 'video') document.title = 'MoodnFlix — Reviews for Indian movies and series';
    if (S.route === 'news' || S.route === 'lists' || S.route === 'person') loadNews();
    if (S.route === 'admin') startAdmin();
    S.restoreHome = S.route === 'home' && S.prevRoute === 'title' && !!S.homeSpot;
    S.prevRoute = S.route;
    if (S.route === 'title' && from && from.path !== location.pathname + location.search && !(from.route === 'title' && from.param === S.param)) S.titleFrom = from;
    else if (S.route === 'title' && !from) S.titleFrom = null;
    S.lastPath = location.pathname; S.lastSearch = location.search;
    if (S.route === 'notfound') setNoindex(true);
    else if (S.route !== 'title' && S.route !== 'person' && S.route !== 'video' && S.route !== 'news' && S.route !== 'lists') setNoindex(false);
    if (S.route === 'list' || S.route === 'admin' || S.route === 'tonight') setCanonical(null);
    else if (S.route === 'browse' || S.route === 'people' || S.route === 'genre' || S.route === 'year') setCanonical(listCanonical());
    else if (S.route === 'movies' || S.route === 'tvshows') setCanonical(catCanonical());
    else if (S.route === 'notfound') setCanonical(null);
    else if (S.route !== 'title' && S.route !== 'person' && S.route !== 'news' && S.route !== 'lists') setCanonical(location.pathname);
    S.rtab = 'all';
    render(true);
    window.scrollTo(0, 0);
    if (S.popped && S.route === 'people' && S.pplSpot && S.pplSpot.url === location.pathname + location.search) {
      var y = S.pplSpot.y, put = function () { window.scrollTo(0, y); };
      put(); setTimeout(put, 60); setTimeout(put, 400); setTimeout(put, 1200);
    }
    S.popped = false;
  }
  function go(href) {
    if (href === location.pathname + location.search) { window.scrollTo(0, 0); return; }
    if (S.adminApi && S.route === 'admin' && !S.adminApi.canLeave(href)) return;
    S.popped = false; history.pushState(null, '', href); S.pushed = true; parseRoute();
  }
  // Streaming "Watch on …" links (they open in a new tab) are counted as watch_click.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[target="_blank"]'); if (!a) return;
    var t = (a.getAttribute('aria-label') || '') + ' ' + a.textContent;
    if (!/\bwatch\b/i.test(t)) return;
    trk('watch_click', { platform: ((a.textContent.match(/Watch on (.+)/) || [])[1] || (a.getAttribute('aria-label') || '').replace(/^.* on /, '')).slice(0, 40), source: S.route });
  }, true);
  // Same-site links navigate without a page reload.
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[href]'); if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
    var href = a.getAttribute('href');
    if (!href || href.charAt(0) !== '/' || href.charAt(1) === '/') return;
    if (/^\/(setup|data|js)\b|\.\w+$/.test(href)) return;
    if (S.route === 'home') {
      var sec = a.closest('.view section[aria-label]'), row = sec && sec.querySelector('.rowx');
      S.homeSpot = sec ? { label: sec.getAttribute('aria-label'), left: row ? row.scrollLeft : 0 } : null;
    }
    // From the People list to a person: remember where the list was scrolled to, so Back returns to the same spot.
    if (S.route === 'people' && /^\/person\//.test(href)) S.pplSpot = { url: location.pathname + location.search, y: window.pageYOffset };
    e.preventDefault(); go(href);
  });
  window.addEventListener('popstate', function () {
    // The home photo viewer adds a history step so Back closes it; that Back must not re-route the page.
    if (S.svClose) { var svc = S.svClose; S.svClose = null; svc(true); return; }
    S.popped = true;
    if (S.adminApi && S.route === 'admin' && S.lastPath && location.pathname !== S.lastPath && !S.adminApi.canLeave()) { history.pushState(null, '', S.lastPath); return; }
    parseRoute();
  });
  window.addEventListener('hashchange', function () { if (legacyHashToPath((location.hash || '').slice(1))) parseRoute(); });
  // Keep the address bar on the canonical /movie/<title-year> once the catalogue is in.
  function canonicalizeTitleUrl(m) {
    var want = movieUrl(m) + (S.tvSeasonPage && isTv(m) && tvSeasons(m).some(function (x) { return x.n === S.tvSeasonPage; }) ? '/season-' + S.tvSeasonPage : '');
    if (S.route === 'title' && location.pathname !== want) { history.replaceState(null, '', want); S.param = movieSlug(m); S.lastDrawn = S.route + ':' + S.param; }
  }

  // ---------- render scheduling ----------
  var raf = null;
  function render(force) {
    ratedCleanup();
    if (!force) {
      var a = document.activeElement;
      if (a && a.closest && a.closest('.view') && /^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName)) { S.pending = true; return; }
    }
    if (raf) return;
    raf = requestAnimationFrame(function () { raf = null; S.pending = false; fillNavCity(); draw(); fillNames(); });
  }
  setTimeout(function () { try { setupNotifications(); } catch (e) {} }, 0);
  // "Copy link" button in a built story page (before the app redraws it): copies the address in data-copy.
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-copy]'); if (b) { trk('share', { content_type: 'news', method: 'copy_link', placement: 'built' }); copyText(b.getAttribute('data-copy'), 'Link copied'); } });
  // Phones: a slim header (logo, search, account, menu). The menu opens the page links, and the City picker
  // move into it while the screen is phone-sized (the same elements, so everything that fills or reads them still works).
  (function () {
    var hdr = document.querySelector('header.nav'), btn = $('menuBtn'), nav = $('mainNav'), navr = document.querySelector('.navr');
    if (!hdr || !btn || !nav || !navr) return;
    var mq = window.matchMedia('(max-width: 760px)'), box = null;
    function place() {
      var ids = ['navCity'];
      if (mq.matches) {
        if (!box) { box = h('div', { class: 'navsels' }); nav.appendChild(box); }
        ids.forEach(function (id) { var l = document.querySelector('label[for="' + id + '"]'), el = $(id); if (l) box.appendChild(l); if (el) box.appendChild(el); });
      } else {
        if (box) ids.forEach(function (id) { var l = document.querySelector('label[for="' + id + '"]'), el = $(id); if (l) navr.insertBefore(l, btn); if (el) navr.insertBefore(el, btn); });
        setOpen(false);
      }
    }
    function setOpen(on) {
      hdr.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on));
      btn.setAttribute('aria-label', on ? 'Close menu' : 'Menu');
    }
    btn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(!hdr.classList.contains('open')); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('click', function (e) { if (hdr.classList.contains('open') && !hdr.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && hdr.classList.contains('open')) { setOpen(false); btn.focus(); } });
    window.addEventListener('popstate', function () { setOpen(false); });
    if (mq.addEventListener) mq.addEventListener('change', place); else if (mq.addListener) mq.addListener(place);
    place();
  })();
  (function () { var sel = $('navCity'); if (sel) sel.addEventListener('change', function () { setCity(sel.value); }); })();
  document.addEventListener('focusout', function () { setTimeout(function () { if (S.pending) render(); }, 0); });

  // Back on the home page after opening a title from one of its rows: return to that row, scrolled as it was.
  function restoreHomeSpot() {
    var spot = S.homeSpot; if (!spot) return;
    var sec = Array.prototype.filter.call(document.querySelectorAll('#view-home section[aria-label]'), function (x) { return x.getAttribute('aria-label') === spot.label; })[0];
    if (!sec) return;
    var row = sec.querySelector('.rowx'); if (row) row.scrollLeft = spot.left;
    var off = 16;
    var put = function () { window.scrollTo(0, Math.max(0, sec.getBoundingClientRect().top + window.pageYOffset - off)); if (row) row.scrollLeft = spot.left; };
    put(); setTimeout(put, 60); setTimeout(put, 400);
  }
  // While only the core part of the catalogue is in (everything except Older releases), only the home page draws from
  // it; other pages wait for the rest so "not found" and counts are never decided on part of the data.
  // A title page found in the core part draws at once too; the rest is fetched once the page is idle.
  function syncLoaded() {
    // (While only a title page's seed is in, the home page waits for the catalogue; its own seed draws just the hero.)
    var early = (S.route === 'home' && (!S.seedOnly || S.seedKind === 'home')) || (S.route === 'title' && !!S.hasCat && !!findMovie(S.param));
    S.loaded = !!S.hasCat && (!S.partial || early);
    if (S.partial && S.kickOlder) { if (!early) S.kickOlder(); else if (S.route === 'title' && !S.seedOnly) idleKick(); }
  }
  function idleKick() { if (idleKick.on) return; idleKick.on = 1; var k = function () { if (S.kickOlder) S.kickOlder(); }; if (window.requestIdleCallback) requestIdleCallback(k, { timeout: 4000 }); else setTimeout(k, 3000); }
  function draw() {
    syncLoaded();
    // Keep each horizontal row's scroll position (and keyboard focus) across re-renders of the same page.
    var here = S.route + ':' + (S.param || ''), keep = {}, focusKey = null;
    if (S.lastDrawn === here) {
      document.querySelectorAll('.view .rowx').forEach(function (r) {
        var s = r.closest('section'); if (s && s.getAttribute('aria-label')) keep[s.getAttribute('aria-label')] = r.scrollLeft;
      });
      var a = document.activeElement;
      if (a && a.classList && a.classList.contains('addl')) {
        var sec = a.closest('section'), pc = a.closest('.pc');
        if (sec && pc) focusKey = [sec.getAttribute('aria-label'), Array.prototype.indexOf.call(pc.parentNode.children, pc)];
      }
    }
    S.sameDraw = S.lastDrawn === here; S.lastDrawn = here;
    if (S.route === 'home') { drawHome(); if (S.restoreHome) { S.restoreHome = false; restoreHomeSpot(); } }
    else if (S.route === 'title') drawTitle();
    else if (S.route === 'list') drawList();
    else if (S.route === 'tonight') drawTonight();
    else if (S.route === 'ottdates') drawOttDates();
    else if (S.route === 'browse') drawBrowse();
    else if (S.route === 'movies') drawCatalog('movies');
    else if (S.route === 'tvshows') drawCatalog('tv');
    else if (S.route === 'person') drawPerson();
    else if (S.route === 'people') drawPeople();
    else if (S.route === 'genre') drawGenre();
    else if (S.route === 'year') drawYear();
    else if (S.route === 'awards') drawAwards();
    else if (S.route === 'category') drawCategory();
    else if (S.route === 'vids') drawVids();
    else if (S.route === 'video') drawVideo();
    else if (S.route === 'notfound') drawNotFound();
    else if (S.route === 'about') drawAbout();
    else if (S.route === 'news') drawNews();
    else if (S.route === 'lists') drawLists();
    else if (S.route === 'privacy') drawAbout('privacy');
    else if (S.route === 'terms') drawAbout('terms');
    else if (S.route === 'contact') drawContact();
    applyAdsRule();
    if (Object.keys(keep).length) {
      document.querySelectorAll('.view .rowx').forEach(function (r) {
        var s = r.closest('section'), k = s && s.getAttribute('aria-label');
        if (k && keep[k] != null) r.scrollLeft = keep[k];
      });
    }
    if (focusKey) {
      document.querySelectorAll('.view section.sect').forEach(function (s) {
        if (s.getAttribute('aria-label') !== focusKey[0]) return;
        var row = s.querySelector('.rowx'), pc = row && row.children[Math.min(focusKey[1], row.children.length - 1)];
        var b = pc && pc.querySelector('.addl'); if (b) b.focus({ preventScroll: true });
      });
    }
  }

  // ---------- components ----------
  // Streaming service tile, bottom right of a poster: the service's own logo where we have one (rehosted on Cloudinary: Netflix,
  // JioHotstar, SonyLIV, Prime Video, ZEE5, Apple TV, YuppTV and Vi Movies icons from provider-static.plex.tv, supplied by the owner; Sun NXT, aha, Hoichoi, ALTT, MX Player, Eros Now, TVFPlay, Addatimes, Viu, Hungama and Binge icons supplied by the owner and
  // kept in app/plat/; the rest public-domain files from Wikimedia Commons; the logos stay their owners' trademarks), else its short name on its colour.
  var PLAT = [[/netflix/i, 'Netflix', '#B20710', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278115/spekvxajic0oi9ol4afr.svg'], [/prime|amazon prime/i, 'Prime', '#0F79AF', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795280078/ac5gnb40dhij723apdsq.svg'], [/mini ?tv/i, 'miniTV', '#2B2F3D', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795277618/favq4myki6jl5iygkxdk.png'],
    [/mx player/i, 'MX', '#1E5BD7', '/app/plat/mx-player.png'], [/hotstar/i, 'Hotstar', '#0C1E5B', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278113/zfybbia3pipljitcb1wl.svg'], [/jiocinema/i, 'JioCinema', '#C2185B', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278113/zfybbia3pipljitcb1wl.svg', 'now on JioHotstar'], [/zee5/i, 'ZEE5', '#5B2A86', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795280075/ya5lndxvqdeaszeon5j6.svg'],
    [/sony ?liv/i, 'SonyLIV', '#1F1F1F', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278117/vybazqeucxvmpipazla0.svg'], [/hoichoi/i, 'hoichoi', '#C0392B', '/app/plat/hoichoi.png'], [/altt/i, 'ALTT', '#7A1F3D', '/app/plat/altt.png'], [/sun ?nxt/i, 'Sun NXT', '#D35400', '/app/plat/sun-nxt.png'],
    [/\baha\b/i, 'aha', '#E65100', '/app/plat/aha.png'], [/youtube/i, 'YouTube', '#C4302B', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795277562/hbr6zyrvtrw6u2lphsjz.png'], [/eros/i, 'Eros', '#2B2F3D', '/app/plat/eros-now.png'], [/viu/i, 'Viu', '#B8860B', '/app/plat/viu.png'], [/apple ?tv|itunes/i, 'Apple TV', '#000000', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795280070/ijn0w6xe9tyivzfddetv.svg'], [/yupp/i, 'YuppTV', '#000000', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795280072/ohxewc8wkm8co4j90ceo.svg'],
    [/\bvi movies|vi movies/i, 'Vi Movies', '#E4002B', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795280073/lf3wglbbvsvr9cqtv51a.svg'], [/tvf/i, 'TVFPlay', '#E0A82E', '/app/plat/tvfplay.png'], [/addatimes/i, 'Addatimes', '#E53935', '/app/plat/addatimes.png'], [/hungama/i, 'Hungama', '#111827', '/app/plat/hungama.png'],
    [/^binge$/i, 'Binge', '#5B2A86', '/app/plat/binge.png'], [/voot/i, 'Voot', '#5B2A86', 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278113/zfybbia3pipljitcb1wl.svg', 'now on JioHotstar'],
    [/tata play binge/i, 'Tata Play Binge', '#24003F', '/app/plat/tata-play-binge.png'], [/xstream|airtel/i, 'Xstream Play', '#8B0000', '/app/plat/airtel-xstream-play.png'],
    [/shemaroo/i, 'ShemarooMe', '#0B0A0F', '/app/plat/shemaroome.png'], [/chaupal/i, 'Chaupal', '#E8214B', '/app/plat/chaupal.png'], [/manorama ?max/i, 'ManoramaMAX', '#1A0F4A', '/app/plat/manoramamax.png'],
    [/sony sab|^sab tv$/i, 'Sony SAB', '#E04A0F', '/app/plat/sony-sab.png'], [/sony entertainment|^sony tv$|^set$/i, 'Sony TV', '#1B0F2E', '/app/plat/sony-tv.png'],
    [/star ?plus/i, 'StarPlus', '#FFFFFF', '/app/plat/starplus.png'], [/star bharat/i, 'Star Bharat', '#2A1A5E', '/app/plat/star-bharat.png'],
    [/^&\s?tv$|^and tv$/i, '&TV', '#E0157A', '/app/plat/and-tv.png'], [/disney channel/i, 'Disney Channel', '#7A3FD0', '/app/plat/disney-channel.png']];
  // TV shows (logoOnly) get a tile only when one of their platforms has a logo, so TV channels get none.
  // soon: a film going straight to streaming that isn't out yet ("Coming to Netflix" rather than "On Netflix").
  function platBadge(p, logoOnly, soon) {
    var parts = String(p).split('/').map(function (x) { return x.trim(); }), first = parts[0], hit = PLAT.filter(function (x) { return x[0].test(first); })[0];
    var on = soon ? 'Coming to ' : 'On ';
    if (logoOnly) {
      hit = null;
      parts.some(function (part) { hit = PLAT.filter(function (x) { return x[3] && x[0].test(part); })[0] || null; return !!hit; });
      if (!hit) return null;
    }
    var label = hit ? hit[1] : (first.length > 9 ? first.split(/\s+/)[0] : first);
    var say = on + p + (hit && hit[4] && !/\bnow\b/i.test(p) ? ', ' + hit[4] : '');
    if (hit && hit[3]) return h('span', { class: 'plat logo' + (hit[1] === 'miniTV' ? ' wide' : ''), title: say, role: 'img', 'aria-label': say }, [h('img', { src: hit[3], alt: '', width: 32, height: 32, loading: 'lazy', decoding: 'async' })]);
    return h('span', { class: 'plat', title: on + p, 'aria-label': on + p, style: 'background:' + (hit ? hit[2] : 'rgba(11,10,15,.88)'), text: label });
  }

  // Small inline logo for a button; null if the platform has no logo on file.
  // What visitors see for Now playing, e.g. "Theatres only", "On Netflix", "Direct to OTT"
  function npLabel(m) {
    var d = m.data, np = nowPlayingOf(d), up = d.releaseDate && d.releaseDate > npToday();
    if (!np) return '';
    if (np === 'theatres') return up ? 'Theatrical release' : 'Theatres only';
    if (np === 'out') return 'Out of theatres';
    if (np === 'direct') return 'Direct to OTT';
    return up ? '' : d.platform ? 'On ' + d.platform : 'Now on OTT';
  }
  function platLogo(p) {
    if (!p) return null;
    var hit = null;
    String(p).split('/').some(function (part) { hit = PLAT.filter(function (x) { return x[3] && x[0].test(part.trim()); })[0] || null; return !!hit; });
    return hit ? h('img', { class: 'ctalogo', src: hit[3], alt: '', width: 18, height: 18, loading: 'lazy', decoding: 'async' }) : null;
  }

  // Book tickets / Watch now, switched on or off per page in Admin > Buttons (settings/buttons). Missing = shown.
  function btnPlace() {
    return S.route === 'home' ? 'home' : S.route === 'browse' ? (S.browse && S.browse.landing ? 'lang' : 'browse') : S.route === 'movies' || S.route === 'tvshows' ? 'browse' : S.route === 'list' ? 'mylist' : S.route === 'title' ? 'title' : '';
  }
  function btnOn(place, kind) {
    var b = S.buttons || window.RS_BTNS || {}, p = place && b[place];
    return !(p && p[kind] === false);
  }
  // Days to go for a dated upcoming film: Tomorrow, In 12 days (up to 99 days; past that the date badge says enough).
  function dueLabel(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate || '')) return '';
    var n = Math.round((new Date(d.releaseDate + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5);
    return n <= 0 ? 'Out today' : n === 1 ? 'Tomorrow' : n < 100 ? 'In ' + n + ' days' : '';
  }
  // The first listed actor (crew left out); with no cast yet, the first genre.
  function upLead(d) {
    var c = (d.cast || []).filter(function (x) { return x && x.name && !CREW_RE.test(x.role || ''); })[0];
    return c ? c.name : String(d.genre || '').split(/,/)[0].trim();
  }
  // Coming soon icon row, laid out like the verdict icons: Trailer, Remind me, Not for me; Tickets first when bookings open.
  // The word pops up on hover or keyboard focus; each tap confirms with a toast.
  function upRow(m) {
    var d = m.data, t = d.title;
    var tip = function (x) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: x }); };
    var tr = vidItems(m).filter(function (x) { return x.cat === 'trailers' && (x.yt || x.clip); })[0] || null;
    var trB = h('button', { type: 'button', class: 'qb tr' + (tr ? '' : ' off'), 'aria-disabled': tr ? null : 'true',
      'aria-label': tr ? 'Play the trailer of ' + t : 'No trailer for ' + t + ' yet',
      on: { click: function (e) { e.preventDefault(); if (tr) openTrailerOverlay(m, tr, trB, titleQueue(m, tr)); else toast('No trailer for ' + t + ' yet'); } } },
      [icon('play', 18), tip(tr ? 'Trailer' : 'No trailer yet')]);
    // Bookings open: Tickets first, so four icons (Tickets · Trailer · Remind me · Not for me).
    var tk = btnOn(btnPlace(), 'book') ? bookBtn(m, 'qb tk') : null;
    if (tk) { tk.textContent = ''; tk.appendChild(icon('ticket', 18)); tk.appendChild(tip('Tickets')); }
    var rem = hasReminder(m.id);
    var mid = h('button', { type: 'button', class: 'qb rm' + (rem ? ' on' : ''), 'aria-pressed': String(rem),
        'aria-label': rem ? 'Reminder set for ' + t + '. Tap to turn it off' : 'Remind me when ' + t + ' releases',
        on: { click: function () { toggleRemind(m.id); } } }, [icon('bell', 18), tip(rem ? 'Reminder set' : 'Remind me')]);
    var no = isNope(m.id);
    var skB = h('button', { type: 'button', class: 'qb sk' + (no ? ' on' : ''), 'aria-pressed': String(no),
      'aria-label': no ? t + ' is marked Not for me. Tap to clear' : 'Not for me: ' + t,
      on: { click: function () { notForMe(m); } } }, [icon('skip', 18), tip('Not for me')]);
    return h('div', { class: 'qv icons up' + (tk ? ' c4' : ''), role: 'group', 'aria-label': 'Your plan for ' + t }, [tk, trB, mid, skB]);
  }
  // Admin only: where a title was released (Admin → Basics → "Released in"), as a small flag on Browse and Movies
  // cards. Visitors never see it. Values come from the catalogue, live admin reads (S.relAdmin) and unpublished titles.
  var REL_ICON = {
    'US only': '<svg viewBox="0 0 30 20" width="22" height="15" aria-hidden="true"><rect width="30" height="20" fill="#fff"/><g fill="#B22234"><rect y="0" width="30" height="1.54"/><rect y="3.08" width="30" height="1.54"/><rect y="6.15" width="30" height="1.54"/><rect y="9.23" width="30" height="1.54"/><rect y="12.31" width="30" height="1.54"/><rect y="15.38" width="30" height="1.54"/><rect y="18.46" width="30" height="1.54"/></g><rect width="13" height="10.77" fill="#3C3B6E"/><g fill="#fff"><circle cx="2.2" cy="2" r=".6"/><circle cx="5.4" cy="2" r=".6"/><circle cx="8.6" cy="2" r=".6"/><circle cx="11" cy="2" r=".6"/><circle cx="3.8" cy="4.3" r=".6"/><circle cx="7" cy="4.3" r=".6"/><circle cx="10.2" cy="4.3" r=".6"/><circle cx="2.2" cy="6.6" r=".6"/><circle cx="5.4" cy="6.6" r=".6"/><circle cx="8.6" cy="6.6" r=".6"/><circle cx="11" cy="6.6" r=".6"/><circle cx="3.8" cy="8.9" r=".6"/><circle cx="7" cy="8.9" r=".6"/><circle cx="10.2" cy="8.9" r=".6"/></g></svg>',
    'India only': '<svg viewBox="0 0 30 20" width="22" height="15" aria-hidden="true"><rect width="30" height="6.67" fill="#FF9933"/><rect y="6.67" width="30" height="6.67" fill="#fff"/><rect y="13.33" width="30" height="6.67" fill="#138808"/><circle cx="15" cy="10" r="2.6" fill="none" stroke="#000080" stroke-width=".6"/><circle cx="15" cy="10" r=".55" fill="#000080"/><g stroke="#000080" stroke-width=".25"><line x1="15" y1="7.4" x2="15" y2="12.6"/><line x1="12.4" y1="10" x2="17.6" y2="10"/><line x1="13.16" y1="8.16" x2="16.84" y2="11.84"/><line x1="16.84" y1="8.16" x2="13.16" y2="11.84"/></g></svg>',
    'Worldwide': '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="#5EC8F2" stroke-width="1.8"><circle cx="12" cy="12" r="9.2" fill="#0B3A55"/><path d="M2.8 12h18.4M12 2.8c2.6 2.6 3.9 5.7 3.9 9.2s-1.3 6.6-3.9 9.2M12 2.8C9.4 5.4 8.1 8.5 8.1 12s1.3 6.6 3.9 9.2"/></svg>'
  };
  function relBadge(m) {
    if (!seeN() || (S.route !== 'browse' && S.route !== 'movies')) return null;
    var v = (S.relAdmin && S.relAdmin[m.id]) || m.data.releasedIn;
    if (!REL_ICON[v]) return null;
    var el = h('span', { class: 'relflag', title: 'Released in: ' + v + ' (only admins see this)', role: 'img', 'aria-label': 'Released in: ' + v });
    el.innerHTML = REL_ICON[v];
    return el;
  }
  function posterCard(m, opts) {
    opts = opts || {};
    var bpl = btnPlace();
    // Cards never link out to a streaming service (no Watch now button, no service icon in the icon row). The service logo tile on the
    // poster stays; the link itself lives on the title's own page, so visitors open the page first.
    if ((opts.book && !btnOn(bpl, 'book')) || opts.stream) {
      var o2 = {}; Object.keys(opts).forEach(function (k) { o2[k] = opts[k]; });
      if (!btnOn(bpl, 'book')) o2.book = false;
      o2.stream = false;
      opts = o2;
    }
    var d = m.data, sc = score(m.id), img = !!safeUrl(d.posterUrl);
    var top;
    if (opts.dateBadge && !d.releaseDate && !released(m)) {
      top = h('span', { class: 'datebadge tba', title: 'Release date not announced yet' }, [h('b', { text: 'TBA' }), h('small', { text: 'DATE' })]);
    } else if (opts.dateBadge && d.releaseDate) {
      var p = d.releaseDate.split('-');
      top = h('span', { class: 'datebadge' }, [h('b', { text: String(+p[2]) }), h('small', { text: MONTHS[+p[1] - 1].toUpperCase() })]);
    } else {
      var bt = badgeText(m, sc, opts.noNew, opts.ottNew || streamingPage());
      if (bt) top = h('span', { class: 'badge' }, [h('i'), bt]);
    }
    var meta = isTv(m) ? [d.platform || 'TV', tvYears(d)].filter(Boolean).join(' · ') : isOtt(m) ? (d.platform || 'OTT') + (streamDate(d) ? ' · ' + fmtDate(streamDate(d)) : '') : langTag(d) + ' · ' + (d.genre || fmtDate(d.releaseDate));
    // Coming soon cards (upIcons): lead actor · language, a days-to-go pill and the Trailer / Remind me / Not for me icons (Tickets first when bookings open).
    var up = !!opts.upIcons && !isTv(m) && !released(m), due = up ? dueLabel(d) : '';
    if (up) meta = [upLead(d), langTag(d)].filter(Boolean).join(' · ');
    if (opts.ottMeta) meta = opts.ottMeta(m);
    var on = inList(m.id), pa = artLazy(m, 'poster');
    var kids = [
      h('div', { class: 'pw' }, [
        h('a', { class: 'pa art', href: movieUrl(m), style: pa.style, 'data-bg': pa.bg, 'aria-label': d.title }, [
          h('span', { class: 'pfade' }), h('span', { class: 'ptitle', 'aria-hidden': 'true', text: d.title }), top,
          d.platform && (isOtt(m) || isTv(m) || onOttNow(m)) ? platBadge(d.platform, isTv(m)) : directSoon(m) ? platBadge(d.platform, false, true) : null,
          // Now playing pill (left out for "Now on OTT" when the platform logo already says it)
          up ? (due ? h('span', { class: 'nppill duepill', text: due }) : null)
            : npLabel(m) && !(nowPlayingOf(d) === 'ott' && d.platform) && !(opts.inTheatresList && nowPlayingOf(d) === 'theatres') ? h('span', { class: 'nppill', text: npLabel(m) }) : null,
          relBadge(m)
        ]),
        cornerBtn(m)
      ]),
      h('a', { class: 'nm', href: movieUrl(m), text: d.title, tabindex: '-1' }),
      h('span', { class: 'mt', text: meta, title: meta })
    ];
    var tagTxt = opts.tagFor ? opts.tagFor(m) : opts.tag;
    if (tagTxt) kids.push(h('span', { class: 'pctag' + (opts.tagClass ? ' ' + opts.tagClass : ''), text: tagTxt, title: tagTxt }));
    if (up) { kids.push(upRow(m)); return h('div', { class: 'pc' + (img ? ' img' : ''), 'data-id': m.id }, kids); }
    // My Watchlist (not out yet) and Release reminders: the Coming soon icons (Trailer, Remind me, Not for me; Tickets first when bookings open), films and series.
    if (opts.upRowOnly && (!released(m) || opts.upRowAll)) { kids.push(upRow(m)); return h('div', { class: 'pc' + (img ? ' img' : ''), 'data-id': m.id }, kids); }
    var cta = opts.stream && safeUrl(d.platformUrl) ? h('a', { class: 'btn small cta watch', href: d.platformUrl, target: '_blank', rel: 'noopener', 'aria-label': 'Watch now' + (d.platform ? ' on ' + d.platform : '') }, [platLogo(d.platform), h('span', { text: 'Watch now' })]) : opts.book ? bookBtn(m, 'btn small cta book') : null;
    // Browse In theatres cards carry Tickets inside their icon row instead of a Book tickets button.
    if (cta && opts.seenIcons && released(m) && !isTv(m) && !(opts.stream && safeUrl(d.platformUrl))) cta = null;
    // Home In theatres: Tickets is an icon in the row (as on Browse › In theatres) instead of a Book tickets button.
    if (cta && opts.seen3 && opts.book && released(m) && !isTv(m)) cta = null;
    // Streaming cards (one rule): the service's logo is the first icon in the row instead of a Watch on … button.
    var ottIco = (opts.seen3 || opts.wlVerdict) && opts.stream && released(m) && cta && safeUrl(d.platformUrl);
    if (ottIco) cta = null;
    // The MoodnFlix verdict (Watch in theatres / Wait for OTT / Skip it) is shown on the title page only, not on cards.
    if (cta) kids.push(cta);
    if (opts.rate && !cta && released(m)) {
      kids.push(rateBox(m, 'ask'));
    }
    // Browse › In theatres: the same icons as the home In theatres row (Seen · Trailer · Not for me; Tickets first while bookings are open).
    if (opts.seenIcons && released(m) && !isTv(m)) kids.push(rateBox(m, 'n2t'));
    if (opts.seen3 && released(m)) kids.push(rateBox(m, opts.book ? 'n2t' : ottIco ? 'n2w' : 'n2'));
    if (opts.seenRate) kids.push(seenRateBox(m));
    if (opts.nopeOnly) kids.push(nopeRow(m));
    if (opts.wlVerdict && released(m)) kids.push(wlVerdictBox(m, !!ottIco));
    if (opts.myVerdict) {
      var mv = myVerdict(m.id), ml = mv && vset(m).filter(function (x) { return x[0] === mv; })[0];
      if (ml) kids.push(h('span', { class: 'vtag myv', style: 'background:' + VCOL[mv], text: 'Your verdict: ' + ml[1] }));
    }
    // A Book tickets button replaces the reminder (advance booking is open).
    if (opts.remind && !(cta && opts.book && !(opts.stream && safeUrl(d.platformUrl)))) kids.push(h('button', { type: 'button', class: 'btn small rem' + (hasReminder(m.id) ? ' on' : ''), 'aria-pressed': String(hasReminder(m.id)),
      title: hasReminder(m.id) ? 'Tap to cancel the reminder' : 'Get a reminder on release day',
      text: hasReminder(m.id) ? 'Reminder set' : 'Remind me', on: { click: function () { toggleRemind(m.id); } } }));
    return h('div', { class: 'pc' + (img ? ' img' : ''), 'data-id': m.id }, kids);
  }
  var HOME_MAX = 20;
  function seeAll(href) { return h('span', { class: 'sub' }, [h('a', { href: href, text: 'See all' })]); }
  // "More like what you love" (home): a taste profile built from your whole watchlist and your verdicts.
  // Watchlist titles count 1, Theatre / Must watch 1.5, OTT / Watch 0.5, Skip -1 (pushes those genres and people down).
  // A pick needs a real link to one title you saved or liked: a shared actor or director, or two shared genres that aren't
  // broad ones (drama, action, comedy…). Language only filters (it must share one with your titles); it adds nothing to the score.
  // Scored on genre (3) and shared people (2 each, up to 3), plus 1 if it's out in the last two years, in theatres or streaming now.
  // Titles without a poster go to the end. At most 3 cards per saved title, 20 in all; the row hides below 6.
  var BROAD_GENRES = { drama: 1, action: 1, comedy: 1, romance: 1, romantic: 1, family: 1, thriller: 1, film: 1, series: 1, show: 1, entertainer: 1, masala: 1 };
  function tasteFeatures(m) {
    var d = m.data, g = {}, l = {}, p = {};
    String(d.genre || '').toLowerCase().split(/[^a-z-]+/).forEach(function (t) { if (t.length > 2 && t !== 'and') g[t] = 1; });
    langsOf(d).forEach(function (x) { l[x.toLowerCase()] = 1; });
    var actors = 0;
    (d.cast || []).forEach(function (c) {
      if (!c || !c.name) return; var k = personSlug(c.name); if (!k) return;
      if (/director/i.test(c.role || '')) p[k] = 1;
      else if (!CREW_RE.test(c.role || '') && actors < 6) { actors++; p[k] = 1; }
    });
    return { g: g, l: l, p: p };
  }
  // Once the row has been shown, it stays put for the session: saving one of its picks to your list doesn't pull the
  // card out or reshuffle the row (the watchlist it was built from is held until the page reloads).
  var mlShown = Object.create(null), mlWatch = null, mlVerd = null;
  function becauseListSection() {
    if ((mlWatch && mlWatch.uid !== S.uid) || (mlVerd && mlVerd.uid !== S.uid)) { mlWatch = null; mlVerd = null; mlShown = Object.create(null); }
    var wl = mlWatch || S.mine.watchlist || [];
    if (!S.uid && !wl.length) return null;
    var seeds = {}, add = function (id, w, why) { if (!S.byId[id]) return; var s = seeds[id]; if (!s || Math.abs(w) > Math.abs(s.w)) seeds[id] = { w: w, why: why }; };
    wl.forEach(function (id) { add(id, 1, 'saved'); });
    // Verdicts given this visit (from the row's own buttons, say) don't reshuffle the row either: it uses the ones from when it was first shown.
    var vv = mlVerd || (S.uid && S.verdicts[S.uid] ? S.verdicts[S.uid].v || {} : {});
    var ck = wl.join(',') + '|' + JSON.stringify(vv) + '|' + S.movies.length;
    if (becauseListSection.ck === ck) return becauseListSection.draw();
    Object.keys(vv).forEach(function (id) { var x = vv[id]; add(id, x === 'a' ? 1.5 : x === 'b' ? 0.5 : -1, x === 'c' ? 'skip' : 'rated'); });
    var ids = Object.keys(seeds), W = 0, pg = {}, pl = {}, pp = {}, feat = {};
    ids.forEach(function (id) {
      var s = seeds[id], f = feat[id] = tasteFeatures(S.byId[id]); if (s.w > 0) W += s.w;
      Object.keys(f.g).forEach(function (k) { pg[k] = (pg[k] || 0) + s.w; });
      Object.keys(f.l).forEach(function (k) { pl[k] = (pl[k] || 0) + s.w; });
      Object.keys(f.p).forEach(function (k) { pp[k] = (pp[k] || 0) + s.w; });
    });
    if (!W) return null;
    var myLangs = {}; ids.forEach(function (id) { if (seeds[id].w > 0) Object.keys(feat[id].l).forEach(function (k) { myLangs[k] = 1; }); });
    var scored = [];
    S.movies.forEach(function (m) {
      if (seeds[m.id] || (inList(m.id) && !mlShown[m.id]) || vv[m.id] || m.data.published === false) return;
      var f = tasteFeatures(m), gs = 0, ps = 0, gk = Object.keys(f.g), pk = Object.keys(f.p);
      if (!Object.keys(f.l).some(function (k) { return myLangs[k]; })) return;
      gk.forEach(function (k) { gs += (pg[k] || 0) / W; });
      if (gk.length) gs = gs / Math.sqrt(gk.length);
      pk.forEach(function (k) { ps += pp[k] || 0; });
      ps = Math.max(-3, Math.min(3, ps));
      if (gs <= 0 && ps <= 0) return;
      var np = nowPlayingOf(m.data), now = np === 'theatres' || np === 'ott' || m.data.section === 'In theatres' || m.data.section === 'On OTT';
      var rd = String(m.data.releaseDate || ''), recent = released(m) && rd && daysSince(rd) <= 730;
      var w = gs * 3 + ps * 2 + (now || recent ? 1 : 0);
      if (w > 1) scored.push({ m: m, w: w, f: f, art: !!safeUrl(m.data.posterUrl) });
    });
    scored.sort(function (a, b) { return (b.art - a.art) || b.w - a.w || (b.m.data.releaseDate || '').localeCompare(a.m.data.releaseDate || ''); });
    var pos = ids.filter(function (id) { return seeds[id].w > 0; }), per = {}, out = [], why = {};
    // 40 picks: the row shows 20; the rest stand by for cards marked "Not for me".
    for (var i = 0; i < scored.length && out.length < 40 && i < 400; i++) {
      var o = scored[i], best = null, bw = 0;
      pos.forEach(function (id) {
        var f = feat[id], sw = 0, people = 0, sharp = 0;
        Object.keys(o.f.p).forEach(function (k) { if (f.p[k]) { sw += 2; people++; } });
        Object.keys(o.f.g).forEach(function (k) { if (f.g[k]) { sw += 1; if (!BROAD_GENRES[k]) sharp++; } });
        if (!people && sharp < 2) return;
        sw *= seeds[id].w;
        if (sw > bw) { bw = sw; best = id; }
      });
      if (!best || (per[best] || 0) >= 3) continue;
      per[best] = (per[best] || 0) + 1; out.push(o.m);
      why[o.m.id] = (vv[best] === 'a' ? 'Because you loved ' : seeds[best].why === 'rated' ? 'Because you rated ' : 'Because you saved ') + S.byId[best].data.title;
    }
    becauseListSection.ck = ck;
    becauseListSection.draw = function () {
      // Left out: "Not for me" (Tonight) and "Haven't seen" on this row's cards (we said we won't ask about them here again).
      var keep = S.nopeKeep || {}, nope = tnNope().filter(function (id) { return !keep[id]; }), fits = function (m) { var un = rateUnseen(); return S.byId[m.id] && nope.indexOf(m.id) === -1 && un.indexOf(m.id) === -1 && (!inList(m.id) || mlShown[m.id]); };
      var list = out.filter(fits).slice(0, 20);
      if (list.length < 6) return null;
      var opts = { noNew: true, rate: true, tagFor: function (m) { return why[m.id]; } };
      S.rateRows = S.rateRows || {};
      S.rateRows['More like what you love'] = { opts: opts, next: function (shown) {
        var n = out.filter(function (m) { return fits(m) && !inList(m.id) && !myVerdict(m.id) && shown.indexOf(m.id) === -1; })[0];
        if (n) mlShown[n.id] = 1; return n;
      } };
      list.forEach(function (m) { mlShown[m.id] = 1; }); if (!mlWatch) { mlWatch = (S.mine.watchlist || []).slice(); mlWatch.uid = S.uid; }
      if (!mlVerd && S.uid && S.verdictsIn) { mlVerd = clone(vv); mlVerd.uid = S.uid; }
      var sec = rowSection('More like what you love', list, opts, h('span', { class: 'sub', text: 'Picked from your watchlist and verdicts' }));
      if (sec) sec.id = 'becauselist';
      return sec;
    };
    return becauseListSection.draw();
  }
  // ---------- Tonight: three picks for right now ----------
  // My apps: the streaming apps a viewer pays for. Kept on this device, and in the profile doc when signed in.
  var TN_APPS = [['Netflix', /netflix/i], ['Prime Video', /prime video|amazon prime/i], ['JioHotstar', /hotstar|jiocinema|voot/i], ['ZEE5', /zee5/i],
    ['SonyLIV', /sony ?liv/i], ['aha', /\baha\b/i], ['Sun NXT', /sun ?nxt/i], ['ManoramaMAX', /manorama ?max/i], ['Hoichoi', /hoichoi/i],
    ['MX Player', /mx player/i], ['ALTT', /\baltt\b|altbalaji/i], ['YouTube', /youtube/i]];
  var TN_MOODS = [['thrill', 'Thrill', /thriller|crime|action|mystery|suspense|heist|spy|gangster|psychological|war/],
    ['laugh', 'Laugh', /comedy|satire|comic/], ['feel', 'Feel-good', /romantic|romance|family|musical|music|coming-of-age|feel-good|slice/],
    ['think', 'Think', /drama|political|social|biograph|historical|history|period|legal|documentary|sports?\b/],
    ['family', 'With family', /family|animated|animation|children|kids|devotional/], ['scare', 'Scare', /horror|supernatural/]];
  var TN_LANGS = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada'], TN_MORE_LANGS = ['Marathi', 'Bengali', 'Punjabi', 'Gujarati', 'English'];
  function myApps() {
    if (S.uid && Array.isArray(S.mine.apps)) return S.mine.apps.slice();
    try { var a = JSON.parse(localStorage.getItem('rs_apps') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function setApps(list) {
    try { localStorage.setItem('rs_apps', JSON.stringify(list)); } catch (e) {}
    if (S.uid && S.mineLoaded) { S.mine.apps = list.slice(); saveMine(null); }
  }
  function appsOf(d) { var p = String(d.platform || ''); return TN_APPS.filter(function (a) { return a[1].test(p); }).map(function (a) { return a[0]; }); }
  function runtimeMin(d) { var r = String(d.runtime || ''), hh = r.match(/(\d+)\s*h/i), mm = r.match(/(\d+)\s*m/i); var t = (hh ? +hh[1] * 60 : 0) + (mm ? +mm[1] : 0); if (!t && /^\d+$/.test(r)) t = +r; return t || 0; }
  function daysSince(iso) { if (!iso || iso.length < 10) return 9999; return Math.floor((Date.parse(today()) - Date.parse(iso.slice(0, 10))) / 864e5); }
  // State: answers persist on this device; titles passed over with "None of these" are only dropped for the session.
  var TN_RECENT_DAYS = 730, TN_ERAS = [['recent', 'Recent'], ['old', 'Older'], ['any', 'Any']];
  function tnState() {
    if (!S.tonight) {
      var saved = {}; try { saved = JSON.parse(localStorage.getItem('rs_tonight') || '{}') || {}; } catch (e) {}
      S.tonight = { where: saved.where === 'out' ? 'out' : 'home', time: saved.time === 'short' ? 'short' : 'any',
        era: saved.era === 'recent' || saved.era === 'old' ? saved.era : 'any',
        kind: saved.kind === 'movie' || saved.kind === 'tv' ? saved.kind : 'any',
        mood: TN_MOODS.some(function (x) { return x[0] === saved.mood; }) ? saved.mood : 'thrill',
        langs: Array.isArray(saved.langs) ? saved.langs : [], seen: [], step: 'ask', allLangs: false,
        // The 3 cards (title ids, null = no pick left), how often each slot has changed (drives the flip-in), the
        // shortlist (titles added with + tonight, at most 3) and titles marked seen this session.
        slots: null, n: [0, 0, 0], drawn: [0, 0, 0], pins: [], gone: [], rating: null, anim: {} };
    }
    return S.tonight;
  }
  function tnSave() { var t = S.tonight; try { localStorage.setItem('rs_tonight', JSON.stringify({ where: t.where, time: t.time, era: t.era, kind: t.kind, mood: t.mood, langs: t.langs })); } catch (e) {} }
  // Taste profile from the watchlist and verdicts (same weights as "More like what you love").
  function tasteModel() {
    var vv = S.uid && S.verdicts[S.uid] ? S.verdicts[S.uid].v || {} : {};
    var tb = tasteBias(), ck = (S.mine.watchlist || []).join(',') + '|' + JSON.stringify(vv) + '|' + S.movies.length + '|' + tb.sig;
    if (tasteModel.ck === ck) return tasteModel.m;
    var seeds = {}, add = function (id, w, why) { if (!S.byId[id]) return; var s = seeds[id]; if (!s || Math.abs(w) > Math.abs(s.w)) seeds[id] = { w: w, why: why }; };
    (S.mine.watchlist || []).forEach(function (id) { add(id, 1, 'saved'); });
    Object.keys(vv).forEach(function (id) { var x = vv[id]; add(id, x === 'a' ? 1.5 : x === 'b' ? 0.5 : -1, x === 'a' ? 'loved' : x === 'c' ? 'skip' : 'rated'); });
    var ids = Object.keys(seeds), W = 0, pg = {}, pl = {}, pp = {}, feat = {};
    ids.forEach(function (id) {
      var s = seeds[id], f = feat[id] = tasteFeatures(S.byId[id]); if (s.w > 0) W += s.w;
      Object.keys(f.g).forEach(function (k) { pg[k] = (pg[k] || 0) + s.w; });
      Object.keys(f.l).forEach(function (k) { pl[k] = (pl[k] || 0) + s.w; });
      Object.keys(f.p).forEach(function (k) { pp[k] = (pp[k] || 0) + s.w; });
    });
    Object.keys(tb.g).forEach(function (k) { pg[k] = (pg[k] || 0) + tb.g[k]; }); Object.keys(tb.l).forEach(function (k) { pl[k] = (pl[k] || 0) + 1; }); Object.keys(tb.p).forEach(function (k) { pp[k] = (pp[k] || 0) + tb.p[k]; }); W += tb.w;
    var pos = ids.filter(function (id) { return seeds[id].w > 0; });
    var model = {
      vv: vv,
      score: function (m) {
        if (!W) return 0;
        var f = tasteFeatures(m), gs = 0, ls = 0, ps = 0, gk = Object.keys(f.g);
        gk.forEach(function (k) { gs += (pg[k] || 0) / W; }); if (gk.length) gs = gs / Math.sqrt(gk.length);
        Object.keys(f.l).forEach(function (k) { ls = Math.max(ls, (pl[k] || 0) / W); });
        Object.keys(f.p).forEach(function (k) { ps += pp[k] || 0; });
        return gs * 3 + ls * 2 + Math.max(-3, Math.min(3, ps)) * 2;
      },
      // The saved or rated title this one is most like, when the link is real (a shared person, or two shared genres).
      reason: function (m) {
        var f = tasteFeatures(m), best = null, bw = 0;
        pos.forEach(function (id) {
          var g = feat[id], sp = 0, sg = 0;
          Object.keys(f.p).forEach(function (k) { if (g.p[k]) sp++; });
          Object.keys(f.g).forEach(function (k) { if (g.g[k]) sg++; });
          var sw = (sp * 2 + sg) * seeds[id].w; if ((sp || sg >= 2) && sw > bw) { bw = sw; best = id; }
        });
        if (!best) return '';
        return (seeds[best].why === 'loved' ? 'Because you loved ' : seeds[best].why === 'rated' ? 'Because you rated ' : 'Because you saved ') + S.byId[best].data.title;
      }
    };
    tasteModel.ck = ck; tasteModel.m = model;
    return model;
  }
  // "Not for me": titles a viewer never wants suggested. In the profile doc when signed in, else on this device.
  function tnNope() {
    var a = S.uid && S.mineLoaded ? (S.mine.nope || []) : []; try { a = a.concat(JSON.parse(localStorage.getItem('rs_nope') || '[]') || []); } catch (e) {}
    return a;
  }
  function tnAddNope(id) {
    if (S.uid && S.mineLoaded) { S.mine.nope = (S.mine.nope || []).filter(function (x) { return x !== id; }).concat([id]).slice(-500); saveMine(null); }
    else { try { var a = JSON.parse(localStorage.getItem('rs_nope') || '[]') || []; if (a.indexOf(id) === -1) a.push(id); localStorage.setItem('rs_nope', JSON.stringify(a.slice(-500))); } catch (e) {} }
  }
  function tnDelNope(id) {
    if (S.uid && S.mineLoaded && (S.mine.nope || []).indexOf(id) !== -1) { S.mine.nope = S.mine.nope.filter(function (x) { return x !== id; }); saveMine(null); }
    try { var a = JSON.parse(localStorage.getItem('rs_nope') || '[]') || []; if (a.indexOf(id) !== -1) localStorage.setItem('rs_nope', JSON.stringify(a.filter(function (x) { return x !== id; }))); } catch (e) {}
  }
  // "Not for me", one meaning everywhere (design board: "Not for me · one meaning everywhere"): never suggest this title.
  // It goes on the Not for me list (before and after release), its reminder goes off and it comes off My Watchlist; a title
  // not out yet also keeps "Not for me" as its plan, so the title page count stays right. Tapping it again clears it.
  // Cards marked this visit stay where they are (S.nopeKeep); from the next visit the suggestion rows leave them out.
  function isNope(id) { return tnNope().indexOf(id) !== -1 || myPlan(id) === 'c'; }
  function notForMe(m) {
    var id = m.id, t = m.data.title;
    var planOn = function () { if (!released(m) && S.uid && S.verdictsIn && !writing.v && myPlan(id) !== 'c') setPlan(id, 'c'); };
    var planOff = function () { if (S.uid && S.verdictsIn && !writing.v && myPlan(id) === 'c') setPlan(id, 'c'); };
    if (isNope(id)) {
      tnDelNope(id); planOff(); nopeRedraw(m);
      toast('Cleared Not for me for ' + t, function () { notForMe(m); });
      return;
    }
    S.nopeKeep = S.nopeKeep || {}; S.nopeKeep[id] = 1;
    var wasList = S.uid && S.mineLoaded && inList(id), wasRem = S.uid && S.mineLoaded && hasReminder(id);
    if (wasList) S.mine.watchlist = S.mine.watchlist.filter(function (x) { return x !== id; });
    if (wasRem) S.mine.reminders = S.mine.reminders.filter(function (x) { return x !== id; });
    tnAddNope(id); // saves the list (and the watchlist / reminder changes with it)
    planOn(); nopeRedraw(m, wasList);
    var what = [wasRem ? 'reminder off' : '', wasList ? 'taken off your watchlist' : ''].filter(Boolean).join(', ');
    toast(t + ': Not for me. ' + (what ? what.charAt(0).toUpperCase() + what.slice(1) : 'We won\u2019t suggest it again'), function () {
      tnDelNope(id); planOff();
      if (wasList && !inList(id)) S.mine.watchlist.push(id);
      if (wasRem && !hasReminder(id)) S.mine.reminders.push(id);
      if (wasList || wasRem) saveMine(null);
      nopeRedraw(m, wasList);
    });
  }
  // Home: a released title's icons are redrawn in place (rows keep their place on the page); elsewhere the page redraws.
  // A change to the watchlist redraws the page anyway (the home My List row shows it).
  function nopeRedraw(m, all) { if (S.route === 'home' && released(m) && !all) rateRefresh(m.id); else render(); }
  // My List › Not for me: the titles you've hidden, one ⊘ each (lit); tap it to bring the title back.
  function nopeRow(m) {
    return h('div', { class: 'qv icons up nfm', role: 'group', 'aria-label': 'Not for me' }, [
      h('button', { type: 'button', class: 'qb sk on', 'aria-pressed': 'true', 'aria-label': m.data.title + ' is marked Not for me. Tap to clear', on: { click: function () { notForMe(m); } } },
        [icon('skip', 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: 'Not for me · tap to clear' })])]);
  }
  // "Not tonight" in Your 3 for tonight: skipped for the rest of today only, on this device; tomorrow it can come back.
  function tnSkipped() {
    try { var o = JSON.parse(localStorage.getItem('rs_tnskip') || '{}') || {}; return o.d === today() && Array.isArray(o.ids) ? o.ids : []; } catch (e) { return []; }
  }
  function tnSkipToday(id) {
    try { var a = tnSkipped(); if (a.indexOf(id) === -1) a.push(id); localStorage.setItem('rs_tnskip', JSON.stringify({ d: today(), ids: a.slice(-200) })); } catch (e) {}
  }
  // "Movies or TV shows?" only applies at home (cinemas show films). TV shows have no "How much time?": episodes are short.
  function tnKind(t) { return t.where === 'out' ? 'any' : t.kind || 'any'; }
  function tnTime(t) { return tnKind(t) === 'tv' ? 'any' : t.time; }
  // The pool is asked for several times per draw (the 3 cards, "Show 3 more", empty slots): reuse it while nothing it depends on changed.
  var tnMemo = null;
  function tnPool(t) {
    var tm0 = tasteModel(), sig = [t.where, t.time, t.era, t.kind, t.mood, t.langs.join(','), t.pins.join(','), t.seen.join(','), t.gone.join(','), myApps().join(','), tnNope().concat(tnSkipped()).join(','), S.movies.length, (S.mine.watchlist || []).join(',')].join('|');
    var ix = scoreIndex();
    if (tnMemo && tnMemo.sig === sig && tnMemo.tm === tm0 && tnMemo.ix === ix && tnMemo.mv === S.movies && tnMemo.day === today()) return tnMemo.out;
    var out0 = tnPoolBuild(t);
    tnMemo = { sig: sig, tm: tm0, ix: ix, mv: S.movies, day: today(), out: out0 };
    return out0;
  }
  function tnPoolBuild(t) {
    var apps = myApps(), mood = TN_MOODS.filter(function (x) { return x[0] === t.mood; })[0], tm = tasteModel(), nope = tnNope().concat(tnSkipped());
    var out = [];
    S.movies.forEach(function (m) {
      var d = m.data, pinned = t.pins.indexOf(m.id) !== -1;
      if (d.published === false || !released(m) || (inList(m.id) && !pinned) || tm.vv[m.id] || (!pinned && (t.seen.indexOf(m.id) !== -1 || t.gone.indexOf(m.id) !== -1 || nope.indexOf(m.id) !== -1))) return;
      var np = nowPlayingOf(d), sec = npSection(d);
      if (t.where === 'out') { if (sec !== 'In theatres' && np !== 'theatres') return; }
      else {
        if (sec === 'In theatres' || np === 'theatres' || !d.platform) return;
        var mine = appsOf(d); if (apps.length && !mine.some(function (a) { return apps.indexOf(a) !== -1; })) return;
        var kind = tnKind(t);
        if ((kind === 'movie' && isTv(m)) || (kind === 'tv' && !isTv(m))) return;
        if (isTv(m) && tnTime(t) === 'short') return;
      }
      if (t.langs.length && !langsOf(d).some(function (l) { return t.langs.indexOf(l) !== -1; })) return;
      var g = String(d.genre || '').toLowerCase(), cert = String(d.certificate || '').toUpperCase();
      // Mood fit: how many of the title's genres match, with extra weight when its first (main) genre does.
      var gl = g.split(/,|\//).map(function (x) { return x.trim(); }).filter(Boolean), fit = gl.filter(function (x) { return mood[2].test(x); }).length;
      if (t.mood === 'family') { if (cert === 'A' || /horror|erotic|adult|crime/.test(g)) return; if (!fit && cert === 'U' && /comedy|fantasy|adventure/.test(g)) fit = 1; }
      if (!fit) return;
      var moodW = fit * 1.2 + (gl[0] && mood[2].test(gl[0]) ? 1.5 : 0);
      var rt = runtimeMin(d); if (tnTime(t) === 'short' && rt > 120) return;
      // "How new?" (at home only; cinemas are new by nature). Recent = first released in the last 2 years, Older = before that.
      var era = t.where === 'out' ? 'any' : t.era, made = daysSince(d.releaseDate);
      if (era === 'recent' && made > TN_RECENT_DAYS) return;
      if (era === 'old' && (made <= TN_RECENT_DAYS || made === 9999)) return;
      var sc = score(m.id), pct = shownPct(sc), age = daysSince(t.where === 'out' ? d.releaseDate : (d.ottReleaseDate || d.releaseDate));
      // Taste is capped so a viewer's saved and rated titles (often older films) can't outweigh how new a title is.
      // Newer titles get a bigger lift, and anything over five years old is pushed down.
      // Asking for older titles turns the recency lift off, so the best-liked fits come first.
      var taste = tm.score(m), fresh = era === 'old' ? 0 : age <= 30 ? 2 : age <= 90 ? 1.5 : age <= 365 ? 1 : age <= 730 ? 0.5 : age <= 1825 ? 0 : -1.5;
      var w = moodW + Math.max(-3, Math.min(2.5, taste)) + (pct !== null ? pct / 40 + Math.min(1, sc.tot / 20) : 0) + fresh + (safeUrl(d.posterUrl) ? 0.3 : 0) + (t.mood === 'family' && cert === 'U' ? 1 : 0) + (rt && tnTime(t) === 'short' ? 0.3 : 0);
      out.push({ m: m, w: w, taste: taste, pct: pct, age: age, rt: rt, cert: cert });
    });
    out.sort(function (a, b) { return b.w - a.w || (b.m.data.releaseDate || '').localeCompare(a.m.data.releaseDate || ''); });
    return out;
  }
  function tnReason(o, t) {
    var d = o.m.data, r = o.taste > 1.5 ? tasteModel().reason(o.m) : '';
    if (r) return r;
    if (o.pct !== null && o.pct >= 70) return o.pct + '% say it’s worth it';
    if (o.age <= 30) return t.where === 'out' ? 'New in cinemas' : 'New on ' + (appsOf(d)[0] || String(d.platform).split('/')[0].trim());
    if (t.mood === 'family' && o.cert === 'U') return 'U certificate';
    if (tnTime(t) === 'short' && o.rt) return 'Under 2 hrs';
    return 'Matches ' + TN_MOODS.filter(function (x) { return x[0] === t.mood; })[0][1];
  }
  function tnCta(m, t) {
    var d = m.data;
    if (t.where === 'out') return bookBtn(m, 'btn small primary tncta') || h('a', { class: 'btn small tncta', href: movieUrl(m), text: 'See showtimes' });
    var url = safeUrl(d.platformUrl), app = appsOf(d)[0] || String(d.platform || '').split('/')[0].trim();
    return url ? h('a', { class: 'btn small primary tncta', href: url, target: '_blank', rel: 'noopener' }, [platLogo(d.platform), h('span', { text: 'Watch on ' + app })])
      : h('a', { class: 'btn small tncta', href: movieUrl(m), text: 'Where to watch' });
  }
  function tnSummary(t) {
    var k = tnKind(t);
    return [t.where === 'out' ? 'Going out' : 'At home'].concat(k === 'movie' ? ['Movies'] : k === 'tv' ? ['TV shows'] : []).concat(k === 'tv' ? [] : [t.time === 'short' ? 'Under 2 hrs' : 'Any length']).concat(t.where === 'out' || t.era === 'any' ? [] : [t.era === 'recent' ? 'Recent' : 'Older']).concat([TN_MOODS.filter(function (x) { return x[0] === t.mood; })[0][1], t.langs.length ? t.langs.join(' or ') : 'Any language']).join(' · ');
  }
  // The questions. onChange redraws whatever holds them.
  function tnQuestions(t, onChange, parts) {
    var set = function (k, v) { t[k] = v; t.seen = []; t.rating = null; tnSave(); tnFill(t, false); onChange(); };
    var group = function (label, kids) { return h('div', { class: 'tnq', role: 'group', 'aria-label': label }, [h('div', { class: 'tnql', text: label }), h('div', { class: 'tnopts' }, kids)]); };
    // An icon plays its small animation on hover, and once on the chip you just picked (the section redraws on a pick).
    var opt = function (k, v, label, ic) {
      var go = S.tnChipGo === k + ':' + v;
      return h('button', { type: 'button', class: 'chip tnchip' + (ic ? ' tni-' + ic : '') + (go ? ' go' : ''), 'aria-pressed': String(t[k] === v), on: { click: function () { S.tnChipGo = k + ':' + v; set(k, v); } } }, ic ? [icon(ic, 16), h('span', { text: label })] : [label]);
    };
    var MOOD_IC = { thrill: 'zap', laugh: 'smile', feel: 'heart', think: 'bulb', family: 'users', scare: 'ghost' };
    var langs = TN_LANGS.concat(t.allLangs ? TN_MORE_LANGS : []);
    if (parts) {
      var MOOD_SHORT = { family: 'Family' };
      var tile = function (x) { var b = opt('mood', x[0], MOOD_SHORT[x[0]] || x[1], MOOD_IC[x[0]]); b.classList.add('tnmt'); return b; };
      var res = { where: group('Where?', [opt('where', 'home', 'At home', 'home'), opt('where', 'out', 'Going out', 'ticket')]),
        mood: h('div', { class: 'tnq', role: 'group', 'aria-label': 'What mood?' }, [h('div', { class: 'tnql', text: 'What mood?' }), h('div', { class: 'tnmood' }, TN_MOODS.map(tile))]),
        rest: [tnKind(t) === 'tv' ? null : group('How much time?', [opt('time', 'short', 'Under 2 hrs'), opt('time', 'any', 'Any length')]),
          t.where === 'out' ? null : group('How new?', TN_ERAS.map(function (x) { return opt('era', x[0], x[1]); }))].filter(Boolean) };
      S.tnChipGo = null;
      return res;
    }
    var out = [
      group('Where are you watching?', [opt('where', 'home', 'At home', 'home'), opt('where', 'out', 'Going out', 'ticket')]),
      t.where === 'out' ? null : group('Movies or TV shows?', [opt('kind', 'movie', 'Movies', 'screen'), opt('kind', 'tv', 'TV shows', 'tv'), opt('kind', 'any', 'Any')]),
      tnKind(t) === 'tv' ? null : group('How much time?', [opt('time', 'short', 'Under 2 hrs'), opt('time', 'any', 'Any length')]),
      t.where === 'out' ? null : group('How new?', TN_ERAS.map(function (x) { return opt('era', x[0], x[1]); })),
      group('What mood?', TN_MOODS.map(function (x) { return opt('mood', x[0], x[1], MOOD_IC[x[0]]); })),
      group('Languages (pick any)', [h('button', { type: 'button', class: 'chip tnchip', 'aria-pressed': String(!t.langs.length), text: 'Any', on: { click: function () { set('langs', []); } } })]
        .concat(langs.map(function (l) { var on = t.langs.indexOf(l) !== -1; return h('button', { type: 'button', class: 'chip tnchip', 'aria-pressed': String(on), text: l, on: { click: function () { set('langs', on ? t.langs.filter(function (y) { return y !== l; }) : t.langs.concat([l])); } } }); }))
        .concat(t.allLangs ? [] : [h('button', { type: 'button', class: 'chip tnchip gap', text: 'More languages', on: { click: function () { t.allLangs = true; onChange(); } } })]))
    ];
    S.tnChipGo = null;
    return out.filter(Boolean);
  }
  // Home (wide screens): the compact panel. Where and mood up front, languages on one line that opens a picker, and
  // Movies/TV, length and how new folded under More options. /tonight (phones) keeps the full list of questions.
  function tnPanel(t, onChange) {
    var base = tnQuestions(t, onChange, true), where = base.where, mood = base.mood;
    var set = function (k, v) { t[k] = v; t.seen = []; t.rating = null; tnSave(); tnFill(t, false); onChange(); };
    var langs = TN_LANGS.concat(TN_MORE_LANGS);
    var lbl = t.langs.length ? t.langs.join(', ') : 'Any language';
    var lang = h('div', { class: 'tnq' }, [h('div', { class: 'tnql', id: 'tnLangL', text: 'Language' }),
      h('button', { type: 'button', class: 'tnsel', 'aria-expanded': String(!!t.langOpen), 'aria-controls': 'tnLangPick', 'aria-labelledby': 'tnLangL tnLangV',
        on: { click: function () { t.langOpen = !t.langOpen; t.moreOpen = false; onChange(); } } },
        [h('span', { class: 'v', id: 'tnLangV', text: lbl }), h('span', { class: 'cv', 'aria-hidden': 'true' })]),
      t.langOpen ? h('div', { class: 'tnopts tnpickl', id: 'tnLangPick', role: 'group', 'aria-label': 'Languages (pick any)' },
        [h('button', { type: 'button', class: 'chip tnchip', 'aria-pressed': String(!t.langs.length), text: 'Any', on: { click: function () { set('langs', []); } } })]
          .concat(langs.map(function (l) { var on = t.langs.indexOf(l) !== -1; return h('button', { type: 'button', class: 'chip tnchip', 'aria-pressed': String(on), text: l, on: { click: function () { set('langs', on ? t.langs.filter(function (y) { return y !== l; }) : t.langs.concat([l])); } } }); }))
          .concat([h('button', { type: 'button', class: 'tndone', text: 'Done', on: { click: function () { t.langOpen = false; onChange(); } } })])) : null]);
    var k = tnKind(t), bits = [];
    if (k !== 'tv') bits.push(t.time === 'short' ? 'Under 2 hrs' : 'Any length');
    if (t.where !== 'out') bits.push(t.era === 'recent' ? 'Recent' : t.era === 'old' ? 'Older' : 'Any year');
    var more = h('div', { class: 'tnmore' }, [
      h('button', { type: 'button', class: 'tnmorebtn', 'aria-expanded': String(!!t.moreOpen), 'aria-controls': 'tnMore', on: { click: function () { t.moreOpen = !t.moreOpen; t.langOpen = false; onChange(); } } },
        [icon('sliders', 16), h('b', { text: 'More options' }), h('span', { class: 'sub', text: ' · ' + bits.join(' · ') })]),
      t.moreOpen ? h('div', { class: 'tnmorebody', id: 'tnMore' }, base.rest) : null]);
    return [where, mood, lang, more];
  }
  // Tonight card art with a ▶ on it (no label) when the title has a YouTube trailer. Tapping plays it in the art's place, with sound;
  // the player loads only then, so the cards stay light. ✕ or Esc puts the art back. One trailer plays at a time.
  function tnTrailer(m) { return vidItems(m).filter(function (x) { return x.cat === 'trailers' && x.yt; })[0] || null; }
  var tnStopPlaying = null;
  function tnMedia(m, art) {
    var tr = tnTrailer(m), box = h('div', { class: 'tnmedia' }, [art]);
    if (!tr) return box;
    var label = (/teaser/i.test(tr.kind) ? 'Teaser' : /promo/i.test(tr.kind) ? 'Promo' : 'Trailer') + (tr.dur ? ' · ' + tr.dur : '');
    var play = h('button', { type: 'button', class: 'tnplay', 'aria-label': 'Play the ' + label.split(' ·')[0].toLowerCase() + ' of ' + m.data.title, on: { click: start } },
      [h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]);
    box.appendChild(play);
    // A click anywhere on the art plays the trailer too (the title under it goes to the page). The art keeps its link for
    // search engines and for opening in a new tab (Cmd/Ctrl-click, middle-click); the ▶ button is the keyboard stop.
    art.setAttribute('tabindex', '-1'); art.setAttribute('aria-hidden', 'true');
    art.addEventListener('click', function (e) { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return; e.preventDefault(); start(); });
    function onKey(e) { if (e.key === 'Escape') stopIt(); }
    function stopIt() {
      if (tnStopPlaying === stopIt) tnStopPlaying = null;
      document.removeEventListener('keydown', onKey);
      box.classList.remove('playing'); box.closest('.tnpick') && box.closest('.tnpick').classList.remove('playing');
      box.innerHTML = ''; box.appendChild(art); box.appendChild(play); play.focus();
    }
    function start() {
      if (miniOn()) { toMini(m, tr); return; }
      if (tnStopPlaying) tnStopPlaying();
      tnStopPlaying = stopIt;
      var frame = h('iframe', { class: 'tnframe', src: 'https://www.youtube-nocookie.com/embed/' + tr.yt + '?autoplay=1&rel=0&playsinline=1&modestbranding=1', title: m.data.title + ' · ' + tr.title,
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' });
      var x = h('button', { type: 'button', class: 'tnclose', 'aria-label': 'Close the trailer', text: '✕', on: { click: stopIt } });
      box.innerHTML = ''; box.classList.add('playing'); box.closest('.tnpick') && box.closest('.tnpick').classList.add('playing');
      box.appendChild(frame); box.appendChild(x); x.focus();
      document.addEventListener('keydown', onKey);
    }
    return box;
  }
  // The 3 cards. Slots hold title ids; a shortlisted title that still fits the answers keeps its card, shortlisted titles
  // that fit come back first, then the best of the pool. A slot whose title changes flips in (CSS), once.
  function tnFill(t, first) {
    if (!tnReady()) { t.slots = null; return; }
    var ids = tnPool(t).map(function (o) { return o.m.id; }), old = t.slots || [null, null, null];
    var keep = old.map(function (id) { return id && t.pins.indexOf(id) !== -1 && ids.indexOf(id) !== -1 ? id : null; });
    var q = t.pins.filter(function (id) { return ids.indexOf(id) !== -1 && keep.indexOf(id) === -1; })
      .concat(ids.filter(function (id) { return t.pins.indexOf(id) === -1; }));
    t.slots = keep.map(function (id, i) {
      if (id) return id;
      var next = q.shift() || null; if (!first && next !== old[i]) t.n[i]++;
      return next;
    });
    if (first) t.drawn = t.n.slice();
  }
  function tnNext(t) {
    var ids = tnPool(t).map(function (o) { return o.m.id; });
    return ids.filter(function (id) { return t.slots.indexOf(id) === -1 && t.pins.indexOf(id) === -1; });
  }
  function tnSwap(t, i) { var next = tnNext(t)[0] || null; t.slots[i] = next; t.n[i]++; if (t.rating === i) t.rating = null; return next; }
  function tnPin(t, m, onChange) {
    var id = m.id, i = t.pins.indexOf(id), title = m.data.title;
    if (i !== -1) {
      t.pins.splice(i, 1);
      if (S.uid && inList(id)) { S.mine.watchlist.splice(S.mine.watchlist.indexOf(id), 1); saveMine(null); if (S.route === 'home' && S.lastDrawn === 'home:') patchListButtons(); }
      toast(title + (S.uid ? ' removed from your shortlist and watchlist' : ' removed from your shortlist'));
    } else {
      if (t.pins.length >= 3) { toast('Your shortlist holds 3. Remove one, or pick one for tonight.'); return; }
      t.pins.push(id); t.anim.pin = id; t.anim.chip = id;
      if (S.uid) { if (!inList(id)) { S.mine.watchlist.push(id); saveMine(null); if (S.route === 'home' && S.lastDrawn === 'home:') patchListButtons(); } toast(title + ' added to your watchlist' + (t.pins.length === 3 ? '. That’s 3: pick one for tonight.' : '')); }
      else toast(title + ' is on your shortlist. Sign in to keep it on your watchlist.');
    }
    onChange();
  }
  function tnWatch(m, t, cls) {
    var d = m.data;
    if (t.where === 'out') return bookBtn(m, 'btn small primary ' + cls) || h('a', { class: 'btn small ' + cls, href: movieUrl(m), text: 'Showtimes' });
    var url = safeUrl(d.platformUrl);
    return url ? h('a', { class: 'btn small primary ' + cls, href: url, target: '_blank', rel: 'noopener', text: 'Watch' }) : h('a', { class: 'btn small ' + cls, href: movieUrl(m), text: cls === 'tnmini' ? 'Watch' : 'Where to watch' });
  }
  // The shortlist bar above the cards, always shown: three slots that fill as titles are added with +. Before the first +
  // it says what the + does; the status sits under the label so the bar stays one row. A name on a card makes that card
  // glow; a name that isn't on screen (answers changed) brings it back as a card.
  function tnBar(t, onChange) {
    t.pins = t.pins.filter(function (id) { return S.byId[id]; });
    var pins = t.pins, n = pins.length;
    var status = !n ? h('span', { class: 'tnbar-n' }, [h('span', { class: 'tnlong' }, ['Tap ', h('b', { class: 'tnplus', text: '+' }), ' on a pick to add it here']), h('span', { class: 'tnshort' }, ['Tap ', h('b', { class: 'tnplus', text: '+' }), ' on a pick'])])
      : n >= 3 ? h('span', { class: 'tnbar-n full' }, ['3 of 3 · Pick one', h('span', { class: 'tnlong', text: ' for tonight' })])
      : h('span', { class: 'tnbar-n' }, [n + ' of 3', S.uid ? h('span', { class: 'tnlong', text: ' · also on your watchlist' }) : null]);
    var slots = [0, 1, 2].map(function (k) {
      var id = pins[k];
      if (!id) return h('div', { class: 'tneslot', 'aria-hidden': 'true' }, [h('span', { class: 'g', text: '+' }), h('span', { class: 'tnlong', text: k === n ? (n ? 'Add another' : 'Narrow it down to one') : '' })]);
      var m = S.byId[id], pa = artLazy(m, 'poster'), on = (t.slots || []).indexOf(id) !== -1;
      return h('div', { class: 'tnchipx' + (t.anim.chip === id ? ' new' : '') }, [
        h('span', { class: 'tnsw art', style: pa.style, 'data-bg': pa.bg, 'aria-hidden': 'true' }),
        h('button', { type: 'button', class: 'tnname', text: m.data.title, 'aria-label': on ? 'Point out ' + m.data.title + ' in your picks' : 'Show ' + m.data.title + ' as a card', on: { click: function () {
          if (on) { t.anim.flash = id; onChange(); return; }
          var i = t.slots.indexOf(null); if (i === -1) i = t.slots.findIndex(function (x) { return t.pins.indexOf(x) === -1; });
          if (i === -1) return;
          t.slots[i] = id; t.n[i]++; if (t.rating === i) t.rating = null; onChange();
        } } }),
        tnWatch(m, t, 'tnmini')
      ]);
    });
    var area = h('div', { class: 'tnbar-l' + (S.tnSlotsIn ? ' tnslotsin' : '') }, slots); S.tnSlotsIn = false;
    var bar = h('div', { class: 'tnbar', role: 'region', 'aria-label': 'Your shortlist' }, [
      h('div', { class: 'tnbar-h' }, [h('span', { class: 'tnbar-k', text: 'YOUR SHORTLIST' }), status]),
      area
    ]);
    if (tnPopWanted(t)) {
      if (S.tnPop && S.tnPop.t0) { area.classList.add('tnpopping'); area.appendChild(tnPopScene(t, Date.now() - S.tnPop.t0)); }
      else tnPopWhenSeen(t, area);
    }
    return bar;
  }
  // Small popcorn scene in the empty shortlist bar while the picks get ready: once per visit, the first time the bar is
  // on screen. The cards wait until it ends and the account data is in, then flip in. Not with reduce motion, or when
  // the shortlist already has titles.
  var TNPOP_MS = 3650, TNPOP_SVG = "<svg class=\"tpsv\" viewBox=\"0 0 300 60\" aria-hidden=\"true\"><rect x=\"0\" y=\"54\" width=\"300\" height=\"2\" rx=\"1\" fill=\"#3A3545\"></rect><rect x=\"150\" y=\"16\" width=\"70\" height=\"38\" rx=\"5\" fill=\"#1C1A23\" stroke=\"#4A4458\" stroke-width=\"1.2\"></rect><rect x=\"154\" y=\"20\" width=\"46\" height=\"30\" rx=\"3\" fill=\"#0F0D14\"></rect><rect class=\"tpglow\" x=\"154\" y=\"20\" width=\"46\" height=\"30\" rx=\"3\" fill=\"#F5A524\"></rect><rect x=\"205\" y=\"21\" width=\"11\" height=\"6\" rx=\"1.5\" fill=\"#0B0A0F\"></rect><rect class=\"tpled\" x=\"206.5\" y=\"22.5\" width=\"8\" height=\"3\" rx=\"1\" fill=\"#F5A524\"></rect><circle cx=\"210.5\" cy=\"34\" r=\"2.6\" fill=\"none\" stroke=\"#4A4458\" stroke-width=\"1.2\"></circle><circle cx=\"210.5\" cy=\"43\" r=\"2.6\" fill=\"none\" stroke=\"#4A4458\" stroke-width=\"1.2\"></circle><g class=\"tpbowl\"><ellipse cx=\"0\" cy=\"0\" rx=\"14\" ry=\"2\" fill=\"#8E2E22\"></ellipse><ellipse class=\"tpk k1\" style=\"--x:-7px\" cx=\"0\" cy=\"0\" rx=\"1.2\" ry=\"1.5\" fill=\"#F5C542\"></ellipse><ellipse class=\"tpk k2\" style=\"--x:-2px\" cx=\"0\" cy=\"0\" rx=\"1.2\" ry=\"1.5\" fill=\"#F5C542\"></ellipse><ellipse class=\"tpk k3\" style=\"--x:3px\" cx=\"0\" cy=\"0\" rx=\"1.2\" ry=\"1.5\" fill=\"#F5C542\"></ellipse><ellipse class=\"tpk k4\" style=\"--x:7px\" cx=\"0\" cy=\"0\" rx=\"1.2\" ry=\"1.5\" fill=\"#F5C542\"></ellipse><ellipse class=\"tpk k5\" style=\"--x:-4px\" cx=\"0\" cy=\"0\" rx=\"1.2\" ry=\"1.5\" fill=\"#F5C542\"></ellipse><ellipse class=\"tpk k6\" style=\"--x:5px\" cx=\"0\" cy=\"0\" rx=\"1.2\" ry=\"1.5\" fill=\"#F5C542\"></ellipse><g transform=\"translate(-8 -2)\"><g class=\"tpp p1\"><circle r=\"3\" fill=\"#FBF3DC\"></circle><circle cx=\"2.4\" cy=\"-1.6\" r=\"2.2\" fill=\"#FFF8E6\"></circle><circle cx=\"-2.2\" cy=\"-1.6\" r=\"2\" fill=\"#F4EAD0\"></circle></g></g><g transform=\"translate(8 -2)\"><g class=\"tpp p2\"><circle r=\"3\" fill=\"#FBF3DC\"></circle><circle cx=\"2.4\" cy=\"-1.6\" r=\"2.2\" fill=\"#FFF8E6\"></circle><circle cx=\"-2.2\" cy=\"-1.6\" r=\"2\" fill=\"#F4EAD0\"></circle></g></g><g transform=\"translate(0 -3)\"><g class=\"tpp p3\"><circle r=\"3\" fill=\"#FBF3DC\"></circle><circle cx=\"2.4\" cy=\"-1.6\" r=\"2.2\" fill=\"#FFF8E6\"></circle><circle cx=\"-2.2\" cy=\"-1.6\" r=\"2\" fill=\"#F4EAD0\"></circle></g></g><g transform=\"translate(-4 -8)\"><g class=\"tpp p4\"><circle r=\"3\" fill=\"#FBF3DC\"></circle><circle cx=\"2.4\" cy=\"-1.6\" r=\"2.2\" fill=\"#FFF8E6\"></circle><circle cx=\"-2.2\" cy=\"-1.6\" r=\"2\" fill=\"#F4EAD0\"></circle></g></g><g transform=\"translate(5 -8)\"><g class=\"tpp p5\"><circle r=\"3\" fill=\"#FBF3DC\"></circle><circle cx=\"2.4\" cy=\"-1.6\" r=\"2.2\" fill=\"#FFF8E6\"></circle><circle cx=\"-2.2\" cy=\"-1.6\" r=\"2\" fill=\"#F4EAD0\"></circle></g></g><g transform=\"translate(0 -12)\"><g class=\"tpp p6\"><circle r=\"3\" fill=\"#FBF3DC\"></circle><circle cx=\"2.4\" cy=\"-1.6\" r=\"2.2\" fill=\"#FFF8E6\"></circle><circle cx=\"-2.2\" cy=\"-1.6\" r=\"2\" fill=\"#F4EAD0\"></circle></g></g><path d=\"M-14 0 Q-13.5 12 0 12 Q13.5 12 14 0 Z\" fill=\"#C2412F\"></path><path d=\"M-13.4 3.4 Q0 6 13.4 3.4\" fill=\"none\" stroke=\"#F4F1EA\" stroke-width=\"1.8\"></path></g><g class=\"tpdoor\"><rect x=\"152\" y=\"18\" width=\"50\" height=\"34\" rx=\"3.5\" fill=\"rgba(60,54,74,.42)\" stroke=\"#5A5266\" stroke-width=\"1.2\"></rect><rect x=\"197\" y=\"27\" width=\"2.4\" height=\"16\" rx=\"1.2\" fill=\"#5A5266\"></rect></g><g transform=\"translate(258 36)\"><g class=\"tpjb j1\" style=\"--x:-11px\"><circle r=\"2.6\" fill=\"#FBF3DC\"></circle></g><g class=\"tpjb j2\" style=\"--x:10px\"><circle r=\"2.6\" fill=\"#FFF8E6\"></circle></g><g class=\"tpjb j3\" style=\"--x:-4px\"><circle r=\"2.2\" fill=\"#F4EAD0\"></circle></g><g class=\"tpjb j4\" style=\"--x:5px\"><circle r=\"2.2\" fill=\"#FBF3DC\"></circle></g></g><path class=\"tpsteam\" d=\"M254 28 q-2 -4 0 -8 q2 -4 0 -8\" fill=\"none\" stroke=\"#8E8899\" stroke-width=\"1.4\" stroke-linecap=\"round\"></path><path class=\"tpsteam s2\" d=\"M262 29 q-2 -4 0 -8 q2 -4 0 -8\" fill=\"none\" stroke=\"#8E8899\" stroke-width=\"1.4\" stroke-linecap=\"round\"></path><g class=\"tpbag\"><path d=\"M-10 -13 L-8 -11 L-6 -13 L-4 -11 L-2 -13 L0 -11 L2 -13 L4 -11 L6 -13 L8 -11 L10 -12.5 L10 17 Q10 18 9 18 L-9 18 Q-10 18 -10 17 Z\" fill=\"#F4F1EA\"></path><rect x=\"-7\" y=\"-10\" width=\"3\" height=\"28\" fill=\"#D64545\"></rect><rect x=\"-1.5\" y=\"-10\" width=\"3\" height=\"28\" fill=\"#D64545\"></rect><rect x=\"4\" y=\"-10\" width=\"3\" height=\"28\" fill=\"#D64545\"></rect><rect x=\"-7\" y=\"1\" width=\"14\" height=\"7\" rx=\"2\" fill=\"#0B0A0F\"></rect><g class=\"tpstrip\"><path d=\"M-10 -18 L10 -18 L10 -12.5 L8 -11 L6 -13 L4 -11 L2 -13 L0 -11 L-2 -13 L-4 -11 L-6 -13 L-8 -11 L-10 -13 Z\" fill=\"#F4F1EA\"></path><rect x=\"-7\" y=\"-18\" width=\"3\" height=\"5\" fill=\"#D64545\"></rect><rect x=\"-1.5\" y=\"-18\" width=\"3\" height=\"5\" fill=\"#D64545\"></rect><rect x=\"4\" y=\"-18\" width=\"3\" height=\"5\" fill=\"#D64545\"></rect></g></g></svg>";
  function tnPopWanted(t) {
    if (S.tnPop === 'done' || t.pins.length) return false;
    try { if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false; } catch (e) {}
    return typeof IntersectionObserver === 'function';
  }
  function tnPopWhenSeen(t, area) {
    var io = new IntersectionObserver(function (es) {
      if (!es.some(function (e) { return e.isIntersecting; })) return;
      io.disconnect();
      if (!area.isConnected || !tnPopWanted(t) || (S.tnPop && S.tnPop.t0)) return;
      S.tnPop = { t0: Date.now() };
      area.classList.add('tnpopping'); area.appendChild(tnPopScene(t, 0));
      clearTimeout(S.tnPopTimer); S.tnPopTimer = setTimeout(tnPopEnd, TNPOP_MS);
    }, { threshold: 0.6 });
    io.observe(area);
  }
  function tnPopEnd() {
    if (S.tnPop === 'done') return;
    clearTimeout(S.tnPopTimer); S.tnPop = 'done'; S.tnRevealFlip = true; S.tnSlotsIn = true;
    tnRedraw();
  }
  function tnPopScene(t, elapsed) {
    var mood = (TN_MOODS.filter(function (x) { return x[0] === t.mood; })[0] || [0, 'your mood'])[1];
    var langs = !t.langs.length ? 'any language' : t.langs.length > 2 ? t.langs.slice(0, 2).join(', ') + ' and more' : t.langs.join(' and ');
    var w = h('div', { class: 'tnpop', role: 'status', 'aria-label': 'Getting your 3 picks ready', style: '--o:' + (-Math.min(elapsed, TNPOP_MS) / 1000).toFixed(2) + 's' });
    var art = h('span', { class: 'tnpopart', 'aria-hidden': 'true' }); art.innerHTML = TNPOP_SVG;
    w.appendChild(art);
    w.appendChild(h('div', { class: 'tnpoptx' }, [
      h('div', { class: 'tnpopcap' }, [
        h('span', { class: 'c1', text: t.where === 'out' ? 'Checking what\u2019s in theatres\u2026' : 'Checking your apps\u2026' }),
        h('span', { class: 'c2', text: 'Matching ' + mood + ' in ' + langs + '\u2026' }),
        h('span', { class: 'c3', text: 'Sorting by what you love\u2026' }),
        h('span', { class: 'c4', text: 'Your 3 are ready' })]),
      h('div', { class: 'tnpopbar' }, [h('i')])]));
    w.appendChild(h('button', { type: 'button', class: 'tnpopskip', text: 'Skip', on: { click: tnPopEnd } }));
    return w;
  }
  // Picks wait until we know who you are and have your apps, watchlist, verdicts and "Not for me" list. Drawn
  // before that, the first 3 were swapped a moment later when that data arrived.
  function tnReady() { return !!S.tnForce || (!!S.authDone && (!S.uid || (S.mineLoaded && !!S.verdictsIn))); }
  function tnSkeleton() {
    return h('div', { class: 'tngrid', 'aria-busy': 'true', 'aria-label': 'Getting your 3 picks' }, [0, 1, 2].map(function () {
      return h('article', { class: 'tnpick tnskel', 'aria-hidden': 'true' }, [h('div', { class: 'tnart sk' }), h('div', { class: 'sk l1' }), h('div', { class: 'sk l2' }), h('div', { class: 'sk l3' }), h('div', { class: 'sk b1' }), h('div', { class: 'sk b2' })]);
    }));
  }
  function tnPicks(t, onChange, wide) {
    if (!tnReady() || tnPopWanted(t)) return { list: tnSkeleton(), bar: tnBar(t, onChange), empty: null, thin: null, again: h('button', { type: 'button', class: 'btn', disabled: true, text: 'Show 3 more' }) };
    if (!t.slots) tnFill(t, true);
    // Right after the popcorn: the 3 cards flip in, one after another.
    if (S.tnRevealFlip) { S.tnRevealFlip = false; t.drawn = t.n.map(function (x) { return x - 1; }); }
    var pool = tnPool(t), byId = {}; pool.forEach(function (o) { byId[o.m.id] = o; });
    // A shortlisted title brought back from the bar may not fit tonight's answers: it still gets its card.
    t.pins.forEach(function (id) { var m = S.byId[id]; if (m && !byId[id] && t.slots.indexOf(id) !== -1) byId[id] = { m: m, taste: 0, pct: null, age: 9999, rt: runtimeMin(m.data), cert: '', pinned: true }; });
    // A card whose title no longer fits (rated or listed elsewhere) gets the next pick, without a flip.
    var used = t.slots.filter(function (id) { return id && byId[id]; });
    t.slots = t.slots.map(function (id, i) {
      if (!id || byId[id]) return id;
      var next = tnNext(t).filter(function (x) { return used.indexOf(x) === -1; })[0] || null; if (next) used.push(next); t.drawn[i] = t.n[i]; return next;
    });
    var any = t.slots.some(Boolean);
    var kids = t.slots.map(function (id, i) {
      var flip = t.n[i] !== t.drawn[i] ? ' tnin' + (t.n[i] % 2) : '';
      if (!id) return h('article', { class: 'tnpick tnnone' + flip }, [h('div', { class: 'tnempty', text: 'That’s every pick for these answers. Try another mood or more languages.' })]);
      var o = byId[id], m = o.m, d = m.data, useBanner = wide && !!safeUrl(d.bannerUrl), pa = artLazy(m, useBanner ? 'banner' : 'poster', useBanner ? 640 : undefined);
      var pinned = t.pins.indexOf(id) !== -1, title = d.title;
      // With languages picked, show the language(s) you picked that this title is in, not its original language.
      var tl = t.langs.length ? langsOf(d).filter(function (l) { return t.langs.indexOf(l) !== -1; }) : [];
      var meta = [tl.length ? tl.join(' / ') : langsOf(d)[0], String(d.genre || '').split(/,/).slice(0, 2).join(','), isTv(m) ? (o.rt ? 'Series · ' + o.rt + 'm episodes' : 'Series') : o.rt ? Math.floor(o.rt / 60) + 'h ' + (o.rt % 60) + 'm' : '', t.where === 'home' && !safeUrl(d.platformUrl) ? (appsOf(d)[0] || d.platform) : ''].filter(Boolean).join(' · ');
      var art = h('a', { class: 'tnart art' + (wide && !useBanner ? ' tnposter' : ''), href: movieUrl(m), style: pa.style, 'data-bg': pa.bg, 'aria-label': title });
      var add = h('button', { type: 'button', class: 'addl tnadd' + (t.anim.pin === id ? ' tnpopin' : ''), 'aria-pressed': String(pinned), title: pinned ? 'On your shortlist' : 'Add to your shortlist',
        'aria-label': pinned ? 'Remove ' + title + ' from your shortlist' : 'Add ' + title + ' to your shortlist', text: pinned ? '✓' : '+', on: { click: function () { tnPin(t, m, onChange); } } });
      var body;
      if (t.rating === i) {
        var VT = VTIP[bigScreen(m) ? 'theatre' : 'ott'];
        body = h('div', { class: 'tnrate' + (t.anim.rate === id ? ' new' : '') }, [
          h('div', { class: 'tnrate-k', text: 'You’ve seen it. How was it?' }),
          h('div', { class: 'qv icons', role: 'group', 'aria-label': 'Your verdict on ' + title }, vset(m).map(function (x) {
            return h('button', { type: 'button', class: 'qb ' + x[0], 'data-v': x[0], 'aria-pressed': 'false', 'aria-label': VT[x[0]], on: { click: function () {
              if (!needUser()) return;
              // Swap first: saving the verdict can redraw the page, and that draw should already show the new pick.
              var next = tnSwap(t, i);
              setVerdict(id, x[0]);
              toast('Saved “' + VT[x[0]] + '” for ' + title + (next ? '. Here’s a new pick.' : '. That was the last pick for these answers.'));
              if (t.drawn[i] !== t.n[i]) onChange();
            } } }, [icon(vIconName(m, x[0]), 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: VT[x[0]] })]);
          })),
          h('div', { class: 'tnrate-f' }, [
            h('button', { type: 'button', class: 'linkbtn', text: 'Seen, skip rating', on: { click: function () {
              t.gone.push(id); t.pins = t.pins.filter(function (x) { return x !== id; }); markSeen(id, true);
              var next = tnSwap(t, i); toast(title + ' marked as seen' + (next ? '. Here’s a new pick.' : '.')); onChange();
            } } }),
            h('button', { type: 'button', class: 'linkbtn', text: 'Back', on: { click: function () { t.rating = null; onChange(); } } })])
        ]);
      } else {
        body = h('div', { class: 'tnbody2' }, [
          h('div', { class: 'tnwhy', text: o.pinned ? 'From your shortlist' : tnReason(o, t) }),
          tnCta(m, t),
          // Icons only, the word on hover (design board "Card buttons", set F): Seen · Not tonight · Not for me.
          h('div', { class: 'qv icons up seenrow tnq', role: 'group', 'aria-label': 'Your answer for ' + title }, [
            h('button', { type: 'button', class: 'qb se', 'aria-label': 'I’ve seen ' + title, on: { click: function () { t.rating = i; t.anim.rate = id; onChange(); } } },
              [icon('eye', 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: 'Seen' })]),
            h('button', { type: 'button', class: 'qb nt tnmoon', 'aria-label': 'Not tonight: ' + title, on: { click: function () {
              tnSkipToday(id); t.gone.push(id); t.pins = t.pins.filter(function (x) { return x !== id; });
              var next = tnSwap(t, i); toast('Okay, not tonight.' + (next ? ' Here’s a new pick.' : '')); onChange();
            } } }, [icon('moon', 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: 'Not tonight' })]),
            // Not for me: never suggested again (the one Not for me, see notForMe); a new pick takes its place.
            h('button', { type: 'button', class: 'qb sk tnnope', 'aria-label': 'Not for me: ' + title, on: { click: function () {
              t.gone.push(id); t.pins = t.pins.filter(function (x) { return x !== id; });
              tnSwap(t, i); notForMe(m); onChange();
            } } }, [icon('skip', 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: 'Not for me' })])])
        ]);
      }
      return h('article', { class: 'tnpick' + (pinned ? ' on' : '') + flip + (t.anim.flash === id ? ' glow' : ''), 'data-id': id }, [
        h('div', { class: 'tnmediaw' }, [tnMedia(m, art), add]),
        h('div', { class: 'tnbody' }, [h('a', { class: 'tnt', href: movieUrl(m), text: title }), h('div', { class: 'tnm', text: meta }), body])
      ]);
    });
    t.drawn = t.n.slice(); var bar = tnBar(t, onChange); t.anim = {};
    var unpinned = t.slots.map(function (id, i) { return i; }).filter(function (i) { return !t.slots[i] || t.pins.indexOf(t.slots[i]) === -1; });
    var more = function () {
      var open = unpinned.filter(function (i) { return t.slots[i]; });
      open.forEach(function (i) { t.seen.push(t.slots[i]); });
      var q = tnNext(t), n = 0;
      unpinned.forEach(function (i) { var next = q.shift() || null; if (next || t.slots[i]) { if (next) n++; t.slots[i] = next; t.n[i]++; } });
      if (t.rating !== null && unpinned.indexOf(t.rating) !== -1) t.rating = null;
      toast(n ? n + (n === 1 ? ' new pick' : ' new picks') + (t.pins.length ? '. Your shortlist stayed put.' : '.') : 'No more picks for these answers.');
      onChange();
    };
    var canMore = unpinned.length && tnNext(t).length;
    var empty = !any && !t.pins.length ? h('div', { class: 'tnempty' }, [
      t.seen.length ? 'That’s everything for these answers. Try another mood or more languages, or ' : 'Nothing matches these answers right now. Try another mood, more languages' + (tnKind(t) === 'tv' ? '' : ' or Any length') + (tnKind(t) !== 'any' ? ', or Any under Movies or TV shows' : '') + (t.where === 'home' && t.era !== 'any' ? ', or Any under How new' : '') + (myApps().length && t.where === 'home' ? ', or check your apps' : '') + '.',
      t.seen.length ? h('button', { type: 'button', class: 'linkbtn', text: 'see the first picks again', on: { click: function () { t.seen = []; tnFill(t, false); onChange(); } } }) : null,
      t.seen.length ? '.' : null]) : null;
    return { list: h('div', { class: 'tngrid' }, kids), bar: bar, empty: empty, thin: null,
      again: any ? h('button', { type: 'button', class: 'btn', disabled: !canMore, text: 'Show 3 more', on: { click: more } }) : null };
  }
  function tnAppsLine() {
    var a = myApps();
    return h('div', { class: 'tnapps' }, [h('span', { text: a.length ? 'Your apps: ' + a.join(' · ') : 'Showing every streaming app.' }), ' ',
      h('button', { type: 'button', class: 'linkbtn', text: a.length ? 'Edit' : 'Pick your apps', on: { click: function () { appsPicker(); } } })]);
  }
  function appsPicker() {
    var picked = myApps();
    modal('My apps', function (close) {
      var grid = h('div', { class: 'citygrid tnappgrid' }, TN_APPS.map(function (a) {
        return h('button', { type: 'button', class: 'chip tnchip', 'aria-pressed': String(picked.indexOf(a[0]) !== -1), text: a[0], on: { click: function (e) {
          var i = picked.indexOf(a[0]); if (i === -1) picked.push(a[0]); else picked.splice(i, 1); e.currentTarget.setAttribute('aria-pressed', String(i === -1)); } } });
      }));
      return [h('h2', { text: 'My apps' }), h('p', { class: 'note', text: 'Tick the apps you pay for. Tonight will only suggest what you can press play on. Leave all unticked to see every app.' }), grid,
        h('div', { style: 'display:flex;gap:8px;margin-top:16px' }, [
          h('button', { type: 'button', class: 'btn primary', text: 'Save', on: { click: function () { setApps(picked); close(); tnRedraw(); } } }),
          h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', on: { click: close } })])];
    });
  }
  function tnRedraw() { tnStopPlaying = null; var el = $('tonight'); if (el && S.route === 'home') el.replaceWith(tonightSection()); else if (S.route === 'tonight') drawTonight(); }
  // Home: on wide screens the questions and live picks sit side by side; on phones a card opens /tonight.
  // Movies / Shows / Any, next to "Your 3 for tonight" (not for Going out: theatres only show films).
  function tnKindToggle(t, onChange) {
    if (t.where === 'out') return null;
    var k = t.kind || 'any';
    return h('div', { class: 'tnseg', role: 'group', 'aria-label': 'Movies or TV shows' }, [['movie', 'Movies'], ['tv', 'Shows'], ['any', 'Any']].map(function (x) {
      return h('button', { type: 'button', 'aria-pressed': String(k === x[0]), text: x[1], on: { click: function () { if (t.kind === x[0]) return; t.kind = x[0]; t.seen = []; t.rating = null; tnSave(); tnFill(t, false); onChange(); } } });
    }));
  }
  function tonightSection() {
    var t = tnState(), redraw = function () { tnRedraw(); }, p = tnPicks(t, redraw, true);
    var head = h('div', { class: 'tnhead' }, [h('div', { class: 'tnfl' }, [h('h3', {}, ['Your 3 for tonight']), tnKindToggle(t, redraw)]), p.again]);
    var sec = h('section', { class: 'sect tonight', id: 'tonight', 'aria-label': 'Tonight' }, [
      h('div', { class: 'tnwide' }, [
        h('div', { class: 'tnleft' }, [h('div', { class: 'tnkick', text: 'TONIGHT' }), h('h2', { class: 'tnh', text: 'What should I watch?' })].concat(tnPanel(t, redraw))),
        h('div', { class: 'tnright' }, [head, p.bar, p.empty || p.list, tnAppsLine()])
      ]),
      h('div', { class: 'tnnarrow' }, [
        h('div', { class: 'tnkick', text: 'TONIGHT' }), h('h2', { class: 'tnh', text: 'What should I watch?' }),
        h('p', { class: 'note', text: 'Three picks for your apps, your time and your mood.' }),
        h('a', { class: 'btn primary tngo', href: '/tonight', text: 'Pick for me' }), tnAppsLine()])
    ]);
    return sec;
  }
  // /tonight (mainly phones): questions first, then three picks.
  function drawTonight() {
    var v = $('view-tonight'); v.innerHTML = ''; var t = tnState();
    var w = h('div', { class: 'wrapx tnpage' }); v.appendChild(w);
    w.appendChild(h('h1', { class: 'display', style: 'font-size:40px;margin:6px 0 14px', text: 'Tonight' }));
    if (t.step !== 'picks') {
      tnQuestions(t, drawTonight).forEach(function (q) { w.appendChild(q); });
      w.appendChild(tnAppsLine());
      w.appendChild(h('button', { type: 'button', class: 'btn primary tngo', text: 'Show my 3 picks', on: { click: function () { t.step = 'picks'; t.seen = []; tnFill(t, !t.slots); drawTonight(); window.scrollTo(0, 0); } } }));
      return;
    }
    var p = tnPicks(t, drawTonight, true);
    w.appendChild(h('div', { class: 'note', style: 'margin-bottom:12px', text: tnSummary(t) }));
    if (p.bar) w.appendChild(p.bar);
    w.appendChild(p.empty || p.list);
    w.appendChild(h('div', { class: 'tnfoot' }, [p.again, h('button', { type: 'button', class: 'btn ghost', text: 'Change answers', on: { click: function () { t.step = 'ask'; drawTonight(); } } })]));
  }
  // opts: the same options for every card, or a function giving each title its own (actOpts); a function's .max caps the row.
  function rowSection(title, items, opts, link) {
    if (!items.length) return null;
    if (opts && opts.max && items.length > opts.max) items = items.slice(0, opts.max);
    return h('section', { class: 'sect', 'aria-label': title }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: title }), link || null]),
      h('div', { class: 'rowx' }, items.map(function (m) { return posterCard(m, typeof opts === 'function' ? opts(m) : opts); }))
    ]);
  }
  // actOpts with a cap on the number of cards (for rowSection).
  function maxOpts(n) { var f = function (m) { return actOpts(m); }; f.max = n; return f; }
  function sectionOf(name) { return S.movies.filter(function (m) { return m.data.section === name; }); }
  function homeSection(name) { return sectionOf(name); }
  // Titles the admin pins to the front of a homescreen row (Admin > Home page > Categories); the rest keep their usual order after them.
  // Keys: theatres, coming, ott (by section name too), trailers, songs, tvpromos.
  var ROW_KEYS = ['theatres', 'coming', 'ott', 'trailers', 'songs', 'tvpromos'], ROW_KEY = { 'In theatres': 'theatres', 'Coming soon': 'coming', 'On OTT': 'ott' };
  function rowPins(sec) {
    var r = S.rowPins || window.RS_ROWS || {}, k = ROW_KEY[sec] || sec;
    return ROW_KEYS.indexOf(k) !== -1 && Array.isArray(r[k]) ? r[k] : [];
  }
  // Same for the video rows: cards of pinned titles first (in pin order), the rest keep their order.
  function pinPicks(picks, ids) {
    if (!ids || !ids.length) return picks;
    var pos = Object.create(null); ids.forEach(function (id, i) { if (!(id in pos)) pos[id] = i; });
    var a = [], b = []; picks.forEach(function (p) { (p.m.id in pos ? a : b).push(p); });
    return a.sort(function (x, y) { return pos[x.m.id] - pos[y.m.id]; }).concat(b);
  }
  // Coming soon rows show titles with a release date; ones still TBA stay on Browse > Coming soon (last), unless pinned in Admin.
  // A Coming soon title with no full release date (TBA) and not pinned in Admin > Home page > Categories: left out of Coming soon lists.
  function soonTba(m) { return m.data.section === 'Coming soon' && !/^\d{4}-\d{2}-\d{2}$/.test(m.data.releaseDate || '') && rowPins('Coming soon').indexOf(m.id) === -1; }
  function withDate(list, sec) { var pins = rowPins(sec); return list.filter(function (m) { return /^\d{4}-\d{2}-\d{2}$/.test(m.data.releaseDate || '') || pins.indexOf(m.id) !== -1; }); }
  function pinFirst(list, ids) {
    if (!ids || !ids.length) return list;
    var pos = Object.create(null); ids.forEach(function (id, i) { if (!(id in pos)) pos[id] = i; });
    return list.filter(function (m) { return m.id in pos; }).sort(function (a, b) { return pos[a.id] - pos[b.id]; })
      .concat(list.filter(function (m) { return !(m.id in pos); }));
  }
  function firstVideo(m) { return (m.data.videos || []).filter(function (v) { return safeUrl(v.url); })[0]; }
  function trailerBtn(m, cls) {
    var v = firstVideo(m);
    return h('button', { type: 'button', class: 'btn lg glass', disabled: true, title: 'Add a YouTube link in Admin' }, ['▶  Trailer coming soon']);
  }
  function listBtn(m) {
    var on = inList(m.id);
    return h('button', { type: 'button', class: 'btn lg glass listbtn', 'aria-pressed': String(on), 'aria-label': on ? 'In my watchlist' : 'Add to watchlist', on: { click: function () { toggleList(m.id); } } },
      [h('span', { class: 'mob', 'aria-hidden': 'true', text: on ? '✓' : '+' }), h('span', { class: 'lbl', text: on ? '✓  In my watchlist' : '+  Watchlist' })]);
  }

  // ---------- home ----------
  // A stand-in that becomes the real section when it nears the screen. Sections already shown in this visit are built at
  // once on a redraw, so the page never collapses under the visitor.
  var homeShown = {}, homeIO = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (!e.isIntersecting) return; var ph = e.target; homeIO.unobserve(ph);
      if (!ph.parentNode) return; homeShown[ph._key] = 1;
      var n = ph._make(); if (n) ph.parentNode.replaceChild(n, ph); else ph.parentNode.removeChild(ph);
    });
  }, { rootMargin: '600px 0px' }) : null;
  function lazySection(make, key) {
    if (!homeIO || homeShown[key] || S.restoreHome) return make();
    var ph = h('div', { class: 'lazysec', 'aria-hidden': 'true', style: 'min-height:380px' }); ph._make = make; ph._key = key;
    homeIO.observe(ph); return ph;
  }
  // Actors in the films now playing in theatres (the In theatres row's films that are out): each person once, with their best-billed film.
  // Used by the home row "Stars in cinemas now" and the People page's "In cinemas now" chip (/people?now=cinemas).
  function castInCinemas() {
    var best = {};
    S.movies.filter(function (m) { return m.data.section === 'In theatres' && released(m) && m.data.published !== false && !isTv(m); })
      .sort(function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); }).forEach(function (m) {
        var ai = 0;
        (m.data.cast || []).forEach(function (c) {
          var nm = (c.name || '').trim(); if (!nm || CREW_RE.test(c.role || '')) return;
          var k = personSlug(nm), rank = ai++; if (!k) return;
          if (!best[k] || rank < best[k].rank) best[k] = { slug: k, name: nm, film: m.data.title, rank: rank };
        });
      });
    return best;
  }
  function starsSection() {
    var best = castInCinemas(), dir = {};
    peopleDirectory().forEach(function (p) { dir[p.slug] = p; });
    var list = Object.keys(best).map(function (k) { return best[k]; }).filter(function (x) { return x.rank < 3 && dir[x.slug] && dir[x.slug].pin !== 'hide'; })
      .sort(function (a, b) { return a.rank - b.rank || dir[b.slug].pop - dir[a.slug].pop; }).slice(0, 12);
    if (list.length < 4) return null;
    return h('section', { class: 'sect', 'aria-label': 'Stars in cinemas now' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'Stars in cinemas now' }), h('span', { class: 'sub' }, ['Actors in films playing in theatres this week · ', h('a', { href: '/people?now=cinemas', text: 'See all' })])]),
      h('div', { class: 'rowx srow' }, list.map(function (x) { return personCard(dir[x.slug], x.film, 'ppc'); }))
    ]);
  }
  // A poster-style person card (People page and home row); film adds the In cinemas tag and "in <film>".
  // Admin only: people whose page is indexed at the last deploy (/indexed-people.json); the rest get a "Not indexable" tag on People cards.
  function loadIdxPeople() {
    if (S.idxPeople || S.idxLoading || !seeN()) return; S.idxLoading = true;
    fetch('/indexed-people.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (a) {
      S.idxLoading = false; if (!a) return; S.idxPeople = {}; a.forEach(function (k) { S.idxPeople[k] = 1; });
      if (S.route === 'people' || S.route === 'home') render(true);
    }).catch(function () { S.idxLoading = false; });
  }
  function personCard(p, film, cls) {
    loadIdxPeople();
    var ph = personPhotoUrl(p.name), lg = p.main.join(' · ') || (p.acting ? 'Acting' : 'Behind the camera');
    return h('a', { class: cls, href: personUrl(p.name), 'aria-label': p.name + (film ? ', in ' + film : '') + (seeN() ? ', ' + p.n + (p.n === 1 ? ' title' : ' titles') : '') }, [
      h('span', { class: 'ppt', style: ph ? '' : 'background:linear-gradient(160deg,' + (PLT[p.main[0]] || '#1E1B27') + ',#15131B)' }, [
        ph ? h('img', { src: ph, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'ppi', 'aria-hidden': 'true', text: initials(p.name) }),
        film ? h('span', { class: 'pptag', text: 'In cinemas' }) : null,
        seeN() && S.idxPeople && !S.idxPeople[p.slug] ? h('span', { class: 'ppg', title: 'This person page is not indexable yet (kept out of Google until it has a bio, or enough titles)', text: 'Not indexable' }) : null,
        seeN() ? h('span', { class: 'ppn', text: p.n + (p.n === 1 ? ' title' : ' titles') }) : null
      ]),
      h('span', { class: 'ppname', text: p.name }),
      h('span', { class: 'ppl' }, film ? ['in ', h('b', { text: film })] : [lg])
    ]);
  }
  // Home banner: the titles pinned in Admin > Home banner keep their slots, in that order. The rest of the 8 slots
  // are filled automatically from published titles with a banner image: half OTT now (on a platform, released in the
  // last 30 days), half in theatres or upcoming, newest first, with the other pool covering any shortfall.
  function homeBannerFeat() {
    var MAX = 8, pins = (S.featured || []).map(function (id) { return S.byId[id]; }).filter(Boolean).slice(0, MAX);
    var need = MAX - pins.length;
    if (need <= 0) return pins;
    var today = npToday(), cut = (function () { var t = new Date(); t.setDate(t.getDate() - 30); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); })();
    var used = {}; pins.forEach(function (m) { used[m.id] = true; });
    var pool = S.movies.filter(function (m) { var d = m.data; return !used[m.id] && d.published !== false && safeUrl(d.bannerUrl) && d.releaseDate; });
    var byRel = function (a, b) { return a.data.releaseDate < b.data.releaseDate ? 1 : a.data.releaseDate > b.data.releaseDate ? -1 : 0; };
    var ott = pool.filter(function (m) { var d = m.data; return String(d.platform || '').trim() && d.releaseDate <= today && d.releaseDate >= cut; }).sort(byRel);
    var thr = pool.filter(function (m) { var d = m.data; return ott.indexOf(m) === -1 && (d.section === 'In theatres' || d.releaseDate > today); }).sort(byRel);
    var oi = Math.ceil(need / 2), ti = need - oi;
    var a = ott.slice(0, oi), b = thr.slice(0, ti);
    var auto = a.concat(b, ott.slice(a.length), thr.slice(b.length)).slice(0, need);
    return pins.concat(auto);
  }
  function drawHome() {
    var v = $('view-home');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    if (!S.loaded) { v.appendChild(h('div', { class: 'wrapx' }, [h('div', { class: 'empty', text: S.loadMsg || 'Loading titles…' })])); return; }
    if (!S.movies.length) { v.appendChild(h('div', { class: 'wrapx' }, [h('div', { class: 'empty', text: 'No titles yet. Add some in Admin.' })])); return; }
    var feat = homeBannerFeat();
    if (!feat.length) {
      feat = S.movies.filter(function (m) { return safeUrl(m.data.bannerUrl); });
      homeSection('In theatres').forEach(function (m) { if (feat.length < 4 && feat.indexOf(m) === -1) feat.push(m); });
      if (!feat.length) feat = S.movies.slice(0, 3);
    }
    setHeroCtx('home', feat, 'heroBox');
    if (S.slide >= feat.length) S.slide = 0;
    var heroBox = h('div', { id: 'heroBox' });
    v.appendChild(heroBox);
    drawHero();
    // Only the home seed is in (the featured titles): the hero now, the rows once the catalogue arrives.
    if (S.seedOnly) { v.appendChild(h('div', { class: 'wrapx' }, [h('div', { class: 'empty', text: 'Loading titles…' })])); return; }

    // Taste setup no longer pops up on its own. The home shows a small progress card once the user has rated a film or followed someone (see tasteCard); the full setup opens from its button or from the account menu (Tune my taste).
    var tcard = tasteCard(); if (tcard) v.appendChild(tcard);
    var friendPicks = S.movies.filter(function (x) { return S.mine.following.length && score(x.id, S.mine.following).tot > 0; });
    var mine = myListRow();
    // Rows below the first screen are built as they come near it (lazySection): the home page holds thousands of
    // elements, and building them all at once kept phones busy just after the hero appeared.
    // Every row by its key; Admin › Home page › Categories sets their order and hides rows (homeLayout).
    var HOME_ROWS = {
      'tonight': function () { return tonightSection(); },
      'watchlist': function () { return lazySection(function () { return mine.length ? rowSection('My Watchlist', mine, { max: HOME_MAX, wlVerdict: true, upRowOnly: true }, h('span', { class: 'sub' }, [h('a', { href: '/my-list', text: 'See all' })])) : null; }, 0); },
      'trailers': function () { return lazySection(function () { return trailerSection(); }, 2); },
      'photos': function () { return lazySection(function () { return photosRow(); }, 'photos'); },
      'week': function () { return lazySection(function () { var l = newThisWeek(); return l.length >= 4 ? rowSection('New this week', l, { max: HOME_MAX, ottNew: true, seen3: true }, h('span', { class: 'sub', text: 'Out in cinemas and new on streaming' })) : null; }, 'week'); },
      'theatres': function () { return lazySection(function () { return rowSection('In theatres', pinFirst(homeSection('In theatres').slice().sort(function (a, b) {
        var ra = released(a), rb = released(b);
        if (ra !== rb) return ra ? -1 : 1;
        return ra ? (b.data.releaseDate || '').localeCompare(a.data.releaseDate || '') : (a.data.releaseDate || '').localeCompare(b.data.releaseDate || '');
      }), rowPins('In theatres')), { book: true, max: 24, inTheatresList: true, seen3: true }, h('span', { class: 'sub' }, ['Now showing, plus this week’s releases · ', h('a', { href: '/browse/movies-in-theatres', text: 'All films in theatres' })])); }, 3); },
      'stars': function () { return lazySection(function () { return starsSection(); }, 'stars'); },
      'taste': function () { return lazySection(function () { var p = tastePicks(14); return p.length ? rowSection('Matched to your taste', p.map(function (x) { return x.m; }), actOpts) : null; }, 16); },
      'faces': function () { return lazySection(function () { var fs = S.mine.faces || []; if (!fs.length) return null; var l = S.movies.filter(function (m) { if (m.data.published === false || myVerdict(m.id)) return false; var p = tasteFeatures(m).p; return fs.some(function (x) { return p[x]; }) && (isUpcoming(m) || (released(m) && daysSince(m.data.releaseDate) <= 400)); }).sort(function (a, b) { return String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); }); return rowSection('New from actors you follow', l, actOpts); }, 17); },
      'because': function () { return lazySection(function () { return becauseListSection(); }, 1); },
      'songs': function () { return lazySection(function () { return songSection(); }, 7); },
      'interviews': function () { return lazySection(function () { return interviewSection(); }, 'intv'); },
      'rate': function () { return lazySection(function () { return rateSection(); }, 4); },
      'unreviewed': function () { return unreviewedList(false).length ? lazySection(function () { return unreviewedRow(false, HOME_MAX); }, 'unrev') : null; },
      'friends': function () { return lazySection(function () { return friendPicks.length ? rowSection('Rated by people you follow', friendPicks, actOpts) : null; }, 5); },
      'coming': function () { return lazySection(function () { return rowSection('Coming soon', pinFirst(withDate(homeSection('Coming soon'), 'Coming soon').sort(function (a, b) { return (a.data.releaseDate || '9999').localeCompare(b.data.releaseDate || '9999'); }), rowPins('Coming soon')), { dateBadge: true, upIcons: true, max: 24 }, seeAll('/browse/movies-coming-soon')); }, 6); },
      'recentott': function () { return lazySection(function () { return recentOttSection(); }, 15); },
      'genres': function () { return lazySection(function () { return genreSection(); }, 8); },
      'awards': function () { return lazySection(function () { return awardsSection(); }, 'awards'); },
      'streaming': function () { return lazySection(function () { return rowSection('Streaming this year', streamingYearList(), { max: HOME_MAX, ottNew: true, ottMeta: streamingYearMeta, stream: true, seen3: true }, allStreamingLink()); }, 9); },
      'tv': function () { return lazySection(function () { return rowSection('TV shows', homeSection('TV shows'), maxOpts(HOME_MAX), seeAll('/browse/tv-shows')); }, 10); },
      'tvpromos': function () { return lazySection(function () { return tvPromoSection(); }, 11); },
      'years': function () { return lazySection(function () { return yearSection(); }, 12); },
      'catchup': function () { return lazySection(function () { return rowSection('Catch up on 2025–26 releases', homeSection('Older releases').filter(function (m) { return (m.data.releaseDate || '') >= '2025' && nowPlayingOf(m.data) !== 'out'; }).sort(function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); }).slice(0, 30), { stream: true, seen3: true }, h('span', { class: 'sub' }, [h('a', { href: '/browse/movies', text: 'Browse all' })])); }, 13); },
      'languages': function () { return lazySection(function () { return langSection(); }, 14); }
    };
    var lay = homeLayout(), rows = [];
    lay.order.forEach(function (k) {
      if (lay.hidden[k]) return;
      if (HOME_ROWS[k]) rows.push(HOME_ROWS[k]());
      else if (lay.cats[k]) { var c = lay.cats[k]; rows.push(lazySection(function () { return catRow(c); }, k)); }
    });
    rows.forEach(function (s) { if (s) v.appendChild(s); });
    v.appendChild(footer());
  }
  // ---------- home page layout and the admin's own categories (settings/layout, Admin › Home page › Categories) ----------
  // { order: [row keys], hidden: [row keys], cats: { <id>: { name, slug, intro, titles: [ids] } } }. Built-in rows use the
  // keys in HOME_DEFAULT; a category the admin made is 'c:<id>'. Rows missing from the saved order (new ones) go at the end.
  // Kept in step with scripts/build.mjs cleanLayout and app/admin.js HOME_BUILTIN.
  var HOME_DEFAULT = ['tonight', 'watchlist', 'trailers', 'photos', 'week', 'theatres', 'stars', 'because', 'taste', 'songs', 'interviews', 'rate', 'unreviewed', 'friends', 'faces', 'coming', 'recentott', 'genres', 'awards', 'streaming', 'tv', 'tvpromos', 'years', 'catchup', 'languages'];
  function catSlug(x) { return String(x || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60); }
  // New this week: films that opened in cinemas, and films that landed on a streaming service, in the last 7 days
  // (10 if a week is thin), newest first. A film counts on whichever of the two dates falls in the window.
  function newThisWeek() {
    var td = today(), back = function (n) { var d = new Date(Date.parse(td) - n * 864e5); return d.toISOString().slice(0, 10); };
    var pick = function (days) {
      var from = back(days);
      return S.movies.filter(function (m) {
        var d = m.data; if (d.published === false || isTv(m)) return false;
        var rel = d.releaseDate || '', st = streamDate(d);
        var a = rel >= from && rel <= td, b = st && st >= from && st <= td;
        if (!a && !b) return false;
        m._wk = b && (!a || st > rel) ? st : rel;
        return true;
      }).sort(function (x, y) { return y._wk.localeCompare(x._wk); });
    };
    var l = pick(7);
    return l.length >= 6 ? l : pick(10);
  }
  function cleanLayout(d) {
    d = d || {};
    var cats = {}, bySlug = {}, raw = d.cats && typeof d.cats === 'object' ? d.cats : {};
    Object.keys(raw).forEach(function (id) {
      var c = raw[id] || {}, name = typeof c.name === 'string' ? c.name.trim() : '', slug = catSlug(c.slug || name);
      if (!name || !slug || bySlug[slug]) return;
      var x = { key: 'c:' + id, id: id, name: name, slug: slug, intro: typeof c.intro === 'string' ? c.intro.trim() : '', homeMax: Math.min(50, Math.max(0, parseInt(c.homeMax, 10) || 0)),
        color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : CAT_COLOR, label: typeof c.label === 'string' && c.label.trim() ? c.label.trim().slice(0, 24) : 'Collection',
        mark: typeof c.mark === 'string' ? c.mark.trim().slice(0, 12) : '',
        titles: Array.isArray(c.titles) ? c.titles.filter(function (t, i, a) { return typeof t === 'string' && a.indexOf(t) === i; }) : [] };
      cats[x.key] = x; bySlug[slug] = x;
    });
    var known = function (k) { return HOME_DEFAULT.indexOf(k) !== -1 || !!cats[k]; }, order = [];
    (Array.isArray(d.order) ? d.order : []).forEach(function (k) { if (typeof k === 'string' && known(k) && order.indexOf(k) === -1) order.push(k); });
    HOME_DEFAULT.forEach(function (k, i) { if (order.indexOf(k) !== -1) return; var p = order.indexOf(HOME_DEFAULT[i - 1]); if (i && p !== -1) order.splice(p + 1, 0, k); else if (!i) order.unshift(k); else order.push(k); });
    Object.keys(cats).forEach(function (k) { if (order.indexOf(k) === -1) order.push(k); });
    var hidden = {}; (Array.isArray(d.hidden) ? d.hidden : []).forEach(function (k) { if (typeof k === 'string') hidden[k] = 1; });
    return { order: order, hidden: hidden, cats: cats, bySlug: bySlug };
  }
  var CAT_COLOR = '#8E1B26'; // a category's band colour when none is set
  function homeLayout() { return S.layout || (S.layout = cleanLayout(window.RS_LAYOUT)); }
  function catUrl(c) { return '/category/' + c.slug; }
  function catTitles(c) { return c.titles.map(function (id) { return S.byId[id]; }).filter(Boolean); }
  function catYears(list) {
    var ys = list.map(function (m) { return +(m.data.releaseDate || '').slice(0, 4); }).filter(function (y) { return y > 1900; });
    if (!ys.length) return '';
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    return lo === hi ? String(lo) : lo + '–' + hi;
  }
  // A category the admin made: a tinted band in its own colour (design A, "Themed category rows"), with a label, its
  // title count and years, the intro and See all. The first homeMax titles show here; the rest are on its own page.
  function catRow(c) {
    var list = catTitles(c);
    if (!list.length) return null;
    var n = list.length, yrs = catYears(list), see = h('a', { class: 'cbsee', href: catUrl(c) }, ['See all ' + n]);
    see.insertAdjacentHTML('beforeend', '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>');
    return h('section', { class: 'sect catband', 'aria-label': c.name, style: '--cb:' + c.color }, [
      c.mark ? h('div', { class: 'cbmark', 'aria-hidden': 'true', text: c.mark }) : null,
      h('div', { class: 'cbh' }, [
        h('div', { class: 'cbt' }, [
          h('div', { class: 'cbeye' }, [h('span', { class: 'cbtag', text: c.label }), h('span', { text: [seeN() ? n + (n === 1 ? ' title' : ' titles') : '', yrs].filter(Boolean).join(' · ') })]),
          h('h2', { text: c.name }),
          c.intro ? h('p', { text: c.intro }) : null
        ]),
        see
      ]),
      h('div', { class: 'rowx' }, list.slice(0, c.homeMax || HOME_MAX).map(function (m) { return posterCard(m, actOpts(m)); }))
    ]);
  }
  function catPageTitle(c) { return c ? c.name + ' | MoodnFlix' : 'MoodnFlix'; }
  function drawCategory() {
    var v = $('view-category');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    var c = homeLayout().bySlug[S.param], col = c ? [c.color, '#1A0E14'] : yearCol('0');
    if (!c) {
      v.appendChild(h('div', { class: 'wrapx' }, [h('div', { class: 'empty', text: S.layoutLive ? 'This category isn’t on MoodnFlix any more.' : 'Loading…' })]));
      if (S.layoutLive) setNoindex(true);
      v.appendChild(footer()); return;
    }
    document.title = catPageTitle(c);
    var list = catTitles(c);
    v.appendChild(h('section', { class: 'ghero', style: '--g1:' + col[0] + ';--g2:' + col[1] }, [
      h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › ', c.name]),
      h('h1', { class: 'display', text: c.name }),
      h('p', { text: c.intro || (S.loaded ? (seeN() ? list.length + (list.length === 1 ? ' title' : ' titles') + ', picked by MoodnFlix.' : 'Picked by MoodnFlix.') : 'Loading…') })
    ]));
    if (!S.loaded) return;
    var w = h('section', { class: 'wrapx', style: 'padding-top:18px', 'aria-label': c.name }); v.appendChild(w);
    if (!list.length) w.appendChild(h('div', { class: 'empty', text: 'No titles here yet.' }));
    else w.appendChild(h('div', { class: 'grid-posters' }, list.map(function (m) { return posterCard(m, actOpts(m)); })));
    v.appendChild(footer());
  }
  // ---------- genre landing pages: /genre/<slug> ----------
  function genreSlug(g) { return String(g || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
  function genreBySlug(sl) { sl = String(sl || '').toLowerCase(); for (var i = 0; i < GENRES.length; i++) if (genreSlug(GENRES[i]) === sl) return GENRES[i]; return ''; }
  function genreUrl(g) { return '/genre/' + genreSlug(g); }
  // Same as the pre-rendered genre pages (scripts/build.mjs GENRE_PAGES).
  function genreTitle(g) { return 'Indian ' + g + ' Movies & Series | MoodnFlix'; }
  function genreHref(G, page) {
    var q = []; if (G.lang) q.push('lang=' + encodeURIComponent(G.lang)); if (page > 1) q.push('page=' + page);
    return '/genre/' + G.genre + (q.length ? '?' + q.join('&') : '');
  }
  function drawGenre() {
    var v = $('view-genre');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    var G = S.gen, g = genreBySlug(G.genre), c = GENRE_COL[g] || ['#2B2F3D', '#4A5068'];
    var all = S.movies.filter(function (m) { return genreTags(m.data).indexOf(g) !== -1; });
    v.appendChild(h('section', { class: 'ghero', style: '--g1:' + c[0] + ';--g2:' + c[1] }, [
      h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › ', h('a', { href: '/browse', text: 'Browse' }), ' › ', g]),
      h('h1', { class: 'display', text: g }),
      h('p', { text: S.loaded ? (seeN() ? all.length.toLocaleString('en-IN') + ' ' : 'Browse ') + g.toLowerCase() + ' movies and series on MoodnFlix, with verdicts on whether each is a must watch, worth a watch or not worth it.' : 'Loading…' })
    ]));
    v.appendChild(h('nav', { class: 'gnav', 'aria-label': 'Other genres' }, GENRES.map(function (x) {
      return h('a', { class: 'chip', href: genreUrl(x), 'aria-current': x === g ? 'page' : null, 'aria-pressed': String(x === g), text: x });
    })));
    if (!S.loaded) return;
    var lc = g.toLowerCase();
    var w = h('section', { class: 'wrapx', style: 'padding-top:18px', 'aria-label': g + ' titles' }); v.appendChild(w);
    var langs = {}; all.forEach(function (m) { langsOf(m.data).forEach(function (l) { langs[l] = 1; }); });
    function sel(id, label, val, opts, onc) {
      var e = h('select', { class: 'in', id: id }, opts.map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === val }); }));
      e.addEventListener('change', function () { onc(e.value); G.page = 1; e.blur(); render(true); });
      return h('div', { class: 'field', style: 'min-width:160px;flex:0 1 220px' }, [h('label', { class: 'l', for: id, text: label }), e]);
    }
    w.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;gap:12px;margin-bottom:18px' }, [
      sel('gLang', 'Language', G.lang, [['', 'All languages']].concat(Object.keys(langs).sort().map(function (l) { return [l, l]; })), function (x) { G.lang = x; })
    ]));
    var list = all.filter(function (m) { return !G.lang || langsOf(m.data).indexOf(G.lang) !== -1; });
    list.sort(function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || '') || (a.data.title || '').localeCompare(b.data.title || ''); });
    if (!list.length) { w.appendChild(h('div', { class: 'empty', text: 'No ' + lc + ' titles here yet.' })); v.appendChild(footer()); return; }
    var PER = gridPer(w), pages = Math.ceil(list.length / PER); G.page = Math.min(Math.max(1, G.page || 1), pages);
    syncListUrl(genreHref(G, G.page));
    var from = (G.page - 1) * PER;
    if (seeN()) w.appendChild(h('div', { class: 'sub', style: 'margin-bottom:14px', text: list.length > PER ? 'Showing ' + (from + 1) + '–' + Math.min(from + PER, list.length) + ' of ' + list.length.toLocaleString('en-IN') + ' titles' : list.length + (list.length === 1 ? ' title' : ' titles') }));
    w.appendChild(h('div', { class: 'grid-posters' }, list.slice(from, from + PER).map(function (m) { return posterCard(m, actOpts(m)); })));
    if (pages > 1) w.appendChild(pagerNav(G.page, pages, function (n) { return genreHref(G, n); }));
    v.appendChild(footer());
  }

  // Full-screen trailer player over the current page; Esc, the close button or a click outside the video closes it.
  // queue: { list: [{m, x}], i } — the row the video was opened from, so the next one can follow.
  function openTrailerOverlay(m, x, opener, queue, keepMini, startAt) {
    // A video you open yourself starts full size, unless the mini player is already showing: then it plays there.
    if (!keepMini && !(S.tov && S.tovMini)) S.tovMini = false;
    var st = startAt > 1 ? Math.floor(startAt) : 0;
    trk('video_open', { title_id: m.id, video_type: x.seg || '', video_title: x.title || '', source: S.route });
    closeTrailerOverlay();
    var d = m.data, media;
    if (x.yt) media = h('iframe', { src: 'https://www.youtube-nocookie.com/embed/' + x.yt + '?autoplay=1&rel=0&playsinline=1&modestbranding=1&enablejsapi=1' + (st ? '&start=' + st : '') + '&origin=' + encodeURIComponent(location.origin), title: d.title + ' · ' + x.title,
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' });
    else { media = h('video', { src: x.clip, controls: true, autoplay: true, playsinline: true }); media.setAttribute('aria-label', d.title + ' · ' + x.title); if (st) media.addEventListener('loadedmetadata', function () { try { media.currentTime = st; } catch (e) {} }, { once: true }); setTimeout(function () { safePlay(media); }, 0); }
    var close = h('button', { type: 'button', class: 'tov-x', 'aria-label': 'Close video', text: '×', on: { click: function () { S.tovMini = false; closeTrailerOverlay(); } } });
    // Go to the title's page from the player: close it, remember the home row it was opened from, then navigate.
    var toPage = function (e) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); e.stopPropagation();
      var href = movieUrl(m);
      if (S.route === 'home' && opener && opener.closest) {
        var sec = opener.closest('.view section[aria-label]'), row = sec && sec.querySelector('.rowx');
        S.homeSpot = sec ? { label: sec.getAttribute('aria-label'), left: row ? row.scrollLeft : 0 } : null;
      }
      // The video keeps playing while you go to the page: the full player shrinks to the mini player (on phones, the bar
      // docked at the bottom).
      if (!S.tovMini) { if (S.tov && (tovMiniOk() || tovPhone())) setTovMini(true, true); else { S.tov && (S.tov.opener = null); closeTrailerOverlay(); } }
      if (S.route === 'title' && location.pathname === href) return;
      go(href);
    };
    var more = h('a', { class: 'btn small tov-go', href: movieUrl(m), text: isTv(m) ? 'Go to show page' : 'Go to movie page', on: { click: toPage } });
    var vu = videoUrl(m, x.yt), vp = vu && videoPaths(m.data).filter(function (p) { return p.yt === x.yt; })[0];
    var shareB = vu ? h('button', { type: 'button', class: 'btn small tov-go', text: 'Share', on: { click: function () { shareVideo(m, vp, vu); } } }) : null;
    // Autoplay: the next video in the row plays when this one ends. On by default; the choice is remembered.
    var hasNext = !!(queue && queue.list && queue.list[queue.i + 1]);
    var auto = hasNext ? h('button', { type: 'button', class: 'tov-auto', role: 'switch', 'aria-checked': String(tovAutoplay()), title: 'Play the next video in the row when this one ends',
      on: { click: function () { var on = !tovAutoplay(); try { localStorage.setItem('rs_autoplay', on ? '1' : '0'); } catch (e) {} auto.setAttribute('aria-checked', String(on)); if (S.tov && S.tov.autoChanged) S.tov.autoChanged(on); } } },
      [h('span', { class: 'tov-sw', 'aria-hidden': 'true' }), h('span', { text: 'Autoplay' })]) : null;
    // Mini player (desktop): the video shrinks to a corner and keeps playing while you browse. The player itself is never
    // moved in the page, so it doesn't restart.
    var miniB = tovMiniOk() ? h('button', { type: 'button', class: 'tov-mn', on: { click: function () { setTovMini(!S.tovMini); } } }, [icon('pip', 18), h('span', { class: 'tov-mnl' })]) : null;
    // Previous / next in the row the video was opened from (Songs, Trailers, the home rows). Shift+P and Shift+N too.
    var what = x.cat === 'songs' ? 'song' : x.cat === 'trailers' ? 'trailer' : 'video';
    var qPrev = queue && queue.list && queue.i > 0 ? queue.list[queue.i - 1] : null, qNext = queue && queue.list ? queue.list[queue.i + 1] : null;
    var step = function (d2) { var q = d2 < 0 ? qPrev : qNext; if (q && q.m && q.x) openTrailerOverlay(q.m, q.x, opener, { list: queue.list, i: queue.i + d2 }, true); };
    var navB = function (d2) {
      var q = d2 < 0 ? qPrev : qNext, lab = (d2 < 0 ? 'Previous ' : 'Next ') + what;
      return h('button', { type: 'button', class: 'tov-nav', disabled: !q, 'aria-label': q ? lab + ': ' + q.m.data.title + (q.x.title ? ' · ' + q.x.title : '') : lab, title: q ? lab + ' (Shift+' + (d2 < 0 ? 'P' : 'N') + ')' : 'No ' + lab.toLowerCase(), on: { click: function () { step(d2); } } },
        d2 < 0 ? [h('span', { 'aria-hidden': 'true', text: '‹' }), h('span', { class: 'tov-nl', text: lab })] : [h('span', { class: 'tov-nl', text: lab }), h('span', { 'aria-hidden': 'true', text: '›' })]);
    };
    var navs = qPrev || qNext ? h('div', { class: 'tov-navs', role: 'group', 'aria-label': 'Previous and next ' + what }, [navB(-1), navB(1)]) : null;
    // Repeat (songs): play the same song again when it ends, instead of moving on. Remembered like Autoplay.
    var isSong = x.cat === 'songs';
    if (isSong && media.tagName === 'VIDEO') media.loop = tovRepeat();
    var repB = isSong ? h('button', { type: 'button', class: 'tov-auto tov-rep', role: 'switch', 'aria-checked': String(tovRepeat()), title: 'Play this song again when it ends',
      on: { click: function () { var on = !tovRepeat(); try { localStorage.setItem('rs_repeat', on ? '1' : '0'); } catch (e) {} repB.setAttribute('aria-checked', String(on)); if (media.tagName === 'VIDEO') media.loop = on; if (on && S.tov && S.tov.hideNext) S.tov.hideNext(); } } },
      [h('span', { class: 'tov-sw', 'aria-hidden': 'true' }), h('span', { text: 'Repeat' })]) : null;
    var box = h('div', { class: 'tov', role: 'dialog', 'aria-modal': 'true', 'aria-label': d.title + ' · ' + x.title }, [
      h('div', { class: 'tov-bar' }, [
        tovMiniOk() ? h('button', { type: 'button', class: 'tov-grip', 'aria-label': 'Move the mini player: drag, or use the arrow keys', title: 'Drag to move', text: '⠿' }) : null,
        h('div', { class: 'tov-t' }, [h('a', { class: 'tov-tl', href: movieUrl(m), text: d.title, on: { click: toPage } }), h('span', { class: 'note', text: ' · ' + x.title })]),
        h('div', { class: 'tov-acts' }, [navs, repB, auto, shareB, more, miniB, close])
      ]),
      h('div', { class: 'tov-v' }, [media])
    ]);
    box.addEventListener('click', function (e) { if (e.target === box && !S.tovMini && !box.classList.contains('tov-m')) closeTrailerOverlay(); });
    // Keys while a video is open (not while typing in a box): Esc closes the big player; Shift+N / Shift+P next / previous;
    // I mini player on / off (wide screens); F full screen on / off. While the YouTube player itself has focus, YouTube's own keys apply.
    S.tov = { node: box, opener: opener, miniB: miniB, key: function (e) {
      var ae = document.activeElement || {}, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName || '') || ae.isContentEditable, plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key === 'Escape') { if (!S.tovMini && !fsEl()) closeTrailerOverlay(); }
      else if (typing || !plain) return;
      else if (e.shiftKey && (e.key === 'N' || e.key === 'P')) { e.preventDefault(); step(e.key === 'N' ? 1 : -1); }
      else if (!e.shiftKey && (e.key === 'i' || e.key === 'I') && tovMiniOk() && !fsEl()) { e.preventDefault(); setTovMini(!S.tovMini); }
      else if (!e.shiftKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); toggleFs(media); }
    } };
    document.addEventListener('keydown', S.tov.key);
    if (isSong) { S.tov.repeatOn = tovRepeat; if (media.tagName !== 'VIDEO') repeatYt(S.tov, media); }
    if (tovPhone()) tovMobile(box, { m: m, x: x, media: media, queue: queue, opener: opener, toPage: toPage, vu: vu, what: what, auto: auto });
    upNext(box, media, opener, queue);
    document.body.appendChild(box);
    if (!tovMiniOk() && !tovPhone()) S.tovMini = false;
    setTovMini(!!S.tovMini, true);
    if (!S.tovMini && !S.tov.phone) close.focus();
  }
  // Mini player helpers. miniOn: a video is playing in the corner. toMini: play this video of the title there, with the
  // title's other videos as previous / next. ytClock: follow an inline YouTube player's position, so moving it to the
  // mini player carries on from the same moment.
  function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function toggleFs(el) {
    try {
      if (fsEl()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      var go = el.requestFullscreen || el.webkitRequestFullscreen; if (go) { var p = go.call(el); if (p && p.catch) p.catch(function () {}); }
    } catch (e) {}
  }
  function miniOn() { return !!(S.tov && S.tovMini); }
  function titleQueue(m, x) {
    var list = vidItems(m).filter(function (y) { return y.yt || y.clip; }).map(function (y) { return { m: m, x: y }; });
    var i = -1; list.some(function (q, k) { if (q.x === x || (x.yt && q.x.yt === x.yt) || (x.clip && q.x.clip === x.clip)) { i = k; return true; } return false; });
    return i === -1 ? null : { list: list, i: i };
  }
  function toMini(m, x, startAt) { if (!x) return; S.tovMini = true; openTrailerOverlay(m, x, null, titleQueue(m, x), true, startAt); }
  function ytClock(frame) {
    var YT = 'https://www.youtube-nocookie.com';
    frame._t = 0;
    var onMsg = function (e) {
      if (!frame.isConnected) { window.removeEventListener('message', onMsg); return; }
      if (e.origin !== YT || e.source !== frame.contentWindow) return;
      var m; try { m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (er) { return; }
      if (m && m.info && typeof m.info === 'object' && typeof m.info.currentTime === 'number') frame._t = m.info.currentTime;
    };
    var hello = function () { try { frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'rs-inl', channel: 'widget' }), YT); } catch (er) {} };
    window.addEventListener('message', onMsg);
    frame.addEventListener('load', function () { hello(); setTimeout(hello, 1000); });
    return frame;
  }
  function miniBtn(cls, onClick) {
    return tovMiniOk() ? h('button', { type: 'button', class: cls, title: 'Keep watching in a small player while you browse', on: { click: onClick } }, [icon('pip', 16), h('span', { text: 'Mini player' })]) : null;
  }
  function tovRepeat() { try { return localStorage.getItem('rs_repeat') === '1'; } catch (e) { return false; } }
  // Repeat for a YouTube song: when the player reports the end (state 0), go back to the start and play again.
  function repeatYt(t, media) {
    var YT = 'https://www.youtube-nocookie.com';
    var send = function (func, args) { try { media.contentWindow.postMessage(JSON.stringify({ event: 'command', func: func, args: args || [], id: 'rs-tov', channel: 'widget' }), YT); } catch (e) {} };
    var onMsg = function (e) {
      if (e.origin !== YT || e.source !== media.contentWindow || S.tov !== t || !tovRepeat()) return;
      var m; try { m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (er) { return; }
      var ended = m && ((m.event === 'onStateChange' && m.info === 0) || (m.info && typeof m.info === 'object' && m.info.playerState === 0));
      if (ended) { send('seekTo', [0, true]); send('playVideo'); }
    };
    var hello = function () {
      try {
        media.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'rs-tov', channel: 'widget' }), YT);
        media.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 'rs-tov', channel: 'widget' }), YT);
      } catch (er) {}
    };
    window.addEventListener('message', onMsg);
    media.addEventListener('load', function () { hello(); setTimeout(hello, 1000); });
    var prev = t.cleanup; t.cleanup = function () { window.removeEventListener('message', onMsg); if (prev) prev(); };
  }
  function tovAutoplay() { try { return localStorage.getItem('rs_autoplay') !== '0'; } catch (e) { return true; } }
  function tovMiniOk() { try { return window.matchMedia('(min-width: 900px) and (hover: hover)').matches; } catch (e) { return false; } }
  // Mini player position: dragged by its title bar (or the ⠿ grip, which also takes the arrow keys), kept inside the
  // window and remembered in this browser. No position saved = the bottom-right corner.
  function miniPos() { try { var p = JSON.parse(localStorage.getItem('rs_mini_pos') || 'null'); return p && isFinite(p.x) && isFinite(p.y) ? p : null; } catch (e) { return null; } }
  function placeMini(node, p, save) {
    if (!p) { node.style.left = node.style.top = node.style.right = node.style.bottom = ''; return; }
    var w = node.offsetWidth || 420, ht = node.offsetHeight || 280, m = 8;
    var x = Math.max(m, Math.min(window.innerWidth - w - m, p.x)), y = Math.max(m, Math.min(window.innerHeight - ht - m, p.y));
    node.style.left = x + 'px'; node.style.top = y + 'px'; node.style.right = 'auto'; node.style.bottom = 'auto';
    if (save) try { localStorage.setItem('rs_mini_pos', JSON.stringify({ x: Math.round(x), y: Math.round(y) })); } catch (e) {}
  }
  function miniDrag(t) {
    if (t.dragOn) return; t.dragOn = true;
    var node = t.node, bar = node.querySelector('.tov-bar'), grip = node.querySelector('.tov-grip'); if (!bar) return;
    var start = null, moved = false;
    // Starts on the title too (it's a link): a press that moves more than 4px drags and the click is dropped; a plain click still opens the page.
    bar.addEventListener('pointerdown', function (e) {
      if (!S.tovMini || S.tov !== t || e.button !== 0) return;
      if (e.target.closest('button, input, select') && !e.target.closest('.tov-grip')) return;
      var r = node.getBoundingClientRect(); start = { px: e.clientX, py: e.clientY, x: r.left, y: r.top, id: e.pointerId }; moved = false;
      if (e.target.closest('.tov-grip')) e.preventDefault();
    });
    document.addEventListener('pointermove', function (e) {
      if (!start || e.pointerId !== start.id) return;
      var dx = e.clientX - start.px, dy = e.clientY - start.py;
      if (!moved) { if (Math.abs(dx) + Math.abs(dy) < 5) return; moved = true; node.classList.add('tov-dragging'); }
      placeMini(node, { x: start.x + dx, y: start.y + dy }, false);
    });
    var end = function (e) {
      if (!start || (e && e.pointerId !== start.id)) return; start = null;
      if (!moved) return;
      node.classList.remove('tov-dragging');
      var r = node.getBoundingClientRect(); placeMini(node, { x: r.left, y: r.top }, true);
      setTimeout(function () { moved = false; }, 0); // the click that may follow this pointerup is dropped first
    };
    document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
    bar.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    bar.addEventListener('dragstart', function (e) { if (S.tovMini) e.preventDefault(); });
    if (grip) grip.addEventListener('keydown', function (e) {
      var k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!k || !S.tovMini) return;
      e.preventDefault(); var r = node.getBoundingClientRect(), d = e.shiftKey ? 80 : 24;
      placeMini(node, { x: r.left + k[0] * d, y: r.top + k[1] * d }, true);
    });
  }
  window.addEventListener('resize', function () { if (S.tov && S.tovMini && miniPos()) placeMini(S.tov.node, miniPos(), false); });
  function setTovMini(on, quiet) {
    var t = S.tov; if (!t) return;
    S.tovMini = on;
    t.node.classList.toggle('tov-mini', on);
    if (t.phone) { if (t.phoneMini) t.phoneMini(on); }
    else if (on) { miniDrag(t); var mp = miniPos(); if (mp) requestAnimationFrame(function () { if (S.tov === t && S.tovMini) placeMini(t.node, mp, false); }); } else placeMini(t.node, null);
    t.node.setAttribute('aria-modal', on ? 'false' : 'true');
    document.body.classList.toggle('tov-open', !on);
    if (t.miniB) {
      t.miniB.setAttribute('aria-label', on ? 'Back to the full-size player' : 'Mini player: keep watching while you browse');
      t.miniB.title = on ? 'Full size (I)' : 'Mini player (I)';
      t.miniB.querySelector('.tov-mnl').textContent = on ? '' : 'Mini player';
    }
    if (!quiet && !on) { var x = t.node.querySelector('.tov-x'); if (x) x.focus(); }
    if (!quiet && on && t.opener && t.opener.isConnected) t.opener.focus({ preventScroll: true });
  }
  // ---------- Phone trailer screen (mobile web) ----------
  // On phones the trailer player is its own screen: the video under a slim bar (⌄ mini player, position in the row, Full
  // screen on Android, Share), the title and when it's out, four buttons (Remind me / Book tickets / Watch, Watchlist,
  // Copy link, Movie page) and one Up next card (the full row in a sheet). Cinema mode: 3 s after the video plays, or after
  // 3 s without a touch, everything but the video fades; a tap brings it back, and pausing keeps it. Taps on the picture
  // belong to YouTube's player, so while faded a clear layer over it takes the first tap. Swipe down (or ⌄, or Movie page)
  // shrinks it to the mini player: the same player, full width and at least 200 px tall (YouTube's minimum for embeds),
  // docked at the bottom while you browse. Turned sideways, the video fills the screen with the controls over it.
  // iPhones can't go full screen or lock the rotation from a web page, so they get a one-time "turn sideways" hint
  // instead of the Full screen button. Desktop keeps the pop-up player above.
  function tovPhone() { try { return window.matchMedia('(pointer: coarse) and (max-width: 950px), (pointer: coarse) and (max-height: 500px)').matches; } catch (e) { return false; } }
  function isIOS() { var u = navigator.userAgent || ''; return /iP(hone|od|ad)/.test(u) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  var TSVG = { down: '<path d="M6 9l6 6 6-6"/>', up: '<path d="M6 15l6-6 6 6"/>', expand: '<path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/>',
    shrink: '<path d="M9 4v5H4"/><path d="M15 4v5h5"/><path d="M9 20v-5H4"/><path d="M15 20v-5h5"/>', pause: '<path d="M8 5v14"/><path d="M16 5v14"/>',
    x: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>', rotate: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M20 15a8 8 0 0 1-5 6"/><path d="M15 21h3v-3"/>' };
  function tic(n, sz) { var s = h('span', { class: 'ic', 'aria-hidden': 'true' }); s.innerHTML = '<svg width="' + (sz || 20) + '" height="' + (sz || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (TSVG[n] || ICONS[n] || '') + '</svg>'; return s; }
  function tovMobile(box, c) {
    var t = S.tov, m = c.m, d = m.data, x = c.x, media = c.media, q = c.queue && c.queue.list ? c.queue : null;
    t.phone = true; box.classList.add('tov-m');
    var yt = media.tagName !== 'VIDEO', YT = 'https://www.youtube-nocookie.com';
    var playing = true, timer = 0, sheetOpen = false, cleanups = [];
    var stop = function (e) { if (e) e.stopPropagation(); };
    var cmd = function (f) {
      if (yt) { try { media.contentWindow.postMessage(JSON.stringify({ event: 'command', func: f, args: [], id: 'rs-tm', channel: 'widget' }), YT); } catch (e) {} }
      else if (f === 'pauseVideo') media.pause(); else safePlay(media);
    };
    var ib = function (lab, ic, on) { return h('button', { type: 'button', class: 'tm-ib', 'aria-label': lab, on: { click: function (e) { stop(e); on(e); } } }, [tic(ic, 22)]); };

    // Top bar
    var canFs = !isIOS() && !!(document.documentElement.requestFullscreen && window.screen && screen.orientation && screen.orientation.lock);
    var fsB = canFs ? h('button', { type: 'button', class: 'tm-fs', on: { click: function (e) { stop(e); goFs(); } } }, [tic('expand', 18), h('span', { class: 'tm-fsl', text: 'Full screen' })]) : null;
    function goFs() {
      if (fsEl() === box) { try { screen.orientation.unlock(); } catch (e) {} toggleFs(box); return; }
      var p; try { p = box.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { return; }
      if (p && p.then) p.then(function () { try { var l = screen.orientation.lock('landscape'); if (l && l.catch) l.catch(function () {}); } catch (e) {} }, function () {});
    }
    var onFs = function () {
      var on = fsEl() === box; box.classList.toggle('tm-isfs', on);
      if (fsB) { fsB.querySelector('.tm-fsl').textContent = on ? 'Exit' : 'Full screen'; fsB.replaceChild(tic(on ? 'shrink' : 'expand', 18), fsB.firstChild); }
      if (!on) { try { screen.orientation.unlock(); } catch (e) {} }
    };
    document.addEventListener('fullscreenchange', onFs); cleanups.push(function () { document.removeEventListener('fullscreenchange', onFs); });
    var vp = x.yt ? videoPaths(d).filter(function (p) { return p.yt === x.yt; })[0] : null;
    var cap = c.what.charAt(0).toUpperCase() + c.what.slice(1);
    var top = h('div', { class: 'tm-top' }, [
      ib('Minimise to the mini player', 'down', function () { setTovMini(true); }),
      h('span', { class: 'tm-cnt', text: q && q.list.length > 1 ? cap + ' ' + (q.i + 1) + ' of ' + q.list.length : '' }),
      h('span', { class: 'tm-lt' }, [h('b', { text: d.title }), h('span', { text: ' · ' + (x.title || '') })]),
      fsB,
      c.vu ? ib('Share', 'share', function () { shareVideo(m, vp, c.vu); }) : null
    ]);

    // Title, when it's out
    var up = isUpcoming(m), np = nowPlayingOf(d), rd = String(d.releaseDate || '');
    var when = up ? (/^\d{4}-\d{2}-\d{2}$/.test(rd) ? (isTv(m) ? 'Premieres ' : 'In cinemas ') + fmtDate(rd, true) : 'Coming soon')
      : !isTv(m) && np === 'theatres' ? 'In cinemas now' : d.platform ? 'On ' + d.platform : rd.slice(0, 4);
    var info = h('div', { class: 'tm-info' }, [
      h('span', { class: 'tm-k', text: String(x.title || x.kind || 'Video').toUpperCase() }),
      h('a', { class: 'tm-tl', href: movieUrl(m), text: d.title, on: { click: c.toPage } }),
      h('span', { class: 'tm-meta', text: [when, langOf(d), d.genre].filter(Boolean).join(' · ') })
    ]);

    // Four buttons: the first depends on the film (reminder before release, tickets in cinemas, the service when streaming)
    var aBtn = function (cls, ic, label, on) { return h('button', { type: 'button', class: 'tm-a ' + cls, on: { click: function (e) { stop(e); on(e); } } }, [tic(ic, 20), h('span', { class: 'tm-al', text: label })]); };
    var first = null;
    if (up) first = aBtn('tm-p', 'bell', '', function () { toggleRemind(m.id); paint(); });
    else if (!isTv(m) && np === 'theatres' && hasBooking(d)) { first = bookBtn(m, 'tm-a tm-p'); if (first) { var lab = first.textContent; first.textContent = ''; first.appendChild(tic('ticket', 20)); first.appendChild(h('span', { class: 'tm-al', text: lab === 'Book tickets' ? 'Tickets' : lab })); } }
    else if (safeUrl(d.platformUrl)) first = h('a', { class: 'tm-a tm-p', href: d.platformUrl, target: '_blank', rel: 'noopener', 'aria-label': 'Watch' + (d.platform ? ' on ' + d.platform : '') }, [tic('play', 20), h('span', { class: 'tm-al', text: 'Watch' })]);
    var listB = aBtn('', 'plus', '', function () { toggleList(m.id); paint(); });
    var copyB = aBtn('tm-a-copy', 'link', 'Copy link', function () { copyText(location.origin + (c.vu || movieUrl(m)), 'Link copied'); });
    var pageB = h('a', { class: 'tm-a tm-a-page', href: movieUrl(m), on: { click: c.toPage } }, [tic('film', 20), h('span', { class: 'tm-al', text: isTv(m) ? 'Show page' : 'Movie page' })]);
    function paint() {
      if (up && first) { var r = hasReminder(m.id); first.setAttribute('aria-pressed', String(r)); first.querySelector('.tm-al').textContent = r ? 'Reminder set' : 'Remind me'; }
      var l = inList(m.id); listB.setAttribute('aria-pressed', String(l)); listB.replaceChild(tic(l ? 'check' : 'plus', 20), listB.firstChild);
      listB.querySelector('.tm-al').textContent = l ? 'On watchlist' : 'Watchlist';
    }
    paint();
    var acts = h('div', { class: 'tm-acts' }, [first, listB, copyB, pageB]);

    // iPhones: a one-time hint to turn sideways (they can't go full screen from a page)
    var hint = null;
    var hintSeen = function () { try { return localStorage.getItem('rs_rot_hint') === '1'; } catch (e) { return true; } };
    var hintDone = function () { try { localStorage.setItem('rs_rot_hint', '1'); } catch (e) {} if (hint && hint.parentNode) hint.parentNode.removeChild(hint); };
    if (isIOS() && !hintSeen()) hint = h('div', { class: 'tm-hint', role: 'note' }, [tic('rotate', 22), h('span', { text: 'Turn your phone sideways for full screen' }), ib('Dismiss', 'x', hintDone)]);
    var onRot = function () { if (window.innerWidth > window.innerHeight && hint) hintDone(); };
    window.addEventListener('resize', onRot); cleanups.push(function () { window.removeEventListener('resize', onRot); });

    // Up next: the next video only; the rest of the row in a sheet
    var nx = q && q.list[q.i + 1], rest = q ? q.list.slice(q.i + 1) : [];
    var playAt = function (k) { var it = q.list[k]; if (it && it.m && it.x) openTrailerOverlay(it.m, it.x, c.opener, { list: q.list, i: k }, true); };
    var thumbOf = function (it) { return it.x.yt ? h('img', { src: 'https://i.ytimg.com/vi/' + it.x.yt + '/mqdefault.jpg', alt: '', width: 320, height: 180, loading: 'lazy' }) : h('span', { class: 'ph', style: artLazy(it.m, 'banner', 320).style }); };
    var autoSw = nx ? h('button', { type: 'button', class: 'tm-auto', role: 'switch', 'aria-checked': String(tovAutoplay()), on: { click: function (e) {
      stop(e); var on = !tovAutoplay(); try { localStorage.setItem('rs_autoplay', on ? '1' : '0'); } catch (er) {} autoSw.setAttribute('aria-checked', String(on));
      if (c.auto) c.auto.setAttribute('aria-checked', String(on)); if (t.autoChanged) t.autoChanged(on); nxSub.textContent = (nx.x.title || '') + (on ? ' · plays next' : '');
    } } }, [h('span', { text: 'Autoplay' }), h('span', { class: 'tov-sw', 'aria-hidden': 'true' })]) : null;
    var nxSub = nx ? h('span', { class: 'tm-ns', text: (nx.x.title || '') + (tovAutoplay() ? ' · plays next' : '') }) : null;
    var sheet = null;
    function openSheet() {
      if (sheet) return; sheetOpen = true; clearTimeout(timer);
      sheet = h('div', { class: 'tm-sheet', role: 'dialog', 'aria-label': 'Up next' }, [
        h('div', { class: 'tm-shw' }, [h('span', { class: 'tm-grab', 'aria-hidden': 'true' }),
          h('div', { class: 'tm-sh' }, [h('b', { text: 'Up next' }), ib('Close the list', 'down', closeSheet)])]),
        h('div', { class: 'tm-sl' }, rest.map(function (it, j) {
          return h('button', { type: 'button', class: 'tm-row', on: { click: function (e) { stop(e); playAt(q.i + 1 + j); } } }, [h('span', { class: 'tm-th' }, [thumbOf(it)]),
            h('span', { class: 'tm-rb' }, [h('b', { text: it.m.data.title }), h('span', { text: it.x.title || '' })])]);
        }))
      ]);
      box.appendChild(sheet); var f = sheet.querySelector('.tm-row'); if (f) f.focus({ preventScroll: true });
      // Drag the top of the sheet down to close it
      var shw = sheet.querySelector('.tm-shw'), ds = null, shEl = sheet;
      shw.addEventListener('pointerdown', function (e) { if (e.target.closest('button')) return; ds = { x: e.clientX, y: e.clientY, id: e.pointerId }; try { shw.setPointerCapture(e.pointerId); } catch (er) {} });
      shw.addEventListener('pointermove', function (e) { if (!ds || e.pointerId !== ds.id) return; var dy = e.clientY - ds.y; if (dy > 0) shEl.style.transform = 'translateY(' + dy + 'px)'; });
      shw.addEventListener('pointerup', function (e) { if (!ds || e.pointerId !== ds.id) return; var dy = e.clientY - ds.y, dx = e.clientX - ds.x; ds = null; if (dy > 60 && dy > Math.abs(dx)) closeSheet(); else shEl.style.transform = ''; });
      shw.addEventListener('pointercancel', function () { ds = null; shEl.style.transform = ''; });
    }
    function closeSheet() { if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet); sheet = null; sheetOpen = false; schedule(); }
    var next = nx ? h('div', { class: 'tm-next' + (rest.length > 1 ? ' tm-swipe' : '') }, [
      rest.length > 1 ? h('button', { type: 'button', class: 'tm-handle', 'aria-label': 'Show all up next', on: { click: function (e) { stop(e); openSheet(); } } }) : null,
      h('div', { class: 'tm-nh' }, [h('span', { class: 'tm-nk', text: 'UP NEXT' }), autoSw]),
      h('button', { type: 'button', class: 'tm-nrow', 'aria-label': 'Play next: ' + nx.m.data.title + (nx.x.title ? ' · ' + nx.x.title : ''), on: { click: function (e) { stop(e); playAt(q.i + 1); } } },
        [h('span', { class: 'tm-th' }, [thumbOf(nx)]), h('span', { class: 'tm-rb' }, [h('b', { text: nx.m.data.title }), nxSub])]),
      rest.length > 1 ? h('button', { type: 'button', class: 'tm-nall', on: { click: function (e) { stop(e); openSheet(); } } }, [tic('up', 18), h('span', { text: 'See all ' + rest.length + ' up next' })]) : null
    ]) : null;
    // Swipe up on the Up next card (or tap its handle) opens the full list
    if (next && rest.length > 1) {
      var us = null, swallow = false;
      next.addEventListener('pointerdown', function (e) { us = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
      next.addEventListener('pointerup', function (e) {
        if (!us || e.pointerId !== us.id) return; var dy = e.clientY - us.y, dx = e.clientX - us.x; us = null;
        if (dy < -40 && -dy > Math.abs(dx) * 1.5) { swallow = true; setTimeout(function () { swallow = false; }, 80); openSheet(); }
      });
      next.addEventListener('pointercancel', function () { us = null; });
      next.addEventListener('click', function (e) { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
    }

    // Mini player bar (shown only when docked)
    var playB = ib('Pause', 'pause', function () { cmd(playing ? 'pauseVideo' : 'playVideo'); });
    var paintPlay = function () { playB.setAttribute('aria-label', playing ? 'Pause' : 'Play'); playB.replaceChild(tic(playing ? 'pause' : 'play', 22), playB.firstChild); };
    var dock = h('div', { class: 'tm-dock' }, [
      h('button', { type: 'button', class: 'tm-dt', 'aria-label': 'Open the trailer full screen', on: { click: function (e) { stop(e); setTovMini(false); } } },
        [h('b', { text: d.title }), h('span', { text: (x.title || '') + ' · tap to open' })]),
      playB,
      ib('Open full screen', 'up', function () { setTovMini(false); }),
      ib('Stop', 'x', function () { S.tovMini = false; closeTrailerOverlay(); })
    ]);
    var bar = h('div', { class: 'tm-prog', 'aria-hidden': 'true' }, [h('i')]);

    // Cinema mode
    var vbox = box.querySelector('.tov-v');
    var catcher = h('button', { type: 'button', class: 'tm-catch', 'aria-label': 'Show the controls', on: { click: function (e) { stop(e); wake(); } } });
    vbox.appendChild(catcher); vbox.appendChild(bar);
    var tapHint = h('span', { class: 'tm-taph', 'aria-hidden': 'true', text: 'Tap anywhere for controls' });
    var dimmed = function () { return box.classList.contains('tm-dim'); };
    function dim(on) {
      box.classList.toggle('tm-dim', on);
      // the "tap anywhere" hint shows the first time the controls fade in a visit
      if (on && !S.tmTapHint) { S.tmTapHint = true; box.classList.add('tm-taphint'); setTimeout(function () { box.classList.remove('tm-taphint'); }, 4000); }
      else if (!on) box.classList.remove('tm-taphint');
    }
    function schedule() {
      clearTimeout(timer); if (!playing || S.tovMini || sheetOpen) return;
      timer = setTimeout(function () { if (S.tov === t && playing && !S.tovMini && !sheetOpen) dim(true); }, 3000);
    }
    function wake() { dim(false); schedule(); }
    cleanups.push(function () { clearTimeout(timer); });
    // A tap on the empty dark area toggles the controls; any touch on them keeps them up a little longer.
    box.addEventListener('click', function (e) {
      if (S.tovMini || sheetOpen) return;
      if (e.target === box || e.target === vbox || e.target.classList.contains('tm-sp')) { if (dimmed()) wake(); else if (playing) { clearTimeout(timer); dim(true); } }
    });
    box.addEventListener('pointerdown', function () { if (!S.tovMini && !dimmed()) schedule(); }, true);

    // Swipe down (outside the picture, which is YouTube's) to the mini player
    var sw = null;
    box.addEventListener('pointerdown', function (e) { if (S.tovMini || sheetOpen || e.target.closest('.tm-sheet')) { sw = null; return; } sw = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    box.addEventListener('pointermove', function (e) {
      if (!sw || e.pointerId !== sw.id) return; var dy = e.clientY - sw.y;
      if (dy > 0 && dy > Math.abs(e.clientX - sw.x)) { box.style.transform = 'translateY(' + Math.min(dy, 200) * 0.5 + 'px)'; box.style.opacity = String(1 - Math.min(dy, 200) / 600); }
    });
    var swEnd = function (e) {
      if (!sw || e.pointerId !== sw.id) return; var dy = e.clientY - sw.y, dx = e.clientX - sw.x; sw = null;
      box.style.transform = ''; box.style.opacity = '';
      if (dy > 70 && dy > Math.abs(dx) * 1.5) { e.preventDefault(); setTovMini(true); }
    };
    box.addEventListener('pointerup', swEnd); box.addEventListener('pointercancel', function () { sw = null; box.style.transform = ''; box.style.opacity = ''; });

    // Player state: pause keeps the controls up; playing starts the fade; progress for the line under the video
    var setState = function (p) { if (p === playing) return; playing = p; paintPlay(); if (p) schedule(); else { clearTimeout(timer); dim(false); } };
    var setProg = function (cur, dur) { if (dur > 0 && cur >= 0) bar.firstChild.style.width = Math.min(100, cur / dur * 100) + '%'; };
    if (yt) {
      var onMsg = function (e) {
        if (e.origin !== YT || e.source !== media.contentWindow || S.tov !== t) return;
        var mm; try { mm = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (er) { return; }
        var inf = mm && mm.info, ps = mm && mm.event === 'onStateChange' ? inf : inf && typeof inf === 'object' ? inf.playerState : undefined;
        if (ps === 1 || ps === 3) setState(true); else if (ps === 2 || ps === 0) setState(false);
        if (inf && typeof inf === 'object') { if (inf.duration) t._dur = inf.duration; if (typeof inf.currentTime === 'number') setProg(inf.currentTime, t._dur || 0); }
      };
      var hello = function () {
        try {
          media.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'rs-tm', channel: 'widget' }), YT);
          media.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 'rs-tm', channel: 'widget' }), YT);
        } catch (er) {}
      };
      window.addEventListener('message', onMsg); media.addEventListener('load', function () { hello(); setTimeout(hello, 1000); });
      cleanups.push(function () { window.removeEventListener('message', onMsg); });
    } else {
      media.addEventListener('play', function () { setState(true); });
      media.addEventListener('pause', function () { setState(false); });
      media.addEventListener('timeupdate', function () { setProg(media.currentTime, media.duration); });
    }

    // Docked or full screen
    t.phoneMini = function (on) {
      document.documentElement.classList.toggle('tm-docked', on);
      if (on) { clearTimeout(timer); dim(false); if (sheet) closeSheet(); if (fsEl() === box) toggleFs(box); }
      else { schedule(); }
    };
    var prevClean = t.cleanup;
    t.cleanup = function () { cleanups.forEach(function (f) { try { f(); } catch (e) {} }); document.documentElement.classList.remove('tm-docked'); try { screen.orientation.unlock(); } catch (e) {} if (prevClean) prevClean(); };

    box.insertBefore(top, vbox);
    [dock, hint, info, acts, h('div', { class: 'tm-sp' }), next, tapHint].forEach(function (el) { if (el) box.appendChild(el); });
    box.insertBefore(dock, top);
    schedule();
    setTimeout(function () { var f = top.querySelector('.tm-ib'); if (f && !S.tovMini) f.focus({ preventScroll: true }); }, 0);
  }
  // "Up next": in the last 10 seconds, a card offers the next video from the same row; it plays when this one ends
  // unless the viewer cancels. YouTube reports progress through its embed postMessage protocol (no extra script).
  function upNext(box, media, opener, queue) {
    var nx = queue && queue.list && queue.list[queue.i + 1];
    if (!nx || !nx.m || !nx.x) return;
    var t = S.tov, shown = false, cancelled = false, done = false, left = null, autoOn = tovAutoplay();
    t.autoChanged = function (on) { autoOn = on; if (on) cancelled = false; if (left !== null && shown) count.textContent = on ? ' · in ' + left + 's' : ''; };
    var playNext = function () { if (done || S.tov !== t) return; done = true; openTrailerOverlay(nx.m, nx.x, opener, { list: queue.list, i: queue.i + 1 }, true); };
    var count = h('span', { class: 'un-c' });
    var thumb = nx.x.yt ? h('img', { src: 'https://i.ytimg.com/vi/' + nx.x.yt + '/mqdefault.jpg', alt: '', width: 320, height: 180 }) : h('span', { class: 'ph', style: artLazy(nx.m, 'banner', 320).style });
    var card = h('div', { class: 'upnext', role: 'status', hidden: true }, [
      h('button', { type: 'button', class: 'un-th', 'aria-label': 'Play next: ' + nx.m.data.title, on: { click: playNext } }, [thumb, h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
      h('div', { class: 'un-b' }, [
        h('span', { class: 'un-k' }, ['Up next', count]),
        h('b', { class: 'un-t', text: nx.m.data.title }),
        h('span', { class: 'note', text: nx.x.title }),
        h('div', { class: 'un-a' }, [
          h('button', { type: 'button', class: 'btn small primary', text: 'Play now', on: { click: playNext } }),
          h('button', { type: 'button', class: 'btn small ghost', text: 'Cancel', on: { click: function () { cancelled = true; card.hidden = true; box.classList.remove('has-next'); } } })
        ])
      ])
    ]);
    box.querySelector('.tov-v').appendChild(card);
    t.hideNext = function () { shown = false; card.hidden = true; box.classList.remove('has-next'); };
    var tick = function (cur, dur, ended) {
      if (done || S.tov !== t) return;
      if (t.repeatOn && t.repeatOn()) { if (shown) t.hideNext(); return; } // Repeat is on: this song plays again instead
      if (ended) {
        if (!cancelled && autoOn) playNext();
        else if (!cancelled) { shown = true; card.hidden = false; box.classList.add('has-next'); count.textContent = ''; }
        return;
      }
      if (!(dur > 15) || !(cur >= 0)) return;
      left = Math.max(0, Math.ceil(dur - cur));
      if (left <= 10 && !cancelled) { if (!shown) { shown = true; card.hidden = false; box.classList.add('has-next'); } count.textContent = autoOn ? ' · in ' + left + 's' : ''; }
      else if (shown && left > 10) { shown = false; card.hidden = true; box.classList.remove('has-next'); } // viewer seeked back
    };
    if (media.tagName === 'VIDEO') {
      media.addEventListener('timeupdate', function () { tick(media.currentTime, media.duration, false); });
      media.addEventListener('ended', function () { tick(0, 0, true); });
      return;
    }
    var YT = 'https://www.youtube-nocookie.com', cur = 0, dur = 0;
    var onMsg = function (e) {
      if (e.origin !== YT || e.source !== media.contentWindow) return;
      var m; try { m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (er) { return; }
      var info = m && m.info;
      if (m && m.event === 'onStateChange' && info === 0) return tick(0, 0, true);
      if (!info || typeof info !== 'object') return;
      if (typeof info.duration === 'number' && info.duration) dur = info.duration;
      if (typeof info.currentTime === 'number') cur = info.currentTime;
      if (info.playerState === 0) return tick(0, 0, true);
      tick(cur, dur, false);
    };
    var hello = function () {
      try {
        media.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'rs-tov', channel: 'widget' }), YT);
        media.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 'rs-tov', channel: 'widget' }), YT);
      } catch (er) {}
    };
    window.addEventListener('message', onMsg);
    media.addEventListener('load', function () { hello(); setTimeout(hello, 1000); });
    var prevClean = t.cleanup; t.cleanup = function () { window.removeEventListener('message', onMsg); if (prevClean) prevClean(); };
  }
  function closeTrailerOverlay() {
    if (!S.tov) return;
    var t = S.tov; S.tov = null;
    document.removeEventListener('keydown', t.key);
    if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (e) {} }
    if (t.cleanup) t.cleanup();
    if (t.node.parentNode) t.node.parentNode.removeChild(t.node);
    document.body.classList.remove('tov-open');
    if (t.opener && t.opener.isConnected && !S.tovMini) t.opener.focus({ preventScroll: true });
  }

  // ---------- Give your verdict row: recent and popular titles you haven't rated yet, one tap to rate ----------
  function rateSection() {
    var list = rateList().slice(0, 15);
    S.rateOrder = { ids: list.map(function (m) { return m.id; }) };
    S.rateRows = S.rateRows || {};
    S.rateRows['Seen these? Give your verdict'] = { opts: { rate: true }, next: function (shown) {
      var ro = S.rateOrder.ids; return rateList().filter(function (x) { return ro.indexOf(x.id) === -1 && shown.indexOf(x.id) === -1; })[0];
    }, swap: function (oldId, newId) { var ro = S.rateOrder.ids, i = ro.indexOf(oldId); if (i === -1) return; if (newId) ro[i] = newId; else ro.splice(i, 1); } };
    return rowSection('Seen these? Give your verdict', list, { rate: true }, h('span', { class: 'sub' }, [h('span', { class: 'rnote', text: rateNote() }), qvLegend(list)]));
  }
  // Every title the row could show, in row order; titles marked "Not for me" (Tonight) or "Haven't seen" are left out.
  function rateList() {
    var today = new Date().toISOString().slice(0, 10), cut = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
    var keep = S.nopeKeep || {}, done = S.justRated || {}, nope = tnNope().filter(function (id) { return !keep[id]; }).concat(rateUnseen());
    var list = S.movies.filter(function (m) {
      var d = m.data, r = d.releaseDate || '';
      if (!released(m) || d.section === 'Coming soon' || nope.indexOf(m.id) !== -1) return false;
      if (myVerdict(m.id) && !done[m.id]) return false;
      return d.section === 'In theatres' || d.section === 'On OTT' || (isTv(m) ? !d.endYear || String(d.endYear) >= today.slice(0, 4) : r.length === 10 && r >= cut && r <= today);
    });
    var pop = popularityOf(list);
    list.sort(function (a, b) { return pop[b.id] - pop[a.id] || (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); });
    // Keep the order the row was first shown in: a new verdict raises a title's popularity, which would otherwise
    // move it to the front. Titles new to the row go after the ones already shown.
    var ro = S.rateOrder ? S.rateOrder.ids : null;
    if (ro) {
      var at = {}; ro.forEach(function (id, i) { at[id] = i; });
      list = list.filter(function (m) { return m.id in at; }).sort(function (a, b) { return at[a.id] - at[b.id]; })
        .concat(list.filter(function (m) { return !(m.id in at); }));
    }
    return list;
  }
  // The verdict part of a "Seen these?" card: first "Seen it" / "Haven't seen". Seen it flips to the verdict icons;
  // Haven't seen flips the whole card to the next title in the row, in the same place.
  // Seen it / Haven't seen on a card; after Seen it, the verdict icons. icons: the Browse "In theatres" look, three icons
  // like the verdict row (Seen it, Trailer in the mini player, Haven't seen), the word popping up on hover.
  function rateBox(m, icons) {
    var box = h('div', { class: 'rbox' });
    function show(anim) {
      box.textContent = '';
      var seen = (S.rateSeen && S.rateSeen[m.id]) || isSeen(m.id) || myVerdict(m.id), face;
      var markOn = function () { S.rateSeen = S.rateSeen || {}; S.rateSeen[m.id] = 1; markSeen(m.id, true); };
      if (seen) {
        var back = myVerdict(m.id) ? null : h('button', { type: 'button', class: 'rback', 'aria-label': 'I haven’t seen ' + m.data.title,
          on: { click: function () {
            if (S.rateSeen) delete S.rateSeen[m.id]; markSeen(m.id, false); show(true); var b = box.querySelector('.rch .tnact, .qb'); if (b) b.focus();
            toast(m.data.title + ' marked as not seen', function () { markOn(); rateRefresh(m.id); });
          } } }, [icon('eyeoff', 15), h('span', { class: 'qtip', 'aria-hidden': 'true', text: 'Not seen' })]);
        // Streaming cards (n2w) once rated: the service's logo stays first, then the verdict icons (4 in all).
        var withOtt = function (q) {
          if (icons !== 'n2w' || !myVerdict(m.id) || !q || q.querySelector('.qb.ot')) return;
          var o = ottQb(m, function (x) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: x }); });
          if (o) { q.insertBefore(o, q.firstChild); q.classList.add('w4'); }
        };
        var qv0 = qvButtons(m, function () {
          var r = box.querySelector('.rvq'); if (myVerdict(m.id) && r && r.querySelector('.rback')) { r.removeChild(r.querySelector('.rback')); r.classList.remove('wb'); }
          withOtt(box.querySelector('.rvq > .qv'));
        });
        withOtt(qv0);
        face = h('div', { class: 'rvq' + (back ? ' wb' : '') + (anim ? ' rflip' : '') }, [qv0, back]);
      } else if (icons === 'ask' || icons === 'n2' || icons === 'n2t' || icons === 'n2w') {
        // Design board "Card buttons": Not seen is only a first choice where the row asks "have you seen this?".
        // ask (Seen these?, More like what you love): Seen · Not yet · Not for me. Not yet moves on to the next title.
        // n2 (In theatres, the OTT rows, Catch up): Seen · Not for me; n2t adds Tickets first while bookings are open.
        // Seen flips to the verdict icons, with the crossed-out eye to undo a mis-tapped Seen.
        var t3 = m.data.title, tip3 = function (x) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: x }); };
        var nf3 = isNope(m.id);
        var tk3 = icons === 'n2t' && btnOn(btnPlace(), 'book') ? bookBtn(m, 'qb tk') : null;
        if (tk3) { tk3.textContent = ''; tk3.appendChild(icon('ticket', 18)); tk3.appendChild(tip3('Tickets')); }
        // n2w (streaming): the service's logo first, linking to the title there, like Tickets for films in theatres.
        if (icons === 'n2w' && !tk3) tk3 = ottQb(m, tip3);
        var ny = icons === 'ask' ? h('button', { type: 'button', class: 'qb nv', 'aria-label': 'Not yet: I haven’t seen ' + t3, on: { click: function (e) { rateNope(m, e.currentTarget); } } },
          [icon('eyeoff', 18), tip3('Not yet')]) : null;
        // n2 / n2t: Seen · Trailer · Not for me (Trailer greyed when there's none yet); while bookings are open,
        // Tickets · Trailer · Seen · Not for me (as on coming-soon cards: Tickets · Trailer · Remind me · Not for me).
        var tr3 = null;
        if (icons !== 'ask') {
          var trv = vidItems(m).filter(function (x) { return x.cat === 'trailers' && (x.yt || x.clip); })[0] || null;
          tr3 = h('button', { type: 'button', class: 'qb tr' + (trv ? '' : ' off'), 'aria-disabled': trv ? null : 'true',
            'aria-label': trv ? 'Play the trailer of ' + t3 + (tovMiniOk() ? ' in the mini player' : '') : 'No trailer for ' + t3 + ' yet',
            on: { click: function () {
              if (!trv) { toast('No trailer for ' + t3 + ' yet'); return; }
              if (tovMiniOk()) toMini(m, trv); else openTrailerOverlay(m, trv, tr3, titleQueue(m, trv));
            } } }, [icon('play', 18), tip3(trv ? 'Trailer' : 'No trailer yet')]);
        }
        var cnt = 2 + (tk3 ? 1 : 0) + (ny ? 1 : 0) + (tr3 ? 1 : 0);
        face = h('div', { class: 'qv icons up seenrow n3 c' + cnt + (anim ? ' rflip' : ''), role: 'group', 'aria-label': 'Have you seen ' + t3 + '?' }, [tk3, tk3 ? tr3 : null,
          h('button', { type: 'button', class: 'qb se', 'aria-label': 'I’ve seen ' + t3, on: { click: function () {
            markOn(); rateDelUnseen(m.id); show(true); var q = box.querySelector('.qv:not(.up) .qb'); if (q) q.focus();
          } } }, [icon('eye', 18), tip3('Seen')]),
          tk3 ? null : tr3,
          ny,
          h('button', { type: 'button', class: 'qb sk' + (nf3 ? ' on' : ''), 'aria-pressed': String(nf3), 'aria-label': nf3 ? t3 + ' is marked Not for me. Tap to clear' : 'Not for me: ' + t3, on: { click: function () {
            notForMe(m); // the card stays, with the icon picked, in every row
          } } }, [icon('skip', 18), tip3('Not for me')])
        ]);
      } else if (icons) {
        var tip = function (x) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: x }); };
        var tr = vidItems(m).filter(function (x) { return x.cat === 'trailers' && (x.yt || x.clip); })[0] || null;
        var trB = h('button', { type: 'button', class: 'qb tr' + (tr ? '' : ' off'), 'aria-disabled': tr ? null : 'true',
          'aria-label': tr ? 'Play the trailer of ' + m.data.title + (tovMiniOk() ? ' in the mini player' : '') : 'No trailer for ' + m.data.title + ' yet',
          on: { click: function () {
            if (!tr) { toast('No trailer for ' + m.data.title + ' yet'); return; }
            if (tovMiniOk()) toMini(m, tr); else openTrailerOverlay(m, tr, trB, titleQueue(m, tr));
          } } }, [icon('play', 18), tip(tr ? 'Trailer' : 'No trailer yet')]);
        var seB = h('button', { type: 'button', class: 'qb se', 'aria-label': 'I’ve seen ' + m.data.title, on: { click: function () {
            markOn(); show(true); var q = box.querySelector('.qv:not(.up) .qb'); if (q) q.focus();
          } } }, [icon('eye', 18), tip('Seen')]);
        // Booking open: Trailer, Tickets, Seen. Otherwise: Seen, Trailer, Not for me.
        var tk = btnOn(btnPlace(), 'book') ? bookBtn(m, 'qb tk') : null;
        if (tk) { tk.textContent = ''; tk.appendChild(icon('ticket', 18)); tk.appendChild(tip('Tickets')); }
        face = h('div', { class: 'qv icons up seenrow' + (tk ? ' bk' : '') + (anim ? ' rflip' : ''), role: 'group', 'aria-label': 'Have you seen ' + m.data.title + '?' }, tk ? [trB, tk, seB] : [
          seB,
          trB,
          h('button', { type: 'button', class: 'qb sk' + (isNope(m.id) ? ' on' : ''), 'aria-pressed': String(isNope(m.id)), 'aria-label': isNope(m.id) ? m.data.title + ' is marked Not for me. Tap to clear' : 'Not for me: ' + m.data.title, on: { click: function () {
            notForMe(m);
          } } }, [icon('skip', 18), tip('Not for me')])
        ]);
      } else {
        face = h('div', { class: 'rch' + (anim ? ' rflip' : '') }, [
          h('button', { type: 'button', class: 'tnact', on: { click: function () {
            markOn(); show(true); var q = box.querySelector('.qb'); if (q) q.focus();
          } } }, [icon('eye', 15), h('span', { text: 'Seen' })]),
          h('button', { type: 'button', class: 'tnact dim', on: { click: function (e) { rateNope(m, e.currentTarget); } } }, [icon('eyeoff', 15), h('span', { text: 'Not seen' })])
        ]);
      }
      box.appendChild(face);
    }
    box._show = show; box.setAttribute('data-rate', m.id);
    show(false);
    return box;
  }
  // My List › My Watchlist (design board: "My Watchlist: give a verdict on what you've seen"), films and series:
  // Seen / Not seen under the main button. Seen flips to the verdict icons plus Not seen; once rated, the icons stay with
  // your verdict lit up and the others dimmed (tap another to change it, the lit one to clear it). Not seen is recorded
  // (the home "Seen these?" row stops asking) and the two buttons stay, with Not seen shown as picked.
  // ott: a streaming title with its link (My List › My Watchlist): the service's logo is the first icon, before
  // Seen · Trailer · Not for me, and once rated before the three verdicts (as on every streaming card).
  function wlVerdictBox(m, ott) {
    var box = h('div', { class: 'rbox wlv' }), t = m.data.title;
    var tip = function (x) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: x }); };
    function show(anim) {
      box.textContent = '';
      var v = myVerdict(m.id);
      if (v || isSeen(m.id) || (S.rateSeen && S.rateSeen[m.id])) {
        var q = qvButtons(m, function () { show(false); });
        q.classList.add('q4'); if (v) q.classList.add('rated');
        Array.prototype.forEach.call(q.querySelectorAll('.qb[data-v]'), function (b) { b.appendChild(qlab(VSHORT[bigScreen(m) ? 'theatre' : 'ott'][b.getAttribute('data-v')])); });
        var ob = ott && v ? ottQb(m, tip) : null;
        if (ob) { ob.appendChild(qlab('Watch')); q.insertBefore(ob, q.firstChild); box.appendChild(h('div', { class: anim ? 'rflip' : '' }, [q])); return; }
        q.appendChild(h('button', { type: 'button', class: 'qb nv', 'aria-label': v ? 'I haven’t seen ' + t + ' (clears your verdict)' : 'I haven’t seen ' + t,
          on: { click: function () {
            var had = myVerdict(m.id);
            if (had) setVerdict(m.id, had); // tapping the same verdict again clears it
            if (S.rateSeen) delete S.rateSeen[m.id]; markSeen(m.id, false); show(true);
            var f = box.querySelector('.tnact'); if (f) f.focus();
            toast(t + ' marked as not seen', function () { markSeen(m.id, true); if (had && myVerdict(m.id) !== had) setVerdict(m.id, had); rateRefresh(m.id); });
          } } }, [icon('eyeoff', 18), tip('Not seen'), qlab('Not seen')]));
        box.appendChild(h('div', { class: anim ? 'rflip' : '' }, [q]));
      } else {
        // Seen · Trailer · Not for me, as in the home rows (Not seen is only a first choice in the "Seen these?" rows).
        var nf = isNope(m.id), ob3 = ott ? ottQb(m, tip) : null;
        if (ob3) ob3.appendChild(qlab('Watch'));
        box.appendChild(h('div', { class: 'qv icons up seenrow n3 ' + (ob3 ? 'c4' : 'c3') + (anim ? ' rflip' : ''), role: 'group', 'aria-label': 'Have you seen ' + t + '?' }, [
          ob3,
          h('button', { type: 'button', class: 'qb se', 'aria-label': 'I’ve seen ' + t, on: { click: function () {
            S.rateSeen = S.rateSeen || {}; S.rateSeen[m.id] = 1; markSeen(m.id, true); rateDelUnseen(m.id);
            show(true); var b = box.querySelector('.qb'); if (b) b.focus();
          } } }, [icon('eye', 18), tip('Seen'), qlab('Seen')]),
          trailerQb(m, true),
          h('button', { type: 'button', class: 'qb sk' + (nf ? ' on' : ''), 'aria-pressed': String(nf), 'aria-label': nf ? t + ' is marked Not for me. Tap to clear' : 'Not for me: ' + t,
            on: { click: function () { notForMe(m); } } }, [icon('skip', 18), tip('Not for me'), qlab('Not for me')])
        ]));
      }
    }
    box._show = show; box.setAttribute('data-rate', m.id);
    show(false);
    return box;
  }
  // Redraw every Seen / Haven't seen box of a title on the page (the page may have redrawn since a toast's Undo was set up).
  function rateRefresh(id) { Array.prototype.forEach.call(document.querySelectorAll('.rbox[data-rate]'), function (b) { if (b.getAttribute('data-rate') === id && b._show) b._show(true); }); }
  // "Haven't seen" on a card: the title leaves the "Seen these?" rows (it stays a candidate everywhere else, so it
  // can still be suggested to watch), and the card flips to the row's next title, one that isn't already in the row
  // (each row says where its next title comes from: S.rateRows).
  function rateUnseen() {
    var a = S.uid && S.mineLoaded ? (S.mine.unseen || []) : []; try { a = a.concat(JSON.parse(localStorage.getItem('rs_unseen') || '[]') || []); } catch (e) {}
    return a;
  }
  function rateAddUnseen(id) {
    if (S.uid && S.mineLoaded) { S.mine.unseen = (S.mine.unseen || []).filter(function (x) { return x !== id; }).concat([id]).slice(-500); saveMine(null); }
    else { try { var a = JSON.parse(localStorage.getItem('rs_unseen') || '[]') || []; if (a.indexOf(id) === -1) a.push(id); localStorage.setItem('rs_unseen', JSON.stringify(a.slice(-500))); } catch (e) {} }
  }
  function rateDelUnseen(id) {
    if (S.uid && S.mineLoaded) { S.mine.unseen = (S.mine.unseen || []).filter(function (x) { return x !== id; }); saveMine(null); }
    try { var a = JSON.parse(localStorage.getItem('rs_unseen') || '[]') || []; localStorage.setItem('rs_unseen', JSON.stringify(a.filter(function (x) { return x !== id; }))); } catch (e) {}
  }
  // nope: "Not for me" (never suggested again, anywhere) instead of "Not seen" (not asked about in these rows again).
  function rateNope(m, btn, nope) {
    var card = btn.closest('.pc'); if (nope) tnAddNope(m.id); else rateAddUnseen(m.id);
    if (!card) return;
    var sec = card.closest('section[aria-label]'), R = sec && S.rateRows && S.rateRows[sec.getAttribute('aria-label')];
    var shown = sec ? Array.prototype.map.call(sec.querySelectorAll('.pc[data-id]'), function (c) { return c.getAttribute('data-id'); }) : [m.id];
    var next = R ? R.next(shown) : null, parent = card.parentNode, after = card.nextSibling, nc = null, secHome = sec && sec.parentNode, secAfter = sec && sec.nextSibling;
    if (R && R.swap) R.swap(m.id, next ? next.id : null);
    // Undo (a mis-tap): the title is asked about again and its card comes back where it was.
    toast(nope ? 'Got it. We won\u2019t suggest ' + m.data.title + ' again' : 'Not yet: we won\u2019t ask about ' + m.data.title + ' here again', function () {
      if (nope) tnDelNope(m.id); else rateDelUnseen(m.id);
      if (sec && !sec.isConnected && secHome && secHome.isConnected) secHome.insertBefore(sec, secAfter && secAfter.parentNode === secHome ? secAfter : null);
      if (R && R.swap && next) R.swap(next.id, m.id);
      var back = posterCard(m, R ? R.opts : { rate: true }); back.classList.add('pcflip');
      if (nc && nc.parentNode) nc.parentNode.replaceChild(back, nc);
      else if (card.parentNode) card.parentNode.replaceChild(back, card);
      else if (parent) parent.insertBefore(back, after && after.parentNode === parent ? after : null);
      var f = back.querySelector('.rch .tnact, .qb'); if (f) f.focus({ preventScroll: true });
    });
    if (!next) { card.classList.add('pcgone'); setTimeout(function () { if (card.parentNode) card.parentNode.removeChild(card); if (R && R.dropEmpty && sec && !sec.querySelector('.pc') && sec.parentNode) sec.parentNode.removeChild(sec); }, 320); return; }
    nc = posterCard(next, R.opts); nc.classList.add('pcflip');
    card.parentNode.replaceChild(nc, card);
    var f = nc.querySelector('.rch .tnact, .qb'); if (f) f.focus({ preventScroll: true });
  }
  function rateNote() {
    var done = S.justRated || {}, n = Object.keys(done).filter(function (id) { return myVerdict(id); }).length;
    return n ? 'Thanks — ' + n + ' verdict' + (n === 1 ? '' : 's') + ' added. Every one counts toward the score.' : 'One tap each. Your verdict counts toward the score.';
  }

  // ---------- Home trailer and song cards: Fire! · Movie · Watchlist under each video ----------
  // Fire! (a loved video) is about the video itself (this trailer or song), saved with My List as its YouTube id.
  function vidKey(x) { return x.yt || x.clip || x.url || ''; }
  function isLoved(k) { return !!k && (S.mine.loved || []).indexOf(k) !== -1; }
  function toggleLoved(m, x) {
    if (!needUser()) return;
    var k = vidKey(x); if (!k) return;
    S.mine.loved = S.mine.loved || [];
    var i = S.mine.loved.indexOf(k), song = x.cat === 'songs', what = song ? '“' + x.title + '”' : 'the ' + m.data.title + ' ' + String(x.kind || 'trailer').toLowerCase();
    if (i === -1) S.mine.loved.push(k); else S.mine.loved.splice(i, 1);
    if (S.mine.loved.length > 500) S.mine.loved = S.mine.loved.slice(-500);
    patchVidRows();
    saveMine(i === -1 ? 'You marked ' + what + ' as fire' : 'Took fire off ' + what);
  }
  function vidRow(m, x) {
    var d = m.data, t = d.title, k = vidKey(x), song = x.cat === 'songs';
    var tip = function (s) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: s }); };
    var lv = h('button', { type: 'button', class: 'qb lv', 'data-k': k, on: { click: function () { var b = lv; toggleLoved(m, x); if (isLoved(k)) { b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); setTimeout(function () { b.classList.remove('flash'); }, 1700); } } } }, [icon('flame', 18), tip('Fire!')]);
    var mv = h('a', { class: 'qb mv', href: movieUrl(m), 'aria-label': 'Go to ' + t }, [icon('film', 18), tip(isTv(m) ? 'Show' : 'Movie')]);
    var wl = h('button', { type: 'button', class: 'qb wl', 'data-id': m.id, on: { click: function () { toggleList(m.id); } } }, [icon('plus', 18), tip('Watchlist')]);
    // Copy link: this exact video's own page.
    var sh = h('button', { type: 'button', class: 'qb sh', 'aria-label': 'Copy link to ' + (song ? x.title : t + ' ' + String(x.kind || 'trailer').toLowerCase()), on: { click: function () {
      var vp = x.yt ? videoPaths(m.data).filter(function (q) { return q.yt === x.yt; })[0] : null;
      if (vp) copyVideoLink(m, movieUrl(m) + vp.path); else copyVideoLink(m, movieUrl(m));
    } } }, [icon('link', 18), tip('Copy link')]);
    var row = h('div', { class: 'qv icons up vidq', role: 'group', 'aria-label': (song ? x.title : t + ' ' + String(x.kind || 'trailer').toLowerCase()) + ': your take' }, [lv, mv, wl, sh]);
    paintVidRow(row);
    return row;
  }
  // Flip Loved it! and Watchlist in place (on home a watchlist change doesn't redraw the rows).
  function paintVidRow(row) {
    var lv = row.querySelector('.qb.lv'), wl = row.querySelector('.qb.wl');
    if (lv) { var on = isLoved(lv.getAttribute('data-k')); lv.setAttribute('aria-pressed', String(on)); lv.setAttribute('aria-label', on ? 'You marked this as fire. Tap to undo' : 'Fire! This one slaps'); }
    if (wl) {
      var id = wl.getAttribute('data-id'), m = S.byId[id], inl = inList(id), t = m ? m.data.title : '';
      wl.setAttribute('aria-pressed', String(inl)); wl.setAttribute('aria-label', inl ? 'Remove ' + t + ' from my watchlist' : 'Add ' + t + ' to my watchlist');
      var svg = wl.querySelector('svg'); if (svg) svg.replaceWith(icon(inl ? 'check' : 'plus', 18).querySelector('svg') || icon(inl ? 'check' : 'plus', 18));
      var tp = wl.querySelector('.qtip'); if (tp) tp.textContent = inl ? 'On your watchlist' : 'Watchlist';
    }
  }
  function patchVidRows() { document.querySelectorAll('.vidq').forEach(paintVidRow); }
  // ---------- New trailers row: latest titles with a playable trailer; a card opens the title and plays it ----------
  function trailerPicks(all) {
    var cut = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
    var picks = [], pins = rowPins('trailers'); // pinned films show even when older than the 6-month window
    S.movies.forEach(function (m) {
      if (isTv(m) || (!all && pins.indexOf(m.id) === -1 && m.data.releaseDate && m.data.releaseDate < cut)) return; // no release date yet = upcoming: its trailers and songs show
      var it = vidItems(m), k = -1;
      // The "All trailers" page lists every trailer, teaser, promo and glimpse of a film; the home row keeps one per film.
      // The home row shows the film's newest video by YouTube upload date (not the first one saved), and every one uploaded in the
      // last 7 days (a trailer and a promo on the same day both show).
      var td = today(), fresh = [];
      it.forEach(function (x, i) {
        if (x.cat !== 'trailers' || !(x.yt || x.clip)) return;
        if (all) picks.push({ m: m, i: i, x: x });
        else {
          if (x.pub && x.pub <= td && daysSince(x.pub) < NEWS_DAYS) fresh.push({ m: m, i: i, x: x });
          if (k < 0 || (x.pub || '') > (it[k].pub || '')) k = i;
        }
      });
      if (!all && fresh.length) { fresh.sort(function (a, b) { return b.x.pub.localeCompare(a.x.pub); }); fresh.forEach(function (f) { picks.push(f); }); }
      else if (k >= 0) picks.push({ m: m, i: k, x: it[k] });
    });
    // Newest first: by YouTube upload date when known, else the film's release date.
    var when = function (p) { return p.x.pub || p.m.data.releaseDate || ''; };
    picks.sort(function (a, b) { return when(b).localeCompare(when(a)); });
    return pinPicks(picks, pins);
  }
  function trailerCard(p, i, arr, home) {
    var m = p.m, d = m.data, rel = released(m);
    var th = p.x.yt ? h('img', { src: 'https://i.ytimg.com/vi/' + p.x.yt + '/hqdefault.jpg', alt: '', width: 480, height: 360, loading: 'lazy' }) : h('span', { class: 'ph', style: artLazy(m, 'banner', 640).style, 'data-bg': artLazy(m, 'banner', 640).bg });
    // No "TRAILER" badge (every card here is one): "New" for a video uploaded to YouTube in the last 7 days (same rule as the
    // banner's New trailer tag), otherwise the kind only when it isn't a plain trailer (Teaser, Promo).
    var fresh = p.x.pub && p.x.pub <= today() && daysSince(p.x.pub) < NEWS_DAYS, kind = String(p.x.kind || '');
    var odd = kind && !/^trailer$/i.test(kind), tag = fresh ? h('span', { class: 'badge tnew' }, [h('i'), 'New' + (odd ? ' · ' + kind.toUpperCase() : '')]) : odd ? h('span', { class: 'kb', text: kind.toUpperCase() }) : null;
    // The thumbnail plays the trailer in the overlay; the button below goes to the title's page.
    return h('div', { class: 'tcard' }, [
      h('a', { class: 'tplay', href: videoUrl(m, p.x.yt) || movieUrl(m), 'aria-label': 'Play the ' + (fresh ? 'new ' : '') + d.title + ' ' + kind.toLowerCase(), on: { click: function (e) {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault(); e.stopPropagation();
        openTrailerOverlay(m, p.x, e.currentTarget, arr ? { list: arr, i: i } : null);
      } } }, [
        h('span', { class: 'th' }, [th, tag, h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
        h('span', { class: 'tt', text: d.title }),
        h('span', { class: 'note', text: [vidLang(d, p.x), rel ? (isOtt(m) ? 'On ' + (d.platform || 'OTT') : 'Out now') : 'Releases ' + fmtDate(d.releaseDate)].filter(Boolean).join(' · ') })
      ]),
      vidRow(m, p.x)
    ]);
  }
  // ---------- Latest photos row (home): stars with photos added lately, newest first; a featured photo puts its star first ----------
  // A photo's date: saved when it was added in Admin, else the upload time in its Cloudinary address (/v<seconds>/).
  function photoAdded(q) { if (q && /^\d{4}-\d{2}-\d{2}T/.test(q.added || '')) return q.added; var m = /\/upload\/(?:[^/]+\/)*v(\d{9,11})\//.exec(String(q && q.url || '')); return m ? new Date(+m[1] * 1000).toISOString() : ''; }
  function photoWhen(iso) {
    if (!iso) return ''; var d = new Date(iso), n = daysSince(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
    return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? n + ' days ago' : fmtDate(iso.slice(0, 10));
  }
  var PHOTO_NEW_DAYS = 30; // photos added within this many days count as new in the row and the viewer
  function photoStars() {
    var td = today(), now = Date.now(), out = [];
    Object.keys(S.people || {}).forEach(function (k) {
      var st = S.people[k]; if (!st || !st.name || st.popular === 'hide') return;
      var all = (st.photos || []).filter(function (q) { return q && safeUrl(q.url); }).map(function (q, i) { return Object.assign({ _i: i, _at: photoAdded(q) }, q); });
      if (!all.length) return;
      var byNew = all.slice().sort(function (a, b) { return (b._at || '').localeCompare(a._at || ''); });
      var latest = byNew[0]._at; if (!latest) return;
      var fresh = byNew.filter(function (q) { return q._at && (now - Date.parse(q._at)) < PHOTO_NEW_DAYS * 864e5; });
      var feat = byNew.filter(function (q) { return /^\d{4}-\d{2}-\d{2}$/.test(q.featUntil || '') && q.featUntil >= td; })[0] || null;
      var seq = (fresh.length ? fresh : byNew.slice(0, 5)).slice();
      if (feat && seq.indexOf(feat) === -1) seq.unshift(feat); else if (feat) { seq.splice(seq.indexOf(feat), 1); seq.unshift(feat); }
      // The card's cover: the featured photo; else the newest portrait photo big enough for the card; else the newest big enough one.
      var big = function (q) { return !(q.h > 0) || q.h >= 500; }, portrait = function (q) { return !(q.w > 0 && q.h > 0) || q.h >= q.w; };
      var cover = feat || seq.filter(function (q) { return big(q) && portrait(q); })[0] || seq.filter(big)[0] || seq[0];
      out.push({ slug: k, name: st.name, all: all, seq: seq, fresh: fresh.length, cover: cover, feat: feat, latest: feat ? '9999' : latest, latestAt: latest });
    });
    out.sort(function (a, b) { return b.latest.localeCompare(a.latest); });
    // Stars with new photos; never fewer than the two most recent, so the row isn't empty between uploads.
    var withNew = out.filter(function (x) { return x.fresh || x.feat; });
    return (withNew.length >= 2 ? withNew : out.slice(0, 2)).slice(0, 12);
  }
  function photosRow() {
    var stars = photoStars(); if (!stars.length) return null;
    var td = today();
    return h('section', { class: 'sect phrow', 'aria-label': 'Latest photos' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'Latest photos' }), h('span', { class: 'sub', text: 'New pictures of your favourite stars' })]),
      h('div', { class: 'rowx' }, stars.map(function (x, i) {
        var c = x.cover, isNew = x.latestAt && (Date.now() - Date.parse(x.latestAt)) < 2 * 864e5;
        var meta = x.feat && x.feat.caption ? x.feat.caption : (x.fresh ? x.fresh + ' new photo' + (x.fresh === 1 ? '' : 's') + ' · ' + photoWhen(x.latestAt) : x.all.length + ' photos');
        return h('a', { class: 'phcard', href: '/person/' + x.slug, 'aria-label': x.name + ': ' + meta, on: { click: function (e) {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault(); openStarViewer(stars, i, e.currentTarget);
        } } }, [
          h('span', { class: 'phc-img' }, [
            h('img', { src: cld(c.url, PHONE ? 480 : 520, 'ar_3:4'), alt: c.caption ? x.name + ' ' + c.caption.charAt(0).toLowerCase() + c.caption.slice(1) : x.name, loading: 'lazy', draggable: 'false' }),
            isNew || x.feat ? h('span', { class: 'phc-new', text: 'NEW' }) : null,
            x.fresh > 1 ? h('span', { class: 'phc-n', text: '▣ ' + x.fresh }) : null,
            h('span', { class: 'phc-name', text: x.name })
          ]),
          h('span', { class: 'note phc-meta', text: meta })
        ]);
      }))
    ]);
  }
  // ---------- Story-style photo viewer over the home page (design boards 35 and 36) ----------
  // Opens at a star's new photos (newest first); after the last one an end card offers all their photos or the next star,
  // moving on by itself after 5 seconds. Tap right / swipe left goes on, tap left / swipe right goes back (into the previous
  // star from a first photo), swipe up opens all their photos, swipe down, ✕, Esc or Back closes. ← → keys on desktop.
  function openStarViewer(stars, si0, from) {
    var si = si0, pi = 0, atEnd = false, auto = 0, box, prevFocus = document.activeElement, closed = false;
    var star = function () { return stars[si]; }, cur = function () { return star().seq[pi]; };
    var shareSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
    var bg = h('div', { class: 'sv-bg', 'aria-hidden': 'true' }), img = h('img', { class: 'sv-img', alt: '', draggable: 'false' });
    var stage = h('div', { class: 'sv-stage' }, [img, h('span', { class: 'pz-wm', 'aria-hidden': 'true', text: 'moodnflix.com' })]);
    var bars = h('div', { class: 'sv-bars', 'aria-hidden': 'true' }), count = h('div', { class: 'sv-count' });
    var hint = h('div', { class: 'sv-hint', text: '⟲ Turn your phone sideways to see it bigger' });
    var toastEl = h('span', { class: 'pv-toast', role: 'status', hidden: true }), tt = 0;
    function say(t) { toastEl.textContent = t; toastEl.hidden = false; clearTimeout(tt); tt = setTimeout(function () { toastEl.hidden = true; }, 2400); }
    function capNode(q) {
      var c = String(q.caption || '').trim(), when = photoWhen(q._at), rm = q.rel && S.byId[q.rel];
      if (!c) return document.createTextNode(when ? 'Added ' + when : '');
      var frag = document.createDocumentFragment(), t = rm && rm.data.title ? String(rm.data.title) : '', k = t ? c.toLowerCase().indexOf(t.toLowerCase()) : -1;
      if (k >= 0) { frag.appendChild(document.createTextNode(c.slice(0, k))); frag.appendChild(h('a', { href: movieUrl(rm), class: 'sv-rel', text: c.slice(k, k + t.length), on: { click: leaveTo } })); frag.appendChild(document.createTextNode(c.slice(k + t.length))); }
      else if (rm) { frag.appendChild(document.createTextNode(c + ' · ')); frag.appendChild(h('a', { href: movieUrl(rm), class: 'sv-rel', text: rm.data.title, on: { click: leaveTo } })); }
      else frag.appendChild(document.createTextNode(c));
      if (when) frag.appendChild(h('span', { class: 'sv-when', text: ' · ' + when }));
      return frag;
    }
    function followBtn() {
      var b = h('button', { type: 'button', class: 'sv-follow' });
      var paint = function () { var on = isFaced(star().slug); b.classList.toggle('on', on); b.textContent = on ? '✓ Following' : '+ Follow'; b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', (on ? 'Unfollow ' : 'Follow ') + star().name); };
      b.addEventListener('click', function (e) { e.stopPropagation(); stopAuto(); if (toggleFace(star().slug)) paint(); }); b._paint = paint; return b;
    }
    var fTop = followBtn(), fBot = followBtn();
    var whoAv = function () { var u = personPhotoUrl(star().name, 96) || cld(star().cover.url, 96, 'ar_1:1'); return h('span', { class: 'sv-av', style: u ? 'background-image:url("' + u + '")' : '' }); };
    var top = h('div', { class: 'sv-top' }), bot = h('div', { class: 'sv-bot' }), cap = h('div', { class: 'sv-cap' }), endCard = h('div', { class: 'sv-end', hidden: true });
    var next = h('div', { class: 'sv-upnext' }), strip = h('div', { class: 'sv-strip' });
    // A link out of the viewer (profile, related title): the viewer's own history step becomes the new page, so the
    // page opens (rather than the Back that closes the viewer landing on home) and Back from it returns to home.
    function leaveTo(e) {
      var a = e.currentTarget, href = a && a.getAttribute('href');
      if (!href || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); e.stopPropagation(); var pushed = !!S.svClose; shut(true);
      S.popped = false; if (pushed) history.replaceState(null, '', href); else history.pushState(null, '', href); S.pushed = true; parseRoute();
    }
    function profileLink(cls, kids) { return h('a', { class: cls, href: '/person/' + star().slug, on: { click: leaveTo } }, kids); }
    function sub() { var s = star(); return atEnd ? s.name + ' · all new seen' : (s.fresh ? 'New · ' : '') + (pi + 1) + ' of ' + s.seq.length + '  ·  ' + s.all.length + ' photo' + (s.all.length === 1 ? '' : 's'); }
    function paint() {
      var s = star(), q = cur();
      var src = cld(q.url, 2000); if (img.getAttribute('src') !== src) img.src = src;
      img.alt = q.caption ? s.name + ' · ' + q.caption : s.name + ' photo';
      bg.style.backgroundImage = 'url("' + cld(q.url, 200) + '")';
      var land = q.w > 0 && q.h > 0 && q.w / q.h > 1.15; box.classList.toggle('land', land && !atEnd);
      box.classList.toggle('end', atEnd); endCard.hidden = !atEnd;
      bars.innerHTML = ''; s.seq.forEach(function (_, k) { bars.appendChild(h('i', { class: k < pi || atEnd ? 'done' : k === pi ? 'on' : '' })); });
      count.textContent = sub();
      // Desktop header (centred): photo, name, count, Follow. Phones: caption, then photo, name and Follow at the bottom.
      top.innerHTML = ''; top.appendChild(profileLink('sv-who', [whoAv(), h('span', { class: 'sv-wt' }, [h('b', { text: s.name + ' ›' }), h('span', { text: sub() })])])); top.appendChild(fTop);
      bot.innerHTML = ''; var cl = h('div', { class: 'sv-capl' }); cl.appendChild(capNode(q)); bot.appendChild(cl);
      bot.appendChild(h('div', { class: 'sv-row' }, [profileLink('sv-who', [whoAv(), h('b', { text: s.name + ' ›' })]), fBot]));
      cap.innerHTML = ''; cap.appendChild(capNode(q)); if (q.credit) cap.appendChild(h('span', { class: 'sv-when', text: ' · Photo: ' + q.credit }));
      fTop._paint(); fBot._paint();
      // Up next (desktop) and the end card.
      var ns = stars[si + 1];
      next.innerHTML = ''; next.hidden = !ns;
      if (ns) next.appendChild(h('button', { type: 'button', class: 'sv-nx', on: { click: function (e) { e.stopPropagation(); goStar(si + 1); } } }, [h('span', { class: 'sv-nxk', text: 'Up next' }), h('img', { src: cld(ns.cover.url, 300, 'ar_1:1'), alt: '' }), h('b', { text: ns.name }), h('span', { text: ns.fresh ? ns.fresh + ' new · ' + photoWhen(ns.latestAt) : ns.all.length + ' photos' })]));
      strip.innerHTML = '';
      s.seq.forEach(function (p2, k) { strip.appendChild(h('button', { type: 'button', class: 'sv-th' + (k === pi && !atEnd ? ' on' : ''), 'aria-label': 'Photo ' + (k + 1), on: { click: function (e) { e.stopPropagation(); stopAuto(); atEnd = false; pi = k; paint(); } } }, [h('img', { src: cld(p2.url, 120), alt: '', loading: 'lazy' })])); });
      if (s.all.length > s.seq.length) strip.appendChild(h('button', { type: 'button', class: 'sv-th sv-all', on: { click: function (e) { e.stopPropagation(); seeAll(); } } }, ['All', h('br'), String(s.all.length)]));
      endCard.innerHTML = '';
      if (atEnd) {
        endCard.appendChild(h('div', { class: 'sv-ek', text: s.fresh ? 'You’ve seen ' + (s.fresh === 1 ? 'the new photo' : 'all ' + s.fresh + ' new photos') : 'You’ve seen the latest photos' }));
        endCard.appendChild(h('button', { type: 'button', class: 'sv-allbtn', on: { click: function (e) { e.stopPropagation(); seeAll(); } } }, ['See all ' + s.all.length + ' photos of ' + s.name.split(' ')[0]]));
        if (ns) {
          endCard.appendChild(h('div', { class: 'sv-or', text: 'or carry on' }));
          endCard.appendChild(h('button', { type: 'button', class: 'sv-nextcard', on: { click: function (e) { e.stopPropagation(); goStar(si + 1); } } }, [
            h('img', { src: cld(ns.cover.url, 640, 'ar_4:3'), alt: '' }),
            h('span', { class: 'sv-nct' }, [h('span', { class: 'sv-nxk', text: 'Next' }), h('b', { text: ns.name }), h('span', { text: ns.fresh ? ns.fresh + ' new photo' + (ns.fresh === 1 ? '' : 's') + ' · ' + photoWhen(ns.latestAt) : ns.all.length + ' photos' })]),
            h('span', { class: 'sv-go', 'aria-hidden': 'true', text: '→' })]));
          endCard.appendChild(h('div', { class: 'sv-or', text: (PHONE ? 'Swipe left' : 'Press →') + ' to go to ' + ns.name.split(' ')[0] + ' · moves on in 5s' }));
        }
      }
      // Preload the next photo.
      var nq = s.seq[pi + 1] || (ns && ns.seq[0]); if (nq) { var pre = new Image(); pre.src = cld(nq.url, 2000); }
      stopAuto(); if (atEnd && ns) auto = setTimeout(function () { if (!closed && atEnd) goStar(si + 1); }, 5000);
    }
    function stopAuto() { clearTimeout(auto); auto = 0; }
    function goStar(k) { stopAuto(); if (k < 0 || k >= stars.length) return; si = k; pi = 0; atEnd = false; paint(); }
    function go(d) {
      stopAuto(); var s = star();
      if (d > 0) { if (atEnd) { if (si + 1 < stars.length) goStar(si + 1); return; } if (pi < s.seq.length - 1) pi++; else atEnd = true; }
      else { if (atEnd) atEnd = false; else if (pi > 0) pi--; else if (si > 0) { si--; pi = star().seq.length - 1; } else return; }
      paint();
    }
    function seeAll() {
      stopAuto(); var s = star(), q = cur(), list = s.all, idx = Math.max(0, list.map(function (x) { return x.url; }).indexOf(q.url));
      shut(false); openPhotoViewer(list, idx, s.name, s.slug);
    }
    function onKey(e) { if (e.key === 'Escape') shut(false); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); }
    // Back closes it: one history step of our own, taken off again when it closes another way.
    function shut(fromPop) {
      if (closed) return; closed = true; stopAuto(); clearTimeout(tt);
      document.removeEventListener('keydown', onKey); box.remove(); document.body.classList.remove('pz-open');
      if (!fromPop && S.svClose) { S.svClose = null; try { history.back(); } catch (e) {} }
      S.svClose = null; if (prevFocus && prevFocus.focus) try { prevFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    var x0 = 0, y0 = 0, t0 = 0, dragging = false;
    function down(e) { if (e.target.closest && e.target.closest('button,a')) return; dragging = true; x0 = e.clientX; y0 = e.clientY; t0 = Date.now(); }
    function up(e) {
      if (!dragging) return; dragging = false; var dx = e.clientX - x0, dy = e.clientY - y0, ax = Math.abs(dx), ay = Math.abs(dy);
      if (ax < 10 && ay < 10 && Date.now() - t0 < 500) { if (e.target.closest && e.target.closest('.sv-end')) return; go(e.clientX < window.innerWidth * 0.3 ? -1 : 1); return; }
      if (ax > 50 && ax > ay * 1.3) { go(dx < 0 ? 1 : -1); return; }
      if (ay > 70 && ay > ax * 1.3) { if (dy > 0) shut(false); else seeAll(); }
    }
    var xBtn = h('button', { type: 'button', class: 'sv-btn', 'aria-label': 'Close', text: '✕', on: { click: function (e) { e.stopPropagation(); shut(false); } } });
    var shBtn = h('button', { type: 'button', class: 'sv-btn', 'aria-label': 'Share this photo', on: { click: function (e) {
      e.stopPropagation(); stopAuto(); var s = star(), q = cur(), url = location.origin + '/person/' + s.slug + '/photo/' + encodeURIComponent(q.id && /^[A-Za-z0-9_-]{1,64}$/.test(q.id) ? q.id : String(q._i + 1));
      if (navigator.share && window.matchMedia && matchMedia('(pointer:coarse)').matches) { navigator.share({ title: s.name + ' photos · MoodnFlix', url: url }).catch(function () {}); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { say('Link copied: opens this photo'); }, function () { say('Link: ' + url); });
      else say('Link: ' + url);
    } } }); shBtn.innerHTML = shareSvg;
    var navL = h('button', { type: 'button', class: 'sv-nav l', 'aria-label': 'Previous photo', text: '‹', on: { click: function (e) { e.stopPropagation(); go(-1); } } });
    var navR = h('button', { type: 'button', class: 'sv-nav r', 'aria-label': 'Next photo', text: '›', on: { click: function (e) { e.stopPropagation(); go(1); } } });
    box = h('div', { class: 'sv', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Latest photos', on: { contextmenu: function (e) { e.preventDefault(); } } }, [
      bg, stage, endCard, bars, h('div', { class: 'sv-bar' }, [count, h('div', { class: 'sv-acts' }, [shBtn, xBtn])]), top, hint, navL, navR, next, cap, strip, bot, toastEl]);
    box.addEventListener('pointerdown', down); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', function () { dragging = false; });
    document.body.appendChild(box); document.body.classList.add('pz-open'); document.addEventListener('keydown', onKey);
    try { history.pushState(history.state, '', location.href); S.svClose = shut; } catch (e) {}
    trk('photo_viewer_open', { person: star().slug, source: 'home' });
    paint(); xBtn.focus({ preventScroll: true });
  }
  function showAll(href) { return h('span', { class: 'sub' }, [h('a', { href: href, text: 'Show all' })]); }
  function trailerSection() {
    var picks = trailerPicks(false).slice(0, 20);
    if (!picks.length) return null;
    return h('section', { class: 'sect', 'aria-label': 'New trailers' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'New trailers' }), showAll('/trailers')]),
      h('div', { class: 'rowx' }, picks.map(function (p, i, a) { return trailerCard(p, i, a, true); }))
    ]);
  }

  // ---------- New songs row: songs from recent and upcoming titles, played in the full-screen overlay ----------
  function songPicks(all) {
    var cut = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10), picks = [], pins = rowPins('songs');
    S.movies.forEach(function (m) {
      if (isTv(m) || (!all && pins.indexOf(m.id) === -1 && m.data.releaseDate && m.data.releaseDate < cut)) return; // no release date yet = upcoming: its trailers and songs show
      var ss = vidItems(m).filter(function (x) { return x.cat === 'songs' && (x.yt || x.clip); });
      // The home row keeps a film's three newest songs (by YouTube upload date), not the first three saved.
      if (!all) ss = ss.map(function (x, i) { return { x: x, i: i }; }).sort(function (a, b) { return String(b.x.pub || '').localeCompare(String(a.x.pub || '')) || a.i - b.i; }).slice(0, 3).map(function (o) { return o.x; });
      ss.forEach(function (x) { picks.push({ m: m, x: x }); });
    });
    // Newest first: the song's YouTube upload date when known, else the film's release date.
    var when = function (p) { return p.x.pub || (/^\d{4}/.test(p.m.data.releaseDate || '') ? String(p.m.data.releaseDate) : ''); };
    picks.forEach(function (p, i) { p._w = when(p); p._i = i; });
    picks.sort(function (a, b) { return b._w.localeCompare(a._w) || a._i - b._i; });
    return pinPicks(picks, pins);
  }
  function songCard(p, i, arr, home) {
    var m = p.m, d = m.data;
    var th = p.x.yt ? h('img', { src: 'https://i.ytimg.com/vi/' + p.x.yt + '/hqdefault.jpg', alt: '', width: 480, height: 360, loading: 'lazy' }) : h('span', { class: 'ph', style: artLazy(m, 'banner', 640).style, 'data-bg': artLazy(m, 'banner', 640).bg });
    var a = h('a', { class: 'tplay', href: videoUrl(m, p.x.yt) || movieUrl(m), 'aria-label': 'Play ' + p.x.title + ' from ' + d.title, on: { click: function (e) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); e.stopPropagation();
      openTrailerOverlay(m, p.x, e.currentTarget, arr ? { list: arr, i: i } : null);
    } } }, [
      h('span', { class: 'th' }, [th, h('span', { class: 'kb', text: String(p.x.kind).toUpperCase() }), h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
      h('span', { class: 'tt', text: p.x.title }),
      h('span', { class: 'note', text: [d.title, vidLang(d, p.x)].filter(Boolean).join(' · ') }),
      // Home row: bold views, then the YouTube upload date (views come in after /api/views answers).
      p.x.yt ? (home ? h('span', { class: 'note vviews vhome', 'data-yt': p.x.yt, 'data-pub': /^\d{4}-\d{2}-\d{2}$/.test(p.x.pub || '') ? p.x.pub : '', text: /^\d{4}-\d{2}-\d{2}$/.test(p.x.pub || '') ? fmtDate(p.x.pub, true) : '' })
        : h('span', { class: 'note vviews', 'data-yt': p.x.yt })) : null
    ]);
    return h('div', { class: 'tcard' }, [a, vidRow(m, p.x)]);
  }
  // ---------- Cast interviews: the home row and /interviews (videos saved in Admin > Cast interviews) ----------
  function interviewPicks(all) {
    var cut = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10), picks = [];
    S.movies.forEach(function (m) {
      if (isTv(m) || m.data.published === false || (!all && m.data.releaseDate && m.data.releaseDate < cut)) return;
      var its = vidItems(m).filter(function (x) { return x.cat === 'interviews' && x.yt; });
      if (!its.length) return;
      its.forEach(function (x, i) { picks.push({ m: m, x: x, _i: i }); });
    });
    // Newest first: YouTube upload date when known, else the film's release date. Every interview of a film shows.
    var when = function (p) { return p.x.pub || p.m.data.releaseDate || ''; };
    picks.sort(function (a, b) { return when(b).localeCompare(when(a)) || a._i - b._i; });
    return picks;
  }
  // Who's in it, kept short for a card: the first two names and a count of the rest.
  function intvWho(a) {
    var n = String(a || '').split(/\s*(?:,|&|\band\b)\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
    return n.length > 2 ? n.slice(0, 2).join(', ') + ' +' + (n.length - 2) : n.join(', ');
  }
  function interviewCard(p, i, arr) {
    var m = p.m, d = m.data;
    var th = p.x.yt ? h('img', { src: p.x.thumb && p.x.thumbHd ? p.x.thumb : 'https://i.ytimg.com/vi/' + p.x.yt + '/hqdefault.jpg', alt: '', width: 480, height: 360, loading: 'lazy' }) : h('span', { class: 'ph', style: artLazy(m, 'banner', 640).style, 'data-bg': artLazy(m, 'banner', 640).bg });
    var fresh = p.x.pub && p.x.pub <= today() && daysSince(p.x.pub) < NEWS_DAYS;
    var tag = fresh ? h('span', { class: 'badge tnew' }, [h('i'), 'New']) : h('span', { class: 'kb', text: 'INTERVIEW' });
    var ip = videoPaths(d).filter(function (q) { return q.yt === p.x.yt; })[0];
    var a = h('a', { class: 'tplay', href: movieUrl(m) + (ip ? ip.path : ''), 'aria-label': 'Play ' + p.x.title + ' from ' + d.title, on: { click: function (e) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); e.stopPropagation();
      openTrailerOverlay(m, p.x, e.currentTarget, arr ? { list: arr, i: i } : null);
    } } }, [
      h('span', { class: 'th' }, [th, tag, h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
      h('span', { class: 'tt', text: p.x.title }),
      h('span', { class: 'note', text: [d.title, intvWho(p.x.artists), vidLang(d, p.x)].filter(Boolean).join(' · ') })
    ]);
    return h('div', { class: 'tcard' }, [a, vidRow(m, p.x)]);
  }
  function interviewSection() {
    var picks = interviewPicks(false).slice(0, 20);
    if (!picks.length) return null;
    return h('section', { class: 'sect', 'aria-label': 'Cast interviews' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'Cast interviews' }), showAll('/interviews')]),
      h('div', { class: 'rowx' }, picks.map(function (p, i, a) { return interviewCard(p, i, a); }))
    ]);
  }
  // YouTube view counts under each song on /songs, from /api/views (cached by the CDN for 6 hours).
  function fmtViews(n) {
    var u = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']], t = String(n);
    for (var i = 0; i < u.length; i++) {
      var x = n / u[i][0], r = x < 10 ? Math.round(x * 10) / 10 : Math.round(x);
      if (x >= 1) { t = r >= 1000 && i ? '1' + u[i - 1][1] : String(r) + u[i][1]; break; }
    }
    return t + (n === 1 ? ' view' : ' views');
  }
  // allIds: the whole list in its usual order, cut into fixed 50-id batches (the same URLs for every visitor, so the
  // CDN cache is shared). Only the batches holding a song on screen are asked for.
  function loadViews(allIds, shownIds, done) {
    S.views = S.views || {}; S.viewsAsked = S.viewsAsked || {};
    var ids = allIds.filter(function (id, i) { return id && allIds.indexOf(id) === i; }), want = {};
    shownIds.forEach(function (id) { if (id) want[id] = 1; });
    for (var i = 0; i < ids.length; i += 50) {
      var b = ids.slice(i, i + 50);
      if (!b.some(function (id) { return want[id]; })) continue;
      (function (k) {
        if (S.viewsAsked[k]) return; S.viewsAsked[k] = 1;
        fetch('/api/views?ids=' + k).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
          if (!j || !j.counts) return;
          Object.keys(j.counts).forEach(function (id) { S.views[id] = j.counts[id]; }); S.viewsAsked[k] = 2;
          done();
        }).catch(function () {});
      })(b.join(','));
    }
  }
  function fillViews(root) {
    if (!S.views) return;
    Array.prototype.forEach.call(root.querySelectorAll('.vviews[data-yt]'), function (el) {
      var n = S.views[el.getAttribute('data-yt')];
      if (el.classList.contains('vhome')) {
        if (typeof n !== 'number' || el.getAttribute('data-done')) return;
        el.setAttribute('data-done', '1');
        var pub = el.getAttribute('data-pub') ? fmtDate(el.getAttribute('data-pub'), true) : '';
        el.textContent = ''; el.appendChild(h('b', { text: fmtViews(n) })); if (pub) el.appendChild(document.createTextNode(' · ' + pub));
        return;
      }
      if (typeof n === 'number' && !el.textContent) el.textContent = fmtViews(n);
    });
  }
  function songSection() {
    var picks = songPicks(false).slice(0, 20);
    if (!picks.length) return null;
    var sec = h('section', { class: 'sect', 'aria-label': 'New songs' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'New songs' }), showAll('/songs')]),
      h('div', { class: 'rowx' }, picks.map(function (p, i, a) { return songCard(p, i, a, true); }))
    ]);
    // YouTube views under each card (the same /api/views the Songs page uses).
    var ids = picks.map(function (p) { return p.x.yt; });
    fillViews(sec);
    loadViews(ids, ids, function () { if (sec.isConnected) fillViews(sec); });
    return sec;
  }

  // ---------- /trailers and /songs: every trailer or video song, newest first, filterable by language ----------
  var VID_PAGES = { trailers: { h: 'All trailers', t: 'Latest Movie Trailers | MoodnFlix', what: 'trailers', picks: trailerPicks, card: trailerCard },
                    'tv-promos': { h: 'All TV promotionals', t: 'TV Show Trailers, Promos & Episodes | MoodnFlix', what: 'TV promotionals', picks: tvPromoPicks, card: tvPromoCard },
                    interviews: { h: 'All cast interviews', t: 'Cast & Crew Interviews of New Movies | MoodnFlix', what: 'interviews', picks: interviewPicks, card: interviewCard },
                    songs: { h: 'All video songs', t: 'Latest Video Songs | MoodnFlix', what: 'video songs', picks: songPicks, card: songCard } };
  // ---------- MoodnFlix News: our own stories (Firestore "news", status "published") at /news and /news/<slug> ----------
  // Each build writes the story pages for search engines and lists every story in window.RS_NEWS (no body), which the
  // title pages use. /news pages also read Firestore, so a story shows as soon as it's published, before the next build.
  function newsList(kind) { var all = S.newsLive || (Array.isArray(window.RS_NEWS) ? window.RS_NEWS : []); return all.filter(function (p) { return postKind(p) === (kind || 'news'); }); }
  function loadNews() {
    if (S.newsLive || loadNews.on) return; loadNews.on = true;
    if (window.__reelStartFirebase) window.__reelStartFirebase();
    (S.db ? Promise.resolve(S.db) : window.claude.use('db')).then(function (db) {
      if (!db) throw new Error('offline');
      return db.collection('news').where('status', '==', 'published').get();
    }).then(function (snap) {
      S.newsLive = snap.docs.map(function (x) { var d = x.data() || {}; d.id = x.id; return d; })
        .filter(function (d) { return d.slug && d.title; })
        .sort(function (a, b) { return String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')); });
      if (S.route === 'news' || S.route === 'lists' || S.route === 'person') render(true);
    }).catch(function () { loadNews.failed = true; if (S.route === 'news' || S.route === 'lists') render(true); });
  }
  function newsUrl(p) { return POSTS[postKind(p)].base + '/' + p.slug; }
  function newsDate(p) { return /^\d{4}-\d{2}-\d{2}/.test(p.publishedAt || '') ? fmtDate(p.publishedAt.slice(0, 10), true) : ''; }
  function newsTitles(p) { return (p.titles || []).map(function (id) { return S.byId[id]; }).filter(Boolean); }
  // People a story links to in its text, [name](/person/slug), in the order they first appear (up to 16). Same rule as scripts/build.mjs newsPeople.
  function newsPeopleItems(ms) {
    // The cast (first 12) and directors of the films a story is about, by full name, when they have a bio or photo on the site.
    var out = [], seen = {};
    (ms || []).forEach(function (m) {
      var names = (m.data.cast || []).slice(0, 12).map(function (c) { return c && c.name; }).concat(String(m.data.director || '').split(/,| and /).map(function (n) { return n.trim(); }));
      names.forEach(function (n) {
        var k = n && personSlug(n), st = k && S.people[k];
        if (!k || seen[k] || n.split(/\s+/).length < 2 || !st || !(st.bio || safeUrl(st.photoUrl))) return;
        seen[k] = 1; out.push({ name: n, url: '/person/' + k });
      });
    });
    return out;
  }
  function newsPeople(text) {
    var out = [], seen = {}, re = /\[([^\]]+)\]\(\/person\/([a-z0-9-]+)\)/g, m;
    while ((m = re.exec(String(text || ''))) && out.length < 16) { if (!seen[m[2]]) { seen[m[2]] = 1; out.push({ name: m[1], slug: m[2] }); } }
    return out;
  }
  // The story's own picture, else the banner (or poster) of the first title it's about.
  function newsCover(p, w) {
    var u = safeUrl(p.coverUrl); if (u) return cld(u, w);
    var m = newsTitles(p)[0]; return m ? artUrl(m, 'banner', w) || artUrl(m, 'poster') : '';
  }
  // Story text: blank lines between paragraphs; "## " and "### " headings; lines starting "- " make a list; "> " a quote;
  // **bold**; [words](https://… or /movie/…) links. Same rules as scripts/build.mjs newsHtml.
  // Links the first plain mention of each title a story is about to that title's page. Same rule as scripts/build.mjs newsAutoLink.
  function newsAutoLink(text, ms, extra) {
    var t = String(text || '');
    (ms || []).map(function (m) { return { name: m.data.title, url: movieUrl(m) }; }).concat(extra || []).sort(function (a, b) { return b.name.length - a.name.length; }).forEach(function (it) {
      if (!it.name || it.name.length < 3) return;
      var re = new RegExp('(^|[^\\w])(' + it.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?!\\w)', 'g'), m;
      while ((m = re.exec(t))) {
        var at = m.index + m[1].length, ls = t.lastIndexOf('\n', at - 1) + 1, le = t.indexOf('\n', at), line = t.slice(ls, le < 0 ? t.length : le), before = t.slice(ls, at);
        if (/^#{2,3}\s/.test(line) || before.lastIndexOf('[') > before.lastIndexOf(']') || before.lastIndexOf('](') > before.lastIndexOf(')')) continue;
        t = t.slice(0, at) + '[' + m[2] + '](' + it.url + ')' + t.slice(at + m[2].length);
        break;
      }
    });
    return t;
  }
  function newsInline(s) {
    var out = [], re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(((?:https:\/\/|\/)[^\s)]+)\)/g, last = 0, mm;
    while ((mm = re.exec(s))) {
      if (mm.index > last) out.push(s.slice(last, mm.index));
      if (mm[1]) out.push(h('strong', {}, newsInline(mm[1])));
      else { var ext = /^https:/.test(mm[3]); out.push(h('a', { href: mm[3], target: ext ? '_blank' : null, rel: ext ? 'noopener' : null, text: mm[2] })); }
      last = re.lastIndex;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  function newsBody(text) {
    return String(text || '').replace(/\r/g, '').split(/\n\s*\n/).map(function (b) { return b.trim(); }).filter(Boolean).map(function (b) {
      var lines = b.split('\n'), mm = lines.length === 1 && b.match(/^(#{2,3})\s+(.+)$/);
      if (mm) return h(mm[1].length === 2 ? 'h2' : 'h3', {}, newsInline(mm[2]));
      if (lines.every(function (l) { return /^\s*[-*]\s+/.test(l); })) return h('ul', {}, lines.map(function (l) { return h('li', {}, newsInline(l.replace(/^\s*[-*]\s+/, ''))); }));
      if (lines.every(function (l) { return /^>/.test(l); })) return h('blockquote', {}, newsInline(lines.map(function (l) { return l.replace(/^>\s?/, ''); }).join(' ')));
      var kids = []; lines.forEach(function (l, i) { if (i) kids.push(h('br')); newsInline(l).forEach(function (x) { kids.push(x); }); });
      return h('p', {}, kids);
    });
  }
  window.reelNewsBody = newsBody;
  function newsItem(p) {
    var c = newsCover(p, 320);
    return h('a', { class: 'nwi', href: newsUrl(p) }, [
      h('span', { class: 'nth', 'aria-hidden': 'true' }, c ? [h('img', { src: c, alt: '', loading: 'lazy', width: 256, height: 144, on: { error: function () { this.remove(); } } })] : []),
      h('span', { class: 'nm' }, [h('span', { class: 'ntag', text: POSTS[postKind(p)].tag }), h('span', { class: 'note', text: newsDate(p) })]),
      h('span', { class: 'nt', text: p.title }), h('span', { class: 'na', 'aria-hidden': 'true', text: '→' })
    ]);
  }
  // Link and social share row for a story. Drawn twice on a story page: under the byline and above "In this story".
  // List pages (version E): round icon buttons plus a "Copy link" pill, as on the design board.
  function newsShareIcons(p, what, where, full, enc, track) {
    var SV = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    var P = {
      wa: '<path d="M3.5 20.5l1.3-4.3A8.5 8.5 0 1 1 8 19.3z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .8c-1-.4-1.9-1.3-2.3-2.3l.8-1-1-2z"/>',
      x: '<path d="M4 4l16 16M20 4L4 20"/>',
      fb: '<path d="M14.5 21v-8h2.7l.5-3.2h-3.2V7.8c0-.9.4-1.6 1.7-1.6h1.6V3.4c-.3 0-1.3-.2-2.4-.2-2.5 0-4.1 1.5-4.1 4.2v2.4H8.5V13h2.8v8z"/>',
      tg: '<path d="M21 4L3 11l6 2.2L11 20l3.2-4.6L19 19z"/><path d="M9 13.2L21 4"/>',
      more: '<circle cx="6" cy="12" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="18" cy="18" r="2.2"/><path d="M8 11l8-4M8 13l8 4"/>',
      ln: '', link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>' };
    function ic(label, href, method, inner, text) {
      var a = h('a', { class: 'lse-shb', href: href, target: '_blank', rel: 'noopener', 'aria-label': label + ': share this ' + what, on: { click: function () { track(method); } } });
      if (text) a.textContent = text; else a.innerHTML = SV + inner + '</svg>';
      return a;
    }
    var copy = h('button', { type: 'button', class: 'lse-shb lse-shc', 'aria-label': 'Copy link', on: { click: function () { track('copy_link'); copyText(full, 'Link copied'); } } });
    copy.innerHTML = SV + P.link + '</svg>Copy link';
    var more = h('button', { type: 'button', class: 'lse-shb', 'aria-label': 'More: share this ' + what, on: { click: function () { track('native'); try { navigator.share({ title: p.title, text: p.title, url: full }).catch(function () {}); } catch (e) {} } } });
    more.innerHTML = SV + P.more + '</svg>';
    return h('div', { class: 'nwshare nwshare-' + where + ' lse-sh2', role: 'group', 'aria-label': 'Share this ' + what }, [
      h('span', { class: 'nwshare-l', text: 'Share' }),
      ic('WhatsApp', 'https://wa.me/?text=' + enc(p.title + ' ' + full), 'whatsapp', P.wa),
      ic('X', 'https://twitter.com/intent/tweet?text=' + enc(p.title) + '&url=' + enc(full), 'x', P.x),
      ic('Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + enc(full), 'facebook', P.fb),
      ic('LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/?url=' + enc(full), 'linkedin', '', 'in'),
      p.kind === 'list' ? null : ic('Telegram', 'https://t.me/share/url?url=' + enc(full) + '&text=' + enc(p.title), 'telegram', P.tg),
      p.kind !== 'list' && navigator.share ? more : null,
      copy]);
  }
  function newsShare(p, what, where) {
    var full = location.origin + newsUrl(p), enc = encodeURIComponent;
    function track(method) { trk('share', { content_type: 'news', item_id: p.slug, method: method, placement: where }); }
    function link(label, href, method) { return h('a', { class: 'btn small', href: href, target: '_blank', rel: 'noopener', 'aria-label': label + ': share this ' + what, text: label, on: { click: function () { track(method); } } }); }
    return newsShareIcons(p, what, where, full, enc, track);
    var kids = [h('span', { class: 'nwshare-l', text: 'Share' }),
      h('button', { type: 'button', class: 'btn small', text: 'Copy link', on: { click: function () { track('copy_link'); copyText(full, 'Link copied'); } } }),
      link('WhatsApp', 'https://wa.me/?text=' + enc(p.title + ' ' + full), 'whatsapp'),
      link('X', 'https://twitter.com/intent/tweet?text=' + enc(p.title) + '&url=' + enc(full), 'x'),
      link('Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + enc(full), 'facebook'),
      link('Telegram', 'https://t.me/share/url?url=' + enc(full) + '&text=' + enc(p.title), 'telegram')];
    if (navigator.share) kids.push(h('button', { type: 'button', class: 'btn small', text: 'More', on: { click: function () { track('native'); try { navigator.share({ title: p.title, text: p.title, url: full }).catch(function () {}); } catch (e) {} } } }));
    return h('div', { class: 'nwshare nwshare-' + where, role: 'group', 'aria-label': 'Share this ' + what }, kids);
  }
  function drawNews() {
    var v = $('view-news');
    // The built page for this address (when the visit started here) stays as it is until the stories come in from the database.
    var built = !!v.querySelector('[data-prerendered]') && location.pathname.replace(/\/+$/, '') === adsFirst.path.replace(/\/+$/, '');
    if (!S.newsLive && built) return;
    var K = POSTS[S.newsKind] || POSTS.news, list = newsList(S.newsKind), p = S.param ? list.filter(function (x) { return x.slug === S.param; })[0] : null;
    // A story from the last build, opened inside the app while the database can't be reached: load its built page.
    if (p && !p.body && loadNews.failed && !built) { location.reload(); return; }
    v.innerHTML = '';
    var w = h('div', { class: 'wrapx nwpage' }); v.appendChild(w);
    var crumbs = [h('a', { href: '/', text: 'Home' }), ' › '].concat(S.param ? [h('a', { href: K.base, text: K.label })] : [K.label]);
    w.appendChild(h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, crumbs));
    if (S.param) {
      if (!p || !p.body && !S.newsLive) {
        if (!S.newsLive && !loadNews.failed) { w.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
        // Only a story the database has answered for and doesn't hold is "not found" (noindex). When the database couldn't be reached
        // (a crawler render, a bad connection) the page is not marked noindex, so a real story is never dropped from Google for that.
        if (S.newsLive) { document.title = 'Not found | MoodnFlix'; setNoindex(true); setCanonical(null); }
        else { document.title = K.title; setNoindex(false); setCanonical(null); }
        w.appendChild(h('div', { class: 'empty' }, [S.newsLive ? 'We couldn’t find this ' + K.what + '. ' : 'We couldn’t load this ' + K.what + ' just now. Please try again. ', h('a', { href: K.base, text: K.all })])); w.appendChild(footer()); return;
      }
      setNoindex(false); setCanonical(newsUrl(p)); document.title = (p.title + ' | MoodnFlix').length <= 60 ? p.title + ' | MoodnFlix' : p.title.length <= 65 ? p.title : p.title.slice(0, 64).replace(/\s+\S*$/, '') + '…'; // same as scripts/build.mjs
      var cover = newsCover(p, 1280), linked = newsTitles(p), more = list.filter(function (x) { return x.slug !== p.slug; }).slice(0, 4);
      w.appendChild(h('article', { class: 'nwart' }, [
        h('h1', { class: 'nwh', text: p.title }),
        p.summary ? h('p', { class: 'nwdek', text: p.summary }) : null,
        h('div', { class: 'note nwmeta', text: [S.newsKind === 'blog' ? 'By the MoodnFlix team' : 'By ' + (String(p.author || '').trim().slice(0, 80) || 'Subhadeep Mondal'), newsDate(p)].filter(Boolean).join(' · ') }),
        newsShare(p, K.what, 'top'),
        cover ? h('img', { class: 'nwcover', src: cover, alt: p.coverAlt || '', width: 1280, height: 720 }) : null,
        h('div', { class: 'nwbody' }, newsBody(newsAutoLink(p.body, linked, newsPeopleItems(linked))))
      ]));
      var storyTxt = newsAutoLink(p.body, linked, newsPeopleItems(linked)), ppl = newsPeople(storyTxt), rs = linked.length ? rowSection(ppl.length || linked.length === 1 ? 'In this ' + K.what : 'Titles in this ' + K.what, linked, actOpts) : null; // same card icons as the home rows
      // People linked in the story text show in the same section, under the title cards.
      if (ppl.length) {
        if (!rs) rs = h('section', { class: 'sect', 'aria-label': 'In this ' + K.what }, [h('div', { class: 'sect-h' }, [h('h2', { text: 'In this ' + K.what })])]);
        rs.appendChild(h('div', { class: 'nwppl' }, [
          h('h3', { text: 'People' }),
          h('div', { class: 'rowx' }, ppl.map(function (x) {
            var ph = personPhotoUrl(x.name, 320);
            return h('a', { class: 'ppc', href: '/person/' + x.slug, 'aria-label': x.name }, [
              h('span', { class: 'ppt', style: ph ? '' : 'background:linear-gradient(160deg,#1E1B27,#15131B)' }, [
                ph ? h('img', { src: ph, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'ppi', 'aria-hidden': 'true', text: initials(x.name) })
              ]),
              h('span', { class: 'ppname', text: x.name })
            ]);
          }))
        ]));
      }
      w.appendChild(newsShare(p, K.what, 'mid'));
      if (rs) w.appendChild(rs);
      if (more.length) w.appendChild(h('section', { class: 'nwmore', 'aria-labelledby': 'h-nwmore' }, [h('h2', { id: 'h-nwmore', text: K.more }), h('div', { class: 'card news' }, more.map(newsItem))]));
      w.appendChild(footer());
      return;
    }
    setNoindex(false); setCanonical(K.base); document.title = K.title;
    w.appendChild(h('h1', { class: 'display', style: 'margin:0 0 6px', text: K.h1 }));
    w.appendChild(h('p', { class: 'note', style: 'margin:0 0 18px', text: K.lead }));
    if (S.newsKind === 'news' && list.length) w.appendChild(newsHub(list));
    else w.appendChild(list.length ? h('div', { class: 'card news' }, list.map(newsItem)) : h('div', { class: 'empty', text: S.newsLive || loadNews.failed ? K.none : 'Loading…' }));
    w.appendChild(footer());
  }
  // /news: a lead story, the next three as "Latest", then the rest as cards with a summary and the films each is about.
  // Topic chips come from the Topic set in Admin; language, where to watch and My List come from the linked films.
  var NF = { topic: '', lang: '', ott: '', when: '', mine: false, old: false, n: 12 };
  function newsHub(list) {
    var root = h('div', { class: 'nwx' });
    var topics = ['Releases', 'Box office', 'Streaming', 'Tickets', 'Other'].filter(function (t) { return list.some(function (p) { return p.topic === t; }); });
    var langs = {}, otts = {};
    list.forEach(function (p) { newsTitles(p).forEach(function (m) { langsOf(m.data).forEach(function (l) { langs[l] = 1; }); ottsOf(m.data).forEach(function (o) { otts[o] = 1; }); }); });
    var cut = function (days) { return new Date(Date.now() - days * 864e5).toISOString().slice(0, 10); };
    function pass(p) {
      var ts = newsTitles(p);
      if (NF.topic && p.topic !== NF.topic) return false;
      if (NF.lang && !ts.some(function (m) { return langsOf(m.data).indexOf(NF.lang) !== -1; })) return false;
      if (NF.ott && !ts.some(function (m) { return ottsOf(m.data).indexOf(NF.ott) !== -1; })) return false;
      if (NF.mine && !ts.some(function (m) { return inList(m.id); })) return false;
      var d = String(p.publishedAt || '').slice(0, 10);
      if (NF.when === 'week' && d < cut(7)) return false;
      if (NF.when === 'month' && d < cut(31)) return false;
      return true;
    }
    function tag(p) { return h('span', { class: 'ntag', text: p.topic || 'MoodnFlix' }); }
    function img(p, w, hh) { var c = newsCover(p, w); return h('span', { class: 'nth', 'aria-hidden': 'true' }, c ? [h('img', { src: c, alt: '', loading: 'lazy', width: w, height: hh, on: { error: function () { this.remove(); } } })] : []); }
    function lead(p) {
      var c = newsCover(p, 1100);
      return h('a', { class: 'nwlead', href: newsUrl(p) }, [
        h('span', { class: 'nth', 'aria-hidden': 'true' }, c ? [h('img', { src: c, alt: '', width: 1100, height: 619, fetchpriority: 'high' })] : []),
        h('span', { class: 'nwlt' }, [h('span', { class: 'nm' }, [tag(p), h('span', { class: 'note', text: newsDate(p) })]), h('span', { class: 'nwl-h', text: p.title }), p.summary ? h('span', { class: 'nwl-s', text: p.summary }) : null])
      ]);
    }
    function side(p, i) {
      return h('a', { class: 'nwside', href: newsUrl(p) }, [h('span', { class: 'nwn', text: String(i + 1) }), img(p, 224, 126),
        h('span', { class: 'nwst' }, [h('span', { class: 'nm' }, [tag(p), h('span', { class: 'note', text: newsDate(p) })]), h('span', { class: 'nt', text: p.title })])]);
    }
    function card(p) {
      return h('article', { class: 'nwc' }, [
        h('a', { class: 'nwc-a', href: newsUrl(p) }, [img(p, 640, 360),
          h('span', { class: 'nwc-b' }, [h('span', { class: 'nm' }, [tag(p), h('span', { class: 'note', text: newsDate(p) })]), h('span', { class: 'nt', text: p.title }), p.summary ? h('span', { class: 'nwc-s', text: p.summary }) : null])]),
        newsShare(p, 'story', 'hub')
      ]);
    }
    function draw() {
      root.innerHTML = '';
      var chips = h('div', { class: 'nwchips', role: 'group', 'aria-label': 'Topic' }, [['', 'All']].concat(topics.map(function (t) { return [t, t]; })).map(function (o) {
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(NF.topic === o[0]), text: o[1], on: { click: function () { NF.topic = o[0]; NF.n = 12; draw(); } } });
      }));
      if (topics.length) root.appendChild(chips);
      var res = list.filter(pass), filtered = !!(NF.topic || NF.lang || NF.ott || NF.when || NF.mine);
      var rest = res;
      if (!filtered && res.length) {
        // Stories marked Lead / In Latest in Admin go there first; the newest stories fill any gap.
        var pinL = res.filter(function (x) { return x.featured === 'lead'; })[0] || res.filter(function (x) { return x.featured !== 'latest'; })[0] || res[0];
        var others = res.filter(function (x) { return x !== pinL; }), pinned = others.filter(function (x) { return x.featured === 'latest'; }).slice(0, 5);
        var side3 = pinned.concat(others.filter(function (x) { return pinned.indexOf(x) === -1; }).slice(0, 5 - pinned.length));
        side3.sort(function (a, b) { return String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')); });
        root.appendChild(h('div', { class: 'nwtop' }, [h('div', { class: 'nwleadw' }, [lead(pinL), newsShare(pinL, 'story', 'hub')]), side3.length ? h('div', { class: 'nwlat' }, [h('h2', { class: 'nwh2', text: 'Latest' })].concat(side3.map(side))) : null]));
        rest = others.filter(function (x) { return side3.indexOf(x) === -1; });
      }
      if (rest.length || filtered) {
        var sel = function (label, val, opts, set) {
          return h('select', { class: 'in nwsel', 'aria-label': label, on: { change: function () { set(this.value); NF.n = 12; draw(); } } }, [h('option', { value: '', text: label })].concat(opts.map(function (o) { var op = h('option', { value: o[0], text: o[1] }); if (o[0] === val) op.selected = true; return op; })));
        };
        var lk = Object.keys(langs).sort(), ok = OTTS.filter(function (o) { return otts[o[0]]; });
        var bar = h('div', { class: 'nwfil' }, [
          lk.length > 1 ? sel('Language', NF.lang, lk.map(function (l) { return [l, l]; }), function (v) { NF.lang = v; }) : null,
          ok.length > 1 ? sel('Where to watch', NF.ott, ok.map(function (o) { return [o[0], o[1]]; }), function (v) { NF.ott = v; }) : null,
          sel('When', NF.when, [['week', 'This week'], ['month', 'This month']], function (v) { NF.when = v; }),
          h('button', { type: 'button', class: 'chip', 'aria-pressed': String(NF.mine), text: 'Only films on My List', on: { click: function () { NF.mine = !NF.mine; NF.n = 12; draw(); } } }),
          filtered ? h('button', { type: 'button', class: 'linkbtn', text: 'Clear', on: { click: function () { NF.topic = NF.lang = NF.ott = NF.when = ''; NF.mine = false; NF.n = 12; draw(); } } }) : null
        ]);
        root.appendChild(h('div', { class: 'nwmh' }, [h('h2', { class: 'nwh2', text: filtered ? res.length + (res.length === 1 ? ' story' : ' stories') : 'More stories' })]));
        root.appendChild(bar);
        var shown = (filtered ? res : rest);
        if (!shown.length) root.appendChild(h('div', { class: 'empty', text: NF.mine && !S.user ? 'Sign in and add films to My List to see their news here.' : 'No stories match these filters.' }));
        else {
          root.appendChild(h('div', { class: 'nwgrid' }, shown.slice(0, NF.n).map(card)));
          if (shown.length > NF.n) root.appendChild(h('div', { style: 'text-align:center;margin-top:24px' }, [h('button', { type: 'button', class: 'btn more', text: 'Show ' + Math.min(12, shown.length - NF.n) + ' more stories', on: { click: function () { NF.n += 12; draw(); } } })]));
        }
      }
    }
    draw();
    return root;
  }
  // ---------- Lists (/lists, /lists/<slug>): hand-picked titles with a note each, written in Admin > Lists ----------
  // Stored in Firestore "news" with kind "list". Each build writes the pages for search engines; the app redraws them
  // from the database (with posters and where to watch), so a list shows as soon as it is published.
  var LISTS_TITLE = 'Movie Lists: What to Watch by Language & OTT | MoodnFlix';
  function listsLive() { return (S.newsLive || []).filter(function (p) { return postKind(p) === 'list'; }); }
  function listItems(p) { return (Array.isArray(p.items) ? p.items : []).map(function (x) { return { m: x && S.byId[x.id], note: String((x && x.note) || '').trim() }; }).filter(function (x) { return x.m; }); }
  function listWhere(m) {
    var d = m.data;
    if (!isTv(m) && isUpcoming(m)) return d.releaseDate ? 'In theatres ' + fmtDate(d.releaseDate, true) : 'Coming soon';
    if (!isTv(m) && (nowPlayingOf(d) === 'theatres' || d.section === 'In theatres')) return 'In theatres now';
    return d.platform ? 'On ' + String(d.platform).split('/').map(function (x) { return x.trim(); }).filter(Boolean).join(', ') : '';
  }
  function drawLists() {
    var v = $('view-lists');
    var built = !!v.querySelector('[data-prerendered]') && location.pathname.replace(/\/+$/, '') === adsFirst.path.replace(/\/+$/, '');
    if ((!S.newsLive || !S.loaded) && built) return;
    // Opened inside the app while the database can't be reached: load the built page instead.
    if (loadNews.failed && !S.newsLive && !built && S.pushed) { location.reload(); return; }
    v.innerHTML = '';
    var w = h('div', { class: 'wrapx nwpage' }); v.appendChild(w);
    var lists = listsLive();
    w.appendChild(h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › '].concat(S.param ? [h('a', { href: '/lists', text: 'Lists' })] : ['Lists'])));
    if (!S.loaded || (!S.newsLive && !loadNews.failed)) { w.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    if (S.param) {
      var p = lists.filter(function (x) { return x.slug === S.param; })[0];
      if (!p) {
        document.title = 'Not found | MoodnFlix'; setNoindex(true); setCanonical(null);
        w.appendChild(h('div', { class: 'empty' }, ['We couldn’t find this list. ', h('a', { href: '/lists', text: 'See all lists' })])); w.appendChild(footer()); return;
      }
      var items = listItems(p), up = String(p.updatedAt || p.publishedAt || '').slice(0, 10);
      setNoindex(items.filter(function (x) { return titleHasSubstance(x.m); }).length < 5); setCanonical('/lists/' + p.slug);
      document.title = (p.title + ' | MoodnFlix').length <= 60 ? p.title + ' | MoodnFlix' : p.title.length <= 65 ? p.title : p.title.slice(0, 64).replace(/\s+\S*$/, '') + '…'; // same as scripts/build.mjs
      var box = h('div', { class: 'lsw lse' }); w.appendChild(box);
      box.appendChild(h('h1', { class: 'nwh', style: 'font-family:Anton, "Anton Fallback", Impact, sans-serif;font-weight:400;font-size:clamp(34px,4.4vw,52px);letter-spacing:.5px;line-height:1.08;margin:0 0 10px', text: p.title }));
      if (p.summary) box.appendChild(h('p', { class: 'nwdek', text: p.summary }));
      box.appendChild(h('div', { class: 'note', style: 'margin-bottom:8px', text: ['By MoodnFlix', /^\d{4}-\d{2}-\d{2}$/.test(up) ? 'Updated ' + fmtDate(up, true) : '', seeN() ? items.length + (items.length === 1 ? ' title' : ' titles') : ''].filter(Boolean).join(' · ') }));
      if (p.body) box.appendChild(h('div', { class: 'nwbody' }, newsBody(p.body)));
      box.appendChild(newsShare(p, 'list', 'top'));
      // Version E (design board "List page, version E"): a banner story first, then the rest as a news feed with a side column.
      var grid = h('div', { class: 'lse-g' }), feed = h('div', { class: 'lse-f' });
      items.forEach(function (x, i) { feed.appendChild(listStory(x, i, i === 0)); });
      grid.appendChild(feed); grid.appendChild(listSide(p, lists, items)); box.appendChild(grid);
      w.appendChild(footer());
      return;
    }
    setNoindex(!lists.length); setCanonical('/lists'); document.title = LISTS_TITLE;
    w.appendChild(h('h1', { class: 'display', style: 'margin:0 0 6px', text: 'Lists' }));
    w.appendChild(h('p', { class: 'note', style: 'margin:0 0 18px', text: 'Hand-picked lists of Indian films and series: what to stream by language, genre and platform, written by the MoodnFlix team.' }));
    w.appendChild(lists.length ? h('div', { class: 'lshub' }, lists.map(listCard)) : h('div', { class: 'empty', text: 'No lists yet. Check back soon.' }));
    w.appendChild(footer());
  }
  // One story in the list feed: banner (with rank and watchlist badge), eyebrow, headline, synopsis, the editor's note, actions.
  function listStory(x, i, lead) {
    var m = x.m, d = m.data, pa = artLazy(m, 'banner', lead ? 960 : 640), sc = score(m.id), wh = listWhere(m), n = i + 1;
    var wl = h('button', { type: 'button', class: 'lse-wl', on: { click: function () { toggleList(m.id); paint(); } } });
    function paint() {
      var on = inList(m.id); wl.classList.toggle('on', on); wl.setAttribute('aria-pressed', String(on));
      wl.setAttribute('aria-label', on ? 'Remove ' + d.title + ' from my watchlist' : 'Add ' + d.title + ' to my watchlist');
      wl.textContent = ''; wl.appendChild(icon(on ? 'check' : 'plus', 16));
    }
    paint();
    var ban = h('div', { class: 'lse-bw' }, [
      h('a', { class: 'lse-b art', href: movieUrl(m), style: pa.style, 'data-bg': pa.bg, 'aria-label': d.title, tabindex: '-1' }, [
        safeUrl(d.bannerUrl) || safeUrl(d.posterUrl) ? null : h('span', { class: 'ptitle', 'aria-hidden': 'true', text: d.title }),
        h('span', { class: 'lse-rank', 'aria-hidden': 'true' }, [h('i'), '#' + n])]),
      wl]);
    var meta = ['#' + n, d.genre, (d.releaseDate || '').slice(0, 4), isTv(m) ? 'TV' : ''].filter(Boolean).join(' · ');
    var syn = String(d.synopsis || '').trim();
    return h('article', { class: 'lse-i' + (lead ? ' lead' : '') }, [ban, h('div', { class: 'lse-t' }, [
      h('div', { class: 'lse-e', text: meta }),
      h(lead ? 'h2' : 'h3', { class: 'lse-h' }, [h('a', { href: movieUrl(m), text: d.title })]),
      wh ? h('span', { class: 'lsv' }, [/^On /.test(wh) ? platLogo(d.platform) : null, h('span', { text: wh })]) : null,
      syn ? h('p', { class: 'lse-syn', text: syn }) : null,
      x.note ? h('p', { class: 'lsnote' }, newsInline(x.note)) : null,
      h('a', { class: 'lse-rm', href: movieUrl(m), text: 'Read more →' }),
      listActs(m),
      shownPct(sc) != null ? h('span', { class: 'note', text: shownPct(sc) + '% of ' + sc.tot + ' MoodnFlix verdicts say watch it' }) : null
    ])]);
  }
  // The four icons under a story: Read more, Trailer, then Seen and Not for me; once seen, the verdict icons take their place
  // (the trailer stays). Same behaviour as the home cards; on a phone each icon carries its word, in a 2 x 2 grid.
  function listActs(m) {
    var box = h('div', { class: 'qv icons up lsq', role: 'group' }), t = m.data.title;
    var tip = function (s) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: s }); };
    function show() {
      box.textContent = '';
      var trv = vidItems(m).filter(function (x) { return x.cat === 'trailers' && (x.yt || x.clip); })[0] || null, trB;
      trB = h('button', { type: 'button', class: 'qb tr' + (trv ? '' : ' off'), 'aria-disabled': trv ? null : 'true',
        'aria-label': trv ? 'Play the trailer of ' + t + (tovMiniOk() ? ' in the mini player' : '') : 'No trailer for ' + t + ' yet',
        on: { click: function () {
          if (!trv) { toast('No trailer for ' + t + ' yet'); return; }
          if (tovMiniOk()) toMini(m, trv); else openTrailerOverlay(m, trv, trB, titleQueue(m, trv));
        } } }, [icon('play', 18), tip(trv ? 'Trailer' : 'No trailer yet')]);
      box.appendChild(h('a', { class: 'qb mv', href: movieUrl(m), 'aria-label': 'Read more about ' + t }, [icon('film', 18), tip('Read more')]));
      box.appendChild(trB);
      if (isSeen(m.id) || myVerdict(m.id)) { box.appendChild(qvButtons(m, show)); return; }
      var nf = isNope(m.id);
      box.appendChild(h('button', { type: 'button', class: 'qb se', 'aria-label': 'I’ve seen ' + t, on: { click: function () { markSeen(m.id, true); show(); } } }, [icon('eye', 18), tip('Seen')]));
      box.appendChild(h('button', { type: 'button', class: 'qb sk' + (nf ? ' on' : ''), 'aria-pressed': String(nf), 'aria-label': nf ? t + ' is marked Not for me. Tap to clear' : 'Not for me: ' + t,
        on: { click: function () { notForMe(m); show(); } } }, [icon('skip', 18), tip('Not for me')]));
    }
    show();
    return box;
  }
  // Side column of a list page: facts, your progress, more lists.
  function listSide(p, lists, items) {
    var side = h('aside', { class: 'lse-s' }), rows = [];
    function same(f) { var v = items.map(function (x) { return f(x.m.data); }).filter(Boolean); return v.length && v.every(function (y) { return y === v[0]; }) ? v[0] : ''; }
    var yrs = items.map(function (x) { return +(x.m.data.releaseDate || '').slice(0, 4); }).filter(Boolean).sort();
    if (seeN()) rows.push(['Titles', String(items.length)]);
    rows.push(['Platform', same(function (d) { return d.platform; })], ['Language', same(function (d) { return langOf(d); })],
      ['Years', yrs.length ? (yrs[0] === yrs[yrs.length - 1] ? String(yrs[0]) : yrs[0] + ' to ' + yrs[yrs.length - 1]) : '']);
    rows = rows.filter(function (r) { return r[1]; });
    if (rows.length) side.appendChild(h('div', { class: 'lse-card lse-facts' }, rows.map(function (r) { return h('div', {}, [h('span', { class: 'note', text: r[0] }), h('b', { text: r[1] })]); })));
    var done = items.filter(function (x) { return isSeen(x.m.id) || myVerdict(x.m.id); }).length;
    if (done || seeN()) {
      side.appendChild(h('div', { class: 'lse-card' }, [h('h2', { class: 'lse-sh', text: 'Your progress' }),
        h('b', { text: seeN() ? done + ' of ' + items.length + ' seen' : 'You have seen ' + done + ' of these' }),
        seeN() && items.length ? h('div', { class: 'lse-bar', 'aria-hidden': 'true' }, [h('i', { style: 'width:' + Math.round(100 * done / items.length) + '%' })]) : null]));
    }
    var more = lists.filter(function (x) { return x !== p; }).slice(0, 5);
    if (more.length) side.appendChild(h('section', { 'aria-labelledby': 'h-lse-more' }, [h('h2', { class: 'lse-sh', id: 'h-lse-more', text: 'More lists' })]
      .concat(more.map(function (q) { return h('a', { class: 'lse-ml', href: '/lists/' + q.slug }, [h('span', { text: q.title }), seeN() ? h('span', { class: 'note', text: listItems(q).length + ' titles' }) : null]); }))
      .concat([h('a', { class: 'lse-all', href: '/lists', text: 'All lists →' })])));
    return side;
  }
  function listCard(p) {
    var items = listItems(p);
    return h('a', { class: 'lsc', href: '/lists/' + p.slug }, [
      h('span', { class: 'lscs', 'aria-hidden': 'true' }, items.slice(0, 4).map(function (x) { return h('span', { style: art(x.m, 'poster', 160) }); })),
      h('span', { class: 'lsct', text: p.title }),
      p.summary ? h('span', { class: 'note', text: p.summary }) : null,
      h('span', { class: 'note', text: seeN() ? items.length + ' titles' : '' })
    ]);
  }
  // /about is a static page; navigating to it inside the app loads it in full.
  function drawAbout(id) { if (!$('view-' + (id || 'about')).querySelector('[data-prerendered]')) location.reload(); }
  // ---------- Ads rule (no ad code yet) ----------
  // Ads may only run on pages with real substance. The build marks every page that must stay ad-free with
  // <meta name="rs-ads" content="off"> (thin titles and anything kept out of Google, video pages and hubs, the site's own
  // pages). After in-app navigation the same rule is worked out here, the meta tag is kept in step, and body.noads hides
  // any ad already on screen. Any ad script added later must call window.reelAdsAllowed() first.
  var ADS_OFF_ROUTES = { video: 1, vids: 1, about: 1, privacy: 1, terms: 1, contact: 1, list: 1, tonight: 1, admin: 1, notfound: 1 };
  // The title a pre-built page arrived with (its canonical points at this address). Title pages keep it on first load,
  // so the app doesn't swap it for one worked out before verdicts have loaded.
  var builtHead = (function () { var c = document.querySelector('link[rel="canonical"]'), p = location.pathname.replace(/\/+$/, ''); try { return c && new URL(c.href).pathname.replace(/\/+$/, '') === p ? { path: p, title: document.title } : {}; } catch (e) { return {}; } })();
  var adsFirst = { path: location.pathname, off: !!document.querySelector('meta[name="rs-ads"][content="off"]') };
  function titleHasSubstance(m) {
    var d = m.data, syn = String(d.synopsis || '').trim().length;
    // Same rule as scripts/build.mjs seoTier: a story of 80+ characters, or both a poster and a YouTube video, or 3+ verdicts.
    return !!(syn >= 80 || (safeUrl(d.posterUrl) && (d.videos || []).some(function (v) { return v && /youtu/.test(v.url || ''); })) || score(m.id).tot >= 3);
  }
  function adsAllowedHere() {
    if (location.pathname === adsFirst.path) return !adsFirst.off;
    if (ADS_OFF_ROUTES[S.route] || S.route === 'person') return false;
    if (S.route === 'title') { var m = S.loaded ? findMovie(S.param) : null; return !!(m && titleHasSubstance(m)); }
    return true;
  }
  function applyAdsRule() {
    var ok = adsAllowedHere(), el = document.querySelector('meta[name="rs-ads"]');
    document.body.classList.toggle('noads', !ok);
    if (!ok && !el) { el = document.createElement('meta'); el.name = 'rs-ads'; document.head.appendChild(el); }
    if (el) { if (ok) el.parentNode.removeChild(el); else el.content = 'off'; }
  }
  window.reelAdsAllowed = adsAllowedHere;
  // ---------- Contact form: messages go to Firestore "contact"; the admin panel lists them ----------
  var CONTACT_TOPICS = [['correction', 'A correction or missing information'], ['add', 'Add a title or person'], ['takedown', 'Takedown or copyright'],
    ['privacy', 'Privacy or my data'], ['partner', 'Partnership or business'], ['other', 'Something else']];
  function drawContact() {
    var v = $('view-contact'), slot = v.querySelector('#contactForm');
    if (!v.querySelector('[data-prerendered]') || !slot) { location.reload(); return; }
    if (slot.getAttribute('data-ready')) return;
    slot.setAttribute('data-ready', '1'); slot.innerHTML = '';
    var me = S.uid && S.user ? S.user : null;
    var topic = h('select', { id: 'cTopic', required: true }, [h('option', { value: '', text: 'Choose one' })].concat(CONTACT_TOPICS.map(function (t) { return h('option', { value: t[0], text: t[1] }); })));
    var name = h('input', { id: 'cName', type: 'text', maxlength: '80', autocomplete: 'name' });
    var email = h('input', { id: 'cEmail', type: 'email', required: true, maxlength: '120', autocomplete: 'email' });
    var page = h('input', { id: 'cPage', type: 'url', maxlength: '300', placeholder: 'https://moodnflix.com/movie/…' });
    var msg = h('textarea', { id: 'cMsg', required: true, maxlength: '2000', rows: '7' });
    var trap = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', class: 'ctrap' });
    var count = h('span', { class: 'note', text: '0 / 2,000' });
    var out = h('p', { class: 'cout', role: 'status' });
    var send = h('button', { type: 'submit', class: 'btn primary', text: 'Send message' });
    msg.addEventListener('input', function () { count.textContent = msg.value.length.toLocaleString('en-IN') + ' / 2,000'; });
    var q = new URLSearchParams(location.search); if (q.get('topic') && CONTACT_TOPICS.some(function (t) { return t[0] === q.get('topic'); })) topic.value = q.get('topic');
    if (q.get('page') && /^https:\/\//.test(q.get('page'))) page.value = q.get('page').slice(0, 300);
    var field = function (id, label, input, hint) { return h('div', { class: 'cfield' }, [h('label', { for: id, text: label }), input, hint ? h('span', { class: 'note', text: hint }) : null]); };
    var form = h('form', { class: 'cform', novalidate: true }, [
      field('cTopic', 'What is it about?', topic),
      field('cName', 'Your name (optional)', name),
      field('cEmail', 'Your email', email, 'Only used to reply to you.'),
      field('cPage', 'Which page is it about? (optional)', page),
      h('div', { class: 'cfield' }, [h('label', { for: 'cMsg', text: 'Message' }), msg, count]),
      trap, h('div', { class: 'cact' }, [send]), out]);
    form.addEventListener('submit', function (e) {
      e.preventDefault(); out.className = 'cout';
      var problem = !topic.value ? [topic, 'Choose what your message is about.'] : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()) ? [email, 'Enter an email address we can reply to.']
        : !msg.value.trim() ? [msg, 'Write your message.'] : (page.value.trim() && !/^https:\/\//.test(page.value.trim())) ? [page, 'Paste the page address starting with https://, or leave it empty.'] : null;
      if (problem) { out.className = 'cout err'; out.textContent = problem[1]; problem[0].focus(); return; }
      if (trap.value) { form.replaceWith(h('p', { class: 'cdone', text: 'Thanks, your message is on its way.' })); return; }
      send.disabled = true; send.textContent = 'Sending…';
      var body = { topic: topic.value, name: name.value.trim().slice(0, 80), email: email.value.trim().slice(0, 120), message: msg.value.trim().slice(0, 2000), page: page.value.trim().slice(0, 300), at: new Date().toISOString() };
      if (S.uid) body.uid = S.uid;
      var id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      if (window.__reelStartFirebase) window.__reelStartFirebase();
      (S.db ? Promise.resolve(S.db) : window.claude.use('db')).then(function (db) {
        if (!db) throw new Error('offline');
        return db.doc('contact/' + id).set(body);
      }).then(function () {
        var done = h('div', { class: 'cdone', role: 'status' }, [h('b', { text: 'Thanks, your message is on its way.' }), ' We’ll reply to ' + body.email + '.']);
        form.replaceWith(done); done.setAttribute('tabindex', '-1'); done.focus();
      }).catch(function () {
        send.disabled = false; send.textContent = 'Send message';
        out.className = 'cout err'; out.textContent = 'Your message couldn’t be sent. Check your connection and try again.';
      });
    });
    slot.appendChild(form);
    if (me) { /* signed-in visitors: nothing extra is shown; the account ID is attached to the message */ }
  }
  function nfReel() {
    return '<svg class="nf4-art" viewBox="0 0 560 170" aria-hidden="true" focusable="false"><rect x="0" y="22" width="560" height="126" rx="10" fill="#16141D" stroke="#2A2733"/><text x="112" y="124" text-anchor="middle" font-family="Anton,Impact,sans-serif" font-size="92" fill="#F4F1EA">4</text><g transform="translate(280 85)"><circle r="46" fill="#FFC840"/><circle r="9" fill="#0B0A0F"/><circle cx="0" cy="-26" r="9" fill="#0B0A0F"/><circle cx="22" cy="13" r="9" fill="#0B0A0F"/><circle cx="-22" cy="13" r="9" fill="#0B0A0F"/></g><text x="448" y="124" text-anchor="middle" font-family="Anton,Impact,sans-serif" font-size="92" fill="#F4F1EA">4</text></svg>';
  }
  function drawNotFound() {
    var v = $('view-home');
    if (v.querySelector('[data-prerendered]') && !S.loaded) return;
    v.innerHTML = '';
    var art = h('div'); art.innerHTML = nfReel();
    var form = h('form', { class: 'nf4-search', action: '/browse', method: 'get', role: 'search' }, [
      h('input', { type: 'search', name: 'q', placeholder: 'Search a movie, series or person', 'aria-label': 'Search MoodnFlix', autocomplete: 'off' }),
      h('button', { type: 'submit', text: 'Search' })
    ]);
    var wrap = h('div', { class: 'wrapx nf4' }, [
      h('div', { class: 'nf4-top' }, [
        art.firstChild,
        h('h1', { text: 'This reel is missing' }),
        h('p', { text: 'We couldn’t find that page. The link may be old, or the title may have moved. Try a search, or pick up from one of these.' }),
        form,
        h('div', { class: 'nf4-btns' }, [
          h('a', { class: 'nf4-b pri', href: '/', text: 'Go to the home page' }),
          h('a', { class: 'nf4-b', href: '/browse', text: 'Browse all titles' }),
          h('a', { class: 'nf4-b', href: '/lists', text: 'See our lists' })
        ])
      ])
    ]);
    if (S.loaded) {
      var pool = S.movies.filter(function (m) { return !isTv(m) && released(m) && safeUrl(m.data.posterUrl); }), pop = popularityOf(pool);
      pool.sort(function (x, y) { return pop[y.id] - pop[x.id]; });
      var top = pool.slice(0, 6);
      if (top.length) wrap.appendChild(h('section', { class: 'nf4-pop', 'aria-label': 'Popular right now' }, [
        h('div', { class: 'sect-h' }, [h('h2', { text: 'Popular right now' }), h('span', { class: 'sub' }, [h('a', { href: '/browse', text: 'Browse all →' })])]),
        h('div', { class: 'nf4-grid' }, top.map(function (m) { return posterCard(m); }))
      ]));
    }
    v.appendChild(wrap);
  }
  // ---------- OTT release dates: /ott-release-dates ----------
  // One entry per title with a known streaming start: a theatre film's OTT date (ottReleaseDate), a straight-to-OTT
  // film's release date, or a series premiere on a streaming service. "Expected" dates (Admin > Coming to OTT) give a
  // month and early / mid / late instead of a day. Same rules as scripts/build.mjs (ottEntry).
  var OTTD_TITLE = 'OTT Release Dates This Week: New Movies & Series | MoodnFlix';
  var OTT_SVC_RE = /netflix|prime video|amazon|hotstar|jiocinema|zee5|sony ?liv|\baha\b|sun ?nxt|mx player|hoichoi|\baltt\b|apple tv|manorama|lionsgate|chaupal|etv win|tentkotta|addatimes|klikk|tvf ?play|eros now|shemaroo|planet marathi|ultra jhakaas|koode|simply south|youtube/i;
  var OTT_COL = { netflix: '#E50914', 'prime-video': '#00A8E1', jiohotstar: '#1F80E0', zee5: '#8230C6', sonyliv: '#E8B10B', aha: '#FF6A00', 'sun-nxt': '#F2A900', 'mx-player': '#2A9DF4', hoichoi: '#E2231A', altt: '#C2185B', 'eros-now': '#D23B3B', youtube: '#FF0033', tvfplay: '#E53935', 'manorama-max': '#D32F2F', 'etv-win': '#1565C0', shemaroome: '#E91E63', 'apple-tv': '#555555' };
  var EXP_DAY = { early: '05', mid: '15', late: '25' };
  function isoDay(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ''); }
  function addDays(iso, n) { var t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5); }
  function ottEntry(m) {
    var d = m.data, np = d.nowPlaying || '', p = String((!isTv(m) && (np === 'theatres' || d.section === 'In theatres' || d.section === 'Coming soon') && d.ottPlatform) || d.platform || d.ottPlatform || '').trim();
    var e = { m: m, plat: ottOf({ platform: p }), platName: ottName(ottOf({ platform: p })) || p, expected: '' };
    var ex = d.ottDateStatus === 'expected' && /^(\d{4}-\d{2})-(early|mid|late)$/.exec(d.ottExpected || '');
    if (isTv(m)) { if (!OTT_SVC_RE.test(p) || !isoDay(d.releaseDate)) return null; e.date = d.releaseDate; e.kind = 'series'; return e; }
    if (isoDay(d.ottReleaseDate) && d.ottDateStatus !== 'expected') { e.date = d.ottReleaseDate; e.kind = 'theatre'; return e; }
    if (ex) { e.date = ex[1] + '-' + EXP_DAY[ex[2]]; e.expected = ex[2]; e.kind = 'theatre'; return e; }
    if ((np === 'direct' || (d.section === 'On OTT' && !np)) && OTT_SVC_RE.test(p) && isoDay(d.releaseDate)) { e.date = d.releaseDate; e.kind = 'direct'; return e; }
    return null;
  }
  function expLabel(e) { var p = e.date.split('-'); return e.expected + '-' + MONTHS_FULL[+p[1] - 1]; }
  var MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var WDAY = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  function weekStart(iso) { var t = new Date(iso + 'T12:00:00Z'), w = (t.getUTCDay() + 6) % 7; return addDays(iso, -w); }
  // Every entry from 30 days back to 120 days ahead, and the theatre films with no OTT date yet.
  function ottDatesData() {
    var td = today(), from = addDays(td, -30), to = addDays(td, 120), out = [], tba = [], thNow = [];
    var w4 = addDays(td, -28), oldest = addDays(td, -180);
    S.movies.forEach(function (m) {
      var e = ottEntry(m);
      if (e) { if (e.date >= from && e.date <= to) out.push(e); return; }
      var d = m.data;
      if (isTv(m) || !isoDay(d.releaseDate) || d.releaseDate > td || d.releaseDate < oldest) return;
      // Waiting for an OTT date: marked out of theatres, or 4+ weeks past release (most films reach OTT 4–8 weeks out).
      var np = nowPlayingOf(d);
      if (np === 'out' || (np === 'theatres' && d.releaseDate <= w4)) tba.push(m);
      if (np === 'theatres' && d.releaseDate >= addDays(td, -70)) thNow.push(m); // still in theatres (Most awaited)
    });
    out.sort(function (a, b) { return a.date.localeCompare(b.date) || (a.m.data.title || '').localeCompare(b.m.data.title || ''); });
    tba.sort(function (a, b) { return b.data.releaseDate.localeCompare(a.data.releaseDate) || (a.data.title || '').localeCompare(b.data.title || ''); });
    return { all: out, tba: tba, thNow: thNow };
  }
  // Home "Streaming this year": On OTT films by streaming date, newest first; ones with no known streaming date last.
  // Films that started in the last 30 days are left out (they are in Released recently on OTT), unless pinned in Admin.
  function streamingYearList() {
    var td = today(), from = addDays(td, -30), pins = rowPins('On OTT'), ago = new Date(); ago.setFullYear(ago.getFullYear() - 1);
    var yAgo = ago.toISOString().slice(0, 10), when = function (m) { return isTv(m) ? m.data.releaseDate : streamDate(m.data); };
    var recent = function (m) { var s = when(m); return pins.indexOf(m.id) === -1 && !!s && s >= from && s <= td; };
    // Series: premiered on a streaming service (not a TV channel) in the last 12 months.
    var series = S.movies.filter(function (m) { var e = isTv(m) && ottEntry(m); return e && e.date >= yAgo && e.date <= td; });
    var list = homeSection('On OTT').concat(series).filter(function (m) { return !recent(m); });
    list.sort(function (a, b) { return (when(b) || '0').localeCompare(when(a) || '0') || (a.data.title || '').localeCompare(b.data.title || ''); });
    return pinFirst(list, pins);
  }
  // See all from Streaming this year: Browse with every "Streaming on" service ticked (the ones any title is on).
  function allStreamingHref() {
    var on = {}; S.movies.forEach(function (m) { ottsOf(m.data).forEach(function (k) { on[k] = (on[k] || 0) + 1; }); });
    var keys = Object.keys(on).sort(function (a, b) { return on[b] - on[a] || a.localeCompare(b); });
    return keys.length ? browseHref({ ott: keys.join(',') }, 1) : '/browse';
  }
  // The older part of the catalogue can arrive after the row is drawn, so the link is refreshed just before it is used.
  function allStreamingLink() {
    var el = seeAll(allStreamingHref()), a = el.querySelector('a'), upd = function () { a.setAttribute('href', allStreamingHref()); };
    a.addEventListener('pointerdown', upd); a.addEventListener('focus', upd); a.addEventListener('mouseenter', upd);
    return el;
  }
  // Card line in Streaming this year: service, Series for shows, and the day it started streaming.
  function streamingYearMeta(m) {
    var d = m.data, s = isTv(m) ? d.releaseDate : streamDate(d), e = isTv(m) && ottEntry(m);
    return [(e && e.platName) || d.platform || 'OTT', isTv(m) ? 'Series' : '', s ? fmtDate(s) : ''].filter(Boolean).join(' · ');
  }
  // Home: what started streaming in the last 30 days, newest first (See all opens the OTT release dates page).
  function recentOttSection() {
    var td = today(), from = addDays(td, -30), list = [];
    S.movies.forEach(function (m) { var e = ottEntry(m); if (e && !e.expected && e.date <= td && e.date >= from) list.push(e); });
    if (list.length < 4) return null;
    list.sort(function (a, b) { return b.date.localeCompare(a.date) || (a.m.data.title || '').localeCompare(b.m.data.title || ''); });
    var when = {}; list.forEach(function (e) { when[e.m.id] = e; });
    return rowSection('Released recently on OTT', list.map(function (e) { return e.m; }), { max: HOME_MAX, ottNew: true, ottMeta: function (m) { var e = when[m.id]; return [e.platName || 'OTT', isTv(m) ? 'Series' : '', e.date === td ? 'Today' : fmtDate(e.date)].filter(Boolean).join(' · '); }, stream: true, seen3: true }, seeAll('/ott-release-dates'));
  }
  function drawOttDates() {
    var v = $('view-ottdates');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    var F = S.ottd || (S.ottd = { plat: '', lang: '', kind: 'all', allTh: false });
    var td = today(), ws = weekStart(td), we = addDays(ws, 6), ns = addDays(ws, 7), ne = addDays(ws, 13);
    var page = h('div', { class: 'wrapx odpage' }), main = h('div', { class: 'odmain' }), rail = h('aside', { class: 'odrail', 'aria-label': 'More on OTT releases' });
    page.appendChild(main); v.appendChild(page);
    main.appendChild(h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › OTT release dates']));
    main.appendChild(h('h1', { class: 'odh1', text: 'OTT release dates: new movies and series this week' }));
    if (!S.loaded) { main.appendChild(h('p', { class: 'note', text: S.loadMsg || 'Loading…' })); return; }
    var D = ottDatesData(), all = D.all;
    var isFilm = function (m) { return !isTv(m); };
    var keep = function (m, plat) {
      if (F.kind === 'films' && !isFilm(m)) return false;
      if (F.kind === 'series' && isFilm(m)) return false;
      if (F.lang && langsOf(m.data).indexOf(F.lang) === -1) return false;
      if (plat !== undefined && F.plat && plat !== F.plat) return false;
      return true;
    };
    var list = all.filter(function (e) { return keep(e.m, e.plat); });
    var tba = D.tba.filter(function (m) { return keep(m) && !F.plat; });
    var upcoming = all.filter(function (e) { return e.date > td; });
    var svcNames = []; upcoming.concat(all).forEach(function (e) { var n = ottName(e.plat); if (n && svcNames.indexOf(n) === -1) svcNames.push(n); });
    var nUp = upcoming.length, nNew = all.filter(function (e) { return e.date >= ws; }).length;
    var intro = (nUp ? nUp + ' movies and series coming to ' : 'Movies and series new on ') + (svcNames.length ? listWords(svcNames.slice(0, 5)) + (svcNames.length > 5 ? ' and more' : '') : 'Netflix, Prime Video, JioHotstar and more') +
      ', with the day each one starts streaming, how long after the theatre release it comes, and the verdict once it’s out.';
    main.appendChild(h('p', { class: 'odintro', text: intro }));
    var hasExp = all.some(function (e) { return e.expected; });
    main.appendChild(h('div', { class: 'odupd' }, [h('span', { text: 'Updated ' + fmtDate(td, true) }), h('span', { text: '·' }), h('span', { text: 'Dates from official platform announcements' }),
      hasExp ? h('span', { class: 'ok', text: '● Confirmed' }) : null, hasExp ? h('span', { class: 'exp', text: '◌ Expected' }) : null]));

    // Groups: This week (with day headers), Next week, Later (months), Streaming now (the 30 days before this week),
    // then theatre films with no OTT date yet.
    var thisWeek = list.filter(function (e) { return e.date >= ws && e.date <= we && !e.expected; });
    var nextWeek = list.filter(function (e) { return e.date >= ns && e.date <= ne && !e.expected; });
    var later = list.filter(function (e) { return e.date > ne || (e.expected && e.date > we); });
    if (nextWeek.length && nextWeek.length < 3) { later = nextWeek.concat(later); nextWeek = []; }
    var recent = list.filter(function (e) { return e.date < ws && !e.expected; }).reverse();
    var monthsIn = function (l) { var ms = []; l.forEach(function (e) { var k = MONTHS_FULL[+e.date.slice(5, 7) - 1]; if (ms.indexOf(k) === -1) ms.push(k); }); return ms; };
    var lm = monthsIn(later), laterH = lm.length === 1 ? 'Later in ' + lm[0] : 'Coming later';
    var span = function (a, b) { var pa = a.split('-'), pb = b.split('-'); return WDAY[new Date(a + 'T12:00:00Z').getUTCDay()].charAt(0) + WDAY[new Date(a + 'T12:00:00Z').getUTCDay()].slice(1).toLowerCase() + ' ' + (+pa[2]) + (pa[1] === pb[1] ? '' : ' ' + MONTHS[+pa[1] - 1]) + ' – Sun ' + (+pb[2]) + ' ' + MONTHS[+pb[1] - 1]; };
    var n = function (k, one, many) { return k + ' ' + (k === 1 ? one : many); };
    var groups = [
      { id: 'od-week', h: 'This week', chip: 'This week', sub: span(ws, we) + ' · ' + n(thisWeek.length, 'title', 'titles'), items: thisWeek, days: true },
      { id: 'od-next', h: 'Next week', chip: 'Next week', sub: span(ns, ne) + ' · ' + n(nextWeek.length, 'title', 'titles'), items: nextWeek, days: true },
      { id: 'od-later', h: laterH, chip: lm.length === 1 ? lm[0] : 'Later', sub: n(later.length, 'title', 'titles') + ' so far', items: later, days: true },
      { id: 'od-now', h: 'Streaming now', chip: 'Streaming now', sub: 'Started in the last 30 days', items: recent, days: false },
      { id: 'od-tba', h: 'Out of theatres: OTT date not announced', chip: 'Not announced', sub: 'Released 4+ weeks ago · tap the bell to hear the day it streams', items: tba, tba: true }
    ].filter(function (g) { return g.items.length; });

    // Jump bar (sticky on phones): scrolls to a group.
    var jump = h('div', { class: 'odjump', role: 'navigation', 'aria-label': 'Jump to' }, groups.map(function (g) {
      return h('button', { type: 'button', class: 'chip', text: g.chip + ' · ' + g.items.length, on: { click: function () { var el = $(g.id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } });
    }));
    if (groups.length > 1) main.appendChild(jump);

    // Filters: platform, language, films or series. Chips only for what the page holds.
    var plats = {}, langs = {};
    all.forEach(function (e) { if (e.plat) plats[e.plat] = (plats[e.plat] || 0) + 1; langsOf(e.m.data).forEach(function (l) { langs[l] = (langs[l] || 0) + 1; }); });
    D.tba.forEach(function (m) { langsOf(m.data).forEach(function (l) { langs[l] = (langs[l] || 0) + 1; }); });
    var platKeys = OTTS.map(function (o) { return o[0]; }).filter(function (k) { return plats[k]; });
    if (F.plat && platKeys.indexOf(F.plat) === -1 && ottName(F.plat)) platKeys.push(F.plat);
    var langKeys = Object.keys(langs).filter(function (l) { return /^[A-Za-z]+$/.test(l); }).sort(function (a, b) { return langs[b] - langs[a] || a.localeCompare(b); }).slice(0, 8);
    if (F.lang && langKeys.indexOf(F.lang) === -1) langKeys.push(F.lang);
    var setF = function (k, val) { F[k] = val; var q = []; if (F.plat) q.push('ott=' + F.plat); if (F.lang) q.push('lang=' + encodeURIComponent(F.lang)); var u = '/ott-release-dates' + (q.length ? '?' + q.join('&') : ''); if (u !== location.pathname + location.search) history.replaceState(null, '', u); var y = window.scrollY; drawOttDates(); window.scrollTo(0, y); };
    var chip = function (label, on, click, dot) { return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), on: { click: click } }, [dot ? h('i', { class: 'oddot', style: 'background:' + dot }) : null, label]); };
    var frow = function (label, kids, cls) { return h('div', { class: 'odfrow' + (cls ? ' ' + cls : '') }, [h('span', { class: 'odfl', text: label })].concat(kids)); };
    var filters = h('div', { class: 'odfilters' }, [
      platKeys.length > 1 ? frow('Platform', [chip('All', !F.plat, function () { setF('plat', ''); })].concat(platKeys.map(function (k) { return chip(ottName(k), F.plat === k, function () { setF('plat', F.plat === k ? '' : k); }, OTT_COL[k] || '#8E8899'); }))) : null,
      langKeys.length > 1 ? frow('Language', [chip('All', !F.lang, function () { setF('lang', ''); })].concat(langKeys.map(function (l) { return chip(l, F.lang === l, function () { setF('lang', F.lang === l ? '' : l); }); })), 'odlang') : null,
      frow('Show', [['all', 'All'], ['films', 'Films'], ['series', 'Series']].map(function (o) { return chip(o[1], F.kind === o[0], function () { setF('kind', o[0]); }); }), 'odkind')
    ]);
    var fbtn = h('button', { type: 'button', class: 'chip odfbtn', 'aria-expanded': 'false', text: 'Filters' + (F.lang || F.kind !== 'all' ? ' · on' : ''), on: { click: function () { var o = filters.classList.toggle('open'); fbtn.setAttribute('aria-expanded', String(o)); } } });
    main.appendChild(h('div', { class: 'odfwrap' }, [fbtn, filters]));

    var rowOf = function (x, g) {
      var e = x.m ? x : { m: x, tba: true }, m = e.m, d = m.data, t = d.title, sc = score(m.id), pct = shownPct(sc);
      var genre = String(d.genre || '').split(/,/).slice(0, 2).map(function (s) { return s.trim(); }).filter(Boolean).join(', ');
      var meta = [langOf(d), genre, isTv(m) ? 'Series' : 'Film'].filter(Boolean).join(' · ') + (g && g.id === 'od-now' ? ' · since ' + fmtDate(e.date) : '');
      var line = e.tba ? 'Released ' + fmtDate(d.releaseDate) + ' · ' + n(daysBetween(d.releaseDate, td), 'day', 'days') + ' ago'
        : e.kind === 'theatre' ? (isoDay(d.releaseDate) ? 'In theatres ' + fmtDate(d.releaseDate) + (e.expected ? ' · expected ' + expLabel(e) : ' · on OTT ' + n(daysBetween(d.releaseDate, e.date), 'day', 'days') + ' later') : 'After its theatre run')
        : e.kind === 'direct' ? 'Straight to OTT' : 'Series premiere';
      var status = e.tba ? ['', 'Not announced'] : e.expected ? ['exp', '◌ Expected ' + expLabel(e)] : e.date <= td ? ['ok', '● Streaming now'] : ['ok', '● Confirmed'];
      var tp = e.tba && String(d.ottPlatform || '').trim(), tpk = tp ? ottOf({ platform: tp }) : '';
      var plat = e.tba ? (tp ? h('span', { class: 'odplat', style: 'border-left-color:' + (OTT_COL[tpk] || '#8E8899') }, [platLogo(tp), ottName(tpk) || tp]) : h('span', { class: 'odplat none', text: 'Platform not announced' })) : h('span', { class: 'odplat', style: 'border-left-color:' + (OTT_COL[e.plat] || '#8E8899') }, [platLogo(e.platName), e.platName || 'OTT']);
      var tr = vidItems(m).filter(function (x) { return x.cat === 'trailers' && (x.yt || x.clip); })[0] || null;
      var odTip = function (x) { return h('span', { class: 'qtip', 'aria-hidden': 'true', text: x }); };
      var trB = h('button', { type: 'button', class: 'qb odtr' + (tr ? '' : ' off'), 'aria-label': tr ? 'Play the trailer of ' + t : 'No trailer for ' + t + ' yet',
        on: { click: function () { if (tr) openTrailerOverlay(m, tr, trB, titleQueue(m, tr)); else toast('No trailer for ' + t + ' yet'); } } }, [icon('play', 18), odTip(tr ? 'Trailer' : 'No trailer yet')]);
      var rem = hasReminder(m.id), future = e.tba || e.date > td;
      // Streaming now and we have its link: the service's logo before the trailer, opening the title there (as on cards).
      var otB = !future ? ottQb(m, odTip) : null; if (otB) otB.className += ' odot';
      var bell = future ? h('button', { type: 'button', class: 'qb odbell' + (rem ? ' on' : ''), 'aria-pressed': String(rem), title: rem ? 'Reminder set' : 'Remind me when it streams',
        'aria-label': rem ? 'Reminder set for ' + t + '. Tap to turn it off' : 'Remind me when ' + t + ' streams', on: { click: function () { toggleRemind(m.id); } } }, [icon('bell', 18)]) : null;
      var pa = artLazy(m, 'poster', 120);
      return h('div', { class: 'odrow', 'data-id': m.id }, [
        h('a', { class: 'odpost art', href: movieUrl(m), style: pa.style, 'data-bg': pa.bg, 'aria-hidden': 'true', tabindex: '-1' }, pa.bg ? null : [h('span', { text: t })]),
        h('div', { class: 'odinfo' }, [
          h('a', { class: 'odt', href: movieUrl(m), text: t }),
          h('div', { class: 'odmeta', text: meta }),
          h('div', { class: 'odline', text: line }),
          h('div', { class: 'odpm' }, [plat.cloneNode(true), h('span', { class: 'odst ' + status[0], text: status[1] })])
        ]),
        h('div', { class: 'odpc' }, [plat, h('span', { class: 'odst ' + status[0], text: status[1] })]),
        h('div', { class: 'odact' }, [pct !== null ? h('span', { class: 'odsc', title: 'MoodnFlix', text: pct + '%' }) : null, otB, trB, bell])
      ]);
    };
    var dayHead = function (iso) {
      var dt = new Date(iso + 'T12:00:00Z'), p = iso.split('-');
      return h('div', { class: 'odday' + (iso === td ? ' today' : ''), text: WDAY[dt.getUTCDay()] + ' ' + (+p[2]) + ' ' + MONTHS[+p[1] - 1].toUpperCase() + (iso === td ? ' · TODAY' : iso === addDays(td, 1) ? ' · TOMORROW' : '') });
    };
    if (!groups.length) main.appendChild(h('div', { class: 'empty', text: 'Nothing matches these filters yet. Try another platform or language.' }));
    groups.forEach(function (g) {
      var sec = h('section', { class: 'odgrp', id: g.id, 'aria-labelledby': g.id + '-h' }, [h('div', { class: 'odgh' }, [h('h2', { id: g.id + '-h', text: g.h }), h('span', { text: g.sub })])]);
      var items = g.items, last = '';
      if (g.tba && !F.allTh && items.length > 12) items = items.slice(0, 12);
      items.forEach(function (x) {
        if (g.days) { var key = x.expected ? 'x' + x.date : x.date; if (key !== last) { sec.appendChild(x.expected ? h('div', { class: 'odday', text: 'EXPECTED ' + expLabel(x).toUpperCase() }) : dayHead(x.date)); last = key; } }
        sec.appendChild(rowOf(x, g));
      });
      if (items.length < g.items.length) sec.appendChild(h('button', { type: 'button', class: 'btn small odmore', text: 'Show all ' + g.items.length, on: { click: function () { F.allTh = true; var y = window.scrollY; drawOttDates(); window.scrollTo(0, y); } } }));
      main.appendChild(sec);
    });
    main.appendChild(h('p', { class: 'note odfoot', text: 'Tap a title for its trailer, cast and where to watch. Tap the bell to get a reminder the day it streams.' }));

    // Common questions (same text as the pre-rendered page and its FAQ markup).
    var wkTitles = all.filter(function (e) { return e.date >= ws && e.date <= we && !e.expected; });
    var faq1 = wkTitles.length ? 'This week (' + (+ws.slice(8)) + (ws.slice(5, 7) === we.slice(5, 7) ? '' : ' ' + MONTHS[+ws.slice(5, 7) - 1]) + '–' + (+we.slice(8)) + ' ' + MONTHS[+we.slice(5, 7) - 1] + '): ' + listWords(wkTitles.slice(0, 6).map(function (e) { return e.m.data.title + (e.platName ? ' on ' + e.platName : ''); })) + (wkTitles.length > 6 ? ', and ' + (wkTitles.length - 6) + ' more' : '') + '. The list above updates every day.'
      : 'Nothing has a confirmed OTT date this week yet. The list above updates every day as platforms announce dates.';
    main.appendChild(h('section', { class: 'odfaq', 'aria-label': 'Common questions' }, [h('h2', { text: 'OTT release dates: common questions' }),
      h('div', { class: 'faq' }, [h('h3', { text: 'Which movies release on OTT this week?' }), h('p', { text: faq1 })]),
      h('div', { class: 'faq' }, [h('h3', { text: 'How long after the theatre release does a film come to OTT?' }), h('p', { text: 'It varies by film and platform deal. Each entry above shows the gap for that film, counted from its theatre release.' })]),
      h('div', { class: 'faq' }, [h('h3', { text: 'Where do these dates come from?' }), h('p', { text: 'From the platforms’ own announcements and official channels.' + (hasExp ? ' Dates marked “Expected” are not confirmed yet and change when the platform announces them.' : '') })])
    ]));

    // Right rail: most awaited (popularity: verdicts, then the cast's body of work), dates by platform, reminders.
    var waitL = D.thNow.concat(D.tba, upcoming.filter(function (e) { return !isTv(e.m); }).map(function (e) { return e.m; })), pop = popularityOf(waitL);
    waitL = waitL.filter(function (m, i) { return waitL.indexOf(m) === i; }).sort(function (a, b) { return pop[b.id] - pop[a.id]; }).slice(0, 5);
    var eOf = {}; all.forEach(function (e) { eOf[e.m.id] = e; });
    if (waitL.length >= 3) rail.appendChild(h('div', { class: 'odbox' }, [h('h3', { text: 'Most awaited on OTT' })].concat(waitL.map(function (m, i) {
      var e = eOf[m.id];
      return h('a', { class: 'odaw', href: movieUrl(m) }, [h('b', { text: String(i + 1) }), h('span', { text: m.data.title }), h('small', { text: e ? (e.platName || 'OTT') + ' · ' + (e.expected ? expLabel(e) : fmtDate(e.date)) : 'Date not announced' })]);
    }))));
    if (platKeys.length) rail.appendChild(h('div', { class: 'odbox' }, [h('h3', { text: 'Release dates by platform' })].concat(platKeys.map(function (k) {
      return h('a', { class: 'odpl', href: '/ott-release-dates?ott=' + k, 'aria-current': F.plat === k ? 'page' : null, on: { click: function (ev) { ev.preventDefault(); setF('plat', k); window.scrollTo(0, 0); } } }, [h('span', {}, [h('i', { class: 'oddot', style: 'background:' + (OTT_COL[k] || '#8E8899') }), ottName(k) + ' release dates']), h('small', { text: plats[k] + ' →' })]);
    }))));
    var nRem = (S.mine.reminders || []).length;
    rail.appendChild(h('div', { class: 'odbox' }, [h('h3', { text: 'Never miss a release' }), h('p', { text: 'Tap the bell on any title and it goes on your list with a reminder for the day it starts streaming.' }),
      S.uid ? h('a', { class: 'chip', href: '/my-list', 'aria-pressed': 'true', text: nRem ? n(nRem, 'reminder', 'reminders') + ' set · My List' : 'Your reminders · My List' })
        : h('button', { type: 'button', class: 'chip', 'aria-pressed': 'true', text: 'Sign in to set reminders', on: { click: function () { if (window.reelSignIn) window.reelSignIn('Sign in to set reminders'); else toast('Sign in to do that.'); } } })]));
    page.appendChild(rail);
    v.appendChild(footer());
  }
  function listWords(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function drawVids() {
    var v = $('view-vids'), P = VID_PAGES[S.param];
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    // Data keeps arriving after the first scroll or tap (sign-in, My List, reviews), and each arrival redraws the page. Rebuilding
    // the list threw the reader back to the top, so: the same list as already shown is only re-painted (+ / ✓, Fire), and a real
    // change is rebuilt with the scroll position kept.
    var all = S.loaded ? P.picks(true) : [], langs = {};
    var vkey = S.loaded ? [S.param, seeN() ? 1 : 0, all.length, all.length ? (all[0].x.yt || all[0].x.title || '') : '', all.length ? (all[all.length - 1].x.yt || all[all.length - 1].x.title || '') : ''].join('|') : '';
    if (S.sameDraw && vkey && v._vk === vkey && v.querySelector('.vgrid')) { patchVidRows(); return; }
    var y0 = S.sameDraw && v.querySelector('.vgrid') ? window.pageYOffset : -1;
    if (y0 >= 0) v.style.minHeight = v.offsetHeight + 'px';
    v.innerHTML = ''; v._vk = '';
    var keepY = function () { if (y0 >= 0) { window.scrollTo(0, y0); v.style.minHeight = ''; } };
    var w = h('section', { class: 'wrapx', style: 'padding-top:28px', 'aria-label': P.h }); v.appendChild(w);
    w.appendChild(h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb', style: 'margin-bottom:10px' }, [h('a', { href: '/', text: 'Home' }), ' › ', P.h]));
    var head = h('div', {}, [h('h1', { class: 'display', style: 'margin:0 0 6px', text: P.h })]);
    var bar = h('div', { style: 'display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 24px;margin-bottom:18px' }, [head]);
    w.appendChild(bar);
    if (!S.loaded) { head.appendChild(h('p', { class: 'note', style: 'margin:0', text: 'Loading…' })); v.style.minHeight = ''; return; }
    all.forEach(function (p) { var l = vidLang(p.m.data, p.x); if (l) langs[l] = 1; });
    // Search: by song or video name, the film, singers and the film's cast and director; every word has to match.
    var fold = function (t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); };
    var hay = function (p) { var d = p.m.data; return fold([p.x.title, p.x.kind, p.x.artists, d.title, d.director, (d.cast || []).slice(0, 8).map(function (c) { return c.name; }).join(' ')].join(' ')); };
    var filtered = function () {
      var words = fold(S.vids.q).split(/\s+/).filter(Boolean);
      var out = all.filter(function (p) { return (!S.vids.lang || vidLang(p.m.data, p.x) === S.vids.lang) && (!S.vids.kind || S.param !== 'trailers' || heroVidLabel(p.x) === S.vids.kind) && (!words.length || (function (t) { return words.every(function (wd) { return t.indexOf(wd) !== -1; }); })(hay(p))); });
      // Most viewed: YouTube views, highest first; songs without a count keep their place after the counted ones.
      if (S.vids.sort === 'views' && S.views) {
        var vw = function (p) { var n = S.views[p.x.yt]; return typeof n === 'number' ? n : -1; };
        out = out.map(function (p, i) { return [p, vw(p), i]; }).sort(function (a, b) { return b[1] - a[1] || a[2] - b[2]; }).map(function (x) { return x[0]; });
      }
      return out;
    };
    var allYt = S.param === 'songs' ? all.map(function (p) { return p.x.yt; }) : [];
    var allViews = false;
    // Most viewed needs every song's count: the same fixed 50-id batches as the page uses, 6 at a time, cached by the CDN.
    var wantAllViews = function () {
      var ids = allYt.filter(function (id, i) { return id && allYt.indexOf(id) === i; }), batches = [], left;
      for (var i = 0; i < ids.length; i += 50) batches.push(ids.slice(i, i + 50).join(','));
      S.views = S.views || {}; S.viewsAsked = S.viewsAsked || {};
      var todo = batches.filter(function (k) { return S.viewsAsked[k] !== 2; }); left = todo.length;
      if (!left) { allViews = true; list = filtered(); drawRes(); return; }
      var q = todo.slice(), finish = function () { left--; if (left > 0) { countEl.textContent = countText().replace('loading view counts…', 'loading view counts… ' + Math.round(100 * (todo.length - left) / todo.length) + '%'); return; } allViews = true; if (S.vids.sort === 'views' && res.isConnected) { list = filtered(); drawRes(); } };
      var pump = function () {
        var k = q.shift(); if (!k) return;
        S.viewsAsked[k] = 1;
        fetch('/api/views?ids=' + k).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
          if (j && j.counts) { Object.keys(j.counts).forEach(function (id) { S.views[id] = j.counts[id]; }); S.viewsAsked[k] = 2; }
        }).catch(function () {}).then(function () { finish(); pump(); });
      };
      for (var c = 0; c < 6; c++) pump();
    };
    var list = filtered(), countEl = h('p', { class: 'note', style: 'margin:0' }), res = h('div', {});
    var countText = function () { return (seeN() ? list.length + ' ' + P.what : P.what.charAt(0).toUpperCase() + P.what.slice(1)) + (S.vids.q.trim() ? ' matching “' + S.vids.q.trim() + '”' : '') + (S.vids.sort === 'views' ? (allViews ? ', most viewed first' : ' · loading view counts…') : S.vids.q.trim() ? '' : ', newest first'); };
    var drawRes = function () {
      res.innerHTML = ''; countEl.textContent = countText();
      var shown = Math.ceil(S.vids.n / 48) * gridPer(res, 'vgrid', 48); // whole rows: 48 a time, rounded to the grid's columns
      res.appendChild(h('div', { class: 'vgrid vall' }, list.slice(0, shown).map(function (p, i) { return P.card(p, i, list); }))); // the player's previous/next runs through the whole list
      if (list.length > shown) res.appendChild(h('div', { style: 'text-align:center;margin:24px 0' }, [h('button', { type: 'button', class: 'btn', text: 'Show more', on: { click: function () { var y = window.pageYOffset; res.style.minHeight = res.offsetHeight + 'px'; S.vids.n += 48; drawRes(); res.style.minHeight = ''; window.scrollTo(0, y); } } })]));
      fillViews(res);
      if (S.param === 'songs') loadViews(allYt, list.slice(0, shown).map(function (p) { return p.x.yt; }), function () { if (res.isConnected) fillViews(res); });
      if (!list.length) res.appendChild(h('p', { class: 'note', text: S.vids.q.trim() ? 'No ' + P.what + ' match “' + S.vids.q.trim() + '”. Try a film, a singer or fewer words.' : 'Nothing here yet.' }));
    };
    head.appendChild(countEl);
    var what = S.param === 'songs' ? 'Search songs, films or singers' : S.param === 'trailers' ? 'Search trailers or films' : S.param === 'interviews' ? 'Search interviews, films or cast' : 'Search videos or shows';
    var qIn = h('input', { class: 'in', id: 'vQ', type: 'search', placeholder: what, autocomplete: 'off' }); qIn.value = S.vids.q;
    var tmr = null;
    qIn.addEventListener('input', function () { clearTimeout(tmr); tmr = setTimeout(function () { S.vids.q = qIn.value; S.vids.n = 48; list = filtered(); drawRes(); }, 150); });
    var tools = h('div', { class: 'vtools' }, [
      h('div', { class: 'field vq' }, [h('label', { class: 'l', for: 'vQ', text: 'Search' }), qIn])
    ]);
    bar.appendChild(tools);
    if (Object.keys(langs).length > 1) {
      var e = h('select', { class: 'in', id: 'vLang' }, [['', 'All languages']].concat(Object.keys(langs).sort().map(function (l) { return [l, l]; })).map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === S.vids.lang }); }));
      e.addEventListener('change', function () { S.vids.lang = e.value; S.vids.n = 48; e.blur(); list = filtered(); drawRes(); });
      tools.appendChild(h('div', { class: 'field vl' }, [h('label', { class: 'l', for: 'vLang', text: 'Language' }), e]));
    }
    if (S.param === 'trailers') {
      var kinds = {}; all.forEach(function (p) { kinds[heroVidLabel(p.x)] = 1; });
      var kopts = ['Trailer', 'Teaser', 'Promo'].filter(function (k) { return kinds[k]; });
      if (kopts.length > 1) {
        var ke = h('select', { class: 'in', id: 'vKind' }, [['', 'All types']].concat(kopts.map(function (k) { return [k, k + 's']; })).map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === S.vids.kind }); }));
        ke.addEventListener('change', function () { S.vids.kind = ke.value; S.vids.n = 48; ke.blur(); list = filtered(); drawRes(); });
        tools.appendChild(h('div', { class: 'field vl' }, [h('label', { class: 'l', for: 'vKind', text: 'Type' }), ke]));
      }
    }
    if (S.param === 'songs') {
      var so = h('select', { class: 'in', id: 'vSort' }, [['', 'Latest'], ['views', 'Most viewed']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === S.vids.sort }); }));
      so.addEventListener('change', function () {
        S.vids.sort = so.value; S.vids.n = 48; so.blur();
        try { var u = new URL(location.href); if (so.value) u.searchParams.set('sort', so.value); else u.searchParams.delete('sort'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch (e) {}
        if (so.value === 'views') wantAllViews();
        list = filtered(); drawRes();
      });
      tools.appendChild(h('div', { class: 'field vs' }, [h('label', { class: 'l', for: 'vSort', text: 'Sort' }), so]));
    }
    w.appendChild(res); drawRes();
    if (S.vids.sort === 'views') wantAllViews();
    v._vk = vkey; keepY();
  }

  // ---------- New TV promotionals: trailers, teasers, promos and full episodes of TV shows, played in the overlay ----------
  function tvPromoPicks(all) {
    var thisYear = String(new Date().getFullYear()), picks = [];
    var shows = homeSection('TV shows').slice().sort(function (a, b) {
      var aa = !a.data.endYear || String(a.data.endYear) >= thisYear ? 1 : 0, bb = !b.data.endYear || String(b.data.endYear) >= thisYear ? 1 : 0;
      return bb - aa || (b.data.releaseDate || '').localeCompare(a.data.releaseDate || '');
    });
    shows.forEach(function (m) { var vs = vidItems(m).filter(function (x) { return (x.yt || x.clip) && x.cat !== 'extras' && x.cat !== 'interviews'; }); (all ? vs : vs.slice(0, 2)).forEach(function (x) { picks.push({ m: m, x: x }); }); });
    return pinPicks(picks, rowPins('tvpromos'));
  }
  function tvPromoCard(p, i, arr) {
    var m = p.m, d = m.data;
    var th = p.x.yt ? h('img', { src: 'https://i.ytimg.com/vi/' + p.x.yt + '/hqdefault.jpg', alt: '', width: 480, height: 360, loading: 'lazy' }) : h('span', { class: 'ph', style: artLazy(m, 'banner', 640).style, 'data-bg': artLazy(m, 'banner', 640).bg });
    return h('a', { class: 'tcard', href: videoUrl(m, p.x.yt) || movieUrl(m), 'aria-label': 'Play ' + d.title + ': ' + p.x.title, on: { click: function (e) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); e.stopPropagation();
      openTrailerOverlay(m, p.x, e.currentTarget, arr ? { list: arr, i: i } : null);
    } } }, [
      h('span', { class: 'th' }, [th, h('span', { class: 'kb', text: String(p.x.kind).toUpperCase() }), h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
      h('span', { class: 'tt', text: d.title }),
      h('span', { class: 'note', text: [p.x.title, d.platform].filter(Boolean).join(' · ') })
    ]);
  }
  function tvPromoSection() {
    var picks = tvPromoPicks(false).slice(0, 20);
    if (!picks.length) return null;
    return h('section', { class: 'sect', 'aria-label': 'New TV promotionals' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'New TV promotionals' }), showAll('/tv-promos')]),
      h('div', { class: 'rowx' }, picks.map(tvPromoCard))
    ]);
  }

  // ---------- year landing pages: /year/<yyyy> ----------
  // Same as the pre-rendered year pages (scripts/build.mjs).
  function yearTitle(y) { return 'Indian Movies of ' + y + ' | MoodnFlix'; }
  var YEAR_COL = [['#1F5F86', '#2E86AB'], ['#5B2A86', '#7B3FB0'], ['#8A2650', '#B3406E'], ['#2F6B3A', '#4C8F45'], ['#7A4A12', '#A8661E'], ['#1F6E6A', '#2E918B'], ['#22306E', '#3A4BA0'], ['#5A1A1F', '#8A2A30'], ['#3D4A2A', '#5B6B3C'], ['#2B2F3D', '#4A5068']];
  function yearCol(y) { return YEAR_COL[((+y % 10) + 10) % 10]; }
  // Popularity: verdicts first, then how established the lead cast is (titles they appear in across the catalogue).
  function popularityOf(list) {
    var credits = {};
    S.movies.forEach(function (m) { (m.data.cast || []).forEach(function (c) { var k = personSlug(c.name); if (k) credits[k] = (credits[k] || 0) + 1; }); });
    var pop = {};
    list.forEach(function (m) {
      var sc = score(m.id), star = 0;
      (m.data.cast || []).filter(function (c) { return !CREW_RE.test(c.role || ''); }).slice(0, 4).forEach(function (c) { star += credits[personSlug(c.name)] || 0; });
      pop[m.id] = sc.tot * 1000 + star + (safeUrl(m.data.posterUrl) ? 5 : 0);
    });
    return pop;
  }
  function yearHref(Y, page) {
    var q = []; if (Y.lang) q.push('lang=' + encodeURIComponent(Y.lang)); if (page > 1) q.push('page=' + page);
    return '/year/' + Y.year + (q.length ? '?' + q.join('&') : '');
  }
  function yearMovies(y) { return S.movies.filter(function (m) { return !isTv(m) && (m.data.releaseDate || '').slice(0, 4) === y; }); }
  function drawYear() {
    var v = $('view-year');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    var Y = S.yr, y = Y.year, c = yearCol(y), all = yearMovies(y), now = new Date().getFullYear();
    v.appendChild(h('section', { class: 'ghero', style: '--g1:' + c[0] + ';--g2:' + c[1] }, [
      h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › ', h('a', { href: '/browse', text: 'Browse' }), ' › ', y]),
      h('h1', { class: 'display', text: y }),
      h('p', { text: S.loaded ? (seeN() ? all.length.toLocaleString('en-IN') + ' Bollywood' : 'Bollywood') + ' and regional movies ' + (+y > now ? 'due in ' : 'released in ') + y + ', most popular first.' : 'Loading…' })
    ]));
    var yrs = []; for (var k = now + (S.movies.some(function (m) { return (m.data.releaseDate || '').slice(0, 4) === String(now + 1); }) ? 1 : 0); k >= now - 9; k--) yrs.push(String(k));
    v.appendChild(h('nav', { class: 'gnav', 'aria-label': 'Other years' }, yrs.map(function (x) {
      return h('a', { class: 'chip', href: '/year/' + x, 'aria-current': x === y ? 'page' : null, 'aria-pressed': String(x === y), text: x });
    }).concat([h('a', { class: 'chip', href: '/browse/movies', text: 'All movies' })])));
    if (!S.loaded) return;
    var w = h('section', { class: 'wrapx', style: 'padding-top:18px', 'aria-label': 'Movies of ' + y }); v.appendChild(w);
    var langs = {}; all.forEach(function (m) { langsOf(m.data).forEach(function (l) { langs[l] = 1; }); });
    var e = h('select', { class: 'in', id: 'yLang' }, [['', 'All languages']].concat(Object.keys(langs).sort().map(function (l) { return [l, l]; })).map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === Y.lang }); }));
    e.addEventListener('change', function () { Y.lang = e.value; Y.page = 1; e.blur(); render(true); });
    w.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;gap:12px;margin-bottom:18px' }, [h('div', { class: 'field', style: 'min-width:160px;flex:0 1 220px' }, [h('label', { class: 'l', for: 'yLang', text: 'Language' }), e])]));
    var list = all.filter(function (m) { return !Y.lang || langsOf(m.data).indexOf(Y.lang) !== -1; });
    var pop = popularityOf(list);
    list.sort(function (a, b) { return pop[b.id] - pop[a.id] || (b.data.releaseDate || '').localeCompare(a.data.releaseDate || '') || (a.data.title || '').localeCompare(b.data.title || ''); });
    if (!list.length) { w.appendChild(h('div', { class: 'empty', text: 'No movies from ' + y + ' here yet.' })); v.appendChild(footer()); return; }
    var PER = gridPer(w), pages = Math.ceil(list.length / PER); Y.page = Math.min(Math.max(1, Y.page || 1), pages);
    syncListUrl(yearHref(Y, Y.page));
    var from = (Y.page - 1) * PER;
    if (seeN()) w.appendChild(h('div', { class: 'sub', style: 'margin-bottom:14px', text: list.length > PER ? 'Showing ' + (from + 1) + '–' + Math.min(from + PER, list.length) + ' of ' + list.length.toLocaleString('en-IN') + ' movies' : list.length + (list.length === 1 ? ' movie' : ' movies') }));
    w.appendChild(h('div', { class: 'grid-posters' }, list.slice(from, from + PER).map(function (m) { return posterCard(m, actOpts(m)); })));
    if (pages > 1) w.appendChild(pagerNav(Y.page, pages, function (n) { return yearHref(Y, n); }));
    v.appendChild(footer());
  }
  function yearSection() {
    var now = new Date().getFullYear(), tiles = [];
    var st = S.partial && window.RS_STATS ? window.RS_STATS.year : null; // whole-catalogue counts until the older part loads
    for (var k = now; k > now - 10; k--) { var n = st ? st[k] || 0 : yearMovies(String(k)).length; if (n) tiles.push([String(k), n]); }
    if (tiles.length < 3) return null;
    return h('section', { class: 'sect', 'aria-label': 'Years' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'Movies by year' }), h('span', { class: 'sub' }, [h('a', { href: '/browse/movies', text: 'All movies' })])]),
      h('div', { class: 'rowx gtiles' }, tiles.map(function (x) {
        var c = yearCol(x[0]);
        return h('a', { class: 'gtile ytile', href: '/year/' + x[0], style: '--g1:' + c[0] + ';--g2:' + c[1], 'aria-label': x[0] + ', ' + x[1] + ' movies' }, [
          h('span', { class: 'gn', text: x[0] }), seeN() ? h('span', { class: 'gc', 'aria-hidden': 'true', text: x[1] + ' movies' }) : null
        ]);
      }))
    ]);
  }

  // Language tiles on the home page; each opens that language's landing page (/hindi-movies etc.).
  var LANG_TILES = [['English', 'English', '#2B4C7E', '#3F6BAE'], ['Hindi', 'हिन्दी', '#B4532A', '#D9773F'], ['Tamil', 'தமிழ்', '#7A1F3D', '#A8325A'], ['Telugu', 'తెలుగు', '#2F6B3A', '#4C8F45'],
    ['Bengali', 'বাংলা', '#6A4A2E', '#8C6A48'], ['Kannada', 'ಕನ್ನಡ', '#8A6A12', '#B8901E'], ['Marathi', 'मराठी', '#5B2A86', '#7B3FB0'], ['Malayalam', 'മലയാളം', '#1F5F6B', '#2E8794']];
  function langSection() {
    var st = S.partial && window.RS_STATS ? window.RS_STATS.lang : null, cnt = {};
    if (!st) S.movies.forEach(function (m) { if (!isTv(m)) { origLangs(m.data).forEach(function (l) { cnt[l] = (cnt[l] || 0) + 1; }); } });
    var tiles = LANG_TILES.map(function (x) { return x.concat([(st || cnt)[x[0]] || 0]); }).filter(function (x) { return x[4] >= 5; });
    if (tiles.length < 3) return null;
    return h('section', { class: 'sect', 'aria-label': 'Languages' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'Movies by language' }), h('span', { class: 'sub' }, [h('a', { href: '/browse', text: 'Browse all' })])]),
      h('div', { class: 'rowx gtiles' }, tiles.map(function (x) {
        return h('a', { class: 'gtile ltile', href: '/' + x[0].toLowerCase() + '-movies', style: '--g1:' + x[2] + ';--g2:' + x[3], 'aria-label': x[0] + ' movies' + (seeN() ? ', ' + x[4].toLocaleString('en-IN') : '') },
          [h('span', { class: 'gnat', 'aria-hidden': 'true', text: x[0] === 'English' ? 'Aa' : x[1] }), h('span', { class: 'gn', text: x[0] }), seeN() ? h('span', { class: 'gc', 'aria-hidden': 'true', text: x[4].toLocaleString('en-IN') + ' movies' }) : null]);
      }))
    ]);
  }
  // Genre tiles on the home page; each opens Browse filtered to that genre (and the nav language, if set).
  // Each tile shows a backdrop from our catalogue, black-and-white and tinted with the genre's colour: by default the most
  // popular title in that genre with a banner, never the same title on two tiles; Admin › Home page › Genres can pick one.
  var GENRE_COL = { Action: ['#1F5F86', '#2E86AB'], Comedy: ['#5B2A86', '#7B3FB0'], Drama: ['#6A4A2E', '#8C6A48'], Thriller: ['#2B2F3D', '#4A5068'], Horror: ['#5A1A1F', '#8A2A30'], Romance: ['#8A2650', '#B3406E'], Family: ['#2F6B3A', '#4C8F45'], Animated: ['#1F6E6A', '#2E918B'], Biopic: ['#7A4A12', '#A8661E'], Mythological: ['#6B3A10', '#9A5A18'], War: ['#3D4A2A', '#5B6B3C'], 'Sci-fi': ['#22306E', '#3A4BA0'] };
  function genreArt(tiles) {
    var key = S.movies.length + ':' + JSON.stringify(S.genreArt || {});
    if (S.genreArtCk && S.genreArtCk.key === key) return S.genreArtCk.pick;
    var pop = popularityOf(S.movies.filter(function (m) { return safeUrl(m.data.bannerUrl) && m.data.published !== false; }));
    var used = {}, pick = {}, chosen = S.genreArt || {};
    tiles.forEach(function (x) { var id = chosen[x[0]]; if (id && S.byId[id] && safeUrl(S.byId[id].data.bannerUrl)) { pick[x[0]] = S.byId[id]; used[id] = 1; } });
    tiles.forEach(function (x) {
      if (pick[x[0]]) return;
      var best = null;
      S.movies.forEach(function (m) {
        if (pop[m.id] === undefined || used[m.id] || genreTags(m.data).indexOf(x[0]) === -1) return;
        if (!best || pop[m.id] > pop[best.id]) best = m;
      });
      if (best) { pick[x[0]] = best; used[best.id] = 1; }
    });
    S.genreArtCk = { key: key, pick: pick };
    return pick;
  }
  function genreSection() {
    var tiles = GENRES.map(function (g) {
      var n = S.movies.filter(function (m) { return genreTags(m.data).indexOf(g) !== -1; }).length;
      return [g, n];
    }).filter(function (x) { return x[1] >= 3; });
    if (tiles.length < 3) return null;
    var pics = genreArt(tiles), more = tiles.length > 8;
    return h('section', { class: 'sect', 'aria-label': 'Genres' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'Genres' }), h('span', { class: 'sub' }, [h('a', { href: '/browse', text: 'Browse all' })])]),
      h('div', { class: 'gtgrid' + (more ? ' clip' : '') }, tiles.map(function (x) {
        var c = GENRE_COL[x[0]] || ['#2B2F3D', '#4A5068'], m = pics[x[0]], bg = m ? artUrl(m, 'banner', 640) : '';
        return h('a', { class: 'gt', href: genreUrl(x[0]), style: '--g1:' + c[0] + ';--g2:' + c[1], 'aria-label': x[0] + (seeN() ? ', ' + x[1] + ' titles' : '') }, [
          bg ? h('span', { class: 'gt-img', 'data-bg': bg, 'aria-hidden': 'true' }) : null,
          h('span', { class: 'gt-tint', 'aria-hidden': 'true' }),
          h('span', { class: 'gn', text: x[0] }), seeN() ? h('span', { class: 'gc', 'aria-hidden': 'true', text: x[1] + ' titles' }) : null
        ]);
      })),
      more ? h('div', { class: 'gtmore' }, [h('button', { type: 'button', class: 'btn small ghost', text: 'All ' + tiles.length + ' genres', on: { click: function (e) {
        var g = e.currentTarget.parentNode.previousSibling; g.classList.remove('clip'); e.currentTarget.parentNode.remove();
      } } })]) : null
    ]);
  }
  // Awards on the home page: one tile per award that has titles on MoodnFlix, filtered by chips (Hindi, South, other
  // regional languages, global). A tile opens /awards/<slug>. Our own lettering and colours (js/awards.js), no logos.
  var AW = window.RS_AWARDS || { LIST: [], BY: {}, entries: function () { return []; }, match: function () { return null; } };
  function awardIndex() {
    if (S.awIdx && S.awIdx.n === S.movies.length && S.awIdx.v === S.awVer) return S.awIdx;
    var by = {};
    S.movies.forEach(function (m) {
      if (m.data.published === false) return;
      AW.entries(m.data).forEach(function (e) { var b = by[e.a.slug] || (by[e.a.slug] = { titles: {}, rows: [] }); b.titles[m.id] = 1; b.rows.push({ m: m, e: e }); });
    });
    Object.keys(by).forEach(function (k) { by[k].n = Object.keys(by[k].titles).length; });
    S.awIdx = { n: S.movies.length, v: S.awVer, by: by };
    return S.awIdx;
  }
  var AW_CHIPS = [['', 'All'], ['hindi', 'Hindi'], ['south', 'South'], ['regional', 'Other regional'], ['global', 'Global']];
  function awKind(a) { return a.group === 'global' ? 'global' : a.group === 'india' ? 'hindi' : /south|telugu|tamil|kannada|malayalam/i.test(a.tag) ? 'south' : 'regional'; }
  function awardTile(a, n, big) {
    var name = a.short, long = name.length > 14 || name.split(' ').some(function (w) { return w.length > 9; });
    return h('a', { class: 'awt' + (big ? ' awbig' : ''), href: '/awards/' + a.slug, style: '--a1:' + a.c[0] + ';--a2:' + a.c[1] + ';--ink:' + a.c[2], 'aria-label': a.name + (seeN() && n ? ', ' + n + ' titles' : '') }, [
      h('span', { class: 'awcard' }, [
        h('span', { class: 'awtag', text: a.tag }),
        h('span', {}, [h('span', { class: 'awn' + (long ? ' long' : ''), text: name }), h('span', { class: 'aws', text: a.sub })])
      ]),
      big ? null : h('span', { class: 'awl', text: a.short })
    ]);
  }
  // Awards with no titles yet are hidden everywhere (hub, home, title-page links, own page); they appear by themselves once a title carries them.
  var AWARDS_PAGES = true;
  function awardsSection() {
    var idx = awardIndex(), list = AW.LIST.filter(function (a) { return idx.by[a.slug]; });
    if (!list.length) return null;
    var f = S.awChip || '', show = list.filter(function (a) { return !f || awKind(a) === f; });
    var kinds = {}; list.forEach(function (a) { kinds[awKind(a)] = 1; });
    var chips = AW_CHIPS.filter(function (c) { return !c[0] || kinds[c[0]]; });
    var sec = h('section', { class: 'sect awsect', 'aria-label': 'Awards' }, [
      h('div', { class: 'sect-h' }, [h('h2', { text: 'Awards' }), h('span', { class: 'sub' }, [h('a', { href: '/awards', text: 'See all awards' })])]),
      chips.length > 2 ? h('div', { class: 'chips awchips', role: 'group', 'aria-label': 'Show awards' }, chips.map(function (c) {
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(f === c[0]), text: c[1], on: { click: function () {
          S.awChip = c[0]; var ns = awardsSection(); if (ns) sec.replaceWith(ns);
        } } });
      })) : null,
      h('div', { class: 'rowx awrow' }, show.map(function (a) { return awardTile(a, idx.by[a.slug].n); }))
    ]);
    return sec;
  }
  // ---------- Awards pages: /awards (every award, grouped) and /awards/<slug> (winners and nominees by year) ----------
  // Built from the titles' Awards fields (js/awards.js reads the award names). Pre-rendered by scripts/build.mjs for search.
  function awardsTitle(a) { return a ? a.name + ' Winners & Nominees | MoodnFlix' : 'Film Awards: Indian & Global Winners | MoodnFlix'; }
  function drawAwards() {
    var v = $('view-awards');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    var w = h('div', { class: 'wrapx awpage' }); v.appendChild(w);
    var idx = S.loaded ? awardIndex() : { by: {} }, a = S.param ? AW.BY[S.param] : null;
    if (!a) {
      w.appendChild(h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › Awards']));
      w.appendChild(h('h1', { class: 'awh1', text: 'Awards' }));
      w.appendChild(h('p', { class: 'sub', text: 'Indian and global film awards, with the winners and nominees on MoodnFlix. Pick an award to see them year by year.' }));
      AW.GROUPS.forEach(function (g) {
        var list = AW.LIST.filter(function (x) { return x.group === g[0] && (!S.loaded || idx.by[x.slug]); });
        if (!list.length) return;
        w.appendChild(h('h2', { class: 'awgh', text: g[1] }));
        w.appendChild(h('div', { class: 'awgrid' }, list.map(function (x) {
          var b = idx.by[x.slug];
          return b ? awardTile(x, b.n) : null;
        }).filter(Boolean)));
      });
      v.appendChild(footer());
      return;
    }
    w.appendChild(h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › ', h('a', { href: '/awards', text: 'Awards' }), ' › ', a.short]));
    var top = h('div', { class: 'awtop' }, [awardTile(a, 0, true), h('div', {}, [h('h1', { class: 'awh1', text: a.name }), h('p', { class: 'sub', text: a.about })])]);
    w.appendChild(top);
    if (!S.loaded) { w.appendChild(h('div', { class: 'note', text: 'Loading…' })); return; }
    var b = idx.by[a.slug];
    if (!b) { w.appendChild(h('div', { class: 'empty', text: 'No titles on MoodnFlix have this award yet.' })); v.appendChild(footer()); return; }
    var years = {}; b.rows.forEach(function (r) { var y = r.e.year || 'Year not known'; (years[y] = years[y] || []).push(r); });
    var ys = Object.keys(years).sort(function (x, y) { return y.localeCompare(x); });
    var cur = S.awYear && years[S.awYear] ? S.awYear : ys[0];
    if (ys.length > 1) w.appendChild(h('div', { class: 'chips awchips awyears', role: 'group', 'aria-label': 'Year' }, ys.map(function (y) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(y === cur), text: y, on: { click: function () { S.awYear = y; drawAwards(); } } });
    })));
    // Winners first, then nominees; within each, the order categories usually come in.
    var CAT_ORDER = [/best (feature )?film|best picture|golden lotus|palme|golden (lion|bear)/i, /direct/i, /actor|leading role.*male|male/i, /actress|female/i];
    var rank = function (c) { for (var i = 0; i < CAT_ORDER.length; i++) if (CAT_ORDER[i].test(c)) return i; return 9; };
    var rows = years[cur].slice().sort(function (x, y) { return (y.e.won ? 1 : 0) - (x.e.won ? 1 : 0) || rank(x.e.category) - rank(y.e.category) || x.e.category.localeCompare(y.e.category); });
    w.appendChild(h('div', { class: 'awlist' }, rows.map(function (r) {
      var m = r.m, pa = artLazy(m, 'poster', 200);
      return h('a', { class: 'awrow2', href: movieUrl(m) }, [
        h('span', { class: 'awpo art', style: pa.style, 'data-bg': pa.bg, 'aria-hidden': 'true' }),
        h('span', { class: 'awinfo' }, [
          r.e.category ? h('span', { class: 'awcat', text: r.e.category }) : null,
          h('span', { class: 'awtt', text: m.data.title }),
          r.e.person ? h('span', { class: 'awpp', text: r.e.person }) : null,
          h('span', { class: r.e.won ? 'awwon' : 'awnom', text: r.e.won ? 'WON' : 'NOMINATED' })
        ])
      ]);
    })));
    var others = AW.LIST.filter(function (x) { return x.slug !== a.slug && idx.by[x.slug]; });
    if (others.length) { w.appendChild(h('h2', { class: 'awgh', text: 'Other awards' })); w.appendChild(h('div', { class: 'rowx awrow', style: 'padding-left:0;padding-right:0' }, others.map(function (x) { return awardTile(x, idx.by[x.slug].n); }))); }
    v.appendChild(footer());
  }
  var LANG_AB = { hindi: 'Hin', english: 'Eng', telugu: 'Tel', tamil: 'Tam', kannada: 'Kan', malayalam: 'Mal', bengali: 'Ben', marathi: 'Mar', punjabi: 'Pun' };
  function langShort(d) {
    var out = [];
    (d.languages || '').split(/[,;]| dubbed in | and /i).forEach(function (p) {
      var k = p.trim().toLowerCase().replace(/^dubbed in\s*/, ''); if (LANG_AB[k] && out.indexOf(LANG_AB[k]) === -1) out.push(LANG_AB[k]);
    });
    return out;
  }
  function rankIn(m) {
    // Only titles whose score is shown (MIN_SHOW verdicts or more) are ranked, so one early verdict can't make a "TOP #1".
    var list = sectionOf(m.data.section).map(function (x) { return { id: x.id, s: score(x.id) }; }).filter(function (x) { return shownPct(x.s) !== null; });
    list.sort(function (a, b) { return b.s.pct - a.s.pct || b.s.tot - a.s.tot; });
    for (var i = 0; i < list.length; i++) if (list[i].id === m.id) return i + 1;
    return 0;
  }
  // Banner line: the admin's one-line hook, else the synopsis's first sentence (the full synopsis belongs on the title page).
  function heroLine(d) {
    var hk = String(d.hook || '').trim();
    if (hk) return hk;
    var syn = String(d.synopsis || '').trim();
    if (!syn) return '';
    var m = syn.match(/^.{20,}?[.!?](?=\s|$)/);
    var first = m ? m[0] : syn;
    return first.length > 160 ? first.slice(0, 157).replace(/\s+\S*$/, '') + '…' : first;
  }
  // View details on the banner: a pill with words on wider screens, a round (i) button on phones.
  function heroDetails(m) { return h('a', { class: 'pill info', href: movieUrl(m), 'aria-label': 'View details of ' + m.data.title }, [h('span', { class: 'mob' }, [icon('info', 20)]), h('span', { class: 'lbl', text: 'View details' })]); }
  function drawHero() {
    var box = $(S.heroBoxId || 'heroBox'); if (!box || !S.feat || !S.feat.length) return;
    var feat = S.feat; if (S.slide >= feat.length) S.slide = 0;
    var m = feat[S.slide], d = m.data, sc = score(m.id);
    var songs = S.heroCtx === 'movies', pick = S.heroCtx === 'tvshows' ? heroPicked(m) : null, clip = songs || pick ? null : safeUrl(d.trailerFileUrl), yt = clip ? null : songs ? heroSong(m) : pick || heroYt(m), playing = !!(S.play && S.play.id === m.id && (clip || yt));
    var pv = S.play && S.play.id === m.id && S.play.vid ? vidItems(m).filter(function (x) { return x.yt && x.url === S.play.vid; })[0] : null;
    if (pv) { clip = null; yt = pv; playing = true; }
    var news = heroNews(m);
    if (playing && S.heroNode && S.heroNode._mid === m.id) {
      box.innerHTML = ''; box.appendChild(S.heroNode);
      if (!S.play.paused && S.heroVideo) safePlay(S.heroVideo);
      return;
    }
    var metaBits = [isTv(m) ? 'TV show' + (d.platform ? ' · ' + d.platform : '') : isOtt(m) ? 'Film · ' + (d.platform || 'OTT') : 'Film', (d.genre || '').split(/,| /)[0] ? d.genre.split(',')[0] : null, d.releaseDate ? d.releaseDate.slice(0, 4) : null, d.runtime || null];
    var meta = h('div', { class: 'meta' });
    metaBits.filter(Boolean).forEach(function (t, i) { if (i) meta.appendChild(h('i', { 'aria-hidden': 'true' })); meta.appendChild(h('span', { text: t })); });
    if (d.certificate) { meta.appendChild(h('i', { 'aria-hidden': 'true' })); meta.appendChild(h('span', { class: 'cert', text: d.certificate })); }
    var v = firstVideo(m), on = inList(m.id);
    var langs = langShort(d), rk = rankIn(m);
    var secName = { 'In theatres': 'in Theatres', 'On OTT': 'on OTT', 'Coming soon': 'Coming soon', 'Older releases': 'in Older releases', 'TV shows': 'in TV shows' }[d.section] || '';
    var chips = [];
    if (langs.length) chips.push(h('span', { class: 'hc', title: 'Languages' }, [icon('lang', 18), 'In ' + langs.join(', ')]));
    if (rk && rk <= 10) chips.push(h('span', { class: 'hc' }, [h('b', { text: 'TOP' }), '#' + rk + ' ' + secName]));
    else if (shownPct(sc) !== null) chips.push(h('span', { class: 'hc' }, [h('b', { text: sc.pct + '%' }), sc.tot + (sc.tot === 1 ? ' verdict' : ' verdicts')]));
    else chips.push(h('span', { class: 'hc' }, [statusLabel(m)]));
    var video = null;
    if (playing && yt) {
      // YouTube trailer plays right here in the banner; YouTube's own controls handle pause, sound and fullscreen.
      video = h('iframe', { class: 'fv', src: 'https://www.youtube-nocookie.com/embed/' + yt.yt + '?autoplay=1&rel=0&playsinline=1&modestbranding=1', title: d.title + ' · ' + yt.title,
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' });
    } else if (playing) {
      video = h('video', { class: 'fv', src: clip, autoplay: true, playsinline: true, preload: 'auto' });
      video.muted = !!S.play.muted;
      video.setAttribute('aria-label', d.title + ' trailer');
      video.addEventListener('ended', stopTrailer);
      video.addEventListener('timeupdate', function () { var p = document.getElementById('vProg'); if (p && video.duration) p.style.width = (100 * video.currentTime / video.duration) + '%'; });
      video.addEventListener('error', function () { toast('This clip couldn’t play.'); stopTrailer(); });
    }
    // With a tag, the main button does what the tag says: Book tickets, or play that new trailer or song.
    var newsBtns = null;
    if (news && !playing) {
      var nMain = news.btn === 'book' && btnOn(btnPlace(), 'book') ? bookBtn(m, 'pill play') : news.vid ? h('button', { type: 'button', class: 'pill play', on: { click: function () { startTrailer(m.id, news.vid.url); } } }, [icon(news.vid.cat === 'songs' ? 'music' : 'play', 18), news.btnText]) : null;
      if (nMain) {
        var tv = heroYt(m), second = news.kind !== 'trailer' && tv && tv.yt && (!news.vid || tv.url !== news.vid.url)
          ? h('button', { type: 'button', class: 'pill info', on: { click: function () { startTrailer(m.id, tv.url); } } }, [h('span', { 'aria-hidden': 'true', text: '▶ ' }), h('span', { class: 'lbl', text: vidWord(tv) === 'video' ? 'Video' : heroVidLabel(tv) })])
          : heroDetails(m);
        newsBtns = [nMain, second, second && second.tagName !== 'A' ? heroDetails(m) : null, h('button', { type: 'button', class: 'roundadd', 'data-list': m.id, 'aria-pressed': String(on), 'aria-label': on ? 'Remove ' + d.title + ' from my watchlist' : 'Add ' + d.title + ' to my watchlist', title: on ? 'In my watchlist' : 'Add to my watchlist', text: on ? '✓' : '+',
          on: { click: function () { toggleList(m.id); } } })];
      }
    }
    var hero = h('section', { class: 'fh' + (S.heroCtx && S.heroCtx !== 'home' ? ' tvh' : '') + (playing ? ' playing' : '') + (playing && yt ? ' yt' : ''), style: heroArt(m, yt), 'aria-roledescription': 'carousel', 'aria-label': 'Featured: ' + d.title,
      on: { click: function (e) { if (playing || window.innerWidth <= 900 || (e.target.closest && e.target.closest('a,button,iframe,video,select,input,.fdots,.chipsr'))) return; var sel = window.getSelection && window.getSelection(); if (sel && String(sel).length) return; go(movieUrl(m)); }, mouseenter: function () { S.heroPause = true; }, mouseleave: function () { S.heroPause = false; }, focusin: function () { S.heroPause = true; }, focusout: function () { S.heroPause = false; } } }, [
      video,
      h('div', { class: 'scrim' }),
      playing ? h('button', { type: 'button', class: 'vclose', 'aria-label': 'Close trailer', text: '×', on: { click: stopTrailer } }) : null,
      playing ? h('div', { class: 'vprog', 'aria-hidden': 'true' }, [h('span', { id: 'vProg' })]) : null,
      h('div', { class: 'fb' }, [
        news && !playing ? h('div', { class: 'ftag' }, [h('span', { class: 'ftag-p' }, [icon(news.icon, 15), news.label]), news.sub ? h('span', { class: 'ftag-s', text: news.sub }) : null]) : null,
        h(S.heroCtx && S.heroCtx !== 'home' ? 'h2' : 'h1', { class: 'logo' + (String(d.title || '').length > 28 ? ' long' : String(d.title || '').length > 16 ? ' mid' : '') }, [newsBtns ? h('a', { href: movieUrl(m), text: d.title }) : d.title]),
        meta,
        chips.length && !playing ? h('div', { class: 'chipsr inb' }, chips.map(function (c) { return c.cloneNode(true); })) : null,
        songs && yt && yt.cat === 'songs' && !/^(official )?(video )?song$/i.test(String(yt.title || '').trim()) ? h('div', { class: 'songl' }, [h('span', { 'aria-hidden': 'true', text: '♪ ' }), yt.title]) : null,
        heroLine(d) ? h('p', { class: 'syn', text: heroLine(d) }) : null,
        newsBtns ? h('div', { class: 'btns' }, newsBtns) : h('div', { class: 'btns' }, [
          playing ? h('button', { type: 'button', class: 'pill play', id: 'vPlay', on: { click: togglePause } }, ['❚❚  Pause'])
            : clip ? h('button', { type: 'button', class: 'pill play', on: { click: function () { startTrailer(m.id); } } }, [h('span', { 'aria-hidden': 'true', text: '▶' }), 'Trailer'])
            : yt ? h('button', { type: 'button', class: 'pill play', on: { click: function () { startTrailer(m.id); } } }, [h('span', { 'aria-hidden': 'true', text: '▶' }), S.heroCtx && S.heroCtx !== 'home' ? heroVidLabel(yt) : 'Trailer'])
            : h('a', { class: 'pill play', href: movieUrl(m) }, [h('span', { 'aria-hidden': 'true', text: '▶' }), 'Trailer']),
          heroDetails(m),
          playing && !yt ? h('button', { type: 'button', class: 'roundadd', id: 'vMute', 'aria-label': S.play.muted ? 'Unmute' : 'Mute', text: S.play.muted ? '🔇' : '🔊', on: { click: toggleMute } }) : null,
          playing ? null : h('button', { type: 'button', class: 'roundadd', 'data-list': m.id, 'aria-pressed': String(on), 'aria-label': on ? 'Remove ' + d.title + ' from my watchlist' : 'Add ' + d.title + ' to my watchlist', title: on ? 'In my watchlist' : 'Add to my watchlist', text: on ? '✓' : '+',
            on: { click: function () { toggleList(m.id); } } })
        ])
      ]),
      chips.length ? h('div', { class: 'chipsr' }, chips) : null,
      feat.length > 1 ? h('div', { class: 'fdots', role: 'group', 'aria-label': 'Featured titles' }, feat.map(function (f, i) {
        return h('button', { type: 'button', 'aria-label': 'Show ' + f.data.title, 'aria-current': String(i === S.slide), on: { click: function () { if (S.play) stopTrailer(); S.slide = i; drawHero(); } } }, [h('span')]);
      })) : null
    ]);
    hero._mid = m.id;
    // Swipe left or right on the banner to move between featured titles (touch screens; mostly-vertical drags still scroll the page).
    if (feat.length > 1) {
      var sx = null, sy = 0;
      hero.addEventListener('touchstart', function (e) { if (e.touches.length !== 1) { sx = null; return; } sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
      hero.addEventListener('touchend', function (e) {
        if (sx === null) return;
        var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
        if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        if (S.play) stopTrailer();
        S.slide = (S.slide + (dx < 0 ? 1 : -1) + feat.length) % feat.length; drawHero();
      }, { passive: true });
    }
    S.heroNode = playing ? hero : null; S.heroVideo = video;
    box.innerHTML = ''; box.appendChild(hero);
    if (video && !yt) safePlay(video, function () { video.muted = true; S.play.muted = true; safePlay(video); var b = document.getElementById('vMute'); if (b) { b.textContent = '🔇'; b.setAttribute('aria-label', 'Unmute'); } });
  }
  // The banner is drawn on Home and on TV Shows; each keeps its own slide, and a playing video stops on leaving its page.
  function setHeroCtx(ctx, feat, boxId) {
    if (S.heroCtx !== ctx) {
      S.slideBy = S.slideBy || {}; S.slideBy[S.heroCtx || 'home'] = S.slide || 0;
      if (S.play) leaveHero();
      S.slide = S.slideBy[ctx] || 0; S.heroCtx = ctx;
    }
    S.feat = feat; S.heroBoxId = boxId;
  }
  // Stop a playing banner video and empty its box, so a YouTube player in a page that is no longer shown stops too.
  // Leaving a page stops its trailer or song: YouTube players in hidden pages are removed and sound-on clips paused,
  // and the title and video pages forget what was playing, so going back shows the video ready to play again.
  function stopHiddenMedia() {
    if (S.route !== 'title' && (S.vplay || S.vKeep)) { if (S.vKeep && S.vKeep.parentNode) S.vKeep.parentNode.removeChild(S.vKeep); S.vplay = null; S.vKeep = null; S.vIdle = null; }
    if (S.route !== 'video') S.vpKey = null;
    document.querySelectorAll('.view').forEach(function (v) {
      if (getComputedStyle(v).display !== 'none') return;
      v.querySelectorAll('iframe').forEach(function (f) { if (/youtube/.test(f.src || '')) f.remove(); });
      v.querySelectorAll('video').forEach(function (x) { if (!x.muted && !x.paused) try { x.pause(); } catch (e) {} });
    });
  }
  function leaveHero() {
    try { S.heroVideo && S.heroVideo.pause && S.heroVideo.pause(); } catch (e) {}
    var b = S.heroNode && S.heroNode.parentNode; if (b) b.innerHTML = '';
    S.play = null; S.heroNode = null; S.heroVideo = null;
  }
  // What the TV Shows banner's play button says: the kind of video it plays.
  function heroVidLabel(x) {
    var k = String(x.kind || '').toLowerCase();
    if (x.cat === 'songs') return /soundtrack|score|bgm|\bost\b|theme/.test(k) ? 'Soundtrack' : 'Song';
    return /teaser/.test(k) ? 'Teaser' : /trailer/.test(k) ? 'Trailer' : /promo|precap|glimpse/.test(k) ? 'Promo' : /episode/.test(k) ? 'Episode' : /clip/.test(k) ? 'Clip' : x.cat === 'trailers' ? 'Trailer' : 'Play video';
  }
  // TV Shows banner: shows with a banner image and a video. Pinned TV promotionals (Admin > Home page > Categories) first, then shows
  // still running, then those whose newest video is most recent. At most 8.
  function tvHeroPicks() {
    // Shows chosen in Admin > TV Shows banner, in that order; with none, the automatic pick below.
    var chosen = (S.tvFeatured || []).map(function (id) { return S.byId[id]; }).filter(function (m) { return m && isTv(m); });
    if (chosen.length) return chosen;
    var pins = rowPins('tvpromos'), thisYear = String(new Date().getFullYear());
    var newest = function (m) { return (m.data.videos || []).reduce(function (a, x) { var t = String(x.publishedAt || x.addedAt || ''); return t > a ? t : a; }, ''); };
    var list = homeSection('TV shows').filter(function (m) { return safeUrl(m.data.bannerUrl) && (safeUrl(m.data.trailerFileUrl) || heroYt(m)); });
    var nv = {}; list.forEach(function (m) { nv[m.id] = newest(m); });
    list.sort(function (a, b) {
      var pa = pins.indexOf(a.id), pb = pins.indexOf(b.id);
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 1e9 : pa) - (pb === -1 ? 1e9 : pb);
      var ra = !a.data.endYear || String(a.data.endYear) >= thisYear ? 1 : 0, rb = !b.data.endYear || String(b.data.endYear) >= thisYear ? 1 : 0;
      return rb - ra || nv[b.id].localeCompare(nv[a.id]) || (b.data.releaseDate || '').localeCompare(a.data.releaseDate || '');
    });
    return list.slice(0, 8);
  }
  // The picture behind the banner. Movies and TV Shows banners can show the playing video's own YouTube thumbnail:
  // Admin's choice per title (settings/<page>banner images: thumb / banner), else the thumbnail when YouTube has it in HD.
  // Phone banner focus set in Admin (Home banner › Phone crop): the point of the picture to keep in view, as
  // percentages { x, y }. Empty means automatic. Same reading in scripts/build.mjs (heroFocus) and app/admin.js.
  function heroFocus(m) {
    var f = m && m.data && m.data.bannerFocus;
    if (!f || typeof f !== 'object' || !isFinite(f.x) || !isFinite(f.y)) return null;
    return { x: Math.max(0, Math.min(100, Math.round(+f.x))), y: Math.max(0, Math.min(100, Math.round(+f.y))) };
  }
  // The banner picture: on phones the 4:5 crop around the subject (or around the focus set in Admin), elsewhere the wide banner.
  // With a focus the whole picture is loaded (wide enough to fill the card's height) and slid to that point.
  function heroBg(m) {
    var u = safeUrl(m.data.bannerUrl || ''), f = PHONE ? heroFocus(m) : null;
    if (f) return (u ? 'background-image:url("' + cld(u, 1600).replace(/"/g, '%22') + '")' : art(m, 'banner', 1920)) + ';background-position:' + f.x + '% ' + f.y + '%';
    if (!PHONE || !u || cld(u, 800) === u) return art(m, 'banner', 1920);
    return 'background-image:url("' + cld(u, bannerW(1920), true).replace(/"/g, '%22') + '");background-position:center';
  }
  // A video thumbnail behind the banner: centred, or at the Admin focus.
  function heroThumbPos(m) { var f = heroFocus(m); return 'background-position:' + (f ? f.x + '% ' + f.y + '%' : 'center'); }
  function heroArt(m, v) {
    var ctx = S.heroCtx, imgs = (ctx === 'movies' ? S.movImages : ctx === 'tvshows' ? S.tvImages : null) || {};
    if (!ctx || ctx === 'home') {
      // Home banner: Admin's choice per slide (settings/home images: auto / thumb / banner). Auto shows the new video's own
      // thumbnail while its "New trailer" tag is active (HD only), else the movie banner.
      var hp = (S.homeImages || {})[m.id] || 'auto', nw = heroNews(m), hv = null;
      if (hp === 'thumb') hv = (nw && nw.vid && nw.vid.yt ? nw.vid : null) || v;
      else if (hp === 'auto' && nw && nw.kind === 'trailer' && nw.vid && nw.vid.thumb && nw.vid.thumbHd) hv = nw.vid;
      if (hv && hv.yt) return 'background-image:url("' + (hv.thumb || 'https://i.ytimg.com/vi/' + hv.yt + '/hqdefault.jpg').replace(/"/g, '%22') + '");' + heroThumbPos(m);
      return heroBg(m);
    }
    if (ctx && ctx !== 'home' && v && v.yt) {
      var pick = imgs[m.id] || 'auto', th = v.thumb || 'https://i.ytimg.com/vi/' + v.yt + '/hqdefault.jpg', hasBanner = !!safeUrl(m.data.bannerUrl);
      if (pick === 'thumb' || (pick === 'auto' && ((v.thumb && v.thumbHd) || !hasBanner)))
        return 'background-image:url("' + th.replace(/"/g, '%22') + '");' + heroThumbPos(m);
    }
    return heroBg(m);
  }
  // Movies banner: the movie's newest YouTube song (by publish date, else the one saved last).
  function heroPicked(m) {
    var u = safeUrl(m.data.bannerVideo); if (!u) return null;
    return vidItems(m).filter(function (x) { return x.yt && x.url === u; })[0] || null;
  }
  function heroSong(m) {
    var pk = heroPicked(m); if (pk) return pk;
    var vs = m.data.videos || [], best = null, bt = '';
    vidItems(m).forEach(function (x, i) {
      if (!x.yt || x.cat !== 'songs') return;
      var raw = vs.filter(function (v) { return safeUrl(v.url) === x.url; })[0] || {}, t = String(raw.publishedAt || raw.addedAt || '') + '|' + ('000' + i).slice(-4);
      if (!best || t > bt) { best = x; bt = t; }
    });
    return best;
  }
  // Movies page banner: movies chosen in Admin > Movies banner, in that order; with none, movies with a banner image and
  // a song: pinned New songs (Admin > Home page > Categories) first, then the newest songs. At most 8.
  function movieHeroPicks() {
    var chosen = (S.movFeatured || []).map(function (id) { return S.byId[id]; }).filter(function (m) { return m && !isTv(m); });
    if (chosen.length) return chosen;
    var pins = rowPins('songs'), when = {};
    var list = S.movies.filter(function (m) { return !isTv(m) && safeUrl(m.data.bannerUrl) && heroSong(m); });
    list.forEach(function (m) { var s = heroSong(m), raw = (m.data.videos || []).filter(function (v) { return safeUrl(v.url) === s.url; })[0] || {}; when[m.id] = String(raw.publishedAt || raw.addedAt || ''); });
    list.sort(function (a, b) {
      var pa = pins.indexOf(a.id), pb = pins.indexOf(b.id);
      if (pa !== -1 || pb !== -1) return (pa === -1 ? 1e9 : pa) - (pb === -1 ? 1e9 : pb);
      return when[b.id].localeCompare(when[a.id]) || (b.data.releaseDate || '').localeCompare(a.data.releaseDate || '');
    });
    return list.slice(0, 8);
  }
  // The hero's YouTube trailer: the first trailer/teaser with a YouTube link, else any YouTube video of the title.
  function heroYt(m) {
    var it = vidItems(m).filter(function (x) { return x.yt && x.cat !== 'extras' && x.cat !== 'interviews'; });
    return it.filter(function (x) { return x.cat === 'trailers'; })[0] || it[0] || null;
  }
  function safePlay(el, onFail) { try { var p = el.play(); if (p && p.catch) p.catch(function () { if (onFail) onFail(); }); } catch (e) { if (onFail) onFail(); } }
  // vid: the URL of one video to play (a banner tag's new trailer or song); without it the banner's usual video.
  function startTrailer(id, vid) {
    var mm = S.byId[id], pv = vid && mm ? vidItems(mm).filter(function (x) { return x.yt && x.url === vid; })[0] : null;
    if (miniOn()) { if (mm) { toMini(mm, pv || heroYt(mm) || vidItems(mm).filter(function (x) { return x.clip; })[0]); return; } }
    S.play = { id: id, muted: false, paused: false, vid: pv ? vid : '' }; S.heroNode = null; drawHero();
  }
  // ---------- banner tags: one piece of news per slide for 7 days (design board: "Home banner: a tag for what's new") ----------
  // In order: a note set in Admin › Home banner (until its end date), Out today / Now in theatres (days 0–6 of a theatre
  // release), New trailer (trailer, teaser or promo uploaded on YouTube in the last 7 days), New song, Streaming now.
  // Video dates are YouTube's own upload dates (publishedAt); a video with none never counts as new.
  var NEWS_DAYS = 7;
  function agoLabel(iso) { var n = daysSince(iso); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'; }
  function vidWord(x) { var w = heroVidLabel(x); return w === 'Play video' ? 'video' : w.toLowerCase(); }
  function freshVid(vids, cat) {
    var td = today(), best = null;
    vids.forEach(function (x) { if (x.yt && x.cat === cat && x.pub && x.pub <= td && daysSince(x.pub) < NEWS_DAYS && (!best || x.pub > best.pub)) best = x; });
    return best;
  }
  function newestVid(vids, cat) {
    var best = null;
    vids.forEach(function (x) { if (x.yt && x.cat === cat && (!best || (x.pub || '') > (best.pub || ''))) best = x; });
    return best;
  }
  // A video's own name without the film's title in front ("Avengers: Doomsday | Special Look" → "Special Look").
  function vidName(m, x) {
    var t = String(x.title || '').trim(), ft = String(m.data.title || '').trim();
    if (ft && t.toLowerCase().indexOf(ft.toLowerCase()) === 0 && !/\w/.test(t.charAt(ft.length))) { var rest = t.slice(ft.length).replace(/^[\s|:\-–—]+/, '').trim(); if (rest) t = rest; }
    else { var w = ft.split(/[\s:]+/)[0]; if (w && w.length > 2 && new RegExp('^' + w.replace(/[^\w]/g, '') + '\\s*[:|\\-–—]\\s*', 'i').test(t)) t = t.replace(new RegExp('^' + w.replace(/[^\w]/g, '') + '\\s*[:|\\-–—]\\s*', 'i'), ''); }
    return t;
  }
  function heroNews(m) {
    var d = m.data, td = today(), vids = vidItems(m), n = d.bannerNote;
    if (n && String(n.text || '').trim() && isoDay(n.until) && n.until >= td) {
      var nv = n.btn === 'trailer' ? newestVid(vids, 'trailers') : n.btn === 'song' ? newestVid(vids, 'songs') : null;
      return { kind: 'note', icon: 'bell', label: String(n.text).trim().slice(0, 40), sub: '', btn: n.btn === 'book' && hasBooking(d) ? 'book' : '', vid: nv,
        btnText: nv ? (nv.cat === 'songs' ? 'Play song' : 'Watch ' + vidWord(nv)) : '' };
    }
    if (!isTv(m) && isoDay(d.releaseDate) && d.section === 'In theatres') {
      var ds = daysSince(d.releaseDate);
      if (ds >= 0 && ds < NEWS_DAYS) return { kind: 'theatres', icon: 'ticket', label: ds === 0 ? 'Out today' : 'Now in theatres', sub: ds === 0 ? '' : 'Released ' + fmtDate(d.releaseDate), btn: hasBooking(d) ? 'book' : '' };
    }
    var tr = freshVid(vids, 'trailers');
    if (tr) return { kind: 'trailer', icon: 'play', label: 'New ' + vidWord(tr), sub: vidName(m, tr) + ' · ' + agoLabel(tr.pub), vid: tr, btnText: 'Watch new ' + vidWord(tr) };
    var sg = freshVid(vids, 'songs');
    if (sg) return { kind: 'song', icon: 'music', label: 'New song', sub: [vidName(m, sg), String(sg.artists || '').split(/,|&| and /)[0].trim()].filter(Boolean).join(' · '), vid: sg, btnText: 'Play song' };
    var e = ottEntry(m);
    if (e && !e.expected && e.date <= td && daysSince(e.date) < NEWS_DAYS) return { kind: 'ott', icon: 'tv', label: 'Streaming now', sub: 'on ' + (e.platName || d.platform || 'OTT') + ' · ' + (daysSince(e.date) ? 'since ' + fmtDate(e.date) : 'from today') };
    return null;
  }
  function stopTrailer() { if (S.heroVideo) { try { S.heroVideo.pause(); } catch (e) {} } S.play = null; S.heroNode = null; S.heroVideo = null; drawHero(); }
  function togglePause() {
    var vd = S.heroVideo, b = document.getElementById('vPlay'); if (!vd || !S.play) return;
    if (vd.paused) { safePlay(vd); S.play.paused = false; if (b) b.textContent = '❚❚  Pause'; }
    else { vd.pause(); S.play.paused = true; if (b) b.textContent = '▶  Resume'; }
  }
  function toggleMute() {
    var vd = S.heroVideo, b = document.getElementById('vMute'); if (!vd || !S.play) return;
    vd.muted = !vd.muted; S.play.muted = vd.muted;
    if (b) { b.textContent = vd.muted ? '🔇' : '🔊'; b.setAttribute('aria-label', vd.muted ? 'Unmute' : 'Mute'); }
  }
  // The banner starts rotating after the visitor's first scroll, tap or key press. Until then it stays on its first slide: a slide
  // that paints later would count as the page's Largest Contentful Paint (Chrome keeps updating it until the first input).
  var heroTouched = false;
  (function () {
    var evs = ['scroll', 'pointerdown', 'keydown', 'touchstart'];
    function touched() { heroTouched = true; evs.forEach(function (ev) { window.removeEventListener(ev, touched, true); }); }
    evs.forEach(function (ev) { window.addEventListener(ev, touched, { capture: true, passive: true }); });
  })();
  setInterval(function () {
    if (!heroTouched || S.route !== (S.heroCtx || 'home') || S.heroPause || S.play || document.hidden || !S.feat || S.feat.length < 2) return;
    S.slide = (S.slide + 1) % S.feat.length; drawHero();
  }, 8000);
  // Credit for data from open sources (TVmaze is CC BY-SA and asks for a link; Wikidata is CC0 but credited anyway).
  function srcCredit(d) {
    var tvm = safeUrl(d.srcTvmaze);
    if (tvm) return h('p', { class: 'note', style: 'margin:6px 0 0;font-size:12px;color:var(--muted)' }, ['Show details and image from ', h('a', { href: tvm, rel: 'noopener', target: '_blank', text: 'TVmaze' }), ' (', h('a', { href: 'https://creativecommons.org/licenses/by-sa/4.0/', rel: 'noopener license', target: '_blank', text: 'CC BY-SA 4.0' }), ')']);
    if (/^Q\d+$/.test(d.wikidata || '')) return h('p', { class: 'note', style: 'margin:6px 0 0;font-size:12px;color:var(--muted)' }, ['Film facts from ', h('a', { href: 'https://www.wikidata.org/wiki/' + d.wikidata, rel: 'noopener', target: '_blank', text: 'Wikidata' })]);
    return null;
  }
  // ---------- Send feedback ----------
  // One form for every entry point (footer, account menu, phone menu, title and person pages, search with no results).
  // Messages go to the contact collection (firestore.rules) and show in Admin > Messages: Wrong info = correction,
  // Missing film = add, the rest = other with the kind at the start of the message.
  var FB_TYPES = [['correction', 'Wrong info'], ['add', 'Missing film or show'], ['broken', 'Something\u2019s broken'], ['idea', 'An idea'], ['other', 'Other']];
  function fixRow(o) {
    return h('div', { class: 'fixrow' }, [h('button', { type: 'button', class: 'linkbtn', on: { click: function () { trk('suggest_fix_open', { source: S.route }); openFeedback({ type: 'correction', m: o.m, person: o.person, path: o.path }); } } },
      [icon('flag', 15), h('span', { text: 'Something wrong here? Suggest a fix' })])]);
  }
  function openFeedback(o) {
    o = o || {};
    var me = S.uid && S.user ? S.user : null, type = o.type || '';
    var path = o.path || (o.m ? movieUrl(o.m) : o.q ? '' : location.pathname + location.search);
    var about = o.m ? o.m.data.title : o.person ? o.person : o.filters ? 'Browse: ' + o.filters : o.q ? 'Searched: \u201c' + o.q + '\u201d' : (path && path !== '/' ? document.title.replace(/\s*\|\s*MoodnFlix$/, '') : '');
    var keepCtx = !!about;
    modal('Send feedback', function (close) {
      var chips = h('div', { class: 'fbchips', role: 'group', 'aria-label': 'What\u2019s it about?' });
      var lab = h('label', { class: 'fblab', for: 'fbMsg' });
      var msg = h('textarea', { id: 'fbMsg', class: 'fbin', rows: 4, maxlength: 1800 });
      if (o.q) msg.value = o.q;
      var mail = h('input', { id: 'fbMail', class: 'fbin', type: 'email', maxlength: 120, autocomplete: 'email', placeholder: 'you@example.com' });
      if (me && me.email) mail.value = me.email;
      var trap = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', class: 'ctrap' });
      var out = h('p', { class: 'cout', role: 'status' });
      var send = h('button', { type: 'submit', class: 'btn primary', text: 'Send' });
      var ctx = keepCtx ? h('div', { class: 'fbctx' }, [h('span', { text: about }), h('button', { type: 'button', class: 'linkbtn', text: 'Remove', on: { click: function () { keepCtx = false; ctx.remove(); } } })]) : null;
      function drawChips() {
        chips.innerHTML = '';
        FB_TYPES.forEach(function (t) { chips.appendChild(h('button', { type: 'button', class: 'chip fbchip' + (type === t[0] ? ' on' : ''), 'aria-pressed': String(type === t[0]), text: t[1], on: { click: function () { type = t[0]; drawChips(); msg.focus(); } } })); });
        lab.textContent = type === 'correction' ? 'What\u2019s wrong, and what should it say?' : type === 'add' ? 'Which film or show? Add the year or language if you know it.' : type === 'broken' ? 'What went wrong?' : 'Your message';
      }
      drawChips();
      var form = h('form', { class: 'fbform', novalidate: true }, [
        h('div', { class: 'fbhead' }, [h('h2', { text: 'Send feedback' }), h('button', { type: 'button', class: 'fbx', 'aria-label': 'Close', text: '\u2715', on: { click: function () { close(); } } })]),
        h('div', {}, [h('span', { class: 'fblab', text: 'What\u2019s it about?' }), chips]),
        h('div', {}, [lab, msg]), ctx,
        h('div', {}, [h('label', { class: 'fblab', for: 'fbMail', text: me && me.email ? 'Your email (we\u2019ll reply here)' : 'Your email, so we can reply' }), mail]),
        trap, h('div', { class: 'fbact' }, [send, h('span', { class: 'note', text: 'We read every message.' })]), out]);
      form.addEventListener('submit', function (e) {
        e.preventDefault(); out.className = 'cout';
        var problem = !type ? [chips.querySelector('button'), 'Pick what it\u2019s about.'] : !msg.value.trim() ? [msg, 'Write a line or two.'] : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail.value.trim()) ? [mail, 'Enter an email address we can reply to.'] : null;
        if (problem) { out.className = 'cout err'; out.textContent = problem[1]; problem[0].focus(); return; }
        var box = form.parentNode;
        function thanks() {
          box.innerHTML = '';
          var done = h('button', { type: 'button', class: 'btn', text: 'Done', on: { click: function () { close(); } } });
          box.appendChild(h('div', { class: 'fbdone', role: 'status' }, [h('span', { class: 'fbok', 'aria-hidden': 'true' }, [icon('check', 22)]), h('h2', { text: 'Thanks, got it' }),
            h('p', { class: 'note', text: 'We read every message and will write back to ' + mail.value.trim() + ' if we need more or once it\u2019s fixed.' }), done]));
          done.focus();
        }
        if (trap.value) { thanks(); return; }
        send.disabled = true; send.textContent = 'Sending\u2026';
        var kind = FB_TYPES.filter(function (t) { return t[0] === type; })[0];
        var topic = type === 'correction' || type === 'add' ? type : 'other';
        var text = (topic === 'other' ? '[' + kind[1] + '] ' : '') + msg.value.trim() + (keepCtx && o.q && !o.filters ? '\n\nSearched for: ' + o.q : '') + (keepCtx && about && (o.filters || !o.q) ? '\n\nAbout: ' + about : '');
        var body = { topic: topic, name: String((me && me.displayName) || '').slice(0, 80), email: mail.value.trim().slice(0, 120), message: text.slice(0, 2000),
          page: keepCtx && path ? (location.origin + path).slice(0, 300) : '', at: new Date().toISOString() };
        if (S.uid) body.uid = S.uid;
        var id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        if (window.__reelStartFirebase) window.__reelStartFirebase();
        (S.db ? Promise.resolve(S.db) : window.claude.use('db')).then(function (db) {
          if (!db) throw new Error('offline');
          return db.doc('contact/' + id).set(body);
        }).then(thanks).catch(function () {
          send.disabled = false; send.textContent = 'Send';
          out.className = 'cout err'; out.textContent = 'It couldn\u2019t be sent. Check your connection and try again.';
        });
      });
      setTimeout(function () { (type ? msg : chips.querySelector('button')).focus(); }, 0);
      return [form];
    });
  }
  // Floating "Feedback" tab on the right edge (desktop with a mouse only, see app.css). Not on admin pages.
  (function () {
    var tab = h('button', { type: 'button', class: 'fbtab', 'data-feedback': '', 'aria-label': 'Send feedback', text: 'Feedback' });
    document.body.appendChild(tab);
  })();
  // Any element with data-feedback opens the form (footer link, account menu, phone menu); its value picks the type.
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-feedback]'); if (!el) return;
    e.preventDefault(); e.stopPropagation();
    var mm = $('meMenu'); if (mm && !mm.hidden) { mm.hidden = true; var mb = $('meBtn'); if (mb) mb.setAttribute('aria-expanded', 'false'); }
    var hd = document.querySelector('header.nav.open'); if (hd) { hd.classList.remove('open'); var bt = $('menuBtn'); if (bt) bt.setAttribute('aria-expanded', 'false'); }
    openFeedback({ type: el.getAttribute('data-feedback') || '' });
  }, true);
  function footer() {
    // Same markup as the pre-rendered footer (scripts/build.mjs, window.RS_FOOT), so the page doesn't shift when the app takes over.
    var F = window.RS_FOOT;
    if (F && F.cols && F.cols.length) {
      return h('footer', { class: 'ft' }, [
        h('nav', { class: 'ft-grid', 'aria-label': 'Footer' }, F.cols.filter(function (c) { return c[1].length; }).map(function (c) {
          return h('div', { class: 'ft-col' }, [h('b', { text: c[0] })].concat(c[1].map(function (l) { var a = h('a', { href: l[1], text: l[0] }); if (l[2]) a.setAttribute('data-feedback', ''); return a; })));
        })),
        h('div', { class: 'ft-base' }, [h('span', { text: F.note })].concat((F.base || []).map(function (l) { return h('a', { href: l[1], text: l[0] }); }), [h('span', { class: 'note', text: F.credit })]))
      ]);
    }
    return h('footer', { class: 'ft' }, [h('span', { text: 'MoodnFlix · Verdicts and reviews are public.' }), h('a', { href: '/about', text: 'About & how scores work' }), h('a', { href: '/news', text: 'News' }), h('a', { href: '/lists', text: 'Lists' }), h('a', { href: '/blog', text: 'Blog' }), h('a', { href: '/privacy', text: 'Privacy' }), h('a', { href: '/terms', text: 'Terms' }), h('a', { href: '/contact', text: 'Contact' }), h('a', { href: '/contact', 'data-feedback': '', text: 'Send feedback' }), h('span', { class: 'note', text: 'Some data: Wikidata (CC0) and TVmaze (CC BY-SA 4.0)' })]);
  }

  // ---------- title ----------
  var FOLLOW_ON = false; // following other reviewers isn't live yet
  function drawTitle() {
    var v = $('view-title');
    // A pre-rendered page (built for search engines) stays on screen until the catalogue arrives.
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    // Redrawing the same title (a vote, a toggle): hold the page's height while it rebuilds so the scroll position isn't lost.
    var sy = window.scrollY, prevTitle = S.titleDrawnId;
    if (prevTitle) v.style.minHeight = v.offsetHeight + 'px';
    var keep = S.vKeep && S.vKeep.parentNode === v && S.vplay && S.vKeep._mid === S.vplay.mid ? S.vKeep : null;
    Array.prototype.slice.call(v.childNodes).forEach(function (c) { if (c !== keep) v.removeChild(c); });
    if (!keep) S.vKeep = null;
    var put = function (n) { if (!n) return; if (n === keep) { keep = null; return; } if (keep) v.insertBefore(n, keep); else v.appendChild(n); };
    var m = findMovie(S.param);
    if (keep && (!m || keep._mid !== m.id)) { if (keep.parentNode) keep.parentNode.removeChild(keep); keep = null; S.vKeep = null; S.vIdle = null; }
    if (!m || (S.vplay && S.vplay.mid !== m.id)) { S.vplay = null; if (S.vKeep && S.vKeep.parentNode) S.vKeep.parentNode.removeChild(S.vKeep); S.vKeep = null; keep = null; }
    if (m) { canonicalizeTitleUrl(m); document.title = builtHead && builtHead.title && location.pathname.replace(/\/+$/, '') === builtHead.path ? builtHead.title : S.tvSeasonPage ? m.data.title + ' Season ' + S.tvSeasonPage + ' | MoodnFlix' : movieTitleTag(m); setCanonical(movieUrl(m) + (location.pathname.indexOf('/season-') !== -1 ? '/season-' + S.tvSeasonPage : '')); }
    setNoindex(!m && S.loaded);
    v.classList.remove('tpage');
    if (!S.loaded || !m) { v.style.minHeight = ''; S.titleDrawnId = null; }
    if (!S.loaded) { put(h('div', { class: 'wrapx' }, [h('div', { class: 'empty', text: 'Loading…' })])); return; }
    if (!m) { put(h('div', { class: 'wrapx' }, [h('div', { class: 'empty' }, ['This title isn’t in the catalogue. ', h('a', { href: '/', text: 'Back to home' })])])); return; }
    if (m.data._part && S.loadFull) S.loadFull(m); // the full story, trivia and interviews follow in a moment
    var d = m.data, rel = released(m), ott = isOtt(m);
    v.classList.add('tpage');
    // Badges: status (with the day count while it runs in theatres), then what's new or the release note.
    var live = d.section === 'In theatres' && rel && /^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate || '');
    var dayN = live ? Math.floor((new Date(today() + 'T00:00:00') - new Date(d.releaseDate + 'T00:00:00')) / 864e5) + 1 : 0;
    var tags = [h('span', { class: 'tag hot' + (live ? ' live' : ''), text: live && dayN <= 200 ? '● In theatres · day ' + dayN : statusLabel(m) })];
    // "Theatres only" would repeat the In theatres tag beside it, so it shows only when the status says something else.
    // Likewise "On Prime Video" beside a status that already says it ("Now on Prime Video", "TV show · on Prime Video",
    // "Released … · on Prime Video"), and "Now on OTT" beside "Now on OTT": the same news twice.
    var npl = npLabel(m), samePlace = function (a, b) { var p = String(a || '').toLowerCase().replace(/^\s*(now\s+)?on\s+/, '').trim(); return !!p && p !== String(a || '').toLowerCase().trim() && String(b || '').toLowerCase().indexOf('on ' + p) !== -1; };
    if (npl && !(nowPlayingOf(d) === 'theatres' && d.section === 'In theatres') && !samePlace(npl, tags[0].textContent)) tags.push(h('span', { class: 'tag np', text: npl }));
    if (d.published === false) tags.unshift(h('span', { class: 'tag', style: 'background:var(--danger);color:#0B0A0F', text: 'Not published · admins only' }));
    if (d.releaseNote) tags.push(h('span', { class: 'tag', text: d.releaseNote }));
    put(titleHero(m, tags));
    put(verdictStrip(m, rel));

    var items = vidItems(m), groups = vidGroups(m, items);
    var bo = boxOfficeBlock(m), boc = boCollBlock(m);
    var act = actionBlock(m, rel, ott);
    var side = h('aside', { class: 'tside', 'aria-label': 'Where to watch and details' }, [act, factsBlock(m), planBlock(m), triviaBlock(m), pollBlock(m), listsBlock(m), directorBlock(m), locationsBlock(m), awardsBlock(m)]);
    var vsecs = groups.map(function (g) { return keep && keep.id === g.id && keep._mid === m.id ? keep : vidSection(m, g, items); });
    // Fan videos (announcements, breakdowns, post-credit) sit below Reviews; the other video sections stay near the top.
    var fan = null; vsecs = vsecs.filter(function (s) { if (s && s.id === 'extras') { fan = s; return false; } return true; });
    if (fan) groups.forEach(function (g) { if (g.id === 'extras') fan._n = g.idx.length; });
    var seasons = isTv(m) ? seasonsBlock(m) : null;
    var story = storyBlock(m), cast = castBlock(m), reviews = rel ? reviewsBlock(m, rel) : null, news = newsBlock(m), critics = criticsBlock(m), questions = questionsBlock(m);
    var posters = postersBlock(m);
    if (reviews) { reviews.classList.remove('card'); reviews.classList.add('tsec'); }
    var more = pinFirst(S.movies.filter(function (x) { return x.data.section === d.section && x.id !== m.id; }).sort(function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); }), rowPins(d.section)).slice(0, 24);
    var r = rowSection('More ' + (isTv(m) ? 'TV shows' : d.section.toLowerCase().replace('on ott', 'on OTT')), more, actOpts);
    if (r) r.id = 'more';
    // Titles sharing cast or crew with this one: more shared people (top-billed weigh more) first, then newest.
    var ppl = {};
    (d.cast || []).forEach(function (c, i) { var k = personSlug(c.name); if (k && !(k in ppl)) ppl[k] = i < 4 ? 3 : CREW_RE.test(c.role || '') ? 2 : 1; });
    var byCrew = Object.keys(ppl).length ? S.movies.filter(function (x) { return x.id !== m.id; }).map(function (x) {
      var w = 0, seen = {};
      (x.data.cast || []).forEach(function (c) { var k = personSlug(c.name); if (k && ppl[k] && !seen[k]) { seen[k] = 1; w += ppl[k]; } });
      return { m: x, w: w };
    }).filter(function (o) { return o.w > 0; }).sort(function (a, b) { return b.w - a.w || (b.m.data.releaseDate || '').localeCompare(a.m.data.releaseDate || ''); }).slice(0, 20).map(function (o) { return o.m; }) : [];
    var rc = byCrew.length ? rowSection('More from Cast & Crew', byCrew, actOpts) : null;
    if (rc) rc.id = 'morecast';
    // 10 titles most like this one: shared genre words, same language, close release year. Skips titles already in the cast row.
    var gw = function (x) { return String(x.data.genre || '').toLowerCase().split(/[^a-z-]+/).filter(function (t) { return t.length > 2 && t !== 'and'; }); };
    var lang = function (x) { return String(x.data.languages || '').split(/[,;]/)[0].trim().toLowerCase(); };
    var myG = gw(m), myL = lang(m), myY = +(String(d.releaseDate || d.year || '').slice(0, 4)) || 0, inCrew = {};
    byCrew.forEach(function (x) { inCrew[x.id] = 1; });
    var similar = myG.length ? S.movies.filter(function (x) { return x.id !== m.id && !inCrew[x.id] && isTv(x) === isTv(m); }).map(function (x) {
      var g = gw(x), shared = myG.filter(function (t) { return g.indexOf(t) !== -1; }).length;
      var y = +(String(x.data.releaseDate || x.data.year || '').slice(0, 4)) || 0;
      return { m: x, shared: shared, w: shared * 3 + (lang(x) === myL ? 2 : 0) + (myY && y ? Math.max(0, 2 - Math.abs(myY - y) / 3) : 0) };
    }).filter(function (o) { return o.shared > 0; }).sort(function (a, b) { return b.w - a.w || (b.m.data.releaseDate || '').localeCompare(a.m.data.releaseDate || ''); }).slice(0, 10).map(function (o) { return o.m; }) : [];
    var rs = similar.length ? rowSection(inList(m.id) ? 'Because it’s on your list' : 'More like ' + d.title, similar, actOpts) : null;
    if (rs) rs.id = 'similar';
    var nRev = 0;
    Object.keys(S.reviews).forEach(function (uid) { var it = (S.reviews[uid].items || {})[m.id]; if (it && it.text) nRev++; });
    var nWatch = d.platform ? String(d.platform).split(/\s*[,/&]\s*|\s+and\s+/).filter(Boolean).length : 0;
    put(pageTabs([
      bo ? ['boxoffice', 'Box office', 0] : null
    // Tab labels are shorter than the section headings: "Interviews" and "Cast" fit the bar on a phone.
    ].concat(groups.filter(function (g) { return g.id !== 'extras'; }).map(function (g) { return [g.id, g.id === 'interviews' ? 'Interviews' : g.label, g.idx.length]; })).concat([
      seasons ? ['seasons', 'Episodes', 0] : null,
      posters ? ['posters', 'Posters', postersOf(m).length] : null,
      act ? ['watch', 'Where to watch', nWatch] : null,
      ['cast', 'Cast', 0],
      boc ? ['bocoll', 'Collections', 0] : null,
      reviews ? ['reviews', 'Reviews', nRev] : null,
      questions ? ['questions', 'Questions', 0] : null,
      critics ? ['critics', 'What critics said', (m.data.critics || []).length] : null,
      fan ? ['extras', 'Fan videos', fan._n || 0] : null,
      news ? ['news', 'News', 0] : null,
      rc || rs || r ? [(rs || rc || r).id, 'More like this', 0] : null
    ]).filter(Boolean)));
    // Main sections and the sidebar are direct children of the page, so a video playing in one of them stays put when the page redraws.
    put(side);
    put(seasons);
    put(bo);
    vsecs.forEach(put);
    put(posters);
    put(story); put(cast); put(boc); put(reviews); put(questions); put(critics); put(fan); put(news);
    if (rs) put(rs);
    if (rc) put(rc);
    if (r) put(r);
    put(fixRow({ m: m }));
    put(footer());
    S.titleDrawnId = m.id; v.style.minHeight = '';
    if (prevTitle === m.id && Math.abs(window.scrollY - sy) > 2) window.scrollTo(0, sy);
  }

  // Sticky section tabs on the title page; the tab for the section in view is marked current.
  function pageTabs(tabs) {
    var links = tabs.map(function (t) {
      return h('a', { class: 'ptab', href: '#' + t[0], on: { click: function (e) {
        var el = $(t[0]); if (!el) return; e.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (history.replaceState) history.replaceState(history.state, '', location.pathname + location.search + '#' + t[0]);
      } } }, [t[1], t[2] ? h('span', { class: 'n', text: ' ' + t[2] }) : null]);
    });
    var nav = h('nav', { class: 'ptabs', 'aria-label': 'On this page' }, links);
    if (S.tabSpy) window.removeEventListener('scroll', S.tabSpy);
    S.tabSpy = function () {
      if (!nav.isConnected) { window.removeEventListener('scroll', S.tabSpy); S.tabSpy = null; return; }
      // The current tab is the section that has scrolled furthest up past the bar, by its position on screen rather than
      // its place in the list: on phones the sections are reordered with CSS, so list order is not page order.
      var cur = 0, off = nav.getBoundingClientRect().height + 24, best = -Infinity;
      tabs.forEach(function (t, i) { var el = $(t[0]), y = el ? el.getBoundingClientRect().top - off : 1; if (y <= 0 && y > best) { best = y; cur = i; } });
      links.forEach(function (a, i) { if (i === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    };
    window.addEventListener('scroll', S.tabSpy, { passive: true });
    setTimeout(S.tabSpy, 0);
    return nav;
  }

  // Title page, wide screens: the right column follows you down once its last card has come into view, so the space
  // beside Cast & crew and Reviews isn't empty. It stops at the first full-width row (More titles, footer).
  var sidePin = { on: false, raf: 0 };
  function pinSide() {
    sidePin.raf = 0;
    var v = $('view-title'), side = v && v.querySelector('.tside');
    if (!side || S.route !== 'title') return;
    if (window.innerWidth <= 900) { if (side.style.transform) side.style.transform = ''; return; }
    var y = window.scrollY, cur = side._shift || 0, r = side.getBoundingClientRect(), top0 = r.top + y - cur, hgt = r.height;
    var bar = v.querySelector('.ptabs'), barH = bar ? bar.getBoundingClientRect().height : 0;
    var pinTop = Math.min(barH + 16, window.innerHeight - hgt - 16);
    var stop = v.querySelector(':scope > .sect, :scope > .fixrow, :scope > footer.ft');
    var limit = stop ? stop.getBoundingClientRect().top + y - 24 : Infinity;
    var shift = Math.max(0, Math.min(y + pinTop - top0, limit - hgt - top0));
    if (Math.abs(shift - cur) > 0.5) { side._shift = shift; side.style.transform = shift ? 'translateY(' + shift + 'px)' : ''; }
  }
  function pinSideSoon() { if (!sidePin.raf) sidePin.raf = requestAnimationFrame(pinSide); }
  if (!sidePin.on) { sidePin.on = true; window.addEventListener('scroll', pinSideSoon, { passive: true }); window.addEventListener('resize', pinSideSoon); }

  // Poster lightbox on the title page: tap the poster for a large view; tap, ×, or Esc to close.
  // Zoom works across the whole screen, like X/Twitter's image viewer: pinch or double-tap on phones,
  // wheel or double-click on desktop, drag to pan while zoomed. Double-tap or double-click again to zoom out. A tap while zoomed does nothing, so
  // panning never closes the viewer by accident.
  function openPosterZoom(m) {
    var url = artUrl(m, 'poster', 1000); if (!url) return;
    var prev = document.activeElement, box, img;
    var MAX = 6, s = 1, tx = 0, ty = 0, base = null;
    var pts = {}, g = null, lastTap = null, tapTimer = 0;
    function close() {
      if (!box) return; clearTimeout(tapTimer);
      document.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize);
      box.remove(); box = null; document.body.classList.remove('pz-open'); if (prev && prev.focus) prev.focus();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    function measure() { var t = img.style.transform; img.style.transform = 'none'; var r = img.getBoundingClientRect(); img.style.transform = t; base = { x: r.left, y: r.top, w: r.width, h: r.height }; }
    function onResize() { measure(); set(s, tx, ty, false); }
    // Keep at least part of the zoomed poster on screen: its edges may not cross the screen's centre.
    function clampT() {
      var cx = window.innerWidth / 2, cy = window.innerHeight / 2;
      tx = Math.min(cx - base.x, Math.max(cx - base.x - base.w * s, tx));
      ty = Math.min(cy - base.y, Math.max(cy - base.y - base.h * s, ty));
    }
    function set(ns, ntx, nty, anim) {
      s = ns; tx = ntx; ty = nty;
      if (s <= 1.001) { s = 1; tx = 0; ty = 0; } else clampT();
      img.style.transition = anim ? 'transform .22s ease' : 'none';
      img.style.transform = s === 1 ? '' : 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
      box.classList.toggle('zoomed', s > 1);
    }
    // Zoom to scale ns, keeping the screen point (px, py) fixed under the finger or cursor.
    function zoomAt(ns, px, py, anim) {
      ns = Math.max(1, Math.min(MAX, ns));
      var lx = (px - base.x - tx) / s, ly = (py - base.y - ty) / s;
      set(ns, px - base.x - lx * ns, py - base.y - ly * ns, anim);
    }
    function two() { var k = Object.keys(pts); return [pts[k[0]], pts[k[1]]]; }
    function startGesture() {
      var k = Object.keys(pts);
      if (k.length >= 2) {
        var p = two(), mx = (p[0].x + p[1].x) / 2, my = (p[0].y + p[1].y) / 2;
        g = { type: 'pinch', s0: s, d0: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, lx: (mx - base.x - tx) / s, ly: (my - base.y - ty) / s, moved: true };
      } else if (k.length === 1) {
        var q = pts[k[0]];
        g = { type: 'pan', x0: q.x, y0: q.y, tx0: tx, ty0: ty, t0: Date.now(), moved: g ? g.moved : false };
      } else g = null;
    }
    function down(e) {
      if (e.target === x) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      box.setPointerCapture && box.setPointerCapture(e.pointerId);
      var fresh = !Object.keys(pts).length;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (fresh) g = null;
      startGesture();
      if (fresh) g.moved = false;
    }
    function move(e) {
      if (!pts[e.pointerId] || !g) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (g.type === 'pinch' && Object.keys(pts).length >= 2) {
        var p = two(), mx = (p[0].x + p[1].x) / 2, my = (p[0].y + p[1].y) / 2;
        var ns = Math.max(0.85, Math.min(MAX, g.s0 * Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / g.d0));
        // Below 1x, show the shrink while the fingers are down; it springs back on release.
        s = ns; tx = mx - base.x - g.lx * ns; ty = my - base.y - g.ly * ns;
        if (ns > 1) clampT();
        img.style.transition = 'none';
        img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
        box.classList.toggle('zoomed', s > 1);
      } else if (g.type === 'pan') {
        var dx = e.clientX - g.x0, dy = e.clientY - g.y0;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) g.moved = true;
        if (s > 1) set(s, g.tx0 + dx, g.ty0 + dy, false);
      }
    }
    function up(e) {
      if (!pts[e.pointerId]) return;
      var wasTap = g && g.type === 'pan' && !g.moved && Date.now() - g.t0 < 350 && Object.keys(pts).length === 1;
      delete pts[e.pointerId];
      if (Object.keys(pts).length) { startGesture(); return; }
      g = null;
      if (s < 1) set(1, 0, 0, true);
      if (!wasTap) return;
      var now = Date.now(), cx = e.clientX, cy = e.clientY;
      if (lastTap && now - lastTap.t < 300 && Math.hypot(cx - lastTap.x, cy - lastTap.y) < 30) {
        clearTimeout(tapTimer); lastTap = null;
        if (s > 1) set(1, 0, 0, true); else zoomAt(2.5, cx, cy, true);
        return;
      }
      lastTap = { t: now, x: cx, y: cy };
      // Wait briefly to tell a single tap (close) from the first half of a double tap (zoom).
      clearTimeout(tapTimer);
      tapTimer = setTimeout(function () { lastTap = null; if (s === 1) close(); }, 300);
    }
    function cancel(e) { delete pts[e.pointerId]; if (!Object.keys(pts).length) { g = null; if (s < 1) set(1, 0, 0, true); } }
    function wheel(e) { e.preventDefault(); zoomAt(s * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY, false); }
    var x = h('button', { type: 'button', class: 'pz-x', 'aria-label': 'Close', text: '×', on: { click: function (e) { e.stopPropagation(); close(); } } });
    img = h('div', { class: 'pz-img', role: 'img', 'aria-label': m.data.title + ' poster', style: 'background-image:url("' + url.replace(/"/g, '%22') + '")' }, [h('span', { class: 'pz-wm', 'aria-hidden': 'true', text: 'moodnflix.com' })]);
    box = h('div', { class: 'pz pz-zoom', role: 'dialog', 'aria-modal': 'true', 'aria-label': m.data.title + ' poster', on: { contextmenu: function (e) { e.preventDefault(); } } }, [img, x]);
    box.addEventListener('pointerdown', down);
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', cancel);
    box.addEventListener('wheel', wheel, { passive: false });
    // iOS Safari fires its own gesture events for pinches; stop them so the page itself never zooms.
    ['gesturestart', 'gesturechange'].forEach(function (t) { box.addEventListener(t, function (e) { e.preventDefault(); }); });
    document.body.appendChild(box); document.body.classList.add('pz-open'); document.addEventListener('keydown', onKey); window.addEventListener('resize', onResize);
    measure(); x.focus();
  }
  // The title page's picture on phones (design board 21d): the banner alone, cropped 2:3 around what matters in it, or
  // the whole picture slid to the focus set in Admin (Phone crop). Elsewhere, and for pictures not on Cloudinary, as before.
  function titleBg(m) {
    var u = safeUrl(m.data.bannerUrl || ''), f = PHONE ? heroFocus(m) : null;
    if (!PHONE || !u || cld(u, 800) === u) return art(m, 'banner', 1920);
    if (f) return 'background-image:url("' + cld(u, 1600).replace(/"/g, '%22') + '");background-position:' + f.x + '% ' + f.y + '%';
    return 'background-image:url("' + cld(u, bannerW(1920), 'ar_2:3').replace(/"/g, '%22') + '");background-position:center';
  }
  function titleHero(m, tags) {
    var d = m.data, clip = safeUrl(d.trailerFileUrl);
    var playing = !!(S.tplay && S.tplay.id === m.id && clip);
    if (playing && S.tpNode && S.tpNode._mid === m.id) {
      if (!S.tplay.paused && S.tpVideo) setTimeout(function () { safePlay(S.tpVideo); }, 0);
      return S.tpNode;
    }
    var video = null;
    if (playing) {
      video = h('video', { class: 'fv', src: clip, autoplay: true, playsinline: true, preload: 'auto' });
      video.muted = !!S.tplay.muted;
      video.setAttribute('aria-label', d.title + ' trailer');
      video.addEventListener('ended', stopTitleTrailer);
      video.addEventListener('timeupdate', function () { var p = document.getElementById('tProg'); if (p && video.duration) p.style.width = (100 * video.currentTime / video.duration) + '%'; });
      video.addEventListener('error', function () { toast('This clip couldn’t play.'); stopTitleTrailer(); });
    }
    var playBtn = playing
      ? h('button', { type: 'button', class: 'btn lg primary', id: 'tPlay', on: { click: toggleTitlePause } }, ['❚❚  Pause'])
      : clip ? h('button', { type: 'button', class: 'btn lg primary', on: { click: function () { startTitleTrailer(m.id); } } }, ['▶  Watch trailer'])
      : vidItems(m).some(function (x) { return x.yt && x.cat !== 'extras' && x.cat !== 'interviews'; }) ? h('button', { type: 'button', class: 'btn lg primary', on: { click: function () { var it = vidItems(m), k = -1; it.some(function (x, i) { if (x.yt && x.cat === 'trailers') { k = i; return true; } }); if (k < 0) it.some(function (x, i) { if (x.yt && x.cat !== 'extras' && x.cat !== 'interviews') { k = i; return true; } }); playVid(m.id, k, true); } } }, ['▶  Watch trailer'])
      : trailerBtn(m);
    var backTo = function (cls, label) {
      var f = S.titleFrom;
      return h('a', { class: cls, href: f ? f.path : '/', 'aria-label': cls === 'tpback' ? (label || 'Back') : null, style: cls === 'tback' ? 'color:var(--muted);font-weight:600;font-size:14px;text-decoration:none' : null, text: label,
        on: { click: function (e) {
          if (!f || !f.pushed || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault(); e.stopPropagation(); history.back(); // back through history, so the page comes back where it was
        } } });
    };
    var node = h('section', { class: 'tp art' + (playing ? ' playing' : ''), style: titleBg(m) }, [
      video,
      h('div', { class: 'shade' }),
      playing ? null : (function () { var b = backTo('tpback', '←'); b.setAttribute('aria-label', backLabel(S.titleFrom)); return b; })(),
      playing ? h('button', { type: 'button', class: 'vclose', 'aria-label': 'Close trailer', text: '×', on: { click: stopTitleTrailer } }) : null,
      playing ? miniBtn('btn small tp-mini', function () { var t = video ? video.currentTime : 0, cx = vidItems(m).filter(function (x) { return x.clip === clip; })[0]; stopTitleTrailer(); toMini(m, cx || { clip: clip, title: 'Trailer', kind: 'Trailer', cat: 'trailers' }, t); }) : null,
      playing ? h('div', { class: 'vprog', 'aria-hidden': 'true' }, [h('span', { id: 'tProg' })]) : null,
      h('div', { class: 'in' }, [
        artUrl(m, 'poster', 480) ? h('button', { type: 'button', class: 'poster art zoomable', style: art(m, 'poster', 480), 'aria-label': 'View ' + d.title + ' poster larger', on: { click: function () { openPosterZoom(m); } } }) : h('div', { class: 'poster art', style: art(m, 'poster', 480), role: 'img', 'aria-label': d.title + ' poster' }),
        h('div', { class: 'txt' }, [
          backTo('tback', '← ' + backLabel(S.titleFrom)),
          h('div', { class: 'tags' }, tags),
          h('h1', { class: 'display ttl', style: 'font-size:clamp(44px,6vw,84px)', text: d.title }),
          d.subtitle ? h('div', { class: 'display sbt', style: 'font-size:clamp(24px,3vw,36px);color:#D9D5DF', text: d.subtitle }) : null,
          (function () {
            // Dubbed languages: in full on wider screens; on phones the first two and a count ("Also in Hindi, Tamil +3"),
            // the full list being under Details further down.
            var dl = dubLangs(d), dub = dl.length ? (dl.length > 2 ? h('span', {}, [h('span', { class: 'dubfull', text: 'Also dubbed in ' + dl.join(', ') }), h('span', { class: 'dubshort', title: 'Dubbed in ' + dl.join(', '), text: 'Also in ' + dl.slice(0, 2).join(', ') + ' +' + (dl.length - 2) })]) : 'Also dubbed in ' + dl.join(', ')) : '';
            var y = String(d.releaseDate || '').slice(0, 4), tss = isTv(m) ? tvSeasons(m).filter(function (x) { return seasonState(x) !== 'soon'; }) : [], teps = tss.reduce(function (a, x) { return a + epCount(x); }, 0);
            var sinfo = tss.length > 1 ? tss.length + ' seasons' + (teps ? ' · ' + teps + ' episodes' : '') : tss.length && teps ? (isLimited(m) ? 'Limited series · ' : '') + teps + ' episodes' : '';
            var bits = [isTv(m) ? tvYears(d) : y, sinfo, origLangs(d).join(', '), dub, d.genre, isTv(m) && tss.length ? '' : d.runtime].filter(Boolean);
            var line = []; bits.forEach(function (b, i) { if (i) line.push(' · '); line.push(b); });
            return bits.length || d.certificate ? h('p', { class: 'tmeta' }, [h('span', {}, line), d.certificate ? h('span', { class: 'cert', text: d.certificate }) : null]) : null;
          })(),
          isTv(m) ? h('div', { class: 'srtop' }, seriesTop(m) || []) : null,
          heroLine(d) ? h('p', { class: 'lede hook' }, [heroLine(d), heroLine(d) !== String(d.synopsis || '').trim() && String(d.synopsis || '').trim() ? ' ' : null, heroLine(d) !== String(d.synopsis || '').trim() && String(d.synopsis || '').trim() ? h('a', { class: 'hook-more', href: '#about', text: 'Read full story', on: { click: function (e) { var t = document.getElementById('about'); if (t) { e.preventDefault(); t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } } }) : null]) : null,
          // Phones (design 21d): the whole story here, three lines with More to open it in place; the Story section
          // further down is hidden there (app.css). Wider screens keep the one-line hook above.
          (function () {
            var syn = String(d.synopsis || '').trim(); if (!syn) return null;
            var p = h('p', { class: 'lede tstory', id: 'tstory', text: syn });
            if (syn.length <= 140) return h('div', { class: 'tstorywrap' }, [p]);
            var more = h('button', { type: 'button', class: 'tstorymore', 'aria-expanded': 'false', 'aria-controls': 'tstory', text: 'More', on: { click: function () {
              var open = p.classList.toggle('open'); more.textContent = open ? 'Less' : 'More'; more.setAttribute('aria-expanded', String(open));
            } } });
            return h('div', { class: 'tstorywrap' }, [p, more]);
          })(),
          srcCredit(d),
          h('div', { class: 'acts2' + (isTv(m) && seriesMainBtn(m) ? ' sracts' : '') }, [
            isTv(m) && !playing && seriesMainBtn(m) ? seriesMainBtn(m) : playBtn,
            isTv(m) && !playing && seriesMainBtn(m) && playBtn ? (function () { var b = playBtn.cloneNode(true); b.className = 'btn lg glass srtrail'; b.setAttribute('aria-label', 'Trailer'); b.textContent = '▶  Trailer'; b.disabled = !!playBtn.disabled; b.addEventListener('click', function () { playBtn.click(); }); return b; })() : null,
            playing ? h('button', { type: 'button', class: 'roundadd', id: 'tMute', 'aria-label': S.tplay.muted ? 'Unmute' : 'Mute', text: S.tplay.muted ? '🔇' : '🔊', on: { click: toggleTitleMute } }) : null,
            listBtn(m),
            (isTv(m) && !playing && tvSeasons(m).length ? seriesSmallBtns(m) : [])[0] || null,
            (isTv(m) && !playing && tvSeasons(m).length ? seriesSmallBtns(m) : [])[1] || null,
            playing ? null : h('button', { type: 'button', class: 'btn lg glass sharebtn', 'aria-label': 'Share', on: { click: function () { trk('share', { content_type: 'title', title_id: m.id, method: 'copy_link' }); copyText(shareText(m), 'Copied a link-ready message'); } } }, [h('span', { class: 'mob' }, [icon('share', 18)]), h('span', { class: 'lbl', text: 'Share' })])
          ])
        ])
      ])
    ]);
    // Series: "Start from Season 1" under the buttons, when the main button points at a later season.
    var acts = node.querySelector('.acts2.sracts');
    if (acts && isTv(m)) {
      var ss1 = tvSeasons(m), nx1 = seriesNext(m, ss1), w1 = ss1.length > 1 && nx1 && nx1.s > 1 && !lastSeen(m) ? seasonWhere(m, ss1[0].n)[0] : null;
      if (w1) acts.parentNode.insertBefore(w1.url ? h('a', { class: 'srstart', href: w1.url, target: '_blank', rel: 'noopener', text: 'Start from Season 1' + (w1.platform !== (seasonWhere(m, nx1.s)[0] || {}).platform ? ' on ' + w1.platform : '') })
        : h('a', { class: 'srstart', href: '#seasons', text: 'Start from Season 1' }), acts.nextSibling);
    }
    node._mid = m.id;
    S.tpNode = playing ? node : null; S.tpVideo = video;
    if (video) setTimeout(function () { safePlay(video, function () { video.muted = true; S.tplay.muted = true; safePlay(video); var b = document.getElementById('tMute'); if (b) { b.textContent = '🔇'; b.setAttribute('aria-label', 'Unmute'); } }); }, 0);
    return node;
  }
  function startTitleTrailer(id) {
    if (miniOn()) { var mm = S.byId[id]; if (mm) { toMini(mm, vidItems(mm).filter(function (x) { return x.clip; })[0] || heroYt(mm)); return; } }
    if (S.play) stopTrailer();
    S.tplay = { id: id, muted: false, paused: false }; S.tpNode = null; render(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function stopTitleTrailer() { if (S.tpVideo) { try { S.tpVideo.pause(); } catch (e) {} } S.tplay = null; S.tpNode = null; S.tpVideo = null; render(true); }
  function toggleTitlePause() {
    var vd = S.tpVideo, b = document.getElementById('tPlay'); if (!vd || !S.tplay) return;
    if (vd.paused) { safePlay(vd); S.tplay.paused = false; if (b) b.textContent = '❚❚  Pause'; }
    else { try { vd.pause(); } catch (e) {} S.tplay.paused = true; if (b) b.textContent = '▶  Resume'; }
  }
  function toggleTitleMute() {
    var vd = S.tpVideo, b = document.getElementById('tMute'); if (!vd || !S.tplay) return;
    vd.muted = !vd.muted; S.tplay.muted = vd.muted;
    if (b) { b.textContent = vd.muted ? '🔇' : '🔊'; b.setAttribute('aria-label', vd.muted ? 'Unmute' : 'Mute'); }
  }
  function d0(m) { return m.data || {}; }
  // Critic scores read off the title's Wikipedia article (scripts/import/wikipedia-critics.js). Scores, mastheads and
  // a link to the review — never the review's words, which belong to the publication and not to Wikipedia. And
  // deliberately not averaged into a headline: the one score on this page is the audience's.
  function criticsBlock(m) {
    var rows = (m.data.critics || []).filter(function (c) { return c && c.pub && isFinite(+c.score) && +c.max > 0 && +c.score <= +c.max; });
    if (!rows.length) return null;
    var art = String(m.data.criticsWiki || '').trim();
    var sec = h('section', { class: 'tsec', id: 'critics', 'aria-labelledby': 'h-cr' }, [
      h('h2', { id: 'h-cr', text: 'What critics said' }),
      h('p', { class: 'note', text: n(rows.length, 'score', 'scores') + ' from the press, as each publication gave it. Not averaged — the score on this page is yours.' }),
      h('ul', { class: 'crlist' }, rows.map(function (c) {
        var pct = Math.max(0, Math.min(100, Math.round(100 * +c.score / +c.max))), url = safeUrl(c.url);
        return h('li', {}, [
          url ? h('a', { class: 'crpub', href: url, target: '_blank', rel: 'noopener nofollow', text: c.pub })
            : h('span', { class: 'crpub', text: c.pub }),
          h('span', { class: 'crbar', 'aria-hidden': 'true' }, [h('i', { style: 'width:' + pct + '%' })]),
          h('span', { class: 'crsc', text: String(+c.score) + '/' + String(+c.max) })
        ]);
      }))
    ]);
    if (art) sec.appendChild(h('p', { class: 'note crsrc' }, ['Scores collected from the Wikipedia article ',
      h('a', { href: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(art.replace(/ /g, '_')), target: '_blank', rel: 'noopener', text: art }),
      /^\d{4}-\d{2}-\d{2}$/.test(m.data.criticsAt || '') ? ' on ' + fmtDate(m.data.criticsAt, true) + '.' : '.']));
    return sec;
  }
  // ---------- Questions about a film (design board "Buzz, step one: questions about the film") ----------
  // People ask before they book ("Worth it in theatres?", "OK for kids?") and people who have seen it answer. Asking
  // needs a real account; answering does not: an anonymous visitor's answer shows as "Anonymous", and because signing in
  // keeps the same account, their name then appears on everything they posted. Answering a released title asks for a
  // verdict first, so every answer carries its weight and adds to the score. Reported answers stay up until reviewed in
  // Admin > Questions; an anonymous answer with a link or a phone number waits for review before it appears (the same
  // test is in firestore.rules). The team seeds questions and answers on big releases, always labelled as the team.
  var QA_LINK = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|in|net|org|io|co|ly|me|xyz|info|app|link)([\/\s]|$)|[0-9][0-9 ()+-]{8,}[0-9])/i;
  function qaCommon(m) {
    if (isTv(m)) return ['Worth starting?', 'OK to watch with family?', 'Does it get better after episode 1?', 'Slow in parts?'];
    if (bigScreen(m)) return ['Worth it in theatres?', 'OK to watch with kids?', 'Is there a scene after the credits?', 'How are the songs?', 'Slow in parts?'];
    return ['Worth the watch?', 'OK to watch with family?', 'How are the songs?', 'Slow in parts?'];
  }
  function qaId(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  // One title's questions and answers at a time, kept live; the helpful marks are everyone's, loaded once.
  function qaWatch(m) {
    if (!S.db) return null;
    if (!S.helpfulOn) {
      S.helpfulOn = true; S.helpful = S.helpful || {};
      S.db.collection('helpful').onSnapshot(function (snap) {
        var all = {}; snap.docs.forEach(function (x) { all[x.id] = x.data() || {}; });
        if (S.uid && S.helpful[S.uid] && !all[S.uid]) all[S.uid] = S.helpful[S.uid];
        S.helpful = all; qaRedraw();
      }, function () {});
    }
    if (S.qa && S.qa.mid === m.id) { S.qa.m = m; return S.qa; }
    if (S.qa) S.qa.unsub.forEach(function (f) { try { f(); } catch (e) {} });
    var st = S.qa = { mid: m.id, m: m, qs: [], as: [], mine: [], unsub: [], ready: 0, err: false };
    var rows = function (snap) { return snap.docs.map(function (x) { return { id: x.id, d: x.data() || {} }; }); };
    var done = function () { if (S.qa === st) qaRedraw(); };
    var fail = function () { st.err = true; done(); };
    st.unsub.push(S.db.collection('questions').where('mid', '==', m.id).where('status', '==', 'live').onSnapshot(function (s) { st.qs = rows(s); st.ready |= 1; done(); }, fail));
    st.unsub.push(S.db.collection('answers').where('mid', '==', m.id).where('status', '==', 'live').onSnapshot(function (s) { st.as = rows(s); st.ready |= 2; done(); }, fail));
    if (S.uid) st.unsub.push(S.db.collection('answers').where('mid', '==', m.id).where('uid', '==', S.uid).onSnapshot(function (s) { st.mine = rows(s); done(); }, function () {}));
    return st;
  }
  // Redraws only this section. Not while someone is typing in it: the redraw waits until they leave the box.
  function qaRedraw(force) {
    var el = document.getElementById('questions'), st = S.qa;
    if (!el || !st || !st.m) return;
    var a = document.activeElement;
    if (!force && a && el.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName)) { S.qaLater = true; return; }
    S.qaLater = false;
    var nb = questionsBlock(st.m);
    if (nb) { el.replaceWith(nb); fillNames(); } else el.remove();
  }
  function helpfulN(aid) { var n = 0; Object.keys(S.helpful || {}).forEach(function (u) { if (((S.helpful[u] || {}).items || {})[aid]) n++; }); return n; }
  function iFoundHelpful(aid) { return !!(S.uid && S.helpful && S.helpful[S.uid] && (S.helpful[S.uid].items || {})[aid]); }
  function toggleHelpful(aid) {
    if (!needUser()) return;
    var cur = clone(S.helpful[S.uid] || { items: {} }); cur.items = cur.items || {};
    if (cur.items[aid]) delete cur.items[aid]; else cur.items[aid] = true;
    cur.at = new Date().toISOString(); S.helpful[S.uid] = cur; qaRedraw(true);
    S.db.doc('helpful/' + S.uid).set(cur).catch(function () { toast('Couldn’t save. Try again.'); });
  }
  function askQuestion(m, text, team) {
    text = String(text || '').trim().replace(/\s+/g, ' ');
    if (!S.canEdit && !namedUser(function () {}, 'Sign in to ask a question')) return;
    if (text.length < 3) { toast('Write a question first.'); return; }
    var st = S.qa; if (!st) return;
    var same = st.qs.filter(function (q) { return String(q.d.text).toLowerCase() === text.toLowerCase(); })[0];
    if (same) { S.qaOpen[same.id] = true; S.qaAsk = ''; qaRedraw(true); toast('Already asked. Add your answer below.'); return; }
    var id = qaId('q'), doc = { mid: m.id, text: text.slice(0, 200), uid: S.uid, at: new Date().toISOString(), status: 'live' };
    if (team && S.canEdit) doc.team = true;
    st.qs.push({ id: id, d: doc }); S.qaAsk = ''; S.qaAskText = ''; qaRedraw(true);
    trk('question_asked', { title_id: m.id, team: !!doc.team });
    guard(S.db.doc('questions/' + id).set(doc), 'Question posted');
  }
  function postAnswer(m, q) {
    var dr = S.qaDraft[q.id] || {}, text = String(dr.text || '').trim(), team = !!(dr.team && S.canEdit);
    if (!S.uid) { needUser(); return; }
    if (text.length < 2) { toast('Write your answer first.'); return; }
    if (!team && released(m) && !myVerdict(m.id)) { toast('Pick your verdict first.'); return; }
    tallyAction();
    var held = !!S.anon && QA_LINK.test(text);
    var id = qaId('a'), doc = { qid: q.id, mid: m.id, text: text.slice(0, 1000), uid: S.uid, at: new Date().toISOString(), spoiler: !!dr.spoiler, status: held ? 'held' : 'live' };
    if (team) doc.team = true;
    var st = S.qa; (held ? st.mine : st.as).push({ id: id, d: doc });
    delete S.qaDraft[q.id]; S.qaAnswering = ''; S.qaOpen[q.id] = true; qaRedraw(true);
    trk('question_answered', { title_id: m.id, held: held, team: team });
    guard(S.db.doc('answers/' + id).set(doc), held ? 'Thanks. Your answer will appear once it’s been reviewed.' : 'Answer posted');
  }
  function reportQA(kind, it) {
    if (!needUser()) return;
    S.db.doc('reports/' + it.id + '_' + S.uid).set({ kind: kind, id: it.id, mid: it.d.mid, uid: S.uid, at: new Date().toISOString() })
      .then(function () { toast('Thanks. We’ll review it.'); }, function () { toast('Already reported. We’ll review it.'); });
  }
  function deleteMyAnswer(a) {
    var st = S.qa; if (!st) return;
    st.as = st.as.filter(function (x) { return x.id !== a.id; }); st.mine = st.mine.filter(function (x) { return x.id !== a.id; }); qaRedraw(true);
    guard(S.db.doc('answers/' + a.id).delete(), 'Answer deleted');
  }
  function qaAnswerEl(m, a) {
    var d = a.d, team = !!d.team, vv = !team && S.verdicts[d.uid] && (S.verdicts[d.uid].v || {})[m.id];
    var lab = vv ? vset(m).filter(function (x) { return x[0] === vv; })[0] : null;
    var hidden = d.spoiler && !S.spoilerShown['a' + a.id], mineA = d.uid === S.uid, n = helpfulN(a.id), on = iFoundHelpful(a.id);
    return h('div', { class: 'qa-a' }, [
      h('div', { class: 'qa-who' }, team ? [h('span', { class: 'qa-team', 'aria-hidden': 'true', text: 'M' }), h('span', { text: 'MoodnFlix' }), h('span', { class: 'qa-tag', text: 'FROM THE TEAM' })]
        : [avatarEl(d.uid, 28), personEl(d.uid, '', 'Anonymous'), lab ? h('span', { class: 'vtag', style: 'background:' + VCOL[vv], text: lab[1].toUpperCase() }) : null,
          d.status === 'held' ? h('span', { class: 'miss', text: 'WAITING FOR REVIEW' }) : null, d.spoiler ? h('span', { class: 'miss', text: 'SPOILER' }) : null]),
      h('p', { class: 'qa-t' + (hidden ? ' spoil' : ''), text: d.text }),
      hidden ? h('button', { type: 'button', class: 'btn small ghost', style: 'align-self:flex-start', text: 'Show spoiler', on: { click: function () { S.spoilerShown['a' + a.id] = true; qaRedraw(true); } } }) : null,
      d.status === 'held' ? null : h('div', { class: 'qa-foot' }, [
        h('button', { type: 'button', class: 'btn small qa-btn', 'aria-pressed': String(on), 'aria-label': 'Helpful' + (n ? ', ' + n : ''), on: { click: function () { toggleHelpful(a.id); } } }, [icon('thumb', 14), 'Helpful' + (n ? ' ' + n : '')]),
        h('span', { class: 'sp' }),
        mineA ? h('button', { type: 'button', class: 'btn small ghost', text: 'Delete', on: { click: function () { deleteMyAnswer(a); } } })
          : h('button', { type: 'button', class: 'btn small ghost', text: 'Report', on: { click: function () { reportQA('answer', a); } } })
      ])
    ]);
  }
  function qaForm(m, q) {
    var dr = S.qaDraft[q.id] || (S.qaDraft[q.id] = { text: '', spoiler: false, team: false });
    var needV = !dr.team && released(m) && !myVerdict(m.id);
    var ta = h('textarea', { rows: 3, maxLength: 1000, placeholder: 'What would you tell a friend?', 'aria-label': 'Your answer' });
    ta.value = dr.text;
    ta.addEventListener('input', function () { dr.text = ta.value; });
    ta.addEventListener('blur', function () { if (S.qaLater) setTimeout(function () { qaRedraw(); }, 0); });
    var sp = h('input', { type: 'checkbox', checked: !!dr.spoiler, style: 'width:18px;height:18px;accent-color:var(--accent)' });
    sp.addEventListener('change', function () { dr.spoiler = sp.checked; });
    var tm = S.canEdit ? h('input', { type: 'checkbox', checked: !!dr.team, style: 'width:18px;height:18px;accent-color:var(--accent)' }) : null;
    if (tm) tm.addEventListener('change', function () { dr.team = tm.checked; qaRedraw(true); });
    return h('div', { class: 'qa-form' }, [
      needV ? h('p', { class: 'qa-lbl', text: 'First, your verdict' }) : null,
      needV ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Your verdict' }, vset(m).map(function (x) {
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', text: x[1], on: { click: function () { setVerdict(m.id, x[0]); qaRedraw(true); } } });
      })) : null,
      ta,
      h('label', { class: 'qa-chk' }, [sp, 'Contains spoilers']),
      tm ? h('label', { class: 'qa-chk' }, [tm, 'Post as the MoodnFlix team']) : null,
      S.anon && !dr.team ? h('p', { class: 'note', style: 'margin:0' }, ['Posting as Anonymous. ', h('a', { href: '#', text: 'Sign in', on: { click: function (e) { e.preventDefault(); if (window.reelSignIn) window.reelSignIn('Sign in to show your name on your answers'); } } }), ' to show your name, here and on everything you’ve posted.']) : null,
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [
        h('button', { type: 'button', class: 'btn primary', text: 'Post answer', on: { click: function () { postAnswer(m, q); } } }),
        h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', on: { click: function () { S.qaAnswering = ''; qaRedraw(true); } } })
      ])
    ]);
  }
  function questionsBlock(m) {
    var st = qaWatch(m); if (!st || st.err) return null;
    S.qaOpen = S.qaOpen || {}; S.qaDraft = S.qaDraft || {};
    var t = m.data.title, ready = (st.ready & 3) === 3;
    var byQ = {}, seen = {};
    st.as.concat(st.mine.filter(function (x) { return x.d.status === 'held'; })).forEach(function (a) {
      if (seen[a.id]) return; seen[a.id] = 1; (byQ[a.d.qid] = byQ[a.d.qid] || []).push(a);
    });
    var rank = function (a) { return helpfulN(a.id) * 10 + (a.d.team ? 5 : 0); };
    var qs = st.qs.slice().sort(function (a, b) {
      var na = (byQ[a.id] || []).length ? 1 : 0, nb = (byQ[b.id] || []).length ? 1 : 0;
      return nb - na || (b.d.team ? 1 : 0) - (a.d.team ? 1 : 0) || String(b.d.at).localeCompare(String(a.d.at));
    });
    var sec = h('section', { class: 'tsec', id: 'questions', 'aria-labelledby': 'h-qa' }, [
      h('div', { class: 'tsec-h' }, [h('h2', { id: 'h-qa' }, ['Questions about ' + t, ' ', seeN() && qs.length ? h('span', { class: 'cnt', text: String(qs.length) }) : null])]),
      h('p', { class: 'note', style: 'margin:0;font-size:14px;color:var(--muted)', text: released(m) ? 'Ask before you watch. Answers come from people who have given ' + t + ' a verdict.' : 'Ask before it’s out. People who have seen it can answer once it releases.' })
    ]);
    if (!ready) { sec.appendChild(h('div', { class: 'note', text: 'Loading questions…' })); return sec; }
    // Asking: a box for your own question, or one tap on a common one.
    var asking = S.qaAsk === m.id, askTeam = !!S.qaAskTeam;
    var askBox = function () {
      var ta = h('textarea', { rows: 2, maxLength: 200, placeholder: 'What do you want to know about ' + t + '?', 'aria-label': 'Your question' });
      ta.value = S.qaAskText || '';
      ta.addEventListener('input', function () { S.qaAskText = ta.value; });
      ta.addEventListener('blur', function () { if (S.qaLater) setTimeout(function () { qaRedraw(); }, 0); });
      var tm = S.canEdit ? h('input', { type: 'checkbox', checked: askTeam, style: 'width:18px;height:18px;accent-color:var(--accent)' }) : null;
      if (tm) tm.addEventListener('change', function () { S.qaAskTeam = tm.checked; });
      return h('div', { class: 'qa-form', style: 'border-top:0;padding-top:0' }, [ta, tm ? h('label', { class: 'qa-chk' }, [tm, 'Ask as the MoodnFlix team']) : null,
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [
          h('button', { type: 'button', class: 'btn primary', text: 'Post question', on: { click: function () { askQuestion(m, S.qaAskText, S.qaAskTeam); } } }),
          h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', on: { click: function () { S.qaAsk = ''; qaRedraw(true); } } })])]);
    };
    var openAsk = function () { if (!S.canEdit && !namedUser(function () {}, 'Sign in to ask a question')) return; S.qaAsk = m.id; qaRedraw(true); };
    var asked = {}; qs.forEach(function (q) { asked[String(q.d.text).toLowerCase()] = 1; });
    var common = qaCommon(m).filter(function (x) { return !asked[x.toLowerCase()]; });
    if (!qs.length) {
      sec.appendChild(h('div', { class: 'qa-empty' }, [
        h('b', { text: 'No questions yet' }),
        h('p', { class: 'note', style: 'margin:0;font-size:13px', text: 'Tap one to ask it, or write your own.' }),
        h('div', { class: 'chips' }, common.map(function (x) { return h('button', { type: 'button', class: 'chip', text: x, on: { click: function () { askQuestion(m, x, false); } } }); })),
        asking ? askBox() : h('div', {}, [h('button', { type: 'button', class: 'btn primary small', text: 'Ask your own', on: { click: openAsk } })])
      ]));
      return sec;
    }
    sec.appendChild(asking ? askBox() : h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, [
      h('button', { type: 'button', class: 'btn primary', text: 'Ask a question', on: { click: openAsk } })]));
    sec.appendChild(h('div', { class: 'qa-list' }, qs.map(function (q) {
      var all = (byQ[q.id] || []).slice().sort(function (a, b) { return rank(b) - rank(a) || String(b.d.at).localeCompare(String(a.d.at)); });
      var open = !!S.qaOpen[q.id], answering = S.qaAnswering === q.id, show = open ? all : all.slice(0, 1);
      var kids = [h('p', { class: 'qa-q', text: q.d.text })];
      if (q.d.team) kids.push(h('div', { class: 'qa-who' }, [h('span', { class: 'qa-team', 'aria-hidden': 'true', text: 'M' }), h('span', { text: 'Asked by MoodnFlix' })]));
      if (!all.length) kids.push(h('p', { class: 'note', style: 'margin:0;font-size:13px', text: 'No answers yet.' }));
      show.forEach(function (a) { kids.push(qaAnswerEl(m, a)); });
      if (answering) kids.push(qaForm(m, q));
      kids.push(h('div', { class: 'qa-foot' }, [
        all.length > 1 ? h('button', { type: 'button', class: 'btn small ghost', text: open ? 'Show fewer' : 'See all ' + all.length + ' answers', on: { click: function () { S.qaOpen[q.id] = !open; qaRedraw(true); } } }) : null,
        h('span', { class: 'sp' }),
        answering ? null : h('button', { type: 'button', class: 'btn small', text: all.length ? 'Answer' : 'I’ve seen it, answer', on: { click: function () { if (!S.uid && !needUser()) return; S.qaAnswering = q.id; qaRedraw(true); } } }),
        q.d.uid === S.uid || q.d.team ? null : h('button', { type: 'button', class: 'btn small ghost', text: 'Report', on: { click: function () { reportQA('question', q); } } })
      ]));
      return h('article', { class: 'qa' }, kids);
    })));
    if (common.length) sec.appendChild(h('div', { class: 'qa-more' }, [h('span', { class: 'note', text: 'Others ask: ' })].concat(common.slice(0, 3).map(function (x) {
      return h('button', { type: 'button', class: 'chip', text: x, on: { click: function () { askQuestion(m, x, false); } } });
    }))));
    return sec;
  }
  function reviewsBlock(m, rel) {
    var box = h('section', { class: 'card', id: 'reviews', 'aria-labelledby': 'h-rv' }, [h('h2', { id: 'h-rv', text: 'Reviews' })]);
    var myR = S.uid && S.reviews[S.uid] && (S.reviews[S.uid].items || {})[m.id];
    if (rel) {
      var ta = h('textarea', { class: 'in', id: 'rvText', rows: 3, placeholder: myVerdict(m.id) ? 'What worked, what didn’t? Tag spoilers below.' : 'Pick a verdict above first, then tell people why.' });
      S.rvWhere = S.rvWhere || {}; S.rvSpoiler = S.rvSpoiler || {};
      // Typed before a sign-in and kept on the device: put it back, with the spoiler flag and where they watched it,
      // and say so once so the box doesn't just silently refill.
      var kept = S.reviewDraft[m.id] === undefined ? rvDraft(m.id) : null;
      if (kept) {
        S.reviewDraft[m.id] = kept.text;
        if (S.rvSpoiler[m.id] === undefined) S.rvSpoiler[m.id] = !!kept.spoiler;
        if (!S.rvWhere[m.id] && (kept.where || kept.via)) S.rvWhere[m.id] = { where: kept.where, via: kept.via };
      }
      // The note waits for the account to land, not for the first render: the page draws before auth resolves.
      if (!rvdShown[m.id] && S.uid && !S.anon && rvDraft(m.id)) {
        rvdShown[m.id] = true;
        // After the render, not during it: a toast raised mid-render is the one the next one overwrites.
        setTimeout(function () { toast('Signed in — your review is still here.'); }, 400);
      }
      ta.value = S.reviewDraft[m.id] !== undefined ? S.reviewDraft[m.id] : (myR ? myR.text : '');
      ta.addEventListener('input', function () { S.reviewDraft[m.id] = ta.value; });
      var sp = h('input', { type: 'checkbox', id: 'rvSp', checked: S.rvSpoiler[m.id] !== undefined ? S.rvSpoiler[m.id] : !!(myR && myR.spoiler), style: 'width:18px;height:18px;accent-color:var(--accent)' });
      // Held in state as well: the box is rebuilt on every render, and a tick that only lived on the element was lost.
      sp.addEventListener('change', function () { S.rvSpoiler[m.id] = sp.checked; });
      // Where you watched it: Theatre or OTT (and which service). TV shows skip this.
      S.rvWhere = S.rvWhere || {};
      var tvT = isTv(m), plats = String(m.data.platform || '').split(/\s*[,/&]\s*|\s+and\s+/).map(function (x) { return x.trim(); }).filter(Boolean);
      var wh = S.rvWhere[m.id] || (S.rvWhere[m.id] = { where: myR && myR.where ? myR.where : (isOtt(m) ? 'ott' : ''), via: myR && myR.via ? myR.via : (isOtt(m) && plats[0]) || '' });
      // Series with 2+ seasons out: which season the review is about (or the whole show).
      var rvSeas = tvT ? tvSeasons(m).filter(function (x) { return seasonState(x) !== 'soon'; }) : [];
      if (tvT && wh.season === undefined) wh.season = myR && myR.season ? myR.season : 0;
      var seasonRow = rvSeas.length > 1 ? h('div', { class: 'rvwhere', role: 'group', 'aria-label': 'Which season is it about?' }, [h('span', { class: 'note', text: 'About' })].concat([[0, 'Whole show']].concat(rvSeas.map(function (x) { return [x.n, 'Season ' + x.n]; })).map(function (o) {
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(wh.season === o[0]), text: o[1], on: { click: function () { wh.season = o[0]; render(true); } } });
      }))) : null;
      var whereRow = tvT ? seasonRow : h('div', { class: 'rvwhere', role: 'group', 'aria-label': 'Where did you watch it?' }, [
        h('span', { class: 'note', text: 'Where did you watch it?' }),
        isOtt(m) ? null : h('button', { type: 'button', class: 'chip', 'aria-pressed': String(wh.where === 'theatre'), on: { click: function () { wh.where = wh.where === 'theatre' ? '' : 'theatre'; render(true); } } }, [icon('screen', 15), ' Theatre']),
        h('button', { type: 'button', class: 'chip', 'aria-pressed': String(wh.where === 'ott'), on: { click: function () { wh.where = wh.where === 'ott' ? '' : 'ott'; if (!wh.via && plats.length === 1) wh.via = plats[0]; render(true); } } }, [icon('tv', 15), ' OTT']),
        wh.where === 'ott' ? (function () {
          var opts = plats.concat(['Other']).filter(function (x, i, a) { return a.indexOf(x) === i; });
          var sel = h('select', { class: 'in', 'aria-label': 'Which service', style: 'width:auto;height:34px;border-radius:17px' }, [h('option', { value: '', text: 'Which service? (optional)' })].concat(opts.map(function (o) { return h('option', { value: o, text: o, selected: wh.via === o }); })));
          sel.addEventListener('change', function () { wh.via = sel.value; });
          return sel;
        })() : null
      ]);
      // Review helper: admin view only for now. Drafts 2-3 lines from the verdict and whatever is already typed; nothing posts until you press Post.
      var helpBtn = null;
      if (seeN()) {
        helpBtn = h('button', { type: 'button', class: 'btn small', text: '✨ Help me write', title: 'Draft a few lines from your verdict (admin only for now)' });
        helpBtn.addEventListener('click', function () {
          var vd = myVerdict(m.id);
          if (!vd) { toast('Pick a verdict first.'); return; }
          if (!window.reelIdToken) { toast('Sign in first.'); return; }
          helpBtn.disabled = true; helpBtn.textContent = 'Writing…';
          var done = function () { helpBtn.disabled = false; helpBtn.textContent = '✨ Help me write'; };
          window.reelIdToken().then(function (tok) {
            return fetch('/api/review-helper', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
              body: JSON.stringify({ title: d0(m).title, year: String(d0(m).releaseDate || '').slice(0, 4), kind: isTv(m) ? 'TV show' : 'Film', genre: d0(m).genre || '', verdict: vd, where: wh.where === 'theatre' ? 'In a theatre' : (wh.where === 'ott' ? 'On OTT' + (wh.via ? ' (' + wh.via + ')' : '') : ''), notes: ta.value }) })
              .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); });
          }).then(function (x) {
            done();
            if (!x.ok || !x.j.draft) { toast((x.j && x.j.error) || 'Couldn’t draft that. Try again.'); return; }
            ta.value = x.j.draft; S.reviewDraft[m.id] = ta.value; ta.focus();
            toast('Draft ready. Edit it, then post.');
          }).catch(function () { done(); toast('Couldn’t reach the helper.'); });
        });
      }
      box.appendChild(h('div', { class: 'field' }, [
        h('label', { class: 'l', for: 'rvText', text: myR ? 'Your review' : 'Write a review' }), ta, whereRow,
        h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px' }, [
          h('label', { style: 'display:flex;align-items:center;gap:8px;font-size:14px;color:var(--muted)' }, [sp, 'Contains spoilers']),
          h('span', { style: 'display:flex;gap:8px' }, [
            helpBtn,
            myR ? h('button', { type: 'button', class: 'btn small', text: 'Delete', on: { click: function () { saveReview(m.id, '', false); } } }) : null,
            h('button', { type: 'button', class: 'btn small primary', text: myR ? 'Update review' : 'Post review', on: { click: function () {
              var t = ta.value.trim(); if (!t) { toast('Write something first.'); return; }
              if (!myVerdict(m.id)) { toast('Pick a verdict first.'); return; }
              saveReview(m.id, t, sp.checked, tvT ? '' : wh.where, !tvT && wh.where === 'ott' && wh.via !== 'Other' ? wh.via : '', tvT ? wh.season : 0);
            } } })
          ])
        ])
      ]));
    } else {
      box.appendChild(h('div', { class: 'note', text: 'Reviews open on release, ' + fmtDate(m.data.releaseDate, true) + '.' }));
    }
    var all = [];
    Object.keys(S.reviews).forEach(function (uid) { var it = (S.reviews[uid].items || {})[m.id]; if (it && it.text) all.push({ uid: uid, it: it }); });
    var fol = all.filter(function (r) { return following(r.uid); });
    // The All / People you follow tabs come back once following is ready (FOLLOW_ON).
    if (!FOLLOW_ON) S.rtab = 'all';
    else box.appendChild(h('div', { class: 'chips', role: 'tablist' }, [['all', 'All reviews (' + all.length + ')'], ['friends', 'People you follow (' + fol.length + ')']].map(function (t) {
      return h('button', { type: 'button', role: 'tab', class: 'chip', 'aria-selected': String(S.rtab === t[0]), text: t[1], on: { click: function () { S.rtab = t[0]; render(true); } } });
    })));
    // Series: a season filter once any review is tagged with a season.
    var rvSn = []; all.forEach(function (r) { if (r.it.season && rvSn.indexOf(r.it.season) === -1) rvSn.push(r.it.season); }); rvSn.sort(function (a, b) { return a - b; });
    S.rvSeasonF = S.rvSeasonF || {}; var rsf = rvSn.indexOf(S.rvSeasonF[m.id]) !== -1 ? S.rvSeasonF[m.id] : 0;
    if (isTv(m) && rvSn.length) box.appendChild(h('div', { class: 'chips', role: 'group', 'aria-label': 'Show reviews for' }, [[0, 'All seasons']].concat(rvSn.map(function (n) { return [n, 'Season ' + n]; })).map(function (o) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(rsf === o[0]), text: o[1], on: { click: function () { S.rvSeasonF[m.id] = o[0]; render(true); } } });
    })));
    if (rsf) { all = all.filter(function (r) { return r.it.season === rsf; }); fol = fol.filter(function (r) { return r.it.season === rsf; }); }
    var show = (S.rtab === 'friends' ? fol : all).slice().sort(function (a, b) {
      var fa = following(a.uid) || a.uid === S.uid ? 1 : 0, fb = following(b.uid) || b.uid === S.uid ? 1 : 0;
      return fb - fa || (b.it.at || '').localeCompare(a.it.at || '');
    });
    if (!show.length) box.appendChild(h('div', { class: 'empty', style: 'padding:24px', text: S.rtab === 'friends' ? (S.mine.following.length ? 'No one you follow has reviewed it yet.' : 'Follow reviewers to see their take here first.') : (rel ? 'No reviews yet. Be the first.' : 'No reviews yet.') }));
    show.forEach(function (r) {
      var vv = (S.verdicts[r.uid] && (S.verdicts[r.uid].v || {})[m.id]);
      var lab = vv ? vset(m).filter(function (x) { return x[0] === vv; })[0] : null;
      var hidden = r.it.spoiler && !S.spoilerShown[r.uid + m.id];
      var p = h('p', { style: 'margin:0;line-height:1.55;white-space:pre-wrap', class: hidden ? 'spoil' : '', text: r.it.text });
      box.appendChild(h('article', { class: 'rv' }, [
        h('div', { class: 'who' }, [
          avatarEl(r.uid), personEl(r.uid), lab ? h('span', { class: 'vtag', style: 'background:' + VCOL[vv], text: lab[1].toUpperCase() }) : null,
          r.it.where === 'theatre' || r.it.where === 'ott' ? h('span', { class: 'wtag' }, [icon(r.it.where === 'theatre' ? 'screen' : 'tv', 13), r.it.where === 'theatre' ? 'Watched in theatre' : 'Watched on ' + (r.it.via || 'OTT')]) : null,
          r.it.season && isTv(m) ? h('span', { class: 'wtag', text: 'Season ' + r.it.season }) : null,
          r.it.spoiler ? h('span', { class: 'miss', text: 'SPOILER' }) : null,
          h('span', { class: 'note', style: 'margin-left:auto', text: (r.it.at || '').slice(0, 10) }),
          r.uid !== S.uid ? h('button', { type: 'button', class: 'btn small', text: following(r.uid) ? 'Following' : 'Follow', 'aria-pressed': String(following(r.uid)), on: { click: function () { toggleFollow(r.uid); } } }) : null
        ]),
        p,
        hidden ? h('button', { type: 'button', class: 'btn small ghost', style: 'align-self:flex-start', text: 'Show spoiler', on: { click: function () { S.spoilerShown[r.uid + m.id] = true; render(true); } } }) : null
      ]));
    });
    return box;
  }
  // ---------- trailers & songs: a player with a playlist ----------
  function ytId(u) {
    u = String(u || '');
    var mm = u.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    return mm ? mm[1] : '';
  }
  function vidCat(k) { k = String(k || '').toLowerCase(); return /trailer|teaser|promo|glimpse/.test(k) ? 'trailers' : /song|lyric|music|jukebox|audio|soundtrack|score|bgm|\bost\b|theme/.test(k) ? 'songs' : /clip/.test(k) ? 'trailers' : /episode/.test(k) ? 'episodes' : 'more'; }
  function vidItems(m) {
    var d = m.data, out = [], clip = safeUrl(d.trailerFileUrl);
    if (clip) out.push({ title: 'Trailer', kind: 'Trailer', clip: clip, cat: 'trailers' });
    (d.videos || []).forEach(function (x) {
      var u = safeUrl(x.url), id = ytId(u);
      // The catalogue leaves out a thumbnail that is the video's standard HD still (thumbHd set): rebuilt here from the id.
      var tu = x.thumbUrl || (x.thumbHd && id ? 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg' : '');
      out.push({ title: x.title || x.kind || 'Video', kind: x.kind || 'Video', lang: String(x.lang || '').trim().slice(0, 30), url: u, yt: id, cat: vidCat(x.kind), pub: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '', thumb: id && safeUrl(tu) && tu.indexOf('/vi/' + id + '/') !== -1 ? tu : '', thumbHd: !!x.thumbHd,
        artists: String(x.artists || '').trim().slice(0, 120), dur: /^\d{1,2}(:\d{2}){1,2}$/.test(String(x.dur || '').trim()) ? String(x.dur).trim() : '' });
    });
    // Announcements and trailer breakdowns (Admin > their own card) come after, so the indexes above stay the same.
    // Cast interviews (Admin > Cast interviews card).
    (d.interviews || []).forEach(function (x) {
      var u = safeUrl(x.url), id = ytId(u); if (!u) return;
      out.push({ title: x.title || 'Interview', kind: 'Interview', url: u, yt: id, cat: 'interviews', pub: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '', thumb: id && safeUrl(x.thumbUrl) && x.thumbUrl.indexOf('/vi/' + id + '/') !== -1 ? x.thumbUrl : '', thumbHd: !!x.thumbHd,
        artists: String(x.artists || '').trim().slice(0, 120), lang: String(x.lang || '').trim().slice(0, 30), dur: /^\d{1,2}(:\d{2}){1,2}$/.test(String(x.dur || '').trim()) ? String(x.dur).trim() : '' });
    });
    (d.extras || []).forEach(function (x) {
      var u = safeUrl(x.url), id = ytId(u); if (!u) return;
      out.push({ title: x.title || x.kind || 'Video', kind: x.kind || 'Video', url: u, yt: id, cat: 'extras', spoil: /post.?credit/i.test(x.kind || ''), blur: !!x.blur, thumb: id && safeUrl(x.thumbUrl) && x.thumbUrl.indexOf('/vi/' + id + '/') !== -1 ? x.thumbUrl : '', thumbHd: !!x.thumbHd,
        artists: String(x.channel || '').trim().slice(0, 80), dur: /^\d{1,2}(:\d{2}){1,2}$/.test(String(x.dur || '').trim()) ? String(x.dur).trim() : '' });
    });
    return out;
  }
  // ---------- shareable video pages: /movie/<slug>/trailer, /trailer/<name>, /song/<name>, /episode…, /video… ----------
  // One address per YouTube video, in the order saved. The first trailer (or episode, or other video) is just /trailer;
  // songs always carry their name. Same rule as scripts/build.mjs videoPaths, which pre-renders each page.
  var VSEG = { trailers: 'trailer', songs: 'song', episodes: 'episode', more: 'video' };
  function videoPaths(d) {
    var out = [], used = {};
    (d.videos || []).forEach(function (x, i) {
      var id = ytId(safeUrl(x.url)); if (!id) return;
      var seg = VSEG[vidCat(x.kind)], first = !used[seg];
      var p = '/' + seg + (seg === 'song' || !first ? '/' + (slugify(x.title || '').slice(0, 60).replace(/-+$/, '') || seg) : '');
      if (used[p]) { var n = 2; while (used[p + '-' + n]) n++; p += '-' + n; }
      used[seg] = 1; used[p] = 1; out.push({ i: i, yt: id, seg: seg, path: p, x: x });
    });
    // Cast interviews (Admin > Cast interviews) have a page each too: /interview/<name>, always named, deduped among themselves.
    var iu = {};
    (d.interviews || []).forEach(function (x, i) {
      var id = ytId(safeUrl(x && x.url)); if (!id) return;
      var base = '/interview/' + (slugify(x.title || '').slice(0, 60).replace(/-+$/, '') || 'interview'), p = base, n = 2;
      while (iu[p]) p = base + '-' + (n++);
      iu[p] = 1; out.push({ i: i, yt: id, seg: 'interview', path: p, x: { title: x.title || 'Interview', kind: 'Interview', lang: String(x.lang || '').trim().slice(0, 30), artists: String(x.artists || '').trim().slice(0, 240), about: String(x.about || '').trim(), talk: String(x.talk || '').trim(), dur: /^\d{1,2}(:\d{2}){1,2}$/.test(String(x.dur || '').trim()) ? String(x.dur).trim() : '', pub: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '' } });
    });
    return out;
  }
  function videoUrl(m, yt) { if (!yt) return ''; var v = videoPaths(m.data).filter(function (p) { return p.yt === yt; })[0]; return v ? movieUrl(m) + v.path : ''; }
  // The language to name on a video's page: its own (blank: the film's main one), only when the film has more than one language and
  // the video's title does not already say it. Same as scripts/build.mjs videoLangName.
  function videoLangName(d, x) {
    if (langsOf(d).length < 2) return '';
    var l = String(x.lang || '').trim() || langOf(d), t = String(x.title || x.kind || 'Video');
    return l && t.toLowerCase().indexOf(l.toLowerCase()) === -1 ? l : '';
  }
  function videoName(m, v) { var vl = videoLangName(m.data, v.x); return (v.seg === 'song' ? (v.x.title || 'Song') : m.data.title + ' – ' + (v.x.title || v.x.kind || 'Video')) + (vl ? ' (' + vl + ')' : ''); }
  // Same as the pre-rendered page's <title> (scripts/build.mjs videoTitleTag).
  function videoTitleTag(m, v) {
    var d = m.data, y = String(d.releaseDate || '').slice(0, 4), yy = y && !isTv(m) ? ' (' + y + ')' : '';
    var vl = videoLangName(d, v.x), ls = vl ? ' (' + vl + ')' : '';
    var a = v.seg === 'song' ? (v.x.title || 'Song') + ls + ' – ' + d.title + yy + ' Song | MoodnFlix' : d.title + yy + ' – ' + (v.x.title || v.x.kind || 'Video') + ls + ' | MoodnFlix';
    return a.length <= 60 ? a : a.replace(/ \| MoodnFlix$/, '');
  }
  function shareVideo(m, v, url) {
    trk('share', { content_type: 'video', title_id: m.id, method: navigator.share ? 'native' : 'copy_link' });
    var full = location.origin + url, text = videoName(m, v) + (v.seg === 'song' ? ' · ' + m.data.title : '') + ' on MoodnFlix';
    if (navigator.share) { try { navigator.share({ title: text, text: text, url: full }).catch(function () {}); return; } catch (e) {} }
    copyText(full, 'Link copied');
  }
  // The copy-link icon on video rows: copies this video's own page (/song, /trailer, /interview), no share sheet.
  function copyVideoLink(m, url) {
    trk('share', { content_type: 'video', title_id: m.id, method: 'copy_link' });
    copyText(location.origin + url, 'Link copied');
  }
  function drawVideo() {
    var v = $('view-video');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    var key = S.param + S.vpath;
    if (S.vpKey === key && v.querySelector('.vstage iframe')) return; // don't interrupt a playing video on a data refresh
    // The pre-rendered page's own substance (credits, album, notes; scripts/build.mjs) is kept, not redrawn from data.
    var pre = v.querySelector('.vrich'); S.vrich = S.vrich || {}; if (pre) S.vrich[location.pathname] = pre.innerHTML;
    S.vpKey = key; v.innerHTML = '';
    var w = h('section', { class: 'wrapx vpage' + (/\/interview\//.test(S.vpath || '') ? ' vpage-iv' : ''), style: 'padding-top:24px', 'aria-label': 'Video' }); v.appendChild(w);
    if (!S.loaded) { w.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    var m = findMovie(S.param);
    // A title from the catalogue without its full record: interviews and other videos may be missing until it loads.
    if (m && m.data._part && S.loadFull) { S.loadFull(m); S.vpKey = null; w.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    var all = m ? videoPaths(m.data) : [], cur = all.filter(function (p) { return p.path === S.vpath; })[0];
    if (!m || !cur) {
      document.title = 'Video not found | MoodnFlix'; setCanonical(null); setNoindex(true);
      w.appendChild(h('div', { class: 'empty' }, ['This video isn’t on MoodnFlix any more. ', m ? h('a', { href: movieUrl(m), text: 'See ' + m.data.title }) : h('a', { href: '/trailers', text: 'See the latest trailers' })]));
      return;
    }
    var d = m.data, here = movieUrl(m) + cur.path, x = cur.x, tv = isTv(m);
    if (location.pathname !== here) history.replaceState(null, '', here);
    document.title = videoTitleTag(m, cur); setCanonical(here); setNoindex(false);
    var iv = cur.seg === 'interview', kindName = iv ? 'Cast interview' : cur.seg === 'song' ? (/soundtrack/i.test(x.kind || '') ? 'Soundtrack' : 'Song') : (x.kind || 'Video');
    w.appendChild(h('nav', { class: 'gcrumbs', 'aria-label': 'Breadcrumb', style: 'margin-bottom:12px' }, [h('a', { href: '/', text: 'Home' }), ' › ',
      h('a', { href: tv ? '/browse/tv-shows' : '/browse', text: tv ? 'TV shows' : 'Movies' }), ' › ', h('a', { href: movieUrl(m), text: d.title }), ' › ', kindName]));
    var stage = h('div', { class: 'vstage', style: 'background-image:url("https://i.ytimg.com/vi/' + cur.yt + '/hqdefault.jpg")' });
    var play = function () {
      if (miniOn()) { toMini(m, x); return; }
      stage.innerHTML = ''; stage.classList.add('on');
      var fr = ytClock(h('iframe', { src: 'https://www.youtube-nocookie.com/embed/' + cur.yt + '?autoplay=1&rel=0&playsinline=1&modestbranding=1&enablejsapi=1&origin=' + encodeURIComponent(location.origin), title: videoName(m, cur),
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' }));
      stage.appendChild(fr);
      var mb = miniBtn('btn small vp-mini', function () { var t = fr._t; stage.innerHTML = ''; stage.classList.remove('on'); toMini(m, x, t); w.querySelector('.vp-mini') && w.querySelector('.vp-mini').remove(); });
      var acts = w.querySelector('.vacts'); if (mb && acts && !acts.querySelector('.vp-mini')) acts.insertBefore(mb, acts.firstChild);
    };
    // An interview page has a side column (who's in it, at a glance, what they talk about) next to the player.
    var host = w, side = null;
    if (iv) { host = h('div', { class: 'ivmain' }); side = h('aside', { class: 'ivside', 'aria-label': 'About this interview' }); w.appendChild(h('div', { class: 'ivgrid' }, [host, side])); }
    stage.appendChild(h('span', { class: 'kb', text: iv ? 'INTERVIEW' : kindName.toUpperCase() }));
    if (iv && x.dur) stage.appendChild(h('span', { class: 'vlen', text: x.dur }));
    stage.appendChild(h('button', { type: 'button', class: 'vplay', 'aria-label': 'Play ' + videoName(m, cur), on: { click: play } }, [h('span', { 'aria-hidden': 'true', text: '▶' })]));
    host.appendChild(stage);
    var y = String(d.releaseDate || '').slice(0, 4);
    host.appendChild(h('div', { class: 'vhead' }, [
      h('div', { style: 'min-width:0' }, [
        h('h1', { class: 'display', text: videoName(m, cur) }),
        h('p', { class: 'note', text: [cur.seg === 'song' ? kindName + ' from ' + d.title : kindName, vidLang(d, cur), tv ? (d.platform || 'TV series') : (released(m) ? y : d.releaseDate ? 'Releases ' + fmtDate(d.releaseDate) : y)].filter(Boolean).join(' · ') })
      ]),
      h('div', { class: 'vacts' }, iv ? [
        newsShareIcons({ title: videoName(m, cur), slug: cur.path, kind: 'video' }, 'interview', 'hub', location.origin + here, encodeURIComponent, function (method) { trk('share', { content_type: 'video', title_id: m.id, method: method, placement: 'interview_page' }); }),
        h('a', { class: 'btn ghost', href: movieUrl(m), text: tv ? 'About the show' : 'About the film' })
      ] : [
        h('button', { type: 'button', class: 'btn primary', text: navigator.share ? 'Share' : 'Copy link', on: { click: function () { shareVideo(m, cur, here); } } }),
        h('a', { class: 'btn', href: 'https://wa.me/?text=' + encodeURIComponent(videoName(m, cur) + (cur.seg === 'song' ? ' · ' + d.title : '') + ' ' + location.origin + here), target: '_blank', rel: 'noopener', text: 'WhatsApp' }),
        h('a', { class: 'btn ghost', href: movieUrl(m), text: tv ? 'About the show' : 'About the film' })
      ])
    ]));
    // Side column of an interview page: who is in it (photo, name, role), the film at a glance, and our own words about it.
    if (iv) {
      var who = String(x.artists || '').split(/\s*(?:,|&|\band\b)\s*/).map(function (n) { return n.trim(); }).filter(Boolean);
      if (who.length) side.appendChild(h('section', { class: 'ivbox' }, [h('h2', { text: 'Who’s in it' + (who.length > 6 ? ' (' + who.length + ')' : '') }), h('div', { class: 'ivwho' + (who.length > 6 ? ' ivcols' : ''), id: 'ivwho' }, who.map(function (n, k) {
        var cm = (d.cast || []).filter(function (c) { return c && personSlug(c.name) === personSlug(n); })[0], ph = personPhotoUrl(n, 96), rl = cm ? (charOf(cm) ? 'as ' + charOf(cm) : String(cm.role || '').trim()) : '';
        return h('a', { class: 'ivp', href: personUrl(n) }, [
          ph ? h('img', { class: 'iva', src: ph, alt: '', width: 44, height: 44, loading: 'lazy' }) : h('span', { class: 'iva', 'aria-hidden': 'true', text: n.split(/\s+/).map(function (t) { return t.charAt(0); }).slice(0, 2).join('').toUpperCase() }),
          h('span', { class: 'ivn' }, [h('b', { text: n }), rl ? h('small', { text: rl }) : null])]);
      })), null]));
      var glance = [['Film', h('a', { href: movieUrl(m), text: d.title })], [released(m) ? 'Released' : 'Releases', d.releaseDate ? fmtDate(d.releaseDate, true) : ''], ['Directed by', String(d.director || '').trim()], ['Language', vidLang(d, x)], ['Length', x.dur], ['Uploaded', x.pub ? fmtDate(x.pub, true) : '']].filter(function (r) { return r[1]; });
      side.appendChild(h('section', { class: 'ivbox' }, [h('h2', { text: 'At a glance' }), h('dl', { class: 'ivdl' }, glance.reduce(function (a, r) { a.push(h('dt', { text: r[0] }), h('dd', {}, [r[1]])); return a; }, []))]));
      if (x.talk || x.about) host.appendChild(h('section', { class: 'ivbox ivabout' }, [h('h2', { text: 'About this interview' }), x.talk ? h('p', { text: x.talk }) : null, x.about ? h('p', { text: x.about }) : null]));
    }
    // Credits, album and the film: from this page's pre-rendered HTML (fetched once when arriving from another page).
    var rich = h('div', { class: 'vrich' }); if (!iv) w.appendChild(rich);
    if (iv) { /* the side column above replaces it */ }
    else if (S.vrich[here] != null) rich.innerHTML = S.vrich[here];
    else fetch(here, { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      var x = t && new DOMParser().parseFromString(t, 'text/html').querySelector('.vrich');
      S.vrich[here] = x ? x.innerHTML : ''; if (rich.isConnected) rich.innerHTML = S.vrich[here];
    }).catch(function () {});
    if (iv) {
      var oiAll = interviewPicks(true).filter(function (q) { return q.x.yt !== cur.yt; });
      // Only this film's other interviews.
      var oi = oiAll.filter(function (q) { return q.m === m; }).slice(0, 8);
      if (oi.length) {
        w.appendChild(h('h2', { style: 'margin:32px 0 14px', text: 'More cast interviews' }));
        w.appendChild(h('div', { class: 'vgrid' }, oi.map(function (q) {
          var qp = videoPaths(q.m.data).filter(function (z) { return z.yt === q.x.yt; })[0];
          return h('a', { class: 'tcard', href: movieUrl(q.m) + (qp ? qp.path : '') }, [
            h('span', { class: 'th' }, [h('img', { src: 'https://i.ytimg.com/vi/' + q.x.yt + '/hqdefault.jpg', alt: '', width: 480, height: 360, loading: 'lazy' }), h('span', { class: 'kb', text: 'INTERVIEW' }), h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
            h('span', { class: 'tt', text: q.m.data.title + ' – ' + q.x.title }),
            h('span', { class: 'note', text: intvWho(q.x.artists) || q.m.data.title })
          ]);
        })));
      }
    }
    var others = all.filter(function (p) { return p !== cur && !(iv && p.seg === 'interview'); }); // an interview page lists the film's other interviews in its own row above
    if (others.length && cur.seg === 'song') {
      // A song page stays a watch page for Google: a short text list under the player, not a wall of video cards.
      var vmRank = function (p) { return p.seg === 'song' ? 1 : p.seg === 'interview' ? 2 : 0; };
      var vmTop = others.slice().sort(function (a, b) { return vmRank(a) - vmRank(b); }).slice(0, 4);
      w.appendChild(h('h2', { style: 'margin:32px 0 14px', text: 'More from ' + d.title }));
      w.appendChild(h('div', { class: 'vml' }, vmTop.map(function (p) {
        return h('a', { href: movieUrl(m) + p.path }, [
          h('span', { class: 'vml-k', text: p.seg === 'song' ? (/soundtrack/i.test(p.x.kind || '') ? 'Soundtrack' : 'Song') : p.seg === 'interview' ? 'Interview' : (p.x.kind || 'Video') }),
          h('span', { class: 'vml-t', text: p.x.title || p.x.kind })]);
      }).concat(others.length > vmTop.length ? [h('a', { class: 'vml-all', href: movieUrl(m), text: 'See all ' + others.length + ' videos from ' + d.title + ' →' })] : [])));
    } else if (others.length) {
      w.appendChild(h('h2', { style: 'margin:32px 0 14px', text: 'More from ' + d.title }));
      w.appendChild(h('div', { class: 'vgrid' }, others.map(function (p) {
        return h('a', { class: 'tcard', href: movieUrl(m) + p.path }, [
          h('span', { class: 'th' }, [h('img', { src: 'https://i.ytimg.com/vi/' + p.yt + '/hqdefault.jpg', alt: '', width: 480, height: 360, loading: 'lazy' }),
            h('span', { class: 'kb', text: (p.seg === 'song' ? (/soundtrack/i.test(p.x.kind || '') ? 'Soundtrack' : 'Song') : p.x.kind || 'Video').toUpperCase() }), h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
          h('span', { class: 'tt', text: p.x.title || p.x.kind }),
          h('span', { class: 'note', text: d.title })
        ]);
      })));
    }
    w.appendChild(h('p', { class: 'note', style: 'margin-top:28px' }, ['More videos: ', h('a', { href: tv ? '/tv-promos' : '/trailers', text: tv ? 'TV promotionals' : 'Latest trailers' }), tv ? null : ' · ', tv ? null : h('a', { href: '/songs', text: 'Video songs' }), tv ? null : ' · ', tv ? null : h('a', { href: '/interviews', text: 'Cast interviews' })]));
  }
  // On the title page, swap only the video sections that change (no full redraw, so the rest of the page doesn't flash or reload).
  function refreshVideos(mid, idxs) {
    if (S.route !== 'title') return false;
    var m = findMovie(S.param); if (!m || m.id !== mid) return false;
    var items = vidItems(m), groups = vidGroups(m, items), done = false;
    groups.forEach(function (g) {
      if (!g.idx.some(function (i) { return idxs.indexOf(i) !== -1; })) return;
      var old = document.getElementById(g.id); if (!old || !old.classList.contains('vsec')) return;
      if (S.vKeep === old) S.vKeep = null;
      old.replaceWith(vidSection(m, g, items)); done = true;
    });
    return done;
  }
  function playVid(mid, i, scroll) {
    if (miniOn()) { var mm = S.byId[mid]; if (mm) { toMini(mm, vidItems(mm)[i]); return; } }
    S.vsel = S.vsel || {}; S.vsel[mid] = i;
    var prev = S.vplay && S.vplay.mid === mid ? S.vplay.i : -1;
    S.vplay = { mid: mid, i: i }; S.vIdle = null;
    if (S.tplay) { if (S.tpVideo) { try { S.tpVideo.pause(); } catch (e) {} } S.tplay = null; S.tpNode = null; S.tpVideo = null; S.vKeep = null; render(true); }
    else if (!refreshVideos(mid, [prev, i])) { S.vKeep = null; render(true); }
    if (scroll) setTimeout(function () { var t = document.querySelector('.vsec.playing') || $('trailers'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 30);
  }
  function stepVid(m, dir, play) {
    var it = vidItems(m), n = it.length; if (!n) return;
    var cur = (S.vsel && S.vsel[m.id]) || 0, k = cur;
    for (var t = 0; t < n; t++) { k = (k + dir + n) % n; if (it[k].yt || it[k].clip) break; }
    if (play) playVid(m.id, k); else { S.vsel = S.vsel || {}; S.vsel[m.id] = k; S.vplay = null; S.vKeep = null; S.vIdle = null; render(true); }
  }
  function epText(n) { n = String(n || '').trim(); return n ? n + (n === '1' ? ' episode' : ' episodes') : ''; }
  // Plain-language summary written from the title's facts (app/about.js; the pre-rendered page uses the same text).
  function aboutBlock(m) {
    if (!window.RS_ABOUT) return null;
    var d = m.data, sc = score(m.id), y = String(d.releaseDate || '').slice(0, 4);
    var text = RS_ABOUT.title({ title: d.title, tv: isTv(m), date: d.releaseDate || '', year: y, upcoming: isUpcoming(m), released: released(m),
      languages: d.languages, genre: d.genre, runtime: d.runtime, certificate: d.certificate, seasons: d.seasons, episodes: d.episodes, endYear: d.endYear,
      platform: d.platform, director: d.director, cast: (d.cast || []).filter(function (c) { return c && c.name; }), verdicts: { pct: sc.pct, tot: sc.tot } });
    return h('section', { class: 'card', id: 'about' }, [h('h2', { text: 'About ' + d.title }), h('p', { class: 'about', text: text })]);
  }
  // ---------- title page blocks (2026 redesign) ----------
  // Small inline icons; static markup only.
  var ICONS = { info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>', sliders: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    pip: '<rect x="2.5" y="4.5" width="19" height="15" rx="2"/><rect x="11.5" y="11.5" width="8" height="6" rx="1" fill="currentColor"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
    ticket: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h15A1.5 1.5 0 0 1 21 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5V14a2 2 0 0 0 0-4z"/><path d="M14 6v2.5M14 11v2M14 15.5V18"/>',
    zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2.5 4 2.5 4-2.5 4-2.5"/><path d="M9 9.5h.01M15 9.5h.01"/>',
    heart: '<path d="M12 20s-7-4.4-9-9a4.5 4.5 0 0 1 9-3 4.5 4.5 0 0 1 9 3c-2 4.6-9 9-9 9z"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 14.3A5 5 0 0 1 21 19"/>',
    ghost: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.5-2-2.3 2-2.2-2-2.2 2-2.3-2z"/><path d="M9.5 10h.01M14.5 10h.01"/>',
    screen: '<path d="M3 4h18l-2 9H5z"/><path d="M5 18h3M10.5 18h3M16 18h3M6 21h2M11 21h2M16 21h2"/>',
    tv: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M10.5 8.3l4 2.2-4 2.2z" fill="currentColor"/>',
    skip: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    play: '<path d="M7 4.5l12.5 7.5L7 19.5z"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    lang: '<path d="M4 5h9M8.5 3v2M6 5c.6 3.2 2.6 5.8 5.5 7.2M11 5c-.8 3.6-3.4 6.6-7 8"/><path d="M13 21l4-9 4 9M14.4 18h5.2"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
    flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    film: '<rect x="3" y="9" width="18" height="11" rx="2"/><path class="clap" d="M3.5 8.5 19 4.4l.9 3.3L4.4 11.8z"/><path d="M8.5 5.9l2.2 3M13.6 4.6l2.2 3"/>',
    moon: '<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M10.7 5.1A10.7 10.7 0 0 1 12 5c7 0 10 7 10 7a13 13 0 0 1-1.7 2.7"/><path d="M14.1 14.2a3 3 0 0 1-4.2-4.2"/><path d="M17.5 17.5A10.7 10.7 0 0 1 12 19c-7 0-10-7-10-7a13 13 0 0 1 4.7-5.2"/><path d="M2 2l20 20"/>',
    bell: '<path d="M6 8a6 6 0 1112 0c0 7 3 8 3 8H3s3-1 3-8M10.3 20a2 2 0 003.4 0"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z"/>',
    thumb: '<path d="M7 10v10H4V10zM7 10l4-7c1.5 0 2.5 1 2.2 2.6L12.6 9H19a2 2 0 012 2.3l-1.2 7A2 2 0 0117.8 20H7"/>',
    // The Meh verdict: the thumb above, upside down.
    thumbdown: '<g transform="translate(0 24) scale(1 -1)"><path d="M7 10v10H4V10zM7 10l4-7c1.5 0 2.5 1 2.2 2.6L12.6 9H19a2 2 0 012 2.3l-1.2 7A2 2 0 0117.8 20H7"/></g>'
  };
  function icon(name, size) {
    var s = h('span', { class: 'ic', 'aria-hidden': 'true' });
    s.innerHTML = '<svg width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>';
    return s;
  }
  function vIconName(m, k) { return k === 'c' ? 'thumbdown' : k === 'a' ? 'star' : 'thumb'; }
  var SPLITCOL = { a: 'var(--accent)', b: '#7FB2FF', c: '#6B6577' };

  // ---------- before release: countdown, your plan, buzz ----------
  // Plans live in each person's public verdicts doc (bo map, key "<id>:plan" = a / b / c), like the box office call and fan poll.
  var MIN_PLANS = 5;
  function relAt(m) { var d = m.data.releaseDate || ''; return /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00') : null; }
  function cdParts(m) {
    var t = relAt(m); if (!t) return null;
    var sec = Math.floor((t - Date.now()) / 1000); if (sec <= 0) return null;
    return [Math.floor(sec / 86400), Math.floor(sec / 3600) % 24, Math.floor(sec / 60) % 60, sec % 60];
  }
  function streamFirst(m) { return isOtt(m) || isTv(m); }
  function planSet(m) {
    var o = streamFirst(m);
    return [['a', o ? 'Day one' : 'First weekend', o ? 'Watch when it drops' : 'Catch it in theatres'], ['b', o ? 'Later' : 'On OTT', o ? 'Save it for later' : 'Wait for streaming'], ['c', 'Not for me', 'Stop reminders']];
  }
  function planIcon(m, k) { return k === 'c' ? 'skip' : streamFirst(m) ? (k === 'a' ? 'star' : 'thumb') : (k === 'a' ? 'screen' : 'tv'); }
  function planKey(id) { return id + ':plan'; }
  function myPlan(id) { return S.uid && S.verdicts[S.uid] ? (S.verdicts[S.uid].bo || {})[planKey(id)] : null; }
  function planCounts(id, onlyUids) {
    var n = { a: 0, b: 0, c: 0, tot: 0, who: [] }, k = planKey(id);
    Object.keys(S.verdicts).forEach(function (u) {
      if (onlyUids && onlyUids.indexOf(u) === -1) return;
      var x = (S.verdicts[u].bo || {})[k]; if (n[x] !== undefined) { n[x]++; n.tot++; n.who.push([u, x]); }
    });
    return n;
  }
  // Rank by people planning to watch (first weekend or OTT), among unreleased titles out the same month.
  function buzzRank(m) {
    var mo = String(m.data.releaseDate || '').slice(0, 7); if (!/^\d{4}-\d{2}$/.test(mo)) return null;
    var cnt = {};
    Object.keys(S.verdicts).forEach(function (u) {
      var bo = S.verdicts[u].bo || {};
      Object.keys(bo).forEach(function (k) { if (/:plan$/.test(k) && (bo[k] === 'a' || bo[k] === 'b')) { var id = k.slice(0, -5); cnt[id] = (cnt[id] || 0) + 1; } });
    });
    var mine = cnt[m.id] || 0; if (mine < MIN_PLANS) return null;
    var n = 1 + S.movies.filter(function (x) { return x.id !== m.id && !released(x) && String(x.data.releaseDate || '').slice(0, 7) === mo && (cnt[x.id] || 0) > mine; }).length;
    if (n > 10) return null;
    var dt = new Date(mo + '-01T00:00:00'), when = dt.toLocaleDateString('en-IN', { month: 'long' }) + (dt.getFullYear() !== new Date().getFullYear() ? ' ' + dt.getFullYear() : '');
    return { n: n, when: when };
  }
  function setPlan(mid, val) {
    if (!needUser() || writing.v || !verdictsReady()) return;
    var cur = clone(S.verdicts[S.uid] || { v: {} }); cur.v = cur.v || {}; cur.bo = cur.bo || {};
    var k = planKey(mid), off = cur.bo[k] === val;
    if (off) delete cur.bo[k]; else cur.bo[k] = val;
    cur.at = new Date().toISOString(); S.verdicts[S.uid] = cur;
    // First weekend / Day one sets the release-day reminder; either plan to watch saves it to the watchlist; Not for me turns the reminder off.
    if (!off && val !== 'c') tnDelNope(mid); // planning to watch it takes it off the Not for me list
    if (!off) {
      S.mine.reminders = S.mine.reminders || [];
      var ri = S.mine.reminders.indexOf(mid), wi = S.mine.watchlist.indexOf(mid), msg = '';
      if (val === 'a' && ri === -1) { S.mine.reminders.push(mid); msg = 'Reminder set for release day'; }
      if (val !== 'c' && wi === -1) { S.mine.watchlist.push(mid); msg = msg ? msg + ' and added to your watchlist' : 'Added to your watchlist'; }
      if (val === 'c' && ri !== -1) { S.mine.reminders.splice(ri, 1); msg = 'Reminder turned off'; }
      if (msg) saveMine(msg);
    }
    if (!patchTitleBits()) render();
    writing.v = true;
    guard(S.db.doc('verdicts/' + S.uid).set(cur)).then(function () { writing.v = false; });
  }
  function icsEsc(t) { return String(t).replace(/[\;,]/g, function (c) { return '\\' + c; }).replace(/\n/g, '\\n'); }
  function addToCalendar(m) {
    var t = relAt(m); if (!t) return;
    var ymd = function (x) { return x.getFullYear() + String(x.getMonth() + 1).padStart(2, '0') + String(x.getDate()).padStart(2, '0'); };
    var end = new Date(t.getTime()); end.setDate(end.getDate() + 1);
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    var where = streamFirst(m) ? 'Streams on ' + (m.data.platform || 'OTT') : 'In theatres';
    var ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MoodnFlix//EN', 'BEGIN:VEVENT', 'UID:' + m.id + '-release@moodnflix.com', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + ymd(t), 'DTEND;VALUE=DATE:' + ymd(end), 'SUMMARY:' + icsEsc(m.data.title + ' · ' + where), 'URL:' + location.origin + movieUrl(m), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })); a.download = slugify(m.data.title) + '-release.ics';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function cdTiles(cd) {
    return [['days', cd[0]], ['hrs', cd[1]], ['min', cd[2]], ['sec', cd[3]]].map(function (x, i) { return h('span', {}, [h('b', { text: i ? String(x[1]).padStart(2, '0') : String(x[1]) }), h('small', { text: x[0] })]); });
  }
  // Keep the countdown ticking without redrawing the page; redraw once the title is out.
  setInterval(function () {
    var el = document.querySelector('.cd[data-cd]'); if (!el || document.hidden) return;
    var m = S.byId[el.getAttribute('data-cd')]; if (!m) return;
    var cd = cdParts(m); if (!cd) { render(); return; }
    el.querySelectorAll('b').forEach(function (b, i) { b.textContent = i ? String(cd[i]).padStart(2, '0') : String(cd[i]); });
    // The spoken label changes once a minute, so screen readers aren't flooded every second.
    if (cd[3] === 59) el.setAttribute('aria-label', (el.getAttribute('data-name') ? el.getAttribute('data-name') + ': ' : '') + cdSay(cd));
  }, 1000);
  function cdSay(cd) { return cd[0] + ' days, ' + cd[1] + ' hours and ' + cd[2] + ' minutes to release'; }
  // A title can give its countdown a name and colour in Admin (e.g. Avengers: Doomsday's "Doomsday Clock").
  function cdColor(d) { return /^#[0-9a-f]{6}$/i.test(String(d.cdColor || '').trim()) ? String(d.cdColor).trim() : ''; }
  function preStrip(m) {
    var d = m.data, o = streamFirst(m), t = relAt(m), cd = cdParts(m), my = myPlan(m.id), ps = planSet(m), pc = planCounts(m.id);
    var wk = t ? t.toLocaleDateString('en-IN', { weekday: 'short' }) + ' ' + fmtDate(d.releaseDate, true) : '';
    var kick = o ? (t ? (isTv(m) ? 'Premieres' : 'Streams') + (d.platform ? ' on ' + d.platform : '') + ' · ' + wk : 'Release date TBA') : (t ? 'In theatres · ' + wk : 'Release date TBA');
    var cdName = String(d.cdName || '').trim().slice(0, 30), cdc = cdColor(d);
    var hasVid = (d.videos || []).some(function (v) { return safeUrl(v.url); });
    var steps = o ? [['Announced', true], ['Trailer out', hasVid], [isTv(m) ? 'Premiere' : 'Streaming', false]]
      : [['Announced', true], ['Trailer out', hasVid], ['Bookings open', hasBooking(d)], ['Release', false]];
    var last = 0; steps.forEach(function (x, i) { if (x[1]) last = i; });
    var line = h('div', { class: 'tl', role: 'img', 'aria-label': 'Done so far: ' + steps.filter(function (x) { return x[1]; }).map(function (x) { return x[0]; }).join(', ') }, []);
    steps.forEach(function (x, i) { if (i) line.appendChild(h('em', { class: x[1] ? 'd' : '' })); line.appendChild(h('i', { class: x[1] ? 'd' : '' })); });
    var left = h('div', { class: 'vs-score' }, [
      cdName && cd ? h('div', { class: 'kicker cdname' }, [h('span', { class: 'cdn' }, [h('span', { class: 'pulse', 'aria-hidden': 'true' }), cdName]), h('span', { class: 'cdw', text: kick })]) : h('div', { class: 'kicker', text: kick }),
      cd ? h('div', { class: 'cd', 'data-cd': m.id, 'data-name': cdName || null, role: 'timer', 'aria-label': (cdName ? cdName + ': ' : '') + cdSay(cd) }, cdTiles(cd))
        : h('div', { class: 'vs-big' }, [h('span', { class: 'big', style: 'font-size:30px', text: /^\d{4}$/.test(d.releaseDate || '') ? 'Coming ' + d.releaseDate : 'Date TBA' })]),
      h('div', { class: 'tlw' }, [line, h('div', { class: 'tll' }, steps.map(function (x, i) { return h('span', { class: i === last ? 'on' : '', text: x[0] }); }))]),
      h('div', { class: 'pre-acts' }, [
        h('button', { type: 'button', class: 'btn small' + (hasReminder(m.id) ? '' : ' primary'), 'aria-pressed': String(hasReminder(m.id)), title: hasReminder(m.id) ? 'Tap to cancel the reminder' : 'Get a reminder on release day', on: { click: function () { toggleRemind(m.id); } } }, [icon('bell', 15), hasReminder(m.id) ? 'Reminder set' : 'Remind me']),
        t ? h('button', { type: 'button', class: 'btn small', on: { click: function () { addToCalendar(m); } } }, [icon('cal', 15), 'Add to calendar']) : null
      ])
    ]);
    var fol = S.mine.following || [], fw = planCounts(m.id, fol).who.filter(function (x) { return x[1] !== 'c'; });
    var foot = fw.length ? h('div', { class: 'note pre-fr' }, [h('span', { class: 'faces' }, fw.slice(0, 3).map(function (x) { return avatarEl(x[0], 24); })),
      h('span', {}, [personEl(fw[0][0]), fw.length > 1 ? ' and ' + (fw.length - 1) + (fw.length > 2 ? ' others' : ' other') + ' you follow plan to watch it' : ', who you follow, plans to watch it'])])
      : h('div', { class: 'note', text: my === 'a' ? 'Reminder set for release day · tap again to clear' : my === 'b' ? 'Saved to your watchlist · tap again to clear' : my === 'c' ? 'Not for me: we won\u2019t suggest it, and it\u2019s off your watchlist · tap again to clear'
        : (o ? 'Day one' : 'First weekend') + ' sets a release-day reminder; ' + (o ? 'Later' : 'On OTT') + ' saves it to your watchlist.' });
    var mid = h('div', { class: 'vs-mine pre-plan', role: 'group', 'aria-label': 'Your plan' }, [
      h('div', { class: 'kicker', text: 'Your plan · how will you watch it?' }),
      h('div', { class: 'vbtns' }, ps.map(function (x) {
        return h('button', { type: 'button', class: 'vb2 ' + x[0], 'aria-pressed': String(my === x[0]), on: { click: function () { if (x[0] === 'c') notForMe(m); else setPlan(m.id, x[0]); } } },
          [h('span', { class: 'vi i-' + planIcon(m, x[0]) }, [icon(planIcon(m, x[0]), 20)]), h('span', { class: 'vt' }, [h('b', { text: x[1] }), h('small', { text: x[2] })])]);
      })),
      foot
    ]);
    var shown = pc.tot >= MIN_PLANS, rk = shown ? buzzRank(m) : null, pctOf = function (k) { return Math.round(100 * pc[k] / pc.tot); };
    var right = h('div', { class: 'vs-peer pre-buzz' }, [
      h('div', { class: 'kicker', text: 'Buzz on MoodnFlix' }),
      shown ? h('div', { class: 'vs-big' }, rk ? [h('span', { class: 'big rank', text: '#' + rk.n }), h('span', { class: 'vs-cap', text: 'most awaited in ' + rk.when })]
          : [h('span', { class: 'big', text: pctOf('a') + '%' }), h('span', { class: 'vs-cap', text: 'plan to watch it ' + (o ? 'day one' : 'first weekend') })])
        : h('div', { class: 'vs-big' }, [h('span', { class: 'big', style: 'font-size:30px;color:var(--text)', text: 'Be one of the first' })]),
      shown ? h('div', { class: 'vs-bar', role: 'img', 'aria-label': ps.map(function (x) { return x[1] + ' ' + pctOf(x[0]) + '%'; }).join(', ') },
          ps.map(function (x) { return h('span', { style: 'width:' + (100 * pc[x[0]] / pc.tot) + '%;background:' + SPLITCOL[x[0]] }); }))
        : h('div', { class: 'vs-bar pre-empty', 'aria-hidden': 'true' }),
      shown ? h('div', { class: 'vs-leg' }, ps.map(function (x) {
          return h('span', {}, [h('i', { class: 'sw', style: 'background:' + SPLITCOL[x[0]] }), h('span', { class: 'note', text: x[1] + ' ' + pctOf(x[0]) + '%' })]);
        }).concat([h('span', { class: 'note', text: pc.tot + ' plans' })]))
        : h('div', { class: 'note', text: pc.tot ? pc.tot + (pc.tot === 1 ? ' plan' : ' plans') + ' so far · the split shows at ' + MIN_PLANS : 'The split shows once ' + MIN_PLANS + ' people have made a plan.' })
    ]);
    return h('section', { class: 'card vstrip pre' + (cdName && cd ? ' named' : ''), style: cdc ? '--cd:' + cdc : null, 'aria-label': 'Before release' }, [left, h('div', { class: 'vs-sep' }), mid, h('div', { class: 'vs-sep' }), right]);
  }

  // Score, your verdict, and what people you follow said: one strip under the banner.
  function verdictStrip(m, rel) {
    if (!rel) return preStrip(m);
    var d = m.data, sc = score(m.id), vs = vset(m), my = myVerdict(m.id), pct = shownPct(sc);
    var tcm = theatreCall(m);
    // Series with 2+ seasons out: rate the whole show or one season (chips above your verdict buttons).
    var vSeas = isTv(m) ? tvSeasons(m).filter(function (x) { return seasonState(x) !== 'soon'; }) : [];
    S.vSeason = S.vSeason || {};
    var vTarget = vSeas.length > 1 && vSeas.some(function (x) { return x.n === S.vSeason[m.id]; }) ? S.vSeason[m.id] : 0;
    if (vTarget) my = myVerdict(m.id + '#s' + vTarget);
    var vsm = h('div', { class: 'vsm' }, pct === null ? [
      h('div', { class: 'kicker', text: 'MoodnFlix verdict' }),
      h('div', { class: 'vsm-open', text: 'Verdicts open' }),
      h('div', { class: 'vsm-cnt', text: sc.tot ? sc.tot + (sc.tot === 1 ? ' verdict' : ' verdicts') + ' so far · the score shows at ' + MIN_SHOW : 'Seen it? Your verdict starts the score' }),
      h('a', { class: 'vsm-how', href: '/about', text: 'How scores work' })
    ] : [
      h('div', { class: 'vsm-head' }, [h('div', { class: 'kicker', text: 'MoodnFlix verdict' }),
        tcm ? h('div', { class: 'vsm-call ' + tcm.k }, [icon(tcm.icon, 14), h('span', { text: tcm.text })]) : null]),
      h('div', { class: 'vsm-row' }, [
        // the number's colour by band: amber from 60%, white from 40%, red below (design board 27)
        h('span', { class: 'vsm-pct ' + (pct >= 60 ? 'hi' : pct >= 40 ? 'mid' : 'lo'), text: pct + '%' }),
        h('span', { class: 'vsm-cap' }, [h('b', { text: 'say it’s worth watching' }), h('span', { text: sc.tot + ' verdicts' + (sc.tot < 10 ? ' · early days' : '') })])]),
      h('div', { class: 'vsm-bar', role: 'img', 'aria-label': vs.map(function (x) { return x[1] + ' ' + Math.round(100 * sc.n[x[0]] / sc.tot) + '%'; }).join(', ') },
        vs.map(function (x) { return sc.n[x[0]] ? h('span', { style: 'flex:' + sc.n[x[0]] + ';background:' + SPLITCOL[x[0]] }) : null; })),
      h('div', { class: 'vsm-leg' }, vs.map(function (x) { return h('span', {}, [h('span', { style: 'color:' + SPLITCOL[x[0]] + ';display:inline-flex' }, [icon(vIconName(m, x[0]), 14)]), x[1] + ' ' + Math.round(100 * sc.n[x[0]] / sc.tot) + '%']); })),
      h('a', { class: 'vsm-how', href: '/about', text: 'How scores work' })
    ]);
    var left = h('div', { class: 'vs-score' }, [
      vsm,
      h('div', { class: 'kicker', text: 'MoodnFlix verdict' }),
      h('div', { class: 'vs-big' }, [
        h('span', { class: 'big', style: pct === null ? 'font-size:30px' : '', text: pct === null ? (rel ? 'Verdicts open' : 'Opens on release') : pct + '%' }),
        pct !== null ? h('span', { class: 'vs-cap', text: 'say it’s worth watching' }) : null,
        // Films in theatres: the Theatre-or-OTT suggestion, on its own line under the score (same grid row).
        theatreCall(m) ? h('span', { class: 'brk', 'aria-hidden': 'true' }) : null,
        (function () { var tc = theatreCall(m); return tc ? h('div', { class: 'thcall tp ' + tc.k }, [icon(tc.icon, 15), 'MoodnFlix says: ' + tc.text]) : null; })()
      ]),
      pct !== null ? h('div', { class: 'vs-bar', role: 'img', 'aria-label': vs.map(function (x) { return x[1] + ' ' + Math.round(100 * sc.n[x[0]] / sc.tot) + '%'; }).join(', ') },
        vs.map(function (x) { return h('span', { style: 'width:' + (100 * sc.n[x[0]] / sc.tot) + '%;background:' + SPLITCOL[x[0]] }); })) : null,
      h('div', { class: 'vs-leg' }, (pct !== null ? vs.map(function (x) {
        return h('span', { style: 'color:' + SPLITCOL[x[0]] }, [icon(vIconName(m, x[0]), 14), h('span', { class: 'note', text: x[1] + ' ' + Math.round(100 * sc.n[x[0]] / sc.tot) + '%' })]);
      }) : []).concat([h('span', { class: 'note' }, [sc.tot && pct === null ? sc.tot + (sc.tot === 1 ? ' verdict' : ' verdicts') + ' so far · the score shows at ' + MIN_SHOW : pct !== null ? sc.tot + ' verdicts' : rel ? 'Seen it? Your verdict starts the score' : 'Verdicts open on ' + fmtDate(d.releaseDate, true),
        h('br'), h('a', { href: '/about', style: 'color:var(--muted)', text: 'How scores work' })])]))
    ]);
    var mid = rel ? h('div', { class: 'vs-mine', role: 'group', 'aria-label': 'Your verdict' }, [
      h('div', { class: 'kicker', text: (vTarget ? 'Your verdict on Season ' + vTarget : 'Your verdict') + (my ? ' · tap again to clear' : '') }),
      vSeas.length > 1 ? h('div', { class: 'vseas', role: 'group', 'aria-label': 'Rate the show or a season' }, [[0, 'Whole show']].concat(vSeas.map(function (x) { return [x.n, 'S' + x.n]; })).map(function (o) {
        return h('button', { type: 'button', class: 'chip' + (o[0] === vTarget ? ' on' : ''), 'aria-pressed': String(o[0] === vTarget), text: o[1] + (o[0] && myVerdict(m.id + '#s' + o[0]) ? ' ✓' : ''), on: { click: function () { S.vSeason[m.id] = o[0]; render(); } } });
      })) : null,
      h('div', { class: 'vbtns' }, vs.map(function (x) {
        return h('button', { type: 'button', class: 'vb2 ' + x[0], 'aria-pressed': String(my === x[0]), on: { click: function () { if (vTarget) setSeasonVerdict(m.id, vTarget, x[0]); else setVerdict(m.id, x[0]); } } },
          [h('span', { class: 'vi i-' + vIconName(m, x[0]) }, [icon(vIconName(m, x[0]), 20)]), h('span', { class: 'vt' }, [h('b', { text: x[1] }), h('small', { text: x[2] })])]);
      }))
    ]) : h('div', { class: 'vs-mine' }, [
      h('div', { class: 'kicker', text: 'Releases ' + fmtDate(d.releaseDate, true) }),
      h('button', { type: 'button', class: 'btn', 'aria-pressed': String(hasReminder(m.id)), on: { click: function () { toggleRemind(m.id); } } }, [hasReminder(m.id) ? '🔔 Reminder set' : 'Remind me on release'])
    ]);
    // Third column: the lead cast, linking to their people pages (following isn't live, so no "People you follow").
    var cast = (m.data.cast || []).filter(function (c) { return c && c.name && !CREW_RE.test(c.role || '') && personSlug(c.name); });
    var cmark = cast.filter(function (c) { return c.lead; });
    // Wider screens: three faces. Phones: every lead actor (at least three, topped up from the cast list) in a row that
    // scrolls sideways; the ones past the third are hidden on wider screens (app.css .vc-x).
    var cpick = cmark.concat(cast.filter(function (c) { return cmark.indexOf(c) === -1; })).slice(0, Math.max(3, Math.min(cmark.length, 12)));
    var right = cpick.length ? h('div', { class: 'vs-peer vs-cast' }, [
      h('div', { class: 'vs-casth' }, [h('div', { class: 'kicker', text: 'Cast' }),
        h('a', { href: '#cast', class: 'vs-all', text: 'See all', on: { click: function (e) { var t = document.getElementById('cast'); if (t) { e.preventDefault(); t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } } })])
    , h('div', { class: 'vcrow' }, cpick.map(function (c, i) {
      var ph = personPhotoUrl(c.name);
      return h('a', { class: 'vcast' + (i > 2 ? ' vc-x' : ''), href: personUrl(c.name) }, [
        ph ? h('img', { src: ph, alt: '', class: 'vc-f', loading: 'lazy' }) : h('span', { class: 'vc-f', style: 'background:' + PAL[i % PAL.length][1], 'aria-hidden': 'true', text: initials(c.name) }),
        h('span', { class: 'vc-t' }, [h('b', { text: c.name })])]);
    }))]) : null;
    var third = boCall(m) || right;
    return h('section', { class: 'card vstrip' + (third ? '' : ' vs2'), id: 'verdict', 'aria-label': 'Verdict' }, [left, h('div', { class: 'vs-sep' }), mid].concat(third ? [h('div', { class: 'vs-sep' }), third] : []));
  }

  // Box office: the tiles are in place; figures come once there's a source for them.
  // Box office figures entered in Admin (₹ crore). null when none are set.
  function boData(m) {
    var d = m.data, n = function (v) { var x = parseFloat(String(v == null ? '' : v).replace(/[,₹\s]|cr(ore)?s?\.?$/ig, '')); return isFinite(x) && x > 0 ? x : null; };
    var chg = parseFloat(String(d.boDayChg == null ? '' : d.boDayChg).replace(/[%\s]/g, ''));
    var o = { gross: n(d.boGross), nett: n(d.boNett), world: n(d.boWorld), day: n(d.boDay), chg: isFinite(chg) ? chg : null, updated: /^\d{4}-\d{2}-\d{2}$/.test(d.boUpdated || '') ? d.boUpdated : '', source: String(d.boSource || '').trim(), url: safeUrl(d.boUrl) };
    return o.gross || o.nett || o.world || o.day ? o : null;
  }
  // The figures with every tile filled: India gross, India nett, worldwide gross, and the fourth tile (the latest day's
  // nett while it runs in theatres or when one is entered, else overseas = worldwide minus India gross). null otherwise,
  // so the section, and "Box Office" in the page title, only appear with the full set. Same rule in scripts/build.mjs.
  function boFull(m) {
    var b = boData(m); if (!b) return null;
    var fourth = m.data.section === 'In theatres' || b.day ? b.day : (b.world && b.gross && b.world > b.gross ? b.world - b.gross : null);
    return b.gross && b.nett && b.world && fourth ? b : null;
  }
  function crore(x) { return x == null ? '₹ — Cr' : '₹' + (Math.round(x * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' Cr'; }
  var CLUBS = [100, 250, 500, 1000, 1500, 2000];
  function boSourceLine(bo) {
    var bits = [];
    if (bo.updated) bits.push('As of ' + fmtDate(bo.updated, true));
    var src = bo.source || (bo.url ? (function () { try { return new URL(bo.url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } })() : '');
    return h('div', { class: 'note' }, [bits.join(''), bits.length && src ? ' · ' : '', src ? 'Source: ' : '', src ? (bo.url ? h('a', { href: bo.url, target: '_blank', rel: 'noopener nofollow', style: 'color:var(--muted)', text: src }) : src) : '', ' · reported figures']);
  }
  // ---------- box office in detail: daily figures (Admin > Daily figures, or the CSV import) ----------
  var WD3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function boN(v) { var x = parseFloat(String(v == null ? '' : v).replace(/[,₹\s]|cr(ore)?s?\.?$/ig, '')); return isFinite(x) && x > 0 ? x : null; }
  // Rows with a date and that day's India nett, numbered from the release date (release day = Day 1), oldest first.
  function boDays(m) {
    var rel = String(m.data.releaseDate || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(rel)) return [];
    var r0 = Date.parse(rel + 'T00:00:00'), seen = {};
    var rows = (m.data.boDaily || []).filter(function (r) { return r && /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') && boN(r.nett) != null; })
      .map(function (r) { var t = Date.parse(r.date + 'T00:00:00'); return { date: r.date, t: t, nett: boN(r.nett), dgross: boN(r.dgross), world: boN(r.world), langs: String(r.langs || '').trim(), day: Math.round((t - r0) / 864e5) + 1, wd: new Date(t).getDay() }; })
      .filter(function (r) { if (seen[r.date] || r.day < 1) return false; seen[r.date] = 1; return true; })
      .sort(function (a, b) { return a.t - b.t; });
    // Trade weeks run Friday to Thursday. Week 1 runs from release to the first Thursday at least a week in
    // (a Thursday release makes an 8-day Week 1), or to the first Thursday for weekend and early-week releases.
    var wr = new Date(r0).getDay(), minD = wr >= 3 && wr <= 5 ? 7 : 2, end1 = minD;
    while (new Date(r0 + (end1 - 1) * 864e5).getDay() !== 4) end1++;
    rows.end1 = end1;
    rows.forEach(function (r) { r.wk = r.day <= end1 ? 0 : 1 + Math.floor((r.day - end1 - 1) / 7); });
    return rows;
  }
  function wkStart(rows, k) { return k === 0 ? 1 : rows.end1 + 7 * (k - 1) + 1; }
  function wkEnd(rows, k) { return k === 0 ? rows.end1 : rows.end1 + 7 * k; }
  function dmy(r) { var p = r.date.split('-'); return WD3[r.wd] + ' ' + (+p[2]) + ' ' + MONTHS[+p[1] - 1]; }
  function pctCh(a, b) { return b ? Math.round(1000 * (a - b) / b) / 10 : null; }
  function chgEl(c, vs) { return c == null ? h('span', { class: 'note', text: '–' }) : h('span', { class: 'bochg ' + (c < 0 ? 'dn' : 'up'), text: (c < 0 ? '▼ ' : '▲ ') + Math.abs(c) + '%' + (vs ? ' ' + vs : '') }); }
  // Club tracker on India nett: crossed clubs get a tick and, when the daily rows show it, the day it was crossed.
  var NCLUBS = [100, 200, 300, 500, 1000, 1500];
  function boClubs(m, bo, rows) {
    var w = bo && bo.nett; if (!w) return null;
    var CL = NCLUBS, n = CL.length, pos = function (v) {
      if (v >= CL[n - 1]) return 100;
      var k = 0; while (k < n - 1 && v >= CL[k + 1]) k++;
      if (v < CL[0]) return 0;
      return 100 * (k + (v - CL[k]) / (CL[k + 1] - CL[k])) / (n - 1);
    };
    // Running India nett per day: the stated total when a row has one, else the sum of every day from Day 1 (only while no day is missing).
    var run = 0, full = true, cum = (m.data.boDaily || []).reduce(function (o, r) { if (r && r.date) o[r.date] = boN(r.tnett); return o; }, {});
    var tr = rows.map(function (r, i) {
      full = full && r.day === (i ? rows[i - 1].day + 1 : 1); run += r.nett;
      return { day: r.day, tot: cum[r.date] != null ? cum[r.date] : full ? Math.round(run * 100) / 100 : null };
    }).filter(function (r) { return r.tot != null; });
    var next = CL.filter(function (c) { return c > w; })[0];
    var marks = CL.map(function (c, k) {
      var done = w >= c, hi = -1;
      for (var q = 0; q < tr.length; q++) if (tr[q].tot >= c) { hi = q; break; }
      var hit = hi >= 0 ? tr[hi] : null, exact = hit && (hit.day === 1 || (hi > 0 && tr[hi - 1].tot < c && tr[hi - 1].day === hit.day - 1));
      return h('div', { class: 'bc-mark' + (done ? ' done' : '') + (c === next ? ' next' : ''), style: 'left:' + (100 * k / (n - 1)) + '%' }, [
        h('span', { class: 'bc-lab' }, ['₹' + c.toLocaleString('en-IN'), h('i', { text: ' Cr' })]), h('span', { class: 'bc-dot', 'aria-hidden': 'true', text: done ? '✓' : '' }),
        done && exact ? h('span', { class: 'bc-day', text: 'Day ' + hit.day }) : null]);
    });
    var nowX = pos(w);
    return h('div', { class: 'bo-blk' }, [
      h('div', { class: 'bo-bh' }, [h('h3', { text: 'Club tracker · India nett' }), h('span', { class: 'note' }, ['Now ', h('b', { text: crore(w) })].concat(next ? [' · ', h('b', { text: crore(next - w) }), ' to the ₹' + next.toLocaleString('en-IN') + ' Cr club'] : [' · past every club']))]),
      h('div', { class: 'bo-card bc', role: 'img', 'aria-label': 'India nett ' + crore(w) + (next ? ', ' + crore(next - w) + ' short of the ₹' + next.toLocaleString('en-IN') + ' Cr club' : '') }, [
        h('div', { class: 'bc-track' }, [h('div', { class: 'bc-fill', style: 'width:' + nowX + '%' }), h('div', { class: 'bc-now', style: 'left:' + nowX + '%' })].concat(marks))])
    ]);
  }
  function boDayByDay(m, rows) {
    S.boView = S.boView || {}; S.boAll = S.boAll || {};
    var view = S.boView[m.id] === 'table' ? 'table' : 'chart', last = rows[rows.length - 1];
    var byDay = {}; rows.forEach(function (r, i) { byDay[r.day] = r; r.prev = i && rows[i - 1].day === r.day - 1 ? rows[i - 1] : null; r.chg = r.prev ? pctCh(r.nett, r.prev.nett) : null; });
    var max = Math.max.apply(null, rows.map(function (r) { return r.nett; })), d0 = rows[0].day, d1 = last.day, span = d1 - d0 + 1;
    var sec;
    var toggle = h('span', { class: 'seg', role: 'group', 'aria-label': 'Show as' }, [['chart', 'Chart'], ['table', 'Table']].map(function (o) {
      return h('button', { type: 'button', class: o[0] === view ? 'on' : '', 'aria-pressed': String(o[0] === view), text: o[1], on: { click: function () { S.boView[m.id] = o[0]; swapInPlace($('bocoll'), boCollBlock(m), '#bocoll .seg .on'); } } });
    }));
    var body;
    if (view === 'chart') {
      var every = span > 45 ? 7 : span > 24 ? 3 : span > 14 ? 2 : 1, bars = [], xs = [];
      for (var d = d0; d <= d1; d++) {
        var r = byDay[d];
        if (!r) { bars.push(h('span', { class: 'bd-gap', 'aria-hidden': 'true' })); xs.push(h('span', { text: '' })); continue; }
        var cls = r === last ? ' last' : (r.wd === 5 || r.wd === 6 || r.wd === 0) ? ' wk' : '';
        var fx = (d - d0) / Math.max(1, span - 1); cls += fx < 0.2 ? ' tl' : fx > 0.8 ? ' tr' : '';
        var tip = 'Day ' + r.day + ' · ' + dmy(r);
        bars.push(h('button', { type: 'button', class: 'bd-bar' + cls, style: 'height:' + Math.max(2, 100 * r.nett / max) + '%', 'aria-label': tip + ': ' + crore(r.nett) + ' India nett' + (r.chg != null ? ', ' + (r.chg < 0 ? 'down ' : 'up ') + Math.abs(r.chg) + '% on the day before' : '') }, [
          h('span', { class: 'bd-tip' }, [h('b', { text: tip }), h('span', { text: 'India nett ' + crore(r.nett) }), r.chg != null ? chgEl(r.chg, 'vs Day ' + (r.day - 1)) : null])]));
        xs.push(h('span', { text: (d - d0) % every === 0 || d === d1 ? String(d) : '' }));
      }
      var weeks = [], w0 = rows[0].wk, w1 = last.wk;
      for (var wk = w0; wk <= w1; wk++) {
        var a = Math.max(d0, wkStart(rows, wk)), b = Math.min(d1, wkEnd(rows, wk));
        weeks.push(h('span', { style: 'flex:' + (b - a + 1) }, [h('i'), 'Week ' + (wk + 1) + (wkEnd(rows, wk) > d1 ? ' (so far)' : '')]));
      }
      body = h('div', { class: 'bo-card bd' }, [h('div', { class: 'bd-bars' }, bars), h('div', { class: 'bd-x', 'aria-hidden': 'true' }, xs), h('div', { class: 'bd-w', 'aria-hidden': 'true' }, weeks),
        h('div', { class: 'bd-key note' }, [h('span', {}, [h('i', { class: 'wk' }), 'Fri–Sun']), h('span', {}, [h('i'), 'Mon–Thu']), h('span', {}, [h('i', { class: 'last' }), 'Latest day'])])]);
    } else {
      var all = !!S.boAll[m.id], list = rows.slice().reverse(), show = all ? list : list.slice(0, 7);
      var running = rows[0].day === 1 && rows.length === d1, anyG = rows.some(function (r) { return r.dgross; }); // running: every day from Day 1 is there
      var acc = 0, run = {}; rows.forEach(function (r) { acc += r.nett; run[r.day] = acc; });
      body = h('div', { class: 'bo-card' }, [h('table', { class: 'bo-tbl' }, [
        h('thead', {}, [h('tr', {}, [h('th', { text: 'Day' }), h('th', { text: 'Date' }), h('th', { class: 'n', text: 'India nett' })].concat(anyG ? [h('th', { class: 'n', text: 'India gross' })] : []).concat([h('th', { class: 'n', text: 'Change' })]).concat(running ? [h('th', { class: 'n', text: 'Running India nett' })] : []))]),
        h('tbody', {}, show.map(function (r) {
          return h('tr', {}, [h('td', {}, [h('b', { text: 'Day ' + r.day })]), h('td', { class: 'note', text: dmy(r) }), h('td', { class: 'n', text: crore(r.nett) })].concat(anyG ? [h('td', { class: 'n', text: r.dgross ? crore(r.dgross) : '–' })] : []).concat([h('td', { class: 'n' }, [chgEl(r.chg)])]).concat(running ? [h('td', { class: 'n', text: crore(run[r.day]) })] : []));
        }))]),
        list.length > 7 ? h('button', { type: 'button', class: 'btn more', 'aria-expanded': String(all), text: all ? 'Show fewer' : 'Show all ' + list.length + ' days', on: { click: function () { S.boAll[m.id] = !all; swapInPlace($('bocoll'), boCollBlock(m), '#bocoll .bo-card .btn.more'); } } }) : null]);
    }
    // Quick stats: opening day, opening weekend (release day to the first Sunday), best day, Mon–Thu average in the latest week.
    var first = byDay[1], sun = 0; for (var k = 1; k <= 7; k++) { if (byDay[k] && byDay[k].wd === 0) { sun = k; break; } }
    var owk = null; if (first && sun) { owk = 0; for (k = 1; k <= sun; k++) { if (!byDay[k]) { owk = null; break; } owk += byDay[k].nett; } }
    var best = rows.reduce(function (a, r) { return !a || r.nett > a.nett ? r : a; }, null);
    var lw = last.wk, wdays = rows.filter(function (r) { return r.wk === lw && r.wd >= 1 && r.wd <= 4; });
    var stats = [first ? ['Opening day', crore(first.nett), dmy(first)] : null, owk != null ? ['Opening weekend', crore(owk), 'Days 1–' + sun] : null,
      ['Best day', crore(best.nett), 'Day ' + best.day + ' · ' + WD3[best.wd]],
      wdays.length >= 2 ? ['Mon–Thu average', crore(wdays.reduce(function (a, r) { return a + r.nett; }, 0) / wdays.length), 'Week ' + (lw + 1)] : null].filter(Boolean);
    return h('div', { class: 'bo-blk' }, [h('div', { class: 'bo-bh' }, [h('h3', { text: 'Day by day · India nett' }), toggle]), body,
      h('div', { class: 'bo-stats' }, stats.map(function (t) { return h('div', { class: 'bo-tile' }, [h('span', { class: 'kicker', text: t[0] }), h('span', { class: 'bo-v on sm', text: t[1] }), h('span', { class: 'note', text: t[2] })]); }))]);
  }
  function boWeeks(rows) {
    var last = rows[rows.length - 1].day, wk = {};
    rows.forEach(function (r) { (wk[r.wk] = wk[r.wk] || []).push(r); });
    var keys = Object.keys(wk).map(Number).sort(function (a, b) { return a - b; }); if (keys.length < 1) return null;
    var anyG = rows.some(function (r) { return r.dgross; });
    var prevFull = null;
    var trs = keys.map(function (k) {
      var len = wkEnd(rows, k) - wkStart(rows, k) + 1, list = wk[k], sum = list.reduce(function (a, r) { return a + r.nett; }, 0), ended = wkEnd(rows, k) <= last, full = list.length === len;
      var gs = list.every(function (r) { return r.dgross; }) ? list.reduce(function (a, r) { return a + r.dgross; }, 0) : null;
      var note = full ? '' : ended ? ' · ' + list.length + ' of ' + len + ' days' : ' · so far';
      var c = full && prevFull != null ? pctCh(sum, prevFull) : null; if (full) prevFull = sum; else prevFull = null;
      return h('tr', {}, [h('td', {}, [h('b', { text: 'Week ' + (k + 1) })]), h('td', { class: 'note', text: 'Days ' + wkStart(rows, k) + '–' + Math.min(wkEnd(rows, k), ended ? wkEnd(rows, k) : last) + note }), h('td', { class: 'n', text: crore(sum) })].concat(anyG ? [h('td', { class: 'n', text: gs != null ? crore(gs) : '–' })] : []).concat([h('td', { class: 'n' }, [chgEl(c)])]));
    });
    return h('div', {}, [h('div', { class: 'bo-bh' }, [h('h3', { text: 'Week by week' })]), h('div', { class: 'bo-card' }, [h('table', { class: 'bo-tbl' }, [
      h('thead', {}, [h('tr', {}, [h('th', { text: 'Week' }), h('th', { text: 'Days' }), h('th', { class: 'n', text: 'India nett' })].concat(anyG ? [h('th', { class: 'n', text: 'India gross' })] : []).concat([h('th', { class: 'n', text: 'vs week before' })]))]), h('tbody', {}, trs)])])]);
  }
  var LANG_COL = ['#F5A524', '#7FB2FF', '#B58CFF', '#7BD88F', '#FF7A6B', '#5FD3C6'];
  function boLangs(rows, bo) {
    var ov = bo && bo.world && bo.gross && bo.world > bo.gross ? (Math.round(1000 * bo.gross / bo.world) / 10) + '% / ' + (Math.round(1000 * (bo.world - bo.gross) / bo.world) / 10) + '%' : '';
    var r = rows.slice().reverse().filter(function (x) { return x.langs; })[0]; if (!r) return null;
    var parts = r.langs.split(/[,;]/).map(function (t) { var mm = t.trim().match(/^([A-Za-z][A-Za-z .]*?)\s*[:\-]?\s*₹?\s*([\d.]+)/); return mm ? [mm[1].trim(), parseFloat(mm[2])] : null; }).filter(function (x) { return x && x[1] > 0; });
    if (parts.length < 2) return null;
    var tot = parts.reduce(function (a, x) { return a + x[1]; }, 0);
    return h('div', {}, [h('div', { class: 'bo-bh' }, [h('h3', { text: 'By language' }), h('span', { class: 'note', text: 'India nett, Days 1–' + r.day })]),
      h('div', { class: 'bo-card' }, [h('div', { class: 'bl-bar', role: 'img', 'aria-label': parts.map(function (x) { return x[0] + ' ' + Math.round(100 * x[1] / tot) + '%'; }).join(', ') }, parts.map(function (x, i) { return h('span', { style: 'width:' + (100 * x[1] / tot) + '%;background:' + LANG_COL[i % LANG_COL.length] }); })),
        h('div', { class: 'bl-key' }, parts.map(function (x, i) { return h('span', { class: 'note' }, [h('i', { style: 'background:' + LANG_COL[i % LANG_COL.length] }), x[0] + ' ' + crore(x[1]) + ' · ' + (Math.round(1000 * x[1] / tot) / 10) + '%']); })),
        ov ? h('div', { class: 'bl-ov note' }, ['India gross / overseas', h('b', { text: ov })]) : null])]);
  }

  // Box office: tiles from the Admin figures, shown only when every tile has a figure (boFull).
  function boxOfficeBlock(m) {
    if (isTv(m) || isOtt(m) || !released(m)) return null;
    var bo = boFull(m), live = m.data.section === 'In theatres', dt = String(m.data.releaseDate || '');
    if (!bo) return null;
    var b = bo;
    // Which day the latest figure is for: days from release to "Figures as of", counting release day as Day 1.
    var dayN = b.updated && /^\d{4}-\d{2}-\d{2}$/.test(dt) ? Math.round((new Date(b.updated + 'T00:00:00') - new Date(dt + 'T00:00:00')) / 864e5) + 1 : 0;
    var dayLab = dayN > 0 ? 'Day ' + dayN + ' · nett' : 'Latest day · nett';
    var daySub = b.chg != null && b.chg !== 0 ? h('span', { class: 'note bochg ' + (b.chg < 0 ? 'dn' : 'up') }, [(b.chg < 0 ? '▼ ' : '▲ ') + Math.abs(b.chg) + '% vs ' + (dayN > 1 ? 'Day ' + (dayN - 1) : 'the day before')]) : 'India';
    var tiles = [['India gross', b.gross, 'before taxes'], ['India nett', b.nett, 'after taxes'], ['Worldwide gross', b.world, 'India + overseas'],
      live || b.day ? [dayLab, b.day, daySub] : ['Overseas gross', b.world && b.gross && b.world > b.gross ? b.world - b.gross : null, 'outside India']];
    return h('section', { class: 'tsec', id: 'boxoffice', 'aria-labelledby': 'h-bo' }, [
      h('div', { class: 'tsec-h' }, [h('h2', { id: 'h-bo' }, [m.data.title + ' box office']), bo ? null : h('span', { class: 'soon', text: 'Coming soon' })]),
      h('div', { class: 'bo-tiles' }, tiles.map(function (t) {
        return h('div', { class: 'bo-tile' }, [h('span', { class: 'kicker', text: t[0] }), h('span', { class: 'bo-v' + (t[1] == null ? '' : ' on'), text: crore(t[1]) }), typeof t[2] === 'string' ? h('span', { class: 'note', text: t[2] }) : t[2]]);
      })),
      bo ? boSourceLine(bo) : h('div', { class: 'note', text: live ? 'Collections will show here while it runs in theatres.' : 'Collections will show here.' })
    ].concat(boMore(m, bo)));
  }
  // With 2 or more days of figures: the club tracker, day by day, week by week and the language split.
  function boMore(m, bo) {
    return bo ? [boClubs(m, bo, boDays(m))] : [];
  }
  // Box office collections (its own section, above Reviews): day by day, week by week and the language split. Needs 2 or more days.
  function boCollBlock(m) {
    if (isTv(m) || isOtt(m) || !released(m)) return null;
    var bo = boData(m), rows = boDays(m); if (!bo || rows.length < 2) return null;
    var wk = boWeeks(rows), lg = boLangs(rows, bo);
    return h('section', { class: 'tsec', id: 'bocoll', 'aria-labelledby': 'h-bocoll' }, [
      h('div', { class: 'tsec-h' }, [h('h2', { id: 'h-bocoll', text: 'Box office collections' })]),
      boDayByDay(m, rows), wk || lg ? h('div', { class: 'bo-2col' + (lg ? '' : ' one') }, [wk, lg]) : null]);
  }
  // The box office call in the verdict strip: will it reach the next club? Votes live in each person's public verdicts doc (bo).
  function boCall(m) {
    var bo = boData(m); if (!bo || !bo.world || m.data.section !== 'In theatres' || isTv(m) || isOtt(m)) return null;
    var next = CLUBS.filter(function (c) { return c > bo.world; })[0], prev = CLUBS.filter(function (c) { return c <= bo.world; }).pop() || 0;
    var key = m.id + ':' + (next || 'done'), mine = S.uid && S.verdicts[S.uid] && (S.verdicts[S.uid].bo || {})[key];
    var y = 0, n = 0;
    Object.keys(S.verdicts).forEach(function (u) { var x = (S.verdicts[u].bo || {})[key]; if (x === 'y') y++; else if (x === 'n') n++; });
    var vote = function (val) {
      if (!needUser() || writing.v || !verdictsReady()) return;
      var cur = clone(S.verdicts[S.uid] || { v: {} }); cur.v = cur.v || {}; cur.bo = cur.bo || {};
      if (cur.bo[key] === val) delete cur.bo[key]; else cur.bo[key] = val;
      cur.at = new Date().toISOString(); S.verdicts[S.uid] = cur; if (!patchTitleBits()) render();
      writing.v = true; guard(S.db.doc('verdicts/' + S.uid).set(cur)).then(function () { writing.v = false; });
    };
    var pctTo = next ? Math.max(4, Math.min(100, Math.round(100 * (bo.world - prev) / (next - prev)))) : 100;
    var tot = y + n;
    return h('div', { class: 'vs-peer vs-bo' }, [
      h('div', { class: 'kicker' }, [h('span', { style: 'color:#7BD88F', text: '● ' }), 'Box office', bo.updated ? ' · as of ' + fmtDate(bo.updated) : '']),
      h('div', { class: 'vs-big' }, [h('span', { class: 'bo-big', text: crore(bo.world) }), h('span', { class: 'note', text: 'worldwide' })]),
      h('div', { class: 'vs-bar' }, [h('span', { style: 'width:' + pctTo + '%;background:var(--accent)' })]),
      h('div', { class: 'vs-bofoot' }, [
        h('div', { class: 'bogap', text: next ? crore(next - bo.world) + ' to the ₹' + next.toLocaleString('en-IN') + ' Cr club' : 'Past the ₹2,000 Cr club' }),
        next ? h('div', { class: 'bocall' }, [h('span', { class: 'boq', text: 'Will it get there?' })].concat([['y', 'Yes'], ['n', 'No']].map(function (o) {
          return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(mine === o[0]), 'aria-label': (o[0] === 'y' ? 'Yes, it will' : 'No, it falls short'), on: { click: function () { vote(o[0]); } } }, [o[1] + (mine && tot ? ' · ' + Math.round(100 * (o[0] === 'y' ? y : n) / tot) + '%' : '')]);
        })).concat(mine && tot ? [h('span', { class: 'note', text: tot + (tot === 1 ? ' call' : ' calls') })] : [])) : null
      ])
    ]);
  }


  // Videos are split into their own sections: Trailers (a player with every trailer under it), Songs, Interviews and Episodes (grids that play in place).
  function vidGroups(m, items) {
    var g = { trailers: [], songs: [], extras: [], interviews: [], episodes: [] };
    items.forEach(function (x, i) {
      var k = x.cat === 'extras' ? 'extras' : x.cat === 'interviews' || /interview/i.test(x.kind) ? 'interviews' : x.cat === 'songs' ? 'songs' : x.cat === 'episodes' ? 'episodes' : 'trailers';
      g[k].push(i);
    });
    return [['trailers', isTv(m) ? 'Trailers & promos' : 'Trailers'], ['songs', 'Songs'], ['interviews', 'Cast interviews'], ['extras', 'Fan videos'], ['episodes', 'Episodes']]
      .filter(function (k) { return g[k[0]].length; }).map(function (k) { return { id: k[0], label: k[1], idx: g[k[0]] }; });
  }
  function vThumb(m, y, w) {
    if (y.yt) return h('img', { src: y.thumb && y.thumbHd && w > 400 ? y.thumb : 'https://i.ytimg.com/vi/' + y.yt + '/' + (w > 400 ? 'hqdefault' : 'mqdefault') + '.jpg', alt: '', width: 320, height: 180, loading: 'lazy' });
    var a = artLazy(m, 'banner', 640); return h('span', { class: 'ph', style: a.style, 'data-bg': a.bg });
  }
  // Under a video card: its singers (or people) and length; the type when neither is known.
  function vSub(y, can) {
    var bits = [y.artists, y.dur].filter(Boolean);
    return h('span', { class: 'note vsub', text: bits.length ? bits.join(' · ') : can ? y.kind : y.kind + ' · link coming' });
  }
  function vidStage(m, items, i, playing, onClose) {
    var d = m.data, x = items[i], media = null;
    if (playing && x.yt) media = ytClock(h('iframe', { src: 'https://www.youtube-nocookie.com/embed/' + x.yt + '?autoplay=1&rel=0&playsinline=1&modestbranding=1&enablejsapi=1&origin=' + encodeURIComponent(location.origin),
      title: d.title + ' · ' + x.title, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' }));
    else if (playing && x.clip) {
      media = h('video', { src: x.clip, controls: true, autoplay: true, playsinline: true, preload: 'auto' });
      media.setAttribute('aria-label', d.title + ' · ' + x.title);
      setTimeout(function () { safePlay(media); }, 0);
    }
    var bg = x.yt ? 'background-image:url("https://i.ytimg.com/vi/' + x.yt + '/' + (x.thumbHd ? 'maxresdefault' : 'hqdefault') + '.jpg")' : art(m, 'banner');
    var stage = h('div', { class: 'stage' + (playing ? ' on' : ''), style: playing ? '' : bg }, playing ? [media] : [
      h('div', { class: 'shade' }),
      h('div', { class: 'top' }, [h('span', { class: 'kb', text: String(x.kind).toUpperCase() })]),
      x.yt || x.clip ? h('button', { type: 'button', class: 'big', 'aria-label': 'Play ' + x.title, on: { click: function () { playVid(m.id, i); } } }, [h('span', { 'aria-hidden': 'true', text: '▶' })])
        : h('div', { class: 'big off', text: 'Link coming' })
    ]);
    var vp = videoPaths(d).filter(function (p) { return p.yt === x.yt; })[0];
    // A Pause / Play button beside the player, so it can always be paused from the page, not only by tapping inside
    // YouTube's frame (which some browsers and phones don't pass the tap to).
    var pp = null;
    if (playing && media) {
      var on = true, YT = 'https://www.youtube-nocookie.com';
      var paintPP = function () { pp.replaceChild(tic(on ? 'pause' : 'play', 16), pp.firstChild); pp.lastChild.textContent = on ? 'Pause' : 'Play'; pp.setAttribute('aria-label', (on ? 'Pause ' : 'Play ') + x.title); };
      pp = h('button', { type: 'button', class: 'btn small vpp', on: { click: function () {
        if (media.tagName === 'VIDEO') { if (media.paused) safePlay(media); else media.pause(); return; }
        try { media.contentWindow.postMessage(JSON.stringify({ event: 'command', func: on ? 'pauseVideo' : 'playVideo', args: [], id: 'rs-inl', channel: 'widget' }), YT); } catch (e) {}
        on = !on; paintPP();
      } } }, [tic('pause', 16), h('span', { text: 'Pause' })]);
      if (media.tagName === 'VIDEO') {
        media.addEventListener('play', function () { on = true; paintPP(); }); media.addEventListener('pause', function () { on = false; paintPP(); });
      } else {
        var onSt = function (e) {
          if (!media.isConnected) { window.removeEventListener('message', onSt); return; }
          if (e.origin !== YT || e.source !== media.contentWindow) return;
          var mm; try { mm = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (er) { return; }
          var ps = mm && mm.event === 'onStateChange' ? mm.info : mm && mm.info && typeof mm.info === 'object' ? mm.info.playerState : undefined;
          if (ps === 1 || ps === 3) { if (!on) { on = true; paintPP(); } } else if (ps === 2 || ps === 0) { if (on) { on = false; paintPP(); } }
        };
        window.addEventListener('message', onSt);
        media.addEventListener('load', function () { setTimeout(function () { try { media.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 'rs-inl', channel: 'widget' }), YT); } catch (e) {} }, 1200); });
      }
    }
    var info = h('div', { class: 'thx-i' }, [
      h('div', { style: 'min-width:0' }, [h('div', { class: 'kicker', style: 'color:var(--accent)', text: playing ? 'Now playing' : x.kind }), h('h3', { text: x.title })]),
      h('div', { class: 'thx-c' }, [
        pp,
        playing && media ? miniBtn('btn small', function () {
          var t = media.tagName === 'VIDEO' ? media.currentTime : media._t;
          var was = S.vplay ? S.vplay.i : -1; S.vplay = null; if (!refreshVideos(m.id, [was])) { S.vKeep = null; render(true); }
          toMini(m, x, t);
        }) : null,
        vp ? h('button', { type: 'button', class: 'btn small', 'aria-label': 'Share ' + x.title, text: 'Share', on: { click: function () { shareVideo(m, vp, movieUrl(m) + vp.path); } } }) : null,
        onClose ? h('button', { type: 'button', class: 'btn small', 'aria-label': 'Close player', text: 'Close', on: { click: onClose } }) : null
      ])
    ]);
    return [stage, info];
  }
  function vidSection(m, g, items) {
    S.vsel = S.vsel || {}; S.vmore = S.vmore || {};
    var key = m.id + ':' + g.id, pl = S.vplay && S.vplay.mid === m.id && g.idx.indexOf(S.vplay.i) !== -1 ? S.vplay.i : -1;
    var playing = pl !== -1 && !!(items[pl].yt || items[pl].clip);
    var kids = [h('div', { class: 'tsec-h' }, [h('h2', { id: 'h-' + g.id }, [m.data.title + ' ' + g.label.toLowerCase(), ' ', seeN() ? h('span', { class: 'cnt', text: String(g.idx.length) }) : null])])];
    var stop = function () { var was = S.vplay ? S.vplay.i : -1; S.vplay = null; if (!refreshVideos(m.id, [was])) { S.vKeep = null; render(true); } };
    var vurl = function (y) { return y.yt ? videoUrl(m, y.yt) : ''; };
    if (g.id === 'trailers') {
      var cur = playing ? pl : (g.idx.indexOf(S.vsel[key]) !== -1 ? S.vsel[key] : g.idx[0]);
      kids = kids.concat(vidStage(m, items, cur, playing, null));
      if (g.idx.length > 1) kids.push(h('div', { class: 'vgrid' }, g.idx.map(function (i) {
        var y = items[i], sel = i === cur, can = !!(y.yt || y.clip), u = vurl(y);
        return h(u ? 'a' : 'button', { class: 'vcard', href: u || null, type: u ? null : 'button', 'aria-current': sel ? 'true' : 'false', 'aria-disabled': can ? null : 'true', on: { click: function (e) { if (!can) return; e.preventDefault(); playVid(m.id, i); } } }, [
          h('span', { class: 'th' }, [vThumb(m, y, 640), y.dur ? h('span', { class: 'dur', text: y.dur }) : null, sel && playing ? h('span', { class: 'pl', text: 'Playing' }) : h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
          h('span', { class: 'tt', text: y.title }), vSub(y, can)
        ]);
      })));
    } else {
      if (pl !== -1) kids = kids.concat(vidStage(m, items, pl, playing, stop));
      var all = !!S.vmore[key], show = all ? g.idx : g.idx.slice(0, 6);
      kids.push(h('div', { class: 'vgrid' }, show.map(function (i) {
        var y = items[i], on = i === pl, can = !!(y.yt || y.clip), u = vurl(y);
        return h(u ? 'a' : 'button', { class: 'vcard', href: u || null, type: u ? null : 'button', 'aria-current': on ? 'true' : 'false', 'aria-disabled': can ? null : 'true', 'aria-label': y.spoil ? y.title + ' (spoilers)' : null, on: { click: function (e) { if (!can) return; e.preventDefault(); playVid(m.id, i, true); } } }, [
          h('span', { class: 'th' + (y.blur && !on ? ' pcsp' : '') }, [vThumb(m, y, 640), y.spoil ? h('span', { class: 'sptag', text: 'Spoilers · post-credit scene' }) : null, y.dur ? h('span', { class: 'dur', text: y.dur }) : null, on ? h('span', { class: 'pl', text: 'Playing' }) : h('span', { class: 'pb', 'aria-hidden': 'true', text: '▶' })]),
          h('span', { class: 'tt', text: y.title }), vSub(y, can)
        ]);
      })));
      if (g.idx.length > 6) kids.push(h('button', { type: 'button', class: 'btn more', 'aria-expanded': String(all), text: all ? 'Show fewer' : 'Show all ' + g.idx.length + ' ' + g.label.toLowerCase(), on: { click: function () { S.vmore[key] = !all; if (!refreshVideos(m.id, g.idx)) { if (!S.vplay) S.vKeep = null; render(true); } } } }));
    }
    var sec = h('section', { class: 'tsec vsec' + (playing ? ' playing' : ''), id: g.id, 'aria-labelledby': 'h-' + g.id }, kids);
    sec._mid = m.id;
    if (playing) S.vKeep = sec;
    return sec;
  }

  // Story: the synopsis, in full. The banner shows the one-line hook instead.
  function storyBlock(m) {
    var d = m.data, text = String(d.synopsis || '').trim();
    if (!text && window.RS_ABOUT) { var a = aboutBlock(m); return a ? (a.classList.add('tsec'), a.classList.remove('card'), a) : null; }
    if (!text) return null;
    return h('section', { class: 'tsec', id: 'about' }, [h('h2', { text: 'Story' }), h('p', { class: 'story', text: text })]);
  }

  // Cast & crew: the two leads large, key crew by role, then everyone else.
  // Cast seasons from Admin ("3", "1-2", "1, 3") as a short tag: "S3", "S1–2", "S1, S3".
  function seasonsText(v) { var t = String(v || '').trim(); if (!t) return ''; return t.split(/\s*,\s*/).map(function (p) { return 'S' + p.replace(/\s*(?:-|–|to)\s*/i, '–'); }).join(', '); }
  function castBlock(m) {
    var d = m.data, all = (d.cast || []).filter(function (c) { return c && c.name; }), tv = isTv(m);
    var crew = all.filter(function (c) { return CREW_RE.test(c.role || ''); });
    var actors = all.filter(function (c) { return !CREW_RE.test(c.role || ''); });
    String(d.director || '').split(/,| and /).map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (nm) {
      if (!crew.some(function (c) { return personSlug(c.name) === personSlug(nm); })) crew.unshift({ name: nm, role: tv ? 'Created by' : 'Director' });
    });
    var box = h('section', { class: 'tsec', id: 'cast', 'aria-labelledby': 'h-cast' }, [h('div', { class: 'tsec-h' }, [h('h2', { id: 'h-cast', text: 'Cast & crew' }),
      all.length ? h('span', { class: 'note', text: actors.length + ' cast · ' + crew.length + ' crew' }) : null])]);
    if (!actors.length && !crew.length) { box.appendChild(h('div', { class: 'note', text: 'Cast and crew not added yet.' })); return box; }
    var face = function (c, i, cls) {
      var ph = personPhotoUrl(c.name);
      return ph ? h('img', { src: ph, alt: '', class: cls, loading: 'lazy' }) : h('span', { class: cls, style: 'background:' + PAL[i % PAL.length][1], 'aria-hidden': 'true', text: initials(c.name) });
    };
    // No aria-label: the card's visible text (name, role or character) is its name for screen readers too.
    var link = function (c, cls, kids) { var pk = personSlug(c.name); return pk ? h('a', { class: cls, href: personUrl(c.name) }, kids) : h('div', { class: cls }, kids); };
    var sub = function (c) { return [CREW_RE.test(c.role || '') ? c.role : charOf(c) || (HOST_RE.test(c.role || '') ? String(c.role).replace(/^as\s+/i, '') : ''), tv && c.seasons ? seasonsText(c.seasons) : '', tv ? epText(c.episodes) : '', tv ? c.year || '' : ''].filter(Boolean).join(' · '); };
    // Leads: the cast marked ★ in Admin; with none marked, the first two actors.
    var marked = actors.filter(function (c) { return c.lead; });
    var leads = marked.length ? marked : actors.slice(0, actors.length > 2 ? 2 : actors.length);
    var rest = actors.filter(function (c) { return leads.indexOf(c) === -1; });
    if (leads.length) box.appendChild(h('div', { class: 'leads' + (leads.length > 2 ? ' three' : '') }, leads.map(function (c, i) {
      return link(c, 'lead card', [face(c, i, 'lf'), h('span', { class: 'lt' }, [h('span', { class: 'lbadge', text: 'Lead' }), h('span', { class: 'ln', text: c.name }), sub(c) ? h('span', { class: 'note', text: sub(c) }) : null])], c.name + ', lead');
    })));
    if (crew.length) {
      var byRole = [], at = {};
      crew.forEach(function (c) { var r = (c.role || 'Crew').trim(), k = r.toLowerCase(); if (!(k in at)) { at[k] = byRole.length; byRole.push({ role: r, people: [] }); } byRole[at[k]].people.push(c); });
      box.appendChild(h('div', { class: 'crew card' }, byRole.map(function (r) {
        var names = []; r.people.forEach(function (c, j) { if (j) names.push(', '); names.push(personSlug(c.name) ? h('a', { href: personUrl(c.name), text: c.name }) : c.name); });
        return h('div', { class: 'cr' }, [h('span', { class: 'kicker', text: r.role }), h('span', { class: 'crn' }, names)]);
      })));
    }
    if (rest.length) {
      S.castAll = S.castAll || {};
      var open = !!S.castAll[m.id], show = open ? rest : rest.slice(0, 12);
      box.appendChild(h('div', { class: 'castg' }, show.map(function (c, i) {
        return link(c, 'cp', [face(c, i + 2, 'c'), h('span', { class: 'cn', style: 'font-size:14px;font-weight:600', text: c.name }), sub(c) ? h('span', { class: 'note', text: sub(c) }) : null], c.name + (charOf(c) ? ', as ' + charOf(c) : c.role ? ', ' + c.role : '') + ' — see all titles');
      })));
      if (rest.length > 12) box.appendChild(h('button', { type: 'button', class: 'btn more', 'aria-expanded': String(open), text: open ? 'Show fewer' : 'Show all ' + actors.length + ' cast', on: { click: function () { S.castAll[m.id] = !open; swapInPlace(box, castBlock(m), '#cast .btn.more'); } } }));
    }
    return box;
  }


  // Title page: after a vote, redraw only the verdict strip, the fan poll and the review box (no full redraw, no image reloads).
  function patchTitleBits() {
    if (S.route !== 'title' || !S.loaded) return false;
    var m = findMovie(S.param), v = $('view-title'); if (!m || !v || !v.classList.contains('tpage')) return false;
    var strip = v.querySelector('.vstrip'); if (!strip) return false;
    var sy = window.scrollY;
    strip.replaceWith(verdictStrip(m, released(m)));
    var lb = v.querySelector('.listbtn'); if (lb) lb.replaceWith(listBtn(m));
    fillNames();
    var poll = $('poll'), np = pollBlock(m); if (poll && np) poll.replaceWith(np);
    if (window.scrollY !== sy) window.scrollTo(0, sy);
    return true;
  }
  // Swap one section for its redrawn copy without redrawing the page, so the scroll position stays put; keeps focus on the toggle.
  function swapInPlace(oldEl, newEl, focusSel) {
    if (!oldEl || !newEl || !oldEl.parentNode) { render(true); return; }
    var sy = window.scrollY;
    oldEl.replaceWith(newEl);
    if (window.scrollY !== sy) window.scrollTo(0, sy);
    var f = focusSel && document.querySelector(focusSel); if (f) f.focus({ preventScroll: true });
  }
  // ---------- posters: one scrolling row, filter chips, and a full-screen viewer ----------
  // Only posters with a permission picked in Admin are shown (distributor permission, or official art re-hosted).
  var POSTER_PERM = /^(distributor permission|official art, re-hosted)$/i;
  function postersOf(m) {
    if (m.data.hidePosters) return [];
    return (m.data.posters || []).filter(function (p) { return p && safeUrl(p.url) && POSTER_PERM.test(String(p.permission || '').trim()); });
  }
  // Posters stay the studio's: no right-click menu, no dragging the image out, no long-press save.
  function guardImg(el) {
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    el.addEventListener('dragstart', function (e) { e.preventDefault(); });
    return el;
  }
  function posterImg(p, w, alt) {
    var img = h('img', { src: cld(p.url, w), alt: alt, loading: 'lazy', draggable: 'false', width: 400, height: 600 });
    return guardImg(img);
  }
  function postersBlock(m) {
    var all = postersOf(m); if (all.length < 2) return null;
    var d = m.data; S.pfilt = S.pfilt || {};
    var kinds = []; all.forEach(function (p) { var k = p.kind || 'Poster'; if (kinds.indexOf(k) === -1) kinds.push(k); });
    var f = kinds.indexOf(S.pfilt[m.id]) !== -1 ? S.pfilt[m.id] : 'All';
    var list = all.map(function (p, i) { return { p: p, i: i }; }).filter(function (x) { return f === 'All' || (x.p.kind || 'Poster') === f; });
    var track = h('div', { class: 'prow', role: 'list' }, list.map(function (x) {
      var p = x.p, name = p.label || (p.kind || 'Poster');
      return h('div', { role: 'listitem', class: 'pcard' }, [
        h('button', { type: 'button', class: 'pth', 'aria-label': 'Open ' + name + ' larger', on: { click: function () { openPosterViewer(m, x.i); } } }, [
          posterImg(p, 500, d.title + ' ' + name.toLowerCase()), p.kind ? h('span', { class: 'ptag', text: p.kind }) : null]),
        h('span', { class: 'pcap', text: name }), h('span', { class: 'note psub', text: [p.kind, p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? fmtDate(p.date, true) : ''].filter(Boolean).join(' · ') })
      ]);
    }));
    var scroll = function (dir) { track.scrollBy({ left: dir * Math.max(200, track.clientWidth * 0.8), behavior: 'smooth' }); };
    // The row's scrollbar is hidden; the arrows grey out at either end instead.
    var lBtn, rBtn, syncArr = function () {
      if (!lBtn) return; var max = track.scrollWidth - track.clientWidth - 2;
      lBtn.disabled = track.scrollLeft <= 2; rBtn.disabled = track.scrollLeft >= max;
    };
    track.addEventListener('scroll', syncArr, { passive: true });
    setTimeout(syncArr, 0); window.addEventListener('resize', syncArr);
    var sec = h('section', { class: 'tsec psec', id: 'posters', 'aria-labelledby': 'h-posters' }, [
      h('div', { class: 'tsec-h' }, [h('h2', { id: 'h-posters' }, [d.title + ' posters', ' ', seeN() ? h('span', { class: 'cnt', text: String(all.length) }) : null]),
        h('span', { class: 'parr' }, [
          lBtn = h('button', { type: 'button', class: 'pib', 'aria-label': 'Scroll posters left', on: { click: function () { scroll(-1); } } }, ['‹']),
          rBtn = h('button', { type: 'button', class: 'pib', 'aria-label': 'Scroll posters right', on: { click: function () { scroll(1); } } }, ['›'])])]),
      kinds.length > 1 ? h('div', { class: 'pchips', role: 'group', 'aria-label': 'Filter posters' }, ['All'].concat(kinds).map(function (k) {
        var n = k === 'All' ? all.length : all.filter(function (p) { return (p.kind || 'Poster') === k; }).length;
        return h('button', { type: 'button', class: 'chip' + (k === f ? ' on' : ''), 'aria-pressed': String(k === f), on: { click: function () {
          S.pfilt[m.id] = k; swapInPlace(sec, postersBlock(m), '#posters .pchips .chip.on');
        } } }, [k, ' ', h('span', { class: 'n', text: String(n) })]);
      })) : null,
      track
    ]);
    return sec;
  }
  function openPosterViewer(m, start) {
    var all = postersOf(m); if (!all.length) return;
    var d = m.data, i = Math.max(0, Math.min(start, all.length - 1)), back = document.activeElement;
    var box = h('div', { class: 'pview', role: 'dialog', 'aria-modal': 'true', 'aria-label': d.title + ' posters' });
    var close = function () { document.removeEventListener('keydown', onKey); box.remove(); document.body.style.overflow = ''; if (back && back.focus) back.focus(); };
    var go = function (n) { i = (n + all.length) % all.length; paint(); };
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); }
    }
    function paint() {
      var p = all[i], name = p.label || p.kind || 'Poster';
      box.innerHTML = '';
      var big = h('div', { class: 'pvimg' }, [posterImg(p, 1400, d.title + ' ' + name.toLowerCase())]);
      var tx0 = null;
      big.addEventListener('touchstart', function (e) { tx0 = e.touches[0].clientX; }, { passive: true });
      big.addEventListener('touchend', function (e) { if (tx0 === null) return; var dx = e.changedTouches[0].clientX - tx0; tx0 = null; if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1)); });
      var perm = /official/i.test(p.permission) ? 'Official art' : 'Shown with distributor permission';
      box.appendChild(h('div', { class: 'pv-top' }, [h('span', { class: 'note', text: (i + 1) + ' of ' + all.length + (p.kind ? ' · ' + p.kind : '') }),
        h('button', { type: 'button', class: 'pib', 'aria-label': 'Close', on: { click: close } }, ['✕'])]));
      box.appendChild(h('div', { class: 'pv-mid' }, [
        all.length > 1 ? h('button', { type: 'button', class: 'pib pv-nav pv-prev', 'aria-label': 'Previous poster', on: { click: function () { go(i - 1); } } }, ['‹']) : null,
        big,
        h('div', { class: 'pv-info' }, [
          h('h2', { text: name }),
          h('div', { class: 'note' }, [
            p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? h('div', { text: 'Released ' + fmtDate(p.date, true) }) : null,
            h('div', { text: 'Official poster' + (p.credit ? ' · ' + p.credit : '') }),
            h('div', { class: 'pv-ok', text: '✓ ' + perm })]),
          h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [h('button', { type: 'button', class: 'btn primary', text: navigator.share ? 'Share' : 'Copy link', on: { click: function () {
            var full = location.origin + movieUrl(m) + '#posters', text = d.title + ' – ' + name + ' on MoodnFlix';
            if (navigator.share) { try { navigator.share({ title: text, text: text, url: full }).catch(function () {}); return; } catch (e) {} }
            copyText(full, 'Link copied');
          } } })])
        ]),
        all.length > 1 ? h('button', { type: 'button', class: 'pib pv-nav pv-next', 'aria-label': 'Next poster', on: { click: function () { go(i + 1); } } }, ['›']) : null
      ]));
      if (all.length > 1) box.appendChild(h('div', { class: 'pv-thumbs' }, all.map(function (q, k) {
        return h('button', { type: 'button', class: 'pv-t' + (k === i ? ' on' : ''), 'aria-label': 'Poster ' + (k + 1), 'aria-current': k === i ? 'true' : null, on: { click: function () { go(k); } } }, [posterImg(q, 120, '')]);
      })));
      var f = box.querySelector('.pv-t.on') || box.querySelector('.pib'); if (f) f.focus({ preventScroll: true });
    }
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    guardImg(box);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(box); document.body.style.overflow = 'hidden';
    paint();
  }

  // ---------- sidebar extras: trivia, fan poll, filming locations, awards ----------
  function triviaBlock(m) {
    var items = (m.data.trivia || []).filter(function (t) { return t && String(t.text || '').trim(); });
    if (!items.length) return null;
    S.trivAll = S.trivAll || {};
    var open = !!S.trivAll[m.id], show = open ? items : items.slice(0, 3);
    var sec = h('section', { class: 'card side-x', id: 'trivia', 'aria-labelledby': 'h-triv' }, [
      h('div', { class: 'sx-h' }, [h('h2', { id: 'h-triv', text: 'Did you know?' }), h('span', { class: 'note', text: items.length + (items.length === 1 ? ' fact' : ' facts') })]),
      h('ol', { class: 'trivia' }, show.map(function (t, i) {
        var u = safeUrl(t.source);
        return h('li', {}, [h('span', { class: 'tn', 'aria-hidden': 'true', text: String(i + 1).padStart(2, '0') }), h('p', {}, [String(t.text).trim(), u ? ' ' : null, u ? h('a', { href: u, target: '_blank', rel: 'noopener nofollow', class: 'tsrc', text: 'Source ↗' }) : null])]);
      })),
      items.length > 3 ? h('button', { type: 'button', class: 'chip', style: 'align-self:flex-start', 'aria-expanded': String(open), text: open ? 'Show fewer' : 'Show ' + (items.length - 3) + ' more', on: { click: function () { S.trivAll[m.id] = !open; swapInPlace(sec, triviaBlock(m), '#trivia .chip'); } } }) : null
    ]);
    return sec;
  }
  // Fan poll: best performance among the leads and top-billed cast. Votes live in each person's public verdicts doc (bo map).
  function pollBlock(m) {
    if (!released(m)) return null;
    var actors = (m.data.cast || []).filter(function (c) { return c && c.name && !CREW_RE.test(c.role || ''); });
    var leads = actors.filter(function (c) { return c.lead; }), rest = actors.filter(function (c) { return !c.lead; });
    var opts = leads.concat(rest).slice(0, 4).filter(function (c) { return personSlug(c.name); });
    if (opts.length < 2) return null;
    var key = m.id + ':best', mine = S.uid && S.verdicts[S.uid] && (S.verdicts[S.uid].bo || {})[key], n = {}, tot = 0;
    Object.keys(S.verdicts).forEach(function (u) { var x = (S.verdicts[u].bo || {})[key]; if (x) { n[x] = (n[x] || 0) + 1; tot++; } });
    var vote = function (slug) {
      if (!needUser() || writing.v || !verdictsReady()) return;
      var cur = clone(S.verdicts[S.uid] || { v: {} }); cur.v = cur.v || {}; cur.bo = cur.bo || {};
      if (cur.bo[key] === slug) delete cur.bo[key]; else cur.bo[key] = slug;
      cur.at = new Date().toISOString(); S.verdicts[S.uid] = cur; if (!patchTitleBits()) render();
      writing.v = true; guard(S.db.doc('verdicts/' + S.uid).set(cur)).then(function () { writing.v = false; });
    };
    return h('section', { class: 'card side-x', id: 'poll', 'aria-labelledby': 'h-poll' }, [
      h('div', { class: 'kicker', style: 'color:var(--accent)', text: 'Fan poll' }),
      h('h2', { id: 'h-poll', text: 'Best performance in ' + m.data.title + '?' }),
      h('div', { class: 'poll', role: 'group', 'aria-label': 'Best performance' }, opts.map(function (c, i) {
        var k = personSlug(c.name), pct = mine && tot ? Math.round(100 * (n[k] || 0) / tot) : null, ph = personPhotoUrl(c.name, 96);
        return h('button', { type: 'button', class: 'po', 'aria-pressed': String(mine === k), on: { click: function () { vote(k); } } }, [
          pct !== null ? h('span', { class: 'pobar', style: 'width:' + pct + '%' }) : null,
          ph ? h('img', { src: ph, alt: '', class: 'pof', loading: 'lazy' }) : h('span', { class: 'pof', style: 'background:' + PAL[i % PAL.length][1], 'aria-hidden': 'true', text: initials(c.name) }),
          h('span', { class: 'pon' }, [c.name, mine === k ? h('span', { class: 'poy', text: 'Your vote' }) : null]),
          pct !== null ? h('span', { class: 'pop', text: pct + '%' }) : h('span', { class: 'pov', 'aria-hidden': 'true', text: 'Vote' })
        ]);
      })),
      h('div', { class: 'note', text: mine ? tot + (tot === 1 ? ' vote' : ' votes') + ' · tap your pick again to take it back' : 'Results show after you vote.' })
    ]);
  }
  // Lists this title is in, then lists that share its cast or crew, then lists in its language (up to 3). Hidden when none apply.
  function listsFor(m) {
    var src = S.newsLive ? listsLive().map(function (p) { return { slug: p.slug, title: p.title, ids: (Array.isArray(p.items) ? p.items : []).map(function (x) { return x && x.id; }).filter(Boolean) }; }) : (Array.isArray(window.RS_LISTS) ? window.RS_LISTS : []);
    if (!src.length) return [];
    var keysOf = function (x) {
      var k = {};
      (x.data.cast || []).filter(function (c) { return c && c.name && !CREW_RE.test(c.role || ''); }).slice(0, 3).forEach(function (c) { var q = personSlug(c.name); if (q) k[q] = 1; });
      String(x.data.director || '').split(/,| and /).forEach(function (n) { var q = n.trim() && personSlug(n); if (q) k[q] = 1; });
      return k;
    };
    var mine = keysOf(m), lang = langOf(m.data), out = [];
    src.forEach(function (p) {
      var items = (p.ids || []).map(function (id) { return S.byId[id]; }).filter(Boolean);
      if (!items.length) return;
      var rank = 9, why = '';
      if ((p.ids || []).indexOf(m.id) !== -1) { rank = 0; why = isTv(m) ? 'Includes this show' : 'Includes this film'; }
      else if (items.some(function (x) { var k = keysOf(x); return Object.keys(k).some(function (q) { return mine[q]; }); })) { rank = 1; why = 'Same cast or crew'; }
      else if (lang && items.filter(function (x) { return langOf(x.data) === lang; }).length * 2 >= items.length) { rank = 2; why = 'Same language'; }
      if (rank < 9) out.push({ slug: p.slug, title: p.title, n: items.length, why: why, rank: rank });
    });
    return out.sort(function (a, b) { return a.rank - b.rank || b.n - a.n; }).slice(0, 3);
  }
  function listsBlock(m) {
    var ls = listsFor(m); if (!ls.length) return null;
    return h('section', { class: 'card side-x', id: 'inlists', 'aria-labelledby': 'h-inl' }, [
      h('h2', { id: 'h-inl', text: 'Featured in lists' }),
      h('div', { class: 'inl' }, ls.map(function (l) {
        return h('a', { class: 'inli', href: '/lists/' + l.slug }, [h('span', {}, [h('b', { text: l.title }), h('span', { class: 'note', text: l.n + (l.n === 1 ? ' title' : ' titles') + ' · ' + l.why })]), h('span', { class: 'inlc', 'aria-hidden': 'true', text: '›' })]);
      })),
      h('a', { class: 'sx-more', href: '/lists', text: 'See all lists' })
    ]);
  }
  // Other titles by this title's director (the first one named), newest first; up to 3. Hidden when there are none.
  function directorBlock(m) {
    var name = String(m.data.director || '').split(/,| and /).map(function (n) { return n.trim(); }).filter(function (n) { return n && personSlug(n); })[0];
    if (!name) return null;
    var slug = personSlug(name);
    var others = S.movies.filter(function (x) { return x.id !== m.id && String(x.data.director || '').split(/,| and /).some(function (n) { return n.trim() && personSlug(n) === slug; }); })
      .sort(function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); }).slice(0, 3);
    if (others.length < 3) return newLangBlock(m);
    return h('section', { class: 'card side-x', id: 'indir', 'aria-labelledby': 'h-ind' }, [
      h('h2', { id: 'h-ind', text: 'More from ' + name }),
      h('div', { class: 'indr' }, others.map(function (x) {
        return h('a', { class: 'indi', href: movieUrl(x) }, [h('span', { class: 'indp', style: art(x, 'poster', 160), 'aria-hidden': 'true' }), h('b', { text: x.data.title }), h('span', { class: 'note', text: (x.data.releaseDate || '').slice(0, 4) })]);
      })),
      h('a', { class: 'sx-more', href: personUrl(name), text: 'See ' + name.split(' ')[0] + '’s page' })
    ]);
  }
  // Fallback for the director card: this week's releases in the same language (needs a language and at least one other film).
  function newLangBlock(m) {
    var L = langOf(m.data); if (!L) return null;
    var now = new Date(), dow = (now.getDay() + 6) % 7;
    var iso = function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    var from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow), to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6);
    var a = iso(from), b = iso(to);
    var items = S.movies.filter(function (x) { return x.id !== m.id && langOf(x.data) === L && x.data.releaseDate && x.data.releaseDate >= a && x.data.releaseDate <= b; })
      .sort(function (p, q) { return p.data.releaseDate.localeCompare(q.data.releaseDate) || String(p.data.title).localeCompare(String(q.data.title)); }).slice(0, 3);
    if (!items.length) return null;
    return h('section', { class: 'card side-x', id: 'innew', 'aria-labelledby': 'h-innew' }, [
      h('h2', { id: 'h-innew', text: 'New in ' + L + ' this week' }),
      h('div', { class: 'indr' }, items.map(function (x) {
        var where = streamFirst(x) ? (String(x.data.platform || '').split(/\s*[,/&]\s*/)[0] || 'OTT') : 'In theatres';
        return h('a', { class: 'indi', href: movieUrl(x) }, [h('span', { class: 'indp', style: art(x, 'poster', 160), 'aria-hidden': 'true' }), h('b', { text: x.data.title }), h('span', { class: 'note', text: fmtDate(x.data.releaseDate) + ' · ' + where })]);
      })),
      h('a', { class: 'sx-more', href: browseHref({ lang: L, status: 'All' }), text: 'See all ' + L + ' releases' })
    ]);
  }
  function locationsBlock(m) {
    var items = (m.data.locations || []).map(function (l) { return String(l && l.name || '').trim(); }).filter(Boolean);
    if (!items.length) return null;
    return h('section', { class: 'card side-x', id: 'locations', 'aria-labelledby': 'h-loc' }, [
      h('h2', { id: 'h-loc', text: 'Filmed in' }),
      h('div', { class: 'chips' }, items.map(function (n) { return h('a', { class: 'chip lchip', href: 'https://www.openstreetmap.org/search?query=' + encodeURIComponent(n), target: '_blank', rel: 'noopener nofollow', text: n }); }))
    ]);
  }
  function awardsBlock(m) {
    var items = (m.data.awards || []).filter(function (a) { return a && String(a.award || '').trim(); });
    if (!items.length) return null;
    var won = items.filter(function (a) { return /^won/i.test(a.result || ''); });
    items = won.concat(items.filter(function (a) { return !/^won/i.test(a.result || ''); }));
    return h('section', { class: 'card side-x', id: 'awards', 'aria-labelledby': 'h-aw' }, [
      h('div', { class: 'sx-h' }, [h('h2', { id: 'h-aw', text: 'Awards' }), h('span', { class: 'note', text: [won.length ? won.length + (won.length === 1 ? ' win' : ' wins') : '', items.length - won.length ? (items.length - won.length) + (items.length - won.length === 1 ? ' nomination' : ' nominations') : ''].filter(Boolean).join(' · ') })]),
      h('ul', { class: 'awards' }, items.map(function (a) {
        var w = /^won/i.test(a.result || '');
        return h('li', {}, [h('span', { class: 'adot' + (w ? ' w' : ''), 'aria-hidden': 'true' }), h('span', {}, [
          (function () { var t = String(a.award).trim() + (a.year ? ' ' + String(a.year).trim() : ''), k = AW.match(a.award); if (k && !awardIndex().by[k.slug]) k = null; return k ? h('a', { href: '/awards/' + k.slug, class: 'awlink' }, [h('b', { text: t })]) : h('b', { text: t }); })(), a.category ? ' · ' + String(a.category).trim() : '',
          h('span', { class: 'note', style: 'display:block', text: [w ? 'Won' : 'Nominated', String(a.person || '').trim()].filter(Boolean).join(' · ') })])]);
      }))
    ]);
  }
  // News: headline, publisher and date only; each item links out to the publisher.
  function newsBlock(m) {
    var items = (m.data.news || []).filter(function (n) { return n && n.title && safeUrl(n.url); }).slice().sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    // Our own stories about this title come first and open on MoodnFlix; publishers' headlines follow.
    var own = newsList().filter(function (p) { return (p.titles || []).indexOf(m.id) !== -1; }).slice(0, 3);
    if (!items.length && !own.length) return null;
    S.newsAll = S.newsAll || {};
    var open = !!S.newsAll[m.id], show = open ? items : items.slice(0, 5);
    var host = function (u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
    var sec = h('section', { class: 'tsec', id: 'news', 'aria-labelledby': 'h-news' }, [
      h('div', { class: 'tsec-h' }, [h('h2', { id: 'h-news', text: m.data.title + ' news' })]),
      h('div', { class: 'card news' }, own.map(newsItem).concat(show.map(function (n) {
        return h('a', { class: 'nwi', href: safeUrl(n.url), target: '_blank', rel: 'noopener nofollow' }, [
          safeUrl(n.img) ? h('span', { class: 'nth', style: art(m, 'banner', 320) }, [guardImg(h('img', { src: cld(n.img, 320), alt: '', loading: 'lazy', draggable: 'false', referrerpolicy: 'no-referrer', width: 256, height: 144, on: { error: function () { this.remove(); } } }))]) : h('span', { class: 'nth', style: art(m, 'banner', 320), 'aria-hidden': 'true' }),
          h('span', { class: 'nm' }, [n.topic && n.topic !== 'Other' ? h('span', { class: 'ntag', text: n.topic }) : null, +n.season > 0 && isTv(m) ? h('span', { class: 'ntag', text: 'Season ' + (+n.season) }) : null, h('span', { class: 'note', text: [n.source || host(n.url), /^\d{4}-\d{2}-\d{2}$/.test(n.date || '') ? fmtDate(n.date, true) : ''].filter(Boolean).join(' · ') })]),
          h('span', { class: 'nt', text: n.title }), h('span', { class: 'na', 'aria-hidden': 'true', text: '↗' })
        ]);
      }))),
      items.length > 5 ? h('button', { type: 'button', class: 'btn more', 'aria-expanded': String(open), text: open ? 'Show fewer' : 'Show all ' + items.length + ' stories', on: { click: function () { S.newsAll[m.id] = !open; swapInPlace(sec, newsBlock(m), '#news .btn.more'); } } }) : null,
      items.length ? h('div', { class: 'note', text: own.length ? 'Headlines marked ↗ link to the publisher’s own page.' : 'Headlines link to the publisher’s own page.' }) : null
    ]);
    return sec;
  }
  // Where to watch tile: the service's own logo when we have one, else its initials on its colour.
  function watchTile(p) {
    var parts = String(p || '').split('/').map(function (x) { return x.trim(); }), hit = null;
    parts.some(function (part) { hit = PLAT.filter(function (x) { return x[3] && x[0].test(part); })[0] || null; return !!hit; });
    if (hit) return h('span', { class: 'c wtile logo', role: 'img', 'aria-label': hit[1] }, [h('img', { src: hit[3], alt: '', width: 44, height: 44, decoding: 'async' })]);
    var any = PLAT.filter(function (x) { return x[0].test(parts[0]); })[0];
    return h('span', { class: 'c wtile', 'aria-hidden': 'true', style: any ? 'background:' + any[2] + ';color:#fff' : '', text: (parts[0] || 'OTT').slice(0, 2).toUpperCase() });
  }
  // ---------- Where to watch (sidebar card): Book tickets, Stream, Rent or buy, with an audio-language filter ----------
  // Rows come from Admin's "Where to watch" list (d.watch: platform, kind, langs, url). The main Streaming platform and
  // its link (d.platform / d.platformUrl) still count: any service named there that the list doesn't have becomes a Stream row.
  var WW_RENT = /^(rent|buy|rent or buy)$/i;
  var BOOK_TILE = { bookmyshow: ['BMS', '#C4242B', '#fff'], district: ['D', '#F4F1EA', '#0B0A0F'], 'pvr inox': ['PVR', '#F5C518', '#0B0A0F'], ticketnew: ['TN', '#E2231A', '#fff'] };
  var BOOK_LOGO = { bookmyshow: '/app/plat/bookmyshow.png', district: '/app/plat/district.png', 'pvr inox': '/app/plat/pvr-inox.png', 'pvr cinemas': '/app/plat/pvr-inox.png', ticketnew: '/app/plat/ticketnew.png' };
  function bookTile(p) {
    var lg = BOOK_LOGO[String(p || '').toLowerCase()];
    if (lg) return h('span', { class: 'c wtile logo', 'aria-hidden': 'true', style: 'background:none;border:0' }, [h('img', { src: lg, alt: '', width: 44, height: 44, loading: 'lazy', decoding: 'async' })]);
    var t = BOOK_TILE[String(p || '').toLowerCase()];
    return h('span', { class: 'c wtile', 'aria-hidden': 'true', style: t ? 'background:' + t[1] + ';color:' + t[2] : '', text: t ? t[0] : String(p || 'T').slice(0, 2).toUpperCase() });
  }
  // Which of several services named in d.platform a single link belongs to, from the link's address.
  var WW_HOST = [[/netflix/, /netflix/i], [/primevideo|amazon\./, /prime/i], [/hotstar/, /hotstar/i], [/zee5/, /zee5/i], [/sonyliv/, /sony ?liv/i], [/sunnxt/, /sun ?nxt/i], [/aha\.video/, /\baha\b/i], [/mxplayer/, /mx player/i], [/hoichoi/, /hoichoi/i], [/youtube/, /youtube/i], [/jiocinema/, /jiocinema/i], [/apple\.com/, /apple/i]];
  function linkOwner(url, names) {
    var host = ''; try { host = new URL(url).hostname.toLowerCase(); } catch (e) { return ''; }
    var hit = WW_HOST.filter(function (x) { return x[0].test(host); })[0];
    return hit ? names.filter(function (n) { return hit[1].test(n); })[0] || '' : '';
  }
  function langList(s) { return String(s || '').split(/[,;/]|\band\b/).map(function (x) { return x.trim(); }).filter(Boolean); }
  function watchRows(m) {
    var d = m.data, rows = [];
    (Array.isArray(d.watch) ? d.watch : []).forEach(function (w) {
      if (!w || !String(w.platform || '').trim()) return;
      rows.push({ platform: String(w.platform).trim(), kind: String(w.kind || '').trim(), langs: langList(w.langs), url: safeUrl(w.url) });
    });
    var named = String(d.platform || '').split('/').map(function (x) { return x.trim(); }).filter(Boolean), url = safeUrl(d.platformUrl);
    var owner = url ? (named.length === 1 ? named[0] : linkOwner(url, named) || named[0]) : '';
    named.forEach(function (p) {
      var have = rows.filter(function (r) { return r.platform.toLowerCase() === p.toLowerCase(); })[0];
      if (have) { if (!have.url && p === owner) have.url = url; return; }
      rows.push({ platform: p, kind: '', langs: [], url: p === owner ? url : '', main: true });
    });
    if (!named.length && url) rows.push({ platform: 'Streaming', kind: '', langs: [], url: url, main: true });
    return rows;
  }
  // ---------- TV series: seasons, episodes, where each season streams (design boards 53-58) ----------
  // From Admin's Seasons & episodes card: d.tvSeasons [{ n, premiere, end, eps, sched, trailer, note }], d.tvEps
  // { '<season>': [{ n, t, d, r, s }] } (the episode lists come with the title's full record), d.limited. A series with
  // no season data, or only one season, keeps a one-season layout: no timeline, no season cards.
  function tvSeasons(m) {
    var d = m.data, eps = d.tvEps || {}, by = {};
    (Array.isArray(d.tvSeasons) ? d.tvSeasons : []).forEach(function (x) { if (x && +x.n > 0) by[+x.n] = Object.assign({}, x, { n: +x.n }); });
    Object.keys(eps).forEach(function (k) { if (+k > 0 && !by[+k]) by[+k] = { n: +k }; });
    return Object.keys(by).map(function (k) { var s = by[k]; s.list = Array.isArray(eps[k]) ? eps[k].slice().sort(function (a, b) { return a.n - b.n; }) : []; return s; }).sort(function (a, b) { return a.n - b.n; });
  }
  // A season's episodes that are out today (dated today or earlier; undated ones count once the season has premiered).
  function epsOut(se) {
    var t = today(), started = se.premiere && se.premiere <= t;
    return se.list.filter(function (e) { return e.d ? e.d <= t : started; });
  }
  function nextEp(se) { var t = today(); return se.list.filter(function (e) { return e.d && e.d > t; })[0] || null; }
  // soon: not premiered (or no date yet); airing: some episodes out, more to come; done: all out.
  function seasonState(se) {
    var t = today();
    if (!se.premiere || se.premiere > t) return 'soon';
    if (nextEp(se)) return 'airing';
    var total = +se.eps || se.list.length, out = epsOut(se).length;
    if (se.list.length && total > out) return 'airing';
    return 'done';
  }
  function epCount(se) { return +se.eps || se.list.length || 0; }
  function sname(n) { return 'Season ' + n; }
  // "1-2, 4" → is season n in it? Blank means every season.
  function inSeasons(spec, n) {
    spec = String(spec || '').trim(); if (!spec) return true;
    return spec.split(/[,;]/).some(function (p) { var mm = /^\s*(\d+)\s*(?:[-–to]+\s*(\d+))?\s*$/i.exec(p); if (!mm) return false; var a = +mm[1], b = mm[2] ? +mm[2] : a; return n >= a && n <= b; });
  }
  // Where season n streams: Admin's rows for it (or for every season), minus any whose "Leaves on" date has passed; the
  // one marked Main first, then the show's own platform.
  function seasonWhere(m, n) {
    var t = today(), d = m.data, w = Array.isArray(d.watch) ? d.watch : [], main = String(d.platform || '').split('/')[0].trim().toLowerCase();
    var rows = watchRows(m).filter(function (r) {
      var src = w.filter(function (x) { return x && String(x.platform || '').trim().toLowerCase() === r.platform.toLowerCase(); })[0] || {};
      r.until = src.until || ''; r.primary = /^yes$/i.test(String(src.primary || '')); r.seasons = src.seasons || '';
      return !WW_RENT.test(r.kind) && (!n || inSeasons(r.seasons, n)) && (!r.until || r.until >= t);
    });
    rows.sort(function (a, b) { return (b.primary ? 2 : 0) + (b.platform.toLowerCase() === main ? 1 : 0) - ((a.primary ? 2 : 0) + (a.platform.toLowerCase() === main ? 1 : 0)); });
    return rows;
  }
  // Episodes you've ticked: S.mine.eps holds "<title id>|<season>|<episode>".
  function epKey(mid, s, e) { return mid + '|' + s + '|' + e; }
  function epSeen(mid, s, e) { return (S.mine.eps || []).indexOf(epKey(mid, s, e)) !== -1; }
  function setEps(m, keys, on) {
    if (!needUser('episode', m.id)) return;
    var a = S.mine.eps = S.mine.eps || [];
    keys.forEach(function (k) { var i = a.indexOf(k); if (on && i === -1) a.push(k); else if (!on && i !== -1) a.splice(i, 1); });
    if (a.length > 4000) S.mine.eps = a.slice(-4000);
    trk('episode_seen', { title_id: m.id, episodes: keys.length, on: !!on });
    saveMine(null);
  }
  // Your place in the show: the last episode you ticked (latest season, then latest episode).
  function lastSeen(m) {
    var best = null, pre = m.id + '|';
    (S.mine.eps || []).forEach(function (k) { if (k.indexOf(pre) !== 0) return; var p = k.slice(pre.length).split('|'), s = +p[0], e = +p[1]; if (!best || s > best.s || (s === best.s && e > best.e)) best = { s: s, e: e }; });
    return best;
  }
  // What the main button offers: the next episode after your place, else the newest season.
  function seriesNext(m, ss) {
    var ls = lastSeen(m);
    if (ls) {
      for (var i = 0; i < ss.length; i++) {
        if (ss[i].n < ls.s) continue;
        var out = epsOut(ss[i]).filter(function (e) { return ss[i].n > ls.s || e.n > ls.e; })[0];
        if (out) return { s: ss[i].n, e: out.n, cont: true };
      }
    }
    var live = ss.filter(function (x) { return seasonState(x) !== 'soon'; });
    var cur = live[live.length - 1];
    return cur ? { s: cur.n, e: 0, cont: false } : null;
  }
  function isLimited(m) { return !!m.data.limited; }
  // Show-level status line for the top of the page.
  function seriesStatus(m, ss) {
    var t = today(), d = m.data, last = ss[ss.length - 1], live = ss.filter(function (x) { return seasonState(x) !== 'soon'; }), cur = live[live.length - 1];
    if (!ss.length) return null;
    var st = cur ? seasonState(cur) : 'soon', many = ss.length > 1;
    if (cur && st === 'airing') {
      var nx = nextEp(cur), out = epsOut(cur).length, tot = epCount(cur);
      return { kind: 'airing', text: (many ? 'S' + cur.n + ' airing' : 'Airing') + (nx ? ' · E' + nx.n + ' on ' + fmtDay(nx.d) : '') + (tot ? ' · ' + out + ' of ' + tot + ' out' : ''), pct: tot ? Math.round(100 * out / tot) : null };
    }
    if (last && seasonState(last) === 'soon' && cur !== last) return { kind: 'soon', text: sname(last.n) + (last.premiere && last.premiere > t ? ' on ' + fmtDate(last.premiere, true) : ' announced · date not set') };
    if (!cur) return { kind: 'soon', text: last.premiere ? 'Premieres ' + fmtDate(last.premiere, true) : 'Announced · date not set' };
    var eps = ss.reduce(function (a, x) { return a + epCount(x); }, 0), mins = ss.reduce(function (a, x) { return a + x.list.reduce(function (b, e) { return b + (+e.r || 0); }, 0); }, 0);
    var binge = mins ? ' · binge ≈ ' + (mins >= 90 ? Math.round(mins / 60) + ' hrs' : mins + ' min') : '';
    if (d.endYear || isLimited(m)) return { kind: 'done', text: (isLimited(m) ? 'Complete' : 'Ended') + ' · ' + (eps || 0) + (eps === 1 ? ' episode' : ' episodes') + binge };
    return { kind: 'done', text: 'All ' + (eps ? eps + ' episodes' : 'episodes') + ' out' + binge };
  }
  function fmtDay(iso) { try { var dt = new Date(iso + 'T00:00:00'); return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getDay()] + ' ' + fmtDate(iso); } catch (e) { return fmtDate(iso); } }
  // The series part of the page top: status line, verdict line, main button, Start from Season 1, and three small buttons.
  function seriesTop(m) {
    var ss = tvSeasons(m); if (!ss.length) return null;
    var d = m.data, st = seriesStatus(m, ss), nx = seriesNext(m, ss), out = [];
    if (st) {
      out.push(h('p', { class: 'srstat st-' + st.kind }, [st.kind === 'airing' ? h('span', { class: 'dot', 'aria-hidden': 'true', text: '● ' }) : null, st.text]));
      if (st.pct != null) out.push(h('div', { class: 'srbar', role: 'img', 'aria-label': st.pct + '% of this season is out' }, [h('i', { style: 'width:' + st.pct + '%' })]));
    }
    // Verdict line: the show's score, and the current season's while it airs ("early").
    var sc = score(m.id), pct = shownPct(sc), cur = nx ? ss.filter(function (x) { return x.n === nx.s; })[0] : null;
    if (pct !== null || (cur && ss.length > 1)) {
      var bits = [];
      if (pct !== null) bits.push(h('b', { text: pct + '%' }), ' worth watching');
      if (cur && ss.length > 1) { var cs = score(m.id + '#s' + cur.n), cp = shownPct(cs); if (cp !== null) bits.push(h('span', { class: 'muted', text: (bits.length ? ' · ' : '') + 'S' + cur.n + ' ' + cp + '%' + (seasonState(cur) === 'airing' ? ' early' : '') })); }
      if (bits.length) out.push(h('a', { class: 'srverd', href: '#verdict', on: { click: function (e) { var v = document.querySelector('.vstrip'); if (v) { e.preventDefault(); v.scrollIntoView({ behavior: 'smooth', block: 'center' }); } } } }, bits));
    }
    return out;
  }
  // Main button: "Continue S2 E4 on Prime Video" / "Watch Season 3 on Prime Video", to the season's service.
  function seriesMainBtn(m) {
    var ss = tvSeasons(m); if (!ss.length) return null;
    var nx = seriesNext(m, ss); if (!nx) return null;
    var where = seasonWhere(m, nx.s)[0], many = ss.length > 1;
    var label = nx.cont ? 'Continue S' + nx.s + ' E' + nx.e : many ? 'Watch ' + sname(nx.s) : 'Watch now';
    var on = where ? ' on ' + where.platform : '';
    if (where && where.url && btnOn('title', 'watch')) return h('a', { class: 'btn lg primary', href: where.url, target: '_blank', rel: 'noopener', 'aria-label': label + on + ' (opens ' + where.platform + ')' }, ['▶  ' + label + on]);
    return h('button', { type: 'button', class: 'btn lg primary', on: { click: function () { var w = $('watch') || $('seasons'); if (w) w.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } }, ['▶  ' + label + on]);
  }
  // Small buttons beside the watchlist: Seen (whole show, a season or an episode) and New episodes (reminders).
  function seriesSmallBtns(m) {
    var ss = tvSeasons(m), anySeen = isSeen(m.id) || !!lastSeen(m), rem = hasReminder(m.id);
    return [
      h('button', { type: 'button', class: 'btn lg glass srsmall', 'aria-pressed': String(anySeen), on: { click: function () { openSeenSheet(m); } } }, [anySeen ? '✓  Seen' : '✓  Seen it?']),
      isLimited(m) && ss.length && seasonState(ss[ss.length - 1]) === 'done' ? null : h('button', { type: 'button', class: 'btn lg glass srsmall', 'aria-pressed': String(rem), on: { click: function () { toggleRemind(m.id); } } }, [rem ? '🔔  Alerts on' : '🔔  New episodes'])
    ];
  }
  // Seen sheet (board 49): seen it all, up to a season, up to an episode, or not started.
  function openSeenSheet(m) {
    if (!needUser('seen', m.id)) return;
    var ss = tvSeasons(m).filter(function (x) { return seasonState(x) !== 'soon'; }), ls = lastSeen(m);
    var all = function () { var ks = []; ss.forEach(function (x) { epsOut(x).forEach(function (e) { ks.push(epKey(m.id, x.n, e.n)); }); }); return ks; };
    var upTo = function (sn, en) { var ks = []; ss.forEach(function (x) { if (x.n > sn) return; epsOut(x).forEach(function (e) { if (x.n < sn || e.n <= en) ks.push(epKey(m.id, x.n, e.n)); }); }); return ks; };
    var done = function (msg) { render(); toast(msg); };
    modal('Where are you in ' + m.data.title + '?', function (close) {
      var opt = function (title, sub, fn) { return h('button', { type: 'button', class: 'seenopt', on: { click: function () { fn(); close(); } } }, [h('b', { text: title }), h('span', { text: sub })]); };
      var seasonPick = ss.length > 1 ? h('div', { class: 'seenrow' }, ss.map(function (x) { return h('button', { type: 'button', class: 'chip', text: sname(x.n) + ' ✓', on: { click: function () { setEps(m, upTo(x.n, 1e9), true); markSeen(m.id, true); close(); done('Marked up to the end of ' + sname(x.n)); } } }); })) : null;
      return [
        h('h2', { text: 'Where are you in ' + m.data.title + '?' }),
        ls ? h('p', { class: 'note', text: 'You’re at S' + ls.s + ' E' + ls.e + '.' }) : null,
        opt('Seen it all', ss.length ? 'Marks every episode out so far' : 'Marks the show as seen', function () { var ks = all(); if (ks.length) setEps(m, ks, true); markSeen(m.id, true); done('Marked as seen'); }),
        seasonPick ? h('div', { class: 'seenopt nohov' }, [h('b', { text: 'Up to the end of a season' }), seasonPick]) : null,
        ss.length ? opt('Up to an episode', 'Tick it in the episode list below', function () { var el = $('seasons'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }) : null,
        opt('Not started', 'Clears your ticks for this show', function () { var pre = m.id + '|'; setEps(m, (S.mine.eps || []).filter(function (k) { return k.indexOf(pre) === 0; }), false); markSeen(m.id, false); done('Cleared'); }),
        h('button', { type: 'button', class: 'btn small', text: 'Close', on: { click: close } })
      ];
    });
  }
  // The Seasons & episodes section (#seasons): timeline and season cards when there are 2+ seasons, then the chosen
  // season's episodes with ticks (5 shown, then Show all), and the episodes still to come.
  function seasonsBlock(m) {
    var ss = tvSeasons(m); if (!ss.length) return null;
    var many = ss.length > 1, live = ss.filter(function (x) { return seasonState(x) !== 'soon'; });
    var pageN = S.tvSeasonPage && ss.some(function (x) { return x.n === S.tvSeasonPage; }) ? S.tvSeasonPage : 0;
    S.srSeason = S.srSeason && S.srSeason.id === m.id ? S.srSeason : { id: m.id, n: pageN || (live[live.length - 1] || ss[0]).n, all: !!pageN };
    if (pageN && !S.srScrolled) { S.srScrolled = true; setTimeout(function () { var el = $('seasons'); if (el) el.scrollIntoView({ block: 'start' }); }, 60); }
    var se = ss.filter(function (x) { return x.n === S.srSeason.n; })[0] || ss[ss.length - 1];
    var sec = h('section', { class: 'tsec srsec', id: 'seasons', 'aria-labelledby': 'h-seasons' });
    var pick = function (nn) { S.srSeason.n = nn; S.srSeason.all = false; var nw = seasonsBlock(m); if (nw && sec.parentNode) sec.parentNode.replaceChild(nw, sec); };
    if (many) {
      sec.appendChild(h('h2', { id: 'h-seasons', text: 'Seasons' }));
      sec.appendChild(h('div', { class: 'srtl', role: 'list', 'aria-label': 'Seasons at a glance' }, ss.map(function (x) {
        var st = seasonState(x);
        return h('button', { type: 'button', role: 'listitem', class: 'srtl-i st-' + st + (x.n === se.n ? ' on' : ''), on: { click: function () { pick(x.n); } } }, [h('i', { 'aria-hidden': 'true' }), h('b', { text: 'S' + x.n }), h('span', { text: st === 'airing' ? 'now' : x.premiere ? x.premiere.slice(0, 4) : 'TBA' })]);
      })));
      sec.appendChild(h('div', { class: 'srcards' }, ss.map(function (x) {
        var st = seasonState(x), sc = score(m.id + '#s' + x.n), sp = shownPct(sc), wh = seasonWhere(m, x.n)[0];
        var best = ss.length > 2 && sp !== null && ss.every(function (y) { var p = shownPct(score(m.id + '#s' + y.n)); return y.n === x.n || p === null || p < sp; });
        return h('button', { type: 'button', class: 'srcard' + (x.n === se.n ? ' on' : ''), 'aria-pressed': String(x.n === se.n), 'aria-label': sname(x.n), style: art(m, 'poster', 300), on: { click: function () { pick(x.n); } } }, [
          h('span', { class: 'srcard-n', text: 'S' + x.n }),
          wh ? h('span', { class: 'srcard-p', text: wh.platform }) : null,
          st === 'airing' ? h('span', { class: 'srcard-b air', text: 'AIRING' }) : st === 'soon' ? h('span', { class: 'srcard-b soon', text: 'SOON' }) : best ? h('span', { class: 'srcard-b', text: 'BEST' }) : null,
          h('span', { class: 'srcard-f' }, [h('b', { text: sp !== null ? sp + '%' : '' }), h('span', { text: (x.premiere ? x.premiere.slice(0, 4) : 'TBA') + (epCount(x) ? ' · ' + epCount(x) + ' eps' : '') })])
        ]);
      })));
    }
    // The chosen season
    var st = seasonState(se), out = epsOut(se), tot = epCount(se), wh = seasonWhere(m, se.n);
    var head = h('div', { class: 'srhead' }, [
      h(many ? 'h3' : 'h2', { id: many ? null : 'h-seasons', text: many ? sname(se.n) + (tot ? ' · ' + tot + ' episodes' : '') : (tot ? tot + ' episodes' : 'Episodes') }),
      h('span', { class: 'note', text: [st === 'soon' ? (se.premiere ? 'Premieres ' + fmtDate(se.premiere, true) : 'Announced, date not set') : (se.premiere ? 'Premiered ' + fmtDate(se.premiere, true) : ''), se.sched && st !== 'done' ? se.sched === 'All at once' ? 'all at once' : se.sched.toLowerCase() : '', wh[0] ? wh[0].platform + (wh.length > 1 ? ' +' + (wh.length - 1) : '') : ''].filter(Boolean).join(' · ') })
    ]);
    sec.appendChild(head);
    if (many && S.tvSeasonPage !== se.n) sec.appendChild(h('a', { class: 'srpage', href: movieUrl(m) + '/season-' + se.n, text: sname(se.n) + ' page →' }));
    if (se.note) sec.appendChild(h('p', { class: 'note', text: se.note }));
    if (st === 'soon') {
      sec.appendChild(h('div', { class: 'srsoon' }, [h('p', { text: se.premiere ? sname(se.n) + ' arrives on ' + fmtDate(se.premiere, true) + '.' : 'We’ll show the date as soon as it’s set.' }),
        h('button', { type: 'button', class: 'btn primary', on: { click: function () { if (!hasReminder(m.id)) toggleRemind(m.id); else toast('You’ll hear about it'); } } }, [hasReminder(m.id) ? '✓ You’ll be told' : '🔔 Remind me for ' + sname(se.n)])]));
    } else if (se.list.length) {
      var seenN = out.filter(function (e) { return epSeen(m.id, se.n, e.n); }).length;
      sec.appendChild(h('div', { class: 'srtools' }, [h('span', { class: 'note', text: out.length ? 'You’ve watched ' + seenN + ' of ' + out.length + (out.length < tot ? ' out' : '') : '' }),
        out.length ? h('button', { type: 'button', class: 'linkbtn', text: seenN === out.length ? 'Unmark season' : '✓ Mark season watched', on: { click: function () { setEps(m, out.map(function (e) { return epKey(m.id, se.n, e.n); }), seenN !== out.length); if (seenN !== out.length) markSeen(m.id, true); pick(se.n); } } }) : null]));
      if (S.epAsk && S.epAsk.id === m.id && S.epAsk.s === se.n) {
        var ask = S.epAsk;
        sec.appendChild(h('div', { class: 'srask', role: 'status' }, ['Mark E1–E' + (ask.e - 1) + ' as watched too? ',
          h('button', { type: 'button', class: 'btn small primary', text: 'Yes', on: { click: function () { S.epAsk = null; setEps(m, out.filter(function (e) { return e.n < ask.e; }).map(function (e) { return epKey(m.id, se.n, e.n); }), true); pick(se.n); } } }),
          h('button', { type: 'button', class: 'btn small', text: 'No', on: { click: function () { S.epAsk = null; pick(se.n); } } })]));
      }
      var showAll = S.srSeason.all || se.list.length <= 6, list = showAll ? se.list : se.list.slice(0, 5);
      var ol = h('ol', { class: 'srEps' }, list.map(function (e) {
        var isOut = out.indexOf(e) !== -1, seen = isOut && epSeen(m.id, se.n, e.n);
        return h('li', { class: 'srEp' + (isOut ? '' : ' later') }, [
          h('span', { class: 'srEp-n', text: String(e.n) }),
          h('div', { class: 'srEp-t' }, [h('b', { text: e.t || 'Episode ' + e.n }), h('span', { class: 'note', text: [e.d ? (isOut ? fmtDate(e.d, true) : fmtDay(e.d)) : '', e.r ? e.r + ' min' : ''].filter(Boolean).join(' · ') }), e.s ? h('span', { class: 'srEp-s', text: e.s }) : null]),
          isOut ? h('button', { type: 'button', class: 'srEp-c' + (seen ? ' on' : ''), 'aria-pressed': String(seen), 'aria-label': (seen ? 'Watched: ' : 'Mark watched: ') + 'S' + se.n + ' E' + e.n, text: seen ? '✓' : '', on: { click: function () {
            var on = !seen; setEps(m, [epKey(m.id, se.n, e.n)], on);
            if (on && e.n > 1 && out.some(function (x) { return x.n < e.n && !epSeen(m.id, se.n, x.n); }) && !(S.epAsked || {})[m.id]) { S.epAsked = S.epAsked || {}; S.epAsked[m.id] = 1; S.epAsk = { id: m.id, s: se.n, e: e.n }; }
            pick(se.n);
          } } }) : h('span', { class: 'srEp-c later', 'aria-hidden': 'true', text: '🔔' })
        ]);
      }));
      sec.appendChild(ol);
      if (!showAll) sec.appendChild(h('button', { type: 'button', class: 'linkbtn', text: 'Show all ' + se.list.length + ' episodes', on: { click: function () { S.srSeason.all = true; pick2(); } } }));
    } else {
      sec.appendChild(h('p', { class: 'note', text: tot ? tot + ' episodes. Episode titles will show here once added.' : 'Episode list coming soon.' }));
    }
    function pick2() { var nw = seasonsBlock(m); if (nw && sec.parentNode) sec.parentNode.replaceChild(nw, sec); }
    // Where this season streams, when the seasons are on different services.
    var places = {}; ss.forEach(function (x) { var w = seasonWhere(m, x.n)[0]; if (w) (places[w.platform] = places[w.platform] || []).push(x.n); });
    var pk = Object.keys(places);
    if (many && pk.length > 1) sec.appendChild(h('p', { class: 'srwhere' }, pk.map(function (p, i) { var ns = places[p]; return (i ? ' · ' : '') + 'S' + (ns.length > 1 ? ns[0] + '–' + ns[ns.length - 1] : ns[0]) + ' on ' + p; })));
    if (se.trailer && safeUrl(se.trailer)) sec.appendChild(h('a', { class: 'linkbtn', href: safeUrl(se.trailer), target: '_blank', rel: 'noopener', text: '▶ ' + sname(se.n) + ' trailer' }));
    return sec;
  }
  function actionBlock(m, rel, ott) {
    var d = m.data, tv = isTv(m);
    var all = watchRows(m), canWatch = btnOn('title', 'watch'), canBook = btnOn('title', 'book');
    var streams = all.filter(function (r) { return !WW_RENT.test(r.kind); }), rents = all.filter(function (r) { return WW_RENT.test(r.kind); });
    var theatrical = !ott && !tv && !isOld(m) && hasBooking(d) && canBook;
    var pending = ott && !rel; // direct to OTT, not streaming yet
    if (!theatrical && !all.length && !(ott || isOld(m) || tv)) return null; // no booking or streaming link added for this film
    var filmLangs = langList(d.languages), fm = (d.formats || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    // Audio-language chips, once the rows say which languages each service has.
    var langs = []; all.forEach(function (r) { r.langs.forEach(function (l) { if (langs.indexOf(l) === -1) langs.push(l); }); });
    S.wwLang = S.wwLang && S.wwLang.id === m.id ? S.wwLang : { id: m.id, l: '' };
    if (S.wwLang.l && langs.indexOf(S.wwLang.l) === -1) S.wwLang.l = '';
    var sec = h('section', { class: 'card wwcard', id: 'watch', 'aria-labelledby': 'wwh' });
    function draw() {
      sec.innerHTML = '';
      var L = S.wwLang.l, fits = function (ls) { return !L || !ls.length || ls.indexOf(L) !== -1; };
      sec.appendChild(h('h2', { id: 'wwh', text: 'Where to watch' }));
      if (langs.length > 1) sec.appendChild(h('div', { class: 'wwlangs', role: 'group', 'aria-label': 'Audio language' }, [''].concat(langs).map(function (l) {
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(l === L), text: l || 'All', on: { click: function () { S.wwLang.l = l; draw(); var b = sec.querySelector('.wwlangs [aria-pressed=true]'); if (b) b.focus(); } } });
      })));
      var row = function (tile, name, sub, act) {
        return h('div', { class: 'wwrow' }, [tile, h('div', { class: 'wwt' }, [h('div', { class: 'wwn', text: name }), sub ? h('div', { class: 'wws', text: sub }) : null]), act]);
      };
      var go = function (url, label, pri, aria) { return h('a', { class: 'wwbtn' + (pri ? ' pri' : ''), href: url, target: '_blank', rel: 'noopener', 'aria-label': aria }, [label, h('span', { 'aria-hidden': 'true', text: '↗' })]); };
      // Book tickets
      if (theatrical) {
        var bps = partnersFor(d, S.city), cs = citiesFor(d);
        var cityBox = h('span', { class: 'wwcity', hidden: !!S.city && !sec._pickCity });
        var csel = h('select', { class: 'in', id: 'bookCity', 'aria-label': 'Your city' }, [h('option', { value: '', text: 'Choose your city' })].concat((S.city && cs.indexOf(S.city) === -1 ? cs.concat([S.city]) : cs).map(function (c) { return h('option', { value: c, text: c, selected: c === S.city }); })));
        csel.addEventListener('change', function () { csel.blur(); sec._pickCity = false; setCity(csel.value); });
        cityBox.appendChild(csel);
        var status = S.city ? h('div', { class: 'wwstat' }, [h('span', { class: 'dot', 'aria-hidden': 'true', text: '●' }), ' ' + (rel ? 'In theatres in ' : 'Advance booking in '), h('b', { text: S.city }),
          bps.length ? null : ' · no booking link yet', ' · ', h('button', { type: 'button', class: 'linkish', 'aria-expanded': String(!!sec._pickCity), text: 'Change city', on: { click: function () { sec._pickCity = !sec._pickCity; draw(); var s = sec.querySelector('#bookCity'); if (s && sec._pickCity) s.focus(); } } })])
          : h('div', { class: 'wwstat' }, [rel ? 'In theatres. ' : 'Advance booking. ', 'Pick your city to see the booking link' + (partnerNames(d).length > 1 ? 's' : '') + '.']);
        sec.appendChild(status); sec.appendChild(cityBox);
        var bsub = [filmLangs.join(', '), fm.join(', ')].filter(Boolean).join(' · ');
        if (bps.length && fits(filmLangs)) {
          sec.appendChild(h('div', { class: 'lbl wwl', text: rel ? 'Book tickets' : 'Advance booking' }));
          bps.forEach(function (p, i) { sec.appendChild(row(bookTile(p.platform), p.platform || 'Tickets', bsub, go(p.url, 'Book', i === 0, 'Book tickets on ' + (p.platform || 'the booking site') + ' in ' + S.city))); });
        }
      }
      // Stream
      var vis = streams.filter(function (r) { return fits(r.langs); }), anyPri = false;
      if (vis.length) {
        sec.appendChild(h('div', { class: 'lbl wwl', text: tv ? 'Watch' : 'Stream' }));
        vis.forEach(function (r) {
          var sub = [r.kind, r.langs.join(', ')].filter(Boolean).join(' · ');
          if (!sub && r.main) sub = pending ? 'Streams from ' + fmtDate(d.ottReleaseDate || d.releaseDate, true) : tv ? (d.endYear ? 'Aired ' + tvYears(d) : 'Running now') : 'Streaming now';
          var act = r.url && canWatch && !pending ? go(r.url, 'Watch', !anyPri, 'Watch ' + d.title + ' on ' + r.platform) : null;
          if (act) anyPri = true;
          sec.appendChild(row(watchTile(r.platform), r.platform, sub, act));
        });
      }
      // Rent or buy
      var vr = rents.filter(function (r) { return fits(r.langs); });
      if (vr.length) {
        sec.appendChild(h('div', { class: 'lbl wwl', text: 'Rent or buy' }));
        vr.forEach(function (r) {
          var verb = /^buy$/i.test(r.kind) ? 'Buy' : 'Rent';
          sec.appendChild(row(watchTile(r.platform), r.platform, [r.kind, r.langs.join(', ')].filter(Boolean).join(' · '), r.url && canWatch ? go(r.url, verb, false, verb + ' ' + d.title + ' on ' + r.platform) : null));
        });
      }
      if (L && !sec.querySelector('.wwrow')) sec.appendChild(h('div', { class: 'note', text: 'Nothing here has ' + L + ' audio yet.' }));
      if (!all.length && !theatrical) sec.appendChild(h('div', { class: 'note', text: tv ? 'Where to watch will show here once added.' : ott ? 'A link to watch it will show here once it’s added.' : 'No longer in theatres. Streaming details will show here once added.' }));
      else if (ott && streams.length && !streams.some(function (r) { return r.url; }) && canWatch) sec.appendChild(h('div', { class: 'note', text: 'A link to watch it will show here once it’s added.' }));
    }
    draw();
    return sec;
  }
  function planBlock(m) {
    var people = S.mine.following;
    var pick = S.planPick[m.id] || (S.planPick[m.id] = {});
    var box = h('section', { class: 'card', id: 'plan' }, [h('h2', { text: isOtt(m) ? 'Plan a watch party' : 'Plan with friends' })]);
    if (people.length) {
      box.appendChild(h('div', { class: 'note', text: 'Pick who’s coming, then send the plan on WhatsApp.' }));
      box.appendChild(h('div', { class: 'people' }, people.slice(0, 8).map(function (u) {
        var cb = h('input', { type: 'checkbox', checked: !!pick[u], style: 'width:18px;height:18px;accent-color:var(--accent)', on: { change: function () { pick[u] = cb.checked; } } });
        return h('label', { class: 'person', style: 'cursor:pointer' }, [cb, avatarEl(u, 32), personEl(u, 'nmx')]);
      })));
    } else box.appendChild(h('div', { class: 'note', text: 'Send the plan to anyone that you want to watch this together.' }));
    var msg = planTextWithLink(m);
    box.appendChild(h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [
      h('a', { class: 'btn primary', href: 'https://wa.me/?text=' + encodeURIComponent(msg), target: '_blank', rel: 'noopener', text: 'Send on WhatsApp' }),
      h('button', { type: 'button', class: 'btn', text: 'Copy message', on: { click: function () { copyText(msg, 'Plan copied'); } } })
    ]));
    return box;
  }
  function planText(m) {
    var d = m.data;
    return isOtt(m) ? 'Watch party? ' + d.title + ' is ' + (released(m) ? 'on ' : 'coming to ') + (d.platform || 'OTT') + '. This weekend? Reply with a day that works.'
      : 'Movie plan: ' + d.title + (released(m) ? ' is in theatres.' : ' releases ' + fmtDate(d.releaseDate, true) + '.') + ' Want to go? Reply with a day and I’ll book.';
  }
  function planTextWithLink(m) { return planText(m) + ' ' + location.origin + movieUrl(m); }
  function shareText(m) { var s = score(m.id); return m.data.title + (s.pct !== null ? ' — ' + s.pct + '% on MoodnFlix (' + s.tot + ' verdicts)' : ' on MoodnFlix') + ' ' + location.origin + movieUrl(m); }
  function copyText(t, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { toast(ok); }, function () { toast('Copy isn’t allowed here. Message: ' + t); });
    else toast(t);
  }
  // Film credits for the Details card below Director. Each comes from the title's own field (filled from Wikidata or by hand in
  // Admin) or, when that is empty, from the matching credits in its cast list. Starring: the cast marked ★ (at most four), else
  // the first two actors, like the Cast & crew section.
  var CREDIT_ROLES = {
    writtenBy: /^(writer|screenplay|story|dialogues?|written by|screenplay by|story by)$/i, producedBy: /^(producer|produced by)$/i,
    cinematography: /^(cinematograph\w*|director of photography)$/i, editedBy: /^(editor|edited by|film editor)$/i, musicBy: /^(music|music director|music by|composer|background score)$/i
  };
  function creditList(d, key) {
    var own = String(d[key] || '').trim();
    if (own) return own;
    var seen = {}, out = [];
    (d.cast || []).forEach(function (c) {
      var n = c && String(c.name || '').trim(), k = personSlug(n);
      if (n && !seen[k] && CREDIT_ROLES[key].test(String(c.role || '').trim())) { seen[k] = 1; out.push(n); }
    });
    return out.join(', ');
  }
  function starringList(d) {
    var actors = (d.cast || []).filter(function (c) { return c && String(c.name || '').trim() && !CREW_RE.test(c.role || '') && !/^(host|co-host|judge|narrator|guest|presenter|cameo|voice|as )/i.test(String(c.role || '').trim()); });
    var marked = actors.filter(function (c) { return c.lead; });
    return (marked.length ? marked.slice(0, 4) : actors.slice(0, 2)).map(function (c) { return String(c.name).trim(); }).join(', ');
  }
  function crewRows(m) {
    var d = m.data;
    return [['Written by', creditList(d, 'writtenBy')], ['Produced by', creditList(d, 'producedBy')], ['Starring', starringList(d)], ['Cinematography', creditList(d, 'cinematography')],
      ['Edited by', creditList(d, 'editedBy')], ['Music by', creditList(d, 'musicBy')], ['Production companies', String(d.productionCompanies || '').trim()], ['Country', String(d.country || '').trim()]];
  }
  function factsBlock(m) {
    // The release date is a theatre date unless the film went straight to streaming (Now playing "Direct to OTT", or no
    // separate OTT date): only then is it "Streaming from". A theatre film now on OTT shows both dates.
    var directOtt = isOtt(m) && (m.data.nowPlaying === 'direct' || !m.data.ottReleaseDate || m.data.ottReleaseDate <= (m.data.releaseDate || ''));
    var d = m.data, rows = isTv(m) ? [['First aired', d.releaseDate ? fmtDate(d.releaseDate, true) : ''], ['Years', tvYears(d)], ['Channel or platform', d.platform], ['OTT release', d.ottReleaseDate ? fmtDate(d.ottReleaseDate, true) : ''], ['Seasons', d.seasons], ['Episodes', d.episodes], ['Languages', origLangs(d).join(', ')], ['Dubbed in', dubLangs(d).join(', ')], ['Genre', d.genre], ['Episode length', d.runtime], ['Certificate', d.certificate], ['Created by', d.director]] : [[directOtt ? 'Streaming from' : d.ottReleaseDate ? 'Theatre release' : 'Release date', fmtDate(d.releaseDate, true) + (d.releaseNote ? ' (' + d.releaseNote.toLowerCase() + ')' : '')], ['OTT release', d.ottReleaseDate && !directOtt ? fmtDate(d.ottReleaseDate, true) : ''], ['Platform', isOtt(m) ? d.platform : ''], ['Languages', origLangs(d).join(', ')], ['Dubbed in', dubLangs(d).join(', ')], ['Genre', d.genre], ['Runtime', d.runtime], ['Certificate', d.certificate], ['Director', d.director]].concat(crewRows(m));
    // A person is linked only when they have a page: someone on this title's cast list, or already known to the site.
    var known = {}; (d.cast || []).forEach(function (c) { if (c && c.name) known[personSlug(c.name)] = 1; });
    function personIfKnown(n) { var k = personSlug(n); return k && (known[k] || (S.people && S.people[k])) ? personUrl(n) : ''; }
    var linkers = {
      'Directed by': function (v) { return names(v, function (n) { return personUrl(n); }); }, 'Created by': function (v) { return names(v, function (n) { return personUrl(n); }); },
      'Director': function (v) { return names(v, function (n) { return personUrl(n); }); },
      'Written by': function (v) { return names(v, personIfKnown); }, 'Produced by': function (v) { return names(v, personIfKnown); }, 'Starring': function (v) { return names(v, personIfKnown); },
      'Cinematography': function (v) { return names(v, personIfKnown); }, 'Edited by': function (v) { return names(v, personIfKnown); }, 'Music by': function (v) { return names(v, personIfKnown); },
      'Languages': function (v) { return names(v, function (n) { return browseHref({ status: 'All', lang: n }, 1); }, /\s*[,;]\s*/); },
      'Dubbed in': function (v) { return names(v, function (n) { return dubHref(n); }, /\s*[,;]\s*/); },
      'Language': function (v) { return names(v, function (n) { return browseHref({ status: 'All', lang: n }, 1); }, /\s*[,;]\s*/); },
      'Genre': function (v) { return genreNodes(v); }
    };
    // Top genres go to their genre page; finer ones (Superhero, Heist) to Browse filtered by that genre. Older free-text
    // genres ("Romantic drama") link word by word to the top genre each word names (Romantic → Romance, drama → Drama).
    function genreLink(n) {
      var k = n.toLowerCase(), i, g;
      for (i = 0; i < GENRES.length; i++) if (GENRES[i].toLowerCase() === k) return genreUrl(GENRES[i]);
      g = (GEN.ALL || []).filter(function (x) { return x.toLowerCase() === k; })[0];
      return g ? browseHref({ status: 'All', genre: g }, 1) : '';
    }
    function genreNodes(v) {
      var out = [];
      String(v).split(/\s*[,/;]\s*/).map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (n, i) {
        if (i) out.push(', ');
        var u = genreLink(n);
        if (u) { out.push(h('a', { href: u, style: 'color:inherit', text: n })); return; }
        n.split(/\s+/).forEach(function (w, j) {
          if (j) out.push(' ');
          var t = GEN.tops(w), wu = genreLink(w) || (t.length === 1 ? genreUrl(t[0]) : '');
          out.push(wu ? h('a', { href: wu, style: 'color:inherit', text: w }) : w);
        });
      });
      return out;
    }
    function names(v, href, sep) {
      var parts = String(v).split(sep || /\s*,\s*|\s+and\s+/).map(function (x) { return x.trim(); }).filter(Boolean), out = [];
      parts.forEach(function (n, i) { var u = href(n); if (i) out.push(', '); out.push(u ? h('a', { href: u, style: 'color:inherit', text: n }) : n); });
      return out;
    }
    return h('section', { class: 'card facts', id: 'details' }, [h('h2', { text: 'Details' })].concat(rows.filter(function (r) { return r[1]; }).map(function (r) {
      var val = linkers[r[0]] ? h('span', { style: 'text-align:right' }, linkers[r[0]](r[1])) : h('span', { style: 'text-align:right', text: r[1] });
      return h('div', {}, [h('span', { text: r[0] }), val]);
    })));
  }

  // ---------- browse ----------
  // Visitors browse by top genre only; finer genres ("Heist", "Legal") count towards their top genres. Table: js/genres.js.
  var GEN = window.MNF_GENRES || { TOP: [], tops: function () { return []; } };
  var GENRES = GEN.TOP;
  function genreTags(d) { return GEN.tops(d.genre); }
  // A title is under genre g: a top genre in any way, a finer genre when tagged with it (Browse links from search use these).
  function genreHas(d, g) { return GEN.has ? GEN.has(d.genre, g) : genreTags(d).indexOf(g) !== -1; }
  function langOf(d) { return window.MNF_LANGS.main(d); }
  // A trailer, teaser or song can be in another language than the film's first one (a dubbed or Telugu trailer of a Tamil film): the video's own Language (Admin) wins.
  function vidLang(d, x) { return (x && x.lang) || langOf(d); }
  // "Streaming on" filter: where a title streams, by service. TV channels count under the service that streams them now.
  var OTTS = [['netflix', 'Netflix', /netflix/i], ['prime-video', 'Prime Video', /prime video|amazon prime/i],
    ['jiohotstar', 'JioHotstar', /hotstar|jiocinema|voot|star ?plus|star bharat|star vijay|colors|\bmtv\b|disney|asianet|nickelodeon/i],
    ['zee5', 'ZEE5', /zee|&\s*tv/i], ['sonyliv', 'SonyLIV', /sony|\bsab\b/i], ['mx-player', 'MX Player', /mx player|mini ?tv/i],
    ['altt', 'ALTT', /\baltt\b|alt ?balaji/i], ['hoichoi', 'Hoichoi', /hoichoi/i], ['aha', 'aha', /\baha\b/i], ['sun-nxt', 'Sun NXT', /sun ?nxt/i],
    ['eros-now', 'Eros Now', /eros/i], ['youtube', 'YouTube', /youtube/i], ['tvfplay', 'TVFPlay', /\btvf/i], ['doordarshan', 'Doordarshan', /\bdd\b|doordarshan/i],
    ['manorama-max', 'ManoramaMAX', /manorama ?max/i], ['etv-win', 'ETV Win', /etv ?win/i], ['shemaroome', 'ShemarooMe', /shemaroo/i], ['apple-tv', 'Apple TV', /apple ?tv/i]];
  function ottOf(d) { var p = String(d.platform || ''); if (!p) return ''; for (var i = 0; i < OTTS.length; i++) if (OTTS[i][2].test(p)) return OTTS[i][0]; return ''; }
  function ottName(slug) { for (var i = 0; i < OTTS.length; i++) if (OTTS[i][0] === slug) return OTTS[i][1]; return ''; }
  // On a service: its Streaming platform, or a Where to watch entry you can watch on a subscription (rentals and
  // buys are left out, since those say nothing about the service carrying the title).
  var WATCH_INCL = /^(subscription|free)/i;
  function ottHas(d, slug) {
    if (ottOf(d) === slug) return true;
    var re = null; for (var i = 0; i < OTTS.length; i++) if (OTTS[i][0] === slug) re = OTTS[i][2];
    if (!re) return false;
    return (d.watch || []).some(function (w) { return w && re.test(String(w.platform || '')) && (!w.kind || WATCH_INCL.test(String(w.kind))); });
  }
  // The services that some title in the list streams on, in OTTS order, for the dropdown.
  function ottOptions(list, keep) {
    var have = {}; list.forEach(function (m) { var o = ottOf(m.data); if (o) have[o] = 1; });
    if (keep) have[keep] = 1;
    return OTTS.filter(function (o) { return have[o[0]]; }).map(function (o) { return [o[0], o[1]]; });
  }
  // ---------- people (cast & crew pages: /person/<name>) ----------
  var CREW_RE = /(director|producer|music|writer|screenplay|composer|cinematograph|editor)/i;
  // Character name for an acting credit: the new `character` field, else an old free-text role that isn't a crew job.
  var HOST_RE = /^(as\s+)?(host|co-host|judge|narrator|guest|presenter|anchor|mentor|contestant|self)\b/i;
  function charOf(c) { if (!c) return ''; var x = String(c.character || '').trim(); if (x) return x; var r = String(c.role || '').trim(); return r && !CREW_RE.test(r) && !/^(cast|actor|actress|lead|self)$/i.test(r) && !HOST_RE.test(r) ? r.replace(/^as\s+/i, '') : ''; }
  function personSlug(name) { return String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); }
  function personUrl(name) { return '/person/' + personSlug(name); }
  function personPhotoUrl(name, w) { var p = S.people[personSlug(name)]; return p && safeUrl(p.photoUrl) ? cld(p.photoUrl, w || 320) : ''; }
  function initials(name) { var w = String(name || '?').replace(/\./g, '').split(/\s+/).filter(Boolean); if (!w.length) return '?'; return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); }
  function creditsOf(slug) {
    var out = [];
    S.movies.forEach(function (m) {
      (m.data.cast || []).forEach(function (c) { if (personSlug(c.name) === slug) out.push({ m: m, name: c.name, role: CREW_RE.test(c.role || '') ? c.role : charOf(c) || (HOST_RE.test(c.role || '') ? String(c.role).replace(/^as\s+/i, '') : ''), crew: CREW_RE.test(c.role || ''), episodes: c.episodes || '', year: c.year || '' }); });
      if (!(m.data.cast || []).some(function (c) { return personSlug(c.name) === slug; })) {
        String(m.data.director || '').split(/,| and /).forEach(function (d) { if (d.trim() && personSlug(d) === slug) out.push({ m: m, name: d.trim(), role: 'Director', crew: true }); });
      }
    });
    return out;
  }
  function allPeopleIndex() {
    var idx = {};
    S.movies.forEach(function (m) { (m.data.cast || []).forEach(function (c) { var k = personSlug(c.name); if (!k) return; if (!idx[k]) idx[k] = { slug: k, name: c.name, n: 0 }; idx[k].n++; }); });
    return idx;
  }
  function personFacts(st) {
    if (!st) return null;
    var bits = [];
    if (/^\d{4}-\d{2}-\d{2}$/.test(st.birthday || '')) {
      var b = new Date(st.birthday + 'T00:00:00'), n = new Date(), age = n.getFullYear() - b.getFullYear() - ((n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) ? 1 : 0);
      bits.push(['Born', b.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) + (age >= 0 && age < 120 ? ' (age ' + age + ')' : '')]);
    }
    if (st.birthplace) bits.push([bits.length ? 'in' : 'Born in', st.birthplace]);
    var aka = (st.aka || []).filter(Boolean);
    if (!bits.length && !aka.length) return null;
    return h('div', { class: 'pfacts' }, [
      bits.length ? h('div', {}, bits.map(function (x, i) { return h('span', {}, [i ? ' ' : '', h('span', { class: 'note', text: x[0] + ' ' }), x[1]]); })) : null,
      aka.length ? h('div', {}, [h('span', { class: 'note', text: 'Also known as ' }), aka.join(', ')]) : null
    ]);
  }
  function followFaceBtn(slug, name) {
    var b = h('button', { type: 'button', class: 'btn pfollow', 'aria-pressed': String(isFaced(slug)) });
    var paint = function () { var on = isFaced(slug); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Following' : 'Follow'; b.setAttribute('aria-label', (on ? 'Unfollow ' : 'Follow ') + name); };
    b.addEventListener('click', function () { if (toggleFace(slug)) paint(); }); paint();
    return h('div', { class: 'pfollowrow' }, [b, h('span', { class: 'note', text: 'Their new films show up in your picks.' })]);
  }
  // Portrait-derived header colour: an average of the photo, darkened; found once per photo and kept (any failure = the plain header).
  function personTint(url, cb) {
    S.tints = S.tints || {};
    if (S.tints[url]) return cb(S.tints[url]);
    try { var c0 = localStorage.getItem('rs.tint.' + url); if (c0) { S.tints[url] = c0; return cb(c0); } } catch (e) {}
    var im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = function () {
      try {
        var cv = document.createElement('canvas'); cv.width = cv.height = 16; var cx = cv.getContext('2d'); cx.drawImage(im, 0, 0, 16, 16);
        var d = cx.getImageData(0, 0, 16, 16).data, r = 0, g = 0, b = 0, wt = 0;
        for (var i = 0; i < d.length; i += 4) { var mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]), w = 1 + (mx - mn) / 32; r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; wt += w; }
        var k = 0.42, col = 'rgb(' + Math.round(r / wt * k) + ',' + Math.round(g / wt * k) + ',' + Math.round(b / wt * k) + ')';
        S.tints[url] = col; try { localStorage.setItem('rs.tint.' + url, col); } catch (e) {}
        cb(col);
      } catch (e) {}
    };
    im.src = url;
  }
  // Phone: tap the portrait to see it full size (same look as the poster zoom on title pages).
  function openPersonZoom(name, url) {
    if (!url) return;
    var prev = document.activeElement, box;
    function close() { if (!box) return; document.removeEventListener('keydown', onKey); box.remove(); box = null; document.body.classList.remove('pz-open'); if (prev && prev.focus) prev.focus(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    var x = h('button', { type: 'button', class: 'pz-x', 'aria-label': 'Close', text: '×', on: { click: close } });
    box = h('div', { class: 'pz', role: 'dialog', 'aria-modal': 'true', 'aria-label': name + ' photo', on: { click: close, contextmenu: function (e) { e.preventDefault(); } } }, [x,
      h('div', { class: 'pz-img pz-ph' }, [h('img', { src: url, alt: name, draggable: 'false' }), h('span', { class: 'pz-wm', 'aria-hidden': 'true', text: 'moodnflix.com' })])]);
    document.body.appendChild(box); document.body.classList.add('pz-open'); document.addEventListener('keydown', onKey); x.focus();
  }
  // Photo viewer for a person's gallery: arrows, swipe-free buttons, Esc, credit line, watermark.
  // Photo viewer (Photos tab and Overview preview): a dimmed overlay with the photo at its own shape, a thumbnail strip, the credit over the
  // photo, a share button, swipe between photos on touch screens, ← → keys and arrows on desktop, and zoom: pinch (up to 5x), double-tap or
  // double-click (1x and 2.5x), mouse wheel, then drag to move around. While zoomed, the caption, strip and credit step aside.
  function openPhotoViewer(list, i, name, slug) {
    var prev = document.activeElement, box, idx = i, s = 1, tx = 0, ty = 0, pts = {}, g = null, lastTap = 0, lastX = 0, lastY = 0, tt = 0, n = list.length, MAXZ = 5;
    var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
    function close() {
      if (!box) return; document.removeEventListener('keydown', onKey); window.removeEventListener('resize', classify); box.remove(); box = null; document.body.classList.remove('pz-open'); if (prev && prev.focus) prev.focus();
      // Opened from a shared photo address (/person/<slug>/photo/<id>): back to the person page's own address.
      if (/^\/person\/[^/]+\/photo\//i.test(location.pathname)) { S.photoKey = ''; try { history.replaceState(history.state, '', '/person/' + (slug || S.param) + location.hash); } catch (e) {} }
    }
    function onKey(e) { if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); }
    var img = h('img', { alt: name + ' photo', draggable: 'false' }), credit = h('span', { class: 'pvcred' }), count = h('div', { class: 'pvcount' }), zl = h('span', { class: 'pv-zl', 'aria-live': 'polite' });
    var frame = h('div', { class: 'pvf' }, [img, credit, h('span', { class: 'pz-wm', 'aria-hidden': 'true', text: 'moodnflix.com' })]);
    var strip = h('div', { class: 'pvstrip', role: 'tablist', 'aria-label': 'All photos' }), ths = [];
    list.forEach(function (q, k) {
      var t = h('button', { type: 'button', class: 'pvthumb', 'aria-label': 'Photo ' + (k + 1), on: { click: function (e) { e.stopPropagation(); if (k !== idx) { idx = k; reset(); show(); } } } }, [h('img', { src: cld(q.url, 120), alt: '', loading: 'lazy', draggable: 'false' })]);
      ths.push(t); strip.appendChild(t);
    });
    var bar = h('div', { class: 'pvb' }, n > 1 ? [count, strip] : []);
    var toastEl = h('span', { class: 'pv-toast', role: 'status', hidden: true });
    function say(t) { toastEl.textContent = t; toastEl.hidden = false; clearTimeout(tt); tt = setTimeout(function () { if (toastEl) toastEl.hidden = true; }, 2400); }
    function apply(anim) {
      var w = frame.clientWidth, hh = frame.clientHeight;
      // Zoomed, the photo may spread over the whole screen, like X's viewer: bigger than the screen, its edges stop at the
      // screen's edges; smaller, it stays on screen.
      if (s <= 1.001) { s = 1; tx = 0; ty = 0; } else {
        var c = center(), vw = window.innerWidth, vh = window.innerHeight;
        var ax = vw - c.x - w * s / 2, bx = w * s / 2 - c.x, ay = vh - c.y - hh * s / 2, by = hh * s / 2 - c.y;
        tx = clamp(tx, Math.min(ax, bx), Math.max(ax, bx)); ty = clamp(ty, Math.min(ay, by), Math.max(ay, by));
      }
      img.style.transition = anim ? 'transform .2s ease' : 'none';
      img.style.transform = s === 1 ? '' : 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
      box.classList.toggle('zm', s > 1.02); zl.textContent = s > 1.02 ? s.toFixed(1) + '×' : '';
    }
    function reset() { s = 1; tx = 0; ty = 0; if (box) apply(false); }
    function center() { var r = frame.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
    function zoomAt(ns, cx, cy, from) {
      var c = center(), px = cx - c.x, py = cy - c.y, qx = (px - from.tx) / from.s, qy = (py - from.ty) / from.s;
      s = clamp(ns, 1, MAXZ); tx = px - qx * s; ty = py - qy * s;
    }
    function classify() {
      if (!box) return; var q = list[idx], nw = img.naturalWidth || q.w, nh = img.naturalHeight || q.h;
      box.classList.toggle('tall', !!(nw && nh && nh / nw >= 1.5) || window.innerHeight < 560);
    }
    function show() {
      var q = list[idx]; img.src = cld(q.url, 2000); classify();
      credit.textContent = q.credit ? 'Photo: ' + q.credit : ''; credit.hidden = !q.credit;
      count.textContent = (idx + 1) + ' of ' + n;
      ths.forEach(function (t, k) { t.classList.toggle('on', k === idx); t.setAttribute('aria-current', k === idx ? 'true' : 'false'); });
      var cur = ths[idx]; if (cur && strip.scrollTo) strip.scrollTo({ left: cur.offsetLeft - strip.clientWidth / 2 + cur.offsetWidth / 2, behavior: 'smooth' });
      var nx = list[(idx + 1) % n]; if (nx && n > 1) { var pre = new Image(); pre.src = cld(nx.url, 2000); }
    }
    function go(d) { if (n < 2) return; idx = (idx + d + n) % n; reset(); show(); }
    img.addEventListener('load', classify);
    var arr = function () { return Object.keys(pts).map(function (k) { return pts[k]; }); };
    var dist = function (a) { return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1; };
    // Gestures are read on the whole overlay: at 1x they start on the photo (a tap beside it closes the viewer); zoomed,
    // anywhere on screen except the buttons.
    function onDown(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest && e.target.closest('button,.pvb')) return;
      if (s === 1 && !Object.keys(pts).length && !frame.contains(e.target)) return;
      try { box.setPointerCapture(e.pointerId); } catch (_) {}
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var a = arr();
      if (a.length === 2) g = { mode: 'pinch', d: dist(a), s0: s, tx0: tx, ty0: ty, m: { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 } };
      else if (a.length === 1) g = { mode: 'one', x0: e.clientX, y0: e.clientY, tx0: tx, ty0: ty, moved: false };
    }
    function onMove(e) {
      if (!pts[e.pointerId] || !g) return; pts[e.pointerId] = { x: e.clientX, y: e.clientY }; var a = arr();
      if (g.mode === 'pinch' && a.length >= 2) { var m = { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 }; zoomAt(g.s0 * dist(a) / g.d, g.m.x, g.m.y, { s: g.s0, tx: g.tx0, ty: g.ty0 }); var c = center(); tx += (m.x - g.m.x); ty += (m.y - g.m.y); void c; apply(false); }
      else if (g.mode === 'one') {
        var dx = e.clientX - g.x0, dy = e.clientY - g.y0; if (Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
        if (s > 1) { tx = g.tx0 + dx; ty = g.ty0 + dy; apply(false); }
        else if (g.moved && n > 1) { img.style.transition = 'none'; img.style.transform = 'translate(' + dx + 'px,0)'; }
      }
    }
    function end(e, cancel) {
      if (!pts[e.pointerId]) return; delete pts[e.pointerId]; var left = arr().length, gg = g;
      if (left > 0) { g = null; return; }
      g = null; if (!gg) return;
      if (gg.mode === 'pinch') { if (s < 1.05) { s = 1; } apply(true); return; }
      var dx = e.clientX - gg.x0, dy = e.clientY - gg.y0;
      if (s === 1 && gg.moved) { if (!cancel && n > 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { go(dx < 0 ? 1 : -1); } else apply(true); return; }
      if (!gg.moved && !cancel) {
        var now = Date.now();
        if (now - lastTap < 320 && Math.hypot(e.clientX - lastX, e.clientY - lastY) < 30) { lastTap = 0; if (s > 1) { s = 1; } else { zoomAt(2.5, e.clientX, e.clientY, { s: 1, tx: 0, ty: 0 }); } apply(true); }
        else { lastTap = now; lastX = e.clientX; lastY = e.clientY; }
      }
    }
    function onWheel(e) {
      if (s === 1 && !frame.contains(e.target)) return;
      e.preventDefault(); var f = e.deltaY < 0 ? 1.18 : 1 / 1.18; zoomAt(s * f, e.clientX, e.clientY, { s: s, tx: tx, ty: ty }); apply(false);
    }
    var x = h('button', { type: 'button', class: 'pz-x', 'aria-label': 'Close', text: '×', on: { click: function (e) { e.stopPropagation(); close(); } } });
    var shareSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
    var sh = h('button', { type: 'button', class: 'pz-x pv-sh', 'aria-label': 'Share this photo', on: { click: function (e) {
      e.stopPropagation(); var q = list[idx], url = location.origin + '/person/' + (slug || S.param) + '/photo/' + encodeURIComponent(q.id && /^[A-Za-z0-9_-]{1,64}$/.test(q.id) ? q.id : String(idx + 1));
      if (navigator.share && window.matchMedia && matchMedia('(pointer:coarse)').matches) { navigator.share({ title: name + ' photos · MoodnFlix', url: url }).catch(function () {}); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { say('Link copied: opens this photo'); }, function () { say('Copy isn’t allowed here. Link: ' + url); });
      else say('Link: ' + url);
    } } }); sh.innerHTML = shareSvg;
    var nav = n > 1 ? [h('button', { type: 'button', class: 'pv-nav l', 'aria-label': 'Previous photo', text: '‹', on: { click: function (e) { e.stopPropagation(); go(-1); } } }), h('button', { type: 'button', class: 'pv-nav r', 'aria-label': 'Next photo', text: '›', on: { click: function (e) { e.stopPropagation(); go(1); } } })] : [];
    box = h('div', { class: 'pz pv', role: 'dialog', 'aria-modal': 'true', 'aria-label': name + ' photos', on: { click: function (e) { if (s > 1 || (e.target.closest && e.target.closest('.pvf,.pvb,button'))) return; close(); }, contextmenu: function (e) { e.preventDefault(); } } },
      [x, sh, zl, toastEl].concat(nav, [h('div', { class: 'pvcol' }, [frame, bar])]));
    box.addEventListener('pointerdown', onDown);
    box.addEventListener('pointermove', onMove);
    box.addEventListener('pointerup', function (e) { end(e, false); });
    box.addEventListener('pointercancel', function (e) { end(e, true); });
    box.addEventListener('wheel', onWheel, { passive: false });
    show(); document.body.appendChild(box); document.body.classList.add('pz-open'); document.addEventListener('keydown', onKey); window.addEventListener('resize', classify); x.focus();
  }
  function drawPerson() {
    var v = $('view-person');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    setCanonical(personUrl(S.param));
    var slug = S.param, credits = creditsOf(slug);
    var stored = S.people[slug];
    if (!credits.length && !stored) {
      v.appendChild(h('div', { class: 'wrapx' }, [h('div', { class: 'empty' }, [S.loaded ? 'We couldn’t find this person on MoodnFlix. ' : 'Loading… ', h('a', { href: '/', text: 'Back to home' })])]));
      document.title = 'MoodnFlix'; setNoindex(S.loaded); return;
    }
    setNoindex(false);
    var name = (credits[0] && credits[0].name) || (stored && stored.name) || slug;
    var photo = personPhotoUrl(name, 480);
    // group: one entry per title, roles joined
    var byTitle = {}, order = [];
    credits.forEach(function (c) {
      if (!byTitle[c.m.id]) { byTitle[c.m.id] = { m: c.m, roles: [], acting: false, crew: false, tv: isTv(c.m), eps: 0, yrs: [] }; order.push(c.m.id); }
      var t = byTitle[c.m.id]; if (c.role && c.role !== 'Cast' && t.roles.indexOf(c.role) === -1) t.roles.push(c.role); if (c.crew) t.crew = true; else t.acting = true;
      var n = parseInt(c.episodes, 10); if (n > 0) t.eps += n;
      String(c.year || '').split(/[^0-9]+/).forEach(function (y) { if (/^\d{4}$/.test(y) && t.yrs.indexOf(y) === -1) t.yrs.push(y); });
    });
    // A TV credit dates from the person's own episode year(s), not the show's first air date.
    function when(t) { return t.tv && t.yrs.length ? t.yrs.slice().sort().pop() : (t.m.data.releaseDate || ''); }
    var titles = order.map(function (id) { return byTitle[id]; }).sort(function (a, b) { return when(b).localeCompare(when(a)); });
    var acting = titles.filter(function (t) { return t.acting; }), crew = titles.filter(function (t) { return t.crew; });
    var known = acting.length >= crew.length ? 'Acting' : (crew[0] && /direct/i.test(crew[0].roles.join(' ')) ? 'Directing' : 'Crew');
    var upcoming = titles.filter(function (t) { return !t.tv && isUpcoming(t.m); }).length;
    var years = []; titles.forEach(function (t) { (t.tv && t.yrs.length ? t.yrs : [(t.m.data.releaseDate || '').slice(0, 4)]).forEach(function (y) { if (y) years.push(y); }); }); years.sort();
    if (!S.pf || S.pf.slug !== slug) S.pf = { slug: slug, tab: '', lang: '', svc: '', year: '', layout: 'grid', view: 'over', svcAll: false, asc: false, all: false, about: false, qfAll: false, fAll: false };
    var PF = S.pf;
    // Where a title can be seen right now: in theatres (with tickets when we have them), or on the services named in
    // "Now streaming on", with or without a link. The built page uses the same rules (scripts/build.mjs, person pages).
    function whereOf(t) {
      var m = t.m, d = m.data, np = nowPlayingOf(d);
      if (!t.tv && isUpcoming(m)) return { up: true, text: d.releaseDate ? 'Coming ' + fmtDate(d.releaseDate, true) : 'Coming soon' };
      if (!t.tv && (np === 'theatres' || d.section === 'In theatres')) return { text: 'In theatres', th: true, book: hasBooking(d) };
      if (d.platform) return { text: 'On ' + d.platform, url: safeUrl(d.platformUrl) || '' };
      return { text: '' };
    }
    titles.forEach(function (t) {
      t.w = whereOf(t); t.lang = langOf(t.m.data); t.key = t.w.up && !t.m.data.releaseDate ? '9999' : when(t);
      t.svc = !t.w.up && !t.w.th ? String(t.m.data.platform || '').split('/').map(function (x) { return x.trim(); }).filter(Boolean) : [];
    });
    var comingUp = titles.filter(function (t) { return t.w.up; }).sort(function (a, b) { return (a.m.data.releaseDate || '9999').localeCompare(b.m.data.releaseDate || '9999'); });
    var theatres = titles.filter(function (t) { return t.w.th; }), streams = titles.filter(function (t) { return t.svc.length; });
    var bySvc = {}; streams.forEach(function (t) { t.svc.forEach(function (x) { (bySvc[x] = bySvc[x] || []).push(t); }); });
    var svcNames = Object.keys(bySvc).sort(function (a, b) { return bySvc[b].length - bySvc[a].length || a.localeCompare(b); });
    var latest = titles.filter(function (t) { return !t.w.up && when(t); })[0];
    var pron = stored && stored.gender === 'Male' ? 'his' : stored && stored.gender === 'Female' ? 'her' : 'their';
    if (window.RS_ABOUT && RS_ABOUT.personSeo) {
      var seo = RS_ABOUT.personSeo({ name: name, gender: stored && stored.gender, bio: stored && stored.bio, total: titles.length, tvOnly: titles.every(function (t) { return t.tv; }),
        upcoming: comingUp.map(function (t) { return { title: t.m.data.title, date: t.m.data.releaseDate || '' }; }),
        latest: latest && { title: latest.m.data.title, year: when(latest).slice(0, 4), theatres: !!latest.w.th, platform: latest.svc.join(' / ') },
        streaming: streams.length, services: svcNames, picks: streams.filter(function (t) { return t.acting || !acting.length; }).slice(0, 4).map(function (t) { return t.m.data.title; }),
        famous: (acting.length ? acting : crew).filter(function (t) { return !t.w.up && when(t) && when(t) <= today(); }).slice(0, 4).map(function (t) { return t.m.data.title; }) });
      document.title = builtHead && builtHead.title && location.pathname.replace(/\/+$/, '') === builtHead.path ? builtHead.title : (String((stored && stored.seoTitle) || '').trim() || seo.title);
    } else document.title = personTitleTag(name);
    var langCount = {}; titles.forEach(function (t) { if (t.lang) langCount[t.lang] = (langCount[t.lang] || 0) + 1; });
    var langList = Object.keys(langCount).sort(function (a, b) { return langCount[b] - langCount[a] || a.localeCompare(b); });
    // Where to watch: the latest title first if it can be watched, then the most-rated of the rest (theatres, then streaming).
    var watchable = theatres.concat(streams);
    var nowList = watchable.filter(function (t) { return t === latest; }).concat(watchable.filter(function (t) { return t !== latest; }).sort(function (a, b) {
      return ((b.w.th ? 1 : 0) - (a.w.th ? 1 : 0)) || (score(b.m.id).tot - score(a.m.id).tot) || ((safeUrl(b.m.data.posterUrl) ? 1 : 0) - (safeUrl(a.m.data.posterUrl) ? 1 : 0)) || b.key.localeCompare(a.key);
    })).slice(0, 4);
    var roleWords = []; if (acting.length) roleWords.push('Actor'); crew.forEach(function (t) { t.roles.forEach(function (r) { if (CREW_RE.test(r)) { var w = r.replace(/^(co-|executive )/i, ''); w = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); if (roleWords.indexOf(w) === -1) roleWords.push(w); } }); });
    function stat(n, l) { return h('div', { class: 'pstat' }, [h('b', { text: String(n) }), h('span', { text: l })]); }
    var inNow = {}; nowList.forEach(function (t) { inNow[t.m.id] = 1; });
    var kfl = titles.filter(function (t) { return !t.w.up && !t.tv && !inNow[t.m.id] && (t.acting || !acting.length); }).slice().sort(function (a, b) {
      return (score(b.m.id).tot - score(a.m.id).tot) || ((safeUrl(b.m.data.posterUrl) ? 1 : 0) - (safeUrl(a.m.data.posterUrl) ? 1 : 0)) || b.key.localeCompare(a.key);
    }).slice(0, 6);
    // ---- Videos, songs and news about this person (all from data already on the site) ----
    var tIds = {}; titles.forEach(function (t) { tIds[t.m.id] = 1; });
    var vids = [], songs = [], seenYt = {};
    titles.forEach(function (t) {
      vidItems(t.m).forEach(function (x) {
        if (!(x.yt || x.clip) || x.spoil || (x.yt && seenYt[x.yt])) return;
        if (x.yt) seenYt[x.yt] = 1;
        var it = { m: t.m, x: x, when: x.pub || t.m.data.releaseDate || '' };
        if (x.cat === 'songs') songs.push(it); else if (x.cat !== 'episodes' && x.cat !== 'extras') vids.push(it);
      });
    });
    var photos = ((stored && stored.photos) || []).filter(function (q) { return q && safeUrl(q.url); }).slice(0, 60);
    var byWhen = function (a, b) { return b.when.localeCompare(a.when); };
    vids.sort(byWhen); songs.sort(byWhen);
    var foldN = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }, nameF = foldN(name);
    var news = S.newsLive || window.RS_NEWS ? newsList('news').filter(function (p) { return foldN([p.title, p.summary, String(p.body || '').slice(0, 3000)].join(' ')).indexOf(nameF) !== -1; }) : [];
    // ---- Quick facts: automatic rows from the page's own data, an Admin value wins; rows with nothing are left out ----
    var SF = (stored && stored.facts) || {}, HID = (stored && stored.factsHide) || {}, qf = [];
    function qadd(k, label, val) { if (HID[k]) return; var o = String(SF[k] || '').trim(); if (o) val = o; if (val && (typeof val === 'string' ? val.trim() : val.length)) qf.push([label, val]); }
    var bornTxt = '';
    if (stored && /^\d{4}-\d{2}-\d{2}$/.test(stored.birthday || '')) {
      var bd = new Date(stored.birthday + 'T00:00:00'), nw = new Date(), ag = nw.getFullYear() - bd.getFullYear() - ((nw.getMonth() < bd.getMonth() || (nw.getMonth() === bd.getMonth() && nw.getDate() < bd.getDate())) ? 1 : 0);
      bornTxt = bd.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) + (ag >= 0 && ag < 120 ? ' · ' + ag + ' years' : '');
    }
    if (stored && stored.birthplace) bornTxt += (bornTxt ? ', ' : '') + stored.birthplace;
    qadd('born', 'Born', bornTxt);
    qadd('occupation', 'Occupation', roleWords.join(', '));
    var lastY = years[years.length - 1], nowY = String(new Date().getFullYear());
    qadd('yearsActive', 'Years active', years.length ? years[0] + '–' + (lastY >= String(+nowY - 1) ? 'present' : lastY) : '');
    qadd('languages', 'Languages', langList.slice(0, 5).join(', '));
    qadd('knownFor', 'Known for', kfl.slice(0, 3).map(function (t) { return t.m.data.title; }).length ? kfl.slice(0, 3) : '');
    qadd('spouse', 'Spouse', ''); qadd('parents', 'Parents', ''); qadd('siblings', 'Siblings', ''); qadd('education', 'Education', '');
    // A value may link a person MoodnFlix has a page for: [Name](/person/slug).
    function factVal(val) {
      if (Array.isArray(val)) { var o = []; val.forEach(function (t, i) { if (i) o.push(', '); o.push(h('a', { class: 'pqlink', href: movieUrl(t.m), text: t.m.data.title })); }); return o; }
      var out = [], re = /\[([^\]]+)\]\((\/person\/[a-z0-9-]+)\)/g, last = 0, mm, s = String(val);
      while ((mm = re.exec(s))) { if (mm.index > last) out.push(s.slice(last, mm.index)); out.push(h('a', { class: 'pqlink', href: mm[2], text: mm[1] })); last = re.lastIndex; }
      if (last < s.length) out.push(s.slice(last));
      return out;
    }
    function quickFacts() {
      if (!qf.length) return null;
      var wiki = Object.keys(SF).some(function (k) { return String(SF[k] || '').trim(); });
      var rows = qf.map(function (r, i) { return h('div', { class: 'pqr' }, [h('dt', { text: r[0] }), h('dd', {}, factVal(r[1]))]); });
      return h('div', { class: 'pq' }, [
        h('h3', { class: 'pqh', text: 'Quick facts' }),
        h('dl', { class: 'pql' }, rows),
        wiki ? h('p', { class: 'pqs', text: 'Source: Wikipedia (CC BY-SA) · reviewed by MoodnFlix' + (stored.factsUpdated ? ' · Updated ' + fmtDate(String(stored.factsUpdated).slice(0, 10), true) : '') }) : null
      ]);
    }
    // ---- Header: portrait-derived gradient (falls back to the plain panel), phone tap-to-zoom on the portrait ----
    var pimg = photo ? h('img', { class: 'pimg', src: photo, alt: name, on: { click: function () { if (window.matchMedia('(max-width:760px)').matches) openPersonZoom(name, personPhotoUrl(name, 1000)); } } }) : null;
    var hdr = h('section', { class: 'ph phx pp-hdr' }, [
      pimg || h('span', { class: 'pini', style: 'background:' + PAL[hash(slug) % PAL.length][1], 'aria-hidden': 'true', text: initials(name) }),
      h('div', { style: 'min-width:0;flex:999 1 420px' }, [
        h('div', { class: 'kicker acc', text: roleWords.slice(0, 3).join(' · ') || 'Known for · ' + known }),
        h('h1', { class: 'display', style: 'font-size:clamp(36px,5vw,64px);margin-top:6px', text: name }),
        stored && stored.bio ? h('p', { class: 'lede', style: 'margin:10px 0 0;max-width:720px', text: stored.bio }) : null,
        personFacts(stored),
        followFaceBtn(slug, name)
      ])
    ]);
    v.appendChild(h('nav', { class: 'pcrumb', 'aria-label': 'Breadcrumb' }, [h('a', { href: '/', text: 'Home' }), ' › ', h('a', { href: '/people', text: 'People' }), ' › ', h('span', { 'aria-current': 'page', text: name })]));
    v.appendChild(hdr);
    if (photo) personTint(personPhotoUrl(name, 160), function (c) { hdr.style.background = 'linear-gradient(135deg,' + c + ' 0%,var(--panel) 72%)'; });
    // ---- Tabs ----
    var TV = [['over', 'Overview', 0], ['film', 'Filmography', titles.length], ['photo', 'Photos', photos.length], ['vid', 'Videos', vids.length], ['song', 'Songs', songs.length], ['news', 'News', news.length]].filter(function (x) { return x[0] === 'over' || x[2]; });
    if (!TV.some(function (x) { return x[0] === PF.view; })) PF.view = 'over';
    var tabs = h('div', { class: 'pp-tabs', role: 'tablist', 'aria-label': name + ' sections' });
    v.appendChild(h('div', { class: 'wrapx pp-tabwrap' }, [tabs]));
    var main = h('div', { class: 'wrapx pwrap' }); v.appendChild(main);
    var cols = h('div', { class: 'pcols' }); main.appendChild(cols);
    var body = h('div', { class: 'pp-body' }), side = h('aside', { class: 'pside' }); cols.appendChild(body); cols.appendChild(side);
    function setView(k, noScroll) { PF.view = k; drawTabs(); drawBody(); if (!noScroll) { var r = tabs.getBoundingClientRect(); if (r.top < 0) window.scrollTo({ top: window.pageYOffset + r.top - 8 }); } }
    function drawTabs() {
      tabs.innerHTML = '';
      TV.forEach(function (x) {
        tabs.appendChild(h('button', { type: 'button', class: 'pp-tab', role: 'tab', 'aria-selected': String(PF.view === x[0]), on: { click: function () { setView(x[0]); } } }, [x[1], x[2] && seeN() ? h('span', { class: 'pp-n', text: String(x[2]) }) : null]));
      });
    }
    // A video or song card: same look as the Trailers and Songs pages.
    // A plain click plays the video at once in the full-screen player, the next one in the row following (as on the
    // Trailers and Songs pages); Ctrl/⌘-click, middle-click or "open in new tab" still go to the video's own page.
    function vcardP(it, song, row) {
      var m = it.m, x = it.x, d = m.data, vp = x.yt ? videoPaths(d).filter(function (q) { return q.yt === x.yt; })[0] : null, href = vp ? movieUrl(m) + vp.path : movieUrl(m);
      var th = x.thumb || (x.yt ? 'https://i.ytimg.com/vi/' + x.yt + '/hqdefault.jpg' : '');
      var play = x.yt || x.clip ? function (e) {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault(); e.stopPropagation();
        var q = (row || [it]).filter(function (r) { return r.x.yt || r.x.clip; }), qi = q.indexOf(it);
        openTrailerOverlay(m, x, e.currentTarget, qi >= 0 && q.length > 1 ? { list: q, i: qi } : null);
      } : null;
      return h('article', { class: 'pvc' }, [
        h('a', { class: 'pvt', href: href, 'aria-label': 'Play ' + (x.title || d.title), on: play ? { click: play } : null }, [th ? h('img', { src: th, alt: '', loading: 'lazy', decoding: 'async', width: 480, height: 270 }) : null, h('span', { class: 'pvk', text: song ? 'Song' : String(x.kind || 'Trailer') }), h('span', { class: 'pvp', 'aria-hidden': 'true', text: '▶' })]),
        h('a', { class: 'pvn', href: href, text: x.title || d.title, on: play ? { click: play } : null }),
        h('span', { class: 'mt', text: [d.title, x.lang || langOf(d)].filter(Boolean).join(' · ') }),
        x.yt ? h('span', { class: 'note vviews', 'data-yt': x.yt }) : null,
        vidRow(m, x)
      ]);
    }
    function vsection(id, label, list, song, n, view) {
      var sec = h('section', { class: 'psec', 'aria-labelledby': id }, [
        h('div', { class: 'psech' }, [h('h2', { id: id, text: label }), n && list.length > n ? h('a', { class: 'psecl', href: '#', text: 'See all ' + list.length + ' →', on: { click: function (e) { e.preventDefault(); setView(view); } } }) : null]),
        h('div', { class: 'pvg' }, (n ? list.slice(0, n) : list).map(function (it) { return vcardP(it, song, list); }))
      ]);
      var ids = list.map(function (it) { return it.x.yt; });
      setTimeout(function () { fillViews(sec); loadViews(ids, (n ? list.slice(0, n) : list).map(function (it) { return it.x.yt; }), function () { if (sec.isConnected) fillViews(sec); }); }, 0);
      return sec;
    }
    function newsRow(p) {
      var cv = newsCover(p, 240);
      return h('a', { class: 'pnr', href: newsUrl(p) }, [
        cv ? h('img', { class: 'pnri', src: cv, alt: '', loading: 'lazy', width: 96, height: 64 }) : h('span', { class: 'pnri' }),
        h('span', { class: 'pnrb' }, [h('span', { class: 'pnrm' }, [h('span', { class: 'pnrc', text: 'News' }), h('span', { class: 'note', text: newsDate(p) })]), h('span', { class: 'pnrt', text: p.title })])
      ]);
    }
    function newsBox(cls) {
      return h('section', { class: 'pbox ' + cls, 'aria-label': 'News about ' + name }, [h('h2', { text: 'News' })].concat(news.slice(0, 3).map(newsRow),
        news.length > 3 ? [h('button', { type: 'button', class: 'linkbtn', text: 'See all ' + news.length + ' →', on: { click: function () { setView('news'); } } })] : []));
    }
    // ---- Overview sections ----
    function comingSec() {
      if (!comingUp.length) return null;
      return h('section', { class: 'psec', 'aria-labelledby': 'pup' }, [
        h('h2', { id: 'pup', text: 'Coming up' }),
        h('div', { class: 'pnow' }, comingUp.slice(0, 4).map(function (t) {
          var d = t.m.data, pa = artLazy(t.m, 'poster'), on = hasReminder(t.m.id);
          return h('article', { class: 'pnc' }, [
            h('a', { class: 'pnp art', href: movieUrl(t.m), style: pa.style, 'data-bg': pa.bg, 'aria-label': d.title }),
            h('div', { class: 'pnb' }, [
              h('span', { class: 'pntag th', text: 'Coming soon' }),
              h('a', { class: 'pnt', href: movieUrl(t.m), text: d.title }),
              h('span', { class: 'pnm', text: [t.lang, d.genre].filter(Boolean).join(' · ') }),
              h('span', { class: 'pnd', text: d.releaseDate ? 'Releasing ' + fmtDate(d.releaseDate) : 'Release date not announced' }),
              h('button', { type: 'button', class: 'btn small cta', 'aria-pressed': String(on), title: on ? 'Tap to cancel the reminder' : 'Get a reminder on release day', on: { click: function () { toggleRemind(t.m.id); } } }, [icon('bell', 15), on ? 'Reminder set' : 'Remind me'])
            ])
          ]);
        }))
      ]);
    }
    function nowSec() {
      if (!nowList.length) return null;
      return h('section', { class: 'psec', 'aria-labelledby': 'pnow' }, [
        h('div', { class: 'psech' }, [h('h2', { id: 'pnow', text: 'Where to watch' }),
          svcNames.length && watchable.length > nowList.length ? h('a', { class: 'psecl', href: '#pfsvc', text: 'All ' + streams.length + ' by service ↓', on: { click: function (e) { e.preventDefault(); setView('film'); PF.svcOpen = true; drawBody(); var g = $('pfsvcsel'); if (g) { g.scrollIntoView({ behavior: 'smooth', block: 'center' }); g.focus(); } } } }) : null]),
        h('div', { class: 'pnow pnow2' }, nowList.map(function (t) {
          var d = t.m.data, pa = artLazy(t.m, 'poster'), sv = t.svc.join(' / ') || d.platform || 'streaming';
          var cta = t.w.th ? (t.w.book ? bookBtn(t.m, 'btn small cta book') : h('span', { class: 'btn small cta static', text: 'In theatres now' }))
            : t.w.url ? h('a', { class: 'btn small cta watch', href: t.w.url, target: '_blank', rel: 'noopener', 'aria-label': 'Watch ' + d.title + ' on ' + sv }, [platLogo(sv), h('span', { text: 'Watch on ' + t.svc[0] })])
            : h('span', { class: 'btn small cta static' }, [platLogo(sv), h('span', { text: 'On ' + t.svc.join(', ') })]);
          return h('article', { class: 'pnc' }, [
            h('a', { class: 'pnp art', href: movieUrl(t.m), style: pa.style, 'data-bg': pa.bg, 'aria-label': d.title }),
            h('div', { class: 'pnb' }, [
              h('span', { class: 'pntag' + (t.w.th ? ' th' : ''), text: (t === latest ? 'Latest · ' : '') + (t.w.th ? 'In theatres' : 'Streaming') }),
              h('a', { class: 'pnt', href: movieUrl(t.m), text: d.title }),
              h('span', { class: 'pnm', text: [t.lang, d.genre, t.tv ? 'TV' : d.runtime].filter(Boolean).join(' · ') }),
              cta
            ])
          ]);
        }))
      ]);
    }
    function knownSec() {
      if (!(titles.length > 6 && kfl.length >= 3)) return null;
      return h('section', { class: 'psec', 'aria-labelledby': 'pkf' }, [
        h('h2', { id: 'pkf', text: 'Known for' }),
        h('div', { class: 'pkf' }, kfl.map(function (t) {
          var pa = artLazy(t.m, 'poster'), d = t.m.data;
          return h('a', { class: 'pkc', href: movieUrl(t.m) }, [
            h('span', { class: 'pkp art', style: pa.style, 'data-bg': pa.bg }, [safeUrl(d.posterUrl) ? null : h('span', { class: 'ptitle', 'aria-hidden': 'true', text: d.title }), d.platform && !t.w.th ? platBadge(d.platform, false) : null]),
            h('span', { class: 'pkt', text: d.title }),
            h('span', { class: 'pkm', text: [t.key.slice(0, 4), t.lang].filter(Boolean).join(' · ') })
          ]);
        }))
      ]);
    }
    // ---- Filmography: a poster grid by default; Acting / Year / Language dropdowns; List view keeps the year headers ----
    var TABS = [['all', 'All credits', titles], ['act', 'Acting', titles.filter(function (t) { return t.acting && !t.tv; })], ['tv', 'TV shows', titles.filter(function (t) { return t.tv; })], ['crew', 'Behind the camera', titles.filter(function (t) { return t.crew && !t.tv; })]].filter(function (x) { return x[0] === 'all' || x[2].length; });
    if (PF.tab === '') PF.tab = TABS.some(function (x) { return x[0] === 'act' && x[2].length >= 1; }) && acting.length >= crew.length ? 'act' : 'all';
    if (!TABS.some(function (x) { return x[0] === PF.tab; })) PF.tab = 'all';
    if (PF.lang && !langCount[PF.lang]) PF.lang = '';
    if (PF.svc && !bySvc[PF.svc]) PF.svc = '';
    var yearOf = function (t) { return t.w.up && !t.m.data.releaseDate ? 'Upcoming' : t.key.slice(0, 4) || 'Year not listed'; };
    function pcard(t) {
      var d = t.m.data, pa = artLazy(t.m, 'poster');
      var ch = t.roles.filter(function (x) { return !CREW_RE.test(x) && !HOST_RE.test(x); }), cr = t.roles.filter(function (x) { return CREW_RE.test(x) || HOST_RE.test(x); });
      var line = [yearOf(t), ch.length ? 'as ' + ch.join(' · ') : cr.join(' · '), t.tv && t.eps ? epText(t.eps) : ''].filter(Boolean).join(' · ');
      return h('div', { class: 'pc', 'data-id': t.m.id }, [
        h('div', { class: 'pw' }, [h('a', { class: 'pa art', href: movieUrl(t.m), style: pa.style, 'data-bg': pa.bg, 'aria-label': d.title }, [
          safeUrl(d.posterUrl) ? null : h('span', { class: 'pfade' }), safeUrl(d.posterUrl) ? null : h('span', { class: 'ptitle', 'aria-hidden': 'true', text: d.title }),
          d.platform && !t.w.up && !t.w.th ? platBadge(d.platform, isTv(t.m)) : null,
          t.w.th ? h('span', { class: 'nppill', text: 'In theatres' }) : null
        ])]),
        h('a', { class: 'nm', href: movieUrl(t.m), text: d.title, tabindex: '-1' }),
        h('span', { class: 'mt', text: line, title: line }),
        t.w.text && !t.w.th ? h('span', { class: 'pst' + (t.w.up ? ' up' : ''), text: t.w.text }) : null
      ]);
    }
    function prow(t) {
      var d = t.m.data, pa = artLazy(t.m, 'poster');
      var ch = t.roles.filter(function (x) { return !CREW_RE.test(x) && !HOST_RE.test(x); }), cr = t.roles.filter(function (x) { return CREW_RE.test(x) || HOST_RE.test(x); });
      var role = [ch.length ? 'as ' + ch.join(' · ') : '', cr.join(' · '), t.tv && t.eps ? epText(t.eps) : ''].filter(Boolean).join(' · ');
      return h('a', { class: 'prow', href: movieUrl(t.m) }, [
        h('span', { class: 'prt art', style: pa.style, 'data-bg': pa.bg, 'aria-hidden': 'true' }),
        h('span', { class: 'prb' }, [h('span', { class: 'prn', text: d.title }), h('span', { class: 'prm', text: [t.lang, d.genre, t.tv ? 'TV' : d.runtime, d.certificate].filter(Boolean).join(' · ') }), role ? h('span', { class: 'prr', text: role }) : null]),
        t.w.text ? h('span', { class: 'prw' + (t.w.up ? ' up' : '') }, [t.svc.length ? platLogo(t.svc.join(' / ')) : null, h('span', { text: t.w.text })]) : null
      ]);
    }
    function filmSec(full) {
      var sec = h('section', { class: 'pfilm', 'aria-labelledby': 'pfh' });
      var base = TABS.filter(function (x) { return x[0] === PF.tab; })[0][2];
      function pass(skip) { return base.filter(function (t) { return (skip === 'lang' || !PF.lang || t.lang === PF.lang) && (skip === 'year' || !PF.year || yearOf(t) === PF.year) && (skip === 'svc' || !PF.svc || t.svc.indexOf(PF.svc) !== -1); }); }
      var list = pass().slice().sort(function (a, b) { return PF.asc ? a.key.localeCompare(b.key) : b.key.localeCompare(a.key); });
      var yc = {}; pass('year').forEach(function (t) { var y = yearOf(t); yc[y] = (yc[y] || 0) + 1; });
      if (PF.year && !yc[PF.year]) PF.year = '';
      var ylist = Object.keys(yc).sort(function (a, b) { return b.localeCompare(a); });
      var lc = {}; pass('lang').forEach(function (t) { if (t.lang) lc[t.lang] = (lc[t.lang] || 0) + 1; });
      var sc = {}; pass('svc').forEach(function (t) { t.svc.forEach(function (x) { sc[x] = (sc[x] || 0) + 1; }); });
      var scl = svcNames.filter(function (x) { return sc[x] || x === PF.svc; });
      function upd(ch, sel) { return function () { Object.keys(ch).forEach(function (k) { PF[k] = ch[k]; }); redraw(sel); }; }
      function redraw(sel) { var n = filmSec(full); sec.replaceWith(n); sec = n; if (sel) { var f = n.querySelector(sel); if (f) f.focus(); } }
      function dd(id, label, val, opts, key) {
        var sel = h('select', { class: 'pp-sel' + (val ? ' on' : ''), id: id, 'aria-label': label, on: { change: function () { var c = {}; c[key] = sel.value; c.all = false; Object.keys(c).forEach(function (k) { PF[k] = c[k]; }); redraw('#' + id); } } },
          opts.map(function (o) { var op = h('option', { value: o[0], text: o[1] }); if (o[0] === val) op.selected = true; return op; }));
        return sel;
      }
      var tools = [];
      if (TABS.length > 1) tools.push(dd('pfcr', 'Credit type', PF.tab, TABS.map(function (x) { return [x[0], x[1] + ' · ' + x[2].length]; }), 'tab'));
      if (ylist.length > 1 || PF.year) tools.push(dd('pfyr', 'Year', PF.year, [['', 'All years']].concat(ylist.map(function (y) { return [y, y + ' (' + yc[y] + ')']; })), 'year'));
      if (Object.keys(lc).length > 1 || PF.lang) tools.push(dd('pflg', 'Language', PF.lang, [['', 'All languages']].concat(Object.keys(lc).sort(function (a, b) { return lc[b] - lc[a] || a.localeCompare(b); }).map(function (l) { return [l, l + ' (' + lc[l] + ')']; })), 'lang'));
      if (svcNames.length > 1 || PF.svc) tools.push(dd('pfsvcsel', 'Streaming on', PF.svc, [['', 'Any service']].concat(scl.map(function (x) { return [x, x + ' (' + (sc[x] || 0) + ')']; })), 'svc'));
      if (list.length > 1) tools.push(h('button', { type: 'button', class: 'chip', id: 'pfsort', text: PF.asc ? 'Oldest first' : 'Newest first', 'aria-label': 'Sort: ' + (PF.asc ? 'oldest first' : 'newest first') + '. Tap to change', on: { click: upd({ asc: !PF.asc }, '#pfsort') } }));
      tools.push(h('div', { class: 'pp-vt', role: 'group', 'aria-label': 'Layout' }, [['grid', 'Grid'], ['list', 'List']].map(function (x) {
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(PF.layout === x[0]), text: x[1], on: { click: upd({ layout: x[0] }, '[aria-pressed="true"][class~="chip"]') } });
      })));
      var heading = PF.year ? [PF.year, h('span', { class: 'note', text: ' · ' + list.length + (list.length === 1 ? ' title' : ' titles') })] : ['Filmography ', seeN() ? h('span', { class: 'note', text: '· ' + list.length + (list.length === 1 ? ' title' : ' titles') }) : null];
      sec.appendChild(h('div', { class: 'pfhd' }, [h('h2', { id: 'pfh' }, heading)]));
      sec.appendChild(h('div', { class: 'pp-tools' }, tools));
      if (!list.length) sec.appendChild(h('div', { class: 'empty', text: 'Nothing matches. Try another year or language.' }));
      var LIM = full ? 60 : 8, shown = PF.all || (full && PF.fAll) ? list : list.slice(0, LIM);
      if (PF.layout === 'list') {
        var box = h('div', { class: 'pyl' }), cur = null;
        shown.forEach(function (t) { var y = yearOf(t); if (y !== cur && !PF.year) { cur = y; box.appendChild(h('div', { class: 'pyr', text: y })); } box.appendChild(prow(t)); });
        if (shown.length) sec.appendChild(box);
      } else if (shown.length) sec.appendChild(h('div', { class: 'pgrid' }, shown.map(pcard)));
      if (list.length > LIM && shown.length < list.length) sec.appendChild(h('button', { type: 'button', class: 'btn more', id: 'pfmore', text: 'Show all ' + list.length, on: { click: function () { if (full) { PF.fAll = true; redraw(); } else setView('film'); } } }));
      return sec;
    }
    function photosSec(teaser) {
      var list = teaser ? photos.slice(0, 30) : photos, more = null, grid = null, tiles = [], ars = list.map(function (q) { return q.w > 0 && q.h > 0 ? Math.max(.4, Math.min(2.6, q.w / q.h)) : .75; });
      // Justified rows (like Google Photos): photos are added to a row until it is full, then the row's height is adjusted so the photos fill the
      // width exactly, each keeping its own shape. Only the last row keeps the normal height. The Overview preview shows the first three rows,
      // so the count depends on the screen width; "See all" shows only when some photos are left out.
      function layout() {
        if (!grid || !grid.isConnected) return;
        var W = grid.clientWidth; if (W < 50) return;
        var G = 8, T = window.matchMedia('(max-width:760px)').matches ? 120 : 170, rows = [], row = [], sum = 0, i;
        var hOf = function (s, n) { return (W - G * (n - 1)) / s; };
        for (i = 0; i < ars.length; i++) {
          var s2 = sum + ars[i], n2 = row.length + 1;
          if (row.length && hOf(s2, n2) < T) {
            // adding this photo would shrink the row below the normal height: keep it in this row only if that is closer to normal than leaving it out
            if (Math.abs(Math.log(hOf(s2, n2) / T)) < Math.abs(Math.log(hOf(sum, row.length) / T))) { row.push(i); rows.push({ idx: row, s: s2 }); row = []; sum = 0; }
            else { rows.push({ idx: row, s: sum }); row = [i]; sum = ars[i]; }
          } else { row.push(i); sum = s2; }
        }
        if (row.length) rows.push({ idx: row, s: sum, last: true });
        var shown = teaser ? 3 : rows.length, hid = 0;
        rows.forEach(function (r, ri) {
          var full = !r.last || hOf(r.s, r.idx.length) <= T * 1.25, hh = full ? hOf(r.s, r.idx.length) : T;
          var ws = r.idx.map(function (k2) { return Math.floor(ars[k2] * hh); });
          // a full row ends exactly at the right edge: the few pixels lost to rounding go to its last photo
          if (full) ws[ws.length - 1] += Math.max(0, Math.floor(W - G * (r.idx.length - 1) - ws.reduce(function (a, b) { return a + b; }, 0)));
          r.idx.forEach(function (k2, j) {
            var t = tiles[k2];
            if (ri >= shown) { t.style.display = 'none'; hid++; return; }
            t.style.display = ''; t.style.height = Math.round(hh) + 'px'; t.style.width = ws[j] + 'px';
          });
        });
        if (more) more.style.display = hid > 0 || photos.length > list.length ? '' : 'none';
      }
      var sec = h('section', { class: 'psec', 'aria-labelledby': 'pph' }, [
        h('div', { class: 'psech' }, [h('h2', { id: 'pph', text: 'Photos' }), teaser ? (more = h('a', { class: 'psecl', href: '#', text: 'See all ' + photos.length + ' →', on: { click: function (e) { e.preventDefault(); setView('photo'); } } })) : null]),
        (grid = h('div', { class: 'phg' }, list.map(function (q, i) {
          var im = h('img', { src: cld(q.url, 480), alt: name + ' photo ' + (i + 1), loading: 'lazy', decoding: 'async' });
          // a photo saved without its size: take the shape from the picture once it loads, then lay the rows out again
          if (!(q.w > 0 && q.h > 0)) im.addEventListener('load', function () { if (im.naturalWidth && im.naturalHeight) { ars[i] = Math.max(.4, Math.min(2.6, im.naturalWidth / im.naturalHeight)); layout(); } });
          var t = h('button', { type: 'button', class: 'phi', 'aria-label': 'Open photo ' + (i + 1) + ' of ' + photos.length, on: { click: function () { openPhotoViewer(photos, i, name, slug); } } }, [im]);
          tiles.push(t); return t;
        })))
      ]);
      // lay the rows out once the grid has a width, and again whenever its width changes (rotation, window resize)
      if (window.ResizeObserver) {
        var lw = 0, ro = new ResizeObserver(function () { if (!grid.isConnected) { ro.disconnect(); return; } if (grid.clientWidth !== lw) { lw = grid.clientWidth; layout(); } });
        ro.observe(grid);
      } else { window.addEventListener('resize', layout); setTimeout(layout, 0); setTimeout(layout, 400); }
      return sec;
    }
    function drawBody() {
      body.innerHTML = '';
      cols.setAttribute('data-view', PF.view);
      if (PF.view === 'over') {
        [comingSec(), nowSec(), knownSec(), photos.length >= 3 ? photosSec(true) : null, filmSec(false)].forEach(function (x) { if (x) body.appendChild(x); });
        if (vids.length >= 3) body.appendChild(vsection('pvh', 'Videos', vids, false, 3, 'vid'));
        if (songs.length >= 3) body.appendChild(vsection('psh', 'Songs', songs, true, 3, 'song'));
        if (news.length) body.appendChild(newsBox('pp-newsm'));
      } else if (PF.view === 'film') body.appendChild(filmSec(true));
      else if (PF.view === 'photo') body.appendChild(photosSec(false));
      else if (PF.view === 'vid') body.appendChild(vsection('pvh', 'Videos', vids, false, 0));
      else if (PF.view === 'song') body.appendChild(vsection('psh', 'Songs', songs, true, 0));
      else if (PF.view === 'news') body.appendChild(h('section', { class: 'psec' }, [h('h2', { text: 'News about ' + name }), h('div', { class: 'pnl' }, news.map(newsRow))]));
    }
    // ---- Side column: About + Quick facts, Works most with, News, Languages ----
    function drawSide() {
      side.innerHTML = '';
      if (window.RS_ABOUT) {
        var facts = titles.map(function (t) { return { m: t.m, title: t.m.data.title, year: when(t).slice(0, 4), date: t.m.data.releaseDate || '', languages: t.m.data.languages, genre: t.m.data.genre,
          tv: t.tv, acting: t.acting, crew: t.crew, roles: t.roles, synopsis: t.m.data.synopsis || '', upcoming: !t.tv && isUpcoming(t.m) }; });
        var collab = RS_ABOUT.collaborators(slug, titles.map(function (t) { return t.m.data; }), personSlug);
        var ap = h('p', { class: 'about' + (PF.about ? '' : ' clamp'), id: 'pabout', text: RS_ABOUT.person({ name: name, titles: facts, collab: collab }) });
        var more = h('button', { type: 'button', class: 'linkbtn', 'aria-expanded': String(!!PF.about), 'aria-controls': 'pabout', text: PF.about ? 'Show less' : 'Read more', on: { click: function () { PF.about = !PF.about; ap.classList.toggle('clamp', !PF.about); more.textContent = PF.about ? 'Show less' : 'Read more'; more.setAttribute('aria-expanded', String(PF.about)); } } });
        side.appendChild(h('section', { class: 'pbox pabout', 'aria-labelledby': 'pab' }, [h('h2', { id: 'pab', text: 'About ' + name }), ap, more, quickFacts()]));
        var cw = collab.directors.filter(function (x) { return x.n >= 2; }).map(function (x) { return [x, 'Director']; }).concat(collab.costars.filter(function (x) { return x.n >= 2; }).slice(0, 6).map(function (x) { return [x, 'Co-star']; }));
        if (cw.length) side.appendChild(h('section', { class: 'pbox', 'aria-labelledby': 'pcw' }, [h('h2', { id: 'pcw', text: 'Works most with' }),
          h('div', { class: 'pcw' }, cw.map(function (p) {
            var ph = personPhotoUrl(p[0].name, 96);
            return h('a', { class: 'pcwr', href: personUrl(p[0].name) }, [
              ph ? h('img', { class: 'pcwi', src: ph, alt: '', loading: 'lazy', width: 40, height: 40 }) : h('span', { class: 'pcwi', 'aria-hidden': 'true', style: 'background:' + PAL[hash(p[0].slug) % PAL.length][1], text: initials(p[0].name) }),
              h('span', { class: 'pcwn' }, [h('b', { text: p[0].name }), h('span', { text: p[1] })]),
              seeN() ? h('span', { class: 'pcwk', text: p[0].n + ' titles' }) : null
            ]);
          }))]));
      }
      if (news.length) side.appendChild(newsBox('pp-newss'));
      side.appendChild(fixRow({ person: name, path: '/person/' + slug }));
      if (langList.length > 1) side.appendChild(h('section', { class: 'pbox', 'aria-labelledby': 'plg' }, [h('h2', { id: 'plg', text: 'By language' })].concat(langList.slice(0, 6).map(function (l) {
        return h('div', { class: 'plb' }, [h('div', { class: 'plbt' }, [h('span', { text: l }), h('span', { class: 'note', text: String(langCount[l]) })]),
          h('div', { class: 'plbb', 'aria-hidden': 'true' }, [h('i', { style: 'width:' + Math.max(2, Math.round(langCount[l] / langCount[langList[0]] * 100)) + '%' })])]);
      }))));
    }
    drawTabs(); drawBody(); drawSide();
    // A shared link (…/person/name/photo/<id or number>, or the older …/person/name?photo=…) opens the Photos tab with the
    // viewer on that photo, once per visit.
    var dpar = S.photoKey || new URLSearchParams(location.search).get('photo');
    if (dpar && photos.length && !PF.deep) {
      PF.deep = true; var di = -1; photos.forEach(function (q, k) { if (di < 0 && q.id && q.id === dpar) di = k; });
      if (di < 0 && /^\d+$/.test(dpar) && +dpar >= 1 && +dpar <= photos.length) di = +dpar - 1;
      if (di >= 0) { setView('photo', true); setTimeout(function () { openPhotoViewer(photos, di, name, slug); }, 60); }
    }
  }

  // ---------- people directory (/people) ----------
  // One entry per person across all titles: title count, acting vs crew, languages, latest year.
  // A person's main languages: the languages of most of their titles, with at least 2 titles in each (or just their top one when none reach 2).
  function mainLangs(p) {
    var ks = Object.keys(p.lc).sort(function (a, b) { return p.lc[b] - p.lc[a] || a.localeCompare(b); });
    if (!ks.length) return [];
    var m = ks.filter(function (l) { return p.lc[l] >= 2; });
    return (m.length ? m : [ks[0]]).slice(0, 3);
  }
  var PLT = { Tamil: '#3d1517', Telugu: '#14233d', Hindi: '#33200f', Kannada: '#1c2a1f', Malayalam: '#251f3d', Bengali: '#2b1a33' };
  function peopleDirectory() {
    var idx = {};
    function add(name, m, crew) {
      var k = personSlug(name); if (!k) return;
      var p = idx[k] || (idx[k] = { slug: k, name: name, ids: {}, n: 0, acting: 0, crew: 0, langs: {}, lc: {}, last: '', titles: [], pop: 0 });
      var first = !p.ids[m.id];
      if (first) { p.ids[m.id] = 1; p.n++; p.titles.push(m); var l = langOf(m.data); if (l) { p.lc[l] = (p.lc[l] || 0) + 1; p.langs[l] = 1; } var y = (m.data.releaseDate || '').slice(0, 4); if (y > p.last) p.last = y; }
      if (crew) p.crew++; else p.acting++;
      if (first) p.pop += weight;
    }
    // Popularity: top billing counts most, recent and upcoming work counts extra, and audience verdicts add a little.
    var weight = 0, cutoff = String(new Date().getFullYear() - 2);
    S.movies.forEach(function (m) {
      var cast = m.data.cast || [], fresh = (m.data.releaseDate || '') >= cutoff || isUpcoming(m) ? 1.5 : 1, buzz = 1 + Math.min(score(m.id).tot, 50) / 25;
      var ai = 0;
      cast.forEach(function (c) {
        if (!(c.name || '').trim()) return;
        var crew = CREW_RE.test(c.role || '');
        var bill = crew ? (/direct|music|composer/i.test(c.role) ? 2 : 1) : (ai < 3 ? 4 : ai < 6 ? 2 : 1);
        if (!crew) ai++;
        weight = bill * fresh * buzz; add(c.name.trim(), m, crew);
      });
      weight = 2 * fresh * buzz;
      String(m.data.director || '').split(/,| and /).forEach(function (d) { d = d.trim(); if (d && !cast.some(function (c) { return personSlug(c.name) === personSlug(d); })) add(d, m, true); });
    });
    Object.keys(idx).forEach(function (k) { var st = S.people[k], p = idx[k]; if (st && st.name) p.name = st.name; p.main = mainLangs(p); p.aka = (st && st.aka) || []; p.gender = (st && st.gender) || ''; var hid = st && st.popular === 'hide', oi = S.popOrder.indexOf(k); p.pin = hid ? 'hide' : (oi !== -1 || (st && st.popular === 'pin')) ? 'pin' : ''; p.pinAt = oi !== -1 ? oi : 9999; if (personPhotoUrl(p.name)) p.pop *= 1.2; });
    return Object.keys(idx).map(function (k) { return idx[k]; });
  }
  function drawPeople() {
    var v = $('view-people');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    var P = S.ppl, w = h('div', { class: 'wrapx' }); v.appendChild(w);
    document.title = PEOPLE_TITLE;
    w.appendChild(h('h1', { class: 'display', style: 'font-size:44px;margin-bottom:6px', text: 'People' }));
    w.appendChild(h('div', { class: 'sub', style: 'margin-bottom:18px', text: 'Actors, directors and crew across every title on MoodnFlix.' }));
    if (!S.loaded) { w.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    var cin = P.now ? castInCinemas() : null;
    var all = peopleDirectory().filter(function (p) { return p.titles.length; });
    // Popular = people pinned in admin, then the top automatic picks up to 120; people hidden in admin never show.
    var pinned = all.filter(function (p) { return p.pin === 'pin'; });
    var auto = all.filter(function (p) { return !p.pin; }).sort(function (a, b) { return b.pop - a.pop; }).slice(0, Math.max(0, 120 - pinned.length));
    var popSet = {}; pinned.concat(auto).forEach(function (p) { popSet[p.slug] = 1; });
    // "All Cast & Crew" and "Behind the camera" are hidden (owner's call); a saved choice of either falls back to Popular.
    if (P.role === 'All' || P.role === 'Behind the camera' || (P.role === 'Popular' && !seeN())) P.role = 'Female actors';
    function inRole(p) {
      if (P.now) { if (!p.acting) return false; } else {
        if (P.role === 'Popular' && !popSet[p.slug]) return false;
        if (P.role === 'Male actors' && !(p.acting && p.gender === 'Male')) return false;
        if (P.role === 'Female actors' && !(p.acting && p.gender === 'Female')) return false;
        if (P.role === 'Acting' && !p.acting) return false;
        if (P.role === 'Behind the camera' && !p.crew) return false;
      }
      return !(P.now && !cin[p.slug]);
    }
    // Language chips: only languages that have people under the current tab, most people first. Several can be picked at once.
    var langs = {}; all.forEach(function (p) { if (inRole(p)) p.main.forEach(function (l) { langs[l] = (langs[l] || 0) + 1; }); });
    P.langs = (P.langs || []).filter(function (l) { return langs[l]; });
    var ptabs = (h('div', { class: 'ptabs', role: 'group', 'aria-label': 'Show' }, (seeN() ? ['Female actors', 'Male actors', 'Acting', 'Cinemas', 'Popular'] : ['Female actors', 'Male actors', 'Acting', 'Cinemas']).map(function (r) {
      return h('button', { type: 'button', class: 'ptab', 'aria-pressed': String(r === 'Cinemas' ? !!P.now : (!P.now && P.role === r)), text: { All: 'All Cast & Crew', Acting: 'All Actors', Cinemas: 'In cinemas now' }[r] || r, on: { click: function () { if (r === 'Cinemas') P.now = true; else { P.now = false; P.role = r; } P.page = 1; render(true); } } });
    })));
    var q = h('input', { id: 'pplQ', class: 'in', type: 'search', placeholder: 'Search by name', autocomplete: 'off' }); q.value = P.q;
    var srt = h('select', { class: 'in', id: 'pplSort', 'aria-label': 'Sort by' }, [['popular', 'Most popular'], ['titles', 'Most titles'], ['recent', 'Most recent work'], ['az', 'A–Z']].map(function (o) { return h('option', { value: o[0], text: 'Sort: ' + o[1], selected: o[0] === P.sort }); }));
    srt.addEventListener('change', function () { P.sort = srt.value; P.page = 1; srt.blur(); render(true); });
    q.setAttribute('aria-label', 'Search by name');
    w.appendChild(h('div', { class: 'prow1' }, [ptabs, h('div', { class: 'pbar' }, [q, srt])]));
    var lkeys = Object.keys(langs).sort(function (a, b) { return langs[b] - langs[a] || a.localeCompare(b); });
    var LANG_SHOW = 8, shown = lkeys.slice(0, LANG_SHOW), hiddenL = lkeys.slice(LANG_SHOW);
    if (P.langs.some(function (l) { return hiddenL.indexOf(l) > -1; })) P.moreLangs = true;
    var chipL = P.moreLangs ? lkeys : shown;
    var lchips = [h('button', { type: 'button', class: 'chip', 'aria-pressed': String(!P.langs.length), text: 'All', on: { click: function () { P.langs = []; P.page = 1; render(true); } } })].concat(chipL.map(function (l) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(P.langs.indexOf(l) > -1), text: l, on: { click: function () { var i = P.langs.indexOf(l); if (i > -1) P.langs.splice(i, 1); else P.langs.push(l); P.page = 1; render(true); } } });
    }));
    if (hiddenL.length) lchips.push(h('button', { type: 'button', class: 'chip chip-more', 'aria-expanded': String(!!P.moreLangs), text: P.moreLangs ? 'Fewer' : '+ ' + hiddenL.length + ' more', on: { click: function () { P.moreLangs = !P.moreLangs; render(true); } } }));
    w.appendChild(h('div', { class: 'plangs', role: 'group', 'aria-label': 'Language' }, lchips));
    var count = h('span', { class: 'sub' }), top = h('div', { style: 'margin-bottom:16px' }, [count]), grid = h('div', { class: 'pgrid' }), more = h('div', { style: 'margin-top:26px' });
    w.appendChild(top); w.appendChild(grid); w.appendChild(more);
    // Redraw just the results, so typing in the search box keeps focus.
    function fill() {
      var needle = P.q.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      var list = all.filter(function (p) {
        if (!inRole(p)) return false;
        if (P.langs.length && !P.langs.some(function (l) { return p.main.indexOf(l) > -1; })) return false;
        if (needle && [p.name].concat(p.aka).join(' | ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').indexOf(needle) === -1) return false;
        return true;
      });
      list.sort(function (a, b) {
        if (P.sort === 'az') return a.name.localeCompare(b.name);
        if (P.now && P.sort === 'popular') return cin[a.slug].rank - cin[b.slug].rank || b.pop - a.pop || a.name.localeCompare(b.name);
        if (P.sort === 'popular') return ((b.pin === 'pin') - (a.pin === 'pin')) || (a.pin === 'pin' ? a.pinAt - b.pinAt : 0) || ((a.pin === 'hide') - (b.pin === 'hide')) || b.pop - a.pop || a.name.localeCompare(b.name);
        if (P.sort === 'recent') return b.last.localeCompare(a.last) || b.n - a.n || a.name.localeCompare(b.name);
        return b.n - a.n || a.name.localeCompare(b.name);
      });
      var PER = gridPer(w, 'pgrid'), pages = Math.max(1, Math.ceil(list.length / PER));
      if (P.page > pages) P.page = pages; if (P.page < 1) P.page = 1;
      var from = (P.page - 1) * PER;
      var qs = function (n) { var a = []; if (P.now) a.push('now=cinemas'); if (n > 1) a.push('page=' + n); return a.length ? '?' + a.join('&') : ''; };
      if (S.route === 'people') syncListUrl('/people' + qs(P.page));
      count.textContent = P.now ? 'In cinemas now · actors in films playing in theatres this week' + (seeN() ? ' · ' + list.length : '') : !seeN() ? '' : list.length > PER ? 'Showing ' + (from + 1) + '–' + Math.min(from + PER, list.length) + ' of ' + list.length.toLocaleString('en-IN') + ' people' : list.length + (list.length === 1 ? ' person' : ' people');
      grid.innerHTML = ''; more.innerHTML = '';
      if (!list.length) { grid.appendChild(h('div', { class: 'empty', style: 'grid-column:1/-1', text: 'No one matches. Try another name or clear the filters.' })); return; }
      list.slice(from, from + PER).forEach(function (p) { grid.appendChild(personCard(p, P.now && cin[p.slug] ? cin[p.slug].film : '', 'ppc')); });
      // The page scrollbar can appear once the cards are in, narrowing the grid by a column; if so, redo with the real count so the last row isn't left part-empty.
      if (!P.redo) { var rc = 0; try { rc = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(function (x) { return x && x !== 'none'; }).length; } catch (e) {} if (rc && rc !== S.gridCols) { P.redo = true; try { fill(); } finally { P.redo = false; } return; } }
      if (pages > 1) {
        var pager = pagerNav(P.page, pages, function (n) { return '/people' + qs(n); }, function (n) {
          P.page = n; history.pushState(null, '', '/people' + qs(n)); fill(); top.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90);
        });
        pager.setAttribute('aria-label', 'People pages'); pager.style.marginTop = '';
        more.appendChild(pager);
      }
    }
    q.addEventListener('input', function () { P.q = q.value; P.page = 1; fill(); });
    fill();
  }

  // Card actions by status: Book tickets for theatre titles, Watch now for released titles with a streaming link, reminders for upcoming ones.
  function actOpts(m) {
    var sec = m.data.section, inTh = (S.route === 'browse' && S.browse && S.browse.status === 'In theatres') || (S.route === 'movies' && S.cat.movies.status === 'In theatres');
    // One rule for every card (design board "Card icons · home and other pages vs Browse"), from what the title is:
    // not out yet (films and series): Trailer · Remind me · Not for me, Tickets first while bookings are open;
    // in theatres: Seen · Trailer · Not for me, Tickets first while bookings are open;
    // streaming, older films and series: Watch on … (when we have the link), then Seen · Trailer · Not for me.
    if (!released(m)) return { dateBadge: true, upIcons: true, upRowOnly: true }; // upRowOnly: series get the same icons
    return sec === 'In theatres' ? { book: true, inTheatresList: inTh, seenIcons: true } : { stream: true, seen3: true };
  }
  // ---------- Browse: status tabs with counts, a filter column (a sheet on phones), active filters as chips ----------
  // Language, Streaming on and Genre take several values (comma-separated in the URL; any of them matches); Released takes one.
  // Each group's counts apply every other filter, so a count is what ticking it would add.
  function bVals(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function bToggle(s, v) { var a = bVals(s), i = a.indexOf(v); if (i === -1) a.push(v); else a.splice(i, 1); return a.join(','); }
  function ottsOf(d) { var p = String(d.platform || ''); if (!p) return []; return OTTS.filter(function (o) { return o[2].test(p); }).map(function (o) { return o[0]; }); }
  function bYears() {
    var y = new Date().getFullYear(), d0 = Math.floor((y - 2) / 10) * 10;
    var out = [[String(y), String(y)], [String(y - 1), String(y - 1)]];
    if (y - 2 >= d0) out.push([d0 + '-' + (y - 2), d0 + '–' + String(y - 2).slice(2)]);
    for (var d = d0 - 10; d >= 2000; d -= 10) out.push([d + '-' + (d + 9), d + 's']);
    out.push(['1900-1999', 'Before 2000']);
    return out;
  }
  function bYearOk(d, v) {
    if (!v) return true;
    var y = +(d.releaseDate || '').slice(0, 4); if (!y) return false;
    var m = String(v).match(/^(\d{4})(?:-(\d{4}))?$/); if (!m) return true;
    return y >= +m[1] && y <= +(m[2] || m[1]);
  }
  function bYearLabel(v) { var hit = bYears().filter(function (o) { return o[0] === v; })[0]; return hit ? hit[1] : String(v).replace('-', '–'); }
  var B_SORTS = [['new', 'Newest first'], ['score', 'Highest score'], ['votes', 'Most verdicts'], ['old', 'Oldest first'], ['az', 'A–Z']];
  function drawBrowse() {
    var v = $('view-browse');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    var sheetScroll = v.querySelector('.bsheet-body') ? v.querySelector('.bsheet-body').scrollTop : 0;
    v.innerHTML = '';
    var w = h('div', { class: 'wrapx bpage' }); v.appendChild(w);
    var B = S.browse, LP = B.landing;
    B.q = B.q || '';
    var fold = function (t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); };
    var langs = bVals(B.lang), otts = bVals(B.ott), gens = bVals(B.genre), words = fold(B.q).split(/\s+/).filter(Boolean);
    // A genre phrase in the search ("courtroom drama", "rom-com in tamil") also brings in that genre's titles, in the
    // language and on the service it names. If that leaves none, the genre alone.
    var qg = words.length && S.loaded ? parseGenreQuery(B.q) : null;
    var qgOk = function (d, lo) { return qgMatch(qg, d, lo); };
    if (qg && (qg.lang || qg.ott) && !S.movies.some(function (m) { return qgOk(m.data); })) { qg.lang = ''; qg.ott = ''; qg.dub = false; }
    // One test per filter; `skip` leaves one out, for that group's counts.
    function pass(m, skip) {
      var d = m.data;
      if (LP && LP.kind === 'movies' && isTv(m)) return false;
      if (LP && LP.dub && dubLangs(d).indexOf(LP.lang) === -1) return false; // /<language>-dubbed-movies: dubbed into it, not made in it
      if (skip !== 'status' && B.status !== 'All' && (B.status === 'All movies' ? isTv(m) : d.section !== B.status)) return false;
      if (skip !== 'status' && B.status === 'Coming soon' && soonTba(m)) return false; // TBA titles stay off Browse > Coming soon
      if (skip !== 'lang' && langs.length && !langsOf(d).some(function (x) { return langs.indexOf(x) !== -1; })) return false;
      if (skip !== 'ott' && otts.length && !ottsOf(d).some(function (o) { return otts.indexOf(o) !== -1; })) return false;
      if (skip !== 'genre' && gens.length && !gens.some(function (g) { return genreHas(d, g); })) return false;
      if (skip !== 'year' && !bYearOk(d, B.year)) return false;
      if (words.length) {
        var hay = m._bhay || (m._bhay = fold([d.title, d.director, (d.cast || []).slice(0, 10).map(function (c) { return c.name; }).join(' ')].join(' ')));
        if (!words.every(function (wd) { return hay.indexOf(wd) !== -1; }) && !(qg && qgOk(d))) return false;
      }
      return true;
    }
    function counts(skip, keyOf) {
      var c = {}; if (!S.loaded) return c;
      S.movies.forEach(function (m) { if (!pass(m, skip)) return; [].concat(keyOf(m.data)).forEach(function (k) { if (k) c[k] = (c[k] || 0) + 1; }); });
      return c;
    }
    var go = function (patch, focusKey) {
      Object.keys(patch).forEach(function (k) { B[k] = patch[k]; });
      B.page = 1; B.landing = null; S.bFocus = focusKey || null; render(true);
    };
    var nf = function (n) { return Number(n || 0).toLocaleString('en-IN'); };

    // Title, count line and search
    var all = S.loaded ? S.movies.filter(function (m) { return pass(m); }) : [];
    var head = h('div', { class: 'bhead' }, [
      h('div', {}, [h('h1', { class: 'display', style: 'font-size:44px;margin:0', text: LP ? LP.h1 : 'Browse' }),
        h('p', { class: 'sub', style: 'margin:8px 0 0', text: LP ? 'Newest first, with where to watch and whether each is worth it. Change the filters to see more.' : 'Every film and series on MoodnFlix, from classics to what’s coming next.' })])
    ]);
    var qIn = h('input', { class: 'in', id: 'bQ', type: 'search', placeholder: 'Titles, cast, directors or genres', autocomplete: 'off' }); qIn.value = B.q;
    var qt = null;
    // Search once typing has paused (phones type slower than a desktop, so 250ms fired between letters).
    var qComp = false, qRun = function () { clearTimeout(qt); if (qIn.value !== B.q) { if (qIn.value.trim()) trk('search', { search_term: qIn.value.trim().slice(0, 60), where: 'browse' }); go({ q: qIn.value }, 'q'); } };
    qIn.addEventListener('compositionstart', function () { qComp = true; });
    qIn.addEventListener('compositionend', function () { qComp = false; clearTimeout(qt); if (!qMobile()) qt = setTimeout(qRun, 700); });
    // On phones the box searches only on Enter / the keyboard's Search key (or when cleared); on desktop it still waits for a pause.
    var qMobile = function () { return window.matchMedia && window.matchMedia('(max-width: 760px)').matches; };
    qIn.setAttribute('enterkeyhint', 'search');
    qIn.addEventListener('input', function () { clearTimeout(qt); if (qComp) return; if (qMobile() && qIn.value) return; qt = setTimeout(qRun, qIn.value ? 700 : 0); });
    qIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') qRun(); });
    qIn.addEventListener('search', qRun);
    head.appendChild(h('div', { class: 'field bq' }, [h('label', { class: 'l', for: 'bQ', text: 'Search in Browse' }), qIn]));
    w.appendChild(head);

    // Status tabs, with counts under the other filters
    var sc = counts('status', function (d) { return d.section; }), tot = 0; Object.keys(sc).forEach(function (k) { tot += sc[k]; });
    sc['All movies'] = tot - (sc['TV shows'] || 0);
    if (sc['Coming soon'] && S.loaded) sc['Coming soon'] -= S.movies.filter(function (m) { return soonTba(m) && pass(m, 'status'); }).length; // the tab counts what it shows
    var statuses = ['All', 'All movies', 'In theatres', 'Coming soon', 'On OTT', 'TV shows'];
    w.appendChild(h('nav', { class: 'btabs', 'aria-label': 'What to show' }, statuses.map(function (st) {
      var n = st === 'All' ? tot : sc[st] || 0, on = B.status === st;
      return h('a', { class: 'btab' + (on ? ' on' : '') + (S.loaded && !n ? ' zero' : ''), href: browseHref({ status: st, lang: B.lang, genre: B.genre, year: B.year, ott: B.ott }, 1), 'aria-current': on ? 'page' : null,
        on: { click: function (e) { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); go({ status: st }); } } },
        [h('span', { text: BROWSE_TAB[st] || st }), S.loaded ? h('span', { class: 'bn', text: nf(n) }) : null]);
    })));

    // Filter groups (the same for the column and the phone sheet)
    S.bMore = S.bMore || {};
    function groups(where) {
      var box = h('div', { class: 'bgroups' });
      var row = function (grp, key, label, n, on, icon) {
        var id = 'bf-' + where + '-' + grp + '-' + String(key).replace(/[^a-z0-9]+/gi, '-');
        var cb = h('input', { type: 'checkbox', id: id, 'data-fk': where + ':' + grp + ':' + key }); cb.checked = on;
        cb.addEventListener('change', function () { var p = {}; p[grp] = bToggle(B[grp], key); go(p, where + ':' + grp + ':' + key); });
        return h('label', { class: 'brow' + (!n && !on ? ' zero' : ''), for: id }, [cb, icon || null, h('span', { class: 'brl', text: label }), h('span', { class: 'bn', text: nf(n) })]);
      };
      var chip = function (grp, key, label, n, on) {
        return h('button', { type: 'button', class: 'chip bchip' + (on ? ' on' : ''), 'aria-pressed': String(on), 'data-fk': where + ':' + grp + ':' + key,
          on: { click: function () { var p = {}; p[grp] = grp === 'year' ? (on ? '' : key) : bToggle(B[grp], key); go(p, where + ':' + grp + ':' + key); } } },
          [label, n != null ? h('span', { class: 'bn', text: nf(n) }) : null]);
      };
      var group = function (title, kids, more) { return h('fieldset', { class: 'bgroup' }, [h('legend', { text: title })].concat(kids, more ? [more] : [])); };
      var list = function (grp, cnt, picked, label, icon, top) {
        var keys = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a] || a.localeCompare(b); });
        picked.forEach(function (k) { if (keys.indexOf(k) === -1) keys.unshift(k); });
        var open = S.bMore[grp], shown = open ? keys : keys.slice(0, top).concat(picked.filter(function (k) { return keys.indexOf(k) >= top; }));
        var more = keys.length > shown.length || open ? h('button', { type: 'button', class: 'bmore', 'aria-expanded': String(!!open), text: open ? 'Show fewer' : '+ ' + (keys.length - shown.length) + ' more',
          on: { click: function () { S.bMore[grp] = !open; S.bFocus = null; render(true); } } }) : null;
        var kids = shown.map(function (k) { return where === 'sheet' ? chip(grp, k, label(k), cnt[k] || 0, picked.indexOf(k) !== -1) : row(grp, k, label(k), cnt[k] || 0, picked.indexOf(k) !== -1, icon ? icon(k) : null); });
        return { kids: where === 'sheet' ? [h('div', { class: 'chips' }, kids)] : kids, more: more };
      };
      var L = list('lang', counts('lang', function (d) { return langsOf(d); }), langs, function (k) { return k; }, null, 8);
      box.appendChild(group('Language', L.kids, L.more));
      var O = list('ott', counts('ott', ottsOf), otts, ottName, function (k) { return svcIcon(ottName(k)); }, 6);
      box.appendChild(group('Streaming on', O.kids, O.more));
      var gc = counts('genre', genreTags);
      box.appendChild(group('Genre', [h('div', { class: 'chips' }, GENRES.filter(function (g) { return gc[g] || gens.indexOf(g) !== -1; }).map(function (g) { return chip('genre', g, g, null, gens.indexOf(g) !== -1); }))]));
      var yc = {}; if (S.loaded) S.movies.forEach(function (m) { if (!pass(m, 'year')) return; bYears().forEach(function (o) { if (bYearOk(m.data, o[0])) yc[o[0]] = (yc[o[0]] || 0) + 1; }); });
      var yrs = bYears().filter(function (o) { return yc[o[0]] || o[0] === B.year; });
      if (B.year && !bYears().some(function (o) { return o[0] === B.year; })) yrs.unshift([B.year, bYearLabel(B.year)]);
      box.appendChild(group('Released', [h('div', { class: 'chips' }, yrs.map(function (o) { return chip('year', o[0], o[1], yc[o[0]] || 0, B.year === o[0]); }))]));
      return box;
    }
    function svcIcon(name) { var lg = platLogo(name); if (lg) return lg; var hit = PLAT.filter(function (p) { return p[0].test(name); })[0]; return h('span', { class: 'ctalogo svcini', 'aria-hidden': 'true', style: 'background:' + (hit ? hit[2] : '#2B2F3D'), text: String(name).charAt(0).toUpperCase() }); }
    var active = (B.status !== 'All') + langs.length + otts.length + gens.length + !!B.year + !!B.q.trim();
    var nFilters = langs.length + otts.length + gens.length + !!B.year;
    var clearAll = function () { go({ status: 'All', lang: '', genre: '', year: '', ott: '', q: '' }); };

    // Popular pages: the language pages (as links, for people and search engines alike)
    var fl = {}; S.movies.forEach(function (m) { if (isTv(m)) return; origLangs(m.data).forEach(function (l) { if (/^[A-Za-z]+$/.test(l)) fl[l] = (fl[l] || 0) + 1; }); });
    var topL = Object.keys(fl).filter(function (l) { return fl[l] >= 5; }).sort(function (a, b) { return fl[b] - fl[a]; });
    var pages = h('nav', { class: 'bpages', 'aria-label': 'Popular pages' }, [h('span', { class: 'bpl', text: 'Popular pages' })].concat(
      topL.slice(0, 1).map(function (l) { return h('a', { href: '/new-' + l.toLowerCase() + '-movies-on-ott', text: 'New ' + l + ' movies on OTT →' }); }),
      topL.slice(0, 5).map(function (l) { return h('a', { href: '/' + l.toLowerCase() + '-movies', text: l + ' movies →', 'aria-current': LP && LP.lang === l && !LP.year && LP.status === 'All' ? 'page' : null }); }),
      [h('a', { href: '/year/' + new Date().getFullYear(), text: 'Movies of ' + new Date().getFullYear() + ' →' }), h('a', { href: '/lists', text: 'Lists →' })]));

    var body = h('div', { class: 'bbody' }); w.appendChild(body);
    var rail = h('aside', { class: 'brail', 'aria-label': 'Filters' }, [
      h('div', { class: 'brail-h' }, [h('h2', { text: 'Filters' }), nFilters ? h('button', { type: 'button', class: 'bclear', text: 'Clear all', on: { click: clearAll } }) : null]),
      groups('rail'), pages]);
    body.appendChild(rail);
    var main = h('section', { class: 'bmain', 'aria-label': 'Results' }); body.appendChild(main);

    // Results bar: phone Filters button, the active filters as chips, the count and Sort
    var pills = [];
    langs.forEach(function (k) { pills.push([k, function () { go({ lang: bToggle(B.lang, k) }); }]); });
    otts.forEach(function (k) { pills.push([ottName(k), function () { go({ ott: bToggle(B.ott, k) }); }]); });
    gens.forEach(function (k) { pills.push([k, function () { go({ genre: bToggle(B.genre, k) }); }]); });
    if (B.year) pills.push([bYearLabel(B.year), function () { go({ year: '' }); }]);
    if (B.q.trim()) pills.push(['“' + B.q.trim() + '”', function () { go({ q: '' }); }]);
    var so = h('select', { class: 'in', id: 'bSort' }, B_SORTS.map(function (o) { return h('option', { value: o[0], text: o[0] === 'new' && B.status === 'Coming soon' ? 'Releasing soonest' : o[1], selected: o[0] === B.sort }); }));
    so.addEventListener('change', function () { B.sort = so.value; B.page = 1; so.blur(); render(true); });
    main.appendChild(h('div', { class: 'bbar' }, [
      h('div', { class: 'bbar-l' }, [
        h('button', { type: 'button', class: 'bfbtn', 'aria-haspopup': 'dialog', on: { click: function () { S.bSheet = true; render(true); } } }, [icon('sliders', 16), 'Filters' + (nFilters ? ' · ' + nFilters : '')]),
        h('span', { class: 'bcount', role: 'status' }, S.loaded ? [h('b', { text: nf(all.length) }), all.length === 1 ? ' title' : ' titles'] : ['Loading…'])
      ].concat(pills.map(function (p) { return h('button', { type: 'button', class: 'bpill', 'aria-label': 'Remove filter: ' + p[0], on: { click: p[1] } }, [p[0], h('span', { 'aria-hidden': 'true', text: '✕' })]); }),
        active ? [h('button', { type: 'button', class: 'bclear', text: 'Clear all', on: { click: clearAll } })] : [])),
      h('div', { class: 'bsort' }, [h('label', { for: 'bSort', text: 'Sort' }), so])
    ]));

    if (qg) {
      var qwhere = (qg.lang ? ' in ' + qg.lang : '') + (qg.ott ? ' on ' + ottName(qg.ott) : '');
      main.appendChild(h('div', { class: 'bgenreq note', role: 'note' }, [
        'Includes ' + qg.genres.join(' and ') + ' titles' + qwhere + '. ',
        h('button', { type: 'button', class: 'linkbtn', text: 'Use as filter', on: { click: function () {
          go({ q: '', genre: qg.genres.join(','), lang: qg.lang || B.lang, ott: qg.ott || B.ott });
        } } })]));
    }
    if (!S.loaded) { main.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    var list = all, scm = {}; list.forEach(function (m) { scm[m.id] = score(m.id); });
    list.sort(function (a, b) {
      var A = a.data, Bd = b.data;
      if (B.sort === 'old') return (A.releaseDate || '9').localeCompare(Bd.releaseDate || '9');
      if (B.sort === 'score') return (scm[b.id].pct === null ? -1 : scm[b.id].pct) - (scm[a.id].pct === null ? -1 : scm[a.id].pct) || scm[b.id].tot - scm[a.id].tot;
      if (B.sort === 'votes') return scm[b.id].tot - scm[a.id].tot;
      if (B.sort === 'az') return (A.title || '').localeCompare(Bd.title || '');
      // Coming soon: the default order is the soonest release first, undated (TBA) titles last.
      if (B.sort === 'new' && B.status === 'Coming soon') return (A.releaseDate || '9999').localeCompare(Bd.releaseDate || '9999');
      return (Bd.releaseDate || '').localeCompare(A.releaseDate || '');
    });
    if (B.sort === 'new' && !B.q.trim()) list = pinFirst(list, rowPins(B.status));
    // A Browse search with no other filters that finds nothing counts as a miss too.
    if (!list.length && B.q.trim() && B.status === 'All' && !langs.length && !otts.length && !gens.length && !B.year) logMiss(B.q, 'browse');
    if (!list.length) {
      // What was asked for, sent with a "Missing film" message: the search words and the filters picked.
      var askedFor = [B.q.trim() ? '\u201c' + B.q.trim() + '\u201d' : '', B.status !== 'All' ? B.status : '', bVals(B.lang).join(', '), bVals(B.ott).join(', '), bVals(B.genre).join(', '), B.year].filter(Boolean).join(' \u00b7 ');
      main.appendChild(h('div', { class: 'empty' }, ['Nothing matches these filters. ', active ? h('button', { type: 'button', class: 'btn small', text: 'Clear all', on: { click: clearAll } }) : null,
        h('div', { style: 'margin-top:12px' }, [h('button', { type: 'button', class: 'linkbtn fbmiss2', text: 'Missing a film? Tell us', on: { click: function () { openFeedback({ type: 'add', q: B.q.trim(), filters: askedFor, path: location.pathname + location.search }); } } })])]));
    }
    else {
      var PER = gridPer(main), pages2 = Math.ceil(list.length / PER); B.page = Math.min(Math.max(1, B.page || 1), pages2);
      syncListUrl(bHref(B, B.page));
      var from = (B.page - 1) * PER;
      main.appendChild(h('div', { class: 'grid-posters' }, list.slice(from, from + PER).map(function (m) { return posterCard(m, actOpts(m)); })));
      if (pages2 > 1) main.appendChild(pagerNav(B.page, pages2, function (n) { return bHref(B, n); }));
    }

    // Phone: the filters in a sheet from the bottom; changes apply at once, "Show N titles" closes it.
    if (S.bSheet) {
      var closeSheet = function () { S.bSheet = false; S.bFocus = 'filtersbtn'; render(true); };
      var sbody = h('div', { class: 'bsheet-body' }, [groups('sheet')]);
      var sheet = h('div', { class: 'bsheet-wrap' }, [
        h('div', { class: 'bsheet-bg', 'aria-hidden': 'true', on: { click: closeSheet } }),
        h('section', { class: 'bsheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'bsh' }, [
          h('div', { class: 'bsheet-h' }, [h('h2', { id: 'bsh', text: 'Filters' }), h('span', { style: 'flex:1' }), nFilters ? h('button', { type: 'button', class: 'bclear', text: 'Clear all', on: { click: function () { S.bFocus = 'sheetclose'; go({ lang: '', genre: '', year: '', ott: '' }, 'sheetclose'); } } }) : null,
            h('button', { type: 'button', class: 'bsheet-x', 'aria-label': 'Close filters', 'data-fk': 'sheetclose', text: '✕', on: { click: closeSheet } })]),
          sbody,
          h('div', { class: 'bsheet-f' }, [h('button', { type: 'button', class: 'btn primary', text: all.length ? (seeN() ? 'Show ' + nf(all.length) + (all.length === 1 ? ' title' : ' titles') : 'Show results') : 'No titles match', on: { click: closeSheet } })])
        ])]);
      sheet.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); } });
      v.appendChild(sheet); document.body.classList.add('bsheet-open');
      requestAnimationFrame(function () { sbody.scrollTop = sheetScroll; });
    } else document.body.classList.remove('bsheet-open');

    // Put focus back on the control that was used, after the redraw.
    var fk = S.bFocus; S.bFocus = null;
    if (fk) requestAnimationFrame(function () {
      var el = fk === 'q' ? $('bQ') : fk === 'filtersbtn' ? v.querySelector('.bfbtn') : v.querySelector('[data-fk="' + (fk.indexOf(':') === -1 ? fk : fk) + '"]');
      if (!el && fk.indexOf(':') !== -1) { var alt = fk.replace(/^(rail|sheet):/, S.bSheet ? 'sheet:' : 'rail:'); el = v.querySelector('[data-fk="' + alt + '"]'); }
      if (el) { el.focus({ preventScroll: true }); if (fk === 'q') { var n = el.value.length; try { el.setSelectionRange(n, n); } catch (e) {} } }
    });
  }
  // ---------- Movies (/movies) and TV Shows (/tv-shows): Browse split by kind; Browse itself is unchanged ----------
  function catFromUrl(C, status) {
    var qs = new URLSearchParams(location.search);
    C.status = status; C.lang = qs.get('lang') || ''; C.genre = qs.get('genre') || ''; C.year = /^\d{4}$/.test(qs.get('year') || '') ? qs.get('year') : ''; C.ott = ottName(qs.get('ott') || '') ? qs.get('ott') : ''; C.page = qPage();
  }
  function catHref(kind, o, page) {
    var q = [];
    if (o.lang) q.push('lang=' + encodeURIComponent(o.lang));
    if (o.genre) q.push('genre=' + encodeURIComponent(o.genre));
    if (o.year) q.push('year=' + o.year);
    if (o.ott) q.push('ott=' + encodeURIComponent(o.ott));
    if (page > 1) q.push('page=' + page);
    var base = '/tv-shows';
    if (kind === 'movies') { base = '/movies'; for (var k in MOVIE_SECTIONS) if (MOVIE_SECTIONS[k] === o.status) base = '/browse/' + k; }
    return base + (q.length ? '?' + q.join('&') : '');
  }
  // A Movies section lists the same films as its Browse section, so search engines are pointed there.
  function catCanonical() {
    var page = qPage(), qs = new URLSearchParams(location.search), filtered = qs.get('lang') || qs.get('genre') || qs.get('year') || qs.get('ott');
    var m = location.pathname.match(/^\/movies\/([a-z-]+)$/);
    if (m) return '/browse/' + (OLD_SECTIONS[m[1]] || m[1]) + (page > 1 && !filtered ? '?page=' + page : '');
    return location.pathname + (page > 1 && !filtered ? '?page=' + page : '');
  }
  function drawCatalog(kind) {
    var tv = kind === 'tv', v = $(tv ? 'view-tvshows' : 'view-movies');
    if (!S.loaded && v.querySelector('[data-prerendered]')) return;
    v.innerHTML = '';
    if (tv && S.loaded) {
      var tfeat = tvHeroPicks();
      if (tfeat.length) { setHeroCtx('tvshows', tfeat, 'tvHeroBox'); if (S.slide >= tfeat.length) S.slide = 0; v.appendChild(h('div', { id: 'tvHeroBox', style: 'margin-bottom:28px' })); drawHero(); }
    }
    if (tv) { drawTvRows(v); return; }
    if (location.pathname !== '/movies' || /[?&](lang|genre|year|ott|page)=/.test(location.search)) {
      // Old section and filter links: the same list on Browse.
      history.replaceState(null, '', location.pathname.replace(/^\/movies/, '/browse') + location.search); parseRoute(); return;
    }
    if (S.loaded) {
      var mfeat = movieHeroPicks();
      if (mfeat.length) { setHeroCtx('movies', mfeat, 'movHeroBox'); if (S.slide >= mfeat.length) S.slide = 0; v.appendChild(h('div', { id: 'movHeroBox', style: 'margin-bottom:28px' })); drawHero(); }
    }
    drawMovieRows(v); return;
    var w = h('div', { class: 'wrapx' }); v.appendChild(w);
    var C = S.cat[kind];
    document.title = tv ? TV_TITLE : C.status === 'All' ? MOVIES_TITLE : (BROWSE_TITLES[C.status] || MOVIES_TITLE);
    w.appendChild(h('h1', { class: 'display', style: 'font-size:44px;margin-bottom:6px', text: tv ? 'TV Shows' : 'Movies' }));
    w.appendChild(h('div', { class: 'sub', style: 'margin-bottom:18px', text: tv ? 'Every TV show and web series on MoodnFlix, with where to watch and whether each is worth it.' : 'Every film on MoodnFlix, from classics to what’s coming next.' }));
    if (!tv) {
      var statuses = ['All', 'In theatres', 'Coming soon', 'On OTT', 'Older releases'];
      w.appendChild(h('div', { class: 'chips', role: 'group', 'aria-label': 'Status', style: 'margin-bottom:14px' }, statuses.map(function (st) {
        return h('a', { class: 'chip', href: catHref(kind, { status: st, lang: C.lang, genre: C.genre, year: C.year, ott: C.ott }, 1), 'aria-current': C.status === st ? 'page' : null, 'aria-pressed': String(C.status === st), text: st });
      })));
    }
    var pool = S.movies.filter(function (m) { return isTv(m) === tv; });
    var langs = {}, years = {};
    pool.forEach(function (m) { var l = langOf(m.data); if (l) langs[l] = 1; if (m.data.releaseDate) years[m.data.releaseDate.slice(0, 4)] = 1; });
    function sel(id, label, val, opts, onc) {
      var e = h('select', { class: 'in', id: id }, opts.map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === val }); }));
      e.addEventListener('change', function () { onc(e.value); C.page = 1; e.blur(); history.replaceState(null, '', catHref(kind, C, 1)); render(true); });
      return h('div', { class: 'field', style: 'min-width:160px;flex:1 1 160px' }, [h('label', { class: 'l', for: id, text: label }), e]);
    }
    var px = tv ? 't' : 'm';
    w.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;gap:12px;margin-bottom:22px' }, [
      sel(px + 'Lang', 'Language', C.lang, [['', 'All languages']].concat(Object.keys(langs).sort().map(function (l) { return [l, l]; })), function (x) { C.lang = x; }),
      sel(px + 'Genre', 'Genre', C.genre, [['', 'All genres']].concat(GENRES.map(function (g) { return [g, g]; })), function (x) { C.genre = x; }),
      sel(px + 'Year', 'Year', C.year, [['', 'Any year']].concat(Object.keys(years).sort().reverse().map(function (y) { return [y, y]; })), function (x) { C.year = x; }),
      sel(px + 'Ott', 'Streaming on', C.ott, [['', 'Any service']].concat(ottOptions(pool, C.ott)), function (x) { C.ott = x; }),
      sel(px + 'Sort', 'Sort by', C.sort, [['new', 'Newest first'], ['old', 'Oldest first'], ['score', 'Highest score'], ['votes', 'Most verdicts'], ['az', 'A–Z']], function (x) { C.sort = x; })
    ]));
    // Quick links to the language pages (languages with 5+ titles of this kind)
    var fl = {}; pool.forEach(function (m) { origLangs(m.data).forEach(function (l) { if (/^[A-Za-z]+$/.test(l)) fl[l] = (fl[l] || 0) + 1; }); });
    var top = Object.keys(fl).filter(function (l) { return fl[l] >= 5; }).sort(function (a, b) { return fl[b] - fl[a]; }).slice(0, 10);
    if (top.length && S.loaded) w.appendChild(h('div', { class: 'sub', style: 'margin:-10px 0 20px' }, [h('span', { text: 'By language: ' })].concat(top.map(function (l, i) {
      return [i ? ' · ' : '', h('a', { href: '/' + l.toLowerCase() + (tv ? '-web-series' : '-movies'), text: l })];
    }).reduce(function (a, b) { return a.concat(b); }, []))));
    var list = pool.filter(function (m) {
      var d = m.data;
      if (!tv && C.status !== 'All' && d.section !== C.status) return false;
      if (!tv && C.status === 'Coming soon' && soonTba(m)) return false;
      if (C.lang && langsOf(d).indexOf(C.lang) === -1) return false;
      if (C.genre && genreTags(d).indexOf(C.genre) === -1) return false;
      if (C.year && (d.releaseDate || '').slice(0, 4) !== C.year) return false;
      if (C.ott && ottOf(d) !== C.ott) return false;
      return true;
    });
    var sc = {}; list.forEach(function (m) { sc[m.id] = score(m.id); });
    list.sort(function (a, b) {
      var A = a.data, Bd = b.data;
      if (C.sort === 'old') return (A.releaseDate || '9').localeCompare(Bd.releaseDate || '9');
      if (C.sort === 'score') return (sc[b.id].pct === null ? -1 : sc[b.id].pct) - (sc[a.id].pct === null ? -1 : sc[a.id].pct) || sc[b.id].tot - sc[a.id].tot;
      if (C.sort === 'votes') return sc[b.id].tot - sc[a.id].tot;
      if (C.sort === 'az') return (A.title || '').localeCompare(Bd.title || '');
      if (C.status === 'Coming soon') return (A.releaseDate || '9999').localeCompare(Bd.releaseDate || '9999'); // soonest first, TBA last
      return (Bd.releaseDate || '').localeCompare(A.releaseDate || '');
    });
    if (!tv && C.sort === 'new' && C.status !== 'All') list = pinFirst(list, rowPins(C.status));
    var noun = tv ? ['show', 'shows'] : ['movie', 'movies'], PER = 60;
    var active = (!tv && C.status !== 'All') + !!C.lang + !!C.genre + !!C.year + !!C.ott, pg = Math.min(C.page || 1, Math.max(1, Math.ceil(list.length / PER)));
    w.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-bottom:16px' }, [
      h('span', { class: 'sub', text: !seeN() ? '' : list.length > PER ? 'Showing ' + ((pg - 1) * PER + 1) + '–' + Math.min(pg * PER, list.length) + ' of ' + list.length.toLocaleString('en-IN') + ' ' + noun[1] : list.length + ' ' + noun[list.length === 1 ? 0 : 1] }),
      active ? h('button', { type: 'button', class: 'btn small ghost', text: 'Clear filters', on: { click: function () { S.cat[kind] = { status: 'All', lang: '', genre: '', year: '', ott: '', sort: C.sort, page: 1 }; history.replaceState(null, '', tv ? '/tv-shows' : '/movies'); render(true); } } }) : null
    ]));
    if (!S.loaded) { w.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    if (!list.length) { w.appendChild(h('div', { class: 'empty', text: 'Nothing matches these filters.' })); return; }
    var pages = Math.ceil(list.length / PER); C.page = Math.min(Math.max(1, C.page || 1), pages);
    var href = catHref(kind, C, C.page);
    if (href !== location.pathname + location.search) history.replaceState(null, '', href);
    setCanonical(catCanonical());
    var from = (C.page - 1) * PER;
    w.appendChild(h('div', { class: 'grid-posters' }, list.slice(from, from + PER).map(function (m) { return posterCard(m, actOpts(m)); })));
    if (pages > 1) w.appendChild(pagerNav(C.page, pages, function (n) { return catHref(kind, C, n); }));
  }
  // TV Shows page: rows of shows (by service and genre) under the banner. Each "See all" opens Browse › TV shows with
  // that filter, which also lists every show. Old /tv-shows?… filter links go to the same Browse list.
  var TV_ROW_MAX = 20;
  function drawTvRows(v) {
    var qs = location.search;
    if (/[?&](lang|genre|year|ott|page)=/.test(qs)) { history.replaceState(null, '', '/browse/tv-shows' + qs.replace(/([?&])page=\d+&?/, '$1').replace(/[?&]$/, '')); parseRoute(); return; }
    document.title = TV_TITLE;
    v.appendChild(h('div', { class: 'wrapx', style: 'padding-bottom:0' }, [
      h('h1', { class: 'display', style: 'font-size:44px;margin-bottom:6px', text: 'TV Shows' }),
      h('div', { class: 'sub', text: 'TV shows and web series by streaming service and genre, newest first, with where to watch and whether each is worth it.' })
    ]));
    if (!S.loaded) { v.appendChild(h('div', { class: 'wrapx' }, [h('div', { class: 'empty', text: S.loadMsg || 'Loading…' })])); return; }
    var all = homeSection('TV shows'), newest = function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); };
    var by = function (f) { return all.filter(f).sort(newest); };
    var tvHref = function (q) { return '/browse/tv-shows' + (q ? '?' + q : ''); };
    var y = String(new Date().getFullYear()), fresh = by(function (m) { return (m.data.releaseDate || '').slice(0, 4) === y; });
    var rows = [];
    if (fresh.length >= 6) rows.push(['New this year', fresh, tvHref('year=' + y)]);
    else rows.push(['New shows', all.slice().sort(newest), tvHref('')]);
    // New on a service: on it in the last 12 months (its OTT date, else its release date), newest first.
    var tvToday = today(), tvAgo = new Date(); tvAgo.setFullYear(tvAgo.getFullYear() - 1);
    var tvYAgo = tvAgo.toISOString().slice(0, 10), tvOttDate = function (m) { return m.data.ottReleaseDate || m.data.releaseDate || ''; };
    [['netflix', 'New on Netflix'], ['prime-video', 'New on Prime Video'], ['jiohotstar', 'New on JioHotstar']].forEach(function (o) {
      rows.push([o[1], all.filter(function (m) { var t = tvOttDate(m); return ottHas(m.data, o[0]) && t >= tvYAgo && t <= tvToday; })
        .sort(function (a, b) { return tvOttDate(b).localeCompare(tvOttDate(a)); }), tvHref('ott=' + o[0])]);
    });
    [['Thriller', 'Thriller & crime'], ['Comedy', 'Comedy'], ['Romance', 'Romance'], ['Action', 'Action'], ['Horror', 'Horror']].forEach(function (g) {
      rows.push([g[1], by(function (m) { return genreTags(m.data).indexOf(g[0]) !== -1; }), tvHref('genre=' + encodeURIComponent(g[0]))]);
    });
    [['zee5', 'On ZEE5'], ['sonyliv', 'On SonyLIV']].forEach(function (o) {
      rows.push([o[1], by(function (m) { return ottHas(m.data, o[0]); }), tvHref('ott=' + o[0])]);
    });
    rows.push(['Reality & game shows', by(function (m) { return /reality|talk|game|quiz|talent/i.test(m.data.genre || ''); }), null]);
    rows.forEach(function (r) {
      if (r[1].length < 4) return;
      var sec = rowSection(r[0], r[1], maxOpts(TV_ROW_MAX), r[2] ? seeAll(r[2]) : null); // same icons as the home TV shows row
      if (sec) v.appendChild(sec);
    });
    v.appendChild(h('div', { class: 'wrapx', style: 'padding-top:8px' }, [h('a', { class: 'btn', href: tvHref(''), text: 'Browse all ' + (seeN() ? all.length.toLocaleString('en-IN') + ' ' : '') + 'TV shows →' })]));
  }
  // Movies page: rows under the songs banner: what's on now, by streaming service, by language, by genre, catch-up and
  // classics. Each "See all" opens Browse, a language page, a genre page or a year page; every film is on /browse.
  function drawMovieRows(v) {
    document.title = MOVIES_TITLE;
    v.appendChild(h('div', { class: 'wrapx', style: 'padding-bottom:0' }, [
      h('h1', { class: 'display', style: 'font-size:44px;margin-bottom:6px', text: 'Movies' }),
      h('div', { class: 'sub', text: 'What’s on now, new on each streaming service, the latest in each language, and the best of each genre.' })
    ]));
    if (!S.loaded) { v.appendChild(h('div', { class: 'wrapx' }, [h('div', { class: 'empty', text: S.loadMsg || 'Loading…' })])); return; }
    var all = S.movies.filter(function (m) { return !isTv(m); });
    var td = today(), ago = new Date(); ago.setFullYear(ago.getFullYear() - 1); var yAgo = ago.toISOString().slice(0, 10);
    var out = all.filter(function (m) { var r = m.data.releaseDate || ''; return r && r <= td; });
    var newest = function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); };
    var pop = popularityOf(out), byPop = function (a, b) { return pop[b.id] - pop[a.id] || newest(a, b); };
    var rows = [];
    var add = function (title, items, opts, href) { if (items.length >= 6) rows.push([title, items, opts, href]); };
    add('In theatres now', pinFirst(all.filter(function (m) { return m.data.section === 'In theatres'; }).sort(newest), rowPins('In theatres')), { book: true, inTheatresList: true }, '/browse/movies-in-theatres');
    add('Coming soon', pinFirst(withDate(all.filter(function (m) { return m.data.section === 'Coming soon'; }), 'Coming soon').sort(function (a, b) { return (a.data.releaseDate || '9999').localeCompare(b.data.releaseDate || '9999'); }), rowPins('Coming soon')), { dateBadge: true, upIcons: true }, '/browse/movies-coming-soon');
    // New on a service: on it in the last 12 months (its OTT date, else its release date).
    var ottDate = function (m) { return m.data.ottReleaseDate || m.data.releaseDate || ''; };
    [['netflix', 'Netflix'], ['prime-video', 'Prime Video'], ['zee5', 'ZEE5'], ['jiohotstar', 'JioHotstar'], ['sonyliv', 'SonyLIV']].forEach(function (o) {
      add('New on ' + o[1], out.filter(function (m) { var t = ottDate(m); return ottHas(m.data, o[0]) && t >= yAgo && t <= td; }).sort(function (a, b) { return ottDate(b).localeCompare(ottDate(a)); }), { ottNew: true }, '/browse?ott=' + o[0]);
    });
    // Latest in each language: released in the last 12 months, busiest languages first.
    var recent = out.filter(function (m) { return (m.data.releaseDate || '') >= yAgo; }), lc = {};
    recent.forEach(function (m) { origLangs(m.data).forEach(function (l) { if (/^[A-Za-z]+$/.test(l)) lc[l] = (lc[l] || 0) + 1; }); });
    Object.keys(lc).filter(function (l) { return l !== 'English' && lc[l] >= 6; }).sort(function (a, b) { return lc[b] - lc[a]; }).slice(0, 6).forEach(function (l) {
      add('Latest ' + l + ' movies', recent.filter(function (m) { return origLangs(m.data).indexOf(l) !== -1; }).sort(newest), null, '/' + l.toLowerCase() + '-movies');
    });
    // Genres, most popular first.
    [['Action', 'Action'], ['Comedy', 'Comedy'], ['Thriller', 'Thriller & crime'], ['Romance', 'Romance'], ['Horror', 'Horror'], ['Biopic', 'Biopics'], ['Family', 'Family'], ['Sports', 'Sports'], ['Sci-fi', 'Sci-fi']].forEach(function (g) {
      var inG = g[0] === 'Sports' ? function (m) { return /sport/i.test(m.data.genre || ''); } : function (m) { return genreTags(m.data).indexOf(g[0]) !== -1; };
      add(g[1], out.filter(inG).sort(byPop), null, genreBySlug(genreSlug(g[0])) ? genreUrl(g[0]) : null);
    });
    var ly = String(new Date().getFullYear() - 1), yr = function (a, b) { return function (m) { var y = (m.data.releaseDate || '').slice(0, 4); return y >= a && y <= b; }; };
    add('Catch up on ' + ly + ' releases', out.filter(yr(ly, ly)).sort(byPop), null, '/year/' + ly);
    add('Popular from the 2010s', out.filter(yr('2010', '2019')).sort(byPop), null, null);
    add('’90s classics', out.filter(yr('1990', '1999')).sort(byPop), null, null);
    var myUnrev = unreviewedRow(true, TV_ROW_MAX); if (myUnrev) v.appendChild(myUnrev);
    rows.forEach(function (r) {
      // Every card picks its icons from what the title is (actOpts), like the home rows; a row's own options add to that.
      var o = function (m) { return Object.assign(actOpts(m), r[2] || {}); }; o.max = TV_ROW_MAX;
      var sec = rowSection(r[0], r[1], o, r[3] ? seeAll(r[3]) : null);
      if (sec) v.appendChild(sec);
    });
    v.appendChild(h('div', { class: 'wrapx', style: 'padding-top:8px' }, [h('a', { class: 'btn', href: '/browse', text: 'Browse all movies and shows →' })]));
  }
  // Page links are real <a href> so crawlers can reach every page; the site's link handler keeps them in-app.
  // Posters per page: about 60, rounded to whole rows of the grid as it is drawn here, so a page never ends on a half-empty row
  // (60 fills rows of 2, 3, 4, 5 and 6; 7 columns get 63, 8 get 64). A resize that changes the column count redraws.
  function gridPer(host, cls, base) {
    cls = cls || 'grid-posters';
    var g = h('div', { class: cls, 'aria-hidden': 'true', style: 'visibility:hidden;height:0;overflow:hidden' }); host.appendChild(g);
    var n = 0; try { n = getComputedStyle(g).gridTemplateColumns.split(' ').filter(function (x) { return x && x !== 'none'; }).length; } catch (e) {}
    host.removeChild(g); n = n || 1; S.gridCols = n; S.gridCls = cls;
    return n * Math.max(1, Math.round((base || 60) / n));
  }
  (function () {
    var t = null;
    window.addEventListener('resize', function () {
      clearTimeout(t); t = setTimeout(function () {
        if (!S.gridCols || ['browse', 'genre', 'year', 'people', 'vids'].indexOf(S.route) === -1) return;
        var vw = $('view-' + S.route), host = vw && vw.querySelector('.' + (S.gridCls || 'grid-posters') + ':not([aria-hidden])'); if (!host) return;
        var n = 0; try { n = getComputedStyle(host).gridTemplateColumns.split(' ').filter(Boolean).length; } catch (e) {}
        if (n && n !== S.gridCols) render(true);
      }, 250);
    });
  })();
  function pagerNav(cur, pages, hrefFor, onPick) {
    var nav = h('nav', { class: 'pager', 'aria-label': 'Pages', style: 'margin-top:26px' });
    function b(n, label, dis) {
      if (dis) return h('span', { class: 'chip off', 'aria-disabled': 'true', text: label });
      return h('a', { class: 'chip', href: hrefFor(n), rel: label ? (n < cur ? 'prev' : 'next') : null, text: label || String(n), 'aria-current': n === cur && !label ? 'page' : null, 'aria-label': label ? null : 'Page ' + n,
        on: onPick ? { click: function (e) { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); onPick(n); } } : null });
    }
    nav.appendChild(b(cur - 1, '← Prev', cur === 1));
    var want = {}; [1, 2, cur - 1, cur, cur + 1, pages - 1, pages].forEach(function (n) { if (n >= 1 && n <= pages) want[n] = 1; });
    var last = 0; Object.keys(want).map(Number).sort(function (a, c) { return a - c; }).forEach(function (n) { if (n - last > 1) nav.appendChild(h('span', { class: 'gap', text: '…' })); nav.appendChild(b(n)); last = n; });
    nav.appendChild(b(cur + 1, 'Next →', cur === pages));
    return nav;
  }

  // ---------- follow-up on titles that were in What to watch while in theatres and have since left ----------
  // Rate shows the verdict buttons in place; Not seen puts the title (back) on the watchlist. Either way it leaves the row.
  function wtwDone(id) {
    var i = (S.mine.wtw || []).indexOf(id); if (i !== -1) { S.mine.wtw.splice(i, 1); saveMine(null); }
  }
  function verdictButtons(m, after) { return qvButtons(m, after); }
  // Quick verdict buttons on poster cards (home "Seen these?" row, My List): icon only. The word shows on hover,
  // and for a moment after a tap (phones can't hover). Stored values stay a / b / c, so earlier verdicts are unchanged.
  var VTIP = { theatre: { a: 'Must watch', b: 'Liked it', c: 'Meh, not worth it' }, ott: { a: 'Must watch', b: 'Liked it', c: 'Meh, not worth it' } };
  // A Trailer icon for the card icon rows: plays in the mini player (or over the page); greyed when there's no trailer yet.
  // lab: add the short word shown under the icon on phones (My List rows).
  function trailerQb(m, lab) {
    var t = m.data.title, tr = vidItems(m).filter(function (x) { return x.cat === 'trailers' && (x.yt || x.clip); })[0] || null;
    var b = h('button', { type: 'button', class: 'qb tr' + (tr ? '' : ' off'), 'aria-disabled': tr ? null : 'true',
      'aria-label': tr ? 'Play the trailer of ' + t + (tovMiniOk() ? ' in the mini player' : '') : 'No trailer for ' + t + ' yet',
      on: { click: function (e) {
        e.preventDefault();
        if (!tr) { toast('No trailer for ' + t + ' yet'); return; }
        if (tovMiniOk()) toMini(m, tr); else openTrailerOverlay(m, tr, b, titleQueue(m, tr));
      } } }, [icon('play', 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: tr ? 'Trailer' : 'No trailer yet' }), lab ? qlab('Trailer') : null]);
    return b;
  }
  // Every card icon row gets a short word under each icon, shown on phones only (CSS), where there's no hover: taken from
  // the icon's hover word, shortened. Rows are drawn in many places, so new rows are labelled as they appear.
  var QSHORT = { 'Must watch': 'Must', 'Liked it': 'Liked', 'Meh, not worth it': 'Meh', 'Watch in theatres': 'Theatre', 'Wait for OTT': 'OTT',
    'No trailer yet': 'Trailer', 'Reminder set': 'Reminder', 'Remind me': 'Remind', 'Not for me · tap to clear': 'Not for me' };
  function labelIcons(root) {
    if (!root || !root.querySelectorAll) return;
    Array.prototype.forEach.call(root.querySelectorAll('.qv.icons .qb'), function (b) {
      if (b.querySelector('.qlab')) return;
      var tp = b.querySelector('.qtip'); if (!tp) return;
      var w = tp.textContent; b.appendChild(qlab(QSHORT[w] || (/^Watch on /.test(w) ? 'Watch' : w)));
    });
  }
  try {
    var qlabQ = false;
    new MutationObserver(function () {
      if (qlabQ) return; qlabQ = true;
      requestAnimationFrame(function () { qlabQ = false; labelIcons(document.body); });
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  // The streaming service as an icon: its logo (or short name), opening the title on the service in a new tab.
  function ottQb(m, tipFn) {
    var d = m.data, url = safeUrl(d.platformUrl); if (!url) return null;
    var p = String(d.platform || 'OTT'), first = p.split('/')[0].trim(), hit = PLAT.filter(function (x) { return x[0].test(first); })[0];
    var name = hit ? hit[1] : first;
    return h('a', { class: 'qb ot', href: url, target: '_blank', rel: 'noopener', 'aria-label': 'Watch ' + d.title + ' on ' + first },
      [hit && hit[3] ? h('img', { class: 'otlogo', src: hit[3], alt: '', width: 20, height: 20, loading: 'lazy' }) : icon('tv', 18), tipFn('Watch on ' + name)]);
  }
  // Short words under the icons on phones (My List rows), where there's no hover.
  var VSHORT = { theatre: { a: 'Must', b: 'Liked', c: 'Meh' }, ott: { a: 'Must', b: 'Liked', c: 'Meh' } };
  function qlab(t) { return h('span', { class: 'qlab', 'aria-hidden': 'true', text: t }); }
  function qvTip(m, k) { return VTIP[bigScreen(m) ? 'theatre' : 'ott'][k]; }
  function qvButtons(m, after) {
    var my = myVerdict(m.id), big = bigScreen(m), fl = S.qvFlash;
    var flashOn = fl && fl.id === m.id && Date.now() - fl.t < 1500 ? fl.v : '';
    return h('div', { class: 'qv icons', role: 'group', 'aria-label': 'Your verdict on ' + m.data.title }, vset(m).map(function (x) {
      var tip = qvTip(m, x[0]);
      return h('button', { type: 'button', class: 'qb ' + x[0] + (flashOn === x[0] ? ' flash' : ''), 'data-v': x[0], 'aria-pressed': String(my === x[0]), 'aria-label': tip,
        on: { click: function (e) {
          var btn = e.currentTarget, setting = myVerdict(m.id) !== x[0];
          S.justRated = S.justRated || {}; S.justRated[m.id] = 1;
          S.qvFlash = setting ? { id: m.id, v: x[0], t: Date.now() } : null;
          setVerdict(m.id, x[0]);
          // My List: a title just rated in Seen and Not Rated leaves that section once its verdict has shown.
          if (S.route === 'list') setTimeout(function () { if (S.route === 'list') render(); }, 1700);
          // The home page keeps the same buttons (no redraw): flash the word on this one.
          if (setting && btn && btn.isConnected) { btn.classList.remove('flash'); void btn.offsetWidth; btn.classList.add('flash'); setTimeout(function () { btn.classList.remove('flash'); }, 1700); }
          if (after) after();
        } } }, [icon(vIconName(m, x[0]), 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: tip })]);
    }));
  }
  // Key under the "Seen these?" row: what each icon means.
  function qvLegend(list) {
    var items = [['star', 'Must watch', 'a'], ['thumb', 'Liked it', 'b'], ['thumbdown', 'Meh, not worth it', 'c']];
    return h('span', { class: 'qlegend' }, items.map(function (x) { return h('span', { class: 'ql ' + x[2] }, [icon(x[0], 14), h('span', { text: x[1] })]); }));
  }
  // "Seen, not rated" card on My List: the verdict icons, and a link to take the title back off the seen list.
  function seenRateBox(m) {
    // The verdict icons plus Not seen as a 4th icon (as in My Watchlist); Not seen takes it off your seen list.
    var q = qvButtons(m);
    if (!myVerdict(m.id)) q.classList.add('q4');
    var nv = myVerdict(m.id) ? null : h('button', { type: 'button', class: 'qb nv', 'aria-label': 'I haven\u2019t seen ' + m.data.title, on: { click: function (e) {
      var card = e.currentTarget.closest('.pc'), grid = card && card.parentNode, after = card && card.nextSibling, sec = card && card.closest('section'), secParent = sec && sec.parentNode, secAfter = sec && sec.nextSibling, secGone = false;
      markSeen(m.id, false);
      if (card) { card.remove(); if (sec && !sec.querySelector('.pc')) { sec.remove(); secGone = true; } }
      toast(m.data.title + ' taken off your seen list', function () {
        markSeen(m.id, true);
        // The page may have been redrawn since (the save redraws My List): then just draw it again with the title back.
        if (!(grid && grid.isConnected) && !(secGone && secParent && secParent.isConnected)) { render(); return; }
        if (secGone && secParent) secParent.insertBefore(sec, secAfter && secAfter.parentNode === secParent ? secAfter : null);
        if (card && grid) { card.classList.add('pcflip'); grid.insertBefore(card, after && after.parentNode === grid ? after : null); }
      });
    } } }, [icon('eyeoff', 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: 'Not seen' })]);
    if (nv) q.appendChild(nv);
    return h('div', { class: 'fu wlv' }, [q]);
  }
  // My Watchlist filter: where you can watch a title now. Titles that fit none (older releases with no streaming
  // details) show under All only.
  function wlKind(m) {
    var d = m.data;
    if (isUpcoming(m)) return 'soon';
    if (d.section === 'In theatres') return 'theatres';
    if (d.section === 'On OTT' || d.platform || safeUrl(d.platformUrl)) return 'ott';
    return '';
  }
  function followUpList() {
    if (!S.uid) return [];
    var jr = S.justRated || {};
    var keep = S.nopeKeep || {}, un = rateUnseen(), nope = tnNope().filter(function (id) { return !keep[id]; });
    return (S.mine.wtw || []).map(function (id) { return S.byId[id]; }).filter(function (m) {
      return m && un.indexOf(m.id) === -1 && nope.indexOf(m.id) === -1 && m.data.section !== 'In theatres' && m.data.section !== 'Coming soon' && (!myVerdict(m.id) || jr[m.id]);
    });
  }

  // ---------- What to watch this weekend or next week (top of My List) ----------
  // 1) every watchlist title releasing from this Monday to the end of next week; 2) up to 5 picks: released watchlist titles
  // you haven't rated (best score first), then popular In theatres / On OTT titles you haven't rated or listed.
  function weekendPicks(mine) {
    var t = new Date(today() + 'T00:00:00'), dow = (t.getDay() + 6) % 7; // Monday = 0
    var iso = function (d) { return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
    var from = iso(new Date(t.getTime() - dow * 864e5)), to = iso(new Date(t.getTime() + (13 - dow) * 864e5));
    var seen = {}, out = [], jr = S.justRated || {};
    // Released titles: Seen / Not seen under Watch now or Book tickets, then the verdict icons, as in My Watchlist (wlVerdictBox).
    var act = function (m, o) { o = o || {}; if (m.data.section === 'In theatres') o.book = true; else o.stream = true; return o; }; // titles rated this visit stay, showing the verdict just given
    var tagFor = function (m) { var r = m.data.releaseDate || ''; return r > today() ? 'Releases ' + fmtDate(r) : r === today() ? 'Out today' : 'Out ' + fmtDate(r); };
    mine.filter(function (m) { var r = m.data.releaseDate || ''; return r.length === 10 && r >= from && r <= to; })
      .sort(function (a, b) { return a.data.releaseDate.localeCompare(b.data.releaseDate); })
      .forEach(function (m) { seen[m.id] = 1; out.push({ m: m, opts: released(m) ? act(m, { wlVerdict: true, tag: tagFor(m) + ' · In your watchlist', tagClass: 'hot' }) : { dateBadge: true, upRowOnly: true, tag: 'In your watchlist', tagClass: 'hot' } }); }); // not out yet: the date is on the poster
    var rank = function (list) { var pop = popularityOf(list); return list.sort(function (a, b) { var sa = score(a.id).pct, sb = score(b.id).pct; return ((sb === null ? -1 : sb) - (sa === null ? -1 : sa)) || (pop[b.id] - pop[a.id]); }); };
    var picks = rank(mine.filter(function (m) { return !seen[m.id] && released(m) && (!myVerdict(m.id) || jr[m.id]); })).slice(0, 5);
    picks.forEach(function (m) { seen[m.id] = 1; out.push({ m: m, opts: act(m, { wlVerdict: true, tag: 'From your watchlist' }) }); });
    if (picks.length < 5) {
      var more = rank(S.movies.filter(function (m) {
        return !seen[m.id] && !inList(m.id) && (!myVerdict(m.id) || jr[m.id]) && released(m) && (m.data.section === 'In theatres' || m.data.section === 'On OTT');
      })).slice(0, 5 - picks.length);
      more.forEach(function (m) { out.push({ m: m, opts: act(m, { wlVerdict: true, tag: 'Recommended' }) }); });
    }
    return out;
  }

  // ---------- my list & friends ----------
  // My List for a visitor who isn't signed in: what the page holds and why to sign in (not an empty page).
  function signedOutList(w) {
    var ICO = { bookmark: '<path d="M6 4h12v17l-6-4-6 4z"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z"/><path d="M10 21h4"/>', check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
      pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', spark: '<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>' };
    function ico(k) { var e = h('span', { class: 'mlso-ico', 'aria-hidden': 'true' }); e.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + ICO[k] + '</svg>'; return e; }
    function signIn(where) { return h('button', { type: 'button', class: 'btn primary mlso-cta', text: 'Continue with Google', on: { click: function () { trk('mylist_signin_click', { where: where }); if (window.reelSignIn) window.reelSignIn('Sign in to keep your list'); else toast('Sign in to keep your list.'); } } }); }
    var tiles = [['bookmark', 'My Watchlist', 'Tap + on any poster to save it for later. Films come off the list once you rate them.'],
      ['bell', 'Release reminders', 'Tap Remind me on anything coming soon and get a nudge on release day.'],
      ['check', 'Your verdicts', 'Mark each film Must watch, Liked it or Meh. Films you have seen but not rated wait here.'],
      ['pen', 'Your reviews', 'Say why in a few words. Every review you write is kept together.'],
      ['clock', 'Rated & Not Reviewed', 'A short list of films you rated but never wrote up, so you can finish them.'],
      ['spark', 'Picks for you', 'Your verdicts shape the Matched to your taste and Picked for you rows on the home page.']];
    var prev = [['Must watch', '#3a2f55'], ['Liked it', '#2c3f4f'], ['Must watch', '#4f3a2c'], ['Meh', '#2f3b2c'], ['Liked it', '#4a2c3f']];
    w.appendChild(h('section', { class: 'mlso-hero', 'aria-labelledby': 'mlsoH' }, [
      h('div', { class: 'mlso-copy' }, [
        h('div', { class: 'mlso-kick', text: 'Free with your Google account' }),
        h('h2', { id: 'mlsoH', text: 'Your own shelf of Indian films and shows' }),
        h('p', { text: 'Save what you want to watch, give a verdict on what you have seen, and get a nudge when something you are waiting for is out. One tap, no new password.' }),
        h('div', { class: 'mlso-acts' }, [signIn('hero'), h('a', { class: 'mlso-ghost', href: '#mlsoHow', text: 'See what is saved', on: { click: function (e) { e.preventDefault(); var t = document.getElementById('mlsoHow'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } })]),
        h('p', { class: 'mlso-fine', text: 'We use your Google sign-in only to keep your list. You can browse everything without signing in.' })]),
      h('div', { class: 'mlso-prev', 'aria-hidden': 'true' }, [h('div', { class: 'mlso-pt', text: 'Your verdicts (5)' }),
        h('div', { class: 'mlso-pg' }, prev.map(function (x) { return h('div', {}, [h('div', { class: 'mlso-ph', style: 'background:linear-gradient(160deg,' + x[1] + ',#1C1A23)' }), h('span', { class: 'mlso-chip', text: x[0] })]); })),
        h('div', { class: 'mlso-fine', text: 'A preview of what fills up as you rate. Posters are placeholders.' })])]));
    w.appendChild(h('section', { class: 'mlso-how', id: 'mlsoHow', 'aria-labelledby': 'mlsoH2' }, [h('h2', { id: 'mlsoH2', text: 'What lives on this page' }),
      h('div', { class: 'mlso-grid' }, tiles.map(function (t) { return h('div', { class: 'mlso-tile' }, [ico(t[0]), h('h3', { text: t[1] }), h('p', { text: t[2] })]); }))]));
    w.appendChild(h('section', { class: 'mlso-end', 'aria-labelledby': 'mlsoH3' }, [
      h('div', {}, [h('h2', { id: 'mlsoH3', text: 'Ready to start your list?' }), h('p', { text: 'It follows you to any phone or laptop where you sign in.' })]), signIn('end')]));
  }
  function drawList() {
    var v = $('view-list'); v.innerHTML = '';
    var w = h('div', { class: 'wrapx' }); v.appendChild(w);
    w.appendChild(h('h1', { class: 'display', style: 'font-size:44px;margin-bottom:18px', text: 'My List' }));
    if (S.mlObs) { S.mlObs.disconnect(); S.mlObs = null; }
    if (!S.uid) { signedOutList(w); return; }
    var mine = S.mine.watchlist.map(function (id) { return S.byId[id]; }).filter(Boolean);
    var fu = followUpList(), fuIds = fu.map(function (m) { return m.id; });
    // What to watch this weekend or next week is hidden for now (a V2 is in the ideabox); set SHOW_WTW to bring it back.
    var SHOW_WTW = false;
    var wk = SHOW_WTW ? weekendPicks(mine).filter(function (x) { return fuIds.indexOf(x.m.id) === -1; }) : [];
    // Jump bar: one chip per section on this page, so a long list is quick to get around.
    var jump = h('nav', { class: 'mljump', 'aria-label': 'Sections on this page' }), jumps = [];
    w.appendChild(jump);
    // Remember titles shown here while in theatres, so the home page can ask about them once they leave theatres.
    var newIds = wk.filter(function (x) { return x.m.data.section === 'In theatres' && (S.mine.wtw || []).indexOf(x.m.id) === -1 && !myVerdict(x.m.id); }).map(function (x) { return x.m.id; });
    if (newIds.length && S.mineLoaded) { S.mine.wtw = (S.mine.wtw || []).concat(newIds).slice(-60); saveMine(null); }
    if (wk.length) w.appendChild(h('section', { class: 'card' }, [h('h2', { text: 'What to watch this weekend or next week' }),
      h('div', { class: 'note', style: 'margin:-4px 0 14px', text: 'Your watchlist titles releasing this week or next, then up to 5 picks: unwatched titles from your watchlist first, then popular releases you haven’t rated.' }),
      h('div', { class: 'grid-posters' }, wk.map(function (x) { return posterCard(x.m, x.opts); }))]));
    // Titles that were in What to watch while in theatres and have since left: Rate or Not seen.
    // Same three icons as the home "Seen these?" row: Seen (then the verdict icons), Not seen, Not for me. Not seen and
    // Not for me take the card out of this section (Undo on the toast).
    S.rateRows = S.rateRows || {};
    S.rateRows['Seen these? From What to watch'] = { opts: { rate: true }, dropEmpty: true, next: function () { return null; } };
    if (fu.length) jumps.push(['ml-seen', 'Seen these?', fu.length]);
    if (fu.length) w.appendChild(h('section', { class: 'card mlsec', id: 'ml-seen', 'aria-label': 'Seen these? From What to watch' }, [h('h2', { text: 'Seen these? Give your verdict' }),
      h('div', { class: 'note', style: 'margin:-4px 0 14px', text: 'These were in What to watch while in theatres. Seen one? Tap Seen and give your verdict.' }),
      h('div', { class: 'grid-posters' }, fu.map(function (m) { return posterCard(m, { rate: true }); }))]));
    // Released titles first (in the order they were added), then upcoming ones, soonest release first.
    mine = mine.filter(released).concat(mine.filter(function (m) { return !released(m); })
      .sort(function (a, b) { return (a.data.releaseDate || '9999').localeCompare(b.data.releaseDate || '9999'); }));
    var WLF = [['all', 'All'], ['ott', 'OTT'], ['theatres', 'In Theatres'], ['soon', 'Coming Soon']];
    var wlCount = { all: mine.length, ott: 0, theatres: 0, soon: 0 };
    mine.forEach(function (m) { var k = wlKind(m); if (k) wlCount[k]++; });
    var wlf = S.wlFilter && wlCount[S.wlFilter] ? S.wlFilter : 'all';
    var shownWl = wlf === 'all' ? mine : mine.filter(function (m) { return wlKind(m) === wlf; });
    var wlChips = mine.length ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter my watchlist', style: 'margin:-2px 0 14px' }, WLF.filter(function (x) { return x[0] === 'all' || wlCount[x[0]]; }).map(function (x) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(wlf === x[0]), text: x[1] + ' (' + wlCount[x[0]] + ')', on: { click: function () { var y = window.scrollY; S.wlFilter = x[0]; drawList(); window.scrollTo(0, y); } } });
    })) : null;
    jumps.push(['ml-watchlist', 'My Watchlist', mine.length]);
    w.appendChild(h('section', { class: 'card mlsec', id: 'ml-watchlist' }, [h('h2', { text: 'My Watchlist (' + mine.length + ')' }), wlChips,
      mine.length ? h('div', { class: 'grid-posters' }, shownWl.map(function (m) {
        // Watch now for released titles out of theatres with a streaming link; Book tickets for theatre titles (incl. advance booking) with a booking link.
        var th = m.data.section === 'In theatres' || m.data.section === 'Coming soon';
        var o = released(m) ? { stream: !th, book: th, wlVerdict: true } : { dateBadge: true, upRowOnly: true };
        return posterCard(m, o);
      })) : h('div', { class: 'note', text: 'Nothing yet. Tap + on any poster to add it.' })]));
    var rem = (S.mine.reminders || []).map(function (id) { return S.byId[id]; }).filter(Boolean).sort(function (a, b) { return (a.data.releaseDate || '').localeCompare(b.data.releaseDate || ''); });
    jumps.push(['ml-reminders', 'Release reminders', rem.length]);
    w.appendChild(h('section', { class: 'card mlsec', id: 'ml-reminders' }, [h('h2', { text: 'Release reminders (' + rem.length + ')' }),
      rem.length ? h('div', { class: 'grid-posters' }, rem.map(function (m) {
        // The Coming soon icons (Trailer, Remind me, Not for me; Tickets first when bookings open), as in My Watchlist.
        return posterCard(m, { dateBadge: true, upRowOnly: true, upRowAll: true });
      })) : h('div', { class: 'note', text: 'Tap Remind me on anything coming soon to get a nudge on release day.' })]));
    // Titles you said you've seen but haven't rated yet (newest first). One you rate shows its verdict for a moment, then
    // leaves the section (it is in Your verdicts below).
    var fl = S.qvFlash, justNow = function (id) { return fl && fl.id === id && Date.now() - fl.t < 1600; };
    var seenNR = (S.mine.seen || []).slice().reverse().map(function (id) { return S.byId[id]; })
      .filter(function (m) { return m && released(m) && (!myVerdict(m.id) || justNow(m.id)) && fuIds.indexOf(m.id) === -1; });
    if (seenNR.length) jumps.push(['ml-seennr', 'Seen and Not Rated', seenNR.filter(function (m) { return !myVerdict(m.id); }).length]);
    if (seenNR.length) w.appendChild(h('section', { class: 'card mlsec', id: 'ml-seennr' }, [h('h2', { text: 'Seen and Not Rated (' + seenNR.filter(function (m) { return !myVerdict(m.id); }).length + ')' }),
      h('div', { class: 'note', style: 'margin:-4px 0 14px', text: 'You said you\u2019ve seen these. One tap each to give your verdict.' }),
      h('div', { class: 'grid-posters' }, seenNR.map(function (m) { return posterCard(m, { seenRate: true }); }))]));
    // Your verdicts: most recently rated first (titles rated before rating dates were kept follow, newest release first),
    // with chips to show one verdict.
    var vmap = S.verdicts[S.uid] ? (S.verdicts[S.uid].v || {}) : {}, rAt = S.ratedAt || {};
    var myV = Object.keys(vmap).filter(function (id) { return S.byId[id]; });
    myV.sort(function (a, b) {
      var ta = rAt[a] || '', tb = rAt[b] || '';
      if (ta || tb) return tb.localeCompare(ta);
      return String(S.byId[b].data.releaseDate || '').localeCompare(String(S.byId[a].data.releaseDate || ''));
    });
    var VF = [['all', 'All'], ['a', 'Must watch'], ['b', 'Liked it'], ['c', 'Meh']], vCount = { all: myV.length, a: 0, b: 0, c: 0 };
    myV.forEach(function (id) { if (vCount[vmap[id]] != null) vCount[vmap[id]]++; });
    var vf = S.vFilter && vCount[S.vFilter] ? S.vFilter : 'all';
    var shownV = vf === 'all' ? myV : myV.filter(function (id) { return vmap[id] === vf; });
    var vChips = myV.length ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter your verdicts', style: 'margin:-2px 0 14px' }, VF.filter(function (x) { return x[0] === 'all' || vCount[x[0]]; }).map(function (x) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(vf === x[0]), text: x[1] + ' (' + vCount[x[0]] + ')', on: { click: function () { var y = window.scrollY; S.vFilter = x[0]; drawList(); window.scrollTo(0, y); } } });
    })) : null;
    jumps.push(['ml-verdicts', 'Your verdicts', myV.length]);
    w.appendChild(h('section', { class: 'card mlsec', id: 'ml-verdicts' }, [h('h2', { text: 'Your verdicts (' + myV.length + ')' }), vChips,
      myV.length ? h('div', { class: 'grid-posters' }, shownV.map(function (id) { return posterCard(S.byId[id], { wlVerdict: true }); }))
        : h('div', { class: 'note', text: 'You haven’t rated anything yet.' })]));
    // Your reviews (newest first) and the titles you rated but haven't reviewed (most recently rated first). Both wait for
    // the reviews to load, so an empty list never shows while they are still coming in.
    if (S.reviewsIn) {
      var rvItems = (S.reviews[S.uid] || {}).items || {};
      var myRv = Object.keys(rvItems).filter(function (id) { return S.byId[id] && rvItems[id] && rvItems[id].text; })
        .sort(function (a, b) { return String(rvItems[b].at || '').localeCompare(String(rvItems[a].at || '')); });
      jumps.push(['ml-reviews', 'Your reviews', myRv.length]);
      w.appendChild(h('section', { class: 'card mlsec', id: 'ml-reviews' }, [h('h2', { text: 'Your reviews (' + myRv.length + ')' }),
        myRv.length ? h('div', { class: 'grid-posters' }, myRv.map(function (id) { return posterCard(S.byId[id], { wlVerdict: true }); }))
          : h('div', { class: 'note', text: 'You haven’t written a review yet. Open a title you’ve rated and tell people why.' })]));
      var noRv = unreviewedList(false);
      if (noRv.length) {
        jumps.push(['ml-norev', 'Rated & Not Reviewed', noRv.length]);
        w.appendChild(h('section', { class: 'card mlsec', id: 'ml-norev' }, [h('h2', { text: 'Rated & Not Reviewed (' + noRv.length + ')' }),
          h('div', { class: 'note', style: 'margin:-4px 0 14px', text: 'You gave these a verdict. Open one to say why.' }),
          h('div', { class: 'grid-posters' }, noRv.map(function (m) { return posterCard(m, { wlVerdict: true }); }))]));
      }
    }
    // Not for me: the titles you asked us not to suggest, folded by default. Tap ⊘ on one to bring it back.
    var nopeIds = tnNope().filter(function (id, i, a) { return S.byId[id] && a.indexOf(id) === i; }).reverse();
    if (nopeIds.length) jumps.push(['ml-nfm', 'Not for me', nopeIds.length]);
    if (nopeIds.length) w.appendChild(h('section', { class: 'card nfmsec mlsec', id: 'ml-nfm' }, [
      h('div', { class: 'nfmh' }, [
        h('div', {}, [h('h2', { text: 'Not for me (' + nopeIds.length + ')', style: 'margin:0' }),
          h('div', { class: 'note', style: 'margin-top:4px', text: 'Titles you asked us not to suggest. Tap \u2298 on one to bring it back.' })]),
        h('button', { type: 'button', class: 'chip', 'aria-expanded': String(!!S.nopeOpen), text: S.nopeOpen ? 'Hide' : 'Show', on: { click: function () { var y = window.scrollY; S.nopeOpen = !S.nopeOpen; drawList(); window.scrollTo(0, y); } } })]),
      S.nopeOpen ? h('div', { class: 'grid-posters', style: 'margin-top:16px' }, nopeIds.map(function (id) { return posterCard(S.byId[id], { nopeOnly: true }); })) : null]));

    drawListJump(jump, jumps);
    // People you follow and Find people are hidden until following is ready; set SHOW_PEOPLE to true to bring them back.
    var SHOW_PEOPLE = false;
    if (!SHOW_PEOPLE) return;
    // following
    var fol = S.mine.following;
    var people = h('section', { class: 'card' }, [h('h2', { text: 'People you follow (' + fol.length + ')' }),
      h('div', { class: 'note', text: 'Your Peer Score on a title appears once 3 people you follow have rated it.' })]);
    if (fol.length) people.appendChild(h('div', { class: 'people' }, fol.map(function (u) { return personRow(u); })));
    w.appendChild(people);

    var known = {}; Object.keys(S.verdicts).concat(Object.keys(S.reviews)).forEach(function (u) { if (u !== S.uid && !following(u)) known[u] = 1; });
    var sug = Object.keys(known);
    var findBox = h('section', { class: 'card' }, [h('h2', { text: 'Find people' })]);
    var q = h('input', { class: 'in', id: 'pq', type: 'search', placeholder: 'Search colleagues by name', autocomplete: 'off' });
    q.value = S.peopleQuery;
    var hits = h('div', { class: 'people' });
    function drawHits() {
      hits.innerHTML = '';
      var list = S.peopleHits.filter(function (p) { return !p.isMe; });
      if (S.peopleQuery && !list.length) hits.appendChild(h('div', { class: 'note', text: 'No matches.' }));
      list.forEach(function (p) { hits.appendChild(personRow(p.id)); });
      fillNames();
    }
    q.addEventListener('input', function () { S.peopleQuery = q.value; if (!S.user) return; S.user.search(q.value).then(function (r) { S.peopleHits = r || []; drawHits(); }); });
    q.addEventListener('focus', function () { if (S.user && !q.value) S.user.search('').then(function (r) { S.peopleHits = r || []; drawHits(); }); });
    findBox.appendChild(h('label', { class: 'sr', for: 'pq', text: 'Search people' }));
    findBox.appendChild(q); findBox.appendChild(hits);
    if (sug.length) { findBox.appendChild(h('h3', { text: 'People rating titles here' })); findBox.appendChild(h('div', { class: 'people' }, sug.map(function (u) { return personRow(u); }))); }
    w.appendChild(findBox);
    drawHits();
  }
  // My List jump bar: a chip per section (with its count); the chip of the section you're reading is lit as you scroll.
  function drawListJump(bar, jumps) {
    if (jumps.length < 2) { bar.remove(); return; }
    var chips = {};
    jumps.forEach(function (j) {
      chips[j[0]] = h('a', { class: 'chip', href: '#' + j[0], 'aria-current': 'false', on: { click: function (e) {
        e.preventDefault();
        var go2 = function () { var el = $(j[0]); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
        if (j[0] === 'ml-nfm' && !S.nopeOpen) { S.nopeOpen = true; drawList(); setTimeout(go2, 30); } else go2();
      } } }, [j[1], h('span', { class: 'mlcnt', text: String(j[2]) })]);
      bar.appendChild(chips[j[0]]);
    });
    if (!('IntersectionObserver' in window)) return;
    var vis = {};
    S.mlObs = new IntersectionObserver(function (es) {
      es.forEach(function (e) { vis[e.target.id] = e.isIntersecting; });
      var cur = jumps.map(function (j) { return j[0]; }).filter(function (id) { return vis[id]; })[0];
      Object.keys(chips).forEach(function (id) { chips[id].setAttribute('aria-current', String(id === cur)); });
    }, { rootMargin: '-80px 0px -55% 0px' });
    jumps.forEach(function (j) { var el = $(j[0]); if (el) S.mlObs.observe(el); });
  }
  function personRow(u) {
    var nV = S.verdicts[u] ? Object.keys(S.verdicts[u].v || {}).filter(function (k) { return k.indexOf('#') === -1; }).length : 0;
    return h('div', { class: 'person' }, [avatarEl(u, 38), h('span', { class: 'nmx' }, [personEl(u), h('div', { class: 'note', text: nV + (nV === 1 ? ' verdict' : ' verdicts') })]),
      h('button', { type: 'button', class: 'btn small', 'aria-pressed': String(following(u)), text: following(u) ? 'Following' : 'Follow', on: { click: function () { toggleFollow(u); } } })]);
  }

  // ---------- search ----------
  var sq = $('sq'), res = $('results');
  // ---------- searches that found nothing (Firestore "searchMisses", read in Admin › Home page › Genres) ----------
  // Only the text that was typed, where (top bar or Browse) and when: no account, no address. Logged once the person
  // has stopped typing for 2 seconds and the whole catalogue is in, at most once per text per visit.
  var missSeen = {}, missTimer = null;
  function logMiss(text, where) {
    clearTimeout(missTimer);
    var q = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (q.length < 3 || q.length > 60 || missSeen[q] || S.canEdit) return;
    missTimer = setTimeout(function () {
      if (!S.loaded || S.partial || missSeen[q]) return;
      missSeen[q] = 1;
      var id = 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      if (window.__reelStartFirebase) window.__reelStartFirebase();
      (S.db ? Promise.resolve(S.db) : window.claude.use('db')).then(function (db) {
        if (db) return db.doc('searchMisses/' + id).set({ q: q, where: where, at: new Date().toISOString() });
      }).catch(function () {});
    }, 2000);
  }
  function stopMiss() { clearTimeout(missTimer); }

  // ---------- search by genre phrase ----------
  // "courtroom drama", "rom-com in tamil", "heist movies on netflix": a language or a streaming service in the text
  // narrows the list, and what is left is matched to a genre by its name or one of its phrases (js/genres.js PHRASES).
  var LANG_ALIAS = { bollywood: 'Hindi', kollywood: 'Tamil', mollywood: 'Malayalam', sandalwood: 'Kannada', tollywood: 'Telugu', bangla: 'Bengali', oriya: 'Odia', ollywood: 'Odia', pollywood: 'Punjabi' };
  // The genres, language and service a search text asks for, or null when it names no genre.
  // One title against a parsed search: its genre (none for a bare "hindi dubbed"), then the language (a dubbed one when asked) and service.
  function qgMatch(qg, d, lo) {
    if (qg.genres.length ? !qg.genres.some(function (g) { return genreHas(d, g); }) : (lo || !qg.dub)) return false;
    if (lo) return true;
    if (qg.lang && (qg.dub ? dubLangs(d) : langsOf(d)).indexOf(qg.lang) === -1) return false;
    return !qg.ott || ottsOf(d).indexOf(qg.ott) !== -1;
  }
  function parseGenreQuery(text, langOnlyOk) {
    if (!GEN.match) return null;
    var t = ' ' + String(text || '').toLowerCase() + ' ', lang = '', ott = '';
    if (!S._langWords || S._langWords.n !== S.movies.length) {
      var lw = {}; S.movies.forEach(function (m) { langsOf(m.data).forEach(function (l) { if (/^[a-z ]+$/i.test(l)) lw[l.toLowerCase()] = l; }); });
      Object.keys(LANG_ALIAS).forEach(function (a) { lw[a] = LANG_ALIAS[a]; });
      S._langWords = { n: S.movies.length, map: lw };
    }
    var langs = S._langWords.map;
    // "hindi dubbed", "dubbed in hindi", "hindi dub": only the films dubbed into that language.
    var dub = /\s(dubbed|dubs?)(?=[^a-z])/.test(t);
    if (dub) t = t.replace(/\sdubbed in(?=[^a-z])|\s(dubbed|dubs?)(?=[^a-z])/g, ' ');
    Object.keys(langs).forEach(function (w) { if (lang) return; var re = new RegExp('[^a-z]' + w.replace(/[^a-z]/g, '.') + '(-language)?[^a-z]'); if (re.test(t)) { lang = langs[w]; t = t.replace(re, ' '); } });
    OTTS.some(function (o) { var re = new RegExp('(^|[^a-z])(?:' + o[2].source + ')(?=[^a-z]|$)', 'i'); if (re.test(t)) { ott = o[0]; t = t.replace(re, ' '); return true; } return false; });
    var gs = GEN.match(t, 2);
    // A bare language ("hindi movies", "telugu films"): its language page. Search box only, so Browse keeps matching titles by name.
    if (!gs.length && langOnlyOk && lang && !dub && !t.replace(/(^|[^a-z])(movies?|films?|cinema|in|language|latest|new|best|top|list|series|shows?|web)(?=[^a-z])/g, ' ').replace(/[^a-z]/g, '')) return { genres: [], lang: lang, ott: ott, dub: false, only: true };
    if (!gs.length && !(dub && lang)) return null;
    return { genres: gs, lang: lang, ott: ott, dub: !!(dub && lang) };
  }
  function genreQuery(text) {
    var p = parseGenreQuery(text, true);
    if (!p) return null;
    var gs = p.genres, lang = p.lang, ott = p.ott;
    if (p.only) { var ol = S.movies.filter(function (m) { return !isTv(m) && langsOf(m.data).indexOf(lang) !== -1 && (!ott || ottsOf(m.data).indexOf(ott) !== -1); }); return ol.length ? [{ g: '', lang: lang, ott: ott, dub: false, only: true, list: ol }] : []; }
    // A bare "hindi dubbed": the dubbed films of that language.
    if (!gs.length) { var dl = S.movies.filter(function (m) { return qgMatch(p, m.data, false); }); return dl.length ? [{ g: '', lang: lang, ott: ott, dub: true, list: dl }] : []; }
    return gs.map(function (g) {
      var list = S.movies.filter(function (m) { return qgMatch({ genres: [g], lang: lang, ott: ott, dub: p.dub }, m.data, false); });
      // Nothing in that language or on that service: offer the whole genre rather than nothing.
      if (!list.length && (lang || ott)) return { g: g, lang: '', ott: '', dub: false, list: S.movies.filter(function (m) { return genreHas(m.data, g); }) };
      return { g: g, lang: lang, ott: ott, dub: p.dub, list: list };
    }).filter(function (x) { return x.list.length; });
  }
  function drawResults() {
    var q = sq.value.trim().toLowerCase(); res.innerHTML = '';
    if (!q) { res.hidden = true; return; }
    var gq = genreQuery(sq.value) || [], titlesLbl = false;
    var hit = S.movies.filter(function (m) { var d = m.data; return [d.title, d.subtitle, d.director, (d.cast || []).map(function (c) { return c.name; }).join(' ')].join(' ').toLowerCase().indexOf(q) !== -1; }).slice(0, 8);
    var idx = allPeopleIndex(), ppl = Object.keys(idx).map(function (k) { return idx[k]; }).filter(function (p) { var st = S.people[p.slug]; return (p.name + ' ' + ((st && st.aka) || []).join(' ')).toLowerCase().indexOf(q) !== -1; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 4);
    res.classList.add('presults');
    if (gq.length) {
      res.appendChild(h('div', { class: 'lbl', text: gq.length > 1 ? 'Genres' : gq[0].g ? 'Genre' : gq[0].only ? 'Language' : 'Dubbed' }));
      gq.forEach(function (x) {
        var n = x.list.length, where = (x.lang ? ' in ' + x.lang : '') + (x.ott ? ' on ' + ottName(x.ott) : '');
        res.appendChild(h('a', { href: x.only ? (!x.ott && x.list.filter(function (m) { return origLangs(m.data).indexOf(x.lang) !== -1; }).length >= 5 ? '/' + x.lang.toLowerCase().replace(/[^a-z]+/g, '') + '-movies' : browseHref({ status: 'All', lang: x.lang, ott: x.ott }, 1)) : x.dub ? browseHref({ status: 'All', q: sq.value }, 1) : browseHref({ status: 'All', genre: x.g, lang: x.lang, ott: x.ott }, 1), class: 'gres', on: { click: function () { sq.value = ''; res.hidden = true; } } }, [
          h('span', { class: 'thumb gthumb', 'aria-hidden': 'true', text: (x.g || x.lang).charAt(0) }),
          h('span', {}, [h('div', { style: 'font-weight:600;font-size:14px', text: x.g ? x.g + (x.dub ? ' dubbed in ' + x.lang : where) + (x.dub && x.ott ? ' on ' + ottName(x.ott) : '') : x.only ? x.lang + ' movies' + (x.ott ? ' on ' + ottName(x.ott) : '') : x.lang + '-dubbed films' + (x.ott ? ' on ' + ottName(x.ott) : '') }), h('div', { class: 'note', text: seeN() ? 'See all ' + n.toLocaleString('en-IN') + (n === 1 ? ' title' : ' titles') : 'See all titles' })])]));
      });
      // With no title or person matching the text itself, show the genre's newest titles.
      if (!hit.length && !ppl.length) {
        var seen = {};
        hit = [].concat.apply([], gq.map(function (x) { return x.list; })).filter(function (m) { if (seen[m.id]) return false; seen[m.id] = 1; return true; })
          .sort(function (a, b) { return String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); });
        var today = new Date().toISOString().slice(0, 10), out = hit.filter(function (m) { return (m.data.releaseDate || '') <= today; });
        hit = out.slice(0, 6);
        if (hit.length) { res.appendChild(h('div', { class: 'lbl', text: 'Titles' })); titlesLbl = true; }
      }
    }
    if (!hit.length && !ppl.length && !gq.length) logMiss(sq.value, 'top'); else stopMiss();
    if (!hit.length && !ppl.length && !gq.length) {
      var said = sq.value.trim();
      res.appendChild(h('div', { class: 'note', style: 'padding:10px 10px 4px', text: 'No titles or people match.' }));
      res.appendChild(h('button', { type: 'button', class: 'linkbtn fbmiss', text: 'Can\u2019t find it? Tell us and we\u2019ll add it', on: { click: function () { res.hidden = true; openFeedback({ type: 'add', q: said }); } } }));
    }
    if (ppl.length) {
      res.appendChild(h('div', { class: 'lbl', text: 'People' }));
      ppl.forEach(function (p) {
        var ph = personPhotoUrl(p.name);
        res.appendChild(h('a', { href: '/person/' + p.slug, on: { click: function () { sq.value = ''; res.hidden = true; } } }, [
          ph ? h('img', { src: ph, alt: '', style: 'width:40px;height:40px;border-radius:50%;object-fit:cover;object-position:center top;flex:0 0 auto' }) : h('span', { class: 'thumb', style: 'width:40px;height:40px;border-radius:50%;font-weight:700;color:var(--text)', text: initials(p.name) }),
          h('span', {}, [h('div', { style: 'font-weight:600;font-size:14px', text: p.name }), h('div', { class: 'note', text: seeN() ? p.n + (p.n === 1 ? ' title' : ' titles') : '' })])]));
      });
      if (hit.length) res.appendChild(h('div', { class: 'lbl', text: 'Titles' }));
    } else if (gq.length && hit.length && !titlesLbl) res.appendChild(h('div', { class: 'lbl', text: 'Titles' }));
    hit.forEach(function (m) { res.appendChild(h('a', { href: movieUrl(m), on: { click: function () { sq.value = ''; res.hidden = true; } } }, [h('span', { class: 'thumb art', style: art(m, 'poster', 120) }), h('span', {}, [h('div', { style: 'font-weight:600;font-size:14px', text: m.data.title }), h('div', { class: 'note', text: m.data.section + ' · ' + fmtDate(m.data.releaseDate) })])])); });
    res.hidden = false;
  }
  sq.addEventListener('focus', function () { if (S.kickOlder) S.kickOlder(); });
  // × on the open search box: clear it, hide the results and close the box (it stays shut until the pointer leaves or it is
  // opened again, so a mouse still over it doesn't reopen it at once).
  (function () {
    var x = $('sqx'), box = sq.closest('.search');
    if (!x || !box) return;
    x.addEventListener('mousedown', function (e) { e.preventDefault(); });
    x.addEventListener('click', function () {
      clearTimeout(sqTmr); stopMiss(); sq.value = ''; drawResults(); box.classList.add('shut');
      if (document.activeElement && box.contains(document.activeElement)) document.activeElement.blur();
    });
    box.addEventListener('mouseleave', function () { box.classList.remove('shut'); });
    sq.addEventListener('focus', function () { box.classList.remove('shut'); });
  })();
  // Search once typing pauses, not on every letter (the full title and people scan is heavy on phones).
  var sqTmr = null, sqComp = false;
  sq.addEventListener('compositionstart', function () { sqComp = true; });
  sq.addEventListener('compositionend', function () { sqComp = false; clearTimeout(sqTmr); sqTmr = setTimeout(drawResults, 250); });
  sq.addEventListener('input', function () { clearTimeout(sqTmr); if (!sq.value.trim()) { drawResults(); return; } if (sqComp) return; sqTmr = setTimeout(drawResults, 250); });
  sq.addEventListener('keydown', function (e) { if (e.key === 'Escape') { clearTimeout(sqTmr); sq.value = ''; drawResults(); } if (e.key === 'Enter') { clearTimeout(sqTmr); if (sq.value.trim()) trk('search', { search_term: sq.value.trim().slice(0, 60), where: 'top_bar' }); drawResults(); var a = res.querySelector('a'); if (a) { go(a.getAttribute('href')); sq.value = ''; drawResults(); } } });
  document.addEventListener('click', function (e) { if (!e.target.closest('.navr')) res.hidden = true; });

  // ---------- admin ----------
  // The admin screen's markup lives in a <template> and its code in /app/admin.js, so public pages carry neither.
  // Its styles are in /app/admin.css, loaded with it (public pages carry neither).
  var adminCss = null;
  function loadAdminCss() {
    if (adminCss) return adminCss;
    adminCss = new Promise(function (res) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/app/admin.css';
      l.onload = l.onerror = function () { res(); }; document.head.appendChild(l);
    });
    return adminCss;
  }
  function adminDom() {
    loadAdminCss();
    var t = $('adminTpl'); if (t) { t.parentNode.appendChild(t.content); t.remove(); }
  }
  function loadAdminCode(done) {
    if (window.ReelAdmin) return loadAdminCss().then(done);
    var sc = document.createElement('script'); sc.src = '/app/admin.js';
    sc.onload = function () { loadAdminCss().then(done); }; sc.onerror = function () { S.adminStarted = false; toast('Couldn’t load the admin tools. Reload to retry.'); };
    document.head.appendChild(sc);
  }
  function startAdmin() {
    adminDom();
    if (S.adminApi) { S.adminApi.route(S.adminSub); return; }
    if (S.adminStarted || !S.db) return;
    if (!S.canEdit) { $('editPage').hidden = false; $('titlesPage').hidden = true; $('main').innerHTML = ''; $('main').appendChild(h('div', { class: 'empty', text: 'Admin is for editors. Sign in with an admin account.' })); return; }
    S.adminStarted = true;
    loadAdminCode(function () {
      S.adminApi = window.ReelAdmin({ db: S.db, assets: S.assets, canWrite: true, sub: S.adminSub, go: go });
    });
  }

  // ---------- connect ----------
  parseRoute();
  var timer = setTimeout(function () { if (!S.loaded) { S.loadMsg = 'Can’t reach the catalogue yet. Check your connection.'; render(true); } }, 10000);
  // ---------- catalogue ----------
  // Titles and people come from /catalogue.json, written at each deploy and served from the CDN (no database reads).
  // On top of it we subscribe only to records changed since that file was built, plus a short list of deletions,
  // so admin edits still show up live. If the file can't be loaded we fall back to reading everything from Firestore.
  // Now playing (set in the admin panel): theatres | out | ott | direct. It decides a film's home page section, and
  // a film marked theatres or out moves to ott once its OTT Release Date has passed. Same rule in scripts/build.mjs
  // and app/admin.js. TV shows keep their section; for them it is a label only.
  var NP_LABEL = { theatres: 'Theatres only', out: 'Out of theatres', ott: 'Now on OTT', direct: 'Direct to OTT' };
  function npToday() { var t = new Date(); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); }
  // A film marked theatres counts as out of theatres a set time after release: 8 weeks for big films
  // (box office of ₹50 crore or more India nett), 4 weeks for the rest. Same rule in scripts/build.mjs, app/main.js
  // and app/admin.js.
  function theatreRunOver(d, today) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate || '')) return false;
    var big = parseFloat(d.boNett) >= 50, t = new Date(d.releaseDate + 'T00:00:00Z');
    t.setUTCDate(t.getUTCDate() + (big ? 56 : 28));
    return t.toISOString().slice(0, 10) <= today;
  }
  function nowPlayingOf(d, today) {
    var np = d.nowPlaying || ''; today = today || npToday();
    if (np === 'theatres' && theatreRunOver(d, today)) np = 'out';
    if ((np === 'theatres' || np === 'out') && d.ottReleaseDate && d.ottReleaseDate <= today) np = 'ott';
    return NP_LABEL[np] ? np : '';
  }
  function npSection(d, today) {
    var np = nowPlayingOf(d, today); today = today || npToday();
    if (!np || d.section === 'TV shows') return d.section;
    if (d.releaseDate && d.releaseDate > today) return 'Coming soon';
    if (np === 'theatres') return 'In theatres';
    if (np === 'out') return 'Older releases';
    // On OTT while recent (streaming for under a year); after that it is an older release that streams.
    var from = d.ottReleaseDate || d.releaseDate || '', ago = new Date(); ago.setFullYear(ago.getFullYear() - 1);
    return !from || from >= ago.toISOString().slice(0, 10) ? 'On OTT' : 'Older releases';
  }
  // Coming soon titles with no Now playing set move to In theatres on their release date (same rule in scripts/build.mjs and app/admin.js).
  function outToday(d, today) { return !d.nowPlaying && d.section === 'Coming soon' && /^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate || '') && d.releaseDate <= (today || npToday()); }
  function fixSection(d) {
    if (d.section === 'Releasing this week') { d = clone(d); d.section = 'In theatres'; }
    if (d.nowPlaying) { var s2 = npSection(d); if (s2 !== d.section) { d = clone(d); d.section = s2; } }
    if (outToday(d)) { d = clone(d); d.section = 'In theatres'; }
    return d;
  }
  // Unpublished titles (published === false) are left out of every list, search and page for visitors.
  // Admins can still open their pages as a preview (findMovie looks in S.hidden for them).
  function setMovies(list) {
    S.hidden = {};
    S.movies = list.map(function (m) { return { id: m.id, data: fixSection(m.data) }; })
      .filter(function (m) { if (m.data.published === false) { S.hidden[m.id] = m; return false; } return true; })
      .sort(function (a, b) { return (+a.data.order || 0) - (+b.data.order || 0); });
    S.byId = {}; S.movies.forEach(function (m) { S.byId[m.id] = m; });
    S.hasCat = true; syncLoaded(); render();
  }
  function loadAllFromFirestore(db) {
    if (loadAllFromFirestore.on) return; loadAllFromFirestore.on = 1;
    db.collection('movies').orderBy('order').onSnapshot(function (snap) {
      if (!snap.metadata.fromCache) clearTimeout(timer);
      setMovies(snap.docs.map(function (s) { return { id: s.id, data: s.data() }; }));
    }, function () { clearTimeout(timer); S.hasCat = true; S.partial = false; S.loaded = true; S.loadMsg = 'Lost connection to the catalogue. Reload to retry.'; render(true); });
    db.collection('people').onSnapshot(function (snap) {
      var o = {}; snap.docs.forEach(function (d) { o[d.id] = d.data(); }); S.people = o; if (S.route === 'title' || S.route === 'person' || S.route === 'people') render();
    }, function () {});
  }
  function getJson(u) { return window.fetch(u).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }); }
  // Firebase loads after the page has settled (js/firebase-adapter.js); anything that needs the database waits here for it.
  var dbWait = [];
  function whenDb(fn) { if (S.db) fn(S.db); else dbWait.push(fn); }
  // ...and when the page can't do without it (the catalogue files failed), it starts Firebase now.
  function needDb(fn) { whenDb(fn); if (!S.db && window.__reelStartFirebase) window.__reelStartFirebase(); }
  // Runs fn on the visitor's first tap, key or scroll, or a few seconds after the page has loaded, whichever is first.
  function whenSettled(fn) {
    var done = false, evs = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel'];
    function run() { if (done) return; done = true; evs.forEach(function (ev) { window.removeEventListener(ev, run, true); }); fn(); }
    evs.forEach(function (ev) { window.addEventListener(ev, run, { capture: true, passive: true }); });
    function later() { setTimeout(function () { if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 2000 }); else run(); }, 5000); }
    if (document.readyState === 'complete') later(); else window.addEventListener('load', later);
  }
  // The page's own seed (title pages): the title, the titles in its rows, its people and their verdicts, written by the build.
  function readSeed() {
    var el = document.getElementById('rs-seed'); if (!el) return null;
    try { var x = JSON.parse(el.textContent); return x && Array.isArray(x.movies) && x.movies.length && x.builtAt ? x : null; } catch (e) { return null; }
  }
  // The catalogue comes in two parts: a small core (every section except Older releases, plus people) that the home page
  // needs first, and the much larger Older releases part, fetched right after the home page has drawn (or at once on
  // any other page). Pages built before the split only know the single full file.
  // A title page with a seed draws from it at once and fetches the catalogue once the page has settled.
  // Live changes (admin edits since the file was built) are followed once Firebase is in.
  function loadCatalogue() {
    var split = !!(window.RS_CAT_CORE && window.RS_CAT_OLD && window.fetch), olderP = null;
    function older() { if (!olderP) olderP = getJson(window.RS_CAT_OLD); return olderP; }
    function core() {
      return !window.fetch ? Promise.reject() : split ? getJson(window.RS_CAT_CORE)
        : (window.RS_CAT ? getJson(window.RS_CAT) : window.fetch('/catalogue.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('catalogue ' + r.status); return r.json(); }));
    }
    var base = {}, baseP = {}, dm = {}, dp = {}, goneM = {}, goneP = {}, tomb = { movies: {}, people: {} }, builtAt = null, live = false, seeded = false;
    function dead(kind, id, d) { var t = tomb[kind][id]; return !!t && (!d || !d.updatedAt || t > d.updatedAt); }
    // A record edited since the build replaces the built one. The build fills a few empty fields from content/*.json
    // (story, runtime, certificate); keep those when the edited record has them empty, so the Story section does not
    // fall back to the generated About text. A cut-down built story keeps _part so the title page fetches the full one.
    function withBuilt(d, b) {
      if (!d || !b) return d;
      var fill = null;
      ['synopsis', 'runtime', 'certificate'].forEach(function (f) { if (!String(d[f] || '').trim() && String(b[f] || '').trim()) { fill = fill || {}; fill[f] = b[f]; } });
      if (!fill) return d;
      if (fill.synopsis && b._part) fill._part = 1;
      return Object.assign({}, d, fill);
    }
    function apply() {
      var out = [];
      Object.keys(base).forEach(function (id) { if (!(id in dm) && !goneM[id] && !dead('movies', id, base[id])) out.push({ id: id, data: base[id] }); });
      Object.keys(dm).forEach(function (id) { if (!dead('movies', id, dm[id])) out.push({ id: id, data: withBuilt(dm[id], base[id]) }); });
      var ppl = {};
      Object.keys(baseP).forEach(function (id) { if (!goneP[id] && !dead('people', id, baseP[id])) ppl[id] = baseP[id]; });
      Object.keys(dp).forEach(function (id) { if (!dead('people', id, dp[id])) ppl[id] = dp[id]; });
      S.people = ppl; setMovies(out);
      // Setup's film pool was built from the core catalogue; rebuild it once the older films (most of the well-known ones) have arrived.
      if (S.ts && !S.partial && !S.ts.rebuilt && S.ts.step === 0 && S.ts.redraw) { S.ts.rebuilt = 1; var kept = S.ts.shown; tsBuildPool(); if (kept && (S.ts.log || []).length) S.ts.shown = kept; else S.ts.redraw(); }
    }
    function track(store, gone) {
      return function (snap) {
        snap.docChanges().forEach(function (c) {
          // A record leaves this query only when it is deleted (updatedAt never goes backwards).
          if (c.type === 'removed') { delete store[c.doc.id]; gone[c.doc.id] = 1; }
          else { store[c.doc.id] = c.doc.data(); delete gone[c.doc.id]; }
        });
        apply();
      };
    }
    function attachLive(db) {
      if (live || !builtAt) return; live = true;
      // An hour of overlap covers admins whose clocks run a little behind.
      var since = new Date(Date.parse(builtAt) - 3600 * 1000).toISOString();
      db.collection('movies').where('updatedAt', '>', since).onSnapshot(track(dm, goneM), function () {});
      db.collection('people').where('updatedAt', '>', since).onSnapshot(track(dp, goneP), function () {});
      db.doc('settings/deleted').onSnapshot(function (snap) {
        var d = snap.exists ? snap.data() : {}; tomb = { movies: {}, people: {} };
        ['movies', 'people'].forEach(function (k) { (d[k] || []).forEach(function (x) { if (x && x.id) tomb[k][x.id] = x.at || ''; }); });
        apply();
      }, function () {});
    }
    // A title marked _part (see scripts/build.mjs listData) gets its full record from its own page's seed, once.
    var fullP = {};
    S.loadFull = function (m) {
      if (!m || !m.data || !m.data._part || fullP[m.id] || !window.fetch) return;
      fullP[m.id] = window.fetch(movieUrl(m)).then(function (r) { if (!r.ok) throw new Error('page ' + r.status); return r.text(); }).then(function (html) {
        var mm = html.match(/<script type="application\/json" id="rs-seed"[^>]*>([\s\S]*?)<\/script>/), seed = mm && JSON.parse(mm[1]);
        var full = seed && (seed.movies || []).filter(function (x) { return x && x.id === m.id; })[0];
        if (!full || !full.data) throw new Error('no seed');
        base[m.id] = full.data;
        Object.keys(seed.people || {}).forEach(function (k) { if (!(k in baseP)) baseP[k] = seed.people[k]; });
        apply();
      }).catch(function () {
        // No seed to read: the database has the record (once Firebase is in).
        needDb(function (db) { db.doc('movies/' + m.id).get().then(function (snap) { if (snap.exists && !(m.id in dm)) { base[m.id] = snap.data(); apply(); } }).catch(function () {}); });
      });
    };
    function addOlder() {
      older().then(function (o) {
        (o && o.movies || []).forEach(function (m) { if (!(m.id in base)) base[m.id] = m.data; });
        S.partial = false; apply();
      }).catch(function () {
        getJson(window.RS_CAT || '/catalogue.json').then(function (full) {
          (full && full.movies || []).forEach(function (m) { if (!(m.id in base)) base[m.id] = m.data; });
          S.partial = false; apply();
        }).catch(function () { needDb(loadAllFromFirestore); });
      });
    }
    function gotCore(cat) {
      if (!cat || !Array.isArray(cat.movies) || !cat.builtAt) throw new Error('bad catalogue');
      clearTimeout(timer);
      S.partial = split;
      var wasSeeded = seeded; seeded = false; S.seedOnly = false;
      builtAt = cat.builtAt;
      cat.movies.forEach(function (m) { base[m.id] = m.data; });
      // The seed's people are a subset of the catalogue's; the catalogue's copy wins.
      baseP = Object.assign({}, baseP, cat.people || {});
      apply();
      if (split) {
        S.kickOlder = function () { S.kickOlder = null; addOlder(); };
        // The home page has all it needs in the core part. The rest (older films, ~0.9 MB) is fetched on the first
        // scroll, tap or key press, or when the visitor moves to another page or the search box.
        if (wasSeeded && S.seedKind === 'title') S.kickOlder();
        else if (S.route === 'home') {
          var kick = function () { ['scroll', 'pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { window.removeEventListener(ev, kick, true); }); if (S.kickOlder) S.kickOlder(); };
          ['scroll', 'pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { window.addEventListener(ev, kick, { capture: true, passive: true }); });
        } else if (S.route === 'title' && S.loaded) idleKick();
        else S.kickOlder();
      }
      whenDb(attachLive);
    }
    function fetchCore() { core().then(gotCore).catch(function () { needDb(loadAllFromFirestore); }); }
    var seedEl = document.getElementById('rs-seed'), seedKind = seedEl && seedEl.getAttribute('data-kind');
    var seed = (S.route === 'title' && seedKind !== 'home') || (S.route === 'home' && seedKind === 'home') ? readSeed() : null;
    if (seed && S.route === 'home') {
      // The home page's seed holds its featured titles: the hero draws from it while the catalogue loads (at once).
      seeded = true; builtAt = seed.builtAt; S.partial = true; S.seedOnly = true; S.seedKind = 'home';
      seed.movies.forEach(function (m) { if (m && m.id && m.data) base[m.id] = m.data; });
      if (seed.verdicts && !Object.keys(S.verdicts).length) S.verdicts = seed.verdicts;
      apply();
      // The catalogue is already on its way (low-priority preload behind the hero picture). It is asked for once the hero
      // picture is in (or after 1.2 s, or the page's load), not only at load, so the rows come sooner.
      var started = false, go = function () { if (!started) { started = true; fetchCore(); } };
      var himg = document.querySelector('.fh img, .fh .bg, #heroBox img');
      if (document.readyState === 'complete' || (himg && himg.complete)) go();
      else { window.addEventListener('load', go); setTimeout(go, 1200); if (himg) himg.addEventListener('load', go, { once: true }); }
    } else if (seed) {
      seeded = true; builtAt = seed.builtAt; S.partial = true; S.seedOnly = true; S.seedKind = 'title';
      seed.movies.forEach(function (m) { if (m && m.id && m.data) base[m.id] = m.data; });
      baseP = seed.people || {};
      if (seed.verdicts && !Object.keys(S.verdicts).length) S.verdicts = seed.verdicts;
      clearTimeout(timer);
      apply();
      whenDb(attachLive);
      // Moving to another page or the search box needs the whole catalogue now; otherwise it comes once the page has settled.
      S.kickOlder = function () { S.kickOlder = null; fetchCore(); };
      whenSettled(function () { if (S.kickOlder) S.kickOlder(); });
    } else {
      if (split && S.route !== 'home') older();
      fetchCore();
    }
  }

  // ---------- Follow people (actors, directors) and Taste setup ----------
  // Chips for step 2: [key, label, genre words they stand for (the words in a title's genre line)].
  var TASTE_CHIPS = [
    ['thrill', 'Edge-of-seat thrillers', ['thriller', 'mystery']], ['mass', 'Mass action', ['action', 'masala']],
    ['family', 'Family dramas', ['family', 'melodrama']], ['laugh', 'Laugh-out-loud comedy', ['comedy']],
    ['romance', 'Romance', ['romance', 'romantic']], ['horror', 'Horror', ['horror']],
    ['feel', 'Feel-good', ['family', 'musical', 'coming-of-age']], ['true', 'True stories', ['biopic', 'historical', 'social']],
    ['dark', 'Dark & gritty', ['crime', 'gangster', 'psychological']], ['spectacle', 'Big-screen spectacle', ['adventure', 'sci-fi', 'superhero', 'fantasy', 'war', 'period']],
    ['myth', 'Mythology', ['mythological', 'devotional']], ['cops', 'Crime & cops', ['crime', 'legal', 'spy', 'heist']],
    ['slow', 'Slow-burn', ['drama', 'psychological', 'mystery']], ['sports', 'Sports', ['sports']], ['anim', 'Animation', ['animated', 'animation']]
  ];
  // Setup shows these in two groups. Old saved keys (e.g. 'thrill', 'laugh') keep working through TASTE_CHIPS; the 4th item is the word used in the summary line.
  var TS_TOP = [['g_action', 'Action', ['action'], 'action'], ['g_thriller', 'Thriller', ['thriller'], 'thrillers'], ['g_comedy', 'Comedy', ['comedy'], 'comedy'], ['g_drama', 'Drama', ['drama'], 'drama'],
    ['romance', 'Romance', ['romance', 'romantic'], 'romance'], ['horror', 'Horror', ['horror'], 'horror'], ['g_family', 'Family', ['family'], 'family films'], ['g_crime', 'Crime', ['crime'], 'crime'],
    ['g_mystery', 'Mystery', ['mystery'], 'mysteries'], ['g_scifi', 'Sci-fi', ['sci-fi'], 'sci-fi'], ['g_fantasy', 'Fantasy', ['fantasy'], 'fantasy'], ['g_adventure', 'Adventure', ['adventure'], 'adventure'],
    ['anim', 'Animation', ['animated', 'animation'], 'animation'], ['g_bio', 'Biography', ['biopic'], 'biographies'], ['g_musical', 'Musical', ['musical'], 'musicals'], ['g_war', 'War', ['war'], 'war films'],
    ['sports', 'Sports', ['sports'], 'sports'], ['g_doc', 'Documentary', ['documentary'], 'documentaries']];
  var TS_FINE = [['mass', 'Mass action'], ['g_psych', 'Psychological thriller', ['psychological', 'thriller'], 'psychological thrillers'], ['g_heist', 'Heist', ['heist'], 'heist films'], ['g_court', 'Courtroom drama', ['legal'], 'courtroom dramas'],
    ['g_darkcom', 'Dark comedy', ['dark comedy', 'black comedy'], 'dark comedy'], ['g_romcom', 'Rom-com', ['romantic comedy', 'rom-com'], 'rom-coms'], ['g_coming', 'Coming-of-age', ['coming-of-age'], 'coming-of-age stories'],
    ['g_period', 'Period drama', ['period', 'historical'], 'period dramas'], ['myth', 'Mythology'], ['g_political', 'Political drama', ['political'], 'political dramas'], ['g_revenge', 'Revenge', ['revenge'], 'revenge stories'],
    ['slow', 'Slow-burn'], ['feel', 'Feel-good'], ['true', 'True stories'], ['cops', 'Crime & cops'], ['g_gangster', 'Gangster', ['gangster'], 'gangster films'], ['g_spy', 'Spy', ['spy'], 'spy films'],
    ['g_survival', 'Survival', ['survival'], 'survival stories'], ['g_super', 'Supernatural', ['supernatural'], 'supernatural stories'], ['g_satire', 'Satire', ['satire'], 'satire'], ['g_social', 'Social drama', ['social'], 'social dramas'],
    ['spectacle', 'Big-screen spectacle'], ['g_road', 'Buddy road trip', ['road movie', 'buddy'], 'road trips']];
  TS_TOP.concat(TS_FINE).forEach(function (c) { if (c[2] && !TASTE_CHIPS.some(function (x) { return x[0] === c[0]; })) TASTE_CHIPS.push([c[0], c[1], c[2], c[3]]); });
  function tasteWord(k) { var c = tasteChip(k), t = TS_TOP.concat(TS_FINE).filter(function (x) { return x[0] === k; })[0]; return (t && t[3]) || c[1].toLowerCase().replace('edge-of-seat ', '').replace('laugh-out-loud ', ''); }
  function tasteChip(k) { return TASTE_CHIPS.filter(function (c) { return c[0] === k; })[0]; }
  function isFaced(slug) { return (S.mine.faces || []).indexOf(slug) !== -1; }
  function faceName(slug) {
    var st = S.people[slug]; if (st && st.name) return st.name;
    for (var i = 0; i < S.movies.length; i++) { var c = (S.movies[i].data.cast || []).filter(function (x) { return x && personSlug(x.name) === slug; })[0]; if (c) return c.name; }
    return slug.replace(/-/g, ' ');
  }
  // Follow or unfollow an actor or director. Kept in your private list (profile.faces), apart from following reviewers.
  function toggleFace(slug) {
    if (!needUser()) return false;
    S.mine.faces = S.mine.faces || [];
    var i = S.mine.faces.indexOf(slug), nm = faceName(slug);
    if (i === -1) S.mine.faces.push(slug); else S.mine.faces.splice(i, 1);
    trk(i === -1 ? 'follow_person' : 'unfollow_person', { person: slug, source: S.route });
    saveMine(i === -1 ? 'Following ' + nm : 'Unfollowed ' + nm);
    return true;
  }
  // What taste setup and follows add to the taste model: genre words you love or skip, your languages, followed people.
  function tasteBias() {
    var t = S.taste || {}, g = {}, l = {}, p = {}, w = 0;
    (t.love || []).forEach(function (k) { var c = tasteChip(k); if (c) c[2].forEach(function (x) { g[x] = (g[x] || 0) + 1; }); if (c) w += 1; });
    (t.nope || []).forEach(function (k) { var c = tasteChip(k); if (c) c[2].forEach(function (x) { g[x] = (g[x] || 0) - 1.5; }); });
    (t.langs || []).forEach(function (x) { l[String(x).toLowerCase()] = 1; });
    (S.mine.faces || []).forEach(function (s) { p[s] = 1.5; w += 1.5; });
    return { g: g, l: l, p: p, w: w, sig: JSON.stringify([t.love, t.nope, t.langs, t.fmt, S.mine.faces]) };
  }
  // Picks from your answers: films and series you haven't rated, in your languages, each with the reason it was chosen.
  function tastePicks(n) {
    var t = S.taste || {}, faces = S.mine.faces || [];
    if (!S.uid || (!(t.love || []).length && !faces.length && !(t.langs || []).length)) return [];
    var vv = S.verdicts[S.uid] && S.verdicts[S.uid].v || {}, ck = tasteBias().sig + '|' + Object.keys(vv).length + '|' + S.movies.length + '|' + (S.mine.watchlist || []).length;
    if (tastePicks.ck !== ck) {
      var tm = tasteModel(), nope = (S.mine.nope || []).concat(tnSkipped()), langs = (t.langs || []).map(function (x) { return x.toLowerCase(); });
      var out = [];
      S.movies.forEach(function (m) {
        var d = m.data; if (d.published === false || vv[m.id] || inList(m.id) || nope.indexOf(m.id) !== -1 || !artUrl(m, 'poster')) return;
        if (t.fmt === 'films' && isTv(m)) return;
        var f = tasteFeatures(m);
        if (langs.length && !Object.keys(f.l).some(function (k) { return langs.indexOf(k) !== -1; })) return;
        var s = tm.score(m), fp = faces.filter(function (x) { return f.p[x]; })[0], loved = null, skip = false;
        (t.love || []).forEach(function (k) { var c = tasteChip(k); if (c && !loved && c[2].some(function (x) { return f.g[x]; })) loved = c; });
        (t.nope || []).forEach(function (k) { var c = tasteChip(k); if (c && c[2].some(function (x) { return f.g[x]; }) && !(loved && loved[2].some(function (x) { return f.g[x]; }))) skip = true; });
        if (skip) return;
        var recent = isUpcoming(m) || (released(m) && daysSince(d.releaseDate) <= 365);
        if (t.fmt === 'series' && isTv(m)) s += 1;
        if (recent) s += 0.6;
        if (s <= 0.3 && !fp) return;
        var why = fp ? (recent ? 'New from ' : 'With ') + faceName(fp) : (tm.reason(m) || (loved ? 'Matches your love of ' + loved[1].toLowerCase() : ''));
        out.push({ m: m, s: s + (fp ? 2 : 0), why: why });
      });
      out.sort(function (a, b) { return b.s - a.s; });
      tastePicks.ck = ck; tastePicks.v = out;
    }
    return tastePicks.v.slice(0, n);
  }

  // The 4-step setup. One full-screen overlay for phone and desktop; every step can be skipped.
  var TS_STEPS = [['Rate films you’ve seen', 'Popular films that are already out. Tap a verdict, or the eye if you haven’t seen it. The card flips to the next film.'], ['What are you into?', 'Tap once for love, twice for “not for me”.'], ['Who do you watch for?', 'Follow actors and directors. We’ll put their new films in your picks.'], ['Your taste', 'Here’s what we’ve got. You can change any of it later.']];
  function myVerdCount() { return S.uid && S.verdicts[S.uid] ? Object.keys(S.verdicts[S.uid].v || {}).filter(function (k) { return k.indexOf('#') === -1; }).length : 0; }
  function tsLangChoices() {
    var n = {}; S.movies.forEach(function (m) { if (isTv(m) || !released(m)) return; origLangs(m.data).forEach(function (l) { n[l] = (n[l] || 0) + 1; }); });
    return Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).slice(0, 9);
  }
  function tsNorm(t) { return String(t || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ''); }
  // Films most people know, used to rank the setup's "rate films" step until enough ratings exist. [title, year]; the year only guards against remakes sharing a title.
  var TS_CLASSICS = [['Baahubali: The Beginning', 2015], ['Baahubali 2: The Conclusion', 2017], ['RRR', 2022], ['KGF: Chapter 1', 2018], ['KGF: Chapter 2', 2022], ['Pushpa: The Rise', 2021], ['Pushpa 2: The Rule', 2024], ['Kalki 2898 AD', 2024], ['Sita Ramam', 2022], ['Hi Nanna', 2023], ['Magadheera', 2009], ['Eega', 2012], ['Arjun Reddy', 2017], ['Ala Vaikunthapurramuloo', 2020], ['Salaar: Part 1 – Ceasefire', 2023], ['Kantara', 2022], ['Vikram', 2022], ['Jailer', 2023], ['Master', 2021], ['Kaithi', 2019], ['Super Deluxe', 2019], ['Premam', 2015], ['Drishyam', 2015], ['Manjummel Boys', 2024], ['Lucifer', 2019], ['Bangalore Days', 2014], ['Dangal', 2016], ['3 Idiots', 2009], ['PK', 2014], ['Lagaan', 2001], ['Dilwale Dulhania Le Jayenge', 1995], ['Sholay', 1975], ['Zindagi Na Milegi Dobara', 2011], ['Queen', 2014], ['Barfi!', 2012], ['Gully Boy', 2019], ['Andhadhun', 2018], ['Stree', 2018], ['Stree 2', 2024], ['Pathaan', 2023], ['Jawan', 2023], ['Animal', 2023], ['12th Fail', 2023], ['Kabir Singh', 2019], ['Bajrangi Bhaijaan', 2015], ['Sultan', 2016], ['Padmaavat', 2018], ['Bajirao Mastani', 2015], ['Kahaani', 2012], ['Tumbbad', 2018], ['Laapataa Ladies', 2023], ['Gangs of Wasseypur', 2012], ['Haider', 2014], ['Piku', 2015], ['Swades', 2004], ['Taare Zameen Par', 2007], ['Dhoom 2', 2006], ['Kuch Kuch Hota Hai', 1998], ['Kabhi Khushi Kabhie Gham', 2001], ['Munna Bhai M.B.B.S.', 2003], ['Hera Pheri', 2000], ['Mughal-e-Azam', 1960], ['Gadar: Ek Prem Katha', 2001], ['Uri: The Surgical Strike', 2019], ['Shershaah', 2021], ['Brahmastra: Part One – Shiva', 2022], ['War', 2019], ['Tiger Zinda Hai', 2017], ['Sanju', 2018], ['Raazi', 2018], ['Article 15', 2019], ['Badhaai Ho', 2018], ['Tanu Weds Manu', 2011], ['Rockstar', 2011], ['Yeh Jawaani Hai Deewani', 2013], ['Dil Chahta Hai', 2001], ['Rang De Basanti', 2006], ['Devdas', 2002], ['Om Shanti Om', 2007], ['Chennai Express', 2013], ['Dhurandhar', 2025], ['Chhaava', 2025], ['Kantara: Chapter 1', 2025], ['Saiyaara', 2025], ['Border', 1997], ['Anand', 1971]];
  // Star power, as in Admin: how many lead roles a title's first 2 billed actors have across the catalogue (crew, hosts, judges, narrators, guests, cameos and voices don't count).
  var tsStarFor = null, tsStarSc = {};
  function tsLeads(d) { return (d.cast || []).filter(function (c) { return c && String(c.name || '').trim() && !/(director|producer|music|writer|screenplay|composer|cinematograph|editor)/i.test(c.role || '') && !/^(host|co-host|judge|narrator|guest|presenter|cameo|voice)/i.test(String(c.role || '').trim()); }).slice(0, 2); }
  function tsStar(id) {
    if (tsStarFor !== S.movies) {
      var roles = {}; tsStarSc = {}; tsStarFor = S.movies;
      S.movies.forEach(function (m) { if (m.data.published !== false) tsLeads(m.data).forEach(function (c) { var k = personSlug(c.name); if (k) roles[k] = (roles[k] || 0) + 1; }); });
      S.movies.forEach(function (m) { var t = 0; tsLeads(m.data).forEach(function (c) { t += roles[personSlug(c.name)] || 0; }); tsStarSc[m.id] = t; });
    }
    return tsStarSc[id] || 0;
  }
  var tsCl = null;
  function tsIsClassic(m) {
    if (!tsCl) { tsCl = {}; TS_CLASSICS.forEach(function (c) { tsCl[tsNorm(c[0])] = c[1]; }); }
    var k = tsNorm(m.data.title), y = +(m.data.releaseDate || '').slice(0, 4);
    return tsCl.hasOwnProperty(k) && (!tsCl[k] || Math.abs(tsCl[k] - y) <= 1);
  }
  function tsBuildPool() {
    var ts = S.ts, cnt = {}; Object.keys(S.verdicts).forEach(function (u) { Object.keys((S.verdicts[u] || {}).v || {}).forEach(function (id) { if (id.indexOf('#') !== -1) return; cnt[id] = (cnt[id] || 0) + 1; }); });
    var list = S.movies.filter(function (m) {
      return !isTv(m) && released(m) && m.data.section !== 'In theatres' && m.data.section !== 'Coming soon' && nowPlayingOf(m.data) !== 'theatres' && m.data.published !== false && (artUrl(m, 'poster') || tsIsClassic(m)) && langsOf(m.data).some(function (l) { return ts.langs.indexOf(l) !== -1; });
    });
    // Popularity = people's ratings here, a small recency lift, box office where we have it, and a hand-picked list of films most people know,
    // so older favourites show up before many people have rated them. Then the selected languages take turns, so one language doesn't fill the page.
    list.forEach(function (m) {
      var d = m.data, y = +(d.releaseDate || '').slice(0, 4), w = parseFloat(String(d.boWorld || '').replace(/[^0-9.]/g, '')) || 0, pick = tsIsClassic(m);
      var st = tsStar(m.id), star = st >= 100 ? 4 : st >= 60 ? 3 : st >= 30 ? 1.5 : st >= 1 ? 0.5 : 0;
      m._ts = (cnt[m.id] || 0) * 3 + Math.max(0, y - 2005) * 0.15 + Math.min(3, Math.log10(1 + w)) + star + (pick ? 6 : 0);
    });
    list.sort(function (a, b) { return b._ts - a._ts; });
    var buckets = {}, order = [];
    list.forEach(function (m) { var l = langsOf(m.data).filter(function (x) { return ts.langs.indexOf(x) !== -1; })[0]; (buckets[l] = buckets[l] || []).push(m); if (order.indexOf(l) === -1) order.push(l); });
    list = []; for (var r = 0, more = true; more && list.length < 400; r++) { more = false; order.forEach(function (l) { if (buckets[l][r]) { list.push(buckets[l][r]); more = true; } }); }
    ts.pool = list.slice(0, 120).map(function (m) { return m.id; }); ts.offset = 0; ts.shown = null;
  }
  // The next film for a card that was just rated or marked not seen: not rated, not hidden, not already on screen.
  function tsNextId() {
    var ts = S.ts, n = ts.pool.length, g = 0;
    while (g++ < n) { var id = ts.pool[ts.offset % n]; ts.offset++; if (!ts.hidden[id] && !myVerdict(id) && (ts.shown || []).indexOf(id) === -1) return id; }
    return null;
  }
  function tsPage() {
    var ts = S.ts;
    if (!ts.shown) {
      var take = [], i = ts.offset, guard = 0;
      while (take.length < 6 && guard++ < ts.pool.length) { var id = ts.pool[i % ts.pool.length]; i++; if (!ts.hidden[id] && !myVerdict(id) && take.indexOf(id) === -1) take.push(id); }
      ts.offset = i; ts.shown = take;
    }
    return ts.shown;
  }
  function openTaste(how) {
    if (!needUser() || S.ts) return;
    var t = S.taste || {}, tn = [];
    try { tn = (JSON.parse(localStorage.getItem('rs_tonight') || '{}') || {}).langs || []; } catch (e) {}
    var langs = (t.langs && t.langs.length ? t.langs : tn).slice(); if (!langs.length) langs = tsLangChoices().slice(0, 2);
    S.ts = { step: 0, how: how || 'menu', langs: langs, hidden: {}, love: (t.love || []).slice(), nope: (t.nope || []).slice(), fmt: t.fmt || 'both', who: t.with || '', q: '', pool: [], shown: null, offset: 0, prev: document.activeElement };
    tsBuildPool(); if (S.partial && S.kickOlder) S.kickOlder();
    var ov = h('div', { class: 'tsu', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up your taste' }); S.ts.el = ov;
    document.body.appendChild(ov); document.body.classList.add('tsopen');
    S.ts.key = function (e) { if (e.key === 'Escape') tsClose('skipped'); };
    document.addEventListener('keydown', S.ts.key);
    tsDraw();
  }
  function tsSave(done) {
    if (!S.uid || !S.db) return;
    var ts = S.ts, ch = [];
    if (done) { S.taste = { love: ts.love.slice(), nope: ts.nope.slice(), fmt: ts.fmt, with: ts.who, langs: ts.langs.slice() }; ch.push({ field: 'taste', value: S.taste }); }
    S.tasteDone = done ? new Date().toISOString() : (S.tasteDone || 'skipped'); ch.push({ field: 'tasteDone', value: S.tasteDone });
    try { localStorage.setItem('rs_tsskip:' + S.uid, '1'); } catch (e) {}
    S.db.doc('data/users/' + S.uid + '/profile').edit(ch).catch(function () { toast('Couldn’t save your taste. Try again from the account menu.'); });
  }
  function tsClose(how, dest) {
    var ts = S.ts; if (!ts) return;
    trk('taste_setup', { outcome: how });
    if (how === 'skipped' || how === 'done') tsSave(how === 'done');
    document.removeEventListener('keydown', ts.key);
    if (ts.el.parentNode) ts.el.parentNode.removeChild(ts.el);
    document.body.classList.remove('tsopen'); S.ts = null; tastePicks.ck = null;
    if (dest) go(dest); else render();
    if (ts.prev && ts.prev.focus && document.body.contains(ts.prev)) try { ts.prev.focus(); } catch (e) {}
  }
  function tsChips(items, on, pick) {
    return h('div', { class: 'chips tsch', role: 'group' }, items.map(function (x) {
      var b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on(x[0])), text: x[1] });
      b.addEventListener('click', function () { pick(x[0]); b.setAttribute('aria-pressed', String(on(x[0]))); }); return b;
    }));
  }
  function tsDraw() {
    var ts = S.ts, ov = ts.el, st = ts.step, body = h('div', { class: 'tsbody' });
    ov.innerHTML = '';
    var skip = h('button', { type: 'button', class: 'tsskip', text: 'Skip setup' }); skip.addEventListener('click', function () { tsClose('skipped', ts.how === 'first' ? '/' : null); });
    var dots = h('div', { class: 'tsdots', 'aria-label': 'Step ' + (st + 1) + ' of 4' }, [0, 1, 2, 3].map(function (i) { return h('i', { class: i < st ? 'done' : i === st ? 'cur' : '' }); }));
    var head = h('h2', { class: 'display tsh', tabindex: '-1', text: TS_STEPS[st][0] });
    var next = h('button', { type: 'button', class: 'btn tsnext', text: st === 2 ? 'See my picks' : 'Continue' });
    next.addEventListener('click', function () { ts.step = st + 1; ts.q = ''; tsDraw(); });
    var back = st > 0 && st < 3 ? h('button', { type: 'button', class: 'btn tsback', text: 'Back' }) : null;
    if (back) back.addEventListener('click', function () { ts.step = st - 1; tsDraw(); });
    if (st === 0) tsStep1(body); else if (st === 1) tsStep2(body); else if (st === 2) tsStep3(body); else tsStep4(body);
    ov.appendChild(h('div', { class: 'tsin' }, [
      h('div', { class: 'tstop' }, [h('span', { class: 'kicker acc', text: st < 3 ? 'Step ' + (st + 1) + ' of 4 · about a minute' : 'Done' }), dots, skip]),
      head, h('p', { class: 'lede tssub', text: TS_STEPS[st][1] }), body,
      st < 3 ? h('div', { class: 'tsfoot' }, [back, next]) : null
    ]));
    ov.scrollTop = 0; var tin = ov.querySelector('.tsin'); if (tin) tin.scrollTop = 0; head.focus({ preventScroll: true });
  }
  function tsStep1(body) {
    var ts = S.ts, count = h('div', { class: 'tscount', 'aria-live': 'polite' }), grid = h('div', { class: 'tsgrid' }), strip = h('div', { class: 'tslog', 'aria-label': 'Your ratings so far' });
    ts.log = ts.log || [];
    var drawLog = function () {
      strip.innerHTML = ''; if (!ts.log.length) return;
      strip.appendChild(h('span', { class: 'tslab', text: 'Your ratings' }));
      ts.log.slice(0, 8).forEach(function (e) { strip.appendChild(h('span', { class: 'tslogc' + (e.k === 'a' ? ' on' : ''), text: (e.k === 'a' ? '★ ' : e.k === 'c' ? '− ' : '') + e.t })); });
    };
    var setCount = function () {
      var n = myVerdCount();
      count.textContent = n + ' rated' + (ts.skips ? ' · ' + ts.skips + ' not seen' : '') + (n < 5 ? ' · ' + (5 - n) + ' more for good picks' : n < 10 ? ' · picks get better at 10' : ' · nice, that’s plenty');
    };
    // A rated or not-seen card flips over to the next film, so there is always something new to rate.
    var flip = function (slot, id, why, k) {
      var m = S.byId[id]; if (why === 'rated' && m) { ts.log.unshift({ t: m.data.title, k: k }); drawLog(); } else ts.skips = (ts.skips || 0) + 1;
      if (why !== 'rated') ts.hidden[id] = 1;
      var nid = tsNextId(), i = ts.shown.indexOf(id);
      if (nid) { if (i !== -1) ts.shown[i] = nid; } else if (i !== -1) ts.shown.splice(i, 1);
      var old = grid.children[i], nu = nid ? tsFilm(S.byId[nid], setCount, flip) : null;
      if (old && nu) { nu.classList.add('tsflip'); grid.replaceChild(nu, old); } else if (old) grid.removeChild(old);
      setCount();
      if (!grid.children.length) grid.appendChild(h('div', { class: 'empty', text: 'That’s every film we have in these languages. Pick another language above, or continue.' }));
    };
    var fill = function () {
      grid.innerHTML = '';
      tsPage().forEach(function (id) { var c = tsFilm(S.byId[id], setCount, flip); if (c) grid.appendChild(c); });
      if (!grid.children.length) grid.appendChild(h('div', { class: 'empty', text: 'No more films in these languages. Pick another language above.' }));
    };
    var langs = tsChips(tsLangChoices().map(function (l) { return [l, l]; }), function (k) { return ts.langs.indexOf(k) !== -1; }, function (k) {
      var i = ts.langs.indexOf(k); if (i === -1) ts.langs.push(k); else ts.langs.splice(i, 1);
      tsBuildPool(); fill();
    });
    ts.redraw = function () { ts.shown = null; ts.log = []; fill(); setCount(); };
    var more = h('button', { type: 'button', class: 'btn', text: 'Show me other films' }); more.addEventListener('click', function () { ts.shown = null; fill(); });
    body.appendChild(h('div', { class: 'tslab', text: 'Languages you watch' })); body.appendChild(langs);
    body.appendChild(grid); body.appendChild(strip); drawLog(); setCount(); fill();
    body.appendChild(h('div', { class: 'tsrow' }, [count, more]));
  }
  function tsFilm(m, setCount, flip) {
    if (!m) return null;
    var d = m.data, pa = artLazy(m, 'poster', 300), cur = myVerdict(m.id), btns = [];
    var paint = function () { var v = myVerdict(m.id); btns.forEach(function (b) { var on = b.getAttribute('data-k') === v; b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on); }); };
    VERD.ott.forEach(function (x) {
      var b = h('button', { type: 'button', class: 'tsv' + (cur === x[0] ? ' on' : ''), 'data-k': x[0], 'aria-pressed': String(cur === x[0]), 'aria-label': x[1] }, [icon(x[0] === 'a' ? 'star' : x[0] === 'b' ? 'thumb' : 'thumbdown', 18), h('span', { class: 'qtip', 'aria-hidden': 'true', text: x[1] })]);
      b.addEventListener('click', function () { setVerdict(m.id, x[0]); paint(); setCount(); setTimeout(function () { if (S.ts && myVerdict(m.id) === x[0] && b.isConnected) flip(null, m.id, 'rated', x[0]); }, 380); }); btns.push(b);
    });
    var eye = h('button', { type: 'button', class: 'tseye', 'aria-label': 'Haven’t seen ' + d.title }); eye.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.6M6.5 7.6C4 9.4 2.5 12 2.5 12S6 18 12 18c1.5 0 2.8-.4 4-.9"/></svg>';
    eye.appendChild(h('span', { class: 'qtip', 'aria-hidden': 'true', text: 'Haven’t seen it' }));
    eye.addEventListener('click', function () { flip(null, m.id, 'skip'); });
    return h('div', { class: 'tsfilm' }, [
      h('div', { class: 'tsposter', style: pa.style + (pa.bg ? ';background-image:url("' + pa.bg.replace(/"/g, '%22') + '")' : '') }, pa.bg ? null : [h('span', { class: 'pfade' }), h('span', { class: 'ptitle', 'aria-hidden': 'true', text: d.title })]),
      h('div', { class: 'tsft', text: d.title }), h('div', { class: 'tsfy note', text: [(d.releaseDate || '').slice(0, 4), langOf(d)].filter(Boolean).join(' · ') }),
      h('div', { class: 'tsvs' }, btns.concat([eye]))
    ]);
  }
  function tsStep2(body) {
    var ts = S.ts, count = h('div', { class: 'tscount', 'aria-live': 'polite' });
    var setCount = function () { count.textContent = ts.love.length + ' loved · ' + ts.nope.length + ' not for me'; };
    var mkChip = function (c) {
      var b = h('button', { type: 'button', class: 'chip' });
      var paint = function () { var l = ts.love.indexOf(c[0]) !== -1, n = ts.nope.indexOf(c[0]) !== -1; b.className = 'chip' + (l ? ' love' : n ? ' skipg' : ''); b.setAttribute('aria-pressed', String(l || n)); b.textContent = (l ? '♥ ' : n ? '✕ ' : '') + c[1]; b.setAttribute('aria-label', c[1] + (l ? ', loved' : n ? ', not for me' : '')); };
      b.addEventListener('click', function () {
        var l = ts.love.indexOf(c[0]), n = ts.nope.indexOf(c[0]);
        if (l !== -1) { ts.love.splice(l, 1); ts.nope.push(c[0]); } else if (n !== -1) ts.nope.splice(n, 1); else ts.love.push(c[0]);
        paint(); setCount();
      }); paint(); return b;
    };
    var chipsTop = h('div', { class: 'chips tsch tsgenre' }, TS_TOP.map(mkChip)), chipsFine = h('div', { class: 'chips tsch tsgenre' }, TS_FINE.map(function (c) { return mkChip(tasteChip(c[0])); }));
    var seg = function (label, opts, get, set) {
      return h('div', { class: 'tsseg' }, [h('div', { class: 'tslab', text: label }), h('div', { class: 'chips tsch', role: 'group' }, opts.map(function (o) {
        var b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(get() === o[0]), text: o[1] });
        b.addEventListener('click', function () { set(get() === o[0] && o[0] !== 'both' ? '' : o[0]); b.parentNode.querySelectorAll('.chip').forEach(function (x, i) { x.setAttribute('aria-pressed', String(get() === opts[i][0])); }); }); return b;
      }))]);
    };
    setCount(); body.appendChild(h('div', { class: 'tslab', text: 'Top genres' })); body.appendChild(chipsTop); body.appendChild(h('div', { class: 'tslab', text: 'Finer tastes' })); body.appendChild(chipsFine); body.appendChild(count);
    body.appendChild(seg('Films or series?', [['films', 'Mostly films'], ['both', 'Both'], ['series', 'Mostly series']], function () { return ts.fmt; }, function (v) { ts.fmt = v || 'both'; }));
    body.appendChild(seg('Usually watching with', [['me', 'Just me'], ['partner', 'Partner'], ['family', 'Family & kids']], function () { return ts.who; }, function (v) { ts.who = v; }));
  }
  function faceRow(slug, note) {
    var nm = faceName(slug), b = h('button', { type: 'button', class: 'chip tsfollow', 'aria-pressed': String(isFaced(slug)), text: isFaced(slug) ? 'Following' : 'Follow', 'aria-label': (isFaced(slug) ? 'Unfollow ' : 'Follow ') + nm });
    b.addEventListener('click', function () { if (!toggleFace(slug)) return; var on = isFaced(slug); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Following' : 'Follow'; b.setAttribute('aria-label', (on ? 'Unfollow ' : 'Follow ') + nm); if (S.ts && S.ts.setFc) S.ts.setFc(); });
    return h('div', { class: 'tsface' }, [h('span', { class: 'pini', 'aria-hidden': 'true', style: 'background:' + PAL[hash(slug) % PAL.length][1], text: initials(nm) }), h('span', { class: 'tsfn' }, [h('b', { text: nm }), h('small', { class: 'note', text: note || '' })]), b]);
  }
  function roleOf(slug) {
    var cr = creditsOf(slug), dir = cr.filter(function (c) { return /director/i.test(c.role || ''); }).length;
    return (dir > cr.length / 2 ? 'Director' : 'Actor') + (seeN() ? ' · ' + cr.length + (cr.length === 1 ? ' title' : ' titles') : '');
  }
  function tsStep3(body) {
    var ts = S.ts, fc = h('div', { class: 'tscount', 'aria-live': 'polite' }), list = h('div', { class: 'tsfaces' });
    ts.setFc = function () { var n = (S.mine.faces || []).length; fc.textContent = n + ' following'; };
    var q = h('input', { type: 'search', class: 'tsq', placeholder: 'Search actors and directors', 'aria-label': 'Search actors and directors', value: ts.q });
    var idx = allPeopleIndex(), draw = function () {
      list.innerHTML = '';
      var term = personSlug(ts.q).replace(/-/g, ''), slugs;
      if (term) {
        slugs = Object.keys(idx).filter(function (k) { var nm = (S.people[k] && S.people[k].name) || idx[k].name; return personSlug(nm).replace(/-/g, '').indexOf(term) !== -1; }).sort(function (a, b) { return idx[b].n - idx[a].n; }).slice(0, 8);
        list.appendChild(h('div', { class: 'tslab', text: slugs.length ? 'Results' : 'No one found. Try another spelling.' }));
      } else {
        var mine = {}, vv = S.verdicts[S.uid] && S.verdicts[S.uid].v || {};
        Object.keys(vv).forEach(function (id) { if (vv[id] === 'c' || !S.byId[id]) return; Object.keys(tasteFeatures(S.byId[id]).p).forEach(function (k) { mine[k] = (mine[k] || 0) + (vv[id] === 'a' ? 2 : 1); }); });
        slugs = Object.keys(mine).sort(function (a, b) { return mine[b] - mine[a]; }).slice(0, 6);
        if (slugs.length) list.appendChild(h('div', { class: 'tslab', text: 'From the films you rated' }));
        slugs.forEach(function (s) { list.appendChild(faceRow(s, roleOf(s))); });
        var more = Object.keys(idx).filter(function (k) { return slugs.indexOf(k) === -1 && (S.people[k] || {}).popular !== 'hide'; }).sort(function (a, b) { var pa = S.popOrder.indexOf(a), pb = S.popOrder.indexOf(b); if (pa !== -1 || pb !== -1) return (pa === -1 ? 9999 : pa) - (pb === -1 ? 9999 : pb); return idx[b].n - idx[a].n; }).slice(0, 8);
        list.appendChild(h('div', { class: 'tslab', text: 'Popular on MoodnFlix' })); slugs = more;
      }
      slugs.forEach(function (s) { list.appendChild(faceRow(s, roleOf(s))); });
    };
    q.addEventListener('input', function () { ts.q = q.value; draw(); });
    body.appendChild(q); body.appendChild(list); body.appendChild(fc); ts.setFc(); draw();
  }
  function tsStep4(body) {
    var ts = S.ts; ts.love = ts.love.slice(); S.taste = { love: ts.love.slice(), nope: ts.nope.slice(), fmt: ts.fmt, with: ts.who, langs: ts.langs.slice() }; tastePicks.ck = null;
    var lab = tasteWord;
    var join = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
    var must = 0, vv = S.verdicts[S.uid] && S.verdicts[S.uid].v || {}; Object.keys(vv).forEach(function (id) { if (vv[id] === 'a') must++; });
    var faces = (S.mine.faces || []).length, pieces = [];
    if (ts.langs.length) pieces.push(['watch ', join(ts.langs)]);
    if (ts.love.length) pieces.push(['love ', join(ts.love.slice(0, 3).map(lab))]);
    if (ts.nope.length) pieces.push(['skip ', join(ts.nope.slice(0, 3).map(lab))]);
    var line = h('p', { class: 'tsline' });
    if (!pieces.length) line.textContent = 'You haven’t told us much yet. Edit to add some.';
    else {
      line.appendChild(document.createTextNode('You '));
      pieces.forEach(function (x, i) {
        if (i) line.appendChild(document.createTextNode(i === pieces.length - 1 && pieces.length > 2 ? ', and ' : ', '));
        line.appendChild(document.createTextNode(x[0])); line.appendChild(h('span', { class: 'tshl', text: x[1] }));
      });
      line.appendChild(document.createTextNode('.'));
    }
    var chipRow = h('div', { class: 'tstags' }, ts.love.map(function (k) { return h('span', { class: 'tstag love' }, [icon('heart', 14), tasteChip(k)[1]]); })
      .concat(ts.nope.map(function (k) { return h('span', { class: 'tstag skip' }, [icon('eyeoff', 14), tasteChip(k)[1]]); })));
    var edit = h('button', { type: 'button', class: 'tsedit', text: 'Edit' }); edit.addEventListener('click', function () { ts.step = 0; tsDraw(); });
    body.appendChild(h('div', { class: 'tssum' }, [h('div', { class: 'tssumin' }, [line, chipRow.children.length ? chipRow : null]), edit]));
    body.appendChild(h('div', { class: 'tsstats' }, [h('div', {}, [h('b', { text: String(must) }), h('span', { text: 'Must watch' })]), h('div', {}, [h('b', { text: String(faces) }), h('span', { text: 'following' })]), h('div', {}, [h('b', { text: String(myVerdCount()) }), h('span', { text: 'rated' })])]));
    var picks = tastePicks(5);
    body.appendChild(h('div', { class: 'tslab', text: picks.length ? 'Picked for you' : 'Rate or follow a few more and your picks will show up here.' }));
    if (picks.length) body.appendChild(h('div', { class: 'tspicks' }, picks.map(function (p) {
      var o = actOpts(p.m); o.tag = p.why || null; o.tagClass = 'tspwhy';
      return h('div', { class: 'tspick' }, [posterCard(p.m, o)]);
    })));
    if (picks.length) body.appendChild(h('p', { class: 'note tsnote', text: 'Each pick says why. Add it to your watchlist with the +, watch the trailer, mark it seen, or tell us it’s not for you.' }));
    var go1 = h('button', { type: 'button', class: 'btn tsnext', text: 'Go to my home' }); go1.addEventListener('click', function () { tsClose('done', '/'); });
    body.appendChild(h('div', { class: 'tsfoot' }, [go1]));
    body.appendChild(h('p', { class: 'note tsfine', text: 'Your ratings show on My List. Change your answers any time from the account menu: Tune my taste.' }));
  }
  // A first-time visitor (no saved list yet) gets setup once; anyone else finds it in the account menu or on the home card.
  function maybeAutoTaste() {
    if (!S.tasteAuto || S.ts || !S.uid || !S.movies.length || S.seedOnly) return;
    try { if (localStorage.getItem('rs_tsskip:' + S.uid)) { S.tasteAuto = false; return; } } catch (e) {}
    S.tasteAuto = false; openTaste('first');
  }
  // Progress card on the home page (design board "Taste setup: lighter alternatives", option B). Shows after the first
  // rating or follow, until 5 films are rated, setup is finished, or the user closes it (kept per account in this browser).
  function tasteCard() {
    if (!S.uid || !S.mineLoaded || S.tasteDone) return null;
    var n = myVerdCount(); if (n >= 5) return null;
    try { if (localStorage.getItem('rs_tsnudge:' + S.uid)) return null; } catch (e) {}
    if (!n && !(S.mine.faces || []).length && !(S.mine.following || []).length) return null;
    var dots = h('div', { class: 'tsdots', 'aria-hidden': 'true' }); for (var i = 0; i < 5; i++) dots.appendChild(h('span', { class: i < n ? 'on' : '' }));
    var x = h('button', { type: 'button', class: 'tsx', 'aria-label': 'Hide this', text: '×' });
    x.addEventListener('click', function () { try { localStorage.setItem('rs_tsnudge:' + S.uid, '1'); } catch (e) {} render(); });
    var b = h('button', { type: 'button', class: 'btn tscardbtn', text: 'Rate films' }); b.addEventListener('click', function () { openTaste('card'); });
    return h('div', { class: 'wrapx' }, [h('div', { class: 'tscard tsprog' }, [
      h('div', { class: 'tshead' }, [h('b', { text: n + ' of 5 rated' }), x]), dots,
      h('div', { class: 'tsfoot' }, [h('p', { class: 'note', text: (5 - n) + ' more and your picks get sharper.' }), b])])]);
  }

  // Notification centre: a bell in the header. Items are worked out in the browser from your list and who you follow
  // (release day, coming up, new from people you follow) plus notices an admin sends from Admin › Notifications.
  var NF = { notices: [], msgs: [], open: false, view: 'list', sig: '' };
  // Admins: support messages not yet marked Done in Admin › Messages (contact collection; only admins can read it).
  var MSG_TOPIC = { correction: 'Wrong info', add: 'Add a title or person', takedown: 'Takedown request', privacy: 'Privacy request', partner: 'Partnership', other: 'Message' };
  function adminMsgsOn() { return S.canEdit && !userView(); }
  function adminMsgBadge() {
    var n = adminMsgsOn() ? NF.msgs.length : 0, txt = n > 9 ? '9+' : String(n);
    var al = $('adminLink');
    if (al) { var c = al.querySelector('.admcnt'); if (!c) { c = h('span', { class: 'admcnt' }); al.appendChild(c); } c.textContent = txt; c.hidden = !n; al.setAttribute('aria-label', n ? 'Admin, ' + n + ' new message' + (n === 1 ? '' : 's') : 'Admin'); }
    var mb = $('meBtn');
    if (mb) { var d = mb.querySelector('.admdot'); if (!d) { d = h('span', { class: 'admdot', 'aria-hidden': 'true' }); mb.appendChild(d); } d.textContent = txt; d.hidden = !n; }
    var menu = $('menuBtn'); if (menu) menu.classList.toggle('has-msg', !!n);
  }
  function watchAdminMsgs(db) {
    if (!db || !S.canEdit || NF.msgWatch) return; NF.msgWatch = 1;
    db.collection('contact').orderBy('at', 'desc').limit(50).onSnapshot(function (snap) {
      NF.msgs = snap.docs.map(function (x) { return { id: x.id, d: x.data() || {} }; }).filter(function (x) { return !x.d.done && x.d.at; });
      adminMsgBadge(); nfBadge(); if (NF.open) nfDraw();
    }, function () {});
  }
  function nfKey(k) { return 'mnf_' + k + ':' + (S.uid || 'anon'); }
  function nfLoad(k, d) { try { var v = JSON.parse(localStorage.getItem(nfKey(k)) || 'null'); return v == null ? d : v; } catch (e) { return d; } }
  function nfSave(k, v) { try { localStorage.setItem(nfKey(k), JSON.stringify(v)); } catch (e) {} }
  function nfPrefs() { return Object.assign({ release: true, people: true, notice: true }, nfLoad('nprefs', {})); }
  function nfDayWord(n) { return n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + ' days'; }
  function nfBuild() {
    var out = [], pr = nfPrefs(), seen = {}, wl = (S.mine.watchlist || []), faces = (S.mine.faces || []);
    var iso = function (d) { return String(d || '').slice(0, 10); };
    S.movies.forEach(function (m) {
      if (m.data.published === false || !m.data.releaseDate || m.data.releaseDate.length < 10) return;
      var rd = iso(m.data.releaseDate), ago = daysSince(rd), inW = wl.indexOf(m.id) !== -1;
      var place = streamFirst(m) ? 'streaming' + (String(m.data.platform || '').split(/\s*[,/&]\s*/)[0] ? ' on ' + String(m.data.platform).split(/\s*[,/&]\s*/)[0] : '') : 'in theatres';
      if (pr.release && inW && ago >= 0 && ago <= 7) {
        out.push({ id: 'rel:' + m.id + ':' + rd, kind: ago === 0 ? 'Release day' : 'Now out', title: m.data.title + (ago === 0 ? ' is out today' : ' is out now'), body: 'On your watchlist, ' + place + '.', at: rd + 'T00:00:00', m: m, href: movieUrl(m) }); seen[m.id] = 1;
      } else if (pr.release && inW && ago < 0 && ago >= -3) {
        out.push({ id: 'soon:' + m.id + ':' + rd, kind: 'Coming up', title: m.data.title + ' is out ' + nfDayWord(-ago), body: 'On your watchlist.', at: today() + 'T00:00:00', m: m, href: movieUrl(m) }); seen[m.id] = 1;
      }
    });
    if (pr.people && faces.length) S.movies.forEach(function (m) {
      if (seen[m.id] || m.data.published === false || !m.data.releaseDate || m.data.releaseDate.length < 10) return;
      var ago = daysSince(iso(m.data.releaseDate)); if (ago > 7 || ago < -14) return;
      var p = tasteFeatures(m).p, who = faces.filter(function (x) { return p[x]; })[0]; if (!who) return;
      out.push({ id: 'ppl:' + m.id + ':' + iso(m.data.releaseDate), kind: 'People you follow', title: m.data.title + (ago >= 0 ? ' is out' : ' is coming ' + nfDayWord(-ago)), body: 'With ' + faceName(who) + ', who you follow.', at: iso(m.data.releaseDate) + 'T00:00:00', m: m, href: movieUrl(m) });
    });
    if (pr.notice) NF.notices.forEach(function (n) { out.push({ id: 'n:' + n.id, kind: 'From MoodnFlix', title: n.title, body: n.body || '', at: n.at, href: n.link || '', notice: true }); });
    if (adminMsgsOn()) NF.msgs.forEach(function (x) {
      var d = x.d, who = String(d.name || '').trim() || String(d.email || '').trim() || 'a visitor', msg = String(d.message || '').replace(/\s+/g, ' ').trim();
      out.push({ id: 'msg:' + x.id, kind: 'New message · admin', title: (MSG_TOPIC[d.topic] || 'Message') + ' from ' + who, body: msg.length > 110 ? msg.slice(0, 107) + '…' : msg, at: String(d.at), href: '/admin/messages', icon: '✉️' });
    });
    var cut = Date.now() - 30 * 864e5;
    return out.filter(function (x) { return Date.parse(x.at) >= cut; }).sort(function (a, b) { return Date.parse(b.at) - Date.parse(a.at); }).slice(0, 40);
  }
  function nfUnread(list) { var rd = nfLoad('nread', {}); return list.filter(function (x) { return !rd[x.id]; }).length; }
  function nfMark(ids) { var rd = nfLoad('nread', {}); ids.forEach(function (i) { rd[i] = 1; }); var ks = Object.keys(rd); if (ks.length > 400) ks.slice(0, ks.length - 400).forEach(function (k) { delete rd[k]; }); nfSave('nread', rd); }
  function nfBadge() {
    var b = $('nfBtn'); if (!b) return; var n = nfUnread(nfBuild()), c = $('nfCount');
    c.textContent = n > 9 ? '9+' : String(n); c.hidden = !n;
    b.setAttribute('aria-label', n ? 'Notifications, ' + n + ' unread' : 'Notifications');
  }
  function nfWhen(at) { var d = daysSince(String(at).slice(0, 10)); if (d <= 0) return String(at).length > 10 && /T\d\d:\d\d/.test(at) && !/T00:00:00$/.test(at) ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Today'; if (d === 1) return 'Yesterday'; return fmtDate(String(at).slice(0, 10)); }
  function nfClose() { var pn = $('nfPanel'); if (pn) pn.remove(); NF.open = false; NF.view = 'list'; var b = $('nfBtn'); if (b) b.setAttribute('aria-expanded', 'false'); document.body.classList.remove('nf-open'); }
  function nfDraw() {
    var old = $('nfPanel'); if (old) old.remove();
    var list = nfBuild(), rd = nfLoad('nread', {}), kids;
    if (NF.view === 'settings') {
      var pr = nfPrefs();
      var tog = function (k, t, sub) { var on = !!pr[k]; return h('button', { type: 'button', class: 'nf-tg', role: 'switch', 'aria-checked': String(on), on: { click: function () { var q = nfPrefs(); q[k] = !q[k]; nfSave('nprefs', q); nfDraw(); nfBadge(); } } }, [h('span', { class: 'nf-tt' }, [h('b', { text: t }), h('span', { text: sub })]), h('span', { class: 'nf-sw' + (on ? ' on' : '') }, [h('i')])]); };
      kids = [h('div', { class: 'nf-hd' }, [h('button', { type: 'button', class: 'nf-ic', 'aria-label': 'Back', text: '←', on: { click: function () { NF.view = 'list'; nfDraw(); } } }), h('h2', { text: 'Notification settings' })]),
        tog('release', 'Watchlist releases', 'A film on your list is coming up or out'), tog('people', 'People I follow', 'New releases from actors and directors you follow'), tog('notice', 'From MoodnFlix', 'News and announcements from us'),
        h('p', { class: 'note nf-fn', text: 'Saved on this device.' })];
    } else {
      var today_ = list.filter(function (x) { return daysSince(String(x.at).slice(0, 10)) <= 0; }), earlier = list.filter(function (x) { return daysSince(String(x.at).slice(0, 10)) > 0; });
      var rowEl = function (x) {
        var un = !rd[x.id];
        return h('a', { class: 'nf-row' + (un ? ' un' : ''), href: x.href || '#', on: { click: function (e) { nfMark([x.id]); if (!x.href) { e.preventDefault(); nfDraw(); nfBadge(); return; } nfClose(); nfBadge(); if (/^\//.test(x.href) && e.button === 0 && !e.metaKey && !e.ctrlKey) { e.preventDefault(); go(x.href); } } } }, [
          h('span', { class: 'nf-dot', 'aria-hidden': 'true' }),
          x.m ? h('span', { class: 'nf-ph art', style: art(x.m, 'poster', 120), 'aria-hidden': 'true' }) : h('span', { class: 'nf-ph nf-ic2', 'aria-hidden': 'true', text: x.icon || '📣' }),
          h('span', { class: 'nf-tx' }, [h('span', { class: 'nf-k', text: x.kind }), h('b', { text: x.title }), x.body ? h('span', { class: 'nf-b', text: x.body }) : null]),
          h('span', { class: 'nf-w', text: nfWhen(x.at) })]);
      };
      kids = [h('div', { class: 'nf-hd' }, [h('h2', { text: 'Notifications' }), h('span', { class: 'nf-sp' }),
        list.length ? h('button', { type: 'button', class: 'nf-la', text: 'Mark all as read', on: { click: function () { nfMark(list.map(function (x) { return x.id; })); nfDraw(); nfBadge(); } } }) : null,
        h('button', { type: 'button', class: 'nf-ic', 'aria-label': 'Notification settings', text: '⚙', on: { click: function () { NF.view = 'settings'; nfDraw(); } } }),
        h('button', { type: 'button', class: 'nf-ic nf-x', 'aria-label': 'Close', text: '×', on: { click: nfClose } })])];
      if (!list.length) kids.push(h('div', { class: 'nf-empty' }, [h('div', { class: 'nf-bell', 'aria-hidden': 'true', text: '🔔' }), h('b', { text: 'Nothing new yet' }), h('p', { text: 'Add films to your watchlist and follow people. We will tell you when they are out or have something new.' }), h('a', { class: 'btn small primary', href: '/my-list', text: 'Open My List' })]));
      else {
        if (today_.length) kids.push(h('div', { class: 'nf-g', text: 'Today' })); today_.forEach(function (x) { kids.push(rowEl(x)); });
        if (earlier.length) kids.push(h('div', { class: 'nf-g', text: 'Earlier' })); earlier.forEach(function (x) { kids.push(rowEl(x)); });
      }
    }
    var pn = h('div', { id: 'nfPanel', class: 'nf-panel', role: 'dialog', 'aria-label': 'Notifications' }, kids);
    var bb = $('nfBtn'), rc = bb ? bb.getBoundingClientRect() : null;
    if (rc && window.innerWidth > 760) { pn.style.top = Math.round(rc.bottom + 10) + 'px'; pn.style.right = Math.max(8, Math.round(window.innerWidth - rc.right)) + 'px'; }
    document.body.appendChild(pn);
    document.body.classList.add('nf-open');
  }
  function setupNotifications() {
    var b = $('nfBtn'); if (!b || b._nf) return; b._nf = 1;
    b.addEventListener('click', function (e) { e.stopPropagation(); if (NF.open) { nfClose(); return; } NF.open = true; NF.view = 'list'; b.setAttribute('aria-expanded', 'true'); nfDraw(); });
    document.addEventListener('click', function (e) { if (NF.open && !e.target.closest('#nfPanel') && !e.target.closest('#nfBtn')) nfClose(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && NF.open) { nfClose(); b.focus(); } });
    nfBadge(); setInterval(function () { var n = S.movies.length + ':' + NF.notices.length + ':' + NF.msgs.length + ':' + (S.mine.watchlist || []).length + ':' + (S.mine.faces || []).length + ':' + (S.uid || ''); if (n !== NF.sig) { NF.sig = n; nfBadge(); if (NF.open) nfDraw(); } }, 3000);
  }

  // Profile picture in the header: opens a small menu with your name, My List and Sign out.
  function setupMeMenu(me) {
    var wrap = $('meWrap'), btn = $('meBtn'), menu = $('meMenu'), av = $('meAvatar'), ini = $('meIni');
    if (!wrap || !btn) return;
    if (me.avatarUrl) { av.src = me.avatarUrl; av.alt = ''; av.hidden = false; ini.hidden = true; }
    else { ini.textContent = initials(me.name || 'You'); ini.hidden = false; av.hidden = true; }
    $('meName').textContent = me.name || 'Signed in';
    btn.setAttribute('aria-label', (me.name || 'Your account') + ' · account menu');
    var tune = $('meTaste'); if (tune) tune.addEventListener('click', function () { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); openTaste('menu'); });
    // Admin only: switch between the admin view and what a visitor sees.
    var vw = $('meView'), chip = null;
    function applyView() {
      var uv = userView();
      document.body.classList.toggle('nocnt', !seeN());
      var al = $('adminLink'); if (al && S.canEdit) al.hidden = uv;
      adminMsgBadge(); nfBadge();
      if (vw) vw.textContent = uv ? 'Switch to admin view' : 'View as a visitor';
      if (uv && !chip) {
        chip = h('button', { type: 'button', class: 'viewchip', text: 'Viewing as a visitor · Back to admin', on: { click: function () { try { localStorage.removeItem('rs_userview'); } catch (e) {} applyView(); render(true); } } });
        document.body.appendChild(chip);
      } else if (!uv && chip) { chip.remove(); chip = null; }
    }
    if (vw) {
      vw.hidden = !S.canEdit;
      vw.addEventListener('click', function () { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); try { if (userView()) localStorage.removeItem('rs_userview'); else localStorage.setItem('rs_userview', '1'); } catch (e) {} applyView(); render(true); });
      applyView();
    }
    var out = $('meOut'); if (!window.reelSignOut) out.hidden = true;
    out.addEventListener('click', function () { if (window.reelSignOut) window.reelSignOut(); });
    var close = function () { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', function (e) { e.stopPropagation(); var open = menu.hidden; menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) { var f = menu.querySelector('a,button'); if (f) f.focus(); } });
    document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !menu.hidden) { close(); btn.focus(); } });
    menu.addEventListener('click', function (e) { if (e.target.tagName === 'A') close(); });
    wrap.hidden = false;
  }
  // The catalogue comes from the CDN and doesn't wait for Firebase.
  loadCatalogue();
  // If the account data never arrives, Tonight still shows picks after a few seconds.
  setTimeout(function () { if (!tnReady()) { S.tnForce = true; render(); } }, 5000);
  var cl = window.claude;
  if (!cl || typeof cl.use !== 'function') { clearTimeout(timer); S.loadMsg = 'Couldn’t start. Check firebase-config.js.'; render(true); return; }
  cl.use('user').then(function (u) {
    S.user = u;
    if (!u) return;
    return u.me().then(function (me) {
      S.uid = me.id; S.canEdit = !!me.canEdit; S.anon = !!me.anon; document.body.classList.toggle('nocnt', !seeN());
      if (S.canEdit) { $('adminLink').hidden = userView(); $('adminLink').setAttribute('href', '/admin'); adminMsgBadge(); }
      // An anonymous visitor keeps the Sign in button rather than an account menu.
      if (!S.anon) setupMeMenu(me);
    });
  }).catch(function () {}).then(function () {
    // Signed out: nothing more to wait for before Tonight picks (signed in waits for the profile and verdicts below).
    S.authDone = true; if ((!S.uid || S.canEdit) && S.loaded) render();
    return cl.use('assets').then(function (a) { S.assets = a; }).catch(function () {});
  }).then(function () { return cl.use('db'); }).then(function (db) {
    // Notices an admin sent (Admin › Notifications): anyone can read the current ones.
    if (db) db.collection('notices').orderBy('at', 'desc').limit(30).onSnapshot(function (snap) {
      var nowIso = new Date().toISOString();
      NF.notices = snap.docs.map(function (x) { var d = x.data() || {}; return { id: x.id, title: String(d.title || ''), body: String(d.body || ''), link: String(d.link || ''), at: String(d.at || ''), until: String(d.until || '') }; })
        .filter(function (n) { return n.title && n.at && (!n.until || n.until > nowIso); });
      nfBadge(); if (NF.open) nfDraw();
    }, function () {});
    watchAdminMsgs(db);
    // Admins: unpublished titles, which the public catalogue leaves out, so their pages can be previewed.
    if (S.canEdit && db) db.collection('movies').where('published', '==', false).onSnapshot(function (snap) {
      S.hiddenAdmin = {}; snap.docs.forEach(function (x) { S.hiddenAdmin[x.id] = { id: x.id, data: fixSection(x.data()) }; }); render();
    }, function () {});
    // Admins: live "Released in" for published English titles, so the Browse flags follow edits made in Admin.
    if (S.canEdit && db) {
      S.relAdmin = {};
      var relSnap = function (q) { q.onSnapshot(function (snap) { snap.docs.forEach(function (x) { S.relAdmin[x.id] = x.data().releasedIn; }); if (S.route === 'browse' || S.route === 'movies') render(); }, function () {}); };
      relSnap(db.collection('movies').where('releasedIn', '==', 'Worldwide'));
      relSnap(db.collection('movies').where('releasedIn', '==', 'US only').where('published', '==', true));
    }
    S.db = db;
    if (!db) { if (!S.hasCat) { clearTimeout(timer); S.loadMsg = 'Couldn’t connect to the catalogue. Check firebase-config.js.'; render(true); } return; }
    if (S.route === 'admin') startAdmin();
    dbWait.splice(0).forEach(function (fn) { fn(db); });
    db.collection('verdicts').onSnapshot(function (snap) {
      var o = {}; snap.docs.forEach(function (s) { o[s.id] = s.data(); });
      if (S.uid && writing.v && S.verdicts[S.uid]) o[S.uid] = S.verdicts[S.uid];
      S.verdicts = o;
      // After the first load, verdict changes only update scores and buttons on a drawn home page.
      if (S.verdictsIn && S.route === 'home' && S.lastDrawn === 'home:' && S.loaded) patchVerdicts(); else if (!(S.verdictsIn && S.loaded && patchTitleBits())) render();
      S.verdictsIn = true;
      flushPendingV();
    }, function () {});
    // Search phrases edited in Admin › Home page › Genres; without the doc the built-in list in js/genres.js stays.
    db.doc('settings/genres').onSnapshot(function (snap) {
      var d = snap.exists ? snap.data() : {};
      if (GEN.setPhrases) GEN.setPhrases(d && typeof d.phrases === 'object' ? d.phrases : {});
      var art = d && d.art && typeof d.art === 'object' ? d.art : {};
      if (JSON.stringify(art) !== JSON.stringify(S.genreArt || {})) { S.genreArt = art; if (S.route === 'home' && S.loaded) render(); }
    }, function () {});
    db.doc('settings/home').onSnapshot(function (snap) {
      var d = snap.exists ? snap.data() : {};
      S.featured = Array.isArray(d.featured) ? d.featured.filter(function (x) { return typeof x === 'string'; }) : [];
      S.homeImages = d.images && typeof d.images === 'object' ? d.images : {};
      S.slide = 0; render();
    }, function () {});
    db.doc('settings/moviesbanner').onSnapshot(function (snap) {
      var d = snap.exists ? snap.data() : {}, was = JSON.stringify(S.movFeatured || []);
      S.movFeatured = Array.isArray(d.featured) ? d.featured.filter(function (x) { return typeof x === 'string'; }) : [];
      var wi = JSON.stringify(S.movImages || {}); S.movImages = d.images && typeof d.images === 'object' ? d.images : {};
      if (wi !== JSON.stringify(S.movImages) && S.route === 'movies' && !S.play) drawHero();
      if (was !== JSON.stringify(S.movFeatured) && S.route === 'movies') { if (S.play) leaveHero(); S.slide = 0; render(); }
    }, function () {});
    db.doc('settings/tvbanner').onSnapshot(function (snap) {
      var d = snap.exists ? snap.data() : {}, was = JSON.stringify(S.tvFeatured || []);
      S.tvFeatured = Array.isArray(d.featured) ? d.featured.filter(function (x) { return typeof x === 'string'; }) : [];
      var wt = JSON.stringify(S.tvImages || {}); S.tvImages = d.images && typeof d.images === 'object' ? d.images : {};
      if (wt !== JSON.stringify(S.tvImages) && S.route === 'tvshows' && !S.play) drawHero();
      if (was !== JSON.stringify(S.tvFeatured) && S.route === 'tvshows') { if (S.play) leaveHero(); S.slide = 0; render(); }
    }, function () {});
    db.doc('settings/buttons').onSnapshot(function (snap) {
      var d = snap.exists ? snap.data() : {}, next = {};
      ['home', 'browse', 'lang', 'mylist', 'title'].forEach(function (k) { var x = d[k] || {}; next[k] = { book: x.book !== false, watch: x.watch !== false }; });
      var was = JSON.stringify(S.buttons || null); S.buttons = next;
      if (was !== JSON.stringify(next) && /^(home|browse|movies|tvshows|list|title)$/.test(S.route)) render();
    }, function () {});
    db.doc('settings/rows').onSnapshot(function (snap) {
      var d = snap.exists ? snap.data() : {}, ids = function (a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string'; }) : []; };
      var next = {}, prev = S.rowPins || window.RS_ROWS || {}, was = {};
      ROW_KEYS.forEach(function (k) { next[k] = ids(d[k]); was[k] = ids(prev[k]); });
      S.rowPins = next;
      if (JSON.stringify(next) !== JSON.stringify(was) && /^(home|browse|movies|title|vids)$/.test(S.route)) render();
    }, function () {});
    db.doc('settings/layout').onSnapshot(function (snap) {
      var was = JSON.stringify(homeLayout()), next = cleanLayout(snap.exists ? snap.data() : {}), first = !S.layoutLive;
      S.layout = next; S.layoutLive = true;
      if ((JSON.stringify(next) !== was && S.route === 'home') || (S.route === 'category' && (first || JSON.stringify(next) !== was))) render();
    }, function () {});
    db.doc('settings/popular').onSnapshot(function (snap) {
      var d = snap.exists ? snap.data() : {};
      S.popOrder = Array.isArray(d.order) ? d.order.filter(function (x) { return typeof x === 'string'; }) : [];
      if (S.route === 'people') render();
    }, function () {});
    db.collection('reviews').onSnapshot(function (snap) {
      var o = {}; snap.docs.forEach(function (s) { o[s.id] = s.data(); });
      if (S.uid && writing.r && S.reviews[S.uid]) o[S.uid] = S.reviews[S.uid];
      S.reviews = o; S.reviewsIn = true; render();
    }, function () {});
    if (S.uid) db.doc('data/users/' + S.uid + '/profile').onSnapshot(function (snap) {
      if (writing.m) return;
      var d = snap.exists ? snap.data() : {};
      if (d.ratedAt && typeof d.ratedAt === 'object') S.ratedAt = Object.assign({}, d.ratedAt, S.ratedAt || {});
      if (d.ratedOffDone) S.ratedOffDone = true;
      // The saved city fills in when this browser has none; a city picked here and not saved yet goes up to the profile.
      if (typeof d.city === 'string' && d.city && !S.city) { S.city = d.city; try { localStorage.setItem('rs_city', S.city); } catch (e) {} S.lastDrawn = null; render(true); }
      else if (S.city && !d.city && snap.exists) { try { S.db.doc('data/users/' + S.uid + '/profile').edit([{ field: 'city', value: S.city }]).catch(function () {}); } catch (e) {} }
      if (d.taste && typeof d.taste === 'object') S.taste = d.taste; if (d.tasteDone) S.tasteDone = d.tasteDone;
      // Auto-open for first-time users is off for now (taste setup opens only from the account menu). Restore to bring it back:
      // if (!snap.exists && !d.tasteDone && !S.mineLoaded) S.tasteAuto = true;
      var key = function (o) { return JSON.stringify([o.watchlist || [], o.following || [], o.faces || [], o.reminders || [], o.wtw || [], o.nope || [], o.seen || []]); };
      // Our own save coming back unchanged: nothing to redraw (a full home redraw here caused a second flicker).
      if (S.mineLoaded && key(d) === key(S.mine) && (!Array.isArray(d.apps) || JSON.stringify(d.apps) === JSON.stringify(S.mine.apps || []))) return;
      var pending = !S.mineLoaded && S.minePending ? S.mine : null;
      // A snapshot that lands while a tap is still unsaved (loaded, but the write hasn't gone out or come back) must not
      // wipe it: keep the titles added here that the saved copy doesn't have yet, and save them again.
      if (!pending && S.mineLoaded && S.mineSynced) {
        var un = {}, any = false;
        MINE_KEYS.forEach(function (k) { var was = Array.isArray(S.mineSynced[k]) ? S.mineSynced[k] : []; un[k] = (Array.isArray(S.mine[k]) ? S.mine[k] : []).filter(function (x) { return was.indexOf(x) === -1; }); if (un[k].length) any = true; });
        if (any) pending = un;
      }
      S.mine = mergeMine(d, pending || {});
      S.mineSynced = mergeMine(d, {}); if (Array.isArray(d.apps)) S.mineSynced.apps = d.apps.slice();
      if (Array.isArray(d.apps)) S.mine.apps = d.apps.slice(); else { var la = myApps(); if (la.length) { S.mine.apps = la; } }
      S.mineLoaded = true; S.minePending = false; render(); maybeAutoTaste(); setTimeout(maybeAutoTaste, 1500); setTimeout(maybeAutoTaste, 4000);
      if (pending) { var pm = S.pendingMsg; S.pendingMsg = null; saveMine(pm || null); }
      checkMineBackup();
    }, function () { if (S.minePending) toast('Couldn’t load your list, so your last change wasn’t saved. Reload to try again.'); });
  }).catch(function () { clearTimeout(timer); S.loadMsg = 'The catalogue is unavailable in this view.'; render(true); });
})();
