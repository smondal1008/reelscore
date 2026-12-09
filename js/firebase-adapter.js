// Firebase adapter: gives the app the same db / assets / user API it used as a prototype,
// backed by Firestore + Firebase Auth (Google sign-in) on the free Spark plan, and Cloudinary (free) for media.
const V = '10.14.1';
const base = 'https://www.gstatic.com/firebasejs/' + V + '/';

const cfg = window.REEL_FIREBASE_CONFIG || {};
// Firebase (about 1 MB) is not needed to show a page: the page and catalogue come from the CDN. So it starts at once only
// for signed-in visitors and the admin panel, and for everyone else on their first tap, key, or scroll, or a few seconds
// after the page has loaded, whichever comes first. Sign-in starts it too.
const AUTH_FLAG = 'rs_auth';
const flagged = () => { try { return localStorage.getItem(AUTH_FLAG) === '1'; } catch (e) { return false; } };
const setFlag = (on) => { try { if (on) localStorage.setItem(AUTH_FLAG, '1'); else localStorage.removeItem(AUTH_FLAG); } catch (e) {} };
let started = null, signInReady = null, authKnown = false, providerSignIn = null;
const signInWhenReady = new Promise((res) => { signInReady = res; });
function go() {
  if (started) return started;
  if (window.__reelFailOpen) window.__reelFailOpen();
  if (!cfg.apiKey || /PASTE/.test(cfg.apiKey)) {
    console.error('MoodnFlix: fill in firebase-config.js');
    window.__reelProvide({});
    started = Promise.resolve();
  } else {
    // If Firebase can't start, a visitor we thought was signed in still gets a Sign in button to try again.
    started = start().catch((e) => { console.error('MoodnFlix: Firebase failed to start', e); window.__reelProvide({}); if (!authKnown) mountAuthUi(true); });
  }
  return started;
}
window.__reelStartFirebase = go;
// Until Firebase is in, sign-in starts it and then signs in (a popup, or a redirect if the browser blocks it).
// Sign in opens the sign-in window (below); picking Google or Apple is what actually signs in. The window needs no Firebase,
// so it appears at once, and loading Firebase starts as it opens (so the popup isn't delayed by it when a provider is tapped).
window.reelSignIn = (reason) => { go(); openSignIn(reason); };
if (/^\/admin(\/|$)/.test(location.pathname) || flagged()) go();
else {
  const evs = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel'];
  const kick = () => { evs.forEach((e) => window.removeEventListener(e, kick, true)); go(); };
  evs.forEach((e) => window.addEventListener(e, kick, { capture: true, passive: true }));
  const later = () => setTimeout(() => { if (window.requestIdleCallback) requestIdleCallback(kick, { timeout: 2000 }); else kick(); }, 6000);
  if (document.readyState === 'complete') later(); else window.addEventListener('load', later, { once: true });
}

