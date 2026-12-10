// Local preview: node scripts/dev.mjs [port]   (or: npm run dev)
// Serves the site straight from the source files (no build), so a saved change shows on refresh.
// Any page path that isn't a file returns index.html, like the live site's rewrites. /api/* is not served here.
// NOTE: the page still talks to the LIVE Firebase database, so ratings, lists and reviews made here are real.
//
// Speed: the live site loads its catalogue from files the build makes (catalogue-core / catalogue-older). Without them
// the app reads every title and person from Firebase one by one, which is slow. So this server takes the live site's
// catalogue files: it reads which ones the live home page points to, downloads them once into .devcache/ (they are
// named by their contents, so a downloaded file never goes stale), and serves them from there, gzipped. Edits made
// since the last deploy still arrive from Firebase, as on the live site. Offline, it falls back to the slow path.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const LIVE = 'https://moodnflix.com';
const CACHE = path.join(ROOT, '.devcache');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
const HIDE = /^\/(node_modules|scripts|dist|content|\.git|\.devcache|firestore\.rules|package(-lock)?\.json|vercel\.json)(\/|$)/;
const CAT_FILE = /^\/assets\/catalogue(-core|-older)?\.[0-9a-f]{6,}\.json$/;

fs.mkdirSync(CACHE, { recursive: true });

// The live pointer script (window.RS_CAT_CORE = ... etc.), re-read every 15 minutes so a new deploy is picked up.
let pointer = { js: '', at: 0, busy: null }, failedAt = 0;
async function livePointer() {
  if (pointer.js && Date.now() - pointer.at < 15 * 60e3) return pointer.js;
  if (Date.now() - failedAt < 60e3) return pointer.js; // offline: don't hold every page load up retrying
  if (!pointer.busy) pointer.busy = (async () => {
    try {
      const home = await (await fetch(LIVE + '/', { signal: AbortSignal.timeout(8000) })).text();
      const src = (home.match(/\/assets\/cat-[0-9a-f]+\.js/) || [])[0];
      if (!src) throw new Error('no catalogue pointer on the live home page');
      const js = await (await fetch(LIVE + src, { signal: AbortSignal.timeout(8000) })).text();
      if (!/RS_CAT_CORE/.test(js)) throw new Error('unexpected pointer script');
      pointer = { js, at: Date.now(), busy: null };
      warm(js);
    } catch (e) {
      console.warn('[dev] live catalogue unavailable (' + e.message + '); reading from Firebase instead (slower).');
      pointer = { js: pointer.js, at: pointer.at, busy: null }; failedAt = Date.now();
    }
    return pointer.js;
  })();
  return pointer.busy;
}
// Start downloading the catalogue files the pointer names, so the first page load doesn't wait for them.
function warm(js) { for (const u of js.match(/\/assets\/catalogue[^"]*\.json/g) || []) catFile(u).catch(() => {}); }

// A catalogue file from .devcache/ (gzipped), downloaded from the live site the first time it's asked for.
const pending = {};
function catFile(p) {
  const f = path.join(CACHE, path.basename(p) + '.gz');
  if (fs.existsSync(f)) return Promise.resolve(f);
  if (!pending[p]) pending[p] = (async () => {
    const t = Date.now();
    const r = await fetch(LIVE + p, { signal: AbortSignal.timeout(120e3) });
    if (!r.ok) throw new Error(p + ' ' + r.status);
    const gz = zlib.gzipSync(Buffer.from(await r.arrayBuffer()), { level: 6 });
    fs.writeFileSync(f + '.tmp', gz); fs.renameSync(f + '.tmp', f);
    console.log('[dev] downloaded ' + path.basename(p) + ' (' + Math.round(gz.length / 1024) + ' KB gzipped, ' + ((Date.now() - t) / 1000).toFixed(1) + 's)');
    // keep only the newest few catalogue files
    const all = fs.readdirSync(CACHE).filter(n => n.endsWith('.json.gz')).map(n => ({ n, t: fs.statSync(path.join(CACHE, n)).mtimeMs })).sort((a, b) => b.t - a.t);
    all.slice(6).forEach(x => { try { fs.unlinkSync(path.join(CACHE, x.n)); } catch {} });
    return f;
  })().finally(() => { delete pending[p]; });
  return pending[p];
}

function send(res, code, type, body, extra) { res.writeHead(code, Object.assign({ 'content-type': type, 'cache-control': 'no-store' }, extra || {})); res.end(body); }

http.createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    if (p.startsWith('/api/')) return send(res, 404, 'text/plain', 'API routes are not served by the local preview.');
    // The pointer to the live catalogue files (empty when the live site can't be reached: the app then uses Firebase).
    if (p === '/dev-cat.js') return send(res, 200, TYPES['.js'], await livePointer());
    if (CAT_FILE.test(p)) {
      const f = await catFile(p);
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'public, max-age=31536000, immutable', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
      const s = fs.createReadStream(f); return (gz ? s : s.pipe(zlib.createGunzip())).pipe(res);
    }
    let file = path.join(ROOT, p);
    if (HIDE.test(p) || !file.startsWith(ROOT)) return send(res, 404, 'text/plain', 'Not found');
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {
      if (path.extname(p)) return send(res, 404, 'text/plain', 'Not found');
      file = path.join(ROOT, 'index.html'); // app route (/my-list, /movie/..., /songs ...)
    }
    if (file === path.join(ROOT, 'index.html')) {
      // The app reads the catalogue pointer before it starts (deferred scripts run in order).
      const html = fs.readFileSync(file, 'utf8').replace('<script defer src="/app/main.js"></script>', '<script defer src="/dev-cat.js"></script>\n<script defer src="/app/main.js"></script>');
      return send(res, 200, TYPES['.html'], html);
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.warn('[dev] ' + p + ': ' + e.message);
    if (!res.headersSent) send(res, 502, 'text/plain', 'Local preview: ' + e.message); else res.end();
  }
}).listen(PORT, () => {
  console.log('MoodnFlix local preview: http://localhost:' + PORT + '\nLive database in use: lists and reviews you save here are real. Ctrl+C to stop.');
  livePointer(); // fetch the catalogue pointer and files now, so the first page load is quick
});
