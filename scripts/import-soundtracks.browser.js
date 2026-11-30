// Song credits from Wikipedia track listings → content/soundtracks.json.
// Runs in a browser tab on https://moodnflix.com (any light page, e.g. /privacy): the site's CSP allows
// en.wikipedia.org and wikidata.org, which the build machine can't reach. Paste this file into the page, then:
//   const out = await RS_importSoundtracks({ only: null, workers: 6 });   // { "<movie id>": { album, label, released, src, tracks } }
// and save JSON.stringify(out) as content/soundtracks.json (merged with what's there; an entry with fixed: true is never replaced).
// Sources are Wikipedia/Wikidata only. Nothing is guessed: a title with no article, no track listing, or a track listing
// that doesn't match its song videos is left out (see the returned report).
window.RS_importSoundtracks = async function (opt) {
  opt = opt || {};
  const API = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&';
  const WD = 'https://www.wikidata.org/w/api.php?format=json&formatversion=2&origin=*&';
  const get = async (u, tries) => { for (let i = 0; i < (tries || 3); i++) { try { const r = await fetch(u); if (r.ok) return r.json(); } catch (e) {} await new Promise(r => setTimeout(r, 800 * (i + 1))); } return null; };
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\((?:[^)]*(?:lyric|video|song|from|version|full|official|audio|reprise|female|male)[^)]*)\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  const clean = s => String(s || '').replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
  const names = s => clean(s).split(/,|;|\band\b|&|\n/).map(x => x.replace(/^["“]|["”]$/g, '').trim()).filter(x => x && x.length < 60);
  const isSong = v => /song|lyric|music|jukebox|audio|soundtrack/i.test((v && v.kind) || '') && /youtu/.test((v && v.url) || '');

  // 1. Titles with song videos.
  const db = await window.claude.use('db');
  const snap = await db.collection('movies').get(), movies = [];
  snap.forEach(d => { const x = d.data(); if (x && x.published !== false && (x.videos || []).some(isSong)) movies.push({ id: d.id, d: x }); });
  const todo = opt.only ? movies.filter(m => opt.only.includes(m.id)) : movies;

  // 2. The film's article: Wikidata sitelink if we have a Q-id, else "<Title> (<year> film)", "<Title> (film)", "<Title>".
  async function filmArticle(d) {
    if (/^Q\d+$/.test(d.wikidata || '')) {
      const j = await get(WD + 'action=wbgetentities&props=sitelinks&sitefilter=enwiki&ids=' + d.wikidata);
      const t = j && j.entities && j.entities[d.wikidata] && j.entities[d.wikidata].sitelinks && j.entities[d.wikidata].sitelinks.enwiki;
      if (t && t.title) return t.title;
    }
    const y = String(d.releaseDate || '').slice(0, 4), base = String(d.title || '').trim();
    const cands = [y && base + ' (' + y + ' film)', base + ' (film)', y && base + ' (' + y + ' Indian film)', base].filter(Boolean);
    const j = await get(API + 'action=query&redirects=1&prop=revisions&rvprop=content&rvslots=main&titles=' + encodeURIComponent(cands.join('|')));
    const pages = (j && j.query && j.query.pages) || [], byTitle = {};
    pages.forEach(p => { if (!p.missing && p.revisions) byTitle[p.title] = p.revisions[0].slots.main.content || ''; });
    const resolved = t => { let x = t; ((j && j.query && j.query.normalized) || []).forEach(n => { if (n.from === x) x = n.to; }); ((j && j.query && j.query.redirects) || []).forEach(r => { if (r.from === x) x = r.to; }); return x; };
    for (const c of cands) { const t = resolved(c), w = byTitle[t]; if (w && /\{\{\s*Infobox film/i.test(w) && (!y || w.indexOf(y) !== -1)) return t; }
    return null;
  }
  // 3. Track listings: the "(soundtrack)" article if there is one, else the film article's own.
  async function parsed(title) {
    const j = await get(API + 'action=parse&prop=text&redirects=1&page=' + encodeURIComponent(title));
    if (!j || !j.parse) return null;
    return { title: j.parse.title, doc: new DOMParser().parseFromString(j.parse.text, 'text/html') };
  }
  function tracklists(doc) {
    return [...doc.querySelectorAll('table.tracklist')].map(tb => {
      const cap = clean((tb.querySelector('caption') || {}).textContent || '');
      const rows = [...tb.querySelectorAll('tr')];
      const head = rows.find(r => r.querySelector('th[scope="col"]') || r.querySelectorAll('th').length > 2);
      if (!head) return null;
      const cols = [...head.children].map(c => clean(c.textContent).toLowerCase());
      const at = re => cols.findIndex(c => re.test(c));
      const iT = at(/^title/), iS = at(/singer|vocal|artist|performer/), iM = at(/music|composer/), iL = at(/lyric|writer/), iLen = at(/length|duration/);
      if (iT < 0) return null;
      const tracks = rows.filter(r => r !== head && r.children.length === cols.length && /^\d+\.?$/.test(clean(r.children[0].textContent))).map(r => {
        const c = [...r.children].map(x => clean(x.textContent));
        const t = c[iT].replace(/^["“]|["”]$/g, '').replace(/\s*\(.*$/, (m) => /from|version|reprise/i.test(m) ? m : '').trim();
        return { t, singers: iS >= 0 ? names(c[iS]) : [], music: iM >= 0 ? names(c[iM]) : [], lyrics: iL >= 0 ? names(c[iL]) : [], len: iLen >= 0 && /^\d+:\d{2}$/.test(c[iLen]) ? c[iLen] : '' };
      }).filter(t => t.t);
      return tracks.length ? { cap, tracks } : null;
    }).filter(Boolean);
  }
  function infobox(doc) {
    const o = {}, ib = doc.querySelector('table.infobox'); if (!ib) return o;
    ib.querySelectorAll('tr').forEach(r => { const k = clean((r.querySelector('th') || {}).textContent || '').toLowerCase(), v = r.querySelector('td'); if (!v) return;
      if (k === 'released' && !o.released) { const iso = (v.querySelector('.published, .bday, .dtstart') || {}).textContent; const m = String(iso || '').match(/\d{4}-\d{2}-\d{2}/); if (m) o.released = m[0]; }
      if (k === 'label' && !o.label) o.label = names(v.textContent)[0] || ''; });
    return o;
  }

  const out = {}, report = { noArticle: [], noTracklist: [], noMatch: [], ok: 0 };
  let next = 0;
  async function work() {
    while (next < todo.length) {
      const m = todo[next++], d = m.d, lang = String(d.languages || '').split(/[,;]/)[0].trim().toLowerCase();
      const film = await filmArticle(d); if (!film) { report.noArticle.push(m.id); continue; }
      const y = String(d.releaseDate || '').slice(0, 4), base = film.replace(/ \(.*\)$/, '');
      let src = null, lists = [], box = {};
      for (const t of [base + ' (soundtrack)', base + ' (' + y + ' soundtrack)']) {
        const p = await parsed(t);
        if (p && p.doc.querySelector('table.tracklist') && p.doc.body.textContent.indexOf(base) !== -1) { src = p.title; lists = tracklists(p.doc); box = infobox(p.doc); break; }
      }
      if (!lists.length) { const p = await parsed(film); if (p) { src = p.title; lists = tracklists(p.doc); } }
      if (!lists.length) { report.noTracklist.push(m.id); continue; }
      // The original-language listing first (dubbed versions come after it), else the first one.
      const pick = lists.find(l => lang && l.cap.toLowerCase().indexOf(lang) !== -1) || lists[0];
      // Keep it only if at least one of our song videos matches a track by name.
      const songs = (d.videos || []).filter(isSong).map(v => norm(v.title)).filter(Boolean);
      const hit = pick.tracks.some(t => { const b = norm(t.t); return songs.some(a => a === b || (b.length >= 4 && (a.startsWith(b + ' ') || b.startsWith(a + ' ')))); });
      if (!hit) { report.noMatch.push(m.id); continue; }
      out[m.id] = { album: base, label: box.label || undefined, released: box.released || undefined, src, tracks: pick.tracks };
      report.ok++;
    }
  }
  await Promise.all(Array.from({ length: opt.workers || 6 }, work));
  window.__soundtracks = out; window.__soundtrackReport = report;
  console.log('[soundtracks] titles with songs', todo.length, 'imported', report.ok, 'no article', report.noArticle.length, 'no track listing', report.noTracklist.length, 'no matching song', report.noMatch.length);
  return out;
};