async function start() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(base + 'firebase-app.js'),
    import(base + 'firebase-auth.js'),
    import(base + 'firebase-firestore.js')
  ]);

  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  const fs = F.initializeFirestore(app, { ignoreUndefinedProperties: true });

  // ---- wait for the first auth state ----
  // A visitor with no account gets an anonymous one, so rating, My List and follows work without a sign-in and the
  // writes still reach Firestore and count. Signing in later links that account, keeping the same uid and everything
  // on it. If the Anonymous provider is off in the Firebase console, this fails and the site stays as it was.
  const user = await new Promise((res) => {
    let settled = false, tryingAnon = false;
    const done = (u) => { settled = true; authKnown = true; setFlag(!!u && !u.isAnonymous); res(u); };
    A.onAuthStateChanged(auth, (u) => {
      if (settled) { location.reload(); return; } // signed in or out after load: simplest way to resubscribe everything
      if (u) { done(u); return; }
      if (tryingAnon) { done(null); return; }
      tryingAnon = true;
      A.signInAnonymously(auth).catch((e) => { console.info('Anonymous sign-in unavailable:', (e && e.code) || e); done(null); });
    });
  });
  const isAnon = !!(user && user.isAnonymous);
  // The signed-in user's ID token, for the site's own API routes (e.g. /api/rebuild). Never stored anywhere.
  window.reelIdToken = () => (auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));

  // ---- error codes the app understands ----
  const mapErr = (e) => {
    const err = new Error((e && e.message) || 'Request failed');
    const c = (e && e.code) || '';
    err.code = /permission-denied/.test(c) ? 'invalid_argument'
      : /resource-exhausted|quota-exceeded/.test(c) ? 'quota_exceeded'
      : c;
    return err;
  };
  const wrapP = (p) => p.catch((e) => { throw mapErr(e); });

  // ---- db ----
  const wrapDocSnap = (s) => ({
    id: s.id,
    exists: s.exists(),
    data: () => s.data(),
    metadata: { fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites }
  });
  const wrapQuerySnap = (qs) => {
    const docs = qs.docs.map(wrapDocSnap);
    return {
      docs, size: docs.length, empty: docs.length === 0,
      metadata: { fromCache: qs.metadata.fromCache, hasPendingWrites: qs.metadata.hasPendingWrites },
      forEach: (fn) => docs.forEach(fn),
      docChanges: () => qs.docChanges().map((c) => ({ type: c.type, doc: wrapDocSnap(c.doc), oldIndex: c.oldIndex, newIndex: c.newIndex }))
    };
  };
  const clean = (v) => JSON.parse(JSON.stringify(v)); // plain JSON, like the prototype store

  function docApi(path) {
    const ref = F.doc(fs, path);
    return {
      id: ref.id, path,
      get: () => wrapP(F.getDoc(ref)).then(wrapDocSnap),
      set: (data, opts) => wrapP(F.setDoc(ref, clean(data), opts && opts.merge ? { merge: true } : {})),
      update: (data) => wrapP(F.updateDoc(ref, clean(data))),
      // Item-by-item changes to list fields, in one atomic write: [{ field, add: [...], remove: [...] }, { field, value }].
      // Adding or removing one title never rewrites the rest of the list. Creates the document if it doesn't exist.
      edit: (changes) => {
        const b = F.writeBatch(fs); let n = 0;
        (changes || []).forEach((c) => {
          if (Array.isArray(c.add) && c.add.length) { b.set(ref, { [c.field]: F.arrayUnion(...clean(c.add)) }, { merge: true }); n++; }
          if (Array.isArray(c.remove) && c.remove.length) { b.set(ref, { [c.field]: F.arrayRemove(...clean(c.remove)) }, { merge: true }); n++; }
          if ('value' in c) { b.set(ref, { [c.field]: clean(c.value) }, { merge: true }); n++; }
        });
        return n ? wrapP(b.commit()) : Promise.resolve();
      },
      delete: () => wrapP(F.deleteDoc(ref)),
      onSnapshot: (next, error) => F.onSnapshot(ref, (s) => next(wrapDocSnap(s)), (e) => error && error(mapErr(e)))
    };
  }
  function queryApi(path, constraints) {
    const build = () => F.query(F.collection(fs, path), ...constraints);
    return {
      orderBy: (field, dir) => queryApi(path, constraints.concat(F.orderBy(field, dir === 'desc' ? 'desc' : 'asc'))),
      where: (f, op, v) => queryApi(path, constraints.concat(F.where(f, op, v))),
      limit: (n) => queryApi(path, constraints.concat(F.limit(n))),
      get: () => wrapP(F.getDocs(build())).then(wrapQuerySnap),
      onSnapshot: (next, error) => F.onSnapshot(build(), (qs) => next(wrapQuerySnap(qs)), (e) => error && error(mapErr(e))),
      doc: (id) => docApi(path + '/' + id)
    };
  }
  const db = Object.freeze({ doc: docApi, collection: (path) => queryApi(path, []) });

  // ---- user ----
  let isAdmin = false;
  if (user) {
    try { isAdmin = (await F.getDoc(F.doc(fs, 'admins/' + user.uid))).exists(); } catch (e) { isAdmin = false; }
    // Public profile so friends can find and follow each other. Not for anonymous visitors: they have no name yet, so
    // their answers show "Anonymous"; signing in keeps the same account and writes the real name here, which then shows
    // on everything they posted.
    if (!isAnon) F.setDoc(F.doc(fs, 'users/' + user.uid), {
      name: user.displayName || 'Someone',
      avatarUrl: user.photoURL || '',
      updatedAt: new Date().toISOString()
    }, { merge: true }).catch(() => {});
  }
  const profileCache = {};
  const userNs = !user ? null : Object.freeze({
    // Used only to fill in the email box of the feedback form (the person can change it before sending).
    email: user.email || '', displayName: user.displayName || '',
    me: async () => ({ id: user.uid, name: user.displayName || 'You', avatarUrl: user.photoURL || '', canEdit: isAdmin, anon: isAnon }),
    canEdit: async () => isAdmin,
    can: async (what) => (what === 'data.write' ? true : isAdmin),
    profiles: async (ids) => {
      const out = {};
      await Promise.all((ids || []).map(async (id) => {
        if (!profileCache[id]) {
          try {
            const s = await F.getDoc(F.doc(fs, 'users/' + id));
            profileCache[id] = s.exists() ? { id, name: s.data().name || 'Someone', avatarUrl: s.data().avatarUrl || '' } : { id, name: 'Someone', avatarUrl: '' };
          } catch (e) { profileCache[id] = { id, name: 'Someone', avatarUrl: '' }; }
        }
        out[id] = profileCache[id];
      }));
      return out;
    },
    search: async (q) => {
      const qs = await F.getDocs(F.query(F.collection(fs, 'users'), F.limit(300)));
      const term = String(q || '').trim().toLowerCase();
      return qs.docs
        .map((s) => ({ id: s.id, name: s.data().name || 'Someone', avatarUrl: s.data().avatarUrl || '', isMe: s.id === user.uid }))
        .filter((p) => !term || p.name.toLowerCase().includes(term))
        .slice(0, 30);
    }
  });

  // ---- assets (admin uploads: posters, banners, clips, cast photos) ----
  // Files go to your free Cloudinary account. The upload settings live in Firestore at
  // private/media { cloudName, uploadPreset }, which only admins can read (see README).
  let mediaCfg = null;
  const assets = !user ? null : Object.freeze({
    upload: async (file) => {
      if (!mediaCfg) {
        const s = await F.getDoc(F.doc(fs, 'private/media')).catch(() => null);
        mediaCfg = s && s.exists() ? s.data() : null;
      }
      if (!mediaCfg || !mediaCfg.cloudName || !mediaCfg.uploadPreset) {
        const e = new Error('Media uploads are not set up. Add private/media in Firestore (README step 4).'); e.code = 'not_configured';
        alert(e.message); throw e;
      }
      const body = new FormData();
      body.append('file', file);
      body.append('upload_preset', mediaCfg.uploadPreset);
      const res = await fetch('https://api.cloudinary.com/v1_1/' + encodeURIComponent(mediaCfg.cloudName) + '/auto/upload', { method: 'POST', body });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.secure_url) {
        const e = new Error((out.error && out.error.message) || 'Upload failed'); e.code = 'upload_failed';
        alert('Upload failed: ' + e.message); throw e;
      }
      return { id: out.public_id, url: out.secure_url };
    }
  });

  // ---- sign-in / sign-out control in the header ----
  // provider: 'google' (default) or 'apple'. A popup; if the browser blocks it, a redirect.
  const signInWith = async (provider) => {
    setFlag(true);
    // On an anonymous account, signing in LINKS it, so the uid and everything on it (ratings, My List, follows) carry
    // over. If that Google account already exists here, linking is refused: sign in to the real account instead, which
    // leaves whatever was done anonymously on the abandoned one.
    const anonNow = () => { const c = auth.currentUser; return !!(c && c.isAnonymous); };
    const joinAccount = async (credential) => {
      if (anonNow()) {
        try { await A.linkWithCredential(auth.currentUser, credential); return; }
        catch (e) { if (!/credential-already-in-use|email-already-in-use|provider-already-linked/.test((e && e.code) || '')) throw e; }
      }
      await A.signInWithCredential(auth, credential);
    };
    const joinPopup = async (p) => {
      if (anonNow()) {
        try { await A.linkWithPopup(auth.currentUser, p); return; }
        catch (e) { if (!/credential-already-in-use|email-already-in-use|provider-already-linked/.test((e && e.code) || '')) throw e; }
      }
      await A.signInWithPopup(auth, p);
    };
    // Google: the account chooser appears on this page (Google Identity Services). If the browser or Google won't show it
    // (blocked script, an unsupported browser, one-tap paused after a few dismissals), the Google popup below is used.
    // Local preview (localhost): the chooser's Google client only allows moodnflix.com (Error 400: origin_mismatch), so go straight to the popup.
    if (provider !== 'apple' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
      let cred = null;
      try { cred = await gisCredential(); }
      catch (e) { if (e && e.gisCancelled) { const c = new Error('closed'); c.code = 'auth/popup-closed-by-user'; throw c; } console.info('Google account chooser not shown, using the popup:', e && e.message); }
      if (cred) {
        try { await joinAccount(A.GoogleAuthProvider.credential(cred)); if (window.mfTrack) window.mfTrack('login', { method: 'google_onetap' }); return; }
        catch (e) { console.warn(e); signInFailed(); throw e; }
      }
    }
    const p = provider === 'apple' ? new A.OAuthProvider('apple.com') : new A.GoogleAuthProvider();
    if (provider === 'apple') { p.addScope('email'); p.addScope('name'); }
    try { await joinPopup(p); if (window.mfTrack) window.mfTrack('login', { method: provider === 'apple' ? 'apple' : 'google' }); }
    catch (e) {
      if (/popup-blocked|operation-not-supported/.test(e.code || '')) await A.signInWithRedirect(auth, p);
      else { console.warn(e); if (!/popup-closed|cancelled-popup-request/.test(e.code || '')) signInFailed(); throw e; }
    }
  };
  providerSignIn = signInWith; signInReady(signInWith);
  window.reelSignOut = () => { if (window.mfTrack) window.mfTrack('logout'); setFlag(false); return A.signOut(auth); };
  // The Sign in button usually went up before Firebase loaded (below): signed in, it goes; signed out after all, it comes back.
  // An anonymous visitor is not signed in as far as the header goes: the Sign in button stays.
  if (user && !isAnon) { const b = document.getElementById('authBtn'); if (b) b.remove(); } else mountAuthUi();

  window.__reelProvide({ db, assets, user: userNs });
}

