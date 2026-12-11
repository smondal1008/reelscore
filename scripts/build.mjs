// Build step for Vercel: copies the site into dist/ and pre-renders a page for every title and person,
// so search engines and link previews see real titles, descriptions, cast and structured data
// without running the app. The app still loads on top and takes over as before.
//
//   node scripts/build.mjs                 reads the live catalogue from Firestore (public read rules)
//   FIXTURE=file.json node scripts/build.mjs   uses {movies, people, verdicts} from a local file (tests)
//
// Settings (Vercel environment variables, all optional):
//   SITE_URL            canonical origin (default: https://moodnflix.com)
//   SEO_MIN_VERDICTS    verdicts a title needs before its score goes into search markup (default 10)
//   SEO_PERSON_TITLES   titles a person needs for an indexed page with no bio or photo (default 8)
//   SEO_PERSON_PHOTO    titles a person with a photo (and no bio) needs for an indexed page (default 4)
//   FULL_REFRESH=1      read every title and person from Firestore even if the last catalogue is recent
//
// It also writes /catalogue.json (every title and person), which the app loads instead of reading the whole
// collection from Firestore on every visit. To keep deploys cheap too, a deploy within 24 hours of the last full
// read starts from the live catalogue.json and fetches only records changed since (updatedAt), plus deletions.
// If Firestore refuses (e.g. the daily free quota is used up), the build reuses the live catalogue unchanged.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist');
// The "About" text for titles and people comes from the same file the app runs (app/about.js), so both say the same thing.
const TERMS_UPDATED = '1 December 2026'; // change when the terms text changes
const PRIVACY_UPDATED = '1 December 2026'; // change when the privacy policy text changes
const ABOUT = (() => { const w = {}; new Function('window', fs.readFileSync(path.join(ROOT, 'app', 'about.js'), 'utf8'))(w); return w.RS_ABOUT; })();
const TODAY = new Date().toISOString().slice(0, 10);
// Now playing (set in the admin panel): theatres | out | ott | direct. It decides a film's home page section, and
// a film marked theatres or out moves to ott once its OTT Release Date has passed. Same rule in scripts/build.mjs
// and app/admin.js. TV shows keep their section; for them it is a label only.
const NP_LABEL = { theatres: 'Theatres only', out: 'Out of theatres', ott: 'Now on OTT', direct: 'Direct to OTT' };
function npToday() { const t = new Date(); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); }
// A film marked theatres counts as out of theatres a set time after release: 8 weeks for big films
// (box office of ₹50 crore or more India nett), 4 weeks for the rest. Same rule in scripts/build.mjs, app/main.js
// and app/admin.js.
function theatreRunOver(d, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate || '')) return false;
  var big = parseFloat(d.boNett) >= 50, t = new Date(d.releaseDate + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + (big ? 56 : 28));
  return t.toISOString().slice(0, 10) <= today;
}
function nowPlayingOf(d, today) {
  let np = d.nowPlaying || ''; today = today || npToday();
  if (np === 'theatres' && theatreRunOver(d, today)) np = 'out';
  if ((np === 'theatres' || np === 'out') && d.ottReleaseDate && d.ottReleaseDate <= today) np = 'ott';
  return NP_LABEL[np] ? np : '';
}
function npSection(d, today) {
  const np = nowPlayingOf(d, today); today = today || npToday();
  if (!np || d.section === 'TV shows') return d.section;
  if (d.releaseDate && d.releaseDate > today) return 'Coming soon';
  if (np === 'theatres') return 'In theatres';
  if (np === 'out') return 'Older releases';
  // On OTT while recent (streaming for under a year); after that it is an older release that streams.
  const from = d.ottReleaseDate || d.releaseDate || ''; const ago = new Date(); ago.setFullYear(ago.getFullYear() - 1);
  return !from || from >= ago.toISOString().slice(0, 10) ? 'On OTT' : 'Older releases';
}

// The site's own address (canonicals, sitemap, Open Graph). SITE_URL overrides it, e.g. for a local test build.
const SITE = (process.env.SITE_URL || 'https://moodnflix.com').replace(/\/+$/, '');
const MIN_VERDICTS = Math.max(1, parseInt(process.env.SEO_MIN_VERDICTS, 10) || 10);
// Person pages open to search engines (the rest are kept for visitors with noindex,follow and left out of the sitemap):
// a bio, or a photo and PERSON_PHOTO titles, or PERSON_TITLES titles. Titles count only if they have real content (richTitle).
const PERSON_TITLES = Math.max(1, parseInt(process.env.SEO_PERSON_TITLES, 10) || 8);
const PERSON_PHOTO = Math.max(1, parseInt(process.env.SEO_PERSON_PHOTO, 10) || 4);
const SKIP = new Set(['dist', 'scripts', 'node_modules', 'README.md', 'package.json', 'package-lock.json', 'vercel.json', 'firestore.rules', 'content', 'seo-pages.csv']);

// ---------- helpers shared with the app (keep in step with app/main.js) ----------
const slugify = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const personSlug = n => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const CREW_RE = /(director|producer|music|writer|screenplay|composer|cinematograph|editor)/i;
const HOST_RE = /^(as\s+)?(host|co-host|judge|narrator|guest|presenter|anchor|mentor|contestant|self)\b/i;
const hostOf = c => HOST_RE.test(String((c && c.role) || '').trim()) ? String(c.role).trim().replace(/^as\s+/i, '') : '';
const charOf = c => { if (!c) return ''; const x = String(c.character || '').trim(); if (x) return x; const r = String(c.role || '').trim(); return r && !CREW_RE.test(r) && !/^(cast|actor|actress|lead|self)$/i.test(r) && !HOST_RE.test(r) ? r.replace(/^as\s+/i, '') : ''; };
const VERD = {
  // One set of verdict words for every title (same as VERD in app/main.js).
  theatre: [['a', 'Must watch', 'Loved it'], ['b', 'Liked it', 'Worth a watch'], ['c', 'Meh', 'Not worth it']],
  ott: [['a', 'Must watch', 'Loved it'], ['b', 'Liked it', 'Worth a watch'], ['c', 'Meh', 'Not worth it']]
};
const isTv = d => d.section === 'TV shows';
const isOtt = d => d.section === 'On OTT';
function movieSlug(m) {
  const own = slugify(m.data.slug); if (own) return own;
  const base = slugify(m.data.title) || m.id, y = (m.data.releaseDate || '').slice(0, 4);
  return /^\d{4}$/.test(y) ? base + '-' + y : base;
}
const movieUrl = m => (isTv(m.data) ? '/tv/' : '/movie/') + movieSlug(m);
// A YouTube link saved as http:// is the same video: read it as https:// so the title's video still plays.
const safeUrl = u => { if (typeof u === 'string' && /^http:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//.test(u)) u = 'https://' + u.slice(7); return (typeof u === 'string' && /^https:\/\//.test(u)) ? u : ''; };
const year = d => (d.releaseDate || '').slice(0, 4);
function tvYears(d) { const a = year(d), b = String(d.endYear || '').trim(); if (!a) return b; return b ? (b === a ? a : a + '–' + b) : a + '–present'; }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function fmtDate(iso) { if (!iso) return ''; if (/^\d{4}$/.test(iso)) return iso; const p = iso.split('-'); return p.length === 3 ? (+p[2]) + ' ' + MONTHS[+p[1] - 1] + ' ' + p[0] : iso; }

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ld = o => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>';
function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; const c = s.slice(0, n - 1); return c.slice(0, Math.max(c.lastIndexOf(' '), n - 20)).replace(/[,;:.\s]+$/, '') + '…'; }
function list(names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
// YouTube videos of a title, same parsing and categories as app/main.js (ytId, vidCat).
function ytId(u) { const mm = String(u || '').match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/); return mm ? mm[1] : ''; }
function vidCat(k) { k = String(k || '').toLowerCase(); return /trailer|teaser|promo|glimpse/.test(k) ? 'trailers' : /song|lyric|music|jukebox|audio|soundtrack|score|bgm|\bost\b|theme/.test(k) ? 'songs' : /clip/.test(k) ? 'trailers' : /episode/.test(k) ? 'episodes' : 'more'; }
function ytInterviews(d) { return (d.interviews || []).map(x => ({ title: x.title || 'Interview', kind: 'Interview', yt: ytId(safeUrl(x.url)), cat: 'interviews', addedAt: '', publishedAt: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '' })).filter(x => x.yt); }
function ytVideos(d) { return (d.videos || []).map(x => ({ title: x.title || x.kind || 'Video', kind: x.kind || 'Video', yt: ytId(safeUrl(x.url)), cat: vidCat(x.kind), addedAt: x.addedAt || '', publishedAt: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '' })).filter(x => x.yt); }
// Same rule as app/main.js: ask Cloudinary for a sized, compressed copy instead of the uploaded original.
function cld(u, w) {
  const m = typeof u === 'string' && u.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/);
  if (!m || /^[a-z]{1,3}_[^/]*\//.test(m[2])) return u;
  return m[1] + 'f_auto,q_auto,c_limit,w_' + (w || 800) + '/' + m[2];
}
const ytThumb = id => 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
// Shareable video pages, one per YouTube video: /movie/<slug>/trailer, /trailer/<name>, /song/<name>, /episode…, /video…
// The first trailer (or episode, or other video) is just /trailer; songs always carry their name. Same rule as app/main.js videoPaths.
const VSEG = { trailers: 'trailer', songs: 'song', episodes: 'episode', more: 'video' };
function videoPaths(d) {
  const out = [], used = {};
  (d.videos || []).forEach((x, i) => {
    const id = ytId(safeUrl(x.url)); if (!id) return;
    const seg = VSEG[vidCat(x.kind)], first = !used[seg];
    let p = '/' + seg + (seg === 'song' || !first ? '/' + (slugify(x.title || '').slice(0, 60).replace(/-+$/, '') || seg) : '');
    if (used[p]) { let n = 2; while (used[p + '-' + n]) n++; p += '-' + n; }
    used[seg] = 1; used[p] = 1;
    out.push({ i, yt: id, seg, path: p, title: x.title || x.kind || 'Video', kind: x.kind || 'Video', lang: String(x.lang || '').trim().slice(0, 30), publishedAt: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '' });
  });
  // Cast interviews: /interview/<name>, always named, deduped among themselves. Same rule as app/main.js videoPaths.
  const iu = {};
  (d.interviews || []).forEach((x, i) => {
    const id = ytId(safeUrl(x && x.url)); if (!id) return;
    const base = '/interview/' + (slugify(x.title || '').slice(0, 60).replace(/-+$/, '') || 'interview'); let p = base, n = 2;
    while (iu[p]) p = base + '-' + (n++);
    iu[p] = 1;
    out.push({ i, yt: id, seg: 'interview', path: p, title: x.title || 'Interview', kind: 'Interview', lang: String(x.lang || '').trim().slice(0, 30), publishedAt: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '' });
  });
  return out;
}
// The language to name on a video's page: its own (blank: the film's main one), only when the film has more than one language to tell apart
// (and not when the video's title already says it). Same as app/main.js videoLangName.
function videoLangName(d, v) {
  if (LG.all(d).length < 2) return '';
  const l = String(v.lang || '').trim() || LG.main(d);
  return l && v.title.toLowerCase().indexOf(l.toLowerCase()) === -1 ? l : '';
}
// Same as app/main.js videoTitleTag.
function videoTitleTag(d, v, tv) {
  const y = /^\d{4}/.test(d.releaseDate || '') ? String(d.releaseDate).slice(0, 4) : '', yy = y && !tv ? ' (' + y + ')' : '';
  const vl = videoLangName(d, v), ls = vl ? ' (' + vl + ')' : '';
  const a = v.seg === 'song' ? v.title + ls + ' – ' + d.title + yy + ' Song | MoodnFlix' : d.title + yy + ' – ' + v.title + ls + ' | MoodnFlix';
  return a.length <= 60 ? a : a.replace(/ \| MoodnFlix$/, '');
}
// Song credits. settings/soundtracks (imported from Wikipedia track listings) and content/soundtracks.json hold each title's album:
// { "<movie id>": { album, label, released: "YYYY-MM-DD", src: "<Wikipedia article>", tracks: [{ t, singers: [], music: [], lyrics: [], len: "3:20" }] } }
// A song video is matched to its track by name, ignoring "(Lyric video)", "(From …)" and the like.
const normSong = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\((?:[^)]*(?:lyric|video|song|from|version|full|official|audio|reprise|female|male)[^)]*)\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
function trackFor(st, title) {
  if (!st || !Array.isArray(st.tracks)) return null;
  const a = normSong(title); if (!a) return null;
  return st.tracks.find(t => normSong(t.t) === a) || st.tracks.find(t => { const b = normSong(t.t); return b.length >= 4 && (a.startsWith(b + ' ') || b.startsWith(a + ' ')); }) || null;
}
const nameList = v => (Array.isArray(v) ? v : String(v || '').split(/,|;|\band\b|&/)).map(x => String(x || '').trim()).filter(Boolean);
const andList = a => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const lenIso = l => { const x = String(l || '').match(/^(\d+):(\d{2})$/); return x ? 'PT' + (+x[1] ? +x[1] + 'M' : '') + (+x[2] ? +x[2] + 'S' : '') : undefined; };
// Video pages go into Google only with real substance of their own (see the video page loop):
//   a song: singers and composer known, and the film's album listing (2+ tracks), or an "About this video" note of 120+ characters
//   any other video: an "About this video" note of 120+ characters
const ABOUT_MIN = 120;

// Words after a title's name in its page title, picked by what the page actually has (seo/README.md and the
// "MoodnFlix SEO reference" doc). Kept in step with app/main.js titleTail. o: { tv, upcoming, theatres, platform,
// verdicts, songs, popular, boxOffice, ottDate, tickets }.
function titleTail(base, o) {
  const say = ws => base + ' ' + (ws.length === 1 ? ws[0] : ws.slice(0, -1).join(', ') + ' & ' + ws[ws.length - 1]);
  let cands = [];
  const drops = (full, order) => { const out = [full]; let c = full; order.forEach(w => { if (c.indexOf(w) !== -1 && c.length > 1) { c = c.filter(x => x !== w); out.push(c); } }); return out; };
  if (o.tv) cands = o.platform ? drops(['Review', 'Cast', 'Where to Watch'], ['Cast', 'Where to Watch']) : drops(['Review', 'Cast'], ['Cast']);
  else if (o.upcoming) cands = drops(o.songs ? ['Release Date', 'Songs', 'Trailer'] : ['Release Date', 'Cast', 'Trailer'], ['Trailer', 'Songs', 'Cast']);
  else if (o.theatres) {
    // In theatres: add words in this order while the title stays within 60 characters.
    const order = ['Verdict', o.verdicts >= 3, 'Box Office', o.boxOffice, 'OTT Release Date', o.ottDate, 'Songs', o.songs, 'Tickets', o.tickets, 'Cast', true];
    const ws = ['Review'];
    for (let i = 0; i < order.length; i += 2) if (order[i + 1] && say(ws.concat(order[i])).length <= 60) ws.push(order[i]);
    cands = [ws];
  } else {
    const full = !o.platform ? ['Review', 'Cast', o.songs ? 'Songs' : 'Story']
      : o.popular ? ['Review', o.songs ? 'Songs' : 'Cast', 'Where to Watch']
      : o.verdicts >= 3 ? ['Review', 'Verdict'].concat(o.songs ? ['Songs'] : [], ['OTT'])
      : ['Review', 'Cast'].concat(o.songs ? ['Songs'] : [], ['OTT']);
    cands = drops(full, ['Cast', 'Songs', 'Story', 'Verdict', 'Where to Watch', 'OTT']);
  }
  for (const n of [60, 65]) for (const c of cands) { const t = say(c); if (t.length <= n) return t; }
  return (base + ' | MoodnFlix').length <= 60 ? base + ' | MoodnFlix' : base.length <= 65 ? base : clip(base, 65);
}
// Box office figures (Admin › Box office), in ₹ crore; null when none are filled in. Same as app/main.js boData.
function boOf(d) {
  const n = v => { const x = parseFloat(String(v == null ? '' : v).replace(/[,₹\s]|cr(ore)?s?\.?$/ig, '')); return isFinite(x) && x > 0 ? x : null; };
  const o = { gross: n(d.boGross), nett: n(d.boNett), world: n(d.boWorld), day: n(d.boDay), updated: /^\d{4}-\d{2}-\d{2}$/.test(d.boUpdated || '') ? d.boUpdated : '', source: String(d.boSource || '').trim(), url: safeUrl(d.boUrl) };
  return o.gross || o.nett || o.world || o.day ? o : null;
}
// Every box office tile filled (app/main.js boFull): India gross, nett, worldwide, and the latest day's nett while in
// theatres (or when entered), else overseas (worldwide above India gross). Partial figures get no section and no
// "Box Office" in the title.
function boFullOf(d) {
  const b = boOf(d); if (!b) return null;
  const fourth = d.section === 'In theatres' || b.day ? b.day : (b.world && b.gross && b.world > b.gross ? b.world - b.gross : null);
  return b.gross && b.nett && b.world && fourth ? b : null;
}
// Ticket partners with at least one working link: [{ platform, url }] (first city's link for each).
function ticketsOf(d) {
  const first = urls => { const u = Object.values(urls || {}).map(x => safeUrl(String(x || '').trim())).find(Boolean); return u || ''; };
  const main = Object.assign({}, d.bookingUrls || {}); if (d.bookingUrl && !main.Bengaluru) main.Bengaluru = d.bookingUrl;
  return [{ platform: String(d.bookingPlatform || '').trim(), url: first(main) }]
    .concat((Array.isArray(d.moreBooking) ? d.moreBooking : []).filter(Boolean).map(x => ({ platform: String(x.platform || '').trim(), url: first(x.urls) })))
    .filter(x => x.url);
}
function isoDuration(rt) {
  const s = String(rt || '').toLowerCase(); let h = 0, m = 0, x;
  if ((x = s.match(/(\d+)\s*h/))) h = +x[1];
  if ((x = s.match(/(\d+)\s*m/))) m = +x[1];
  if (!h && !m && (x = s.match(/^(\d+)$/))) m = +x[1];
  return h || m ? 'PT' + (h ? h + 'H' : '') + (m ? m + 'M' : '') : undefined;
}

// ---------- data ----------
function decode(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  return null;
}
function decodeFields(f) { const o = {}; for (const k of Object.keys(f)) o[k] = decode(f[k]); return o; }

function firestoreClient() {
  const cfgSrc = fs.readFileSync(path.join(ROOT, 'firebase-config.js'), 'utf8');
  const project = (cfgSrc.match(/projectId:\s*"([^"]+)"/) || [])[1];
  const key = (cfgSrc.match(/apiKey:\s*"([^"]+)"/) || [])[1];
  if (!project) throw new Error('No projectId in firebase-config.js');
  const root = 'projects/' + project + '/databases/(default)/documents';
  const base = 'https://firestore.googleapis.com/v1/' + root;
  // Public reads need no key, so try without it first; the browser key can carry its own (smaller) quota.
  let useKey = false, reads = 0;
  async function call(url, init) {
    let r;
    // Retry busy/quota responses with backoff (Firestore sometimes answers 429 in bursts); about a minute in total.
    for (let attempt = 0; attempt < 8; attempt++) {
      r = await fetch(url + (useKey ? (url.includes('?') ? '&' : '?') + 'key=' + key : ''), init);
      if (r.status === 403 && !useKey && key) { useKey = true; attempt--; continue; }
      if (r.ok || r.status === 404 || (r.status < 500 && r.status !== 429)) break;
      await new Promise(res => setTimeout(res, Math.min(15000, 1500 * (attempt + 1))));
    }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Firestore HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return r.json();
  }
  const toDoc = d => ({ id: decodeURIComponent(d.name.split('/').pop()), data: decodeFields(d.fields || {}), updated: d.updateTime || '' });
  return {
    get reads() { return reads; },
    async list(name) {
      const out = []; let tok = '';
      do {
        const j = await call(base + '/' + name + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''));
        ((j && j.documents) || []).forEach(d => out.push(toDoc(d)));
        tok = (j && j.nextPageToken) || '';
      } while (tok);
      reads += out.length || 1;
      return out;
    },
    async changedSince(name, iso) {
      const j = await call(base + ':runQuery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: name }], where: { fieldFilter: { field: { fieldPath: 'updatedAt' }, op: 'GREATER_THAN', value: { stringValue: iso } } } } }) });
      const out = (j || []).filter(x => x.document).map(x => toDoc(x.document));
      reads += out.length || 1;
      return out;
    },
    async get(p) { const j = await call(base + '/' + p); reads++; return j ? toDoc(j) : null; },
    async where(name, field, value) {
      const j = await call(base + ':runQuery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: name }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } } } }) });
      const out = (j || []).filter(x => x.document).map(x => toDoc(x.document));
      reads += out.length || 1;
      return out;
    }
  };
}

async function previousCatalogue() {
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    const r = await fetch(SITE + '/catalogue.json', { signal: ctl.signal }); clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    return j && Array.isArray(j.movies) && j.builtAt ? j : null;
  } catch (e) { return null; }
}

// Sitemap dates: each page's content hash and the day it last changed, carried from the live site's page-dates.json.
// A page gets a date only once a change is seen after this was introduced (bulk edits had stamped every record with
// the same updatedAt, which told search engines nothing).
let PREV_DATES = {};
const LANG_PAGES = [];
const PAGE_DATES = {};
async function previousPageDates() {
  if (process.env.FIXTURE) return {};
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    const r = await fetch(SITE + '/page-dates.json', { signal: ctl.signal }); clearTimeout(t);
    return r.ok ? (await r.json()) || {} : {};
  } catch (e) { return {}; }
}
function pageDate(url, content) {
  const h = createHash('sha1').update(content).digest('hex').slice(0, 12), p = PREV_DATES[url];
  const d = p ? (p.h === h ? p.d || '' : TODAY) : '';
  PAGE_DATES[url] = d ? { h, d } : { h };
  return d;
}

// Titles the admin pins to the front of a homescreen row (settings/rows, set in Admin > Home rows):
// In theatres, Coming soon, Streaming this year (On OTT), New trailers, New songs and New TV promotionals.
const ROW_KEYS = ['theatres', 'coming', 'ott', 'trailers', 'songs', 'tvpromos'];
function cleanRows(d) { const ids = a => Array.isArray(a) ? a.filter(x => typeof x === 'string') : [], o = {}; ROW_KEYS.forEach(k => { o[k] = ids(d && d[k]); }); return o; }
// Book tickets / Watch now switched per page in Admin > Buttons (settings/buttons); anything missing counts as shown.
function cleanBtns(d) { const o = {}; ['home', 'browse', 'lang', 'mylist', 'title'].forEach(k => { const x = (d && d[k]) || {}; o[k] = { book: x.book !== false, watch: x.watch !== false }; }); return o; }
// Pinned films first, in the admin's order; everything else keeps its own order after them.
function pinFirst(list, ids) {
  if (!ids || !ids.length) return list;
  const pos = new Map(); ids.forEach((id, i) => { if (!pos.has(id)) pos.set(id, i); });
  return list.filter(m => pos.has(m.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id)).concat(list.filter(m => !pos.has(m.id)));
}

// The home page's row order, hidden rows and the admin's own categories (settings/layout, Admin › Home page › Categories).
// Same rules as app/main.js cleanLayout: built-in rows keep their keys, a category is 'c:<id>' and gets a page at /category/<slug>.
const HOME_DEFAULT = ['tonight', 'watchlist', 'trailers', 'photos', 'week', 'theatres', 'stars', 'because', 'taste', 'songs', 'interviews', 'rate', 'unreviewed', 'friends', 'faces', 'coming', 'recentott', 'genres', 'awards', 'streaming', 'tv', 'tvpromos', 'years', 'catchup', 'languages'];
const catSlug = x => String(x || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
function cleanLayout(d) {
  d = d || {};
  const cats = {}, seen = new Set(), raw = d.cats && typeof d.cats === 'object' ? d.cats : {};
  for (const id of Object.keys(raw)) {
    const c = raw[id] || {}, name = typeof c.name === 'string' ? c.name.trim().slice(0, 80) : '', slug = catSlug(c.slug || name);
    if (!name || !slug || seen.has(slug)) continue;
    seen.add(slug);
    cats[id] = { name, slug, intro: typeof c.intro === 'string' ? c.intro.trim().slice(0, 300) : '', homeMax: Math.min(50, Math.max(0, parseInt(c.homeMax, 10) || 0)),
      color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '', label: typeof c.label === 'string' ? c.label.trim().slice(0, 24) : '', mark: typeof c.mark === 'string' ? c.mark.trim().slice(0, 12) : '', titles: Array.isArray(c.titles) ? [...new Set(c.titles.filter(t => typeof t === 'string'))] : [] };
  }
  const known = k => HOME_DEFAULT.includes(k) || (k.startsWith('c:') && cats[k.slice(2)]), order = [];
  (Array.isArray(d.order) ? d.order : []).forEach(k => { if (typeof k === 'string' && known(k) && !order.includes(k)) order.push(k); });
  HOME_DEFAULT.forEach((k, i) => { if (order.includes(k)) return; const p = order.indexOf(HOME_DEFAULT[i - 1]); if (i && p !== -1) order.splice(p + 1, 0, k); else if (!i) order.unshift(k); else order.push(k); });
  Object.keys(cats).map(id => 'c:' + id).forEach(k => { if (!order.includes(k)) order.push(k); });
  return { order, hidden: (Array.isArray(d.hidden) ? d.hidden : []).filter(k => typeof k === 'string' && known(k)), cats };
}

// The home page's featured titles (settings/home, set in the admin panel), so the hero is right before Firestore loads.
const cleanImages = o => { const r = {}; if (o && typeof o === 'object') for (const k of Object.keys(o)) if (['auto', 'thumb', 'banner'].includes(o[k])) r[k] = o[k]; return r; };
const cleanIds = a => Array.isArray(a) ? a.filter(x => typeof x === 'string' && x).slice(0, 50) : [];
// Returns { movies, people, verdicts, rows, buttons, featured, builtAt, fullAt, source }.
async function loadData() {
  if (process.env.FIXTURE) { const f = loadFixture(process.env.FIXTURE); return { ...f, rows: cleanRows(f.rows), layout: cleanLayout(f.layout), buttons: cleanBtns(f.buttons), featured: cleanIds(f.featured), homeImages: cleanImages(f.homeImages), builtAt: new Date().toISOString(), fullAt: new Date().toISOString(), source: 'fixture' }; }
  // scripts/catalogue-seed.json (if present) stands in for the live file on the very first deploy.
  let prev = await previousCatalogue();
  const seedFile = path.join(ROOT, 'scripts', 'catalogue-seed.json');
  if (!prev && fs.existsSync(seedFile)) { prev = JSON.parse(fs.readFileSync(seedFile, 'utf8')); console.log('[seo] no live catalogue.json; starting from scripts/catalogue-seed.json (' + prev.builtAt + ')'); }
  const fromPrev = () => ({ movies: prev.movies.map(m => ({ id: m.id, data: m.data, updated: '' })), people: Object.entries(prev.people || {}).map(([id, data]) => ({ id, data, updated: '' })) });
  const db = firestoreClient(), started = new Date().toISOString();
  const fresh = prev && prev.fullAt && (Date.now() - Date.parse(prev.fullAt)) < 24 * 3600 * 1000 && !process.env.FULL_REFRESH;
  try {
    if (fresh) {
      const since = new Date(Date.parse(prev.builtAt) - 3600 * 1000).toISOString();
      const [dm, dp, del, verdicts, rows, btns, home, lay, snd] = await Promise.all([db.changedSince('movies', since), db.changedSince('people', since), db.get('settings/deleted'), db.list('verdicts'), db.get('settings/rows').catch(() => null), db.get('settings/buttons').catch(() => null), db.get('settings/home').catch(() => null), db.get('settings/layout').catch(() => null), db.get('settings/soundtracks').catch(() => null)]);
      const tomb = { movies: {}, people: {} }; ((del && del.data) || {}).movies?.forEach(x => x && x.id && (tomb.movies[x.id] = x.at || ''));
      ((del && del.data) || {}).people?.forEach(x => x && x.id && (tomb.people[x.id] = x.at || ''));
      const merge = (baseList, delta, t) => {
        const m = new Map(baseList.map(x => [x.id, x])); delta.forEach(x => m.set(x.id, x));
        return [...m.values()].filter(x => !(t[x.id] && (!x.data.updatedAt || t[x.id] > x.data.updatedAt)));
      };
      const p = fromPrev();
      console.log(`[seo] incremental: ${dm.length} titles and ${dp.length} people changed since ${since}; ${db.reads} reads`);
      return { movies: merge(p.movies, dm, tomb.movies), people: merge(p.people, dp, tomb.people), verdicts, rows: cleanRows(rows && rows.data), layout: cleanLayout(lay && lay.data), soundtracks: (snd && snd.data && snd.data.albums) || {}, buttons: cleanBtns(btns && btns.data), featured: cleanIds(home && home.data && home.data.featured), homeImages: cleanImages(home && home.data && home.data.images), builtAt: started, fullAt: prev.fullAt, source: 'incremental' };
    }
    const [movies, people, verdicts, rows, btns, home, lay, snd] = await Promise.all([db.list('movies'), db.list('people'), db.list('verdicts'), db.get('settings/rows').catch(() => null), db.get('settings/buttons').catch(() => null), db.get('settings/home').catch(() => null), db.get('settings/layout').catch(() => null), db.get('settings/soundtracks').catch(() => null)]);
    console.log(`[seo] full read: ${db.reads} reads`);
    return { movies, people, verdicts, rows: cleanRows(rows && rows.data), layout: cleanLayout(lay && lay.data), soundtracks: (snd && snd.data && snd.data.albums) || {}, buttons: cleanBtns(btns && btns.data), featured: cleanIds(home && home.data && home.data.featured), homeImages: cleanImages(home && home.data && home.data.images), builtAt: started, fullAt: started, source: 'full' };
  } catch (e) {
    if (!prev) throw e;
    // Keep builtAt from the previous file so the app still asks for every change made since then.
    console.warn('[seo] Firestore unavailable (' + e.message + '); reusing the live catalogue.json from ' + prev.builtAt);
    return { ...fromPrev(), verdicts: [], rows: cleanRows(prev.rows), layout: cleanLayout(prev.layout), buttons: cleanBtns(prev.buttons), featured: cleanIds(prev.featured), homeImages: cleanImages(prev.homeImages), builtAt: prev.builtAt, fullAt: prev.fullAt, source: 'previous' };
  }
}

function loadFixture(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const wrap = (arr) => (arr || []).map(x => x.data ? x : { id: x.id, data: Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'id')), updated: x.updated || '' });
  return { movies: wrap(j.movies), people: wrap(j.people), verdicts: wrap(j.verdicts), rows: j.rows, layout: j.layout, buttons: j.buttons, featured: j.featured };
}

