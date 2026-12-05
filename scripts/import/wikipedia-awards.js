// Import past award winners (and nominees, where Wikipedia lists them) from Wikipedia's "<Award> for Best X" list
// pages into each matching title's `awards` field. Runs in the browser console on moodnflix.com/admin while signed in
// as an admin (same pattern as scripts/import/wikipedia-critics.js).
//
//   await ReelAwards.collect()        reads the Wikipedia pages below and matches rows to MoodnFlix titles
//   ReelAwards.summary()              counts per award, and rows that matched no title
//   await ReelAwards.write()          adds the matched rows to each title's awards (never removes; skips duplicates)
//
// Facts only (award, year, category, won or nominated, person), each from the list page named in PAGES. A row matches a
// title when the film's name matches and the release year is within two years before the ceremony year. Rows that match
// no title on MoodnFlix are left out; ambiguous ones (two titles with the same name and a close year) too.
(function () {
  var API = 'https://en.wikipedia.org/w/api.php?format=json&origin=*&redirects=1&';
  var LANGS = ['Telugu', 'Tamil', 'Kannada', 'Malayalam'];
  var NAT_LANGS = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Marathi', 'Bengali', 'Punjabi', 'Gujarati', 'Odia', 'Assamese'];
  // [award name as stored, category as stored, Wikipedia page, person column?]
  var PAGES = [
    ['Filmfare Awards', 'Best Film', 'Filmfare Award for Best Film', false],
    ['Filmfare Awards', 'Best Director', 'Filmfare Award for Best Director', true],
    ['Filmfare Awards', 'Best Actor', 'Filmfare Award for Best Actor', true],
    ['Filmfare Awards', 'Best Actress', 'Filmfare Award for Best Actress', true],
    ['IIFA Awards', 'Best Film', 'IIFA Award for Best Film', false],
    // IIFA's director, actor and actress pages are not tables yet; add them when they are.
    ['National Film Awards', 'Best Feature Film', 'National Film Award for Best Feature Film', false],
    ['National Film Awards', 'Best Direction', 'National Film Award for Best Direction', true],
    ['National Film Awards', 'Best Actor', 'National Film Award for Best Actor in a Leading Role', true],
    ['National Film Awards', 'Best Actress', 'National Film Award for Best Actress in a Leading Role', true],
    ['National Film Awards', 'Best Popular Film Providing Wholesome Entertainment', 'National Film Award for Best Popular Film Providing Wholesome Entertainment', false]
  ].concat(NAT_LANGS.map(function (l) { return ['National Film Awards', 'Best ' + l + ' Feature Film', 'National Film Award for Best ' + l + ' Feature Film', false]; }))
   .concat([].concat.apply([], LANGS.map(function (l) { return [
     ['SIIMA', 'Best Film (' + l + ')', 'SIIMA Award for Best Film – ' + l, false],
     ['SIIMA', 'Best Director (' + l + ')', 'SIIMA Award for Best Director – ' + l, true],
     ['SIIMA', 'Best Actor (' + l + ')', 'SIIMA Award for Best Actor – ' + l, true],
     ['SIIMA', 'Best Actress (' + l + ')', 'SIIMA Award for Best Actress – ' + l, true]]; })));

  function norm(t) {
    return String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ')
      .replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }
  // A wikitable as a grid, rowspans and colspans filled in: grid[r][c] = { td, row }.
  function grid(table) {
    var out = [], trs = table.querySelectorAll(':scope > tbody > tr, :scope > tr');
    trs.forEach(function (tr, r) {
      out[r] = out[r] || []; var c = 0;
      tr.querySelectorAll(':scope > td, :scope > th').forEach(function (td) {
        while (out[r][c]) c++;
        var rs = +td.getAttribute('rowspan') || 1, cs = +td.getAttribute('colspan') || 1;
        for (var i = 0; i < rs; i++) for (var j = 0; j < cs; j++) { out[r + i] = out[r + i] || []; out[r + i][c + j] = { td: td, tr: tr, own: i === 0 && j === 0 }; }
        c += cs;
      });
    });
    return out;
  }
  function hl(tr, td) {
    var st = ((tr.getAttribute('style') || '') + ' ' + (td ? td.getAttribute('style') || '' : '')).toLowerCase();
    return /background/.test(st) && !/#f2f2f2|#eaecf0|#ddd\b|#ccc\b|#dcdcdc|#efefef|#eeeeee|#eee\b|#bebebe/.test(st);
  }
  function parsePage(html, withPerson, winnersOnly) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), rows = [];
    doc.querySelectorAll('table.wikitable').forEach(function (t) {
      // IIFA pages have one table per year, the year in the caption ("2000 (1st)").
      var g = grid(t), tmp = [], tyear = ((t.caption ? t.caption.textContent : '').match(/\b((?:19|20)\d{2})\b/) || [])[1] || '';
      // The person column, by its heading (Recipient, Actor, Director…), so a Role or Language column is never taken for it.
      var pcol = -1;
      (g[0] || []).forEach(function (x, c) { if (pcol < 0 && x && x.td.tagName === 'TH') { var hd = x.td.textContent.trim(); if (/recipient|actor|actress|director|nominee|winner|name|artist|performer/i.test(hd) && !/film|role|character|language|year|producer|production|ceremony|photo/i.test(hd)) pcol = c; } });
      g.forEach(function (cells) {
        if (!cells || !cells.length) return;
        var tr = cells[cells.length - 1].tr, year = '', film = null, person = '', bold = false, light = false;
        cells.forEach(function (x) {
          if (!x) return;
          var txt = x.td.textContent.replace(/\[\d+\]/g, '').trim();
          if (!year && txt.length < 40) { var y = txt.match(/^((?:19|20)\d{2})\b/); if (y) year = y[1]; }
          if (!film) {
            var i = x.td.querySelector('i');
            if (i && i.textContent.trim()) {
              var a = i.querySelector('a') || (i.closest('a'));
              film = { name: i.textContent.replace(/\[\d+\]/g, '').trim(), link: a ? decodeURIComponent((a.getAttribute('href') || '').replace(/^.*\/wiki\//, '').replace(/^\.\//, '')).replace(/_/g, ' ') : '' };
              if (i.closest('b') || i.querySelector('b')) bold = true;
              if (hl(x.tr, x.td)) light = true;
            }
          }
        });
        if (!film) return;
        // Recipient cells are often row headers (th), so a th counts here, except in the heading row itself.
        if (withPerson && pcol >= 0 && cells[pcol] && cells[pcol].tr !== (g[0] && g[0][pcol] && g[0][pcol].tr)) {
          var pc = cells[pcol].td;
          person = pc.textContent.replace(/\[[^\]]*\]/g, '').replace(/[†‡§*]/g, '').replace(/\((posthumous|shared)[^)]*\)/gi, '').replace(/\s+/g, ' ').trim();
          if (pc.querySelector('b')) bold = true;
        } else if (withPerson) {
          cells.some(function (x) {
            if (!x || x.td.tagName === 'TH') return false;
            if (x.td.querySelector('i')) return false;
            var a = x.td.querySelector('a'), txt = (a ? a.textContent : x.td.textContent).replace(/\[\d+\]/g, '').trim();
            if (!txt || /^\s*(19|20)\d{2}/.test(txt) || /awards?|ceremony|\d+(st|nd|rd|th)\b/i.test(txt)) return false;
            if (txt.length > 60) return false;
            person = txt; if (x.td.querySelector('b')) bold = true; return true;
          });
        }
        light = light || hl(tr);
        tmp.push({ year: year || tyear, film: film.name, link: film.link, person: person, bold: bold, light: light });
      });
      // Winners are the bold rows, or else the highlighted ones; a table where every row looks the same lists winners only.
      // The National Film Awards pages list winners only, whatever their row colours mean.
      var nb = tmp.filter(function (r) { return r.bold; }).length, nl = tmp.filter(function (r) { return r.light; }).length, n = tmp.length;
      var by = nb && nb < n ? 'bold' : nl && nl < n ? 'light' : '';
      tmp.forEach(function (r) { r.won = winnersOnly || !by ? true : !!r[by]; delete r.bold; delete r.light; if (r.year) rows.push(r); });
    });
    return rows;
  }
  async function wiki(page) { // Wikipedia answers 429 when pushed; wait and try again
    for (var k = 0; k < 6; k++) {
      var res = await fetch(API + 'action=parse&prop=text&page=' + encodeURIComponent(page));
      if (res.status === 429) { await new Promise(function (r) { setTimeout(r, 1500 * (k + 1)); }); continue; }
      var r = await res.json(); return r && r.parse ? r.parse.text['*'] : null;
    }
    return null;
  }
  var R = window.ReelAwards = { rows: [], misses: [], pages: {} };
  // For scripts that add pages (wikipedia-awards-more.js): the page list, the table reader and the page fetcher.
  R.PAGES = PAGES; R.parsePage = parsePage; R.wiki = wiki; R.norm = norm;
  R.collect = async function (only) { // only: a regex on the award name, to read just those awards
    var cat = await fetch(window.RS_CAT || '/catalogue.json').then(function (x) { return x.json(); });
    var movies = cat.movies.filter(function (m) { return m.data && m.data.title; });
    var byName = {};
    movies.forEach(function (m) { [m.data.title].concat(m.data.aka || []).forEach(function (t) { var k = norm(t); if (k) (byName[k] = byName[k] || []).push(m); }); });
    R.rows = []; R.misses = []; R.pages = {};
    for (var i = 0; i < PAGES.length; i++) {
      var p = PAGES[i]; if (only && !only.test(p[0])) continue;
      var html = await wiki(p[2]);
      if (!html) { R.pages[p[2]] = 'missing'; continue; }
      // A page entry may carry its own reader as a fifth item (for pages that are lists, not tables).
      var rows = p[4] ? p[4](html) : parsePage(html, p[3], p[0] === 'National Film Awards'); R.pages[p[2]] = rows.length;
      rows.forEach(function (r) {
        var Y = +r.year, ly = (r.link.match(/\((\d{4})[^)]*film\)/) || [])[1];
        var cands = (byName[norm(r.film)] || byName[norm(r.link)] || []).filter(function (m) {
          var y = +String(m.data.releaseDate || '').slice(0, 4); if (!y) return false;
          return ly ? y === +ly : y >= Y - 2 && y <= Y;
        });
        // Several close matches: keep the one released the year before the ceremony, if there is exactly one.
        if (cands.length > 1) { var c1 = cands.filter(function (m) { return +String(m.data.releaseDate).slice(0, 4) === Y - 1; }); if (c1.length === 1) cands = c1; }
        if (cands.length !== 1) { R.misses.push({ award: p[0], category: p[1], year: r.year, film: r.film, n: cands.length, link: r.link, won: r.won, person: r.person, src: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p[2].replace(/ /g, '_')) }); return; }
        var e = { award: p[0], year: r.year, category: p[1], result: r.won ? 'Won' : 'Nominated' };
        if (r.person) e.person = r.person;
        R.rows.push({ id: cands[0].id, title: cands[0].data.title, e: e, src: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p[2].replace(/ /g, '_')) });
      });
    }
    // Some pages do not mark winners. A year-and-category group with no winner at all cannot be told from nominees, and a
    // winner must never be saved as a nominee, so leave those groups out.
    var gk = function (a, c, y) { return a + '|' + c + '|' + y; }, has = {};
    R.rows.forEach(function (r) { if (r.e.result === 'Won') has[gk(r.e.award, r.e.category, r.e.year)] = 1; });
    R.misses.forEach(function (m) { if (m.won) has[gk(m.award, m.category, m.year)] = 1; });
    R.rows = R.rows.filter(function (r) { return has[gk(r.e.award, r.e.category, r.e.year)]; });
    return R.summary();
  };
  R.summary = function () {
    var by = {}; R.rows.forEach(function (r) { var k = r.e.award; by[k] = by[k] || { rows: 0, won: 0, titles: {} }; by[k].rows++; if (r.e.result === 'Won') by[k].won++; by[k].titles[r.id] = 1; });
    Object.keys(by).forEach(function (k) { by[k].titles = Object.keys(by[k].titles).length; });
    return { pages: R.pages, matched: R.rows.length, unmatched: R.misses.length, byAward: by };
  };
  function key(a) { return [a.award, a.year, a.category, a.person || ''].map(function (x) { return String(x || '').toLowerCase().trim(); }).join('|'); }
  R.write = async function (opts) {
    opts = opts || {};
    var db = window.claude.use('db'), byId = {};
    if (db && db.then) db = await db;
    R.rows.forEach(function (r) { (byId[r.id] = byId[r.id] || []).push(r.e); });
    var ids = Object.keys(byId), done = 0, added = 0, failed = [];
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      try {
        var snap = await db.doc('movies/' + id).get(); if (!snap.exists) { failed.push(id + ': not found'); continue; }
        var cur = Array.isArray(snap.data().awards) ? snap.data().awards : [], have = {};
        cur.forEach(function (a) { have[key(a)] = 1; });
        var add = byId[id].filter(function (a) { var k = key(a); if (have[k]) return false; have[k] = 1; return true; });
        if (!add.length) { done++; continue; }
        if (!opts.dry) await db.doc('movies/' + id).update({ awards: cur.concat(add), updatedAt: new Date().toISOString() });
        added += add.length; done++;
      } catch (e) { failed.push(id + ': ' + (e && e.message)); }
    }
    return { titles: done, added: added, failed: failed };
  };
})();
