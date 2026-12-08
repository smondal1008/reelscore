// A YouTube video's description, for pre-filling Admin's "About this interview" box: GET /api/ytdesc?id=<11-character video id> → { desc }.
// Uses the YouTube Data API key in the Vercel setting YT_API_KEY (1 quota unit per call; answers are cached by the CDN for 6 hours).
// Nothing is stored. Admin cleans it up and the editor rewrites it in their own words before saving.
module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (code, body, cache) => { res.statusCode = code; res.setHeader('Cache-Control', cache); res.end(JSON.stringify(body)); };
  const id = String((req.query && req.query.id) || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return send(400, { error: 'Give a YouTube video id as ?id=' }, 'no-store');
  const key = process.env.YT_API_KEY;
  if (!key) return send(503, { error: 'YouTube descriptions aren’t set up.' }, 'public, s-maxage=300');
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet&fields=items(snippet/description)&id=' + id + '&key=' + encodeURIComponent(key), { signal: ctl.signal });
    if (!r.ok) return send(502, { error: 'YouTube said no (' + r.status + ').' }, 'public, s-maxage=600');
    const j = await r.json(), it = (j.items || [])[0];
    return send(200, { desc: String((it && it.snippet && it.snippet.description) || '').slice(0, 4000) }, 'public, max-age=1800, s-maxage=21600, stale-while-revalidate=86400');
  } catch (e) {
    return send(504, { error: 'YouTube didn’t answer.' }, 'public, s-maxage=120');
  } finally { clearTimeout(timer); }
};
