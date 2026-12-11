
window.ReelAdmin = function (env) {
  var SECTIONS = ['In theatres', 'Coming soon', 'On OTT', 'Older releases', 'TV shows'];
  var RELEASED_IN = ['India only', 'US only', 'Worldwide'];
  var FILTERS = ['All', 'In theatres', 'Coming soon', 'On OTT', 'Older releases', 'TV shows', 'Films not in Google', 'TV not in Google', 'Missing info', 'Missing photos', 'Missing posters', 'Missing trailers', 'Missing songs', 'Missing interviews', 'Missing cast', 'Missing characters', 'Missing synopsis', 'Missing OTT name', 'No OTT link'];
  var VIDEO_KINDS = ['Trailer', 'Teaser', 'Promo', 'Song', 'Soundtrack', 'Episode', 'Clip'];
  var EXTRA_KINDS = ['Announcement', 'Trailer breakdown', 'Post-credit scene breakdown', 'Post-credit scenes compilation'];
  var POSTER_KINDS = ['Main', 'Character', 'Regional', 'IMAX & formats', 'Teaser'];
  // A poster shows on the site only once one of the last two is picked.
  var POSTER_PERMS = ['Choose permission', 'Distributor permission', 'Official art, re-hosted'];
  var REQUIRED = [
    ['synopsis', 'Synopsis'], ['releaseDate', 'Release date'], ['languages', 'Languages'], ['genre', 'Genre'],
    ['runtime', 'Runtime'], ['certificate', 'Certificate'], ['posterUrl', 'Poster'], ['bannerUrl', 'Banner']
  ];

  var db = null, assets = null, canWrite = true, canUpload = false;
  var movies = [];          // [{id, data}]
  var bkRefresh = null; // relabels the partner switcher as names and links are edited
  var bkTab = { id: null, i: 0 }; // which booking partner the Buy tickets switcher shows
  var linksOpenFor = null;  // the title whose folded Buy tickets card was opened
  var currentId = null;
  var draft = null;         // working copy of current movie
  var dirty = false;
  var saving = false;
  var filter = 'All', missF = [], fieldF = [], query = '', langF = '', yearF = '', genreF = '', seoF = '', starF = '', statusF = 'published', typeF = '', seoVotes = null, sortKey = 'release', sortDir = 'desc', pageNo = 1, PAGE = 50;
  var pendingSwitch = null; // unused since titles open on their own page
  var page = 'titles', wantSlug = null, go = function (u) { location.href = u; };
  var featuredMode = false, featured = [], featImages = {}, featLoaded = false, featWriting = false;
  var popularMode = false, popOrder = [], popLoaded = false, popWriting = false, popDragging = false, popVerdicts = null, popShowAll = false;
  var peopleMode = false, people = {}, peopleQ = '', peopleMissingOnly = false, peopleFilters = {}, peoplePage = 1, PEOPLE_PAGE = 50, dupCache = { sig: null, map: {} };
  function personKey(name) { return (name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); }
  function personPhoto(name) { var p = people[personKey(name)]; return p && safeUrl(p.photoUrl) ? p.photoUrl : ''; }
  // Upload a picked or dropped image as someone's photo.
  function uploadPhotoFile(name, f, btn) {
    if (!canUpload) { setStatus('Uploads need editor access.'); return; }
    if (!personKey(name)) { setStatus('Type the person’s name first.'); return; }
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { setStatus('Use a PNG, JPEG or WebP image.'); return; }
    if (f.size > 10 * 1024 * 1024) { setStatus('That image is over 10 MB.'); return; }
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    setStatus('Uploading photo of ' + name + '…');
    assets.upload(f).then(function (res) {
      return db.doc('people/' + personKey(name)).set({ name: (people[personKey(name)] && people[personKey(name)].name) || name.trim(), photoUrl: res.url, photoId: res.id, updatedAt: new Date().toISOString() }, { merge: true });
    }).then(function () { setStatus('Photo saved for ' + name + '. It now shows on every title they’re in.'); })
      .catch(function (e) { setStatus('Couldn’t save the photo' + (e && e.message ? ': ' + e.message : '') + '.'); })
      .then(function () { if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); } });
  }
  function pickPhoto(name, btn) {
    if (!canUpload) { setStatus('Uploads need editor access.'); return; }
    if (!personKey(name)) { setStatus('Type the person’s name first.'); return; }
    var fi = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr' });
    document.body.appendChild(fi);
    fi.addEventListener('change', function () { var f = fi.files[0]; fi.remove(); uploadPhotoFile(name, f, btn); });
    fi.click();
  }
  // Make an element accept a dropped image file for this person. getName() is read at drop time.
  function dropPhoto(el, getName, btn) {
    if (!canUpload) return;
    function hasFile(e) { var t = e.dataTransfer && e.dataTransfer.types; return t && Array.prototype.indexOf.call(t, 'Files') !== -1; }
    el.addEventListener('dragover', function (e) { if (!hasFile(e)) return; e.preventDefault(); el.classList.add('photo-over'); });
    el.addEventListener('dragleave', function (e) { if (e.target === el || !el.contains(e.relatedTarget)) el.classList.remove('photo-over'); });
    el.addEventListener('drop', function (e) {
      if (!hasFile(e)) return; e.preventDefault(); e.stopPropagation(); el.classList.remove('photo-over');
      var f = e.dataTransfer.files[0]; uploadPhotoFile(getName(), f, btn);
    });
  }
  var POP_OPTS = [['', 'Popular: automatic'], ['pin', 'Popular: always'], ['hide', 'Popular: never']];
  function setPopular(key, name, v) {
    var body = { popular: v === 'hide' ? 'hide' : '', updatedAt: new Date().toISOString() }; if (!people[key]) body.name = name;
    var order = pinnedKeys().filter(function (k) { return k !== key; }); if (v === 'pin') order.push(key);
    var p1 = writePopOrder(order), p2 = (v === 'hide' || (people[key] && people[key].popular)) ? db.doc('people/' + key).set(body, { merge: true }) : Promise.resolve();
    return Promise.all([p1, p2]).then(function () { setStatus(name + (v === 'pin' ? ' will always show in Popular.' : v === 'hide' ? ' won’t show in Popular.' : ' is back to automatic for Popular.')); })
      .catch(function (e) { setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }
  // ---------- popular cast (settings/popular.order = pinned people, in order; people/<key>.popular = 'hide' keeps someone out) ----------
  function pinnedKeys() {
    var out = popOrder.slice();
    Object.keys(people).forEach(function (k) { if (people[k].popular === 'pin' && out.indexOf(k) === -1) out.push(k); }); // older per-person pins
    return out.filter(function (k) { return !(people[k] && people[k].popular === 'hide'); });
  }
  function popState(k) { return pinnedKeys().indexOf(k) !== -1 ? 'pin' : (people[k] && people[k].popular === 'hide') ? 'hide' : ''; }
  // Visitors load the catalogue from a file built at deploy time; this list tells them about deletions since then.
  function tombstone(kind, id) {
    var ref = db.doc('settings/deleted');
    return ref.get().then(function (s) {
      var d = s.exists ? s.data() : {}, now = new Date().toISOString();
      var body = { movies: d.movies || [], people: d.people || [], updatedAt: now };
      body[kind] = body[kind].filter(function (x) { return x && x.id !== id; }).concat([{ id: id, at: now }]).slice(-500);
      return ref.set(body);
    }).catch(function () {});
  }
  function writePopOrder(next) {
    popWriting = true; popOrder = next.slice(); renderPopCount(); if (popularMode) renderPopular();
    return db.doc('settings/popular').set({ order: next, updatedAt: new Date().toISOString() }).then(function () {
      popWriting = false;
      // older per-person pins now live in the list; clear them so there is one source of truth
      Object.keys(people).forEach(function (k) { if (people[k].popular === 'pin') db.doc('people/' + k).set({ popular: '' }, { merge: true }); });
    }).catch(function (e) { popWriting = false; setStatus('Couldn’t save the Popular list' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }
  function renderPopCount() { var el = $('popCount'); if (el) el.textContent = popLoaded ? String(pinnedKeys().length) : ''; }
  // Same ranking as the People page: billing, recent work, verdicts, photo.
  function autoPopular() {
    var CREW = /(director|producer|music|writer|screenplay|composer|cinematograph|editor)/i;
    var td = new Date(), today = td.getFullYear() + '-' + String(td.getMonth() + 1).padStart(2, '0') + '-' + String(td.getDate()).padStart(2, '0');
    var cutoff = String(td.getFullYear() - 2), idx = {};
    movies.forEach(function (m) {
      var d = m.data, cast = d.cast || [], seen = {};
      var up = d.releaseDate ? d.releaseDate > today : d.section === 'Coming soon';
      var fresh = (d.releaseDate || '') >= cutoff || up ? 1.5 : 1, buzz = 1 + Math.min((popVerdicts && popVerdicts[m.id]) || 0, 50) / 25, ai = 0;
      function add(name, w, crew) {
        var k = personKey(name); if (!k) return;
        var p = idx[k] || (idx[k] = { key: k, name: name.trim(), pop: 0, n: 0, acting: false });
        if (!crew) p.acting = true;
        if (seen[k]) return; seen[k] = 1; p.n++; p.pop += w;
      }
      cast.forEach(function (c) {
        if (!(c.name || '').trim()) return;
        var crew = CREW.test(c.role || ''), bill = crew ? (/direct|music|composer/i.test(c.role) ? 2 : 1) : (ai < 3 ? 4 : ai < 6 ? 2 : 1);
        if (!crew) ai++; add(c.name, bill * fresh * buzz, crew);
      });
      String(d.director || '').split(/,| and /).forEach(function (x) { x = x.trim(); if (x) add(x, 2 * fresh * buzz, true); });
    });
    return Object.keys(idx).map(function (k) { var p = idx[k]; if (people[k] && people[k].name) p.name = people[k].name; if (personPhoto(p.name)) p.pop *= 1.2; return p; })
      .sort(function (a, b) { return b.pop - a.pop || a.name.localeCompare(b.name); });
  }
  function renderPopular() {
    var main = $('main'); main.innerHTML = '';
    if (!popVerdicts) {
      popVerdicts = {};
      db.collection('verdicts').get().then(function (snap) { var c = {}; snap.docs.forEach(function (d) { var v = (d.data() || {}).v || {}; Object.keys(v).forEach(function (id) { c[id] = (c[id] || 0) + 1; }); }); popVerdicts = c; if (popularMode && !popDragging) renderPopular(); }).catch(function () {});
    }
    var TOTAL = 120, ranked = autoPopular(), byKey = {}; ranked.forEach(function (p) { byKey[p.key] = p; });
    var pins = pinnedKeys(), hidden = Object.keys(people).filter(function (k) { return people[k].popular === 'hide'; });
    function nameOf(k) { return (people[k] && people[k].name) || (byKey[k] && byKey[k].name) || k; }
    function meta(k) { var p = byKey[k]; return p ? p.n + (p.n === 1 ? ' title' : ' titles') : 'Not on any title yet'; }
    var autoList = ranked.filter(function (p) { return pins.indexOf(p.key) === -1 && hidden.indexOf(p.key) === -1; }).slice(0, Math.max(0, TOTAL - pins.length));
    var rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:8px 10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)';
    var head = h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'People page · Popular' }), h('h1', { text: 'Popular cast' })]),
        h('div', { class: 'sub', text: pins.length + ' added by hand · ' + Math.min(TOTAL, pins.length + autoList.length) + ' shown in total' })]),
      h('div', { class: 'note', text: 'Popular on the People page shows the people you add here first, in this order, then fills the rest of the ' + TOTAL + ' places automatically by billing, recent work and audience verdicts. Drag rows (or use ↑ ↓) to reorder. Hidden people never appear in Popular.' })
    ]);
    // add someone
    var addIn = h('input', { class: 'in', id: 'popAdd', list: 'peopleNames', placeholder: 'Type a name…', autocomplete: 'off', disabled: !canWrite });
    namesDatalist();
    var addMsg = h('div', { class: 'err', hidden: true });
    function doAdd() {
      var k = personKey(addIn.value); addMsg.hidden = true;
      if (!k) { addMsg.hidden = false; addMsg.textContent = 'Type a name first.'; return; }
      var known = people[k] || byKey[k] || allPeople().some(function (p) { return p.key === k; });
      if (!known) { addMsg.hidden = false; addMsg.textContent = 'No one called “' + addIn.value.trim() + '” on MoodnFlix yet. Pick a name from the list.'; return; }
      if (pins.indexOf(k) !== -1) { addMsg.hidden = false; addMsg.textContent = nameOf(k) + ' is already in the list.'; return; }
      setPopular(k, nameOf(k), 'pin'); addIn.value = '';
    }
    addIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    head.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'popAdd', text: 'Add someone to Popular' }),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [h('span', { style: 'flex:1;min-width:220px' }, [addIn]), h('button', { type: 'button', class: 'btn primary', text: 'Add to Popular', disabled: !canWrite, on: { click: doAdd } })]), addMsg]));
    main.appendChild(head);

    // pinned, draggable
    var pinCard = h('section', { class: 'card' }, [h('div', { class: 'head' }, [h('h2', { text: 'Added by hand · shown first' }), h('span', { class: 'sub', text: pins.length ? 'Drag to reorder' : '' })])]);
    var list = h('div', { class: 'rows', id: 'popPins' });
    if (!pins.length) list.appendChild(h('div', { class: 'empty', style: 'padding:20px', text: 'No one added yet. Add someone above, or use Pin on an automatic pick below.' }));
    function move(from, to) { if (to < 0 || to >= pins.length || from === to) return; var n = pins.slice(), x = n.splice(from, 1)[0]; n.splice(to, 0, x); writePopOrder(n).then(function () { setStatus('Order saved'); }); }
    var dragFrom = null;
    pins.forEach(function (k, i) {
      var nm = nameOf(k);
      var row = h('div', { class: 'poprow', draggable: canWrite ? 'true' : 'false', 'data-i': String(i), style: rowStyle + ';cursor:' + (canWrite ? 'grab' : 'default') }, [
        h('span', { 'aria-hidden': 'true', style: 'color:var(--dim);font-size:18px;letter-spacing:-2px;user-select:none', text: '⋮⋮' }),
        h('span', { style: 'font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:20px;width:28px;text-align:center;color:var(--accent)', text: String(i + 1) }),
        avatarBtn(nm, 44),
        h('span', { style: 'flex:1;min-width:160px' }, [h('div', { style: 'font-weight:600', text: nm }), h('div', { class: 'note', text: meta(k) })]),
        h('span', { style: 'display:flex;gap:6px' }, [
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + nm + ' up', text: '↑', disabled: i === 0 || !canWrite, on: { click: function () { move(i, i - 1); } } }),
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + nm + ' down', text: '↓', disabled: i === pins.length - 1 || !canWrite, on: { click: function () { move(i, i + 1); } } }),
          h('button', { type: 'button', class: 'btn small danger', text: 'Remove', disabled: !canWrite, on: { click: function () { setPopular(k, nm, ''); } } })
        ])
      ]);
      row.addEventListener('dragstart', function (e) { dragFrom = i; popDragging = true; row.style.opacity = '.4'; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (x) {} });
      row.addEventListener('dragend', function () { row.style.opacity = ''; popDragging = false; list.querySelectorAll('.poprow').forEach(function (r) { r.style.boxShadow = ''; }); });
      row.addEventListener('dragover', function (e) { if (dragFrom === null) return; e.preventDefault(); var r = row.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2; list.querySelectorAll('.poprow').forEach(function (x) { x.style.boxShadow = ''; }); row.style.boxShadow = after ? '0 3px 0 var(--accent)' : '0 -3px 0 var(--accent)'; });
      row.addEventListener('drop', function (e) {
        e.preventDefault(); if (dragFrom === null) return;
        var r = row.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2, to = i + (after ? 1 : 0);
        if (dragFrom < to) to--;
        var f = dragFrom; dragFrom = null; popDragging = false; move(f, to);
      });
      list.appendChild(row);
    });
    pinCard.appendChild(list); main.appendChild(pinCard);

    // automatic picks
    var autoCard = h('section', { class: 'card' }, [h('div', { class: 'head' }, [h('h2', { text: 'Filled automatically · next ' + autoList.length }), h('span', { class: 'sub', text: 'Pin to move someone into your list' })])]);
    var al = h('div', { class: 'rows' });
    (popShowAll ? autoList : autoList.slice(0, 30)).forEach(function (p, i) {
      al.appendChild(h('div', { style: rowStyle }, [
        h('span', { style: 'width:28px;text-align:center;color:var(--muted);font-weight:700', text: String(pins.length + i + 1) }),
        avatarBtn(p.name, 36),
        h('span', { style: 'flex:1;min-width:160px' }, [h('div', { style: 'font-weight:600', text: p.name }), h('div', { class: 'note', text: p.n + (p.n === 1 ? ' title' : ' titles') + (p.acting ? '' : ' · crew') })]),
        h('span', { style: 'display:flex;gap:6px' }, [
          h('button', { type: 'button', class: 'btn small', text: 'Pin', disabled: !canWrite, on: { click: function () { setPopular(p.key, p.name, 'pin'); } } }),
          h('button', { type: 'button', class: 'btn small', text: 'Hide', disabled: !canWrite, on: { click: function () { setPopular(p.key, p.name, 'hide'); } } })
        ])
      ]));
    });
    autoCard.appendChild(al);
    if (autoList.length > 30) autoCard.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-top:10px', text: popShowAll ? 'Show fewer' : 'Show all ' + autoList.length, on: { click: function () { popShowAll = !popShowAll; renderPopular(); } } }));
    main.appendChild(autoCard);

    // hidden
    var hidCard = h('section', { class: 'card' }, [h('div', { class: 'head' }, [h('h2', { text: 'Hidden from Popular' + (hidden.length ? ' · ' + hidden.length : '') })])]);
    var hl = h('div', { class: 'rows' });
    if (!hidden.length) hl.appendChild(h('div', { class: 'note', text: 'No one hidden. Use Hide on an automatic pick to keep someone out of Popular.' }));
    hidden.forEach(function (k) {
      var nm = nameOf(k);
      hl.appendChild(h('div', { style: rowStyle }, [avatarBtn(nm, 36), h('span', { style: 'flex:1;min-width:160px' }, [h('div', { style: 'font-weight:600', text: nm }), h('div', { class: 'note', text: meta(k) })]),
        h('button', { type: 'button', class: 'btn small', text: 'Unhide', disabled: !canWrite, on: { click: function () { setPopular(k, nm, ''); } } })]));
    });
    hidCard.appendChild(hl); main.appendChild(hidCard);
  }
  function removePhoto(name) {
    db.doc('people/' + personKey(name)).set({ photoUrl: '', photoId: '', updatedAt: new Date().toISOString() }, { merge: true }).then(function () { setStatus('Photo removed for ' + name + '.'); }).catch(function () { setStatus('Couldn’t remove the photo.'); });
  }
  function avatarBtn(name, size) {
    var url = personPhoto(name);
    var b = h('button', { type: 'button', class: 'pav' + (url ? ' has' : ''), 'data-pkey': personKey(name), style: (size ? 'width:' + size + 'px;height:' + size + 'px;' : '') + bgUrl(url),
      'aria-label': (url ? 'Change photo of ' : 'Add photo of ') + (name || 'this person'), title: url ? 'Change photo' : 'Add photo', text: url ? '' : '📷', disabled: !canUpload });
    b.addEventListener('click', function () { pickPhoto(b._name || name, b); });
    b._name = name;
    dropPhoto(b, function () { return b._name || name; }, b);
    return b;
  }
  function refreshAvatars() {
    document.querySelectorAll('#view-admin [data-pkey]').forEach(function (b) {
      var url = personPhoto(b._name || ''); b.setAttribute('style', (b.style.width ? 'width:' + b.style.width + ';height:' + b.style.height + ';' : '') + bgUrl(url));
      b.classList.toggle('has', !!url); b.textContent = url ? '' : '📷';
    });
  }
  // Names in a title's Director field ("A, B" or "A and B"). Directors have person pages too, cast row or not.
  function directorNames(d) { return String(d.director || '').split(/,| and /).map(function (x) { return x.trim(); }).filter(Boolean); }
  function allPeople() {
    var map = {};
    var add = function (name, m) {
      var k = personKey(name); if (!k) return;
      if (!map[k]) map[k] = { name: String(name).trim(), titles: [] };
      if (map[k].titles.indexOf(m.data.title) === -1) map[k].titles.push(m.data.title);
    };
    movies.forEach(function (m) { (m.data.cast || []).forEach(function (c) { add(c.name, m); }); directorNames(m.data).forEach(function (n) { add(n, m); }); });
    Object.keys(people).forEach(function (k) { if (!map[k] && people[k].name) map[k] = { name: people[k].name, titles: [] }; });
    return Object.keys(map).map(function (k) { return { key: k, name: map[k].name, titles: map[k].titles }; })
      .sort(function (a, b) { return b.titles.length - a.titles.length || a.name.localeCompare(b.name); });
  }
  // ---------- person pages in Google ----------
  // Same rule as scripts/build.mjs (indexedPerson): a person's page is in Google with a bio, or a photo and PERSON_PHOTO
  // titles with content, or PERSON_TITLES titles with content. A title has content with a story, a poster or a YouTube video;
  // only published titles count. Bios from the editorial file (content/bios.json) count too: the build lists them.
  var PERSON_TITLES = 8, PERSON_PHOTO = 4, bioFile = {};
  fetch('/bio-file-ids.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : []; }).then(function (ids) {
    (ids || []).forEach(function (id) { bioFile[id] = 1; }); if (peopleMode) renderPeople();
  }).catch(function () {});
  // Published titles per person: { all, rich } counts. Work it out once per draw and pass it to personSeo.
  function personTitleCounts() {
    var map = {};
    movies.forEach(function (m) {
      var d = m.data; if (d.published === false) return;
      var rich = !!(storyLen(d, m.id) || safeUrl(d.posterUrl) || hasYt(d)), cast = d.cast || [];
      var add = function (k) { if (!k) return; var e = map[k] || (map[k] = { all: {}, rich: {} }); e.all[m.id] = 1; if (rich) e.rich[m.id] = 1; };
      cast.forEach(function (c) { add(personKey(c.name)); });
      String(d.director || '').split(/,| and /).map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (n) {
        var k = personKey(n); if (!cast.some(function (c) { return personKey(c.name) === k; })) add(k);
      });
    });
    Object.keys(map).forEach(function (k) { map[k] = { all: Object.keys(map[k].all).length, rich: Object.keys(map[k].rich).length }; });
    return map;
  }
  function personSeo(k, counts) {
    var c = (counts || personTitleCounts())[k] || { all: 0, rich: 0 }, st = people[k] || {}, r = c.rich;
    var bio = !!String(st.bio || '').trim() || !!bioFile[k], photo = !!safeUrl(st.photoUrl);
    var nt = function (n) { return n + ' title' + (n === 1 ? '' : 's'); };
    if (!c.all) return { on: false, page: false, short: 'No page', text: 'No public page: not credited on any published title.' };
    if (bio) return { on: true, short: 'Indexable', text: 'Indexable: has a bio.' };
    if (photo && r >= PERSON_PHOTO) return { on: true, short: 'Indexable', text: 'Indexable: has a photo and ' + nt(r) + ' with content.' };
    if (r >= PERSON_TITLES) return { on: true, short: 'Indexable', text: 'Indexable: ' + nt(r) + ' with content.' };
    var mt = function (n) { return n + ' more title' + (n === 1 ? '' : 's'); }, ways = ['add a short bio'];
    if (photo) ways.push('credit them on ' + mt(PERSON_PHOTO - r) + ' with content');
    else if (r >= PERSON_PHOTO) ways.push('add a photo');
    else ways.push('add a photo and credit them on ' + mt(PERSON_PHOTO - r) + ' with content', 'credit them on ' + mt(PERSON_TITLES - r) + ' with content');
    return { on: false, page: true, short: 'Not indexable', text: 'Not indexable (' + nt(r) + ' with content' + (photo ? ', has a photo' : ', no photo') + '). To become indexable at the next deploy: ' +
      ways.join(', or ') + '. A title has content when it has a story, a poster or a YouTube video.' };
  }
  function renderPeopleCount() {
    var el = $('peopleCount'); if (!el) return;
    var list = allPeople(), withPhoto = list.filter(function (p) { return personPhoto(p.name); }).length;
    el.textContent = String(list.length); el.title = withPhoto + ' with photos';
  }
  // ---------- cast & crew directory ----------
  function compactKey(name) { return personKey(name).replace(/-/g, ''); }
  function editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 3) return 99;
    var prev = [], cur, i, j; for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) { cur = [i]; for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
    return prev[b.length];
  }
  function similarPeople(name, list, exceptKey) {
    var a = compactKey(name); if (a.length < 4) return [];
    return (list || allPeople()).filter(function (p) {
      if (p.key === exceptKey || p.key === personKey(name)) return false;
      var b = compactKey(p.name); if (!b) return false;
      if (a === b) return true;
      var lim = Math.min(a.length, b.length) >= 10 ? 2 : 1;
      if (Math.abs(a.length - b.length) <= lim && editDistance(a, b) <= lim) return true;
      var lo = a.length < b.length ? a : b, hi = a.length < b.length ? b : a;
      return lo.length >= 6 && hi.indexOf(lo) !== -1 && hi.length - lo.length <= 4;
    });
  }
  // Same matching rules as similarPeople, but for everyone at once: each compact key is worked out once,
  // and names are only compared with others of a similar length.
  function findDupes(list) {
    // Index-based, so it stays fast with thousands of people. Matches similarPeople's rules:
    // same compact key, an edit distance of 1 (2 for names of 10+ letters), or one name inside the other.
    var items = list.map(function (p) { return { p: p, c: compactKey(p.name) }; }).filter(function (x) { return x.c.length >= 3; });
    var dels = {}, subs = {}, out = {}, seen = {};
    function dropOne(set, w) { for (var i = 0; i < w.length; i++) set[w.slice(0, i) + w.slice(i + 1)] = 1; }
    function variants(w) {
      var v = {}; v[w] = 1; dropOne(v, w);
      if (w.length >= 10) Object.keys(v).forEach(function (x) { if (x.length === w.length - 1) dropOne(v, x); });
      return Object.keys(v);
    }
    items.forEach(function (x, i) {
      variants(x.c).forEach(function (v) { (dels[v] = dels[v] || []).push(i); });
      for (var L = Math.max(6, x.c.length - 4); L < x.c.length; L++) for (var st = 0; st + L <= x.c.length; st++) {
        var sub = x.c.substr(st, L); (subs[sub] = subs[sub] || {})[i] = 1;
      }
    });
    function link(i, j) {
      if (i === j) return; var k = i < j ? i + ',' + j : j + ',' + i; if (seen[k]) return; seen[k] = 1;
      var A = items[i], B = items[j]; if (A.p.key === B.p.key) return;
      var a = A.c, b = B.c, hit = a === b;
      if (!hit) { var lim = Math.min(a.length, b.length) >= 10 ? 2 : 1; hit = Math.abs(a.length - b.length) <= lim && editDistance(a, b) <= lim; }
      if (!hit) { var lo = a.length < b.length ? a : b, hi = a.length < b.length ? b : a; hit = lo.length >= 6 && hi.indexOf(lo) !== -1 && hi.length - lo.length <= 4; }
      if (hit) { if (a.length >= 4) (out[A.p.key] = out[A.p.key] || []).push(B.p); if (b.length >= 4) (out[B.p.key] = out[B.p.key] || []).push(A.p); }
    }
    Object.keys(dels).forEach(function (v) { var g = dels[v]; if (g.length > 1) for (var x = 0; x < g.length; x++) for (var y = x + 1; y < g.length; y++) link(g[x], g[y]); });
    items.forEach(function (x, i) { var hs = subs[x.c]; if (hs) Object.keys(hs).forEach(function (j) { link(i, +j); }); });
    return out;
  }
  function personPageUrl(key) { return location.origin + '/person/' + key; }
  function namesDatalist() {
    var dl = $('peopleNames');
    if (!dl) { dl = h('datalist', { id: 'peopleNames' }); document.body.appendChild(dl); }
    dl.innerHTML = '';
    allPeople().forEach(function (p) { dl.appendChild(h('option', { value: p.name })); });
    return dl;
  }
  // Rename everywhere: every title's cast entry for oldKey becomes newName; the people record moves too.
  function renamePerson(oldKey, newName, opts) {
    opts = opts || {};
    newName = (newName || '').trim(); var newKey = personKey(newName);
    if (!newKey) return Promise.reject(new Error('Enter a name.'));
    var jobs = [];
    movies.forEach(function (m) {
      var cast = (m.data.cast || []), hit = false, up = {};
      var next = cast.map(function (c) { if (personKey(c.name) === oldKey) { hit = true; return Object.assign({}, c, { name: newName, role: c.role || '' }); } return c; });
      if (hit) {
        // drop a duplicate row if the title already had the target person with the same role
        var seen = {}; next = next.filter(function (c) { var k = personKey(c.name) + '|' + (c.role || '') + '|' + (c.character || ''); if (seen[k]) return false; seen[k] = 1; return true; });
        up.cast = next;
      }
      // The Director field too: rename the matching name, keep the others and their separators, and drop a repeat.
      if (directorNames(m.data).some(function (n) { return personKey(n) === oldKey; })) {
        var parts = String(m.data.director).split(/(,\s*| and )/), names = [], out = [];
        for (var i = 0; i < parts.length; i += 2) {
          var nm = parts[i].trim(), lead = parts[i].match(/^\s*/)[0], trail = parts[i].match(/\s*$/)[0];
          if (personKey(nm) === oldKey) nm = newName;
          if (nm && names.indexOf(personKey(nm)) !== -1) continue; // already listed
          if (nm) names.push(personKey(nm));
          if (out.length) out.push(parts[i - 1] || ', ');
          out.push(nm ? lead + nm + trail : parts[i]);
        }
        up.director = out.join('').trim();
      }
      if (!up.cast && up.director === undefined) return;
      up.updatedAt = new Date().toISOString();
      jobs.push(db.doc('movies/' + m.id).update(up));
    });
    var from = people[oldKey], to = people[newKey];
    if (oldKey !== newKey) {
      var merged = { name: (to && to.name) || newName, updatedAt: new Date().toISOString() };
      ['photoUrl', 'photoId', 'bio', 'birthday', 'birthplace', 'gender', 'popular'].forEach(function (f) { var v = (to && to[f]) || (from && from[f]) || ''; if (v) merged[f] = v; });
      ['aka'].forEach(function (f) { var v = (to && to[f] && to[f].length ? to[f] : (from && from[f]) || []); if (v.length) merged[f] = v; });
      if (from && from.name && personKey(from.name) !== newKey) { var ak = (merged.aka || []).slice(); if (ak.indexOf(from.name) === -1) ak.push(from.name); merged.aka = ak.slice(0, 10); }
      if (from || to) jobs.push(db.doc('people/' + newKey).set(merged, { merge: true }));
      if (from) jobs.push(db.doc('people/' + oldKey).delete().then(function () { return tombstone('people', oldKey); }));
      var oi = popOrder.indexOf(oldKey);
      if (oi !== -1) { var no = popOrder.slice(); if (no.indexOf(newKey) === -1) no[oi] = newKey; else no.splice(oi, 1); jobs.push(writePopOrder(no)); }
    } else if (from) jobs.push(db.doc('people/' + newKey).set({ name: newName, updatedAt: new Date().toISOString() }, { merge: true }));
    return Promise.all(jobs).then(function () { return jobs.length; });
  }
  // Add / edit a person: name, short bio, photo. opts: { name, key (existing), onSaved(name) }
  function openPersonForm(opts) {
    opts = opts || {};
    var existing = opts.key ? people[opts.key] || {} : {};
    var startName = opts.key ? (existing.name || opts.name || '') : (opts.name || '');
    var back = h('div', { style: 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px' });
    var nameIn = h('input', { class: 'in', id: 'pf_name', placeholder: 'Full name as credited', autocomplete: 'off' }); nameIn.value = startName;
    var bioIn = h('textarea', { class: 'in', id: 'pf_bio', rows: 4, placeholder: 'Optional. One or two lines, e.g. “Hindi film actor known for…”' }); bioIn.value = existing.bio || '';
    var bdayIn = h('input', { class: 'in', id: 'pf_bday', type: 'date', min: '1880-01-01', max: new Date().toISOString().slice(0, 10) }); bdayIn.value = existing.birthday || '';
    var bplaceIn = h('input', { class: 'in', id: 'pf_bplace', maxlength: 120, placeholder: 'e.g. Kotagiri, Tamil Nadu, India' }); bplaceIn.value = existing.birthplace || '';
    var genderIn = h('select', { class: 'in', id: 'pf_gender' }, [['', 'Not set'], ['Female', 'Female'], ['Male', 'Male'], ['Non-binary', 'Non-binary']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: (existing.gender || '') === o[0] }); }));
    var popIn = h('select', { class: 'in', id: 'pf_pop' }, POP_OPTS.map(function (o) { return h('option', { value: o[0], text: o[1].replace('Popular: ', '').replace(/^./, function (c) { return c.toUpperCase(); }), selected: (opts.key ? popState(opts.key) : '') === o[0] }); }));
    var akaIn = h('input', { class: 'in', id: 'pf_aka', placeholder: 'Other spellings or names, separated by commas' }); akaIn.value = (existing.aka || []).join(', ');
    var photo = { url: safeUrl(existing.photoUrl) || '', id: existing.photoId || '' };
    var pv = h('div', { style: 'width:96px;height:96px;border-radius:50%;background:#2E2A38 center top/cover no-repeat;flex:0 0 auto;' + bgUrl(photo.url) });
    var msg = h('div', { class: 'err', hidden: true }), warn = h('div', { class: 'warn', hidden: true });
    var url = h('div', { class: 'note' });
    function check() {
      var k = personKey(nameIn.value); url.textContent = k ? 'Page: ' + personPageUrl(k) : '';
      warn.hidden = true; warn.innerHTML = '';
      if (!k) return;
      if (!opts.key && (people[k] || allPeople().some(function (p) { return p.key === k; }))) { warn.hidden = false; warn.textContent = 'This person already exists. Saving will update their details.'; return; }
      var sim = similarPeople(nameIn.value, null, opts.key);
      if (sim.length) {
        warn.hidden = false; warn.appendChild(document.createTextNode('Similar name already listed: '));
        sim.slice(0, 3).forEach(function (p, i) {
          if (i) warn.appendChild(document.createTextNode(', '));
          warn.appendChild(h('button', { type: 'button', class: 'btn small', style: 'height:28px;margin:2px 0', text: 'Use “' + p.name + '”', on: { click: function () { close(); if (opts.onSaved) opts.onSaved(p.name); } } }));
        });
      }
    }
    nameIn.addEventListener('input', check);
    var upBtn = h('button', { type: 'button', class: 'btn small', text: photo.url ? 'Change photo' : 'Upload photo', disabled: !canUpload, on: { click: function () {
      var fi = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr' }); document.body.appendChild(fi);
      fi.addEventListener('change', function () {
        var f = fi.files[0]; fi.remove(); if (!f) return;
        if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { msg.hidden = false; msg.textContent = 'Use a PNG, JPEG or WebP image.'; return; }
        if (f.size > 10 * 1024 * 1024) { msg.hidden = false; msg.textContent = 'That image is over 10 MB.'; return; }
        upBtn.disabled = true; upBtn.textContent = 'Uploading…';
        assets.upload(f).then(function (r) { photo = { url: r.url, id: r.id }; pv.setAttribute('style', pv.getAttribute('style').replace(/background-image:[^;]*;?/, '') + bgUrl(r.url)); upBtn.textContent = 'Change photo'; })
          .catch(function (e) { msg.hidden = false; msg.textContent = 'Upload failed' + (e && e.message ? ': ' + e.message : '') + '.'; upBtn.textContent = 'Upload photo'; })
          .then(function () { upBtn.disabled = false; });
      }); fi.click();
    } } });
    var saveB = h('button', { type: 'button', class: 'btn primary', text: opts.key ? 'Save' : 'Add person', on: { click: save } });
    function close() { back.remove(); document.removeEventListener('keydown', esc); }
    function esc(e) { if (e.key === 'Escape') close(); }
    function save() {
      var name = nameIn.value.trim(), k = personKey(name);
      if (!k) { msg.hidden = false; msg.textContent = 'Enter a name.'; nameIn.focus(); return; }
      saveB.disabled = true; saveB.textContent = 'Saving…'; msg.hidden = true;
      var p = Promise.resolve();
      if (opts.key && opts.key !== k) p = renamePerson(opts.key, name);
      p.then(function () {
        var body = { name: name, bio: bioIn.value.trim().slice(0, 600), updatedAt: new Date().toISOString(),
          birthday: /^\d{4}-\d{2}-\d{2}$/.test(bdayIn.value) ? bdayIn.value : '',
          birthplace: bplaceIn.value.trim().slice(0, 120), gender: genderIn.value,
          aka: akaIn.value.split(',').map(function (x) { return x.trim().slice(0, 80); }).filter(function (x, i, a) { return x && personKey(x) !== k && a.indexOf(x) === i; }).slice(0, 10) };
        if (photo.url) { body.photoUrl = photo.url; body.photoId = photo.id; }
        return db.doc('people/' + k).set(body, { merge: true }).then(function () { if (popIn.value !== popState(k)) return setPopular(k, name, popIn.value); });
      }).then(function () {
        setStatus((opts.key ? 'Saved ' : 'Added ') + name + '. Page: /person/' + k);
        close(); if (opts.onSaved) opts.onSaved(name);
      }).catch(function (e) { saveB.disabled = false; saveB.textContent = opts.key ? 'Save' : 'Add person'; msg.hidden = false; msg.textContent = 'Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'; });
    }
    var box = h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pf_t', class: 'card', style: 'width:min(520px,100%);max-height:90vh;overflow:auto' }, [
      h('div', { class: 'head' }, [h('h2', { id: 'pf_t', text: opts.key ? 'Edit ' + startName : 'Add a cast or crew member' }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })]),
      h('div', { style: 'display:flex;gap:16px;align-items:center;flex-wrap:wrap' }, [pv, h('div', {}, [upBtn, h('div', { class: 'note', style: 'margin-top:6px', text: 'Square headshot you have the rights to use.' })])]),
      opts.key ? (function () { var g = personSeo(opts.key); return h('div', { class: g.on ? 'note' : 'warn', text: (g.on ? '✓ ' : '') + g.text }); })() : null,
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'pf_name', text: 'Name' }), nameIn, url, warn,
        opts.key ? h('div', { class: 'note', text: 'Changing the name updates it on every title they appear in.' }) : null]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'pf_bio', text: 'Short bio' }), bioIn]),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [
        h('div', { class: 'field', style: 'flex:0 0 170px' }, [h('label', { class: 'l', for: 'pf_bday', text: 'Birthday' }), bdayIn]),
        h('div', { class: 'field', style: 'flex:1 1 200px' }, [h('label', { class: 'l', for: 'pf_bplace', text: 'Birthplace' }), bplaceIn])]),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [
        h('div', { class: 'field', style: 'flex:1 1 180px' }, [h('label', { class: 'l', for: 'pf_gender', text: 'Gender' }), genderIn, h('div', { class: 'note', text: 'Used for the Male and Female actor filters on People.' })]),
        h('div', { class: 'field', style: 'flex:1 1 180px' }, [h('label', { class: 'l', for: 'pf_pop', text: 'Popular list' }), popIn, h('div', { class: 'note', text: 'Automatic ranks by billing, recent work and verdicts.' })])]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'pf_aka', text: 'Also known as' }), akaIn, h('div', { class: 'note', text: 'Search finds them by these names too.' })]),
      msg,
      h('div', { style: 'display:flex;gap:10px;justify-content:flex-end' }, [h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', on: { click: close } }), saveB])
    ]);
    back.appendChild(box);
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    document.addEventListener('keydown', esc);
    document.body.appendChild(back);
    check(); nameIn.focus();
  }
  // ---------- one person's edit page: /admin/people/<key> ----------
  // Profile fields, the public page's Google title and description (the same rule as the site, app/about.js), their
  // coming-soon titles (published or not), released titles with no OTT name, and every credit with its role, character
  // and billing. Profile and credit edits save together; Publish, OTT names and Remove save straight away.
  var personEdMode = false, peWant = '', pe = null;
  // Credits that are a kind of on-screen work rather than a character (kept in Credit, not moved to Character).
  var PE_PLAIN = /^(as\s+)?(cast|actor|actress|lead|self|host|co-host|judge|narrator|guest|presenter|anchor|mentor|contestant)\b/i;
  function peIsTv(d) { return d.section === 'TV shows'; }
  function peUpcoming(d) { return !peIsTv(d) && (d.releaseDate ? d.releaseDate > todayStr() : d.section === 'Coming soon'); }
  function peLang(d) { return (Array.isArray(d.languages) ? d.languages[0] : String(d.languages || d.language || '').split(/[,;]/)[0].trim()) || ''; }
  function peWhen(d, c) { if (peIsTv(d)) { var ys = String((c && c.year) || d.releaseDate || '').match(/\d{4}/g); return ys ? ys.sort().pop() : ''; } return d.releaseDate || ''; }
  function peSvcs(d) { return peUpcoming(d) || d.section === 'In theatres' ? [] : String(d.platform || '').split('/').map(function (x) { return x.trim(); }).filter(Boolean); }
  // Every credit for key: one row per cast entry, plus a row for a Director-field name with no cast entry.
  function personCredits(key) {
    var out = [];
    movies.forEach(function (m) {
      var cast = m.data.cast || [], inCast = false;
      cast.forEach(function (c, i) { if (personKey(c.name) === key) { inCast = true; out.push({ m: m, idx: i, c: c, crew: CREDIT_CREW.test(c.role || '') }); } });
      if (!inCast && directorNames(m.data).some(function (n) { return personKey(n) === key; })) out.push({ m: m, idx: -1, c: { name: '', role: 'Director' }, crew: true });
    });
    return out.sort(function (a, b) { return peWhen(b.m.data, b.c).localeCompare(peWhen(a.m.data, a.c)); });
  }
  var PE_FACTS = [['born', 'Born', 'e.g. 5 April 1996 · 30 years, Virajpet, Karnataka'], ['occupation', 'Occupation', 'e.g. Actor, Producer'], ['yearsActive', 'Years active', 'e.g. 2016–present'], ['languages', 'Languages', 'e.g. Telugu, Hindi, Kannada, Tamil'], ['knownFor', 'Known for', 'e.g. Pushpa, Animal'], ['spouse', 'Spouse', 'e.g. [Vijay Deverakonda](/person/vijay-deverakonda) (m. 2026)'], ['parents', 'Parents', 'e.g. Madan Mandanna, Suman Mandanna'], ['siblings', 'Siblings', ''], ['education', 'Education', '']];
  function peStart(key) {
    var st = people[key] || {}, any = personCredits(key)[0];
    var name = st.name || (any && any.c.name) || (allPeople().filter(function (p) { return p.key === key; })[0] || {}).name || '';
    pe = { key: key, d: { name: name, bio: st.bio || '', birthday: st.birthday || '', birthplace: st.birthplace || '', gender: st.gender || '', aka: (st.aka || []).slice(), pop: popState(key), seoTitle: st.seoTitle || '', seoDescription: st.seoDescription || '', facts: Object.assign({}, st.facts || {}), factsHide: Object.assign({}, st.factsHide || {}), photos: (st.photos || []).map(function (q) { return { url: q.url, id: q.id || '', credit: q.credit || '', w: q.w || 0, h: q.h || 0, caption: q.caption || '', rel: q.rel || '', added: q.added || '', featUntil: q.featUntil || '' }; }) },
      cr: {}, ott: {}, dirty: false, saving: false, tab: 'miss', crTab: 'all', q: '', crAll: false };
  }
  // When a Cloudinary photo was uploaded: its address carries the upload time as /v<seconds>/. '' when it doesn't.
  function cldAdded(u) { var m = /\/upload\/(?:[^/]+\/)*v(\d{9,11})\//.exec(String(u || '')); return m ? new Date(+m[1] * 1000).toISOString() : ''; }
  function fmtAdded(iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function peTouch() { if (pe && !pe.dirty) { pe.dirty = true; peBar(); } }
  function peBar() {
    var el = $('peState'); if (el) { el.textContent = pe.saving ? 'Saving…' : pe.dirty ? 'Unsaved changes' : 'All changes saved'; el.className = pe.dirty || pe.saving ? 'pe-dirty' : 'note'; }
    var s = $('peSave'); if (s) s.disabled = !canWrite || !pe.dirty || pe.saving;
    var x = $('peDiscard'); if (x) x.disabled = !pe.dirty || pe.saving;
  }
  // Published titles only, the way the build and the app work out the page's title and description.
  function peSeoText(key, cred, d) {
    var pub = cred.filter(function (x) { return x.m.data.published !== false; }), seen = {}, titles = [];
    pub.forEach(function (x) { var t = seen[x.m.id]; if (!t) { t = seen[x.m.id] = { m: x.m, acting: false, crew: false, when: '' }; titles.push(t); } if (x.crew) t.crew = true; else t.acting = true; var w = peWhen(x.m.data, x.c); if (w > t.when) t.when = w; });
    titles.sort(function (a, b) { return b.when.localeCompare(a.when); });
    var acting = titles.filter(function (t) { return t.acting; }), crew = titles.filter(function (t) { return t.crew; });
    var up = titles.filter(function (t) { return peUpcoming(t.m.data); }).sort(function (a, b) { return (a.m.data.releaseDate || '9999').localeCompare(b.m.data.releaseDate || '9999'); });
    var th = function (t) { return !peUpcoming(t.m.data) && t.m.data.section === 'In theatres'; };
    var streams = titles.filter(function (t) { return peSvcs(t.m.data).length; }), bySvc = {};
    streams.forEach(function (t) { peSvcs(t.m.data).forEach(function (s) { bySvc[s] = (bySvc[s] || 0) + 1; }); });
    var svcNames = Object.keys(bySvc).sort(function (a, b) { return bySvc[b] - bySvc[a] || a.localeCompare(b); });
    var latest = titles.filter(function (t) { return !peUpcoming(t.m.data) && t.when; })[0], today = todayStr();
    var seo = window.RS_ABOUT && RS_ABOUT.personSeo ? RS_ABOUT.personSeo({ name: d.name || key, gender: d.gender, bio: d.bio, total: titles.length, tvOnly: titles.length > 0 && titles.every(function (t) { return peIsTv(t.m.data); }),
      upcoming: up.map(function (t) { return { title: t.m.data.title, date: t.m.data.releaseDate || '' }; }),
      latest: latest && { title: latest.m.data.title, year: latest.when.slice(0, 4), theatres: th(latest), platform: peSvcs(latest.m.data).join(' / ') },
      streaming: streams.length, services: svcNames, picks: streams.filter(function (t) { return t.acting || !acting.length; }).slice(0, 4).map(function (t) { return t.m.data.title; }),
      famous: (acting.length ? acting : crew).filter(function (t) { return t.when && t.when <= today && !peUpcoming(t.m.data); }).slice(0, 4).map(function (t) { return t.m.data.title; }) }) : { title: '', description: '' };
    return { seo: seo, titles: titles, up: up, streams: streams, bySvc: bySvc, svcNames: svcNames, theatres: titles.filter(th) };
  }
  function renderPersonEdit(force) {
    var main = $('main'), key = peWant;
    if (!pe || pe.key !== key) peStart(key);
    // A data update while someone is typing: keep the page as it is (the draft lives in pe, so nothing is lost).
    if (!force && main.querySelector('.pe') && document.activeElement && document.activeElement.closest && document.activeElement.closest('#main') && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    if (!force && !pe.dirty) { var ui = { tab: pe.tab, crTab: pe.crTab, q: pe.q, crAll: pe.crAll, missAll: pe.missAll, ott: pe.ott }, nm = pe.d.name; peStart(key); Object.assign(pe, ui); if (!pe.d.name) pe.d.name = nm; }
    var same = !!main.querySelector('.pe[data-k="' + key + '"]'), keepY = window.scrollY;
    main.innerHTML = '';
    var cred = personCredits(key), st = people[key] || {}, d = pe.d;
    var list = allPeople(), li = list.map(function (p) { return p.key; }).indexOf(key);
    if (!cred.length && !people[key]) {
      main.appendChild(h('div', { class: 'crumbs' }, [h('a', { href: '/admin/people', text: '← All cast & crew' })]));
      main.appendChild(h('div', { class: 'empty', text: moviesLoaded ? 'No one at this address. They may have been renamed or merged.' : 'Loading…' }));
      return;
    }
    var info = peSeoText(key, cred, d), g = personSeo(key);
    var nUnpub = Object.keys(cred.reduce(function (o, x) { if (x.m.data.published === false) o[x.m.id] = 1; return o; }, {})).length;
    var nTitles = Object.keys(cred.reduce(function (o, x) { o[x.m.id] = 1; return o; }, {})).length;
    var pron = d.gender === 'Male' ? 'his' : d.gender === 'Female' ? 'her' : 'their';
    var roleWords = []; if (cred.some(function (x) { return !x.crew; })) roleWords.push('Actor');
    cred.forEach(function (x) { if (x.crew) { var w = String(x.c.role || 'Director').replace(/\s*\(.*?\)/g, '').replace(/^(co-|executive )/i, '').trim(); w = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); if (roleWords.indexOf(w) === -1) roleWords.push(w); } });
    var wrap = h('div', { class: 'pe', 'data-k': key }); main.appendChild(wrap);

    // Crumbs: back, previous / next person (most titles first, in the Cast & crew list you came from), public page.
    // With a search or filters on in Cast & crew, step through that same list (this person stays in it even if an edit moves them out).
    var keep = filteredPeopleKeys(list), navList = keep ? list.filter(function (p) { return keep[p.key] || p.key === key; }) : list;
    var ni = navList.map(function (p) { return p.key; }).indexOf(key);
    var prev = ni > 0 ? navList[ni - 1] : null, next = ni !== -1 && ni < navList.length - 1 ? navList[ni + 1] : null;
    wrap.appendChild(h('div', { class: 'crumbs' }, [h('a', { href: '/admin/people', text: '← All cast & crew' }),
      h('span', { class: 'tnav' }, [prev ? h('a', { class: 'tnav-a', href: '/admin/people/' + prev.key, title: 'Previous: ' + prev.name, text: '‹ ' + prev.name }) : null, next ? h('a', { class: 'tnav-a', href: '/admin/people/' + next.key, title: 'Next: ' + next.name, text: next.name + ' ›' }) : null]),
      h('a', { href: '/person/' + key, target: '_blank', rel: 'noopener', text: 'View public page ↗' })]));

    // Header: photo, name, address, Google status, Save.
    wrap.appendChild(h('section', { class: 'card pe-head', 'aria-label': 'Person' }, [
      avatarBtn(d.name || key, 88),
      h('div', { class: 'pe-id' }, [
        roleWords.length ? h('div', { class: 'pe-kick', text: roleWords.slice(0, 3).join(' · ') }) : null,
        h('h1', { class: 'pe-name', text: d.name || key }),
        h('div', { class: 'pe-meta' }, [h('a', { href: '/person/' + key, target: '_blank', rel: 'noopener', text: '/person/' + key }),
          h('button', { type: 'button', class: 'linkbtn', text: 'Copy URL', on: { click: function () { copyToClipboard(personPageUrl(key), 'Copied ' + personPageUrl(key)); } } }),
          h('span', { class: g.on ? 'pe-ok' : 'warn', title: g.text, text: (g.on ? '✓ ' : '') + g.short }),
          h('span', { class: 'note', text: nTitles + (nTitles === 1 ? ' title' : ' titles') + (nUnpub ? ' · ' + nUnpub + ' not published' : '') })])
      ]),
      h('div', { class: 'pe-save' }, [h('span', { id: 'peState', class: 'note', text: '' }),
        h('div', { style: 'display:flex;gap:8px' }, [h('button', { type: 'button', class: 'btn ghost', id: 'peDiscard', text: 'Discard', on: { click: function () { pe = null; renderPersonEdit(true); setStatus('Changes discarded.'); } } }),
          h('button', { type: 'button', class: 'btn primary', id: 'peSave', text: 'Save', on: { click: peSaveAll } })])])
    ]));

    var cols = h('div', { class: 'pe-cols' }), left = h('div', { class: 'pe-main' }), side = h('aside', { class: 'pe-side' });
    cols.appendChild(left); cols.appendChild(side); wrap.appendChild(cols);
    function fld(id, label, el, note, wide) { return h('div', { class: 'field' + (wide ? ' wide' : '') }, [h('label', { class: 'l', for: id, text: label }), el, note ? h('div', { class: 'note', text: note }) : null]); }
    function bind(el, k, after) { el.addEventListener('input', function () { pe.d[k] = el.value; peTouch(); if (after) after(); }); el.addEventListener('change', function () { pe.d[k] = el.value; peTouch(); if (after) after(); }); return el; }

    // Profile
    var nameIn = bind(h('input', { class: 'in', id: 'pe_name', autocomplete: 'off', disabled: !canWrite }), 'name', peGoogle); nameIn.value = d.name;
    var bioIn = bind(h('textarea', { class: 'in', id: 'pe_bio', rows: 4, maxlength: 600, disabled: !canWrite, placeholder: 'One or two lines in our own words, e.g. “Hindi film actor known for…”' }), 'bio', function () { bioN.textContent = pe.d.bio.length + ' / 600'; peGoogle(); }); bioIn.value = d.bio;
    var bioN = h('span', { class: 'note', text: d.bio.length + ' / 600' });
    var bdayIn = bind(h('input', { class: 'in', id: 'pe_bday', type: 'date', min: '1880-01-01', max: todayStr(), disabled: !canWrite }), 'birthday'); bdayIn.value = d.birthday;
    var bplIn = bind(h('input', { class: 'in', id: 'pe_bplace', maxlength: 120, placeholder: 'e.g. Kotagiri, Tamil Nadu, India', disabled: !canWrite }), 'birthplace'); bplIn.value = d.birthplace;
    var gIn = bind(h('select', { class: 'in', id: 'pe_gender', disabled: !canWrite }, [['', 'Not set'], ['Female', 'Female'], ['Male', 'Male'], ['Non-binary', 'Non-binary']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: d.gender === o[0] }); })), 'gender', peGoogle);
    var popIn = bind(h('select', { class: 'in', id: 'pe_pop', disabled: !canWrite }, [['', 'Automatic'], ['pin', 'Always popular'], ['hide', 'Never popular']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: d.pop === o[0] }); })), 'pop');
    var akaBox = h('div', { class: 'pe-aka' });
    function drawAka() {
      akaBox.innerHTML = '';
      pe.d.aka.forEach(function (a) { akaBox.appendChild(h('span', { class: 'gchip' }, [a, h('button', { type: 'button', class: 'gx', 'aria-label': 'Remove ' + a, text: '×', disabled: !canWrite, on: { click: function () { pe.d.aka = pe.d.aka.filter(function (x) { return x !== a; }); peTouch(); drawAka(); } } })])); });
      var ai = h('input', { class: 'in', id: 'pe_aka', placeholder: 'Add a name, then Enter', style: 'width:240px', disabled: !canWrite || pe.d.aka.length >= 10 });
      ai.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ',') return; e.preventDefault();
        var v = ai.value.trim().slice(0, 80); if (!v || personKey(v) === personKey(pe.d.name) || pe.d.aka.indexOf(v) !== -1) { ai.value = ''; return; }
        pe.d.aka.push(v); peTouch(); drawAka(); var n = $('pe_aka'); if (n) n.focus();
      });
      akaBox.appendChild(ai);
    }
    drawAka();
    left.appendChild(h('section', { class: 'card', 'aria-labelledby': 'pe_h_prof' }, [h('h2', { id: 'pe_h_prof', text: 'Profile' }),
      h('div', { class: 'pe-grid' }, [
        fld('pe_name', 'Name', nameIn, 'Changing the name renames them on every title and moves the page to the new address.', true),
        h('div', { class: 'field wide' }, [h('div', { style: 'display:flex;justify-content:space-between;gap:10px' }, [h('label', { class: 'l', for: 'pe_bio', text: 'Short bio' }), bioN]), bioIn,
          h('div', { class: 'note', text: 'In our own words (Wikipedia and Wikidata only). Its first sentence joins the Google description when there is room.' })]),
        fld('pe_bday', 'Birthday', bdayIn), fld('pe_bplace', 'Birthplace', bplIn),
        fld('pe_gender', 'Gender', gIn, 'Sets his / her / their on the page and the Male and Female filters on People.'),
        fld('pe_pop', 'Popular list', popIn, 'Automatic ranks by billing, recent work and verdicts.'),
        h('div', { class: 'field wide' }, [h('label', { class: 'l', for: 'pe_aka', text: 'Also known as' }), akaBox, h('div', { class: 'note', text: 'Search finds them by these names too.' })])
      ]),
      (function () {
        var box = h('div', { class: 'pe-photos' }), grid = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px;margin-top:10px' }), msg = h('div', { class: 'note', role: 'status' });
        var phSeen = {}, phTitles = cred.map(function (x) { return x.m; }).filter(function (m) { if (phSeen[m.id]) return false; phSeen[m.id] = 1; return true; })
          .sort(function (a, b) { return String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); });
        var phDrag = -1;
        function drawPh() {
          grid.innerHTML = '';
          pe.d.photos.forEach(function (q, i) {
            var ci = h('input', { class: 'in', maxlength: 120, placeholder: 'Credit, e.g. Wikimedia Commons / Name', 'aria-label': 'Credit for photo ' + (i + 1), disabled: !canWrite }); ci.value = q.credit || '';
            ci.addEventListener('input', function () { q.credit = ci.value; peTouch(); });
            // Caption: one line about where or what the photo is (photo viewer, featured home card, alt text).
            var capN = h('span', { class: 'note', style: 'margin:0', text: String(q.caption || '').length + ' / 80' });
            var capIn = h('input', { class: 'in', maxlength: 80, placeholder: 'Caption, e.g. At the Thamma trailer launch, Mumbai', 'aria-label': 'Caption for photo ' + (i + 1), disabled: !canWrite }); capIn.value = q.caption || '';
            capIn.addEventListener('input', function () { q.caption = capIn.value; capN.textContent = capIn.value.length + ' / 80'; peTouch(); });
            // Related title: one of their own titles; the film's name in the caption links to its page.
            var relSel = h('select', { class: 'in', 'aria-label': 'Related title for photo ' + (i + 1), disabled: !canWrite }, [h('option', { value: '', text: 'Related title (optional)' })].concat(phTitles.map(function (m) {
              return h('option', { value: m.id, text: (m.data.title || m.id) + (m.data.releaseDate ? ' (' + String(m.data.releaseDate).slice(0, 4) + ')' : ''), selected: q.rel === m.id }); })));
            if (q.rel && !phTitles.some(function (m) { return m.id === q.rel; })) relSel.appendChild(h('option', { value: q.rel, text: q.rel, selected: true }));
            relSel.addEventListener('change', function () { q.rel = relSel.value; peTouch(); });
            var added = q.added || '', dateLine = h('div', { class: 'note', style: 'margin:0', text: added ? 'Added ' + fmtAdded(added) : (cldAdded(q.url) ? 'Added ' + fmtAdded(cldAdded(q.url)) + ' (from the upload, not saved yet)' : 'Date added not known') });
            var td = new Date().toISOString().slice(0, 10), featOn = !!(q.featUntil && q.featUntil >= td);
            var featCb = h('input', { type: 'checkbox', checked: featOn, disabled: !canWrite });
            var featTx = h('span', { text: featOn ? 'Featured on home · until ' + q.featUntil : 'Feature on home (7 days)' });
            featCb.addEventListener('change', function () {
              if (featCb.checked) { var u = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10); q.featUntil = u; featTx.textContent = 'Featured on home · until ' + u; }
              else { q.featUntil = ''; featTx.textContent = 'Feature on home (7 days)'; }
              peTouch();
            });
            var extra = [h('div', { style: 'display:flex;flex-direction:column;gap:3px' }, [capIn, capN]), relSel, dateLine,
              h('label', { style: 'display:flex;align-items:center;gap:6px;font-size:13px', title: 'Puts this star first in the home Latest photos row, with this photo as the cover, for 7 days' }, [featCb, featTx])];
            var tile = h('div', { style: 'display:flex;flex-direction:column;gap:6px;border-radius:10px;padding:2px', 'data-i': String(i) });
            // Drag a photo onto another to move it there (mouse and trackpad). The ← → and First buttons do the same and work on touch screens.
            var im = h('img', { src: q.url, alt: '', title: canWrite ? 'Drag to reorder' : '', draggable: canWrite ? 'true' : 'false', style: 'width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:8px;cursor:' + (canWrite ? 'grab' : 'default'), loading: 'lazy' });
            if (canWrite) {
              im.addEventListener('dragstart', function (e) { phDrag = i; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (_) {} tile.style.opacity = '.45'; });
              im.addEventListener('dragend', function () { phDrag = -1; tile.style.opacity = ''; [].forEach.call(grid.children, function (c) { c.style.outline = ''; }); });
              tile.addEventListener('dragover', function (e) { if (phDrag < 0) return; e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch (_) {} tile.style.outline = '2px solid #F5A524'; });
              tile.addEventListener('dragleave', function () { tile.style.outline = ''; });
              tile.addEventListener('drop', function (e) { e.preventDefault(); tile.style.outline = ''; var from = phDrag; phDrag = -1; if (from < 0 || from === i) return; pe.d.photos.splice(i, 0, pe.d.photos.splice(from, 1)[0]); peTouch(); drawPh(); });
            }
            [im, ci].concat(extra, [
              h('div', { style: 'display:flex;gap:6px' }, [
                h('button', { type: 'button', class: 'btn small', text: '←', title: 'Move earlier', 'aria-label': 'Move photo ' + (i + 1) + ' earlier', disabled: !canWrite || i === 0, on: { click: function () { var t = pe.d.photos[i - 1]; pe.d.photos[i - 1] = pe.d.photos[i]; pe.d.photos[i] = t; peTouch(); drawPh(); } } }),
                h('button', { type: 'button', class: 'btn small', text: '→', title: 'Move later', 'aria-label': 'Move photo ' + (i + 1) + ' later', disabled: !canWrite || i === pe.d.photos.length - 1, on: { click: function () { var t = pe.d.photos[i + 1]; pe.d.photos[i + 1] = pe.d.photos[i]; pe.d.photos[i] = t; peTouch(); drawPh(); } } }),
                h('button', { type: 'button', class: 'btn small', text: 'First', title: 'Make this the first photo', disabled: !canWrite || i === 0, on: { click: function () { pe.d.photos.unshift(pe.d.photos.splice(i, 1)[0]); peTouch(); drawPh(); } } }),
                h('button', { type: 'button', class: 'btn small danger', text: 'Remove', disabled: !canWrite, on: { click: function () { pe.d.photos.splice(i, 1); peTouch(); drawPh(); } } })])]).forEach(function (c) { tile.appendChild(c); });
            grid.appendChild(tile);
          });
        }
        var add = h('button', { type: 'button', class: 'btn small', text: 'Add photos', disabled: !canWrite || !canUpload, on: { click: function () {
          var fi = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, class: 'sr' }); document.body.appendChild(fi);
          fi.addEventListener('change', function () {
            var files = Array.prototype.slice.call(fi.files); fi.remove();
            var jobs = files.filter(function (f) { return /^image\/(png|jpeg|webp)$/.test(f.type) && f.size <= 10 * 1024 * 1024; });
            if (pe.d.photos.length + jobs.length > 60) { msg.textContent = 'Up to 60 photos per person.'; return; }
            if (jobs.length < files.length) msg.textContent = 'Skipped files that are not PNG, JPEG or WebP, or are over 10 MB.'; else msg.textContent = '';
            if (!jobs.length) return; add.disabled = true; msg.textContent = 'Uploading ' + jobs.length + (jobs.length === 1 ? ' photo…' : ' photos…');
            Promise.all(jobs.map(function (f) { return assets.upload(f).then(function (res) { return new Promise(function (ok) { var im = new Image(); im.onload = function () { ok({ url: res.url, id: res.id, credit: '', w: im.naturalWidth, h: im.naturalHeight, added: new Date().toISOString() }); }; im.onerror = function () { ok({ url: res.url, id: res.id, added: new Date().toISOString(), credit: '', w: 0, h: 0 }); }; im.src = res.url; }); }); }))
              .then(function (r) { r.forEach(function (q) { pe.d.photos.push(q); }); peTouch(); drawPh(); msg.textContent = 'Added ' + r.length + '. Add a credit for each, drag photos (or use ← →) to set the order, then Save.'; })
              .catch(function (e) { msg.textContent = 'Upload failed' + (e && e.message ? ': ' + e.message : '') + '.'; })
              .then(function () { add.disabled = !canWrite || !canUpload; });
          });
          fi.click();
        } } });
        drawPh();
        box.appendChild(h('h3', { text: 'Photos (Photos tab on the page)' })); box.appendChild(h('div', { class: 'note', text: 'Only upload photos MoodnFlix may use, and credit the source. They show in the order below on the person page and open full size with their credit and the moodnflix.com watermark. A caption (our own words: the event, film or shoot; no private places) shows in the photo viewer and as the photo’s description. Feature on home puts this star first in the home Latest photos row, with that photo as the cover, for 7 days.' }));
        // Fill missing photo dates: every person's photos with no saved date get the upload time from their Cloudinary address.
        var fillBtn = h('button', { type: 'button', class: 'btn small', text: 'Fill missing photo dates', title: 'For every person: photos with no date get the time they were uploaded to Cloudinary', disabled: !canWrite, style: 'margin-left:8px', on: { click: function () {
          var todo = Object.keys(people).filter(function (k) { return (people[k].photos || []).some(function (q) { return q && !q.added && cldAdded(q.url); }); });
          // This person's unsaved edit gets the dates too (saved with it); their stored record is left to that Save.
          var mineN = 0; pe.d.photos.forEach(function (q) { if (!q.added && cldAdded(q.url)) { q.added = cldAdded(q.url); mineN++; } });
          if (mineN) { peTouch(); drawPh(); }
          todo = todo.filter(function (k) { return k !== pe.key; });
          if (!todo.length) { msg.textContent = mineN ? 'Dates filled for ' + mineN + ' photo' + (mineN === 1 ? '' : 's') + ' here. Save to keep them. No other person needed any.' : 'Every photo already has a date (or none is on Cloudinary).'; return; }
          fillBtn.disabled = true; msg.textContent = 'Filling dates for ' + todo.length + ' people…';
          Promise.all(todo.map(function (k) {
            var ph = (people[k].photos || []).map(function (q) { var o = Object.assign({}, q); if (!o.added && cldAdded(o.url)) o.added = cldAdded(o.url); return o; });
            return db.doc('people/' + k).update({ photos: ph, updatedAt: new Date().toISOString() }).then(function () { people[k].photos = ph; return 1; });
          })).then(function (r) { msg.textContent = 'Filled photo dates for ' + r.length + ' other people' + (mineN ? ', and ' + mineN + ' photo' + (mineN === 1 ? '' : 's') + ' here (Save to keep them)' : '') + '.'; })
            .catch(function (e) { msg.textContent = 'Couldn’t fill every date' + (e && e.message ? ': ' + e.message : '') + '.'; })
            .then(function () { fillBtn.disabled = !canWrite; });
        } } });
        box.appendChild(add); box.appendChild(fillBtn); box.appendChild(msg); box.appendChild(grid);
        return box;
      })(),
      h('div', { class: 'pe-qf' }, [h('h3', { text: 'Quick facts (About box on the page)' }),
        h('div', { class: 'note', text: 'Leave a row empty to show the automatic value (Born, Occupation, Years active, Languages and Known for come from the page itself; Spouse, Parents, Siblings and Education only show once filled in). To link a person MoodnFlix has a page for, write [Name](/person/their-slug). Untick Show to hide a row.' })].concat(PE_FACTS.map(function (f) {
          var inp = h('input', { class: 'in', id: 'pe_f_' + f[0], maxlength: 240, placeholder: f[2], disabled: !canWrite, style: 'flex:1;min-width:0' }); inp.value = d.facts[f[0]] || '';
          inp.addEventListener('input', function () { pe.d.facts[f[0]] = inp.value; peTouch(); });
          var cb = h('input', { type: 'checkbox', id: 'pe_fs_' + f[0], checked: !d.factsHide[f[0]], disabled: !canWrite });
          cb.addEventListener('change', function () { if (cb.checked) delete pe.d.factsHide[f[0]]; else pe.d.factsHide[f[0]] = true; peTouch(); });
          return h('div', { class: 'field', style: 'display:flex;align-items:center;gap:10px;margin:6px 0' }, [h('label', { class: 'l', for: 'pe_f_' + f[0], style: 'flex:0 0 96px;margin:0', text: f[1] }), inp, h('label', { style: 'display:flex;align-items:center;gap:5px;font-size:13px' }, [cb, 'Show'])]);
        }))),
      safeUrl(st.photoUrl) ? h('div', {}, [h('button', { type: 'button', class: 'btn small danger', text: 'Remove photo', disabled: !canWrite, on: { click: function () { removePhoto(d.name || key); } } })]) : h('div', { class: 'note', text: 'No photo yet: tap the circle at the top to add a square headshot you have the rights to use.' })
    ]));

    // Coming up: their coming-soon titles, published or not.
    var upAll = {}; cred.forEach(function (x) { if (peUpcoming(x.m.data)) upAll[x.m.id] = x.m; });
    var ups = Object.keys(upAll).map(function (k) { return upAll[k]; }).sort(function (a, b) { return (a.data.releaseDate || '9999').localeCompare(b.data.releaseDate || '9999'); });
    var upCard = h('section', { class: 'card', 'aria-labelledby': 'pe_h_up' }, [h('div', { class: 'pe-hd' }, [h('h2', { id: 'pe_h_up', text: 'Coming up · ' + ups.length }), h('span', { class: 'note', text: 'The page shows published coming-soon titles only.' })])]);
    if (!ups.length) upCard.appendChild(h('div', { class: 'note', text: 'No coming-soon titles. Add them to a title’s cast to show Coming up on the page and “Upcoming” in the Google title.' }));
    ups.forEach(function (m) {
      var dd = m.data, pub = dd.published !== false;
      upCard.appendChild(h('div', { class: 'pe-row' }, [
        h('span', { class: 'pe-thumb', style: bgUrl(dd.posterUrl), 'aria-hidden': 'true' }),
        h('div', { class: 'pe-rb' }, [h('a', { href: titleHref(m), class: 'pe-t', text: dd.title || '(No title)' }),
          h('span', { class: 'note', text: [peLang(dd), dd.genre, /^\d{4}-\d{2}-\d{2}$/.test(dd.releaseDate || '') ? 'Releasing ' + dd.releaseDate : 'Release date not announced'].filter(Boolean).join(' · ') }),
          h('span', { class: pub ? 'pe-ok' : 'warn', text: pub ? '● Published' : '● Not published: hidden from ' + pron + ' page' })]),
        h('div', { class: 'pe-act' }, [pub ? null : h('button', { type: 'button', class: 'btn small primary', text: 'Publish title', disabled: !canWrite, on: { click: function () {
            askConfirm('Publish “' + dd.title + '”?', 'It will show on the site, in lists and in search, and on ' + pron + ' page under Coming up. Google sees it at the next deploy.', 'Publish').then(function (yes) {
              if (!yes) return; db.doc('movies/' + m.id).update({ published: true, updatedAt: new Date().toISOString() }).then(function () { setStatus('Published ' + dd.title + '.'); }).catch(function (e) { setStatus('Couldn’t publish' + (e && e.message ? ': ' + e.message : '') + '.'); });
            }); } } }),
          h('a', { class: 'btn small', href: titleHref(m), text: 'Edit title' })])
      ]));
    });
    if (ups.some(function (m) { return m.data.published === false; }) && !info.up.length) upCard.appendChild(h('div', { class: 'note', text: 'Once one is published, the Google title gains “Upcoming” and the description opens with “Next: …”.' }));
    left.appendChild(upCard);

    // Where to watch: released, published titles with no OTT name, fixed in place; or the services on the page.
    var missSeen = {}, miss = [];
    cred.forEach(function (x) { var dd = x.m.data; if (missSeen[x.m.id] || dd.published === false || peUpcoming(dd) || !missingOttName(dd)) return; missSeen[x.m.id] = 1; miss.push(x.m); });
    var wwCard = h('section', { class: 'card', 'aria-labelledby': 'pe_h_ww' }, [h('div', { class: 'pe-hd' }, [h('h2', { id: 'pe_h_ww', text: 'Where to watch' }),
      h('span', { class: 'note' }, [h('b', { text: String(info.streams.length) }), ' of ' + pron + ' ' + info.titles.length + ' published titles have a service · ', h('b', { class: miss.length ? 'pe-warnb' : '', text: String(miss.length) }), ' released without one'])])]);
    wwCard.appendChild(h('div', { class: 'chips', role: 'group', 'aria-label': 'Show' }, [['miss', 'Missing OTT name · ' + miss.length], ['has', 'Has a service · ' + info.streams.length]].map(function (o) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(pe.tab === o[0]), text: o[1], on: { click: function () { pe.tab = o[0]; renderPersonEdit(true); } } });
    })));
    if (pe.tab === 'miss') {
      if (!miss.length) wwCard.appendChild(h('div', { class: 'note', text: 'Every released, published title of ' + pron + 's has a service on file.' }));
      var ottDl = $('peOttList'); if (!ottDl) { ottDl = h('datalist', { id: 'peOttList' }, OTT_LIST.concat(TV_LIST).map(function (x) { return h('option', { value: x }); })); document.body.appendChild(ottDl); }
      var mbox = h('div', { class: 'pe-list' });
      miss.slice(0, pe.missAll ? 400 : 12).forEach(function (m, i) {
        var dd = m.data, o = pe.ott[m.id] || (pe.ott[m.id] = { p: '', u: '' });
        var pIn = h('input', { class: 'in', id: 'pe_ott' + i, list: 'peOttList', placeholder: 'Now streaming on, e.g. Prime Video', disabled: !canWrite }); pIn.value = o.p;
        var uIn = h('input', { class: 'in', id: 'pe_ottu' + i, type: 'url', placeholder: 'Link (optional)', disabled: !canWrite }); uIn.value = o.u;
        pIn.addEventListener('input', function () { o.p = pIn.value; }); uIn.addEventListener('input', function () { o.u = uIn.value; });
        var sb = h('button', { type: 'button', class: 'btn small', text: 'Save', disabled: !canWrite, on: { click: function () {
          var p = o.p.trim().slice(0, 120), u = o.u.trim();
          if (!p) { setStatus('Type the service first.'); pIn.focus(); return; }
          if (u && !safeUrl(u)) { setStatus('The link must start with https://'); uIn.focus(); return; }
          var up = { platform: p, updatedAt: new Date().toISOString() }; if (u) up.platformUrl = u;
          sb.disabled = true; sb.textContent = 'Saving…';
          db.doc('movies/' + m.id).update(up).then(function () { delete pe.ott[m.id]; setStatus(dd.title + ': now streaming on ' + p + '.'); }).catch(function (e) { sb.disabled = false; sb.textContent = 'Save'; setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
        } } });
        mbox.appendChild(h('div', { class: 'pe-row' }, [
          h('div', { class: 'pe-rb', style: 'flex:1 1 200px' }, [h('a', { href: titleHref(m), class: 'pe-t', text: dd.title }), h('span', { class: 'note', text: [peLang(dd), peIsTv(dd) ? 'TV' : '', peWhen(dd).slice(0, 4), dd.genre].filter(Boolean).join(' · ') })]),
          h('label', { class: 'sr', for: 'pe_ott' + i, text: 'Now streaming on, ' + dd.title }), h('span', { style: 'flex:1 1 220px' }, [pIn]),
          h('label', { class: 'sr', for: 'pe_ottu' + i, text: 'Streaming link, ' + dd.title }), h('span', { style: 'flex:1 1 180px' }, [uIn]), sb]));
      });
      if (miss.length) wwCard.appendChild(mbox);
      if (miss.length > 12 && !pe.missAll) wwCard.appendChild(h('button', { type: 'button', class: 'btn small', text: 'Show all ' + miss.length, on: { click: function () { pe.missAll = true; renderPersonEdit(true); } } }));
      if (miss.length) wwCard.appendChild(h('div', { class: 'note', text: 'Saves to the title’s “Now streaming on” straight away. Only published, released titles are listed; in-theatre and coming-soon titles are left out, as in Missing OTT name on All titles.' }));
    } else {
      if (!info.svcNames.length) wwCard.appendChild(h('div', { class: 'note', text: 'None yet.' }));
      else wwCard.appendChild(h('div', { class: 'chips' }, info.svcNames.map(function (s) { return h('span', { class: 'chip', style: 'cursor:default' }, [s + ' ', h('span', { class: 'note', text: String(info.bySvc[s]) })]); })));
      wwCard.appendChild(h('div', { class: 'note', text: 'These are the “Streaming on” chips on ' + pron + ' page. Change a title’s service on the title.' }));
    }
    left.appendChild(wwCard);

    // Credits & roles
    ensureCreditList();
    var nAct = cred.filter(function (x) { return !x.crew && !peIsTv(x.m.data); }).length, nTv = cred.filter(function (x) { return peIsTv(x.m.data); }).length,
      nCrew = cred.filter(function (x) { return x.crew && !peIsTv(x.m.data); }).length, nNp = cred.filter(function (x) { return x.m.data.published === false; }).length;
    var crTabs = [['all', 'All · ' + cred.length], ['act', 'Acting · ' + nAct], ['tv', 'TV shows · ' + nTv], ['crew', 'Behind the camera · ' + nCrew], ['np', 'Not published · ' + nNp]].filter(function (t) { return t[0] === 'all' || +t[1].split('· ')[1] > 0; });
    var q = pe.q.trim().toLowerCase();
    var shown = cred.filter(function (x) {
      var dd = x.m.data, t = pe.crTab;
      return (t === 'all' || (t === 'act' && !x.crew && !peIsTv(dd)) || (t === 'tv' && peIsTv(dd)) || (t === 'crew' && x.crew && !peIsTv(dd)) || (t === 'np' && dd.published === false)) &&
        (!q || String(dd.title || '').toLowerCase().indexOf(q) !== -1 || String(x.c.character || x.c.role || '').toLowerCase().indexOf(q) !== -1);
    });
    var crCard = h('section', { class: 'card', 'aria-labelledby': 'pe_h_cr' }, [h('div', { class: 'pe-hd' }, [h('h2', { id: 'pe_h_cr' }, ['Credits & roles ', h('span', { class: 'note', text: '· ' + nTitles + (nTitles === 1 ? ' title' : ' titles') })])])]);
    var qIn = h('input', { class: 'in', id: 'pe_crq', type: 'search', placeholder: 'Search ' + pron + ' titles or roles', style: 'flex:1 1 200px;width:auto' }); qIn.value = pe.q;
    qIn.addEventListener('input', function () { pe.q = qIn.value; pe.crAll = false; var pos = qIn.selectionStart; renderPersonEdit(true); var n = $('pe_crq'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
    crCard.appendChild(h('div', { class: 'chips', style: 'align-items:center' }, crTabs.map(function (t) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(pe.crTab === t[0]), text: t[1], on: { click: function () { pe.crTab = t[0]; pe.crAll = false; renderPersonEdit(true); } } });
    }).concat([h('label', { class: 'sr', for: 'pe_crq', text: 'Search ' + pron + ' titles' }), qIn])));
    var tbl = h('div', { class: 'pe-tw' }), inner = h('div', { class: 'pe-tbl' });
    inner.appendChild(h('div', { class: 'pe-tr pe-th' }, ['Title', 'Credit', 'Character', 'Billing', 'Where to watch', ''].map(function (x) { return h('span', { text: x }); })));
    var LIM = 30;
    (pe.crAll ? shown : shown.slice(0, LIM)).forEach(function (x, i) {
      var dd = x.m.data, ek = x.m.id + '|' + x.idx, ed = pe.cr[ek] || {}, cast = dd.cast || [];
      // Older cast rows keep the character in Credit ("as Raghu"): show it as the character, with Credit left blank (Actor).
      var r0 = String(x.c.role || '').trim(), inRole = !String(x.c.character || '').trim() && !!r0 && !CREDIT_CREW.test(r0) && !PE_PLAIN.test(r0);
      var roleV = ed.role != null ? ed.role : (inRole ? '' : r0), charV = ed.character != null ? ed.character : (x.c.character || (inRole ? r0.replace(/^as\s+/i, '') : '')), billV = ed.bill != null ? ed.bill : String(x.idx + 1);
      function edit(k, v) { var e = pe.cr[ek] || (pe.cr[ek] = { mid: x.m.id, idx: x.idx, role: roleV, character: charV }); e[k] = v; peTouch(); }
      var dir = x.idx === -1, pub = dd.published !== false, sv = peSvcs(dd);
      var rIn = h('input', { class: 'in', list: 'creditList', placeholder: 'Actor', 'aria-label': 'Credit on ' + dd.title, disabled: !canWrite || dir }); rIn.value = dir ? 'Director' : roleV;
      var cIn = h('input', { class: 'in', 'aria-label': 'Character on ' + dd.title, disabled: !canWrite || dir || CREDIT_CREW.test(roleV), placeholder: CREDIT_CREW.test(roleV) || dir ? '' : 'Character' }); cIn.value = charV;
      var bIn = h('input', { class: 'in', type: 'number', min: 1, max: Math.max(1, cast.length), 'aria-label': 'Billing on ' + dd.title, disabled: !canWrite || dir, style: 'width:72px' }); bIn.value = dir ? '' : billV;
      rIn.addEventListener('input', function () { edit('role', rIn.value); var crew = CREDIT_CREW.test(rIn.value); cIn.disabled = !canWrite || crew; });
      cIn.addEventListener('input', function () { edit('character', cIn.value); });
      bIn.addEventListener('input', function () { edit('bill', bIn.value); });
      var where = peUpcoming(dd) ? 'Coming soon' : dd.section === 'In theatres' ? 'In theatres' : sv.length ? 'On ' + sv.join(', ') : 'Not set';
      inner.appendChild(h('div', { class: 'pe-tr' }, [
        h('span', { class: 'pe-tt' }, [h('span', { class: 'pe-thumb sm', style: bgUrl(dd.posterUrl), 'aria-hidden': 'true' }), h('span', { class: 'pe-rb' }, [
          h('a', { href: titleHref(x.m), class: 'pe-t', text: dd.title || '(No title)' }),
          h('span', { class: 'note', text: [peLang(dd), peIsTv(dd) ? 'TV' : '', peUpcoming(dd) ? 'Coming soon' : peWhen(dd, x.c).slice(0, 4)].filter(Boolean).join(' · ') }),
          pub ? null : h('span', { class: 'warn', style: 'font-size:12px', text: 'Not published' })])]),
        h('span', {}, [rIn]), h('span', {}, [dir ? h('span', { class: 'note', text: 'From the title’s Director field' }) : cIn]), h('span', {}, [bIn]),
        h('span', { class: where === 'Not set' ? 'warn' : 'note', style: 'font-size:13px', text: where }),
        h('span', { class: 'pe-act' }, [h('a', { class: 'btn small', href: titleHref(x.m), 'aria-label': 'Edit ' + dd.title, text: 'Edit' }),
          h('button', { type: 'button', class: 'btn small danger', 'aria-label': 'Remove from ' + dd.title, text: 'Remove', disabled: !canWrite, on: { click: function () { peRemove(x); } } })])
      ]));
    });
    tbl.appendChild(inner); crCard.appendChild(shown.length ? tbl : h('div', { class: 'empty', text: 'Nothing matches.' }));
    crCard.appendChild(h('div', { class: 'pe-hd' }, [h('span', { class: 'note', text: 'Credit, character and billing save with Save above. Billing is the order on the title page; the first three count most for Popular.' }),
      !pe.crAll && shown.length > LIM ? h('button', { type: 'button', class: 'btn small', text: 'Show all ' + shown.length, on: { click: function () { pe.crAll = true; renderPersonEdit(true); } } }) : null]));
    left.appendChild(crCard);

    // Merge
    namesDatalist();
    var mIn = h('input', { class: 'in', id: 'pe_merge', list: 'peopleNames', placeholder: 'Same person listed twice? Type the other name', disabled: !canWrite, style: 'flex:1 1 300px;width:auto' });
    left.appendChild(h('section', { class: 'card pe-danger', 'aria-labelledby': 'pe_h_m' }, [h('h2', { id: 'pe_h_m', text: 'Merge' }),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center' }, [h('label', { class: 'sr', for: 'pe_merge', text: 'Merge into' }), mIn,
        h('button', { type: 'button', class: 'btn danger', text: 'Merge into…', disabled: !canWrite, on: { click: function () {
          if (pe.dirty) { setStatus('Save or discard your changes first.'); return; }
          var tk = personKey(mIn.value), to = allPeople().filter(function (p) { return p.key === tk; })[0];
          if (!tk || tk === key) { setStatus('Type the other person’s name.'); mIn.focus(); return; }
          if (!to) { setStatus('No one called “' + mIn.value.trim() + '” on MoodnFlix.'); mIn.focus(); return; }
          var from = { key: key, name: d.name || key }, done = false;
          mergeInto(from, to); var t0 = Date.now(), iv = setInterval(function () { if (!done && personCredits(key).length === 0 && !people[key]) { done = true; clearInterval(iv); pe = null; history.pushState(null, '', '/admin/people/' + to.key); window.dispatchEvent(new PopStateEvent('popstate')); } if (Date.now() - t0 > 20000) clearInterval(iv); }, 500);
        } } })]),
      h('div', { class: 'note', text: 'Moves every credit, the photo and the bio to the other person, and keeps this name under their Also known as.' })]));

    // Side: Google, and what the public page shows.
    var gt = h('span', { class: 'pe-gt' }), gd = h('span', { class: 'pe-gd' }), gn = h('div', { class: 'pe-gn' });
    var stIn = bind(h('input', { class: 'in', id: 'pe_seot', maxlength: 120, disabled: !canWrite }), 'seoTitle', peGoogle); stIn.value = pe.d.seoTitle;
    var sdIn = bind(h('textarea', { class: 'in', id: 'pe_seod', rows: 3, maxlength: 320, disabled: !canWrite }), 'seoDescription', peGoogle); sdIn.value = pe.d.seoDescription;
    var stN = h('span', { class: 'note' }), sdN = h('span', { class: 'note' }), stW = h('div', { class: 'warn', hidden: true }), sdW = h('div', { class: 'warn', hidden: true });
    side.appendChild(h('section', { class: 'card', 'aria-labelledby': 'pe_h_g' }, [h('h2', { id: 'pe_h_g', text: 'Search listing' }),
      h('div', { class: 'pe-serp' }, [h('span', { class: 'pe-gu', text: location.host + ' › person › ' + key }), gt, gd]), gn,
      h('div', { class: 'note', text: 'Worked out from ' + pron + ' published titles, as on the live page. Changes reach Google at the next deploy.' }),
      h('div', { class: 'field', style: 'margin-top:10px' }, [h('div', { style: 'display:flex;justify-content:space-between;gap:10px' }, [h('label', { class: 'l', for: 'pe_seot', text: 'SEO title (optional)' }), stN]), stIn, stW]),
      h('div', { class: 'field' }, [h('div', { style: 'display:flex;justify-content:space-between;gap:10px' }, [h('label', { class: 'l', for: 'pe_seod', text: 'SEO description (optional)' }), sdN]), sdIn, sdW]),
      h('div', { class: 'note', text: 'Leave blank to keep the worked-out text above, which stays up to date. Your text replaces it from the next deploy.' }),
      h('div', { class: 'pe-checks' }, [
        [g.on, g.on ? 'Indexable' : 'Not indexable', g.text.replace(/^(Indexable|Not indexable)[:]?\s*/, '')],
        [!!safeUrl(st.photoUrl), 'Photo', safeUrl(st.photoUrl) ? 'on file' : 'none yet'],
        [info.streams.length > 0, 'Where to watch', info.streams.length + ' titles with a service' + (miss.length ? ', ' + miss.length + ' released without one' : '')],
        [info.up.length > 0 || !ups.length, 'Coming up', info.up.length ? info.up.length + ' published' : ups.length ? ups.length + ' not published' : 'none']
      ].map(function (c) { return h('div', { class: 'pe-check' }, [h('span', { class: 'pe-dot' + (c[0] ? '' : ' no'), 'aria-hidden': 'true', text: c[0] ? '✓' : '!' }), h('span', {}, [h('b', { text: c[1] }), ' ', h('span', { class: 'note', text: c[2] })])]); }))
    ]));
    var langs = {}; info.titles.forEach(function (t) { var l = peLang(t.m.data); if (l) langs[l] = 1; });
    side.appendChild(h('section', { class: 'card', 'aria-labelledby': 'pe_h_pg' }, [h('h2', { id: 'pe_h_pg', text: 'On ' + pron + ' page' }),
      h('div', { class: 'pe-onpage' }, [['Coming up', info.up.length + (ups.length > info.up.length ? ' · ' + (ups.length - info.up.length) + ' unpublished' : '')], ['Where to watch', String(info.streams.length + info.theatres.length)],
        ['Filmography', String(info.titles.length)], ['Languages', String(Object.keys(langs).length)]].map(function (r) { return h('div', {}, [h('span', { text: r[0] }), h('b', { text: r[1] })]); })),
      h('div', { class: 'note', text: 'Known for, About, Works most with and By language are worked out from ' + pron + ' credits.' })]));
    function peGoogle() {
      var s = peSeoText(key, personCredits(key), pe.d).seo;
      var ot = String(pe.d.seoTitle || '').trim(), od = String(pe.d.seoDescription || '').trim();
      var t = ot || s.title || '', ds = od || s.description || '';
      gt.textContent = t || '—'; gd.textContent = ds || '—';
      gn.textContent = 'Title ' + t.length + ' / 60 · Description ' + ds.length + ' / 155' + (ot || od ? ' · your text, from the next deploy' : ' · worked out');
      stIn.placeholder = s.title ? 'Worked out: ' + s.title : ''; sdIn.placeholder = s.description ? 'Worked out: ' + s.description : '';
      stN.textContent = ot.length + ' / 60'; sdN.textContent = od.length + ' / 155';
      var tw = ot ? seoWarn(ot, 60, 'title') : [], dw = od ? seoWarn(od, 155, 'description') : [];
      stW.hidden = !tw.length; stW.textContent = tw.join(' '); sdW.hidden = !dw.length; sdW.textContent = dw.join(' ');
    }
    peGoogle(); peBar();
    if (same) window.scrollTo(0, keepY);
  }
  function peRemove(x) {
    if (pe.dirty) { setStatus('Save or discard your changes first.'); return; }
    var dd = x.m.data, name = pe.d.name || pe.key;
    askConfirm('Remove ' + name + ' from “' + dd.title + '”?', x.idx === -1 ? 'Their name comes off the title’s Director field.' : 'Their credit (' + (x.c.role || 'Actor') + (x.c.character ? ', ' + x.c.character : '') + ') comes off the title’s cast list.', 'Remove', true).then(function (yes) {
      if (!yes) return;
      var m = movies.find(function (y) { return y.id === x.m.id; }); if (!m) return;
      var up = { updatedAt: new Date().toISOString() };
      if (x.idx === -1) up.director = directorNames(m.data).filter(function (n) { return personKey(n) !== pe.key; }).join(', ');
      else { var cast = (m.data.cast || []).slice(); if (!cast[x.idx] || personKey(cast[x.idx].name) !== pe.key) { setStatus('That title changed; reload and try again.'); return; } cast.splice(x.idx, 1); up.cast = cast; }
      db.doc('movies/' + m.id).update(up).then(function () { setStatus('Removed ' + name + ' from ' + dd.title + '.'); }).catch(function (e) { setStatus('Couldn’t remove' + (e && e.message ? ': ' + e.message : '') + '.'); });
    });
  }
  function peSaveAll() {
    if (!pe || !pe.dirty || pe.saving || !canWrite) return;
    var d = pe.d, oldKey = pe.key, name = String(d.name || '').trim(), k = personKey(name);
    if (!k) { setStatus('Enter a name.'); var n = $('pe_name'); if (n) n.focus(); return; }
    pe.saving = true; peBar();
    // 1. Credit edits, title by title, against the title as it is now.
    var byMovie = {}, skipped = 0;
    Object.keys(pe.cr).forEach(function (ek) { var e = pe.cr[ek]; (byMovie[e.mid] = byMovie[e.mid] || []).push(e); });
    var jobs = Object.keys(byMovie).map(function (mid) {
      var m = movies.find(function (y) { return y.id === mid; }); if (!m) { skipped++; return Promise.resolve(); }
      var cast = (m.data.cast || []).map(function (c) { return Object.assign({}, c); }), moves = [];
      byMovie[mid].forEach(function (e) {
        var c = cast[e.idx]; if (!c || personKey(c.name) !== oldKey) { skipped++; return; }
        if (e.role != null) c.role = String(e.role).trim().slice(0, 60);
        if (e.character != null) c.character = String(e.character).trim().slice(0, 120);
        if (CREDIT_CREW.test(c.role || '')) c.character = '';
        if (e.bill != null && /^\d+$/.test(String(e.bill)) && +e.bill - 1 !== e.idx) moves.push([c, Math.max(0, Math.min(cast.length - 1, +e.bill - 1))]);
      });
      moves.forEach(function (mv) { var at = cast.indexOf(mv[0]); cast.splice(at, 1); cast.splice(mv[1], 0, mv[0]); });
      return db.doc('movies/' + mid).update({ cast: cast, updatedAt: new Date().toISOString() });
    });
    Promise.all(jobs).then(function () {
      var body = { name: name, bio: String(d.bio || '').trim().slice(0, 600), updatedAt: new Date().toISOString(),
        birthday: /^\d{4}-\d{2}-\d{2}$/.test(d.birthday || '') ? d.birthday : '', birthplace: String(d.birthplace || '').trim().slice(0, 120), gender: d.gender || '',
        aka: d.aka.map(function (x) { return String(x).trim().slice(0, 80); }).filter(function (x, i, a) { return x && personKey(x) !== k && a.indexOf(x) === i; }).slice(0, 10),
        seoTitle: String(d.seoTitle || '').replace(/\s+/g, ' ').trim().slice(0, 120), seoDescription: String(d.seoDescription || '').replace(/\s+/g, ' ').trim().slice(0, 320),
        facts: PE_FACTS.reduce(function (o, f) { var v = String((d.facts || {})[f[0]] || '').replace(/\s+/g, ' ').trim().slice(0, 240); if (v) o[f[0]] = v; return o; }, {}),
        factsHide: PE_FACTS.reduce(function (o, f) { if ((d.factsHide || {})[f[0]]) o[f[0]] = true; return o; }, {}),
        photos: (d.photos || []).filter(function (q) { return safeUrl(q.url); }).slice(0, 60).map(function (q) {
          var o = { url: q.url, id: q.id || '', credit: String(q.credit || '').trim().slice(0, 120), w: q.w || 0, h: q.h || 0 };
          var cap = String(q.caption || '').replace(/\s+/g, ' ').trim().slice(0, 80); if (cap) o.caption = cap;
          if (q.rel && /^[\w-]{1,120}$/.test(q.rel)) o.rel = q.rel;
          if (/^\d{4}-\d{2}-\d{2}T/.test(q.added || '')) o.added = q.added;
          if (/^\d{4}-\d{2}-\d{2}$/.test(q.featUntil || '') && q.featUntil >= new Date().toISOString().slice(0, 10)) o.featUntil = q.featUntil;
          return o; }) };
      if (Object.keys(body.facts).length) body.factsUpdated = new Date().toISOString();
      // 2. A new name: rename on every title (that moves the people record), then write the profile at the new address.
      var p = k !== oldKey ? renamePerson(oldKey, name) : Promise.resolve();
      return p.then(function () { return db.doc('people/' + k).set(body, { merge: true }); })
        .then(function () { if (d.pop !== popState(k)) return setPopular(k, name, d.pop); });
    }).then(function () {
      pe.saving = false; pe.dirty = false; pe.cr = {};
      setStatus('Saved ' + name + '.' + (skipped ? ' ' + skipped + ' credit change' + (skipped === 1 ? '' : 's') + ' skipped: the title changed meanwhile.' : ''));
      if (k !== oldKey) { pe = null; peWant = k; history.replaceState(null, '', '/admin/people/' + k); }
      renderPersonEdit(true);
    }).catch(function (e) { pe.saving = false; peBar(); setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }
  // ---------- Lists: /admin/lists and /admin/lists/<id|new> ----------
  // Hand-picked lists for /lists/<slug>: a title, a summary (also the Google description), an optional intro, and titles in
  // order, each with a short note in our own words. Stored in Firestore "news" with kind "list" (same rules as News).
  var listsMode = false, lsWant = '', lsEd = null, lsDirty = false;
  var LS_MIN_PUBLISH = 5;
  function lsDocs() { return kindDocs('list'); }
  function lsCountEl() { var el = $('listsCount'); if (!el) return; var all = lsDocs(), d = all.filter(function (x) { return x.data.status !== 'published'; }).length; el.textContent = newsLoaded && all.length ? (d ? d + ' draft' + (d === 1 ? '' : 's') : String(all.length)) : ''; }
  function lsOpen(id) {
    var doc = lsDocs().filter(function (x) { return x.id === id; })[0];
    lsEd = doc ? { id: doc.id, d: JSON.parse(JSON.stringify(doc.data)), slugEdited: true } : { id: null, d: { kind: 'list', title: '', slug: '', summary: '', body: '', items: [], status: 'draft' }, slugEdited: false };
    if (!Array.isArray(lsEd.d.items)) lsEd.d.items = [];
    lsDirty = false;
  }
  function lsTouch() { lsDirty = true; var s = $('lsState'); if (s) { s.textContent = 'Unsaved changes'; s.className = 'pe-dirty'; } }
  function lsMovie(id) { return movies.find(function (m) { return m.id === id; }) || null; }
  function lsMeta(m) { var d = m.data; return [peIsTv(d) ? 'TV' : '', (d.releaseDate || '').slice(0, 4), peLang(d), d.genre].filter(Boolean).join(' · '); }
  function lsWhere(d) { return peUpcoming(d) ? 'Coming soon' : d.section === 'In theatres' ? 'In theatres' : String(d.platform || '').trim() ? 'On ' + String(d.platform).split('/').map(function (x) { return x.trim(); }).filter(Boolean).join(', ') : ''; }
  function renderLists(force) {
    var main = $('main');
    // A catalogue update while a list is being edited: leave the page alone (the draft lives in lsEd).
    if (!force && lsDirty && document.activeElement && document.activeElement.closest && document.activeElement.closest('#main') && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && main.querySelector('#ls_title')) return;
    main.innerHTML = '';
    if (!lsWant) {
      var all = lsDocs().slice().sort(function (a, b) { return String(b.data.updatedAt || '').localeCompare(String(a.data.updatedAt || '')); });
      var card = h('section', { class: 'card' }, [
        h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: all.length + ' list' + (all.length === 1 ? '' : 's') + ' · /lists on the site' }), h('h1', { text: 'Lists' })]),
          h('a', { class: 'btn primary', href: '/admin/lists/new', text: '+ New list', style: 'text-decoration:none' + (canWrite ? '' : ';pointer-events:none;opacity:.5') })]),
        h('div', { class: 'note', text: 'Hand-picked lists such as “Hindi thrillers on Netflix”. Each title gets a short note in our own words. A list goes into Google once it links to ' + LS_MIN_PUBLISH + ' or more titles with content; its page is built at the next deploy, and shows on the site as soon as it’s published.' })
      ]);
      if (!newsLoaded) card.appendChild(h('div', { class: 'empty', text: 'Loading…' }));
      else if (newsErr) card.appendChild(h('div', { class: 'warn', text: newsErr }));
      else if (!all.length) card.appendChild(h('div', { class: 'empty', text: 'No lists yet.' }));
      var rows = h('div', { class: 'rows' });
      all.forEach(function (x) {
        var d = x.data, live = d.status === 'published', n = (d.items || []).length;
        rows.appendChild(h('div', { class: 'pe-row' }, [
          h('div', { class: 'pe-rb' }, [h('a', { href: '/admin/lists/' + x.id, class: 'pe-t', text: d.title || '(No title)' }),
            h('span', { class: 'note', text: '/lists/' + (d.slug || '…') + ' · ' + n + ' title' + (n === 1 ? '' : 's') + (d.updatedAt ? ' · saved ' + newsWhen(d.updatedAt) : '') }),
            h('span', { class: live ? 'pe-ok' : 'warn', text: live ? '● Published' : '● Draft' })]),
          h('div', { class: 'pe-act' }, [live ? h('a', { class: 'btn small', href: '/lists/' + d.slug, target: '_blank', rel: 'noopener', text: 'View ↗' }) : null, h('a', { class: 'btn small', href: '/admin/lists/' + x.id, text: 'Edit' })])
        ]));
      });
      if (all.length) card.appendChild(rows);
      main.appendChild(card);
      return;
    }
    if (!lsEd || (lsWant === 'new' ? lsEd.id : lsEd.id !== lsWant)) {
      if (lsWant !== 'new' && !lsDocs().some(function (x) { return x.id === lsWant; })) {
        main.appendChild(h('div', { class: 'crumbs' }, [h('a', { href: '/admin/lists', text: '← All lists' })]));
        main.appendChild(h('div', { class: 'empty', text: newsLoaded ? 'No list at this address. It may have been deleted.' : 'Loading…' })); return;
      }
      lsOpen(lsWant === 'new' ? null : lsWant);
    }
    var E = lsEd, d = E.d, live = d.status === 'published';
    var wrap = h('div', { class: 'pe' }); main.appendChild(wrap);
    wrap.appendChild(h('div', { class: 'crumbs' }, [h('a', { href: '/admin/lists', text: '← All lists' }),
      live && E.id ? h('a', { href: '/lists/' + d.slug, target: '_blank', rel: 'noopener', text: 'View on the site ↗' }) : h('span', { class: 'sub', text: E.id ? 'Draft · only admins can see it' : 'New list' })]));
    var titleIn = h('input', { class: 'in', id: 'ls_title', maxlength: 90, placeholder: 'e.g. Hindi thrillers on Netflix', disabled: !canWrite }); titleIn.value = d.title || '';
    var slugIn = h('input', { class: 'in', id: 'ls_slug', maxlength: 80, disabled: !canWrite }); slugIn.value = d.slug || '';
    var sumIn = h('textarea', { class: 'in', id: 'ls_sum', rows: 3, maxlength: 220, placeholder: 'One or two sentences: what’s on the list and who it’s for.', disabled: !canWrite }); sumIn.value = d.summary || '';
    var bodyIn = h('textarea', { class: 'in', id: 'ls_body', rows: 4, maxlength: 4000, placeholder: 'Optional. A short intro above the titles.', disabled: !canWrite }); bodyIn.value = d.body || '';
    var tN = h('span', { class: 'note' }), sN = h('span', { class: 'note' });
    var gt = h('span', { class: 'pe-gt' }), gd = h('span', { class: 'pe-gd' });
    function google() {
      var t = d.title || 'Untitled list'; gt.textContent = (t + ' | MoodnFlix').length <= 60 ? t + ' | MoodnFlix' : t; gd.textContent = d.summary || '—';
      tN.textContent = (d.title || '').length + ' characters' + ((d.title || '').length > 60 ? ': Google may cut it' : '');
      sN.textContent = (d.summary || '').length + ' / 158';
    }
    titleIn.addEventListener('input', function () { d.title = titleIn.value; if (!E.slugEdited) { d.slug = urlSlug(d.title); slugIn.value = d.slug; } lsTouch(); google(); });
    slugIn.addEventListener('input', function () { d.slug = urlSlug(slugIn.value); E.slugEdited = true; lsTouch(); });
    slugIn.addEventListener('blur', function () { slugIn.value = d.slug; });
    sumIn.addEventListener('input', function () { d.summary = sumIn.value; lsTouch(); google(); });
    bodyIn.addEventListener('input', function () { d.body = bodyIn.value; lsTouch(); });

    var problem = function (publishing) {
      if (!String(d.title || '').trim()) return [titleIn, 'Give the list a title.'];
      if (!/^[a-z0-9-]+$/.test(d.slug || '')) return [slugIn, 'Give the list an address (letters, numbers and dashes).'];
      if (lsDocs().some(function (x) { return x.id !== E.id && x.data.slug === d.slug; })) return [slugIn, 'Another list already uses /lists/' + d.slug + '. Change the address.'];
      if (publishing && String(d.summary || '').trim().length < 40) return [sumIn, 'Write a summary of at least 40 characters before publishing.'];
      var ok = d.items.filter(function (x) { var m = lsMovie(x.id); return m && m.data.published !== false; });
      if (publishing && ok.length < LS_MIN_PUBLISH) return [$('ls_add'), 'Add at least ' + LS_MIN_PUBLISH + ' published titles before publishing.'];
      if (publishing && d.items.some(function (x) { return !String(x.note || '').trim(); })) return [document.querySelector('.ls-note-empty') || $('ls_add'), 'Write a note for every title before publishing.'];
      return null;
    };
    var save = function (status) {
      var publishing = status === 'published', bad = problem(publishing);
      if (bad) { setStatus(bad[1]); if (bad[0]) bad[0].focus(); return; }
      var now = new Date().toISOString(), id = E.id || ('l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
      var old = (lsDocs().filter(function (x) { return x.id === E.id; })[0] || { data: {} }).data;
      var body = { kind: 'list', title: String(d.title).trim().slice(0, 90), slug: d.slug, summary: String(d.summary || '').trim().slice(0, 220), body: String(d.body || '').trim().slice(0, 4000),
        items: d.items.filter(function (x) { return x && x.id; }).slice(0, 60).map(function (x) { return { id: x.id, note: String(x.note || '').trim().slice(0, 400) }; }),
        status: status, createdAt: old.createdAt || now, updatedAt: now };
      if (old.publishedAt) body.publishedAt = old.publishedAt; else if (publishing) body.publishedAt = now;
      setStatus('Saving…');
      db.doc('news/' + id).set(body).then(function () {
        E.id = id; E.d = JSON.parse(JSON.stringify(body)); lsDirty = false;
        var msg = publishing ? (old.status === 'published' ? 'Saved. The change shows on /lists/' + body.slug + ' now.' : 'Published at /lists/' + body.slug + '.') : 'Draft saved.';
        setStatus(msg);
        if (publishing || old.status === 'published') requestRebuild(function (t) { setStatus(msg + ' ' + t); });
        if (location.pathname !== '/admin/lists/' + id) history.replaceState(null, '', '/admin/lists/' + id);
        lsWant = id; renderLists();
      }).catch(function (e) { setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
    };
    wrap.appendChild(h('section', { class: 'card pe-head' }, [
      h('div', { class: 'pe-id' }, [h('div', { class: 'pe-kick', text: live ? 'Published list' : 'Draft list' }), h('h1', { class: 'pe-name', text: d.title || 'New list' }),
        h('div', { class: 'pe-meta' }, [h('span', { class: 'note', text: '/lists/' + (d.slug || '…') }), h('span', { class: 'note', text: d.items.length + ' title' + (d.items.length === 1 ? '' : 's') })])]),
      h('div', { class: 'pe-save' }, [h('span', { id: 'lsState', class: lsDirty ? 'pe-dirty' : 'note', text: lsDirty ? 'Unsaved changes' : E.id ? 'All changes saved' : 'Not saved yet' }),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end' }, [
          live ? null : h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Save draft', on: { click: function () { save('draft'); } } }),
          h('button', { type: 'button', class: 'btn primary', disabled: !canWrite, text: live ? 'Save changes' : 'Publish', on: { click: function () { save('published'); } } }),
          live ? h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Unpublish', on: { click: function () {
            askConfirm('Unpublish this list?', 'It leaves /lists at once. Its address stays reserved, so you can publish it again later.', 'Unpublish', false).then(function (yes) { if (yes) save('draft'); });
          } } }) : null,
          E.id ? h('button', { type: 'button', class: 'btn ghost', disabled: !canWrite, text: 'Delete', on: { click: function () {
            askConfirm('Delete this list?', '“' + (d.title || 'Untitled') + '” will be removed for good. This can’t be undone.', 'Delete', true).then(function (yes) {
              if (!yes) return;
              db.doc('news/' + E.id).delete().then(function () { lsEd = null; lsDirty = false; setStatus('List deleted.'); history.pushState(null, '', '/admin/lists'); lsWant = ''; renderLists(); })
                .catch(function (e) { setStatus('Couldn’t delete' + (e && e.message ? ': ' + e.message : '') + '.'); });
            });
          } } }) : null])])
    ]));
    var cols = h('div', { class: 'pe-cols' }), left = h('div', { class: 'pe-main' }), side = h('aside', { class: 'pe-side' });
    cols.appendChild(left); cols.appendChild(side); wrap.appendChild(cols);
    left.appendChild(h('section', { class: 'card', 'aria-labelledby': 'ls_h_about' }, [h('h2', { id: 'ls_h_about', text: 'About the list' }),
      h('div', { class: 'field' }, [h('div', { style: 'display:flex;justify-content:space-between;gap:10px' }, [h('label', { class: 'l', for: 'ls_title', text: 'Title' }), tN]), titleIn,
        h('div', { class: 'note', text: 'Say what people search for: language, genre or mood, and the service. Don’t call it “best” unless verdicts back it up.' })]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'ls_slug', text: 'Address' }), h('div', { style: 'display:flex;align-items:center;gap:6px' }, [h('span', { class: 'note', text: '/lists/' }), slugIn])]),
      h('div', { class: 'field' }, [h('div', { style: 'display:flex;justify-content:space-between;gap:10px' }, [h('label', { class: 'l', for: 'ls_sum', text: 'Summary' }), sN]), sumIn,
        h('div', { class: 'note', text: 'Shown under the title and used as the Google description.' })]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'ls_body', text: 'Intro (optional)' }), bodyIn,
        h('div', { class: 'note', text: 'Blank line = new paragraph; **bold**; [words](/movie/…) for a link.' })])
    ]));

    // Titles: add from the catalogue, then reorder and write a note for each.
    var dlId = 'lsTitles';
    var dl = $(dlId); if (!dl) { dl = h('datalist', { id: dlId }); document.body.appendChild(dl); }
    dl.innerHTML = ''; var labelToId = {};
    movies.filter(function (m) { return m.data.published !== false && m.data.title; }).forEach(function (m) {
      var lab = m.data.title + ' (' + [(m.data.releaseDate || '').slice(0, 4), peLang(m.data), peIsTv(m.data) ? 'TV' : ''].filter(Boolean).join(', ') + ')';
      if (labelToId[lab]) return; labelToId[lab] = m.id; dl.appendChild(h('option', { value: lab }));
    });
    var addIn = h('input', { class: 'in', id: 'ls_add', list: dlId, placeholder: 'Type a title, pick it, then Enter', autocomplete: 'off', disabled: !canWrite, style: 'flex:1 1 300px;width:auto' });
    function add() {
      var id = labelToId[addIn.value] || (movies.find(function (m) { return m.data.title && m.data.title.toLowerCase() === addIn.value.trim().toLowerCase() && m.data.published !== false; }) || {}).id;
      if (!id) { setStatus('Pick a title from the list as you type.'); return; }
      if (d.items.some(function (x) { return x.id === id; })) { setStatus('That title is already on the list.'); return; }
      d.items.push({ id: id, note: '' }); lsTouch(); renderLists(true); var n = $('ls_add'); if (n) n.focus();
    }
    addIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    var itemsCard = h('section', { class: 'card', 'aria-labelledby': 'ls_h_items' }, [h('div', { class: 'pe-hd' }, [h('h2', { id: 'ls_h_items', text: 'Titles · ' + d.items.length }), h('span', { class: 'note', text: 'In the order they appear. Each needs a note before publishing.' })]),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [h('label', { class: 'sr', for: 'ls_add', text: 'Add a title' }), addIn, h('button', { type: 'button', class: 'btn', text: 'Add', disabled: !canWrite, on: { click: add } })])]);
    var box = h('div', { class: 'pe-list' });
    d.items.forEach(function (x, i) {
      var m = lsMovie(x.id), dd = m ? m.data : null;
      var noteIn = h('textarea', { class: 'in' + (String(x.note || '').trim() ? '' : ' ls-note-empty'), rows: 2, maxlength: 400, placeholder: 'Why it’s on the list, in our own words (1–2 sentences).', 'aria-label': 'Note for ' + (dd ? dd.title : 'this title'), disabled: !canWrite });
      noteIn.value = x.note || '';
      var nN = h('span', { class: 'note', text: (x.note || '').length + ' / 400' });
      noteIn.addEventListener('input', function () { x.note = noteIn.value; nN.textContent = x.note.length + ' / 400'; noteIn.classList.toggle('ls-note-empty', !x.note.trim()); lsTouch(); });
      function mv(dir) { var j = i + dir; if (j < 0 || j >= d.items.length) return; var t = d.items[i]; d.items[i] = d.items[j]; d.items[j] = t; lsTouch(); renderLists(true); }
      box.appendChild(h('div', { class: 'pe-row', style: 'align-items:flex-start' }, [
        h('span', { class: 'lsnum', text: String(i + 1) }),
        h('span', { class: 'pe-thumb', style: dd ? bgUrl(dd.posterUrl) : '', 'aria-hidden': 'true' }),
        h('div', { class: 'pe-rb', style: 'flex:1 1 360px;gap:6px' }, [
          dd ? h('a', { href: titleHref(m), class: 'pe-t', text: dd.title }) : h('span', { class: 'warn', text: 'This title was deleted. Remove it.' }),
          dd ? h('span', { class: 'note', text: [lsMeta(m), lsWhere(dd)].filter(Boolean).join(' · ') }) : null,
          dd && dd.published === false ? h('span', { class: 'warn', text: 'Not published: it won’t show on the list.' }) : null,
          noteIn, nN]),
        h('div', { class: 'pe-act', style: 'flex-direction:column' }, [
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move up', text: '↑', disabled: !canWrite || i === 0, on: { click: function () { mv(-1); } } }),
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move down', text: '↓', disabled: !canWrite || i === d.items.length - 1, on: { click: function () { mv(1); } } }),
          h('button', { type: 'button', class: 'btn small danger', 'aria-label': 'Remove ' + (dd ? dd.title : 'title'), text: '×', disabled: !canWrite, on: { click: function () { d.items.splice(i, 1); lsTouch(); renderLists(true); } } })])
      ]));
    });
    if (d.items.length) itemsCard.appendChild(box); else itemsCard.appendChild(h('div', { class: 'note', text: 'No titles yet.' }));
    left.appendChild(itemsCard);

    var pubOk = d.items.filter(function (x) { var m = lsMovie(x.id); return m && m.data.published !== false; }).length, noted = d.items.filter(function (x) { return String(x.note || '').trim(); }).length;
    side.appendChild(h('section', { class: 'card', 'aria-labelledby': 'ls_h_g' }, [h('h2', { id: 'ls_h_g', text: 'Search listing' }),
      h('div', { class: 'pe-serp' }, [h('span', { class: 'pe-gu', text: location.host + ' › lists › ' + (d.slug || '…') }), gt, gd]),
      h('div', { class: 'pe-checks' }, [
        [pubOk >= LS_MIN_PUBLISH, 'Titles', pubOk + ' published (' + LS_MIN_PUBLISH + '+ needed)'],
        [noted === d.items.length && d.items.length > 0, 'Notes', noted + ' of ' + d.items.length + ' written'],
        [String(d.summary || '').trim().length >= 40, 'Summary', String(d.summary || '').trim().length >= 40 ? 'written' : 'at least 40 characters']
      ].map(function (c) { return h('div', { class: 'pe-check' }, [h('span', { class: 'pe-dot' + (c[0] ? '' : ' no'), 'aria-hidden': 'true', text: c[0] ? '✓' : '!' }), h('span', {}, [h('b', { text: c[1] }), ' ', h('span', { class: 'note', text: c[2] })])]); })),
      h('div', { class: 'note', text: 'Notes are in our own words: no copied reviews, no made-up verdicts. Verdicts show on the page by themselves once a title has enough.' })]));
    google();
  }
  // In-page confirm. Native confirm() dialogs are silently blocked in some browsers and app webviews
  // (they return false without showing anything), which made these actions look broken.
  function askConfirm(title, body, okLabel, danger) {
    return new Promise(function (resolve) {
      var back = h('div', { style: 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:60;display:flex;align-items:center;justify-content:center;padding:16px' });
      var done = function (v) { document.removeEventListener('keydown', esc, true); back.remove(); resolve(v); };
      var esc = function (e) { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      var ok = h('button', { type: 'button', class: 'btn ' + (danger ? 'danger' : 'primary'), text: okLabel || 'OK', on: { click: function () { done(true); } } });
      var box = h('div', { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'ac_t', 'aria-describedby': 'ac_b', class: 'card', style: 'width:min(480px,100%)' }, [
        h('h2', { id: 'ac_t', style: 'margin:0', text: title }),
        h('div', { id: 'ac_b', class: 'note', style: 'white-space:pre-line;font-size:14px', text: body || '' }),
        h('div', { style: 'display:flex;gap:10px;justify-content:flex-end' }, [h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', on: { click: function () { done(false); } } }), ok])
      ]);
      back.appendChild(box);
      back.addEventListener('click', function (e) { if (e.target === back) done(false); });
      document.addEventListener('keydown', esc, true);
      document.body.appendChild(back); ok.focus();
    });
  }
  function copyToClipboard(t, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { setStatus(done || 'Copied'); }, function () { setStatus(t); });
    else setStatus(t);
  }
  // Actors in the films in theatres now (same set as the home row and /people?now=cinemas): person keys, worked out per draw.
  function cinemaKeys() {
    var out = {}, today = npToday();
    movies.forEach(function (m) {
      var d = m.data; if (d.published === false || d.section === 'TV shows' || npSection(d, today) !== 'In theatres' || (d.releaseDate && d.releaseDate > today)) return;
      (d.cast || []).forEach(function (c) { if (c.name && !/(director|producer|music|writer|screenplay|composer|cinematograph|editor)/i.test(c.role || '')) out[personKey(c.name)] = 1; });
    });
    return out;
  }
  // Languages of the published titles each person is credited on (cast and directors): { personKey: { Hindi: 1, Tamil: 1 } }.
  function personLangMap() {
    var map = {};
    movies.forEach(function (m) {
      var d = m.data; if (d.published === false) return;
      var ls = (Array.isArray(d.languages) ? d.languages : String(d.languages || d.language || '').split(/[,;\/]/)).map(function (x) { return String(x).trim(); }).filter(Boolean);
      if (!ls.length) return;
      var keys = {};
      (d.cast || []).forEach(function (c) { if (c.name) keys[personKey(c.name)] = 1; });
      directorNames(d).forEach(function (n) { keys[personKey(n)] = 1; });
      Object.keys(keys).forEach(function (k) { var e = map[k] || (map[k] = {}); ls.forEach(function (l) { e[l] = 1; }); });
    });
    return map;
  }
  function peopleLangSel() { return Object.keys(peopleFilters).filter(function (k) { return k.indexOf('l_') === 0; }).map(function (k) { return k.slice(2); }); }
  // Keys of the people the Cast & crew list is showing with the current search and filters, or null when none are on.
  // The person screen uses it so Previous / Next walk the same filtered list.
  function filteredPeopleKeys(list) {
    var q = peopleQ.trim().toLowerCase(), any = Object.keys(peopleFilters).length > 0;
    if (!q && !any) return null;
    var sig = list.map(function (p) { return p.key + '=' + p.name; }).join('|');
    if (peopleFilters.dupes && dupCache.sig !== sig) dupCache = { sig: sig, map: findDupes(list) };
    var dupMap = dupCache.sig === sig ? dupCache.map : {};
    var pinSet = {}; pinnedKeys().forEach(function (k) { pinSet[k] = 1; });
    var popOf = function (k) { return pinSet[k] ? 'pin' : (people[k] && people[k].popular === 'hide') ? 'hide' : ''; };
    var cinK = peopleFilters.cinemas ? cinemaKeys() : null;
    var seoMemo = {}, tCounts = (peopleFilters.notgoogle || peopleFilters.ingoogle) ? personTitleCounts() : null;
    var seoOf = function (k) { return seoMemo[k] || (seoMemo[k] = personSeo(k, tCounts)); };
    var genderOf = function (k) { return (people[k] && people[k].gender) || 'unset'; };
    var gSel = ['Female', 'Male', 'Non-binary', 'unset'].filter(function (g) { return peopleFilters['g_' + g]; });
    var lSel = peopleLangSel(), lMap = lSel.length ? personLangMap() : null;
    var out = {};
    list.forEach(function (p) {
      if ((!q || p.name.toLowerCase().indexOf(q) !== -1 || p.key.indexOf(q) !== -1 || ((people[p.key] && people[p.key].aka) || []).join(' ').toLowerCase().indexOf(q) !== -1) &&
        (!peopleFilters.nophoto || !personPhoto(p.name)) && (!peopleFilters.dupes || dupMap[p.key]) &&
        (!peopleFilters.pin || popOf(p.key) === 'pin') && (!peopleFilters.hide || popOf(p.key) === 'hide') &&
        (!peopleFilters.notgoogle || seoOf(p.key).page) && (!peopleFilters.ingoogle || seoOf(p.key).on) && (!cinK || cinK[p.key]) &&
        (!gSel.length || gSel.indexOf(genderOf(p.key)) !== -1) &&
        (!lSel.length || lSel.some(function (l) { return lMap[p.key] && lMap[p.key][l]; }))) out[p.key] = 1;
    });
    return out;
  }
  function renderPeople() {
    var main = $('main'); main.innerHTML = '';
    var list = allPeople();
    var q = peopleQ.trim().toLowerCase();
    // Duplicate check compares everyone with everyone, so only redo it when the set of names changes.
    var sig = list.map(function (p) { return p.key + '=' + p.name; }).join('|');
    if (dupCache.sig !== sig) {
      var dm = findDupes(list);
      dupCache = { sig: sig, map: dm };
    }
    var dupMap = dupCache.map;
    // popState() rebuilds the whole pinned list on every call, which made this page quadratic. Build it once per draw.
    var pinSet = {}; pinnedKeys().forEach(function (k) { pinSet[k] = 1; });
    function popOf(k) { return pinSet[k] ? 'pin' : (people[k] && people[k].popular === 'hide') ? 'hide' : ''; }
    var pinN = list.filter(function (p) { return popOf(p.key) === 'pin'; }).length, hideN = list.filter(function (p) { return popOf(p.key) === 'hide'; }).length;
    // Google status per person: worked out once per draw (the filter, its count and each row use it).
    var cinAll = cinemaKeys(), cinN = list.filter(function (p) { return cinAll[p.key]; }).length;
    var seoMemo = {}, tCounts = personTitleCounts(); function seoOf(k) { return seoMemo[k] || (seoMemo[k] = personSeo(k, tCounts)); }
    var notGoogleN = list.filter(function (p) { return seoOf(p.key).page; }).length, inGoogleN = list.filter(function (p) { return seoOf(p.key).on; }).length;
    // Filters combine: every ticked filter must match; the gender chips are alternatives (Female or Male).
    function genderOf(k) { return (people[k] && people[k].gender) || 'unset'; }
    var gSel = ['Female', 'Male', 'Non-binary', 'unset'].filter(function (g) { return peopleFilters['g_' + g]; });
    var lMap = personLangMap(), lSel = peopleLangSel(), lN = {};
    list.forEach(function (p) { Object.keys(lMap[p.key] || {}).forEach(function (l) { lN[l] = (lN[l] || 0) + 1; }); });
    // The language chips: the most common languages first; a ticked language always stays visible.
    var lAll = Object.keys(lN).sort(function (a, b) { return lN[b] - lN[a] || a.localeCompare(b); }), lShow = lAll.slice(0, 14);
    lSel.forEach(function (l) { if (lShow.indexOf(l) === -1) lShow.push(l); });
    var shown = list.filter(function (p) {
      return (!q || p.name.toLowerCase().indexOf(q) !== -1 || p.key.indexOf(q) !== -1 || ((people[p.key] && people[p.key].aka) || []).join(' ').toLowerCase().indexOf(q) !== -1) &&
        (!peopleFilters.nophoto || !personPhoto(p.name)) && (!peopleFilters.dupes || dupMap[p.key]) &&
        (!peopleFilters.pin || popOf(p.key) === 'pin') && (!peopleFilters.hide || popOf(p.key) === 'hide') &&
        (!peopleFilters.notgoogle || seoOf(p.key).page) && (!peopleFilters.ingoogle || seoOf(p.key).on) && (!peopleFilters.cinemas || cinAll[p.key]) &&
        (!gSel.length || gSel.indexOf(genderOf(p.key)) !== -1) &&
        (!lSel.length || lSel.some(function (l) { return lMap[p.key] && lMap[p.key][l]; }));
    });
    var search = h('input', { class: 'in', id: 'pplQ', type: 'search', placeholder: 'Search by name or URL' }); search.value = peopleQ;
    var searchTimer = 0;
    search.addEventListener('input', function () { peopleQ = search.value; peoplePage = 1; var pos = search.selectionStart; clearTimeout(searchTimer); searchTimer = setTimeout(function () { renderPeople(); var n = $('pplQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 250); });
    var withPhoto = list.filter(function (p) { return personPhoto(p.name); }).length, dupCount = Object.keys(dupMap).length;
    function chip(id, label) { return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!peopleFilters[id]), text: label, on: { click: function () { if (peopleFilters[id]) delete peopleFilters[id]; else peopleFilters[id] = true; peoplePage = 1; renderPeople(); } } }); }
    var gN = {}; list.forEach(function (p) { var g = genderOf(p.key); gN[g] = (gN[g] || 0) + 1; });
    var anyFilter = Object.keys(peopleFilters).length > 0;
    var card = h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: list.length + ' people · ' + withPhoto + ' with photos' }), h('h1', { text: 'Cast & crew' })]),
        h('button', { type: 'button', class: 'btn primary', text: '+ New person', disabled: !canWrite, on: { click: function () { openPersonForm({ onSaved: function () { renderPeople(); } }); } } })]),
      h('div', { class: 'note', text: 'Everyone credited on any title, with their public page. Each person has one page and one photo, matched by name, so fix spelling mistakes with Rename or Merge rather than adding a second person.' }),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' }, [
        h('label', { class: 'sr', for: 'pplQ', text: 'Search people' }), h('span', { style: 'flex:1;min-width:200px' }, [search]),
        chip('nophoto', 'Missing photo'), chip('ingoogle', 'Indexable people (' + inGoogleN + ')'), chip('notgoogle', 'Not indexable (' + notGoogleN + ')'), chip('cinemas', 'In cinemas now (' + cinN + ')'), chip('dupes', 'Possible duplicates' + (dupCount ? ' (' + dupCount + ')' : '')), chip('pin', 'Always popular' + (pinN ? ' (' + pinN + ')' : '')), chip('hide', 'Never popular' + (hideN ? ' (' + hideN + ')' : ''))
      ]),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px', role: 'group', 'aria-label': 'Filter by gender' }, [
        h('span', { class: 'note', style: 'margin:0', text: 'Gender' }),
        chip('g_Female', 'Female (' + (gN.Female || 0) + ')'), chip('g_Male', 'Male (' + (gN.Male || 0) + ')'), chip('g_Non-binary', 'Non-binary (' + (gN['Non-binary'] || 0) + ')'), chip('g_unset', 'Gender not set (' + (gN.unset || 0) + ')'),
        anyFilter ? h('button', { type: 'button', class: 'btn small', text: 'Clear filters', on: { click: function () { peopleFilters = {}; peoplePage = 1; renderPeople(); } } }) : null
      ]),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px', role: 'group', 'aria-label': 'Filter by language' }, [
        h('span', { class: 'note', style: 'margin:0', text: 'Language' })
      ].concat(lShow.map(function (l) { return chip('l_' + l, l + ' (' + (lN[l] || 0) + ')'); }))),
      h('div', { class: 'note', text: 'Filters add up: for example, Female + Missing photo lists women without a photo. Ticking several genders or languages shows any of them. A person counts for a language when they are credited on a published title in it.' })
    ]);
    var pages = Math.max(1, Math.ceil(shown.length / PEOPLE_PAGE));
    if (peoplePage > pages) peoplePage = pages;
    var from = (peoplePage - 1) * PEOPLE_PAGE, slice = shown.slice(from, from + PEOPLE_PAGE);
    if (shown.length) card.appendChild(h('div', { class: 'note', id: 'pplSum', text: 'Showing ' + (from + 1) + '–' + (from + slice.length) + ' of ' + shown.length + (shown.length !== list.length ? ' (filtered from ' + list.length + ')' : '') }));
    var rows = h('div', { class: 'rows' });
    if (!shown.length) rows.appendChild(h('div', { class: 'empty', style: 'padding:20px', text: list.length ? 'No one matches.' : 'Add cast to titles first.' }));
    slice.forEach(function (p) {
      var url = personPhoto(p.name), page = personPageUrl(p.key), bio = people[p.key] && people[p.key].bio;
      var dup = dupMap[p.key];
      var rowEl = h('div', { class: 'prow', title: canUpload ? 'Drop an image here to set their photo' : '', style: 'display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:10px;border:1px solid ' + (dup ? '#5a4520' : 'var(--line)') + ';border-radius:12px;background:var(--bg)' }, [
        avatarBtn(p.name, 52),
        h('span', { style: 'flex:1;min-width:220px' }, [
          h('div', { style: 'font-weight:600;font-size:14px' }, [p.name, popOf(p.key) === 'pin' ? h('span', { class: 'star', title: 'Always shown in Popular', text: ' ★ Popular' }) : popOf(p.key) === 'hide' ? h('span', { class: 'note', text: ' · hidden from Popular' }) : null]),
          h('div', { style: 'font-size:13px;margin-top:2px;word-break:break-all' }, [h('a', { href: page, target: '_blank', rel: 'noopener', text: '/person/' + p.key }),
            (function () { var g = seoOf(p.key); return h('span', { class: g.on ? 'note' : 'warn', style: 'margin-left:8px;white-space:nowrap', title: g.text, text: (g.on ? '✓ ' : '') + g.short }); })()]),
          h('div', { class: 'note', text: (p.titles.length ? p.titles.length + (p.titles.length === 1 ? ' title' : ' titles') : 'Not on any title yet') + (bio ? ' · has bio' : '') }),
          dup ? h('div', { class: 'warn', style: 'margin-top:4px' }, ['Possible duplicate of '].concat(dup.slice(0, 2).map(function (d2, i) {
            return h('span', {}, [i ? ', ' : '', h('b', { text: d2.name }), ' ', h('button', { type: 'button', class: 'btn small', style: 'height:26px;padding:0 10px', disabled: !canWrite, text: 'Merge into this', on: { click: function () { mergeInto(p, d2); } } })]);
          }))) : null
        ]),
        h('span', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, [
          h('button', { type: 'button', class: 'btn small', text: 'Copy URL', on: { click: function () { copyToClipboard(page, 'Copied ' + page); } } }),
          h('a', { class: 'btn small', href: '/admin/people/' + p.key, text: 'Edit', style: 'text-decoration:none' }),
          url ? h('button', { type: 'button', class: 'btn small', text: 'Remove photo', disabled: !canWrite, on: { click: function () { removePhoto(p.name); } } }) : null
        ])
      ]);
      dropPhoto(rowEl, function () { return p.name; });
      rows.appendChild(rowEl);
    });
    card.appendChild(rows);
    if (pages > 1) {
      var pager = h('nav', { class: 'pager', 'aria-label': 'Pages' });
      var pbtn = function (n, label, dis) {
        return h('button', { type: 'button', class: 'chip', text: label || String(n), disabled: dis, 'aria-current': n === peoplePage && !label ? 'page' : null, 'aria-label': label ? null : 'Page ' + n,
          on: { click: function () { peoplePage = n; renderPeople(); window.scrollTo({ top: 0 }); } } });
      };
      pager.appendChild(pbtn(peoplePage - 1, '← Prev', peoplePage === 1));
      var want = {}; [1, 2, peoplePage - 1, peoplePage, peoplePage + 1, pages - 1, pages].forEach(function (n) { if (n >= 1 && n <= pages) want[n] = 1; });
      var last = 0; Object.keys(want).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
        if (n - last > 1) pager.appendChild(h('span', { class: 'gap', text: '…' }));
        pager.appendChild(pbtn(n)); last = n;
      });
      pager.appendChild(pbtn(peoplePage + 1, 'Next →', peoplePage === pages));
      card.appendChild(pager);
    }
    main.appendChild(card);
  }
  function mergeInto(from, to) {
    if (dirty) { setStatus('Save or discard your changes first.'); return; }
    askConfirm('Merge “' + from.name + '” into “' + to.name + '”?', 'Every title that credits “' + from.name + '” will credit “' + to.name + '” instead, and /person/' + from.key + ' will stop existing. This can’t be undone.', 'Merge', true).then(function (yes) {
      if (!yes) return;
      setStatus('Merging…');
      renamePerson(from.key, to.name).then(function (n) { var m = 'Merged ' + from.name + ' into ' + to.name + ' (' + n + ' updates).'; setStatus(m); setTimeout(function () { setStatus(m); }, 1200); })
        .catch(function (e) { setStatus('Couldn’t merge' + (e && e.message ? ': ' + e.message : '') + '.'); });
    });
  }
  // ---------- Home rows: titles pinned to the front of a homescreen row ----------
  // settings/rows { theatres, coming, ott, trailers, songs, tvpromos: [ids] }. The site shows pinned titles first, in this
  // order, wherever that row appears (homescreen, Browse, language pages, /trailers, /songs, /tv-promos); the rest follow
  // in their usual order. A pin only counts while the title belongs in the row (still in that section, or still has that
  // kind of video); otherwise it is dropped (cleared from the list on the next save here).
  var ROW_KEYS = ['theatres', 'coming', 'ott', 'trailers', 'songs', 'tvpromos'];
  function noPins() { var o = {}; ROW_KEYS.forEach(function (k) { o[k] = []; }); return o; }
  var rowsMode = false, rowPins = noPins(), rowsLoaded = false, rowsWriting = false, rowsDragging = false, rowsShowAll = {};
  // [key, row name on the site, what the automatic order is, what counts as a candidate (for messages), noun]
  var ROWS = [
    ['theatres', 'In theatres', 'Newest release first, then this week’s releases', 'in theatres', 'film'],
    ['coming', 'Coming soon', 'In the usual Coming soon order', 'in Coming soon', 'film'],
    ['ott', 'Streaming this year', 'In the usual On OTT order', 'on OTT', 'film'],
    ['trailers', 'New trailers', 'Newest release first, films from the last 6 months and upcoming ones', 'with a trailer', 'film'],
    ['songs', 'New songs', 'Newest song first (its YouTube upload date, or the film’s release if that’s earlier), films from the last 6 months and upcoming ones (up to 3 songs each)', 'with a video song', 'film'],
    ['tvpromos', 'New TV promotionals', 'Shows still running first, then newest (up to 2 videos each)', 'with a video', 'show']
  ];
  function rowInfo(key) { return ROWS.filter(function (r) { return r[0] === key; })[0]; }
  function ytOk(u) { return /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)[A-Za-z0-9_-]{11}/.test(String(u || '')); }
  // Same video categories as the site (app/main.js vidCat).
  function vidKind(k) { k = String(k || '').toLowerCase(); return /trailer|teaser|promo|glimpse/.test(k) ? 'trailers' : /song|lyric|music|jukebox|audio|soundtrack|score|bgm|\bost\b|theme/.test(k) ? 'songs' : 'other'; }
  function hasVid(d, cat) {
    if ((cat === 'trailers' || cat === 'any') && safeUrl(d.trailerFileUrl)) return true;
    return (d.videos || []).some(function (x) { return ytOk(safeUrl(x.url)) && (cat === 'any' || vidKind(x.kind) === cat); });
  }
  var ROW_SEC = { theatres: 'In theatres', coming: 'Coming soon', ott: 'On OTT' };
  // The section the site shows: Coming soon titles with no Now playing move to In theatres on their release date (as in app/main.js).
  function secNow(d) { return !d.nowPlaying && d.section === 'Coming soon' && /^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate || '') && d.releaseDate <= todayStr() ? 'In theatres' : d.section; }
  function rowFilms(key) {
    return movies.filter(function (m) {
      var d = m.data; if (d.published === false) return false;
      if (ROW_SEC[key]) return secNow(d) === ROW_SEC[key];
      if (key === 'tvpromos') return d.section === 'TV shows' && hasVid(d, 'any');
      return d.section !== 'TV shows' && hasVid(d, key);
    });
  }
  function livePins(key) { var ok = {}; rowFilms(key).forEach(function (m) { ok[m.id] = 1; }); return (rowPins[key] || []).filter(function (id, i, a) { return ok[id] && a.indexOf(id) === i; }); }
  function todayStr() { var td = new Date(); return td.getFullYear() + '-' + String(td.getMonth() + 1).padStart(2, '0') + '-' + String(td.getDate()).padStart(2, '0'); }
  function rowAuto(key) {
    var list = rowFilms(key), today = todayStr(), newest = function (a, b) { return (b.data.releaseDate || '').localeCompare(a.data.releaseDate || ''); };
    if (key === 'theatres') {
      var rel = function (m) { return !!m.data.releaseDate && m.data.releaseDate <= today; };
      return list.slice().sort(function (a, b) {
        var ra = rel(a), rb = rel(b); if (ra !== rb) return ra ? -1 : 1;
        return ra ? newest(a, b) : (a.data.releaseDate || '').localeCompare(b.data.releaseDate || '');
      });
    }
    if (key === 'trailers' || key === 'songs') { // the homescreen row only reaches back 6 months (pinned films are shown regardless)
      var cut = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
      var recent = list.filter(function (m) { return (m.data.releaseDate || '') >= cut; });
      if (key === 'trailers') return recent.sort(newest);
      // Songs: as on the site, each song counts from its YouTube upload date or the film's release, whichever is earlier;
      // a film sits where its newest song (of the first 3) does.
      var when = function (m) {
        var r = /^\d{4}/.test(m.data.releaseDate || '') ? String(m.data.releaseDate) : '', best = '';
        (m.data.videos || []).filter(function (v) { return vidKind(v.kind) === 'songs'; }).slice(0, 3).forEach(function (v) {
          var u = /^\d{4}-\d{2}-\d{2}/.test(v.publishedAt || '') ? v.publishedAt.slice(0, 10) : '', w = u && r ? (u < r ? u : r) : u || r;
          if (w > best) best = w;
        });
        return best || r;
      };
      return recent.sort(function (a, b) { return when(b).localeCompare(when(a)) || newest(a, b); });
    }
    if (key === 'tvpromos') {
      var y = String(new Date().getFullYear()), on = function (m) { return !m.data.endYear || String(m.data.endYear) >= y ? 1 : 0; };
      return list.slice().sort(function (a, b) { return on(b) - on(a) || newest(a, b); });
    }
    return list; // coming, ott: movies arrive in the site's own order (by the order field)
  }
  function renderRowsCount() { renderCatCount(); } // the nav count is the number of categories made here
  function writeRows(key, ids, msg) {
    if (rowsWriting) { setStatus('Still saving, try again in a moment.'); return; }
    var next = {}; ROW_KEYS.forEach(function (k) { next[k] = livePins(k); });
    next[key] = ids;
    rowsWriting = true; rowPins = next; renderRowsCount(); if (rowsMode) renderRows();
    var body = JSON.parse(JSON.stringify(next)); body.updatedAt = new Date().toISOString();
    db.doc('settings/rows').set(body).then(function () {
      rowsWriting = false; setStatus(msg || 'Order saved');
    }).catch(function (e) { rowsWriting = false; setStatus('Couldn’t save the order' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }
  function filmMeta(d) { return [fmtDate(d.releaseDate), langsOf(d).slice(0, 2).join(', ')].filter(Boolean).join(' · '); }
  function renderRows() {
    var main = $('main'); main.innerHTML = '';
    renderLayoutCards(main);
    main.appendChild(h('section', { class: 'card', id: 'rows-pins' }, [
      h('div', { class: 'head' }, [h('h2', { text: 'Pin titles in built-in rows' })]),
      h('div', { class: 'note', text: 'Pin titles to the front of a homescreen row. They show first, in this order, everywhere that row appears: the homescreen, Browse, the language pages, and the Show all pages for trailers, songs and TV promotionals. Everything else follows in the usual order, so new titles still appear without you doing anything. A pin is dropped when the title no longer belongs in the row (a Coming soon film releases, a film leaves theatres or OTT, or its trailer or songs are removed). Visitors who pick a language see your pins for that language first.' }),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;margin-top:12px' }, ROWS.map(function (r) {
        var n = livePins(r[0]).length;
        return h('a', { class: 'chip', href: '#rows-' + r[0], text: r[1] + (n ? ' · ' + n : ''), on: { click: function (e) { e.preventDefault(); var t = $('rows-' + r[0]); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } });
      }))
    ]));
    ROWS.forEach(function (r) {
      var key = r[0], sec = r[1], what = r[3], noun = r[4], pins = livePins(key), byId = {}, every = rowFilms(key);
      every.forEach(function (m) { byId[m.id] = m; });
      var auto = rowAuto(key).filter(function (m) { return pins.indexOf(m.id) === -1; });
      var pickable = every.filter(function (m) { return pins.indexOf(m.id) === -1; }); // any title that qualifies, not just the recent ones
      var card = h('section', { class: 'card', id: 'rows-' + key }, [h('div', { class: 'head' }, [
        h('h2', { text: sec }), h('span', { class: 'sub', text: pins.length + ' pinned · ' + every.length + ' ' + noun + 's ' + what })])]);
      // add by title
      var dlId = 'rowsDl-' + key, labels = {};
      var dl = h('datalist', { id: dlId }, pickable.map(function (m) { var y = (m.data.releaseDate || '').slice(0, 4), t = (m.data.title || 'Untitled') + (y ? ' (' + y + ')' : ''); labels[t.toLowerCase()] = m.id; return h('option', { value: t }); }));
      var addIn = h('input', { class: 'in', id: 'rowsAdd-' + key, list: dlId, placeholder: 'Type a ' + noun + ' ' + what + '…', autocomplete: 'off', disabled: !canWrite });
      var msg = h('div', { class: 'err', hidden: true });
      function doAdd() {
        var v = addIn.value.trim().toLowerCase(), id = labels[v];
        if (!id) { var hit = pickable.filter(function (m) { return (m.data.title || '').toLowerCase() === v; }); if (hit.length === 1) id = hit[0].id; }
        msg.hidden = true;
        if (!v) { msg.hidden = false; msg.textContent = 'Type a title first.'; return; }
        if (!id) { msg.hidden = false; msg.textContent = 'No published ' + noun + ' ' + what + ' called “' + addIn.value.trim() + '”. Pick one from the list.'; return; }
        addIn.value = ''; writeRows(key, pins.concat([id]), 'Pinned to ' + sec);
      }
      addIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
      card.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'rowsAdd-' + key, text: 'Pin a ' + noun + ' to the front' }),
        h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [h('span', { style: 'flex:1;min-width:220px' }, [addIn, dl]), h('button', { type: 'button', class: 'btn primary', text: 'Pin', disabled: !canWrite, on: { click: doAdd } })]), msg]));
      // pinned, draggable
      var rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:8px 10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)';
      var list = h('div', { class: 'rows' });
      if (!pins.length) list.appendChild(h('div', { class: 'empty', style: 'padding:16px', text: 'Nothing pinned. The row uses the automatic order below.' }));
      function move(from, to) { if (to < 0 || to >= pins.length || from === to) return; var n = pins.slice(), x = n.splice(from, 1)[0]; n.splice(to, 0, x); writeRows(key, n); }
      var dragFrom = null;
      pins.forEach(function (id, i) {
        var m = byId[id], d = m.data, poster = safeUrl(d.posterUrl);
        var row = h('div', { class: 'rowpin', draggable: canWrite ? 'true' : 'false', style: rowStyle + ';cursor:' + (canWrite ? 'grab' : 'default') }, [
          h('span', { 'aria-hidden': 'true', style: 'color:var(--dim);font-size:18px;letter-spacing:-2px;user-select:none', text: '⋮⋮' }),
          h('span', { style: 'font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:20px;width:28px;text-align:center;color:var(--accent)', text: String(i + 1) }),
          poster ? h('img', { src: poster, alt: '', loading: 'lazy', style: 'width:34px;height:50px;object-fit:cover;border-radius:6px' }) : h('span', { style: 'width:34px;height:50px;border-radius:6px;background:var(--panel2)' }),
          h('span', { style: 'flex:1;min-width:160px' }, [h('a', { href: titleHref(m), style: 'font-weight:600', text: d.title || 'Untitled' }), h('div', { class: 'note', text: filmMeta(d) })]),
          h('span', { style: 'display:flex;gap:6px' }, [
            h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' up', text: '↑', disabled: i === 0 || !canWrite, on: { click: function () { move(i, i - 1); } } }),
            h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' down', text: '↓', disabled: i === pins.length - 1 || !canWrite, on: { click: function () { move(i, i + 1); } } }),
            h('button', { type: 'button', class: 'btn small danger', text: 'Unpin', disabled: !canWrite, on: { click: function () { writeRows(key, pins.filter(function (x) { return x !== id; }), 'Unpinned'); } } })
          ])
        ]);
        row.addEventListener('dragstart', function (e) { dragFrom = i; rowsDragging = true; row.style.opacity = '.4'; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (x) {} });
        row.addEventListener('dragend', function () { row.style.opacity = ''; rowsDragging = false; list.querySelectorAll('.rowpin').forEach(function (x) { x.style.boxShadow = ''; }); });
        row.addEventListener('dragover', function (e) { if (dragFrom === null) return; e.preventDefault(); var b = row.getBoundingClientRect(), after = e.clientY > b.top + b.height / 2; list.querySelectorAll('.rowpin').forEach(function (x) { x.style.boxShadow = ''; }); row.style.boxShadow = after ? '0 3px 0 var(--accent)' : '0 -3px 0 var(--accent)'; });
        row.addEventListener('drop', function (e) {
          e.preventDefault(); if (dragFrom === null) return;
          var b = row.getBoundingClientRect(), to = i + (e.clientY > b.top + b.height / 2 ? 1 : 0);
          if (dragFrom < to) to--;
          var f = dragFrom; dragFrom = null; rowsDragging = false; move(f, to);
        });
        list.appendChild(row);
      });
      card.appendChild(h('h3', { class: 'sub', style: 'margin:14px 0 8px', text: 'Pinned · shown first' }));
      card.appendChild(list);
      // the automatic order after the pins
      var shown = rowsShowAll[key] ? auto : auto.slice(0, 12);
      var al = h('div', { class: 'rows' });
      shown.forEach(function (m, i) {
        al.appendChild(h('div', { style: rowStyle }, [
          h('span', { style: 'width:28px;text-align:center;color:var(--muted);font-weight:700', text: String(pins.length + i + 1) }),
          h('span', { style: 'flex:1;min-width:160px' }, [h('a', { href: titleHref(m), style: 'font-weight:600', text: m.data.title || 'Untitled' }), h('div', { class: 'note', text: filmMeta(m.data) })]),
          h('button', { type: 'button', class: 'btn small', text: 'Pin', disabled: !canWrite, on: { click: function () { writeRows(key, pins.concat([m.id]), 'Pinned to ' + sec); } } })
        ]));
      });
      if (!auto.length) al.appendChild(h('div', { class: 'empty', style: 'padding:16px', text: pins.length ? 'Every ' + noun + ' ' + what + ' is pinned.' : (every.length ? 'Nothing recent in this row. You can still pin any ' + noun + ' ' + what + ' above.' : 'No published ' + noun + 's ' + what + '.') }));
      card.appendChild(h('h3', { class: 'sub', style: 'margin:18px 0 8px', text: 'Then automatically · ' + r[2] }));
      card.appendChild(al);
      if (auto.length > 12) card.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-top:10px', text: rowsShowAll[key] ? 'Show fewer' : 'Show all ' + auto.length,
        on: { click: function () { rowsShowAll[key] = !rowsShowAll[key]; renderRows(); } } }));
      main.appendChild(card);
    });
  }
  // ---------- Categories: the home page's rows in order, hidden rows, and categories the admin makes ----------
  // settings/layout { order: [keys], hidden: [keys], cats: { <id>: { name, slug, intro, titles: [ids] } }, updatedAt }.
  // Built-in rows keep the keys below (app/main.js HOME_DEFAULT, scripts/build.mjs HOME_DEFAULT); a category is 'c:<id>',
  // shown as a home row and on its own page, /category/<slug>, with its titles in the order set here.
  // [key, name on the site, kind, pin key (Pin titles card below), what it is]
  var HOME_BUILTIN = [
    ['tonight', 'What should I watch?', 'personal', '', 'Three picks for tonight, from the visitor’s mood, apps and taste'],
    ['watchlist', 'My Watchlist', 'personal', '', 'The visitor’s own watchlist'],
    ['trailers', 'New trailers', 'auto', 'trailers', ''],
    ['photos', 'Latest photos', 'auto', '', 'Stars with photos added in the last 30 days, newest first; a featured photo puts its star first for 7 days (Admin › People › Photos)'],
    ['week', 'New this week', 'auto', '', 'Films out in cinemas or new on streaming in the last 7 days'],
    ['theatres', 'In theatres', 'auto', 'theatres', ''],
    ['stars', 'Stars in cinemas now', 'auto', '', 'Actors in the films in theatres, leads first'],
    ['because', 'Picked for you', 'personal', '', 'Suggestions from the visitor’s watchlist and verdicts'],
    ['taste', 'Matched to your taste', 'personal', '', 'From the visitor’s taste setup and the people they follow'],
    ['songs', 'New songs', 'auto', 'songs', ''],
    ['interviews', 'Cast interviews', 'auto', '', 'Newest cast interviews first, every interview of a film'],
    ['rate', 'Seen these? Give your verdict', 'personal', '', 'Titles the visitor may have seen'],
    ['unreviewed', 'Rated, not reviewed', 'personal', '', 'Titles the visitor rated but hasn’t reviewed'],
    ['friends', 'Rated by people you follow', 'personal', '', ''],
    ['faces', 'New from actors you follow', 'personal', '', 'Recent and upcoming titles with the actors and directors they follow'],
    ['coming', 'Coming soon', 'auto', 'coming', ''],
    ['recentott', 'Released recently on OTT', 'auto', '', ''],
    ['genres', 'Genres', 'auto', '', 'Genre tiles'],
    ['awards', 'Awards', 'auto', '', 'Award tiles (awards that have titles)'],
    ['streaming', 'Streaming this year', 'auto', 'ott', ''],
    ['tv', 'TV shows', 'auto', '', ''],
    ['tvpromos', 'New TV promotionals', 'auto', 'tvpromos', ''],
    ['years', 'Movies by year', 'auto', '', 'Year tiles'],
    ['catchup', 'Catch up on 2025–26 releases', 'auto', '', ''],
    ['languages', 'Movies by language', 'auto', '', 'Language tiles']
  ];
  var layRaw = {}, layLoaded = false, layWriting = false, layDragging = false, catEd = null;
  function catSlug(x) { return String(x || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60); }
  function builtin(key) { return HOME_BUILTIN.filter(function (b) { return b[0] === key; })[0]; }
  // Same rules as app/main.js cleanLayout, with cats kept by id as stored.
  function layNow() {
    var d = layRaw || {}, cats = {}, raw = d.cats && typeof d.cats === 'object' ? d.cats : {};
    Object.keys(raw).forEach(function (id) {
      var c = raw[id] || {}, name = typeof c.name === 'string' ? c.name.trim() : '';
      if (!name) return;
      cats[id] = { name: name, slug: catSlug(c.slug || name), intro: typeof c.intro === 'string' ? c.intro : '', homeMax: parseInt(c.homeMax, 10) || 0, color: typeof c.color === 'string' ? c.color : '', label: typeof c.label === 'string' ? c.label : '', mark: typeof c.mark === 'string' ? c.mark : '',
        titles: Array.isArray(c.titles) ? c.titles.filter(function (t, i, a) { return typeof t === 'string' && a.indexOf(t) === i; }) : [] };
    });
    var known = function (k) { return !!builtin(k) || (k.slice(0, 2) === 'c:' && !!cats[k.slice(2)]); }, order = [];
    (Array.isArray(d.order) ? d.order : []).forEach(function (k) { if (typeof k === 'string' && known(k) && order.indexOf(k) === -1) order.push(k); });
    HOME_BUILTIN.map(function (b) { return b[0]; }).forEach(function (k, i, all) { if (order.indexOf(k) !== -1) return; var p = order.indexOf(all[i - 1]); if (i && p !== -1) order.splice(p + 1, 0, k); else if (!i) order.unshift(k); else order.push(k); });
    Object.keys(cats).map(function (id) { return 'c:' + id; }).forEach(function (k) { if (order.indexOf(k) === -1) order.push(k); });
    var hidden = (Array.isArray(d.hidden) ? d.hidden : []).filter(function (k, i, a) { return typeof k === 'string' && known(k) && a.indexOf(k) === i; });
    return { order: order, hidden: hidden, cats: cats };
  }
  function renderCatCount() { var el = $('rowsCount'); if (el) { var n = Object.keys(layNow().cats).length; el.textContent = layLoaded && n ? String(n) : ''; } }
  function writeLayout(next, msg, after) {
    if (layWriting) { setStatus('Still saving, try again in a moment.'); return; }
    layWriting = true; layRaw = next; renderCatCount(); if (rowsMode) renderRows();
    var body = JSON.parse(JSON.stringify(next)); body.updatedAt = new Date().toISOString();
    db.doc('settings/layout').set(body).then(function () {
      layWriting = false; setStatus(msg || 'Home page saved');
      if (after) after();
    }).catch(function (e) { layWriting = false; setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }
  function catTitleCount(c) { var ok = {}; movies.forEach(function (m) { if (m.data.published !== false) ok[m.id] = 1; }); return c.titles.filter(function (id) { return ok[id]; }).length; }
  function renderLayoutCards(main) {
    var lay = layNow(), order = lay.order;
    var rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;gap:10px 12px;padding:8px 10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)';
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Home page' }), h('h1', { text: 'Categories' })]),
        h('button', { type: 'button', class: 'btn primary', text: '+ New category', disabled: !canWrite || !layLoaded, on: { click: function () {
          catEd = { id: '', name: '', slug: '', intro: '', homeMax: 0, color: '', label: '', mark: '', titles: [], slugTouched: false };
          renderRows(); var n = $('catName'); if (n) { n.focus(); n.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        } } })]),
      h('div', { class: 'note', text: 'The rows on the home page, top to bottom. Drag a row or use ↑ ↓ to move it, and Hide to take it off the home page. The banner and “Your 3 for tonight” always stay at the top. Personal rows only show for signed-in visitors who have something in them. A category you make shows as a row here and has its own page with a See all link.' })
    ]));
    if (catEd) main.appendChild(catEditor(lay));
    var card = h('section', { class: 'card', id: 'layOrder' }, [h('div', { class: 'head' }, [h('h2', { text: 'Home page rows' }),
      h('span', { class: 'sub', text: layLoaded ? order.length - lay.hidden.length + ' shown · ' + lay.hidden.length + ' hidden' : 'Loading…' })])]);
    var list = h('div', { class: 'rows' }), dragFrom = null;
    function save(nextOrder, nextHidden, msg) { var n = { order: nextOrder, hidden: nextHidden, cats: lay.cats }; writeLayout(n, msg); }
    function move(from, to) { if (to < 0 || to >= order.length || from === to) return; var n = order.slice(), x = n.splice(from, 1)[0]; n.splice(to, 0, x); save(n, lay.hidden, 'Order saved'); }
    order.forEach(function (key, i) {
      var b = builtin(key), c = b ? null : lay.cats[key.slice(2)], hid = lay.hidden.indexOf(key) !== -1;
      var name = b ? b[1] : c.name, n = c ? catTitleCount(c) : 0;
      var tag = b ? (b[2] === 'personal' ? 'Personal' : 'Built-in') : 'Your category · ' + n + (n === 1 ? ' title' : ' titles') + (n ? '' : ' (not shown until it has one)');
      var acts = [
        h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + name + ' up', text: '↑', disabled: i === 0 || !canWrite, on: { click: function () { move(i, i - 1); } } }),
        h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + name + ' down', text: '↓', disabled: i === order.length - 1 || !canWrite, on: { click: function () { move(i, i + 1); } } }),
        h('button', { type: 'button', class: 'btn small', 'aria-pressed': String(!hid), text: hid ? 'Show' : 'Hide', disabled: !canWrite, on: { click: function () {
          save(order, hid ? lay.hidden.filter(function (x) { return x !== key; }) : lay.hidden.concat([key]), hid ? name + ' is back on the home page' : name + ' hidden from the home page');
        } } })
      ];
      if (b && b[3]) acts.push(h('button', { type: 'button', class: 'btn small', text: 'Pin titles', on: { click: function () { var t = $('rows-' + b[3]); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } }));
      if (c) {
        acts.push(h('button', { type: 'button', class: 'btn small', text: 'Edit', disabled: !canWrite, on: { click: function () {
          catEd = { id: key.slice(2), name: c.name, slug: c.slug, intro: c.intro, homeMax: c.homeMax, color: c.color, label: c.label, mark: c.mark, titles: c.titles.slice(), slugTouched: true };
          renderRows(); var e = $('catEditor'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } } }));
        acts.push(h('a', { class: 'btn small', href: '/category/' + c.slug, target: '_blank', rel: 'noopener', style: 'text-decoration:none', text: 'View' }));
        acts.push(h('button', { type: 'button', class: 'btn small danger', text: 'Delete', disabled: !canWrite, on: { click: function () {
          askConfirm('Delete “' + c.name + '”?', 'Its row leaves the home page now, and its page (/category/' + c.slug + ') goes after the next build. The titles in it aren’t changed.', 'Delete', true).then(function (yes) {
            if (!yes) return;
            var cats = JSON.parse(JSON.stringify(lay.cats)); delete cats[key.slice(2)];
            if (catEd && catEd.id === key.slice(2)) catEd = null;
            writeLayout({ order: order.filter(function (x) { return x !== key; }), hidden: lay.hidden.filter(function (x) { return x !== key; }), cats: cats }, 'Category deleted');
          });
        } } }));
      }
      var row = h('div', { class: 'rowpin', draggable: canWrite ? 'true' : 'false', style: rowStyle + ';cursor:' + (canWrite ? 'grab' : 'default') }, [
        h('span', { 'aria-hidden': 'true', style: 'color:var(--dim);font-size:18px;letter-spacing:-2px;user-select:none', text: '⋮⋮' }),
        h('span', { style: 'font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:20px;width:28px;text-align:center;color:var(--accent)', text: String(i + 1) }),
        h('span', { style: 'flex:1;min-width:180px' + (hid ? ';opacity:.5' : '') }, [h('span', { style: 'font-weight:600', text: name }), hid ? h('span', { class: 'note', style: 'margin-left:8px', text: 'Hidden' }) : null,
          h('div', { class: 'note', text: tag + (b && b[4] ? ' · ' + b[4] : '') })]),
        h('span', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, acts)
      ]);
      row.addEventListener('dragstart', function (e) { dragFrom = i; layDragging = true; row.style.opacity = '.4'; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (x) {} });
      row.addEventListener('dragend', function () { row.style.opacity = ''; layDragging = false; list.querySelectorAll('.rowpin').forEach(function (x) { x.style.boxShadow = ''; }); });
      row.addEventListener('dragover', function (e) { if (dragFrom === null) return; e.preventDefault(); var bx = row.getBoundingClientRect(), aft = e.clientY > bx.top + bx.height / 2; list.querySelectorAll('.rowpin').forEach(function (x) { x.style.boxShadow = ''; }); row.style.boxShadow = aft ? '0 3px 0 var(--accent)' : '0 -3px 0 var(--accent)'; });
      row.addEventListener('drop', function (e) {
        e.preventDefault(); if (dragFrom === null) return;
        var bx = row.getBoundingClientRect(), to = i + (e.clientY > bx.top + bx.height / 2 ? 1 : 0);
        if (dragFrom < to) to--;
        var f = dragFrom; dragFrom = null; layDragging = false; move(f, to);
      });
      list.appendChild(row);
    });
    card.appendChild(list);
    main.appendChild(card);
  }
  // The new / edit category form. catEd holds what's typed, so redraws (a save elsewhere, live updates) keep it.
  function catEditor(lay) {
    var E = catEd, isNew = !E.id, byId = {};
    movies.forEach(function (m) { byId[m.id] = m; });
    var card = h('section', { class: 'card', id: 'catEditor' }, [h('div', { class: 'head' }, [h('h2', { text: isNew ? 'New category' : 'Edit “' + E.name + '”' })])]);
    var err = h('div', { class: 'err', hidden: true });
    var nameIn = h('input', { class: 'in', id: 'catName', value: E.name, maxlength: '80', placeholder: 'e.g. Best Malayalam thrillers', autocomplete: 'off' });
    var slugIn = h('input', { class: 'in', id: 'catSlug', value: E.slug, maxlength: '60', autocomplete: 'off', style: 'flex:1;min-width:160px' });
    var introIn = h('textarea', { class: 'in', id: 'catIntro', rows: '2', maxlength: '300', placeholder: 'A line or two about the list. Shown on its page and used as its description in Google.' });
    introIn.value = E.intro || '';
    nameIn.addEventListener('input', function () { E.name = nameIn.value; if (!E.slugTouched) { E.slug = catSlug(E.name); slugIn.value = E.slug; } });
    slugIn.addEventListener('input', function () { E.slugTouched = true; E.slug = slugIn.value; });
    slugIn.addEventListener('blur', function () { E.slug = catSlug(slugIn.value); slugIn.value = E.slug; });
    introIn.addEventListener('input', function () { E.intro = introIn.value; });
    card.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'catName', text: 'Name (the row’s heading and the page title)' }), nameIn]));
    card.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'catSlug', text: 'Page address' }),
      h('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap' }, [h('span', { class: 'note', text: 'moodnflix.com/category/' }), slugIn])]));
    card.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'catIntro', text: 'Intro (optional)' }), introIn]));
    var maxIn = h('input', { class: 'in', id: 'catMax', type: 'number', min: '1', max: '50', value: E.homeMax ? String(E.homeMax) : '', placeholder: '20', style: 'max-width:120px' });
    maxIn.addEventListener('input', function () { E.homeMax = Math.min(50, Math.max(0, parseInt(maxIn.value, 10) || 0)); });
    card.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'catMax', text: 'Titles on the home row' }), maxIn,
      h('div', { class: 'note', text: 'The first this many show on the home page (20 if left empty); the See all page shows every title.' })]));
    // The row's look on the home page: a band in this colour, with a label and a faint word behind it.
    var CAT_SWATCHES = ['#8E1B26', '#9A5B0B', '#1E3A8A', '#4C1D95', '#0F5A4A', '#7A1F5C'];
    var colNow = function () { return /^#[0-9a-f]{6}$/i.test(E.color || '') ? E.color : '#8E1B26'; };
    var pv = h('div', { 'aria-hidden': 'true', style: 'position:relative;overflow:hidden;border-radius:18px;padding:18px 20px;margin-top:10px;border:1px solid rgba(255,255,255,.08)' });
    function drawPv() {
      pv.style.background = 'linear-gradient(120deg, ' + colNow() + ' 0%, color-mix(in srgb, ' + colNow() + ' 30%, #120E16) 48%, #120E16 100%)';
      pv.innerHTML = '';
      if (E.mark) pv.appendChild(h('div', { style: 'position:absolute;right:-8px;top:-24px;font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:110px;line-height:1;color:rgba(255,255,255,.06);text-transform:uppercase;white-space:nowrap', text: E.mark }));
      pv.appendChild(h('div', { style: 'position:relative;font-size:11px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:rgba(255,255,255,.85)' }, [h('span', { style: 'padding:3px 9px;border-radius:999px;background:rgba(255,255,255,.14);color:#fff', text: (E.label || '').trim() || 'Collection' }), '  ' + E.titles.length + ' titles']));
      pv.appendChild(h('div', { style: 'position:relative;margin-top:8px;font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:28px;line-height:1;text-transform:uppercase;color:#fff', text: (E.name || '').trim() || 'Category name' }));
    }
    var colIn = h('input', { type: 'color', id: 'catColor', value: colNow(), style: 'width:48px;height:44px;padding:2px;border-radius:10px;border:1px solid var(--line2);background:var(--bg);cursor:pointer', 'aria-label': 'Band colour' });
    colIn.addEventListener('input', function () { E.color = colIn.value; drawPv(); });
    var sw = CAT_SWATCHES.map(function (c) { return h('button', { type: 'button', 'aria-label': 'Use ' + c, title: c, style: 'width:44px;height:44px;border-radius:50%;border:2px solid var(--line2);background:' + c + ';cursor:pointer', on: { click: function () { E.color = c; colIn.value = c; drawPv(); } } }); });
    var labIn = h('input', { class: 'in', id: 'catLabel', value: E.label || '', maxlength: '24', placeholder: 'Collection', style: 'max-width:220px' });
    labIn.addEventListener('input', function () { E.label = labIn.value; drawPv(); });
    var markIn = h('input', { class: 'in', id: 'catMark', value: E.mark || '', maxlength: '12', placeholder: 'e.g. MCU', style: 'max-width:220px' });
    markIn.addEventListener('input', function () { E.mark = markIn.value; drawPv(); });
    nameIn.addEventListener('input', drawPv);
    card.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'catColor', text: 'Band colour on the home page' }),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center' }, [colIn].concat(sw))]));
    card.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;gap:12px 24px' }, [
      h('div', { class: 'field', style: 'flex:1 1 200px' }, [h('label', { class: 'l', for: 'catLabel', text: 'Label' }), labIn, h('div', { class: 'note', text: 'The small tag above the name, e.g. Collection, Franchise, Festival, Mood.' })]),
      h('div', { class: 'field', style: 'flex:1 1 200px' }, [h('label', { class: 'l', for: 'catMark', text: 'Background word (optional)' }), markIn, h('div', { class: 'note', text: 'Shown large and faint behind the row, up to 12 letters.' })])]));
    drawPv();
    card.appendChild(h('div', { class: 'field' }, [h('div', { class: 'l', text: 'Preview' }), pv]));
    // add titles
    var labels = {}, pickable = movies.filter(function (m) { return E.titles.indexOf(m.id) === -1 && m.data.title; });
    var dl = h('datalist', { id: 'catDl' }, pickable.map(function (m) {
      var y = (m.data.releaseDate || '').slice(0, 4), t = m.data.title + (y ? ' (' + y + ')' : '');
      if (labels[t.toLowerCase()]) t += ' · ' + (langsOf(m.data)[0] || m.id);
      labels[t.toLowerCase()] = m.id; return h('option', { value: t });
    }));
    var addIn = h('input', { class: 'in', id: 'catAdd', list: 'catDl', placeholder: 'Type a movie or show…', autocomplete: 'off' });
    var addErr = h('div', { class: 'err', hidden: true });
    function doAdd() {
      var v = addIn.value.trim().toLowerCase(), id = labels[v];
      if (!id) { var hit = pickable.filter(function (m) { return (m.data.title || '').toLowerCase() === v; }); if (hit.length === 1) id = hit[0].id; }
      addErr.hidden = true;
      if (!v) { addErr.hidden = false; addErr.textContent = 'Type a title first.'; return; }
      if (!id) { addErr.hidden = false; addErr.textContent = 'No title called “' + addIn.value.trim() + '”. Pick one from the list.'; return; }
      E.titles.push(id); renderRows(); var a = $('catAdd'); if (a) a.focus();
    }
    addIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    card.appendChild(h('div', { class: 'field' }, [h('label', { class: 'l', for: 'catAdd', text: 'Add titles' }),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [h('span', { style: 'flex:1;min-width:220px' }, [addIn, dl]), h('button', { type: 'button', class: 'btn', text: 'Add', on: { click: doAdd } })]), addErr]));
    var rowStyle = 'display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:8px 10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)';
    var list = h('div', { class: 'rows' }), dragFrom = null, ids = E.titles.filter(function (id) { return byId[id]; });
    E.titles = ids;
    function move(from, to) { if (to < 0 || to >= ids.length || from === to) return; var x = ids.splice(from, 1)[0]; ids.splice(to, 0, x); renderRows(); }
    if (!ids.length) list.appendChild(h('div', { class: 'empty', style: 'padding:16px', text: 'No titles yet. The row and page show them in the order you set here.' }));
    ids.forEach(function (id, i) {
      var m = byId[id], d = m.data, poster = safeUrl(d.posterUrl), off = d.published === false;
      var row = h('div', { class: 'rowpin', draggable: 'true', style: rowStyle + ';cursor:grab' + (off ? ';opacity:.6' : '') }, [
        h('span', { 'aria-hidden': 'true', style: 'color:var(--dim);font-size:18px;letter-spacing:-2px;user-select:none', text: '⋮⋮' }),
        h('span', { style: 'font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:20px;width:28px;text-align:center;color:var(--accent)', text: String(i + 1) }),
        poster ? h('img', { src: poster, alt: '', loading: 'lazy', style: 'width:34px;height:50px;object-fit:cover;border-radius:6px' }) : h('span', { style: 'width:34px;height:50px;border-radius:6px;background:var(--panel2)' }),
        h('span', { style: 'flex:1;min-width:160px' }, [h('a', { href: titleHref(m), style: 'font-weight:600', text: d.title || 'Untitled' }),
          h('div', { class: 'note', text: [filmMeta(d), off ? 'Unpublished, not shown until you publish it' : ''].filter(Boolean).join(' · ') })]),
        h('span', { style: 'display:flex;gap:6px' }, [
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' up', text: '↑', disabled: i === 0, on: { click: function () { move(i, i - 1); } } }),
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' down', text: '↓', disabled: i === ids.length - 1, on: { click: function () { move(i, i + 1); } } }),
          h('button', { type: 'button', class: 'btn small danger', text: 'Remove', on: { click: function () { E.titles = ids.filter(function (x) { return x !== id; }); renderRows(); } } })
        ])
      ]);
      row.addEventListener('dragstart', function (e) { dragFrom = i; layDragging = true; row.style.opacity = '.4'; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (x) {} });
      row.addEventListener('dragend', function () { row.style.opacity = off ? '.6' : ''; layDragging = false; list.querySelectorAll('.rowpin').forEach(function (x) { x.style.boxShadow = ''; }); });
      row.addEventListener('dragover', function (e) { if (dragFrom === null) return; e.preventDefault(); var bx = row.getBoundingClientRect(), aft = e.clientY > bx.top + bx.height / 2; list.querySelectorAll('.rowpin').forEach(function (x) { x.style.boxShadow = ''; }); row.style.boxShadow = aft ? '0 3px 0 var(--accent)' : '0 -3px 0 var(--accent)'; });
      row.addEventListener('drop', function (e) {
        e.preventDefault(); if (dragFrom === null) return;
        var bx = row.getBoundingClientRect(), to = i + (e.clientY > bx.top + bx.height / 2 ? 1 : 0);
        if (dragFrom < to) to--;
        var f = dragFrom; dragFrom = null; layDragging = false; move(f, to);
      });
      list.appendChild(row);
    });
    card.appendChild(h('h3', { class: 'sub', style: 'margin:14px 0 8px', text: ids.length + (ids.length === 1 ? ' title' : ' titles') + ' · in this order' }));
    card.appendChild(list);
    function doSave() {
      var name = (E.name || '').trim(), slug = catSlug(E.slug || name);
      err.hidden = true;
      var clash = Object.keys(lay.cats).filter(function (id) { return id !== E.id && lay.cats[id].slug === slug; })[0];
      if (!name) { err.hidden = false; err.textContent = 'Give the category a name.'; return; }
      if (!slug) { err.hidden = false; err.textContent = 'The page address needs letters or numbers.'; return; }
      if (clash) { err.hidden = false; err.textContent = '“' + lay.cats[clash].name + '” already uses /category/' + slug + '. Pick another address.'; return; }
      var id = E.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), key = 'c:' + id;
      var cats = JSON.parse(JSON.stringify(lay.cats));
      cats[id] = { name: name, slug: slug, intro: (E.intro || '').trim(), homeMax: E.homeMax || 0, color: /^#[0-9a-f]{6}$/i.test(E.color || '') ? E.color : '', label: (E.label || '').trim().slice(0, 24), mark: (E.mark || '').trim().slice(0, 12), titles: ids.slice() };
      var order = lay.order.indexOf(key) === -1 ? [key].concat(lay.order) : lay.order;
      catEd = null;
      writeLayout({ order: order, hidden: lay.hidden, cats: cats }, isNew ? '“' + name + '” added at the top of the home page' : '“' + name + '” saved', function () {
        requestRebuild(function (t) { setStatus((isNew ? '“' + name + '” added at the top of the home page.' : '“' + name + '” saved.') + ' ' + t.replace(/^Its page/, 'Its own page')); });
      });
    }
    card.appendChild(err);
    card.appendChild(h('div', { style: 'display:flex;gap:10px;margin-top:14px;flex-wrap:wrap' }, [
      h('button', { type: 'button', class: 'btn primary', text: isNew ? 'Create category' : 'Save', disabled: !canWrite, on: { click: doSave } }),
      h('button', { type: 'button', class: 'btn', text: 'Cancel', on: { click: function () { catEd = null; renderRows(); } } })
    ]));
    return card;
  }
  // ---------- Messages from the site's contact form (Firestore "contact", newest first) ----------
  var msgMode = false, msgs = [], msgLoaded = false, msgErr = '', msgShowDone = false;
  var MSG_TOPICS = { correction: 'Correction', add: 'Add a title or person', takedown: 'Takedown or copyright', privacy: 'Privacy or data', partner: 'Partnership', other: 'Something else' };
  function renderMsgCount() { var el = $('msgCount'); if (!el) return; var n = msgs.filter(function (m) { return !m.data.done; }).length; el.textContent = msgLoaded && n ? String(n) : ''; }
  function msgWhen(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  // Notifications: send a notice to every visitor's bell. It shows until it expires or is deleted.
  var ntMode = false, ntDocs = [], ntLoaded = false, ntErr = '', ntForm = { title: '', body: '', link: '', days: '14' };
  function renderNotices() {
    var main = $('main'); main.innerHTML = '';
    var nowIso = new Date().toISOString();
    var field = function (label, key, ph, max, area) {
      var el = h(area ? 'textarea' : 'input', { class: 'in', placeholder: ph, maxLength: max, rows: area ? 3 : null, value: ntForm[key], style: 'width:100%;box-sizing:border-box' });
      el.value = ntForm[key]; el.addEventListener('input', function () { ntForm[key] = el.value; });
      return h('label', { style: 'display:block;margin-top:12px' }, [h('span', { class: 'note', text: label }), el]);
    };
    var send = h('button', { type: 'button', class: 'btn primary', disabled: !canWrite, text: 'Send to everyone', on: { click: function () {
      var t = ntForm.title.trim(), b = ntForm.body.trim(), l = ntForm.link.trim(), d = parseInt(ntForm.days, 10);
      if (!t) { setStatus('Add a title first.'); return; }
      if (l && !/^(\/|https:\/\/)/.test(l)) { setStatus('The link should start with / (a page on the site) or https://.'); return; }
      askConfirm('Send this to everyone?', '“' + t + '” appears in every visitor’s notification bell' + (d ? ' for ' + d + ' days' : ' until you delete it') + '.', 'Send', false).then(function (yes) {
        if (!yes) return;
        var doc = { title: t, body: b, link: l, at: new Date().toISOString(), until: d > 0 ? new Date(Date.now() + d * 864e5).toISOString() : '' };
        db.collection('notices').add(doc).then(function () { ntForm = { title: '', body: '', link: '', days: ntForm.days }; setStatus('Sent'); renderNotices(); }).catch(function (e) { setStatus('Couldn’t send' + (e && e.message ? ': ' + e.message : '') + '.'); });
      });
    } } });
    var days = h('select', { class: 'in' }, [['3', '3 days'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days'], ['0', 'Until I delete it']].map(function (o) { var op = h('option', { value: o[0], text: o[1] }); if (o[0] === ntForm.days) op.selected = true; return op; }));
    days.addEventListener('change', function () { ntForm.days = days.value; });
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Visitors’ notification bell' }), h('h1', { text: 'Notifications' })])]),
      h('div', { class: 'note', text: 'Release-day and “people you follow” notifications are automatic. Use this to send your own: a new feature, a festival list, a big release. Each one appears once in every visitor’s bell.' }),
      field('Title (what shows in bold)', 'title', 'Jawan streaming from tonight', 80, false),
      field('Message (optional)', 'body', 'Now on Netflix in Hindi, Tamil and Telugu.', 200, true),
      field('Link (optional, e.g. /movie/jawan-2023 or https://…)', 'link', '/movie/…', 300, false),
      h('label', { style: 'display:block;margin-top:12px' }, [h('span', { class: 'note', text: 'Show for' }), days]),
      h('div', { style: 'margin-top:14px' }, [send])
    ]));
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('h2', { text: 'Sent' })]),
      h('div', { class: 'note', text: ntErr ? ntErr : !ntLoaded ? 'Loading…' : ntDocs.length ? '' : 'Nothing sent yet.' })
    ].concat(ntDocs.map(function (n) {
      var d = n.data, live = !d.until || d.until > nowIso;
      return h('div', { style: 'border-top:1px solid var(--line,#2a2a35);padding:12px 0;display:flex;gap:12px;justify-content:space-between;flex-wrap:wrap' + (live ? '' : ';opacity:.6') }, [
        h('div', { style: 'min-width:0' }, [h('b', { text: d.title || '' }), d.body ? h('div', { text: d.body }) : null,
          h('div', { class: 'note', text: msgWhen(d.at) + ' · ' + (live ? (d.until ? 'shows until ' + msgWhen(d.until) : 'shows until deleted') : 'expired') + (d.link ? ' · ' + d.link : '') })]),
        h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Delete', on: { click: function () {
          askConfirm('Delete this notification?', 'It disappears from everyone’s bell.', 'Delete', true).then(function (yes) { if (yes) db.doc('notices/' + n.id).delete().then(function () { setStatus('Deleted'); }).catch(function (e) { setStatus('Couldn’t delete' + (e && e.message ? ': ' + e.message : '') + '.'); }); });
        } } })]);
    }))));
  }
  function renderMessages() {
    var main = $('main'); main.innerHTML = '';
    var open = msgs.filter(function (m) { return !m.data.done; }), done = msgs.length - open.length;
    var list = msgShowDone ? msgs : open;
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Contact form' }), h('h1', { text: 'Messages' })])]),
      h('div', { class: 'note', text: msgErr ? msgErr : !msgLoaded ? 'Loading…' : open.length ? open.length + ' to deal with' + (done ? ', ' + done + ' done.' : '.') : 'Nothing waiting.' + (done ? ' ' + done + ' done.' : '') }),
      done ? h('label', { style: 'display:inline-flex;align-items:center;gap:8px;margin-top:10px;cursor:pointer' }, [
        (function () { var cb = h('input', { type: 'checkbox', checked: msgShowDone }); cb.addEventListener('change', function () { msgShowDone = cb.checked; renderMessages(); }); return cb; })(),
        h('span', { text: 'Show done messages' })]) : null
    ]));
    list.forEach(function (m) {
      var d = m.data, reply = 'mailto:' + encodeURIComponent(d.email || '') + '?subject=' + encodeURIComponent('Re: your message to MoodnFlix');
      var acts = h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:12px' }, [
        h('a', { class: 'btn', href: reply, text: 'Reply by email', style: 'text-decoration:none' }),
        h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: d.done ? 'Mark not done' : 'Mark done', on: { click: function () {
          db.doc('contact/' + m.id).update({ done: !d.done }).then(function () { setStatus(d.done ? 'Marked not done' : 'Marked done'); }).catch(function (e) { setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
        } } }),
        h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Delete', on: { click: function () {
          askConfirm('Delete this message?', 'From ' + (d.name || d.email) + '. This can’t be undone.', 'Delete', true).then(function (yes) {
            if (yes) db.doc('contact/' + m.id).delete().then(function () { setStatus('Message deleted'); }).catch(function (e) { setStatus('Couldn’t delete' + (e && e.message ? ': ' + e.message : '') + '.'); });
          });
        } } })
      ]);
      main.appendChild(h('section', { class: 'card', style: d.done ? 'opacity:.6' : '' }, [
        h('div', { style: 'display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap' }, [
          h('div', {}, [h('b', { text: MSG_TOPICS[d.topic] || d.topic || 'Message' }), h('span', { class: 'note', text: ' · ' + (d.name ? d.name + ' · ' : '') + (d.email || '') + (d.uid ? ' · signed in' : '') })]),
          h('span', { class: 'note', text: msgWhen(d.at) + (d.done ? ' · done' : '') })]),
        d.page ? h('div', { class: 'note', style: 'margin-top:6px' }, ['About: ', h('a', { href: d.page, target: '_blank', rel: 'noopener', text: d.page })]) : null,
        h('p', { style: 'white-space:pre-wrap;margin:10px 0 0;line-height:1.5', text: d.message || '' }),
        acts
      ]));
    });
  }
  // ---------- Questions: moderation for the Questions section on title pages ----------
  // Two queues: anonymous answers held because they carry a link or a phone number (they don't show on the site until
  // approved), and anything people have reported (it stays up until you decide). Seed questions and answers from the
  // title page itself while signed in here: the "Post as the MoodnFlix team" box labels them as the team.
  var qaMode = false, qaHeld = [], qaReports = [], qaItems = {}, qaLoaded = 0, qaErr = '';
  function qaMovie(mid) { return movies.find(function (m) { return m.id === mid; }) || null; }
  function renderQACount() {
    var el = $('qaCount'); if (!el) return;
    var ids = {}; qaReports.forEach(function (r) { ids[r.data.kind + ':' + r.data.id] = 1; });
    var n = qaHeld.length + Object.keys(ids).length; el.textContent = n ? String(n) : '';
  }
  function qaSet(kind, id, status, note) {
    return db.doc((kind === 'question' ? 'questions/' : 'answers/') + id).update({ status: status }).then(function () { setStatus(note); })
      .catch(function (e) { setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); throw e; });
  }
  function qaClearReports(kind, id) {
    return Promise.all(qaReports.filter(function (r) { return r.data.kind === kind && r.data.id === id; }).map(function (r) { return db.doc('reports/' + r.id).delete(); }));
  }
  function qaFetch(kind, id) {
    var k = kind + ':' + id; if (qaItems[k] !== undefined) return;
    qaItems[k] = null;
    db.doc((kind === 'question' ? 'questions/' : 'answers/') + id).get().then(function (s) {
      qaItems[k] = s.exists ? { id: id, data: s.data() || {} } : false;
      var d = qaItems[k] && qaItems[k].data;
      if (d && d.qid && qaItems['question:' + d.qid] === undefined) qaFetch('question', d.qid);
      if (qaMode) renderQA();
    }, function () { qaItems[k] = false; });
  }
  function qaCard(kind, it, acts, extra) {
    var d = it.data, m = qaMovie(d.mid), q = d.qid ? qaItems['question:' + d.qid] : null;
    if (d.qid && q === undefined) qaFetch('question', d.qid);
    return h('section', { class: 'card' }, [
      h('div', { style: 'display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap' }, [
        h('div', {}, [h('b', { text: kind === 'question' ? 'Question' : 'Answer' }), h('span', { class: 'note', text: ' · ' + (m ? m.data.title : d.mid) + (d.team ? ' · as the team' : '') + (extra ? ' · ' + extra : '') })]),
        h('span', { class: 'note', text: msgWhen(d.at) })]),
      q && q.data ? h('div', { class: 'note', style: 'margin-top:6px', text: 'Asked: ' + q.data.text }) : null,
      m ? h('div', { class: 'note', style: 'margin-top:4px' }, [h('a', { href: '/movie/' + slugOf(m) + '#questions', target: '_blank', rel: 'noopener', text: 'Open title page' })]) : null,
      h('p', { style: 'white-space:pre-wrap;margin:10px 0 0;line-height:1.5;overflow-wrap:anywhere', text: d.text || '' }),
      d.spoiler ? h('div', { class: 'note', text: 'Marked as a spoiler' }) : null,
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:12px' }, acts)
    ]);
  }
  function renderQA() {
    var main = $('main'); main.innerHTML = '';
    var groups = {}, order = [];
    qaReports.forEach(function (r) { var k = r.data.kind + ':' + r.data.id; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(r); });
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'On title pages' }), h('h1', { text: 'Questions' })])]),
      h('div', { class: 'note', text: qaErr ? qaErr : qaLoaded < 2 ? 'Loading…' : (qaHeld.length || order.length) ? qaHeld.length + ' waiting for review, ' + order.length + ' reported.' : 'Nothing waiting.' }),
      h('div', { class: 'note', style: 'margin-top:6px', text: 'To seed questions and answers, open a title page while signed in here and tick “Post as the MoodnFlix team”.' })
    ]));
    if (qaHeld.length) main.appendChild(h('h2', { style: 'margin:24px 0 8px;font-size:18px', text: 'Waiting for review' }));
    qaHeld.forEach(function (it) {
      var kind = it.kind;
      main.appendChild(qaCard(kind, it, [
        h('button', { type: 'button', class: 'btn primary', disabled: !canWrite, text: 'Approve', on: { click: function () { qaSet(kind, it.id, 'live', 'Approved. It’s on the title page now.'); } } }),
        h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Remove', on: { click: function () { qaSet(kind, it.id, 'removed', 'Removed'); } } })
      ], 'has a link or phone number'));
    });
    if (order.length) main.appendChild(h('h2', { style: 'margin:24px 0 8px;font-size:18px', text: 'Reported' }));
    order.forEach(function (k) {
      var r = groups[k][0].data, it = qaItems[k];
      if (it === undefined) { qaFetch(r.kind, r.id); it = null; }
      if (!it) {
        main.appendChild(h('section', { class: 'card' }, [h('div', { class: 'note', text: it === false ? 'This ' + r.kind + ' was already deleted.' : 'Loading…' }),
          it === false ? h('button', { type: 'button', class: 'btn', style: 'margin-top:10px', disabled: !canWrite, text: 'Clear report', on: { click: function () { qaClearReports(r.kind, r.id).then(function () { setStatus('Cleared'); }); } } }) : null]));
        return;
      }
      var n = groups[k].length;
      main.appendChild(qaCard(r.kind, it, [
        h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Keep it', on: { click: function () { qaClearReports(r.kind, r.id).then(function () { setStatus('Kept. Report cleared.'); }); } } }),
        h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Remove', on: { click: function () {
          qaSet(r.kind, r.id, 'removed', 'Removed').then(function () { delete qaItems[k]; return qaClearReports(r.kind, r.id); });
        } } })
      ], 'reported by ' + n + (n === 1 ? ' person' : ' people') + (it.data.status !== 'live' ? ' · ' + it.data.status : '')));
    });
  }
  // ---------- News: our own stories (Firestore "news"), shown at /news and /news/<slug> ----------
  // A draft is visible only here. Publish puts it on /news straight away; the next deploy writes its page for Google.
  // The product blog is the same thing with kind "blog" (Admin > Blog, /blog/<slug> on the site).
  var NK = { news: { label: 'News', one: 'story', ones: 'stories', base: '/news', sub: 'Our own stories', newBtn: '+ New story' },
    blog: { label: 'Blog', one: 'post', ones: 'posts', base: '/blog', sub: 'Product blog', newBtn: '+ New post' } };
  var newsKind = 'news';
  function kindOf(d) { return d && d.kind === 'blog' ? 'blog' : d && d.kind === 'list' ? 'list' : 'news'; }
  function kindDocs(k) { return newsDocs.filter(function (x) { return kindOf(x.data) === k; }); }
  var newsMode = false, newsWant = '', newsDocs = [], newsLoaded = false, newsErr = '', newsEd = null, newsDirty = false, newsPreview = false;
  function newsCountEl() {
    ['news', 'blog'].forEach(function (k) {
      var el = $(k + 'Count'); if (!el) return; var all = kindDocs(k), d = all.filter(function (x) { return x.data.status !== 'published'; }).length;
      el.textContent = newsLoaded && all.length ? (d ? d + ' draft' + (d === 1 ? '' : 's') : String(all.length)) : '';
    });
  }
  function newsWhen(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function newsSlugTaken(slug, exceptId) { return kindDocs(newsKind).some(function (x) { return x.id !== exceptId && x.data.slug === slug; }); }
  function newsOpen(id) {
    var doc = newsDocs.filter(function (x) { return x.id === id; })[0];
    newsEd = doc ? { id: doc.id, d: JSON.parse(JSON.stringify(doc.data)), slugEdited: true } : { id: null, d: { kind: newsKind, title: '', slug: '', summary: '', body: '', coverUrl: '', coverId: '', coverAlt: '', author: 'Subhadeep Mondal', titles: [], status: 'draft' }, slugEdited: false };
    newsDirty = false; newsPreview = false;
  }
  function renderNews() {
    var main = $('main'); main.innerHTML = '';
    var K = NK[newsKind], mine = kindDocs(newsKind);
    if (newsWant) {
      if (!newsEd || (newsWant === 'new' ? newsEd.id : newsEd.id !== newsWant)) {
        if (newsWant !== 'new' && !newsLoaded) { main.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
        if (newsWant !== 'new' && !mine.some(function (x) { return x.id === newsWant; })) {
          main.appendChild(h('div', { class: 'crumbs' }, [h('a', { href: '/admin/' + newsKind, text: '← All ' + K.ones })]));
          main.appendChild(h('div', { class: 'empty', text: 'No ' + K.one + ' at this address. It may have been deleted.' })); return;
        }
        newsOpen(newsWant === 'new' ? null : newsWant);
      }
      renderNewsEditor(main); return;
    }
    var pub = mine.filter(function (x) { return x.data.status === 'published'; }).length;
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: K.sub }), h('h1', { text: K.label })]),
        h('a', { class: 'btn primary', href: '/admin/' + newsKind + '/new', text: K.newBtn, style: 'text-decoration:none' + (canWrite ? '' : ';pointer-events:none;opacity:.5') })]),
      h('div', { class: 'note', text: newsErr ? newsErr : !newsLoaded ? 'Loading…' : mine.length ? pub + ' published, ' + (mine.length - pub) + ' draft' + (mine.length - pub === 1 ? '' : 's') + '. Published ' + K.ones + ' show on ' + K.base + ' at once; their pages reach Google after the next deploy.' : 'No ' + K.ones + ' yet. Write the first one.' })
    ]));
    var rows = h('section', { class: 'card nlist' });
    mine.slice().sort(function (a, b) { return String(b.data.publishedAt || b.data.updatedAt || '').localeCompare(String(a.data.publishedAt || a.data.updatedAt || '')); }).forEach(function (x) {
      var d = x.data, live = d.status === 'published', nt = (d.titles || []).length, edit = '/admin/' + newsKind + '/' + x.id;
      rows.appendChild(h('div', { class: 'nrow' }, [
        h('div', { class: 'nmain' }, [
          h('a', { class: 'ntitle', href: edit, text: d.title || '(No headline)' }),
          h('div', { class: 'nmeta' }, [
            h('span', { class: 'npill ' + (live ? 'on' : 'off'), text: live ? 'Published' : 'Draft' }),
            d.topic ? h('span', { class: 'npill topic', text: d.topic }) : null,
            d.featured ? h('span', { class: 'npill topic', text: d.featured === 'lead' ? 'Lead' : 'In Latest' }) : null,
            h('span', { text: live ? newsWhen(d.publishedAt) : 'Saved ' + newsWhen(d.updatedAt) }),
            nt ? h('span', { text: nt + (nt === 1 ? ' title' : ' titles') }) : null,
            h('span', { class: 'nslug', text: K.base + '/' + (d.slug || '…') })
          ])
        ]),
        h('div', { class: 'nact' }, [
          live ? h('a', { class: 'btn', href: K.base + '/' + d.slug, target: '_blank', rel: 'noopener', text: 'View ↗' }) : null,
          h('a', { class: 'btn', href: edit, text: 'Edit' })
        ])
      ]));
    });
    if (mine.length) main.appendChild(rows);
  }
  function renderNewsEditor(main) {
    var K = NK[newsKind], E = newsEd, d = E.d, live = d.status === 'published', wasLive = !!(E.id && (newsDocs.filter(function (x) { return x.id === E.id; })[0] || { data: {} }).data.publishedAt);
    var mark = function () { if (!newsDirty) { newsDirty = true; } stat.textContent = 'Unsaved changes'; };
    var stat = h('span', { class: 'note', role: 'status', text: newsDirty ? 'Unsaved changes' : E.id ? (live ? 'Published' : 'Draft') + ' · saved' : 'New ' + K.one + ' · not saved yet' });
    var titleIn = h('input', { class: 'in', id: 'nw_title', maxlength: '140', placeholder: newsKind === 'blog' ? 'e.g. Pick your streaming apps for better Tonight picks' : 'e.g. Dhurandhar 2 gets a release date', disabled: !canWrite }); titleIn.value = d.title || '';
    var slugIn = h('input', { class: 'in', id: 'nw_slug', maxlength: '90', disabled: !canWrite || wasLive }); slugIn.value = d.slug || '';
    var slugNote = h('div', { class: 'note', text: wasLive ? 'The address can’t change once a ' + K.one + ' has been published, so links to it keep working.' : 'Filled in from the headline. Letters, numbers and dashes only.' });
    titleIn.addEventListener('input', function () { d.title = titleIn.value; if (!E.slugEdited && !wasLive) { d.slug = urlSlug(titleIn.value).slice(0, 80); slugIn.value = d.slug; } mark(); });
    slugIn.addEventListener('input', function () { E.slugEdited = true; d.slug = urlSlug(slugIn.value).slice(0, 90); mark(); });
    slugIn.addEventListener('blur', function () { slugIn.value = d.slug; });
    var sumIn = h('textarea', { class: 'in', id: 'nw_sum', rows: 2, maxlength: '220', placeholder: 'One or two sentences. Shown under the headline, in the news list and in Google.', disabled: !canWrite }); sumIn.value = d.summary || '';
    var sumCount = h('span', { class: 'note', text: (d.summary || '').length + ' / 220' });
    sumIn.addEventListener('input', function () { d.summary = sumIn.value; sumCount.textContent = sumIn.value.length + ' / 220'; mark(); });
    var bodyIn = h('textarea', { class: 'in', id: 'nw_body', rows: 16, maxlength: '20000', placeholder: 'Write the ' + K.one + ' in your own words.', disabled: !canWrite, style: 'font-family:inherit;line-height:1.55' }); bodyIn.value = d.body || '';
    var prev = h('div', { class: 'card', style: 'line-height:1.7;font-size:16px', hidden: !newsPreview });
    var drawPrev = function () { prev.innerHTML = ''; (window.reelNewsBody ? window.reelNewsBody(d.body) : [h('p', { text: d.body || '' })]).forEach(function (n) { prev.appendChild(n); }); };
    if (newsPreview) drawPrev();
    bodyIn.addEventListener('input', function () { d.body = bodyIn.value; if (newsPreview) drawPrev(); mark(); });
    var prevBtn = h('button', { type: 'button', class: 'btn', text: newsPreview ? 'Hide preview' : 'Preview', 'aria-pressed': String(newsPreview), on: { click: function () { newsPreview = !newsPreview; prev.hidden = !newsPreview; prevBtn.textContent = newsPreview ? 'Hide preview' : 'Preview'; prevBtn.setAttribute('aria-pressed', String(newsPreview)); if (newsPreview) drawPrev(); } } });
    // Cover picture: your own upload, or (when there is none) the first title's banner.
    var first = movies.filter(function (m) { return (d.titles || []).indexOf(m.id) !== -1; })[0];
    var coverSrc = safeUrl(d.coverUrl) || (first && (safeUrl(first.data.bannerUrl) || safeUrl(first.data.posterUrl))) || '';
    var coverBox = h('div', { style: 'width:240px;aspect-ratio:16/9;border-radius:10px;background:var(--panel2) center/cover no-repeat;' + bgUrl(coverSrc) });
    var upBtn = h('button', { type: 'button', class: 'btn', disabled: !canUpload, text: safeUrl(d.coverUrl) ? 'Change picture' : 'Upload picture', on: { click: function () {
      var fi = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr' }); document.body.appendChild(fi);
      fi.addEventListener('change', function () {
        var f = fi.files[0]; fi.remove(); if (!f) return;
        if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { setStatus('Use a PNG, JPEG or WebP image.'); return; }
        if (f.size > 10 * 1024 * 1024) { setStatus('That image is over 10 MB.'); return; }
        upBtn.disabled = true; setStatus('Uploading picture…');
        assets.upload(f).then(function (r) { d.coverUrl = r.url; d.coverId = r.id; newsDirty = true; setStatus('Picture added. Save to keep it.'); renderNews(); })
          .catch(function (e) { upBtn.disabled = false; setStatus('Upload failed' + (e && e.message ? ': ' + e.message : '') + '.'); });
      });
      fi.click();
    } } });
    var rmBtn = safeUrl(d.coverUrl) ? h('button', { type: 'button', class: 'btn ghost', text: 'Remove picture', disabled: !canWrite, on: { click: function () { d.coverUrl = ''; d.coverId = ''; newsDirty = true; renderNews(); } } }) : null;
    var featSel = h('select', { class: 'in', id: 'nw_feat', disabled: !canWrite }, [['', 'Automatic'], ['lead', 'Lead story'], ['latest', 'In Latest']].map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    featSel.value = d.featured || '';
    featSel.addEventListener('change', function () { d.featured = featSel.value; mark(); });
    var topicSel = h('select', { class: 'in', id: 'nw_topic', disabled: !canWrite }, [['', 'No topic'], ['Releases', 'Releases'], ['Box office', 'Box office'], ['Streaming', 'Streaming'], ['Tickets', 'Tickets'], ['Other', 'Other']].map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    topicSel.value = d.topic || '';
    topicSel.addEventListener('change', function () { d.topic = topicSel.value; mark(); });
    var authIn = h('input', { class: 'in', id: 'nw_auth', maxlength: '80', placeholder: 'Subhadeep Mondal', disabled: !canWrite }); authIn.value = d.author != null ? d.author : 'Subhadeep Mondal';
    authIn.addEventListener('input', function () { d.author = authIn.value; mark(); });
    var altIn = h('input', { class: 'in', id: 'nw_alt', maxlength: '160', placeholder: 'What the picture shows, for screen readers', disabled: !canWrite }); altIn.value = d.coverAlt || '';
    altIn.addEventListener('input', function () { d.coverAlt = altIn.value; mark(); });
    // Titles the story is about: they show under the story, and the story shows on their pages.
    var chips = h('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px' }, (d.titles || []).map(function (id) {
      var m = movies.filter(function (x) { return x.id === id; })[0], nm = m ? m.data.title + (m.data.releaseDate ? ' (' + m.data.releaseDate.slice(0, 4) + ')' : '') : id;
      return h('span', { class: 'chip', style: 'display:inline-flex;align-items:center;gap:6px' }, [nm, h('button', { type: 'button', class: 'x', 'aria-label': 'Remove ' + nm, text: '×', disabled: !canWrite, on: { click: function () { d.titles = d.titles.filter(function (x) { return x !== id; }); newsDirty = true; renderNews(); } } })]);
    }));
    var tIn = h('input', { class: 'in', id: 'nw_find', placeholder: 'Type a film or show name…', autocomplete: 'off', disabled: !canWrite });
    var hits = h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px' });
    tIn.addEventListener('input', function () {
      hits.innerHTML = ''; var q = tIn.value.trim().toLowerCase(); if (q.length < 2) return;
      movies.filter(function (m) { return (d.titles || []).indexOf(m.id) === -1 && String(m.data.title || '').toLowerCase().indexOf(q) !== -1; })
        .sort(function (a, b) { var as = String(a.data.title).toLowerCase().indexOf(q) === 0 ? 0 : 1, bs = String(b.data.title).toLowerCase().indexOf(q) === 0 ? 0 : 1; return as - bs || String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); })
        .slice(0, 8).forEach(function (m) {
          hits.appendChild(h('button', { type: 'button', class: 'btn small', text: '+ ' + m.data.title + (m.data.releaseDate ? ' (' + m.data.releaseDate.slice(0, 4) + ')' : '') + (m.data.section === 'TV shows' ? ' · TV' : ''), on: { click: function () { d.titles = (d.titles || []).concat([m.id]).slice(0, 12); newsDirty = true; renderNews(); var x = $('nw_find'); if (x) x.focus(); } } }));
        });
    });
    var problem = function (publishing) {
      if (!String(d.title || '').trim()) return [titleIn, 'Write a headline.'];
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(d.slug || '')) return [slugIn, 'Give the story an address (letters, numbers and dashes).'];
      if (newsSlugTaken(d.slug, E.id)) return [slugIn, 'Another ' + K.one + ' already uses ' + K.base + '/' + d.slug + '. Change the address.'];
      if (publishing && String(d.summary || '').trim().length < 40) return [sumIn, 'Write a summary of at least 40 characters before publishing.'];
      if (publishing && String(d.body || '').trim().length < 200) return [bodyIn, 'The ' + K.one + ' needs at least 200 characters before publishing.'];
      return null;
    };
    var save = function (status) {
      var publishing = status === 'published', bad = problem(publishing);
      if (bad) { setStatus(bad[1]); bad[0].focus(); return; }
      var now = new Date().toISOString(), id = E.id || ('n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
      var old = (newsDocs.filter(function (x) { return x.id === E.id; })[0] || { data: {} }).data;
      var body = { kind: newsKind, title: d.title.trim().slice(0, 140), slug: d.slug, summary: String(d.summary || '').trim().slice(0, 220), body: String(d.body || '').trim().slice(0, 20000),
        coverUrl: safeUrl(d.coverUrl), coverId: d.coverId || '', coverAlt: String(d.coverAlt || '').trim().slice(0, 160), titles: (d.titles || []).slice(0, 12),
        author: String(d.author != null ? d.author : 'Subhadeep Mondal').trim().slice(0, 80) || 'Subhadeep Mondal',
        status: status, createdAt: old.createdAt || now, updatedAt: now };
      if (newsKind === 'news' && (d.featured === 'lead' || d.featured === 'latest')) body.featured = d.featured;
      if (newsKind === 'news' && ['Releases', 'Box office', 'Streaming', 'Tickets', 'Other'].indexOf(d.topic) !== -1) body.topic = d.topic;
      if (old.publishedAt) body.publishedAt = old.publishedAt; else if (publishing) body.publishedAt = now;
      setStatus('Saving…');
      db.doc('news/' + id).set(body).then(function () {
        E.id = id; E.d = JSON.parse(JSON.stringify(body)); newsDirty = false;
        var msg = publishing ? (old.status === 'published' ? 'Saved. The change shows on ' + K.base + ' now.' : 'Published. It’s on ' + K.base + ' now.') : status === 'draft' && old.status === 'published' ? 'Unpublished. It’s back to a draft.' : 'Draft saved.';
        setStatus(msg);
        if (publishing || old.status === 'published') requestRebuild(function (t) { setStatus(msg + ' ' + t); });
        if (location.pathname !== '/admin/' + newsKind + '/' + id) history.replaceState(null, '', '/admin/' + newsKind + '/' + id);
        newsWant = id; renderNews();
      }).catch(function (e) { setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
    };
    var acts = [
      live ? null : h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Save draft', on: { click: function () { save('draft'); } } }),
      h('button', { type: 'button', class: 'btn primary', disabled: !canWrite, text: live ? 'Save changes' : 'Publish', on: { click: function () { save('published'); } } }),
      live ? h('button', { type: 'button', class: 'btn', disabled: !canWrite, text: 'Unpublish', on: { click: function () {
        askConfirm('Unpublish this ' + K.one + '?', 'It leaves ' + K.base + (newsKind === 'news' ? ' and the title pages' : '') + ' at once. Its address stays reserved, so you can publish it again later.', 'Unpublish', false).then(function (yes) { if (yes) save('draft'); });
      } } }) : null,
      E.id ? h('button', { type: 'button', class: 'btn ghost', disabled: !canWrite, text: 'Delete', on: { click: function () {
        askConfirm('Delete this ' + K.one + '?', '“' + (d.title || 'Untitled') + '” will be removed for good. This can’t be undone.', 'Delete', true).then(function (yes) {
          if (!yes) return;
          db.doc('news/' + E.id).delete().then(function () { newsEd = null; newsDirty = false; setStatus(newsKind === 'blog' ? 'Post deleted.' : 'Story deleted.'); history.pushState(null, '', '/admin/' + newsKind); newsWant = ''; renderNews(); })
            .catch(function (e) { setStatus('Couldn’t delete' + (e && e.message ? ': ' + e.message : '') + '.'); });
        });
      } } }) : null,
      stat
    ];
    main.appendChild(h('div', { class: 'crumbs' }, [h('a', { href: '/admin/' + newsKind, text: '← All ' + K.ones }), live && E.id ? h('a', { href: K.base + '/' + d.slug, target: '_blank', rel: 'noopener', text: 'View on the site ↗' }) : h('span', { class: 'sub', text: E.id ? 'Draft · only admins can see it' : 'New ' + K.one })]));
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: live ? 'Published ' + K.one : 'Draft' }), h('h1', { text: d.title || 'New ' + K.one })])]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_title', text: 'Headline' }), titleIn]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_slug', text: 'Address: ' + K.base + '/…' }), slugIn, slugNote]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_sum', text: 'Summary' }), sumIn, sumCount]),
      newsKind === 'news' ? h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_feat', text: 'Placement on /news' }), featSel,
        h('div', { class: 'note', text: 'Automatic: newest first. Lead story: the big banner (the newest one marked Lead wins). In Latest: kept in the Latest list beside it (up to five; any gap fills with the newest stories).' })]) : null,
      newsKind === 'news' ? h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_topic', text: 'Topic (for the filter chips on /news)' }), topicSel]) : null,
      newsKind === 'news' ? h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_auth', text: 'Author (shown in the byline and to Google; stories without one use Subhadeep Mondal)' }), authIn]) : null,
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_body', text: newsKind === 'blog' ? 'Post' : 'Story' }), bodyIn,
        h('div', { class: 'note', text: 'Leave a blank line between paragraphs. ## starts a heading, - starts a list item, > a quote. **bold**. Links: [words](https://…) or [words](/movie/…).' }),
        h('div', { style: 'margin-top:8px' }, [prevBtn])]),
      prev,
      h('div', { class: 'field' }, [h('label', { class: 'l', text: 'Picture' }),
        h('div', { style: 'display:flex;gap:14px;align-items:center;flex-wrap:wrap' }, [coverBox, h('div', {}, [h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [upBtn, rmBtn]),
          h('div', { class: 'note', style: 'margin-top:6px;max-width:360px', text: safeUrl(d.coverUrl) ? 'Only pictures you have the rights to use: a studio or platform press still, or one you took.' : 'No picture uploaded: the first title’s banner is used. Upload one only if you have the rights to use it.' })])]),
        altIn]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'nw_find', text: newsKind === 'blog' ? 'Titles mentioned (optional)' : 'Titles in this story' }), tIn, hits, chips,
        h('div', { class: 'note', text: newsKind === 'blog' ? 'They show under the post.' : 'They show under the story, and the story shows in the News section of their pages.' })]),
      h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px' }, acts)
    ]));
  }
  // ---------- Buttons: Book tickets / Watch now on or off, page by page (settings/buttons) ----------
  var btnMode = false, btnCfg = {}, btnLoaded = false, btnWriting = false;
  var BTN_PLACES = [
    ['home', 'Homescreen', 'The In theatres and Coming soon rows', { watch: 'The homescreen rows don’t show Watch now' }],
    ['browse', 'Browse', 'Browse › All, In theatres, Coming soon, On OTT, TV shows…', {}],
    ['lang', 'Language pages', '/hindi-movies, /tamil-movies-in-theatres, /upcoming-telugu-movies…', {}],
    ['mylist', 'My List', 'Watchlist and What to watch this weekend', {}],
    ['title', 'Title pages', 'The Book tickets and Watch on … buttons on each film or show', {}]
  ];
  function btnIsOn(place, kind) { var p = btnCfg[place]; return !(p && p[kind] === false); }
  function renderBtnCount() { var el = $('btnCount'); if (!el) return; var off = 0; BTN_PLACES.forEach(function (p) { ['book', 'watch'].forEach(function (k) { if (!p[3][k] && !btnIsOn(p[0], k)) off++; }); }); el.textContent = btnLoaded && off ? off + ' off' : ''; }
  function writeBtn(place, kind, on) {
    if (btnWriting) { setStatus('Still saving, try again in a moment.'); return; }
    var next = {}; BTN_PLACES.forEach(function (p) { next[p[0]] = { book: btnIsOn(p[0], 'book'), watch: btnIsOn(p[0], 'watch') }; });
    next[place][kind] = on;
    btnWriting = true; btnCfg = next; renderBtnCount(); if (btnMode) renderButtons();
    var body = JSON.parse(JSON.stringify(next)); body.updatedAt = new Date().toISOString();
    db.doc('settings/buttons').set(body).then(function () {
      btnWriting = false;
      var nm = BTN_PLACES.filter(function (p) { return p[0] === place; })[0][1];
      setStatus((kind === 'book' ? 'Book tickets' : 'Watch now') + (on ? ' shown on ' : ' hidden on ') + nm);
    }).catch(function (e) { btnWriting = false; setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }
  function renderButtons() {
    var main = $('main'); main.innerHTML = '';
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Site buttons' }), h('h1', { text: 'Buttons' })])]),
      h('div', { class: 'note', text: 'Show or hide the Book tickets and Watch now buttons page by page. Changes reach visitors straight away. With Book tickets hidden, Coming soon films show Remind me instead. A button only ever appears when the film has a booking or streaming link.' })
    ]));
    var tb = h('tbody');
    BTN_PLACES.forEach(function (p) {
      function cell(kind, label) {
        if (p[3][kind]) return h('td', { class: 'note', text: '—', title: p[3][kind] });
        var id = 'btn-' + p[0] + '-' + kind, on = btnIsOn(p[0], kind);
        var cb = h('input', { type: 'checkbox', id: id, checked: on, disabled: !canWrite || !btnLoaded, style: 'width:20px;height:20px;accent-color:var(--accent);cursor:pointer' });
        cb.addEventListener('change', function () { writeBtn(p[0], kind, cb.checked); });
        return h('td', {}, [h('label', { for: id, style: 'display:inline-flex;align-items:center;gap:8px;cursor:pointer' }, [cb, h('span', { text: on ? 'Shown' : 'Hidden', style: on ? '' : 'color:var(--muted)' })]), h('span', { class: 'sr', text: ' ' + label + ' on ' + p[1] })]);
      }
      tb.appendChild(h('tr', {}, [
        h('th', { scope: 'row', style: 'text-align:left;padding:12px 10px' }, [h('div', { style: 'font-weight:600', text: p[1] }), h('div', { class: 'note', text: p[2] })]),
        cell('book', 'Book tickets'), cell('watch', 'Watch now')
      ]));
    });
    main.appendChild(h('section', { class: 'card' }, [h('table', { class: 'btntable', style: 'width:100%;border-collapse:collapse' }, [
      h('thead', {}, [h('tr', {}, [h('th', { scope: 'col', style: 'text-align:left;padding:8px 10px', text: 'Page' }), h('th', { scope: 'col', style: 'text-align:left;padding:8px 10px', text: '🎟 Book tickets' }), h('th', { scope: 'col', style: 'text-align:left;padding:8px 10px', text: '▶ Watch now' })])]),
      tb])]));
  }

  // ---------- Genres: search phrases per genre (settings/genres) and searches that found nothing (searchMisses) ----------
  // js/genres.js holds the built-in phrases; settings/genres.phrases keeps only the genres whose phrases differ from
  // them. The site's search reads the doc live, so a saved phrase works straight away. Visitors' searches that matched
  // no title, person or genre are logged (text, where, when) for review here; entries over 90 days old are cleared.
  var genArt = {};
  var genMode = false, genSaved = {}, genLoaded = false, genDraft = null, genWriting = false, genTry = '', genAdded = {};
  var missDocs = [], missLoaded = false, missErr = '', missCleaned = false;
  var MISS_DAYS = 90;
  function genDay(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); }
  function genText(g) { return genDraft ? genDraft[g] : (genSaved[g] !== undefined ? genSaved[g] : GEN.BUILTIN[g] || ''); }
  function genTidy(t) {
    var seen = {}, out = [];
    String(t || '').split(/[,\n]/).forEach(function (x) { x = x.trim().replace(/\s+/g, ' '); var k = x.toLowerCase(); if (x && !seen[k]) { seen[k] = 1; out.push(x); } });
    return out.join(', ');
  }
  function genApply() { var m = {}; GEN.ALL.forEach(function (g) { m[g] = genText(g); }); GEN.setPhrases(m); }
  function missGroups() {
    var by = {}, cut = new Date(Date.now() - MISS_DAYS * 864e5).toISOString();
    missDocs.forEach(function (x) { var q = x.d.q; if (!q || (x.d.at || '') < cut) return; var b = by[q] || (by[q] = { q: q, n: 0, last: '', ids: [], where: {} }); b.n++; b.ids.push(x.id); b.where[x.d.where] = 1; if ((x.d.at || '') > b.last) b.last = x.d.at || ''; });
    return Object.keys(by).map(function (k) { return by[k]; }).filter(function (b) { return !genAdded[b.q]; })
      .sort(function (a, b) { return b.n - a.n || b.last.localeCompare(a.last); });
  }
  function renderGenCount() { var el = $('genreCount'); if (!el) return; var n = missGroups().length; el.textContent = n ? n + ' to review' : ''; }
  function missCleanup() {
    if (missCleaned || !canWrite) return; missCleaned = true;
    var cut = new Date(Date.now() - MISS_DAYS * 864e5).toISOString();
    missDocs.filter(function (x) { return (x.d.at || '') < cut; }).forEach(function (x) { db.doc('searchMisses/' + x.id).delete().catch(function () {}); });
  }
  function missDismiss(b) {
    Promise.all(b.ids.map(function (id) { return db.doc('searchMisses/' + id).delete(); }))
      .then(function () { setStatus('Dismissed “' + b.q + '”'); }).catch(function (e) { setStatus('Couldn’t dismiss' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }
  function genEdit(g, text) {
    if (!genDraft) { var cur = {}; GEN.ALL.forEach(function (x) { cur[x] = genText(x); }); genDraft = cur; }
    genDraft[g] = text; genApply();
  }
  function genSave() {
    if (!genDraft || genWriting) return;
    var phrases = {};
    GEN.ALL.forEach(function (g) { var t = genTidy(genDraft[g]); if (t !== genTidy(GEN.BUILTIN[g] || '')) phrases[g] = t; });
    genWriting = true; renderGenres();
    db.doc('settings/genres').set({ phrases: phrases, updatedAt: new Date().toISOString() }, { merge: true }).then(function () {
      genWriting = false; genSaved = phrases; genDraft = null; genApply();
      var ids = []; Object.keys(genAdded).forEach(function (q) { ids = ids.concat(genAdded[q]); }); genAdded = {};
      ids.forEach(function (id) { db.doc('searchMisses/' + id).delete().catch(function () {}); });
      setStatus('Phrases saved. Search on the site uses them now.'); renderGenres(); renderGenCount();
    }).catch(function (e) { genWriting = false; setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); renderGenres(); });
  }
  function genDiscard() { genDraft = null; genAdded = {}; genApply(); renderGenres(); renderGenCount(); }
  function renderGenres() {
    var main = $('main'); main.innerHTML = '';
    var dirty = !!genDraft, n = function (x) { return Number(x || 0).toLocaleString('en-IN'); };
    // Save / Discard, at the top and the bottom. Editing a phrase box switches them on without redrawing the page.
    var syncs = [];
    var mkActs = function (withNote) {
      var save = h('button', { type: 'button', class: 'btn primary', text: genWriting ? 'Saving…' : 'Save phrases', on: { click: genSave } });
      var disc = h('button', { type: 'button', class: 'btn ghost', text: 'Discard changes', on: { click: genDiscard } });
      var note = withNote ? h('span', { class: 'note', text: 'Unsaved changes. The search box below already uses them.' }) : null;
      var sync = function () { var dt = !!genDraft; save.disabled = !dt || genWriting || !canWrite; disc.hidden = !dt; disc.disabled = genWriting; if (note) note.hidden = !dt; };
      sync(); syncs.push(sync);
      return h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' }, [save, disc, note]);
    };
    var syncActs = function () { syncs.forEach(function (f) { f(); }); };
    var acts = mkActs(true);
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Search' }), h('h1', { text: 'Genres' })])]),
      h('div', { class: 'note', text: 'The phrases people can type in search to find a genre: “courtroom drama” finds Legal, “paisa vasool” finds Masala. Separate phrases with commas. Saved phrases reach the site’s search straight away, with no deploy. Visitors browse by the 12 top genres; finer genres are found through search and their “See all” links.' }),
      h('div', { style: 'margin-top:12px' }, [acts])]));
    // Tile pictures: the backdrop behind each genre tile on the home page. Automatic picks the most popular title in the
    // genre that has a banner (never the same title on two tiles); choosing one here saves straight away.
    main.appendChild(h('section', { class: 'card' }, [h('h2', { text: 'Tile pictures' }),
      h('div', { class: 'note', text: 'The backdrop behind each genre tile on the home page, shown black-and-white and tinted with the genre colour. Automatic uses the most popular title in the genre that has a banner. Picking a title here saves straight away.' }),
      h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin-top:12px' }, GEN.TOP.map(function (g) {
        var opts = movies.filter(function (m) { return m.data && m.data.bannerUrl && GEN.tops(m.data.genre).indexOf(g) !== -1; })
          .sort(function (a, b) { return String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); }).slice(0, 60);
        var cur = genArt[g] || '';
        if (cur && !opts.some(function (m) { return m.id === cur; })) { var cm = movies.find(function (m) { return m.id === cur; }); if (cm) opts.unshift(cm); }
        var sel = h('select', { class: 'in', id: 'gart-' + g.replace(/\W/g, ''), disabled: !canWrite }, [h('option', { value: '', text: 'Automatic' })].concat(opts.map(function (m) {
          return h('option', { value: m.id, selected: m.id === cur, text: m.data.title + (m.data.releaseDate ? ' (' + String(m.data.releaseDate).slice(0, 4) + ')' : '') });
        })));
        sel.addEventListener('change', function () {
          var art = Object.assign({}, genArt); if (sel.value) art[g] = sel.value; else delete art[g];
          db.doc('settings/genres').set({ art: art, updatedAt: new Date().toISOString() }, { merge: true }).then(function () { genArt = art; setStatus(g + ': ' + (sel.value ? 'picture chosen' : 'back to automatic') + '. The home page uses it now.'); })
            .catch(function (e) { setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '.'); });
        });
        return h('div', {}, [h('label', { class: 'l', for: sel.id, text: g }), sel]);
      }))]));
    // Try a search
    var tryIn = h('input', { class: 'in', id: 'genTry', type: 'search', placeholder: 'e.g. rom-com in tamil', autocomplete: 'off' }); tryIn.value = genTry;
    var tryOut = h('div', { class: 'note', style: 'margin-top:6px', role: 'status' });
    var drawTry = function () {
      var t = tryIn.value.trim(), g = t ? GEN.match(t, 2) : [];
      tryOut.textContent = !t ? 'Type what a visitor might search for.' : g.length ? 'Matches ' + g.join(' and ') + '.' : 'No genre matches. Titles and names are still searched as usual.';
    };
    tryIn.addEventListener('input', function () { genTry = tryIn.value; drawTry(); }); drawTry();
    main.appendChild(h('section', { class: 'card' }, [h('h2', { text: 'Try a search' }), h('label', { class: 'l', for: 'genTry', text: 'Search text' }), tryIn, tryOut]));
    // Same phrase under two genres
    var cl = GEN.clashes(), ck = Object.keys(cl);
    if (ck.length) main.appendChild(h('section', { class: 'card' }, [h('h2', { text: 'Phrases under more than one genre · ' + ck.length }),
      h('div', { class: 'note', text: 'A search for one of these shows both genres. Keep it if that’s right; otherwise remove it from one of them below.' }),
      h('ul', {}, ck.map(function (k) { return h('li', { text: '“' + k + '”: ' + cl[k].join(', ') }); }))]));
    // Searches that found nothing
    var mg = missGroups(), mbox = [h('h2', { text: 'Searches that found nothing' + (mg.length ? ' · ' + mg.length : '') }),
      h('div', { class: 'note', text: 'What visitors typed when search found no title, person or genre, from the last ' + MISS_DAYS + ' days. Add one as a phrase to the genre it means, or dismiss it. Added phrases are kept when you save.' })];
    if (missErr) mbox.push(h('div', { class: 'note', style: 'color:var(--bad,#c0392b)', text: missErr }));
    else if (!missLoaded) mbox.push(h('div', { class: 'note', text: 'Loading…' }));
    else if (!mg.length) mbox.push(h('div', { class: 'note', text: 'Nothing to review right now.' }));
    else {
      var tb = h('tbody');
      mg.slice(0, 100).forEach(function (b) {
        var sel = h('select', { class: 'in', 'aria-label': 'Add “' + b.q + '” as a phrase to', style: 'width:auto;padding:4px 8px', disabled: !canWrite },
          [h('option', { value: '', text: 'Add as a phrase to…' })].concat(genreGroups(function (g) { return g; })));
        sel.addEventListener('change', function () {
          var g = sel.value; if (!g) return;
          genEdit(g, genTidy(genText(g) + ', ' + b.q)); genAdded[b.q] = b.ids;
          setStatus('Added “' + b.q + '” to ' + g + '. Save phrases to keep it.'); renderGenres(); renderGenCount();
        });
        tb.appendChild(h('tr', {}, [
          h('td', { style: 'padding:8px 10px' }, [h('div', { style: 'font-weight:600', text: b.q }), h('div', { class: 'note', text: n(b.n) + (b.n === 1 ? ' search' : ' searches') + ' · last ' + genDay(b.last) + (b.where.browse && !b.where.top ? ' · in Browse' : '') })]),
          h('td', { style: 'padding:8px 10px' }, [sel]),
          h('td', { style: 'padding:8px 10px' }, [h('button', { type: 'button', class: 'btn small ghost', text: 'Dismiss', disabled: !canWrite, on: { click: function () { missDismiss(b); } } })])]));
      });
      mbox.push(h('table', { style: 'width:100%;border-collapse:collapse' }, [tb]));
      if (mg.length > 100) mbox.push(h('div', { class: 'note', text: 'Showing the 100 most searched.' }));
    }
    main.appendChild(h('section', { class: 'card' }, mbox));
    // Phrases, genre by genre (top genre, then its finer genres)
    var cnt = {};
    movies.forEach(function (m) { var d = m.data; if (d.published === false) return; var t = String(d.genre || ''); if (!t.trim()) return;
      GEN.tops(t).forEach(function (g) { cnt[g] = (cnt[g] || 0) + 1; }); genreParts(t).forEach(function (g) { if (!GEN.isTop(g)) cnt[g] = (cnt[g] || 0) + 1; }); });
    var groups = GEN.TOP.map(function (t) { return [t, [t].concat(GEN.FINE.filter(function (f) { return f[1][0] === t; }).map(function (f) { return f[0]; }))]; })
      .concat([['Other (admin only, not on genre pages)', GEN.orphans()]]);
    groups.forEach(function (gr) {
      var rows = gr[1].map(function (g) {
        var id = 'gp-' + g.replace(/[^A-Za-z0-9]/g, '');
        var ta = h('textarea', { class: 'in', id: id, rows: '2', disabled: !canWrite, style: 'width:100%;resize:vertical' }); ta.value = genText(g);
        ta.addEventListener('input', function () { genEdit(g, ta.value); syncActs(); drawTry(); });
        ta.addEventListener('change', function () { genEdit(g, genTidy(ta.value)); ta.value = genText(g); });
        var also = GEN.parents(g).slice(GEN.isTop(g) ? 0 : 1), custom = genTidy(genText(g)) !== genTidy(GEN.BUILTIN[g] || '');
        return h('div', { style: 'display:grid;grid-template-columns:minmax(140px,200px) 1fr;gap:12px;padding:10px 0;border-top:1px solid var(--line,rgba(255,255,255,.08))' }, [
          h('div', {}, [h('label', { for: id, style: 'font-weight:' + (GEN.isTop(g) ? '700' : '600'), text: g }),
            h('div', { class: 'note', text: n(cnt[g]) + ' titles' + (also.length ? ' · also ' + also.join(', ') : '') }),
            custom ? h('button', { type: 'button', class: 'linkbtn', style: 'font-size:12px', text: 'Back to the built-in phrases', disabled: !canWrite, on: { click: function () { genEdit(g, GEN.BUILTIN[g] || ''); renderGenres(); } } }) : null]),
          ta]);
      });
      main.appendChild(h('section', { class: 'card' }, [h('h2', { text: gr[0] })].concat(rows)));
    });
    main.appendChild(h('section', { class: 'card' }, [mkActs(false)]));
  }
  var MAX_FEAT = 8, featNoteOpen = '', cropOpen = '';
  // ---------- Banner crop (banner focus on phones and desktop) ----------
  // One point per title, used everywhere the banner is cut: phones show it as a 4:5 card (home) or 2:3 (title page),
  // desktop as a wide strip. Phones show the banner as a 4:5 card. With no focus, Cloudinary crops around the subject (g_auto; a video thumbnail or a
  // picture hosted elsewhere is centred). A focus ({ x, y } percentages, saved as bannerFocus on the title) slides the picture to
  // that point instead. app/main.js (heroFocus, heroBg) and scripts/build.mjs (heroFocus, hero preload) read it the same way.
  // The preview here draws exactly as the phone does: a 4:5 box, background-size cover, background-position x% y%.
  function focusOf(d) { var f = d && d.bannerFocus; return f && typeof f === 'object' && isFinite(f.x) && isFinite(f.y) ? { x: Math.max(0, Math.min(100, Math.round(+f.x))), y: Math.max(0, Math.min(100, Math.round(+f.y))) } : null; }
  function cldUrl(u, tr) { var mm = String(u || '').match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/); return mm && !/^[a-z]{1,3}_[^/]*\//.test(mm[2]) ? mm[1] + tr + '/' + mm[2] : ''; }
  // The pictures a banner slide can show: the banner image, and the newest YouTube video's thumbnail.
  function cropPics(d) {
    var out = [], b = safeUrl(d.bannerUrl);
    if (b) out.push({ k: 'banner', label: 'Banner image', url: b });
    var v = (d.videos || []).filter(function (x) { return ytIdOf(x && x.url); }).sort(function (a, b) { return String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')); })[0];
    if (v) { var id = ytIdOf(v.url); out.push({ k: 'thumb', label: 'Video thumbnail', url: safeUrl(v.thumbUrl) || 'https://i.ytimg.com/vi/' + id + (v.thumbHd ? '/maxresdefault.jpg' : '/hqdefault.jpg') }); }
    return out;
  }
  function cropPicFor(d, choice) { var ps = cropPics(d); return ps.filter(function (p) { return p.k === (choice === 'thumb' ? 'thumb' : 'banner'); })[0] || ps[0] || null; }
  // The phone card as it will look: w wide, 4:5.
  function phonePreview(pic, f, w) {
    var hgt = Math.round(w * 1.25), st = 'width:' + w + 'px;height:' + hgt + 'px;border-radius:' + Math.round(w / 14) + 'px;background-color:#1a1418;background-size:cover;background-repeat:no-repeat;flex:none;';
    if (!pic) return h('span', { style: st + 'display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--muted)', text: 'No picture' });
    var auto = !f && pic.k === 'banner' && cldUrl(pic.url, 'x');
    var u = auto ? cldUrl(pic.url, 'f_auto,q_auto,c_fill,g_auto,ar_4:5,w_' + w * 2) : (cldUrl(pic.url, 'f_auto,q_auto,c_limit,w_1200') || pic.url);
    return h('span', { style: st + 'background-image:url("' + u.replace(/"/g, '%22') + '");background-position:' + (f ? f.x + '% ' + f.y + '%' : 'center'), 'aria-hidden': 'true' });
  }
  // The banner cut to any shape: w wide, ar = width / height. Automatic phone shapes use Cloudinary's own crop (g_auto),
  // as the site does; automatic desktop is centred.
  function shapePreview(pic, f, w, ar, gauto) {
    var hgt = Math.round(w / ar), st = 'width:' + w + 'px;height:' + hgt + 'px;border-radius:8px;background-color:#1a1418;background-size:cover;background-repeat:no-repeat;flex:none;';
    if (!pic) return h('span', { style: st });
    var auto = !f && gauto && pic.k === 'banner' && cldUrl(pic.url, 'x');
    var u = auto ? cldUrl(pic.url, 'f_auto,q_auto,c_fill,g_auto,ar_' + gauto + ',w_' + w * 2) : (cldUrl(pic.url, 'f_auto,q_auto,c_limit,w_1200') || pic.url);
    return h('span', { style: st + 'background-image:url("' + u.replace(/"/g, '%22') + '");background-position:' + (f ? f.x + '% ' + f.y + '%' : 'center'), 'aria-hidden': 'true' });
  }
  // Every slide of a banner as a phone card, to check them at a glance; a tap opens that slide's Phone crop.
  function cropStrip(items, pick, open) {
    if (!items.length) return null;
    return h('div', { style: 'margin:14px 0 4px' }, [
      h('div', { class: 'l', style: 'margin-bottom:8px', text: 'Banner crops · how each slide looks on a phone (tap one to adjust)' }),
      h('div', { style: 'display:flex;gap:10px;overflow-x:auto;padding-bottom:6px' }, items.map(function (m) {
        var f = focusOf(m.data);
        return h('button', { type: 'button', title: m.data.title, style: 'display:flex;flex-direction:column;gap:4px;align-items:center;background:none;border:0;padding:0;cursor:pointer;color:inherit', on: { click: function () { open(m.id); } } }, [
          phonePreview(cropPicFor(m.data, pick(m)), f, 88),
          h('span', { style: 'font-size:11px;max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: m.data.title }),
          h('span', { style: 'font-size:10px;color:' + (f ? 'var(--accent)' : 'var(--muted)'), text: f ? 'Manual' : 'Automatic' })
        ]);
      }))
    ]);
  }
  // The editor: the whole picture with the phone's frame over it; tap to set the point to keep. Saved on the title.
  function cropEditor(m, choice, done) {
    var d = m.data, pics = cropPics(d), pic = cropPicFor(d, choice), saved = focusOf(d), f = saved;
    var wrap = h('div', { style: 'flex-basis:100%;padding:12px;border-radius:10px;background:var(--panel,#15131B);border:1px solid var(--line)' });
    var draw = function () {
      wrap.innerHTML = '';
      if (!pic) { wrap.appendChild(h('div', { class: 'note', text: 'This title has no banner image or video yet, so there is nothing to crop.' })); return; }
      var img = h('img', { alt: 'Banner picture of ' + d.title + '. Click to choose what stays in view.', src: cldUrl(pic.url, 'f_auto,q_auto,c_limit,w_1200') || pic.url, style: 'display:block;width:100%;height:auto;border-radius:8px;cursor:crosshair;user-select:none' });
      var shade = h('span', { style: 'position:absolute;inset:0;pointer-events:none;border-radius:8px' }), frame = h('span', { style: 'position:absolute;border:2px solid #fff;border-radius:6px;pointer-events:none;box-shadow:0 0 0 9999px rgba(0,0,0,.5)' });
      var dot = h('span', { style: 'position:absolute;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;border:3px solid var(--accent);background:rgba(255,200,64,.25);box-shadow:0 0 0 2px rgba(0,0,0,.5);pointer-events:none' });
      var stage = h('div', { style: 'position:relative;flex:1 1 420px;max-width:620px;overflow:hidden;border-radius:8px' }, [img, shade, frame, dot]);
      // The frame: the part of the picture a 4:5 card shows at this focus (cover, then slid to x% y%). Automatic: centred guess.
      var place = function () {
        var W = img.naturalWidth, H = img.naturalHeight; if (!W || !H) return;
        var A = W / H, fx = f ? f.x : 50, fy = f ? f.y : 50, vw = A > 0.8 ? 0.8 / A : 1, vh = A > 0.8 ? 1 : A / 0.8;
        frame.style.left = (1 - vw) * fx + '%'; frame.style.width = vw * 100 + '%'; frame.style.top = (1 - vh) * fy + '%'; frame.style.height = vh * 100 + '%';
        frame.style.borderStyle = f ? 'solid' : 'dashed';
        dot.style.display = f ? 'block' : 'none'; if (f) { dot.style.left = f.x + '%'; dot.style.top = f.y + '%'; }
      };
      img.addEventListener('load', place);
      img.addEventListener('click', function (e) {
        if (!canWrite) return;
        var r = img.getBoundingClientRect(); f = { x: Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 100), y: Math.round(Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * 100) };
        draw();
      });
      var save = function (val, msg) {
        db.doc('movies/' + m.id).update({ bannerFocus: val, updatedAt: new Date().toISOString() }).then(function () {
          m.data.bannerFocus = val; var real = movies.filter(function (x) { return x.id === m.id; })[0]; if (real) real.data.bannerFocus = val;
          if (draft && currentId === m.id) draft.bannerFocus = val; // a title open in the editor keeps it on its next Save
          setStatus(msg); done();
        }).catch(function () { setStatus('Couldn’t save the banner crop. Try again.'); });
      };
      var changed = JSON.stringify(f) !== JSON.stringify(saved);
      wrap.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start' }, [
        stage,
        h('div', { style: 'display:flex;flex-direction:column;gap:12px' }, [
          h('div', { style: 'display:flex;gap:14px;align-items:flex-end' }, [
            h('div', { style: 'display:flex;flex-direction:column;gap:4px;align-items:center' }, [shapePreview(pic, f, 132, 0.8, '4:5'), h('span', { style: 'font-size:11px;color:var(--muted)', text: 'Phone · banner' })]),
            h('div', { style: 'display:flex;flex-direction:column;gap:4px;align-items:center' }, [shapePreview(pic, f, 110, 2 / 3, pic.k === 'banner' ? '2:3' : ''), h('span', { style: 'font-size:11px;color:var(--muted)', text: 'Phone · title page' })])]),
          h('div', { style: 'display:flex;flex-direction:column;gap:4px;align-items:center' }, [shapePreview(pic, f, 256, 2.6, ''), h('span', { style: 'font-size:11px;color:var(--muted)', text: 'Desktop · banner and title page' })])
        ])
      ]));
      wrap.appendChild(h('div', { class: 'note', style: 'margin-top:10px', text: f ? 'Manual: phones and desktop keep the yellow point in view (cards that show the whole banner are unchanged). Click the picture again to move it.'
        : (pic.k === 'banner' && cldUrl(pic.url, 'x') ? 'Automatic: on phones Cloudinary keeps what it finds most important (the previews show its crop; the dashed frame is only a guide), desktop is centred. Click the picture to choose a point yourself.' : 'Automatic: this picture is centred. Click it to choose what stays in view.') }));
      wrap.appendChild(h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px' }, [
        pics.length > 1 ? h('span', { style: 'display:inline-flex;gap:4px;margin-right:6px' }, pics.map(function (p) { return h('button', { type: 'button', class: 'btn small', 'aria-pressed': String(p === pic), style: p === pic ? 'background:var(--accent);color:#0B0A0F' : '', text: 'Check on: ' + p.label, on: { click: function () { pic = p; draw(); } } }); })) : null,
        h('button', { type: 'button', class: 'btn primary small', text: 'Save banner crop', disabled: !canWrite || !changed || !f, on: { click: function () { save(f, 'Banner crop saved for ' + d.title); } } }),
        saved || f ? h('button', { type: 'button', class: 'btn small', text: 'Reset to automatic', disabled: !canWrite, on: { click: function () { if (saved) save(null, 'Banner crop for ' + d.title + ' is automatic again'); else { f = null; draw(); } } } }) : null,
        h('button', { type: 'button', class: 'btn small', text: 'Close', on: { click: function () { done(); } } })
      ]));
      if (pics.length > 1) wrap.appendChild(h('div', { class: 'note', style: 'margin-top:6px', text: 'One point is used for whichever picture the slide shows (Picture: auto, banner or thumbnail), so check it on both.' }));
    };
    draw();
    return wrap;
  }
  // Banner note: a short line of your own on a title's banner slide, until a date, in place of the automatic tag
  // (Out today, New trailer, New song, Streaming now; app/main.js heroNews). Stored on the title as bannerNote.
  var NOTE_BTNS = [['', 'Usual button'], ['book', 'Book tickets'], ['trailer', 'Play the newest trailer'], ['song', 'Play the newest song']];
  function bannerNoteForm(m) {
    var n = m.data.bannerNote || {}, td = todayStr();
    var tx = h('input', { class: 'in', id: 'bnText', maxlength: '40', placeholder: 'e.g. Advance booking open', autocomplete: 'off', disabled: !canWrite }); tx.value = n.text || '';
    var un = h('input', { class: 'in', id: 'bnUntil', type: 'date', min: td, disabled: !canWrite }); un.value = n.until || '';
    var bt = h('select', { class: 'in', id: 'bnBtn', disabled: !canWrite }, NOTE_BTNS.map(function (o) { return h('option', { value: o[0], text: o[1], selected: (n.btn || '') === o[0] }); }));
    var save = function (val, msg) {
      db.doc('movies/' + m.id).update({ bannerNote: val, updatedAt: new Date().toISOString() }).then(function () { m.data.bannerNote = val; featNoteOpen = ''; renderFeatured(); setStatus(msg); })
        .catch(function () { setStatus('Couldn’t save the banner note. Try again.'); });
    };
    return h('div', { style: 'flex-basis:100%;display:grid;grid-template-columns:minmax(200px,2fr) minmax(150px,1fr) minmax(170px,1fr);gap:10px;padding:12px;border-radius:10px;background:var(--panel,#15131B);border:1px solid var(--line)' }, [
      h('span', {}, [h('label', { class: 'l', for: 'bnText', text: 'Banner note (up to 40 letters)' }), tx]),
      h('span', {}, [h('label', { class: 'l', for: 'bnUntil', text: 'Show until' }), un]),
      h('span', {}, [h('label', { class: 'l', for: 'bnBtn', text: 'Main button' }), bt]),
      h('div', { class: 'note', style: 'grid-column:1/-1', text: 'Shows in the banner’s orange tag instead of the automatic one (Out today, New trailer, New song, Streaming now) until the end of that day. Book tickets only shows when the title has booking links.' }),
      h('div', { style: 'grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap' }, [
        h('button', { type: 'button', class: 'btn primary small', text: 'Save note', disabled: !canWrite, on: { click: function () {
          var t = tx.value.replace(/\s+/g, ' ').trim(), u = un.value;
          if (!t) { setStatus('Write the note first, or use Remove note.'); tx.focus(); return; }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(u) || u < td) { setStatus('Pick the last day to show it (today or later).'); un.focus(); return; }
          var val = { text: t.slice(0, 40), until: u }; if (bt.value) val.btn = bt.value;
          save(val, 'Banner note saved for ' + m.data.title);
        } } }),
        m.data.bannerNote ? h('button', { type: 'button', class: 'btn small danger', text: 'Remove note', disabled: !canWrite, on: { click: function () { save(null, 'Banner note removed from ' + m.data.title); } } }) : null,
        h('button', { type: 'button', class: 'btn small', text: 'Cancel', on: { click: function () { featNoteOpen = ''; renderFeatured(); } } })
      ])
    ]);
  }
  function isFeatured(id) { return featured.indexOf(id) !== -1; }
  function writeFeatured(next, msg, imgs) {
    if (featWriting) { setStatus('Still saving the banner, try again in a moment.'); return; }
    featWriting = true; featured = next; if (imgs) featImages = imgs;
    var keep = {}; next.forEach(function (id) { if (featImages[id]) keep[id] = featImages[id]; }); featImages = keep;
    renderFeatCount(); if (featuredMode) renderFeatured(); else renderEditor();
    db.doc('settings/home').set({ featured: next, images: featImages, updatedAt: new Date().toISOString() }).then(function () {
      featWriting = false; setStatus(msg || 'Home banner saved');
    }).catch(function () { featWriting = false; setStatus('Couldn’t save the home banner. Try again.'); });
  }
  function toggleFeatured(id) {
    if (isFeatured(id)) writeFeatured(featured.filter(function (x) { return x !== id; }), 'Removed from the home banner');
    else if (featured.length >= MAX_FEAT) setStatus('The banner holds up to ' + MAX_FEAT + ' titles. Remove one first.');
    else writeFeatured(featured.concat([id]), 'Added to the home banner');
  }
  function renderFeatCount() {
    var el = $('featCount'); if (!el) return;
    el.textContent = featured.length + '/' + MAX_FEAT;
  }
  function renderFeatured() {
    var main = $('main'); main.innerHTML = '';
    var items = featured.map(function (id) { return movies.find(function (m) { return m.id === id; }); }).filter(Boolean);
    var card = h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [
        h('div', {}, [h('div', { class: 'sub', text: 'First scroll of the home page' }), h('h1', { text: 'Home banner' })]),
        h('div', { class: 'sub', text: items.length + ' of ' + MAX_FEAT + ' slots' })
      ]),
      h('div', { class: 'note', text: 'These titles rotate in the banner carousel, in this order. Use a 16:9 banner image on each for the best look; titles without one show placeholder art. With nothing chosen, the home page falls back to titles in theatres.' })
    ]);
    var strip = cropStrip(items, function (m) { return featImages[m.id]; }, function (id) { cropOpen = 'home:' + id; renderFeatured(); });
    if (strip) card.appendChild(strip);
    var list = h('div', { class: 'rows' });
    if (!items.length) list.appendChild(h('div', { class: 'empty', style: 'padding:24px', text: 'No titles chosen yet. Add one below.' }));
    items.forEach(function (m, i) {
      var d = m.data, hasBanner = !!safeUrl(d.bannerUrl);
      list.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)' }, [
        h('span', { style: 'font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:22px;width:24px;text-align:center;color:var(--accent)', text: String(i + 1) }),
        h('span', { class: 'thumb', style: 'width:112px;height:63px;' + bgUrl(d.bannerUrl), 'aria-hidden': 'true' }, [hasBanner ? null : 'No banner']),
        h('span', { style: 'flex:1;min-width:160px' }, [
          h('div', { class: 't', style: 'font-weight:600', text: d.title || 'Untitled' }),
          h('div', { class: 'm', style: 'font-size:12px;color:' + (hasBanner ? 'var(--muted)' : '#F5C46B'), text: d.section + ' · ' + fmtDate(d.releaseDate) + (hasBanner ? '' : ' · add a banner image') }),
          d.bannerNote && d.bannerNote.text ? h('div', { class: 'm', style: 'font-size:12px;color:' + (d.bannerNote.until >= todayStr() ? 'var(--accent)' : 'var(--muted)'), text: 'Note: “' + d.bannerNote.text + '” · ' + (d.bannerNote.until >= todayStr() ? 'until ' + fmtDate(d.bannerNote.until) : 'ended ' + fmtDate(d.bannerNote.until)) }) : null
        ]),
        h('span', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, [
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' up', text: '↑', disabled: i === 0 || !canWrite, on: { click: function () { var n = featured.slice(); var j = n.indexOf(m.id); n.splice(j, 1); n.splice(j - 1, 0, m.id); writeFeatured(n, 'Order saved'); } } }),
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' down', text: '↓', disabled: i === items.length - 1 || !canWrite, on: { click: function () { var n = featured.slice(); var j = n.indexOf(m.id); n.splice(j, 1); n.splice(j + 1, 0, m.id); writeFeatured(n, 'Order saved'); } } }),
          (function () {
            var cur = featImages[m.id] || 'auto', pid = 'hfpic' + i;
            var ps = h('select', { class: 'in', id: pid, style: 'height:34px;padding:4px 10px;width:auto', disabled: !canWrite, title: 'Picture shown behind this banner slide. Auto shows the new trailer’s thumbnail while its “New trailer” tag is active.' },
              [['auto', 'Picture: auto'], ['thumb', 'Video thumbnail'], ['banner', 'Banner image']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === cur }); }));
            ps.addEventListener('change', function () { var im = Object.assign({}, featImages); if (ps.value === 'auto') delete im[m.id]; else im[m.id] = ps.value; writeFeatured(featured.slice(), 'Picture saved', im); });
            return h('span', {}, [h('label', { class: 'sr', for: pid, text: 'Picture for ' + d.title }), ps]);
          })(),
          h('button', { type: 'button', class: 'btn small', 'aria-expanded': String(cropOpen === 'home:' + m.id), text: focusOf(d) ? 'Banner crop · manual' : 'Banner crop', on: { click: function () { cropOpen = cropOpen === 'home:' + m.id ? '' : 'home:' + m.id; renderFeatured(); } } }),
          h('button', { type: 'button', class: 'btn small', 'aria-expanded': String(featNoteOpen === m.id), text: d.bannerNote ? 'Edit note' : 'Add note', disabled: !canWrite, on: { click: function () { featNoteOpen = featNoteOpen === m.id ? '' : m.id; renderFeatured(); var f = $('bnText'); if (f) f.focus(); } } }),
          h('a', { class: 'btn small', href: titleHref(m), text: 'Edit title' }),
          h('button', { type: 'button', class: 'btn small danger', text: 'Remove', disabled: !canWrite, on: { click: function () { toggleFeatured(m.id); } } })
        ]),
        featNoteOpen === m.id ? bannerNoteForm(m) : null,
        cropOpen === 'home:' + m.id ? cropEditor(m, featImages[m.id], function () { cropOpen = ''; renderFeatured(); }) : null
      ]));
    });
    card.appendChild(list);
    var avail = movies.filter(function (m) { return !isFeatured(m.id); });
    var sel = h('select', { class: 'in', id: 'featAdd', disabled: !canWrite || featured.length >= MAX_FEAT },
      [h('option', { value: '', text: featured.length >= MAX_FEAT ? 'All ' + MAX_FEAT + ' slots are full' : 'Choose a title to add…' })].concat(
        SECTIONS.map(function (sec) {
          var g = h('optgroup', { label: sec });
          avail.filter(function (m) { return m.data.section === sec; }).forEach(function (m) {
            g.appendChild(h('option', { value: m.id, text: m.data.title + (safeUrl(m.data.bannerUrl) ? '' : ' (no banner yet)') }));
          });
          return g;
        })));
    card.appendChild(h('div', { class: 'field' }, [
      h('label', { class: 'l', for: 'featAdd', text: 'Add a title to the banner' }),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [
        h('span', { style: 'flex:1;min-width:220px' }, [sel]),
        h('button', { type: 'button', class: 'btn primary', text: 'Add to banner', disabled: !canWrite || featured.length >= MAX_FEAT, on: { click: function () {
          if (!sel.value) { setStatus('Pick a title first.'); return; } toggleFeatured(sel.value);
        } } })
      ])
    ]));
    main.appendChild(card);
  }
  // ---------- page banners: TV Shows (/admin/tv-banner, settings/tvbanner) and Movies (/admin/movies-banner, settings/moviesbanner) ----------
  // The carousels at the top of the site's TV Shows and Movies pages. With nothing chosen, each page picks titles itself.
  // YouTube thumbnails: each video's official thumbnail, stored on the video when the title is saved (thumbUrl, and
  // thumbHd when YouTube has the 1280×720 one; otherwise the 480×360 one).
  function ytIdOf(u) { var mm = String(u || '').match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/); return mm ? mm[1] : ''; }
  function probeThumb(id) {
    return new Promise(function (res) {
      var img = new Image(), done = false, fin = function (v) { if (!done) { done = true; res(v); } };
      img.onload = function () { fin(img.naturalWidth > 200 ? 'max' : 'hq'); };
      img.onerror = function () { fin('hq'); };
      setTimeout(function () { fin(null); }, 6000);
      img.src = 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg';
    });
  }
  // Larger preview of an uploaded poster or banner, with its size and whether it matches the shape it is shown in.
  function imagePreview(url, label, want) {
    var old = document.getElementById('thumbPrev'); if (old) old.remove();
    var cap = h('div', { class: 'tp-cap', text: label + ' · loading…' });
    var img = h('img', { alt: label, src: url, style: 'aspect-ratio:auto;max-height:78vh' });
    var close = function () { box.remove(); document.removeEventListener('keydown', onKey); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    img.addEventListener('load', function () {
      var got = img.naturalWidth / img.naturalHeight, off = Math.abs(got - want) / want > 0.06;
      cap.textContent = label + ' · ' + img.naturalWidth + '×' + img.naturalHeight + (off ? ' · not ' + (want < 1 ? '2:3' : '16:9') + ', so the site crops it' : '');
    });
    img.addEventListener('error', function () { cap.textContent = 'Couldn’t load this image.'; });
    var box = h('div', { id: 'thumbPrev', class: 'tp-ov', role: 'dialog', 'aria-modal': 'true', 'aria-label': label, on: { click: function (e) { if (e.target === box) close(); } } }, [
      h('div', { class: 'tp-in' + (want < 1 ? ' tall' : '') }, [img, h('div', { class: 'tp-bar' }, [cap,
        h('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener', text: 'Open full size' }),
        h('button', { type: 'button', class: 'btn small', text: 'Close', on: { click: close } })])])
    ]);
    document.body.appendChild(box); document.addEventListener('keydown', onKey);
    box.querySelector('button').focus();
  }
  // Larger preview of a video's thumbnail: the HD one when YouTube has it, else the small one, with its size.
  function thumbPreview(id, item) {
    if (!id) { setStatus('Add the YouTube link first.'); return; }
    var old = document.getElementById('thumbPrev'); if (old) old.remove();
    var cap = h('div', { class: 'tp-cap', text: 'Checking the thumbnail…' });
    var img = h('img', { alt: 'Thumbnail of ' + (item.title || 'this video'), src: 'https://i.ytimg.com/vi/' + id + '/maxresdefault.jpg' });
    var close = function () { box.remove(); document.removeEventListener('keydown', onKey); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    img.addEventListener('load', function () {
      if (img.naturalWidth <= 200 && img.src.indexOf('maxres') !== -1) { img.src = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg'; return; }
      var hd = img.src.indexOf('maxres') !== -1;
      cap.textContent = (item.title || 'Video') + ' · ' + (hd ? 'HD thumbnail, ' : 'Small thumbnail only, ') + img.naturalWidth + '×' + img.naturalHeight + (hd ? '' : ' (the banner uses the banner image instead)');
    });
    img.addEventListener('error', function () { if (img.src.indexOf('maxres') !== -1) img.src = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg'; else cap.textContent = 'Couldn’t load this thumbnail. Check the YouTube link.'; });
    var box = h('div', { id: 'thumbPrev', class: 'tp-ov', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Thumbnail preview', on: { click: function (e) { if (e.target === box) close(); } } }, [
      h('div', { class: 'tp-in' }, [img, h('div', { class: 'tp-bar' }, [cap,
        h('a', { class: 'btn small', href: 'https://www.youtube.com/watch?v=' + id, target: '_blank', rel: 'noopener', text: 'Open on YouTube' }),
        h('button', { type: 'button', class: 'btn small', text: 'Close', on: { click: close } })])])
    ]);
    document.body.appendChild(box); document.addEventListener('keydown', onKey);
    box.querySelector('button').focus();
  }
  function fillThumbs(videos) {
    return Promise.all((videos || []).map(function (x) {
      var id = x && ytIdOf(x.url); if (!id) { if (x) { delete x.thumbUrl; delete x.thumbHd; } return null; }
      if (x.thumbUrl && x.thumbUrl.indexOf('/vi/' + id + '/') !== -1) return null;
      return probeThumb(id).then(function (q) {
        if (!q) return;
        x.thumbUrl = 'https://i.ytimg.com/vi/' + id + '/' + (q === 'max' ? 'maxresdefault' : 'hqdefault') + '.jpg'; x.thumbHd = q === 'max';
      });
    }));
  }

  // ---------- YouTube details: each video's length, and a song's singers from its official upload's description ----------
  // Needs a YouTube Data API key. It is pasted once and kept only in this browser (never in the code or the database).
  var YT_KEY_LS = 'rs_yt_key';
  function ytKey(ask) {
    var k = ''; try { k = localStorage.getItem(YT_KEY_LS) || ''; } catch (e) {}
    if (!k && ask) {
      k = String(window.prompt('Paste the YouTube Data API key (Google Cloud → APIs & Services → Credentials → Show key). It stays in this browser only.') || '').trim();
      if (/^AIza[0-9A-Za-z_\-]{35}$/.test(k)) { try { localStorage.setItem(YT_KEY_LS, k); } catch (e) {} } else { if (k) setStatus('That doesn’t look like a YouTube API key.'); k = ''; }
    }
    return k;
  }
  function isoDur(p) {
    var m = String(p || '').match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/); if (!m) return '';
    var hh = (+m[1] || 0) * 24 + (+m[2] || 0), mi = +m[3] || 0, se = +m[4] || 0;
    if (!hh && !mi && !se) return '';
    return hh ? hh + ':' + String(mi).padStart(2, '0') + ':' + String(se).padStart(2, '0') : mi + ':' + String(se).padStart(2, '0');
  }
  function descArtists(desc) {
    var lines = String(desc || '').split(/\r?\n/).map(function (l) { return l.replace(/^[\s♪♫•*➤►▶-]+/, '').trim(); });
    function pick(re) {
      for (var i = 0; i < lines.length; i++) { var m = lines[i].match(re); if (m) { var v = m[1].replace(/\s*[|#].*$/, '').replace(/[.]+$/, '').trim(); if (v && v.length <= 120 && !/https?:/i.test(v)) return v; } }
      return '';
    }
    var singers = pick(/^(?:singers?|vocals?|vocalists?|sung by|voices?)\s*(?:[:\-–—]+|by)\s*(.+)$/i);
    if (singers) return singers;
    var music = pick(/^(?:music(?: composed| director| composer)?(?: by)?|composers?|composed by)\s*[:\-–—]*\s*(.+)$/i);
    return music ? 'Music: ' + music : '';
  }
  // Fills missing lengths (all videos) and singers (songs) in place. Resolves to how many videos changed.
  // Pasting a YouTube link pre-fills the row from the video's own title and channel (via /api/yt: no key, no quota).
  // Only empty boxes are filled. Trailers, teasers and promos get the house style ("Official trailer"); songs get the song's name.
  function ytMeta(id) { return fetch('/api/yt?id=' + id).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function ytKindOf(t) {
    return /soundtrack|\bost\b|background score|\bbgm\b|theme music/i.test(t) ? 'Soundtrack' : /lyric|video song|full song|audio song|\bsong\b|jukebox|\(video\)|music video/i.test(t) ? 'Song' : /teaser/i.test(t) ? 'Teaser' : /trailer/i.test(t) ? 'Trailer' : /\bpromo\b/i.test(t) ? 'Promo' : /\bepisode\b|\bep\.? ?\d/i.test(t) ? 'Episode' : '';
  }
  function cleanYtTitle(t) { return String(t || '').replace(/#[\wऀ-෿]+/g, '').replace(/\s{2,}/g, ' ').replace(/[\s|｜\-–—:]+$/, '').trim().slice(0, 140); }
  var YT_NOISE = /^(full|official|lyrical|lyric|lyrics|video|audio|music|song|songs|4k|hd|uhd|new|latest|hindi|tamil|telugu|malayalam|kannada|punjabi|bengali|marathi)$/i;
  function songName(t, film) {
    var plain = function (x) { return String(x || '').normalize('NFKD').replace(/[̀-ͯ]/g, ''); };
    var f = plain(film).trim(), t0 = String(t || '').replace(/\(\s*from\s+[^)]*\)/ig, ' ').replace(/\bfrom\s+["“][^"”]+["”]/ig, ' ');
    var q = t0.match(/["“]([^"”]{2,60})["”]/); if (q && normT(q[1]) !== normT(f)) return q[1].trim();
    var src = plain(cleanYtTitle(t0));
    var fw = f.split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (fw.length) {
      var fre = fw.join('[^A-Za-z0-9]*');
      src = src.replace(new RegExp('^\\s*' + fre + '\\s*:', 'i'), ' | ').replace(new RegExp('([^A-Za-z0-9])' + fre + '(?=$|[^A-Za-z0-9])', 'ig'), function (m0, pre, at) { return at > 0 ? pre + ' | ' : m0; });
    }
    var segs = src.split(/\s*(?:\||｜|–|—|\s-\s|:)\s*/).map(function (x) {
      x = x.replace(/[(\[][^)\]]*(video|lyric|audio|song|from|official|4k|hd)[^)\]]*[)\]]/gi, ' ').replace(/["“”']/g, '').replace(/\s{2,}/g, ' ').trim();
      var w = x.split(' '); while (w.length && YT_NOISE.test(w[w.length - 1])) w.pop(); while (w.length && YT_NOISE.test(w[0])) w.shift();
      return w.join(' ');
    }).filter(Boolean);
    var n = segs[0] || cleanYtTitle(t);
    return /^title (track|song)$/i.test(n) && f ? f + ' ' + n.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : n;
  }
  var KIND_PICKED = typeof WeakSet === 'function' ? new WeakSet() : { add: function () {}, has: function () { return true; } };
  function extraKindOf(t) { return /post[- ]?credits?/i.test(t) ? (/compil|all post|every post/i.test(t) ? 'Post-credit scenes compilation' : 'Post-credit scene breakdown') : /breakdown|explained|hidden details|easter eggs?/i.test(t) ? 'Trailer breakdown' : /announce/i.test(t) ? 'Announcement' : ''; }
  // YouTube upload dates (publishedAt) through /api/views, so the API key stays on Vercel. Up to 50 ids a call.
  // Resolves to { <id>: <ISO time> } for the ids YouTube knows; null when the request failed.
  function ytDatesOf(ids) {
    ids = ids.filter(function (id, k) { return id && ids.indexOf(id) === k; }).slice(0, 50);
    if (!ids.length) return Promise.resolve({});
    return fetch('/api/views?ids=' + ids.join(',')).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { return j ? (j.dates || {}) : null; }).catch(function () { return null; });
  }
  // Which video id a row's stored date belongs to, when it was fetched in this editor (see listEditor).
  var DATE_FOR = typeof WeakMap === 'function' ? new WeakMap() : null;
  // Videos rows: the YouTube upload date under the link. New or changed links get it at once; "Get it" fills an older row.
  function ytDateNote(item, rowsEl, key, i) {
    var note = h('div', { class: 'note ytdate', style: 'font-size:12px;margin-top:4px' });
    function draw(msg) {
      note.innerHTML = '';
      var id = ytIdOf(item.url);
      if (msg) { note.textContent = msg; return; }
      if (!id) return;
      if (/^\d{4}-\d{2}-\d{2}/.test(item.publishedAt || '')) { note.textContent = 'YouTube date: ' + fmtDate(item.publishedAt.slice(0, 10)); return; }
      note.appendChild(document.createTextNode('No YouTube date yet'));
      if (canWrite) { note.appendChild(document.createTextNode(' · ')); note.appendChild(h('button', { type: 'button', class: 'linkbtn', text: 'Get it', on: { click: function () { fetchFor(id); } } })); }
    }
    function fetchFor(id) {
      draw('Getting the date from YouTube…');
      ytDatesOf([id]).then(function (d) {
        if (ytIdOf(item.url) !== id) return draw();
        if (d === null) return draw('Couldn’t reach YouTube. Try “Get it” again later.');
        if (!d[id]) { draw('YouTube has no date for this video (private or removed?)'); return; }
        item.publishedAt = d[id]; item.ytCheckedAt = todayStr(); if (DATE_FOR) DATE_FOR.set(item, id); touch(); draw();
      });
    }
    note._fetch = fetchFor; draw();
    return note;
  }
  // On save: any video still without a YouTube date (and not already looked up today) gets one, so nothing waits for the dates tool.
  function fillDates(vs) {
    var day = todayStr(), need = (vs || []).filter(function (v) { return v && ytIdOf(v.url) && !v.publishedAt && v.ytCheckedAt !== day; });
    if (!need.length) return Promise.resolve();
    var ids = need.map(function (v) { return ytIdOf(v.url); }), chunks = [];
    for (var k = 0; k < ids.length; k += 50) chunks.push(ids.slice(k, k + 50));
    return Promise.all(chunks.map(ytDatesOf)).then(function (res) {
      var all = {}, asked = {};
      res.forEach(function (d, n) { if (!d) return; Object.assign(all, d); chunks[n].forEach(function (id) { asked[id] = 1; }); });
      need.forEach(function (v) { var id = ytIdOf(v.url); if (!asked[id]) return; if (all[id]) v.publishedAt = all[id]; v.ytCheckedAt = day; }); // a failed request leaves the row to try again
    });
  }
  // A YouTube description cut down to a starting point for "About this interview": links, hashtags, timestamps, subscribe lines and
  // credits blocks dropped, the first 2-3 sentences kept (up to ~300 characters). The editor rewrites it in their own words.
  function ytDescClean(t) {
    var lines = String(t || '').split(/\r?\n/).map(function (l) { return l.replace(/https?:\/\/\S+/g, '').replace(/(^|\s)[#@]\S+/g, ' ').replace(/\s+/g, ' ').trim(); })
      .filter(function (l) { return l.length > 25 && !/^\(?\d{1,2}:\d{2}/.test(l) && !/subscribe|follow us|follow on|click the bell|turn on notifications|copyright|all rights|business enquir|for more|download|watch more|connect with|official (site|website|page)|credits?:|©/i.test(l); });
    var txt = lines.join(' '), out = '', m = txt.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [];
    for (var k = 0; k < m.length && out.length < 220; k++) out += m[k];
    return out.trim().slice(0, 320);
  }
  function ytDesc(id) { return fetch('/api/ytdesc?id=' + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { return j && typeof j.desc === 'string' ? j.desc : ''; }).catch(function () { return ''; }); }
  function ytPrefill(el, key, i, item, rows) {
    var last = ytIdOf(item.url), fresh = !String(item.url || '').trim();
    el.addEventListener('input', function () {
      var id = ytIdOf(el.value); if (!id || id === last) return; last = id;
      setStatus('Reading the video’s details from YouTube…');
      ytMeta(id).then(function (j) {
        if (!j || !j.title) { setStatus('Couldn’t read that video’s details from YouTube. Fill the title yourself.'); return; }
        if (ytIdOf(el.value) !== id) return;
        var filled = [], set = function (k, v) { if (!v || String(item[k] || '').trim()) return false; item[k] = v; var f = rows.querySelector('#' + key + i + k); if (f) f.value = v; return true; };
        if (key === 'videos') {
          var ks = rows.querySelector('#videos' + i + 'kind'), kind = item.kind || (ks ? ks.value : 'Trailer'), guess = ytKindOf(j.title);
          if (guess && guess !== kind && (!item.kind || (fresh && !KIND_PICKED.has(item)))) { kind = guess; item.kind = kind; if (ks) ks.value = kind; filled.push('type'); }
          if (set('title', /^(song|soundtrack)$/i.test(kind) ? songName(j.title, draft.title) : /^(trailer|teaser|promo)$/i.test(kind) ? 'Official ' + kind.toLowerCase() : cleanYtTitle(j.title))) filled.push('title');
        } else {
          if (key === 'extras') {
            var xs = rows.querySelector('#extras' + i + 'kind'), xg = extraKindOf(j.title);
            if (xg && xg !== (item.kind || (xs ? xs.value : '')) && (!item.kind || (fresh && !KIND_PICKED.has(item)))) { item.kind = xg; if (xs) xs.value = xg; filled.push('type'); }
          }
          if (set('title', cleanYtTitle(j.title))) filled.push('title');
          if (key === 'extras' && set('channel', j.channel)) filled.push('channel');
        }
        // A cast interview: the video's own description becomes a draft of "About this interview" (when that box is empty), to be rewritten.
        if (key === 'interviews' && !String(item.about || '').trim()) ytDesc(id).then(function (d) {
          var c = ytDescClean(d); if (!c || ytIdOf(el.value) !== id || String(item.about || '').trim()) return;
          item.about = c; var f = rows.querySelector('#interviews' + i + 'about'); if (f) f.value = c; touch();
          setStatus('Drafted “About this interview” from the YouTube description. Rewrite it in your own words before saving.');
        });
        if (filled.length) touch();
        setStatus((filled.length ? 'Filled the ' + (filled.length > 1 ? filled.slice(0, -1).join(', ') + ' and ' + filled[filled.length - 1] : filled[0]) + ' from YouTube' : 'Nothing to fill; your entries are kept') + '. On YouTube: “' + j.title + '” by ' + (j.channel || 'an unknown channel') + (key === 'videos' ? '. Trailers and songs must come from an official channel.' : '.'));
      });
    });
  }
  function fillYt(videos, key) {
    var need = (videos || []).filter(function (x) { return x && ytIdOf(x.url) && (!x.dur || (vidKind(x.kind) === 'songs' && !x.artists && !x.artistsChecked)); });
    if (!need.length || !key) return Promise.resolve(0);
    var ids = need.map(function (x) { return ytIdOf(x.url); }).filter(function (v, i, a) { return a.indexOf(v) === i; }), info = {}, chunks = [];
    for (var i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
    return Promise.all(chunks.map(function (c) {
      return fetch('https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&fields=items(id,contentDetails/duration,snippet/description)&id=' + c.join(',') + '&key=' + encodeURIComponent(key))
        .then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.error) throw new Error(j.error.message || 'YouTube error');
          (j.items || []).forEach(function (it) { info[it.id] = { dur: isoDur(it.contentDetails && it.contentDetails.duration), artists: descArtists(it.snippet && it.snippet.description) }; });
        });
    })).then(function () {
      var n = 0;
      need.forEach(function (x) {
        var d = info[ytIdOf(x.url)]; if (!d) return; var ch = false;
        if (!x.dur && d.dur) { x.dur = d.dur; ch = true; }
        if (vidKind(x.kind) === 'songs' && !x.artists) { if (d.artists) x.artists = d.artists; x.artistsChecked = true; ch = true; }
        if (ch) n++;
      });
      return n;
    });
  }
  // Every title: fill what's missing, one write per changed title.
  function fillYtAll() {
    var key = ytKey(true); if (!key) return;
    if (!window.confirm('Fill missing video lengths and song singers from YouTube for every title? This saves each title that changes.')) return;
    var list = movies.filter(function (m) { return (m.data.videos || []).some(function (x) { return ytIdOf(x.url); }); }), done = 0, changed = 0, i = 0;
    setStatus('Fetching from YouTube… 0 / ' + list.length);
    function next() {
      if (i >= list.length) { setStatus('YouTube details: ' + changed + ' titles updated out of ' + list.length + '. Deploy to show them on the site.'); return; }
      var m = list[i++], vids = clone(m.data.videos || []);
      fillYt(vids, key).then(function (n) {
        done++; if (!n) return;
        changed++; return db.doc('movies/' + m.id).update({ videos: vids, updatedAt: new Date().toISOString() });
      }).then(function () { setStatus('Fetching from YouTube… ' + done + ' / ' + list.length + ' · ' + changed + ' updated'); next(); })
        .catch(function (e) { setStatus('Stopped: ' + (e && e.message || 'YouTube error') + '. ' + changed + ' titles updated so far.'); if (/key/i.test(String(e && e.message))) { try { localStorage.removeItem(YT_KEY_LS); } catch (er) {} } });
    }
    next();
  }
  function hasVideo(d) { return !!safeUrl(d.trailerFileUrl) || (d.videos || []).some(function (x) { return !!safeUrl(x.url); }); }
  function hasSong(d) { return (d.videos || []).some(function (x) { return !!safeUrl(x.url) && vidKind(x.kind) === 'songs'; }); }
  var PB = {
    tv: { doc: 'settings/tvbanner', page: 'tvbanner', name: 'TV Shows banner', where: 'Top of the TV Shows page', noun: 'show', nouns: 'shows', countId: 'tvFeatCount', selId: 'tvFeatAdd',
      fits: function (m) { return m.data.section === 'TV shows'; }, media: hasVideo, mediaWord: 'video',
      note: 'These shows rotate in the banner on the TV Shows page, in this order. Each plays its starred video, or else its first trailer, promo, clip or episode, right in the banner. Picture: auto shows the video’s own thumbnail when YouTube has it in HD, and the show’s banner image otherwise. With nothing chosen, the page picks shows itself: pinned TV promotionals (Home page › Categories) first, then running shows with the newest videos.',
      count: function (d) { var n = (d.videos || []).length; return n + ' video' + (n === 1 ? '' : 's'); }, items: [], images: {}, writing: false },
    movies: { doc: 'settings/moviesbanner', page: 'moviesbanner', name: 'Movies banner', where: 'Top of the Movies page', noun: 'movie', nouns: 'movies', countId: 'movFeatCount', selId: 'movFeatAdd',
      fits: function (m) { return m.data.section !== 'TV shows'; }, media: hasSong, mediaWord: 'song',
      note: 'These movies rotate in the banner on the Movies page, in this order. Each plays its starred video, or else its newest song, right in the banner. Picture: auto shows the song’s own thumbnail when YouTube has it in HD, and the movie’s banner image otherwise. With nothing chosen, the page picks movies itself: pinned New songs (Home page › Categories) first, then the movies with the newest songs.',
      count: function (d) { var n = (d.videos || []).filter(function (x) { return vidKind(x.kind) === 'songs'; }).length; return n + ' song' + (n === 1 ? '' : 's'); }, items: [], images: {}, writing: false }
  };
  var pbMode = null;
  function pbHas(k, id) { return PB[k].items.indexOf(id) !== -1; }
  function pbWrite(k, next, msg, images) {
    var c = PB[k];
    if (c.writing) { setStatus('Still saving the ' + c.name + ', try again in a moment.'); return; }
    c.writing = true; c.items = next; if (images) c.images = images; pbCount(k); if (pbMode === k) renderPageBanner(k); else renderEditor();
    db.doc(c.doc).set({ featured: next, images: c.images || {}, updatedAt: new Date().toISOString() }).then(function () {
      c.writing = false; setStatus(msg || c.name + ' saved');
    }).catch(function () { c.writing = false; setStatus('Couldn’t save the ' + c.name + '. Try again.'); });
  }
  function pbToggle(k, id) {
    var c = PB[k];
    if (pbHas(k, id)) pbWrite(k, c.items.filter(function (x) { return x !== id; }), 'Removed from the ' + c.name);
    else if (c.items.length >= MAX_FEAT) setStatus('The banner holds up to ' + MAX_FEAT + ' ' + c.nouns + '. Remove one first.');
    else pbWrite(k, c.items.concat([id]), 'Added to the ' + c.name);
  }
  function pbCount(k) { var el = $(PB[k].countId); if (el) el.textContent = PB[k].items.length + '/' + MAX_FEAT; }
  function renderPageBanner(k) {
    var c = PB[k], main = $('main'); main.innerHTML = '';
    var items = c.items.map(function (id) { return movies.find(function (m) { return m.id === id; }); }).filter(Boolean);
    var card = h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [
        h('div', {}, [h('div', { class: 'sub', text: c.where }), h('h1', { text: c.name })]),
        h('div', { class: 'sub', text: items.length + ' of ' + MAX_FEAT + ' slots' })
      ]),
      h('div', { class: 'note', text: c.note })
    ]);
    var pstrip = cropStrip(items, function (m) { return (c.images || {})[m.id]; }, function (id) { cropOpen = k + ':' + id; renderPageBanner(k); });
    if (pstrip) card.appendChild(pstrip);
    var list = h('div', { class: 'rows' });
    if (!items.length) list.appendChild(h('div', { class: 'empty', style: 'padding:24px', text: 'No ' + c.nouns + ' chosen yet, so the page picks them itself. Add one below.' }));
    items.forEach(function (m, i) {
      var d = m.data, hasBanner = !!safeUrl(d.bannerUrl), med = c.media(d);
      var warn = [hasBanner ? '' : 'add a banner image', med ? '' : 'add a ' + c.mediaWord].filter(Boolean).join(' and ');
      list.appendChild(h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:10px;border:1px solid var(--line);border-radius:12px;background:var(--bg)' }, [
        h('span', { style: 'font-family:Anton,"Anton Fallback",Impact,sans-serif;font-size:22px;width:24px;text-align:center;color:var(--accent)', text: String(i + 1) }),
        h('span', { class: 'thumb', style: 'width:112px;height:63px;' + bgUrl(d.bannerUrl), 'aria-hidden': 'true' }, [hasBanner ? null : 'No banner']),
        h('span', { style: 'flex:1;min-width:160px' }, [
          h('div', { class: 't', style: 'font-weight:600', text: d.title || 'Untitled' }),
          h('div', { class: 'm', style: 'font-size:12px;color:' + (warn ? '#F5C46B' : 'var(--muted)'), text: [k === 'tv' ? (d.platform || 'TV show') : d.section, c.count(d)].join(' · ') + (warn ? ' · ' + warn : '') })
        ]),
        h('span', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, [
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' up', text: '↑', disabled: i === 0 || !canWrite, on: { click: function () { var n = c.items.slice(); var j = n.indexOf(m.id); n.splice(j, 1); n.splice(j - 1, 0, m.id); pbWrite(k, n, 'Order saved'); } } }),
          h('button', { type: 'button', class: 'btn small', 'aria-label': 'Move ' + d.title + ' down', text: '↓', disabled: i === items.length - 1 || !canWrite, on: { click: function () { var n = c.items.slice(); var j = n.indexOf(m.id); n.splice(j, 1); n.splice(j + 1, 0, m.id); pbWrite(k, n, 'Order saved'); } } }),
          (function () {
            var cur = (c.images || {})[m.id] || 'auto', pid = 'pbpic' + i;
            var ps = h('select', { class: 'in', id: pid, style: 'height:34px;padding:4px 10px;width:auto', disabled: !canWrite, title: 'Picture shown behind this ' + c.noun },
              [['auto', 'Picture: auto'], ['thumb', c.mediaWord.charAt(0).toUpperCase() + c.mediaWord.slice(1) + ' thumbnail'], ['banner', 'Banner image']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === cur }); }));
            ps.addEventListener('change', function () { var im = Object.assign({}, c.images || {}); if (ps.value === 'auto') delete im[m.id]; else im[m.id] = ps.value; pbWrite(k, c.items.slice(), 'Picture saved', im); });
            return h('span', {}, [h('label', { class: 'sr', for: pid, text: 'Picture for ' + d.title }), ps]);
          })(),
          h('button', { type: 'button', class: 'btn small', 'aria-expanded': String(cropOpen === k + ':' + m.id), text: focusOf(d) ? 'Banner crop · manual' : 'Banner crop', on: { click: function () { cropOpen = cropOpen === k + ':' + m.id ? '' : k + ':' + m.id; renderPageBanner(k); } } }),
          h('a', { class: 'btn small', href: titleHref(m), text: 'Edit ' + c.noun }),
          h('button', { type: 'button', class: 'btn small danger', text: 'Remove', disabled: !canWrite, on: { click: function () { pbToggle(k, m.id); } } })
        ]),
        cropOpen === k + ':' + m.id ? cropEditor(m, (c.images || {})[m.id], function () { cropOpen = ''; renderPageBanner(k); }) : null
      ]));
    });
    card.appendChild(list);
    var ok = function (m) { return c.media(m.data) && !!safeUrl(m.data.bannerUrl); };
    var avail = movies.filter(function (m) { return c.fits(m) && !pbHas(k, m.id); })
      .sort(function (a, b) { return ok(b) - ok(a) || String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); });
    var ready = avail.filter(ok), rest = avail.filter(function (m) { return !ok(m); });
    var opt = function (m) { var d = m.data, miss = [safeUrl(d.bannerUrl) ? '' : 'no banner', c.media(d) ? '' : 'no ' + c.mediaWord].filter(Boolean).join(', '); return h('option', { value: m.id, text: d.title + (d.releaseDate ? ' (' + String(d.releaseDate).slice(0, 4) + ')' : '') + (miss ? ' · ' + miss : '') }); };
    var full = c.items.length >= MAX_FEAT;
    var sel = h('select', { class: 'in', id: c.selId, disabled: !canWrite || full },
      [h('option', { value: '', text: full ? 'All ' + MAX_FEAT + ' slots are full' : 'Choose a ' + c.noun + ' to add…' }),
        h('optgroup', { label: 'With a banner and a ' + c.mediaWord }, ready.map(opt)),
        h('optgroup', { label: 'Missing a banner or a ' + c.mediaWord }, rest.map(opt))]);
    card.appendChild(h('div', { class: 'field' }, [
      h('label', { class: 'l', for: c.selId, text: 'Add a ' + c.noun + ' to the banner' }),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, [
        h('span', { style: 'flex:1;min-width:220px' }, [sel]),
        h('button', { type: 'button', class: 'btn primary', text: 'Add to banner', disabled: !canWrite || full, on: { click: function () {
          if (!sel.value) { setStatus('Pick a ' + c.noun + ' first.'); return; } pbToggle(k, sel.value);
        } } })
      ])
    ]));
    main.appendChild(card);
  }
  var remoteChanged = false;
  var confirmDelete = false;

  var $ = function (id) { return document.getElementById(id); };

  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'text') el.textContent = v;
      else if (k === 'on') Object.keys(v).forEach(function (ev) { el.addEventListener(ev, v[ev]); });
      else if (k === 'style') el.setAttribute('style', v);
      else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c != null) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  function clone(o) { return JSON.parse(JSON.stringify(o || {})); }
  function setStatus(t) { $('status').textContent = t; }
  // After a story or list is published or a published one is edited: rebuild the site so its own page and the
  // sitemaps reach Google in a few minutes (api/rebuild.js). Calls close together share one build.
  var rebuildTimer = null;
  function requestRebuild(done) {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(function () {
      (window.reelIdToken ? window.reelIdToken() : Promise.resolve(null)).then(function (tok) {
        if (!tok) throw new Error('signed out');
        return fetch('/api/rebuild', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); });
      }).then(function (x) {
        done(x.ok ? 'Its page reaches Google in about 5 minutes (site rebuild started).' : x.j && x.j.setup ? 'Its page reaches Google after the next deploy (automatic rebuilds aren’t set up yet).' : 'Its page reaches Google after the next deploy (the automatic rebuild didn’t start' + (x.j && x.j.error ? ': ' + x.j.error : '') + ').');
      }).catch(function () { done('Its page reaches Google after the next deploy (the automatic rebuild didn’t start).'); });
    }, 1500);
  }
  function safeUrl(u) { if (typeof u === 'string' && /^http:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//.test(u)) u = 'https://' + u.slice(7); return (typeof u === 'string' && (/^\/_blob\//.test(u) || /^https:\/\//.test(u))) ? u : ''; }
  // The article's own link-preview image (og:image), via /api/og. Resolves to '' when there is none or the site can't be reached.
  function ogImage(u) {
    return fetch('/api/og?url=' + encodeURIComponent(u)).then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) { return safeUrl(j.image) || ''; }).catch(function () { return ''; });
  }
  function bgUrl(u) { u = safeUrl(u); return u ? 'background-image:url("' + u.replace(/"/g, '%22') + '")' : ''; }
  // Now playing (set in the admin panel): theatres | out | ott | direct. It decides a film's home page section, and
  // a film marked theatres or out moves to ott once its OTT Release Date has passed. Same rule in scripts/build.mjs
  // and app/admin.js. TV shows keep their section; for them it is a label only.
  var NP_LABEL = { theatres: 'Theatres only', out: 'Out of theatres', ott: 'Now on OTT', direct: 'Direct to OTT' };
  function npToday() { var t = new Date(); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); }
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
    var np = d.nowPlaying || ''; today = today || npToday();
    if (np === 'theatres' && theatreRunOver(d, today)) np = 'out';
    if ((np === 'theatres' || np === 'out') && d.ottReleaseDate && d.ottReleaseDate <= today) np = 'ott';
    return NP_LABEL[np] ? np : '';
  }
  function npSection(d, today) {
    var np = nowPlayingOf(d, today); today = today || npToday();
    if (!np || d.section === 'TV shows') return d.section;
    if (d.releaseDate && d.releaseDate > today) return 'Coming soon';
    if (np === 'theatres') return 'In theatres';
    if (np === 'out') return 'Older releases';
    // On OTT while recent (streaming for under a year); after that it is an older release that streams.
    var from = d.ottReleaseDate || d.releaseDate || '', ago = new Date(); ago.setFullYear(ago.getFullYear() - 1);
    return !from || from >= ago.toISOString().slice(0, 10) ? 'On OTT' : 'Older releases';
  }
  // Now playing select. For films it sets the Home page section (which is then locked); TV shows only get the
  // two OTT choices, as a label.
  function nowPlayingField(tvEd) {
    var opts = tvEd ? [['', 'Not set'], ['ott', 'Now on OTT'], ['direct', 'Direct to OTT']]
      : [['', 'Not set'], ['theatres', 'Theatres only'], ['out', 'Out of theatres'], ['ott', 'Now on OTT'], ['direct', 'Direct to OTT']];
    var cur = draft.nowPlaying || '';
    var sel = h('select', { id: 'f_nowPlaying', class: 'in', disabled: !canWrite }, opts.map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === cur }); }));
    sel.addEventListener('change', function () {
      if (sel.value) draft.nowPlaying = sel.value; else delete draft.nowPlaying;
      if (!tvEd && draft.nowPlaying) draft.section = npSection(draft);
      touch(); renderEditor();
    });
    var eff = nowPlayingOf(draft), note = !cur ? 'Sets the home page section for you. Leave as “Not set” to choose the section yourself.'
      : eff !== cur ? 'Now on OTT since ' + draft.ottReleaseDate + ' (its OTT Release Date), so it shows as streaming.'
      : tvEd ? 'Shown as a label on the show’s page and cards.' : 'Shown to visitors on the film’s page and cards. Moves to OTT on its own once the OTT Release Date passes.';
    return h('div', { class: 'field' }, [h('label', { class: 'l', for: 'f_nowPlaying', text: 'Now playing' }), sel, h('span', { class: 'note', text: note })]);
  }
  // A synopsis counts as filled when the site shows one from the editorial file (same rule as the Missing synopsis chip).
  function missField(d, id, k) { return k === 'synopsis' ? missingSynopsis(d, id) : !d[k]; }
  function missing(d, id) { return REQUIRED.filter(function (r) { return missField(d, id, r[0]); }); }
  function pct(d, id) { return Math.round(100 * (REQUIRED.length - missing(d, id).length) / REQUIRED.length); }
  function fmtDate(iso) {
    if (!iso) return 'No date';
    if (/^\d{4}$/.test(iso)) return iso;
    // Takes a full timestamp too (createdAt and importedAt are ISO): without the slice the day reads NaN.
    var p = String(iso).slice(0, 10).split('-'); var m = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+p[1] - 1];
    return (+p[2]) + ' ' + m + ' ' + p[0];
  }
  // ---------- Quick add: paste a YouTube link and/or some text, get a draft new title ----------
  // /api/quickadd (admin only) reads the link's own details and drafts the fields from the pasted text, using only what the text
  // states. The draft opens in the normal new-title form (unpublished, nothing saved) so every field is checked before Save.
  var pendingDraft = null;
  function openQuickAdd() {
    var back = h('div', { style: 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px' });
    var urlIn = h('input', { class: 'in', id: 'qa_url', placeholder: 'YouTube trailer link (optional)', autocomplete: 'off' });
    var txtIn = h('textarea', { class: 'in', id: 'qa_text', rows: 7, placeholder: 'Paste anything about the title: a press note, the video description, cast names, release date, platform…' });
    var msg = h('div', { class: 'err', hidden: true }), out = h('div', {});
    var go = h('button', { type: 'button', class: 'btn primary', text: 'Draft it', on: { click: run } });
    function close() { back.remove(); document.removeEventListener('keydown', esc); }
    function esc(e) { if (e.key === 'Escape') close(); }
    function fail(t) { msg.hidden = false; msg.textContent = t; go.disabled = false; go.textContent = 'Draft it'; }
    function run() {
      var url = urlIn.value.trim(), text = txtIn.value.trim();
      if (!url && !text) { fail('Paste a link, some text, or both.'); return; }
      msg.hidden = true; out.innerHTML = ''; go.disabled = true; go.textContent = 'Reading…';
      (window.reelIdToken ? window.reelIdToken() : Promise.resolve(null)).then(function (tok) {
        if (!tok) throw new Error('Sign in again.');
        return fetch('/api/quickadd', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
          body: JSON.stringify({ url: url, text: text, platforms: OTT_LIST, genres: GENRE_LIST.map(function (g) { return typeof g === 'string' ? g : g.name || g[0]; }), languages: LANG_LIST }) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); });
      }).then(function (x) {
        if (!x.ok) { fail((x.j && x.j.error) || 'Quick add didn’t work. Try again.'); return; }
        go.disabled = false; go.textContent = 'Draft again'; showDraft(x.j);
      }).catch(function (e) { fail(e && e.message ? e.message : 'Quick add didn’t work. Try again.'); });
    }
    function showDraft(j) {
      var d = j.draft || {}, v = j.video, notes = [];
      out.innerHTML = '';
      if (!d.title) { out.appendChild(h('div', { class: 'warn', text: 'No title found in that text. Add the title and try again.' })); return; }
      var dup = movies.filter(function (m) { return personKey(m.data.title) === personKey(d.title) && (!d.year || !m.data.releaseDate || String(m.data.releaseDate).slice(0, 4) === d.year); })[0];
      // Cast: each name is matched to the people already on the site. A near match is offered, never swapped silently.
      var rows = (d.cast || []).map(function (c) {
        var k = personKey(c.name), have = !!(people[k] || allPeople().some(function (p) { return p.key === k; }));
        return { c: c, have: have, sim: have ? [] : similarPeople(c.name).slice(0, 3), use: c.name };
      });
      function line(label, val) { return val ? h('div', { class: 'note', style: 'color:var(--text)' }, [h('b', { text: label + ': ' }), String(val)]) : null; }
      var castBox = h('div', {});
      function drawCast() {
        castBox.innerHTML = '';
        rows.forEach(function (r) {
          var tag = r.have ? h('span', { class: 'bostat ok', text: 'on the site' }) : r.use !== r.c.name ? h('span', { class: 'bostat ok', text: 'using “' + r.use + '”' }) : h('span', { class: 'bostat warn', text: 'new person' });
          var kids = [h('b', { text: r.c.name }), r.c.character ? ' as ' + r.c.character : '', ' ', tag];
          if (!r.have && r.use === r.c.name) r.sim.forEach(function (p) { kids.push(' ', h('button', { type: 'button', class: 'btn small', style: 'height:26px', text: 'Same as ' + p.name + '?', on: { click: function () { r.use = p.name; drawCast(); } } })); });
          castBox.appendChild(h('div', { style: 'margin:3px 0' }, kids));
        });
        if (!rows.length) castBox.appendChild(h('div', { class: 'note', text: 'No cast found in the text.' }));
      }
      drawCast();
      var open = h('button', { type: 'button', class: 'btn primary', text: 'Open in the editor', on: { click: function () {
        var nd = blank();
        nd.title = d.title; nd.languages = (d.languages || []).join(', '); nd.genre = (d.genre || []).join(', ');
        ['releaseDate', 'runtime', 'certificate', 'director', 'writtenBy', 'producedBy', 'cinematography', 'editedBy', 'musicBy', 'productionCompanies', 'synopsis', 'hook'].forEach(function (k) { if (d[k]) nd[k] = d[k]; });
        if (d.kind === 'TV show') nd.section = 'TV shows';
        if (d.platform) nd.platform = d.platform;
        if (d.release === 'streaming' && d.platform && d.kind !== 'TV show') { nd.nowPlaying = 'direct'; nd.section = npSection(nd); }
        else if (d.release === 'theatres' && d.kind !== 'TV show') { nd.nowPlaying = 'theatres'; nd.section = npSection(nd); }
        nd.country = 'India';
        if (v) nd.videos = [{ kind: v.kind, title: v.title, url: v.url, dur: v.dur || '' }].map(function (x) { if (!x.dur) delete x.dur; return x; });
        nd.cast = rows.map(function (r) { var e = { name: r.use, role: r.c.role || 'Actor' }; if (r.c.character) e.character = r.c.character; return e; });
        pendingDraft = nd; close();
        if (location.pathname === '/admin/titles/new') { currentId = null; }
        history.pushState(null, '', '/admin/titles/new'); window.dispatchEvent(new PopStateEvent('popstate'));
        setStatus('Draft loaded for “' + nd.title + '”. Check each field, then Save changes. It saves unpublished.');
      } } });
      if (dup) out.appendChild(h('div', { class: 'warn', text: '“' + (dup.data.title || dup.id) + '” is already on the site (' + (dup.data.published === false ? 'unpublished' : 'published') + '). Open it instead of adding a copy?' }, [' ', h('a', { class: 'btn small', href: titleHref(dup), text: 'Open it' })]));
      out.appendChild(h('div', { class: 'card', style: 'margin:12px 0 0' }, [
        h('h3', { text: d.title + (d.year ? ' (' + d.year + ')' : '') }),
        line('Languages', (d.languages || []).join(', ')), line('Genre', (d.genre || []).join(', ')), line('Release', d.releaseDate), line('Platform', d.platform),
        line('Director', d.director), line('Produced by', d.producedBy), line('Company', d.productionCompanies), line('Music', d.musicBy), line('Runtime', d.runtime), line('Certificate', d.certificate),
        line('Story', d.synopsis), line('Video', v ? v.kind + ' · ' + v.title + (v.dur ? ' · ' + v.dur : '') : ''),
        h('div', { style: 'margin-top:8px' }, [h('b', { text: 'Cast' }), castBox])
      ]));
      var un = (d.unsure || []).concat(j.usedYoutube || !v ? [] : ['YouTube details couldn’t be read, so the video length is blank.']);
      if (un.length) out.appendChild(h('div', { class: 'warn', style: 'margin-top:8px', text: 'Check: ' + un.join(' · ') }));
      out.appendChild(h('div', { class: 'note', style: 'margin-top:8px', text: 'Only what your text states is filled in. Poster, banner and anything missing stay blank for you to add. Nothing is saved until you press Save changes in the editor.' }));
      out.appendChild(h('div', { style: 'margin-top:10px;display:flex;gap:8px;justify-content:flex-end' }, [open]));
    }
    var box = h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'qa_t', class: 'card', style: 'width:min(640px,100%);max-height:90vh;overflow:auto' }, [
      h('div', { class: 'head' }, [h('h2', { id: 'qa_t', text: 'Quick add a title' }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'qa_url', text: 'Video link' }), urlIn]),
      h('div', { class: 'field' }, [h('label', { class: 'l', for: 'qa_text', text: 'About the title' }), txtIn]),
      msg, h('div', { style: 'display:flex;gap:8px;justify-content:flex-end' }, [h('button', { type: 'button', class: 'btn', text: 'Cancel', on: { click: close } }), go]), out
    ]);
    back.appendChild(box); back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    document.addEventListener('keydown', esc); document.body.appendChild(back); urlIn.focus();
  }

  function blank() {
    return { title: '', subtitle: '', section: 'Coming soon', platform: '', releaseDate: '', releaseNote: '', languages: '', genre: '',
      runtime: '', certificate: '', director: '', hook: '', synopsis: '', cast: [], videos: [], formats: '', posterId: '', posterUrl: '',
      bannerId: '', bannerUrl: '', published: false, order: movies.length ? Math.max.apply(null, movies.map(function (m) { return +m.data.order || 0; })) + 1 : 0, source: 'Added in admin' };
  }

  // ---------- list ----------
  var SORTS = { release: 'Release date', title: 'Title', complete: 'Completeness', updated: 'Last edited', added: 'Date added', section: 'Section', star: 'Star power' };
  var SEC_SLUG = { 'In theatres': 'in-theatres', 'Coming soon': 'coming-soon', 'On OTT': 'on-ott', 'Older releases': 'older-releases', 'TV shows': 'tv-shows', 'Films not in Google': 'films-not-in-google', 'TV not in Google': 'tv-not-in-google', 'Missing info': 'missing-info', 'Missing photos': 'missing-photos', 'Missing posters': 'missing-posters', 'Missing trailers': 'missing-trailers', 'Missing songs': 'missing-songs', 'Missing interviews': 'missing-interviews', 'Missing cast': 'missing-cast', 'Missing characters': 'missing-characters', 'Missing synopsis': 'missing-synopsis', 'Missing OTT name': 'missing-ott-name', 'No OTT link': 'no-ott-link' };
  // SEO status of a title page, same rules as scripts/build.mjs (seoTier): only "Good substance" pages are in Google.
  // Star power: how many lead roles a title's two leads have. A lead role is a published title where the person is one of
  // the first 2 billed actors (crew, hosts, judges, narrators, guests, cameos and voices don't count). A title's score
  // adds up its first 2 billed actors' lead roles, so prolific supporting actors no longer lift it. Counted once per change.
  var STAR_TIERS = [['top', 'Star power: top (100+)', 100], ['high', 'Star power: high (60–99)', 60], ['mid', 'Star power: medium (30–59)', 30], ['low', 'Star power: low (1–29)', 1], ['none', 'Star power: none (0)', 0]];
  var STAR_CREW = /(director|producer|music|writer|screenplay|composer|cinematograph|editor)/i, STAR_SKIP = /^(host|co-host|judge|narrator|guest|presenter|cameo|voice)/i, starFor = null, starScore = {};
  function starLeads(d) { return (d.cast || []).filter(function (c) { return c && String(c.name || '').trim() && !STAR_CREW.test(c.role || '') && !STAR_SKIP.test(String(c.role || '').trim()); }).slice(0, 2); }
  function starOf(id) {
    if (starFor !== movies) {
      var leadRoles = {}; starScore = {}; starFor = movies;
      movies.forEach(function (m) { if (m.data.published !== false) starLeads(m.data).forEach(function (c) { var k = personKey(c.name); if (k) leadRoles[k] = (leadRoles[k] || 0) + 1; }); });
      movies.forEach(function (m) { var t = 0; starLeads(m.data).forEach(function (c) { t += leadRoles[personKey(c.name)] || 0; }); starScore[m.id] = t; });
    }
    return starScore[id] || 0;
  }
  function starTier(id) { var v = starOf(id); for (var i = 0; i < STAR_TIERS.length; i++) if (v >= STAR_TIERS[i][2]) return STAR_TIERS[i][0]; return 'none'; }
  var SEO_TIERS = [['kept', 'Kept out of Google'], ['thin', 'Short story only'], ['border', 'No story yet'], ['good', 'Good substance']];
  // Published = what visitors can see on the site; the list starts there so its counts match the live site.
  var STATUS_OPTS = { published: 'Published', unpublished: 'Unpublished', all: 'All' };
  function pubOk(d, st) { return st === 'all' || (st === 'unpublished' ? d.published === false : d.published !== false); }
  function hasWhere(d) { return !!(String(d.platform || '').trim() || (d.watch || []).some(function (w) { return w && String(w.platform || '').trim(); }) || safeUrl(d.platformUrl) || safeUrl(d.bookingUrl) || Object.keys(d.bookingUrls || {}).some(function (c) { return safeUrl(d.bookingUrls[c]); }) || (d.moreBooking || []).some(function (p) { return p && Object.keys(p.urls || {}).some(function (c) { return safeUrl(p.urls[c]); }); })); }
  function hasYt(d) { return (d.videos || []).some(function (v) { return /youtu\.?be/.test(v.url || ''); }); }
  // A story from the editorial file (content/synopses.json) counts at its length, as the build applies it before tiering.
  var synLen = {};
  fetch('/synopsis-file-lengths.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; }).then(function (o) {
    synLen = o || {}; if (typeof renderList === 'function' && page === 'titles') renderList();
    if (peopleMode) { var ae = document.activeElement; if (!(ae && ae.id === 'pplQ')) renderPeople(); } // story lengths decide which titles count for people
  }).catch(function () {});
  function storyLen(d, id) { var n = String(d.synopsis || '').trim().length; return n || synLen[id] || (synFile && synFile[id] ? 1 : 0); }
  function seoTier(d, id) {
    var syn = storyLen(d, id), tot = (seoVotes && seoVotes[id]) || 0;
    if (!syn && !safeUrl(d.posterUrl) && !hasYt(d) && !tot) return 'kept';
    if (syn >= 80 || (safeUrl(d.posterUrl) && hasYt(d)) || tot >= 3) return 'good';
    return syn ? 'thin' : 'border';
  }
  // Whether a title's page is in Google, and if not, what would get it in (shown on the title editor).
  var SEO_LABEL = { kept: 'nothing on the page yet', thin: 'the story is under 80 characters', border: 'no story yet' };
  function seoInfo(d, id) {
    if (d.published === false) return { on: false, text: 'Not indexable: the title isn’t published.' };
    var t = seoTier(d, id), syn = storyLen(d, id);
    if (t === 'good') return { on: true, text: 'Indexable: ' + (syn >= 80 ? 'it has a story' : safeUrl(d.posterUrl) && hasYt(d) ? 'it has a poster and a YouTube video' : 'it has 3+ verdicts') + '.' };
    var needs = !safeUrl(d.posterUrl) && !hasYt(d) ? 'a poster and a YouTube trailer or song' : !safeUrl(d.posterUrl) ? 'a poster' : 'a YouTube trailer or song';
    return { on: false, text: 'Not indexable (' + SEO_LABEL[t] + '). To make it indexable at the next deploy, add a story of 80+ characters' + (syn ? ' (it has ' + syn + ')' : '') + ', or ' + needs + '.' };
  }
  function loadSeoVotes() {
    if (seoVotes || !db) return; seoVotes = {};
    db.collection('verdicts').get().then(function (snap) { var c = {}; snap.docs.forEach(function (x) { var v = (x.data() || {}).v || {}; Object.keys(v).forEach(function (k) { c[k] = (c[k] || 0) + 1; }); }); seoVotes = c; if (seoF || /not in Google/.test(filter)) renderList(); }).catch(function () {});
  }
  function yearOf(d) { var y = (d.releaseDate || '').slice(0, 4); return /^\d{4}$/.test(y) ? y : 'none'; }
  // Genre filter (Titles list): every top and finer genre in js/genres.js. A top genre matches titles under it in any way
  // (picked directly, through a finer genre, or old free text such as "Romantic drama"); a finer genre matches titles that
  // carry it. 'none' = no genre yet.
  var GEN = window.MNF_GENRES;
  function genreOk(d, g) {
    var t = String(d.genre || '').trim();
    if (g === 'none') return !t;
    if (GEN.isTop(g)) return GEN.tops(t).indexOf(g) !== -1;
    return genreParts(t).indexOf(g) !== -1;
  }
  // Grouped menu of every genre: each top genre, then its finer genres. A finer genre under two top genres is listed under
  // the first and says where else it counts. label(g) gives the option text (e.g. with a count); skip(g) leaves one out.
  function genreGroups(label, skip, selected) {
    var groups = GEN.TOP.map(function (t) {
      var opts = [t].concat(GEN.FINE.filter(function (f) { return f[1][0] === t; }).map(function (f) { return f[0]; }));
      return [t, opts];
    }).concat([['Other (not on genre pages)', GEN.orphans()]]);
    return groups.map(function (gr) {
      var opts = gr[1].filter(function (g) { return !skip || !skip(g); }).map(function (g) {
        var fine = !GEN.isTop(g), also = GEN.parents(g).slice(1);
        var text = (fine ? '\u2003' : '') + label(g) + (also.length ? ' · also ' + also.join(', ') : '');
        return h('option', { value: g, text: text, selected: g === selected });
      });
      return opts.length ? h('optgroup', { label: gr[0] }, opts) : null;
    }).filter(Boolean);
  }
  function langsOf(d) { return window.MNF_LANGS.all(d); }
  function readListState() {
    var q = new URLSearchParams(location.search);
    if (!location.search) return;
    query = q.get('q') || ''; langF = q.get('lang') || ''; yearF = q.get('year') || ''; genreF = q.get('genre') || ''; seoF = q.get('seo') || '';
    starF = STAR_TIERS.some(function (t) { return t[0] === q.get('star'); }) ? q.get('star') : '';
    typeF = TYPE_OPTS[q.get('type')] ? q.get('type') : '';
    statusF = STATUS_OPTS[q.get('status')] ? q.get('status') : 'published';
    var sec = q.get('section'); filter = 'All'; missF = [];
    fieldF = (q.get('fields') || '').split(',').filter(function (k) { return REQUIRED.some(function (r) { return r[0].toLowerCase() === k.toLowerCase(); }); }).map(function (k) { return REQUIRED.filter(function (r) { return r[0].toLowerCase() === k.toLowerCase(); })[0][0]; });
    (q.get('missing') || '').split(',').forEach(function (x) { Object.keys(MISS_SLUG).forEach(function (k) { if (MISS_SLUG[k] === x && missF.indexOf(k) === -1) missF.push(k); }); });
    if (sec === 'unpublished') statusF = 'unpublished'; // old link to the removed Unpublished chip
    Object.keys(SEC_SLUG).forEach(function (k) { if (SEC_SLUG[k] === sec) { if (isMiss(k)) { if (missF.indexOf(k) === -1) missF.push(k); } else filter = k; } }); // old ?section=missing-… links
    sortKey = SORTS[q.get('sort')] ? q.get('sort') : 'release';
    sortDir = q.get('dir') === 'asc' ? 'asc' : (q.get('dir') === 'desc' ? 'desc' : defaultDir(sortKey));
    pageNo = Math.max(1, parseInt(q.get('page'), 10) || 1);
  }
  function defaultDir(k) { return k === 'title' || k === 'section' || k === 'complete' ? 'asc' : 'desc'; }
  function writeListState() {
    if (page !== 'titles') return;
    var q = new URLSearchParams();
    if (query.trim()) q.set('q', query.trim());
    if (filter !== 'All') q.set('section', SEC_SLUG[filter]);
    if (missF.length) q.set('missing', FILTERS.filter(function (f) { return missF.indexOf(f) !== -1; }).map(function (f) { return MISS_SLUG[f]; }).join(','));
    if (fieldF.length && missF.indexOf('Missing info') !== -1) q.set('fields', fieldF.join(','));
    if (langF) q.set('lang', langF);
    if (yearF) q.set('year', yearF);
    if (genreF) q.set('genre', genreF);
    if (seoF) q.set('seo', seoF);
    if (starF) q.set('star', starF);
    if (typeF) q.set('type', typeF);
    if (statusF !== 'published') q.set('status', statusF);
    if (sortKey !== 'release' || sortDir !== 'desc') { q.set('sort', sortKey); if (sortDir !== defaultDir(sortKey)) q.set('dir', sortDir); }
    if (pageNo > 1) q.set('page', String(pageNo));
    var url = '/admin/titles' + (q.toString() ? '?' + q.toString() : '');
    if (location.pathname + location.search !== url) history.replaceState(null, '', url);
  }
  // Section chips pick one section (tap again for All); Missing chips stack, and a title must be missing every picked one.
  var MISS_SLUG = { 'Missing info': 'info', 'Missing photos': 'photos', 'Missing posters': 'posters', 'Missing trailers': 'trailers', 'Missing songs': 'songs', 'Missing interviews': 'interviews', 'Missing cast': 'cast', 'Missing characters': 'characters', 'Missing synopsis': 'synopsis', 'Missing OTT name': 'ott-name', 'No OTT link': 'ott-link' };
  function isMiss(f) { return !!MISS_SLUG[f]; }
  // With Missing info picked, the field chips (fieldF) narrow it to titles missing every picked field.
  function chipOk(d, id, sec, miss, fields) {
    sec = sec || filter; miss = miss || missF; fields = fields || fieldF;
    return matchSection(d, sec, id) && miss.every(function (g) { return matchSection(d, g, id); })
      && (miss.indexOf('Missing info') === -1 || fields.every(function (k) { return missField(d, id, k); }));
  }
  function setList(fn) { fn(); renderList(); }
  var needsOpen = false;
  // Close the Needs work dropdown on a click outside it.
  document.addEventListener('click', function (e) { if (needsOpen && !(e.target.closest && e.target.closest('.needs')) && document.body.contains(e.target)) { needsOpen = false; renderFilters(); } });
  // Language filter: pick one or more languages. langF keeps them joined by commas (also the ?lang= value).
  var langOpen = false, langFocus = null;
  function langList() { return langF ? langF.split(',').filter(Boolean) : []; }
  function renderLangMulti(langs, counts) {
    var sel = $('langSel'); if (!sel) return;
    sel.hidden = true; var lab = document.querySelector('label[for="langSel"]'); if (lab) lab.setAttribute('for', 'langBtn');
    var wrap = $('langMulti');
    if (!wrap) { wrap = h('div', { id: 'langMulti', class: 'lmulti' }); sel.parentNode.insertBefore(wrap, sel.nextSibling); }
    wrap.innerHTML = '';
    var picked = langList();
    var label = !picked.length ? 'All languages' : picked.length <= 2 ? picked.join(', ') : picked[0] + ' + ' + (picked.length - 1) + ' more';
    var btn = h('button', { type: 'button', id: 'langBtn', class: 'in tsel lbtn' + (picked.length ? ' on' : ''), 'aria-haspopup': 'true', 'aria-expanded': String(langOpen), text: label });
    btn.addEventListener('click', function () { langOpen = !langOpen; langFocus = null; renderLangMulti(langs, counts); if (langOpen) { var f = wrap.querySelector('input'); if (f) f.focus(); } else btn.focus(); });
    wrap.appendChild(btn);
    if (!langOpen) return;
    var set = function (list) { langFocus = document.activeElement && document.activeElement.getAttribute('data-l'); setList(function () { langF = list.join(','); pageNo = 1; }); };
    var pop = h('div', { class: 'lpop', role: 'group', 'aria-label': 'Languages' });
    var all = h('input', { type: 'checkbox', 'data-l': '*', checked: !picked.length });
    all.addEventListener('change', function () { set([]); });
    pop.appendChild(h('label', { class: 'lopt' }, [all, h('span', { text: 'All languages' })]));
    langs.forEach(function (l) {
      var cb = h('input', { type: 'checkbox', 'data-l': l, checked: picked.indexOf(l) !== -1 });
      cb.addEventListener('change', function () { set(cb.checked ? picked.concat(l) : picked.filter(function (x) { return x !== l; })); });
      pop.appendChild(h('label', { class: 'lopt' }, [cb, h('span', { text: l }), h('span', { class: 'note', text: String(counts[l] || 0) })]));
    });
    if (picked.length) pop.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin:6px 8px 4px', text: 'Clear', on: { click: function () { set([]); } } }));
    wrap.appendChild(pop);
    if (langFocus) { var keep = pop.querySelector('input[data-l="' + langFocus.replace(/"/g, '') + '"]'); if (keep) keep.focus(); }
  }
  document.addEventListener('click', function (e) { if (langOpen && document.body.contains(e.target) && !(e.target.closest && e.target.closest('#langMulti'))) { langOpen = false; renderFilters(); } });
  document.addEventListener('keydown', function (e) { if (langOpen && e.key === 'Escape') { langOpen = false; renderFilters(); var b = $('langBtn'); if (b) b.focus(); } });

  function renderFilters() {
    var box = $('filters'); box.innerHTML = '';
    var base = movies.filter(function (m) { return passQL(m.data, m.id); });
    // One row: the six section chips, then "Needs work", a dropdown holding the Google filters (pick one) and the
    // Missing filters (they stack). Picked ones show as chips beside it, each with an × to drop it.
    var SECS = FILTERS.filter(function (f) { return f === 'All' || SECTIONS.indexOf(f) !== -1; });
    var WORK = FILTERS.filter(function (f) { return SECS.indexOf(f) === -1; });
    var info = function (f) {
      var on, n, click;
      if (f === 'All') {
        on = filter === 'All' && !missF.length; n = base.length;
        click = function () { filter = 'All'; missF = []; fieldF = []; };
      } else if (isMiss(f)) {
        on = missF.indexOf(f) !== -1;
        n = base.filter(function (m) { return chipOk(m.data, m.id, filter, on ? missF : missF.concat(f)); }).length;
        click = function () { missF = on ? missF.filter(function (x) { return x !== f; }) : missF.concat(f); if (f === 'Missing info' && on) fieldF = []; };
      } else {
        on = filter === f;
        n = base.filter(function (m) { return chipOk(m.data, m.id, f); }).length;
        click = function () { filter = on ? 'All' : f; if (/not in Google/.test(f)) loadSeoVotes(); };
      }
      return { on: on, n: n, click: click };
    };
    var act = function (fn, keep) { return function () { setList(function () { fn(); pageNo = 1; }); if (keep) { var b = document.querySelector('#filters [data-f="' + keep + '"]'); if (b) b.focus(); } }; };
    SECS.forEach(function (f) {
      var x = info(f);
      box.appendChild(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(x.on), text: f + ' · ' + x.n, on: { click: act(x.click) } }));
    });
    var picked = WORK.filter(function (f) { return info(f).on; });
    box.appendChild(h('span', { class: 'chipsep', 'aria-hidden': 'true' }));
    var wrap = h('span', { class: 'needs' });
    var nbtn = h('button', { type: 'button', class: 'chip needs-b', id: 'needsBtn', 'aria-expanded': String(needsOpen), 'aria-controls': 'needsPanel', 'aria-pressed': String(picked.length > 0),
      on: { click: function () { needsOpen = !needsOpen; renderFilters(); var b = $('needsBtn'); if (b) b.focus(); } } },
      ['Needs work' + (picked.length ? ' · ' + picked.length : ''), h('span', { 'aria-hidden': 'true', class: 'needs-c', text: needsOpen ? '▴' : '▾' })]);
    wrap.appendChild(nbtn);
    if (needsOpen) {
      var grp = function (label, list, note) {
        return h('div', { class: 'needs-g', role: 'group', 'aria-label': label }, [h('div', { class: 'needs-h' }, [label, note ? h('span', { class: 'note', text: ' · ' + note }) : null])].concat(list.map(function (f) {
          var x = info(f);
          return h('button', { type: 'button', class: 'needs-i', 'data-f': f, 'aria-pressed': String(x.on), on: { click: act(x.click, f) } }, [
            h('span', { class: 'needs-x', 'aria-hidden': 'true', text: x.on ? '✓' : '' }), h('span', { class: 'needs-t', text: f }), h('span', { class: 'needs-n', text: String(x.n) })]);
        })));
      };
      var panel = h('div', { class: 'needs-p', id: 'needsPanel' }, [
        grp('Google', WORK.filter(function (f) { return /not in Google/.test(f); }), 'pick one'),
        grp('Missing', WORK.filter(isMiss), 'combine as many as you like'),
        h('div', { class: 'needs-f' }, [picked.length ? h('button', { type: 'button', class: 'linkbtn', text: 'Clear these', on: { click: act(function () { missF = []; fieldF = []; if (/not in Google/.test(filter)) filter = 'All'; }) } }) : h('span'),
          h('button', { type: 'button', class: 'btn small', text: 'Done', on: { click: function () { needsOpen = false; renderFilters(); var b = $('needsBtn'); if (b) b.focus(); } } })])
      ]);
      panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') { needsOpen = false; renderFilters(); var b = $('needsBtn'); if (b) b.focus(); } });
      wrap.appendChild(panel);
    }
    box.appendChild(wrap);
    picked.forEach(function (f) {
      var x = info(f);
      box.appendChild(h('span', { class: 'chip needs-on' }, [f + ' · ' + x.n, h('button', { type: 'button', class: 'needs-rm', 'aria-label': 'Remove filter: ' + f, text: '×', on: { click: act(x.click) } })]));
    });
    if (missF.indexOf('Missing info') !== -1) {
      var fr = h('div', { class: 'fieldrow', role: 'group', 'aria-label': 'Missing which field' }, [
        h('span', { class: 'note', text: 'Missing info = missing any of: ' + REQUIRED.map(function (r) { return r[1].toLowerCase(); }).join(', ') + '. Tap fields to narrow it down:' })]);
      var cur = base.filter(function (m) { return chipOk(m.data, m.id); });
      REQUIRED.forEach(function (r) {
        var k = r[0], fon = fieldF.indexOf(k) !== -1;
        var n = fon ? cur.length : cur.filter(function (m) { return missField(m.data, m.id, k); }).length;
        fr.appendChild(h('button', { type: 'button', class: 'chip small gap', 'aria-pressed': String(fon), text: (fon ? '✓ ' : '') + r[1] + ' · ' + n,
          on: { click: function () { setList(function () { fieldF = fon ? fieldF.filter(function (x) { return x !== k; }) : fieldF.concat(k); pageNo = 1; }); } } }));
      });
      box.appendChild(fr);
    }
    var counts = {};
    movies.forEach(function (m) { if (pubOk(m.data, statusF)) langsOf(m.data).forEach(function (l) { counts[l] = (counts[l] || 0) + 1; }); });
    var langs = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); });
    langList().slice().reverse().forEach(function (l) { if (langs.indexOf(l) === -1) langs.unshift(l); });
    renderLangMulti(langs, counts);
    var ys = $('yearSel'), yc = {};
    movies.forEach(function (m) { if (!pubOk(m.data, statusF)) return; var y = yearOf(m.data); yc[y] = (yc[y] || 0) + 1; });
    var years = Object.keys(yc).filter(function (y) { return y !== 'none'; }).sort().reverse();
    if (yearF && !yc[yearF]) yc[yearF] = 0;
    ys.innerHTML = '';
    ys.appendChild(h('option', { value: '', text: 'All years' }));
    years.forEach(function (y) { ys.appendChild(h('option', { value: y, text: y + ' (' + yc[y] + ')', selected: y === yearF })); });
    if (yc.none) ys.appendChild(h('option', { value: 'none', text: 'No release date (' + yc.none + ')', selected: yearF === 'none' }));
    var gs = $('genreSel');
    if (gs) {
      var gc = {}, gnone = 0, bump = function (g) { gc[g] = (gc[g] || 0) + 1; };
      movies.forEach(function (m) {
        if (!pubOk(m.data, statusF)) return;
        var t = String(m.data.genre || '').trim(); if (!t) { gnone++; return; }
        GEN.tops(t).forEach(bump); genreParts(t).forEach(function (g) { if (!GEN.isTop(g)) bump(g); });
      });
      gs.innerHTML = '';
      gs.appendChild(h('option', { value: '', text: 'All genres' }));
      if (gnone || genreF === 'none') gs.appendChild(h('option', { value: 'none', text: 'No genre (' + gnone + ')', selected: genreF === 'none' }));
      genreGroups(function (g) { return g + ' (' + (gc[g] || 0).toLocaleString('en-IN') + ')'; }, function (g) { return !gc[g] && genreF !== g && !GEN.isTop(g); }, genreF).forEach(function (o) { gs.appendChild(o); });
    }
    var es = $('seoSel'), ec = {};
    movies.forEach(function (m) { if (chipOk(m.data, m.id) && passQL(m.data, m.id, true)) { var t = seoTier(m.data, m.id); ec[t] = (ec[t] || 0) + 1; } });
    es.innerHTML = '';
    es.appendChild(h('option', { value: '', text: 'All SEO statuses' }));
    SEO_TIERS.forEach(function (t) { es.appendChild(h('option', { value: t[0], text: t[1] + ' (' + (ec[t[0]] || 0) + ')', selected: t[0] === seoF })); });
    var ss2 = $('starSel'), stc = {};
    movies.forEach(function (m) { if (chipOk(m.data, m.id) && passQL(m.data, m.id, false, false, false, true)) { var t = starTier(m.id); stc[t] = (stc[t] || 0) + 1; } });
    ss2.innerHTML = '';
    ss2.appendChild(h('option', { value: '', text: 'Any star power' }));
    STAR_TIERS.forEach(function (t) { ss2.appendChild(h('option', { value: t[0], text: t[1] + ' (' + (stc[t[0]] || 0) + ')', selected: t[0] === starF })); });
    var ts = $('typeSel'), tc = { '': 0, movies: 0, tv: 0 };
    movies.forEach(function (m) { if (chipOk(m.data, m.id) && passQL(m.data, m.id, false, false, true)) { tc['']++; tc[m.data.section === 'TV shows' ? 'tv' : 'movies']++; } });
    ts.innerHTML = '';
    [['', 'Movies & TV shows'], ['movies', 'Movies'], ['tv', 'TV shows']].forEach(function (o) { ts.appendChild(h('option', { value: o[0], text: o[1] + ' (' + tc[o[0]] + ')', selected: o[0] === typeF })); });
    var st = $('statusSel'), sc = { published: 0, unpublished: 0, all: 0 };
    movies.forEach(function (m) { if (chipOk(m.data, m.id) && passQL(m.data, m.id, false, true)) { sc.all++; sc[m.data.published === false ? 'unpublished' : 'published']++; } });
    st.innerHTML = '';
    Object.keys(STATUS_OPTS).forEach(function (k) { st.appendChild(h('option', { value: k, text: STATUS_OPTS[k] + ' (' + sc[k] + ')', selected: k === statusF })); });
    var ss = $('sortSel'); ss.innerHTML = '';
    [['release', 'desc', 'Newest release first'], ['release', 'asc', 'Oldest release first'], ['title', 'asc', 'Title A–Z'], ['added', 'desc', 'Recently added'], ['updated', 'desc', 'Recently edited'], ['complete', 'asc', 'Least complete first'], ['section', 'asc', 'Section'], ['star', 'desc', 'Highest star power first']].forEach(function (o) {
      ss.appendChild(h('option', { value: o[0] + ':' + o[1], text: o[2], selected: sortKey === o[0] && sortDir === o[1] }));
    });
    if (!ss.value) ss.appendChild(h('option', { value: sortKey + ':' + sortDir, text: SORTS[sortKey] + (sortDir === 'asc' ? ' ↑' : ' ↓'), selected: true }));
  }
  function missingPhotos(d) { return !safeUrl(d.posterUrl) || !safeUrl(d.bannerUrl); }
  // No story on the site: none saved here, and none from the editorial file (content/synopses.json), whose titles
  // the build lists in /synopsis-file-ids.json. Until that list loads, only the saved story counts.
  var synFile = {};
  fetch('/synopsis-file-ids.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : []; }).then(function (ids) {
    (ids || []).forEach(function (id) { synFile[id] = 1; }); if (typeof renderList === 'function' && page === 'titles') renderList();
  }).catch(function () {});
  function missingSynopsis(d, id) { return !String(d.synopsis || '').trim() && !synFile[id]; }
  // No trailer, teaser, promo, clip or interview with a link (songs and episodes don't count).
  function missingTrailer(d) { return !(d.videos || []).some(function (v) { return (v.url || '').trim() && !/^(song|soundtrack|episode)$/i.test((v.kind || '').trim()); }); }
  // Films only: TV shows rarely have songs. Cast: no actor listed (crew such as the director doesn't count).
  function missingSongs(d) { return d.section !== 'TV shows' && !(d.videos || []).some(function (v) { return (v.url || '').trim() && /^(song|soundtrack)$/i.test((v.kind || '').trim()); }); }
  // Missing characters: any of the first 6 actors (not crew, not hosts/judges) has no character name.
  function missingChars(d) {
    var a = (d.cast || []).filter(function (c) { return String(c.name || '').trim() && !CREDIT_CREW.test(c.role || '') && !/^(host|co-host|judge|narrator|guest|presenter)\b/i.test(c.role || ''); }).slice(0, 6);
    return a.some(function (c) { return !String(c.character || '').trim(); });
  }
  function missingCast(d) { return !(d.cast || []).some(function (c) { return String(c.name || '').trim() && !/(director|producer|music|writer|screenplay|composer|cinematograph|editor|lyric|singer)/i.test(c.role || ''); }); }
  // "Now streaming on" (the platform field) is empty. Films still in theatres or not yet out can't have one, so they're left out.
  function missingOttName(d) { return !String(d.platform || '').trim() && d.section !== 'Coming soon' && d.section !== 'In theatres'; }
  function matchSection(d, f, id) { return f === 'All' || (f === 'Missing info' ? missing(d, id).length > 0 : f === 'Missing photos' ? missingPhotos(d) : f === 'Missing posters' ? !safeUrl(d.posterUrl) : f === 'Missing trailers' ? missingTrailer(d) : f === 'Missing songs' ? missingSongs(d) : f === 'Missing interviews' ? !(d.interviews || []).some(function (v) { return (v.url || '').trim(); }) : f === 'Missing cast' ? missingCast(d) : f === 'Missing characters' ? missingChars(d) : f === 'Missing synopsis' ? missingSynopsis(d, id) : f === 'Missing OTT name' ? missingOttName(d) : f === 'No OTT link' ? !safeUrl(d.platformUrl) : f === 'Films not in Google' ? d.section !== 'TV shows' && seoTier(d, id) !== 'good' : f === 'TV not in Google' ? d.section === 'TV shows' && seoTier(d, id) !== 'good' : d.section === f); }
  // Movies or TV shows (any list filter can be combined with it).
  var TYPE_OPTS = { movies: 'Movies', tv: 'TV shows' };
  function typeOk(d, t) { return !t || (t === 'tv' ? d.section === 'TV shows' : d.section !== 'TV shows'); }
  function passQL(d, id, skipSeo, skipStatus, skipType, skipStar) {
    if (!skipStatus && !pubOk(d, statusF)) return false;
    if (!skipType && !typeOk(d, typeF)) return false;
    if (seoF && !skipSeo && seoTier(d, id) !== seoF) return false;
    if (starF && !skipStar && starTier(id) !== starF) return false;
    if (langF) { var lw = langList(); if (!langsOf(d).some(function (l) { return lw.indexOf(l) !== -1; })) return false; }
    if (yearF && yearOf(d) !== yearF) return false;
    if (genreF && !genreOk(d, genreF)) return false;
    var q = query.trim().toLowerCase(); if (!q) return true;
    var hay = [d.title, d.subtitle, d.director, d.platform, slugOf({ data: d, id: '' }), (d.cast || []).map(function (c) { return c.name; }).join(' ')].join(' ').toLowerCase();
    return q.split(/\s+/).every(function (w) { return hay.indexOf(w) !== -1; });
  }
  function visible() {
    var secIdx = {}; SECTIONS.forEach(function (x, i) { secIdx[x] = i; });
    var list = movies.filter(function (m) { return chipOk(m.data, m.id) && passQL(m.data, m.id); });
    var dir = sortDir === 'asc' ? 1 : -1;
    function val(m) {
      var d = m.data;
      if (sortKey === 'title') return (d.title || '').toLowerCase();
      if (sortKey === 'complete') return pct(d, m.id);
      if (sortKey === 'updated') return d.updatedAt || '';
      if (sortKey === 'added') return addedAt(d);
      if (sortKey === 'section') return secIdx[d.section] != null ? secIdx[d.section] : 9;
      if (sortKey === 'star') return starOf(m.id);
      return d.releaseDate || '';
    }
    return list.sort(function (a, b) {
      var x = val(a), y = val(b);
      if (x === '' && y !== '') return 1; if (y === '' && x !== '') return -1; // blanks last
      if (x < y) return -dir; if (x > y) return dir;
      return (a.data.title || '').localeCompare(b.data.title || '');
    });
  }
  // When a title was added: createdAt (set on the first save in Admin) or importedAt (scripted imports). Older hand-added titles have neither.
  function addedAt(d) { return d.createdAt || d.importedAt || ''; }
  // OTT icons for the titles list: the platform plus any Where to watch services (up to 3), as the same logos the site uses.
  var OTT_LOGOS = [
    [/netflix/i, 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278115/spekvxajic0oi9ol4afr.svg'],
    [/prime|amazon/i, 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795280078/ac5gnb40dhij723apdsq.svg'],
    [/hotstar|jiocinema|voot/i, 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278113/zfybbia3pipljitcb1wl.svg'],
    [/sony ?liv/i, 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795278117/vybazqeucxvmpipazla0.svg'],
    [/youtube/i, 'https://res.cloudinary.com/g7mcmxdv/image/upload/f_png,h_96/v1795277562/hbr6zyrvtrw6u2lphsjz.png']
  ];
  function ottIcons(d) {
    var names = [];
    String(d.platform || '').split('/').forEach(function (x) { if (x.trim()) names.push(x.trim()); });
    (d.watch || []).forEach(function (w) { if (w && String(w.platform || '').trim()) names.push(String(w.platform).trim()); });
    names = names.filter(function (n, i) { return names.indexOf(n) === i; }).slice(0, 3);
    if (!names.length) return [h('span', { class: 'note', text: '—' })];
    return names.map(function (n) {
      var hit = OTT_LOGOS.filter(function (x) { return x[0].test(n); })[0];
      if (hit) return h('img', { class: 'ottlogo', src: hit[1], alt: n, title: n, width: 20, height: 20, loading: 'lazy', decoding: 'async' });
      return h('span', { class: 'ottlogo', title: n, 'aria-label': n, style: 'display:inline-block;width:20px;height:20px;line-height:20px;border-radius:4px;text-align:center;font-size:11px;font-weight:700;background:var(--line,#ddd);color:var(--ink,#111);margin-right:3px', text: n.charAt(0).toUpperCase() });
    });
  }
  function fmtAgo(iso) {
    if (!iso) return '—';
    var t = Date.parse(iso); if (isNaN(t)) return '—';
    var d = Math.floor((Date.now() - t) / 86400000);
    if (d <= 0) return 'Today'; if (d === 1) return 'Yesterday'; if (d < 30) return d + ' days ago';
    return fmtDate(iso.slice(0, 10));
  }
  // CSV of the filtered list: title, release year and the title's ID (its database document id, which never changes).
  function downloadList(list) {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var rows = [['Title', 'Release year', 'Title ID']].concat(list.map(function (m) {
      var y = String(m.data.releaseDate || '').slice(0, 4);
      return [m.data.title || '', /^\d{4}$/.test(y) ? y : '', m.id];
    }));
    var csv = '\ufeff' + rows.map(function (r) { return r.map(q).join(','); }).join('\r\n') + '\r\n';
    var parts = [filter !== 'All' ? SEC_SLUG[filter] : (missF.length ? '' : 'all-titles')].concat(missF.map(function (f) { return SEC_SLUG[f]; }), fieldF.length && missF.indexOf('Missing info') !== -1 ? ['no-' + fieldF.join('-')] : [], [statusF !== 'published' ? statusF : '', langF, yearF, seoF, starF ? 'star-' + starF : '', query ? 'search' : '']).filter(Boolean).map(function (x) { return String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-'); });
    var a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: 'moodnflix-' + parts.join('-') + '-' + new Date().toISOString().slice(0, 10) + '.csv' });
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    setStatus('Downloaded ' + list.length + ' title' + (list.length === 1 ? '' : 's') + '.');
  }
  // ---------- multi-select on the Titles list ----------
  // selIds holds the ticked title ids. It survives paging and filter changes, and is cleared after an action.
  var selIds = {}, bulkBusy = false;
  function selectionBar(vis) {
    var byId = {}; movies.forEach(function (m) { byId[m.id] = m; });
    var ids = Object.keys(selIds).filter(function (id) { return byId[id]; });
    selIds = {}; ids.forEach(function (id) { selIds[id] = true; });
    var visIds = vis.map(function (m) { return m.id; }), allVis = visIds.length && visIds.every(function (id) { return selIds[id]; });
    var bar = h('div', { class: 'selbar', role: 'region', 'aria-label': 'Selected titles', style: 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px' });
    var selectAll = function () { return h('button', { type: 'button', class: 'btn small', text: 'Select all ' + visIds.length.toLocaleString('en-IN') + ' in this list',
      on: { click: function () { visIds.forEach(function (id) { selIds[id] = true; }); renderList(); } } }); };
    if (!ids.length) {
      bar.appendChild(h('span', { class: 'note', text: 'Tick titles to act on several at once.' }));
      if (visIds.length) bar.appendChild(selectAll());
      return bar;
    }
    var sel = ids.map(function (id) { return byId[id]; }), n = function (x) { return x.toLocaleString('en-IN'); };
    var nUnpub = sel.filter(function (m) { return m.data.published === false; }).length, nPub = sel.length - nUnpub;
    bar.appendChild(h('b', { text: n(sel.length) + ' selected' }));
    // 1. Publish / Unpublish
    bar.appendChild(h('button', { type: 'button', class: 'btn small primary', disabled: bulkBusy || !nUnpub, title: nUnpub ? '' : 'Every selected title is already published',
      text: nUnpub ? 'Publish ' + n(nUnpub) + (nUnpub === sel.length ? '' : ' unpublished') : 'All published', on: { click: function () { bulkPublish(ids, true); } } }));
    bar.appendChild(h('button', { type: 'button', class: 'btn small', disabled: bulkBusy || !nPub, title: nPub ? '' : 'Every selected title is already unpublished',
      text: nPub ? 'Unpublish ' + n(nPub) + (nPub === sel.length ? '' : ' published') : 'All unpublished', on: { click: function () { bulkPublish(ids, false); } } }));
    // 2. Released in
    var riSel = h('select', { class: 'in', 'aria-label': 'Set Released in for the selected titles', style: 'width:auto;padding:4px 8px', disabled: bulkBusy },
      [h('option', { value: '', text: 'Set Released in…' })].concat(RELEASED_IN.map(function (o) { return h('option', { value: o, text: o }); })));
    riSel.addEventListener('change', function () { var v = riSel.value; riSel.value = ''; if (v) bulkReleasedIn(ids, v); });
    bar.appendChild(riSel);
    // 2b. Add a genre (top or finer) to every selected title
    var gnSel = h('select', { class: 'in', 'aria-label': 'Add a genre to the selected titles', style: 'width:auto;padding:4px 8px', disabled: bulkBusy },
      [h('option', { value: '', text: 'Add genre…' })].concat(genreGroups(function (g) { return g; })));
    gnSel.addEventListener('change', function () { var v = gnSel.value; gnSel.value = ''; if (v) bulkGenre(ids, v); });
    bar.appendChild(gnSel);
    // 3. Find trailers / songs for the selection only
    bar.appendChild(h('button', { type: 'button', class: 'btn small', disabled: bulkBusy, title: 'Search YouTube for an official trailer for selected titles that have none', text: '🔎 Find trailers', on: { click: function () { findTrailers(sel); } } }));
    bar.appendChild(h('button', { type: 'button', class: 'btn small', disabled: bulkBusy, title: 'Find songs on official music-label channels for selected films that have none', text: '♪ Find songs', on: { click: function () { findSongs(sel); } } }));
    bar.appendChild(h('button', { type: 'button', class: 'btn small', disabled: bulkBusy, title: 'Find which streaming service has it, from each film’s Wikipedia page, for selected titles missing the service name or its link', text: '📺 Find OTT', on: { click: function () { findOtt(sel); } } }));
    // 4. Download
    bar.appendChild(h('button', { type: 'button', class: 'btn small', text: '⬇ Download selected', on: { click: function () { downloadList(sel); } } }));
    if (!allVis && visIds.length) bar.appendChild(selectAll());
    bar.appendChild(h('button', { type: 'button', class: 'btn small', disabled: bulkBusy, text: 'Clear selection', on: { click: function () { selIds = {}; renderList(); } } }));
    return bar;
  }
  // Writes one change to many titles in batches of 25, then reports. Titles that fail stay selected.
  function bulkWrite(list, up, verb) {
    bulkBusy = true; renderList();
    var done = 0, failed = [], i = 0, n = function (x) { return x.toLocaleString('en-IN'); };
    (function next() {
      if (i >= list.length) {
        bulkBusy = false;
        list.forEach(function (m) { if (failed.indexOf(m) === -1) delete selIds[m.id]; else selIds[m.id] = true; });
        setStatus(verb + ' ' + n(done) + ' title' + (done === 1 ? '' : 's') + '.' + (failed.length ? ' ' + n(failed.length) + ' couldn’t be changed and are still selected.' : ''));
        renderList(); return;
      }
      var chunk = list.slice(i, i + 25); i += 25;
      Promise.all(chunk.map(function (m) {
        return db.doc('movies/' + m.id).update(up(m)).then(function () { done++; }).catch(function () { failed.push(m); });
      })).then(function () { setStatus(verb + '… ' + n(done) + ' of ' + n(list.length)); next(); });
    })();
  }
  function namesOf(list) {
    return list.slice(0, 3).map(function (m) { return '“' + (m.data.title || 'Untitled') + '”'; }).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3).toLocaleString('en-IN') + ' more' : '');
  }
  function bulkPublish(ids, on) {
    if (bulkBusy) return;
    var byId = {}; movies.forEach(function (m) { byId[m.id] = m; });
    var todo = ids.map(function (id) { return byId[id]; }).filter(function (m) { return m && (on ? m.data.published === false : m.data.published !== false); });
    if (!todo.length) return;
    var cnt = todo.length.toLocaleString('en-IN') + ' title' + (todo.length === 1 ? '' : 's');
    askConfirm((on ? 'Publish ' : 'Unpublish ') + cnt + '?', namesOf(todo) + (on ? ' will show on the site, in lists and in search. Google sees them at the next deploy.' : ' will be hidden from visitors. Their pages leave Google at the next deploy.'),
      on ? 'Publish' : 'Unpublish', !on).then(function (yes) {
      if (yes) bulkWrite(todo, function () { return { published: on, updatedAt: new Date().toISOString() }; }, on ? 'Published' : 'Unpublished');
    });
  }
  // Adds genre g to each selected title that doesn't have it, after its current genres (so the main genre stays first).
  // Not a content change, so updatedAt is left alone.
  function bulkGenre(ids, g) {
    if (bulkBusy) return;
    var byId = {}; movies.forEach(function (m) { byId[m.id] = m; });
    var sel = ids.map(function (id) { return byId[id]; }).filter(Boolean);
    var todo = sel.filter(function (m) { return genreParts(m.data.genre).indexOf(g) === -1 && GEN.parts(m.data.genre).map(function (p) { return p.toLowerCase(); }).indexOf(g.toLowerCase()) === -1; });
    if (!todo.length) { setStatus('Every selected title already has ' + g + '.'); return; }
    var full = todo.filter(function (m) { return GEN.parts(m.data.genre).length >= GENRE_MAX; });
    var top = GEN.isTop(g) ? '' : (GEN.parents(g).length ? ' They’ll also show in Browse under ' + GEN.parents(g).join(' and ') + '.' : ' It isn’t under a top genre, so it won’t put them on a genre page.');
    var skipped = sel.length - todo.length;
    askConfirm('Add ' + g + ' to ' + todo.length.toLocaleString('en-IN') + ' title' + (todo.length === 1 ? '' : 's') + '?',
      namesOf(todo) + ' get “' + g + '” after their current genres.' + top + (skipped ? ' ' + skipped.toLocaleString('en-IN') + ' already have it.' : '') +
      (full.length ? ' ' + full.length.toLocaleString('en-IN') + ' will have more than ' + GENRE_MAX + ' genres.' : ''), 'Add ' + g).then(function (yes) {
      if (yes) bulkWrite(todo, function (m) { var cur = String(m.data.genre || '').trim(); return { genre: cur ? cur + ', ' + g : g }; }, 'Added ' + g + ' to');
    });
  }
  function bulkReleasedIn(ids, v) {
    if (bulkBusy) return;
    var byId = {}; movies.forEach(function (m) { byId[m.id] = m; });
    var todo = ids.map(function (id) { return byId[id]; }).filter(function (m) { return m && m.data.releasedIn !== v; });
    if (!todo.length) { setStatus('Every selected title is already set to ' + v + '.'); return; }
    askConfirm('Set ' + todo.length.toLocaleString('en-IN') + ' title' + (todo.length === 1 ? '' : 's') + ' to ' + v + '?', namesOf(todo) + ' will be marked “Released in: ' + v + '”.', 'Set ' + v).then(function (yes) {
      if (yes) bulkWrite(todo, function () { return { releasedIn: v }; }, 'Set ' + v + ' on');
    });
  }

  function renderList() {
    if (/not in Google/.test(filter)) loadSeoVotes();
    if (seoF) loadSeoVotes();
    var tc = $('titleCount'); if (tc) tc.textContent = movies.length ? String(movies.length) : '';
    if (page !== 'titles') return;
    renderOttQueue();
    var qi = $('q'); if (qi && document.activeElement !== qi) qi.value = query;
    renderFilters();
    var table = $('list'), pager = $('pager'), sum = $('tsum');
    table.innerHTML = ''; pager.innerHTML = '';
    var vis = visible(), total = vis.length, pages = Math.max(1, Math.ceil(total / PAGE));
    if (pageNo > pages) pageNo = pages;
    writeListState();
    var from = (pageNo - 1) * PAGE, slice = vis.slice(from, from + PAGE);
    sum.textContent = !movies.length ? '' : total ? 'Showing ' + (from + 1) + '–' + (from + slice.length) + ' of ' + total + (total !== movies.length ? ' (filtered from ' + movies.length + ' titles)' : '') : '';
    $('list').parentNode.hidden = !total;
    if (statusF === 'published' && query.trim()) {
      var hid = movies.filter(function (m) { return m.data.published === false && chipOk(m.data, m.id) && passQL(m.data, m.id, false, true); }).length;
      if (hid) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:12px', text: hid + ' unpublished match' + (hid === 1 ? '' : 'es') + ' — show them',
        on: { click: function () { setList(function () { statusF = 'all'; pageNo = 1; }); } } }));
    }
    if (total) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:12px', title: 'Every title in this filtered list, not only this page',
      text: '⬇ Download list (' + total + ')', on: { click: function () { downloadList(vis); } } }));
    if (total && canWrite) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:8px', title: 'Every title with YouTube videos: fills missing lengths, and singers for songs', text: '▶ Fill video lengths & singers', on: { click: fillYtAll } }));
    if (canWrite && movies.length) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:8px', title: 'Every video on the site (songs, trailers, teasers…): its upload date from YouTube', text: '📅 YouTube dates', on: { click: ytDates } }));
    if (canWrite) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:8px', title: 'Update box office figures for many films from a CSV file', text: '⬆ Import box office CSV', on: { click: importBoCsv } }));
    if (total && canWrite) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:8px', title: 'Search YouTube for an official trailer for titles in this list that have none', text: '🔎 Find trailers', on: { click: function () { findTrailers(vis); } } }));
    if (total && canWrite) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:8px', title: 'Find songs on official music-label channels for films in this list that have none', text: '♪ Find songs', on: { click: function () { findSongs(vis); } } }));
    if (total && canWrite) sum.appendChild(h('button', { type: 'button', class: 'btn small', style: 'margin-left:8px', title: 'Find which streaming service has it, from each film’s Wikipedia page, for titles in this list missing the service name or its link', text: '📺 Find OTT', on: { click: function () { findOtt(vis); } } }));
    if (!movies.length) { sum.appendChild(h('div', { class: 'empty', text: moviesLoaded ? 'No titles yet. Use + Add title to create one.' : 'Loading titles…' })); return; }
    if (!total) {
      sum.appendChild(h('div', { class: 'empty' }, ['No titles match. ', h('button', { type: 'button', class: 'btn small', text: 'Clear filters', on: { click: function () { setList(function () { query = ''; langF = ''; yearF = ''; genreF = ''; seoF = ''; starF = ''; typeF = ''; statusF = 'published'; filter = 'All'; missF = []; fieldF = []; pageNo = 1; }); } } })]));
      return;
    }
    function th(key, label, cls) {
      var st = sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : null;
      return h('th', { class: cls || '', scope: 'col', 'aria-sort': st }, key ? [h('button', { type: 'button', text: label, on: { click: function () {
        setList(function () { if (sortKey === key) sortDir = sortDir === 'asc' ? 'desc' : 'asc'; else { sortKey = key; sortDir = defaultDir(key); } pageNo = 1; });
      } } })] : [label ? h('span', { class: 'sr', text: label }) : null]);
    }
    // Multi-select: tick titles (across pages and filters), then act on all of them at once.
    if (canWrite) sum.appendChild(selectionBar(vis));
    var pageIds = slice.map(function (m) { return m.id; }), nOnPage = pageIds.filter(function (id) { return selIds[id]; }).length;
    var allBox = h('input', { type: 'checkbox', 'aria-label': 'Select all titles on this page', checked: nOnPage === pageIds.length && pageIds.length > 0 });
    allBox.indeterminate = nOnPage > 0 && nOnPage < pageIds.length;
    allBox.addEventListener('change', function () { var on = allBox.checked; pageIds.forEach(function (id) { if (on) selIds[id] = true; else delete selIds[id]; }); renderList(); });
    table.appendChild(h('thead', {}, [h('tr', {}, [
      canWrite ? h('th', { class: 'selc', scope: 'col', style: 'width:34px' }, [allBox]) : null,
      th(null, 'Poster', 'pc'), th('title', 'Title'), th('section', 'Section', 'c-sec'), th('release', 'Release'), h('th', { scope: 'col', class: 'c-lang', text: 'Language' }), th('added', 'Added', 'nw'), h('th', { scope: 'col', class: 'c-ott', text: 'OTT' }), th('complete', 'Info filled', 'c-cpl')
    ])]));
    var tb = h('tbody');
    slice.forEach(function (m) {
      var d = m.data, p = pct(d, m.id), href = titleHref(m), poster = safeUrl(d.posterUrl), miss = missing(d, m.id);
      var box = canWrite ? h('input', { type: 'checkbox', 'aria-label': 'Select ' + (d.title || 'title'), checked: !!selIds[m.id] }) : null;
      if (box) box.addEventListener('change', function () { if (box.checked) selIds[m.id] = true; else delete selIds[m.id]; renderList(); });
      var tr = h('tr', { class: (d.published === false ? 'unpubrow' : '') + (selIds[m.id] ? ' selrow' : '') }, [
        box ? h('td', { class: 'selc', style: 'width:34px' }, [box]) : null,
        h('td', { class: 'pc' }, [poster ? h('img', { src: poster, alt: '', loading: 'lazy', decoding: 'async' }) : h('span')]),
        h('td', { class: 'tc' }, [
          h('a', { class: 'tt', href: href, text: d.title || 'Untitled' }),
          isFeatured(m.id) ? h('span', { class: 'star', title: 'On the home banner', text: ' ★' }) : null,
          d.published === false ? h('span', { class: 'unpub', title: 'Visitors can’t see this title', text: 'Not published' }) : null,
          h('div', { class: 'ts', text: [(d.section === 'On OTT' || d.section === 'TV shows') && d.platform ? d.platform : '', d.director ? 'Dir. ' + d.director : '', pathBase(d) + slugOf(m), sortKey === 'added' ? (addedAt(d) ? 'Added ' + fmtAgo(addedAt(d)).replace(/^(Today|Yesterday)$/, function (x) { return x.toLowerCase(); }) : 'Date added not known') : ''].filter(Boolean).join(' · ') }),
          missF.indexOf('Missing info') !== -1 && miss.length ? h('div', { class: 'ts', style: 'color:var(--warn,#b45309)', text: 'Missing: ' + miss.map(function (r) { return r[1].toLowerCase(); }).join(', ') }) : null,
          missF.indexOf('Missing photos') !== -1 && missF.indexOf('Missing info') === -1 ? h('div', { class: 'ts', style: 'color:var(--warn,#b45309)', text: 'Missing: ' + [safeUrl(d.posterUrl) ? '' : 'poster', safeUrl(d.bannerUrl) ? '' : 'banner'].filter(Boolean).join(' and ') }) : null
        ]),
        h('td', { class: 'c-sec' }, [h('span', { class: 'sec', text: d.section || '—' })]),
        h('td', { class: 'nw', text: fmtDate(d.releaseDate) }),
        h('td', { class: 'nw c-lang', text: langsOf(d).slice(0, 2).join(', ') + (langsOf(d).length > 2 ? ' +' + (langsOf(d).length - 2) : '') || '—' }),
        h('td', { class: 'nw', text: addedAt(d) ? fmtDate(addedAt(d)) : '—' }),
        h('td', { class: 'c-ott' }, ottIcons(d)),
        h('td', { class: 'c-cpl' }, [h('span', { class: 'cpl', title: miss.length ? 'Missing: ' + miss.map(function (r) { return r[1]; }).join(', ') : 'All key fields filled' }, [
          h('span', { class: 'bar', 'aria-hidden': 'true' }, [h('span', { style: 'width:' + p + '%' })]), p + '%'])])
      ]);
      tr.addEventListener('click', function (e) { if (e.target.closest('a') || e.target.closest('.selc')) return; go(href); });
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    if (pages > 1) {
      function pbtn(n, label, dis) {
        return h('button', { type: 'button', class: 'chip', text: label || String(n), disabled: dis, 'aria-current': n === pageNo && !label ? 'page' : null, 'aria-label': label ? null : 'Page ' + n,
          on: { click: function () { setList(function () { pageNo = n; }); window.scrollTo({ top: 0 }); } } });
      }
      pager.appendChild(pbtn(pageNo - 1, '← Prev', pageNo === 1));
      var shown = {}; [1, 2, pageNo - 1, pageNo, pageNo + 1, pages - 1, pages].forEach(function (n) { if (n >= 1 && n <= pages) shown[n] = 1; });
      var last = 0;
      Object.keys(shown).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
        if (n - last > 1) pager.appendChild(h('span', { class: 'gap', text: '…' }));
        pager.appendChild(pbtn(n)); last = n;
      });
      pager.appendChild(pbtn(pageNo + 1, 'Next →', pageNo === pages));
    }
  }

  // ---------- Banner crops review (/admin/banner-crops) ----------
  // Every movie and TV series with a banner as a phone card, the ones on a banner slide first (home, Movies, TV Shows), then
  // the newest releases. Tap one to set or change its Banner crop. Each point saves straight away on the title.
  var crMode = false, crQ = '', crKind = 'all', crState = 'all', crN = 60;
  function renderBannerCrops() {
    var main = $('main'); main.innerHTML = '';
    var onBanner = {}; featured.forEach(function (id) { onBanner[id] = 'Home banner'; });
    Object.keys(PB).forEach(function (k) { (PB[k].items || []).forEach(function (id) { if (!onBanner[id]) onBanner[id] = PB[k].name; }); });
    var all = movies.filter(function (m) { return m.data && safeUrl(m.data.bannerUrl); });
    var isTv = function (m) { return m.data.section === 'TV shows'; };
    var nManual = all.filter(function (m) { return focusOf(m.data); }).length;
    var search = h('input', { type: 'search', placeholder: 'Search a title', value: crQ, style: 'max-width:260px', 'aria-label': 'Search a title' });
    var grid = h('div', { style: 'display:flex;flex-wrap:wrap;gap:16px 12px;margin-top:14px' });
    var chipRow = function (opts, cur, set) { return h('span', { class: 'chips', style: 'display:inline-flex;gap:6px' }, opts.map(function (o) {
      return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(cur === o[0]), text: o[1], on: { click: function () { set(o[0]); crN = 60; renderBannerCrops(); } } }); })); };
    var draw = function () {
      grid.innerHTML = '';
      var q = crQ.trim().toLowerCase();
      var list = all.filter(function (m) {
        if (crKind === 'movies' && isTv(m)) return false; if (crKind === 'tv' && !isTv(m)) return false;
        var f = !!focusOf(m.data); if (crState === 'auto' && f) return false; if (crState === 'manual' && !f) return false;
        return !q || String(m.data.title || '').toLowerCase().indexOf(q) !== -1;
      }).sort(function (a, b) {
        var oa = onBanner[a.id] ? 0 : 1, ob = onBanner[b.id] ? 0 : 1; if (oa !== ob) return oa - ob;
        return String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || ''));
      });
      if (!list.length) { grid.appendChild(h('div', { class: 'empty', style: 'padding:24px', text: moviesLoaded ? 'No titles match.' : 'Loading…' })); return; }
      list.slice(0, crN).forEach(function (m) {
        var d = m.data, f = focusOf(d), open = crOpenId === m.id;
        grid.appendChild(h('button', { type: 'button', title: d.title, 'aria-expanded': String(open), style: 'display:flex;flex-direction:column;gap:4px;align-items:flex-start;background:none;border:0;padding:0;cursor:pointer;color:inherit;width:120px;text-align:left' + (open ? ';outline:2px solid var(--accent);outline-offset:4px;border-radius:10px' : ''),
          on: { click: function () { crOpenId = open ? '' : m.id; draw(); if (!open) { var ed = grid.querySelector('[data-cropfor]'); if (ed) ed.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } } } }, [
          phonePreview(cropPicFor(d, 'banner'), f, 120),
          h('span', { style: 'font-size:12px;font-weight:600;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: d.title }),
          h('span', { style: 'font-size:11px;color:var(--muted)', text: (isTv(m) ? 'TV series' : 'Movie') + (d.releaseDate ? ' · ' + String(d.releaseDate).slice(0, 4) : '') }),
          h('span', { style: 'font-size:11px;color:' + (f ? 'var(--accent)' : 'var(--muted)'), text: (f ? 'Manual' : 'Automatic') + (onBanner[m.id] ? ' · ' + onBanner[m.id] : '') })
        ]));
        if (open) { var ed = cropEditor(m, 'banner', function () { crOpenId = ''; draw(); }); ed.setAttribute('data-cropfor', m.id); grid.appendChild(ed); }
      });
      if (list.length > crN) grid.appendChild(h('div', { style: 'flex-basis:100%' }, [h('button', { type: 'button', class: 'btn', text: 'Show more (' + (list.length - crN) + ' left)', on: { click: function () { crN += 120; draw(); } } })]));
    };
    var crT = 0;
    search.addEventListener('input', function () { clearTimeout(crT); crT = setTimeout(function () { crQ = search.value; crN = 60; draw(); }, 200); });
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [
        h('div', {}, [h('div', { class: 'sub', text: 'Movies and TV series' }), h('h1', { text: 'Banner crops' })]),
        h('div', { class: 'sub', text: all.length.toLocaleString('en-IN') + ' with a banner · ' + nManual + ' set by hand' })
      ]),
      h('div', { class: 'note', text: 'How each banner is cut on a phone. Tap one to choose what stays in view; the same point is used on phones and on the desktop banner and title page. Titles on a banner slide come first, then the newest releases.' }),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px' }, [search,
        chipRow([['all', 'All'], ['movies', 'Movies'], ['tv', 'TV series']], crKind, function (v) { crKind = v; }),
        chipRow([['all', 'Any crop'], ['auto', 'Automatic'], ['manual', 'Set by hand']], crState, function (v) { crState = v; })]),
      grid
    ]));
    draw();
  }
  var crOpenId = '';
  // ---------- pages: /admin/titles, /admin/titles/<slug>, /admin/titles/new, /admin/people, /admin/home-banner ----------
  function titleHref(m) { return '/admin/titles/' + slugOf(m); }
  function findBySlug(k) {
    return movies.find(function (m) { return m.id === k || slugOf(m) === k; }) ||
      movies.find(function (m) { return (m.data.slugHistory || []).indexOf(k) !== -1; }) || null;
  }
  var PAGE_GROUP = { titles: 'titles', ottdates: 'titles', crops: 'titles', awards: 'titles', videos: 'titles', people: 'people', popular: 'people', banner: 'home', moviesbanner: 'home', tvbanner: 'home', rows: 'home', buttons: 'home', genres: 'home',
    news: 'writing', blog: 'writing', lists: 'writing', messages: 'messages', questions: 'messages', notices: 'notices' }, LAST_IN_GROUP = {};
  // Writing tab: drafts waiting across News, Blog and Lists.
  function writeCountEl() {
    var el = $('writeCount'); if (!el) return;
    var d = newsDocs.filter(function (x) { return x.data.status !== 'published'; }).length;
    el.textContent = newsLoaded && d ? d + ' draft' + (d === 1 ? '' : 's') : '';
  }
  function showPage() {
    $('titlesPage').hidden = page !== 'titles';
    $('editPage').hidden = page === 'titles';
    // Five sections in the top bar; the section you're in shows its own pages in a second row. A section's tab goes
    // back to the page you last used in it.
    var sub = page === 'title' ? 'titles' : page === 'person' ? 'people' : page, grp = PAGE_GROUP[sub] || 'titles';
    LAST_IN_GROUP[grp] = location.pathname;
    document.querySelectorAll('.atabs a[data-g]').forEach(function (a) {
      var g = a.getAttribute('data-g'), on = g === grp;
      a.setAttribute('aria-current', on ? 'page' : 'false');
      if (LAST_IN_GROUP[g] && g !== 'titles') a.setAttribute('href', LAST_IN_GROUP[g].replace(/^(\/admin\/(?:people|lists|news|blog))\/.+$/, '$1'));
    });
    document.querySelectorAll('#asub .asubg').forEach(function (d) { d.hidden = d.getAttribute('data-g') !== grp; });
    var asub = $('asub'); if (asub) asub.hidden = !document.querySelector('#asub .asubg:not([hidden])');
    document.querySelectorAll('#asub a[data-p]').forEach(function (a) { a.setAttribute('aria-current', a.getAttribute('data-p') === sub && (!a.getAttribute('data-v') || a.getAttribute('data-v') === vlMode) ? 'page' : 'false'); });
    var names = { titles: 'All titles', title: (draft && draft.title) || 'Edit title', people: 'Cast & crew', lists: 'Lists', person: (pe && pe.d.name ? pe.d.name : 'Edit person'), popular: 'Popular cast', banner: 'Home banner', tvbanner: 'TV Shows banner', moviesbanner: 'Movies banner', rows: 'Categories', buttons: 'Buttons', genres: 'Genres', crops: 'Banner crops', messages: 'Messages', questions: 'Questions', notices: 'Notifications', news: 'News', blog: 'Blog', ottdates: 'OTT dates', awards: 'Awards', videos: (VL[vlMode] || ['Videos'])[0] };
    document.title = names[page] + ' · Admin · MoodnFlix';
  }
  function resolveTitle() {
    if (page !== 'title' || !wantSlug) return;
    if (wantSlug === 'new') { if (currentId !== '__new__') { currentId = '__new__'; draft = pendingDraft || blank(); pendingDraft = null; setDirty(true); } return; }
    var m = findBySlug(wantSlug);
    if (m) {
      if (m.id !== currentId) select(m.id);
      if (location.pathname !== titleHref(m)) history.replaceState(null, '', titleHref(m));
    } else if (movies.length || moviesLoaded) { currentId = null; draft = null; }
  }
  function route(sub) {
    var parts = String(sub || '').split('/').filter(Boolean);
    featuredMode = false; pbMode = null; odMode = false; awMode = false; peopleMode = false; personEdMode = false; listsMode = false; popularMode = false; rowsMode = false; btnMode = false; genMode = false; vlMode = ''; crMode = false; msgMode = false; qaMode = false; ntMode = false; newsMode = false; wantSlug = null;
    if (parts[0] === 'people' && parts[1]) { page = 'person'; personEdMode = true; var pk = personKey(decodeURIComponent(parts[1])); if (pk !== peWant) pe = null; peWant = pk; }
    else if (parts[0] === 'people') { page = 'people'; peopleMode = true; }
    else if (parts[0] === 'lists') { page = 'lists'; listsMode = true; var lw = (parts[1] || '').replace(/[^A-Za-z0-9-]/g, ''); if (lw !== lsWant) { lsEd = null; lsDirty = false; } lsWant = lw; }
    else if (parts[0] === 'popular') { page = 'popular'; popularMode = true; }
    else if (parts[0] === 'home-banner') { page = 'banner'; featuredMode = true; }
    else if (parts[0] === 'tv-banner') { page = 'tvbanner'; pbMode = 'tv'; }
    else if (parts[0] === 'movies-banner') { page = 'moviesbanner'; pbMode = 'movies'; }
    else if (parts[0] === 'home-rows' || parts[0] === 'categories') { page = 'rows'; rowsMode = true; }
    else if (parts[0] === 'buttons') { page = 'buttons'; btnMode = true; }
    else if (parts[0] === 'genres') { page = 'genres'; genMode = true; }
    else if (parts[0] === 'ott-dates') { page = 'ottdates'; odMode = true; }
    else if (parts[0] === 'banner-crops') { page = 'crops'; crMode = true; }
    else if (parts[0] === 'awards') { page = 'awards'; awMode = true; }
    else if (VL[parts[0]]) { page = 'videos'; vlMode = parts[0]; vlQ = ''; vlLang = ''; vlIssue = ''; vlN = 100; }
    else if (parts[0] === 'messages') { page = 'messages'; msgMode = true; }
    else if (parts[0] === 'questions') { page = 'questions'; qaMode = true; }
    else if (parts[0] === 'notifications') { page = 'notices'; ntMode = true; }
    else if (parts[0] === 'news' || parts[0] === 'blog') { if (newsKind !== parts[0]) { newsEd = null; newsDirty = false; } newsKind = parts[0]; page = parts[0]; newsMode = true; newsWant = (parts[1] || '').replace(/[^A-Za-z0-9-]/g, ''); if (newsWant !== (newsEd && (newsEd.id || 'new'))) { newsEd = null; newsDirty = false; } }
    else if (parts[0] === 'titles' && parts[1]) { page = 'title'; wantSlug = parts[1].toLowerCase(); }
    else { page = 'titles'; readListState(); }
    if (page !== 'title') { if (currentId === '__new__' || !dirty) { currentId = null; draft = null; setDirty(false); } }
    if (page === 'titles') navIds = null;
    resolveTitle();
    showPage();
    if (page === 'titles') renderList(); else renderEditor();
    if (page === 'title' && wantSlug === 'new') { var t = $('f_title'); if (t) t.focus(); }
  }
  function canLeave(nextPath) {
    if ((page === 'news' || page === 'blog') && newsDirty && nextPath !== location.pathname) {
      if (leaveAsking) return false;
      var to = nextPath || (location.pathname + location.search); leaveAsking = true;
      askConfirm('Leave without saving?', 'You have unsaved changes to this ' + NK[newsKind].one + '.', 'Discard changes', true).then(function (yes) {
        leaveAsking = false; if (!yes) return;
        newsDirty = false; newsEd = null; history.pushState(null, '', to); window.dispatchEvent(new PopStateEvent('popstate'));
      });
      return false;
    }
    if (page === 'lists' && lsDirty && nextPath !== location.pathname) {
      if (leaveAsking) return false;
      var lto = nextPath || (location.pathname + location.search); leaveAsking = true;
      askConfirm('Leave without saving?', 'You have unsaved changes to this list.', 'Discard changes', true).then(function (yes) {
        leaveAsking = false; if (!yes) return;
        lsDirty = false; lsEd = null; history.pushState(null, '', lto); window.dispatchEvent(new PopStateEvent('popstate'));
      });
      return false;
    }
    if (page === 'person' && pe && pe.dirty && nextPath !== location.pathname) {
      if (leaveAsking) return false;
      var pto = nextPath || (location.pathname + location.search); leaveAsking = true;
      askConfirm('Leave without saving?', 'You have unsaved changes to ' + (pe.d.name || 'this person') + '.', 'Discard changes', true).then(function (yes) {
        leaveAsking = false; if (!yes) return;
        pe = null; history.pushState(null, '', pto); window.dispatchEvent(new PopStateEvent('popstate'));
      });
      return false;
    }
    if (!dirty || page !== 'title') return true;
    if (nextPath && nextPath === location.pathname) return true;
    var target = nextPath || (location.pathname + location.search);
    if (leaveAsking) return false;
    leaveAsking = true;
    askConfirm('Leave without saving?', 'You have unsaved changes to ' + ((draft && draft.title) || 'this title') + '.', 'Discard changes', true).then(function (yes) {
      leaveAsking = false;
      if (!yes) return;
      var m = movies.find(function (x) { return x.id === currentId; });
      draft = m ? clone(m.data) : null; if (!m) currentId = null; setDirty(false);
      history.pushState(null, '', target); window.dispatchEvent(new PopStateEvent('popstate'));
    });
    return false;
  }
  var leaveAsking = false;
  function select(id) {
    currentId = id; linkAuto = null; pendingSwitch = null; remoteChanged = false; confirmDelete = false;
    var m = movies.find(function (x) { return x.id === id; });
    draft = m ? clone(m.data) : null;
    setDirty(false);
    if (page === 'title') { showPage(); renderEditor(); }
  }
  function setDirty(v) {
    dirty = v;
    var bar = $('savebar');
    bar.hidden = !(v || saving);
    $('saveBtn').disabled = !v || saving || !canWrite;
    $('saveMsg').innerHTML = '';
    $('saveMsg').appendChild(document.createTextNode(saving ? 'Saving…' : 'Unsaved changes to '));
    if (!saving) $('saveMsg').appendChild(h('b', { text: (draft && draft.title) || 'this title' }));
  }
  function touch() { if (!dirty) setDirty(true); }

  // ---------- genre picker ----------
  // A fixed list so a typo can't create a new genre. Stored as "Crime, Thriller" (main genre first), which the
  // site's genre pages already read (app/main.js genreTags, scripts/build.mjs GENRE_RULES).
  var GENRE_LIST = GEN.ALL;
  var GENRE_MAX = 6;
  // Old free-text labels → list entries ("Romantic drama" → Romance, Drama). Used only to pre-select the picker.
  var GENRE_WORDS = [[/^rom-?com|^romantic comedy/, 'Romantic comedy'], [/^black comedy|^dark comedy/, 'Black comedy'], [/^horror comedy|^comedy horror/, 'Horror comedy'],
    [/coming-of-age/, 'Coming-of-age'], [/roman/, 'Romance'], [/biograph|biopic/, 'Biopic'], [/science|sci-fi/, 'Sci-fi'], [/sport/, 'Sports'], [/histor/, 'Historical'],
    [/animat/, 'Animated'], [/courtroom|legal/, 'Legal'], [/child/, "Children's"], [/music/, 'Musical'], [/myth/, 'Mythological'], [/epic/, 'Historical']];
  function genreParts(s) {
    var out = [];
    String(s || '').split(/[,/;]/).forEach(function (p) {
      p = p.trim().toLowerCase(); if (!p) return;
      var exact = GENRE_LIST.filter(function (g) { return g.toLowerCase() === p; })[0];
      var add = function (g) { if (g && out.indexOf(g) === -1) out.push(g); };
      if (exact) return add(exact);
      for (var i = 0; i < GENRE_WORDS.length; i++) if (GENRE_WORDS[i][0].test(p) && GENRE_WORDS[i][1].indexOf(' ') !== -1) { add(GENRE_WORDS[i][1]); return; }
      p.split(/\s+/).forEach(function (w) {
        var hit = GENRE_LIST.filter(function (g) { return g.toLowerCase() === w; })[0];
        if (!hit) for (var j = 0; j < GENRE_WORDS.length; j++) if (GENRE_WORDS[j][0].test(w)) { hit = GENRE_WORDS[j][1]; break; }
        add(hit);
      });
    });
    return out;
  }
  // The site's browse (top) genres a value appears under.
  function browseGenres(s) { return GEN.tops(s); }
  function genreField() {
    var original = draft.genre || '';
    var picked = genreParts(original);
    var exactOld = picked.join(', ').toLowerCase() === original.trim().toLowerCase();
    var isMissing = !original;
    var pill = h('span', { class: 'miss', text: 'MISSING', hidden: !isMissing });
    var box = h('div', { class: 'gpick' }), note = h('span', { class: 'note' });
    function draw() {
      box.innerHTML = '';
      picked.forEach(function (g, i) {
        box.appendChild(h('span', { class: 'gchip' + (i === 0 ? ' main' : '') }, [
          i === 0 ? h('span', { class: 'sr', text: 'Main genre: ' }) : null, g,
          h('button', { type: 'button', class: 'gx', 'aria-label': 'Remove ' + g, text: '×', disabled: !canWrite,
            on: { click: function () { picked.splice(i, 1); changed(); } } })
        ]));
      });
      if (picked.length < GENRE_MAX) {
        var sel = h('select', { class: 'in', 'aria-label': 'Add a genre', disabled: !canWrite },
          [h('option', { value: '', text: picked.length ? 'Add another genre…' : 'Choose a genre…' })].concat(
            genreGroups(function (g) { return g; }, function (g) { return picked.indexOf(g) !== -1; })));
        sel.addEventListener('change', function () { if (sel.value) { picked.push(sel.value); changed(); } });
        box.appendChild(sel);
      }
      var under = browseGenres(picked.join(', '));
      var oldNote = original && !exactOld && draft.genre === original ? 'Saved as “' + original + '”, which stays as it is unless you change the genres here. ' : '';
      note.textContent = oldNote + 'Pick up to ' + GENRE_MAX + ', main genre first: top genres or finer ones (indented). Visitors browse by top genre only. ' +
        (picked.length ? (under.length ? 'Shows in Browse under: ' + under.join(', ') + '.' : 'Not under any top genre, so it won’t show on a genre page.') : '');
      pill.hidden = !!picked.length;
    }
    function changed() { draft.genre = picked.join(', '); touch(); draw(); }
    draw();
    return h('div', { class: 'field', role: 'group', 'aria-label': 'Genre' }, [h('label', { class: 'l' }, ['Genre', pill]), box, note]);
  }

  // ---------- language pickers ----------
  // "Languages" = the film's original language(s), main one first; "Dubbed in" = the other languages it is released in.
  // Stored as "Tamil, Telugu" (languages) and "Hindi, Kannada" (dubbedIn), plain text the site already reads. Old rows written
  // as "English; dubbed in Hindi, Tamil" still read fine and are only rewritten into the two fields when someone edits them here.
  var LG = window.MNF_LANGS; // js/languages.js: the same reader the site and the build use
  var LANG_INDIAN = LG.INDIAN, LANG_WORLD = LG.WORLD, LANG_LIST = LG.LIST, LANG_MAX = 8;
  function langCanon(t) { return LG.canon(t); }
  // [original languages, dubbed languages] of a draft, whichever way it was saved.
  function langsOfDraft(d) { var p = LG.parse(d); return [p.orig, p.dubbed]; }
  function languagesField() {
    var st = langsOfDraft(draft), orig = st[0], dub = st[1];
    var pill = h('span', { class: 'miss', text: 'MISSING', hidden: !!orig.length });
    var boxO = h('div', { class: 'gpick' }), boxD = h('div', { class: 'gpick' });
    function commit() {
      draft.languages = orig.join(', ');
      if (dub.length) draft.dubbedIn = dub.join(', '); else delete draft.dubbedIn;
      touch(); drawAll();
    }
    function chips(box, arr, kind, mainFirst) {
      box.innerHTML = '';
      arr.forEach(function (g, i) {
        box.appendChild(h('span', { class: 'gchip' + (mainFirst && i === 0 ? ' main' : '') }, [
          mainFirst && i === 0 ? h('span', { class: 'sr', text: 'Main language: ' }) : null, g,
          h('button', { type: 'button', class: 'gx', 'aria-label': 'Remove ' + g + ' (' + kind + ')', text: '×', disabled: !canWrite, on: { click: function () { arr.splice(i, 1); commit(); } } })
        ]));
      });
      if (arr.length < LANG_MAX) {
        var other = null;
        var sel = h('select', { class: 'in', 'aria-label': 'Add a ' + kind + ' language', disabled: !canWrite }, [h('option', { value: '', text: arr.length ? 'Add another…' : 'Choose a language…' }),
          h('optgroup', { label: 'Indian languages' }, LANG_INDIAN.filter(function (l) { return orig.indexOf(l) === -1 && dub.indexOf(l) === -1; }).map(function (l) { return h('option', { value: l, text: l }); })),
          h('optgroup', { label: 'Other languages' }, LANG_WORLD.filter(function (l) { return orig.indexOf(l) === -1 && dub.indexOf(l) === -1; }).map(function (l) { return h('option', { value: l, text: l }); }).concat([h('option', { value: '__other', text: 'Another language…' })]))]);
        sel.addEventListener('change', function () {
          if (!sel.value) return;
          if (sel.value === '__other') {
            var inp = h('input', { class: 'in', placeholder: 'Language name', 'aria-label': 'Name of the language to add', style: 'width:180px' });
            var add = function () { var v = langCanon(inp.value); if (v && orig.indexOf(v) === -1 && dub.indexOf(v) === -1) { arr.push(v); commit(); } else { inp.focus(); } };
            inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } });
            sel.replaceWith(inp); box.appendChild(h('button', { type: 'button', class: 'btn small', text: 'Add', on: { click: add } })); inp.focus(); return;
          }
          arr.push(sel.value); commit();
        });
        box.appendChild(sel);
      }
    }
    var note = h('span', { class: 'note' });
    function drawAll() {
      chips(boxO, orig, 'original', true); chips(boxD, dub, 'dubbed', false); pill.hidden = !!orig.length;
      note.textContent = 'Languages: the film’s own language(s), main one first. It shows under each of these on the language pages and filters. Dubbed in: other languages it is released in; these count in filters but not on the language pages.';
    }
    drawAll();
    return h('div', { class: 'field', role: 'group', 'aria-label': 'Languages' }, [
      h('label', { class: 'l' }, ['Languages', pill]), boxO,
      h('label', { class: 'l', style: 'margin-top:10px' }, ['Dubbed in']), boxD, note]);
  }

  // ---------- streaming platform picker ----------
  // A list instead of free text, so names match the logos on poster tiles (app/main.js PLAT). Platforms already used on any
  // title are added to the list, so one you add by hand shows up as an option next time.
  var WATCH_KINDS = ['Subscription', 'Free', 'Free with ads', 'Rent', 'Buy', 'Rent or buy'];
  var OTT_LIST = ['Netflix', 'Prime Video', 'JioHotstar', 'ZEE5', 'SonyLIV', 'Sun NXT', 'aha', 'Hoichoi', 'ALTT', 'Amazon MX Player', 'Amazon miniTV',
    'Apple TV', 'YouTube', 'Lionsgate Play', 'discovery+', 'Eros Now', 'ShemarooMe', 'Hungama Play', 'Ultra Jhakaas', 'Planet Marathi', 'ManoramaMAX',
    'Simply South', 'Chaupal', 'Addatimes', 'Klikk', 'Tentkotta', 'Namma Flix', 'Saina Play', 'Neestream', 'Koode', 'Crunchyroll', 'MUBI',
    'BookMyShow Stream', 'Vi Movies & TV', 'YuppTV', 'Airtel Xstream Play', 'Tata Play Binge', 'Waves', 'Stage', 'Epic ON', 'DocuBay', 'Dangal Play',
    'TVFPlay', 'Viu', 'Ullu', 'Gemplex', 'Bongo', 'Bioscope', 'Binge', 'Chorki', 'Flipkart Video', 'PowerKids', 'JioCinema (now JioHotstar)', 'Voot (now JioHotstar)', 'Disney+ Hotstar (now JioHotstar)'];
  var TV_LIST = ['StarPlus', 'Colors', 'Sony Entertainment Television', 'Zee TV', 'Star Bharat', '&TV', 'Sony SAB', 'DD National', 'Sony Pal', 'Zee Anmol',
    'Dangal', 'Shemaroo TV', 'Sun TV', 'Star Vijay', 'Zee Tamil', 'Colors Tamil', 'Asianet', 'Mazhavil Manorama', 'Zee Keralam', 'Flowers TV',
    'Star Maa', 'Gemini TV', 'Zee Telugu', 'ETV Telugu', 'Colors Kannada', 'Zee Kannada', 'Star Suvarna', 'Udaya TV', 'Star Pravah', 'Zee Marathi',
    'Colors Marathi', 'Sony Marathi', 'Star Jalsha', 'Zee Bangla', 'Colors Bangla', 'Colors Gujarati', 'PTC Punjabi', 'Nickelodeon', 'Disney Channel',
    'Pogo', 'Cartoon Network', 'MTV', 'Discovery', 'Animal Planet', 'History TV18', 'TLC', 'Investigation Discovery', 'Epic TV'];
  // Streaming platform from a streaming link's web address (www. and app. prefixes ignored; sub-domains match their parent).
  var PLAT_HOSTS = [
    [/(^|\.)amazon\.[a-z.]+$/, function (u) { return /minitv/i.test(u.pathname) ? 'Amazon miniTV' : 'Prime Video'; }],
    ['netflix.com', 'Netflix'], ['primevideo.com', 'Prime Video'], ['mxplayer.in', 'Amazon MX Player'],
    ['hotstar.com', 'JioHotstar'], ['jiohotstar.com', 'JioHotstar'], ['jiocinema.com', 'JioHotstar'],
    ['zee5.com', 'ZEE5'], ['sonyliv.com', 'SonyLIV'], ['sunnxt.com', 'Sun NXT'], ['aha.video', 'aha'], ['hoichoi.tv', 'Hoichoi'],
    ['altt.co.in', 'ALTT'], ['altbalaji.com', 'ALTT'], ['tv.apple.com', 'Apple TV'], ['youtube.com', 'YouTube'], ['youtu.be', 'YouTube'],
    ['lionsgateplay.com', 'Lionsgate Play'], ['discoveryplus.in', 'discovery+'], ['discoveryplus.com', 'discovery+'], ['erosnow.com', 'Eros Now'],
    ['shemaroome.com', 'ShemarooMe'], ['hungama.com', 'Hungama Play'], ['ultrajhakaas.com', 'Ultra Jhakaas'], ['planetmarathiott.com', 'Planet Marathi'],
    ['manoramamax.com', 'ManoramaMAX'], ['simplysouth.tv', 'Simply South'], ['chaupal.tv', 'Chaupal'], ['addatimes.com', 'Addatimes'], ['klikk.tv', 'Klikk'],
    ['tentkotta.com', 'Tentkotta'], ['nammaflix.com', 'Namma Flix'], ['sainaplay.com', 'Saina Play'], ['neestream.com', 'Neestream'],
    ['crunchyroll.com', 'Crunchyroll'], ['mubi.com', 'MUBI'], ['airtelxstream.in', 'Airtel Xstream Play'], ['tataplaybinge.com', 'Tata Play Binge'],
    ['binge.tataplay.com', 'Tata Play Binge'], ['waves.pb.gov.in', 'Waves'], ['stage.in', 'Stage'], ['epicon.in', 'Epic ON'], ['docubay.com', 'DocuBay'],
    ['dangalplay.com', 'Dangal Play'], ['tvfplay.com', 'TVFPlay'], ['viu.com', 'Viu'], ['ullu.app', 'Ullu'], ['gemplex.tv', 'Gemplex'],
    ['bioscopelive.com', 'Bioscope'], ['chorki.com', 'Chorki'], ['yupptv.com', 'YuppTV'], ['moviesandtv.myvi.in', 'Vi Movies & TV'],
    [/(^|\.)bookmyshow\.com$/, function (u) { return /stream/i.test(u.pathname) ? 'BookMyShow Stream' : ''; }]
  ];
  function platformFromUrl(url) {
    var u; try { u = new URL(String(url || '').trim()); } catch (e) { return ''; }
    var host = u.hostname.toLowerCase().replace(/^(www|app|m)\./, '');
    for (var i = 0; i < PLAT_HOSTS.length; i++) {
      var k = PLAT_HOSTS[i][0], v = PLAT_HOSTS[i][1];
      if (typeof k === 'string' ? host === k || host.slice(-k.length - 1) === '.' + k : k.test(host)) return typeof v === 'function' ? v(u) : v;
    }
    return '';
  }
  // Adding a streaming link fills in the rest: the platform from the link's address, and for films Now playing
  // becomes Now on OTT (which moves it to On OTT or Older releases). Not when the OTT Release Date is still ahead,
  // and Direct to OTT is left as it is. Returns what changed, for the note under the link.
  var linkAuto = null;
  function applyStreamingLink() {
    var url = safeUrl(String(draft.platformUrl || '').trim()), did = [];
    if (!url) return did;
    var plat = platformFromUrl(url), cur = String(draft.platform || '');
    var same = plat && cur.split('/').some(function (x) { x = x.trim().toLowerCase(); return x === plat.toLowerCase() || x.indexOf('now ' + plat.toLowerCase()) !== -1; });
    if (plat && !same) { draft.platform = plat; did.push('platform set to ' + plat); }
    var tv = draft.section === 'TV shows', ahead = draft.ottReleaseDate && draft.ottReleaseDate > npToday();
    if (!tv && !ahead && draft.nowPlaying !== 'ott' && draft.nowPlaying !== 'direct') {
      draft.nowPlaying = 'ott'; draft.section = npSection(draft); did.unshift('Now playing set to Now on OTT');
    }
    return did;
  }
  // ---------- Coming to OTT (films in theatres or coming soon) ----------
  // The planned service is kept in ottPlatform until the date is confirmed, so a film still in theatres never reads as
  // "streaming now" on the site. Confirmed: ottReleaseDate (and platform takes ottPlatform on save). Expected: month +
  // early / mid / late in ottExpected ("2026-12-mid"); the OTT release dates page shows "Expected mid-December".
  var OTT_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function ottCardFor(d) { return d && d.section !== 'TV shows' && d.nowPlaying !== 'direct' && (d.section === 'In theatres' || d.section === 'Coming soon' || d.nowPlaying === 'theatres'); }
  function ottStatusOf(d) { return d.ottDateStatus === 'expected' ? 'expected' : d.ottReleaseDate ? 'confirmed' : ''; }
  function ottAddDays(iso, n) { var t = new Date(iso + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function ottWhere(d) {
    var td = npToday(), wd = (new Date(td + 'T12:00:00Z').getUTCDay() + 6) % 7, ws = ottAddDays(td, -wd), st = ottStatusOf(d);
    var date = st === 'confirmed' ? d.ottReleaseDate : st === 'expected' && /^\d{4}-\d{2}-(early|mid|late)$/.test(d.ottExpected || '') ? d.ottExpected.slice(0, 7) + '-' + { early: '05', mid: '15', late: '25' }[d.ottExpected.slice(8)] : '';
    if (!date) return (d.section === 'In theatres' || d.nowPlaying === 'theatres' || d.nowPlaying === 'out') && d.releaseDate && d.releaseDate <= td
      ? (d.nowPlaying === 'out' || d.releaseDate <= ottAddDays(td, -28) ? 'Out of theatres: OTT date not announced' : (function (j) { var q = j.split('-'); return 'Joins “Out of theatres: OTT date not announced” on ' + (+q[2]) + ' ' + OTT_MONTHS[+q[1] - 1] + ' (4 weeks after release), or once marked out of theatres'; })(ottAddDays(d.releaseDate, 28)))
      : 'Not on the page until a date or expected month is set';
    var g = st === 'expected' ? 'Later' : date < ottAddDays(td, -30) ? '' : date < ws ? 'Streaming now' : date <= ottAddDays(ws, 6) ? 'This week' : date <= ottAddDays(ws, 13) ? 'Next week' : date <= ottAddDays(td, 120) ? 'Later' : '';
    if (!g) return 'Outside the page’s window (last 30 days to 4 months ahead)';
    var p = date.split('-'), dt = new Date(date + 'T12:00:00Z');
    var gap = d.releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate) && st === 'confirmed' ? Math.round((Date.parse(date) - Date.parse(d.releaseDate)) / 864e5) : null;
    return g + ' › ' + (st === 'expected' ? 'Expected ' + d.ottExpected.slice(8) + '-' + OTT_MONTHS[+p[1] - 1] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()] + ' ' + (+p[2]) + ' ' + OTT_MONTHS[+p[1] - 1].slice(0, 3)) + (gap !== null && gap >= 0 ? ' · ' + gap + ' days after theatres' : '');
  }
  function ottCard() {
    var st = ottStatusOf(draft), cur = draft.ottPlatform || draft.platform || '';
    var sel = h('select', { id: 'f_ottPlatform', class: 'in', disabled: !canWrite }, [h('option', { value: '', text: 'Not known yet', selected: !cur })].concat(OTT_LIST.map(function (x) { return h('option', { value: x, text: x, selected: x === cur }); })).concat(cur && OTT_LIST.indexOf(cur) === -1 ? [h('option', { value: cur, text: cur, selected: true })] : []));
    sel.addEventListener('change', function () { draft.ottPlatform = sel.value; touch(); renderKeepFocus(); });
    var seg = h('div', { class: 'ottseg', role: 'group', 'aria-label': 'How sure is the date?' }, [['confirmed', 'Confirmed'], ['expected', 'Expected'], ['', 'Not known']].map(function (o) {
      return h('button', { type: 'button', class: 'btn small' + (st === o[0] ? ' primary' : ''), 'aria-pressed': String(st === o[0]), disabled: !canWrite, text: o[1], on: { click: function () {
        if (o[0] === 'expected') { draft.ottDateStatus = 'expected'; if (!draft.ottExpected) { var n = new Date(); n.setMonth(n.getMonth() + 1); draft.ottExpected = n.toISOString().slice(0, 7) + '-mid'; } draft.ottReleaseDate = ''; }
        else if (o[0] === 'confirmed') { draft.ottDateStatus = 'confirmed'; delete draft.ottExpected; }
        else { delete draft.ottDateStatus; delete draft.ottExpected; draft.ottReleaseDate = ''; }
        touch(); renderEditor();
      } } });
    }));
    var dateF = null;
    if (st === 'expected') {
      var em = h('input', { id: 'f_ottMonth', class: 'in', type: 'month', disabled: !canWrite }); em.value = (draft.ottExpected || '').slice(0, 7);
      var ep = h('select', { id: 'f_ottPart', class: 'in', disabled: !canWrite }, ['early', 'mid', 'late'].map(function (x) { return h('option', { value: x, text: x.charAt(0).toUpperCase() + x.slice(1), selected: (draft.ottExpected || '').slice(8) === x }); }));
      var setE = function () { if (/^\d{4}-\d{2}$/.test(em.value)) { draft.ottExpected = em.value + '-' + ep.value; touch(); renderKeepFocus(); } };
      em.addEventListener('change', setE); ep.addEventListener('change', setE);
      dateF = h('div', { class: 'field' }, [h('label', { class: 'l', for: 'f_ottMonth', text: 'Expected month' }), h('div', { style: 'display:flex;gap:8px' }, [em, ep])]);
    } else {
      dateF = field('OTT release date', 'ottReleaseDate', { type: 'date', note: st === 'confirmed' ? 'The day it starts streaming, as the platform announced it.' : 'Pick a date and it counts as confirmed.' });
      var di = dateF.querySelector('input'); di.addEventListener('change', function () { if (di.value) draft.ottDateStatus = 'confirmed'; else delete draft.ottDateStatus; touch(); renderEditor(); });
    }
    var src = field('Source (official announcement)', 'ottSource', { type: 'url', placeholder: 'https://… (the platform’s own post)', note: 'The platform’s own post, press release or official trailer. Not other OTT-date sites.' });
    return h('section', { class: 'card', id: 'ottCard' }, [h('h2', { text: 'Coming to OTT' }),
      h('div', { class: 'grid' }, [
        h('div', { class: 'field' }, [h('label', { class: 'l', for: 'f_ottPlatform', text: 'Platform' }), sel, h('span', { class: 'note', text: 'Shown as the streaming platform once the date is confirmed.' })]),
        dateF,
        h('div', { class: 'field wide' }, [h('span', { class: 'l', text: 'How sure is the date?' }), seg,
          h('span', { class: 'note', text: 'Confirmed: the platform has announced it. Expected: pick a month and part (early, mid, late) instead of a day; the page shows “Expected mid-December”.' })]),
        src
      ]),
      h('div', { class: 'note', style: 'margin-top:10px' }, [h('b', { text: 'Shows on OTT release dates › ' }), ottWhere(draft)])
    ]);
  }
  // Checked and tidied before a save; returns an error message or ''.
  function ottTidy(d) {
    if (!ottCardFor(d) && !d.ottPlatform && !d.ottDateStatus) return '';
    d.ottSource = String(d.ottSource || '').trim(); if (!d.ottSource) delete d.ottSource;
    else if (!/^https:\/\/[^\s]+\.[^\s]+/.test(d.ottSource)) return 'The OTT source must be a full link starting with https://';
    if (d.ottDateStatus === 'expected') { if (!/^\d{4}-\d{2}-(early|mid|late)$/.test(d.ottExpected || '')) return 'Pick the expected OTT month, and early, mid or late.'; d.ottReleaseDate = ''; }
    else if (d.ottReleaseDate) { d.ottDateStatus = 'confirmed'; delete d.ottExpected; }
    else { delete d.ottDateStatus; delete d.ottExpected; }
    d.ottPlatform = String(d.ottPlatform || '').trim(); if (!d.ottPlatform) delete d.ottPlatform;
    if (d.ottDateStatus === 'confirmed' && d.ottPlatform) d.platform = d.ottPlatform;
    return '';
  }
  // Admin > Titles: one line pointing to OTT dates when films are waiting for an OTT date (the work happens there).
  function renderOttQueue() {
    var box = $('ottQueue'); if (!box) return;
    var n = odGroups().waiting.length, c = $('ottCount'); if (c) c.textContent = n ? String(n) : '';
    box.innerHTML = ''; box.hidden = !n;
    if (!n) return;
    box.appendChild(h('div', { class: 'odnote' }, [h('b', { text: n + (n === 1 ? ' film is' : ' films are') + ' waiting for an OTT date' }),
      h('span', { class: 'note', text: 'Out of theatres, or 4+ weeks since release, with no OTT date yet.' }), h('a', { class: 'btn small primary', href: '/admin/ott-dates', text: 'Fill them →' })]));
  }

  // ---------- OTT dates: /admin/ott-dates (design board "Admin · OTT dates to fill · option B (fill in place)") ----------
  // Every film that needs an OTT date, with the service and the date (or expected month) filled right in the row.
  // A row saves only the Coming to OTT fields of that title (the same ones as the title page's Coming to OTT card).
  var awMode = false, awOpen = '', awQ = '', awRes = '', odTab = 'waiting', odLast = {}, odEd = {}, odDone = {}, odWiki = {}, odWikiQ = [], odWikiBusy = false, odMode = false;
  var OD_TILE = { 'Netflix': ['#E50914', 'N'], 'Prime Video': ['#00A8E1', 'P'], 'JioHotstar': ['#1F80E0', 'JH'], 'ZEE5': ['#8230C6', 'Z5'], 'SonyLIV': ['#E8B10B', 'S'],
    'Sun NXT': ['#F2A900', 'SN'], 'aha': ['#FF6A00', 'aha'], 'Hoichoi': ['#C0392B', 'h'], 'ALTT': ['#D81B60', 'A'], 'Amazon MX Player': ['#1E5BD7', 'MX'], 'Apple TV': ['#555', 'tv'],
    'YouTube': ['#C4302B', 'YT'], 'Lionsgate Play': ['#E87722', 'LP'], 'ShemarooMe': ['#E04A2F', 'Me'], 'ManoramaMAX': ['#1A0F4A', 'M'], 'Chaupal': ['#E8214B', 'C'],
    'Airtel Xstream Play': ['#8B0000', 'X'], 'Tata Play Binge': ['#24003F', 'B'], 'Eros Now': ['#2B2F3D', 'E'] };
  function odPop(m) { return (m.data.order != null && m.data.order < 100000 ? 100000 - m.data.order : 0) + (m.data.posterUrl ? 5 : 0) + ((m.data.cast || []).length); }
  function odGroups() {
    var td = npToday(), w4 = ottAddDays(td, -28), oldest = ottAddDays(td, -180), isDay = function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x || ''); };
    var pub = movies.filter(function (m) { var d = m.data; return d.published !== false && d.section !== 'TV shows'; });
    var g = {
      // The same rule as the OTT release dates page: marked out of theatres, or 4+ weeks since release.
      waiting: pub.filter(function (m) { var d = m.data; return !ottStatusOf(d) && d.nowPlaying !== 'ott' && d.nowPlaying !== 'direct' && isDay(d.releaseDate) && d.releaseDate <= td && d.releaseDate >= oldest &&
        (d.nowPlaying === 'out' || (ottCardFor(d) && d.releaseDate <= w4)); }),
      theatres: pub.filter(function (m) { var d = m.data; return ottCardFor(d) && !ottStatusOf(d) && d.nowPlaying !== 'out' && isDay(d.releaseDate) && d.releaseDate > w4 && d.releaseDate <= ottAddDays(td, 14); }),
      expected: pub.filter(function (m) { return ottStatusOf(m.data) === 'expected'; }),
      passed: pub.filter(function (m) { var d = m.data; return d.section === 'Coming soon' && isDay(d.releaseDate) && d.releaseDate < td; })
    };
    Object.keys(g).forEach(function (k) { g[k].sort(function (a, b) { return odPop(b) - odPop(a) || String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); }); });
    return g;
  }
  function odInit(d) {
    var st = ottStatusOf(d), n = new Date(); n.setMonth(n.getMonth() + 1);
    return { p: d.ottPlatform || '', mode: st === 'confirmed' ? 'date' : st === 'expected' ? 'exp' : 'none', date: d.ottReleaseDate || '',
      month: (d.ottExpected || '').slice(0, 7) || n.toISOString().slice(0, 7), part: (d.ottExpected || '').slice(8) || 'mid', src: d.ottSource || '' };
  }
  function odChanged(d, e) { var i = odInit(d); return ['p', 'mode', 'date', 'src'].some(function (k) { return i[k] !== e[k]; }) || (e.mode === 'exp' && (i.mode !== 'exp' || i.month !== e.month || i.part !== e.part)); }
  var OD_FIELDS = ['ottPlatform', 'ottReleaseDate', 'ottDateStatus', 'ottExpected', 'ottSource', 'platform', 'section'];
  function odSave(m, e, btn) {
    if (!canWrite) { setStatus('You can’t make changes with this account.'); return; }
    var d = clone(m.data);
    d.ottPlatform = e.p; d.ottSource = e.src;
    if (e.mode === 'date') { if (!e.date) { setStatus('Pick the day ' + d.title + ' starts streaming.'); return; } d.ottReleaseDate = e.date; d.ottDateStatus = 'confirmed'; delete d.ottExpected; }
    else if (e.mode === 'exp') { if (!/^\d{4}-\d{2}$/.test(e.month)) { setStatus('Pick the expected month for ' + d.title + '.'); return; } d.ottDateStatus = 'expected'; d.ottExpected = e.month + '-' + e.part; d.ottReleaseDate = ''; }
    else { delete d.ottDateStatus; delete d.ottExpected; d.ottReleaseDate = ''; }
    var err = ottTidy(d); if (err) { setStatus(err); return; }
    if (d.nowPlaying && d.section !== 'TV shows') d.section = npSection(d);
    var up = {}, prev = {};
    OD_FIELDS.forEach(function (k) { var a = d[k] == null ? '' : d[k], b = m.data[k] == null ? '' : m.data[k]; if (a !== b) { up[k] = a; prev[k] = b; } });
    if (!Object.keys(up).length) { setStatus('Nothing to save for ' + d.title + '.'); return; }
    up.updatedAt = new Date().toISOString();
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    db.doc('movies/' + m.id).update(up).then(function () {
      odDone[m.id] = { prev: prev, tab: odTab, where: ottWhere(d), idx: (odLast[odTab] || []).indexOf(m.id) }; delete odEd[m.id];
      setStatus('Saved ' + d.title + '.'); renderOttDates();
    }).catch(function (x) { if (btn) { btn.disabled = false; btn.textContent = 'Save'; } setStatus('Couldn’t save ' + d.title + (x && x.message ? ': ' + x.message : '') + '.'); });
  }
  function odUndo(m) {
    var dn = odDone[m.id]; if (!dn || !canWrite) return;
    var up = clone(dn.prev); up.updatedAt = new Date().toISOString();
    db.doc('movies/' + m.id).update(up).then(function () { delete odDone[m.id]; setStatus('Put back ' + m.data.title + '.'); renderOttDates(); })
      .catch(function (x) { setStatus('Couldn’t undo' + (x && x.message ? ': ' + x.message : '') + '.'); });
  }
  // A title page on the streaming service itself, only when the film's Wikipedia page already links one (reference or external link). Never guessed.
  var OTT_HOST = { 'Netflix': /(^|\.)netflix\.com$/, 'Prime Video': /(^|\.)(primevideo\.com|amazon\.(in|com))$/, 'JioHotstar': /(^|\.)(hotstar\.com|jiohotstar\.com)$/, 'ZEE5': /(^|\.)zee5\.com$/, 'SonyLIV': /(^|\.)sonyliv\.com$/, 'Aha': /(^|\.)aha\.video$/, 'SunNXT': /(^|\.)sunnxt\.com$/, 'JioCinema': /(^|\.)jiocinema\.com$/, 'Apple TV+': /(^|\.)tv\.apple\.com$/, 'MX Player': /(^|\.)mxplayer\.in$/, 'Lionsgate Play': /(^|\.)lionsgateplay\.com$/, 'Eros Now': /(^|\.)erosnow\.com$/ };
  var OTT_SEARCH = { 'Netflix': 'https://www.netflix.com/search?q=', 'Prime Video': 'https://www.primevideo.com/search/?phrase=', 'JioHotstar': 'https://www.hotstar.com/in/search?q=', 'ZEE5': 'https://www.zee5.com/search?q=', 'SonyLIV': 'https://www.sonyliv.com/search?q=', 'Aha': 'https://www.aha.video/search?q=', 'SunNXT': 'https://www.sunnxt.com/search?q=' };
  function ottTitleUrl(svc, urls) {
    var rx = OTT_HOST[svc]; if (!rx) return '';
    for (var i = 0; i < urls.length; i++) {
      var u = urls[i].replace(/[.,;)]+$/, ''), w = u.match(/^https:\/\/web\.archive\.org\/web\/\d+[a-z_]*\/(https?:\/\/.+)$/i); if (w) u = w[1].replace(/^http:/, 'https:');
      try { var x = new URL(u); if (rx.test(x.hostname) && x.pathname.length > 3 && !/^\/(search|login|signin|help|about)/i.test(x.pathname)) return x.origin + x.pathname + (x.search && /[?&](id|v)=/i.test(x.search) ? x.search : ''); } catch (e) {}
    }
    return '';
  }
  // Wikipedia hint: when the film's English Wikipedia page names the streaming service, it shows under the picker.
  // Only the service; the date always comes from the platform's own announcement.
  function odWikiFind(m) {
    var d = m.data, y = String(d.releaseDate || '').slice(0, 4), lang = String(d.languages || '').split(/[,;]/)[0].trim();
    var api = 'https://en.wikipedia.org/w/api.php?origin=*&format=json&';
    var names = OTT_LIST.slice().sort(function (a, b) { return b.length - a.length; });
    return fetch(api + 'action=query&list=search&srlimit=3&srsearch=' + encodeURIComponent('"' + d.title + '" ' + y + ' ' + lang + ' film')).then(function (r) { return r.json(); }).then(function (j) {
      var key = String(d.title || '').toLowerCase().split(':')[0].slice(0, 6);
      var hit = ((j.query && j.query.search) || []).filter(function (x) { return x.title.toLowerCase().indexOf(key) !== -1; })[0];
      if (!hit) return null;
      return fetch(api + 'action=parse&prop=wikitext&redirects=1&page=' + encodeURIComponent(hit.title)).then(function (r) { return r.json(); }).then(function (p) {
        var t = (p.parse && p.parse.wikitext && p.parse.wikitext['*']) || '';
        if (!y || t.indexOf(y) === -1) return null;
        var rawUrls = (t.match(/https:\/\/[^\s|\]}<>"']+/g) || []);
        t = t.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '');
        var sents = t.split(/(?<=[.!?])\s+|\n/).filter(function (x) { return /stream|digital|OTT|post-theatrical|rights/i.test(x) && !/^\s*\|/.test(x); });
        for (var i = 0; i < sents.length; i++) {
          for (var k = 0; k < names.length; k++) {
            var nm = names[k], rx = new RegExp('\\b' + nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s?') + '\\b', 'i');
            if (rx.test(sents[i]) || (nm === 'JioHotstar' && /disney\+?\s?hotstar|jio\s?hotstar/i.test(sents[i]))) return { svc: nm, page: hit.title, url: ottTitleUrl(nm, rawUrls) };
          }
        }
        return null;
      });
    }).catch(function () { return null; });
  }
  function odWikiNext() {
    if (odWikiBusy) return; var m = odWikiQ.shift(); if (!m) return;
    if (odWiki.hasOwnProperty(m.id)) { odWikiNext(); return; }
    odWikiBusy = true;
    odWikiFind(m).then(function (r) { odWiki[m.id] = r; odWikiBusy = false; if (r && odMode) renderOttDates(); setTimeout(odWikiNext, 400); });
  }
  function odTileFor(name) {
    var t = OD_TILE[name]; return h('span', { class: 'odlg', style: 'background:' + (t ? t[0] : '#3A3545'), 'aria-hidden': 'true', text: t ? t[1] : (name ? name.charAt(0) : '?') });
  }
  function odRow(m, i) {
    var d = m.data, td = npToday(), dn = odDone[m.id];
    var days = d.releaseDate ? Math.round((Date.parse(td) - Date.parse(d.releaseDate)) / 864e5) : null;
    var lang = String(d.languages || '').split(/[,;]/)[0].trim(), rel = d.releaseDate ? (+d.releaseDate.slice(8)) + ' ' + OTT_MONTHS[+d.releaseDate.slice(5, 7) - 1].slice(0, 3) : '';
    var film = h('div', { class: 'odfilm' }, [
      d.posterUrl ? h('img', { class: 'odpost', src: d.posterUrl, alt: '', loading: 'lazy', width: 40, height: 60 }) : h('span', { class: 'odpost' }),
      h('div', { style: 'min-width:0' }, [h('a', { href: titleHref(m), text: d.title }), h('div', { class: 'note', text: [lang, rel, d.nowPlaying === 'out' ? 'out of theatres' : ''].filter(Boolean).join(' · ') })])]);
    var dayEl = h('span', { class: 'oddays' + (days !== null && days >= 28 ? ' hot' : ''), text: days === null ? '—' : days >= 0 ? days + (days === 1 ? ' day' : ' days') : 'in ' + -days + ' days' });
    if (odTab === 'passed') {
      return h('div', { class: 'odrow' }, [film, h('div', {}, [dayEl]), h('div', { class: 'note', style: 'grid-column:span 2', text: 'Release date has passed but it’s still Coming soon. Set Now playing on its page.' }),
        h('div', { class: 'odact' }, [h('a', { class: 'btn small', href: titleHref(m), text: 'Fix status' })])]);
    }
    if (dn) {
      return h('div', { class: 'odrow done' }, [film, h('div', {}, [dayEl]),
        h('div', { class: 'odsaved', style: 'grid-column:span 2' }, [h('b', { text: '✓ Saved' }), h('span', { class: 'note', text: dn.where })]),
        h('div', { class: 'odact' }, [h('button', { type: 'button', class: 'btn small', disabled: !canWrite, text: 'Undo', on: { click: function () { odUndo(m); } } })])]);
    }
    var e = odEd[m.id] || (odEd[m.id] = odInit(d)), id = 'od' + i, changed = odChanged(d, e), rerender = function () { renderOttDates(); };
    var cur = e.p;
    var sel = h('select', { id: id + 'p', class: 'in', disabled: !canWrite, 'aria-label': 'Streams on, ' + d.title },
      [h('option', { value: '', text: 'Choose a service', selected: !cur })].concat(OTT_LIST.map(function (x) { return h('option', { value: x, text: x, selected: x === cur }); }))
        .concat(cur && OTT_LIST.indexOf(cur) === -1 ? [h('option', { value: cur, text: cur, selected: true })] : []));
    sel.addEventListener('change', function () { e.p = sel.value; rerender(); });
    var pick = h('div', { class: 'odpick' + (cur ? '' : ' none') }, [odTileFor(cur), sel]);
    var wk = odWiki[m.id], pickCol = [pick];
    if (wk && wk.svc && wk.svc !== cur) pickCol.push(h('div', { class: 'odhint' }, [h('span', { text: 'Wikipedia: ' }), h('a', { href: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(wk.page.replace(/ /g, '_')), target: '_blank', rel: 'noopener', text: wk.svc }),
      h('button', { type: 'button', class: 'oduse', disabled: !canWrite, text: 'Use', on: { click: function () { e.p = wk.svc; rerender(); } } })]));
    else if (!cur && !odWiki.hasOwnProperty(m.id) && odTab !== 'expected') odWikiQ.push(m);
    var seg = h('div', { class: 'odseg', role: 'group', 'aria-label': 'When, ' + d.title }, [['date', 'Date'], ['exp', 'Expected'], ['none', 'Not yet']].map(function (o) {
      return h('button', { type: 'button', id: id + 'm' + o[0], class: e.mode === o[0] ? 'on' : '', 'aria-pressed': String(e.mode === o[0]), disabled: !canWrite, text: o[1], on: { click: function () { e.mode = o[0]; rerender(); } } });
    }));
    var when = [seg];
    if (e.mode === 'date') {
      var di = h('input', { id: id + 'd', class: 'in', type: 'date', disabled: !canWrite, 'aria-label': 'OTT date, ' + d.title }); di.value = e.date;
      di.addEventListener('change', function () { e.date = di.value; rerender(); }); when.push(di);
    } else if (e.mode === 'exp') {
      var mi = h('input', { id: id + 'mo', class: 'in', type: 'month', disabled: !canWrite, 'aria-label': 'Expected month, ' + d.title }); mi.value = e.month;
      mi.addEventListener('change', function () { e.month = mi.value; rerender(); }); when.push(mi);
      when.push(h('div', { class: 'odseg mini', role: 'group', 'aria-label': 'Part of the month' }, ['early', 'mid', 'late'].map(function (x) {
        return h('button', { type: 'button', id: id + 'x' + x, class: e.part === x ? 'on' : '', 'aria-pressed': String(e.part === x), disabled: !canWrite, text: x.charAt(0).toUpperCase() + x.slice(1), on: { click: function () { e.part = x; rerender(); } } });
      })));
    }
    var whenCol = [h('div', { class: 'odwhen' }, when)];
    if (e.mode !== 'none') {
      var si = h('input', { id: id + 's', class: 'in odsrc', type: 'url', placeholder: 'Source: the platform’s own post (optional)', disabled: !canWrite, 'aria-label': 'Source link, ' + d.title }); si.value = e.src;
      si.addEventListener('input', function () { e.src = si.value; var b = $(id + 'b'); if (b) { var c = odChanged(d, e); b.disabled = !canWrite || !c; b.classList.toggle('primary', c); } });
      whenCol.push(si);
    }
    var btn = h('button', { type: 'button', id: id + 'b', class: 'btn small' + (changed ? ' primary' : ''), disabled: !canWrite || !changed, text: 'Save', on: { click: function () { odSave(m, e, btn); } } });
    var row = h('div', { class: 'odrow' + (changed ? ' edit' : ''), 'data-od': id }, [film, h('div', {}, [dayEl]), h('div', {}, pickCol), h('div', {}, whenCol), h('div', { class: 'odact' }, [btn])]);
    row.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target.tagName !== 'BUTTON' && odChanged(d, e)) { ev.preventDefault(); odSave(m, e, btn); } });
    return row;
  }

  // ---- Awards: every award on the site with its titles, wins and nominations, read from each title's `awards` field.
  function ensureAwardList() {
    if (document.getElementById('awardList') || !window.RS_AWARDS) return;
    document.body.appendChild(h('datalist', { id: 'awardList' }, window.RS_AWARDS.LIST.map(function (a) { return h('option', { value: a.name }); })));
  }
  function awardRows() { // [{m, a(award def|null), raw, year, category, result, person, won}]
    var AW = window.RS_AWARDS, out = [];
    movies.forEach(function (m) {
      (Array.isArray(m.data.awards) ? m.data.awards : []).forEach(function (e) {
        if (!e || !e.award) return;
        var def = AW ? AW.match(e.award) : null;
        out.push({ m: m, a: def, raw: String(e.award), year: String(e.year || ''), category: String(e.category || ''), result: String(e.result || ''), person: String(e.person || ''), won: AW ? AW.won(e) : /^won/i.test(e.result || '') });
      });
    });
    return out;
  }

  // ---------- Videos: /admin/trailers, /admin/songs, /admin/interviews (every video of that kind across all titles) ----------
  // The same list a visitor sees on /trailers, /songs and /interviews, with quick fixes. Full editing stays in each title's own page.
  var vlMode = '', vlQ = '', vlLang = '', vlIssue = '', vlN = 100, vlBusy = false;
  var VL = { trailers: ['Trailers', 'Trailers, teasers, promos and glimpses of every title, newest first.'], songs: ['Songs', 'Video songs of every title, newest first.'], interviews: ['Interviews', 'Cast and crew interviews of every title, newest first.'] };
  function vlRows(kind) {
    var out = [];
    movies.forEach(function (m) {
      var d = m.data, key = kind === 'interviews' ? 'interviews' : 'videos';
      (d[key] || []).forEach(function (x, i) {
        if (!x || (kind !== 'interviews' && vidKind(x.kind) !== kind)) return;
        var u = safeUrl(x.url), id = ytIdOf(u);
        out.push({ m: m, key: key, i: i, x: x, url: u, yt: id, date: /^\d{4}-\d{2}-\d{2}/.test(x.publishedAt || '') ? x.publishedAt.slice(0, 10) : '' });
      });
    });
    var seen = {}; out.forEach(function (r) { if (r.yt) seen[r.yt] = (seen[r.yt] || 0) + 1; }); out.forEach(function (r) { r.dup = !!(r.yt && seen[r.yt] > 1); });
    out.sort(function (a, b) { var wa = a.date || a.m.data.releaseDate || '', wb = b.date || b.m.data.releaseDate || ''; return wb.localeCompare(wa) || (a.m.data.title || '').localeCompare(b.m.data.title || ''); });
    return out;
  }
  // The MoodnFlix page of a cast interview: /movie/<film>/interview/<name>. Same rule as app/main.js videoPaths.
  function vlIntvLink(m, i) {
    var seen = {}, mine = '';
    (m.data.interviews || []).forEach(function (x, k) {
      if (!ytIdOf(safeUrl(x && x.url))) return;
      var sl = String((x && x.title) || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).slice(0, 60).replace(/-+$/, '');
      var base = '/interview/' + (sl || 'interview'), p = base, n = 2;
      while (seen[p]) p = base + '-' + (n++);
      seen[p] = 1; if (k === i) mine = p;
    });
    return mine ? location.origin + pathBase(m.data) + slugOf(m) + mine : '';
  }
  function vlWrite(m, key, mutate, okMsg) {
    var arr = clone(m.data[key] || []); mutate(arr);
    return db.doc('movies/' + m.id).update((function () { var o = { updatedAt: new Date().toISOString() }; o[key] = arr; return o; })()).then(function () { if (okMsg) setStatus(okMsg); });
  }
  function vlGetDates(rows) {
    if (vlBusy) return; var need = rows.filter(function (r) { return r.yt && !r.date; });
    if (!need.length) { setStatus('Every video here already has its YouTube date.'); return; }
    vlBusy = true; setStatus('Getting ' + need.length + ' upload date' + (need.length === 1 ? '' : 's') + ' from YouTube…');
    var ids = need.map(function (r) { return r.yt; }).filter(function (id, k, a) { return a.indexOf(id) === k; }), chunks = [];
    for (var k = 0; k < ids.length; k += 50) chunks.push(ids.slice(k, k + 50));
    Promise.all(chunks.map(ytDatesOf)).then(function (res) {
      var all = {}, asked = {}; res.forEach(function (d, n) { if (!d) return; Object.assign(all, d); chunks[n].forEach(function (id) { asked[id] = 1; }); });
      var byM = {}; need.forEach(function (r) { if (asked[r.yt]) (byM[r.m.id] = byM[r.m.id] || { m: r.m, rows: [] }).rows.push(r); });
      var jobs = Object.keys(byM).map(function (id) {
        var g = byM[id];
        return Promise.all(['videos', 'interviews'].map(function (key) {
          var mine = g.rows.filter(function (r) { return r.key === key; }); if (!mine.length) return null;
          return vlWrite(g.m, key, function (arr) { arr.forEach(function (v) { var y = ytIdOf(v && v.url); if (y && asked[y] && !v.publishedAt) { if (all[y]) v.publishedAt = all[y]; v.ytCheckedAt = todayStr(); } }); });
        }));
      });
      return Promise.all(jobs).then(function () { var got = need.filter(function (r) { return all[r.yt]; }).length; setStatus('Filled ' + got + ' date' + (got === 1 ? '' : 's') + (got < need.length ? '; ' + (need.length - got) + ' not found on YouTube (private or removed?).' : '.')); });
    }).catch(function (e) { setStatus('Couldn’t save the dates' + (e && e.message ? ': ' + e.message : '') + '.'); }).then(function () { vlBusy = false; });
  }
  function renderVideosAdmin() {
    if (!vlMode) return;
    var main = $('main'), kind = vlMode, info = VL[kind]; main.innerHTML = '';
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Titles' }), h('h1', { text: info[0] })])]),
      h('div', { class: 'note', text: info[1] + ' Add or edit a video on the title’s own page; this page reads them back and fixes missing upload dates.' })
    ]));
    if (!moviesLoaded) { main.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    var all = vlRows(kind), n = function (x) { return Number(x || 0).toLocaleString('en-IN'); };
    var noDate = all.filter(function (r) { return r.yt && !r.date; }).length, noLink = all.filter(function (r) { return !r.yt; }).length, dups = all.filter(function (r) { return r.dup; }).length;
    main.appendChild(h('div', { class: 'odtiles', style: 'grid-template-columns:repeat(4,minmax(0,1fr))' }, [['Videos', all.length], ['Titles', Object.keys(all.reduce(function (o, r) { o[r.m.id] = 1; return o; }, {})).length], ['No upload date', noDate], ['Duplicate links', dups]]
      .map(function (t) { return h('div', { class: 'odtile' }, [h('b', { text: n(t[1]) }), h('span', { text: t[0] })]); })));
    var langs = {}; all.forEach(function (r) { var l = String(r.x.lang || '').trim() || (r.m.data.language || ''); if (l) langs[l] = 1; });
    var q = h('input', { class: 'in', type: 'search', placeholder: 'Search video, film or person', 'aria-label': 'Search videos', value: vlQ });
    q.addEventListener('input', function () { vlQ = q.value; vlN = 100; var pos = q.selectionStart; renderVideosAdmin(); var q2 = document.querySelector('#main input[type=search]'); if (q2) { q2.focus(); try { q2.setSelectionRange(pos, pos); } catch (e) {} } });
    var lg = h('select', { class: 'in', 'aria-label': 'Language' }, [['', 'All languages']].concat(Object.keys(langs).sort().map(function (l) { return [l, l]; })).map(function (o) { return h('option', { value: o[0], text: o[1], selected: vlLang === o[0] }); }));
    lg.addEventListener('change', function () { vlLang = lg.value; vlN = 100; renderVideosAdmin(); });
    var is = h('select', { class: 'in', 'aria-label': 'Problems' }, [['', 'All videos'], ['nodate', 'No upload date (' + n(noDate) + ')'], ['nolink', 'No YouTube link (' + n(noLink) + ')'], ['dup', 'Duplicate links (' + n(dups) + ')']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: vlIssue === o[0] }); }));
    is.addEventListener('change', function () { vlIssue = is.value; vlN = 100; renderVideosAdmin(); });
    var bulk = h('button', { type: 'button', class: 'btn small', text: 'Get all missing dates', disabled: !canWrite || !noDate || vlBusy, on: { click: function () { vlGetDates(all); } } });
    main.appendChild(h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 14px' }, [q, lg, is, bulk]));
    var words = vlQ.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var list = all.filter(function (r) {
      var l = String(r.x.lang || '').trim() || (r.m.data.language || '');
      if (vlLang && l !== vlLang) return false;
      if (vlIssue === 'nodate' && !(r.yt && !r.date)) return false; if (vlIssue === 'nolink' && r.yt) return false; if (vlIssue === 'dup' && !r.dup) return false;
      if (!words.length) return true; var hay = ((r.x.title || '') + ' ' + (r.x.kind || '') + ' ' + (r.x.artists || '') + ' ' + (r.m.data.title || '')).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    });
    if (!list.length) { main.appendChild(h('div', { class: 'empty', text: all.length ? 'Nothing matches.' : 'No ' + info[0].toLowerCase() + ' yet.' })); return; }
    var th = function (t) { return h('th', { style: 'text-align:left;padding:6px 8px;color:var(--muted)', text: t }); };
    var td = function (kids, st) { return h('td', { style: 'padding:6px 8px;vertical-align:middle;' + (st || '') }, kids); };
    var link = function (txt, href, ext) { return h('a', { class: 'btn small', href: href, target: ext ? '_blank' : null, rel: ext ? 'noopener' : null, text: txt }); };
    var rowsEl = list.slice(0, vlN).map(function (r) {
      var d = r.m.data, who = String(r.x.artists || '').trim();
      return h('tr', { style: 'border-top:1px solid var(--line)' }, [
        td([r.yt ? h('img', { src: 'https://i.ytimg.com/vi/' + r.yt + '/mqdefault.jpg', alt: '', width: 120, height: 68, loading: 'lazy', style: 'border-radius:6px;display:block' }) : h('span', { class: 'note', text: 'No link' })]),
        td([h('div', { style: 'font-weight:600', text: r.x.title || r.x.kind || 'Video' }), h('div', { class: 'note', style: 'font-size:12px', text: [r.x.kind, who].filter(Boolean).join(' · ') })]),
        td([h('a', { href: titleHref(r.m), text: d.title || 'Untitled' }), h('div', { class: 'note', style: 'font-size:12px', text: [d.section, String(r.x.lang || '').trim()].filter(Boolean).join(' · ') })]),
        td([r.date ? document.createTextNode(fmtDate(r.date)) : h('span', { style: 'color:#F5C46B', text: r.yt ? 'No date' : '' }), r.dup ? h('div', { style: 'font-size:12px;color:#F5C46B', text: 'Duplicate link' }) : null]),
        td([h('span', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, [
          r.url ? link('Open', r.url, true) : null,
          r.url ? h('button', { type: 'button', class: 'btn small', text: 'Copy link', on: { click: function () { var cu = r.key === 'interviews' ? (vlIntvLink(r.m, r.i) || r.url) : r.url; try { navigator.clipboard.writeText(cu).then(function () { setStatus('Link copied.'); }, function () { setStatus('Couldn’t copy. Copy it from Open.'); }); } catch (e) { setStatus('Couldn’t copy. Copy it from Open.'); } } } }) : null,
          r.yt && !r.date ? h('button', { type: 'button', class: 'btn small', text: 'Get date', disabled: !canWrite || vlBusy, on: { click: function () { vlGetDates([r]); } } }) : null,
          link('Edit title', titleHref(r.m))])])]);
    });
    main.appendChild(h('div', { style: 'overflow-x:auto' }, [h('table', { class: 'tbl', style: 'width:100%;border-collapse:collapse;font-size:13px' }, [
      h('thead', {}, [h('tr', {}, ['', 'Video', 'Title', 'Upload date', 'Actions'].map(th))]), h('tbody', {}, rowsEl)])]));
    if (list.length > vlN) main.appendChild(h('div', { style: 'text-align:center;margin:16px 0' }, [h('button', { type: 'button', class: 'btn', text: 'Show more (' + n(list.length - vlN) + ' left)', on: { click: function () { vlN += 100; renderVideosAdmin(); } } })]));
    else main.appendChild(h('div', { class: 'note', style: 'margin:10px 4px', text: n(list.length) + ' video' + (list.length === 1 ? '' : 's') + '.' }));
  }
  function renderAwardsAdmin() {
    if (!awMode) return;
    var main = $('main'), AW = window.RS_AWARDS; main.innerHTML = '';
    var n = function (x) { return Number(x || 0).toLocaleString('en-IN'); };
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Titles' }), h('h1', { text: 'Awards' })])]),
      h('div', { class: 'note', text: 'Every award on the site and the titles that carry it. Add or fix an award on a title’s own page (Awards card); this page reads them back, so a misspelt award name shows up under “Not recognised” below.' })
    ]));
    if (!AW) { main.appendChild(h('div', { class: 'empty', text: 'The award list is still loading. Reload the page.' })); return; }
    if (!moviesLoaded) { main.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    var rows = awardRows(), titles = {}, wins = 0;
    rows.forEach(function (r) { titles[r.m.id] = 1; if (r.won) wins++; });
    main.appendChild(h('div', { class: 'odtiles', style: 'grid-template-columns:repeat(4,minmax(0,1fr))' }, [
      ['Award entries', rows.length], ['Titles with awards', Object.keys(titles).length], ['Wins', wins], ['Nominations', rows.length - wins]
    ].map(function (t) { return h('div', { class: 'odtile' }, [h('b', { text: n(t[1]) }), h('span', { text: t[0] })]); })));
    // search + result filter
    var q = h('input', { class: 'in', type: 'search', placeholder: 'Search film, person or category', 'aria-label': 'Search awards', value: awQ });
    q.addEventListener('input', function () { awQ = q.value; var pos = q.selectionStart; renderAwardsAdmin(); var q2 = document.querySelector('#main input[type=search]'); if (q2) { q2.focus(); try { q2.setSelectionRange(pos, pos); } catch (e) {} } });
    var res = h('select', { class: 'in', 'aria-label': 'Result' }, [['', 'Wins and nominations'], ['won', 'Wins only'], ['nom', 'Nominations only']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: awRes === o[0] }); }));
    res.addEventListener('change', function () { awRes = res.value; renderAwardsAdmin(); });
    main.appendChild(h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 14px' }, [q, res]));
    var ql = awQ.trim().toLowerCase();
    var keep = function (r) {
      if (awRes === 'won' && !r.won) return false; if (awRes === 'nom' && r.won) return false;
      return !ql || (r.m.data.title + ' ' + r.person + ' ' + r.category).toLowerCase().indexOf(ql) !== -1;
    };
    var by = {}, loose = [];
    rows.forEach(function (r) { if (r.a) (by[r.a.slug] = by[r.a.slug] || []).push(r); else loose.push(r); });
    var card = function (slug, name, sub, list, open) {
      var all = list || [], shown = all.filter(keep), w = all.filter(function (r) { return r.won; }).length, t = {}; all.forEach(function (r) { t[r.m.id] = 1; });
      var head = h('button', { type: 'button', class: 'odtile' + (open ? ' on' : '') + (all.length ? '' : ' zero'), style: 'width:100%;display:flex;gap:14px;align-items:baseline;flex-wrap:wrap', 'aria-expanded': String(!!open),
        on: { click: function () { awOpen = open ? '' : slug; renderAwardsAdmin(); } } },
        [h('b', { style: 'font-size:16px', text: name }), h('span', { style: 'margin:0', text: sub }),
         h('small', { style: 'margin:0 0 0 auto', text: all.length ? n(Object.keys(t).length) + ' titles · ' + n(w) + ' won · ' + n(all.length - w) + ' nominated' : 'No titles yet' })]);
      var kids = [head];
      if (open) {
        shown.sort(function (a, b) { return (b.year || '').localeCompare(a.year || '') || (b.won - a.won) || a.m.data.title.localeCompare(b.m.data.title); });
        kids.push(shown.length ? h('div', { style: 'margin:8px 0 4px;overflow-x:auto' }, [h('table', { class: 'tbl', style: 'width:100%;border-collapse:collapse;font-size:13px' }, [
          h('thead', {}, [h('tr', {}, ['Year', 'Film', 'Category', 'Result', 'Who'].map(function (c) { return h('th', { style: 'text-align:left;padding:6px 8px;color:var(--muted)', text: c }); }))]),
          h('tbody', {}, shown.slice(0, 400).map(function (r) {
            return h('tr', { style: 'border-top:1px solid var(--line)' }, [
              h('td', { style: 'padding:6px 8px', text: r.year }),
              h('td', { style: 'padding:6px 8px' }, [h('a', { href: titleHref(r.m), text: r.m.data.title })]),
              h('td', { style: 'padding:6px 8px', text: r.category }),
              h('td', { style: 'padding:6px 8px;font-weight:700', text: r.won ? 'Won' : 'Nominated' }),
              h('td', { style: 'padding:6px 8px', text: r.person })]);
          }))])].concat(shown.length > 400 ? [h('div', { class: 'note', text: 'Showing the first 400 of ' + n(shown.length) + '. Narrow the search to see the rest.' })] : []))
          : h('div', { class: 'note', style: 'padding:10px 4px', text: all.length ? 'Nothing matches the search.' : 'No title carries this award yet. Add it from a title’s Awards card.' }));
      }
      return h('div', { style: 'margin-bottom:8px' }, kids);
    };
    var groups = {}; AW.LIST.forEach(function (a) { (groups[a.group] = groups[a.group] || []).push(a); });
    AW.GROUPS.forEach(function (g) {
      main.appendChild(h('h2', { style: 'margin:18px 0 8px;font-size:15px', text: g[1] }));
      (groups[g[0]] || []).forEach(function (a) { main.appendChild(card(a.slug, a.name, a.sub, by[a.slug], awOpen === a.slug)); });
    });
    if (loose.length) {
      var names = {}; loose.forEach(function (r) { names[r.raw] = (names[r.raw] || 0) + 1; });
      main.appendChild(h('h2', { style: 'margin:18px 0 8px;font-size:15px', text: 'Not recognised' }));
      main.appendChild(h('div', { class: 'note', text: 'These award names don’t match any award above, so they don’t appear on the home page or the award pages. Fix the spelling on the title (pick from the suggestions in the Award box). ' + Object.keys(names).map(function (k) { return k + ' (' + names[k] + ')'; }).join(', ') }));
      main.appendChild(card('__loose', 'Unrecognised entries', 'Fix the award name on the title', loose, awOpen === '__loose'));
    }
  }

  function renderOttDates() {
    if (!odMode) return;
    var main = $('main'), a = document.activeElement, aid = a && a.id, y = window.scrollY;
    main.innerHTML = '';
    var g = odGroups(), c = $('ottCount'); if (c) c.textContent = g.waiting.length ? String(g.waiting.length) : '';
    // Rows saved this visit stay in the tab they were saved from, so Undo stays in reach.
    Object.keys(odDone).sort(function (a, b) { return odDone[a].idx - odDone[b].idx; }).forEach(function (id) { var dn = odDone[id], m = movies.find(function (x) { return x.id === id; }); if (m && g[dn.tab] && g[dn.tab].indexOf(m) === -1) g[dn.tab].splice(dn.idx < 0 ? g[dn.tab].length : Math.min(dn.idx, g[dn.tab].length), 0, m); });
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [h('div', {}, [h('div', { class: 'sub', text: 'Titles' }), h('h1', { text: 'OTT dates to fill' })])]),
      h('div', { class: 'note', text: 'Pick the service and the date (or the expected month) right in the list and save the row. The OTT release dates page picks it up at the next build. Dates come from the platform’s own announcement; the Wikipedia hint only names the service.' })
    ]));
    var TILES = [['waiting', 'Waiting for OTT', 'Out of theatres, or 4+ weeks since release. These show on the OTT page now.'], ['theatres', 'Still in theatres', 'Under 4 weeks. Fill early if a service has announced a date.'],
      ['expected', 'Expected, not confirmed', 'Has a month. Swap in the exact day when it’s announced.'], ['passed', 'Date passed, still Coming soon', 'Release date is over. Set Now playing.']];
    main.appendChild(h('div', { class: 'odtiles', role: 'group', 'aria-label': 'Which films' }, TILES.map(function (t) {
      var n = g[t[0]].filter(function (m) { return !odDone[m.id]; }).length;
      return h('button', { type: 'button', class: 'odtile' + (odTab === t[0] ? ' on' : '') + (n ? '' : ' zero'), 'aria-pressed': String(odTab === t[0]), on: { click: function () { odTab = t[0]; window.scrollTo(0, 0); renderOttDates(); } } },
        [h('b', { text: String(n) }), h('span', { text: t[1] }), h('small', { text: t[2] })]);
    })));
    var list = g[odTab] || []; odLast[odTab] = list.map(function (m) { return m.id; });
    if (!moviesLoaded && !list.length) { main.appendChild(h('div', { class: 'empty', text: 'Loading…' })); return; }
    if (!list.length) { main.appendChild(h('div', { class: 'empty', text: 'Nothing here right now.' })); return; }
    odWikiQ = [];
    var box = h('div', { class: 'odlist' }, [h('div', { class: 'odrow odhead', 'aria-hidden': 'true' }, [h('span', { text: 'Film' }), h('span', { text: 'Released' }), h('span', { text: odTab === 'passed' ? '' : 'Streams on' }), h('span', { text: odTab === 'passed' ? '' : 'When' }), h('span', { text: '' })])]);
    list.slice(0, 60).forEach(function (m, i) { box.appendChild(odRow(m, i)); });
    main.appendChild(box);
    main.appendChild(h('div', { class: 'note', style: 'margin-top:10px' }, [list.length > 60 ? 'Showing the first 60 of ' + list.length + '. ' : '', 'Most awaited first, then newest. Enter saves a row.']));
    window.scrollTo(0, y);
    if (aid) { var b = $(aid); if (b && b !== document.activeElement) b.focus({ preventScroll: true }); }
    odWikiNext();
  }
  function platformField(label, withTv, note) {
    var cur = draft.platform || '', used = {};
    movies.forEach(function (m) { var p = (m.data.platform || '').trim(); if (p) used[p] = 1; });
    var known = OTT_LIST.concat(TV_LIST), lower = known.map(function (x) { return x.toLowerCase(); });
    var extra = Object.keys(used).filter(function (p) { return lower.indexOf(p.toLowerCase()) === -1; }).sort();
    var sel = h('select', { id: 'f_platform', class: 'in', disabled: !canWrite });
    var opt = function (v, t) { return h('option', { value: v, text: t || v, selected: v === cur }); };
    sel.appendChild(opt('', withTv ? 'Not set' : 'Not known'));
    sel.appendChild(h('optgroup', { label: 'Streaming services' }, OTT_LIST.map(function (x) { return opt(x); })));
    if (withTv) sel.appendChild(h('optgroup', { label: 'TV channels' }, TV_LIST.map(function (x) { return opt(x); })));
    if (extra.length) sel.appendChild(h('optgroup', { label: 'Also used on titles here' }, extra.map(function (x) { return opt(x); })));
    if (cur && known.indexOf(cur) === -1 && extra.indexOf(cur) === -1) sel.appendChild(opt(cur));
    sel.appendChild(h('option', { value: '__new__', text: '+ Add a new platform…' }));
    var box = h('input', { class: 'in', type: 'text', placeholder: 'Type the platform’s name, e.g. Lionsgate Play', hidden: true, disabled: !canWrite });
    sel.addEventListener('change', function () {
      if (sel.value === '__new__') { box.hidden = false; box.value = ''; box.focus(); return; }
      box.hidden = true; draft.platform = sel.value; touch();
    });
    box.addEventListener('input', function () { draft.platform = box.value.trim(); touch(); });
    return h('div', { class: 'field' }, [
      h('label', { class: 'l', for: 'f_platform' }, [label]), sel, box,
      h('span', { class: 'note', text: (note ? note + ' ' : '') + 'Pick from the list, or choose “+ Add a new platform…” to type one. A platform you add is offered on every title after that.' })
    ]);
  }

  // Cities for ticket booking links. Popular ones are always listed; any other city can be added per title.
  var POP_CITIES = ['Mumbai', 'Delhi-NCR', 'Bengaluru', 'Hyderabad', 'Chandigarh', 'Ahmedabad', 'Pune', 'Chennai', 'Kolkata', 'Kochi'];
  // Booking links by city. Older titles have a single bookingUrl, which was added for Bengaluru.
  function bookUrls(d) {
    var o = {}, src = d.bookingUrls || {};
    Object.keys(src).forEach(function (c) { var u = String(src[c] || '').trim(); if (u) o[c] = u; });
    if (d.bookingUrl && !o.Bengaluru && !('Bengaluru' in src)) o.Bengaluru = String(d.bookingUrl).trim();
    return o;
  }
  var OTHER_CITIES = ['Agra', 'Ajmer', 'Aligarh', 'Allahabad (Prayagraj)', 'Amravati', 'Amritsar', 'Anand', 'Asansol', 'Aurangabad', 'Bareilly', 'Belagavi', 'Bhavnagar', 'Bhilai', 'Bhopal', 'Bhubaneswar', 'Bikaner', 'Calicut (Kozhikode)', 'Coimbatore', 'Cuttack', 'Davanagere', 'Dehradun', 'Dhanbad', 'Durgapur', 'Erode', 'Gandhinagar', 'Goa', 'Gorakhpur', 'Guntur', 'Guwahati', 'Gwalior', 'Haridwar', 'Hubballi', 'Indore', 'Jabalpur', 'Jaipur', 'Jalandhar', 'Jammu', 'Jamnagar', 'Jamshedpur', 'Jodhpur', 'Kakinada', 'Kannur', 'Kanpur', 'Karimnagar', 'Kolhapur', 'Kollam', 'Kota', 'Kottayam', 'Kurnool', 'Lucknow', 'Ludhiana', 'Madurai', 'Mangaluru', 'Manipal', 'Meerut', 'Mohali', 'Moradabad', 'Mysuru', 'Nagpur', 'Nanded', 'Nashik', 'Nellore', 'Noida', 'Palakkad', 'Panipat', 'Patiala', 'Patna', 'Puducherry', 'Raipur', 'Rajahmundry', 'Rajkot', 'Ranchi', 'Rourkela', 'Salem', 'Sangli', 'Shillong', 'Shimla', 'Siliguri', 'Solapur', 'Srinagar', 'Surat', 'Thane', 'Thiruvananthapuram', 'Thrissur', 'Tiruchirappalli', 'Tirunelveli', 'Tirupati', 'Udaipur', 'Ujjain', 'Vadodara', 'Varanasi', 'Vellore', 'Vijayawada', 'Visakhapatnam', 'Warangal'];
  // Ticket booking URLs, one per city. The 10 popular cities always have a box; “+ Add” takes any other city.
  // Booking partners: partner 1 is bookingPlatform + bookingUrls (as before); more partners live in moreBooking [{ platform, urls }].
  var MAX_PARTNERS = 3;
  function morePartners() { if (!Array.isArray(draft.moreBooking)) draft.moreBooking = []; return draft.moreBooking; }
  function bkId(pi, c) { return 'f_bk_' + (pi ? pi + '_' : '') + c.toLowerCase().replace(/[^a-z0-9]+/g, '-'); }
  function bookingUrlsField(pi) {
    pi = pi || 0;
    var mp = pi ? morePartners()[pi - 1] : null, urls;
    if (pi) { var src = mp.urls || {}; urls = {}; Object.keys(src).forEach(function (c) { var u = String(src[c] || '').trim(); if (u) urls[c] = u; }); mp.urls = urls; }
    else urls = draft.bookingUrls = bookUrls(draft);
    var sync = function () { if (!pi) draft.bookingUrl = urls.Bengaluru || ''; touch(); if (bkRefresh) bkRefresh(); };
    var rows = h('div', { class: 'cityurls' });
    var idOf = function (c) { return bkId(pi, c); };
    var row = function (city, removable) {
      var inp = h('input', { id: idOf(city), class: 'in', type: 'url', placeholder: pi ? 'https://…' : 'https://in.bookmyshow.com/…', disabled: !canWrite });
      inp.value = urls[city] || '';
      inp.addEventListener('input', function () { var v = inp.value.trim(); if (v) urls[city] = v; else delete urls[city]; sync(); });
      var r = h('div', { class: 'cityrow' }, [h('label', { class: 'cl', for: idOf(city), text: city }), inp,
        removable ? h('button', { type: 'button', class: 'btn small', disabled: !canWrite, text: 'Remove', on: { click: function () { delete urls[city]; r.remove(); sync(); } } }) : h('span')]);
      return r;
    };
    POP_CITIES.forEach(function (c) { rows.appendChild(row(c, false)); });
    Object.keys(urls).filter(function (c) { return POP_CITIES.indexOf(c) === -1; }).sort().forEach(function (c) { rows.appendChild(row(c, true)); });
    var known = {}; OTHER_CITIES.forEach(function (c) { known[c] = 1; });
    movies.forEach(function (m) { Object.keys(m.data.bookingUrls || {}).forEach(function (c) { known[c] = 1; }); (m.data.moreBooking || []).forEach(function (p) { Object.keys((p && p.urls) || {}).forEach(function (c) { known[c] = 1; }); }); });
    var dl = h('datalist', { id: 'cityList' + (pi || '') }, Object.keys(known).filter(function (c) { return POP_CITIES.indexOf(c) === -1; }).sort().map(function (c) { return h('option', { value: c }); }));
    var add = h('input', { class: 'in', type: 'text', list: 'cityList' + (pi || ''), placeholder: 'Another city, e.g. Jaipur', disabled: !canWrite });
    var addIt = function () {
      var name = add.value.trim().replace(/\s+/g, ' '); if (!name) return;
      var all = POP_CITIES.concat(Object.keys(urls), Object.keys(known));
      var hit = all.filter(function (c) { return c.toLowerCase() === name.toLowerCase(); })[0]; if (hit) name = hit;
      var ex = $(idOf(name)); add.value = '';
      if (ex) { ex.focus(); return; }
      var r = row(name, true); rows.appendChild(r); r.querySelector('input').focus();
    };
    add.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addIt(); } });
    return h('div', { class: 'field wide' }, [h('label', { class: 'l' }, ['Ticket booking URLs by city']),
      h('span', { class: 'note', text: pi ? 'Only the cities this partner sells tickets in. Where two partners cover a city, Book tickets lets visitors choose.' : 'Visitors pick their city at the top of the site, and Book tickets opens that city’s link. Leave a city blank to hide the button there.' }),
      rows, h('div', { class: 'cityrow' }, [h('span', { class: 'cl', text: '+ Add a city' }), add, h('button', { type: 'button', class: 'btn small', disabled: !canWrite, text: 'Add', on: { click: addIt } })]), dl]);
  }

  // Ticket booking platform: a list, with “+ Add a new platform…” for anything else (offered on every title after that).
  var BOOK_LIST = ['BookMyShow', 'District', 'PVR INOX', 'Cinépolis', 'Miraj Cinemas', 'Movietime Cinemas', 'Carnival Cinemas', 'Rajhans Cinemas', 'Mukta A2 Cinemas', 'Ticketnew'];
  function bookingField(pi) {
    pi = pi || 0;
    var mp = pi ? morePartners()[pi - 1] : null, fid = 'f_bookingPlatform' + (pi ? '_' + pi : '');
    var get = function () { return (pi ? mp.platform : draft.bookingPlatform) || ''; }, set = function (v) { if (pi) mp.platform = v; else draft.bookingPlatform = v; };
    var cur = get(), extra = {};
    var addExtra = function (p) { p = (p || '').trim(); if (p && BOOK_LIST.indexOf(p) === -1) extra[p] = 1; };
    movies.forEach(function (m) { addExtra(m.data.bookingPlatform); (m.data.moreBooking || []).forEach(function (x) { addExtra(x && x.platform); }); });
    addExtra(cur);
    var opt = function (v, t) { return h('option', { value: v, text: t || v, selected: v === cur }); };
    var sel = h('select', { id: fid, class: 'in', disabled: !canWrite },
      [opt('', 'Not set')].concat(BOOK_LIST.map(function (x) { return opt(x); }), Object.keys(extra).sort().map(function (x) { return opt(x); }),
        [h('option', { value: '__new__', text: '+ Add a new platform…' })]));
    var box = h('input', { class: 'in', type: 'text', placeholder: 'Type the booking platform’s name', hidden: true, disabled: !canWrite });
    sel.addEventListener('change', function () {
      if (sel.value === '__new__') { box.hidden = false; box.value = ''; box.focus(); return; }
      box.hidden = true; set(sel.value); touch(); if (bkRefresh) bkRefresh();
    });
    box.addEventListener('input', function () { set(box.value.trim()); touch(); if (bkRefresh) bkRefresh(); });
    return h('div', { class: 'field' }, [h('label', { class: 'l', for: fid }, ['Ticket booking platform']), sel, box,
      h('span', { class: 'note', text: 'Names the Book tickets button, e.g. “Book on BookMyShow”.' })]);
  }

  // ---------- editor ----------
  function field(label, key, opts) {
    opts = opts || {};
    var id = 'f_' + key;
    var isMissing = REQUIRED.some(function (r) { return r[0] === key; }) && !draft[key];
    var input;
    if (opts.type === 'select') {
      input = h('select', { id: id, class: 'in' }, opts.options.map(function (o) { return h('option', { value: o, text: o, selected: draft[key] === o }); }));
    } else if (opts.type === 'textarea') {
      input = h('textarea', { id: id, class: 'in', rows: 4, placeholder: opts.placeholder || '' });
      input.value = draft[key] || '';
    } else {
      input = h('input', { id: id, class: 'in', type: opts.type || 'text', placeholder: opts.placeholder || '' });
      input.value = draft[key] || '';
    }
    if (opts.max) input.maxLength = opts.max;
    var count = opts.max ? h('span', { class: 'note', style: 'margin-left:auto', text: String(input.value.length) + ' / ' + opts.max }) : null;
    input.disabled = !canWrite;
    var pill = h('span', { class: 'miss', text: 'MISSING', hidden: !isMissing });
    input.addEventListener('input', function () {
      draft[key] = input.value; touch();
      if (count) count.textContent = input.value.length + ' / ' + opts.max;
      pill.hidden = !(REQUIRED.some(function (r) { return r[0] === key; }) && !input.value);
      if (key === 'title') { var t = $('pvTitle'); if (t) t.textContent = input.value || 'Untitled'; setDirty(true); }
      if (key === 'section') renderEditor();
    });
    return h('div', { class: 'field' + (opts.wide ? ' wide' : '') }, [
      h('label', { class: 'l', for: id }, [label, pill]), input,
      opts.note || count ? h('div', { style: 'display:flex;gap:12px;align-items:baseline' }, [opts.note ? h('span', { class: 'note', text: opts.note }) : null, count]) : null
    ]);
  }

  // Checking, uploading and putting an image on the draft, shared by the Images tab's drop zones and the quick
  // buttons under the preview, so the two cannot drift apart.
  function uploadTitleImage(kind, file) {
    if (!file) return Promise.reject(new Error('no file'));
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return Promise.reject(new Error('use a PNG, JPEG or WebP image'));
    if (file.size > 10 * 1024 * 1024) return Promise.reject(new Error('that image is over 10 MB'));
    var urlKey = kind + 'Url', idKey = kind + 'Id';
    return assets.upload(file).then(function (res) {
      draft[urlKey] = res.url; draft[idKey] = res.id; updatePreview();
      // The picture is kept straight away, so it takes no second click. Only these two fields go, never the whole
      // draft: save() writes every field and checks them all, so it would commit edits still being typed elsewhere
      // on the page. A title that has not been created yet has no document to write to, so that one waits for Save.
      var m = movies.filter(function (x) { return x.id === currentId; })[0];
      if (!m || !db || !canWrite) { touch(); return res; }
      var wasDirty = dirty, up = {};
      up[urlKey] = res.url; up[idKey] = res.id; up.updatedAt = new Date().toISOString();
      // A new banner starts on the automatic crop: a point chosen for the old picture would land somewhere else.
      if (kind === 'banner' && focusOf(m.data)) { up.bannerFocus = null; draft.bannerFocus = null; }
      return db.doc('movies/' + currentId).update(up).then(function () {
        m.data[urlKey] = res.url; m.data[idKey] = res.id; if (kind === 'banner' && 'bannerFocus' in up) m.data.bannerFocus = null;
        res.saved = true;
        if (!wasDirty) setDirty(false);
        return res;
      }).catch(function () { touch(); return res; }); // couldn't write it on its own: leave it for Save
    });
  }
  // The title page preview, which doubles as a drop target: an image dropped on the poster box becomes the poster,
  // one dropped anywhere else on the card becomes the banner. The Images tab keeps its own drop zones.
  function previewCard() {
    var poster = h('div', { class: 'pp', id: 'pvPoster', style: bgUrl(draft.posterUrl) });
    var hint = h('div', { class: 'pvdrop', 'aria-hidden': 'true' }, [h('span', { id: 'pvDropMsg', text: 'Drop to set the banner' })]);
    var card = h('div', { class: 'preview', 'aria-label': 'Title page preview' }, [
      h('div', { class: 'bg', id: 'pvBg', style: bgUrl(draft.bannerUrl) }),
      h('div', { class: 'fade' }),
      h('div', { class: 'in2' }, [
        poster,
        h('div', {}, [h('div', { class: 'tt', id: 'pvTitle', text: draft.title || 'Untitled' }), h('div', { class: 'sub', text: draft.subtitle || '' })])
      ]),
      hint
    ]);
    if (!canUpload) return card;
    var over = 0, kindFor = function (e) { return poster.contains(e.target) || e.target === poster ? 'poster' : 'banner'; };
    card.addEventListener('dragover', function (e) {
      e.preventDefault();
      card.classList.add('over');
      var msg = $('pvDropMsg'); if (msg) msg.textContent = 'Drop to set the ' + kindFor(e);
    });
    card.addEventListener('dragenter', function () { over++; });
    card.addEventListener('dragleave', function () { if (--over <= 0) { over = 0; card.classList.remove('over'); } });
    card.addEventListener('drop', function (e) {
      e.preventDefault(); over = 0; card.classList.remove('over');
      var kind = kindFor(e), f = e.dataTransfer && e.dataTransfer.files[0];
      if (!f) return;
      setStatus('Uploading the ' + kind + '…');
      uploadTitleImage(kind, f).then(function (res) {
        setStatus(res.saved ? 'Saved the ' + kind + '.' : 'Added the ' + kind + '. Save to keep it.');
        renderEditor();
      }).catch(function (err) { setStatus('Upload failed: ' + ((err && err.message) || 'error') + '.'); });
    });
    return card;
  }
  // Poster and banner straight from the preview card, so they can be added without opening the Images tab.
  function quickImage(kind) {
    var isPoster = kind === 'poster', urlKey = kind + 'Url', word = isPoster ? 'poster' : 'banner';
    var fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr', tabindex: '-1' });
    var pick = h('button', { type: 'button', class: 'btn small', disabled: !canUpload,
      text: (safeUrl(draft[urlKey]) ? 'Replace ' : '+ Add ') + word, on: { click: function () { fileIn.click(); } } });
    var openPrev = function () { if (safeUrl(draft[urlKey])) imagePreview(draft[urlKey], (isPoster ? 'Poster' : 'Banner') + ' of ' + (draft.title || 'this title'), isPoster ? 2 / 3 : 16 / 9); };
    // .btn sets display, which beats the hidden attribute, so the button is hidden by style instead.
    var view = h('button', { type: 'button', class: 'btn small', text: 'Preview', on: { click: openPrev } });
    var showView = function (on) { view.style.display = on ? '' : 'none'; };
    showView(!!safeUrl(draft[urlKey]));
    fileIn.addEventListener('change', function () {
      var f = fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      var was = pick.textContent; pick.disabled = true; pick.textContent = 'Uploading…';
      uploadTitleImage(kind, f).then(function (res) {
        pick.disabled = false; pick.textContent = 'Replace ' + word; showView(true);
        setStatus(res.saved ? 'Saved the ' + word + '.' : 'Added the ' + word + '. Save to keep it.');
      }).catch(function (e) {
        pick.disabled = false; pick.textContent = was;
        setStatus('Upload failed: ' + ((e && e.message) || 'error') + '.');
      });
    });
    return h('span', { style: 'display:inline-flex;gap:6px;align-items:center' }, [pick, view, fileIn]);
  }

  function imageSlot(kind) {
    var isPoster = kind === 'poster';
    var urlKey = kind + 'Url', idKey = kind + 'Id';
    var errEl = h('span', { class: 'err', hidden: true });
    var warnEl = h('span', { class: 'warn', hidden: true });
    var fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr', id: 'file_' + kind, tabindex: '-1' });
    var drop = h('div', { class: 'drop ' + kind + (draft[urlKey] ? ' has' : ''), style: bgUrl(draft[urlKey]) });
    var hint = h('div', { class: 'hint' }, [
      h('div', { style: 'font-weight:600;color:var(--text)', text: isPoster ? 'Poster / thumbnail' : 'Banner / backdrop' }),
      h('div', { text: isPoster ? '2:3 · e.g. 1000 × 1500 px' : '16:9 · e.g. 1920 × 1080 px' }),
      h('div', { text: canUpload ? 'Drop an image here or choose a file' : 'Uploads need editor access' })
    ]);
    var pick = h('button', { type: 'button', class: 'btn small primary', text: draft[urlKey] ? 'Replace' : 'Choose image', disabled: !canUpload,
      on: { click: function () { fileIn.click(); } } });
    var remove = draft[urlKey] ? h('button', { type: 'button', class: 'btn small', text: 'Remove', disabled: !canWrite,
      on: { click: function () { draft[urlKey] = ''; draft[idKey] = ''; touch(); renderEditor(); } } }) : null;
    var openPrev = function () { if (safeUrl(draft[urlKey])) imagePreview(draft[urlKey], (isPoster ? 'Poster' : 'Banner') + ' of ' + (draft.title || 'this title'), isPoster ? 2 / 3 : 16 / 9); };
    var view = draft[urlKey] ? h('button', { type: 'button', class: 'btn small', text: 'Preview', on: { click: openPrev } }) : null;
    drop.appendChild(hint);
    drop.appendChild(h('div', { class: 'acts' }, [pick, view, remove]));
    // Clicking the image itself (not its buttons) opens the larger preview too.
    drop.addEventListener('click', function (e) { if (e.target === drop || e.target === hint || hint.contains(e.target)) openPrev(); });

    function handle(file) {
      errEl.hidden = true; warnEl.hidden = true;
      if (!file) return;
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { errEl.textContent = 'Use a PNG, JPEG or WebP image.'; errEl.hidden = false; return; }
      if (file.size > 10 * 1024 * 1024) { errEl.textContent = 'That image is over 10 MB.'; errEl.hidden = false; return; }
      var img = new Image(); var obj = URL.createObjectURL(file);
      img.onload = function () {
        var want = isPoster ? 2 / 3 : 16 / 9, got = img.naturalWidth / img.naturalHeight;
        URL.revokeObjectURL(obj);
        if (Math.abs(got - want) / want > 0.06) {
          warnEl.textContent = 'This image is ' + img.naturalWidth + ' × ' + img.naturalHeight + ' px; it will be cropped to ' + (isPoster ? '2:3.' : '16:9.');
          warnEl.hidden = false;
        }
      };
      img.src = obj;
      pick.disabled = true; pick.textContent = 'Uploading…';
      uploadTitleImage(kind, file).then(function (res) {
        drop.classList.add('has'); drop.setAttribute('style', bgUrl(res.url));
        pick.disabled = false; pick.textContent = 'Replace';
        if (!view) { view = h('button', { type: 'button', class: 'btn small', text: 'Preview', on: { click: openPrev } }); pick.parentNode.insertBefore(view, pick.nextSibling); }
        updatePreview();
        if (res.saved) setStatus('Saved the ' + kind + '.');
      }).catch(function (e) {
        pick.disabled = false; pick.textContent = draft[urlKey] ? 'Replace' : 'Choose image';
        errEl.textContent = 'Upload failed' + (e && e.message ? ': ' + e.message : '') + '.'; errEl.hidden = false;
      });
    }
    fileIn.addEventListener('change', function () { handle(fileIn.files[0]); fileIn.value = ''; });
    if (canUpload) {
      drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
      drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); handle(e.dataTransfer.files[0]); });
    }
    var label = h('span', { class: 'l' }, [isPoster ? 'Poster (used for thumbnails)' : 'Banner (title page and home carousel)',
      h('span', { class: 'miss', text: 'MISSING', hidden: !!draft[urlKey] })]);
    // Banner crop: what stays in view where the banner is cut (phones, desktop banner strip). Saved straight away.
    var saved = !isPoster && movies.filter(function (x) { return x.id === currentId; })[0];
    if (saved && safeUrl(draft.bannerUrl)) {
      var fNow = focusOf(saved.data);
      drop.lastChild.appendChild(h('button', { type: 'button', class: 'btn small', 'aria-expanded': String(cropOpen === 'title:' + saved.id), text: fNow ? 'Banner crop · manual' : 'Banner crop',
        on: { click: function (e) { e.stopPropagation(); cropOpen = cropOpen === 'title:' + saved.id ? '' : 'title:' + saved.id; renderEditor(); } } }));
    }
    return h('div', { class: 'field' }, [label, drop, fileIn, warnEl, errEl]);
  }
  // The Banner crop editor under the Images boxes, full width, when its button is open.
  function titleCropBox() {
    var saved = movies.filter(function (x) { return x.id === currentId; })[0];
    if (!saved || !safeUrl(draft.bannerUrl) || cropOpen !== 'title:' + saved.id) return null;
    return h('div', { style: 'margin-top:12px;display:flex' }, [cropEditor({ id: saved.id, data: Object.assign({}, saved.data, { bannerUrl: draft.bannerUrl, videos: draft.videos || saved.data.videos }) }, 'banner', function () { cropOpen = ''; renderEditor(); })]);
  }

  function videoSlot() {
    var errEl = h('span', { class: 'err', hidden: true });
    var fileIn = h('input', { type: 'file', accept: 'video/mp4,video/webm', class: 'sr', id: 'file_trailer', tabindex: '-1' });
    var url = safeUrl(draft.trailerFileUrl);
    var box = h('div', { class: 'drop banner clip' + (url ? ' has' : ''), style: 'padding:0;overflow:hidden' });
    if (url) {
      var vid = h('video', { src: url, controls: true, playsinline: true, preload: 'metadata', style: 'width:100%;height:100%;object-fit:cover;background:#000' });
      vid.setAttribute('aria-label', 'Trailer clip preview');
      box.appendChild(vid);
    } else {
      box.appendChild(h('div', { class: 'hint', style: 'padding:12px' }, [
        h('div', { style: 'font-weight:600;color:var(--text)', text: 'Trailer clip (plays in the home banner)' }),
        h('div', { text: 'MP4 or WebM · up to 20 MB · 16:9' }),
        h('div', { text: canUpload ? 'Drop a video here or choose a file' : 'Uploads need editor access' })
      ]));
    }
    var pick = h('button', { type: 'button', class: 'btn small primary', text: url ? 'Replace clip' : 'Choose video', disabled: !canUpload, on: { click: function () { fileIn.click(); } } });
    var remove = url ? h('button', { type: 'button', class: 'btn small', text: 'Remove clip', disabled: !canWrite, on: { click: function () { draft.trailerFileUrl = ''; draft.trailerFileId = ''; touch(); renderEditor(); } } }) : null;
    function handle(file) {
      errEl.hidden = true;
      if (!file) return;
      if (!/^video\/(mp4|webm)$/.test(file.type)) { errEl.textContent = 'Use an MP4 or WebM video.'; errEl.hidden = false; return; }
      if (file.size > 20 * 1024 * 1024) { errEl.textContent = 'That file is ' + Math.round(file.size / 1048576) + ' MB. Clips must be 20 MB or less: trim it or export at a lower bitrate.'; errEl.hidden = false; return; }
      pick.disabled = true; pick.textContent = 'Uploading…';
      assets.upload(file).then(function (res) {
        draft.trailerFileUrl = res.url; draft.trailerFileId = res.id; touch(); renderEditor();
      }).catch(function (e) {
        pick.disabled = false; pick.textContent = url ? 'Replace clip' : 'Choose video';
        errEl.textContent = 'Upload failed' + (e && e.message ? ': ' + e.message : '') + '.'; errEl.hidden = false;
      });
    }
    fileIn.addEventListener('change', function () { handle(fileIn.files[0]); fileIn.value = ''; });
    if (canUpload) {
      box.addEventListener('dragover', function (e) { e.preventDefault(); box.classList.add('over'); });
      box.addEventListener('dragleave', function () { box.classList.remove('over'); });
      box.addEventListener('drop', function (e) { e.preventDefault(); box.classList.remove('over'); handle(e.dataTransfer.files[0]); });
    }
    return h('div', { class: 'field' }, [
      box, h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [pick, remove]), fileIn, errEl,
      h('span', { class: 'note', text: 'YouTube links can’t play inside the page, so upload the clip here to have ▶ Trailer play in the banner. Without a clip, ▶ Trailer opens the YouTube link instead.' })
    ]);
  }
  function updatePreview() {
    var bg = $('pvBg'), pp = $('pvPoster');
    if (bg) bg.setAttribute('style', bgUrl(draft.bannerUrl));
    if (pp) pp.setAttribute('style', bgUrl(draft.posterUrl));
  }

  // Under each cast row: tells you whether the name is a known person, offers close matches, or lets you add them.
  function knownPersonKeys() {
    var k = {}; Object.keys(people).forEach(function (x) { k[x] = 1; });
    // saved titles (including the saved version of this one); unsaved new names count as new
    movies.forEach(function (m) { (m.data.cast || []).forEach(function (c) { var x = personKey(c.name); if (x) k[x] = 1; }); });
    return k;
  }
  function castHint(item, redraw) {
    var el = h('div', { class: 'note', style: 'margin:-2px 0 6px 56px;display:flex;flex-wrap:wrap;gap:6px;align-items:center' });
    function update() {
      el.innerHTML = '';
      var name = (item.name || '').trim(), k = personKey(name);
      if (!k) { el.hidden = true; return; }
      el.hidden = false;
      if (knownPersonKeys()[k]) { el.appendChild(h('span', {}, ['✓ ', h('a', { href: '/person/' + k, target: '_blank', rel: 'noopener', text: '/person/' + k })])); return; }
      var sim = similarPeople(name).slice(0, 3);
      el.appendChild(h('span', { class: 'warn', text: sim.length ? 'Not in your cast list. Did you mean' : 'New person — not in your cast list yet.' }));
      sim.forEach(function (p) { el.appendChild(h('button', { type: 'button', class: 'btn small', style: 'height:28px', text: p.name, on: { click: function () { item.name = p.name; touch(); redraw(); } } })); });
      el.appendChild(h('button', { type: 'button', class: 'btn small primary', style: 'height:28px', disabled: !canWrite, text: sim.length ? 'No — add “' + name + '” as new' : 'Add with details', on: { click: function () {
        openPersonForm({ name: name, onSaved: function (finalName) { item.name = finalName; touch(); redraw(); } });
      } } }));
    }
    update();
    return { el: el, update: update };
  }
  // Cast name cell: a picked person is locked (remove the row to change it); an empty row is a search-and-pick box.
  function castNameLocked(item) {
    var k = personKey(item.name);
    return h('div', { class: 'cname' }, [
      h('strong', { text: item.name }),
      h('a', { href: '/person/' + k, target: '_blank', rel: 'noopener', text: '/person/' + k })
    ]);
  }
  function castPicker(id, onPick) {
    var wrap = h('div', { class: 'pick' });
    var inp = h('input', { id: id, class: 'in', placeholder: 'Search cast & crew…', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-controls': id + '_lb', disabled: !canWrite });
    var lb = h('ul', { id: id + '_lb', class: 'picklist', role: 'listbox', hidden: true });
    var opts = [], active = -1;
    function close() { lb.hidden = true; inp.setAttribute('aria-expanded', 'false'); active = -1; }
    function choose(o) { close(); if (o.add) openPersonForm({ name: o.add, onSaved: onPick }); else onPick(o.name); }
    function setActive(i) {
      active = i;
      Array.prototype.forEach.call(lb.children, function (li, j) { li.setAttribute('aria-selected', String(j === i)); });
      if (i >= 0) { inp.setAttribute('aria-activedescendant', id + '_o' + i); var li = lb.children[i]; if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' }); }
      else inp.removeAttribute('aria-activedescendant');
    }
    function render() {
      var q = inp.value.trim(), qk = personKey(q), ql = q.toLowerCase();
      var list = allPeople();
      var hits = !q ? list.slice(0, 8) : list.filter(function (p) {
        return p.name.toLowerCase().indexOf(ql) !== -1 || (qk && p.key.indexOf(qk) !== -1);
      }).sort(function (a, b) {
        var as = a.name.toLowerCase().indexOf(ql) === 0 ? 0 : 1, bs = b.name.toLowerCase().indexOf(ql) === 0 ? 0 : 1;
        return as - bs || b.titles.length - a.titles.length;
      }).slice(0, 8);
      if (q && hits.length < 3) similarPeople(q, list).forEach(function (p) { if (hits.length < 8 && !hits.some(function (x) { return x.key === p.key; })) hits.push(p); });
      opts = hits.map(function (p) { return { name: p.name, key: p.key, sub: p.titles.length ? p.titles.length + (p.titles.length === 1 ? ' title' : ' titles') : 'no titles yet' }; });
      var exact = qk && hits.some(function (p) { return p.key === qk; });
      if (q && !exact) opts.push({ add: q });
      lb.innerHTML = '';
      if (!opts.length) { lb.appendChild(h('li', { class: 'none', text: 'Type a name to search' })); }
      opts.forEach(function (o, i) {
        var li = h('li', { id: id + '_o' + i, role: 'option', 'aria-selected': 'false', class: o.add ? 'add' : '' },
          o.add ? ['+ Add new person “' + o.add + '”'] : [h('span', { text: o.name }), h('small', { text: o.sub })]);
        li.addEventListener('mousedown', function (e) { e.preventDefault(); choose(o); });
        lb.appendChild(li);
      });
      lb.hidden = false; inp.setAttribute('aria-expanded', 'true'); setActive(q && opts.length ? 0 : -1);
    }
    inp.addEventListener('input', render);
    inp.addEventListener('focus', render);
    inp.addEventListener('blur', function () { setTimeout(close, 120); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (lb.hidden) render(); setActive(Math.min(active + 1, opts.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
      else if (e.key === 'Enter') { e.preventDefault(); if (!lb.hidden && active >= 0 && opts[active]) choose(opts[active]); }
      else if (e.key === 'Escape') { close(); }
    });
    wrap.appendChild(inp); wrap.appendChild(lb);
    return wrap;
  }
  // ---------- box office: daily rows and the CSV import ----------
  function boNum(v) { var x = parseFloat(String(v == null ? '' : v).replace(/[,₹\s]|cr(ore)?s?\.?$/ig, '')); return isFinite(x) ? x : null; }
  function boStr(v) { var x = boNum(v); return x == null ? '' : String(Math.round(x * 100) / 100); }
  // Sorts the daily rows, drops empty ones, and lets the newest row fill the summary fields (unless they're already newer).
  function deriveBo(body) {
    var rows = (body.boDaily || []).map(function (r) { return { date: String(r.date || '').trim(), nett: boStr(r.nett), dgross: boStr(r.dgross), tnett: boStr(r.tnett), gross: boStr(r.gross), world: boStr(r.world), langs: String(r.langs || '').trim(), chg: r.chg != null && r.chg !== '' ? String(r.chg) : '' }; })
      .filter(function (r) { return /^\d{4}-\d{2}-\d{2}$/.test(r.date) && (r.nett || r.tnett || r.gross || r.world); });
    var seen = {}; rows = rows.filter(function (r) { if (seen[r.date]) return false; seen[r.date] = 1; return true; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    rows.forEach(function (r) { Object.keys(r).forEach(function (k) { if (r[k] === '') delete r[k]; }); });
    if (!rows.length) { delete body.boDaily; return body; }
    body.boDaily = rows;
    var last = rows[rows.length - 1];
    if (body.boUpdated && /^\d{4}-\d{2}-\d{2}$/.test(body.boUpdated) && body.boUpdated > last.date) return body;
    body.boUpdated = last.date;
    if (last.nett) {
      body.boDay = last.nett;
      var prevDate = new Date(Date.parse(last.date + 'T00:00:00') - 864e5), pd = prevDate.getFullYear() + '-' + String(prevDate.getMonth() + 1).padStart(2, '0') + '-' + String(prevDate.getDate()).padStart(2, '0');
      var prev = rows.filter(function (r) { return r.date === pd && r.nett; })[0];
      body.boDayChg = prev ? String(Math.round(1000 * (boNum(last.nett) - boNum(prev.nett)) / boNum(prev.nett)) / 10) : (last.chg || '');
    }
    if (last.tnett) body.boNett = last.tnett;
    if (last.gross) body.boGross = last.gross;
    if (last.world) body.boWorld = last.world;
    return body;
  }
  function parseCsv(text) {
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim(); }); });
  }
  var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function normT(t) { return String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ''); }
  // ---------- YouTube dates: each video's upload date from YouTube (songs, trailers, teasers, promos…), stored as publishedAt ----------
  // Uses /api/views, so the key stays on Vercel (YT_API_KEY). 50 videos per request, 1 of the 10,000 daily units each.
  // New links get their date in the title editor at once (ytDateNote); this tool fills older ones and keeps them fresh.
  // YouTube asks that stored API data be refreshed within 30 days: a video is due again 13 days after it was checked (ytCheckedAt),
  // so a run on the 1st and 15th of each month (the reminder's schedule) keeps every date under about 17 days old.
  // Saves only the videos list; the title's "last updated" date is left alone.
  function ytDates() {
    var day = todayStr(), due = new Date(Date.now() - 13 * 864e5).toLocaleDateString('en-CA');
    var songs = [], byM = {};
    movies.forEach(function (m) { (m.data.videos || []).forEach(function (v, i) {
      var id = ytIdOf(v.url); if (!id) return;
      songs.push({ m: m, i: i, id: id, has: !!v.publishedAt, fresh: !!v.ytCheckedAt && v.ytCheckedAt >= due });
    }); });
    var todo = songs.filter(function (s) { return !s.fresh; });
    var box = h('div', { class: 'boimp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'YouTube dates' }), panel = h('div', { class: 'boimp-in' }); box.appendChild(panel);
    var stop = false, close = function () { stop = true; box.remove(); document.removeEventListener('keydown', onKey); };
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    panel.appendChild(h('div', { class: 'head' }, [h('h2', { text: 'YouTube dates for videos' }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })]));
    var dated = songs.filter(function (s) { return s.has; }).length;
    panel.appendChild(h('p', { class: 'note', text: songs.length.toLocaleString('en-IN') + ' videos (songs, trailers, teasers and more) · ' + dated.toLocaleString('en-IN') + ' have a YouTube date · ' + todo.length.toLocaleString('en-IN') + ' need one or are due a refresh (YouTube asks for stored data to be refreshed within 30 days).' }));
    var ids = []; todo.forEach(function (s) { if (ids.indexOf(s.id) === -1) ids.push(s.id); });
    var calls = Math.ceil(ids.length / 50), msg = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
    var go = h('button', { type: 'button', class: 'btn primary', disabled: !todo.length, text: todo.length ? 'Fetch dates (' + calls + ' YouTube request' + (calls === 1 ? '' : 's') + ')' : 'All dates are up to date', on: { click: start } });
    panel.appendChild(h('div', {}, [go])); panel.appendChild(msg);
    document.body.appendChild(box);
    function start() {
      go.disabled = true; var got = {}, missing = {}, b = 0, failed = '';
      function batch() {
        if (stop) return;
        if (b >= ids.length) return save();
        var part = ids.slice(b, b + 50); b += 50;
        msg.textContent = 'Asking YouTube… ' + Math.min(b, ids.length).toLocaleString('en-IN') + ' of ' + ids.length.toLocaleString('en-IN');
        fetch('/api/views?ids=' + part.join(',')).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); }).then(function (x) {
          if (!x.ok) { failed = (x.j && x.j.error) || 'YouTube didn’t answer.'; return save(); }
          part.forEach(function (id) { if (x.j.dates && x.j.dates[id]) got[id] = x.j.dates[id]; else missing[id] = 1; });
          batch();
        }).catch(function () { failed = 'Couldn’t reach /api/views.'; save(); });
      }
      function save() {
        var mids = {}; todo.forEach(function (s) { if (got[s.id] || missing[s.id]) mids[s.m.id] = 1; });
        var list = Object.keys(mids), done = 0, wrote = 0, errs = 0, k = 0;
        if (!list.length) { msg.textContent = failed || 'Nothing to save.'; return; }
        function next() {
          if (stop) return;
          if (k >= list.length) {
            var miss = Object.keys(missing).length;
            msg.textContent = (failed ? 'Stopped early: ' + failed + ' ' : '') + 'Saved dates for ' + wrote.toLocaleString('en-IN') + ' videos across ' + done.toLocaleString('en-IN') + ' titles.' + (miss ? ' ' + miss + ' videos weren’t found on YouTube (removed or private); they keep no date.' : '') + (errs ? ' ' + errs + ' titles couldn’t be saved; run it again.' : '');
            return;
          }
          var id = list[k++], m = movies.find(function (x) { return x.id === id; }); if (!m) return next();
          var vs = (m.data.videos || []).map(function (v) {
            var yt = ytIdOf(v.url); if (!yt) return v;
            if (got[yt]) { wrote++; return Object.assign({}, v, { publishedAt: got[yt], ytCheckedAt: day }); }
            if (missing[yt]) { var o = Object.assign({}, v, { ytCheckedAt: day }); delete o.publishedAt; return o; }
            return v;
          });
          db.doc('movies/' + id).update({ videos: vs }).then(function () { done++; }).catch(function () { errs++; }).then(function () {
            msg.textContent = 'Saving… ' + k.toLocaleString('en-IN') + ' of ' + list.length.toLocaleString('en-IN') + ' titles'; next();
          });
        }
        next();
      }
      batch();
    }
  }
  // ---------- Find trailers: YouTube search for titles in the current list that have no trailer ----------
  // Runs in this browser with the YouTube key kept here. A search costs 100 of YouTube's 10,000 daily units, so one run covers up to 90 titles.
  // Matches are only suggestions: tick the ones from an official channel (the studio, TV channel or streaming service), then Apply.
  var OFFICIAL_CH = /(altt|alt ?balaji|jio ?cinema|jio ?hotstar|disney\+? ?hotstar|\bhotstar\b|\bvoot\b|colors ?(tv|marathi|bangla|kannada|gujarati|odia|tamil)?|star ?plus|star ?bharat|star ?jalsha|star ?pravah|star ?vijay|star ?maa|asianet|sony ?(liv|sab|entertainment|tv|marathi|yay)|\bsony\b|\bset india\b|zee ?(5|tv|tamil|telugu|marathi|bangla|kannada|keralam|zindagi|music)?|\bzee\b|netflix|prime ?video|amazon ?mx|mx ?player|\baha\b|hoichoi|sun ?(tv|nxt)|tvf|the viral fever|dice media|pocket aces|ullu|eros ?now|shemaroo|hungama|discovery\+?|sonyliv|&tv|and ?tv|dangal|yash ?raj|dharma|t-series|excel|tips official|saregama|lyca|hombale|mythri|sun pictures|red chillies|applause|banijay|endemol|balaji)/i;
  function findTrailers(list) {
    var todo = list.filter(function (m) { return missingTrailer(m.data); });
    var box = h('div', { class: 'boimp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Find trailers' });
    var panel = h('div', { class: 'boimp-in' }); box.appendChild(panel);
    var stop = false, close = function () { stop = true; box.remove(); document.removeEventListener('keydown', onKey); };
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    var head = function (extra) { return h('div', { class: 'head' }, [h('h2', { text: 'Find trailers' }), h('span', { style: 'display:flex;gap:8px' }, [extra, h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })])]); };
    var MAX = 90, run = todo.slice(0, MAX);
    panel.appendChild(head(null));
    if (!todo.length) { panel.appendChild(h('p', { class: 'note', text: 'Every title in this list already has a trailer.' })); document.body.appendChild(box); return; }
    panel.appendChild(h('p', { class: 'note', text: todo.length + (todo.length === 1 ? ' title' : ' titles') + ' in this list have no trailer' + (todo.length > MAX ? '. YouTube allows about 95 searches a day, so this run covers the first ' + MAX + '; run it again tomorrow for the rest.' : '.') + ' You pick which matches to keep before anything is saved. Only tick videos from an official channel: the studio, the TV channel or the streaming service.' }));
    panel.appendChild(h('div', {}, [h('button', { type: 'button', class: 'btn primary', text: 'Search YouTube for ' + run.length + (run.length === 1 ? ' title' : ' titles'), on: { click: start } })]));
    document.body.appendChild(box);
    function short(n) { return n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0).replace(/\.0$/, '') + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'K' : String(n); }
    function statLine(o) { var a = []; if (o.views != null) a.push(short(o.views) + ' views'); if (o.likes != null) a.push(short(o.likes) + ' likes'); return a.join(' · '); }
    function dec(t) { var x = document.createElement('textarea'); x.innerHTML = t; return x.value; }
    function words(t) { return String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(function (w) { return w.length > 1 && ['the', 'and', 'of', 'season', 'part'].indexOf(w) === -1; }); }
    function rank(m, r) {
      var vt = dec(r.snippet.title), ch = dec(r.snippet.channelTitle), tw = words(m.data.title), lw = words(vt), hit = tw.filter(function (w) { return lw.indexOf(w) !== -1; }).length;
      var sc = (tw.length ? hit / tw.length : 0) * 4 + (/trailer|teaser|promo/i.test(vt) ? 2 : 0) + (OFFICIAL_CH.test(ch) ? 2 : 0) - (/reaction|review|explain|fan ?made|spoof|recap|status|edit\b|parody|breakdown|#shorts|full episode|episode \d/i.test(vt) ? 6 : 0);
      return { id: r.id.videoId, title: vt, ch: ch, sc: sc, full: tw.length && hit === tw.length, kind: /teaser/i.test(vt) ? 'Teaser' : /promo/i.test(vt) && !/trailer/i.test(vt) ? 'Promo' : 'Trailer' };
    }
    function start() {
      var key = ytKey(true); if (!key) return;
      var rows = run.map(function (m) { return { m: m, res: [], pick: 0, on: false, st: 'wait' }; }), i = 0, quota = false;
      panel.innerHTML = '';
      var apply = h('button', { type: 'button', class: 'btn primary', disabled: true, text: 'Searching…' });
      var prog = h('span', { class: 'note' });
      panel.appendChild(head(apply));
      panel.appendChild(h('div', { style: 'margin:4px 0 10px' }, [prog]));
      var tb = h('tbody'); panel.appendChild(h('div', { class: 'boimp-tbl' }, [h('table', {}, [h('thead', {}, [h('tr', {}, ['', 'Title', 'Video', 'Match · channel'].map(function (x) { return h('th', { text: x }); }))]), tb])]));
      panel.appendChild(h('p', { class: 'note', text: 'Ticked by default only when the title matches and the channel looks official. Check each channel name; untick anything that is a fan upload, a reaction or a re-upload. Applying adds the video to the title and, if it has no banner, uses the video’s HD frame as the banner.' }));
      var count = function () { var k = rows.filter(function (x) { return x.on; }).length; apply.textContent = 'Apply ' + k + (k === 1 ? ' trailer' : ' trailers'); apply.disabled = !k || !canWrite; };
      function drawRow(x) {
        var r = x.res[x.pick], tr = x.tr || (x.tr = h('tr')); tr.innerHTML = '';
        var cb = h('input', { type: 'checkbox', checked: x.on, disabled: !r, 'aria-label': 'Keep the match for ' + x.m.data.title, on: { change: function () { x.on = cb.checked; count(); } } });
        var sel = x.res.length > 1 ? h('select', { class: 'in', style: 'max-width:420px', 'aria-label': 'Other matches for ' + x.m.data.title, on: { change: function () { x.pick = +sel.value; x.on = false; drawRow(x); count(); } } },
          x.res.map(function (o, k) { return h('option', { value: String(k), selected: k === x.pick, text: (statLine(o) ? statLine(o) + ' — ' : '') + o.title + ' — ' + o.ch }); })) : null;
        tr.appendChild(h('td', {}, [cb]));
        tr.appendChild(h('td', {}, [h('b', { text: x.m.data.title }), h('div', { class: 'note', text: [x.m.data.section, x.m.data.platform, String(x.m.data.releaseDate || '').slice(0, 4)].filter(Boolean).join(' · ') })]));
        tr.appendChild(h('td', {}, r ? [h('a', { href: 'https://www.youtube.com/watch?v=' + r.id, target: '_blank', rel: 'noopener', style: 'display:flex;gap:10px;align-items:center;color:inherit' }, [h('img', { src: 'https://i.ytimg.com/vi/' + r.id + '/mqdefault.jpg', alt: '', width: 96, height: 54, style: 'border-radius:6px;flex:none' }), h('span', { text: r.title })]), sel] : [h('span', { class: 'note', text: x.st === 'wait' ? 'Waiting…' : x.st === 'quota' ? 'Not searched: YouTube’s daily limit is used up' : x.st === 'err' ? 'Search failed' : 'No match found' })]));
        tr.appendChild(h('td', {}, r ? [h('span', { class: 'bostat ' + (x.res[x.pick].full && OFFICIAL_CH.test(r.ch) ? 'ok' : 'warn'), text: r.kind }), h('div', { class: 'note', style: 'margin-top:4px', text: r.ch }), statLine(r) ? h('div', { class: 'note', style: 'margin-top:2px', text: statLine(r) }) : null] : []));
        if (!tr.parentNode) tb.appendChild(tr);
      }
      rows.forEach(drawRow);
      function next() {
        if (stop) return;
        if (i >= rows.length || quota) { rows.forEach(function (x) { if (x.st === 'wait') { x.st = 'quota'; drawRow(x); } }); prog.textContent = 'Done. ' + rows.filter(function (x) { return x.res.length; }).length + ' of ' + rows.length + ' have a match' + (quota ? '; YouTube’s daily limit ran out, run it again tomorrow for the rest.' : '.'); count(); return; }
        var x = rows[i++], tv = x.m.data.section === 'TV shows';
        prog.textContent = 'Searching ' + i + ' of ' + rows.length + '…';
        var q = x.m.data.title + (tv ? ' official trailer promo' : ' official trailer') + (x.m.data.languages ? ' ' + String(x.m.data.languages).split(/[,;]/)[0] : '');
        fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=6&fields=items(id/videoId,snippet(title,channelTitle))&q=' + encodeURIComponent(q) + '&key=' + encodeURIComponent(key))
          .then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.error) { if (/quota/i.test(JSON.stringify(j.error))) { quota = true; x.st = 'quota'; } else { x.st = 'err'; } drawRow(x); return; }
            x.res = (j.items || []).filter(function (r) { return r.id && r.id.videoId; }).map(function (r) { return rank(x.m, r); }).filter(function (o) { return o.sc > 1; }).sort(function (a, b) { return b.sc - a.sc; });
            x.st = 'done'; x.on = !!x.res[0] && x.res[0].full && OFFICIAL_CH.test(x.res[0].ch) && /trailer|teaser|promo/i.test(x.res[0].title); drawRow(x);
            // Views and likes for every match (1 quota unit for all of them), shown beside each choice so the real trailer stands out.
            if (!x.res.length) return;
            return fetch('https://www.googleapis.com/youtube/v3/videos?part=statistics&fields=items(id,statistics(viewCount,likeCount))&id=' + x.res.map(function (o) { return o.id; }).join(',') + '&key=' + encodeURIComponent(key))
              .then(function (r) { return r.json(); }).then(function (k) {
                var st = {}; ((k && k.items) || []).forEach(function (it) { st[it.id] = it.statistics || {}; });
                x.res.forEach(function (o) { var s2 = st[o.id]; if (s2) { o.views = s2.viewCount != null ? +s2.viewCount : null; o.likes = s2.likeCount != null ? +s2.likeCount : null; } });
                drawRow(x);
              }).catch(function () {});
          }).catch(function () { x.st = 'err'; drawRow(x); }).then(function () { count(); next(); });
      }
      next();
      apply.addEventListener('click', function () {
        var pick = rows.filter(function (x) { return x.on && x.res[x.pick]; }); if (!pick.length) return;
        apply.disabled = true; apply.textContent = 'Saving…';
        var ids = pick.map(function (x) { return x.res[x.pick].id; }), info = {};
        fetch('https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&fields=items(id,contentDetails/duration,snippet(publishedAt,thumbnails/maxres/url))&id=' + ids.join(',') + '&key=' + encodeURIComponent(key))
          .then(function (r) { return r.json(); }).then(function (j) { (j.items || []).forEach(function (it) { info[it.id] = it; }); }).catch(function () {})
          .then(function () {
            var day = new Date().toLocaleDateString('en-CA');
            return Promise.all(pick.map(function (x) {
              var r = x.res[x.pick], it = info[r.id] || {}, hd = !!(it.snippet && it.snippet.thumbnails && it.snippet.thumbnails.maxres);
              var cur = movies.find(function (m) { return m.id === x.m.id; }) || x.m, d = cur.data;
              var v = { kind: r.kind, title: 'Official ' + r.kind.toLowerCase(), url: 'https://www.youtube.com/watch?v=' + r.id, channel: r.ch, addedAt: day };
              var du = isoDur(it.contentDetails && it.contentDetails.duration); if (du) v.dur = du;
              if (it.snippet && it.snippet.publishedAt) { v.publishedAt = it.snippet.publishedAt; v.ytCheckedAt = day; }
              if (hd) { v.thumbUrl = 'https://i.ytimg.com/vi/' + r.id + '/maxresdefault.jpg'; v.thumbHd = true; }
              var up = { videos: (d.videos || []).concat([v]), updatedAt: new Date().toISOString() };
              if (!safeUrl(d.bannerUrl) && hd) up.bannerUrl = v.thumbUrl;
              return db.doc('movies/' + x.m.id).update(up);
            }));
          }).then(function () { close(); setStatus('Added ' + pick.length + (pick.length === 1 ? ' trailer' : ' trailers') + '. Deploy to show them on the site.'); })
          .catch(function (e) { apply.disabled = false; count(); setStatus('Saving failed: ' + (e && e.message || 'error')); });
      });
    }
  }
  // ---------- Find songs: match films with no songs against the uploads of official music-label channels ----------
  // Reads each label's whole upload list (1 quota unit per 50 videos, so a full run costs a few thousand of the 10,000 daily units)
  // and matches video titles like "Song | Film | Cast" or "Song (From \"Film\")" to films in the current list. Nothing is saved until you Apply.
  var SONG_LABELS = '@tseries @zeemusiccompany @SonyMusicIndia @saregamamusic @TipsOfficial @yrf @erosnowmusic @ShemarooFilmiGaane @UltraBollywood @JungleeMusic ' +
    '@SonyMusicSouth @thinkmusicindia @tseriestamil @SaregamaTamil @divomusicindia @adityamusic @LahariMusic @tseriestelugu @SaregamaTelugu @MangoMusic ' +
    '@AnandAudio @PRKAudio @Muzik247 @SaregamaMalayalam @ManoramaMusic @SVFMusic @SpeedRecords @WhiteHillMusic @ZeeMusicMarathi @ZeeMusicSouth';
  function findSongs(list) {
    var films = list.filter(function (m) { return m.data.section !== 'TV shows' && missingSongs(m.data) && normT(m.data.title).length >= 3; });
    var box = h('div', { class: 'boimp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Find songs' }), panel = h('div', { class: 'boimp-in' }); box.appendChild(panel);
    var stop = false, close = function () { stop = true; box.remove(); document.removeEventListener('keydown', onKey); };
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey); box.addEventListener('click', function (e) { if (e.target === box) close(); });
    var head = function (extra) { return h('div', { class: 'head' }, [h('h2', { text: 'Find songs' }), h('span', { style: 'display:flex;gap:8px' }, [extra, h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })])]); };
    panel.appendChild(head(null)); document.body.appendChild(box);
    if (!films.length) { panel.appendChild(h('p', { class: 'note', text: 'Every film in this list already has a song.' })); return; }
    var ta = h('textarea', { class: 'in', rows: 4, style: 'width:100%;font-size:13px', 'aria-label': 'Official music channels to read' }); ta.value = SONG_LABELS;
    panel.appendChild(h('p', { class: 'note', text: films.length + (films.length === 1 ? ' film' : ' films') + ' in this list have no songs. This reads every upload of the official music-label channels below and matches them to these films by name. Only these channels are used. Add or remove channels (their @handle) if you like. A full run takes about 10 minutes and a few thousand of YouTube’s 10,000 daily units. Nothing is saved until you review the matches and Apply.' }));
    panel.appendChild(ta);
    panel.appendChild(h('div', { style: 'margin-top:10px' }, [h('button', { type: 'button', class: 'btn primary', text: 'Find songs for ' + films.length + (films.length === 1 ? ' film' : ' films'), on: { click: start } })]));
    var BAD = /trailer|teaser|jukebox|making|behind the scenes|\bbts\b|reaction|\bscene\b|dialogue|promo\b|motion poster|interview|full movie|#shorts|\bshorts\b|status|announcement|glimpse|first look|launch|event|press meet|review|spoof|mashup|non ?stop|back to back|top \d|best of|hits of|audio launch|karaoke|instrumental cover|unplugged cover/i;
    var SONGY = /song|lyric|video|audio|title track|full|official|reprise|version|\(from /i;
    function filmKeys(vt) {
      var keys = [], t = vt.normalize('NFKD').replace(/[̀-ͯ]/g, '');
      var fm = t.match(/\(\s*from\s+["“']?([^"”')]+)["”']?\s*\)/i) || t.match(/\bfrom\s+["“]([^"”]+)["”]/i); if (fm) keys.push({ k: normT(fm[1]), how: 'from' });
      var segs = t.split(/\s*(?:\||｜|\s[–—-]\s)\s*/).map(function (x) { return x.trim(); }).filter(Boolean);
      segs.forEach(function (x, ix) {
        x = x.replace(/[(\[][^)\]]*[)\]]/g, ' ').replace(/\b(full|official|lyrical|lyric|video|audio|song|songs|movie|film|new|hindi|tamil|telugu|malayalam|kannada|bengali|punjabi|marathi|4k|hd)\b/gi, ' ').replace(/\s{2,}/g, ' ').trim();
        if (ix > 0 && x) keys.push({ k: normT(x), how: 'seg' });
      });
      var c = t.match(/^([^:|]{3,60}):\s*\S/); if (c) keys.push({ k: normT(c[1]), how: 'colon' });
      return keys;
    }
    function start() {
      var key = ytKey(true); if (!key) return;
      var handles = (ta.value.match(/@[\w.\-]+/g) || []).filter(function (x, i, a) { return a.indexOf(x) === i; });
      if (!handles.length) { setStatus('Add at least one channel @handle.'); return; }
      panel.innerHTML = '';
      var apply = h('button', { type: 'button', class: 'btn primary', disabled: true, text: 'Reading channels…' }), prog = h('div', { class: 'note', style: 'margin:4px 0 10px;white-space:pre-line' });
      panel.appendChild(head(apply)); panel.appendChild(prog);
      var byKey = {}, films2 = {}, units = 0, chans = [], quota = false, done = 0;
      films.forEach(function (m) { var k = normT(m.data.title); (films2[k] = films2[k] || []).push(m); });
      var api = function (path) { units++; return fetch('https://www.googleapis.com/youtube/v3/' + path + '&key=' + encodeURIComponent(key)).then(function (r) { return r.json(); }).then(function (j) { if (j && j.error) { if (/quota/i.test(JSON.stringify(j.error))) quota = true; throw new Error(j.error.message || 'YouTube error'); } return j; }); };
      var status = function () { prog.textContent = 'Channels read: ' + done + ' of ' + handles.length + ' · videos scanned: ' + chans.reduce(function (a, c) { return a + (c.n || 0); }, 0).toLocaleString('en-IN') + ' · YouTube units used: ' + units + (quota ? '\nYouTube’s daily limit ran out; showing what was read so far.' : '') + '\n' + chans.map(function (c) { return c.h + ': ' + (c.err ? c.err : c.name ? c.name + ' · ' + (c.n || 0).toLocaleString('en-IN') + ' videos' + (c.done ? '' : '…') : 'looking up…'); }).join('\n'); };
      function readChannel(hd) {
        var c = { h: hd, n: 0 }; chans.push(c); status();
        return api('channels?part=snippet,contentDetails&fields=items(id,snippet/title,contentDetails/relatedPlaylists/uploads)&forHandle=' + encodeURIComponent(hd)).then(function (j) {
          var it = j.items && j.items[0]; if (!it) { c.err = 'not found'; return; }
          c.name = it.snippet.title; var pl = it.contentDetails.relatedPlaylists.uploads;
          var page = function (tok) {
            if (stop || quota) return;
            return api('playlistItems?part=snippet&maxResults=50&playlistId=' + pl + '&fields=nextPageToken,items(snippet(title,publishedAt,resourceId/videoId))' + (tok ? '&pageToken=' + tok : '')).then(function (r) {
              (r.items || []).forEach(function (x) {
                var vt = dec(x.snippet.title), id = x.snippet.resourceId && x.snippet.resourceId.videoId; if (!id || BAD.test(vt)) return;
                c.n++;
                filmKeys(vt).forEach(function (fk) { if (films2[fk.k]) (byKey[fk.k] = byKey[fk.k] || []).push({ id: id, t: vt, ch: c.name, at: x.snippet.publishedAt, how: fk.how }); });
              });
              if (c.n % 2000 < 50) status();
              if (r.nextPageToken) return page(r.nextPageToken);
            });
          };
          return page('');
        }).catch(function (e) { if (!c.err) c.err = quota ? 'stopped: daily limit' : 'couldn’t read (' + (e && e.message || 'error') + ')'; }).then(function () { c.done = true; done++; status(); });
      }
      function short(n) { return n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0).replace(/\.0$/, '') + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'K' : String(n); }
    function statLine(o) { var a = []; if (o.views != null) a.push(short(o.views) + ' views'); if (o.likes != null) a.push(short(o.likes) + ' likes'); return a.join(' · '); }
    function dec(t) { var x = document.createElement('textarea'); x.innerHTML = t; return x.value; }
      var q = handles.slice(), workers = [];
      for (var w = 0; w < 4; w++) workers.push((function loop() { var hd = q.shift(); return hd && !stop ? readChannel(hd).then(loop) : Promise.resolve(); })());
      Promise.all(workers).then(function () { if (!stop) review(); });
      function review() {
        var rows = [];
        Object.keys(byKey).forEach(function (k) {
          var fl = films2[k]; if (!fl) return;
          var amb = fl.length > 1;
          fl.forEach(function (m) {
            var y = +String(m.data.releaseDate || '').slice(0, 4) || 0, seen = {};
            var vids = byKey[k].filter(function (v) { var vy = +String(v.at).slice(0, 4); return !y || y < 2009 || (vy >= y - 1 && vy <= y + 4); });
            vids.sort(function (a, b) { var r = function (v) { return /lyric/i.test(v.t) ? 1 : /audio/i.test(v.t) ? 2 : 0; }; return r(a) - r(b) || (a.at < b.at ? -1 : 1); });
            var songs = [];
            vids.forEach(function (v) { if (!SONGY.test(v.t) && v.how !== 'from') return; var n = songName(v.t, m.data.title), nk = normT(n); if (!nk || seen[nk] || nk === k) return; seen[nk] = 1; songs.push({ id: v.id, name: n, t: v.t, ch: v.ch, on: true }); });
            if (!songs.length) return;
            songs = songs.slice(0, 12);
            rows.push({ m: m, songs: songs, on: !amb, amb: amb });
          });
        });
        rows.sort(function (a, b) { return String(b.m.data.releaseDate || '').localeCompare(String(a.m.data.releaseDate || '')); });
        var nSongs = function () { return rows.reduce(function (a, r) { return a + (r.on ? r.songs.filter(function (s) { return s.on; }).length : 0); }, 0); };
        var count = function () { var f = rows.filter(function (r) { return r.on && r.songs.some(function (s) { return s.on; }); }).length, n = nSongs(); apply.textContent = 'Apply ' + n + ' songs to ' + f + (f === 1 ? ' film' : ' films'); apply.disabled = !n || !canWrite; };
        status();
        prog.textContent += '\n\nFound songs for ' + rows.length + ' of ' + films.length + ' films. Films that share their name with another film are unticked: check those. Untick any song that belongs to a different film.';
        var tb = h('tbody'); panel.appendChild(h('div', { class: 'boimp-tbl' }, [h('table', {}, [h('thead', {}, [h('tr', {}, ['', 'Film', 'Songs found (official channels)'].map(function (x) { return h('th', { text: x }); }))]), tb])]));
        rows.forEach(function (r) {
          var cb = h('input', { type: 'checkbox', checked: r.on, 'aria-label': 'Add songs to ' + r.m.data.title, on: { change: function () { r.on = cb.checked; count(); } } });
          tb.appendChild(h('tr', {}, [h('td', {}, [cb]),
            h('td', {}, [h('b', { text: r.m.data.title }), h('div', { class: 'note', text: [String(r.m.data.releaseDate || '').slice(0, 4), r.m.data.languages].filter(Boolean).join(' · ') }), r.amb ? h('span', { class: 'bostat warn', text: 'Same name as another film' }) : null]),
            h('td', {}, r.songs.map(function (s) {
              var sc = h('input', { type: 'checkbox', checked: s.on, 'aria-label': 'Keep ' + s.name, on: { change: function () { s.on = sc.checked; count(); } } });
              return h('label', { style: 'display:flex;gap:8px;align-items:center;margin:2px 0' }, [sc, h('a', { href: 'https://www.youtube.com/watch?v=' + s.id, target: '_blank', rel: 'noopener', title: s.t, text: s.name }), h('span', { class: 'note', text: '· ' + s.ch })]);
            }))]));
        });
        count();
        apply.onclick = function () {
          var pick = rows.filter(function (r) { return r.on && r.songs.some(function (s) { return s.on; }); }); if (!pick.length) return;
          apply.disabled = true; var day = new Date().toLocaleDateString('en-CA'), ok = 0, i = 0;
          var next = function () {
            if (i >= pick.length) { close(); setStatus('Added songs to ' + ok + (ok === 1 ? ' film' : ' films') + '. Run “Fill video lengths & singers” next, then deploy to show them on the site.'); return; }
            var r = pick[i++], cur = movies.find(function (m) { return m.id === r.m.id; }) || r.m, have = {};
            (cur.data.videos || []).forEach(function (v) { var id = ytIdOf(v.url); if (id) have[id] = 1; });
            var add = r.songs.filter(function (s) { return s.on && !have[s.id]; }).map(function (s) { return { kind: 'Song', title: s.name, url: 'https://www.youtube.com/watch?v=' + s.id, channel: s.ch, addedAt: day }; });
            apply.textContent = 'Saving ' + i + ' of ' + pick.length + '…';
            // Each new song's upload date from YouTube (the playlist's date is when it was added there, not uploaded).
            (add.length ? ytDatesOf(add.map(function (v) { return ytIdOf(v.url); })).then(function (dt) {
              if (dt) add.forEach(function (v) { var id = ytIdOf(v.url); if (dt[id]) { v.publishedAt = dt[id]; v.ytCheckedAt = day; } });
              return db.doc('movies/' + r.m.id).update({ videos: (cur.data.videos || []).concat(add), updatedAt: new Date().toISOString() }).then(function () { ok++; });
            }) : Promise.resolve())
              .catch(function (e) { setStatus('Saving ' + r.m.data.title + ' failed: ' + (e && e.message || 'error')); }).then(next);
          };
          next();
        };
      }
    }
  }

  // ---------- Find OTT: for titles with no "Now streaming on", read each one's English Wikipedia page for the streaming service ----------
  // Same Wikipedia reader as the OTT dates page (odWikiFind). Wikipedia is the only source: Google search has no free, allowed
  // way to be read from here, so it isn't used. Nothing is saved until Apply, and only the service name is set (never a link).
  function findOtt(list) {
    var films = list.filter(function (m) { return normT(m.data.title).length >= 3 && (missingOttName(m.data) || (String(m.data.platform || '').trim() && !safeUrl(m.data.platformUrl) && m.data.section !== 'In theatres')); });
    var box = h('div', { class: 'boimp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Find OTT' }), panel = h('div', { class: 'boimp-in' }); box.appendChild(panel);
    var stop = false, close = function () { stop = true; box.remove(); document.removeEventListener('keydown', onKey); };
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey); box.addEventListener('click', function (e) { if (e.target === box) close(); });
    var head = function (extra) { return h('div', { class: 'head' }, [h('h2', { text: 'Find OTT' }), h('span', { style: 'display:flex;gap:8px' }, [extra, h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })])]); };
    panel.appendChild(head(null)); document.body.appendChild(box);
    if (!films.length) { panel.appendChild(h('p', { class: 'note', text: 'Every released title in this list already has a “Now streaming on” and a Streaming platform URL.' })); return; }
    panel.appendChild(h('p', { class: 'note', text: films.length + (films.length === 1 ? ' title is' : ' titles are') + ' missing a “Now streaming on” or its Streaming platform URL. This reads each title’s English Wikipedia page for the streaming service that carries it (about a second each). Wikipedia is the only source used. It also picks up a link to the title on that service when the Wikipedia page already has one; otherwise you can paste the Streaming platform URL yourself (a search shortcut is provided). Nothing is saved until you Apply.' }));
    panel.appendChild(h('div', { style: 'margin-top:10px' }, [h('button', { type: 'button', class: 'btn primary', text: 'Find OTT for ' + films.length + (films.length === 1 ? ' title' : ' titles'), on: { click: start } })]));
    function start() {
      panel.innerHTML = '';
      var apply = h('button', { type: 'button', class: 'btn primary', disabled: true, text: 'Reading Wikipedia…' }), prog = h('div', { class: 'note', style: 'margin:4px 0 10px' });
      panel.appendChild(head(apply)); panel.appendChild(prog);
      var rows = [], i = 0, none = 0;
      function status() { prog.textContent = 'Read ' + i + ' of ' + films.length + ' · matched ' + rows.length + ' · nothing on Wikipedia for ' + none; }
      function count() { var n = rows.filter(function (r) { return r.on; }).length; apply.textContent = 'Apply ' + n + (n === 1 ? ' title' : ' titles'); apply.disabled = !n || !canWrite; }
      var tb = h('tbody'); panel.appendChild(h('div', { class: 'boimp-tbl' }, [h('table', {}, [h('thead', {}, [h('tr', {}, ['', 'Title', 'Streaming on (Wikipedia)', 'Streaming platform URL'].map(function (x) { return h('th', { text: x }); }))]), tb])]));
      function next() {
        if (stop) return;
        if (i >= films.length) { prog.textContent += '\nDone. Untick any that look wrong, then Apply.'; count(); return; }
        var m = films[i++];
        status();
        var have = String(m.data.platform || '').split('/')[0].trim(), urlOnly = !!have && !missingOttName(m.data);
        odWikiFind(m).then(function (r) {
          if (stop) return;
          if (urlOnly) { r = { svc: have, page: r && r.page || '', url: r && r.svc === have ? r.url : '', keep: true }; if (!r.url && !OTT_SEARCH[have]) { none++; r = null; } }
          if (!r) none++;
          else {
            var row = { m: m, svc: r.svc, page: r.page, url: r.url || '', keep: !!r.keep, on: !!r.url || !r.keep }; rows.push(row);
            var uIn = h('input', { class: 'in', type: 'url', placeholder: 'https://… (optional)', 'aria-label': 'Streaming platform URL for ' + m.data.title, value: row.url, style: 'min-width:220px', on: { input: function () { row.url = uIn.value.trim(); if (row.keep && typeof cb !== 'undefined') { cb.checked = row.on = !!row.url; count(); } } } });
            var sq = OTT_SEARCH[r.svc] ? h('a', { href: OTT_SEARCH[r.svc] + encodeURIComponent(m.data.title), target: '_blank', rel: 'noopener', text: 'Search ' + r.svc }) : null;
            var cb = h('input', { type: 'checkbox', checked: row.on, 'aria-label': 'Set ' + r.svc + ' for ' + m.data.title, on: { change: function () { row.on = cb.checked; count(); } } });
            tb.appendChild(h('tr', {}, [h('td', {}, [cb]),
              h('td', {}, [h('b', { text: m.data.title }), h('div', { class: 'note', text: [String(m.data.releaseDate || '').slice(0, 4), m.data.languages].filter(Boolean).join(' · ') })]),
              h('td', {}, [h('b', { text: r.svc }), h('div', { class: 'note' }, [r.page ? h('a', { href: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(r.page.replace(/ /g, '_')), target: '_blank', rel: 'noopener', text: 'Wikipedia: ' + r.page }) : (r.keep ? 'already set' : '')])]),
              h('td', {}, [uIn, h('div', { class: 'note', text: r.url ? 'From the Wikipedia page' : '' }), sq ? h('div', { class: 'note' }, [sq]) : ''])]));
          }
          status(); count(); setTimeout(next, 400);
        });
      }
      next();
      apply.onclick = function () {
        var pick = rows.filter(function (r) { return r.on; }); if (!pick.length) return;
        apply.disabled = true; var k = 0, ok = 0;
        var go = function () {
          if (k >= pick.length) { close(); setStatus('Updated “Now streaming on” / link for ' + ok + (ok === 1 ? ' title' : ' titles') + '. Deploy to show them on the site.'); return; }
          var r = pick[k++]; apply.textContent = 'Saving ' + k + ' of ' + pick.length + '…';
          var cur = movies.find(function (x) { return x.id === r.m.id; }) || r.m;
          if (!r.keep && String(cur.data.platform || '').trim()) { go(); return; }
          var up = r.keep ? {} : { platform: r.svc }, uu = String(r.url || '').trim(); if (uu && /^https:\/\/[^\s]+\.[^\s]+/.test(uu) && !safeUrl(cur.data.platformUrl)) up.platformUrl = uu; else if (uu) { setStatus('Skipped the link for ' + r.m.data.title + ': it must start with https://'); }
          if (!Object.keys(up).length) { go(); return; }
          db.doc('movies/' + r.m.id).update(up).then(function () { ok++; }).catch(function (e) { setStatus('Saving ' + r.m.data.title + ' failed: ' + (e && e.message || 'error')); }).then(go);
        };
        go();
      };
    }
  }
  function importBoCsv() {
    var fileIn = h('input', { type: 'file', accept: '.csv,text/csv', class: 'sr' });
    var box = h('div', { class: 'boimp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Import box office CSV' });
    var panel = h('div', { class: 'boimp-in' }); box.appendChild(panel);
    var close = function () { box.remove(); document.removeEventListener('keydown', onKey); };
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    function intro(msg) {
      panel.innerHTML = '';
      panel.appendChild(h('div', { class: 'head' }, [h('h2', { text: 'Import box office CSV' }), h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })]));
      panel.appendChild(h('p', { class: 'note', text: 'One row per film: Movie, India Gross, India Nett, Worldwide Gross, “<Month> <day> Nett” (that day’s India nett) and % Change. Figures in ₹ crore. The day’s date comes from that column’s name.' }));
      if (msg) panel.appendChild(h('p', { class: 'err', text: msg }));
      panel.appendChild(h('div', {}, [fileIn, h('button', { type: 'button', class: 'btn primary', text: 'Choose CSV file', on: { click: function () { fileIn.click(); } } })]));
    }
    fileIn.addEventListener('change', function () {
      var f = fileIn.files[0]; fileIn.value = ''; if (!f) return;
      f.text().then(function (txt) { preview(txt.replace(/^﻿/, ''), f.name); }).catch(function () { intro('Couldn’t read that file.'); });
    });
    function preview(txt, name) {
      var rows = parseCsv(txt); if (rows.length < 2) { intro('That file has no rows.'); return; }
      var hd = rows[0].map(function (x) { return String(x).trim(); }), find = function (re, not) { for (var i = 0; i < hd.length; i++) if (re.test(hd[i]) && !(not && not.test(hd[i]))) return i; return -1; };
      var cM = find(/^(movie|film|title)/i), cDay = find(/^([a-z]{3,9})\.?\s+(\d{1,2})\s+net/i);
      var cG = find(/india\s*gross/i), cN = find(/india\s*net/i), cW = find(/world/i), cC = find(/%|change/i);
      if (cM < 0) { intro('No “Movie” column in that file.'); return; }
      var yr = (String(name).match(/(20\d\d)/) || [])[1] || String(new Date().getFullYear()), date = '';
      if (cDay >= 0) { var mm = hd[cDay].match(/^([a-z]{3,9})\.?\s+(\d{1,2})/i), mo = MON[mm[1].slice(0, 3).toLowerCase()]; if (mo) date = yr + '-' + String(mo).padStart(2, '0') + '-' + String(+mm[2]).padStart(2, '0'); }
      var films = movies.filter(function (m) { return m.data.section !== 'TV shows'; });
      var items = rows.slice(1).map(function (r) {
        var t = String(r[cM] || '').trim(); if (!t) return null;
        var v = { nett: cDay >= 0 ? boStr(r[cDay]) : '', tnett: cN >= 0 ? boStr(r[cN]) : '', gross: cG >= 0 ? boStr(r[cG]) : '', world: cW >= 0 ? boStr(r[cW]) : '', chg: cC >= 0 ? boStr(r[cC]) : '' };
        var cands = films.filter(function (m) { return normT(m.data.title) === normT(t); });
        cands.sort(function (a, b) { var ta = a.data.section === 'In theatres' ? 1 : 0, tb = b.data.section === 'In theatres' ? 1 : 0; return tb - ta || String(b.data.releaseDate || '').localeCompare(String(a.data.releaseDate || '')); });
        var m = cands[0] || null, has = v.nett || v.tnett || v.gross || v.world;
        var odd = m && v.nett && v.tnett && v.nett === v.tnett && m.data.releaseDate && date && m.data.releaseDate < date;
        return { t: t, m: m, v: v, st: !has ? 'skip' : !m ? 'none' : odd ? 'check' : 'ok', on: has && m && !odd };
      }).filter(Boolean);
      panel.innerHTML = '';
      var dateIn = h('input', { type: 'date', class: 'in', value: date, style: 'width:auto' });
      var n = { ok: 0, check: 0, skip: 0, none: 0 }; items.forEach(function (x) { n[x.st]++; });
      var apply = h('button', { type: 'button', class: 'btn primary' });
      var count = function () { var k = items.filter(function (x) { return x.on; }).length; apply.textContent = 'Apply ' + k + (k === 1 ? ' update' : ' updates'); apply.disabled = !k || !canWrite; };
      var tag = { ok: ['Update', 'ok'], check: ['Check: day = total', 'warn'], skip: ['No figures · skipped', 'dim'], none: ['Not found', 'bad'] };
      var tb = h('tbody', {}, items.map(function (x) {
        var cb = x.st === 'ok' || x.st === 'check' ? h('input', { type: 'checkbox', checked: x.on, 'aria-label': 'Update ' + x.t, on: { change: function () { x.on = cb.checked; count(); } } }) : null;
        return h('tr', {}, [h('td', {}, [cb]), h('td', { text: x.t }), h('td', { class: x.m ? '' : 'dim', text: x.m ? (x.m.data.title + (x.m.data.releaseDate ? ' (' + String(x.m.data.releaseDate).slice(0, 4) + ')' : '')) : '–' }),
          h('td', { class: 'n', text: x.v.nett || '–' }), h('td', { class: 'n', text: x.v.tnett || '–' }), h('td', { class: 'n', text: x.v.world || '–' }), h('td', {}, [h('span', { class: 'bostat ' + tag[x.st][1], text: tag[x.st][0] })])]);
      }));
      panel.appendChild(h('div', { class: 'head' }, [h('h2', { text: 'Import box office CSV' }), h('span', { style: 'display:flex;gap:8px' }, [apply, h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', on: { click: close } })])]));
      panel.appendChild(h('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:6px 0 12px' }, [h('span', { class: 'note', text: name + ' · figures for' }), dateIn,
        h('span', { class: 'note', text: items.length + ' rows · ' + n.ok + ' to update · ' + n.check + ' to check · ' + n.skip + ' skipped · ' + n.none + ' not found' })]));
      panel.appendChild(h('div', { class: 'boimp-tbl' }, [h('table', {}, [h('thead', {}, [h('tr', {}, ['', 'Film in file', 'Matched title', 'That day’s nett', 'Total nett', 'Worldwide', 'Status'].map(function (x, i) { return h('th', { class: i >= 3 && i <= 5 ? 'n' : '', text: x }); }))]), tb])]));
      count();
      apply.addEventListener('click', function () {
        var d = dateIn.value; if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { setStatus('Pick the date these figures are for.'); dateIn.focus(); return; }
        var todo = items.filter(function (x) { return x.on && x.m; }); apply.disabled = true; apply.textContent = 'Saving…';
        Promise.all(todo.map(function (x) {
          var dd = clone(x.m.data), rows = (dd.boDaily || []).filter(function (r) { return r.date !== d; });
          var row = { date: d }; ['nett', 'tnett', 'gross', 'world', 'chg'].forEach(function (k) { if (x.v[k]) row[k] = x.v[k]; });
          var old = (dd.boDaily || []).filter(function (r) { return r.date === d; })[0]; if (old && old.langs) row.langs = old.langs;
          rows.push(row); var b = { boDaily: rows, boUpdated: dd.boUpdated || '' };
          deriveBo(b);
          var up = { boDaily: b.boDaily, updatedAt: new Date().toISOString() };
          ['boUpdated', 'boDay', 'boDayChg', 'boNett', 'boGross', 'boWorld'].forEach(function (k) { if (b[k] != null && b[k] !== dd[k]) up[k] = b[k]; });
          return db.doc('movies/' + x.m.id).update(up);
        })).then(function () { close(); setStatus('Box office updated for ' + todo.length + (todo.length === 1 ? ' film' : ' films') + '. Deploy to show it on the site.'); })
          .catch(function (e) { apply.disabled = false; count(); setStatus('Import failed: ' + (e && e.message || 'error')); });
      });
    }
    intro(); document.body.appendChild(box);
  }

  var CREDIT_CREW = /(director|producer|music|writer|screenplay|story|dialogue|composer|cinematograph|editor|lyric|singer|choreograph|designer|stunt|creator|created by)/i;
  var CREDITS = ['Actor', 'Director', 'Producer', 'Writer', 'Screenplay', 'Story', 'Dialogues', 'Music', 'Background score', 'Cinematographer', 'Editor', 'Lyricist', 'Playback singer', 'Choreographer', 'Production designer', 'Stunt director', 'Created by', 'Host', 'Judge', 'Narrator', 'Guest'];
  function ensureCreditList() {
    if (document.getElementById('creditList')) return;
    document.body.appendChild(h('datalist', { id: 'creditList' }, CREDITS.map(function (c) { return h('option', { value: c }); })));
  }
  // Where to watch: a live, read-only preview of what the Streaming platform / Streaming platform URL fields above
  // already add to the site's Where to watch list (same merge the title page itself does), for any service not
  // already its own row here. Never written into draft.watch on its own, so the two can't drift out of sync;
  // "Make it its own row" copies it in, once, if you want to hand-edit it (e.g. add a language).
  function wwGhostRows() {
    var named = String(draft.platform || '').split('/').map(function (x) { return x.trim(); }).filter(Boolean);
    if (!named.length) return [];
    var have = (draft.watch || []).map(function (w) { return String((w || {}).platform || '').trim().toLowerCase(); });
    var url = safeUrl(draft.platformUrl);
    return named.filter(function (p) { return have.indexOf(p.toLowerCase()) === -1; }).map(function (p, i) {
      return { platform: p, url: named.length === 1 || i === 0 ? url : '' };
    });
  }
  function wwGhostNote() {
    if (draft.section === 'On OTT' && draft.releaseDate) return 'streaming since ' + fmtDate(draft.releaseDate);
    if (draft.ottReleaseDate) return 'OTT release date ' + fmtDate(draft.ottReleaseDate);
    return '';
  }
  function wwGhostRow(g, draw) {
    var sub = [g.url ? 'linked' : 'no link set', wwGhostNote()].filter(Boolean).join(' · ');
    return h('div', { class: 'row ghost', style: 'display:flex;align-items:center;gap:12px;flex-wrap:wrap;opacity:.65' }, [
      h('span', { style: 'min-width:0' }, [h('strong', { text: g.platform }), h('span', { class: 'note', style: 'display:block', text: sub })]),
      h('span', { class: 'note', style: 'margin-left:auto', text: 'From Streaming platform above' }),
      h('button', { type: 'button', class: 'btn small', disabled: !canWrite, text: 'Make it its own row', on: { click: function () {
        draft.watch = draft.watch || []; draft.watch.push({ platform: g.platform, kind: 'Stream', langs: '', url: g.url || '' }); touch(); draw();
      } } })
    ]);
  }
  // ---------- TV series: seasons and episodes (design boards 53-58) ----------
  // d.tvSeasons: [{ n, premiere, end, eps, sched (All at once / Weekly / Daily), trailer, note }]; d.tvEps: { '<season>':
  // [{ n, t (title), d (air date), r (minutes), s (one-line summary) }] }; d.limited: a limited series (never expect a
  // next season). Where to watch stays the title's list (d.watch), whose rows can name seasons ("1-2") and an until date.
  // "Fill from TVmaze" reads the show's seasons and episodes from TVmaze (most series came from there: d.tvmazeId).
  var TVM = 'https://api.tvmaze.com';
  function tvmazeIdOf(d) { if (d && d.tvmazeId) return String(d.tvmazeId); var mm = /tvmaze\.com\/shows\/(\d+)/.exec(String((d && d.srcTvmaze) || '')); return mm ? mm[1] : ''; }
  function plainText(x) { var t = document.createElement('textarea'); t.innerHTML = String(x || '').replace(/<[^>]+>/g, ' '); return t.value.replace(/\s+/g, ' ').trim(); }
  function schedOf(eps) {
    var ds = (eps || []).map(function (e) { return e.d; }).filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x); }).sort();
    var uniq = ds.filter(function (x, i) { return ds.indexOf(x) === i; });
    if (!uniq.length) return '';
    if (uniq.length === 1 || uniq.length * 3 <= ds.length) return 'All at once';
    var gaps = []; for (var i = 1; i < uniq.length; i++) gaps.push((Date.parse(uniq[i]) - Date.parse(uniq[i - 1])) / 864e5);
    gaps.sort(function (a, b) { return a - b; }); var mid = gaps[Math.floor(gaps.length / 2)];
    return mid <= 2 ? 'Daily' : mid >= 5 && mid <= 9 ? 'Weekly' : '';
  }
  function fetchTvmaze(id) {
    return fetch(TVM + '/shows/' + encodeURIComponent(id) + '?embed[]=seasons&embed[]=episodes').then(function (r) {
      if (r.status === 429) { var e = new Error('busy'); e.busy = true; throw e; }
      if (!r.ok) throw new Error('TVmaze ' + r.status); return r.json();
    }).then(function (sh) {
      var e = sh._embedded || {}, eps = e.episodes || [], tvEps = {};
      eps.forEach(function (x) {
        if (!(x.season > 0) || !(x.number > 0)) return;
        var nm = String(x.name || '').trim();
        (tvEps[x.season] = tvEps[x.season] || []).push({ n: x.number, t: /^episode\s*\d+$/i.test(nm) ? '' : nm.slice(0, 120), d: x.airdate || '', r: x.runtime || 0, s: plainText(x.summary).slice(0, 280) });
      });
      // Daily serials: no summaries, and only the latest 150 episodes of a season, to keep the record small.
      var big = eps.length > 300;
      Object.keys(tvEps).forEach(function (k) { if (big) tvEps[k].forEach(function (x) { delete x.s; }); if (tvEps[k].length > 150) tvEps[k] = tvEps[k].slice(-150); });
      var seasons = (e.seasons || []).filter(function (x) { return x.number > 0; }).map(function (x) {
        return { n: x.number, premiere: x.premiereDate || '', end: x.endDate || '', eps: x.episodeOrder || (tvEps[x.number] || []).length || '', sched: schedOf(tvEps[x.number]) };
      });
      return { tvSeasons: seasons, tvEps: tvEps, status: sh.status || '', ended: sh.ended || '', total: eps.length };
    });
  }
  // Puts TVmaze's seasons and episodes on a record, keeping what Admin typed (trailer, note, schedule) on each season.
  function mergeTvmaze(d, got) {
    var old = {}; (d.tvSeasons || []).forEach(function (x) { if (x && x.n) old[x.n] = x; });
    d.tvSeasons = got.tvSeasons.map(function (x) { var o = old[x.n] || {}; return { n: x.n, premiere: x.premiere || o.premiere || '', end: x.end || o.end || '', eps: x.eps || o.eps || '', sched: o.sched || x.sched || '', trailer: o.trailer || '', note: o.note || '' }; });
    Object.keys(old).forEach(function (n) { if (!got.tvSeasons.some(function (x) { return String(x.n) === String(n); })) d.tvSeasons.push(old[n]); }); // seasons Admin added (announced)
    d.tvSeasons.sort(function (a, b) { return a.n - b.n; });
    d.tvEps = got.tvEps;
    d.seasons = String(d.tvSeasons.length);
    if (got.total) d.episodes = String(got.total);
    if (got.status === 'Ended' && got.ended && !d.endYear) d.endYear = got.ended.slice(0, 4);
    d.tvFilledAt = new Date().toISOString().slice(0, 10);
    return d;
  }
  function tvSeasonsCard() {
    var id = tvmazeIdOf(draft), msg = h('span', { class: 'note', role: 'status' });
    var fill = h('button', { type: 'button', class: 'btn', disabled: !canWrite || !id, text: '↓ Fill from TVmaze', title: id ? 'TVmaze show ' + id : 'This series has no TVmaze link',
      on: { click: function () {
        fill.disabled = true; msg.textContent = 'Reading TVmaze…';
        fetchTvmaze(id).then(function (got) {
          mergeTvmaze(draft, got); touch(); renderEditor();
          var n = Object.keys(got.tvEps).reduce(function (a, k) { return a + got.tvEps[k].length; }, 0);
          setStatus('Filled ' + got.tvSeasons.length + ' season' + (got.tvSeasons.length === 1 ? '' : 's') + ' and ' + n + ' episodes from TVmaze. Check them, then Save.' + (got.status === 'Ended' && got.tvSeasons.length === 1 && !draft.limited ? ' It ended after one season: tick Limited series if it was planned that way.' : ''));
        }).catch(function (e) { fill.disabled = false; msg.textContent = e && e.busy ? 'TVmaze is busy. Try again in a few seconds.' : 'Couldn’t read TVmaze (' + (e && e.message || 'error') + ').'; });
      } } });
    var lim = h('input', { type: 'checkbox', id: 'f_limited', checked: !!draft.limited, disabled: !canWrite, on: { change: function () { if (lim.checked) draft.limited = true; else delete draft.limited; touch(); } } });
    var seasonsEd = listEditor('Seasons', 'tvSeasons', [{ k: 'n', label: 'Season no.' }, { k: 'premiere', label: 'Premiere 2026-11-21' }, { k: 'end', label: 'Last episode' }, { k: 'eps', label: 'Episodes' },
      { k: 'sched', label: 'Schedule', options: ['', 'All at once', 'Weekly', 'Daily'] }, { k: 'trailer', label: 'Season trailer (YouTube link)' }, { k: 'note', label: 'Note, e.g. E1 free on YouTube' }], 'No seasons yet. Fill from TVmaze, or add them by hand. Add a season with no premiere date when one is announced.');
    // Episodes, per season: titles, dates and minutes can be corrected here.
    var eps = draft.tvEps || {}, keys = Object.keys(eps).sort(function (a, b) { return a - b; });
    S_tvEpSeason = keys.indexOf(String(S_tvEpSeason)) !== -1 ? String(S_tvEpSeason) : keys[keys.length - 1] || '';
    var epBox = h('div', { class: 'rows' });
    if (keys.length) {
      var pick = h('select', { class: 'in', 'aria-label': 'Season', style: 'max-width:160px' }, keys.map(function (k) { return h('option', { value: k, selected: k === S_tvEpSeason, text: 'Season ' + k + ' · ' + eps[k].length + ' episodes' }); }));
      pick.addEventListener('change', function () { S_tvEpSeason = pick.value; renderKeepFocus(); });
      epBox.appendChild(h('div', { style: 'display:flex;gap:10px;align-items:center;margin-bottom:8px' }, [pick, h('span', { class: 'note', text: 'Titles, air dates and minutes. Leave a title blank when the episode has none (the page shows “Episode N”).' })]));
      (eps[S_tvEpSeason] || []).forEach(function (ep, i) {
        var inp = function (k, ph, w) { var el = h('input', { class: 'in', value: ep[k] == null ? '' : String(ep[k]), placeholder: ph, 'aria-label': 'Episode ' + ep.n + ' ' + ph, disabled: !canWrite, style: w ? 'max-width:' + w : '' }); el.addEventListener('input', function () { ep[k] = k === 'r' ? (+el.value || 0) : el.value; touch(); }); return el; };
        epBox.appendChild(h('div', { class: 'row', style: 'display:grid;grid-template-columns:44px 1fr 130px 80px;gap:8px;align-items:center' }, [h('span', { class: 'note', text: 'E' + ep.n }), inp('t', 'Title'), inp('d', 'Air date'), inp('r', 'Minutes')]));
      });
    } else epBox.appendChild(h('div', { class: 'note', text: 'No episodes yet. Fill from TVmaze to bring them in.' }));
    return h('section', { class: 'card', id: 'tvSeasonsCard' }, [
      h('div', { class: 'head' }, [h('h2', {}, ['Seasons & episodes ', h('span', { class: 'note', text: draft.tvFilledAt ? '(from TVmaze, ' + draft.tvFilledAt + ')' : '(shown on the series page)' })]), h('div', { style: 'display:flex;gap:8px;align-items:center' }, [msg, fill])]),
      h('label', { style: 'display:flex;gap:8px;align-items:center;margin:4px 0 10px' }, [lim, 'Limited series (one planned season: the page never expects another)']),
      (function () {
        var miss = movies.filter(function (m) { return m.data.section === 'TV shows' && tvmazeIdOf(m.data) && !(m.data.tvSeasons || []).length; }).length;
        var out = h('span', { class: 'note', role: 'status' }), b = h('button', { type: 'button', class: 'btn small', disabled: !canWrite || !miss, text: 'Fill every series from TVmaze (' + miss + ' without seasons)', on: { click: function () {
          askConfirm('Fill ' + miss + ' series from TVmaze?', 'Each gets its seasons and episodes saved straight away (about ' + Math.ceil(miss * 0.8 / 60) + ' min). Series that already have seasons are left alone.', 'Fill them').then(function (yes) { if (yes) fillAllTvmaze(b, out); });
        } } });
        return h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px' }, [b, out]);
      })(),
      seasonsEd,
      h('h3', { style: 'margin:14px 0 6px;font-size:15px', text: 'Episodes' }), epBox
    ]);
  }
  var S_tvEpSeason = '';
  // Every TV series with a TVmaze link and no seasons yet, filled one after another (TVmaze allows about 20 calls in 10 s).
  function fillAllTvmaze(btn, out, force) {
    var todo = movies.filter(function (m) { return m.data.section === 'TV shows' && tvmazeIdOf(m.data) && (force || !(m.data.tvSeasons || []).length); });
    if (!todo.length) { out.textContent = 'Every series with a TVmaze link already has its seasons.'; return; }
    btn.disabled = true; var i = 0, ok = 0, bad = [];
    var next = function () {
      if (i >= todo.length) { btn.disabled = false; out.textContent = 'Done: ' + ok + ' series filled' + (bad.length ? ', ' + bad.length + ' failed (' + bad.slice(0, 5).join(', ') + (bad.length > 5 ? '…' : '') + ')' : '') + '. They show on the site after the next build.'; return; }
      var m = todo[i];
      out.textContent = 'Filling ' + (i + 1) + ' of ' + todo.length + ': ' + (m.data.title || m.id) + '…';
      fetchTvmaze(tvmazeIdOf(m.data)).then(function (got) {
        var d = mergeTvmaze(clone(m.data), got);
        var up = { tvSeasons: d.tvSeasons, tvEps: d.tvEps, seasons: d.seasons, tvFilledAt: d.tvFilledAt, updatedAt: new Date().toISOString() };
        if (d.episodes) up.episodes = d.episodes; if (d.endYear && !m.data.endYear) up.endYear = d.endYear;
        return db.doc('movies/' + m.id).update(up).then(function () { Object.assign(m.data, up); ok++; i++; setTimeout(next, 600); });
      }).catch(function (e) {
        if (e && e.busy) { setTimeout(next, 5000); return; } // TVmaze asked us to slow down: same show again shortly
        bad.push(m.data.title || m.id); i++; setTimeout(next, 600);
      });
    };
    next();
  }
  function listEditor(title, key, cols, empty) {
    var rows = h('div', { class: 'rows' });
    function draw() {
      rows.innerHTML = '';
      var arr = draft[key] || [];
      var ghost = key === 'watch' ? wwGhostRows() : [];
      if (!arr.length && !ghost.length) rows.appendChild(h('div', { class: 'note', text: empty }));
      ghost.forEach(function (g) { rows.appendChild(wwGhostRow(g, draw)); });
      if (key === 'boDaily' && arr.length) rows.appendChild(h('div', { class: 'row v bod bohead', 'aria-hidden': 'true' },
        ['Date', 'India nett that day (₹ Cr)', 'India gross that day (₹ Cr)', 'Total India nett (₹ Cr)', 'Total India gross (₹ Cr)', 'Total worldwide (₹ Cr)', 'India nett by language so far', ''].map(function (t) { return h('span', { text: t }); })));
      arr.forEach(function (item, i) {
        var av = key === 'cast' ? avatarBtn(item.name || '') : null;
        if (av && !(item.name || '').trim()) av.disabled = true;
        var cells = cols.map(function (c) {
          var lab = h('label', { class: 'sr', for: key + i + c.k, text: c.label + ' ' + (i + 1) });
          var el;
          if (key === 'cast' && c.k === 'name') {
            el = (item.name || '').trim() ? castNameLocked(item)
              : castPicker(key + i + c.k, function (nm) {
                  var dup = arr.some(function (o, j) { return j !== i && personKey(o.name) === personKey(nm); });
                  var apply = function () { item.name = nm; touch(); draw(); var r = rows.querySelector('#' + key + i + 'role'); if (r) r.focus(); };
                  if (!dup) { apply(); return; }
                  askConfirm(nm + ' is already in this cast', 'Add them again, for example for a second role?', 'Add again').then(function (yes) { if (yes) apply(); });
                });
            if (el.classList.contains('cname')) lab = null;
            return h('span', { style: 'min-width:0' }, [lab, el]);
          } else if (c.who) {
            // Cast interview: pick who is in it from the film's own cast (or type someone else, e.g. a crew member). Kept as the
            // comma-separated list the site already reads (item.artists).
            var chosen = String(item.artists || '').split(/\s*,\s*/).map(function (n) { return n.trim(); }).filter(Boolean);
            var save = function () { item.artists = chosen.join(', '); touch(); draw(); };
            var castNames = (draft.cast || []).map(function (cc) { return (cc.name || '').trim(); }).filter(function (n, k, a2) { return n && a2.indexOf(n) === k; });
            var dlId = key + i + 'whol', dl = h('datalist', { id: dlId }, castNames.filter(function (n) { return chosen.map(personKey).indexOf(personKey(n)) === -1; }).map(function (n) { return h('option', { value: n }); }));
            var inp = h('input', { id: key + i + c.k, class: 'in', placeholder: chosen.length ? 'Add another: pick from the cast, or type a name and press Enter' : 'Who’s in it: pick from the cast, or type a name and press Enter', disabled: !canWrite, autocomplete: 'off', list: dlId });
            var addIt = function () { var nm = inp.value.trim(); if (!nm) return; if (chosen.map(personKey).indexOf(personKey(nm)) === -1) chosen.push(nm); save(); };
            inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addIt(); } });
            inp.addEventListener('change', addIt);
            var bar = h('div', { class: 'whobar' }, chosen.map(function (n, k) {
              return h('span', { class: 'whochip' }, [n, h('button', { type: 'button', class: 'x', 'aria-label': 'Remove ' + n, disabled: !canWrite, text: '×', on: { click: function () { chosen.splice(k, 1); save(); } } })]);
            }).concat([inp]));
            return h('span', { style: 'min-width:0' }, [lab, bar, dl]);
          } else if (c.langs) {
            // This video's language: the film's own languages (original, then dubbed); blank means its main one.
            var vl = langsOfDraft(draft), vall = vl[0].concat(vl[1]);
            if (item[c.k] && vall.indexOf(item[c.k]) === -1) vall.push(item[c.k]);
            el = h('select', { id: key + i + c.k, class: 'in', disabled: !canWrite }, [h('option', { value: '', text: 'Main: ' + (vl[0][0] || 'film language') })].concat(vall.map(function (o) { return h('option', { value: o, text: o + (vl[1].indexOf(o) !== -1 ? ' (dubbed)' : ''), selected: item[c.k] === o }); })));
          } else if (c.options) {
            el = h('select', { id: key + i + c.k, class: 'in', disabled: !canWrite }, c.options.map(function (o) { return h('option', { value: o, text: o, selected: (item[c.k] || '').toLowerCase() === o.toLowerCase() }); }));
          } else {
            el = h('input', { id: key + i + c.k, class: 'in', placeholder: c.ph || c.label, disabled: !canWrite, autocomplete: 'off', list: c.list || null }); el.value = item[c.k] || '';
            // Credit blank = Actor. A crew credit (Director, Producer…) has no character, so that box is switched off.
            if (c.list === 'creditList') ensureCreditList(); if (c.list === 'awardList') ensureAwardList();
            if (c.charOf) { el.disabled = !canWrite || CREDIT_CREW.test(item.role || ''); el.title = el.disabled && canWrite ? 'Crew credits have no character' : ''; }
            if (c.list === 'creditList') el.addEventListener('input', function () { var ch = rows.querySelector('#' + key + i + 'character'); if (ch) { var crew = CREDIT_CREW.test(el.value); ch.disabled = !canWrite || crew; ch.title = crew ? 'Crew credits have no character' : ''; } });
          }
          el.addEventListener('input', function () { item[c.k] = el.value; touch(); });
          el.addEventListener('change', function () { item[c.k] = el.value; touch(); if (c.k === 'kind') KIND_PICKED.add(item); });
          if (c.k === 'url' && (key === 'videos' || key === 'interviews' || key === 'extras')) ytPrefill(el, key, i, item, rows);
          // A different YouTube link means the stored upload date belonged to the old video.
          if (c.k === 'url' && key === 'videos') el.addEventListener('change', function () { var src = DATE_FOR && DATE_FOR.has(item) ? DATE_FOR.get(item) : item._ytWas; if (item.publishedAt && ytIdOf(item.url) !== src) { delete item.publishedAt; delete item.ytCheckedAt; if (dn) dn._fetch && ytIdOf(item.url) && dn._fetch(ytIdOf(item.url)); } });
          if (c.k === 'url' && key === 'videos' && item._ytWas === undefined) Object.defineProperty(item, '_ytWas', { value: ytIdOf(item.url), enumerable: false });
          var dn = c.k === 'url' && key === 'videos' ? ytDateNote(item, rows, key, i) : null;
          if (dn) { var dnLast = ytIdOf(item.url); el.addEventListener('input', function () { var id = ytIdOf(el.value); if (!id || id === dnLast) return; dnLast = id; item.url = el.value; delete item.publishedAt; delete item.ytCheckedAt; dn._fetch(id); }); }
          if (dn) return h('span', { style: 'min-width:0' }, [lab, el, dn]);
          if (c.k === 'url' && key === 'watch') el.addEventListener('change', function () { if (String(item.platform || '').trim()) return; var pf = platformFromUrl(el.value); if (pf) { item.platform = pf; touch(); var pe = rows.querySelector('#' + key + i + 'platform'); if (pe) pe.value = pf; } });
          return h('span', { style: 'min-width:0' }, [lab, el]);
        });
        // Videos: ★ picks the one the Movies / TV Shows page banner plays for this title (draft.bannerVideo, its URL).
        if (key === 'videos') {
          var star = !!item.url && draft.bannerVideo === item.url;
          cells.push(h('button', { type: 'button', class: 'x vstar' + (star ? ' on' : ''), 'aria-pressed': String(star), disabled: !canWrite,
            'aria-label': (star ? 'Stop featuring' : 'Feature') + ' video ' + (i + 1) + ' on the banner', title: star ? 'Plays on the banner. Click to unpick.' : 'Play this video on the banner',
            text: star ? '★' : '☆', on: { click: function () {
              if (!String(item.url || '').trim()) { setStatus('Add the YouTube link first.'); return; }
              draft.bannerVideo = star ? '' : item.url; touch(); draw();
            } } }));
        }
        // Posters: ★ makes this the title's page poster (cards, banner, search).
        if (key === 'posters') {
          var pmain = !!item.url && draft.posterUrl === item.url;
          cells.push(h('button', { type: 'button', class: 'x vstar' + (pmain ? ' on' : ''), 'aria-pressed': String(pmain), disabled: !canWrite || pmain,
            'aria-label': pmain ? 'Poster ' + (i + 1) + ' is the page poster' : 'Use poster ' + (i + 1) + ' as the page poster', title: pmain ? 'The page poster' : 'Use as the page poster',
            text: pmain ? '★' : '☆', on: { click: function () {
              if (!safeUrl(item.url)) { setStatus('Add the image first.'); return; }
              draft.posterUrl = item.url; draft.posterId = item.id || ''; touch(); draw(); if (typeof updatePreview === 'function') updatePreview();
            } } }));
        }
        // Extras: blur the thumbnail on the title page until played (for spoilers). Off unless switched on here.
        if (key === 'extras') {
          cells.push(h('button', { type: 'button', class: 'x blurb' + (item.blur ? ' on' : ''), 'aria-pressed': String(!!item.blur), disabled: !canWrite,
            'aria-label': (item.blur ? 'Stop blurring' : 'Blur') + ' the thumbnail of video ' + (i + 1), title: item.blur ? 'Thumbnail is blurred until played. Click to show it.' : 'Blur the thumbnail until played (spoilers)',
            text: 'Blur', on: { click: function () { if (item.blur) delete item.blur; else item.blur = true; touch(); draw(); } } }));
        }
        // Cast: ★ marks a lead; leads show large at the top of Cast & crew on the title page.
        if (key === 'cast') {
          var crewRow = /(director|producer|music|writer|screenplay|composer|cinematograph|editor)/i.test(item.role || '');
          cells.push(h('button', { type: 'button', class: 'x vstar' + (item.lead ? ' on' : ''), 'aria-pressed': String(!!item.lead), disabled: !canWrite || (crewRow && !item.lead),
            'aria-label': (item.lead ? 'Unmark ' : 'Mark ') + (item.name || 'person ' + (i + 1)) + ' as a lead', title: crewRow && !item.lead ? 'Leads are for cast, not crew' : item.lead ? 'Lead. Click to unmark.' : 'Mark as lead',
            text: item.lead ? '★' : '☆', on: { click: function () { if (item.lead) delete item.lead; else item.lead = true; touch(); draw(); } } }));
        }
        cells.push(h('button', { type: 'button', class: 'x', 'aria-label': 'Remove row ' + (i + 1), text: '×', disabled: !canWrite,
          on: { click: function () { if (key === 'videos' && item.url && draft.bannerVideo === item.url) draft.bannerVideo = ''; arr.splice(i, 1); touch(); draw(); } } }));
        if (av) cells.unshift(av);
        if (key === 'posters') {
          var pprev = h('button', { type: 'button', class: 'vthumb pthumb', 'aria-label': 'Preview poster ' + (i + 1), title: 'Click for a larger preview', style: bgUrl(item.url),
            on: { click: function () { if (safeUrl(item.url)) imagePreview(item.url, (item.label || item.kind || 'Poster') + ' of ' + (draft.title || 'this title'), 2 / 3); } } });
          var pgrip = h('button', { type: 'button', class: 'grip', 'aria-label': 'Move poster ' + (i + 1) + ' (' + (item.label || item.kind || 'untitled') + '). Use the up and down arrow keys, or drag.', title: 'Drag to reorder', disabled: !canWrite, text: '⋮⋮' });
          pgrip.addEventListener('keydown', function (e) {
            var to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1;
            if (to < 0 || to >= arr.length) return;
            e.preventDefault(); moveRow(i, to); var g = rows.querySelectorAll('.grip')[to]; if (g) g.focus();
          });
          pgrip.addEventListener('mousedown', function () { if (canWrite) rowEl.draggable = true; });
          pgrip.addEventListener('touchstart', function () { if (canWrite) rowEl.draggable = true; }, { passive: true });
          cells.unshift(h('span', { class: 'vgrip' }, [pgrip, pprev]));
          (function (pv) { setTimeout(function () { var u = rows.querySelector('#posters' + i + 'url'); if (u) u.addEventListener('change', function () { pv.setAttribute('style', bgUrl(u.value)); }); }, 0); })(pprev);
        }
        // News: a thumbnail per story. Click it to upload an image (or paste a link in Image link); without one, the title page uses the film's banner.
        if (key === 'news') {
          var nIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr', tabindex: '-1' });
          var nprev = h('button', { type: 'button', class: 'vthumb nthumb' + (safeUrl(item.img) ? '' : ' none'), style: bgUrl(item.img), disabled: !canUpload,
            'aria-label': (safeUrl(item.img) ? 'Replace the image of story ' : 'Upload an image for story ') + (i + 1), title: canUpload ? (safeUrl(item.img) ? 'Click to replace the image' : 'Click to upload an image') : 'Uploads need editor access',
            text: safeUrl(item.img) ? '' : '+', on: { click: function () { nIn.click(); } } });
          nIn.addEventListener('change', function () {
            var f = nIn.files && nIn.files[0]; nIn.value = '';
            if (!f || !/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 10 * 1024 * 1024) { setStatus('Use a PNG, JPEG or WebP image up to 10 MB.'); return; }
            setStatus('Uploading the image…');
            assets.upload(f).then(function (res) { item.img = res.url; item.imgId = res.id; touch(); draw(); setStatus('Image added. Save to keep it.'); })
              .catch(function (e) { setStatus('Upload failed' + (e && e.message ? ': ' + e.message : '') + '.'); });
          });
          cells.unshift(h('span', { class: 'vgrip' }, [nIn, nprev]));
          (function (pv) { setTimeout(function () {
            var u = rows.querySelector('#news' + i + 'img'); if (u) u.addEventListener('change', function () { var ok = safeUrl(u.value); delete item.imgAuto; pv.setAttribute('style', bgUrl(u.value)); pv.classList.toggle('none', !ok); pv.textContent = ok ? '' : '+'; });
            // A new article link fetches the article's own preview image, unless this story already has an image.
            var l = rows.querySelector('#news' + i + 'url'); if (l) l.addEventListener('change', function () {
              if (!safeUrl(l.value) || (safeUrl(item.img) && !item.imgAuto)) return;
              pv.classList.add('busy'); setStatus('Fetching the article’s image…');
              ogImage(l.value).then(function (img) {
                pv.classList.remove('busy');
                if (img) { item.img = img; item.imgAuto = true; touch(); draw(); setStatus('Image fetched from the article. Save to keep it.'); }
                else setStatus('That article has no preview image; the title page will use the film’s banner. You can upload one.');
              });
            });
          }, 0); })(nprev);
        }
        if (key === 'videos' || key === 'extras' || key === 'interviews') {
          var vid0 = ytIdOf(item.url), prev = h('button', { type: 'button', class: 'vthumb' + (item.thumbHd ? ' hd' : ''), 'aria-label': 'Preview the thumbnail of video ' + (i + 1),
            title: 'Click for a larger preview' + (item.thumbUrl ? (item.thumbHd ? ' (HD)' : ' (small only)') : ''), style: vid0 ? 'background-image:url("https://i.ytimg.com/vi/' + vid0 + '/mqdefault.jpg")' : '',
            on: { click: function () { var u = rows.querySelector('#' + key + i + 'url'); thumbPreview(ytIdOf(u ? u.value : item.url), item); } } });
          // ⋮⋮ moves the row: drag it, or focus it and use the arrow keys. The title page shows trailers and songs in this order.
          var grip = h('button', { type: 'button', class: 'grip', 'aria-label': 'Move video ' + (i + 1) + ' (' + (item.title || item.kind || 'untitled') + '). Use the up and down arrow keys, or drag.', title: 'Drag to reorder', disabled: !canWrite, text: '⋮⋮' });
          grip.addEventListener('keydown', function (e) {
            var to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1;
            if (to < 0 || to >= arr.length) return;
            e.preventDefault(); moveRow(i, to); var g = rows.querySelectorAll('.grip')[to]; if (g) g.focus();
          });
          grip.addEventListener('mousedown', function () { if (canWrite) rowEl.draggable = true; });
          grip.addEventListener('touchstart', function () { if (canWrite) rowEl.draggable = true; }, { passive: true });
          cells.unshift(h('span', { class: 'vgrip' }, [grip, prev]));
          (function (pv) { setTimeout(function () { var u = rows.querySelector('#' + key + i + 'url'); if (u) u.addEventListener('change', function () { var id = ytIdOf(u.value); pv.style.backgroundImage = id ? 'url("https://i.ytimg.com/vi/' + id + '/mqdefault.jpg")' : ''; }); }, 0); })(prev);
        }
        var rowEl = h('div', { class: 'row' + (cols.length > 2 ? ' v' : '') + (key === 'videos' ? ' feat' : '') + (key === 'extras' ? ' xtra' : '') + (key === 'interviews' ? ' intv' : '') + (key === 'boDaily' ? ' bod' : '') + (key === 'posters' ? ' pst' : '') + (key === 'news' ? ' news' : '') + (key === 'awards' ? ' awd' : '') + (key === 'trivia' ? ' trv' : '') + (key === 'watch' ? ' wtch' : '') + (av ? ' cast' + (cols.length > 3 ? ' tvc' : '') : '') }, cells);
        if (key === 'videos' || key === 'extras' || key === 'interviews' || key === 'posters') dragRow(rowEl, i);
        rows.appendChild(rowEl);
      });
    }
    function moveRow(from, to) {
      var arr = draft[key] || []; if (from === to || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return;
      arr.splice(to, 0, arr.splice(from, 1)[0]); touch(); draw();
    }
    // Drag to reorder (only from the ⋮⋮ handle, so text in the boxes can still be selected).
    var dragFrom = null;
    function clearMarks() { rows.querySelectorAll('.row').forEach(function (r) { r.style.boxShadow = ''; }); }
    function dragRow(row, i) {
      row.addEventListener('dragstart', function (e) { dragFrom = i; row.style.opacity = '.4'; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (x) {} });
      row.addEventListener('dragend', function () { row.style.opacity = ''; row.draggable = false; dragFrom = null; clearMarks(); });
      row.addEventListener('dragover', function (e) { if (dragFrom === null) return; e.preventDefault(); var r = row.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2; clearMarks(); row.style.boxShadow = after ? '0 3px 0 var(--accent)' : '0 -3px 0 var(--accent)'; });
      row.addEventListener('drop', function (e) {
        e.preventDefault(); if (dragFrom === null) return;
        var r = row.getBoundingClientRect(), to = i + (e.clientY > r.top + r.height / 2 ? 1 : 0);
        if (dragFrom < to) to--;
        var f = dragFrom; dragFrom = null; clearMarks(); moveRow(f, to);
      });
    }
    draw();
    var add = h('button', { type: 'button', class: 'btn small', text: '+ Add', disabled: !canWrite, on: { click: function () {
      draft[key] = draft[key] || []; var o = {}; cols.forEach(function (c) { o[c.k] = c.options ? c.options[0] : ''; }); draft[key].push(o); touch(); draw();
      var last = rows.querySelector('.row:last-child input'); if (last) last.focus();
    } } });
    var extra = key === 'cast' ? h('button', { type: 'button', class: 'btn small', text: '+ New person', disabled: !canWrite, on: { click: function () {
      openPersonForm({ onSaved: function (nm) { draft.cast = draft.cast || []; draft.cast.push({ name: nm, role: '' }); touch(); draw(); var l = rows.querySelectorAll('.row'); l = l[l.length - 1]; var r = l && l.querySelector('input'); if (r) r.focus(); } });
    } } }) : null;
    var bname = draft.section === 'TV shows' ? 'TV Shows' : 'Movies';
    if (key === 'news') extra = h('button', { type: 'button', class: 'btn small', disabled: !canWrite, title: 'Fetch the preview image of every story that has no image yet', text: 'Fetch images', on: { click: function () {
      var todo = (draft.news || []).filter(function (n) { return safeUrl(n.url) && !safeUrl(n.img); });
      if (!todo.length) { setStatus('Every story already has an image.'); return; }
      setStatus('Fetching ' + todo.length + (todo.length === 1 ? ' image…' : ' images…'));
      Promise.all(todo.map(function (n) { return ogImage(n.url).then(function (img) { if (img) { n.img = img; n.imgAuto = true; } return !!img; }); })).then(function (ok) {
        var got = ok.filter(Boolean).length; if (got) { touch(); draw(); }
        setStatus(got ? 'Fetched ' + got + ' of ' + todo.length + '. Save to keep them.' + (got < todo.length ? ' The rest use the film’s banner.' : '') : 'None of those articles have a preview image; they use the film’s banner.');
      });
    } } });
    var ytBtn = key === 'videos' || key === 'extras' || key === 'interviews' ? h('button', { type: 'button', class: 'btn small', disabled: !canWrite, text: key !== 'videos' ? 'Fill lengths from YouTube' : 'Fill lengths & singers from YouTube', on: { click: function () {
      var k = ytKey(true); if (!k) return; setStatus('Fetching from YouTube…');
      fillYt(draft[key], k).then(function (n) { setStatus(n ? 'Filled details for ' + n + (n === 1 ? ' video' : ' videos') + '. Save to keep them.' : 'Nothing missing, or YouTube had no details.'); if (n) { touch(); draw(); } })
        .catch(function (e) { setStatus('YouTube: ' + (e && e.message || 'error')); });
    } } }) : null;
    // Posters: upload one or more images; each becomes a row to label and give a permission.
    var upBtn = null;
    if (key === 'posters') {
      var upIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, class: 'sr', tabindex: '-1' });
      upBtn = h('span', {}, [upIn, h('button', { type: 'button', class: 'btn small primary', text: 'Upload', disabled: !canUpload, title: canUpload ? 'Upload poster images' : 'Uploads need editor access', on: { click: function () { upIn.click(); } } })]);
      upIn.addEventListener('change', function () {
        var files = Array.prototype.slice.call(upIn.files || []).filter(function (f) { return /^image\/(png|jpeg|webp)$/.test(f.type) && f.size <= 10 * 1024 * 1024; });
        upIn.value = ''; if (!files.length) { setStatus('Use PNG, JPEG or WebP images up to 10 MB.'); return; }
        setStatus('Uploading ' + files.length + (files.length === 1 ? ' poster…' : ' posters…'));
        files.reduce(function (pr, f) { return pr.then(function () { return assets.upload(f).then(function (res) {
          draft.posters = draft.posters || [];
          draft.posters.push({ kind: draft.posters.length ? 'Character' : 'Main', label: '', url: res.url, id: res.id, credit: '', permission: POSTER_PERMS[0], date: '' });
          touch(); draw();
        }); }); }, Promise.resolve()).then(function () { setStatus('Uploaded. Add a label and pick the permission for each, then save.'); })
          .catch(function (e) { setStatus('Upload failed' + (e && e.message ? ': ' + e.message : '') + '.'); });
      });
    }
    var hint = key === 'watch' ? h('div', { class: 'note', style: 'margin-top:8px', text: 'Every place to watch it, shown on the title page in this order: Subscription and Free rows under Stream, Rent and Buy rows under Rent or buy. Languages are the audio languages on that service (e.g. Hindi, Tamil); once two languages appear, visitors get language chips to filter by. Pasting a link fills in the service. The faded row above, if there is one, is the Streaming platform from Basics — it shows on the title page whether or not you add it here; click “Make it its own row” only if you want to hand-edit it, e.g. to add a language.' }) : key === 'boDaily' ? h('div', { class: 'note', style: 'margin-top:8px', text: 'One row per day, in ₹ crore. Only that day’s India nett is needed; the rest is optional. By language is the India nett so far, per language version (put it on the newest row). On save, the newest row fills the box office figures above (latest day, change vs the day before, totals and date). The title page draws the chart, weeks and clubs (India nett) from these rows.' }) : key === 'interviews' ? h('div', { class: 'note', style: 'margin-top:8px', text: 'Shown on the title page as Cast interviews, after Songs, in this order. Drag ⋮⋮ (or focus it and press ↑ ↓) to reorder. “Who’s in it” shows under each video, with its length. Press and entertainment channels are fine here; trailers and songs stay official only.' }) : key === 'posters' ? h('div', { class: 'note', style: 'margin-top:8px', text: 'Shown on the title page as a row of posters after the videos, in this order, once there are 2 or more. A poster shows only after you pick its permission. ★ makes it the page poster used on cards and the banner. Credit is shown in the viewer (e.g. the studio). Visitors can’t right-click, drag or long-press to save them.' }) : key === 'extras' ? h('div', { class: 'note', style: 'margin-top:8px', text: 'Shown on the title page as Fan videos, below Reviews, in this order. Drag ⋮⋮ (or focus it and press ↑ ↓) to reorder. Channel shows under each video. Post-credit scene breakdowns and compilations get a Spoilers label. Turn on Blur to hide a thumbnail until it’s played.' }) : key === 'videos' ? h('div', { class: 'note', style: 'margin-top:8px', text: 'Drag ⋮⋮ (or focus it and press ↑ ↓) to reorder: the title page shows trailers and songs in this order, and the first trailer is the main one. ★ picks the video the ' + bname + ' page banner plays for this title, and adds the title to the ' + bname + ' banner when you save. With none picked, it plays ' + (draft.section === 'TV shows' ? 'the first trailer, or else the first promo, clip or episode.' : 'the newest song.') }) : null;
    return h('section', { class: 'card' }, [h('div', { class: 'head' }, [h('h2', { text: title }), h('span', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [ytBtn, upBtn, extra, add])]), rows, hint]);
  }

  // Previous / next title from the list as it was filtered and sorted when you left it. The order is kept
  // while you move between titles, so a save that changes the sort (Last updated, Info filled) doesn't reshuffle it.
  var navIds = null;
  function titleNav(live) {
    if (!live) return null;
    if (!navIds || navIds.indexOf(live.id) === -1) navIds = visible().map(function (m) { return m.id; });
    var ids = navIds.filter(function (id) { return movies.some(function (m) { return m.id === id; }); }), i = ids.indexOf(live.id);
    if (i === -1 || ids.length < 2) return null;
    var byId = function (id) { return movies.find(function (m) { return m.id === id; }); };
    var link = function (id, dir) {
      if (!id) return h('span', { class: 'tnav-a off', 'aria-hidden': 'true', text: dir < 0 ? '‹ Previous' : 'Next ›' });
      var m = byId(id), t = m.data.title || 'Untitled';
      return h('a', { class: 'tnav-a', href: titleHref(m), title: (dir < 0 ? 'Previous: ' : 'Next: ') + t, 'aria-label': (dir < 0 ? 'Previous title: ' : 'Next title: ') + t },
        dir < 0 ? [h('span', { text: '‹' }), h('span', { class: 'tnav-t', text: t })] : [h('span', { class: 'tnav-t', text: t }), h('span', { text: '›' })]);
    };
    return h('nav', { class: 'tnav', 'aria-label': 'Previous and next title' }, [link(ids[i - 1], -1), h('span', { class: 'tnav-n', text: (i + 1) + ' of ' + ids.length }), link(ids[i + 1], 1)]);
  }
  // A floating ↑ on the title editor once you've scrolled down; one tap goes back to the top.
  var toTopBtn = null;
  function toTopSync() { if (toTopBtn) toTopBtn.classList.toggle('on', page === 'title' && window.scrollY > 600); }
  function addToTop() {
    if (toTopBtn) return;
    var holder = $('editPage'); if (!holder) return;
    toTopBtn = h('button', { type: 'button', class: 'totop', 'aria-label': 'Back to top', title: 'Back to top', text: '↑', on: { click: function () { window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } } });
    holder.appendChild(toTopBtn);
    window.addEventListener('scroll', toTopSync, { passive: true });
  }
  // Redraw the editor but keep the cursor where it was (a change event redraws while you tab to the next box).
  function renderKeepFocus() {
    var a = document.activeElement, id = a && a.id, y = window.scrollY;
    renderEditor(); window.scrollTo(0, y);
    if (id) { var b = $(id); if (b && b !== document.activeElement) b.focus({ preventScroll: true }); }
  }
  function renderEditor() {
    if (page === 'titles') { renderList(); return; }
    addToTop(); toTopSync();
    renderEditorInner();
    if (page === 'title' && draft) addJumpBar();
    showPage();
    // A new title: put the cursor in the Title box.
    if (page === 'title' && draft && !draft.title && !movies.some(function (m) { return m.id === currentId; }) && (!document.activeElement || document.activeElement === document.body)) {
      var ti = $('f_title'); if (ti) ti.focus();
    }
  }
  function addJumpBar() {
    var main = $('main'), cards = main.querySelectorAll(':scope > section.card');
    if (cards.length < 3) return;
    var bar = h('nav', { class: 'jump', 'aria-label': 'Jump to section' });
    Array.prototype.forEach.call(cards, function (c, i) {
      if (!i) return;
      var t = c.querySelector('h2'); if (!t) return;
      var label = t.textContent.split(' · ')[0];
      bar.appendChild(h('button', { type: 'button', class: 'chip', text: label, on: { click: function () { c.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } }));
    });
    if (cards[1]) main.insertBefore(bar, cards[1]);
  }
  function renderEditorInner() {
    if (personEdMode) { renderPersonEdit(); return; }
    if (listsMode) { renderLists(); return; }
    if (peopleMode) { renderPeople(); return; }
    if (popularMode) { renderPopular(); return; }
    if (featuredMode) { renderFeatured(); return; }
    if (pbMode) { renderPageBanner(pbMode); return; }
    if (rowsMode) { renderRows(); return; }
    if (btnMode) { renderButtons(); return; }
    if (genMode) { renderGenres(); return; }
    if (crMode) { renderBannerCrops(); return; }
    if (odMode) { renderOttDates(); return; }
    if (awMode) { renderAwardsAdmin(); return; }
    if (vlMode) { renderVideosAdmin(); return; }
    if (msgMode) { renderMessages(); return; }
    if (qaMode) { renderQA(); return; }
    if (ntMode) { renderNotices(); return; }
    if (newsMode) { renderNews(); return; }
    var main = $('main'); main.innerHTML = '';
    if (!draft) {
      main.appendChild(h('div', { class: 'crumbs' }, [h('a', { href: '/admin/titles', text: '← All titles' })]));
      main.appendChild(h('div', { class: 'empty', text: moviesLoaded ? 'No title at this address. It may have been deleted or renamed.' : 'Loading…' }));
      return;
    }
    var live = movies.find(function (m) { return m.id === currentId; });
    main.appendChild(h('div', { class: 'crumbs' }, [
      h('a', { href: '/admin/titles', text: '← All titles' }),
      titleNav(live),
      live ? h('a', { href: pathBase(live.data) + slugOf(live), target: '_blank', rel: 'noopener', text: live.data.published === false ? 'Preview page ↗ (admins only)' : 'View public page ↗' }) : h('span', { class: 'sub', text: 'New title · not saved yet' })
    ]));
    // Publish / Unpublish. Titles without the field (all those from before it existed) count as published;
    // a new title starts unpublished. Either button also saves any other changes.
    var pubNow = live ? live.data.published !== false : false;
    main.appendChild(h('section', { class: 'card pubcard' }, [
      h('div', { class: 'pubrow' }, [
        h('div', {}, [
          h('span', { class: 'pubdot' + (pubNow ? ' on' : ''), 'aria-hidden': 'true' }),
          h('b', { text: pubNow ? 'Published' : 'Not published' }),
          h('span', { class: 'sub', text: pubNow ? ' · Visible on the site.' : live ? ' · Hidden from visitors: not in lists, search or Google. Admins can still preview it.' : ' · Save it, then publish when it’s ready.' })
        ]),
        h('button', { type: 'button', class: 'btn ' + (pubNow ? '' : 'primary'), disabled: !canWrite || saving || (!live && !draft.title),
          text: pubNow ? 'Unpublish' : (dirty || !live ? 'Save and publish' : 'Publish'),
          on: { click: function () {
            var was = draft.published; draft.published = !pubNow;
            save().then(function (ok) { if (!ok) { draft.published = was; renderEditor(); return; } setStatus((pubNow ? 'Unpublished ' : 'Published ') + (draft.title || 'title') + (pubNow ? '. It’s hidden from visitors.' : '. It’s live on the site.')); renderEditor(); });
          } } })
      ]),
      // Google status from what is saved and being edited now; the page changes at the next deploy.
      live ? (function () { var gi = seoInfo(draft, currentId); loadSeoVotes(); return h('div', { class: gi.on ? 'note' : 'warn', style: 'margin-top:8px', text: (gi.on ? '✓ ' : '') + gi.text }); })() : null
    ]));
    if (pendingSwitch) {
      var target = movies.find(function (m) { return m.id === pendingSwitch; });
      main.appendChild(h('div', { class: 'banner-note', role: 'status' }, [
        h('span', { text: 'You have unsaved changes to ' + (draft.title || 'this title') + '.' }),
        h('span', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [
          h('button', { type: 'button', class: 'btn small primary', text: 'Save and open ' + (target ? target.data.title : 'next'), on: { click: function () { var id = pendingSwitch; save().then(function (ok) { if (ok) select(id); }); } } }),
          h('button', { type: 'button', class: 'btn small', text: 'Discard', on: { click: function () { select(pendingSwitch); } } }),
          h('button', { type: 'button', class: 'btn small ghost', text: 'Keep editing', on: { click: function () { pendingSwitch = null; renderEditor(); } } })
        ])
      ]));
      main.appendChild(h('div', { style: 'height:16px' }));
    }
    if (remoteChanged) {
      main.appendChild(h('div', { class: 'banner-note' }, [h('span', { text: 'Someone else saved this title while you were editing. Saving will overwrite their version.' })]));
      main.appendChild(h('div', { style: 'height:16px' }));
    }
    var miss = missing(draft, currentId);
    // header + preview
    main.appendChild(h('section', { class: 'card' }, [
      h('div', { class: 'head' }, [
        h('div', {}, [
          h('div', { class: 'sub', text: draft.section + (draft.section === 'On OTT' && draft.platform ? ' · ' + draft.platform : '') + ' · ' + fmtDate(draft.releaseDate) }),
          h('div', { class: 'ttlrow' }, [
            h('h1', { text: draft.title || 'Untitled' }),
            h('button', { type: 'button', class: 'ttlcopy', title: 'Copy the title', 'aria-label': 'Copy the title',
              on: { click: function (e) {
                var b = e.currentTarget;
                copyToClipboard(draft.title || '', 'Copied the title.');
                b.classList.add('ok'); setTimeout(function () { b.classList.remove('ok'); }, 1200);
              } } }, [h('span', { 'aria-hidden': 'true', text: '⧉' })])
          ])
        ]),
        h('div', { class: 'sub', text: miss.length ? 'Missing: ' + miss.map(function (r) { return r[1]; }).join(', ') : 'All key fields filled' })
      ]),
      previewCard(),
      h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:10px' }, [
        quickImage('poster'), quickImage('banner'),
        h('span', { class: 'note', text: canUpload ? 'Or drop an image on the preview: on the poster for the poster, anywhere else for the banner.' : 'Uploads need editor access.' })
      ]),
      movies.some(function (m) { return m.id === currentId; }) ? h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:10px' }, [
        h('button', { type: 'button', class: 'btn small' + (isFeatured(currentId) ? ' primary' : ''), 'aria-pressed': String(isFeatured(currentId)), disabled: !canWrite,
          text: isFeatured(currentId) ? '★ On the home banner (slot ' + (featured.indexOf(currentId) + 1) + ')' : '☆ Feature on home banner',
          on: { click: function () { toggleFeatured(currentId); } } }),
        h('span', { class: 'note', text: isFeatured(currentId) ? 'Saved straight away. Click to remove.' : (safeUrl(draft.bannerUrl) ? 'Adds it to the first scroll of the home page.' : 'Add a banner image first for the best look.') })
      ]) : null,
      movies.some(function (m) { return m.id === currentId; }) ? (function () {
        var k = draft.section === 'TV shows' ? 'tv' : 'movies', c = PB[k], on = pbHas(k, currentId);
        return h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:10px' }, [
          h('button', { type: 'button', class: 'btn small' + (on ? ' primary' : ''), 'aria-pressed': String(on), disabled: !canWrite,
            text: on ? '★ On the ' + c.name + ' (slot ' + (c.items.indexOf(currentId) + 1) + ')' : '☆ Feature on ' + c.name,
            on: { click: function () { pbToggle(k, currentId); } } }),
          h('span', { class: 'note', text: on ? 'Saved straight away. Click to remove.' : 'Adds it to the banner at the top of the ' + (k === 'tv' ? 'TV Shows' : 'Movies') + ' page.' })
        ]);
      })() : null,
      draft.source ? h('div', { class: 'note', text: draft.source + '. Check facts before publishing.' }) : null
    ]));

    // basics
    var tvEd = draft.section === 'TV shows';
    var g1 = h('div', { class: 'grid' }, [
      field('Title', 'title', { placeholder: 'e.g. Ramayana' }),
      field('Subtitle', 'subtitle', { placeholder: 'e.g. Rise of a Legend · Part One' }),
      (function () { var f = field('Home page section', 'section', { type: 'select', options: SECTIONS });
        if (!tvEd && draft.nowPlaying) { var se = f.querySelector('select'); se.disabled = true; f.appendChild(h('span', { class: 'note', text: 'Set by Now playing.' })); }
        return f; })(),
      nowPlayingField(tvEd),
      // Released in: where the title came out. Blank means not set yet.
      (function () {
        var se = h('select', { id: 'f_releasedIn', class: 'in' }, [['', 'Not set']].concat(RELEASED_IN.map(function (o) { return [o, o]; })).map(function (o) {
          return h('option', { value: o[0], text: o[1], selected: (draft.releasedIn || '') === o[0] });
        }));
        se.disabled = !canWrite;
        se.addEventListener('change', function () { if (se.value) draft.releasedIn = se.value; else delete draft.releasedIn; touch(); });
        return h('div', { class: 'field' }, [h('label', { class: 'l', for: 'f_releasedIn' }, ['Released in']), se]);
      })(),
      draft.section === 'On OTT' ? platformField('Streaming platform', false)
        : draft.section === 'Coming soon' ? platformField('Streaming platform', false, draft.nowPlaying === 'direct'
          ? 'Going straight to streaming: its cards show this platform’s logo until release.'
          : 'Only for films going straight to streaming. Set Now playing to “Direct to OTT” as well, and its cards show the logo.')
        : draft.section === 'Older releases' ? platformField('Now streaming on', false, 'Leave as “Not known” if you are not sure.') : tvEd ? platformField('Channel or platform', true) : null,
      (function () {
        var f = field('Streaming platform URL', 'platformUrl', { type: 'url', placeholder: 'https://www.netflix.com/title/…',
          note: 'Shown as a “Watch on …” button on the title page. Leave blank to hide it. Starts with https://' + (tvEd ? ' Adding one fills in the platform.' : ' Adding one fills in Now playing and the platform.') });
        var inp = f.querySelector('input');
        if (linkAuto && linkAuto.id === currentId) f.appendChild(h('span', { class: 'note autoset', text: linkAuto.text }));
        // After the event, so the box you tabbed to keeps the cursor through the redraw.
        inp.addEventListener('change', function () { setTimeout(onLink, 0); });
        function onLink() {
          var did = applyStreamingLink();
          if (!did.length) { if (safeUrl(inp.value.trim()) && !platformFromUrl(inp.value)) { linkAuto = { id: currentId, text: 'Couldn’t tell the platform from this link. Pick it by hand.' }; renderKeepFocus(); } return; }
          var t = did.join(' and '); linkAuto = { id: currentId, text: '✓ ' + t.charAt(0).toUpperCase() + t.slice(1) + ', from this link.' };
          touch(); renderKeepFocus();
        }
        return f;
      })(),
      field(draft.section === 'On OTT' ? 'Streaming date' : tvEd ? 'First aired' : 'Release date', 'releaseDate', { type: 'date' }),
      ottCardFor(draft) ? null : field('OTT Release Date', 'ottReleaseDate', { type: 'date', note: 'When it starts streaming. Leave blank if not announced.' }),
      tvEd ? field('Seasons', 'seasons', { placeholder: 'e.g. 16' }) : null,
      tvEd ? field('Episodes', 'episodes', { placeholder: 'e.g. 240', note: 'Total across all seasons.' }) : null,
      tvEd ? field('Last aired (year)', 'endYear', { placeholder: 'e.g. 2019', note: 'Leave blank if the show is still running.' }) : null,
      field('Date note', 'releaseNote', { placeholder: 'e.g. Reported, not confirmed' }),
      slugField()
    ]);
    main.appendChild(h('section', { class: 'card' }, [h('h2', { text: 'Basics' }), g1]));
    if (tvEd) main.appendChild(tvSeasonsCard());
    if (ottCardFor(draft)) main.appendChild(ottCard());

    // Where to watch: every streaming, rental and purchase option (draft.watch).
    if (!document.getElementById('wwSvcList')) document.body.appendChild(h('datalist', { id: 'wwSvcList' }, OTT_LIST.concat(['Apple TV', 'YouTube', 'Google TV', 'Prime Video Store', 'BookMyShow Stream']).map(function (x) { return h('option', { value: x }); })));
    main.appendChild(listEditor('Where to watch', 'watch', [{ k: 'platform', label: 'Service', list: 'wwSvcList' }, { k: 'kind', label: 'Type', options: WATCH_KINDS }, { k: 'langs', label: 'Languages, e.g. Hindi, Tamil' }, { k: 'url', label: 'Link https://' }].concat(tvEd ? [{ k: 'seasons', label: 'Seasons, e.g. 1-2 (blank = all)' }, { k: 'primary', label: 'Main', options: ['', 'Yes'] }] : []).concat([{ k: 'until', label: 'Leaves on 2026-12-31' }]), 'No services listed. Add one row per service; the Streaming platform above is still shown on its own.'));

    if (movies.some(function (m) { return m.id === currentId; })) main.appendChild(seoCard());

    // images
    main.appendChild(h('section', { class: 'card' }, [
      h('h2', { text: 'Images' }),
      h('div', { class: 'images' }, [imageSlot('poster'), imageSlot('banner')]), titleCropBox(),
      h('div', { class: 'grid', style: 'margin-top:12px' }, [
        field('Poster source & permission', 'posterSource', { placeholder: 'e.g. Press kit from Yash Raj Films, OK by email 21 Nov 2026', note: 'Who supplied the image and how you have permission. Kept private, never shown on the site.' })
      ]),
      h('div', { class: 'note', text: 'Only upload images you have the rights to use: press-kit art sent or approved by the producer or distributor, or an image under a licence that allows it (TVmaze CC BY-SA images are credited automatically). Do not copy posters from Wikipedia, IMDb or TMDB.' })
    ]));

    main.appendChild(listEditor('Trailers & songs', 'videos', [{ k: 'kind', label: 'Type', options: VIDEO_KINDS }, { k: 'title', label: 'Title' }, { k: 'url', label: 'YouTube URL' }, { k: 'artists', label: 'Singers / people' }, { k: 'lang', label: 'Language', langs: true }, { k: 'dur', label: 'Length 3:45' }, { k: 'about', label: 'About this video: 2–3 spoiler-free lines (120+ characters puts the page in Google)' }], 'No videos yet. Add the YouTube link for each trailer or song.'));
    main.appendChild(listEditor('Cast interviews', 'interviews', [{ k: 'title', label: 'Title' }, { k: 'url', label: 'YouTube URL' }, { k: 'artists', label: 'Who’s in it', who: true }, { k: 'lang', label: 'Language', langs: true }, { k: 'dur', label: 'Length 12:30' }, { k: 'talk', label: 'What they talk about: one short line', ph: 'What they talk about: one short line, e.g. their first film together' }, { k: 'about', label: 'About this interview (optional). With the line before it, 120+ characters puts the page in Google', ph: 'About this interview (optional): 2–3 spoiler-free lines' }], 'No interviews yet. Add the YouTube link for each cast or crew interview.'));
    main.appendChild(listEditor('Posters', 'posters', [{ k: 'kind', label: 'Type', options: POSTER_KINDS }, { k: 'label', label: 'Label, e.g. Hindi poster' }, { k: 'url', label: 'Image URL' }, { k: 'credit', label: 'Credit, e.g. the studio' }, { k: 'permission', label: 'Permission', options: POSTER_PERMS }, { k: 'date', label: 'Released 2026-10-02' }], 'No posters yet. Upload official posters, or add an image link.'));
    (function () {
      var id = 'hidePostersCb', cb = h('input', { type: 'checkbox', id: id, checked: !!draft.hidePosters, disabled: !canWrite, style: 'width:20px;height:20px;accent-color:var(--accent);cursor:pointer' });
      cb.addEventListener('change', function () { if (cb.checked) draft.hidePosters = true; else delete draft.hidePosters; touch(); });
      main.appendChild(h('label', { for: id, class: 'note', style: 'display:flex;align-items:center;gap:10px;margin:-6px 0 14px;cursor:pointer' }, [cb, h('span', { text: 'Hide the Posters section on the title page (the posters above are kept)' })]));
    })();
    main.appendChild(listEditor('Fan videos', 'extras', [{ k: 'kind', label: 'Type', options: EXTRA_KINDS }, { k: 'title', label: 'Title' }, { k: 'url', label: 'YouTube URL' }, { k: 'channel', label: 'Channel' }, { k: 'dur', label: 'Length 3:45' }], 'None yet. Add the YouTube link for an announcement, a trailer breakdown or a post-credit scene video.'));


    // Buy tickets (films only): booking partner and a link per city. Folded for Older releases and On OTT; a tap opens it.
    if (!tvEd) {
      var mps = morePartners(), total = mps.length + 1;
      if (bkTab.id !== currentId || bkTab.i >= total) bkTab = { id: currentId, i: 0 };
      var pi = bkTab.i, mp = pi ? mps[pi - 1] : null;
      var pname = function (i) { return (i ? (mps[i - 1] || {}).platform : draft.bookingPlatform) || 'Partner ' + (i + 1); };
      var pcount = function (i) { var u = i ? ((mps[i - 1] || {}).urls || {}) : bookUrls(draft); return Object.keys(u).filter(function (c) { return String(u[c] || '').trim(); }).length; };
      // Switcher: one chip per partner (with how many cities it has links for), then + Add partner.
      var sw = h('div', { class: 'chips bkswitch', role: 'tablist', 'aria-label': 'Booking partners' });
      var plabel = function (i) { var n = pcount(i); return pname(i) + (n ? ' · ' + n + (n === 1 ? ' city' : ' cities') : ' · no links'); };
      bkRefresh = function () { sw.querySelectorAll('[role=tab]').forEach(function (b, i) { b.textContent = plabel(i); }); };
      for (var ti = 0; ti < total; ti++) (function (i) {
        sw.appendChild(h('button', { type: 'button', class: 'chip', role: 'tab', 'aria-selected': String(i === pi), 'aria-controls': 'bkPanel',
          text: plabel(i),
          on: { click: function () { bkTab = { id: currentId, i: i }; linksOpenFor = currentId; renderEditor(); } } }));
      })(ti);
      if (total < MAX_PARTNERS) sw.appendChild(h('button', { type: 'button', class: 'chip bkadd', disabled: !canWrite, text: '+ Add partner',
        on: { click: function () { var all = morePartners(); all.push({ platform: '', urls: {} }); touch(); bkTab = { id: currentId, i: all.length }; linksOpenFor = currentId; renderEditor(); setTimeout(function () { var f = $('f_bookingPlatform_' + all.length); if (f) f.focus(); }, 0); } } }));
      var tools = [];
      if (pi) {
        tools.push(h('button', { type: 'button', class: 'btn small', disabled: !canWrite, text: 'Make partner 1', title: 'Show this partner first on the site', on: { click: function () {
          var first = { platform: draft.bookingPlatform || '', urls: bookUrls(draft) };
          var cur = morePartners()[pi - 1] || {};
          draft.bookingPlatform = cur.platform || ''; draft.bookingUrls = cur.urls || {}; draft.bookingUrl = draft.bookingUrls.Bengaluru || '';
          morePartners()[pi - 1] = first; touch(); bkTab = { id: currentId, i: 0 }; renderEditor();
        } } }));
        tools.push(h('button', { type: 'button', class: 'btn small danger', disabled: !canWrite, text: 'Remove partner', on: { click: function () {
          morePartners().splice(pi - 1, 1); touch(); bkTab = { id: currentId, i: 0 }; renderEditor();
        } } }));
      }
      var gL = h('div', {}, [
        sw,
        h('div', { class: 'bkpartner', id: 'bkPanel', role: 'tabpanel' }, [
          total > 1 || tools.length ? h('div', { class: 'bkpartner-h' }, [h('h3', { text: 'Booking partner ' + (pi + 1) + (pi === 0 && total > 1 ? ' · shown first' : '') })].concat(tools)) : null,
          h('div', { class: 'grid' }, [bookingField(pi), bookingUrlsField(pi)])]),
        total >= MAX_PARTNERS ? h('div', { class: 'note', style: 'margin-top:12px', text: 'Up to ' + MAX_PARTNERS + ' booking partners per title.' }) : null]);
      var foldable = draft.section === 'Older releases' || draft.section === 'On OTT';
      var fold = foldable && linksOpenFor !== currentId;
      gL.hidden = fold;
      var head = foldable
        ? h('button', { type: 'button', class: 'cardtoggle', 'aria-expanded': String(!fold), 'aria-controls': 'linksBody', on: { click: function () {
            var open = gL.hidden; gL.hidden = !open; linksOpenFor = open ? currentId : null;
            head.setAttribute('aria-expanded', String(open)); head.querySelector('.chev').textContent = open ? '▾' : '▸';
          } } }, [h('h2', { text: 'Buy tickets' }), h('span', { class: 'sub', text: draft.section === 'On OTT' ? 'Usually not needed once a film is streaming' : 'Usually not needed for older releases' }), h('span', { class: 'chev', 'aria-hidden': 'true', text: fold ? '▸' : '▾' })])
        : h('h2', { text: 'Buy tickets' });
      gL.id = 'linksBody';
      main.appendChild(h('section', { class: 'card', id: 'linksCard' }, [head, gL]));
    }

    var g2 = h('div', { class: 'grid' }, [
      languagesField(),
      genreField(),
      field(tvEd ? 'Episode length' : 'Runtime', 'runtime', { placeholder: tvEd ? 'About 45 min' : '2h 18m' }),
      field('Certificate', 'certificate', { placeholder: 'U, UA 13+, A' }),
      field(tvEd ? 'Creator or director' : 'Director', 'director', { placeholder: 'Name' }),
      tvEd ? null : field('Written by', 'writtenBy', { placeholder: 'Names, comma-separated', note: 'Shown in the Details card. Empty: the Writer, Screenplay, Story and Dialogues credits in Cast & crew.' }),
      tvEd ? null : field('Produced by', 'producedBy', { placeholder: 'Names, comma-separated', note: 'Empty: the Producer credits in Cast & crew.' }),
      tvEd ? null : field('Cinematography', 'cinematography', { placeholder: 'Name', note: 'Empty: the Cinematographer credit in Cast & crew.' }),
      tvEd ? null : field('Edited by', 'editedBy', { placeholder: 'Name', note: 'Empty: the Editor credit in Cast & crew.' }),
      tvEd ? null : field('Music by', 'musicBy', { placeholder: 'Names, comma-separated', note: 'Empty: the Music credits in Cast & crew.' }),
      tvEd ? null : field('Production companies', 'productionCompanies', { placeholder: 'Names, comma-separated' }),
      tvEd ? null : field('Country', 'country', { placeholder: 'India' }),
      draft.section === 'On OTT' || tvEd ? null : field('Formats', 'formats', { placeholder: 'IMAX 3D · Hindi, 3D · Hindi', note: 'Comma-separated; shown as format choices in Book tickets.' }),
      field('Banner hook', 'hook', { wide: true, max: 90, placeholder: tvEd ? 'e.g. A family secret unravels over one long monsoon.' : 'e.g. One spy, one mission, no way back.',
        note: 'One line, in our own words, shown on the Home, Movies and TV Shows banners. Empty: the banner uses the first sentence of the synopsis.' }),
      field('Synopsis', 'synopsis', { type: 'textarea', wide: true, placeholder: 'One or two sentences, no spoilers. Shown on the title page.' }),
      field('Countdown name', 'cdName', { max: 30, placeholder: 'e.g. Doomsday Clock', note: 'Optional. Names the release countdown on the title page, for a big release. Empty: the usual countdown.' }),
      field('Countdown colour', 'cdColor', { placeholder: '#7BD88F', note: 'Optional, as #RRGGBB. Colours the named countdown.' }),
      (function () {
        // Popular: films with 20+ verdicts count anyway; this marks others by hand. Streaming films then get
        // "Review, Cast & Where to Watch" in their page title.
        var cb = h('input', { type: 'checkbox', id: 'f_popular', checked: draft.popular === true, disabled: !canWrite, style: 'width:20px;height:20px;accent-color:var(--accent);cursor:pointer' });
        cb.addEventListener('change', function () { draft.popular = cb.checked; touch(); });
        return h('div', { class: 'field' }, [h('label', { class: 'l', for: 'f_popular' }, ['Popular']), cb,
          h('span', { class: 'note', text: 'Tick for a film people search for a lot. With 20+ verdicts a film counts as popular anyway. Popular streaming films get “Where to Watch” in their Google title.' })]);
      })()
    ]);
    main.appendChild(h('section', { class: 'card' }, [h('h2', { text: 'Details' }), g2]));
    // Box office (films only): figures in ₹ crore, with the date and where they come from.
    if (!tvEd) {
      var crN = function (label, key) { return field(label, key, { placeholder: 'e.g. 812.5', note: '₹ crore' }); };
      var boImp = h('button', { type: 'button', class: 'btn small', disabled: !canWrite, title: 'Update box office figures from a CSV file (it can cover many films at once)', text: '⬆ Import box office CSV', on: { click: function () {
        if (dirty) { setStatus('Save or discard your changes first, then import.'); return; }
        importBoCsv();
      } } });
      main.appendChild(h('section', { class: 'card', id: 'boxCard' }, [h('div', { class: 'head' }, [h('h2', {}, ['Box office ', h('span', { class: 'note', text: '(optional · shown on the title page)' })]), boImp]),
        h('div', { class: 'grid' }, [crN('India gross', 'boGross'), crN('India nett', 'boNett'), crN('Worldwide gross', 'boWorld'), crN('Latest day · India nett', 'boDay'), field('Change vs the day before (%)', 'boDayChg', { placeholder: 'e.g. -64.3', note: 'Minus for a drop' }),
          field('Figures as of', 'boUpdated', { type: 'date' }),
          field('Source', 'boSource', { placeholder: 'e.g. Producer announcement' }),
          field('Source link', 'boUrl', { placeholder: 'https://…', note: 'Shown as a link next to the source.' })])]));
      main.appendChild(listEditor('Daily box office', 'boDaily', [{ k: 'date', label: 'Date 2026-11-23' }, { k: 'nett', label: 'That day’s India nett' }, { k: 'dgross', label: 'That day’s India gross' }, { k: 'tnett', label: 'Total India nett' }, { k: 'gross', label: 'Total India gross' }, { k: 'world', label: 'Total worldwide' }, { k: 'langs', label: 'India nett by language so far: Hindi 725, Tamil 47.45' }], 'No daily figures yet. Add a row per day, or use ⬆ Import box office CSV in the Box office card above.'));
    }

    main.appendChild(listEditor('Cast & crew · tap 📷 to add a photo', 'cast', [{ k: 'name', label: 'Name' }, { k: 'role', label: 'Credit', ph: 'Actor', list: 'creditList' }, { k: 'character', label: 'Character', charOf: true }].concat(tvEd ? [{ k: 'seasons', label: 'Seasons, e.g. 3 or 1-2 (blank = all)' }, { k: 'episodes', label: 'Episodes' }, { k: 'year', label: 'Year(s)' }] : []), 'No cast or crew yet.'));

    main.appendChild(listEditor('Did you know? (trivia)', 'trivia', [{ k: 'text', label: 'Fact, in our own words, no spoilers' }, { k: 'source', label: 'Source link' }], 'No facts yet. Write each one in our own words and add the link it came from.'));
    main.appendChild(listEditor('Filmed in', 'locations', [{ k: 'name', label: 'Place, e.g. Leh, Ladakh' }], 'No filming locations yet.'));
    main.appendChild(listEditor('Awards', 'awards', [{ k: 'award', label: 'Award, e.g. Filmfare Awards', list: 'awardList' }, { k: 'category', label: 'Category' }, { k: 'result', label: 'Result', options: ['Won', 'Nominated'] }, { k: 'person', label: 'Who' }, { k: 'year', label: 'Year' }], 'No awards yet. The card only shows on the title page when there are some.'));
    main.appendChild(listEditor('News', 'news', [{ k: 'topic', label: 'Topic', options: ['Box office', 'Release & OTT', 'Cast', 'Other'] }, { k: 'title', label: 'Headline, as published' }, { k: 'url', label: 'Link to the article' }, { k: 'source', label: 'Publisher' }, { k: 'date', label: 'Date (2026-11-24)' }, { k: 'img', label: 'Image link (optional)' }].concat(tvEd ? [{ k: 'season', label: 'Season (blank = whole show)' }] : []), 'No news yet. Add a headline and its link; the title page links out to the publisher.'));

    // home banner clip: optional, so it comes last
    main.appendChild(h('section', { class: 'card' }, [h('h2', {}, ['Trailer clip for the home banner ', h('span', { class: 'note', text: '(optional)' })]), videoSlot()]));

    // danger zone
    var del = h('section', { class: 'card' }, [
      h('h2', { text: 'Remove title' }),
      confirmDelete
        ? h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' }, [
            h('span', { class: 'sub', text: 'Delete ' + (draft.title || 'this title') + ' from the catalogue? Uploaded images stay in the asset library.' }),
            h('button', { type: 'button', class: 'btn small danger', text: 'Yes, delete', on: { click: doDelete } }),
            h('button', { type: 'button', class: 'btn small', text: 'Cancel', on: { click: function () { confirmDelete = false; renderEditor(); } } })
          ])
        : h('div', {}, [h('button', { type: 'button', class: 'btn small danger', text: 'Delete title…', disabled: !canWrite || !movies.some(function (m) { return m.id === currentId; }),
            on: { click: function () { confirmDelete = true; renderEditor(); } } })])
    ]);
    main.appendChild(mergeCard());
    main.appendChild(del);
    if (!canWrite) main.insertBefore(h('div', { class: 'banner-note', text: 'You don’t have admin access.' }), main.firstChild);
  }

  // ---------- writes ----------
  function slugify(t) { return (t || 'title').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'title'; }
  // Page URL (/movie/<slug>) helpers — must match the site's rules.
  function urlSlug(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); }
  function suggestedSlug(d) { var b = urlSlug(d.title), y = (d.releaseDate || '').slice(0, 4); return b ? (/^\d{4}$/.test(y) ? b + '-' + y : b) : ''; }
  function slugOf(m) { return urlSlug(m.data.slug) || suggestedSlug(m.data) || m.id; }
  // ---------- Search results (SEO) on Edit title ----------
  // "Live now" is read from the title's public page as last deployed, so it is exactly what Google and link previews get.
  // An SEO title or description typed here replaces the worked-out one at the next deploy (scripts/build.mjs, app/main.js).
  var seoLive = {};
  var SEO_DATEISH = /\b(19|20)\d{2}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b|\b(today|tomorrow|tonight|this (week|weekend|friday|month)|next (week|month)|releases?|releasing|now showing|in theatres now|day \d+)\b|\d+\s*(crore|cr)\b/i;
  function seoLiveFor(path, done) {
    var c = seoLive[path];
    if (c && c.state !== 'loading') return done(c);
    if (c) { c.wait.push(done); return; }
    c = seoLive[path] = { state: 'loading', wait: [done] };
    fetch(path, { cache: 'no-store', credentials: 'omit' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (html) {
      var doc = new DOMParser().parseFromString(html || '', 'text/html');
      var can = doc.querySelector('link[rel="canonical"]'), canon = can ? can.getAttribute('href') || '' : '';
      // A path with no built page gets the app's shell back (the home page's head): treat that as "no page yet".
      if (!canon || canon.replace(/^https?:\/\/[^/]+/, '') !== path) { c.state = 'none'; }
      else {
        var md = doc.querySelector('meta[name="description"]'), rb = doc.querySelector('meta[name="robots"]');
        c.state = 'ok'; c.title = (doc.querySelector('title') || {}).textContent || ''; c.description = md ? md.getAttribute('content') || '' : '';
        c.canonical = canon; c.robots = rb ? rb.getAttribute('content') || '' : '';
      }
    }).catch(function () { c.state = 'error'; }).then(function () { var w = c.wait; delete c.wait; w.forEach(function (f) { f(c); }); });
  }
  function seoWarn(txt, max, what) {
    var out = [], n = txt.length;
    if (n > max) out.push('Over ' + max + ' characters: Google will likely cut the ' + what + ' off.');
    if (what === 'title' && n && n < 25) out.push('Short: add the year or what the page offers (verdicts, OTT, cast).');
    if (SEO_DATEISH.test(txt)) out.push('Mentions a date, a release status or a figure. The worked-out text updates itself; this won’t, so check it again later.');
    return out;
  }
  function seoCard() {
    var path = pathBase(draft) + slugOf({ id: currentId, data: draft });
    var gt = h('span', { class: 'pe-gt' }), gd = h('span', { class: 'pe-gd' }), gn = h('div', { class: 'pe-gn' }), live = h('div', { class: 'note' });
    var tIn = h('input', { class: 'in', id: 'f_seoTitle', maxlength: 120, disabled: !canWrite }), dIn = h('textarea', { class: 'in', id: 'f_seoDescription', rows: 3, maxlength: 320, disabled: !canWrite });
    tIn.value = draft.seoTitle || ''; dIn.value = draft.seoDescription || '';
    var tN = h('span', { class: 'note' }), dN = h('span', { class: 'note' }), tW = h('div', { class: 'warn', hidden: true }), dW = h('div', { class: 'warn', hidden: true });
    var cur = { state: 'loading' };
    function draw() {
      var ot = String(draft.seoTitle || '').trim(), od = String(draft.seoDescription || '').trim();
      var at = cur.state === 'ok' ? cur.title : '', ad = cur.state === 'ok' ? cur.description : '';
      gt.textContent = ot || at || (draft.title || 'Untitled'); gd.textContent = od || ad || '—';
      tIn.placeholder = at ? 'Worked out: ' + at : 'Leave blank to use the worked-out title';
      dIn.placeholder = ad ? 'Worked out: ' + ad : 'Leave blank to use the worked-out description';
      gn.textContent = 'Title ' + gt.textContent.length + ' / 60 · Description ' + (od || ad).length + ' / 155' + (ot || od ? ' · your text, from the next deploy' : ' · worked out');
      tN.textContent = ot.length + ' / 60'; dN.textContent = od.length + ' / 155';
      var tw = ot ? seoWarn(ot, 60, 'title') : [], dw = od ? seoWarn(od, 155, 'description') : [];
      tW.hidden = !tw.length; tW.textContent = tw.join(' '); dW.hidden = !dw.length; dW.textContent = dw.join(' ');
      if (cur.state === 'loading') live.textContent = 'Reading the live page…';
      else if (cur.state === 'none') live.textContent = 'No public page yet: it is created at the next deploy (published titles only).';
      else if (cur.state === 'error') live.textContent = 'Couldn’t read the live page just now.';
      else live.textContent = 'Live now (last deploy): ' + (cur.robots && /noindex/.test(cur.robots) ? 'kept out of Google (noindex)' : 'open to Google') + ' · canonical ' + cur.canonical.replace(/^https?:\/\//, '') + '. Edits to the story, cast or dates change the worked-out text at the next deploy too.';
    }
    tIn.addEventListener('input', function () { draft.seoTitle = tIn.value; touch(); draw(); });
    dIn.addEventListener('input', function () { draft.seoDescription = dIn.value; touch(); draw(); });
    seoLiveFor(path, function (c) { cur = c; draw(); });
    draw();
    var lab = function (id, txt, n) { return h('div', { style: 'display:flex;justify-content:space-between;gap:10px' }, [h('label', { class: 'l', for: id, text: txt }), n]); };
    return h('section', { class: 'card', 'aria-labelledby': 'h_seo' }, [
      h('h2', { id: 'h_seo', text: 'Search results (SEO)' }),
      h('div', { class: 'pe-serp' }, [h('span', { class: 'pe-gu', text: location.host + ' › ' + path.slice(1).replace('/', ' › ') }), gt, gd]), gn, live,
      h('div', { class: 'grid', style: 'margin-top:12px' }, [
        h('div', { class: 'field wide' }, [lab('f_seoTitle', 'SEO title (optional)', tN), tIn, tW]),
        h('div', { class: 'field wide' }, [lab('f_seoDescription', 'SEO description (optional)', dN), dIn, dW])
      ]),
      h('div', { class: 'note', text: 'Leave both blank to keep the worked-out text, which stays up to date with the verdicts, release and where to watch. Fill one in only for pages you want to hand-tune; it replaces the worked-out text for Google and link previews from the next deploy.' })
    ]);
  }
  function pathBase(d) { return d && d.section === 'TV shows' ? '/tv/' : '/movie/'; }
  function slugTakenBy(slug, exceptId) {
    return movies.find(function (m) { return m.id !== exceptId && (slugOf(m) === slug || m.id === slug); }) || null;
  }
  function slugField() {
    var input = h('input', { id: 'f_slug', class: 'in', type: 'text', placeholder: suggestedSlug(draft) || 'e.g. ramayana-2026', spellcheck: 'false', autocomplete: 'off', disabled: !canWrite });
    input.value = draft.slug || '';
    var full = h('div', { class: 'note' }), err = h('div', { class: 'err', hidden: true });
    function show() {
      var v = urlSlug(input.value) || suggestedSlug(draft);
      full.textContent = location.origin + pathBase(draft) + (v || '…') + (input.value.trim() ? '' : '  (from the title and year)');
      var clash = v && slugTakenBy(v, currentId);
      err.hidden = !clash; err.textContent = clash ? 'Already used by ' + (clash.data.title || clash.id) + '. Pick another.' : '';
      if (input.value && input.value !== urlSlug(input.value) && !/-$/.test(input.value)) { err.hidden = false; err.textContent = 'Use lowercase letters, numbers and hyphens. It will be saved as: ' + urlSlug(input.value); }
    }
    input.addEventListener('input', function () { draft.slug = input.value; touch(); show(); });
    show();
    var reset = h('button', { type: 'button', class: 'btn small', text: 'Use title + year', disabled: !canWrite, on: { click: function () { input.value = suggestedSlug(draft); draft.slug = input.value; touch(); show(); } } });
    return h('div', { class: 'field wide' }, [
      h('label', { class: 'l', for: 'f_slug', text: 'Page URL' }),
      h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, [
        h('span', { class: 'sub', style: 'white-space:nowrap', text: pathBase(draft) }),
        h('span', { style: 'flex:1;min-width:200px' }, [input]), reset
      ]),
      full, err,
      (draft.slugHistory && draft.slugHistory.length) ? h('div', { class: 'note', text: 'Old addresses that still redirect here: ' + draft.slugHistory.map(function (x) { return pathBase(draft) + x; }).join(', ') }) : null
    ]);
  }
  function save() {
    if (!draft || saving || !db) return Promise.resolve(false);
    if (!draft.title.trim()) { setStatus('Add a title before saving.'); return Promise.resolve(false); }
    if (draft.bookingUrls) {
      var bu = draft.bookingUrls, badCity = Object.keys(bu).filter(function (c) { bu[c] = String(bu[c] || '').trim(); if (!bu[c]) delete bu[c]; return bu[c] && !/^https:\/\/[^\s]+\.[^\s]+/.test(bu[c]); })[0];
      if (badCity) { setStatus('The ' + badCity + ' booking URL must be a full link starting with https://'); if (bkTab.i !== 0) { bkTab = { id: currentId, i: 0 }; linksOpenFor = currentId; renderEditor(); } var bc = $('f_bk_' + badCity.toLowerCase().replace(/[^a-z0-9]+/g, '-')); if (bc) bc.focus(); return Promise.resolve(false); }
      draft.bookingUrl = bu.Bengaluru || '';
    }
    if (Array.isArray(draft.moreBooking)) {
      // Tidy in place (the open editor holds these objects), and drop empty partners only once every link checks out.
      var badP = null;
      draft.moreBooking.forEach(function (p) {
        if (!p) return; p.platform = String(p.platform || '').trim(); if (!p.urls || typeof p.urls !== 'object') p.urls = {};
        Object.keys(p.urls).forEach(function (c) { var v = String(p.urls[c] || '').trim(); if (v) p.urls[c] = v; else delete p.urls[c]; });
      });
      draft.moreBooking.forEach(function (p, i) { if (!p) return; if (badP) return; Object.keys(p.urls).forEach(function (c) { if (!badP && !/^https:\/\/[^\s]+\.[^\s]+/.test(p.urls[c])) badP = [i + 1, c, p.platform]; }); });
      if (badP) { setStatus('The ' + badP[1] + ' booking URL' + (badP[2] ? ' for ' + badP[2] : '') + ' must be a full link starting with https://'); if (bkTab.i !== badP[0]) { bkTab = { id: currentId, i: badP[0] }; linksOpenFor = currentId; renderEditor(); } var bp2 = $(bkId(badP[0], badP[1])); if (bp2) bp2.focus(); return Promise.resolve(false); }
      draft.moreBooking = draft.moreBooking.filter(function (p) { return p && (p.platform || Object.keys(p.urls).length); });
    }
    if (Array.isArray(draft.watch)) {
      draft.watch.forEach(function (w) { if (!w) return; ['platform', 'kind', 'langs', 'url'].forEach(function (k) { w[k] = String(w[k] || '').trim(); }); if (!w.kind) w.kind = 'Subscription';
        ['seasons', 'until', 'primary'].forEach(function (k) { var v = String(w[k] || '').trim(); if (v) w[k] = v; else delete w[k]; }); });
      var badUntil = draft.watch.filter(function (w) { return w && w.until && !/^\d{4}-\d{2}-\d{2}$/.test(w.until); })[0];
      if (badUntil) { setStatus('Write the Where to watch “Leaves on” date as YYYY-MM-DD (' + (badUntil.platform || 'a service') + ').'); return Promise.resolve(false); }
      var badW = draft.watch.filter(function (w) { return w && w.url && !/^https:\/\/[^\s]+\.[^\s]+/.test(w.url); })[0];
      if (badW) { setStatus('The Where to watch link' + (badW.platform ? ' for ' + badW.platform : '') + ' must be a full link starting with https://'); return Promise.resolve(false); }
      var noName = draft.watch.filter(function (w) { return w && !w.platform && w.url; })[0];
      if (noName) { setStatus('Name the service for each Where to watch link.'); return Promise.resolve(false); }
      draft.watch = draft.watch.filter(function (w) { return w && w.platform; });
      if (!draft.watch.length) delete draft.watch;
    }
    var badUrl = [['platformUrl', 'Streaming platform URL']].filter(function (f) { var v = (draft[f[0]] || '').trim(); draft[f[0]] = v; return v && !/^https:\/\/[^\s]+\.[^\s]+/.test(v); })[0];
    if (badUrl) { setStatus(badUrl[1] + ' must be a full link starting with https://'); var bf = $('f_' + badUrl[0]); if (bf) bf.focus(); return Promise.resolve(false); }
    // Date each new video, so the site knows which trailer or song is newest (banners and rows play the newest).
    if (Array.isArray(draft.videos)) {
      var vday = new Date().toISOString().slice(0, 10), was = movies.filter(function (m) { return m.id === currentId; })[0], had = {};
      ((was && was.data.videos) || []).forEach(function (x) { if (x && x.url) had[x.url] = 1; });
      draft.videos.forEach(function (x) { if (x && x.url && !x.addedAt && !had[x.url]) x.addedAt = vday; });
    }
    var ottErr = ottTidy(draft); if (ottErr) { setStatus(ottErr); return Promise.resolve(false); }
    saving = true; setDirty(true);
    var isNew = !movies.some(function (m) { return m.id === currentId; });
    var slug = urlSlug(draft.slug) || suggestedSlug(draft);
    var clash = slug && slugTakenBy(slug, isNew ? null : currentId);
    if (clash) { saving = false; setDirty(true); setStatus('The page URL ' + pathBase(draft) + slug + ' is already used by ' + (clash.data.title || clash.id) + '. Change it before saving.'); var f = $('f_slug'); if (f) f.focus(); return Promise.resolve(false); }
    if (isNew) currentId = slugify(draft.title) + '-' + Math.random().toString(36).slice(2, 6);
    var body = clone(draft); body.updatedAt = new Date().toISOString();
    if (Array.isArray(body.tvSeasons)) {
      body.tvSeasons = body.tvSeasons.filter(function (x) { return x && +x.n > 0; }).map(function (x) { var o = { n: +x.n }; ['premiere', 'end', 'sched', 'trailer', 'note'].forEach(function (k) { var v = String(x[k] || '').trim(); if (v) o[k] = v; }); if (+x.eps > 0) o.eps = +x.eps; return o; }).sort(function (a, b) { return a.n - b.n; });
      if (!body.tvSeasons.length) delete body.tvSeasons; else body.seasons = String(body.tvSeasons.length);
    }
    if (isNew && !body.createdAt) body.createdAt = body.updatedAt; // for Titles › Recently added
    ['seoTitle', 'seoDescription'].forEach(function (k) { var v = String(body[k] || '').replace(/\s+/g, ' ').trim(); if (v) body[k] = v; else delete body[k]; });
    if (body.nowPlaying && body.section !== 'TV shows') body.section = npSection(body); // dates may have changed since it was picked
    body.slug = slug;
    var prev = movies.find(function (m) { return m.id === currentId; });
    var prevSlug = prev ? slugOf(prev) : '';
    var hist = (body.slugHistory || []).filter(function (x) { return x && x !== slug; });
    if (prevSlug && prevSlug !== slug && hist.indexOf(prevSlug) === -1) hist.push(prevSlug);
    body.slugHistory = hist.slice(-10);
    body.cast = (body.cast || []).filter(function (c) { return (c.name || '').trim(); });
    body.videos = (body.videos || []).filter(function (v) { return (v.title || v.url || '').trim(); });
    body.extras = (body.extras || []).filter(function (v) { return (v.title || v.url || '').trim(); });
    deriveBo(body);
    body.interviews = (body.interviews || []).filter(function (v) { return (v.title || v.url || '').trim(); });
    if (!body.interviews.length) delete body.interviews;
    body.posters = (body.posters || []).filter(function (p) { return String(p.url || '').trim(); });
    if (!body.posters.length) delete body.posters;
    if (!body.hidePosters) delete body.hidePosters;
    if (!body.extras.length) delete body.extras;
    var prevStar = (movies.filter(function (m) { return m.id === currentId; })[0] || { data: {} }).data.bannerVideo || '';
    var vsig = function (d) { return JSON.stringify([(d.videos || []).map(function (v) { return [v.title, v.kind, v.url]; }), (d.interviews || []).map(function (v) { return [v.title, v.url, v.artists, v.talk, v.about, v.dur, v.lang]; })]); }, prevSig = prev ? vsig(prev.data) : '';
    return fillDates(body.videos).then(function () { return fillDates(body.interviews || []); }).then(function () { return fillThumbs(body.videos); }).then(function () { return fillThumbs(body.extras || []); }).then(function () { return fillThumbs(body.interviews || []); }).then(function () { var k = ytKey(false); return k ? fillYt(body.videos, k).then(function () { return fillYt(body.extras || [], k); }).then(function () { return fillYt(body.interviews || [], k); }).catch(function () {}) : null; }).then(function () { return db.doc('movies/' + currentId).set(body); }).then(function () {
      saving = false; remoteChanged = false; draft = clone(body); setDirty(false); setStatus('Saved ' + body.title);
      // Video pages (/trailer, /song, /interview…) are pre-rendered at each build, so a new, removed or renamed video needs one for its
      // address to work. Only a published title; changes to other fields wait for the next deploy as before.
      if (!isNew && prev && body.published !== false && prevSig !== vsig(body)) requestRebuild(function (t) { setStatus('Saved ' + body.title + '. ' + t.replace(/^Its page reaches Google in about 5 minutes \(site rebuild started\)\./, 'Video pages are rebuilding, ready in about 5 minutes.')); });
      if (page === 'title') { wantSlug = slug || currentId; var want = '/admin/titles/' + (slug || currentId); if (location.pathname !== want) history.replaceState(null, '', want); }
      renderEditor();
      // A newly starred video also puts the title on its page banner (Movies or TV Shows), if there is room.
      if (body.bannerVideo && body.bannerVideo !== prevStar) {
        var bk = body.section === 'TV shows' ? 'tv' : 'movies', bc = PB[bk];
        if (!pbHas(bk, currentId)) {
          if (bc.items.length >= MAX_FEAT) setStatus('Saved ' + body.title + '. The ' + bc.name + ' is full (' + MAX_FEAT + '), so it wasn’t added. Remove one in Admin › ' + bc.name + '.');
          else pbWrite(bk, bc.items.concat([currentId]), 'Saved ' + body.title + ' and added it to the ' + bc.name);
        }
      }
      return true;
    }).catch(function (e) {
      saving = false; setDirty(true);
      if (e && e.code === 'invalid_argument') { canWrite = false; setStatus('You don’t have permission to save here.'); renderEditor(); }
      else setStatus('Couldn’t save' + (e && e.message ? ': ' + e.message : '') + '. Try again.');
      return false;
    });
  }
  // ---------- Merge this title into another (the same film listed twice) ----------
  // The title you are on is the duplicate: it is folded into the one you pick, then deleted. The picked title keeps everything it
  // has; what it lacks is filled in from the duplicate, lists (cast, videos, awards, news…) are joined without repeats, and the
  // duplicate's address keeps redirecting to the picked title. Lists, the home banner and the Movies / TV banners are repointed.
  var MG_SKIP = { slug: 1, slugHistory: 1, createdAt: 1, updatedAt: 1, order: 1, importedAt: 1, published: 1, nowPlaying: 1 };
  var MG_JOIN = {
    cast: function (x) { return personKey(x.name) + '|' + String(x.role || '').toLowerCase(); },
    videos: function (x) { return String(x.url || x.title || '').toLowerCase(); }, extras: function (x) { return String(x.url || x.title || '').toLowerCase(); },
    interviews: function (x) { return String(x.url || x.title || '').toLowerCase(); }, posters: function (x) { return String(x.url || '').toLowerCase(); },
    awards: function (x) { return [x.award, x.year, x.category, x.person].map(function (v) { return String(v || '').toLowerCase().trim(); }).join('|'); },
    trivia: function (x) { return String(x.text || '').toLowerCase().trim(); }, locations: function (x) { return String(x.name || '').toLowerCase().trim(); },
    news: function (x) { return String(x.url || x.title || '').toLowerCase(); }, watch: function (x) { return String(x.platform || '').toLowerCase() + '|' + String(x.url || '').toLowerCase(); }
  };
  function mgBlank(v) { return v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length); }
  function mgPatch(from, to) {
    var up = {}, a = from.data, b = to.data;
    Object.keys(a).forEach(function (k) {
      if (MG_SKIP[k]) return;
      if (MG_JOIN[k] && Array.isArray(a[k])) {
        var seen = {}, out = (Array.isArray(b[k]) ? b[k] : []).slice(); out.forEach(function (x) { seen[MG_JOIN[k](x || {})] = 1; });
        var add = a[k].filter(function (x) { var kk = MG_JOIN[k](x || {}); if (!kk || seen[kk]) return false; seen[kk] = 1; return true; });
        if (add.length) up[k] = out.concat(add);
      } else if (mgBlank(b[k]) && !mgBlank(a[k])) up[k] = a[k];
    });
    var hist = (b.slugHistory || []).concat(a.slugHistory || [], [slugOf(from)]).filter(function (x, i, arr) { return x && x !== slugOf(to) && arr.indexOf(x) === i; });
    up.slugHistory = hist.slice(-10); up.updatedAt = new Date().toISOString();
    return up;
  }
  function mgSwap(ids, fromId, toId) { var out = []; ids.forEach(function (x) { var id = x === fromId ? toId : x; if (out.indexOf(id) === -1) out.push(id); }); return out; }
  function mergeTitle(fromId, toId) {
    var from = movies.find(function (m) { return m.id === fromId; }), to = movies.find(function (m) { return m.id === toId; });
    if (!from || !to || from.id === to.id) { setStatus('Pick a different title to merge into.'); return; }
    if (dirty) { setStatus('Save or discard your edits first, then merge.'); return; }
    var up = mgPatch(from, to), jobs = [];
    return db.doc('movies/' + to.id).update(up).then(function () {
      lsDocs().forEach(function (x) { var it = x.data.items || []; if (it.some(function (y) { return y.id === from.id; })) { var seen = {}, next = []; it.forEach(function (y) { var id = y.id === from.id ? to.id : y.id; if (seen[id]) return; seen[id] = 1; next.push(Object.assign({}, y, { id: id })); }); jobs.push(db.doc('news/' + x.id).update({ items: next, updatedAt: new Date().toISOString() })); } });
      if (featured.indexOf(from.id) !== -1) writeFeatured(mgSwap(featured, from.id, to.id), 'Home banner now points to ' + to.data.title);
      Object.keys(PB).forEach(function (k) { var c = PB[k]; if (pbHas(k, from.id)) { var im = Object.assign({}, c.images || {}); if (im[from.id]) { if (!im[to.id]) im[to.id] = im[from.id]; delete im[from.id]; } pbWrite(k, mgSwap(c.items, from.id, to.id), c.name + ' now points to ' + to.data.title, im); } });
      return Promise.all(jobs);
    }).then(function () { return db.doc('movies/' + from.id).delete(); }).then(function () {
      tombstone('movies', from.id);
      setStatus('Merged ' + (from.data.title || 'title') + ' into ' + (to.data.title || 'title') + '.');
      currentId = null; draft = null; setDirty(false); go('/admin/titles/' + slugOf(to));
    }).catch(function (e) { setStatus('Couldn’t merge' + (e && e.message ? ': ' + e.message : '') + '. Nothing was deleted.'); });
  }
  function mergeCard() {
    var dl = $('mergeTitles'); if (!dl) { dl = h('datalist', { id: 'mergeTitles' }); document.body.appendChild(dl); }
    dl.innerHTML = ''; var labelToId = {};
    movies.forEach(function (m) {
      if (m.id === currentId || !m.data.title) return;
      var lab = m.data.title + ' (' + [(m.data.releaseDate || '').slice(0, 4), peLang(m.data), peIsTv(m.data) ? 'TV' : ''].filter(Boolean).join(', ') + ')';
      if (labelToId[lab]) lab += ' · ' + m.id; labelToId[lab] = m.id; dl.appendChild(h('option', { value: lab }));
    });
    var inp = h('input', { class: 'in', id: 'mg_into', list: 'mergeTitles', autocomplete: 'off', placeholder: 'Same film listed twice? Type the title to keep', disabled: !canWrite, style: 'flex:1 1 300px;width:auto' });
    return h('section', { class: 'card pe-danger', 'aria-labelledby': 'mg_h' }, [h('h2', { id: 'mg_h', text: 'Merge' }),
      h('div', { class: 'note', text: 'Folds this title into the one you pick, then deletes this one. The title you pick keeps what it has and gains anything it was missing, plus the cast, videos, awards and news from this one (no repeats). This title’s address keeps redirecting to it.' }),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:8px' }, [h('label', { class: 'sr', for: 'mg_into', text: 'Merge into' }), inp,
        h('button', { type: 'button', class: 'btn danger', text: 'Merge into…', disabled: !canWrite || !movies.some(function (m) { return m.id === currentId; }), on: { click: function () {
          var toId = labelToId[inp.value]; if (!toId) { setStatus('Pick the title to keep from the list as you type.'); return; }
          var to = movies.find(function (m) { return m.id === toId; });
          askConfirm('Merge “' + (draft.title || 'this title') + '” into “' + to.data.title + '”?', '“' + (draft.title || 'This title') + '” will be deleted and its details joined to “' + to.data.title + '”. Lists and banners that use it switch to the other title. Visitor verdicts and reviews on this title are not carried over. This can’t be undone.', 'Merge', true).then(function (yes) { if (yes) mergeTitle(currentId, toId); });
        } } })])]);
  }
  function doDelete() {
    var id = currentId;
    db.doc('movies/' + id).delete().then(function () {
      tombstone('movies', id);
      setStatus('Deleted ' + (draft.title || 'title'));
      currentId = null; draft = null; confirmDelete = false; setDirty(false); go('/admin/titles');
    }).catch(function (e) { setStatus('Couldn’t delete' + (e && e.message ? ': ' + e.message : '') + '.'); });
  }

  $('saveBtn').addEventListener('click', function () { save(); });
  $('discardBtn').addEventListener('click', function () {
    var m = movies.find(function (x) { return x.id === currentId; });
    if (m) select(currentId); else { currentId = null; draft = null; setDirty(false); go('/admin/titles'); }
  });
  var qTimer = null;
  $('q').addEventListener('input', function (e) { var v = e.target.value; clearTimeout(qTimer); qTimer = setTimeout(function () { setList(function () { query = v; pageNo = 1; }); }, 120); });
  $('langSel').addEventListener('change', function (e) { setList(function () { langF = e.target.value; pageNo = 1; }); });
  $('yearSel').addEventListener('change', function (e) { setList(function () { yearF = e.target.value; pageNo = 1; }); });
  $('genreSel').addEventListener('change', function (e) { setList(function () { genreF = e.target.value; pageNo = 1; }); });
  $('seoSel').addEventListener('change', function (e) { loadSeoVotes(); setList(function () { seoF = e.target.value; pageNo = 1; }); });
  $('starSel').addEventListener('change', function (e) { setList(function () { starF = e.target.value; pageNo = 1; }); });
  $('typeSel').addEventListener('change', function (e) { setList(function () { typeF = e.target.value; pageNo = 1; }); });
  if ($('quickBtn')) $('quickBtn').addEventListener('click', function () { if (canWrite) openQuickAdd(); });
  $('statusSel').addEventListener('change', function (e) { setList(function () { statusF = e.target.value; pageNo = 1; }); });
  $('sortSel').addEventListener('change', function (e) { var v = e.target.value.split(':'); setList(function () { sortKey = v[0]; sortDir = v[1]; pageNo = 1; }); });
  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- connect (from the prototype shell) ----------
  db = env.db; assets = env.assets; canWrite = env.canWrite !== false; canUpload = !!assets && canWrite;
  if (env.go) go = env.go;
  var moviesLoaded = false;
  var timer = setTimeout(function () { setStatus('Can’t reach the catalogue yet. Check your connection.'); }, 10000);
  db.doc('settings/home').onSnapshot(function (snap) {
    if (featWriting) return;
    var d = snap.exists ? snap.data() : {};
    featured = Array.isArray(d.featured) ? d.featured.filter(function (x) { return typeof x === 'string'; }) : [];
    featImages = d.images && typeof d.images === 'object' ? d.images : {};
    featLoaded = true; renderFeatCount();
    if (featuredMode) renderFeatured(); else if (page === 'title' && !dirty) renderEditor();
  }, function () {});
  Object.keys(PB).forEach(function (k) {
    db.doc(PB[k].doc).onSnapshot(function (snap) {
      if (PB[k].writing) return;
      var d = snap.exists ? snap.data() : {};
      PB[k].items = Array.isArray(d.featured) ? d.featured.filter(function (x) { return typeof x === 'string'; }) : [];
      PB[k].images = d.images && typeof d.images === 'object' ? d.images : {};
      pbCount(k);
      if (pbMode === k) renderPageBanner(k); else if (page === 'title' && !dirty) renderEditor();
    }, function () {});
  });
  db.collection('contact').orderBy('at', 'desc').limit(300).onSnapshot(function (snap) {
    msgs = snap.docs.map(function (x) { return { id: x.id, data: x.data() || {} }; }); msgLoaded = true; msgErr = '';
    renderMsgCount(); if (msgMode) renderMessages();
  }, function () { msgLoaded = true; msgErr = 'Messages can’t be read yet. Publish the latest firestore.rules in the Firebase console (Firestore › Rules).'; if (msgMode) renderMessages(); });
  (function () {
    var hq = [], ha = [], err = function () { qaLoaded = 2; qaErr = 'Questions can’t be read yet. Publish the latest firestore.rules in the Firebase console (Firestore › Rules).'; if (qaMode) renderQA(); };
    var merge = function () { qaHeld = hq.concat(ha).sort(function (a, b) { return String(a.data.at).localeCompare(String(b.data.at)); }); renderQACount(); if (qaMode) renderQA(); };
    var rows = function (snap, kind) { return snap.docs.map(function (x) { return { id: x.id, kind: kind, data: x.data() || {} }; }); };
    db.collection('questions').where('status', '==', 'held').onSnapshot(function (s) { hq = rows(s, 'question'); merge(); }, err);
    db.collection('answers').where('status', '==', 'held').onSnapshot(function (s) { ha = rows(s, 'answer'); qaLoaded = Math.max(qaLoaded, 1); merge(); }, err);
    db.collection('reports').onSnapshot(function (s) {
      qaReports = s.docs.map(function (x) { return { id: x.id, data: x.data() || {} }; }).sort(function (a, b) { return String(a.data.at).localeCompare(String(b.data.at)); });
      qaLoaded = 2; qaErr = ''; qaReports.forEach(function (r) { delete qaItems[r.data.kind + ':' + r.data.id]; });
      renderQACount(); if (qaMode) renderQA();
    }, err);
  })();
  db.collection('notices').orderBy('at', 'desc').limit(100).onSnapshot(function (snap) {
    ntDocs = snap.docs.map(function (x) { return { id: x.id, data: x.data() || {} }; }); ntLoaded = true; ntErr = '';
    if (ntMode) renderNotices();
  }, function () { ntLoaded = true; ntErr = 'Notifications can’t be read yet. Publish the latest firestore.rules in the Firebase console (Firestore › Rules).'; if (ntMode) renderNotices(); });
  db.collection('news').onSnapshot(function (snap) {
    newsDocs = snap.docs.map(function (x) { return { id: x.id, data: x.data() || {} }; }); newsLoaded = true; newsErr = '';
    newsCountEl(); lsCountEl(); writeCountEl(); if (newsMode && !newsDirty) renderNews();
    if (listsMode && !lsDirty) renderLists();
  }, function () { newsLoaded = true; newsErr = 'Stories can’t be read yet. Publish the latest firestore.rules in the Firebase console (Firestore › Rules).'; newsCountEl(); if (newsMode) renderNews(); });
  db.doc('settings/genres').onSnapshot(function (snap) {
    if (genWriting) return;
    var d = snap.exists ? snap.data() : {}; genSaved = d && typeof d.phrases === 'object' ? d.phrases : {}; genArt = d && d.art && typeof d.art === 'object' ? d.art : {}; genLoaded = true;
    if (!genDraft) { genApply(); if (genMode) renderGenres(); }
  }, function () { genLoaded = true; });
  db.collection('searchMisses').orderBy('at', 'desc').limit(2000).onSnapshot(function (snap) {
    missDocs = snap.docs.map(function (x) { return { id: x.id, d: x.data() || {} }; }); missLoaded = true; missErr = '';
    missCleanup(); renderGenCount(); if (genMode && !genDraft) renderGenres();
  }, function () { missLoaded = true; missErr = 'Searches can’t be read yet. Publish the latest firestore.rules in the Firebase console (Firestore › Rules).'; if (genMode) renderGenres(); });
  db.doc('settings/buttons').onSnapshot(function (snap) {
    if (btnWriting) return;
    btnCfg = snap.exists ? snap.data() : {}; btnLoaded = true; renderBtnCount();
    if (btnMode) renderButtons();
  }, function () {});
  db.doc('settings/layout').onSnapshot(function (snap) {
    if (layWriting) return;
    layRaw = snap.exists ? snap.data() : {}; layLoaded = true; renderCatCount();
    if (rowsMode && !rowsDragging && !layDragging && !catEd) renderRows();
  }, function () { layLoaded = true; });
  db.doc('settings/rows').onSnapshot(function (snap) {
    if (rowsWriting) return;
    var d = snap.exists ? snap.data() : {}, ids = function (a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string'; }) : []; };
    rowPins = noPins(); ROW_KEYS.forEach(function (k) { rowPins[k] = ids(d[k]); }); rowsLoaded = true; renderRowsCount();
    if (rowsMode && !rowsDragging && !layDragging && !catEd) renderRows();
  }, function () {});
  db.doc('settings/popular').onSnapshot(function (snap) {
    if (popWriting) return;
    var d = snap.exists ? snap.data() : {};
    popOrder = Array.isArray(d.order) ? d.order.filter(function (x) { return typeof x === 'string'; }) : [];
    popLoaded = true; renderPopCount();
    if (popularMode && !popDragging) renderPopular();
  }, function () {});
  db.collection('people').onSnapshot(function (snap) {
    var o = {}; snap.docs.forEach(function (d) { o[d.id] = d.data(); }); people = o;
    renderPopCount(); if (popularMode && !popDragging) renderPopular();
    renderPeopleCount();
    namesDatalist();
    if (personEdMode) renderPersonEdit();
    else if (peopleMode) { var a = document.activeElement; if (!(a && a.id === 'pplQ')) renderPeople(); else refreshAvatars(); }
    else refreshAvatars();
  }, function () {});
  db.collection('movies').orderBy('order').onSnapshot(function (snap) {
      if (!snap.metadata.fromCache) { clearTimeout(timer); }
      movies = snap.docs.map(function (s) { var d = s.data(); if (d.section === 'Releasing this week') { d = clone(d); d.section = 'In theatres'; } return { id: s.id, data: d }; });
      var nHid = movies.filter(function (m) { return m.data.published === false; }).length;
      renderRowsCount();
      setStatus((movies.length - nHid).toLocaleString('en-IN') + ' published · ' + nHid.toLocaleString('en-IN') + ' hidden' + (snap.metadata.fromCache ? ' · syncing…' : ''));
      var cur = movies.find(function (m) { return m.id === currentId; });
      if (currentId && currentId !== '__new__' && !cur) { currentId = null; draft = null; setDirty(false); }
      else if (cur && !dirty && !saving) { draft = clone(cur.data); }
      else if (cur && dirty && !saving && !snap.metadata.hasPendingWrites) {
        var changed = snap.docChanges().some(function (c) { return c.doc.id === currentId && c.type === 'modified'; });
        if (changed) remoteChanged = true;
      }
      renderPeopleCount(); renderPopCount();
      if (!snap.metadata.fromCache) moviesLoaded = true;
      if (page === 'title' && !currentId) resolveTitle();
      renderList();
      if (page !== 'titles' && !(dirty && document.activeElement && document.activeElement.closest && document.activeElement.closest('#main'))) renderEditor();
  }, function (e) { clearTimeout(timer); setStatus('Lost connection to the catalogue. Reload to retry.'); });
  route(env.sub);
  return { route: route, canLeave: canLeave };
};

