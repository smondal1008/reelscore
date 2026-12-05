// MoodnFlix awards: one table for the site (app/main.js), the admin (app/admin.js) and the build (scripts/build.mjs).
//
// A title's awards live in its `awards` field: [{ award, year, category, result, person }], typed in Admin or imported
// (scripts/import/wikipedia-awards.js). `award` is free text ("Filmfare Awards", "68th Filmfare Awards", "Oscars"); match()
// below reads it into one of the awards here, which is what the home page tiles and the /awards/<slug> pages group by.
// Tiles use our own lettering and colours, never an award's logo.
//
// group: india (national or Hindi), regional, global. tag: the small label on the tile.
(function (root) {
  var LIST = [
    { slug: 'national-film-awards', name: 'National Film Awards', short: 'National Film Awards', sub: 'Golden Lotus · Government of India', tag: 'All languages', group: 'india', c: ['#5E1B1B', '#8E2B22', '#F6D27A'],
      re: /national film award|rashtriya|golden lotus|swarna kamal|rajat kamal/i,
      about: 'India’s national film honours, given by the Government of India to films in every language.' },
    { slug: 'filmfare', name: 'Filmfare Awards', short: 'Filmfare', sub: 'The Black Lady', tag: 'Hindi', group: 'india', c: ['#141414', '#3A3226', '#E9C46A'],
      re: /^(?!.*(south|marathi|bangla|bengali|east|ott|glamour|middle east)).*filmfare/i,
      about: 'The best-known popular awards for Hindi films, given by Filmfare magazine since 1954.' },
    { slug: 'iifa', name: 'IIFA Awards', short: 'IIFA', sub: 'International Indian Film Academy', tag: 'Hindi', group: 'india', c: ['#3C1452', '#6E2A8C', '#FFFFFF'],
      re: /^(?!.*utsavam).*(\biifa\b|international indian film academy)/i,
      about: 'Hindi film awards held abroad since 2000, with IIFA Digital for films and series made for streaming.' },
    { slug: 'screen-awards', name: 'Screen Awards', short: 'Screen Awards', sub: 'Screen Academy', tag: 'Hindi', group: 'india', c: ['#202538', '#3B4670', '#FFFFFF'],
      re: /screen award/i,
      about: 'Hindi film awards from the Indian Express Group, voted by the Screen Academy, back in 2026 after a break.' },
    { slug: 'critics-choice-india', name: 'Critics’ Choice Awards India', short: 'Critics’ Choice India', sub: 'Film Critics Guild', tag: 'All languages', group: 'india', c: ['#1C2A2A', '#2F4A48', '#FFFFFF'],
      re: /critics'? ?choice (film |shorts and series )?awards? india|film critics guild|critics choice (awards )?\(india\)/i,
      about: 'Awards chosen by the Film Critics Guild, India’s association of film critics.' },
    { slug: 'siima', name: 'SIIMA', short: 'SIIMA', sub: 'Telugu · Tamil · Kannada · Malayalam', tag: 'South', group: 'regional', c: ['#0E3B47', '#17707F', '#FFFFFF'],
      re: /\bsiima\b|south indian international movie award/i,
      about: 'South Indian International Movie Awards: Telugu, Tamil, Kannada and Malayalam films, held every year since 2012.' },
    { slug: 'filmfare-south', name: 'Filmfare Awards South', short: 'Filmfare South', sub: 'The Black Lady', tag: 'South', group: 'regional', c: ['#161616', '#2F3A2F', '#E9C46A'],
      re: /filmfare.*south/i,
      about: 'Filmfare’s awards for Telugu, Tamil, Kannada and Malayalam films.' },
    { slug: 'kerala-state', name: 'Kerala State Film Awards', short: 'Kerala State', sub: 'Film Awards', tag: 'Malayalam', group: 'regional', c: ['#123C2A', '#256B45', '#FFFFFF'],
      re: /kerala state (film|television) award/i,
      about: 'The Government of Kerala’s awards for Malayalam cinema.' },
    { slug: 'tamil-nadu-state', name: 'Tamil Nadu State Film Awards', short: 'Tamil Nadu State', sub: 'Film Awards', tag: 'Tamil', group: 'regional', c: ['#4A1030', '#7A1F4E', '#FFFFFF'],
      re: /tamil nadu state film award/i,
      about: 'The Government of Tamil Nadu’s awards for Tamil cinema.' },
    { slug: 'karnataka-state', name: 'Karnataka State Film Awards', short: 'Karnataka State', sub: 'Film Awards', tag: 'Kannada', group: 'regional', c: ['#4A3A0A', '#8A6A12', '#FFFFFF'],
      re: /karnataka state film award/i,
      about: 'The Government of Karnataka’s awards for Kannada cinema.' },
    { slug: 'gaddar-awards', name: 'Telangana Gaddar Film Awards', short: 'Gaddar Awards', sub: 'Telangana State', tag: 'Telugu', group: 'regional', c: ['#4A1E0E', '#8A3A14', '#FFFFFF'],
      re: /gaddar/i,
      about: 'The Telangana government’s awards for Telugu cinema, which took the place of the Nandi Awards.' },
    { slug: 'nandi-awards', name: 'Nandi Awards', short: 'Nandi Awards', sub: 'Andhra Pradesh State', tag: 'Telugu', group: 'regional', c: ['#3A2A10', '#6E5420', '#FFFFFF'],
      re: /\bnandi award/i,
      about: 'Andhra Pradesh’s state awards for Telugu cinema.' },
    { slug: 'maharashtra-state', name: 'Maharashtra State Film Awards', short: 'Maharashtra State', sub: 'Film Awards', tag: 'Marathi', group: 'regional', c: ['#3A1450', '#5B2A86', '#FFFFFF'],
      re: /maharashtra state film award/i,
      about: 'The Government of Maharashtra’s awards for Marathi cinema.' },
    { slug: 'filmfare-marathi', name: 'Filmfare Awards Marathi', short: 'Filmfare Marathi', sub: 'The Black Lady', tag: 'Marathi', group: 'regional', c: ['#161616', '#3A2A3A', '#E9C46A'],
      re: /filmfare.*marathi/i, about: 'Filmfare’s awards for Marathi films.' },
    { slug: 'filmfare-bangla', name: 'Filmfare Awards Bangla', short: 'Filmfare Bangla', sub: 'The Black Lady', tag: 'Bengali', group: 'regional', c: ['#161616', '#2A3240', '#E9C46A'],
      re: /filmfare.*(bangla|bengali|east)/i, about: 'Filmfare’s awards for Bengali films.' },
    { slug: 'ptc-punjabi', name: 'PTC Punjabi Film Awards', short: 'PTC Punjabi', sub: 'Film Awards', tag: 'Punjabi', group: 'regional', c: ['#4A2A0A', '#9A5A18', '#FFFFFF'],
      re: /ptc punjabi/i, about: 'Awards for Punjabi cinema from the PTC network.' },
    { slug: 'iffi', name: 'IFFI', short: 'IFFI', sub: 'Golden Peacock · Goa', tag: 'Festival', group: 'regional', c: ['#0E2A4A', '#1F5F86', '#FFFFFF'],
      re: /\biffi\b|international film festival of india|golden peacock/i, about: 'The International Film Festival of India, held in Goa every November.' },
    { slug: 'oscars', name: 'Oscars', short: 'Oscars', sub: 'Academy Awards', tag: 'Global', group: 'global', c: ['#2A2418', '#6B5520', '#F2D27F'],
      re: /academy award|\boscars?\b/i, about: 'The Academy Awards. Indian films compete mainly for Best International Feature, and in the music categories.' },
    { slug: 'golden-globes', name: 'Golden Globe Awards', short: 'Golden Globes', sub: 'Film and television', tag: 'Global', group: 'global', c: ['#2B2A28', '#5A4E30', '#F2D27F'],
      re: /golden globe/i, about: 'Hollywood’s film and television awards, with categories for non-English films.' },
    { slug: 'bafta', name: 'BAFTA Awards', short: 'BAFTA', sub: 'British Academy', tag: 'Global', group: 'global', c: ['#1E1E24', '#44444F', '#FFFFFF'],
      re: /\bbafta\b|british academy film award/i, about: 'The British Academy Film Awards.' },
    { slug: 'cannes', name: 'Cannes Film Festival', short: 'Cannes', sub: 'Palme d’Or', tag: 'Festival', group: 'global', c: ['#2B1B10', '#7A5420', '#F6D27A'],
      re: /cannes|palme d/i, about: 'The festival in France where All We Imagine as Light won the Grand Prix in 2024.' },
    { slug: 'venice', name: 'Venice Film Festival', short: 'Venice', sub: 'Golden Lion', tag: 'Festival', group: 'global', c: ['#3A1414', '#7A2A20', '#F6D27A'],
      re: /venice (international )?film festival|golden lion/i, about: 'The oldest film festival in the world, in Venice, Italy.' },
    { slug: 'berlinale', name: 'Berlin Film Festival', short: 'Berlinale', sub: 'Golden Bear', tag: 'Festival', group: 'global', c: ['#2A1A30', '#4A2E55', '#F6D27A'],
      re: /berlin(ale| international film festival)|golden bear/i, about: 'The Berlin International Film Festival.' },
    { slug: 'tiff', name: 'Toronto Film Festival', short: 'TIFF', sub: 'People’s Choice', tag: 'Festival', group: 'global', c: ['#3A0E14', '#8A1F2E', '#FFFFFF'],
      re: /\btiff\b|toronto international film festival/i, about: 'The Toronto International Film Festival.' },
    { slug: 'emmys', name: 'International Emmy Awards', short: 'Emmys', sub: 'International Emmys', tag: 'Series', group: 'global', c: ['#1A1A2E', '#3A3A6A', '#F2D27F'],
      re: /emmy/i, about: 'Television awards, including the International Emmys where Indian series compete.' },
    { slug: 'asian-film-awards', name: 'Asian Film Awards', short: 'Asian Film Awards', sub: 'Hong Kong', tag: 'Asia', group: 'global', c: ['#3A1010', '#7A2020', '#FFFFFF'],
      re: /asian film award|asia pacific screen award/i, about: 'Film awards for Asian cinema, held in Hong Kong.' }
  ];
  var BY = {}; LIST.forEach(function (a) { BY[a.slug] = a; });
  // The award a typed name belongs to, or null. More specific names come first in LIST (Filmfare South before Filmfare
  // would not matter: Filmfare's own pattern leaves the regional ones out).
  function match(name) {
    name = String(name || '').trim(); if (!name) return null;
    for (var i = 0; i < LIST.length; i++) if (LIST[i].re.test(name)) return LIST[i];
    return null;
  }
  function won(a) { return /^won|^winner/i.test(String((a && a.result) || '')); }
  // Every award entry on a title, read into { a: award, year, category, won, person }.
  function entries(d) {
    return (Array.isArray(d && d.awards) ? d.awards : []).map(function (x) {
      var a = x && match(x.award); if (!a) return null;
      return { a: a, year: String(x.year || '').trim().slice(0, 4), category: String(x.category || '').trim(), won: won(x), person: String(x.person || '').trim() };
    }).filter(Boolean);
  }
  var api = { LIST: LIST, BY: BY, match: match, won: won, entries: entries, GROUPS: [['india', 'Hindi and all-India'], ['regional', 'Regional'], ['global', 'Global']] };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RS_AWARDS = api;
})(typeof window !== 'undefined' ? window : this);
