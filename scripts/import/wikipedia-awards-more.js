// More award pages for ReelAwards. Paste wikipedia-awards.js first, then this file, then run ReelAwards.collect() and ReelAwards.write().
// It only adds entries to ReelAwards.PAGES; the matching and writing are the same as before.
// Readers for the pages that are not wikitables of italic film names (the IIFA actor lists, the IIFA director table, the global lists).
(function () {
  var R = window.ReelAwards, P = R.PAGES;
  var clean = function (s) { return String(s || '').replace(/\[[^\]]*\]/g, '').replace(/[†‡§*]/g, '').replace(/\s+/g, ' ').trim(); };
  var linkOf = function (i) { var a = i.querySelector('a'); return a ? decodeURIComponent((a.getAttribute('href') || '').replace(/^.*\/wiki\//, '')).replace(/_/g, ' ') : ''; };

  // A table whose heading row has Year and Film (some are not styled as wikitables). Winners only unless the table says otherwise.
  function yearTable(html, withPerson) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), out = [];
    doc.querySelectorAll('table').forEach(function (t) {
      var hd = t.rows[0] ? [].map.call(t.rows[0].cells, function (c) { return c.textContent.trim().toLowerCase(); }) : [];
      var yc = hd.findIndex(function (h) { return /^year/.test(h); }), fc = hd.findIndex(function (h) { return /^film|^title|^work/.test(h); });
      if (yc < 0 || fc < 0) return;
      var pc = hd.findIndex(function (h, i) { return i !== yc && i !== fc && /director|actor|actress|recipient|winner|name/.test(h); });
      var last = '';
      [].slice.call(t.rows, 1).forEach(function (tr) {
        var c = tr.cells, off = 0;
        // A year cell spanning several rows is missing from the later ones.
        var y = (c[yc] && c[yc].textContent.match(/((?:19|20)\d{2})/) || [])[1];
        if (y) last = y; else if (c.length < hd.length) off = hd.length - c.length;
        var fcell = c[fc - off]; if (!fcell) return;
        var i = fcell.querySelector('i') || fcell;
        var name = clean(i.textContent); if (!name) return;
        out.push({ year: y || last, film: name, link: i.querySelector ? linkOf(i) : '', person: withPerson && pc >= 0 && c[pc - off] ? clean(c[pc - off].textContent) : '', won: true });
      });
    });
    return out;
  }

  // A list: "<li><b>2000 Person – <i>Film</i></b> …<ul><li>Nominee – <i>Film</i></li>…</ul></li>". Bold is the winner.
  function yearList(html, withPerson) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), out = [];
    doc.querySelectorAll('li').forEach(function (li) {
      var b = li.querySelector(':scope > b'); if (!b) return;
      var m = b.textContent.match(/^\s*((?:19|20)\d{2})\b/); if (!m) return;
      var year = m[1];
      var read = function (el, won) {
        var i = el.querySelector('i'); if (!i) return;
        var txt = clean(el.textContent.split('–')[0].replace(/^\s*(?:19|20)\d{2}\s*/, ''));
        out.push({ year: year, film: clean(i.textContent), link: linkOf(i), person: withPerson ? txt : '', won: won });
      };
      read(b, true);
      li.querySelectorAll(':scope > ul > li').forEach(function (n) { read(n, false); });
    });
    return out;
  }
  R.yearTable = yearTable; R.yearList = yearList;
  // Tamil Nadu pages put the year in the person column for some tables.
  function noYearPerson(f) { return function (html) { return f(html).map(function (r) { if (/^\s*(19|20)\d{2}/.test(r.person)) r.person = ''; return r; }); }; }
  var base = function (withPerson, winnersOnly) { return function (html) { return R.parsePage(html, withPerson, winnersOnly); }; };

  var CATS = [['Best Film', 'Film', false], ['Best Director', 'Director', true], ['Best Actor', 'Actor', true], ['Best Actress', 'Actress', true]];

  // IIFA
  P.push(['IIFA Awards', 'Best Director', 'IIFA Award for Best Director', true, function (h) { return yearTable(h, true); }]);
  P.push(['IIFA Awards', 'Best Actor', 'IIFA Award for Best Actor', true, function (h) { return yearList(h, true); }]);
  P.push(['IIFA Awards', 'Best Actress', 'IIFA Award for Best Actress', true, function (h) { return yearList(h, true); }]);

  // Filmfare South, one page per language and category.
  ['Telugu', 'Tamil', 'Kannada', 'Malayalam'].forEach(function (l) {
    CATS.forEach(function (c) { P.push(['Filmfare Awards South', c[0] + ' (' + l + ')', 'Filmfare Award for ' + c[0] + ' – ' + l, c[2]]); });
  });

  // State awards.
  [['Kerala State Film Awards', 'Kerala State Film Award'], ['Karnataka State Film Awards', 'Karnataka State Film Award'], ['Tamil Nadu State Film Awards', 'Tamil Nadu State Film Award']].forEach(function (s) {
    CATS.forEach(function (c) { P.push([s[0], c[0], s[1] + ' for ' + c[0], c[2], noYearPerson(base(c[2], false))]); });
  });

  // Screen Awards.
  CATS.forEach(function (c) { P.push(['Screen Awards', c[0], 'Screen Award for ' + c[0], c[2]]); });
  P.push(['Screen Awards', 'Best Actor (Critics)', 'Screen Award for Best Actor (Critics)', true]);
  P.push(['Screen Awards', 'Best Actress (Critics)', 'Screen Award for Best Actress (Critics)', true]);

  // Nandi, Maharashtra, Filmfare Marathi, IFFI.
  [['Best Feature Film', 'Nandi Award for Best Feature Film', false], ['Best Director', 'Nandi Award for Best Director', true], ['Best Actor', 'Nandi Award for Best Actor', true], ['Best Actress', 'Nandi Award for Best Actress', true]]
    .forEach(function (c) { P.push(['Nandi Awards', c[0], c[1], c[2]]); });
  P.push(['Maharashtra State Film Awards', 'Best Film', 'Maharashtra State Film Awards', false]);
  P.push(['Maharashtra State Film Awards', 'Best Director', 'Maharashtra State Film Award for Best Director', true]);
  P.push(['Filmfare Awards Marathi', 'Best Film', 'Filmfare Awards Marathi', false]);
  P.push(['Filmfare Awards Marathi', 'Best Director', 'Filmfare Award for Best Director – Marathi', true]);
  P.push(['IFFI', 'Golden Peacock', 'Golden Peacock', false]);
  // Global winners (used with ReelAwardFilms.plan({ global: true, wonOnly: true })).
  [['Academy Awards', 'Best Picture', 'Academy Award for Best Picture', false], ['Academy Awards', 'Best Director', 'Academy Award for Best Director', true],
   ['Academy Awards', 'Best Actor', 'Academy Award for Best Actor', true], ['Academy Awards', 'Best Actress', 'Academy Award for Best Actress', true],
   ['Academy Awards', 'Best International Feature Film', 'Academy Award for Best International Feature Film', false],
   ['Golden Globe Awards', 'Best Motion Picture \u2013 Drama', 'Golden Globe Award for Best Motion Picture \u2013 Drama', false],
   ['Golden Globe Awards', 'Best Motion Picture \u2013 Musical or Comedy', 'Golden Globe Award for Best Motion Picture \u2013 Musical or Comedy', false],
   ['Golden Globe Awards', 'Best Director', 'Golden Globe Award for Best Director', true], ['Golden Globe Awards', 'Best Foreign Language Film', 'Golden Globe Award for Best Foreign Language Film', false],
   ['BAFTA Awards', 'Best Film', 'BAFTA Award for Best Film', false], ['BAFTA Awards', 'Best Direction', 'BAFTA Award for Best Direction', true],
   ['BAFTA Awards', 'Best Film Not in the English Language', 'BAFTA Award for Best Film Not in the English Language', false],
   ['Cannes Film Festival', "Palme d'Or", "Palme d'Or", false], ['Cannes Film Festival', 'Grand Prix', 'Grand Prix (Cannes Film Festival)', false],
   ['Venice Film Festival', 'Golden Lion', 'Golden Lion', false], ['Berlin International Film Festival', 'Golden Bear', 'Golden Bear', false],
   ['Toronto International Film Festival', "People's Choice Award", "TIFF People's Choice Award", false], ['Asian Film Awards', 'Best Film', 'Asian Film Award for Best Film', false]]
    .forEach(function (a) { P.push(a); });

  // More global categories (supporting acting, screenplays, craft, extra festival prizes).
  [['Academy Awards', 'Best Supporting Actor', 'Academy Award for Best Supporting Actor', true], ['Academy Awards', 'Best Supporting Actress', 'Academy Award for Best Supporting Actress', true],
   ['Academy Awards', 'Best Original Screenplay', 'Academy Award for Best Original Screenplay', true], ['Academy Awards', 'Best Adapted Screenplay', 'Academy Award for Best Adapted Screenplay', true],
   ['Academy Awards', 'Best Animated Feature', 'Academy Award for Best Animated Feature', false], ['Academy Awards', 'Best Cinematography', 'Academy Award for Best Cinematography', true],
   ['Academy Awards', 'Best Documentary Feature', 'Academy Award for Best Documentary Feature Film', false],
   ['Golden Globe Awards', 'Best Actor \u2013 Drama', 'Golden Globe Award for Best Actor \u2013 Motion Picture Drama', true], ['Golden Globe Awards', 'Best Actress \u2013 Drama', 'Golden Globe Award for Best Actress \u2013 Motion Picture Drama', true],
   ['Golden Globe Awards', 'Best Actor \u2013 Musical or Comedy', 'Golden Globe Award for Best Actor \u2013 Motion Picture Musical or Comedy', true], ['Golden Globe Awards', 'Best Actress \u2013 Musical or Comedy', 'Golden Globe Award for Best Actress \u2013 Motion Picture Musical or Comedy', true],
   ['Golden Globe Awards', 'Best Supporting Actor', 'Golden Globe Award for Best Supporting Actor \u2013 Motion Picture', true], ['Golden Globe Awards', 'Best Supporting Actress', 'Golden Globe Award for Best Supporting Actress \u2013 Motion Picture', true],
   ['Golden Globe Awards', 'Best Screenplay', 'Golden Globe Award for Best Screenplay', true],
   ['BAFTA Awards', 'Best Actor in a Leading Role', 'BAFTA Award for Best Actor in a Leading Role', true], ['BAFTA Awards', 'Best Actress in a Leading Role', 'BAFTA Award for Best Actress in a Leading Role', true],
   ['BAFTA Awards', 'Best Actor in a Supporting Role', 'BAFTA Award for Best Actor in a Supporting Role', true], ['BAFTA Awards', 'Best Actress in a Supporting Role', 'BAFTA Award for Best Actress in a Supporting Role', true],
   ['BAFTA Awards', 'Best Original Screenplay', 'BAFTA Award for Best Original Screenplay', true], ['BAFTA Awards', 'Best Adapted Screenplay', 'BAFTA Award for Best Adapted Screenplay', true],
   ['Cannes Film Festival', 'Jury Prize', 'Jury Prize (Cannes Film Festival)', false], ['Cannes Film Festival', 'Best Director', 'Cannes Film Festival Award for Best Director', true],
   ['Cannes Film Festival', 'Best Actor', 'Cannes Film Festival Award for Best Actor', true], ['Cannes Film Festival', 'Best Actress', 'Cannes Film Festival Award for Best Actress', true],
   ['Berlin International Film Festival', 'Silver Bear Grand Jury Prize', 'Silver Bear Grand Jury Prize', false],
   ['Venice Film Festival', 'Grand Jury Prize', 'Grand Jury Prize (Venice Film Festival)', false], ['Venice Film Festival', 'Silver Lion', 'Silver Lion', true]]
    .forEach(function (a) { P.push(a); });
})();
