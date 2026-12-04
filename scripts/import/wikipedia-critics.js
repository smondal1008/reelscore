// Critic scores for titles that have none, read off the English Wikipedia article. Paste into the console on the live
// site while signed in as admin.
//   await ReelCritics.preview({ max: 400 })  -> builds window.__critics and returns counts
//   await ReelCritics.write()                -> writes critics[] onto those movies/<slug> docs
//
// Scores only — never the critics' words. A score ("The Hindu: 3.5/5") is a fact, and facts carry no copyright, so
// this needs no licence notice and creates no ShareAlike obligation. The prose around it in a Wikipedia reception
// section is mostly quoted review text that belongs to the publication, not to Wikipedia: its CC BY-SA licence
// covers "most text ... excluding quotations", and reusing those quotes on an ad-supported site that competes with
// the review is a fight we don't need. We take the number, the masthead and the link, and send readers to the review.
//
// Measured on a seeded sample of 200 published titles (Dec 2026): 128 had an English Wikipedia article at all, and a
// critic score appeared in 55 of them. So expect a hit on roughly a quarter of the catalogue, no more.
(function () {
  const WP = 'https://en.wikipedia.org/w/api.php?origin=*&format=json&';
  const WD = 'https://www.wikidata.org/w/api.php?origin=*&format=json&';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const j = async (base, qs) => {
    for (let a = 0; a < 3; a++) {
      try { const r = await fetch(base + qs); if (!r.ok) throw r.status; return await r.json(); } catch (e) { await sleep(1500); }
    }
    return null;
  };

  // Mastheads that review Indian films, longest first so "The New Indian Express" wins over "The Indian Express".
  const PUBS = ['The Times of India', 'Times of India', 'The New Indian Express', 'The Indian Express', 'Hindustan Times',
    'The Hindu', 'Deccan Chronicle', 'Deccan Herald', 'The Telegraph India', 'The Telegraph', 'Anandabazar Patrika',
    'The News Minute', 'Film Companion', 'Bollywood Hungama', 'Firstpost', 'Rediff.com', 'Rediff', 'Scroll.in',
    'India Today', 'NDTV', 'News18', 'Times Now', 'Mid-Day', 'Mathrubhumi', 'Malayala Manorama', 'Manorama Online',
    'Onmanorama', 'Cinema Express', 'Behindwoods', 'Sify', 'Gulte', '123telugu', 'Telugu360', 'Great Andhra',
    'OTTplay', 'Pinkvilla', 'Koimoi', 'Filmibeat', 'The Quint', 'ThePrint', 'Lokmat', 'Loksatta', 'Maharashtra Times',
    'Sakal', 'Zee News', 'ABP Live', 'Dainik Bhaskar', 'The Free Press Journal', 'DNA India', 'Outlook India',
    'The Hans India', 'Hans India', 'Variety', 'The Hollywood Reporter', 'Screen Daily', 'IndieWire', 'Roger Ebert', 'RogerEbert.com'];
  const PUBRE = new RegExp('(' + PUBS.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'i');
  // A wikilink that reads like a masthead, for the outlets not on the list above.
  const LOOKSPUB = /\b(times|hindu|express|news|post|chronicle|herald|mirror|companion|daily|weekly|tribune|patrika|bhaskar|manorama|mathrubhumi|cinema|film|review|magazine|gazette|standard|observer|sentinel|wire|scroll|quint)\b/i;
  // One spelling per outlet, so "OTTPlay" and "ottplay" are one row and "The Hindu" keeps its article.
  const DISPLAY = { 'times of india': 'Times of India', hindu: 'The Hindu', 'new indian express': 'The New Indian Express',
    'indian express': 'The Indian Express', telegraph: 'The Telegraph', 'telegraph india': 'The Telegraph', 'hans india': 'The Hans India',
    'thehansindia.com': 'The Hans India', 'news minute': 'The News Minute', quint: 'The Quint', 'free press journal': 'The Free Press Journal',
    'hollywood reporter': 'The Hollywood Reporter', ottplay: 'OTTplay', 'rediff.com': 'Rediff', rediff: 'Rediff',
    'rogerebert.com': 'RogerEbert.com', 'roger ebert': 'RogerEbert.com', 'manorama online': 'Manorama Online', onmanorama: 'Onmanorama',
    'news18 bengali': 'News18', news18: 'News18', 'times now': 'Times Now', 'hindustan times': 'Hindustan Times',
    'marathi news esakal': 'Sakal', esakal: 'Sakal', 'south first': 'The South First' };
  function canon(raw) {
    let p = String(raw || '').replace(/\(.*?\)/g, '').replace(/^www\./i, '').replace(/\s+/g, ' ').trim();
    const key = p.replace(/^the\s+/i, '').toLowerCase();
    return DISPLAY[key] || DISPLAY[p.toLowerCase()] || p;
  }
  const WORDNUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    'one-and-a-half': 1.5, 'two-and-a-half': 2.5, 'three-and-a-half': 3.5, 'four-and-a-half': 4.5 };

  const REF = /<ref(?:\s[^>]*?)?(?<!\/)>([\s\S]*?)<\/ref>/gi;
  // Owners named in publisher=, not mastheads.
  const OWNER = /^(HT Media|The Times Group|Times Group|Bennett,? Coleman|Network ?18|Living Media|Express Publications|Kasturi (and|&) Sons|The Printers \(Mysore\)|Malayala Manorama Company|ABP Group|Zee Media)/i;
  const fromHost = u => { try { const h = new URL(u).hostname.replace(/^(www|m|amp)\./, '').split('.'); return canon(h.length > 2 ? h[h.length - 2] : h[0]); } catch (e) { return ''; } };
  const HEAD = /^(={2,})\s*(Critical reception|Critical response|Critical reaction|Reception|Response|Reviews|Critics'? ?response)\s*\1\s*$/i;
  // The section plus its subsections: stop at the next heading of the same level or higher.
  function section(wt) {
    const lines = String(wt || '').split('\n');
    let lvl = 0, on = false; const buf = [];
    for (const ln of lines) {
      const h = ln.match(/^(={2,})\s*(.+?)\s*\1\s*$/);
      if (h) {
        const L = h[1].length;
        if (!on && HEAD.test(ln)) { on = true; lvl = L; continue; }
        if (on && L <= lvl) break;
        if (on) continue;
      }
      if (on) buf.push(ln);
    }
    return buf.join('\n');
  }

  // Every <ref> that carries a url, with where it sat, so a score can be paired with the review it came from.
  function refs(sec) {
    const out = [];
    // A self-closing <ref name="x" /> reuses a citation given elsewhere. Matched as an opening tag, it swallowed the
    // text up to the next </ref> and gave the real citation after it the wrong position, so its link was lost.
    sec.replace(REF, (m, body, at) => {
      const u = (body.match(/\|\s*url\s*=\s*([^|}\s]+)/i) || body.match(/\[(https?:\/\/[^\s\]]+)/) || body.match(/(https?:\/\/[^\s|}\]]+)/) || [])[1];
      // The masthead fields before publisher=, which names the owner ("The Times Group"), not the paper.
      const pub = (body.match(/\|\s*(?:work|newspaper|website|magazine|periodical)\s*=\s*([^|}]+)/i) ||
        body.match(/\|\s*publisher\s*=\s*([^|}]+)/i) || [])[1];
      if (u) out.push({ at, url: u.trim(), pub: (pub || '').replace(/\[\[|\]\]/g, '').split('|').pop().trim() });
      return m;
    });
    return out;
  }

  // Scores as published. Each hit keeps its offset so the masthead can be looked for in the words just before it.
  function scores(sec) {
    // Citations blanked first, offsets kept: a {{Rating|3.5|5}} inside a <ref> is not a second score.
    sec = sec.replace(REF, m => ' '.repeat(m.length)).replace(/<ref[^>]*\/>/gi, m => ' '.repeat(m.length));
    const hits = [];
    const push = (at, score, max) => {
      score = +score; max = +max;
      if (!isFinite(score) || !isFinite(max) || max < 4 || max > 10 || score < 0 || score > max) return;
      hits.push({ at, score, max });
    };
    sec.replace(/\{\{\s*[Rr]ating\s*\|\s*([\d.]+)\s*\|\s*(\d+)\s*\}\}/g, (m, s, x, at) => (push(at, s, x), m));
    // Not preceded by a digit or a dot (else "2.75 out of 5" is read from its tail as "5 out of 5": a score invented),
    // not followed by "/" or a digit (a date, "5/5/2025"), and no bare "of" ("3 of 5 critics" is not a score).
    sec.replace(/(?<![\d.])(\d+(?:\.\d+)?)\s*(?:\/|out of)\s*(\d+)(?![\d/])(?:\s*stars?)?/gi, (m, s, x, at) => (push(at, s, x), m));
    sec.replace(/\b([a-z-]+)\s+(?:out\s+of|of)\s+([a-z-]+)\s+stars?/gi, (m, s, x, at) => {
      const a = WORDNUM[s.toLowerCase()], b = WORDNUM[x.toLowerCase()];
      if (a && b) push(at, a, b);
      return m;
    });
    return hits;
  }

  // Who gave the score. Wikipedia cites each critic in the sentence that carries the score ("Sunayana Suresh of The
  // South First rated it 3/5"), with the citation straight after it. Looking any further back attributes the score to
  // whichever outlet the previous sentence named: an early version labelled South First's 3/5 on UI as The Hindu's,
  // when The Hindu gave no score at all. So: the citation that follows the score first (its work= field names the
  // outlet, and its url is the review), then the outlet named in the score's own sentence, and nothing older.
  function attribute(sec, at, rf) {
    const tail = sec.slice(at, at + 700), para = tail.search(/\n\s*\n/);
    const next = rf.filter(r => r.at > at && (para === -1 || r.at < at + para)).sort((a, b) => a.at - b.at)[0];
    const url = next && /^https:\/\//.test(next.url) ? next.url : '';
    if (next && next.pub && !OWNER.test(next.pub)) return { pub: next.pub, url };
    // The score's own sentence: back to the last citation, line break or full stop, whichever is nearest.
    let from = Math.max(0, at - 240);
    const head = sec.slice(from, at);
    const cut = Math.max(head.lastIndexOf('</ref>') + 6, head.lastIndexOf('/>') + 2, head.lastIndexOf('\n') + 1,
      head.search(/[.!?]["”']?\s+[A-Z][^.!?]*$/) + 1);
    const own = head.slice(Math.max(0, cut));
    const links = [...own.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map(m => m[1].trim());
    for (let i = links.length - 1; i >= 0; i--) { const hit = links[i].match(PUBRE); if (hit) return { pub: hit[1], url }; }
    const plain = own.match(PUBRE);
    if (plain) return { pub: plain[1], url };
    // Mastheads are set in italics by convention: ''The South First''.
    const ital = [...own.matchAll(/''([^']{3,60})''/g)].map(m => m[1].replace(/\[\[|\]\]/g, '').split('|').pop().trim());
    if (ital.length) return { pub: ital[ital.length - 1], url };
    for (let i = links.length - 1; i >= 0; i--) if (LOOKSPUB.test(links[i])) return { pub: links[i], url };
    // Cited only by its owner ("HT Media" for OTTplay): the review's own site names the outlet.
    return { pub: url ? fromHost(url) : '', url };
  }

  function build(sec) {
    const rf = refs(sec), out = [], seen = {};
    for (const s of scores(sec)) {
      const a = attribute(sec, s.at, rf), pub = canon(a.pub);
      // No masthead, no row: an unattributed number is worse than a gap.
      if (!pub || seen[norm(pub)]) continue;
      seen[norm(pub)] = 1;
      out.push({ pub, score: s.score, max: s.max, url: a.url });
    }
    return out.sort((a, b) => b.score / b.max - a.score / a.max).slice(0, 8);
  }

  // Wikidata already stores the English article name for 1,300 of our titles; search only covers the rest.
  async function article(batch) {
    const wd = batch.filter(x => x.wd);
    for (let i = 0; i < wd.length; i += 45) {
      const grp = wd.slice(i, i + 45);
      const r = await j(WD, 'action=wbgetentities&props=sitelinks&sitefilter=enwiki&ids=' + grp.map(x => x.wd).join('|'));
      grp.forEach(x => {
        const sl = r && r.entities && r.entities[x.wd] && r.entities[x.wd].sitelinks && r.entities[x.wd].sitelinks.enwiki;
        if (sl) x.art = sl.title;
      });
    }
    const rest = batch.filter(x => !x.art);
    for (let i = 0; i < rest.length; i += 6) {
      await Promise.all(rest.slice(i, i + 6).map(async x => {
        const r = await j(WP, 'action=query&list=search&srlimit=3&srsearch=' +
          encodeURIComponent(x.title + ' ' + x.year + ' ' + (x.lang || 'Indian') + ' film'));
        const hits = (r && r.query && r.query.search) || [];
        const g = hits.find(h => norm(h.title).includes(norm(x.title)));
        if (g) x.art = g.title;
      }));
      await sleep(120);
    }
  }

  window.ReelCritics = {
    _build: build, _section: section,
    async preview(opts) {
      const max = (opts && opts.max) || 400, redo = !!(opts && opts.redo);
      const cat = await (await fetch('/catalogue.json', { cache: 'no-store' })).json();
      const pool = (cat.movies || []).map(m => ({ m, d: m.data || m }))
        .filter(o => o.d.published === true && (redo || !(o.d.critics || []).length))
        .map(o => ({ id: o.m.id || o.d.slug, title: o.d.title, year: String(o.d.releaseDate || '').slice(0, 4),
          lang: String(o.d.languages || '').split(/\s*,\s*/)[0] || '', wd: o.d.wikidata || '', art: '' }))
        .slice(0, max);
      await article(pool);
      const found = pool.filter(x => x.art);
      const out = [];
      for (let i = 0; i < found.length; i += 10) {
        const grp = found.slice(i, i + 10);
        const r = await j(WP, 'action=query&prop=revisions&rvprop=content|ids&rvslots=main&titles=' +
          encodeURIComponent(grp.map(x => x.art).join('|')));
        const pages = Object.values((r && r.query && r.query.pages) || {});
        grp.forEach(x => {
          const p = pages.find(p => p.title === x.art);
          const rev = p && p.revisions && p.revisions[0];
          if (!rev) return;
          const rows = build(section(rev.slots.main['*']));
          if (rows.length) out.push({ id: x.id, title: x.title, art: x.art,
            data: { critics: rows, criticsWiki: x.art, criticsRev: rev.revid, criticsAt: new Date().toISOString().slice(0, 10) } });
        });
        await sleep(120);
      }
      window.__critics = out;
      return { considered: pool.length, withArticle: found.length, withScores: out.length,
        rows: out.reduce((a, x) => a + x.data.critics.length, 0), sample: out.slice(0, 3) };
    },
    async write() {
      const db = await window.claude.use('db'); const now = new Date().toISOString();
      const items = window.__critics || []; let ok = 0, fail = 0;
      for (let i = 0; i < items.length; i += 10) {
        await Promise.all(items.slice(i, i + 10).map(x => db.doc('movies/' + x.id).edit([
          { field: 'critics', value: x.data.critics }, { field: 'criticsWiki', value: x.data.criticsWiki },
          { field: 'criticsRev', value: x.data.criticsRev }, { field: 'criticsAt', value: x.data.criticsAt },
          { field: 'updatedAt', value: now }
        ]).then(() => ok++, () => fail++)));
      }
      return { ok, fail };
    }
  };
})();