// ---------- output helpers ----------
// Minify the app's scripts and styles in dist/ (esbuild, from package.json). Without it the build still works, unminified.
// Only whitespace, syntax and local names change: each file keeps its global names, so the files still work together.
// The hero as app/main.js draws it (drawHero for the home banner, titleHero for a title page), written into the page so it
// shows before any script runs. Same classes and structure, so it takes the same space; its pictures are set by HERO_JS
// at the sizes the app asks for, and the app swaps in its own copy (same size, same picture) when it starts.
// Kept in step with app/main.js heroLine, drawHero and the title hero; buttons that need the app link to the page instead.
function heroLineOf(d) {
  const hk = String(d.hook || '').trim(); if (hk) return hk;
  const syn = String(d.synopsis || '').trim(); if (!syn) return '';
  const m = syn.match(/^.{20,}?[.!?](?=\s|$)/), first = m ? m[0] : syn;
  return first.length > 160 ? first.slice(0, 157).replace(/\s+\S*$/, '') + '…' : first;
}
// The picture the app's home banner shows for a title (app/main.js heroArt + heroNews + freshVid): Admin's home-image choice, else the
// new trailer's own HD thumbnail while its "New trailer" tag is active, else the movie banner. The page's first picture is
// preloaded from this, so it has to be the same one the app draws or the app's swap becomes the Largest Contentful Paint.
// Phone banner focus set in Admin ({ x, y } percentages; empty = automatic). Same reading as heroFocus in app/main.js.
function heroFocus(d) {
  const f = d && d.bannerFocus;
  if (!f || typeof f !== 'object' || !isFinite(f.x) || !isFinite(f.y)) return '';
  return Math.max(0, Math.min(100, Math.round(+f.x))) + ',' + Math.max(0, Math.min(100, Math.round(+f.y)));
}
function homeHeroBanner(m, images) {
  const d = m.data, banner = safeUrl(d.bannerUrl), isoDay = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
  const td = new Date().toISOString().slice(0, 10), since = iso => Math.floor((Date.parse(td) - Date.parse(String(iso).slice(0, 10))) / 864e5);
  const cat = k => { k = String(k || '').toLowerCase(); return /trailer|teaser|promo|glimpse/.test(k) ? 'trailers' : /song|lyric|music|jukebox|audio|soundtrack|score|bgm|\bost\b|theme/.test(k) ? 'songs' : /clip/.test(k) ? 'trailers' : 'other'; };
  const vids = (d.videos || []).map(x => { const u = safeUrl(x.url), id = ytId(u); const tu = x.thumbUrl || (x.thumbHd && id ? 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg' : '');
    return { yt: id, cat: cat(x.kind), pub: isoDay(String(x.publishedAt || '').slice(0, 10)) ? String(x.publishedAt).slice(0, 10) : '', thumb: id && safeUrl(tu) && tu.indexOf('/vi/' + id + '/') !== -1 ? tu : '', thumbHd: !!x.thumbHd, other: !x.url }; }).filter(v => v.yt || v.other);
  const newest = c => vids.filter(v => v.yt && v.cat === c).reduce((b, v) => (!b || (v.pub || '') > (b.pub || '')) ? v : b, null);
  const fresh = c => vids.filter(v => v.yt && v.cat === c && v.pub && v.pub <= td && since(v.pub) < 7).reduce((b, v) => (!b || v.pub > b.pub) ? v : b, null);
  const note = d.bannerNote;
  let nw = null;
  if (note && String(note.text || '').trim() && isoDay(note.until) && note.until >= td) nw = { kind: 'note', vid: note.btn === 'trailer' ? newest('trailers') : note.btn === 'song' ? newest('songs') : null };
  else if (d.section !== 'TV shows' && isoDay(d.releaseDate) && d.section === 'In theatres' && since(d.releaseDate) >= 0 && since(d.releaseDate) < 7) nw = { kind: 'theatres' };
  else { const tr = fresh('trailers'); if (tr) nw = { kind: 'trailer', vid: tr }; }
  const clip = safeUrl(d.trailerFileUrl);
  const heroV = clip ? null : (vids.filter(v => v.yt && v.cat !== 'extras' && v.cat !== 'interviews').filter(v => v.cat === 'trailers')[0] || vids.filter(v => v.yt)[0] || null);
  const hp = (images || {})[m.id] || 'auto'; let hv = null;
  if (hp === 'thumb') hv = (nw && nw.vid && nw.vid.yt ? nw.vid : null) || heroV;
  else if (hp === 'auto' && nw && nw.kind === 'trailer' && nw.vid && nw.vid.thumb && nw.vid.thumbHd) hv = nw.vid;
  if (hv && hv.yt) return (hv.thumb || 'https://i.ytimg.com/vi/' + hv.yt + '/hqdefault.jpg');
  return banner;
}
function homeHeroMarkup(m, url, n, images) {
  const d = m.data, tv = d.section === 'TV shows', ott = d.section === 'On OTT';
  const bits = [tv ? 'TV show' + (d.platform ? ' · ' + d.platform : '') : ott ? 'Film · ' + (d.platform || 'OTT') : 'Film',
    String(d.genre || '').split(/,| /)[0] ? String(d.genre).split(',')[0] : null, d.releaseDate ? String(d.releaseDate).slice(0, 4) : null, d.runtime || null].filter(Boolean);
  const meta = bits.map((t, i) => (i ? '<i aria-hidden="true"></i>' : '') + '<span>' + esc(t) + '</span>').join('') + (d.certificate ? '<i aria-hidden="true"></i><span class="cert">' + esc(d.certificate) + '</span>' : '');
  const len = String(d.title || '').length, line = heroLineOf(d);
  const banner = homeHeroBanner(m, images);
  const focus = heroFocus(d);
  return '<div id="heroBox" data-kind="home"' + (banner ? ' data-banner="' + esc(banner) + '"' : '') + (focus ? ' data-focus="' + focus + '"' : '') + '><section class="fh rs-static" aria-label="Featured: ' + esc(d.title) + '"><div class="scrim"></div><div class="fb">' +
    '<div class="logo' + (len > 28 ? ' long' : len > 16 ? ' mid' : '') + '">' + esc(d.title) + '</div><div class="meta">' + meta + '</div>' +
    (line ? '<p class="syn">' + esc(line) + '</p>' : '') +
    '<div class="btns"><a class="pill play" href="' + esc(url) + '"><span aria-hidden="true">▶</span>Trailer</a><a class="pill info" href="' + esc(url) + '" aria-label="View details of ' + esc(d.title) + '"><span class="mob"><span class="ic" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg></span></span><span class="lbl">View details</span></a>' +
    '<span class="roundadd" aria-hidden="true">+</span></div></div>' +
    (n > 1 ? '<div class="fdots" aria-hidden="true">' + Array.from({ length: n }, (_, i) => '<button type="button" tabindex="-1" aria-current="' + (i === 0) + '"><span></span></button>').join('') + '</div>' : '') +
    '</section></div>' + inlineHeroTag();
}
function titleHeroMarkup(m, url, yearText, trailerPath) {
  const d = m.data, line = heroLineOf(d);
  const bits = [yearText, LG.orig(d).join(', '), d.genre, d.runtime].filter(Boolean);
  const banner = safeUrl(d.bannerUrl), poster = safeUrl(d.posterUrl);
  const focus = heroFocus(d);
  return '<div class="tpage rs-statwrap" data-kind="title"' + (banner ? ' data-banner="' + esc(banner) + '"' : '') + (focus ? ' data-focus="' + focus + '"' : '') + (poster ? ' data-poster="' + esc(poster) + '"' : '') + '><section class="tp art rs-static"><div class="shade"></div><a class="tpback" href="/" aria-label="Back to home">←</a><div class="in">' +
    '<div class="poster art" role="img" aria-label="' + esc(d.title) + ' poster"></div><div class="txt">' +
    '<a class="tback" href="/" style="color:var(--muted);font-weight:600;font-size:14px;text-decoration:none">← Back to home</a>' +
    '<div class="display ttl" style="font-size:clamp(44px,6vw,84px)">' + esc(d.title) + '</div>' +
    (d.subtitle ? '<div class="display sbt" style="font-size:clamp(24px,3vw,36px);color:#D9D5DF">' + esc(d.subtitle) + '</div>' : '') +
    (bits.length || d.certificate ? '<p class="tmeta">' + esc(bits.join(' · ')) + (d.certificate ? '<span class="cert">' + esc(d.certificate) + '</span>' : '') + '</p>' : '') +
    (line ? '<p class="lede hook">' + esc(line) + '</p>' : '') +
    // Watchlist and Share need the app: shown as they will look, not yet usable (the app replaces them in a moment).
    '<div class="acts2">' + (trailerPath ? '<a class="btn lg primary" style="text-decoration:none" href="' + esc(url + trailerPath) + '">▶  Watch trailer</a>' : '') +
    '<span class="btn lg glass listbtn" aria-hidden="true"><span class="mob">+</span><span class="lbl">+  Watchlist</span></span><span class="btn lg glass sharebtn" aria-hidden="true"><span class="mob"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg></span><span class="lbl">Share</span></span></div>' +
    '</div></div></section></div>' + inlineHeroTag();
}

// Runs inside the page, right after the hero written into it (homeHeroMarkup / titleHeroMarkup): asks for the hero's
// pictures while the page is still being read, at the sizes app/main.js will ask for, and puts them on the hero. Its text
// never changes, so vercel.json's Content-Security-Policy allows exactly it by its hash (INLINE_HERO_HASH; the build
// checks the two agree and leaves the snippet out, with a warning, if they don't). HERO_JS below does the same later as
// a fallback; the browser fetches each picture once.
const INLINE_HERO_JS = "(function(){try{var w=document.currentScript.previousElementSibling,k=w.getAttribute('data-kind');" +
  "if(k==='home'&&location.pathname!=='/')return;" +
  "var D=Math.min(window.devicePixelRatio||1,2),V=Math.max(320,Math.min(window.innerWidth||1280,2560));" +
  "var c=function(u,x,f){var m=u.match(/^(https:\\/\\/res\\.cloudinary\\.com\\/[^/]+\\/image\\/upload\\/)(.*)$/);if(!m||/^[a-z]{1,3}_[^/]*\\//.test(m[2]))return u;return m[1]+'f_auto,q_auto,'+(f?'c_fill,g_auto,'+(f===2?'ar_2:3':'ar_4:5'):'c_limit')+',w_'+x+'/'+m[2];};" +
  "var p=function(u,hi){var l=document.createElement('link');l.rel='preload';l.as='image';l.href=u;if(hi)l.setAttribute('fetchpriority','high');document.head.appendChild(l);};" +
  "var s=function(el,u){if(el)el.style.backgroundImage='url(\"'+u.replace(/\"/g,'%22')+'\")';};" +
  "var b=w.getAttribute('data-banner'),q=w.getAttribute('data-poster');" +
  "if(/^https:\\/\\//.test(b||'')){var fo=V<=600?(w.getAttribute('data-focus')||'').split(','):[];var bu=fo.length===2?c(b,1600):c(b,Math.min(1920,Math.ceil(V*D/320)*320),V<=600?(k==='home'?1:2):0);p(bu,1);var se=w.querySelector('.rs-static');s(se,bu);if(se&&fo.length===2)se.style.backgroundPosition=(+fo[0])+'% '+(+fo[1])+'%';}" +
  "if(/^https:\\/\\//.test(q||'')){var qu=c(q,480);p(qu,!b);s(w.querySelector('.poster'),qu);}}catch(e){}})();";
const INLINE_HERO_HASH = "'sha256-" + createHash('sha256').update(INLINE_HERO_JS).digest('base64') + "'";
let INLINE_HERO_OK = null;
function inlineHeroTag() {
  if (INLINE_HERO_OK === null) {
    INLINE_HERO_OK = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8').includes(INLINE_HERO_HASH);
    if (!INLINE_HERO_OK) console.warn('[seo] vercel.json script-src lacks ' + INLINE_HERO_HASH + ': the inline hero snippet is left out (pictures load a little later)');
  }
  return INLINE_HERO_OK ? '<script>' + INLINE_HERO_JS + '</script>' : '';
}

// Runs from the small catalogue script, before app/main.js: asks for the page's hero pictures at once, at exactly the
// sizes app/main.js will ask for (same rules as its cld, bannerW and poster width), so the app finds them already loading.
// The home seed is in index.html, which also stands in for /browse and other app pages: only "/" preloads its banner;
// the others preload the core catalogue instead (the home page fetches it once its hero is in; see app/main.js).
const HERO_JS = "(function(){try{var e=document.getElementById('rs-seed');if(!e)return;var k=e.getAttribute('data-kind');" +
  "if(k==='home'&&location.pathname!=='/'){if(window.RS_CAT_CORE){var f=document.createElement('link');f.rel='preload';f.as='fetch';f.crossOrigin='anonymous';f.href=window.RS_CAT_CORE;document.head.appendChild(f);}return;}" +
  "var D=Math.min(window.devicePixelRatio||1,2),V=Math.max(320,Math.min(window.innerWidth||1280,2560));" +
  "var c=function(u,w,f){var m=u.match(/^(https:\\/\\/res\\.cloudinary\\.com\\/[^/]+\\/image\\/upload\\/)(.*)$/);if(!m||/^[a-z]{1,3}_[^/]*\\//.test(m[2]))return u;return m[1]+'f_auto,q_auto,'+(f?'c_fill,g_auto,'+(f===2?'ar_2:3':'ar_4:5'):'c_limit')+',w_'+w+'/'+m[2];};" +
  "var p=function(u,hi){if(!/^https:\\/\\//.test(u||''))return;var l=document.createElement('link');l.rel='preload';l.as='image';l.href=u;if(hi)l.setAttribute('fetchpriority','high');document.head.appendChild(l);};" +
  "var b=e.getAttribute('data-banner'),q=e.getAttribute('data-poster');" +
  "var bg=function(sel,u){var el=document.querySelector(sel);if(el&&/^https:\\/\\//.test(u||''))el.style.backgroundImage='url(\"'+u.replace(/\"/g,'%22')+'\")';};" +
  "if(b){var fo=V<=600?(e.getAttribute('data-focus')||'').split(','):[];var bu=fo.length===2?c(b,1600):c(b,Math.min(1920,Math.ceil(V*D/320)*320),V<=600?(k==='home'?1:2):0);p(bu,true);var sel=k==='home'?'.fh.rs-static':'.tp.rs-static';bg(sel,bu);if(fo.length===2){var fe=document.querySelector(sel);if(fe)fe.style.backgroundPosition=(+fo[0])+'% '+(+fo[1])+'%';}}" +
  "if(q&&k==='title'){var qu=c(q,480);p(qu,!b);bg('.tp.rs-static .poster',qu);}}catch(x){}})();";
// js/languages.js: one reader of a title's languages, shared with app/main.js and app/admin.js.
const LG = (() => { const ctx = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/languages.js'), 'utf8'), ctx); return ctx.module.exports; })();
const MINIFY = ['app/main.js', 'app/admin.js', 'app/about.js', 'js/claude-shim.js', 'js/ga.js', 'js/clarity.js', 'js/genres.js', 'js/languages.js', 'js/awards.js', 'js/firebase-adapter.js', 'firebase-config.js', 'app/app.css', 'app/admin.css'];
async function minifyAssets() {
  let esbuild; try { esbuild = await import('esbuild'); } catch (e) { console.warn('[seo] esbuild not installed: scripts and styles left unminified'); return; }
  let before = 0, after = 0;
  for (const rel of MINIFY) {
    const f = path.join(OUT, rel); if (!fs.existsSync(f)) continue;
    const src = fs.readFileSync(f, 'utf8'), css = rel.endsWith('.css');
    try {
      const r = await esbuild.transform(src, { loader: css ? 'css' : 'js', minify: true, legalComments: 'none', charset: 'utf8',
        target: css ? ['chrome100', 'safari15', 'firefox100'] : 'es2020' });
      fs.writeFileSync(f, r.code); before += src.length; after += r.code.length;
    } catch (e) { console.warn('[seo] could not minify ' + rel + ' (left as is): ' + e.message); }
  }
  console.log(`[seo] minified scripts and styles: ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`);
}
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name.startsWith('.') || (from === ROOT && SKIP.has(e.name))) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}
function write(rel, content) { const f = path.join(OUT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }

const OG_DEFAULT = '/og-default.png';
// Ads rule: ads may only ever run on pages with real substance. Pages kept out of Google (thin or borderline titles,
// person pages without enough content, empty video hubs), every video page and hub, and the site's own pages
// (about, privacy, contact) carry <meta name="rs-ads" content="off">; app/main.js applies the same rule after in-app
// navigation. There is no ad code yet: whatever ad script is added later must check this first (see seo/README.md).
const ADS_OFF_ROUTES = new Set(['video', 'vids', 'about', 'privacy', 'terms', 'contact', 'list', 'tonight', 'admin', 'notfound']);
function page(shell, { title, description, canonical, ogPath, ogType, image, wide, jsonld, route, body, robots, seed, hero, heroHtml }) {
  const adsOff = ADS_OFF_ROUTES.has(route) || /noindex/.test(robots || '');
  // Pages without a poster or photo share the site-wide card (1200x630).
  const fallback = !image; if (fallback) { image = SITE + OG_DEFAULT; wide = true; }
  const head = [
    '<title>' + esc(title) + '</title>',
    '<meta name="description" content="' + esc(description) + '">',
    robots ? '<meta name="robots" content="' + robots + '">' : '',
    adsOff ? '<meta name="rs-ads" content="off">' : '',
    canonical ? '<link rel="canonical" href="' + esc(SITE + canonical) + '">' : '',
    '<meta property="og:site_name" content="MoodnFlix">',
    '<meta property="og:type" content="' + ogType + '">',
    '<meta property="og:title" content="' + esc(title) + '">',
    '<meta property="og:description" content="' + esc(description) + '">',
    '<meta property="og:url" content="' + esc(SITE + (canonical || ogPath || '/')) + '">',
    '<meta property="og:image" content="' + esc(image) + '">',
    fallback ? '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="MoodnFlix: verdicts on Indian movies and series">' : '',
    '<meta name="twitter:card" content="' + (wide ? 'summary_large_image' : 'summary') + '">',
    '<meta name="twitter:title" content="' + esc(title) + '">',
    '<meta name="twitter:description" content="' + esc(description) + '">',
    '<meta name="twitter:image" content="' + esc(image) + '">',
    ...(jsonld || []).map(ld)
  ].filter(Boolean).join('\n');
  let html = shell.replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, '<!--seo-->\n' + head + '\n<!--/seo-->');
  html = html.replace(/<body class="r-home[^"]*">/, '<body class="r-' + route + ' nocnt">');
  const slot = '<div class="view" id="view-' + route + '"></div>';
  if (!html.includes(slot)) throw new Error('index.html is missing ' + slot);
  // A seed is data for the app, not markup: a JSON block the browser never runs ("<" escaped so it can't close the tag).
  // data-banner / data-poster name the page's first big pictures, which the small catalogue script preloads (see HERO_JS).
  const heroAttrs = hero ? (hero.banner ? ' data-banner="' + esc(hero.banner) + '"' : '') + (hero.focus ? ' data-focus="' + esc(hero.focus) + '"' : '') + (hero.poster ? ' data-poster="' + esc(hero.poster) + '"' : '') : '';
  const seedTag = seed ? '<script type="application/json" id="rs-seed" data-kind="' + route + '"' + heroAttrs + '>' + JSON.stringify(seed).replace(/</g, '\\u003c') + '</script>' : '';
  // heroHtml: the page's first screen as the app draws it (see homeHeroMarkup / titleHeroMarkup), shown before any script
  // runs. With it on top, the search-engine block's poster is below the first screen, so it loads lazily.
  if (heroHtml) body = body.replace(' fetchpriority="high"', ' loading="lazy" fetchpriority="low"');
  return html.replace(slot, '<div class="view" id="view-' + route + '">' + (heroHtml || '') + '<div class="pr" data-prerendered>' + body + '</div><!--ft--></div>' + seedTag);
}

// ---------- News stories (Firestore "news", status "published"; written in Admin > News) ----------
// Read in full at every build (a small collection). If the database can't be reached, the live site's news-data.json
// (written below) stands in, so published stories never drop off the site.
async function loadNewsPosts() {
  if (process.env.NEWS_FIXTURE) return JSON.parse(fs.readFileSync(process.env.NEWS_FIXTURE, 'utf8'));
  if (process.env.FIXTURE) return [];
  try {
    const rows = await firestoreClient().where('news', 'status', 'published');
    return rows.map(x => ({ ...x.data, id: x.id })).filter(p => p.slug && p.title && /^[a-z0-9-]+$/.test(p.slug));
  } catch (e) {
    console.warn('[seo] news unavailable (' + e.message + '); reusing the live news-data.json');
    const get = async f => { try { const r = await fetch(SITE + f); return r.ok ? await r.json() : []; } catch (e2) { return []; } };
    return (await get('/news-data.json')).concat(await get('/lists-data.json'));
  }
}
// Story text to HTML. Same rules as app/main.js newsBody: blank line = new paragraph; "## " / "### " headings; "- " list;
// "> " quote; **bold**; [words](https://… or /…) links.
// Links the first plain mention of each title a story is about to that title's page, so stories pass readers and
// search engines on to the film pages. Skips headings and text that is already a link. Same rule as app/main.js newsAutoLink.
function newsAutoLink(text, items) {
  let t = String(text || '');
  for (const it of (items || []).slice().sort((a, b) => b.name.length - a.name.length)) {
    if (!it.name || it.name.length < 3 || !it.url) continue;
    const re = new RegExp('(^|[^\\w])(' + it.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?!\\w)', 'g');
    let m;
    while ((m = re.exec(t))) {
      const at = m.index + m[1].length, ls = t.lastIndexOf('\n', at - 1) + 1, le = t.indexOf('\n', at), line = t.slice(ls, le < 0 ? t.length : le), before = t.slice(ls, at);
      if (/^#{2,3}\s/.test(line) || before.lastIndexOf('[') > before.lastIndexOf(']') || before.lastIndexOf('](') > before.lastIndexOf(')')) continue;
      t = t.slice(0, at) + '[' + m[2] + '](' + it.url + ')' + t.slice(at + m[2].length);
      break;
    }
  }
  return t;
}
function newsInlineHtml(s) {
  let out = '', last = 0, m; const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(((?:https:\/\/|\/)[^\s)]+)\)/g;
  while ((m = re.exec(s))) {
    out += esc(s.slice(last, m.index));
    out += m[1] ? '<strong>' + newsInlineHtml(m[1]) + '</strong>' : '<a href="' + esc(m[3]) + '"' + (/^https:/.test(m[3]) ? ' rel="noopener"' : '') + '>' + esc(m[2]) + '</a>';
    last = re.lastIndex;
  }
  return out + esc(s.slice(last));
}
function newsHtml(text) {
  return String(text || '').replace(/\r/g, '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean).map(b => {
    const lines = b.split('\n'), hm = lines.length === 1 && b.match(/^(#{2,3})\s+(.+)$/);
    if (hm) { const t = hm[1].length === 2 ? 'h2' : 'h3'; return '<' + t + '>' + newsInlineHtml(hm[2]) + '</' + t + '>'; }
    if (lines.every(l => /^\s*[-*]\s+/.test(l))) return '<ul>' + lines.map(l => '<li>' + newsInlineHtml(l.replace(/^\s*[-*]\s+/, '')) + '</li>').join('') + '</ul>';
    if (lines.every(l => /^>/.test(l))) return '<blockquote>' + newsInlineHtml(lines.map(l => l.replace(/^>\s?/, '')).join(' ')) + '</blockquote>';
    return '<p>' + lines.map(newsInlineHtml).join('<br>') + '</p>';
  }).join('');
}

// ---------- main ----------
async function main() {
  const t0 = Date.now();
  const data = await loadData();
  PREV_DATES = await previousPageDates();
  // Lists (Admin > Lists) share the "news" collection with kind "list"; they get their own pages below.
  const allPosts = await loadNewsPosts();
  const newsPosts = allPosts.filter(p => p.kind !== 'list'), listPosts = allPosts.filter(p => p.kind === 'list');
  console.log(`[seo] ${data.movies.length} titles, ${data.people.length} people docs, ${data.verdicts.length} verdict docs (${data.source})`);

  // Editorial synopses from content/synopses.json fill titles whose database synopsis is empty.
  // _synFile marks file-sourced text, so a later file edit still applies but an admin edit always wins.
  try {
    const syn = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'synopses.json'), 'utf8'));
    let n = 0;
    for (const m of data.movies) {
      const s = syn[m.id] || syn[m.data.slug];
      if (!s || m.id.startsWith('_') || typeof s !== 'string') continue;
      if (!m.data.synopsis || m.data._synFile) { m.data = { ...m.data, synopsis: s, _synFile: true }; n++; }
    }
    console.log(`[seo] synopses applied from content/synopses.json: ${n}`);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }

  // Runtime and certificate from content/details.json fill titles whose database fields are empty; an admin edit always wins.
  try {
    const det = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'details.json'), 'utf8'));
    let n = 0;
    for (const m of data.movies) {
      const o = det[m.id] || det[m.data.slug];
      if (!o || typeof o !== 'object' || m.id.startsWith('_')) continue;
      const up = {};
      for (const f of ['runtime', 'certificate']) if (typeof o[f] === 'string' && o[f] && !String(m.data[f] || '').trim()) up[f] = o[f];
      if (Object.keys(up).length) { m.data = { ...m.data, ...up }; n++; }
    }
    console.log(`[seo] details applied from content/details.json: ${n}`);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }

  // Albums for song credits (see trackFor). Missing file: no song credits yet.
  // Imported albums live in the database (settings/soundtracks, written by scripts/import-soundtracks.browser.js);
  // content/soundtracks.json can add or correct single titles and wins over the import.
  let SOUND = { ...(data.soundtracks || {}) };
  try { Object.assign(SOUND, JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'soundtracks.json'), 'utf8')) || {}); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  console.log(`[seo] soundtracks: ${Object.keys(data.soundtracks || {}).length} from the database, ${Object.keys(SOUND).length} in all`);
  // Composer → titles whose album they worked on, for "More music by" on song pages.
  const byComposer = {};
  for (const [id, st] of Object.entries(SOUND)) for (const t of (st && st.tracks) || []) for (const n of nameList(t.music)) { const k = personSlug(n); if (k) (byComposer[k] = byComposer[k] || new Set()).add(id); }

  // Real YouTube publish dates (YouTube Data API, videos.list) from content/video-dates.txt, one "<id> <YYYY-MM-DD>" per line.
  // A date stored on the video in the database wins. Videos whose owners turned embedding off are dropped,
  // because they can't play on the site.
  try {
    const dates = new Map(fs.readFileSync(path.join(ROOT, 'content', 'video-dates.txt'), 'utf8').split('\n').map(l => l.trim().split(/\s+/)).filter(p => /^[\w-]{11}$/.test(p[0]) && /^\d{4}-\d{2}-\d{2}$/.test(p[1] || '')));
    const NO_EMBED = new Set(['jr8zEw9Uinw', 'cs4rnylG7Fc', 'tpTBrLtVPHs', 'q9lDVACRgjc']);
    let n = 0, dropped = 0;
    for (const m of data.movies) {
      if (!Array.isArray(m.data.videos) || !m.data.videos.length) continue;
      const vs = m.data.videos.filter(x => { const id = ytId(safeUrl(x.url)); if (NO_EMBED.has(id)) { dropped++; return false; } return true; })
        .map(x => { const id = ytId(safeUrl(x.url)); if (!x.publishedAt && dates.has(id)) { n++; return { ...x, publishedAt: dates.get(id) }; } return x; });
      m.data = { ...m.data, videos: vs };
    }
    console.log(`[seo] video publish dates applied: ${n}; non-embeddable videos dropped: ${dropped}`);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }

  // Short bios from content/bios.json fill people whose database bio is empty (an admin edit always wins).
  try {
    const bios = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'bios.json'), 'utf8'));
    let n = 0;
    for (const p of data.people) { const b = bios[p.id]; if (typeof b === 'string' && !p.id.startsWith('_') && (!p.data.bio || p.data._bioFile)) { p.data = { ...p.data, bio: b, _bioFile: true }; n++; } }
    const have = new Set(data.people.map(p => p.id));
    for (const id of Object.keys(bios)) if (!id.startsWith('_') && !have.has(id) && typeof bios[id] === 'string') { data.people.push({ id, data: { bio: bios[id], _bioFile: true } }); n++; }
    console.log(`[seo] bios applied from content/bios.json: ${n}`);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }

  fs.rmSync(OUT, { recursive: true, force: true });
  copyDir(ROOT, OUT);
  const shell = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  if (!/<!--seo-->[\s\S]*?<!--\/seo-->/.test(shell)) throw new Error('index.html has no <!--seo--> block');

  // scores, same rule as the app: % of verdicts that are a or b
  const counts = {};
  data.verdicts.forEach(u => { const v = (u.data && u.data.v) || {}; for (const id of Object.keys(v)) { if (!/^[abc]$/.test(v[id])) continue; (counts[id] = counts[id] || { a: 0, b: 0, c: 0 })[v[id]]++; } });
  const score = id => { const n = counts[id] || { a: 0, b: 0, c: 0 }, tot = n.a + n.b + n.c; return { n, tot, pct: tot ? Math.round(100 * (n.a + n.b) / tot) : null }; };

  const people = {}; data.people.forEach(p => { people[p.id] = p.data || {}; });
  // Unpublished titles (published === false, set in the admin panel) get no page and stay out of the catalogue.
  const nUnpub = data.movies.filter(m => m.data && m.data.published === false).length;
  // Now playing decides a film's section (see npSection).
  const movies = data.movies.filter(m => m.data && m.data.title && m.data.published !== false)
    .map(m => m.data.nowPlaying && m.data.section !== 'TV shows' && npSection(m.data, TODAY) !== m.data.section ? { ...m, data: { ...m.data, section: npSection(m.data, TODAY) } } : m)
    // Coming soon titles with no Now playing move to In theatres on their release date (as in app/main.js).
    .map(m => !m.data.nowPlaying && m.data.section === 'Coming soon' && /^\d{4}-\d{2}-\d{2}$/.test(m.data.releaseDate || '') && m.data.releaseDate <= TODAY ? { ...m, data: { ...m.data, section: 'In theatres' } } : m);
  if (nUnpub) console.log('[seo] unpublished titles left out: ' + nUnpub);

  // credits per person (cast entries, plus the director field when that person isn't already in the cast)
  const credits = {};
  const addCredit = (slug, c) => { if (slug) (credits[slug] = credits[slug] || []).push(c); };
  movies.forEach(m => {
    const cast = m.data.cast || [];
    cast.forEach(c => addCredit(personSlug(c.name), { m, name: c.name, role: CREW_RE.test(c.role || '') ? c.role : charOf(c), crew: CREW_RE.test(c.role || ''), year: c.year || '' }));
    String(m.data.director || '').split(/,| and /).map(s => s.trim()).filter(Boolean).forEach(d => {
      const k = personSlug(d); if (!cast.some(c => personSlug(c.name) === k)) addCredit(k, { m, name: d, role: 'Director', crew: true });
    });
  });
  const titleCount = slug => new Set((credits[slug] || []).map(c => c.m.id)).size;
  // Only titles with real content (a story, poster or video) count towards a person's indexed page, so a filmography made
  // purely of data-only imports doesn't create thin person pages.
  const richTitle = d => !!(d.synopsis || safeUrl(d.posterUrl) || ytVideos(d).length);
  // A title page without enough substance (see seoTier) is kept out of the index; indexable pages don't link to it either
  // (its name is shown as plain text), so crawlers aren't sent to pages we've asked them not to index.
  // SEO tiers (kept in step with app/admin.js seoTier): only "good" title pages are indexed.
  //   kept   – no story, poster, video or verdict
  //   thin   – a story under 80 characters, without both a poster and a video
  //   border – no story, and only some of poster, video or where to watch (not both a poster and a video)
  //   good   – a story of 80+ characters, or both a poster and a YouTube video, or 3+ verdicts
  // A cast list, a lone trailer or where to watch alone is too little for Google; such pages come back by themselves
  // once they get a story, or a poster and a video.
  const seoTier = (d, tot) => {
    const syn = String(d.synopsis || '').trim().length;
    if (!syn && !safeUrl(d.posterUrl) && !ytVideos(d).length && !tot) return 'kept';
    if (syn >= 80 || (safeUrl(d.posterUrl) && ytVideos(d).length) || tot >= 3) return 'good';
    return syn ? 'thin' : 'border';
  };
  const thinT = d => seoTier(d, score(d.__id || '').tot) !== 'good';
  const movieById = new Map(movies.map(x => [x.id, x]));
  const tLink = m => thinT(Object.assign({ __id: m.id }, m.data)) ? esc(m.data.title) : '<a href="' + movieUrl(m) + '">' + esc(m.data.title) + '</a>';
  const richCount = slug => new Set((credits[slug] || []).filter(c => richTitle(c.m.data)).map(c => c.m.id)).size;
  // Credit-parsing leftovers that are headings, not people: never indexed, whatever their title count.
  const NOT_PEOPLE = new Set(['infobox', 'additional-cinematography']);
  const indexedPerson = slug => {
    if (NOT_PEOPLE.has(slug)) return false;
    const st = people[slug] || {};
    const r = richCount(slug);
    return !!st.bio || (!!safeUrl(st.photoUrl) && r >= PERSON_PHOTO) || r >= PERSON_TITLES;
  };
  const personWhy = slug => { const st = people[slug] || {}, r = richCount(slug), ph = !!safeUrl(st.photoUrl);
    if (NOT_PEOPLE.has(slug)) return 'Not a person (credit-parsing leftover)';
    if (st.bio) return 'Has a bio'; if (ph && r >= PERSON_PHOTO) return 'Photo and ' + r + ' titles with content'; if (r >= PERSON_TITLES) return r + ' titles with content';
    return r + ' title' + (r === 1 ? '' : 's') + ' with content, ' + (ph ? 'has a photo' : 'no photo') + ', no bio; needs a bio, or a photo + ' + PERSON_PHOTO + ' titles, or ' + PERSON_TITLES + ' titles'; };
  const personName = slug => {
    const st = people[slug]; if (st && st.name) return st.name;
    const tally = {}; (credits[slug] || []).forEach(c => { tally[c.name] = (tally[c.name] || 0) + 1; });
    return Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0] || slug;
  };
  data.people.forEach(p => { if (p.data && p.data._bioFile && !p.data.name) { p.data = { ...p.data, name: personName(p.id) }; people[p.id] = p.data; } });
  const personLink = name => {
    const k = personSlug(name);
    return k && indexedPerson(k) ? '<a href="/person/' + k + '">' + esc(name) + '</a>' : esc(name);
  };

  // "More like this": same main language, then shared genre words, people and nearby years.
  const langKey = d => LG.main(d).toLowerCase();
  const words = d => new Set(String(d.genre || '').toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3 && !['film', 'drama'].includes(w)));
  const facts = new Map(movies.map(m => [m.id, { lang: langKey(m.data), g: words(m.data), y: +year(m.data) || 0, tv: isTv(m.data),
    ppl: new Set([...(m.data.cast || []).slice(0, 8).map(c => personSlug(c.name)), ...String(m.data.director || '').split(/,| and /).map(personSlug)].filter(Boolean)) }]));
  const byLang = {}; movies.forEach(m => { const k = facts.get(m.id).lang; (byLang[k] = byLang[k] || []).push(m); });
  function similar(m) {
    const f = facts.get(m.id), out = [];
    for (const o of byLang[f.lang] || []) {
      if (o.id === m.id || thinT(Object.assign({ __id: o.id }, o.data))) continue;
      const g = facts.get(o.id); let sc = 0;
      g.g.forEach(w => { if (f.g.has(w)) sc += 3; });
      g.ppl.forEach(p => { if (f.ppl.has(p)) sc += 4; });
      if (g.tv === f.tv) sc += 2;
      if (f.y && g.y) sc -= Math.min(6, Math.abs(f.y - g.y) / 3);
      out.push([sc, o]);
    }
    return out.sort((a, b) => b[0] - a[0] || String(a[1].data.title).localeCompare(String(b[1].data.title))).slice(0, 12).map(x => x[1]);
  }
  // Languages with a /<language>-movies page (5+ films whose first language it is); others link to the Browse filter.
  // (and at least 3 of them with substance, so the page is in Google)
  const filmLang = {}, filmLangGood = {};
  movies.forEach(m => { if (isTv(m.data)) return; const good = !thinT(Object.assign({ __id: m.id }, m.data)); LG.orig(m.data).forEach(l => { if (!/^[A-Za-z]+$/.test(l)) return; filmLang[l] = (filmLang[l] || 0) + 1; if (good) filmLangGood[l] = (filmLangGood[l] || 0) + 1; }); });
  const langHref = l => filmLang[l] >= 5 && filmLangGood[l] >= 3 ? '/' + l.toLowerCase() + '-movies' : '/browse?lang=' + encodeURIComponent(l);
  // /<language>-dubbed-movies: only for a language with 10+ films dubbed into it (3+ with substance puts it in Google, as for the language pages).
  const DUB_MIN = 10, filmDub = {}, filmDubGood = {};
  movies.forEach(m => { if (isTv(m.data)) return; const good = !thinT(Object.assign({ __id: m.id }, m.data)); LG.parse(m.data).dubbed.forEach(l => { if (!/^[A-Za-z]+$/.test(l)) return; filmDub[l] = (filmDub[l] || 0) + 1; if (good) filmDubGood[l] = (filmDubGood[l] || 0) + 1; }); });
  const dubHref = l => filmDub[l] >= DUB_MIN ? '/' + l.toLowerCase() + '-dubbed-movies' : '/browse?lang=' + encodeURIComponent(l);
  // Genre text on a title page: top genres link to /genre/<slug> (when that page exists, i.e. some title has it), finer ones to
  // the Browse filter. Reads js/genres.js itself because the genre pages are built after the title pages.
  let _gx = null;
  const genreTextLinks = v => {
    if (!_gx) {
      const ctx = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/genres.js'), 'utf8'), ctx);
      const G = ctx.module.exports, have = new Set(); movies.forEach(m => G.tops(m.data.genre).forEach(t => have.add(t))); _gx = { G, have };
    }
    const { G, have } = _gx;
    return String(v || '').split(/\s*[,/;]\s*/).filter(Boolean).map(n => {
      const top = G.TOP.find(t => t.toLowerCase() === n.toLowerCase()), fine = (G.ALL || []).find(t => t.toLowerCase() === n.toLowerCase());
      const u = top ? (have.has(top) ? '/genre/' + top.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : '') : fine ? '/browse?genre=' + encodeURIComponent(fine) : '';
      if (u) return '<a href="' + u + '">' + esc(n) + '</a>';
      if (top || fine) return esc(n);
      // Older free-text genre ("Romantic drama"): link each word that names exactly one top genre that has a page.
      return n.split(/\s+/).map(w => { const f2 = (G.ALL || []).find(x => x.toLowerCase() === w.toLowerCase()), t = G.tops(w), wu = f2 && !G.TOP.includes(f2) ? '/browse?genre=' + encodeURIComponent(f2) : t.length === 1 && have.has(t[0]) ? '/genre/' + t[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : ''; return wu ? '<a href="' + wu + '">' + esc(w) + '</a>' : esc(w); }).join(' ');
    }).join(', ');
  };
  const langLinks = v => String(v || '').split(/\s*[,;]\s*/).filter(Boolean).map(l => '<a href="' + langHref(l) + '">' + esc(l) + '</a>').join(', ');

  // Page titles, kept in step with app/main.js (movieTitleTag, personTitleTag) so they don't change once the app
  // loads: language added when a name and year repeat, the "Verdicts & Reviews" part dropped past 60 characters.
  const titleKey = m => String(m.data.title || '').trim().toLowerCase() + '|' + (isTv(m.data) ? 'tv ' + tvYears(m.data) : year(m.data));
  const dupTitle = {}; movies.forEach(m => { const k = titleKey(m); dupTitle[k] = (dupTitle[k] || 0) + 1; });
  function movieTitleTag(m) {
    const ov = String(m.data.seoTitle || '').trim(); if (ov) return ov; // SEO title typed in Admin > Edit title
    const d = m.data, parts = [isTv(d) ? (tvYears(d) ? 'TV series ' + tvYears(d) : 'TV series') : year(d)];
    const lang = LG.main(d);
    if (dupTitle[titleKey(m)] > 1 && lang) parts.push(lang);
    const p = parts.filter(Boolean), base = d.title + (p.length ? ' (' + p.join(', ') + ')' : '');
    const tot = score(m.id).tot;
    // TV shows: when "(TV series 2020–present)" pushes the title past 60 characters, use the first year only.
    const short = isTv(d) && tvYears(d) ? d.title + ' (' + ['TV series ' + String(tvYears(d)).slice(0, 4)].concat(p.slice(1)).join(', ') + ')' : null;
    const tail = b => titleTail(b, { tv: isTv(d), upcoming: d.releaseDate ? d.releaseDate > TODAY : d.section === 'Coming soon', theatres: d.section === 'In theatres',
      platform: !!String(d.platform || '').trim(), verdicts: tot, popular: d.popular === true || tot >= 20,
      songs: ytVideos(d).some(v => v.cat === 'songs' && v.yt), boxOffice: !isTv(d) && !!boFullOf(d), ottDate: !!d.ottReleaseDate && d.ottReleaseDate >= TODAY,
      tickets: !(data.buttons && data.buttons.title && data.buttons.title.book === false) && ticketsOf(d).length > 0 });
    const full = tail(base);
    if (full.length <= 60 || !short) return full;
    const alt = tail(short);
    return alt.length <= 60 || alt.length < full.length ? alt : full;
  }
  function personTitleTag(name) {
    const a = name + ' – Movies, TV Shows & Filmography | MoodnFlix', b = name + ' – Filmography | MoodnFlix';
    return a.length <= 60 ? a : b.length <= 60 ? b : name + ' | MoodnFlix';
  }

  const sitemap = [{ loc: '/', pri: '1.0' }, { loc: '/browse', pri: '0.6' }, { loc: '/people', pri: '0.6' }];
  // Why each page is open to Google or kept out, for the page report (seo-pages.csv, written at the end).
  const pageWhy = new Map();
  const seen = new Set(), aliasSeen = new Set(), aliases = []; let nTitles = 0, nRated = 0, nPeople = 0, nThinTitles = 0, nVideoPages = 0, nRichVideos = 0; const tierCount = {};

  // The app's catalogue: every title and person, empty top-level fields dropped to keep it small.
  const compact = d => { const o = {}; for (const k of Object.keys(d || {})) { const v = d[k]; if (v !== '' && v !== null && v !== undefined) o[k] = v; } return o; };
  // Fields the public app never reads are left out (admin reads the database directly): import notes, image ids,
  // empty lists and the default "Cast" role.
  const slim = d => { const o = compact(d); delete o.source; delete o.imdb; delete o.tvmazeId; delete o.importedAt; delete o.createdAt; delete o.posterSource; delete o.bannerSource; delete o.posterId; delete o.bannerId; delete o.seoDescription; delete o.ottSource;
    if (Array.isArray(o.slugHistory) && !o.slugHistory.length) delete o.slugHistory; if (Array.isArray(o.videos) && !o.videos.length) delete o.videos;
    if (Array.isArray(o.cast)) o.cast = o.cast.map(c => { if (!c || c.role !== 'Cast') return c; const x = { ...c }; delete x.role; return x; });
    return o; };
  // Each title page carries a small seed (the title, the titles in its "More" rows, its people and their verdicts on them),
  // so the app draws the page at once; the catalogue and Firebase load once the page has settled (app/main.js).
  const verdictsFor = ids => { const out = {}; data.verdicts.forEach(u => { const v = (u.data && u.data.v) || {}, w = {}; let n = 0;
    ids.forEach(id => { if (/^[abc]$/.test(v[id] || '')) { w[id] = v[id]; n++; } }); if (n) out[u.id] = { v: w }; }); return out; };
  const seedFor = (m, related) => {
    const list = [m].concat(related.filter((o, i, a) => o.id !== m.id && a.indexOf(o) === i)), ppl = {};
    (m.data.cast || []).forEach(c => { const k = c && personSlug(c.name); if (k && people[k] && !(k in ppl)) ppl[k] = compact(people[k]); });
    String(m.data.director || '').split(/,| and /).forEach(n => { const k = personSlug(n.trim()); if (k && people[k] && !(k in ppl)) ppl[k] = compact(people[k]); });
    return { builtAt: data.builtAt, movies: list.map(o => ({ id: o.id, data: slim(o.data) })), people: ppl, verdicts: verdictsFor(list.map(o => o.id)) };
  };

  // ----- title pages -----
  for (const m of movies) {
    const d = m.data, url = movieUrl(m), tv = isTv(d);
    if (!/^\/(movie|tv)\/[a-z0-9-]+$/.test(url)) continue;
    if (seen.has(url)) { console.warn('[seo] duplicate URL, skipped:', url, m.id); continue; }
    seen.add(url);
    const y = year(d), sc = score(m.id), vs = (d.section === 'In theatres' || d.section === 'Coming soon') ? VERD.theatre : VERD.ott;
    const cast = (d.cast || []).filter(c => c && c.name);
    const actors = cast.filter(c => !CREW_RE.test(c.role || '')), crew = cast.filter(c => CREW_RE.test(c.role || ''));
    const directors = String(d.director || '').split(/,| and /).map(s => s.trim()).filter(Boolean);
    const lang = LG.main(d);
    const poster = cld(safeUrl(d.posterUrl), 400), banner = cld(safeUrl(d.bannerUrl), 1200);
    // No poster or banner: the thumbnail of the title's own official trailer (else its first video) is the page's image
    // for Google and link previews, as on the video pages.
    const vt = !poster && !banner ? (ytVideos(d).filter(x => x.yt).sort((a, b) => (a.cat === 'trailers' ? 0 : 1) - (b.cat === 'trailers' ? 0 : 1))[0] || null) : null;
    const vthumb = vt ? ytThumb(vt.yt) : '';
    const label = tv ? (tvYears(d) ? 'TV series ' + tvYears(d) : 'TV series') : (y || '');

    const title = movieTitleTag(m);
    const auto = d.title + (y ? ' (' + y + ')' : '') + ' is ' + (lang ? (/^[aeiou]/i.test(lang) ? 'an ' : 'a ') + lang + ' ' : 'a ') +
      (d.genre ? String(d.genre).toLowerCase() + ' ' : '') + (tv ? 'series' : 'film') +
      (directors.length ? ' directed by ' + list(directors.slice(0, 2)) : '') +
      (actors.length ? ', starring ' + list(actors.slice(0, 3).map(c => c.name)) : '') + '.';
    // Lead with the verdict and where to watch, then the story.
    const upc = d.releaseDate ? d.releaseDate > TODAY : d.section === 'Coming soon';
    const where = upc ? 'Releases ' + (d.releaseDate ? fmtDate(d.releaseDate) : 'soon') + (d.platform && (isOtt(d) || tv) ? ' on ' + d.platform : '') + '. '
      : d.section === 'In theatres' ? 'In theatres now. ' : d.platform ? (tv ? 'Watch on ' : 'Streaming on ') + d.platform + '. ' : '';
    const verdict = sc.tot >= 3 ? 'Verdict: ' + sc.pct + '% positive from ' + sc.tot + ' viewers. ' : '';
    const description = String(d.seoDescription || '').trim() || clip(verdict + where + (d.synopsis ? d.synopsis + ' ' + (d.synopsis.length < 80 ? auto : '') : auto), 158);

    const metaLine = [tv ? tvYears(d) : (d.releaseDate ? fmtDate(d.releaseDate) : ''), d.languages ? '\u0000' : '', LG.parse(d).dubbed.length ? '\u0002' : '', d.genre ? '\u0001' : '', d.runtime, d.certificate, d.platform ? 'on ' + d.platform : ''].filter(Boolean)
      .map(x => x === '\u0000' ? langLinks(LG.orig(d).join(', ')) : x === '\u0002' ? 'Also dubbed in ' + LG.parse(d).dubbed.map(l => '<a href="' + dubHref(l) + '">' + esc(l) + '</a>').join(', ') : x === '\u0001' ? genreTextLinks(d.genre) : esc(x)).join(' · ');
    const section = tv ? ['TV shows', '/browse/tv-shows'] : ['Movies', '/browse'];
    let body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="' + section[1] + '">' + section[0] + '</a> › ' + esc(d.title) + '</nav>';
    body += '<div class="pr-top">' + (poster ? '<img class="pr-poster" src="' + esc(poster) + '" alt="' + esc(d.title) + ' poster" width="200" height="300" fetchpriority="high">'
      : vthumb ? '<img class="pr-poster" src="' + esc(vthumb) + '" alt="' + esc(d.title + ' · ' + vt.title) + '" width="240" height="180" fetchpriority="high">' : '') + '<div>';
    body += '<h1>' + esc(d.title) + '</h1>' + (d.subtitle ? '<div class="pr-sub">' + esc(d.subtitle) + '</div>' : '');
    body += metaLine ? '<div class="pr-meta">' + metaLine + '</div>' : '';
    if (sc.tot >= 3) body += '<div class="pr-score"><b>' + sc.pct + '%</b> positive · ' + sc.tot + ' verdict' + (sc.tot === 1 ? '' : 's') + '<div class="note">' + vs.map(x => esc(x[1]) + ' ' + Math.round(100 * sc.n[x[0]] / sc.tot) + '%').join(' · ') + '</div></div>';
    // Films in theatres: MoodnFlix's suggestion from the verdict mix (as theatreCall in app/main.js).
    if (sc.tot >= 3 && d.section === 'In theatres') { const n = sc.n, k = n.a >= n.b && n.a >= n.c ? 'a' : n.b >= n.c ? 'b' : 'c'; body += '<div class="pr-call">MoodnFlix says: ' + { a: 'Watch in theatres', b: 'Wait for OTT', c: 'Skip it' }[k] + '</div>'; }
    // OTT release date and ticket links, in the page's HTML so search engines see what the title promises.
    if (!tv && d.ottReleaseDate && d.ottReleaseDate >= TODAY) body += '<div class="pr-meta">OTT release: ' + esc(fmtDate(d.ottReleaseDate)) + (String(d.platform || '').trim() ? ' on ' + esc(d.platform) : '') + '</div>';
    const tix = !tv && d.section === 'In theatres' && !(data.buttons && data.buttons.title && data.buttons.title.book === false) ? ticketsOf(d) : [];
    if (tix.length) body += '<div class="pr-meta">Tickets: ' + tix.map(x => '<a href="' + esc(x.url) + '" rel="nofollow noopener" target="_blank">' + esc(x.platform || 'Book tickets') + '</a>').join(', ') + '</div>';
    if (directors.length) body += '<div class="pr-meta">Directed by ' + directors.map(personLink).join(', ') + '</div>';
    body += '</div></div>';
    if (d.synopsis) body += '<h2>Story</h2><p>' + esc(d.synopsis) + '</p>';
    const bo = tv ? null : boFullOf(d);
    if (bo) {
      const cr = x => '₹' + (Math.round(x * 100) / 100).toLocaleString('en-IN') + ' crore';
      const fig = [['India nett', bo.nett], ['India gross', bo.gross], ['Worldwide gross', bo.world], ['Latest day, India nett', bo.day]].filter(x => x[1]).map(x => x[0] + ': ' + cr(x[1]));
      const src = bo.source ? ' Source: ' + (bo.url ? '<a href="' + esc(bo.url) + '" rel="nofollow noopener" target="_blank">' + esc(bo.source) + '</a>' : esc(bo.source)) + '.' : '';
      body += '<h2>Box office</h2><p>' + esc(fig.join(' · ')) + (bo.updated ? ' (as of ' + esc(fmtDate(bo.updated)) + ')' : '') + '.' + src + '</p>';
    }
    if (!String(d.synopsis || '').trim()) body += '<h2>About ' + esc(d.title) + '</h2><p>' + esc(ABOUT.title({ title: d.title, tv, date: d.releaseDate || '', year: y,
      upcoming: d.releaseDate ? d.releaseDate > TODAY : d.section === 'Coming soon', released: !!d.releaseDate && d.releaseDate <= TODAY,
      languages: d.languages, genre: d.genre, runtime: d.runtime, certificate: d.certificate, seasons: d.seasons, episodes: d.episodes, endYear: d.endYear,
      platform: d.platform, director: d.director, cast, verdicts: { pct: sc.pct, tot: sc.tot } })) + '</p>';
    if (actors.length) body += '<h2>Cast</h2><ul>' + actors.map(c => '<li>' + personLink(c.name) + (charOf(c) || hostOf(c) ? ' <span class="note">' + (charOf(c) ? 'as ' + esc(charOf(c)) : esc(hostOf(c))) + (c.episodes ? ' · ' + esc(c.episodes) + ' ep.' : '') + '</span>' : '') + '</li>').join('') + '</ul>';
    if (crew.length) body += '<h2>Crew</h2><ul>' + crew.map(c => '<li>' + personLink(c.name) + ' <span class="note">' + esc(c.role) + '</span></li>').join('') + '</ul>';
    const vids = ytVideos(d), vpaths = videoPaths(d), st = SOUND[m.id];
    // The film's album (content/soundtracks.json): every song with its singers, composer and length; songs with a video link to their page.
    if (st && Array.isArray(st.tracks) && st.tracks.length) {
      const songPath = t => (vpaths.find(x => x.seg === 'song' && trackFor({ tracks: [t] }, x.title)) || {}).path;
      body += '<h2>Songs</h2><p class="note">' + esc([st.album || d.title + ' soundtrack', st.tracks.length + ' songs', st.label, st.released ? 'released ' + fmtDate(st.released) : ''].filter(Boolean).join(' · ')) + '</p><ol class="valbum">' +
        st.tracks.map(t => { const sp = songPath(t), nm = esc(t.t);
          return '<li>' + (sp ? '<a href="' + url + sp + '">' + nm + '</a>' : nm) + ' <span class="note">' + esc([andList(nameList(t.singers)), nameList(t.music).length ? 'music ' + andList(nameList(t.music)) : '', t.len].filter(Boolean).join(' · ')) + '</span></li>'; }).join('') + '</ol>' +
        (st.src ? '<p class="note">Track listing from <a href="https://en.wikipedia.org/wiki/' + esc(encodeURIComponent(String(st.src).replace(/ /g, '_'))) + '" rel="noopener">Wikipedia</a> (CC BY-SA 4.0).</p>' : '');
    }
    // No YouTube player here: it cost a megabyte on every visit. The list links to each video's own page, which plays it.
    if (vids.length) body += '<h2>Trailers &amp; songs</h2><ul class="pr-vids">' + vpaths.map(x => '<li><a href="' + url + x.path + '"><img src="' + ytThumb(x.yt) + '" alt="' + esc(d.title + ' · ' + x.title) + '" width="160" height="90" loading="lazy"> ' + esc(x.title) + '</a> <span class="note">' + esc(x.kind) + '</span></li>').join('') + '</ul>';
    if (d.srcTvmaze) body += '<p class="note">Show details and image from <a href="' + esc(safeUrl(d.srcTvmaze) || 'https://www.tvmaze.com/') + '" rel="noopener">TVmaze</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noopener license">CC BY-SA 4.0</a>).</p>';
    else if (d.wikidata) body += '<p class="note">Film facts from <a href="https://www.wikidata.org/wiki/' + esc(d.wikidata) + '" rel="noopener">Wikidata</a> (CC0).</p>';
    // Same rule as the app's "More from Cast & Crew" row: titles sharing people with this one, top-billed cast weighing more.
    const ppl = {}; cast.forEach((c, i) => { const k = personSlug(c.name); if (k && !(k in ppl)) ppl[k] = i < 4 ? 3 : CREW_RE.test(c.role || '') ? 2 : 1; });
    const shared = new Map();
    for (const k of Object.keys(ppl)) for (const c of credits[k] || []) {
      const x = c.m; if (x.id === m.id || !(x.data.cast || []).some(cc => cc && personSlug(cc.name) === k)) continue;
      const e = shared.get(x.id) || { m: x, w: 0, seen: new Set() }; if (!e.seen.has(k)) { e.seen.add(k); e.w += ppl[k]; } shared.set(x.id, e);
    }
    const byCrew = [...shared.values()].sort((a, b) => b.w - a.w || (b.m.data.releaseDate || '').localeCompare(a.m.data.releaseDate || '')).slice(0, 12).map(e => e.m);
    if (byCrew.length) body += '<h2>More from the cast &amp; crew</h2><ul>' + byCrew.map(o => '<li>' + tLink(o) + ' <span class="note">' + esc([isTv(o.data) ? 'TV' : '', year(o.data)].filter(Boolean).join(' · ')) + '</span></li>').join('') + '</ul>';
    const more = similar(m).filter(o => !shared.has(o.id));
    if (more.length) body += '<div class="pr-more"><h2>More like this</h2><ul>' + more.map(o => '<li>' + tLink(o) + ' <span class="note">' + esc([isTv(o.data) ? 'TV' : '', year(o.data)].filter(Boolean).join(' · ')) + '</span></li>').join('') + '</ul></div>';

    const node = {
      '@context': 'https://schema.org', '@type': tv ? 'TVSeries' : 'Movie',
      name: d.title, url: SITE + url, description: clip(d.synopsis || auto, 300),
      image: poster || banner || vthumb || undefined,
      genre: d.genre || undefined,
      inLanguage: lang || undefined,
      contentRating: d.certificate || undefined,
      sameAs: /^tt\d+$/.test(d.imdb || '') ? 'https://www.imdb.com/title/' + d.imdb + '/' : undefined,
      duration: tv ? undefined : isoDuration(d.runtime),
      director: directors.length ? directors.map(n => ({ '@type': 'Person', name: n, url: indexedPerson(personSlug(n)) ? SITE + '/person/' + personSlug(n) : undefined })) : undefined,
      actor: actors.length ? actors.slice(0, 15).map(c => ({ '@type': 'Person', name: c.name, url: indexedPerson(personSlug(c.name)) ? SITE + '/person/' + personSlug(c.name) : undefined })) : undefined
    };
    if (tv) { if (y) node.startDate = d.releaseDate; if (/^\d{4}$/.test(String(d.endYear || ''))) node.endDate = String(d.endYear); if (+d.seasons > 0) node.numberOfSeasons = +d.seasons; if (+d.episodes > 0) node.numberOfEpisodes = +d.episodes; }
    else if (d.releaseDate) node.datePublished = d.releaseDate;
    // Film credits typed in Admin or imported from Wikidata: producers, composers, studios and country (the Details card shows the same).
    if (!tv) {
      const csv = v => String(v || '').split(/\s*,\s*/).map(x => x.trim()).filter(Boolean);
      if (csv(d.producedBy).length) node.producer = csv(d.producedBy).map(n => ({ '@type': 'Person', name: n }));
      if (csv(d.musicBy).length) node.musicBy = csv(d.musicBy).map(n => ({ '@type': 'Person', name: n }));
      if (csv(d.productionCompanies).length) node.productionCompany = csv(d.productionCompanies).map(n => ({ '@type': 'Organization', name: n }));
      if (csv(d.country).length) node.countryOfOrigin = csv(d.country).map(n => ({ '@type': 'Country', name: n }));
    }
    // Only put the score in search markup once enough people have voted (see SEO_MIN_VERDICTS).
    if (sc.tot >= MIN_VERDICTS) { node.aggregateRating = { '@type': 'AggregateRating', ratingValue: sc.pct, bestRating: 100, worstRating: 0, ratingCount: sc.tot }; nRated++; }
    const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: section[0], item: SITE + section[1] },
      { '@type': 'ListItem', position: 3, name: d.title, item: SITE + url }] };

    // Only pages with real substance are indexed (see seoTier); the rest come back once they have more.
    const tier = seoTier(d, sc.tot), thinTitle = tier !== 'good'; tierCount[tier] = (tierCount[tier] || 0) + 1;
    pageWhy.set(url, thinTitle ? ({ kept: 'No story, poster, video or verdict yet', thin: 'Story under 80 characters, and not both a poster and a video', border: 'No story, and not both a poster and a video' })[tier] + '; add a story of 80+ characters, or both a poster and a YouTube video'
      : 'Good substance: ' + (String(d.synopsis || '').trim().length >= 80 ? 'story' : safeUrl(d.posterUrl) && ytVideos(d).length ? 'poster and YouTube video' : '3+ verdicts'));
    write(url.slice(1) + '.html', page(shell, { title, description, canonical: url, ogType: tv ? 'video.tv_show' : 'video.movie', image: banner || poster || vthumb, wide: !!banner, jsonld: [node, crumbs], route: 'title', body, seed: seedFor(m, byCrew.concat(more)), hero: { banner: safeUrl(d.bannerUrl), poster: safeUrl(d.posterUrl), focus: heroFocus(d) },
      heroHtml: titleHeroMarkup(m, url, tv ? tvYears(d) : String(d.releaseDate || '').slice(0, 4), (vpaths.find(x => x.seg !== 'interview' && /trailer|teaser|promo|glimpse/i.test(x.kind || '')) || vpaths.find(x => x.seg !== 'interview') || {}).path || ''), robots: thinTitle ? 'noindex,follow' : undefined }));
    // The bare id (or an old slug) still opens the title, as a pointer to the canonical page that isn't indexed.
    for (const alias of new Set([m.id, slugify(m.data.title) || ''])) {
      const au = (tv ? '/tv/' : '/movie/') + alias;
      if (!alias || au === url || !/^[a-z0-9-]+$/.test(alias) || seen.has(au) || aliasSeen.has(au)) continue;
      aliasSeen.add(au); aliases.push([au, url]);
    }
    if (!thinTitle) sitemap.push({ loc: url, lastmod: pageDate(url, title + '\n' + description + '\n' + body), pri: '0.8' });
    else nThinTitles++;

    // ----- series with 2+ seasons: one page per season, /tv/<slug>/season-<n> (episodes, dates, where it streams) -----
    // Indexed when the season has an episode list with real titles or summaries; otherwise kept for visitors (noindex).
    if (tv && Array.isArray(d.tvSeasons) && d.tvSeasons.length > 1) {
      const eps = d.tvEps || {}, seasons = d.tvSeasons.filter(x => x && +x.n > 0).sort((a, b) => a.n - b.n);
      for (const se of seasons) {
        const n = +se.n, list = (Array.isArray(eps[n]) ? eps[n] : []).slice().sort((a, b) => a.n - b.n), surl = url + '/season-' + n;
        const named = list.filter(e => e.t || e.s).length, total = +se.eps || list.length;
        const upcoming = !se.premiere || se.premiere > TODAY;
        const where = (Array.isArray(d.watch) ? d.watch : []).filter(w => w && w.platform && (!String(w.seasons || '').trim() || String(w.seasons).split(/[,;]/).some(p0 => { const mm = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(p0); return mm && n >= +mm[1] && n <= +(mm[2] || mm[1]); }))).map(w => String(w.platform).trim());
        const plat = where.length ? [...new Set(where)].join(', ') : String(d.platform || '').trim();
        const stitle = clip(d.title + ' Season ' + n + (total ? ': ' + total + ' episodes' : '') + (se.premiere ? ', ' + (upcoming ? 'release date ' : '') + fmtDate(se.premiere) : '') + ' | MoodnFlix', 70);
        const sdesc = clip(d.title + ' Season ' + n + (upcoming ? (se.premiere ? ' premieres on ' + fmtDate(se.premiere) : ' is announced') : ' premiered on ' + fmtDate(se.premiere)) + (plat ? (upcoming ? ' on ' : ', streaming on ') + plat : '') + '. ' + (total ? total + ' episodes' + (list.length ? ' with titles, air dates and run times' : '') + '. ' : '') + 'See every season and rate this one.', 158);
        let sb = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="' + section[1] + '">' + section[0] + '</a> › <a href="' + url + '">' + esc(d.title) + '</a> › Season ' + n + '</nav>';
        sb += '<h1>' + esc(d.title) + ' Season ' + n + '</h1><p>' + esc(sdesc.replace(/ See every season and rate this one\.$/, '')) + '</p>';
        if (se.note) sb += '<p>' + esc(se.note) + '</p>';
        if (list.length) sb += '<section><h2>Episodes</h2><ol class="pr-eps">' + list.map(e => '<li><b>' + esc(e.t || 'Episode ' + e.n) + '</b> <span class="note">' + esc([e.d ? fmtDate(e.d) : '', e.r ? e.r + ' min' : ''].filter(Boolean).join(' · ')) + '</span>' + (e.s ? '<p>' + esc(e.s) + '</p>' : '') + '</li>').join('') + '</ol></section>';
        sb += '<section><h2>Every season</h2><ul>' + seasons.map(x => '<li>' + (+x.n === n ? 'Season ' + x.n : '<a href="' + url + '/season-' + x.n + '">Season ' + x.n + '</a>') + ' <span class="note">' + esc([x.premiere ? fmtDate(x.premiere) : 'Date not set', +x.eps ? x.eps + ' episodes' : ''].filter(Boolean).join(' · ')) + '</span></li>').join('') + '</ul><p><a href="' + url + '">About ' + esc(d.title) + '</a></p></section>';
        const sld = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
          { '@type': 'ListItem', position: 2, name: section[0], item: SITE + section[1] },
          { '@type': 'ListItem', position: 3, name: d.title, item: SITE + url },
          { '@type': 'ListItem', position: 4, name: 'Season ' + n, item: SITE + surl }] },
          { '@context': 'https://schema.org', '@type': 'TVSeason', name: d.title + ' Season ' + n, seasonNumber: n, numberOfEpisodes: total || undefined, startDate: se.premiere || undefined, endDate: se.end || undefined, url: SITE + surl,
            partOfSeries: { '@type': 'TVSeries', name: d.title, url: SITE + url },
            episode: list.length ? list.map(e => ({ '@type': 'TVEpisode', episodeNumber: e.n, name: e.t || 'Episode ' + e.n, datePublished: e.d || undefined })) : undefined }];
        const keep = !upcoming && list.length >= 3 && named >= Math.min(3, list.length);
        write(surl.slice(1) + '.html', page(shell, { title: stitle, description: sdesc, canonical: surl, ogType: 'video.tv_show', image: banner || poster || vthumb, wide: !!banner, jsonld: sld, route: 'title', body: sb, seed: seedFor(m, []), robots: keep ? undefined : 'noindex,follow' }));
        if (keep) sitemap.push({ loc: surl, lastmod: pageDate(surl, stitle + '\n' + sdesc + '\n' + sb), pri: '0.6' });
      }
    }
    nTitles++;

    // ----- one page per video, for sharing: /movie/<slug>/trailer, /song/<name>… -----
    // A plain video page (a YouTube player plus the title's own text) is kept out of Google (noindex,follow, not in the
    // sitemap). One with substance of its own goes in (see ABOUT_MIN): song credits and the album, or an editor's note.
    // The extra content sits in <div class="vrich">, which the app keeps when it draws the page (app/main.js drawVideo).
    // The VideoObject's uploadDate must be YouTube's own publish date (stored as publishedAt); without one, no VideoObject.
    const byDate = vpaths.slice().sort((a, b) => (a.publishedAt || '9') < (b.publishedAt || '9') ? -1 : 1);
    const castTop = actors.slice(0, 3).map(c => c.name);
    for (const v of vpaths) {
      const vurl = url + v.path, song = v.seg === 'song', intv = v.seg === 'interview', kindName = song ? 'Song' : intv ? 'Cast interview' : v.kind, raw = (intv ? (d.interviews || []) : (d.videos || []))[v.i] || {}, intvWho = intv ? nameList(raw.artists) : [];
      const aboutT = String(raw.about || '').trim(), talkT = intv ? String(raw.talk || '').trim() : '';
      const about = intv ? [talkT, aboutT].filter(Boolean).join(' ') : aboutT; // an interview's own words: what they talk about + the note, counted together
      const tr = song ? trackFor(st, v.title) : null;
      const singers = tr && nameList(tr.singers).length ? nameList(tr.singers) : song ? nameList(raw.artists) : [];
      const music = tr ? nameList(tr.music) : [], lyrics = tr ? nameList(tr.lyrics) : [], len = (tr && tr.len) || String(raw.dur || '').trim();
      const albumOk = !!(st && Array.isArray(st.tracks) && st.tracks.length >= 2);
      const rich = !thinTitle && (about.length >= ABOUT_MIN || (song && singers.length > 0 && music.length > 0 && albumOk));
      pageWhy.set(vurl, rich ? (about.length >= ABOUT_MIN ? 'Has an "About this video" note' : 'Song credits and the album listing')
        : thinTitle ? 'Its title page is kept out of Google' : song ? 'Needs singers and composer with the album listing, or an "About this video" note of ' + ABOUT_MIN + '+ characters' : 'Needs an "About this video" note of ' + ABOUT_MIN + '+ characters');
      const vlN = videoLangName(d, v), vlang = String(v.lang || '').trim() || lang, vname = (song ? v.title : d.title + ' – ' + v.title) + (vlN ? ' (' + vlN + ')' : ''), vtitle = videoTitleTag(d, v, tv);
      const credLine = song ? [singers.length ? 'sung by ' + andList(singers) : '', music.length ? 'music by ' + andList(music) : ''].filter(Boolean).join(', ') : '';
      const vdesc = clip((intv ? v.title + (intvWho.length ? ' with ' + andList(intvWho) : '') + ', a cast interview for ' : song ? v.title + ', a song from ' : (v.title.toLowerCase().indexOf(v.kind.toLowerCase()) !== -1 ? v.title : v.title + ', ' + v.kind.toLowerCase()) + ' of ') + d.title + (y && !tv ? ' (' + y + ')' : '') + (credLine ? ', ' + credLine : vlN ? ', in ' + vlN : lang ? ', ' + (/^[aeiou]/i.test(lang) ? 'an ' : 'a ') + lang + (tv ? ' series' : ' film') : '') + '.' + (about ? ' ' + about : ' Watch it on MoodnFlix' + (sc.tot >= 3 ? ', where ' + sc.pct + '% of ' + sc.tot + ' viewers rate it positively' : '') + '.' + (d.synopsis ? ' ' + d.synopsis : '')), 158);
      const others = vpaths.filter(o => o !== v);
      let vb = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="' + section[1] + '">' + section[0] + '</a> › <a href="' + url + '">' + esc(d.title) + '</a> › ' + esc(kindName) + '</nav>';
      vb += '<iframe class="pr-embed" src="https://www.youtube-nocookie.com/embed/' + v.yt + '?rel=0" title="' + esc(vname) + '" width="640" height="360" loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>';
      vb += '<h1>' + esc(vname) + '</h1><p>' + esc(vdesc) + '</p><p><a href="' + url + '">About ' + esc(d.title) + '</a></p>';

      // ---- the page's own substance ----
      let rx = '';
      if (song) {
        const pos = tr ? st.tracks.indexOf(tr) + 1 : 0;
        const auto = [tr && pos ? esc(v.title) + ' is song ' + pos + ' of ' + st.tracks.length + ' on the ' + esc(st.album || d.title) + ' soundtrack' + (st.label ? ', released by ' + esc(st.label) : '') + (st.released ? ' on ' + fmtDate(st.released) : '') + '.' : '',
          music.length ? esc(andList(music)) + ' composed it' + (lyrics.length ? ' and ' + esc(andList(lyrics)) + ' wrote the words' : '') + '.' : '',
          singers.length ? 'It is sung by ' + esc(andList(singers)) + '.' : ''].filter(Boolean).join(' ');
        if (about || auto) rx += '<section><h2>About the song</h2>' + (about ? '<p>' + esc(about) + '</p>' : '') + (auto ? '<p>' + auto + '</p>' : '') + '</section>';
        const cred = [['Singers', singers], ['Music', music], ['Lyrics', lyrics]].filter(([, a]) => a.length);
        if (cred.length || len || (st && st.label)) rx += '<section><h2>Credits</h2><dl class="vcred">' + cred.map(([k, a]) => '<dt>' + k + '</dt><dd>' + a.map(personLink).join(', ') + '</dd>').join('') +
          (st && st.label ? '<dt>Label</dt><dd>' + esc(st.label) + '</dd>' : '') + (len ? '<dt>Length</dt><dd>' + esc(len) + '</dd>' : '') + '</dl></section>';
        if (albumOk) {
          const songPath = t => (vpaths.find(x => x.seg === 'song' && trackFor({ tracks: [t] }, x.title)) || {}).path;
          rx += '<section><h2>' + esc(st.album || d.title) + ' · the full album</h2><ol class="valbum">' + st.tracks.map(t => { const sp = songPath(t), on = t === tr;
            return '<li' + (on ? ' class="on" aria-current="true"' : '') + '>' + (sp && !on ? '<a href="' + url + sp + '">' + esc(t.t) + '</a>' : esc(t.t)) + ' <span class="note">' + esc([andList(nameList(t.singers)), t.len].filter(Boolean).join(' · ')) + '</span></li>'; }).join('') + '</ol>' +
            (st.src ? '<p class="note">Credits and track listing from <a href="https://en.wikipedia.org/wiki/' + esc(encodeURIComponent(String(st.src).replace(/ /g, '_'))) + '" rel="noopener">Wikipedia</a> (CC BY-SA 4.0).</p>' : '') + '</section>';
        }
        const moreBy = music.length ? [...(byComposer[personSlug(music[0])] || [])].filter(id => id !== m.id).map(id => movieById.get(id)).filter(o => o && o.data.published !== false)
          .sort((a, b) => (b.data.releaseDate || '').localeCompare(a.data.releaseDate || '')).slice(0, 6) : [];
        if (moreBy.length) rx += '<section><h2>More music by ' + esc(music[0]) + '</h2><ul>' + moreBy.map(o => '<li>' + tLink(o) + ' <span class="note">' + esc(year(o.data)) + '</span></li>').join('') + '</ul></section>';
      } else {
        if (intv) {
          if (about) rx += '<section><h2>About this interview</h2>' + (talkT ? '<p>' + esc(talkT) + '</p>' : '') + (aboutT ? '<p>' + esc(aboutT) + '</p>' : '') + '</section>';
          if (intvWho.length) rx += '<section><h2>Who’s in it</h2><ul>' + intvWho.map(n => { const c = (d.cast || []).find(c0 => c0 && personSlug(c0.name) === personSlug(n)), ch = c && String(c.character || '').trim(); return '<li>' + personLink(n) + (ch ? ' <span class="note">as ' + esc(ch) + '</span>' : '') + '</li>'; }).join('') + '</ul></section>';
          const glance = [['Film', '<a href="' + url + '">' + esc(d.title) + '</a>'], [d.releaseDate && d.releaseDate > TODAY ? 'Releases' : 'Released', d.releaseDate ? esc(fmtDate(d.releaseDate)) : ''], ['Directed by', directors.length ? esc(andList(directors)) : ''], ['Language', esc(vlang || '')], ['Length', esc(String(raw.dur || '').trim())], ['Uploaded', v.publishedAt ? esc(fmtDate(v.publishedAt)) : '']].filter(r => r[1]);
          rx += '<section><h2>At a glance</h2><dl class="vcred">' + glance.map(r => '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>').join('') + '</dl></section>';
        } else if (about) rx += '<section><h2>About this ' + esc(kindName.toLowerCase()) + '</h2><p>' + esc(about) + '</p></section>';
        const dated = byDate.filter(o => o.seg !== 'song');
        if (!song && dated.length > 1) rx += '<section><h2>Every video, in order</h2><ol class="vorder">' + dated.map(o => '<li' + (o === v ? ' class="on" aria-current="true"' : '') + '>' + (o === v ? esc(o.title) : '<a href="' + url + o.path + '">' + esc(o.title) + '</a>') + ' <span class="note">' + esc([o.kind, o.publishedAt ? fmtDate(o.publishedAt) : ''].filter(Boolean).join(' · ')) + '</span></li>').join('') + '</ol></section>';
      }
      // The film, in a line or two, for every video page.
      const rel = tv ? (d.platform ? 'On ' + d.platform : '') : d.releaseDate && d.releaseDate > TODAY ? 'In theatres from ' + fmtDate(d.releaseDate) : d.section === 'In theatres' ? 'In theatres now' : d.platform ? 'Streaming on ' + d.platform : '';
      rx += '<section><h2>' + (tv ? 'The show' : 'The film') + '</h2><p><a href="' + url + '">' + esc(d.title) + '</a> <span class="note">' + esc([y, LG.label(d), directors.length ? 'directed by ' + andList(directors) : ''].filter(Boolean).join(' · ')) + '</span></p>' +
        (castTop.length ? '<p>Starring ' + castTop.map(personLink).join(', ') + '</p>' : '') + (rel ? '<p>' + esc(rel) + '</p>' : '') + '</section>';
      vb += '<div class="vrich">' + rx + '</div>';

      if (others.length && song) {
        const vmRank = o => o.seg === 'song' ? 1 : o.seg === 'interview' ? 2 : 0, vmTop = others.slice().sort((x, y) => vmRank(x) - vmRank(y)).slice(0, 4);
        vb += '<h2>More from ' + esc(d.title) + '</h2><div class="vml">' + vmTop.map(o => '<a href="' + url + o.path + '"><span class="vml-k">' + esc(o.seg === 'song' ? 'Song' : o.seg === 'interview' ? 'Interview' : o.kind) + '</span><span class="vml-t">' + esc(o.title) + '</span></a>').join('') +
          (others.length > vmTop.length ? '<a class="vml-all" href="' + url + '">See all ' + others.length + ' videos from ' + esc(d.title) + ' →</a>' : '') + '</div>';
      } else if (others.length) vb += '<h2>More from ' + esc(d.title) + '</h2><ul class="pr-vids">' + others.map(o => '<li><a href="' + url + o.path + '"><img src="' + ytThumb(o.yt) + '" alt="' + esc(d.title + ' · ' + o.title) + '" width="160" height="90" loading="lazy"> ' + esc(o.title) + '</a> <span class="note">' + esc(o.seg === 'song' ? 'Song' : o.seg === 'interview' ? 'Cast interview' : o.kind) + '</span></li>').join('') + '</ul>';
      const vld = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
        { '@type': 'ListItem', position: 2, name: section[0], item: SITE + section[1] },
        { '@type': 'ListItem', position: 3, name: d.title, item: SITE + url },
        { '@type': 'ListItem', position: 4, name: clip(vname, 100), item: SITE + vurl }] }];
      if (v.publishedAt) vld.push({ '@context': 'https://schema.org', '@type': 'VideoObject', name: clip(vname, 100), description: vdesc,
        thumbnailUrl: ytThumb(v.yt), uploadDate: v.publishedAt + 'T00:00:00+00:00', embedUrl: 'https://www.youtube.com/embed/' + v.yt, url: SITE + vurl, inLanguage: vlang || undefined });
      const pp = n => ({ '@type': 'Person', name: n, url: indexedPerson(personSlug(n)) ? SITE + '/person/' + personSlug(n) : undefined });
      if (song && singers.length) vld.push({ '@context': 'https://schema.org', '@type': 'MusicRecording', name: v.title, url: SITE + vurl, byArtist: singers.map(pp), duration: lenIso(len),
        inAlbum: albumOk ? { '@type': 'MusicAlbum', name: st.album || d.title, datePublished: st.released || undefined, numTracks: st.tracks.length } : undefined,
        recordingOf: music.length || lyrics.length ? { '@type': 'MusicComposition', name: v.title, composer: music.length ? music.map(pp) : undefined, lyricist: lyrics.length ? lyrics.map(pp) : undefined } : undefined });
      write(vurl.slice(1) + '.html', page(shell, { title: vtitle, description: vdesc, canonical: vurl, ogType: 'video.other', image: 'https://i.ytimg.com/vi/' + v.yt + '/hqdefault.jpg', wide: true, jsonld: vld, route: 'video', body: vb, robots: rich ? undefined : 'noindex,follow' }));
      if (rich) { sitemap.push({ loc: vurl, lastmod: pageDate(vurl, vtitle + '\n' + vdesc + '\n' + vb), pri: '0.5' }); nRichVideos++; }
      nVideoPages++;
    }
  }

  // ----- shared photo links: /person/<slug>/photo/<id> -----
  // The photo viewer's Share button links here, so WhatsApp, X and others show the shared photo as the preview rather
  // than the profile picture. Each page is the person page with its preview tags pointing at that one photo; the app reads
  // the address and opens the viewer on it (app/main.js parseRoute and drawPerson). The key is the photo's id, or its
  // number (1, 2, …) when it has none: the same list and order the app uses. Kept out of Google: canonical is the person
  // page and the page is noindex. vercel.json sends a photo address without a page here (a photo added since this deploy)
  // to the plain person page, and turns old ?photo= links into these addresses.
  function writePhotoPages(slug, name, body) {
    const photos = (((people[slug] || {}).photos) || []).filter(q => q && safeUrl(q.url)).slice(0, 60);
    photos.forEach((q, i) => {
      const key = q.id && /^[A-Za-z0-9_-]{1,64}$/.test(q.id) ? q.id : String(i + 1);
      const m = safeUrl(q.url).match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/);
      // A plain JPEG, not f_auto: some link-preview fetchers can't show WebP or AVIF.
      const image = m && !/^[a-z]{1,3}_[^/]*\//.test(m[2]) ? m[1] + 'f_jpg,q_auto,c_limit,w_1200/' + m[2] : safeUrl(q.url);
      const title = name + ' photo ' + (i + 1) + ' of ' + photos.length + ' | MoodnFlix';
      const description = clip((q.caption ? name + ': ' + String(q.caption).replace(/\s+/g, ' ').trim().replace(/\.$/, '') : 'Photos of ' + name + ' on MoodnFlix') + (q.credit ? '. Photo: ' + q.credit : '') + '.', 158);
      write('person/' + slug + '/photo/' + key + '.html', page(shell, { title, description, canonical: '/person/' + slug, ogType: 'profile', image, wide: true, jsonld: [], route: 'person', body, robots: 'noindex,follow' }));
      nPhotoPages++;
    });
  }
  let nPhotoPages = 0;

  // ----- person pages -----
  const thinPeople = [];
  const when = c => (isTv(c.m.data) && /\d{4}/.test(String(c.year)) ? String(c.year).match(/\d{4}/g).sort().pop() : (c.m.data.releaseDate || ''));
  for (const slug of Object.keys(credits)) {
    if (!/^[a-z0-9-]+$/.test(slug)) continue;
    if (!indexedPerson(slug)) { thinPeople.push(slug); continue; }
    const st = people[slug] || {}, name = personName(slug), url = '/person/' + slug;
    const byTitle = new Map();
    credits[slug].forEach(c => {
      const t = byTitle.get(c.m.id) || { m: c.m, roles: [], acting: false, crew: false, when: '' };
      if (c.role && c.role !== 'Cast' && !t.roles.includes(c.role)) t.roles.push(c.role);
      if (c.crew) t.crew = true; else t.acting = true;
      const w = when(c); if (w > t.when) t.when = w;
      byTitle.set(c.m.id, t);
    });
    const titles = [...byTitle.values()].sort((a, b) => b.when.localeCompare(a.when));
    const acting = titles.filter(t => t.acting), crewT = titles.filter(t => t.crew);
    const years = titles.map(t => t.when.slice(0, 4)).filter(Boolean).sort();
    const span = years.length ? (years[0] === years[years.length - 1] ? years[0] : years[0] + '–' + years[years.length - 1]) : '';
    const known = acting.length >= crewT.length ? 'Actor' : (crewT.some(t => /direct/i.test(t.roles.join(' '))) ? 'Director' : 'Film crew');
    const famous = (acting.length ? acting : crewT).filter(t => t.when && t.when <= new Date().toISOString().slice(0, 10)).slice(0, 4).map(t => t.m.data.title);
    const photo = cld(safeUrl(st.photoUrl), 400);

    // Where each title can be watched: in theatres, or the services named in "Now streaming on" (released titles only).
    const upc = t => !isTv(t.m.data) && (t.m.data.releaseDate ? t.m.data.releaseDate > TODAY : t.m.data.section === 'Coming soon');
    const inTh = t => !upc(t) && t.m.data.section === 'In theatres';
    const svcs = t => upc(t) || inTh(t) ? [] : String(t.m.data.platform || '').split('/').map(x => x.trim()).filter(Boolean);
    const comingUp = titles.filter(upc).sort((a, b) => (a.m.data.releaseDate || '9999').localeCompare(b.m.data.releaseDate || '9999'));
    const theatres = titles.filter(inTh), streams = titles.filter(t => svcs(t).length);
    const bySvc = {}; streams.forEach(t => svcs(t).forEach(x => { (bySvc[x] = bySvc[x] || []).push(t); }));
    const svcNames = Object.keys(bySvc).sort((a, b) => bySvc[b].length - bySvc[a].length || a.localeCompare(b));
    const latest = titles.find(t => !upc(t) && t.when);
    const seo = ABOUT.personSeo({ name, gender: st.gender, bio: st.bio, total: titles.length, tvOnly: titles.every(t => isTv(t.m.data)),
      upcoming: comingUp.map(t => ({ title: t.m.data.title, date: t.m.data.releaseDate || '' })),
      latest: latest && { title: latest.m.data.title, year: latest.when.slice(0, 4), theatres: inTh(latest), platform: svcs(latest).join(' / ') },
      streaming: streams.length, services: svcNames, picks: streams.filter(t => t.acting || !acting.length).slice(0, 4).map(t => t.m.data.title), famous });
    // SEO title / description typed in Admin > Edit person replace the worked-out ones.
    const title = String(st.seoTitle || '').trim() || seo.title, description = String(st.seoDescription || '').trim() || seo.description;
    const li = t => '<li>' + tLink(t.m) + ' <span class="note">' + esc([isTv(t.m.data) ? 'TV' : '', t.when.slice(0, 4), t.roles.join(', '), inTh(t) ? 'In theatres' : svcs(t).length ? 'On ' + svcs(t).join(', ') : ''].filter(Boolean).join(' · ')) + '</span></li>';
    let body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/people">People</a> › ' + esc(name) + '</nav>';
    body += '<div class="pr-top">' + (photo ? '<img class="pr-photo" src="' + esc(photo) + '" alt="' + esc(name) + '" width="160" height="160" fetchpriority="high">' : '') + '<div>';
    body += '<h1>' + esc(name) + '</h1><div class="pr-meta">' + esc([known, titles.length + ' title' + (titles.length === 1 ? '' : 's'), span].filter(Boolean).join(' · ')) + '</div>';
    if (/^\d{4}-\d{2}-\d{2}$/.test(st.birthday || '') || st.birthplace) body += '<div class="pr-meta">Born ' + esc([fmtDate(st.birthday), st.birthplace ? 'in ' + st.birthplace : ''].filter(Boolean).join(' ')) + '</div>';
    if ((st.aka || []).filter(Boolean).length) body += '<div class="pr-meta">Also known as ' + esc(st.aka.filter(Boolean).join(', ')) + '</div>';
    body += '</div></div>';
    if (st.bio) body += '<p>' + esc(st.bio) + '</p>';
    // About, Known for and Frequent collaborators: the same text and picks as the app (app/about.js).
    const pfacts = titles.map(t => ({ m: t.m, title: t.m.data.title, year: t.when.slice(0, 4), date: t.m.data.releaseDate || '', languages: t.m.data.languages, genre: t.m.data.genre,
      tv: isTv(t.m.data), acting: t.acting, crew: t.crew, roles: t.roles, synopsis: t.m.data.synopsis || '',
      upcoming: !isTv(t.m.data) && (t.m.data.releaseDate ? t.m.data.releaseDate > TODAY : t.m.data.section === 'Coming soon') }));
    const collab = ABOUT.collaborators(slug, titles.map(t => t.m.data), personSlug);
    body += '<h2>About ' + esc(name) + '</h2><p>' + esc(ABOUT.person({ name, titles: pfacts, collab })) + '</p>';
    const kf = ABOUT.knownFor(pfacts);
    if (kf.length) body += '<h2>Known for</h2><ul>' + kf.map(k => '<li>' + tLink(k.t.m) + ' <span class="note">' + esc(k.t.year) + '</span> – ' + esc(k.line) + '</li>').join('') + '</ul>';
    const cw = [...collab.directors.map(x => [x, 'director']), ...collab.costars.slice(0, 6).map(x => [x, 'co-star'])];
    if (cw.length) body += '<h2>Frequent collaborators</h2><ul>' + cw.map(([x, r]) => '<li>' + personLink(x.name) + ' <span class="note">' + r + ' · ' + x.n + ' shared title' + (x.n === 1 ? '' : 's') + '</span></li>').join('') + '</ul>';
    if (comingUp.length) body += '<h2>Coming up</h2><ul>' + comingUp.map(t => '<li>' + tLink(t.m) + ' <span class="note">' + esc(/^\d{4}-\d{2}-\d{2}$/.test(t.m.data.releaseDate || '') ? 'Releasing ' + fmtDate(t.m.data.releaseDate) : 'Release date not announced') + '</span></li>').join('') + '</ul>';
    if (theatres.length || svcNames.length) {
      body += '<h2>Where to watch</h2>';
      if (latest && (inTh(latest) || svcs(latest).length)) body += '<p>Latest: ' + tLink(latest.m) + ' (' + esc(latest.when.slice(0, 4)) + '), ' + esc(inTh(latest) ? 'in theatres now' : 'on ' + svcs(latest).join(', ')) + '.</p>';
      if (theatres.length) body += '<h3>In theatres</h3><ul>' + theatres.map(t => '<li>' + tLink(t.m) + '</li>').join('') + '</ul>';
      svcNames.forEach(x => { body += '<h3>On ' + esc(x) + ' <span class="note">' + bySvc[x].length + ' title' + (bySvc[x].length === 1 ? '' : 's') + '</span></h3><ul>' + bySvc[x].map(t => '<li>' + tLink(t.m) + ' <span class="note">' + esc(t.when.slice(0, 4)) + '</span></li>').join('') + '</ul>'; });
    }
    if (acting.length || crewT.length) body += '<h2>Filmography</h2>';
    if (acting.length) body += '<h3>Acting</h3><ul>' + acting.map(li).join('') + '</ul>';
    if (crewT.length) body += '<h3>Behind the camera</h3><ul>' + crewT.map(li).join('') + '</ul>';

    const node = { '@context': 'https://schema.org', '@type': 'Person', name, url: SITE + url, image: photo || undefined,
      description: st.bio ? clip(st.bio, 300) : undefined, jobTitle: known,
      alternateName: (st.aka || []).filter(Boolean).length ? st.aka.filter(Boolean) : undefined,
      birthDate: /^\d{4}-\d{2}-\d{2}$/.test(st.birthday || '') ? st.birthday : undefined,
      gender: /^(Male|Female)$/.test(st.gender || '') ? st.gender : undefined };
    write(url.slice(1) + '.html', page(shell, { title, description, canonical: url, ogType: 'profile', image: photo, wide: false, jsonld: [node, { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [['Home', '/'], ['People', '/people'], [name, url]].map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: SITE + u })) }], route: 'person', body }));
    writePhotoPages(slug, name, body);
    sitemap.push({ loc: url, lastmod: pageDate(url, title + '\n' + description + '\n' + body), pri: '0.6' });
    nPeople++;
  }

  // compact and slim are defined above the title pages, which use them for each page's seed.
  const cat = { builtAt: data.builtAt, fullAt: data.fullAt, rows: data.rows, layout: data.layout, buttons: data.buttons, featured: data.featured || [], homeImages: data.homeImages || {},
    movies: data.movies.filter(m => m.data).map(m => ({ id: m.id, data: slim(m.data) })),
    people: Object.fromEntries(data.people.filter(p => p.data).map(p => [p.id, compact(p.data)])) };
  write('catalogue.json', JSON.stringify(cat));
  // For the admin panel's Missing synopsis filter: titles whose story comes from content/synopses.json.
  write('synopsis-file-ids.json', JSON.stringify(movies.filter(m => m.data._synFile).map(m => m.id)));
  // ...and how long each of those stories is, so the admin panel's "in Google" status matches the build's (seoTier).
  write('synopsis-file-lengths.json', JSON.stringify(Object.fromEntries(movies.filter(m => m.data._synFile).map(m => [m.id, String(m.data.synopsis || '').trim().length]))));
  // People whose bio comes from content/bios.json: the admin panel counts them as having a bio (person pages in Google).
  write('bio-file-ids.json', JSON.stringify(data.people.filter(p => p.data && p.data._bioFile && p.data.bio).map(p => p.id)));
  // People whose page is indexed at this deploy (bio, or photo + titles, or enough titles): admin view marks everyone else "Not indexable" on People cards.
  write('indexed-people.json', JSON.stringify(data.people.map(p => p.id).filter(k => indexedPerson(k)).concat(Object.keys(credits || {}).filter(k => indexedPerson(k))).filter((k, i, a) => a.indexOf(k) === i)));
  // The app loads it in two parts: the core (every section but Older releases, plus people) first, Older releases after.
  // catalogue.json stays whole: the next build reads it, and the app falls back to it.
  const isOlder = m => m.data.section === 'Older releases' && String(m.data.releaseDate || '') < '2025';
  // Visitors' parts leave out unpublished titles (catalogue.json keeps them for the next build).
  const pub = m => m.data.published !== false;
  // Visitors' parts carry what lists, rows, search and people pages need. Fields only a title's own page shows (trivia,
  // interviews, filming locations, source notes) are left out and the synopsis is cut to its start; such titles are marked
  // _part, and the app fetches the rest from the title page's own seed when that page opens (app/main.js loadFull).
  // A YouTube thumbnail that is the video's standard HD still is left out too (the app rebuilds it from the video id).
  const DETAIL_ONLY = ['tvEps', 'trivia', 'locations', 'srcTvmaze', 'wikidata', 'castFrom', 'synopsisFrom', 'platformUrlFrom', '_synFile', 'writtenBy', 'producedBy', 'cinematography', 'editedBy', 'musicBy', 'productionCompanies', 'country'];
  const listData = d => {
    const o = { ...d }; let part = false;
    for (const k of DETAIL_ONLY) if (k in o) { delete o[k]; part = true; }
    if (typeof o.synopsis === 'string' && o.synopsis.length > 320) { const cut = o.synopsis.slice(0, 300); o.synopsis = cut.slice(0, Math.max(cut.lastIndexOf(' '), 200)) + '…'; part = true; }
    if (Array.isArray(o.interviews)) o.interviews = o.interviews.map(v => { if (!v || typeof v !== 'object') return v; const x = { ...v }; const id = ytId(safeUrl(x.url)); if (id && x.thumbHd && x.thumbUrl === 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg') delete x.thumbUrl; return x; });
    if (Array.isArray(o.videos)) o.videos = o.videos.map(v => { if (!v || typeof v !== 'object') return v; const x = { ...v }; delete x.artistsChecked;
      const id = ytId(safeUrl(x.url)); if (id && x.thumbHd && x.thumbUrl === 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg') delete x.thumbUrl; return x; });
    if (part) o._part = 1;
    return o;
  };
  const listed = m => ({ id: m.id, data: listData(m.data) });
  write('catalogue-core.json', JSON.stringify({ builtAt: cat.builtAt, fullAt: cat.fullAt, movies: cat.movies.filter(m => pub(m) && !isOlder(m)).map(listed), people: cat.people }));
  write('catalogue-older.json', JSON.stringify({ builtAt: cat.builtAt, movies: cat.movies.filter(m => pub(m) && isOlder(m)).map(listed) }));
  console.log(`[seo] catalogue split: core ${(fs.statSync(path.join(OUT, 'catalogue-core.json')).size / 1024).toFixed(0)} KB, older ${(fs.statSync(path.join(OUT, 'catalogue-older.json')).size / 1024).toFixed(0)} KB`);
  console.log(`[seo] catalogue.json: ${cat.movies.length} titles, ${Object.keys(cat.people).length} people, ${(Buffer.byteLength(JSON.stringify(cat)) / 1024).toFixed(0)} KB`);
  // Home page (also the app shell other routes fall back to): share image and WebSite / Organization data.
  const homeLd = [
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'MoodnFlix', url: SITE + '/', description: 'Verdicts and reviews for Bollywood and regional Indian movies and series.', inLanguage: 'en-IN' },
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'MoodnFlix', url: SITE + '/', logo: SITE + '/icon-512.png', image: SITE + OG_DEFAULT, description: 'Verdicts and reviews for Bollywood and regional Indian movies and series, plus news and trailers.', publishingPrinciples: SITE + '/about', contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', url: SITE + '/contact', availableLanguage: ['English', 'Hindi'] } }
  ];
  // ----- hub pages: home, Browse (all + each section), People -----
  // Pre-rendered so every title and person can be reached from the home page through plain links. index.html is also
  // the shell other routes fall back to; it carries no canonical (the app sets it), and its pre-rendered home block
  // only shows on "/" (the app switches views at once elsewhere). Titles match app/main.js BROWSE_TITLES / PEOPLE_TITLE.
  const HUBS = [
    ['movies', 'All movies', 'All Indian Movies | MoodnFlix', 'Every Bollywood and regional Indian film on MoodnFlix, old and new, with cast, crew and verdicts.'],
    ['movies-in-theatres', 'In theatres', 'Indian Movies in Theatres Now | MoodnFlix', 'Hindi, Tamil, Telugu, Malayalam and other Indian films in theatres now, with verdicts that tell you whether each is worth the theatre or can wait for OTT.'],
    ['movies-coming-soon', 'Coming soon', 'Upcoming Indian Movies | MoodnFlix', 'Upcoming Bollywood and regional Indian films with release dates, cast and directors.'],
    ['movies-on-ott', 'On OTT', 'Indian Movies on OTT | MoodnFlix', 'Indian films streaming on OTT platforms, with verdicts on whether they are worth your time.'],
    ['tv-shows', 'TV shows', 'Indian TV Shows & Series | MoodnFlix', 'Indian TV shows and web series in Hindi, Tamil, Telugu, Malayalam and more, with cast, trailers and verdicts.']
  ];
  const sectionOf = m => m.data.section === 'Releasing this week' ? 'In theatres' : (m.data.section || 'Older releases');
  const today = new Date().toISOString().slice(0, 10);
  const bySection = {}; HUBS.forEach(h => { bySection[h[1]] = []; });
  movies.forEach(m => { const k = sectionOf(m); (bySection[k] = bySection[k] || []).push(m); });
  const newest = (a, b) => String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')) || String(a.data.title).localeCompare(String(b.data.title));
  const soonest = (a, b) => String(a.data.releaseDate || '9999').localeCompare(String(b.data.releaseDate || '9999')) || String(a.data.title).localeCompare(String(b.data.title));
  Object.keys(bySection).forEach(k => bySection[k].sort(k === 'Coming soon' ? soonest : newest));
  bySection['In theatres'] = pinFirst(bySection['In theatres'] || [], data.rows.theatres);
  // Coming soon lists leave out titles with no full release date (TBA), unless pinned in Admin > Home rows (as in app/main.js, soonTba).
  const datedSoon = m => /^\d{4}-\d{2}-\d{2}$/.test(m.data.releaseDate || '') || (data.rows.coming || []).includes(m.id);
  bySection['Coming soon'] = pinFirst((bySection['Coming soon'] || []).filter(datedSoon), data.rows.coming);
  bySection['On OTT'] = pinFirst(bySection['On OTT'] || [], data.rows.ott);
  // Browse > All movies: every film (the "Older releases" section has no hub of its own).
  bySection['All movies'] = movies.filter(m => !isTv(m.data)).sort(newest);
  const titleLi = m => '<li>' + tLink(m) + ' <span class="note">' +
    esc([isTv(m.data) ? tvYears(m.data) : (/^\d{4}-\d{2}-\d{2}$/.test(m.data.releaseDate || '') && m.data.releaseDate > today ? fmtDate(m.data.releaseDate) : year(m.data)), LG.label(m.data)].filter(Boolean).join(' · ')) + '</span></li>';
  const hubPeople = Object.keys(credits).filter(indexedPerson).sort((a, b) => titleCount(b) - titleCount(a) || personName(a).localeCompare(personName(b)));
  const personLi = k => '<li><a href="/person/' + k + '">' + esc(personName(k)) + '</a> <span class="note">' + titleCount(k) + ' title' + (titleCount(k) === 1 ? '' : 's') + '</span></li>';
  const langs = {}; movies.forEach(m => { LG.orig(m.data).forEach(l => { langs[l] = (langs[l] || 0) + 1; }); });
  const langList = Object.keys(langs).sort((a, b) => langs[b] - langs[a]).filter(l => langs[l] >= 5);
  const block = (h2, list, more) => list.length ? '<h2>' + h2 + '</h2><ul>' + list.join('') + '</ul>' + (more ? '<p><a href="' + more[0] + '">' + more[1] + '</a></p>' : '') : '';
  const writeHub = (rel, opts) => { write(rel, page(shell, { ogType: 'website', image: null, ...opts })); };
  const crumbLd = (...items) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, u], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + u })) });
  const listLd = (name, urls) => ({ '@context': 'https://schema.org', '@type': 'ItemList', name, numberOfItems: urls.length, itemListElement: urls.slice(0, 100).map((u, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + u })) });

  // Genres (pages written below)
  // Top genres and how a title's genre text maps onto them: js/genres.js (shared with app/main.js and app/admin.js).
  const GEN = (() => { const ctx = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/genres.js'), 'utf8'), ctx); return ctx.module.exports; })();
  const GENRE_RULES = GEN.TOP.map(g => [g, { test: t => GEN.tops(t).includes(g) }]);
  // Count report for planning new landing pages (printed in the build log only; changes nothing). Each number is
  // "all titles/titles with substance". A title counts under each original language, as the language pages do.
  {
    const plat = p => { p = String(p || '').trim(); return /prime/i.test(p) ? 'Amazon Prime Video' : /sony/i.test(p) ? 'Sony LIV' : p; };
    const rep = {};
    const add = (grp, key, good) => { const o = (rep[grp] = rep[grp] || {})[key] = (rep[grp][key] || [0, 0]); o[0]++; if (good) o[1]++; };
    movies.forEach(m => {
      const d = m.data, tv = isTv(d), good = !thinT(Object.assign({ __id: m.id }, d)), kind = tv ? 'tv' : 'film', yr = String(d.releaseDate || '').slice(0, 4), dec = /^\d{4}$/.test(yr) ? yr.slice(0, 3) + '0s' : '';
      const ls = LG.orig(d).filter(l => /^[A-Za-z]+$/.test(l)), ps = plat(d.platform), gs = GEN.tops(d.genre);
      add(kind + ' total', 'all', good);
      if (ps) add(kind + ' platform', ps, good);
      if (d.section === 'Coming soon' || d.section === 'In theatres' || d.section === 'On OTT') add(kind + ' section', d.section, good);
      ls.forEach(l => {
        add(kind + ' language', l, good);
        gs.forEach(g => add(kind + ' language+genre', l + '|' + g, good));
        if (ps) add(kind + ' platform+language', ps + '|' + l, good);
        if (dec) add(kind + ' language+decade', l + '|' + dec, good);
        if (d.section === 'Coming soon' || d.section === 'In theatres' || d.section === 'On OTT') add(kind + ' language+section', l + '|' + d.section, good);
      });
    });
    Object.keys(rep).sort().forEach(grp => {
      const min = /total|section|^\w+ platform$|language$/.test(grp) ? 0 : 8;
      const items = Object.entries(rep[grp]).filter(([, v]) => v[0] >= min).sort((x, y) => y[1][0] - x[1][0]).map(([k, v]) => k + '=' + v[0] + '/' + v[1]);
      console.log('[counts] ' + grp + ': ' + items.join(', '));
    });
  }
  const genreSlug = g => g.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const byGenre = {}; GENRE_RULES.forEach(([g]) => { byGenre[g] = []; });
  movies.forEach(m => { const t = String(m.data.genre || '').toLowerCase(); GENRE_RULES.forEach(([g, re]) => { if (re.test(t)) byGenre[g].push(m); }); });
  const genreList = GENRE_RULES.map(x => x[0]).filter(g => byGenre[g].length);
  const genreLinks = () => genreList.map(g => '<li><a href="/genre/' + genreSlug(g) + '">' + esc(g) + '</a> <span class="note">' + byGenre[g].length + '</span></li>').join('');

  // Home
  const released = m => isTv(m.data) || !(m.data.releaseDate > today);
  let homeBody = '<h1>Verdicts on Indian movies and series</h1><p>MoodnFlix tracks ' + movies.length + ' Bollywood and regional Indian films and shows. ' +
    'For each one, people say Must watch, Liked it or Meh, and the mix tells you whether it’s worth the theatre or can wait for OTT.</p>';
  homeBody += block('In theatres now', bySection['In theatres'].slice(0, 18).map(titleLi), ['/browse/movies-in-theatres', 'All ' + bySection['In theatres'].length + ' in theatres →']);
  // As on the site: the home row lists titles with a release date (TBA ones only when pinned); the link counts them all.
  homeBody += block('Coming soon', bySection['Coming soon'].filter(m => /^\d{4}-\d{2}-\d{2}$/.test(m.data.releaseDate || '') || (data.rows.coming || []).includes(m.id)).slice(0, 18).map(titleLi), ['/browse/movies-coming-soon', 'All ' + bySection['Coming soon'].length + ' coming soon →']);
  homeBody += block('On OTT', bySection['On OTT'].slice(0, 18).map(titleLi), ['/browse/movies-on-ott', 'All ' + bySection['On OTT'].length + ' on OTT →']);
  { const byId = new Map(movies.map(m => [m.id, m]));
    data.layout.order.filter(k => k.startsWith('c:') && !data.layout.hidden.includes(k)).forEach(k => {
      const c = data.layout.cats[k.slice(2)], list = c.titles.map(t => byId.get(t)).filter(Boolean);
      if (list.length) homeBody += block(c.name, list.slice(0, c.homeMax || 18).map(titleLi), ['/category/' + c.slug, 'All ' + list.length + ' →']);
    }); }
  homeBody += block('Recently released', movies.filter(released).filter(m => sectionOf(m) === 'Older releases').sort(newest).slice(0, 18).map(titleLi), ['/browse/movies', 'All movies →']);
  homeBody += block('Popular people', hubPeople.slice(0, 24).map(personLi), ['/people', 'All ' + hubPeople.length + ' people →']);
  homeBody += '<h2>Browse</h2><ul>' + HUBS.map(h => '<li><a href="/browse/' + h[0] + '">' + h[1] + '</a> <span class="note">' + bySection[h[1]].length + '</span></li>').join('') +
    langList.map(l => '<li><a href="' + langHref(l) + '">' + esc(l) + ' movies</a> <span class="note">' + langs[l] + '</span></li>').join('') + '</ul>';
  homeBody += '<h2>Genres</h2><ul>' + genreLinks() + '</ul>';
  { const ny = new Date().getFullYear(), ys = []; for (let k = ny; k > ny - 10; k--) ys.push(k);
    homeBody += '<h2>Movies by year</h2><ul>' + ys.map(k => '<li><a href="/year/' + k + '">' + k + '</a></li>').join('') + '</ul>'; }
  homeBody += '<p><a href="/about">About MoodnFlix and how scores work</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/contact">Contact</a></p>';
  // The home page's seed: its featured titles (the hero carousel), so the hero draws before the catalogue arrives.
  const byIdPub = new Map(movies.map(m => [m.id, m]));
  const featured = (data.featured || []).map(id => byIdPub.get(id)).filter(Boolean);
  const homeSeed = featured.length ? { builtAt: data.builtAt, movies: featured.map(o => ({ id: o.id, data: slim(o.data) })), people: {}, verdicts: verdictsFor(featured.map(o => o.id)) } : null;
  const homeHtml = page(shell, { title: 'MoodnFlix — Reviews for Indian movies and series', description: 'Verdicts, reviews and trailers for Bollywood and regional Indian films and series, with scores from people you follow.',
    canonical: '/', ogPath: '/', ogType: 'website', image: null, jsonld: homeLd, route: 'home', body: homeBody,
    seed: homeSeed, hero: homeSeed ? { banner: homeHeroBanner(featured[0], data.homeImages), focus: heroFocus(featured[0].data) } : null,
    heroHtml: homeSeed ? homeHeroMarkup(featured[0], movieUrl(featured[0]), featured.length, data.homeImages) : '' });
  write('index.html', homeHtml);

  // Browse: all sections, then one page per section listing every title in it
  let browseBody = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Browse</nav><h1>Browse Indian movies and series</h1><p class="cnt">' + movies.length + ' titles in ' + langList.length + '+ languages.</p>';
  HUBS.forEach(h => { browseBody += block(h[1] + ' <span class="note">' + bySection[h[1]].length + '</span>', bySection[h[1]].slice(0, 12).map(titleLi), ['/browse/' + h[0], 'See all ' + bySection[h[1]].length + ' →']); });
  browseBody += '<h2>By genre</h2><ul>' + genreLinks() + '</ul>';
  browseBody += '<h2>By language</h2><ul>' + langList.map(l => '<li><a href="' + langHref(l) + '">' + esc(l) + '</a> <span class="note">' + langs[l] + '</span></li>').join('') + '</ul>';
  writeHub('browse.html', { title: 'Browse Indian Movies & Series | MoodnFlix', description: 'Browse ' + movies.length + ' Bollywood and regional Indian movies and series: all movies, in theatres, coming soon, on OTT and TV shows.', canonical: '/browse', ogPath: '/browse', route: 'browse', body: browseBody,
    jsonld: [crumbLd(['Home', '/'], ['Browse', '/browse']), listLd('Browse sections', HUBS.map(h => '/browse/' + h[0]))] });
  for (const [slug, name, title, desc] of HUBS) {
    const list = bySection[name];
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/browse">Browse</a> › ' + esc(name) + '</nav><h1>' + esc(name) + '</h1><p>' + list.length + ' title' + (list.length === 1 ? '' : 's') + '. ' + esc(desc) + '</p>' +
      (list.length ? '<ul>' + list.map(titleLi).join('') + '</ul>' : '<p>Nothing here right now.</p>') +
      '<h2>Other sections</h2><ul>' + HUBS.filter(x => x[0] !== slug).map(x => '<li><a href="/browse/' + x[0] + '">' + x[1] + '</a></li>').join('') + '</ul>';
    // All movies lists the same films as /movies, so search engines are pointed there (as in app/main.js listCanonical).
    const canon = slug === 'movies' ? '/movies' : '/browse/' + slug;
    writeHub('browse/' + slug + '.html', { title, description: desc, canonical: canon, ogPath: canon, route: 'browse', body,
      jsonld: [crumbLd(['Home', '/'], ['Browse', '/browse'], [name, '/browse/' + slug]), listLd(name, list.map(movieUrl))] });
    if (canon === '/browse/' + slug) sitemap.push({ loc: canon, pri: '0.7' });
  }

  // Movies (/movies) and TV Shows (/tv-shows): Browse split by kind. Titles match app/main.js MOVIES_TITLE / TV_TITLE.
  // Old /movies/<section> addresses are 301s to /browse/<section> (vercel.json).
  {
    const MOVIE_HUBS = HUBS.filter(h => h[1] !== 'TV shows' && h[1] !== 'All movies');
    const films = movies.filter(m => !isTv(m.data)), shows = movies.filter(m => isTv(m.data)).sort(newest);
    let mBody = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Movies</nav><h1>Indian movies</h1><p>' + films.length + ' Bollywood and regional Indian films, with verdicts on whether each is a must watch, worth a watch or not worth it.</p>';
    MOVIE_HUBS.forEach(h => { mBody += block(h[1] + ' <span class="note">' + bySection[h[1]].length + '</span>', bySection[h[1]].slice(0, 12).map(titleLi), ['/browse/' + h[0], 'See all ' + bySection[h[1]].length + ' →']); });
    mBody += block('Recently released', (bySection['Older releases'] || []).filter(released).slice(0, 12).map(titleLi), ['/browse/movies', 'See all ' + films.length + ' movies →']);
    mBody += '<h2>By language</h2><ul>' + langList.map(l => '<li><a href="' + langHref(l) + '">' + esc(l) + ' movies</a></li>').join('') + '</ul>';
    writeHub('movies.html', { title: 'Indian Movies – Reviews, Verdicts & OTT | MoodnFlix', description: clip('Browse ' + films.length + ' Bollywood and regional Indian movies: in theatres, coming soon, on OTT and older releases, with verdicts on each.', 158),
      canonical: '/movies', ogPath: '/movies', route: 'movies', body: mBody,
      jsonld: [crumbLd(['Home', '/'], ['Movies', '/movies']), listLd('Movie sections', MOVIE_HUBS.map(h => '/browse/' + h[0]))] });
    sitemap.push({ loc: '/movies', pri: '0.7' });
    // Same rows as the app's TV Shows page (app/main.js drawTvRows, OTTS); every show is listed on /browse/tv-shows.
    const OTT_RE = { netflix: /netflix/i, 'prime-video': /prime video|amazon prime/i, jiohotstar: /hotstar|jiocinema|voot|star ?plus|star bharat|star vijay|colors|\bmtv\b|disney|asianet|nickelodeon/i, zee5: /zee|&\s*tv/i, sonyliv: /sony|\bsab\b/i };
    // On a service: its Streaming platform, or a Where to watch entry on a subscription (rentals and buys left out).
    // Same rule as app/main.js ottHas.
    const ottIs = (m, k) => {
      const p = String(m.data.platform || ''), re = OTT_RE[k];
      if (p) { for (const [kk, rr] of Object.entries(OTT_RE)) if (rr.test(p)) return kk === k; }
      return !!re && (m.data.watch || []).some(w => w && re.test(String(w.platform || '')) && (!w.kind || /^(subscription|free)/i.test(String(w.kind))));
    };
    // New on a service: on it in the last 12 months (its OTT date, else its release date). Same as app/main.js drawTvRows.
    const tvOttDate = (m) => m.data.ottReleaseDate || m.data.releaseDate || '';
    const yrAgo = (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10); })();
    const ottNew = (m, k) => { const t = tvOttDate(m); return ottIs(m, k) && t >= yrAgo && t <= today; };
    const byOttDate = (a, b) => tvOttDate(b).localeCompare(tvOttDate(a));
    const gIs = (m, g) => { const r = GENRE_RULES.find(x => x[0] === g); return !!r && r[1].test(String(m.data.genre || '').toLowerCase()); };
    const yNow = String(new Date().getFullYear()), fresh = shows.filter(m => String(m.data.releaseDate || '').slice(0, 4) === yNow);
    const tvRows = [fresh.length >= 6 ? ['New this year', fresh, '/browse/tv-shows?year=' + yNow] : ['New shows', shows, '/browse/tv-shows'],
      ['New on Netflix', shows.filter(m => ottNew(m, 'netflix')).sort(byOttDate), '/browse/tv-shows?ott=netflix'], ['New on Prime Video', shows.filter(m => ottNew(m, 'prime-video')).sort(byOttDate), '/browse/tv-shows?ott=prime-video'],
      ['New on JioHotstar', shows.filter(m => ottNew(m, 'jiohotstar')).sort(byOttDate), '/browse/tv-shows?ott=jiohotstar'],
      ...[['Thriller', 'Thriller & crime'], ['Comedy', 'Comedy'], ['Romance', 'Romance'], ['Action', 'Action'], ['Horror', 'Horror']].map(([g, t]) => [t, shows.filter(m => gIs(m, g)), '/browse/tv-shows?genre=' + encodeURIComponent(g)]),
      ['On ZEE5', shows.filter(m => ottIs(m, 'zee5')), '/browse/tv-shows?ott=zee5'], ['On SonyLIV', shows.filter(m => ottIs(m, 'sonyliv')), '/browse/tv-shows?ott=sonyliv'],
      ['Reality & game shows', shows.filter(m => /reality|talk|game|quiz|talent/i.test(String(m.data.genre || ''))), null]];
    let tBody = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › TV Shows</nav><h1>Indian TV shows and web series</h1><p>' + shows.length + ' TV shows and web series by streaming service and genre, newest first.</p>';
    tvRows.forEach(([t, list, href]) => { if (list.length >= 4) tBody += block(esc(t), list.slice(0, 20).map(titleLi), href ? [href, 'See all →'] : null); });
    tBody += '<p><a href="/browse/tv-shows">Browse all ' + shows.length + ' TV shows →</a></p>';
    writeHub('tv-shows.html', { title: 'Indian TV Shows & Web Series | MoodnFlix', description: clip(shows.length + ' Indian TV shows and web series with cast, trailers, where to watch and verdicts on whether each is worth your time.', 158),
      canonical: '/tv-shows', ogPath: '/tv-shows', route: 'tvshows', body: tBody,
      jsonld: [crumbLd(['Home', '/'], ['TV Shows', '/tv-shows']), listLd('Indian TV shows and web series', shows.map(movieUrl))] });
    sitemap.push({ loc: '/tv-shows', pri: '0.7' });
  }

  // Genre landing pages: /genre/<slug>. Genres and matching rules are the same as app/main.js GENRES / genreTags.
  for (const g of genreList) {
    const list = byGenre[g].slice().sort(newest), lc = g.toLowerCase(), slug = genreSlug(g);
    const desc = 'Indian ' + lc + ' movies and series: ' + list.length + ' Bollywood and regional titles in theatres, coming soon and on OTT, with verdicts on whether each is worth watching.';
    let body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/browse">Browse</a> › ' + esc(g) + '</nav><h1>Indian ' + esc(lc) + ' movies and series</h1><p>' + esc(desc) + '</p>';
    body += '<ul>' + list.map(titleLi).join('') + '</ul>';
    body += '<h2>Other genres</h2><ul>' + genreList.filter(x => x !== g).map(x => '<li><a href="/genre/' + genreSlug(x) + '">' + esc(x) + '</a> <span class="note">' + byGenre[x].length + '</span></li>').join('') + '</ul>';
    writeHub('genre/' + slug + '.html', { title: 'Indian ' + g + ' Movies & Series | MoodnFlix', description: clip(desc, 158), canonical: '/genre/' + slug, ogPath: '/genre/' + slug, route: 'genre', body,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: 'Browse', item: SITE + '/browse' }, { '@type': 'ListItem', position: 3, name: g, item: SITE + '/genre/' + slug }] }] });
    sitemap.push({ loc: '/genre/' + slug, pri: '0.7' });
  }

  // Award pages: /awards and /awards/<slug> (same grouping as app/main.js awardIndex, award names read by js/awards.js).
  // Only awards with at least one title get a page here; the app still opens the others (with "No titles yet").
  {
    const AWD = (() => { const ctx = { module: { exports: {} } }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/awards.js'), 'utf8'), ctx); return ctx.module.exports; })();
    const byAw = {};
    movies.forEach(m => AWD.entries(m.data).forEach(e => { (byAw[e.a.slug] = byAw[e.a.slug] || []).push({ m, e }); }));
    const withT = AWD.LIST.filter(a => byAw[a.slug]);
    let hubBody = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Awards</nav><h1>Film awards</h1><p>Indian and global film awards, with the winners and nominees on MoodnFlix.</p>';
    AWD.GROUPS.forEach(([g, label]) => { const l = withT.filter(a => a.group === g); if (l.length) hubBody += '<h2>' + esc(label) + '</h2><ul>' + l.map(a => '<li><a href="/awards/' + a.slug + '">' + esc(a.name) + '</a> <span class="note">' + esc(a.tag) + '</span></li>').join('') + '</ul>'; });
    if (withT.length) {
      writeHub('awards.html', { title: 'Film Awards: Indian & Global Winners | MoodnFlix', description: 'National Film Awards, Filmfare, IIFA, SIIMA, state awards and the Oscars: winners and nominees among Indian movies and series on MoodnFlix.', canonical: '/awards', ogPath: '/awards', route: 'awards', body: hubBody,
        jsonld: [crumbLd(['Home', '/'], ['Awards', '/awards'])] });
      sitemap.push({ loc: '/awards', pri: '0.6' });
    }
    for (const a of withT) {
      const rows = byAw[a.slug], years = {}; rows.forEach(r => { (years[r.e.year || 'Year not known'] = years[r.e.year || 'Year not known'] || []).push(r); });
      const ys = Object.keys(years).sort((x, y) => y.localeCompare(x)), url = '/awards/' + a.slug;
      const wins = rows.filter(r => r.e.won).length;
      const desc = a.name + ' winners and nominees on MoodnFlix: ' + wins + ' win' + (wins === 1 ? '' : 's') + ' across ' + ys.length + ' year' + (ys.length === 1 ? '' : 's') + ', each linked to the film. ' + a.about;
      let body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/awards">Awards</a> › ' + esc(a.short) + '</nav><h1>' + esc(a.name) + '</h1><p>' + esc(a.about) + '</p>';
      ys.forEach(y => {
        const l = years[y].slice().sort((p, q) => (q.e.won ? 1 : 0) - (p.e.won ? 1 : 0));
        body += '<h2>' + esc(y) + '</h2><ul>' + l.map(r => '<li>' + esc(r.e.category || 'Award') + ': ' + tLink(r.m) + (r.e.person ? ' <span class="note">' + esc(r.e.person) + '</span>' : '') + ' <span class="note">' + (r.e.won ? 'Won' : 'Nominated') + '</span></li>').join('') + '</ul>';
      });
      writeHub('awards/' + a.slug + '.html', { title: clip(a.name + ' Winners & Nominees | MoodnFlix', 70), description: clip(desc, 158), canonical: url, ogPath: url, route: 'awards', body,
        jsonld: [crumbLd(['Home', '/'], ['Awards', '/awards'], [a.short, url])] });
      sitemap.push({ loc: url, lastmod: pageDate(url, desc + '\n' + body), pri: '0.6' });
    }
    console.log('[seo] award pages: ' + withT.length + ' (' + Object.values(byAw).reduce((t, l) => t + l.length, 0) + ' entries)');
  }

  // Year landing pages: /year/<yyyy>, movies only, most popular first (same rule as app/main.js popularityOf).
  const byYear = {};
  movies.forEach(m => { if (isTv(m.data)) return; const y = String(m.data.releaseDate || '').slice(0, 4); if (/^\d{4}$/.test(y)) (byYear[y] = byYear[y] || []).push(m); });
  const popOf = m => score(m.id).tot * 1000 + (m.data.cast || []).filter(c => !CREW_RE.test(c.role || '')).slice(0, 4).reduce((t, c) => t + titleCount(personSlug(c.name)), 0) + (m.data.posterUrl ? 5 : 0);
  const thisYear = new Date().getFullYear();
  for (const y of Object.keys(byYear)) {
    const list = byYear[y].map(m => [m, popOf(m)]).sort((a, b) => b[1] - a[1] || String(b[0].data.releaseDate || '').localeCompare(String(a[0].data.releaseDate || '')) || String(a[0].data.title).localeCompare(String(b[0].data.title))).map(x => x[0]);
    const desc = list.length + ' Bollywood and regional Indian movies ' + (+y > thisYear ? 'due in ' : 'released in ') + y + ', most popular first, with cast, directors and verdicts.';
    const near = []; for (let k = Math.min(thisYear, +y + 3); k >= Math.max(+y - 3, 1950); k--) if (String(k) !== y && byYear[k]) near.push(String(k));
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/browse">Browse</a> › ' + y + '</nav><h1>Indian movies of ' + y + '</h1><p>' + esc(desc) + '</p><ul>' + list.map(titleLi).join('') + '</ul>' +
      (near.length ? '<h2>Other years</h2><ul>' + near.map(k => '<li><a href="/year/' + k + '">' + k + '</a> <span class="note">' + byYear[k].length + '</span></li>').join('') + '</ul>' : '');
    writeHub('year/' + y + '.html', { title: 'Indian Movies of ' + y + ' | MoodnFlix', description: clip(desc, 158), canonical: '/year/' + y, ogPath: '/year/' + y, route: 'year', body,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: 'Browse', item: SITE + '/browse' }, { '@type': 'ListItem', position: 3, name: y, item: SITE + '/year/' + y }] }] });
    sitemap.push({ loc: '/year/' + y, pri: +y >= thisYear - 9 ? '0.7' : '0.5' });
  }

  // The admin's own categories: /category/<slug>, titles in the admin's order (Admin › Home page › Categories).
  // A page with fewer than CAT_MIN published titles is kept out of Google (noindex, not in the sitemap) until it grows.
  const CAT_MIN = 4, pubById = new Map(movies.map(m => [m.id, m]));
  for (const id of Object.keys(data.layout.cats)) {
    const c = data.layout.cats[id], list = c.titles.map(t => pubById.get(t)).filter(Boolean), url = '/category/' + c.slug;
    const desc = c.intro || (c.name + ': ' + list.length + ' Indian movie' + (list.length === 1 ? '' : 's') + ' and series picked by MoodnFlix' + (list.length ? ', including ' + list.slice(0, 3).map(m => m.data.title).join(', ') : '') + '.');
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › ' + esc(c.name) + '</nav><h1>' + esc(c.name) + '</h1><p>' + esc(desc) + '</p>' + (list.length ? '<ol>' + list.map(titleLi).join('') + '</ol>' : '<p>No titles here yet.</p>');
    const indexed = list.length >= CAT_MIN;
    writeHub('category/' + c.slug + '.html', { title: (c.name + ' | MoodnFlix').length <= 60 ? c.name + ' | MoodnFlix' : clip(c.name, 60), description: clip(desc, 158), canonical: url, ogPath: url, route: 'category', body,
      robots: indexed ? undefined : 'noindex,follow',
      jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: c.name, item: SITE + url }] },
        { '@context': 'https://schema.org', '@type': 'ItemList', name: c.name, numberOfItems: list.length, itemListElement: list.slice(0, 100).map((m, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + movieUrl(m) })) }] });
    if (indexed) sitemap.push({ loc: url, lastmod: pageDate(url, c.name + '\n' + desc + '\n' + body), pri: '0.6' });
  }

  // Language landing pages (same paths as app/main.js parseLanding):
  //   /hindi-movies, /hindi-movies-2026, /hindi-movies-in-theatres, /new-hindi-movies-on-ott, /upcoming-hindi-movies, /hindi-web-series
  // A language gets film pages once it has 5 films, a series page once it has 5 series, and a year page for each year with
  // 5+ films. "In theatres", "on OTT" and "upcoming" pages exist for languages with 50+ titles so their addresses stay put;
  // while one lists fewer than 3 titles it is kept out of Google.
  let nLangNoindex = 0;
  {
    const MONTHS_L = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const now = new Date(), monYr = MONTHS_L[now.getMonth()] + ' ' + now.getFullYear();
    const langsOfM = m => LG.orig(m.data);
    const lslug = l => l.toLowerCase().replace(/[^a-z]+/g, '');
    const byLang = {};
    movies.forEach(m => { langsOfM(m).forEach(l => { if (!/^[A-Za-z]+$/.test(l)) return; (byLang[l] = byLang[l] || []).push(m); }); });
    const pagesFor = {}, allPages = [];
    const add = (l, o) => { (pagesFor[l] = pagesFor[l] || []).push(o); allPages.push(o); };
    Object.keys(byLang).sort((a, b) => byLang[b].length - byLang[a].length).forEach(l => {
      const all = byLang[l], films = all.filter(m => !isTv(m.data)), series = all.filter(m => isTv(m.data)), s = lslug(l);
      if (films.length >= 5) {
        add(l, { path: '/' + s + '-movies', list: films.slice().sort(newest), h1: l + ' movies', title: l + ' Movies – Reviews, Verdicts & Where to Watch',
          intro: films.length + ' ' + l + ' films on MoodnFlix, newest first: what is in theatres, what is streaming and what is coming, with a verdict on whether each is worth watching.' });
        const ys = {}; films.forEach(m => { const y = String(m.data.releaseDate || '').slice(0, 4); if (/^\d{4}$/.test(y)) (ys[y] = ys[y] || []).push(m); });
        Object.keys(ys).filter(y => ys[y].length >= 5).sort().reverse().forEach(y => {
          const fut = +y > now.getFullYear();
          add(l, { path: '/' + s + '-movies-' + y, list: ys[y].slice().sort(fut ? soonest : newest), h1: l + ' movies of ' + y, year: y,
            title: l + ' Movies ' + y + (fut ? ' – Release Dates & Cast' : ' – Reviews, Verdicts & OTT'),
            intro: ys[y].length + ' ' + l + ' films ' + (fut ? 'due in ' : 'released in ') + y + ', with cast, release dates, where to watch them and audience verdicts.' });
        });
      }
      if (all.length >= 50) {
        const th = pinFirst(films.filter(m => sectionOf(m) === 'In theatres').sort(newest), data.rows.theatres), ott = pinFirst(films.filter(m => sectionOf(m) === 'On OTT').sort(newest), data.rows.ott), up = pinFirst(films.filter(m => sectionOf(m) === 'Coming soon' && datedSoon(m)).sort(soonest), data.rows.coming);
        add(l, { path: '/' + s + '-movies-in-theatres', list: th, h1: l + ' movies in theatres', title: l + ' Movies in Theatres Now (' + monYr + ')', status: true,
          intro: th.length ? th.length + ' ' + l + ' film' + (th.length === 1 ? ' is' : 's are') + ' showing in theatres this week. Check the verdict before you book.' : 'No ' + l + ' films are in theatres on MoodnFlix right now.' });
        add(l, { path: '/new-' + s + '-movies-on-ott', list: ott, h1: 'New ' + l + ' movies on OTT', title: 'New ' + l + ' Movies on OTT (' + monYr + ')', status: true,
          intro: ott.length ? ott.length + ' recent ' + l + ' film' + (ott.length === 1 ? '' : 's') + ' now streaming, with the platform each one is on and whether it is worth a watch.' : 'No new ' + l + ' films on OTT on MoodnFlix right now.' });
        add(l, { path: '/upcoming-' + s + '-movies', list: up, h1: 'Upcoming ' + l + ' movies', title: 'Upcoming ' + l + ' Movies (' + now.getFullYear() + ') – Release Dates', status: true,
          intro: up.length ? up.length + ' upcoming ' + l + ' film' + (up.length === 1 ? '' : 's') + (data.rows.coming.length ? '' : ', soonest first') + ', with release dates, cast and trailers.' : 'No upcoming ' + l + ' films on MoodnFlix right now.' });
      }
      if (series.length >= 5) add(l, { path: '/' + s + '-web-series', list: series.slice().sort(newest), h1: l + ' web series and TV shows', title: l + ' Web Series & TV Shows – Reviews & Where to Watch',
        intro: series.length + ' ' + l + ' web series and TV shows, newest first, with where to watch them and audience verdicts.' });
    });
    // Combination pages, the ones chosen in the landing-page plan (Sheet "MoodnFlix: proposed new landing pages"):
    // language + genre (/hindi-drama-movies), language + decade (/hindi-movies-2010s) and Netflix + language (/netflix-tamil-movies).
    // Each needs COMBO_MIN films; the usual rule then keeps it out of Google until 3 of its titles have substance.
    {
      const COMBO_MIN = 12;
      const GENRE_PLAN = { Hindi: ['Drama', 'Action', 'Comedy', 'Romance', 'Thriller', 'Horror'], Tamil: ['Drama', 'Action', 'Comedy', 'Thriller', 'Romance'], Telugu: ['Drama', 'Action', 'Comedy', 'Romance', 'Thriller'], Malayalam: ['Drama', 'Thriller', 'Comedy', 'Action'], Kannada: ['Drama'], English: ['Comedy'] };
      const DECADE_PLAN = { Hindi: [2010, 2000, 1990, 2020, 1980, 1970], Tamil: [2010, 2000, 1980, 2020, 1970, 1990], Telugu: [2010, 2000, 2020], Malayalam: [2020, 2010] };
      const NETFLIX_PLAN = ['Telugu', 'Tamil'];
      const onNetflix = m => { const p = String(m.data.platform || ''); return p ? /netflix/i.test(p) : (m.data.watch || []).some(w => w && /netflix/i.test(String(w.platform || '')) && (!w.kind || /^(subscription|free)/i.test(String(w.kind)))); };
      const filmsOf = l => (byLang[l] || []).filter(m => !isTv(m.data));
      Object.keys(GENRE_PLAN).forEach(l => GENRE_PLAN[l].forEach(g => {
        const list = filmsOf(l).filter(m => GEN.tops(m.data.genre).includes(g)).sort(newest); if (list.length < COMBO_MIN) return;
        const gl = g.toLowerCase();
        add(l, { path: '/' + lslug(l) + '-' + gl + '-movies', list, combo: 'genre', h1: l + ' ' + gl + ' movies', title: l + ' ' + g + ' Movies – Reviews, Verdicts & Where to Watch',
          intro: list.length + ' ' + l + ' ' + gl + ' films on MoodnFlix, newest first, with where to watch them and a verdict on whether each is worth your time.' });
      }));
      Object.keys(DECADE_PLAN).forEach(l => DECADE_PLAN[l].forEach(dc => {
        const list = filmsOf(l).filter(m => { const y = +String(m.data.releaseDate || '').slice(0, 4); return y >= dc && y <= dc + 9; }).sort(newest); if (list.length < COMBO_MIN) return;
        add(l, { path: '/' + lslug(l) + '-movies-' + dc + 's', list, combo: 'decade', h1: l + ' movies of the ' + dc + 's', title: l + ' Movies of the ' + dc + 's – Best Films, Reviews & Verdicts',
          intro: list.length + ' ' + l + ' films from the ' + dc + 's, newest first, with cast, where to watch them and audience verdicts.' });
      }));
      NETFLIX_PLAN.forEach(l => {
        const list = filmsOf(l).filter(onNetflix).sort(newest); if (list.length < COMBO_MIN) return;
        add(l, { path: '/netflix-' + lslug(l) + '-movies', list, combo: 'ott', h1: l + ' movies on Netflix', title: l + ' Movies on Netflix – Reviews & Verdicts',
          intro: list.length + ' ' + l + ' films streaming on Netflix, newest first, with a verdict on whether each is worth watching.' });
      });
    }
    // One page per streaming service across every language (the Sheet's "OTT platform" rows chosen to build): /netflix-movies and so on.
    // Same matching as the app's Streaming-on filter: the title's platform, or a subscription / free Where-to-watch entry.
    {
      const PLAT_PLAN = [['netflix', 'Netflix', /netflix/i], ['prime-video', 'Amazon Prime Video', /prime video|amazon prime/i], ['jiohotstar', 'JioHotstar', /hotstar|jiocinema|voot|star ?plus|star bharat|star vijay|colors|\bmtv\b|disney|asianet|nickelodeon/i], ['zee5', 'ZEE5', /zee|&\s*tv/i]];
      const onPlat = (re, d) => re.test(String(d.platform || '')) || (d.watch || []).some(w => w && re.test(String(w.platform || '')) && (!w.kind || /^(subscription|free)/i.test(String(w.kind))));
      PLAT_PLAN.forEach(([slug, name, re]) => {
        const list = movies.filter(m => !isTv(m.data) && onPlat(re, m.data)).sort(newest); if (list.length < 12) return;
        add('All', { path: '/' + slug + '-movies', list, combo: 'ott', h1: 'Indian movies on ' + name, title: 'Indian Movies on ' + name + ' – Reviews & Verdicts',
          intro: list.length + ' Indian films streaming on ' + name + ', newest first, with a verdict on whether each is worth watching.' });
      });
    }
    // Dubbed pages: films dubbed into a language (not made in it), for a language with DUB_MIN+ of them.
    {
      const dubBy = {};
      movies.forEach(m => { if (isTv(m.data)) return; LG.parse(m.data).dubbed.forEach(l => { if (!/^[A-Za-z]+$/.test(l)) return; (dubBy[l] = dubBy[l] || []).push(m); }); });
      Object.keys(dubBy).filter(l => dubBy[l].length >= DUB_MIN).sort((a, b) => dubBy[b].length - dubBy[a].length).forEach(l => {
        const films = dubBy[l].slice().sort(newest);
        add(l, { path: '/' + lslug(l) + '-dubbed-movies', list: films, h1: l + ' dubbed movies', title: l + ' Dubbed Movies – Reviews, Verdicts & Where to Watch',
          intro: films.length + ' films dubbed in ' + l + ', newest first: which ones to watch, where they stream and what viewers think, with a verdict on each.' });
      });
    }
    // A page is kept out of Google while it links to fewer than 3 titles with substance (the rest are listed as plain
    // text); pages only link to language pages that are in Google.
    // Held back from Google on purpose, for now (small old-decade pages): still reachable, noindex,follow, not in the sitemap.
    const HELD_BACK = new Set(['/hindi-movies-1970s', '/hindi-movies-1980s', '/hindi-movies-1990s']);
    allPages.forEach(o => { o.lang = Object.keys(pagesFor).find(k => pagesFor[k].includes(o)); o.indexed = !HELD_BACK.has(o.path) && o.list.filter(m => !thinT(Object.assign({ __id: m.id }, m.data))).length >= 3; });
    for (const o of allPages) {
      const lang = o.lang, mine = pagesFor[lang].filter(x => x !== o && x.indexed);
      const sibs = mine.filter(x => !x.year && !x.combo), years = mine.filter(x => x.year).slice(0, 12), byGen = mine.filter(x => x.combo === 'genre'), byDec = mine.filter(x => x.combo === 'decade'), byOtt = mine.filter(x => x.combo === 'ott');
      const same = allPages.filter(x => x !== o && x.indexed && x.path.replace(lslug(x.lang), '') === o.path.replace(lslug(lang), ''));
      const desc = clip(o.intro, 158), robots = o.indexed ? '' : 'noindex,follow';
      pageWhy.set(o.path, o.indexed ? 'Links to 3+ titles with substance' : HELD_BACK.has(o.path) ? 'Held back for now' : 'Links to fewer than 3 titles with substance');
      if (robots) nLangNoindex++;
      let body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/browse">Browse</a> › ' + esc(o.h1.charAt(0).toUpperCase() + o.h1.slice(1)) + '</nav><h1>' + esc(o.h1.charAt(0).toUpperCase() + o.h1.slice(1)) + '</h1><p>' + esc(o.intro) + '</p>';
      body += o.list.length ? '<ul>' + o.list.map(titleLi).join('') + '</ul>' : '';
      if (sibs.length) body += '<h2>More ' + esc(lang) + '</h2><ul>' + sibs.map(x => '<li><a href="' + x.path + '">' + esc(x.h1.charAt(0).toUpperCase() + x.h1.slice(1)) + '</a></li>').join('') + '</ul>';
      if (years.length) body += '<h2>' + esc(lang) + ' movies by year</h2><ul>' + years.map(x => '<li><a href="' + x.path + '">' + x.year + '</a> <span class="note">' + x.list.length + '</span></li>').join('') + '</ul>';
      if (byGen.length) body += '<h2>' + esc(lang) + ' movies by genre</h2><ul>' + byGen.map(x => '<li><a href="' + x.path + '">' + esc(x.h1.charAt(0).toUpperCase() + x.h1.slice(1)) + '</a> <span class="note">' + x.list.length + '</span></li>').join('') + '</ul>';
      if (byDec.length) body += '<h2>' + esc(lang) + ' movies by decade</h2><ul>' + byDec.map(x => '<li><a href="' + x.path + '">' + esc(x.h1.charAt(0).toUpperCase() + x.h1.slice(1)) + '</a> <span class="note">' + x.list.length + '</span></li>').join('') + '</ul>';
      if (byOtt.length) body += '<h2>' + (lang === 'All' ? 'Indian' : esc(lang)) + ' movies on streaming</h2><ul>' + byOtt.map(x => '<li><a href="' + x.path + '">' + esc(x.h1.charAt(0).toUpperCase() + x.h1.slice(1)) + '</a> <span class="note">' + x.list.length + '</span></li>').join('') + '</ul>';
      if (same.length) body += '<h2>Other languages</h2><ul>' + same.map(x => '<li><a href="' + x.path + '">' + esc(x.h1.charAt(0).toUpperCase() + x.h1.slice(1)) + '</a></li>').join('') + '</ul>';
      const title = o.title.length <= 60 && (o.title + ' | MoodnFlix').length > 60 ? o.title : o.title.length <= 48 ? o.title + ' | MoodnFlix' : o.title;
      writeHub(o.path.slice(1) + '.html', { title, description: desc, canonical: o.path, ogPath: o.path, route: 'browse', body, robots,
        jsonld: [crumbLd(['Home', '/'], ['Browse', '/browse'], [o.h1, o.path]), listLd(o.h1, o.list.filter(m => !thinT(Object.assign({ __id: m.id }, m.data))).map(movieUrl))] });
      if (!robots) sitemap.push({ loc: o.path, lastmod: pageDate(o.path, title + '\n' + desc + '\n' + body), pri: '0.8' });
    }
    LANG_PAGES.push(...allPages.map(o => o.path));
    console.log('[seo] language pages: ' + allPages.length + ', in Google ' + (allPages.length - nLangNoindex) + ' (' + Object.keys(pagesFor).map(k => k + ' ' + pagesFor[k].length).join(', ') + ')');
  }

  // People
  const peopleBody = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › People</nav><h1>Indian actors and filmmakers</h1><p>' + hubPeople.length +
    ' actors, directors and crew, busiest first.</p><ul>' + hubPeople.map(personLi).join('') + '</ul>';
  writeHub('people.html', { title: 'Indian Actors & Filmmakers | MoodnFlix', description: 'Filmographies of ' + hubPeople.length + ' Indian actors, directors and crew, with every movie and show they worked on.', canonical: '/people', ogPath: '/people', route: 'people', body: peopleBody,
    jsonld: [crumbLd(['Home', '/'], ['People', '/people']), listLd('Indian actors and filmmakers', hubPeople.map(k => '/person/' + k))] });

  // ----- News (/news) and the product blog (/blog): one page per published story or post, and a hub for each -----
  // Both live in Firestore "news"; blog posts have kind "blog".
  const newsSorted = newsPosts.slice().sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
  const postKind = p => p.kind === 'blog' ? 'blog' : 'news';
  {
    const KINDS = {
      news: { base: '/news', label: 'News', what: 'story', more: 'More news', ld: 'NewsArticle', by: 'By MoodnFlix', hubTitle: 'Indian Movie & OTT News | MoodnFlix',
        hubDesc: 'Release dates, OTT premieres and news on Bollywood and regional Indian films and series, written by the MoodnFlix team.',
        lead: 'Release dates, streaming premieres and what’s new in Indian cinema and series, written by the MoodnFlix team.', none: 'No stories yet. Check back soon.' },
      blog: { base: '/blog', label: 'Blog', what: 'post', more: 'More from the blog', ld: 'BlogPosting', by: 'By the MoodnFlix team', hubTitle: 'MoodnFlix Blog: Product News & Updates',
        hubDesc: 'What’s new on MoodnFlix, how verdicts and scores work, and what the team is building next.',
        lead: 'What’s new on MoodnFlix, how it works and what we’re building next, from the MoodnFlix team.', none: 'No posts yet. Check back soon.' }
    };
    const byId = new Map(movies.map(m => [m.id, m]));
    const titlesOf = p => (Array.isArray(p.titles) ? p.titles : []).map(id => byId.get(id)).filter(Boolean);
    const coverOf = (p, w) => { const u = safeUrl(p.coverUrl); if (u) return cld(u, w); const m = titlesOf(p)[0]; const b = m && (safeUrl(m.data.bannerUrl) || safeUrl(m.data.posterUrl)); return b ? cld(b, w) : ''; };
    const day = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(0, 10) : '';
    for (const [kind, K] of Object.entries(KINDS)) {
      const posts = newsSorted.filter(p => postKind(p) === kind);
      const li = p => '<li><a href="' + K.base + '/' + esc(p.slug) + '">' + esc(p.title) + '</a>' + (day(p.publishedAt) ? '<span class="note"> · ' + fmtDate(day(p.publishedAt)) + '</span>' : '') + (p.summary ? '<br><span class="note">' + esc(p.summary) + '</span>' : '') + '</li>';
      for (const p of posts) {
        const url = K.base + '/' + p.slug, cover = coverOf(p, 1280), ts = titlesOf(p), more = posts.filter(x => x !== p).slice(0, 4);
        const authorName = kind === 'news' ? (String(p.author || '').trim().slice(0, 80) || 'Subhadeep Mondal') : '', by = authorName ? 'By ' + authorName : K.by;
        // People linked in the story text, [name](/person/slug), first 16 in order. Same rule as app/main.js newsPeople.
        const pItems = []; { const seen = new Set(); for (const m of ts) { const names = (m.data.cast || []).slice(0, 12).map(c => c && c.name).concat(String(m.data.director || '').split(/,| and /).map(n => n.trim())); for (const n of names) { const k = n && personSlug(n), st = k && people[k]; if (!k || seen.has(k) || n.split(/\s+/).length < 2 || !st || !(st.bio || safeUrl(st.photoUrl))) continue; seen.add(k); pItems.push({ name: n, url: '/person/' + k }); } } }
        const storyTxt = newsAutoLink(p.body, ts.map(m => ({ name: m.data.title, url: movieUrl(m) })).concat(pItems));
        const ppl = []; { const seen = new Set(); for (const m of storyTxt.matchAll(/\[([^\]]+)\]\(\/person\/([a-z0-9-]+)\)/g)) { if (ppl.length >= 16) break; if (!seen.has(m[2])) { seen.add(m[2]); ppl.push({ name: m[1], slug: m[2] }); } } }
        // Share row (round icons: WhatsApp, X, Facebook, LinkedIn), shown under the byline and above "In this story". Same links as app/main.js newsShare.
        const shareHtml = where => { const u = encodeURIComponent(SITE + url), t = encodeURIComponent(p.title), SV = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">',
            P = { tg: '<path d="M21 4L3 11l6 2.2L11 20l3.2-4.6L19 19z"/><path d="M9 13.2L21 4"/>', lk: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>', wa: '<path d="M3.5 20.5l1.3-4.3A8.5 8.5 0 1 1 8 19.3z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .8c-1-.4-1.9-1.3-2.3-2.3l.8-1-1-2z"/>', x: '<path d="M4 4l16 16M20 4L4 20"/>', fb: '<path d="M14.5 21v-8h2.7l.5-3.2h-3.2V7.8c0-.9.4-1.6 1.7-1.6h1.6V3.4c-.3 0-1.3-.2-2.4-.2-2.5 0-4.1 1.5-4.1 4.2v2.4H8.5V13h2.8v8z"/>' },
            a = (label, href, inner, text) => '<a class="lse-shb" href="' + esc(href) + '" target="_blank" rel="noopener" aria-label="' + label + ': share this ' + K.what + '">' + (text || SV + inner + '</svg>') + '</a>';
          return '<div class="nwshare nwshare-' + where + ' lse-sh2" role="group" aria-label="Share this ' + K.what + '"><span class="nwshare-l">Share</span>' + a('WhatsApp', 'https://wa.me/?text=' + t + '%20' + u, P.wa) + a('X', 'https://twitter.com/intent/tweet?text=' + t + '&url=' + u, P.x) + a('Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + u, P.fb) + a('LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/?url=' + u, '', 'in') + a('Telegram', 'https://t.me/share/url?url=' + u + '&text=' + t, P.tg) + '<button type="button" class="lse-shb lse-shc" data-copy="' + esc(SITE + url) + '" aria-label="Copy link">' + SV + P.lk + '</svg>Copy link</button></div>'; };
        const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="' + K.base + '">' + K.label + '</a></nav>' +
          '<h1>' + esc(p.title) + '</h1>' + (p.summary ? '<p class="nwdek">' + esc(p.summary) + '</p>' : '') +
          '<p class="note">' + esc(by) + (day(p.publishedAt) ? ' · <time datetime="' + day(p.publishedAt) + '">' + fmtDate(day(p.publishedAt)) + '</time>' : '') + '</p>' + shareHtml('top') +
          (cover ? '<img class="nwcover" src="' + esc(cover) + '" alt="' + esc(p.coverAlt || '') + '" width="1280" height="720" fetchpriority="high">' : '') +
          '<div class="nwbody">' + newsHtml(storyTxt) + '</div>' + shareHtml('mid') +
          (ts.length || ppl.length ? '<h2>' + (ts.length === 1 || ppl.length ? 'In this ' : 'Titles in this ') + K.what + '</h2>' : '') +
          (ts.length ? '<ul>' + ts.map(m => '<li><a href="' + movieUrl(m) + '">' + esc(m.data.title) + '</a>' + (year(m.data) ? ' (' + year(m.data) + ')' : '') + '</li>').join('') + '</ul>' : '') +
          (ppl.length ? '<h3>People</h3><ul>' + ppl.map(x => '<li><a href="/person/' + esc(x.slug) + '">' + esc(x.name) + '</a></li>').join('') + '</ul>' : '') +
          (more.length ? '<h2>' + K.more + '</h2><ul class="nwlist">' + more.map(li).join('') + '</ul>' : '');
        const description = clip(p.summary || String(p.body || '').replace(/[#*>\[\]()-]/g, ' '), 158);
        const node = { '@context': 'https://schema.org', '@type': K.ld, headline: clip(p.title, 110), description, url: SITE + url, mainEntityOfPage: SITE + url,
          datePublished: p.publishedAt || undefined, dateModified: p.updatedAt || p.publishedAt || undefined, image: [cover || SITE + OG_DEFAULT],
          author: authorName ? { '@type': 'Person', name: authorName, url: SITE + '/about' } : { '@type': 'Organization', name: 'MoodnFlix', url: SITE + '/' }, publisher: { '@type': 'Organization', name: 'MoodnFlix', url: SITE + '/', logo: { '@type': 'ImageObject', url: SITE + '/icon-512.png' } },
          about: ts.length ? ts.map(m => { const im = safeUrl(m.data.posterUrl) || safeUrl(m.data.bannerUrl); const dirs = String(m.data.director || '').split(/,| and /).map(n => n.trim()).filter(Boolean); return im ? { '@type': isTv(m.data) ? 'TVSeries' : 'Movie', name: m.data.title, url: SITE + movieUrl(m), image: cld(im, 600), dateCreated: /^\d{4}-\d{2}-\d{2}$/.test(m.data.releaseDate || '') ? m.data.releaseDate : undefined, director: dirs.length ? dirs.map(n => ({ '@type': 'Person', name: n })) : undefined } : { '@type': 'CreativeWork', name: m.data.title, url: SITE + movieUrl(m) }; }) : undefined };
        write(url.slice(1) + '.html', page(shell, { title: (p.title + ' | MoodnFlix').length <= 60 ? p.title + ' | MoodnFlix' : clip(p.title, 65), description, canonical: url, ogType: 'article', image: cover || null, wide: true, route: 'news', body,
          jsonld: [node, crumbLd(['Home', '/'], [K.label, K.base], [clip(p.title, 60), url])] }));
        sitemap.push({ loc: url, lastmod: day(p.updatedAt) || day(p.publishedAt), pri: kind === 'news' ? '0.7' : '0.5' });
      }
      const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › ' + K.label + '</nav><h1>' + K.label + '</h1>' +
        '<p>' + K.lead + '</p>' + (posts.length ? '<ul class="nwlist">' + posts.map(li).join('') + '</ul>' : '<p class="note">' + K.none + '</p>');
      writeHub(K.base.slice(1) + '.html', { title: K.hubTitle, description: K.hubDesc, canonical: K.base, ogPath: K.base, route: 'news', body,
        robots: posts.length ? undefined : 'noindex,follow',
        jsonld: [crumbLd(['Home', '/'], [K.label, K.base])].concat(posts.length ? [listLd('MoodnFlix ' + K.label.toLowerCase(), posts.map(p => K.base + '/' + p.slug))] : []) });
      if (posts.length) sitemap.push({ loc: K.base, pri: kind === 'news' ? '0.6' : '0.4' });
      console.log(`[seo] ${kind}: ${posts.length} published`);
    }
    write('news-data.json', JSON.stringify(newsSorted));
  }

  // ----- Lists (/lists, /lists/<slug>): curated lists written in Admin > Lists (Firestore "news", kind "list") -----
  // Each item is a title id and a short note in our own words. A list page is in Google once it links to 5+ titles with
  // substance; unpublished or deleted titles drop out. Verdicts show only past MIN_VERDICTS, as on title pages.
  {
    const byId = new Map(movies.map(m => [m.id, m]));
    const day = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(0, 10) : '';
    const lists = listPosts.filter(p => p.slug && p.title && /^[a-z0-9-]+$/.test(p.slug)).sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
    const itemsOf = p => (Array.isArray(p.items) ? p.items : []).map(x => ({ m: byId.get(x && x.id), note: String((x && x.note) || '').trim() })).filter(x => x.m);
    const whereOf = d => {
      if (!isTv(d) && (d.releaseDate ? d.releaseDate > TODAY : d.section === 'Coming soon')) return /^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate || '') ? 'In theatres ' + fmtDate(d.releaseDate) : 'Coming soon';
      if (d.section === 'In theatres') return 'In theatres now';
      return String(d.platform || '').trim() ? 'On ' + String(d.platform).split('/').map(x => x.trim()).filter(Boolean).join(', ') : '';
    };
    const liOf = (x, i) => { const d = x.m.data, sc = score(x.m.id);
      return '<li><h2>' + (i + 1) + '. ' + tLink(x.m) + '</h2><p class="note">' + esc([isTv(d) ? 'TV · ' + tvYears(d) : year(d), LG.label(d), d.genre, whereOf(d)].filter(Boolean).join(' · ')) + '</p>' +
        (x.note ? '<p>' + newsInlineHtml(x.note) + '</p>' : '') + (sc.tot >= MIN_VERDICTS ? '<p class="note">MoodnFlix: ' + sc.pct + '% say watch it (' + sc.tot + ' verdicts)</p>' : '') + '</li>'; };
    for (const p of lists) {
      const url = '/lists/' + p.slug, items = itemsOf(p);
      const rich = items.filter(x => !thinT(Object.assign({ __id: x.m.id }, x.m.data))).length, indexed = rich >= 5;
      const others = lists.filter(x => x !== p).slice(0, 6);
      const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/lists">Lists</a></nav><h1>' + esc(p.title) + '</h1>' +
        (p.summary ? '<p class="nwdek">' + esc(p.summary) + '</p>' : '') +
        '<p class="note">By MoodnFlix' + (day(p.updatedAt || p.publishedAt) ? ' · Updated <time datetime="' + day(p.updatedAt || p.publishedAt) + '">' + fmtDate(day(p.updatedAt || p.publishedAt)) + '</time>' : '') + ' · ' + items.length + ' title' + (items.length === 1 ? '' : 's') + '</p>' +
        (p.body ? '<div class="nwbody">' + newsHtml(p.body) + '</div>' : '') +
        '<ol class="lsl">' + items.map(liOf).join('') + '</ol>' +
        (others.length ? '<h2>More lists</h2><ul class="nwlist">' + others.map(x => '<li><a href="/lists/' + esc(x.slug) + '">' + esc(x.title) + '</a></li>').join('') + '</ul>' : '');
      const description = clip(p.summary || items.slice(0, 4).map(x => x.m.data.title).join(', '), 158);
      const node = { '@context': 'https://schema.org', '@type': 'ItemList', name: p.title, description, url: SITE + url, numberOfItems: items.length,
        itemListOrder: 'https://schema.org/ItemListOrderAscending',
        itemListElement: items.map((x, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + movieUrl(x.m), name: x.m.data.title })) };
      write(url.slice(1) + '.html', page(shell, { title: (p.title + ' | MoodnFlix').length <= 60 ? p.title + ' | MoodnFlix' : clip(p.title, 65), description, canonical: url, ogType: 'article', image: null, wide: true, route: 'lists', body,
        robots: indexed ? undefined : 'noindex,follow', jsonld: [node, crumbLd(['Home', '/'], ['Lists', '/lists'], [clip(p.title, 60), url])] }));
      if (indexed) sitemap.push({ loc: url, lastmod: day(p.updatedAt) || day(p.publishedAt), pri: '0.7' });
    }
    const hubBody = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Lists</nav><h1>Lists</h1>' +
      '<p>Hand-picked lists of Indian films and series: what to stream by language, genre and platform, written by the MoodnFlix team.</p>' +
      (lists.length ? '<ul class="nwlist">' + lists.map(p => '<li><a href="/lists/' + esc(p.slug) + '">' + esc(p.title) + '</a> <span class="note cnt">· ' + itemsOf(p).length + ' titles</span>' + (p.summary ? '<br><span class="note">' + esc(p.summary) + '</span>' : '') + '</li>').join('') + '</ul>' : '<p class="note">No lists yet. Check back soon.</p>');
    writeHub('lists.html', { title: 'Movie Lists: What to Watch by Language & OTT | MoodnFlix', description: 'Hand-picked lists of Indian films and series to stream, by language, genre and platform, from the MoodnFlix team.',
      canonical: '/lists', ogPath: '/lists', route: 'lists', body: hubBody, robots: lists.length ? undefined : 'noindex,follow',
      jsonld: [crumbLd(['Home', '/'], ['Lists', '/lists'])].concat(lists.length ? [listLd('MoodnFlix lists', lists.map(p => '/lists/' + p.slug))] : []) });
    if (lists.length) sitemap.push({ loc: '/lists', pri: '0.6' });
    write('lists-data.json', JSON.stringify(lists));
    console.log(`[seo] lists: ${lists.length} published`);
  }

  // ----- About / how scores work -----
  {
    const t = VERD.theatre, o = VERD.ott;
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › About</nav>' +
      '<h1>About MoodnFlix and how scores work</h1>' +
      '<p>MoodnFlix is an independent site, built in India, for people who watch films and series in more than one Indian language. It answers one practical question about every title: is it worth the trip to the theatre, worth streaming at home, or worth skipping? The catalogue covers ' + movies.length + ' Bollywood and regional titles in Hindi, Tamil, Telugu, Malayalam, Kannada, Bengali, Marathi and more, with pages for ' + nPeople + ' actors and filmmakers.</p>' +
      '<h2>Verdicts</h2>' +
      '<p>Anyone signed in with a Google account can give a verdict once a title is out. Each person has one verdict per title and can change or remove it at any time. There are three choices for every title: <b>' + esc(t[0][1]) + '</b>, <b>' + esc(t[1][1]) + '</b> or <b>' + esc(t[2][1]) + '</b> (' + esc(t[2][2].toLowerCase()) + ').</p>' +
      '<p>For a film in theatres, the mix also gives a suggestion: mostly ' + esc(t[0][1]) + ' means watch it in theatres, mostly ' + esc(t[1][1]) + ' means wait for OTT, mostly ' + esc(t[2][1]) + ' means skip it.</p>' +
      '<p>Verdicts for upcoming films open on their release date, so a score only reflects people who could have seen the film.</p>' +
      '<h2>How the score is worked out</h2>' +
      '<p>A title’s score is the share of its verdicts that recommend watching it at all: the first two choices count as positive, Meh counts as negative. If 80 people give a verdict and 60 of them pick ' + esc(t[0][1]) + ' or ' + esc(t[1][1]) + ', the score is 75%. Below the score you can see how the verdicts split across all three choices, so a 75% made mostly of “' + esc(t[1][1]) + '” reads differently from one made mostly of “' + esc(t[0][1]) + '”.</p>' +
      '<p>Every verdict counts the same. There are no critic weightings, no paid placements and no hidden adjustments, and nobody at MoodnFlix edits or removes verdicts to change a score. A score appears in search results only once a title has at least ' + MIN_VERDICTS + ' verdicts.</p>' +
      '<h2>Peer Score</h2>' +
      '<p>You can follow people whose taste you trust. On every title, the Peer Score shows the same percentage worked out only from the people you follow. It appears once at least three of them have given a verdict.</p>' +
      '<h2>Reviews</h2>' +
      '<p>Alongside a verdict, anyone signed in can write a review of up to 2,000 characters, and mark it as containing spoilers so it stays hidden until a reader chooses to open it. Reviews are public and shown with the writer’s name. You can edit or delete your own review at any time.</p>' +
      '<p>Reviews must be about the title. Reviews that are abusive, hateful, spam, copied from elsewhere or that reveal spoilers without the spoiler mark are removed.</p>' +
      '<h2>Where the information comes from</h2>' +
      '<p>Titles, release dates, cast and crew are compiled by the MoodnFlix team from public release information, with many older film facts (release dates, languages, cast, crew and IMDb links) drawn from <a href="https://www.wikidata.org/" rel="noopener">Wikidata</a>, which is free to reuse (CC0). Story summaries are written by the team in our own words. TV show details and images marked as coming from TVmaze are from <a href="https://www.tvmaze.com/" rel="noopener">TVmaze</a>, licensed under <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noopener license">CC BY-SA 4.0</a>. Posters are shown only with the permission of the film’s producer or distributor, or under a licence that allows it. Trailers, teasers and songs are linked only from the official channels of the studios, music labels and streaming services that published them, and play on MoodnFlix without leaving the site.</p>' +
      '<p><a href="/browse">Browse all titles</a> · <a href="/people">Actors and filmmakers</a> · <a href="/trailers">Latest trailers</a></p>';
    writeHub('about.html', { title: 'About MoodnFlix & How Scores Work', description: 'How MoodnFlix verdicts become a score: one verdict per person, the share that say watch it, Peer Score from people you follow, and the rules for reviews.', canonical: '/about', ogPath: '/about', route: 'about', body,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'AboutPage', name: 'About MoodnFlix and how scores work', url: SITE + '/about', about: { '@type': 'Organization', name: 'MoodnFlix', url: SITE + '/' } },
        { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: 'About', item: SITE + '/about' }] }] });
    sitemap.push({ loc: '/about', pri: '0.5' });
  }

  // ----- Privacy policy (kept in step with what the site actually does: see firestore.rules, js/firebase-adapter.js) -----
  {
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Privacy</nav>' +
      '<h1>Privacy policy</h1>' +
      '<p class="note">Last updated ' + PRIVACY_UPDATED + '.</p>' +
      '<p>This page explains what MoodnFlix collects, why, who else is involved and what you can ask us to do. MoodnFlix is a small independent site. If anything here is unclear, <a href="/contact">contact us</a>.</p>' +
      '<h2>Browsing without signing in</h2>' +
      '<p>You can read every page without an account. We use Google Analytics and Microsoft Clarity to understand how the site is used: which pages are visited, how people arrive, how they move around a page, and the kind of device, browser and approximate location (city or region, not your exact location). Google Analytics sets its own cookies (named _ga) and Clarity sets its own (_clck, _clsk) in your browser for this. We don’t set advertising cookies. Your browser keeps a few of your choices on your own device (local storage) so the site remembers them next time: your language and city, your streaming apps, your Tonight answers, and the titles you marked “Not for me”. These never leave your device unless you sign in, and you can clear them by clearing your browser’s site data.</p>' +
      '<h2>Signing in</h2>' +
      '<p>Signing in is optional and uses your Google account (or, where offered, your Apple account) through Google Firebase. We receive your name, your email address, your profile photo (Google) and an account ID. We never see your password. Apple may give us a private relay address instead of your real email if you choose to hide it.</p>' +
      '<p>When you’re signed in, we store:</p>' +
      '<ul><li><b>Public:</b> your name and profile photo, your verdicts and your reviews. Anyone can see these, which is how scores and Peer Scores work.</li>' +
      '<li><b>Private, only you can see them:</b> your watchlist, the people you follow, your release reminders, your streaming apps and your “Not for me” list.</li></ul>' +
      '<h2>Messages you send us</h2>' +
      '<p>If you use the <a href="/contact">contact form</a>, we keep what you write, the email address you give and, if you’re signed in, your account ID, so we can reply and find your data if you ask about it. Only the MoodnFlix team can read messages.</p>' +
      '<h2>Searches that find nothing</h2>' +
      '<p>When a search on MoodnFlix finds no title, person or genre, we save the words that were typed, whether it was the main search or Browse, and the time. Nothing else is saved with them: not your account, your IP address or your device. We use them to make search understand more ways of asking for a film. Only the MoodnFlix team can see them, and we delete them within 90 days.</p>' +
      '<h2>Who else is involved</h2>' +
      '<ul><li><b>Google Firebase</b> stores accounts, verdicts, reviews, lists, messages and searches that found nothing, and handles sign-in.</li>' +
      '<li><b>Vercel</b> hosts the site. Like any web host, its servers see your IP address and the pages you request.</li>' +
      '<li><b>Cloudinary</b> serves posters and photos.</li>' +
      '<li><b>Google Analytics</b> measures visits to the site as described above. Google handles this data under its own privacy policy; you can block it with Google’s <a href="https://tools.google.com/dlpage/gaoptout" rel="noopener">opt-out browser add-on</a> or any tracker blocker, and the site works the same.</li>' +
      '<li><b>Microsoft Clarity</b> shows us how people use the pages (where they click and scroll, and anonymised replays of visits) so we can fix confusing screens. It sets its own cookies (_clck, _clsk). Clarity masks what you type in forms, and we don’t run it on our admin pages. Microsoft handles this data under its own <a href="https://privacy.microsoft.com/privacystatement" rel="noopener">privacy statement</a>, and any tracker blocker turns it off without changing how the site works.</li>' +
      '<li><b>YouTube</b> plays trailers and songs. The YouTube player loads only when you press play or open a video’s own page, using YouTube’s privacy-enhanced mode; from then on, YouTube’s own privacy policy applies.</li></ul>' +
      '<p>We don’t sell your information, and we don’t share it with anyone other than the services above, which handle it to run the site.</p>' +
      '<h2>Advertising</h2>' +
      '<p>MoodnFlix shows no ads today. If we add them, we will update this page before they appear, explaining which ad provider is used and the choices you have. Ads would only appear on pages with full title information, not on video pages.</p>' +
      '<h2>Your choices</h2>' +
      '<ul><li>Change or remove any verdict or review at any time on the title’s page.</li>' +
      '<li>Remove titles from your watchlist, reminders and follows at any time.</li>' +
      '<li>Ask us to delete your account and everything stored with it, or to send you a copy, through the <a href="/contact">contact form</a>. Choose “Privacy or my data” as the topic. We aim to do it within 30 days.</li></ul>' +
      '<h2>How long we keep things</h2>' +
      '<p>Your account data stays until you delete it or ask us to. Messages are kept until the matter is dealt with, and no longer than a year. Searches that found nothing are deleted within 90 days.</p>' +
      '<h2>Changes</h2>' +
      '<p>When this policy changes, the date at the top changes too. For significant changes, we’ll say so on the home page.</p>';
    writeHub('privacy.html', { title: 'Privacy Policy | MoodnFlix', description: 'What MoodnFlix collects, why, who else is involved, and how to see, change or delete your information.', canonical: '/privacy', ogPath: '/privacy', route: 'privacy', body,
      jsonld: [crumbLd(['Home', '/'], ['Privacy', '/privacy'])] });
    sitemap.push({ loc: '/privacy', pri: '0.2' });
  }

  // ----- Terms of service (plain-language; kept in step with the About page's rules for verdicts and reviews) -----
  {
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Terms</nav>' +
      '<h1>Terms of service</h1>' +
      '<p class="note">Last updated ' + TERMS_UPDATED + '.</p>' +
      '<p>MoodnFlix is a small independent site. By signing in or using it, you agree to these terms and to our <a href="/privacy">privacy policy</a>. If you don’t agree, please don’t sign in; you can still read the site.</p>' +
      '<h2>Your account</h2>' +
      '<p>You sign in with your Google account (or, where offered, your Apple account). You are responsible for what is done with your account on MoodnFlix. You can ask us to delete it at any time through the <a href="/contact">contact form</a>.</p>' +
      '<h2>What you post</h2>' +
      '<p>Verdicts and reviews you post are public and shown with your name and profile photo. You keep ownership of what you write, and you give MoodnFlix permission to show it on the site for as long as it is posted. You can edit or delete your own verdicts and reviews at any time.</p>' +
      '<p>Post only your own opinion about the title. Reviews that are abusive, hateful, spam, copied from elsewhere, or that reveal spoilers without the spoiler mark can be removed, and accounts that keep posting them can be closed.</p>' +
      '<h2>Using the site</h2>' +
      '<p>Please don’t try to break the site, scrape it in bulk, create several accounts to push a title’s score, or post verdicts you were paid or asked to give. The site is provided as it is, without promises that it will always be available or that every date, cast list or streaming detail is correct. Release and streaming dates change; check with the theatre or the service before you plan around one.</p>' +
      '<h2>Other people’s content</h2>' +
      '<p>Titles, posters, trailers and songs belong to their owners. Posters are shown with permission or under a licence, and trailers and songs play from the official channels that published them. If something of yours is shown and shouldn’t be, <a href="/contact">tell us</a> and we will look at it quickly.</p>' +
      '<h2>Governing law</h2>' +
      '<p>These terms are governed by the laws of India. Any dispute about them or about using MoodnFlix is subject to the courts at Bangalore, India.</p>' +
      '<h2>Changes</h2>' +
      '<p>When these terms change, the date at the top changes too. For significant changes, we’ll say so on the home page. Questions about these terms: <a href="/contact">contact us</a>.</p>';
    writeHub('terms.html', { title: 'Terms of Service | MoodnFlix', description: 'The rules for using MoodnFlix: your account, what you post, using the site and other people’s content.', canonical: '/terms', ogPath: '/terms', route: 'terms', body,
      jsonld: [crumbLd(['Home', '/'], ['Terms', '/terms'])] });
    sitemap.push({ loc: '/terms', pri: '0.2' });
  }

  // ----- Contact: the text is static; app/main.js adds the form (messages go to Firestore "contact", read in the admin panel) -----
  {
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Contact</nav>' +
      '<h1>Contact MoodnFlix</h1>' +
      '<p>Spotted a wrong release date, cast name or streaming link? Want a title added, or something taken down? Have a question about your data, or want to work with us? Send us a message and we’ll reply by email.</p>' +
      '<div id="contactForm"><p class="note">The form needs JavaScript. If it doesn’t appear, reload the page.</p></div>' +
      '<p class="note">We read every message. What you send is handled as our <a href="/privacy">privacy policy</a> describes.</p>';
    writeHub('contact.html', { title: 'Contact | MoodnFlix', description: 'Send MoodnFlix a correction, a takedown request, a question about your data or a partnership idea.', canonical: '/contact', ogPath: '/contact', route: 'contact', body,
      jsonld: [crumbLd(['Home', '/'], ['Contact', '/contact'])] });
    sitemap.push({ loc: '/contact', pri: '0.2' });
  }

  // ----- aliases, people with too few credits for an indexed page, 404 -----
  // These exist so real links never hit the 404 page; none are in the sitemap and none are indexed.
  for (const [au, to] of aliases) {
    if (seen.has(au)) continue;
    write(au.slice(1) + '.html', '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Moved | MoodnFlix</title><meta name="robots" content="noindex,follow"><link rel="canonical" href="' + esc(SITE + to) + '"><meta http-equiv="refresh" content="0; url=' + esc(to) + '"></head><body><p><a href="' + esc(to) + '">Continue to the page</a></p></body></html>');
  }
  for (const slug of thinPeople) {
    const name = personName(slug), titles = [...new Map(credits[slug].map(c => [c.m.id, c.m])).values()];
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/people">People</a> › ' + esc(name) + '</nav><h1>' + esc(name) + '</h1><ul>' + titles.map(t => '<li>' + tLink(t) + '</li>').join('') + '</ul>';
    write('person/' + slug + '.html', page(shell, { title: personTitleTag(name), description: clip(name + ' on MoodnFlix: ' + list(titles.slice(0, 3).map(t => t.data.title)) + '.', 158), canonical: '/person/' + slug, ogType: 'profile', image: null, wide: false, jsonld: [], route: 'person', body, robots: 'noindex,follow' }));
    writePhotoPages(slug, name, body);
  }
  const NF_ART = '<svg class="nf4-art" viewBox="0 0 560 170" aria-hidden="true" focusable="false"><rect x="0" y="22" width="560" height="126" rx="10" fill="#16141D" stroke="#2A2733"/><text x="112" y="124" text-anchor="middle" font-family="Anton,Impact,sans-serif" font-size="92" fill="#F4F1EA">4</text><g transform="translate(280 85)"><circle r="46" fill="#FFC840"/><circle r="9" fill="#0B0A0F"/><circle cx="0" cy="-26" r="9" fill="#0B0A0F"/><circle cx="22" cy="13" r="9" fill="#0B0A0F"/><circle cx="-22" cy="13" r="9" fill="#0B0A0F"/></g><text x="448" y="124" text-anchor="middle" font-family="Anton,Impact,sans-serif" font-size="92" fill="#F4F1EA">4</text></svg>';
  write('404.html', page(shell, { title: 'Page not found | MoodnFlix', description: 'This page doesn’t exist on MoodnFlix.', canonical: null, ogPath: '/', ogType: 'website', image: null, jsonld: [], route: 'home', robots: 'noindex',
    body: '<div class="wrapx nf4"><div class="nf4-top">' + NF_ART + '<h1>This reel is missing</h1><p>We couldn’t find that page. The link may be old, or the title may have moved. Try a search, or pick up from one of these.</p><form class="nf4-search" action="/browse" method="get" role="search"><input type="search" name="q" placeholder="Search a movie, series or person" aria-label="Search MoodnFlix" autocomplete="off"><button type="submit">Search</button></form><div class="nf4-btns"><a class="nf4-b pri" href="/">Go to the home page</a><a class="nf4-b" href="/browse">Browse all titles</a><a class="nf4-b" href="/lists">See our lists</a></div></div></div>' }).replace('<head>', '<head>\n<meta name="rs-404" content="1">'));

  // ----- all trailers, songs and TV promotionals: /trailers, /songs, /tv-promos (same lists as app/main.js) -----
  const vidHubs = [
    ['trailers', 'All trailers', 'Latest Movie Trailers | MoodnFlix', 'Official trailers, teasers and promos of new Bollywood and regional Indian movies, newest first.', m => !isTv(m.data), x => x.cat === 'trailers', false],
    ['songs', 'All video songs', 'Latest Video Songs | MoodnFlix', 'Official video and lyric songs from new Bollywood and regional Indian movies, newest first.', m => !isTv(m.data), x => x.cat === 'songs', false],
    ['tv-promos', 'All TV promotionals', 'TV Show Trailers, Promos & Episodes | MoodnFlix', 'Official trailers, promos and full episodes of Indian TV shows and web series.', m => isTv(m.data), () => true, false],
    ['interviews', 'All cast interviews', 'Cast & Crew Interviews of New Movies | MoodnFlix', 'Interviews with the cast and crew of new Bollywood and regional Indian movies, newest first.', m => !isTv(m.data), x => x.cat === 'interviews', false, ytInterviews]
  ];
  const VID_PINS = { trailers: data.rows.trailers, songs: data.rows.songs, 'tv-promos': data.rows.tvpromos };
  // Only link to a hub that has videos: an empty one is noindexed, so links to it from the others would point Google at a dead end.
  const hubHas = {}; vidHubs.forEach(v => { hubHas[v[0]] = movies.some(m => v[4](m) && (v[7] || ytVideos)(m.data).some(v[5])); });
  for (const [slug, h1, title, desc, pickM, pickV, onePer, srcV] of vidHubs) {
    const items = [];
    pinFirst(movies.filter(pickM).sort(newest), VID_PINS[slug]).forEach(m => { const vs = (srcV || ytVideos)(m.data).filter(pickV); (onePer ? vs.slice(0, 1) : vs).forEach(x => items.push([m, x])); });
    // Songs: newest first by the earlier of the YouTube upload date and the film's release (as songPicks in app/main.js);
    // pinned films stay first.
    if (slug === 'songs' || slug === 'trailers' || slug === 'interviews') {
      const pins = VID_PINS[slug] || [], when = ([m, x]) => x.publishedAt || (/^\d{4}/.test(m.data.releaseDate || '') ? String(m.data.releaseDate) : '');
      const pinned = items.filter(([m]) => pins.includes(m.id)), rest = items.filter(([m]) => !pins.includes(m.id)).map((it, i) => [it, when(it), i]);
      rest.sort((a, b) => b[1].localeCompare(a[1]) || a[2] - b[2]);
      items.splice(0, items.length, ...pinned, ...rest.map(r => r[0]));
    }
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › ' + esc(h1) + '</nav><h1>' + esc(h1) + '</h1><p>' + items.length + ' videos. ' + esc(desc) + '</p>' +
      '<ul class="pr-vids">' + items.map(([m, x]) => '<li><img src="' + ytThumb(x.yt) + '" alt="' + esc(m.data.title + ' · ' + x.title) + '" width="160" height="90" loading="lazy"> <a href="' + movieUrl(m) + ((videoPaths(m.data).find(p => p.yt === x.yt) || {}).path || '') + '">' + esc(m.data.title) + '</a> · ' + esc(x.title) + ' <span class="note">' + esc([x.kind, String(m.data.languages || '').split(/[,;]/)[0].trim()].filter(Boolean).join(' · ')) + '</span></li>').join('') + '</ul>' +
      '<h2>More videos</h2><ul>' + vidHubs.filter(v => v[0] !== slug && hubHas[v[0]]).map(v => '<li><a href="/' + v[0] + '">' + esc(v[1]) + '</a></li>').join('') + '</ul>';
    // An empty list (no videos of that kind yet) stays out of Google, as it's out of the sitemap.
    writeHub(slug + '.html', { title, description: desc, canonical: '/' + slug, ogPath: '/' + slug, route: 'vids', body, robots: items.length ? undefined : 'noindex,follow',
      jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' }, { '@type': 'ListItem', position: 2, name: h1, item: SITE + '/' + slug }] }] });
    if (items.length) sitemap.push({ loc: '/' + slug, pri: '0.6' });
  }

  // ----- OTT release dates: /ott-release-dates (app/main.js drawOttDates; same entry rules as ottEntry there) -----
  {
    const OTT_SVC_RE = /netflix|prime video|amazon|hotstar|jiocinema|zee5|sony ?liv|\baha\b|sun ?nxt|mx player|hoichoi|\baltt\b|apple tv|manorama|lionsgate|chaupal|etv win|tentkotta|addatimes|klikk|tvf ?play|eros now|shemaroo|planet marathi|ultra jhakaas|koode|simply south|youtube/i;
    const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || ''), EXPD = { early: '05', mid: '15', late: '25' };
    const MF = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const addD = (iso, n) => { const t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
    const gap = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
    const SVC = [['Netflix', /netflix/i], ['Prime Video', /prime video|amazon prime/i], ['JioHotstar', /hotstar|jiocinema/i], ['ZEE5', /zee5/i], ['SonyLIV', /sony ?liv/i], ['MX Player', /mx player/i], ['ALTT', /\baltt\b/i], ['Hoichoi', /hoichoi/i], ['aha', /\baha\b/i], ['Sun NXT', /sun ?nxt/i], ['Eros Now', /eros/i], ['YouTube', /youtube/i], ['TVFPlay', /\btvf/i]];
    const canon = p => { const x = SVC.find(([, r]) => r.test(p)); return x ? x[0] : p; };
    const entry = m => {
      const d = m.data, np = d.nowPlaying || '', p = canon(String((!isTv(d) && (np === 'theatres' || d.section === 'In theatres' || d.section === 'Coming soon') && d.ottPlatform) || d.platform || d.ottPlatform || '').trim()), e = { m, plat: p, expected: '' };
      const ex = d.ottDateStatus === 'expected' && /^(\d{4}-\d{2})-(early|mid|late)$/.exec(d.ottExpected || '');
      if (isTv(d)) return OTT_SVC_RE.test(p) && isDay(d.releaseDate) ? { ...e, date: d.releaseDate, kind: 'series' } : null;
      if (isDay(d.ottReleaseDate) && d.ottDateStatus !== 'expected') return { ...e, date: d.ottReleaseDate, kind: 'theatre' };
      if (ex) return { ...e, date: ex[1] + '-' + EXPD[ex[2]], expected: ex[2], kind: 'theatre' };
      if ((np === 'direct' || (d.section === 'On OTT' && !np)) && OTT_SVC_RE.test(p) && isDay(d.releaseDate)) return { ...e, date: d.releaseDate, kind: 'direct' };
      return null;
    };
    const td = TODAY, wd = (new Date(td + 'T12:00:00Z').getUTCDay() + 6) % 7, ws = addD(td, -wd), we = addD(ws, 6), ne = addD(ws, 13);
    const all = movies.map(entry).filter(e => e && e.date >= addD(td, -30) && e.date <= addD(td, 120)).sort((a, b) => a.date.localeCompare(b.date) || a.m.data.title.localeCompare(b.m.data.title));
    // Waiting for an OTT date: marked out of theatres, or 4+ weeks past release (same rule as the live page).
    const tba = movies.filter(m => { const np = nowPlayingOf(m.data, td), r = m.data.releaseDate; return !isTv(m.data) && !entry(m) && isDay(r) && r <= td && r >= addD(td, -180) && (np === 'out' || (np === 'theatres' && r <= addD(td, -28))); })
      .sort((a, b) => b.data.releaseDate.localeCompare(a.data.releaseDate));
    const exLabel = e => e.expected + '-' + MF[+e.date.slice(5, 7) - 1];
    const lang = d => LG.label(d);
    const li = e => '<li>' + tLink(e.m) + ' <span class="note">' + esc([lang(e.m.data), isTv(e.m.data) ? 'Series' : 'Film', e.plat || 'OTT', e.expected ? 'expected ' + exLabel(e) : (e.date <= td ? 'streaming since ' : 'streams from ') + fmtDate(e.date),
      e.kind === 'theatre' && isDay(e.m.data.releaseDate) && !e.expected ? 'in theatres ' + fmtDate(e.m.data.releaseDate) + ', on OTT ' + gap(e.m.data.releaseDate, e.date) + ' days later' : e.kind === 'direct' ? 'straight to OTT' : ''].filter(Boolean).join(' · ')) + '</span></li>';
    const later = all.filter(e => e.date > we || e.expected), week = all.filter(e => e.date >= ws && e.date <= we && !e.expected), now = all.filter(e => e.date < ws).reverse();
    const grp = (h, l) => l.length ? '<h2>' + esc(h) + '</h2><ul>' + l.map(li).join('') + '</ul>' : '';
    const wkSpan = (+ws.slice(8)) + (ws.slice(5, 7) === we.slice(5, 7) ? '' : ' ' + MONTHS[+ws.slice(5, 7) - 1]) + '–' + (+we.slice(8)) + ' ' + MONTHS[+we.slice(5, 7) - 1];
    const faq1 = week.length ? 'This week (' + wkSpan + '): ' + list(week.slice(0, 6).map(e => e.m.data.title + (e.plat ? ' on ' + e.plat : ''))) + (week.length > 6 ? ', and ' + (week.length - 6) + ' more' : '') + '. The list above updates every day.'
      : 'Nothing has a confirmed OTT date this week yet. The list above updates every day as platforms announce dates.';
    const hasExp = all.some(e => e.expected);
    const faqs = [['Which movies release on OTT this week?', faq1],
      ['How long after the theatre release does a film come to OTT?', 'It varies by film and platform deal. Each entry above shows the gap for that film, counted from its theatre release.'],
      ['Where do these dates come from?', 'From the platforms’ own announcements and official channels.' + (hasExp ? ' Dates marked “Expected” are not confirmed yet and change when the platform announces them.' : '')]];
    const svc = [...new Set(all.map(e => e.plat).filter(Boolean))].slice(0, 5);
    const up = all.filter(e => e.date > td).length;
    const intro = (up ? up + ' movies and series coming to ' : 'Movies and series new on ') + (svc.length ? list(svc) : 'Netflix, Prime Video, JioHotstar and more') + ', with the day each one starts streaming, how long after the theatre release it comes, and the verdict once it’s out.';
    const body = '<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › OTT release dates</nav><h1>OTT release dates: new movies and series this week</h1><p>' + esc(intro) + '</p><p class="note">Updated ' + esc(fmtDate(td)) + ' · Dates from official platform announcements</p>' +
      grp('This week', week) + grp('Coming later', later) + grp('Streaming now', now) +
      (tba.length ? '<h2>Out of theatres: OTT date not announced</h2><ul>' + tba.slice(0, 24).map(m => '<li>' + tLink(m) + ' <span class="note">' + esc([lang(m.data), 'released ' + fmtDate(m.data.releaseDate)].filter(Boolean).join(' · ')) + '</span></li>').join('') + '</ul>' : '') +
      '<h2>OTT release dates: common questions</h2>' + faqs.map(([q, a]) => '<h3>' + esc(q) + '</h3><p>' + esc(a) + '</p>').join('');
    const n = all.length + tba.length;
    writeHub('ott-release-dates.html', { title: 'OTT Release Dates This Week: New Movies & Series | MoodnFlix',
      description: clip('OTT release dates for new movies and series on Netflix, Prime Video, JioHotstar, ZEE5, SonyLIV and more: what streams this week, what’s coming next, and films waiting for an OTT date.', 158),
      canonical: '/ott-release-dates', ogPath: '/ott-release-dates', route: 'ottdates', body, robots: n ? undefined : 'noindex,follow',
      jsonld: [crumbLd(['Home', '/'], ['OTT release dates', '/ott-release-dates']),
        { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
        { '@context': 'https://schema.org', '@type': 'ItemList', name: 'OTT release dates', itemListElement: all.filter(e => e.date >= ws).slice(0, 30).map((e, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + movieUrl(e.m), name: e.m.data.title })) }] });
    if (n) sitemap.push({ loc: '/ott-release-dates', pri: '0.7', lastmod: td });
    console.log(`[seo] OTT release dates: ${week.length} this week, ${later.length} later, ${now.length} streaming now, ${tba.length} out of theatres with no date`);
  }

  // ----- sitemap + robots -----
  // /sitemap.xml is an index of three parts (titles, people, everything else), so Search Console shows how many of
  // each kind Google has indexed. The address Search Console already reads stays the same.
  const urlset = list => '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    list.map(u => '<url><loc>' + esc(SITE + u.loc) + '</loc>' + (/^\d{4}-\d{2}-\d{2}$/.test(u.lastmod || '') ? '<lastmod>' + u.lastmod + '</lastmod>' : '') + '<priority>' + u.pri + '</priority></url>').join('\n') + '\n</urlset>\n';
  const smPart = loc => /^\/(movie|tv)\/[^/]+\/./.test(loc) ? 'videos' : /^\/(movie|tv)\//.test(loc) ? 'titles' : /^\/person\//.test(loc) ? 'people' : 'pages';
  const parts = { titles: [], videos: [], people: [], pages: [] };
  sitemap.forEach(u => parts[smPart(u.loc)].push(u));
  const lastOf = list => list.map(u => u.lastmod || '').filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || '';
  Object.entries(parts).forEach(([k, list]) => {
    if (list.length > 50000) throw new Error('Sitemap part ' + k + ' is over 50,000 URLs: split it further');
    write('sitemap-' + k + '.xml', urlset(list));
  });
  write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    Object.entries(parts).map(([k, list]) => '<sitemap><loc>' + SITE + '/sitemap-' + k + '.xml</loc>' + (lastOf(list) ? '<lastmod>' + lastOf(list) + '</lastmod>' : '') + '</sitemap>').join('\n') + '\n</sitemapindex>\n');
  console.log(`[seo] sitemap: ${sitemap.length} URLs (titles ${parts.titles.length}, videos ${parts.videos.length}, people ${parts.people.length}, pages ${parts.pages.length})`);
  // Google News sitemap: stories published in the last two days (Google reads only those), so new stories are found fast.
  {
    const cutoff = new Date(Date.now() - 2 * 864e5).toISOString();
    const fresh = newsSorted.filter(p => postKind(p) === 'news' && /^\d{4}-\d{2}-\d{2}T/.test(p.publishedAt || '') && p.publishedAt >= cutoff).slice(0, 1000);
    write('news-sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n' +
      fresh.map(p => '<url><loc>' + esc(SITE + '/news/' + p.slug) + '</loc><news:news><news:publication><news:name>MoodnFlix</news:name><news:language>en</news:language></news:publication>' +
        '<news:publication_date>' + esc(p.publishedAt) + '</news:publication_date><news:title>' + esc(p.title) + '</news:title></news:news></url>').join('\n') + '\n</urlset>\n');
    console.log(`[seo] news sitemap: ${fresh.length} stories from the last 2 days`);
  }
  write('page-dates.json', JSON.stringify(PAGE_DATES));

  // /llms.txt: a short Markdown guide to the site for AI tools (llmstxt.org format).
  const sections = [['In theatres', '/browse/movies-in-theatres'], ['Coming soon', '/browse/movies-coming-soon'], ['On OTT', '/browse/movies-on-ott'], ['TV shows', '/browse/tv-shows'], ['All movies', '/movies']];
  const recent = movies.filter(m => isTv(m.data) || (m.data.releaseDate || '') <= new Date().toISOString().slice(0, 10)).sort((a, b) => String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || ''))).slice(0, 25);
  const busiest = Object.keys(credits).filter(indexedPerson).sort((a, b) => titleCount(b) - titleCount(a)).slice(0, 25);
  write('llms.txt', [
    '# MoodnFlix', '',
    '> MoodnFlix collects verdicts and reviews for Bollywood and regional Indian movies and series. Each title page shows cast, crew and release details; people say Must watch, Liked it or Meh, and for films in theatres whether it’s worth the theatre or can wait for OTT. A title shows a score once it has ' + MIN_VERDICTS + ' or more verdicts.', '',
    `The catalogue has ${movies.length} titles in Hindi, Tamil, Telugu, Malayalam, Kannada, Bengali and other languages, and pages for ${nPeople} actors and filmmakers.`, '',
    '## Browse', '', '- [All titles](' + SITE + '/browse)', ...sections.map(([n, u]) => '- [' + n + '](' + SITE + u + ')'), '- [People](' + SITE + '/people): actors and filmmakers', '- [About and how scores work](' + SITE + '/about)', '- [Latest trailers](' + SITE + '/trailers)', '- [Video songs](' + SITE + '/songs)', '',
    '## Recent titles', '', ...recent.map(m => '- [' + m.data.title + ' (' + (isTv(m.data) ? 'TV' : year(m.data)) + ')](' + SITE + movieUrl(m) + ')'), '',
    '## Prolific people', '', ...busiest.map(k => '- [' + personName(k) + '](' + SITE + '/person/' + k + ')'), '',
    '## Optional', '', '- [Sitemap](' + SITE + '/sitemap.xml): every title and person page Google should see', ''
  ].join('\n'));

  // AI training crawlers are blocked. Search and citation bots (Googlebot, OAI-SearchBot, ChatGPT-User, Claude-SearchBot,
  // Claude-User, PerplexityBot) are not named, so they follow the general rules below and can still find and cite pages.
  const AI_TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'GoogleOther', 'CCBot', 'Bytespider', 'Meta-ExternalAgent', 'Applebot-Extended', 'DeepseekBot', 'anthropic-ai', 'xAI-Bot'];
  write('robots.txt', [].concat(AI_TRAINING_BOTS.map(b => 'User-agent: ' + b + '\nDisallow: /\n'), ['User-agent: *', 'Disallow: /admin', 'Disallow: /my-list', 'Disallow: /tonight', 'Disallow: /setup', 'Disallow: /data/', '', 'Sitemap: ' + SITE + '/sitemap.xml', 'Sitemap: ' + SITE + '/news-sitemap.xml', '']).join('\n'));

  // ----- page report: every page, open to Google or kept out, and why -----
  // Written next to dist (seo-pages.csv in the project folder), not into it, so it isn't served on the site.
  // The build log gets a summary by page type and reason.
  {
    const inMap = new Set(sitemap.map(x => x.loc)), rows = [];
    const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['assets', 'app', 'js', 'fonts', 'data', 'admin', 'node_modules'].includes(e.name) || dir !== OUT) walk(f); continue; }
      if (!e.name.endsWith('.html')) continue;
      const rel = '/' + path.relative(OUT, f).replace(/\\/g, '/').replace(/\.html$/, '').replace(/(^|\/)index$/, '');
      if (rel === '/404' || /^\/(setup|admin|my-list|tonight)(\/|$)/.test(rel)) continue;
      const html = fs.readFileSync(f, 'utf8');
      if (/<title>Moved \| (?:MoodnFlix|Reelscore)<\/title>/.test(html)) continue; // old addresses that point to a page
      const url = rel || '/', open = !/<meta name="robots" content="[^"]*noindex/.test(html);
      const type = /^\/movie\/[^/]+\/./.test(url) || /^\/tv\/[^/]+\/./.test(url) ? 'Video' : /^\/movie\//.test(url) ? 'Film' : /^\/tv\//.test(url) ? 'TV show'
        : /^\/person\//.test(url) ? 'Person' : pageWhy.has(url) ? 'Language page' : 'Hub page';
      const why = type === 'Person' ? personWhy(url.slice(8)) : pageWhy.get(url) || (open ? 'Site page' : 'Kept out of Google');
      rows.push([SITE + url, type, open ? 'Open to Google' : 'Kept out', inMap.has(url) ? 'yes' : 'no', why]);
    } };
    walk(OUT);
    const order = { Film: 1, 'TV show': 2, Person: 3, 'Language page': 4, 'Hub page': 5, Video: 6 };
    rows.sort((a, b) => (a[2] === b[2] ? 0 : a[2] === 'Open to Google' ? -1 : 1) || order[a[1]] - order[b[1]] || a[0].localeCompare(b[0]));
    const cell = v => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v;
    fs.writeFileSync(path.join(ROOT, 'seo-pages.csv'), [['URL', 'Type', 'Google', 'In sitemap', 'Why']].concat(rows).map(r => r.map(cell).join(',')).join('\n') + '\n');
    const tally = {}; rows.forEach(r => { const k = r[1] + ' · ' + r[2] + ' · ' + String(r[4]).replace(/\d+/g, 'N'); tally[k] = (tally[k] || 0) + 1; });
    Object.entries(tally).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`[seo]   ${n} ${k}`));
    const odd = rows.filter(r => (r[2] === 'Open to Google') !== (r[3] === 'yes'));
    console.log(`[seo] page report: ${rows.filter(r => r[2] === 'Open to Google').length} open to Google, ${rows.filter(r => r[2] !== 'Open to Google').length} kept out` + (odd.length ? `; ${odd.length} differ from the sitemap, e.g. ${odd.slice(0, 3).map(r => r[0].replace(SITE, '')).join(', ')}` : ''));
  }

  // ----- fingerprinted assets: /assets/<name>.<hash>.<ext>, cached for a year (vercel.json) -----
  // Every HTML page points at the hashed copies, so a deploy changes the URLs and browsers never run stale code.
  // The plain files stay too (catalogue.json is read by the next build; admin.js is loaded by name).
  const crypto = await import('node:crypto');
  await minifyAssets();
  const hashed = {};
  for (const rel of ['app/app.css', 'app/about.js', 'app/main.js', 'js/claude-shim.js', 'js/ga.js', 'js/clarity.js', 'js/genres.js', 'js/languages.js', 'js/awards.js', 'js/firebase-adapter.js', 'firebase-config.js', 'catalogue.json', 'catalogue-core.json', 'catalogue-older.json']) {
    const buf = fs.readFileSync(path.join(OUT, rel)), h8 = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
    const base = path.basename(rel).replace(/\.(\w+)$/, '.' + h8 + '.$1');
    write('assets/' + base, buf); hashed['/' + rel] = '/assets/' + base;
  }
  // Catalogue file names for the app, as a small external script: the Content-Security-Policy in vercel.json allows no inline scripts.
  // Film counts by first language and by year, so the home page tiles are right before the older catalogue loads.
  const stats = { lang: {}, year: {} };
  movies.forEach(m => { if (isTv(m.data)) return; const y = String(m.data.releaseDate || '').slice(0, 4);
    LG.orig(m.data).forEach(l => { if (/^[A-Za-z]+$/.test(l)) stats.lang[l] = (stats.lang[l] || 0) + 1; }); if (/^\d{4}$/.test(y)) stats.year[y] = (stats.year[y] || 0) + 1; });
  // Footer: the same links in the pre-rendered pages (so crawlers see them without running any script) and in the app
  // (app/main.js footer() draws window.RS_FOOT with the same markup). Only language and genre pages that exist are linked.
  const FOOT = { cols: [
    ['Explore', [['In theatres', '/browse/movies-in-theatres'], ['Coming soon', '/browse/movies-coming-soon'], ['On OTT', '/browse/movies-on-ott'], ['TV shows', '/browse/tv-shows'], ['All movies', '/browse/movies'], ['People', '/people']]],
    ['Languages', ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Marathi', 'Gujarati', 'Punjabi', 'Bhojpuri', 'English'].map(l => [l + ' movies', langHref(l)]).filter(x => /^\/[a-z]+-movies$/.test(x[1]))],
    ['Dubbed movies', ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada'].map(l => [l + ' dubbed', dubHref(l)]).filter(x => /^\/[a-z]+-dubbed-movies$/.test(x[1]))],
    ['Genres', ['Action', 'Comedy', 'Drama', 'Thriller', 'Horror', 'Romance', 'Family', 'Mythological'].map(g => [g, '/genre/' + g.toLowerCase()]).filter(x => fs.existsSync(path.join(OUT, x[1].slice(1) + '.html')))],
    ['MoodnFlix', [['About & how scores work', '/about'], ['News', '/news'], ['Lists', '/lists'], ['Blog', '/blog'], ['Contact', '/contact'], ['Send feedback', '/contact', 1]]]
  ], base: [['Privacy', '/privacy'], ['Terms', '/terms']], note: 'MoodnFlix · Verdicts and reviews are public.', credit: 'Some data: Wikidata (CC0) and TVmaze (CC BY-SA 4.0)' };
  const footHtml = '<footer class="ft"><nav class="ft-grid" aria-label="Footer">' + FOOT.cols.filter(c => c[1].length).map(c => '<div class="ft-col"><b>' + esc(c[0]) + '</b>' + c[1].map(l => '<a href="' + l[1] + '"' + (l[2] ? ' data-feedback=""' : '') + '>' + esc(l[0]) + '</a>').join('') + '</div>').join('') + '</nav>' +
    '<div class="ft-base"><span>' + esc(FOOT.note) + '</span>' + FOOT.base.map(l => '<a href="' + l[1] + '">' + esc(l[0]) + '</a>').join('') + '<span class="note">' + esc(FOOT.credit) + '</span></div></footer>';
  const catJs = 'window.RS_CAT=' + JSON.stringify(hashed['/catalogue.json']) + ';window.RS_CAT_CORE=' + JSON.stringify(hashed['/catalogue-core.json']) + ';window.RS_CAT_OLD=' + JSON.stringify(hashed['/catalogue-older.json']) + ';window.RS_STATS=' + JSON.stringify(stats) + ';window.RS_FOOT=' + JSON.stringify(FOOT) + ';window.RS_ROWS=' + JSON.stringify(data.rows) + ';window.RS_LAYOUT=' + JSON.stringify(data.layout).replace(/</g, '\\u003c') + ';window.RS_FEATURED=' + JSON.stringify(data.featured || []) + ';' + HERO_JS + 'window.RS_BTNS=' + JSON.stringify(data.buttons) + ';window.RS_LISTS=' + JSON.stringify(listPosts.map(p => ({ slug: p.slug, title: p.title, ids: (Array.isArray(p.items) ? p.items : []).map(x => x && x.id).filter(Boolean) }))).replace(/</g, '\\u003c') + ';window.RS_NEWS=' + JSON.stringify(newsSorted.slice(0, 300).map(p => ({ kind: postKind(p), slug: p.slug, title: p.title, publishedAt: p.publishedAt || '', coverUrl: p.coverUrl || '', coverAlt: p.coverAlt || '', titles: Array.isArray(p.titles) ? p.titles : [], featured: p.featured === 'lead' || p.featured === 'latest' ? p.featured : undefined, topic: p.topic || undefined }))).replace(/</g, '\\u003c') + ';\n';
  const catPtr = '/assets/cat-' + crypto.createHash('sha256').update(catJs).digest('hex').slice(0, 10) + '.js';
  fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true }); fs.writeFileSync(path.join(OUT, catPtr), catJs);
  const htmlFiles = []; (function walk(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { if (e.name !== 'assets') walk(f); } else if (e.name.endsWith('.html') && e.name !== 'setup.html') htmlFiles.push(f); } })(OUT);
  for (const f of htmlFiles) {
    let html = fs.readFileSync(f, 'utf8'), changed = false;
    for (const [from, to] of Object.entries(hashed)) { if (/^\/catalogue/.test(from)) continue; const a = '"' + from + '"'; if (html.includes(a)) { html = html.split(a).join('"' + to + '"'); changed = true; } }
    // Pages without a seed need the core catalogue first, so the browser starts fetching it while it reads the page.
    // The home page's seed only holds the hero titles, so its rows wait for the core too: it is preloaded at low priority,
    // behind the hero picture, CSS and scripts, and the app picks it up as soon as the hero has drawn.
    const homeSeed = html.includes('id="rs-seed" data-kind="home"') || /id="rs-seed"[^>]*data-kind="home"/.test(html);
    const pre = html.includes('id="rs-seed"') && !homeSeed ? '' : '\n<link rel="preload" href="' + hashed['/catalogue-core.json'] + '" as="fetch" crossorigin="anonymous"' + (homeSeed ? ' fetchpriority="low"' : '') + '>';
    if (html.includes('<!--ft-->')) { html = html.split('<!--ft-->').join(footHtml); changed = true; }
    if (html.includes('<!--/seo-->')) { html = html.replace('<!--/seo-->', '<!--/seo-->\n<script defer src="' + catPtr + '"></script>' + pre); changed = true; }
    if (changed) fs.writeFileSync(f, html);
  }

  console.log(`[seo] SEO tiers: ${JSON.stringify(tierCount)}`);
  console.log(`[seo] wrote ${nTitles} title pages and ${nVideoPages} video pages (${nRichVideos} rich enough for Google; ${nThinTitles} kept out of the index until they have more substance; ${nRated} with rating markup, min ${MIN_VERDICTS} verdicts), ${nPeople} person pages (bio, or photo + ${PERSON_PHOTO} titles, or ${PERSON_TITLES} titles), ${nPhotoPages} shared-photo pages, sitemap ${sitemap.length} URLs, site ${SITE}, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch(e => { console.error('[seo] build failed:', e && e.stack || e); process.exit(1); });
