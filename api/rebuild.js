// Rebuild the site when an admin publishes or edits a published story or list: POST /api/rebuild with the
// signed-in admin's Firebase ID token as "Authorization: Bearer <token>".
// It asks Vercel to build and deploy the current main branch through a Deploy Hook, so the story's own page,
// the sitemap and the Google News sitemap are ready for search engines a few minutes after publishing.
// No code changes go out this way: the hook builds the commit that is already on main.
//
// Setup (once): Vercel → Project → Settings → Git → Deploy Hooks → create a hook for branch "main", then add its URL
// as the environment variable DEPLOY_HOOK_URL (Production). The URL is a secret: keep it out of the repo.
//
// Who may call it: only an admin. Firestore checks the token itself: reading admins/<uid> with the caller's token
// works only for a valid token whose user is that admin (see firestore.rules), so no other key is needed here.
const PROJECT = 'reelscore-437aa';

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const send = (code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') return send(405, { error: 'Use POST.' });
  const hook = process.env.DEPLOY_HOOK_URL;
  if (!hook || !/^https:\/\/api\.vercel\.com\//.test(hook)) return send(503, { error: 'Automatic rebuilds aren’t set up.', setup: true });

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  let uid = '';
  try { uid = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString('utf8')).sub || ''; } catch (e) { uid = ''; }
  if (!token || !/^[A-Za-z0-9]{10,128}$/.test(uid)) return send(401, { error: 'Sign in as an admin.' });

  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/admins/' + uid,
      { headers: { Authorization: 'Bearer ' + token }, signal: ctl.signal });
    if (r.status !== 200) return send(403, { error: 'Only admins can rebuild the site.' });
    const h = await fetch(hook, { method: 'POST', signal: ctl.signal });
    if (!h.ok) return send(502, { error: 'Vercel didn’t start the build (' + h.status + ').' });
    return send(202, { ok: true });
  } catch (e) {
    return send(504, { error: 'Couldn’t reach the build service.' });
  } finally { clearTimeout(timer); }
};
