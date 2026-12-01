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

  // Other words people use for each genre, for the site search ("courtroom drama" finds Legal). Kept in step with the
  // "Similar phrases" column of the MoodnFlix genres Sheet.
  var PHRASES = {
    'Action': 'action-packed, action entertainer, action flick, fight film, mass action, stunt film',
    'Adventure': 'adventure film, quest, journey film, expedition, treasure hunt, road movie, travel film',
    'Masala': 'masala entertainer, mass entertainer, commercial entertainer, potboiler, paisa vasool, all-in-one entertainer',
    'Spy': 'espionage, spy thriller, secret agent, undercover agent, intelligence thriller, RAW agent film',
    'Heist': 'robbery film, caper, bank heist, con film, crime caper, loot',
    'Superhero': 'superhero film, comic book movie, superpowers, masked hero, vigilante hero',
    'Gangster': 'underworld, mafia, gang war, mob film, don film, crime lord',
    'Disaster': 'disaster film, catastrophe, natural disaster, apocalypse, end of the world',
    'Western': 'cowboy film, wild west, frontier film, curry western, dacoit film',
    'Comedy': 'comedy film, funny, comic, laugh riot, comedy of errors, slapstick, humour',
    'Romantic comedy': 'rom-com, romcom, love comedy, feel-good romance',
    'Black comedy': 'dark comedy, dark humour, black humour, gallows humour',
    'Horror comedy': 'horror-comedy, comedy horror, horror-com, ghost comedy, spooky comedy',
    'Satire': 'satirical, parody, spoof, social satire, political satire, lampoon',
    'Sitcom': 'situation comedy, comedy series, family sitcom, comedy show',
    'Drama': 'drama film, dramatic, emotional drama, slice of life, character study',
    'Social': 'social drama, social issue film, message movie, socially relevant, issue-based',
    'Political': 'political drama, political thriller, election drama, politics, power struggle',
    'Legal': 'courtroom drama, legal drama, courtroom, trial film, lawyer film, court case',
    'Medical': 'medical drama, hospital drama, doctor film, medical thriller',
    'Sports': 'sports drama, sports film, sports biopic, cricket film, underdog sports story',
    'Historical': 'historical drama, history film, historical epic, based on history',
    'Period': 'period drama, period piece, costume drama, period action, set in the past',
    'Melodrama': 'melodramatic, tearjerker, weepie, emotional saga, family melodrama',
    'Soap opera': 'soap, daily soap, TV serial, saas-bahu drama',
    'Anthology': 'anthology film, portmanteau film, multiple stories, short stories, segments',
    'Coming-of-age': 'coming of age, growing up, campus drama, college film, school life',
    'Teen': 'teen film, teenage, high school, youth film, college romance',
    'Thriller': 'thriller film, suspense, suspense thriller, edge-of-the-seat, gripping',
    'Crime': 'crime thriller, crime drama, cop film, police drama, true crime, neo-noir, noir',
    'Mystery': 'whodunit, murder mystery, detective film, investigation, investigative thriller',
    'Psychological': 'psychological thriller, psychological drama, mind-bending, mind games, psycho thriller',
    'Survival': 'survival thriller, survival drama, trapped, against all odds, wilderness survival',
    'Horror': 'horror film, scary, spooky, slasher, haunted house, ghost film, creepy',
    'Supernatural': 'paranormal, ghost story, possession, occult, black magic, spirits',
    'Romance': 'romantic, love story, romantic drama, romantic film, love saga',
    'Erotic': 'erotic thriller, adult, sensual, bold, steamy',
    'Family': 'family drama, family entertainer, family film, family-friendly, wholesome',
    "Children's": "kids film, kids, children's film, for kids, kid-friendly",
    'Musical': 'musical drama, music film, dance film, song-and-dance, musical romance',
    'Animated': 'animation, animated film, cartoon, CGI animation, 3D animation, anime',
    'Biopic': 'biography, biographical, life story, based on a real person, true story',
    'Mythological': 'mythology, mythological epic, epic, Ramayana, Mahabharata, puranic',
    'Devotional': 'bhakti, religious, spiritual, faith-based, devotional drama',
    'War': 'war film, war drama, military, army film, battle, patriotic',
    'Sci-fi': 'science fiction, sci fi, futuristic, space film, time travel, dystopian',
    'Fantasy': 'fantasy film, magical, fairy tale, fantasy adventure, sword and sorcery',
    'Christmas': 'holiday, holiday film, Christmas film, Xmas, festive',
    'Documentary': 'docu, docuseries, documentary film, non-fiction',
    'Reality': 'reality show, reality TV, unscripted, competition show',
    'Game show': 'game contest, competition show, prize show',
    'Quiz show': 'quiz, quiz contest, trivia show',
    'Talk show': 'chat show, celebrity talk show, interview show, late-night show'
  };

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

  // Whether a genre text puts a title under genre g: a top genre in any way (see tops), a finer genre when it is one of
  // the parts or a whole word in old free text ("Heist thriller").
  function has(s, g) {
    if (isTop(g)) return tops(s).indexOf(topLc[g.toLowerCase()]) !== -1;
    var lc = String(s || '').toLowerCase(), gl = String(g || '').toLowerCase();
    if (parts(lc).indexOf(gl) !== -1) return true;
    return new RegExp('(^|[^a-z])' + gl.replace(/[^a-z0-9]/g, '.') + '([^a-z]|$)').test(lc);
  }

  // ---------- search by phrase ----------
  // Both the query and every phrase are cut to their key words the same way: lower case, punctuation to spaces, and
  // filler ("best", "movies", "on") dropped. So "Best rom-com movies" and "rom-com" both come to "rom com".
  var FILLER = /\b(the|a|an|of|in|on|to|for|with|and|best|top|good|great|new|latest|recent|indian|watch|list|some|any|movies?|films?|cinema|series|web|shows?|tv|ott|streaming|online|free|full|hd)\b/g;
  // Plurals come to their singular on both sides: comedies → comedy, superheroes → superhero, thrillers → thriller.
  function stem(w) { return w.length > 4 && /ies$/.test(w) ? w.slice(0, -3) + 'y' : w.length > 5 && /oes$/.test(w) ? w.slice(0, -2) : w.length > 4 && /[^s]s$/.test(w) ? w.slice(0, -1) : w; }
  function key(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(FILLER, ' ').split(' ').filter(Boolean).map(stem).join(' '); }
  var NAMEKEYS = {}; all.forEach(function (g) { NAMEKEYS[key(g)] = 1; }); // a phrase that is another genre's own name ("comedy series" → comedy) is left out
  var CANDS = [];
  function buildCands() {
    CANDS = all.map(function (g) {
      var own = key(g), list = [g].concat(String(PHRASES[g] || '').split(',')).map(key).filter(function (c) { return c && (c === own || !NAMEKEYS[c]); });
      return [g, list.filter(function (c, i) { return list.indexOf(c) === i; })];
    });
  }
  buildCands();
  // Phrases edited in Admin › Home page › Genres (settings/genres) replace the built-in ones, genre by genre; a genre
  // the admin hasn't saved keeps the list above. Unknown genre names are ignored.
  var BUILTIN = {}; Object.keys(PHRASES).forEach(function (g) { BUILTIN[g] = PHRASES[g]; });
  function setPhrases(map) {
    var next = {}; Object.keys(BUILTIN).forEach(function (g) { next[g] = BUILTIN[g]; });
    Object.keys(map || {}).forEach(function (g) { if (all.indexOf(g) !== -1 && typeof map[g] === 'string') next[g] = map[g]; });
    PHRASES = next; G.PHRASES = next; buildCands();
  }
  // Phrase keys found under more than one genre: { key: [genre, genre] }.
  function clashes() {
    var by = {}, out = {};
    CANDS.forEach(function (gc) { gc[1].forEach(function (c) { (by[c] = by[c] || []).push(gc[0]); }); });
    Object.keys(by).forEach(function (c) { if (by[c].length > 1) out[c] = by[c]; });
    return out;
  }
  // The genres a search box text best matches, best first, at most `max` (default 2). Exact phrase beats a phrase that
  // starts with what was typed (4+ letters), which beats a phrase found inside a longer text ("dark comedy in tamil").
  function match(text, max) {
    var q = key(text), qc = q.replace(/ /g, ''), best = 0, out = [];
    if (qc.length < 3) return [];
    CANDS.forEach(function (gc) {
      var s = 0;
      gc[1].forEach(function (c) {
        var cc = c.replace(/ /g, ''), v = 0;
        if (cc === qc) v = c === key(gc[0]) ? 1001 : 1000;
        else if (qc.length >= 4 && cc.indexOf(qc) === 0) v = 500 - cc.length;
        else if (cc.length >= 4 && (' ' + q + ' ').indexOf(' ' + c + ' ') !== -1) v = 100 + cc.length;
        if (v > s) s = v;
      });
      if (s) out.push([gc[0], s]);
    });
    out.sort(function (a, b) { return b[1] - a[1]; });
    if (out.length) best = out[0][1];
    return out.filter(function (x) { return x[1] >= Math.min(best, best >= 1000 ? 1000 : best); }).slice(0, max || 2).map(function (x) { return x[0]; });
  }

  var G = { TOP: TOP, FINE: FINE, ALL: all, PHRASES: PHRASES, BUILTIN: BUILTIN, tops: tops, under: under, orphans: orphans, isTop: isTop, parents: parents, parts: parts, has: has, match: match, key: key, setPhrases: setPhrases, clashes: clashes };
  if (typeof module !== 'undefined' && module.exports) module.exports = G; else root.MNF_GENRES = G;
})(typeof window !== 'undefined' ? window : this);
