// Review helper (admin only for now): POST /api/review-helper with the signed-in admin's Firebase ID token as
// "Authorization: Bearer <token>" and a JSON body { title, year, kind, genre, verdict, notes, where } → { draft }.
// It asks Claude Haiku for a 2–3 sentence first draft that the admin edits before posting. Nothing is stored or posted here.
//
// Setup (once): add the environment variable ANTHROPIC_API_KEY (Production) in Vercel. Optional: REVIEW_HELPER_MODEL
// (default claude-haiku-5-5). The key lives only in Vercel, never in the page or the repo.
//
// Who may call it: only an admin. Firestore checks the token itself: reading admins/<uid> with the caller's token
// works only for a valid token whose user is that admin (same check as /api/rebuild).
const PROJECT = 'reelscore-437aa';
const VERDICTS = { a: 'Loved it / Must watch', b: 'Liked it / Worth a watch', c: 'Meh / Not worth it' };
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const send = (code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return send(405, { error: 'Use POST.' });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return send(503, { error: 'The review helper isn’t set up yet (missing ANTHROPIC_API_KEY).', setup: true });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  let uid = '';
  try { uid = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString('utf8')).sub || ''; } catch (e) { uid = ''; }
  if (!token || !/^[A-Za-z0-9]{10,128}$/.test(uid)) return send(401, { error: 'Sign in as an admin.' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};
  const title = clip(b.title, 120);
  if (!title) return send(400, { error: 'Missing title.' });
  const verdict = VERDICTS[b.verdict] || '';
  if (!verdict) return send(400, { error: 'Pick a verdict first.' });

  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const a = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/admins/' + uid,
      { headers: { Authorization: 'Bearer ' + token }, signal: ctl.signal });
    if (a.status !== 200) return send(403, { error: 'The review helper is limited to admins for now.' });

    const facts = [
      'Title: ' + title + (b.year ? ' (' + clip(b.year, 4) + ')' : ''),
      b.kind ? 'Type: ' + clip(b.kind, 20) : '',
      b.genre ? 'Genre: ' + clip(b.genre, 80) : '',
      'Reviewer\'s verdict: ' + verdict,
      b.where ? 'Watched: ' + clip(b.where, 40) : '',
      b.notes ? 'Reviewer\'s own notes: ' + clip(b.notes, 400) : 'Reviewer\'s own notes: (none given)'
    ].filter(Boolean).join('\n');

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.REVIEW_HELPER_MODEL || 'claude-haiku-5-5',
        max_tokens: 300,
        system: 'You help a viewer write a short first draft of their own review of an Indian film or series for a reviews site. ' +
          'Write 2 to 3 plain, conversational sentences in the first person that match the reviewer\'s verdict. ' +
          'Use only the facts and notes given. Never invent plot points, scenes, cast, crew, quotes, awards or box office numbers; ' +
          'if the notes are thin, stay general about the feel of the film and invite the reviewer to add specifics. ' +
          'No spoilers, no star ratings, no hashtags, no emojis, no headings. Output only the draft text.',
        messages: [{ role: 'user', content: facts }]
      })
    });
    if (!r.ok) return send(502, { error: 'The writing service said no (' + r.status + ').' });
    const j = await r.json();
    const draft = ((j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(' ') || '').trim().slice(0, 900);
    if (!draft) return send(502, { error: 'No draft came back. Try again.' });
    return send(200, { draft });
  } catch (e) {
    return send(504, { error: 'The writing service didn’t answer.' });
  } finally { clearTimeout(timer); }
};