// Google Identity Services, loaded only when someone taps Continue with Google. The Web client is the one Firebase made for
// Google sign-in (its authorised origins include moodnflix.com). Resolves with Google's ID token; rejects with gisCancelled
// when the person closes the chooser, or with a plain error when it can't be shown (the caller then uses the popup).
const GIS_CLIENT = '349643274853-rb0b49u73m0giq6inc1sjipmvfqdpr3i.apps.googleusercontent.com';
let gisP = null;
const gisLoad = () => gisP || (gisP = new Promise((res, rej) => {
  if (window.google && window.google.accounts && window.google.accounts.id) return res(window.google.accounts.id);
  const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
  sc.onload = () => (window.google && window.google.accounts && window.google.accounts.id ? res(window.google.accounts.id) : rej(new Error('gis missing')));
  sc.onerror = () => { gisP = null; rej(new Error('gis blocked')); };
  document.head.appendChild(sc); setTimeout(() => rej(new Error('gis slow')), 8000);
}));
const gisCredential = () => gisLoad().then((gid) => new Promise((res, rej) => {
  let done = false; const fin = (f, v) => { if (!done) { done = true; f(v); } };
  gid.initialize({ client_id: GIS_CLIENT, use_fedcm_for_prompt: true, cancel_on_tap_outside: false, itp_support: true, auto_select: false,
    callback: (r) => (r && r.credential ? fin(res, r.credential) : fin(rej, new Error('no credential'))) });
  gid.prompt((n) => {
    if (n.isNotDisplayed && n.isNotDisplayed()) fin(rej, new Error('gis not shown: ' + (n.getNotDisplayedReason ? n.getNotDisplayedReason() : '')));
    else if (n.isSkippedMoment && n.isSkippedMoment()) fin(rej, new Error('gis skipped: ' + (n.getSkippedReason ? n.getSkippedReason() : '')));
    else if (n.isDismissedMoment && n.isDismissedMoment() && n.getDismissedReason() !== 'credential_returned') { const e = new Error('gis closed'); e.gisCancelled = true; fin(rej, e); }
  });
  setTimeout(() => fin(rej, new Error('gis timeout')), 120000);
}));

