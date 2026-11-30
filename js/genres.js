// MoodnFlix genres: one table for the site (app/main.js), the admin (app/admin.js) and the build (scripts/build.mjs).
//
// Two levels. TOP genres are the ones visitors see: Browse chips and the /genre/<slug> pages. FINE genres sit under one
// or two top genres ("Heist" is under Action and Thriller), and only the admin offers them. A few fine genres have no
// top genre (TV formats such as Reality); they help the admin find titles but don't put a title on any genre page.
//
// A title's genres are stored as text in its `genre` field, main genre first: "Crime, Heist, Thriller". Older titles
// hold free text ("Romantic drama"); LEGACY reads those words into top genres, as the site always has.
(function (root) {
  var TOP = ['Action', 'Comedy', 'Drama', 'Thriller', 'Horror', 'Romance', 'Family', 'Animated', 'Biopic', 'Mythological', 'War', 'Sci-fi'];
  // Fine genre → its top genre(s). Order within a top genre is the order the admin lists them.
  var FINE = [
    ['Adventure', ['Action']], ['Masala', ['Action', 'Drama']], ['Spy', ['Action', 'Thriller']], ['Heist', ['Action', 'Thriller']],
    ['Superhero', ['Action', 'Sci-fi']], ['Gangster', ['Action', 'Thriller']], ['Disaster', ['Action', 'Thriller']], ['Western', ['Action']],
    ['Romantic comedy', ['Comedy', 'Romance']], ['Black comedy', ['Comedy']], ['Horror comedy', ['Comedy', 'Horror']], ['Satire', ['Comedy']], ['Sitcom', ['Comedy']],
    ['Social', ['Drama']], ['Political', ['Drama']], ['Legal', ['Drama']], ['Medical', ['Drama']], ['Sports', ['Drama']], ['Historical', ['Drama']],
    ['Period', ['Drama']], ['Melodrama', ['Drama']], ['Soap opera', ['Drama']], ['Anthology', ['Drama']], ['Coming-of-age', ['Drama', 'Family']], ['Teen', ['Drama', 'Family']],
    ['Crime', ['Thriller']], ['Mystery', ['Thriller']], ['Psychological', ['Thriller', 'Drama']], ['Survival', ['Thriller', 'Drama']],
    ['Supernatural', ['Horror']],
    ['Erotic', ['Romance']],
    ["Children's", ['Family']], ['Musical', ['Family']],
    ['Devotional', ['Mythological']],
    ['Fantasy', ['Sci-fi']],
    // No top genre: admin-only labels.
    ['Christmas', []], ['Documentary', []], ['Reality', []], ['Game show', []], ['Quiz show', []], ['Talk show', []]
  ];
  // Words in free-text genres → top genre (unchanged from the site's original rules, so old titles stay where they were).
  var LEGACY = [['Action', /action|spy|superhero|heist/], ['Comedy', /comed|rom-com/], ['Drama', /drama/], ['Thriller', /thriller|mystery|crime/], ['Horror', /horror/],
    ['Romance', /roman|rom-com/], ['Family', /family/], ['Animated', /animat/], ['Biopic', /biograph|biopic/], ['Mythological', /myth|epic/], ['War', /war/], ['Sci-fi', /science|sci-fi/]];

  var parentsOf = {}, all = TOP.slice();
  FINE.forEach(function (f) { parentsOf[f[0].toLowerCase()] = f[1]; all.push(f[0]); });
  var topLc = {}; TOP.forEach(function (t) { topLc[t.toLowerCase()] = t; });

  function parts(s) { return String(s || '').split(/[,/;]/).map(function (p) { return p.trim(); }).filter(Boolean); }
  // The top genres a genre text puts a title under, in TOP order.
  function tops(s) {
    var lc = String(s || '').toLowerCase(), have = {};
    LEGACY.forEach(function (r) { if (r[1].test(lc)) have[r[0]] = 1; });
    parts(lc).forEach(function (p) {
      if (topLc[p]) have[topLc[p]] = 1;
      (parentsOf[p] || []).forEach(function (t) { have[t] = 1; });
    });
    return TOP.filter(function (t) { return have[t]; });
  }
  // Fine genres under a top genre, for grouped menus.
  function under(top) { return FINE.filter(function (f) { return f[1].indexOf(top) !== -1; }).map(function (f) { return f[0]; }); }
  function orphans() { return FINE.filter(function (f) { return !f[1].length; }).map(function (f) { return f[0]; }); }
  function isTop(g) { return !!topLc[String(g || '').toLowerCase()]; }
  function parents(g) { return (parentsOf[String(g || '').toLowerCase()] || []).slice(); }

  var G = { TOP: TOP, FINE: FINE, ALL: all, tops: tops, under: under, orphans: orphans, isTop: isTop, parents: parents, parts: parts };
  if (typeof module !== 'undefined' && module.exports) module.exports = G; else root.MNF_GENRES = G;
})(typeof window !== 'undefined' ? window : this);
