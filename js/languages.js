// MoodnFlix languages: one reader for the site (app/main.js), the admin (app/admin.js) and the build (scripts/build.mjs).
//
// A title has ORIGINAL languages (`languages`, main one first: "Tamil, Telugu") and languages it is DUBBED in (`dubbedIn`:
// "Hindi, Kannada"). Older rows wrote it all in `languages` as "English; dubbed in Hindi, Tamil"; both shapes read the same.
// Language pages count a title under each original language; filters also match the dubbed ones.
(function (root) {
  var INDIAN = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Marathi', 'Gujarati', 'Punjabi', 'Odia', 'Assamese', 'Bhojpuri', 'Haryanvi', 'Rajasthani', 'Kashmiri', 'Urdu', 'Sanskrit', 'Nepali'];
  var WORLD = ['English', 'French', 'Spanish', 'German', 'Italian', 'Portuguese', 'Russian', 'Japanese', 'Korean', 'Mandarin', 'Cantonese', 'Arabic', 'Persian', 'Turkish', 'Thai'];
  var LIST = INDIAN.concat(WORLD);
  function canon(t) { t = String(t || '').trim(); var l = t.toLowerCase(); for (var i = 0; i < LIST.length; i++) if (LIST[i].toLowerCase() === l) return LIST[i]; return t; }
  function split(s) {
    var out = [];
    String(s || '').split(/[,;\/&]|\band\b/i).forEach(function (x) { x = canon(x); if (x && out.indexOf(x) === -1) out.push(x); });
    return out;
  }
  // { orig: [...], dubbed: [...] } of a title's data.
  function parse(d) {
    d = d || {};
    var raw = String(d.languages || ''), at = raw.search(/dubbed in/i);
    var orig = split(at === -1 ? raw : raw.slice(0, at)), du = split(at === -1 ? '' : raw.slice(at).replace(/^dubbed in/i, '')).concat(split(d.dubbedIn));
    du = du.filter(function (x, i) { return du.indexOf(x) === i && orig.indexOf(x) === -1; });
    return { orig: orig, dubbed: du };
  }
  function orig(d) { return parse(d).orig; }
  function main(d) { return parse(d).orig[0] || ''; }
  // Original and dubbed together (filters).
  function all(d) { var p = parse(d); return p.orig.concat(p.dubbed); }
  // The one-line card caption: main language, plus a count when there are more original languages ("Tamil +1").
  function label(d) { var o = parse(d).orig; return o.length ? o[0] + (o.length > 1 ? ' +' + (o.length - 1) : '') : ''; }
  function has(list, lang) { var l = String(lang || '').toLowerCase(); return list.some(function (x) { return x.toLowerCase() === l; }); }
  var api = { INDIAN: INDIAN, WORLD: WORLD, LIST: LIST, canon: canon, split: split, parse: parse, orig: orig, main: main, all: all, label: label, has: has };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MNF_LANGS = api;
})(typeof window !== 'undefined' ? window : this);