// Signed out: a Sign in button, shown at once (it starts Firebase when tapped). Signed in: the profile picture opens a menu
// with Sign out (app/main.js). Visitors we know are signed in get no button; the menu appears once Firebase is in.
const mountAuthUi = (force) => {
  const navr = document.querySelector('.navr');
  if (!navr || document.getElementById('authBtn') || (flagged() && !force)) return;
  if (force && document.getElementById('meWrap') && !document.getElementById('meWrap').hidden && getComputedStyle(document.getElementById('meWrap')).display !== 'none') return;
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'authBtn'; b.className = 'authbtn';
  b.textContent = 'Sign in';
  b.addEventListener('click', () => { window.reelSignIn(); });
  navr.appendChild(b);
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountAuthUi()); else mountAuthUi();
// A visitor this browser remembers as signed in gets no button at first (the profile picture follows). If the sign-in check
// hasn't answered after a few seconds (slow network, blocked storage, a session that ended elsewhere), show Sign in anyway;
// it goes again if the check then finds them signed in.
if (flagged()) setTimeout(() => { if (!authKnown) mountAuthUi(true); }, 5000);

// ---- the sign-in window: Continue with Google / Apple on one side, why to sign in on the other (a bottom sheet on a phone) ----
// Needs no Firebase to show. Apple is shown only when firebase-config.js sets window.REEL_APPLE_SIGNIN = true (it needs an
// Apple Developer account and the Apple provider switched on in Firebase Authentication).
const SI_CSS = '.si-ov{position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(5,4,8,.72);font-family:Inter,Arial,sans-serif}' +
  '.si{position:relative;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:auto 1fr;width:860px;max-width:100%;max-height:100%;overflow:auto;background:#15131B;color:#F4F1EA;border:1px solid #2A2633;border-radius:20px;box-shadow:0 24px 60px rgba(0,0,0,.55)}' +
  '.si-head{grid-column:1;grid-row:1;padding:44px 40px 0;display:flex;flex-direction:column;gap:8px}' +
  '.si-brand{display:block;height:30px;width:auto;max-width:none;align-self:flex-start;object-fit:contain;margin-bottom:10px}' +
  '.si h2{margin:0;font-size:28px;line-height:1.2;font-weight:800}.si-sub{margin:0;font-size:15px;line-height:1.5;color:#B9B4C2}' +
  '.si-act{grid-column:1;grid-row:2;padding:22px 40px 32px;display:flex;flex-direction:column;gap:10px}' +
  '.si-btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:50px;border-radius:25px;font:600 15px Inter,Arial,sans-serif;cursor:pointer;border:1px solid transparent}' +
  '.si-btn[disabled]{opacity:.6;cursor:default}.si-g{background:#fff;color:#1F1F1F}.si-a{background:#000;color:#fff;border-color:#4A4555}' +
  '.si-btn svg{width:20px;height:20px;flex:none}' +
  '.si-terms{margin:12px 0 0;font-size:12px;line-height:1.5;color:#9F99AA}.si-terms a{color:#F5A524;text-decoration:underline}.si-terms a:hover{color:#FFC35C}' +
  '.si-err{margin:4px 0 0;font-size:13px;color:#FF9E8F}' +
  '.si-later{align-self:flex-start;height:44px;padding:0;border:0;background:none;color:#D9D5DF;font:600 14px Inter,Arial,sans-serif;cursor:pointer}' +
  '.si-why{grid-column:2;grid-row:1 / 3;padding:44px 40px 32px;background:#1B1922;border-left:1px solid #2A2633;display:flex;flex-direction:column;gap:22px;justify-content:center}' +
  '.si-why h3{margin:0;font-size:18px;font-weight:800}.si-why ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:20px}' +
  '.si-why li{display:flex;gap:14px;align-items:flex-start}.si-ic{flex:none;width:36px;height:36px;border-radius:10px;background:rgba(245,165,36,.14);display:flex;align-items:center;justify-content:center}' +
  '.si-ic svg{width:20px;height:20px}.si-why b{display:block;font-size:15px;color:#F4F1EA}.si-why span.d{display:block;margin-top:3px;font-size:14px;line-height:1.45;color:#B9B4C2}' +
  '.si-x{position:absolute;top:8px;right:8px;z-index:1;width:44px;height:44px;border:0;background:none;color:#B9B4C2;cursor:pointer;display:flex;align-items:center;justify-content:center}' +
  '.si button:focus-visible,.si a:focus-visible{outline:2px solid #F5A524;outline-offset:2px}' +
  '@media (max-width:719px){.si-ov{align-items:flex-end;padding:0}.si{display:flex;flex-direction:column;width:100%;border-radius:20px 20px 0 0;border-width:1px 0 0}' +
  '.si-head{padding:14px 20px 0}.si-head:before{content:"";width:40px;height:4px;border-radius:2px;background:#3A3545;margin:0 auto 10px}.si h2{font-size:21px}.si-brand,.si-sub{display:none}' +
  '.si-why{order:2;padding:16px 20px 4px;background:none;border:0;gap:14px;justify-content:flex-start}.si-why h3{display:none}.si-why ul{gap:14px}.si-ic{width:32px;height:32px;border-radius:9px}.si-ic svg{width:18px;height:18px}.si-why b{font-size:14px}.si-why span.d{font-size:13px}' +
  '.si-act{order:3;padding:18px 20px calc(24px + env(safe-area-inset-bottom))}.si-terms{text-align:center}.si-later{align-self:center}.si-x{top:2px}}';

