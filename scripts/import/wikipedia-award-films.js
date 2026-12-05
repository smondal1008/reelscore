// Adds the award-winning films that are not on MoodnFlix yet. Run in the console on moodnflix.com/admin as an admin,
// after pasting wikidata-films.js (needs ReelImport) and wikipedia-awards.js (needs ReelAwards).
//
//   await ReelAwards.collect()            reads the Wikipedia award pages (rows with no matching title become "misses")
//   await ReelAwardFilms.plan()           finds each missing film on Wikidata (CC0) and builds its title record
//   ReelAwardFilms.report()               what will be added, and what was left out and why
//   await ReelAwardFilms.write()          creates the titles (never overwrites), each with its award entries
//
// Fields come from Wikidata only (title, release date, languages, genres, runtime, director, cast, music director, IMDb id),
// the same as wikidata-films.js. No posters or Wikipedia text are copied. Only films whose Wikipedia row names an article
// (not a red link) are looked up. Details come from Wikidata (CC0); where Wikidata has a gap, the same facts are read from the
// film's Wikipedia infobox. A film is added only when it has a language, a director or cast, and a release year from three
// years before to one year after the award year. Nothing else is copied: no prose, no images.
(function () {
  var W = 'https://en.wikipedia.org/w/api.php?format=json&origin=*&redirects=1&action=query&prop=pageprops&ppprop=wikibase_item&titles=';
  var SPARQL = 'https://query.wikidata.org/sparql?format=json&query=';
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function key(a) { return [a.award, a.year, a.category, a.person || ''].map(function (x) { return String(x || '').toLowerCase().trim(); }).join('|'); }
  async function sparql(q) {
    for (var a = 0; a < 3; a++) {
      try { var r = await fetch(SPARQL + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }); if (!r.ok) throw r.status; return (await r.json()).results.bindings; }
      catch (e) { await sleep(3000); }
    }
    return [];
  }
  var IL = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Marathi', 'Punjabi', 'Gujarati', 'Odia', 'Assamese', 'Konkani', 'Bhojpuri', 'Tulu', 'Urdu', 'Hindustani', 'Rajasthani', 'Manipuri', 'Sanskrit', 'Kashmiri', 'Sindhi', 'Haryanvi', 'Chhattisgarhi', 'Khasi', 'Maithili', 'Garhwali', 'Mizo', 'Bodo', 'Kokborok', 'Santali'];
  var GENRES = /(drama|action|comedy|romance|romantic|thriller|crime|horror|musical|biographical|historical|period|war|family|fantasy|science fiction|mystery|adventure|sport|social|masala|political|coming-of-age|documentary|animated|children|psychological|satire|mythological|devotional|western|spy|heist|disaster|superhero|martial arts|teen|anthology|gangster|legal|survival|black comedy|parody)/i;
  var REGION = { 'Kerala State Film Awards': 'Malayalam', 'Karnataka State Film Awards': 'Kannada', 'Tamil Nadu State Film Awards': 'Tamil', 'Nandi Awards': 'Telugu', 'Telangana Gaddar Film Awards': 'Telugu', 'Maharashtra State Film Awards': 'Marathi', 'Filmfare Awards Marathi': 'Marathi' };
  var norm = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\(.*?\)/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]/g, ''); };
  var slugify = function (t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); };
  var bare = function (s) { return String(s || '').replace(/-(1[89]|20)\d\d$/, ''); };
  // The film's Wikipedia infobox: names and numbers only, no prose.
  async function infobox(page) {
    var r = await fetch('https://en.wikipedia.org/w/api.php?format=json&origin=*&redirects=1&action=parse&prop=text&section=0&page=' + encodeURIComponent(page)).then(function (x) { return x.json(); });
    var html = r && r.parse && r.parse.text['*']; if (!html) return {};
    var doc = new DOMParser().parseFromString(html, 'text/html'), t = doc.querySelector('table.infobox'), o = {}; if (!t) return o;
    var row = function (re) { var out = null; t.querySelectorAll('tr').forEach(function (tr) { var th = tr.querySelector('th'); if (!out && th && re.test(th.textContent.trim())) out = tr.querySelector('td'); }); return out; };
    var names = function (td) {
      if (!td) return []; var out = [];
      td.querySelectorAll('sup, style').forEach(function (n) { n.remove(); });
      var items = td.querySelectorAll('li'); var parts = items.length ? Array.prototype.map.call(items, function (li) { return li.textContent; }) : td.innerHTML.split(/<br\s*\/?>/i).map(function (x) { var d = document.createElement('div'); d.innerHTML = x; return d.textContent; });
      parts.forEach(function (p) { p = p.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim(); if (p && p.length < 60 && out.indexOf(p) < 0) out.push(p); }); return out;
    };
    o.dir = names(row(/^Directed by/i)); o.cast = names(row(/^Starring/i)); o.music = names(row(/^Music by/i));
    o.langs = names(row(/^Languages?$/i)).map(function (l) { return l.replace(/ language$/i, ''); });
    var rt = row(/^Running time/i); if (rt) { var m = rt.textContent.match(/(\d+)\s*(?:min|minutes)/i); if (m) o.mins = +m[1]; }
    var rd = row(/^Release date/i); if (rd) { var y = rd.textContent.match(/\b(19[2-9]\d|20[0-3]\d)\b/); if (y) o.year = y[1]; }
    return o;
  }
  var F = window.ReelAwardFilms = { docs: [], left: [], films: {} };
  // opts.global: films from any country (languages as Wikidata or the infobox give them, not just Indian ones).
  // opts.loose: for a second pass over the films the first pass left out. Language falls back to the award's own language,
  // the release year to the year in the article name, and a film with no director or cast is still added. A film with no date is still left out.
  // opts.wonOnly: only films that won something in the rows given (nominees are attached later by ReelAwards.collect() and write()).
  F.plan = async function (opts) {
    opts = opts || {}; var GL = !!opts.global;
    var R = window.ReelAwards, I = window.ReelImport;
    if (!R || !R.misses.length) throw new Error('Run ReelAwards.collect() first');
    if (!I || !I._build) throw new Error('Paste wikidata-films.js first');
    F.docs = []; F.left = []; F.films = {}; F.dups = []; F.attach = [];
    // 1. one entry per Wikipedia film article, with every award row that names it
    R.misses.filter(function (m) { return m.n === 0 && (!opts.wonOnly || m.won); }).forEach(function (m) {
      if (!m.link || /index\.php|redlink|^#|:\/\//.test(m.link)) { F.left.push({ film: m.film, year: m.year, why: 'no Wikipedia article' }); return; }
      var f = F.films[m.link] = F.films[m.link] || { link: m.link, name: m.film, rows: [] };
      f.rows.push(m);
    });
    var links = Object.keys(F.films), qid = {};
    // 2. article -> Wikidata id
    for (var i = 0; i < links.length; i += 40) {
      var part = links.slice(i, i + 40), r = await fetch(W + encodeURIComponent(part.join('|'))).then(function (x) { return x.json(); });
      var q = r.query || {}, to = {};
      (q.normalized || []).forEach(function (n) { to[n.from] = n.to; }); (q.redirects || []).forEach(function (n) { to[n.from] = n.to; });
      var byTitle = {}; Object.keys(q.pages || {}).forEach(function (k) { var pg = q.pages[k]; if (pg.pageprops && pg.pageprops.wikibase_item) byTitle[pg.title] = pg.pageprops.wikibase_item; });
      part.forEach(function (l) { var t = l, g = 0; while (to[t] && g++ < 4) t = to[t]; if (byTitle[t]) { qid[l] = byTitle[t]; F.films[l].q = byTitle[t]; F.films[l].page = t; } });
    }
    var ids = links.map(function (l) { return qid[l]; }).filter(Boolean);
    // 3. release date, IMDb id, sitelinks
    var info = {};
    for (var j = 0; j < ids.length; j += 100) {
      var vals = ids.slice(j, j + 100).map(function (x) { return 'wd:' + x; }).join(' ');
      (await sparql('SELECT ?f ?fl ?d ?sl ?imdb WHERE { VALUES ?f {' + vals + '} ?f wikibase:sitelinks ?sl. OPTIONAL{?f wdt:P577 ?d} OPTIONAL{?f wdt:P345 ?imdb} OPTIONAL{?f rdfs:label ?fl FILTER(LANG(?fl)=\'en\')} }')).forEach(function (b) {
        var id = b.f.value.split('/').pop(), d = b.d ? b.d.value.slice(0, 10) : '', o = info[id];
        if (!o) info[id] = { q: id, t: b.fl && b.fl.value, d: d, sl: +b.sl.value, imdb: b.imdb && b.imdb.value };
        else { if (d && (!o.d || d < o.d)) o.d = d; if (!o.imdb && b.imdb) o.imdb = b.imdb.value; }
      });
    }
    // 4. sanity: release year within three years before the ceremony; then build with the same rules as wikidata-films.js
    var films = [];
    links.forEach(function (l) {
      var f = F.films[l], o = f.q && info[f.q];
      if (!f.q) { F.left.push({ film: f.name, year: f.rows[0].year, why: 'no Wikidata item' }); return; }
      films.push({ q: f.q, o: o || {}, f: f });
    });
    // 4. Wikidata details, then the Wikipedia infobox for whatever Wikidata lacks (facts only: director, starring, language, running time, year)
    var det = await I._details(films.map(function (x) { return x.q; }));
    F.det = det;
    var pool = films.slice(), workers = [];
    async function work() { while (pool.length) { var x = pool.pop(); try { x.ib = await infobox(x.f.page); } catch (e) { x.ib = {}; } } }
    for (var w = 0; w < 6; w++) workers.push(work());
    await Promise.all(workers);
    // two links can lead to one article (a redirect): keep one film and pool its award rows
    var byPage = {}, uniq = []; films.forEach(function (x) { var p = x.f.page; if (byPage[p]) byPage[p].f.rows = byPage[p].f.rows.concat(x.f.rows); else { byPage[p] = x; uniq.push(x); } }); films = uniq;
    var cat = await fetch('/catalogue.json', { cache: 'no-store' }).then(function (x) { return x.json(); });
    var have = {}, ids = {};
    cat.movies.forEach(function (m) { var y = +String(m.data.releaseDate || '').slice(0, 4), t = norm(m.data.title); [y - 1, y, y + 1].forEach(function (k) { have[t + '|' + k] = 1; }); ids[m.id] = 1; });
    var today = new Date().toISOString().slice(0, 10), nowIso = new Date().toISOString();
    films.forEach(function (x) {
      var f = x.f, o = x.o, ib = x.ib || {}, D = det[x.q] || { lang: [], genre: [], dir: [], music: [], cast: {}, dur: '' };
      var cy = Math.min.apply(null, f.rows.map(function (m) { return +m.year; }));
      var linkYear = (f.rows.map(function (m) { return (m.link.match(/\((\d{4})\b[^)]*film\)/) || [])[1]; }).filter(Boolean)[0]) || '';
      var d = o.d || (ib.year ? ib.year + '-01-01' : '') || (opts.loose && linkYear ? linkYear + '-01-01' : ''), left = function (why) { F.left.push({ film: f.name, year: String(cy), why: why }); };
      if (!d) return left('no release date on Wikidata or Wikipedia');
      var ry = +d.slice(0, 4);
      if (ry > cy + 1 || ry < cy - 3) return left('release year ' + ry + ' does not fit the award year ' + cy + ' (probably a different film of the same name)');
      var okL = function (l) { return GL ? !!l : IL.indexOf(l) >= 0; };
      var langs = D.lang.map(function (l) { return l.replace(/ language$/, ''); }).filter(okL);
      if (!langs.length) langs = (ib.langs || []).filter(okL);
      if (!langs.length && !GL) f.rows.some(function (m) { var g = (m.category.match(new RegExp('\\b(' + IL.join('|') + ')\\b')) || [])[1] || (/^(Filmfare|IIFA)/.test(m.award) ? 'Hindi' : ''); if (g) { langs = [g]; return true; } });
      if (!langs.length && !GL) f.rows.some(function (m) { if (REGION[m.award]) { langs = [REGION[m.award]]; return true; } });
      langs = langs.map(function (l) { return l === 'Hindustani' ? 'Hindi' : l; });
      if (!langs.length) return left('language unknown');
      var dirs = D.dir.length ? D.dir : (ib.dir || []);
      if (!dirs.length) f.rows.some(function (m) { if (/Director/.test(m.category) && m.person) { dirs = [m.person]; return true; } });
      var cast = Object.keys(D.cast).sort(function (a, b) { return D.cast[b] - D.cast[a]; });
      if (cast.length < 2) cast = cast.concat((ib.cast || []).filter(function (n) { return cast.indexOf(n) < 0; }));
      if (!dirs.length && !cast.length && !opts.loose) return left('no director or cast on Wikidata or Wikipedia');
      var title = f.page.replace(/_/g, ' ').replace(/\s*\([^)]*\)\s*$/, '').trim(), y = String(ry);
      if (have[norm(title) + '|' + y] || have[norm(o.t || title) + '|' + y]) { F.dups.push({ f: f, title: title, ry: ry }); return left('already on MoodnFlix'); }
      var slug = slugify(title) + '-' + y; if (!slug || ids[slug]) return left('already on MoodnFlix');
      ids[slug] = 1;
      var gen = D.genre.map(function (g) { return g.replace(/ films?$/i, ''); }).filter(function (g) { return GENRES.test(g); }).slice(0, 2);
      var mins = +String(D.dur).replace(/[^0-9.]/g, '') || ib.mins || 0, music = D.music[0] || (ib.music || [])[0];
      var c = cast.slice(0, 8).map(function (n) { return { name: n, role: 'Cast' }; }); if (music) c.push({ name: music, role: 'Music director' });
      var rel = /-01-01$/.test(d) ? y : d;
      var seen = {}, aw = [];
      f.rows.forEach(function (m) {
        var e = { award: m.award, year: m.year, category: m.category, result: m.won ? 'Won' : 'Nominated' }; if (m.person) e.person = m.person;
        if (!seen[key(e)]) { seen[key(e)] = 1; aw.push(e); }
      });
      var data = { title: title, slug: slug, section: 'Older releases', releaseDate: rel, languages: langs.filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 3).join(', '),
        genre: gen.length ? gen.join(', ').charAt(0).toUpperCase() + gen.join(', ').slice(1) : '',
        runtime: mins > 30 && mins < 400 ? Math.floor(mins / 60) + 'h ' + String(Math.round(mins % 60)).padStart(2, '0') + 'm' : '',
        director: dirs.slice(0, 2).join(', '), cast: c, videos: [], slugHistory: [], awards: aw, wikidata: x.q, imdb: o.imdb || '',
        source: 'Wikidata and Wikipedia facts, added for ' + (GL ? 'global award winners, ' : 'award winners, ') + today, importedAt: nowIso };
      F.docs.push({ id: slug, data: data });
    });
    // A film already on MoodnFlix (matched by title within a year) keeps its page; its award rows are added to it when exactly one title matches.
    F.dups.forEach(function (d) {
      var c = cat.movies.filter(function (m) { return norm(m.data.title) === norm(d.title) && Math.abs(+String(m.data.releaseDate || '').slice(0, 4) - d.ry) <= 1; });
      if (c.length !== 1) return;
      var seen = {}, aw = []; (c[0].data.awards || []).forEach(function (a) { seen[key(a)] = 1; });
      d.f.rows.forEach(function (m) { var e = { award: m.award, year: m.year, category: m.category, result: m.won ? 'Won' : 'Nominated' }; if (m.person) e.person = m.person; if (!seen[key(e)]) { seen[key(e)] = 1; aw.push(e); } });
      if (aw.length) F.attach.push({ id: c[0].id, title: c[0].data.title, aw: aw });
    });
    window.__films = F.docs;
    return F.report();
  };
  F.report = function () {
    return { toAdd: F.docs.length, awardEntries: F.docs.reduce(function (n, d) { return n + d.data.awards.length; }, 0), leftOut: F.left.length,
      sample: F.docs.slice(0, 5).map(function (d) { return d.data.title + ' (' + d.data.releaseDate.slice(0, 4) + ') ' + d.data.languages + ' · ' + d.data.awards.length + ' awards'; }) };
  };
  F.write = async function (base) { // new titles (never overwritten), then the extra awards on titles already present; base = first `order` value
    var db = await window.claude.use('db'), now = new Date().toISOString(), ok = 0, skip = 0, att = 0, fail = []; base = base || 100000;
    async function one(m, n) { try { var s = await db.doc('movies/' + m.id).get(); if (s && s.exists) { skip++; return; } await db.doc('movies/' + m.id).set(Object.assign({}, m.data, { order: base + n, updatedAt: now })); ok++; } catch (e) { fail.push(m.id + ': ' + (e && e.message)); } }
    for (var i = 0; i < F.docs.length; i += 12) { await Promise.all(F.docs.slice(i, i + 12).map(function (m, k) { return one(m, i + k); })); window.__fprog = (i + 12) + '/' + F.docs.length; }
    async function oneA(a) { try { var s = await db.doc('movies/' + a.id).get(); if (!s || !s.exists) throw new Error('missing'); var cur = Array.isArray(s.data().awards) ? s.data().awards : []; await db.doc('movies/' + a.id).update({ awards: cur.concat(a.aw), updatedAt: now }); att++; } catch (e) { fail.push(a.id + ': ' + (e && e.message)); } }
    for (var j = 0; j < F.attach.length; j += 12) await Promise.all(F.attach.slice(j, j + 12).map(oneA));
    return { created: ok, skippedExisting: skip, awardsAttachedToExisting: att, failed: fail };
  };
})();
