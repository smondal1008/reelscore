// Local preview: node scripts/dev.mjs [port]   (or: npm run dev)
// Serves the site straight from the source files (no build), so a saved change shows on refresh.
// Any page path that isn't a file returns index.html, like the live site's rewrites. /api/* is not served here.
// NOTE: the page still talks to the LIVE Firebase database, so ratings, lists and reviews made here are real.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
const HIDE = /^\/(node_modules|scripts|dist|content|\.git|firestore\.rules|package(-lock)?\.json|vercel\.json)(\/|$)/;

// Sign-in runs through this server, as the live site runs it through moodnflix.com: /__/auth and /__/firebase are passed to
// Firebase, and the page is told to sign in via localhost (sign-in via another site is blocked by many browsers).
const FB = 'https://reelscore-437aa.firebaseapp.com';
async function proxy(req, res) {
  try {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
    const r = await fetch(FB + req.url, { method: req.method, body, redirect: 'manual', headers: { 'content-type': req.headers['content-type'] || '', 'user-agent': req.headers['user-agent'] || '' } });
    const h = {}; r.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) h[k] = v; });
    res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(502); res.end('Sign-in proxy error: ' + e.message); }
}

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.startsWith('/__/auth/') || p.startsWith('/__/firebase/')) return proxy(req, res);
  if (p === '/firebase-config.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(path.join(ROOT, p), 'utf8') + '\n// Local preview: sign in through this server.\nwindow.REEL_FIREBASE_CONFIG.authDomain = location.host;\n');
  }
  if (p.startsWith('/api/')) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('API routes are not served by the local preview.'); }
  let file = path.join(ROOT, p);
  if (HIDE.test(p) || !file.startsWith(ROOT)) { res.writeHead(404); return res.end('Not found'); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    if (path.extname(p)) { res.writeHead(404); return res.end('Not found'); }
    file = path.join(ROOT, 'index.html'); // app route (/my-list, /movie/..., /songs ...)
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log('MoodnFlix local preview: http://localhost:' + PORT + '\nLive database in use: lists and reviews you save here are real. Ctrl+C to stop.'));
