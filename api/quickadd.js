// Quick add (admin only): POST /api/quickadd with the signed-in admin's Firebase ID token as "Authorization: Bearer <token>"
// and a JSON body { url, text, platforms[], genres[], languages[] } → { draft, video }.
// It reads the YouTube video's own title, description and length (YT_API_KEY) and asks Claude to pull the title's facts out of the
// pasted text and that description. Nothing is stored here: Admin shows the draft in the normal new-title form, the editor checks
// it and saves it unpublished.
//
// Setup: the same ANTHROPIC_API_KEY as the review helper (Vercel, Production). Optional: QUICKADD_MODEL (default claude-haiku-5-5).
// Who may call it: only an admin, checked the same way as /api/review-helper and /api/rebuild.
const PROJECT = 'reelscore-437aa';
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, ' ').trim().slice(0, n);
const list = (a, n, m) => (Array.isArray(a) ? a : []).map((x) => clip(x, m)).filter(Boolean).slice(0, n);

function ytId(u) {
  const m = String(u || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/);
  return m ? m[1] : '';
}
function isoDur(p) {
  const m = String(p || '').match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/); if (!m) return '';
  const hh = (+m[1] || 0) * 24 + (+m[2] || 0), mi = +m[3] || 0, se = +m[4] || 0;
  if (!hh && !mi && !se) return '';
  return hh ? hh + ':' + String(mi).padStart(2, '0') + ':' + String(se).padStart(2, '0') : mi + ':' + String(se).padStart(2, '0');
}
// The model is told to answer with JSON only; this takes the first {...} block in case it adds words around it.
function parseJson(t) {
  const s = String(t || ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const send = (code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return send(405, { error: 'Use POST.' });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return send(503, { error: 'Quick add isn’t set up yet (missing ANTHROPIC_API_KEY).', setup: true });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  let uid = '';
  try { uid = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString('utf8')).sub || ''; } catch (e) { uid = ''; }
  if (!token || !/^[A-Za-z0-9]{10,128}$/.test(uid)) return send(401, { error: 'Sign in as an admin.' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};
  const text = clip(b.text, 6000), id = ytId(b.url);
  if (!text && !id) return send(400, { error: 'Paste a YouTube link, some text about the title, or both.' });

  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 40000);
  try {
    const a = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/admins/' + uid,
      { headers: { Authorization: 'Bearer ' + token }, signal: ctl.signal });
    if (a.status !== 200) return send(403, { error: 'Quick add is limited to admins.' });

    // The video's own facts, when a link was given and the YouTube key is set. A missing key only skips this step.
    let video = null;
    const yk = process.env.YT_API_KEY;
    if (id && yk) {
      try {
        const r = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&fields=items(snippet(title,description,channelTitle,publishedAt),contentDetails/duration)&id=' + id + '&key=' + encodeURIComponent(yk), { signal: ctl.signal });
        if (r.ok) {
          const j = await r.json(), it = (j.items || [])[0];
          if (it) video = { id, title: clip(it.snippet && it.snippet.title, 200), channel: clip(it.snippet && it.snippet.channelTitle, 100), desc: clip(it.snippet && it.snippet.description, 3000), published: clip(it.snippet && it.snippet.publishedAt, 10), dur: isoDur(it.contentDetails && it.contentDetails.duration) };
        }
      } catch (e) { video = null; }
    }

    const platforms = list(b.platforms, 80, 40), genres = list(b.genres, 80, 30), languages = list(b.languages, 60, 20);
    const today = new Date().toISOString().slice(0, 10);
    const facts = [
      'Today: ' + today,
      video ? 'YouTube video title: ' + video.title + '\nYouTube channel: ' + video.channel + '\nYouTube upload date: ' + video.published + '\nYouTube description:\n' + video.desc : (id ? 'YouTube link given (details unavailable): ' + id : ''),
      text ? 'Text from the editor:\n' + text : ''
    ].filter(Boolean).join('\n\n');

    const system =
      'You fill in a new-title form for MoodnFlix, a reviews site for Indian films and series. Read the editor\'s text and the YouTube details and answer with ONE JSON object, nothing else.\n' +
      'Use ONLY facts stated in the text or YouTube details. Never guess, never fill from memory: if something is not stated, use "" (or [] for lists). ' +
      'Put anything you are unsure of in "unsure" as short notes.\n' +
      'Keys: title (the film or series name only, no year, no "Official Trailer"), year (4 digits or ""), kind ("Movie" or "TV show"), ' +
      'languages (array; ONLY from: ' + (languages.join(', ') || 'Hindi, Tamil, Telugu, Malayalam, Kannada, Bengali, Marathi, English') + '), ' +
      'genre (array, up to 3, main first; ONLY from: ' + (genres.join(', ') || 'Action, Comedy, Drama, Thriller, Horror, Romance, Family') + '; "" if the text gives no clue), ' +
      'releaseDate (YYYY-MM-DD, theatrical or streaming release date as stated, else ""), ' +
      'release ("theatres" | "streaming" | "" : where it first releases), ' +
      'platform (streaming service ONLY from: ' + (platforms.join(', ') || 'Netflix, Prime Video, JioHotstar, ZEE5, SonyLIV') + '; "" if none stated), ' +
      'runtime (like "2h 18m" or ""), certificate (like "UA 13+" or ""), director, writtenBy, producedBy, cinematography, editedBy, musicBy, productionCompanies (each a comma-separated string of names, or ""), ' +
      'synopsis (1 or 2 plain sentences in your OWN words from the stated plot, no spoilers, no marketing hype), hook (one line under 90 characters, own words, or ""), ' +
      'cast (array of {name, character, role}; role is "Actor" unless stated; character only if stated, else ""; only people named as cast), ' +
      'video ({kind: "Trailer"|"Teaser"|"Promo"|"Song" , title}: what the YouTube link is, from its title; title like "Official Trailer"), ' +
      'unsure (array of strings).\n' +
      'Spell people and titles as the text does. Do not add people who are not named.';

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.QUICKADD_MODEL || 'claude-haiku-5-5',
        max_tokens: 1500,
        system,
        messages: [{ role: 'user', content: facts }]
      })
    });
    if (!r.ok) return send(502, { error: 'The AI service said no (' + r.status + ').' });
    const j = await r.json();
    const d = parseJson((j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(' '));
    if (!d || typeof d !== 'object') return send(502, { error: 'No usable draft came back. Try again.' });

    // Keep only values the form can hold; the editor's own pickers re-check everything on save.
    const s = (v, n) => clip(v, n || 200);
    const pick = (arr, ok, n) => (Array.isArray(arr) ? arr : []).map((x) => s(x, 40)).filter((x) => ok.length ? ok.some((o) => o.toLowerCase() === x.toLowerCase()) : x).map((x) => (ok.find((o) => o.toLowerCase() === x.toLowerCase()) || x)).slice(0, n);
    const draft = {
      title: s(d.title, 120), year: /^\d{4}$/.test(s(d.year, 4)) ? s(d.year, 4) : '', kind: /tv/i.test(s(d.kind, 20)) ? 'TV show' : 'Movie',
      languages: pick(d.languages, languages, 4), genre: pick(d.genre, genres, 3),
      releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(s(d.releaseDate, 10)) ? s(d.releaseDate, 10) : '',
      release: ['theatres', 'streaming'].indexOf(s(d.release, 12)) >= 0 ? s(d.release, 12) : '',
      platform: pick([d.platform], platforms, 1)[0] || '',
      runtime: s(d.runtime, 20), certificate: s(d.certificate, 20), director: s(d.director, 160), writtenBy: s(d.writtenBy, 200), producedBy: s(d.producedBy, 200),
      cinematography: s(d.cinematography, 120), editedBy: s(d.editedBy, 120), musicBy: s(d.musicBy, 160), productionCompanies: s(d.productionCompanies, 200),
      synopsis: s(d.synopsis, 600), hook: s(d.hook, 90),
      cast: (Array.isArray(d.cast) ? d.cast : []).map((c) => ({ name: s(c && c.name, 80), role: s(c && c.role, 40) || 'Actor', character: s(c && c.character, 80) })).filter((c) => c.name).slice(0, 40),
      unsure: list(d.unsure, 10, 200)
    };
    const dv = d.video && typeof d.video === 'object' ? d.video : {};
    const vkind = ['Trailer', 'Teaser', 'Promo', 'Song'].indexOf(s(dv.kind, 10)) >= 0 ? s(dv.kind, 10) : 'Trailer';
    const out = id ? { id, url: 'https://www.youtube.com/watch?v=' + id, kind: vkind, title: s(dv.title, 120) || (vkind === 'Trailer' ? 'Official Trailer' : vkind), dur: video ? video.dur : '' } : null;
    return send(200, { draft, video: out, usedYoutube: !!video });
  } catch (e) {
    return send(504, { error: 'The AI service didn’t answer. Try again.' });
  } finally { clearTimeout(timer); }
};