const SI_GOOGLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 01-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.81z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.94H1.28v3.09A12 12 0 0012 24z"/><path fill="#FBBC05" d="M5.29 14.3A7.2 7.2 0 014.9 12c0-.8.14-1.57.39-2.3V6.61H1.28A12 12 0 000 12c0 1.94.46 3.77 1.28 5.39l4.01-3.09z"/><path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 001.28 6.61l4.01 3.09C6.23 6.86 8.88 4.75 12 4.75z"/></svg>';
const SI_APPLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>';
const SI_WHY = [
  ['<path d="M6 3h12v18l-6-4-6 4z"/>', 'My Watchlist', 'Keep every title you want to watch in one place.'],
  ['<path d="M18 16V11a6 6 0 10-12 0v5l-2 2h16z"/><path d="M10 21h4"/>', 'Reminders that reach you', 'Get told when a film opens in theatres or lands on OTT.'],
  ['<path d="M7 11v9H4v-9zM7 11l4-8c2 0 3 1 3 3v3h5a2 2 0 012 2l-1 6a2 2 0 01-2 2H7"/>', 'Your ratings, remembered', 'Mark Must watch, Liked it or Meh and keep the record.'],
  ['<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>', 'Personalised recommendations', 'Tonight and Home suggest titles tailored to your taste.']
];
let siOpen = null, siErr = null;
function signInFailed() { if (siErr) siErr.textContent = 'Couldn’t sign in. Please try again.'; }
function openSignIn(reason) {
  if (siOpen) return;
  const el = (tag, attrs, kids) => { const n = document.createElement(tag); for (const k in attrs || {}) { if (k === 'text') n.textContent = attrs[k]; else if (k === 'html') n.innerHTML = attrs[k]; else n.setAttribute(k, attrs[k]); } (kids || []).forEach((c) => n.appendChild(c)); return n; };
  if (!document.getElementById('si-css')) { const st = el('style', { id: 'si-css' }); st.textContent = SI_CSS; document.head.appendChild(st); }
  const prev = document.activeElement, prevOverflow = document.body.style.overflow;
  const close = () => { if (!siOpen) return; document.removeEventListener('keydown', onKey, true); ov.remove(); document.body.style.overflow = prevOverflow; siOpen = null; siErr = null; if (prev && prev.focus) try { prev.focus(); } catch (e) {} };
  const btn = (cls, svg, label, provider) => {
    const b = el('button', { type: 'button', class: 'si-btn ' + cls, html: svg }); b.appendChild(document.createTextNode(label));
    b.addEventListener('click', async () => {
      const all = ov.querySelectorAll('.si-btn'); all.forEach((x) => { x.disabled = true; }); siErr.textContent = '';
      try { const fn = providerSignIn || await Promise.race([signInWhenReady, new Promise((_, no) => setTimeout(() => no(new Error('not ready')), 15000))]); await fn(provider); close(); }
      catch (e) { all.forEach((x) => { x.disabled = false; }); if (!siErr.textContent) signInFailed(); }
    });
    return b;
  };
  const head = el('div', { class: 'si-head' }, [el('img', { class: 'si-brand', src: '/logo.webp', alt: 'MoodnFlix', width: 148, height: 30 }), el('h2', { id: 'si-t', text: reason || 'Sign in to MoodnFlix' }), el('p', { class: 'si-sub', text: 'One tap and you’re in. No password to remember.' })]);
  siErr = el('p', { class: 'si-err', role: 'alert' });
  const x = el('button', { type: 'button', class: 'si-x', 'aria-label': 'Close', html: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 4l10 10M14 4L4 14"/></svg>' });
  x.addEventListener('click', close);
  const later = el('button', { type: 'button', class: 'si-later', text: 'Not now' }); later.addEventListener('click', close);
  const act = el('div', { class: 'si-act' }, [btn('si-g', SI_GOOGLE, 'Continue with Google', 'google')]);
  if (window.REEL_APPLE_SIGNIN === true) act.appendChild(btn('si-a', SI_APPLE, 'Continue with Apple', 'apple'));
  act.appendChild(siErr);
  act.appendChild(el('p', { class: 'si-terms', html: 'By signing in you agree to our <a href="/terms">terms of service</a> and <a href="/privacy">privacy policy</a>.' }));
  act.appendChild(later);
  const why = el('div', { class: 'si-why' }, [el('h3', { text: 'It’s so much better when you sign in' }), el('ul', {}, SI_WHY.map((w) => el('li', {}, [el('span', { class: 'si-ic', html: '<svg viewBox="0 0 24 24" fill="none" stroke="#F5A524" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + w[0] + '</svg>' }), el('div', {}, [el('b', { text: w[1] }), el('span', { class: 'd', text: w[2] })])])))]);
  const box = el('section', { class: 'si', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'si-t' }, [x, head, why, act]);
  const ov = el('div', { class: 'si-ov' }, [box]);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = Array.from(box.querySelectorAll('button:not([disabled]),a[href]')); if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', onKey, true);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(ov); siOpen = ov;
  const g = box.querySelector('.si-g'); if (g) g.focus();
}
