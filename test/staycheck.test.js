import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../public/app/staycheck.js';
import { normalize } from '../public/app/model.js';
import { askReviews, checkStay, checkUsage, fixAges, groundedSearches, lastYear, monthsAgo, reviewCutoff, usageMonth, gymPhotos, htmlText, isMatch, listingSite, metresBetween, nameWords, nearbyMap, priceLinks, priceSnippets, staticMapQuery, walkMinutes } from '../src/staycheck.ts';
const { mapSpot, mapSrc, mapView, normCheck, travelText } = S;

/**
 * Gzips and URL-safe base64-encodes JSON the way the bookmarklet does.
 * @param {object} data
 * @returns {Promise<string>}
 */
async function encode(data) {
  const buf = await new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return Buffer.from(buf).toString('base64url');
}

test('listing links: site, and the name and city the address gives away', () => {
  assert.deepEqual(S.fromLink('https://www.airbnb.com/rooms/123?check_in=2026-12-10'), { site: 'Airbnb' });
  assert.deepEqual(S.fromLink('https://www.booking.com/hotel/vn/la-charm-hoi-an.vi.html?aid=1'), { site: 'Booking', name: 'La Charm Hoi An' });
  assert.deepEqual(S.fromLink('https://www.agoda.com/vi-vn/dua-homestay/hotel/mui-ne-vn.html'), { site: 'Agoda', name: 'Dua Homestay', area: 'Mui Ne' });
  assert.deepEqual(S.fromLink('https://example.com/x'), { site: null });
  assert.deepEqual(S.fromLink('not a link'), { site: null });
});

test('what the bookmarklet sends decodes back', async () => {
  const data = { url: 'https://www.airbnb.com/rooms/1', name: 'Sea view studio', lat: 10.95, lng: 108.25, text: 'Phòng sạch sẽ · Nov 2026 · great view'.repeat(50) };
  assert.deepEqual(await S.decodeImport(await encode(data)), data);
  await assert.rejects(S.decodeImport('not-gzip'));
});

test('the bookmarklet is a javascript: address that parses', () => {
  const code = S.bookmarklet('https://span.example.com');
  assert.match(code, /^javascript:/);
  assert.doesNotMatch(code, /\s/, 'no raw whitespace, so it survives pasting into a bookmark');
  const src = decodeURIComponent(code.slice('javascript:'.length));
  assert.ok(src.includes('"https://span.example.com"'));
  assert.doesNotThrow(() => new Function(src));
});

test('saved checks keep known fields within limits', () => {
  const c = S.normCheck({
    at: '2026-12-06', name: 'Dua Homestay', url: 'javascript:alert(1)', months: 4, location: { lat: 10.9, lng: 108.2 },
    google: { id: 'abc', name: 'Dua', rating: 4.6, count: 88, url: 'https://maps.google.com/?cid=1' },
    summary: { verdict: 'Good, but noisy at night.', window: 'Jun - Nov 2026', used: 12, recent: 9, issues: [{ topic: 'Noise', severity: 'extreme', detail: 'Karaoke', mentions: 3 }], positives: ['Host', 7] },
    nearby: { gym: [{ name: 'Far gym', location: { lat: 10.91, lng: 108.2 }, metres: 1100, minutes: 18 }, { name: 'Near gym', lat: 10.901, lng: 108.2, metres: 110, minutes: 2 }], food: 'x' },
    extra: 'dropped',
  });
  assert.equal(c.url, undefined);
  assert.equal(c.months, 6);
  assert.equal(c.summary.issues[0].severity, 'low');
  assert.deepEqual(c.summary.positives, ['Host']);
  assert.deepEqual(c.summary.sources, [], 'older checks have no sources');
  assert.deepEqual(c.summary.issues[0].sites, []);
  const d = S.normCheck({ at: '2026-12-07', name: 'x', summary: { verdict: 'ok', sources: [{ site: 'Airbnb', count: 3.4 }, { count: 2 }], issues: [{ topic: 'Wifi', sites: ['Google', 5] }] } });
  assert.deepEqual(d.summary.sources, [{ site: 'Airbnb', count: 3 }]);
  assert.deepEqual(d.summary.issues[0].sites, ['Google']);
  assert.deepEqual(d.summary.details, [], 'older checks have no rundown');
  const e = S.normCheck({ at: '2026-12-09', name: 'x', summary: { verdict: 'ok', details: [{ topic: 'Wifi', tone: 'bad', detail: 'About 5 Mbps in the bedroom' }, { topic: 'Noise', tone: 'loud', detail: 'Karaoke until 11 pm' }, { topic: '', detail: 'dropped' }] } });
  assert.deepEqual(e.summary.details, [{ topic: 'Wifi', tone: 'bad', detail: 'About 5 Mbps in the bedroom' }, { topic: 'Noise', tone: 'mixed', detail: 'Karaoke until 11 pm' }]);
  assert.equal(e.summary.ages, undefined, 'older checks have no counts by age');
  const g = S.normCheck({ at: '2026-12-09', name: 'x', summary: { verdict: 'ok', ages: { m3: 3, m6: 'x', m12: 10.6 } } });
  assert.deepEqual(g.summary.ages, { m3: 3, m6: 3, m12: 11 });
  assert.deepEqual(c.nearby.gym.map((p) => p.name), ['Near gym', 'Far gym']);
  assert.deepEqual(c.nearby.food, []);
  assert.equal('extra' in c, false);
  assert.equal(S.nearestText(c), 'gym 2 min');
  assert.equal(S.normCheck({ name: 'no date' }), undefined);
});

test('a plan keeps the check on a stay', () => {
  const doc = normalize({ v: 2, items: [{ id: 's', kind: 'item', type: 'stay', name: 'Dua', start: '2026-12-05', len: 10, check: { at: '2026-12-06', name: 'Dua' } }] });
  assert.equal(doc.items[0].check.name, 'Dua');
});

test('distances, walking times and name matching', () => {
  assert.equal(metresBetween({ lat: 10.95, lng: 108.2 }, { lat: 10.96, lng: 108.2 }), 1112);
  assert.equal(walkMinutes(400), 7);
  assert.deepEqual([...nameWords('Dua Homestay Mũi Né')], ['dua', 'mui']);
  assert.ok(isMatch('Dua Homestay', { name: 'Dừa Homestay Mui Ne', away: 300 }));
  assert.ok(!isMatch('Cozy studio with pool', { name: 'Pool Villa Studio', away: 100 }), 'generic words alone are no match');
  assert.ok(!isMatch('Dua Homestay', { name: 'Dua Homestay', away: 5000 }), 'too far from the listing');
});

/**
 * Replaces fetch with canned Google and LLM answers for one test.
 * @param {(url: string, body: any) => object} answer
 * @returns {{calls: {url: string, body: any}[], restore: () => void}}
 */
function fakeFetch(answer) {
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), body });
    return Response.json(answer(String(url), body));
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

/** A Google place near the listing, as the Places API returns it. */
const place = (name, lat, lng, extra = {}) => ({ id: name, displayName: { text: name }, location: { latitude: lat, longitude: lng }, googleMapsUri: 'https://maps.google.com/?q=1', ...extra });

/** An ISO time some days before now, so dated fixtures stay inside the last year. */
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

const post = (body) => new Request('https://span.test/api/check', { method: 'POST', body: JSON.stringify(body) });

test('checker: match, summary, nearby, gym extras and travel times in one go', async () => {
  const summary = {
    name: 'Dua Homestay', area: 'Mui Ne', verdict: 'Fine.', window: 'Jun - Nov 2026', used: 6, recent: 5, positives: [],
    ages: { m3: 4, m6: 2.6, m12: 11 },
    sources: [{ site: 'airbnb', count: 4 }, { site: 'Google', count: 2 }, { site: 'TripAdvisor', count: 9 }],
    issues: [{ topic: 'Noise', severity: 'medium', detail: 'Bar next door', mentions: 2, latest: 'Nov 2026', quote: 'loud', sites: ['Google', 'Yelp', 'google'] }],
  };
  const gymExtra = {
    photos: [1, 2, 3, 4, 5].map((n) => ({ name: `places/g/photos/${n}`, authorAttributions: [{ displayName: 'Ann', uri: 'https://maps.google.com/contrib/1' }] })),
    reviews: [{ rating: 5, text: { text: 'Day pass is 100k' }, publishTime: '2026-10-02T00:00:00Z' }],
  };
  const f = fakeFetch((url, body) => {
    if (url.endsWith(':searchText')) return { places: [place('Dua Homestay', 10.9502, 108.2, { rating: 4.7, userRatingCount: 40, reviews: [{ rating: 5, text: { text: 'Lovely' }, publishTime: daysAgo(30) }, { rating: 1, text: { text: 'Ancient complaint' }, publishTime: daysAgo(400) }] })] };
    if (url.endsWith(':searchNearby')) {
      const t = body.includedTypes[0], extra = t === 'gym' ? gymExtra : {};
      return { places: [place(`${t} far`, 10.96, 108.2, extra), place(`${t} near`, 10.951, 108.2, { rating: 4.2, ...extra })] };
    }
    if (url.includes('/media?')) return { name: 'x', photoUri: `https://lh3.googleusercontent.com/${url.split('/photos/')[1].split('/')[0]}` };
    if (url.includes('computeRouteMatrix')) return body.destinations.map((_, i) => ({ destinationIndex: i, condition: 'ROUTE_EXISTS', duration: body.travelMode === 'WALK' ? `${(i + 1) * 300}s` : '120s' }));
    if (body?.response_format?.json_schema?.name === 'GymPasses') return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ gyms: [{ gym: 0, day: '100k VND', week: '', source: 'review', when: '2026-10', quote: 'Day pass is 100k' }, { gym: 5, day: '1', week: '', source: 'review', when: '', quote: '' }] }) } }] };
    return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(summary) } }] };
  });
  try {
    const res = await checkStay(post({ url: 'https://www.airbnb.com/rooms/1', name: 'Dua Homestay', lat: 10.95, lng: 108.2, text: 'reviews…' }), { GOOGLE_MAPS_API_KEY: 'k', FIREWORKS_API_KEY: 'f' });
    const out = await res.json();
    assert.equal(out.google.name, 'Dua Homestay');
    assert.equal(out.location.source, 'google');
    assert.equal(out.summary.verdict, 'Fine.');
    assert.deepEqual(out.summary.sources, [{ site: 'Airbnb', count: 4 }, { site: 'Google', count: 2 }], 'only sites the reviews came from');
    assert.deepEqual(out.summary.issues[0].sites, ['Google'], 'an issue names its site, once');
    assert.deepEqual(out.summary.ages, { m3: 4, m6: 4, m12: 11 }, 'review counts by age, never fewer in a longer window');
    assert.deepEqual(out.nearby.gym.map((p) => p.name), ['gym near', 'gym far']);
    assert.deepEqual(out.notes, []);
    const near = out.nearby.gym[0];
    assert.equal(near.photos.length, 2, 'two photos ahead by default');
    assert.deepEqual(near.morePhotos.map((p) => p.name), ['places/g/photos/3', 'places/g/photos/4', 'places/g/photos/5'], 'the rest wait for the button');
    assert.deepEqual(near.photos[0], { url: 'https://lh3.googleusercontent.com/1', by: 'Ann', byUrl: 'https://maps.google.com/contrib/1' });
    assert.equal(near.pass.day, '100k VND');
    assert.equal(near.pass.when, '2026-10');
    assert.equal(out.nearby.gym[1].pass, undefined, 'a gym number that does not exist is dropped');
    assert.ok(!('extra' in near), 'raw extras stay on the server');
    assert.deepEqual([near.walk, near.drive], [5, 2]);
    assert.equal(out.nearby.grocery, undefined, 'no groceries');
    assert.match(out.nearby.gym[1].passWhy, /no website/, 'a gym without a price says why');
    assert.equal(out.nearby.food[0].walk, undefined, 'restaurants keep the estimate');
    const llm = f.calls.find((c) => c.url.includes('fireworks') && c.body.response_format.json_schema.name === 'StayCheck');
    assert.match(llm.body.messages[1].content, /Lovely/, 'Google reviews reach the summary');
    assert.doesNotMatch(llm.body.messages[1].content, /Ancient complaint/, 'reviews older than a year are left out');
    assert.match(llm.body.messages[0].content, /last 12 months, dated \d{4}-\d{2}-\d{2} or later/);
    assert.match(llm.body.messages[0].content, /Weight newer reviews more/);
    assert.match(llm.body.messages[0].content, /Be specific, never vague/, 'the summary asks for specifics');
    assert.ok(llm.body.response_format.json_schema.schema.properties.details, 'and a topic-by-topic rundown');
    assert.match(llm.body.messages[0].content, /For ages, count every review.*m3 from \d{4}-\d{2}-\d{2}, m6 from \d{4}-\d{2}-\d{2}, m12 from/, 'the LLM is told the three windows');
    assert.match(llm.body.messages[1].content, /listing page on Airbnb/, 'listing reviews are labelled by site');
    assert.match(llm.body.messages[0].content, /sites: Airbnb, Google\./, 'the LLM is told which site names to use');
    const gymSearch = f.calls.find((c) => c.url.endsWith(':searchNearby') && c.body.includedTypes[0] === 'gym');
    const near0 = f.calls.find((c) => c.url.endsWith(':searchNearby') && c.body.includedTypes[0] !== 'gym');
    assert.ok(gymSearch && near0);
    // 1 search, 2 nearby, 1 summary, 4 photos, 1 pass read, 2 route matrices (websites aren't listed here, no Gemini so no web search).
    assert.equal(f.calls.length, 11);
  } finally {
    f.restore();
  }
});

test('gym sites: price pages are followed, social pages skipped, and a web search fills the rest', async () => {
  const home = '<html><head><title>X</title></head><body><nav><a href="/about">About</a><a href="/bang-gia">Bảng giá</a><a href="https://other.com/pricing">Elsewhere</a></nav><p>Welcome to Iron Gym, the best gym in town with free weights and classes every day of the week for everyone who wants to train hard and stay fit.</p></body></html>';
  const prices = `<html><body>${'Lorem ipsum dolor sit amet. '.repeat(400)}<table><tr><td>Vé ngày</td><td>80.000đ</td></tr></table></body></html>`;
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url), body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: u, body });
    const html = (t) => new Response(t, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (u === 'https://irongym.vn/') return html(home);
    if (u === 'https://irongym.vn/bang-gia') return html(prices);
    if (u.endsWith(':searchText')) return Response.json({ places: [] });
    if (u.endsWith(':searchNearby')) return Response.json({ places: body.includedTypes[0] === 'gym' ? [
      place('Iron Gym', 10.951, 108.2, { websiteUri: 'https://irongym.vn/' }),
      place('Beach Fit', 10.952, 108.2, { websiteUri: 'https://www.facebook.com/beachfit', shortFormattedAddress: '1 Beach Rd, Mui Ne' }),
    ] : [] });
    if (u.includes('computeRouteMatrix')) return Response.json([]);
    if (body?.tools) return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ gyms: [{ gym: 0, day: '100k VND', week: '', source: 'review', when: '2026-01', quote: 'Day pass 100k (beachfit.vn)' }] }) }] } }] });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ gyms: [{ gym: 0, day: '80.000đ', week: '', source: 'website', when: '', quote: 'Vé ngày 80.000đ' }] }) }] } }] });
  };
  try {
    const out = await (await checkStay(post({ name: 'X', lat: 10.95, lng: 108.2, placeId: null }), { GOOGLE_MAPS_API_KEY: 'k', GEMINI_API_KEY: 'g', GYM_PHOTOS: '0' })).json();
    const [iron, beach] = out.nearby.gym;
    assert.equal(iron.pass.day, '80.000đ');
    assert.ok(!calls.some((c) => c.url.includes('other.com') || c.url.includes('facebook') || c.url.endsWith('/about')), 'only the price page on the same site is read');
    const read = calls.find((c) => c.body?.contents && !c.body.tools && /GymPasses|day pass/i.test(c.body.systemInstruction.parts[0].text));
    assert.match(read.body.contents[0].parts[0].text, /Vé ngày 80\.000đ/, 'the price survives a long page');
    assert.match(read.body.contents[0].parts[0].text, /Gym 1: Beach Fit/);
    const search = calls.find((c) => c.body?.tools);
    assert.deepEqual(search.body.tools, [{ google_search: {} }]);
    assert.match(search.body.contents[0].parts[0].text, /^Gym 0: Beach Fit, 1 Beach Rd, Mui Ne/, 'only gyms still without a price are searched');
    assert.deepEqual([beach.pass.day, beach.pass.source, beach.pass.when], ['100k VND', 'web', '2026-01']);
    assert.deepEqual(out.notes, []);
  } finally {
    globalThis.fetch = real;
  }
});

test('gym sites: a refused web search becomes a note that says what to do', async () => {
  const f = fakeFetch((url, body) => {
    if (url.endsWith(':searchNearby')) return { places: body.includedTypes[0] === 'gym' ? [place('Gym', 10.951, 108.2, { reviews: [{ rating: 4, text: { text: 'Open 24 hours' }, publishTime: '2026-10-02T00:00:00Z' }] })] : [] };
    if (url.includes('computeRouteMatrix')) return [];
    if (body?.tools) return { error: { message: 'Search grounding is not available' } };
    return { candidates: [{ content: { parts: [{ text: '{"gyms":[]}' }] } }] };
  });
  try {
    const out = await (await checkStay(post({ name: 'X', lat: 10.95, lng: 108.2, placeId: null }), { GOOGLE_MAPS_API_KEY: 'k', GEMINI_API_KEY: 'g' })).json();
    assert.match(out.notes.join(' '), /Web search for gym pass prices failed: .*billing.*GYM_WEB_SEARCH=off/);
    assert.match(out.nearby.gym[0].passWhy, /no website/);
    const off = fakeFetch((url, body) => (url.endsWith(':searchNearby') ? { places: body.includedTypes[0] === 'gym' ? [place('Gym', 10.951, 108.2)] : [] } : url.includes('computeRouteMatrix') ? [] : { candidates: [{ content: { parts: [{ text: '{"gyms":[]}' }] } }] }));
    await checkStay(post({ name: 'X', lat: 10.95, lng: 108.2, placeId: null }), { GOOGLE_MAPS_API_KEY: 'k', GEMINI_API_KEY: 'g', GYM_WEB_SEARCH: 'off' });
    assert.ok(!off.calls.some((c) => c.body?.tools), 'GYM_WEB_SEARCH=off skips it');
    off.restore();
  } finally {
    f.restore();
  }
});

test('gym sites: price links, snippets and page text', () => {
  const links = priceLinks({ url: 'https://www.g.com/', html: '<a href="/blog">Blog</a><a href="/membership">Join</a><a href="https://g.com/day-pass#x">Day pass</a><a href="/logo.png">Pricing</a>' });
  assert.deepEqual(links, ['https://g.com/day-pass', 'https://www.g.com/membership']);
  assert.equal(priceSnippets('nothing here'), 'nothing here');
  const long = `${'x '.repeat(5000)}Drop-in $15 ${'y '.repeat(5000)}`;
  assert.match(priceSnippets(long), /^x .*Drop-in \$15.* y$/);
  assert.ok(priceSnippets(long).length < 400);
  assert.equal(htmlText('<head><meta name="description" content="Gym in Hanoi"><title>t</title></head><script>x()</script><p>Day&nbsp;pass</p>'), 'Gym in Hanoi Day pass');
});

test('gym photos: the rest load on request, Google photo names only', async () => {
  const f = fakeFetch((url) => (url.includes('/photos/bad') ? {} : { photoUri: `https://lh3.googleusercontent.com/${url.split('/photos/')[1].split('/')[0]}` }));
  const ask = (names, env = { GOOGLE_MAPS_API_KEY: 'k' }) => gymPhotos(new Request('https://span.test/api/check/photos', { method: 'POST', body: JSON.stringify({ names }) }), env);
  try {
    const out = await (await ask(['places/g/photos/3', 'places/g/photos/bad', 'https://evil.test/x', '../../v1/places'])).json();
    assert.deepEqual(out.photos, [{ name: 'places/g/photos/3', url: 'https://lh3.googleusercontent.com/3' }], 'a failed photo is left out');
    assert.equal(f.calls.length, 2, 'only real photo names reach Google');
    assert.equal((await ask(['nope'])).status, 400);
    assert.equal((await ask(['places/g/photos/3'], {})).status, 503);
  } finally {
    f.restore();
  }
});

test('checker: GYM_PHOTOS=0 skips photos', async () => {
  const f = fakeFetch((url, body) => (url.endsWith(':searchNearby')
    ? { places: body.includedTypes[0] === 'gym' ? [place('Gym', 10.951, 108.2, { photos: [{ name: 'places/g/photos/1' }] })] : [] }
    : url.includes('computeRouteMatrix') ? [] : {}));
  try {
    const out = await (await checkStay(post({ name: 'X', lat: 10.95, lng: 108.2, placeId: null }), { GOOGLE_MAPS_API_KEY: 'k', GYM_PHOTOS: '0' })).json();
    assert.equal(out.nearby.gym[0].photos, undefined);
    assert.ok(!f.calls.some((c) => c.url.includes('/media')));
  } finally {
    f.restore();
  }
});

test('static map: stay pin, labelled pins per kind, walking rings; the key stays on the server', async () => {
  const q = new URLSearchParams(staticMapQuery({ lat: 10.95, lng: 108.2 }, { gym: [{ lat: 10.951, lng: 108.2 }], food: [{ lat: 10.95, lng: 108.201 }] }));
  const markers = q.getAll('markers');
  assert.match(markers[0], /label:S\|10\.95000,108\.20000$/);
  assert.match(markers[1], /color:0x2F6FDB\|label:1\|10\.95100,108\.20000$/);
  assert.match(markers[2], /label:A\|/);
  assert.equal(q.getAll('path').length, 1, 'one 5-minute ring when everything is close');
  const f = fakeFetch(() => ({}));
  globalThis.fetch = async (url) => { f.calls.push({ url: String(url) }); return new Response('png', { headers: { 'content-type': 'image/png' } }); };
  try {
    const res = await nearbyMap(new Request('https://span.test/api/check/map?at=10.95,108.2&gym=10.951,108.2|bad'), { GOOGLE_MAPS_API_KEY: 'sekret' });
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.match(f.calls[0].url, /^https:\/\/maps\.googleapis\.com\/maps\/api\/staticmap\?.*key=sekret$/);
    assert.equal((await nearbyMap(new Request('https://span.test/api/check/map'), { GOOGLE_MAPS_API_KEY: 'k' })).status, 400);
    assert.equal((await nearbyMap(new Request('https://span.test/api/check/map?at=1,2'), {})).status, 503);
  } finally {
    f.restore();
  }
});

test('client: travel text, map address, and saved checks keep times and pass prices', () => {
  assert.equal(travelText({ minutes: 6 }), '~6 min walk');
  assert.equal(travelText({ minutes: 6, walk: 8, drive: 3 }), '8 min walk · 3 min drive');
  assert.equal(mapSrc({ lat: 10.95, lng: 108.2 }, { gym: [{ location: { lat: 10.951, lng: 108.2 } }], grocery: [] }), '/api/check/map?at=10.95000%2C108.20000&gym=10.95100%2C108.20000');
  const c = normCheck({ at: '2026-12-06', name: 'X', nearby: { gym: [{ name: 'G', lat: 1, lng: 2, metres: 10, minutes: 1, walk: 2, drive: 1, photos: [{ url: 'https://x' }], pass: { day: '100k', week: '', source: 'website', when: 'nope', quote: 'q' } }] } });
  const g = c.nearby.gym[0];
  assert.deepEqual([g.walk, g.drive], [2, 1]);
  assert.deepEqual(g.pass, { day: '100k', week: '', source: 'website', when: '', quote: 'q' });
  assert.equal(g.photos, undefined, 'photo addresses are not saved');
});

test('checker: Gemini sums up when its key is set, even beside Fireworks', async () => {
  const summary = { name: 'Dua Homestay', area: 'Mui Ne', verdict: 'Noisy at night.', window: 'Jun - Nov 2026', used: 3, recent: 3, issues: [], positives: [] };
  const f = fakeFetch((url) => (url.includes('generativelanguage')
    ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '```json\n' + JSON.stringify(summary) + '\n```' }] } }] }
    : { places: [] }));
  try {
    const out = await (await checkStay(post({ name: 'Dua Homestay', text: 'reviews…' }), { GEMINI_API_KEY: 'g', FIREWORKS_API_KEY: 'f' })).json();
    assert.equal(out.summary.verdict, 'Noisy at night.');
    assert.ok(!f.calls.some((c) => c.url.includes('fireworks')), 'Fireworks is not called');
    const llm = f.calls.find((c) => c.url.includes('generativelanguage'));
    assert.match(llm.url, /models\/gemini-3\.5-flash-lite:generateContent$/);
    assert.equal(llm.body.generationConfig.responseMimeType, 'application/json');
    assert.ok(llm.body.generationConfig.responseJsonSchema.properties.issues, 'the schema is sent');
    assert.match(llm.body.contents[0].parts[0].text, /Dua Homestay/);
  } finally {
    f.restore();
  }
});

test('checker: Gemini calls go through the US relay when it is bound', async () => {
  const seen = [];
  const relay = (answer) => ({
    jurisdiction: (j) => ({
      idFromName: (n) => `${j}:${n}`,
      get: (id, opts) => ({ generate: async (model, body) => { seen.push({ id, opts, model, body: JSON.parse(body) }); return answer(); } }),
    }),
  });
  const f = fakeFetch(() => { throw new Error('no direct calls'); });
  try {
    const summary = { name: 'Dua', area: '', verdict: 'Fine.', window: '', used: 1, recent: 1, issues: [], positives: [] };
    const ok = relay(() => ({ status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(summary) }] } }] }) }));
    const out = await (await checkStay(post({ name: 'Dua', text: 'reviews…' }), { GEMINI_API_KEY: 'g', GEMINI_RELAY: ok })).json();
    assert.equal(out.summary.verdict, 'Fine.');
    assert.deepEqual([seen[0].id, seen[0].opts, seen[0].model], ['us:gemini', { locationHint: 'wnam' }, 'gemini-3.5-flash-lite']);
    assert.equal(f.calls.length, 0, 'nothing leaves from the Worker itself');
    const down = relay(() => { throw new Error('boom'); });
    const bad = await (await checkStay(post({ name: 'Dua', text: 'reviews…' }), { GEMINI_API_KEY: 'g', GEMINI_RELAY: down })).json();
    assert.match(bad.notes.join(' '), /US relay for Gemini didn't answer \(boom\)/);
    const refused = relay(() => ({ status: 400, body: JSON.stringify({ error: { message: 'User location is not supported for the API use.' } }) }));
    const no = await (await checkStay(post({ name: 'Dua', text: 'reviews…' }), { GEMINI_API_KEY: 'g', GEMINI_RELAY: refused })).json();
    assert.match(no.notes.join(' '), /Gemini 400: User location is not supported/);
  } finally {
    f.restore();
  }
});

test('checker: a cut-off Gemini answer becomes a note', async () => {
  const f = fakeFetch(() => ({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"name":' }] } }] }));
  try {
    const out = await (await checkStay(post({ name: 'Dua Homestay', text: 'reviews…' }), { GEMINI_API_KEY: 'g', GEMINI_MODEL: 'gemini-3.1-flash-lite' })).json();
    assert.equal(out.summary, null);
    assert.match(out.notes.join(' '), /cut off/);
    assert.match(f.calls[0].url, /gemini-3\.1-flash-lite:generateContent$/);
  } finally {
    f.restore();
  }
});

test('checker: without secrets it says which to add and calls nothing', async () => {
  const f = fakeFetch(() => ({}));
  try {
    const out = await (await checkStay(post({ url: 'https://www.airbnb.com/rooms/1' }), {})).json();
    assert.equal(f.calls.length, 0);
    assert.equal(out.notes.length, 2);
    assert.match(out.notes.join(' '), /GOOGLE_MAPS_API_KEY.*GEMINI_API_KEY.*FIREWORKS_API_KEY/);
    assert.equal((await checkStay(post({}), {})).status, 400);
  } finally {
    f.restore();
  }
});

test('checker: a far-off or generic Google hit is offered, not assumed', async () => {
  const f = fakeFetch((url) => (url.endsWith(':searchText') ? { places: [place('Sunny Studio Hotel', 11.2, 108.2)] } : { places: [] }));
  try {
    const out = await (await checkStay(post({ name: 'Sunny studio', lat: 10.95, lng: 108.2 }), { GOOGLE_MAPS_API_KEY: 'k' })).json();
    assert.equal(out.google, null);
    assert.equal(out.candidates.length, 1);
    assert.equal(out.location.source, 'listing');
  } finally {
    f.restore();
  }
});

test('map view: fits the stay and every pin, and places them where Google will', () => {
  const at = { lat: 10.95, lng: 108.2 };
  const nearby = { gym: [{ location: { lat: 10.958, lng: 108.21 } }], food: [{ lat: 10.944, lng: 108.195 }] };
  const view = mapView(at, nearby);
  assert.ok(view.zoom >= 13 && view.zoom <= 17, `zoom ${view.zoom}`);
  for (const p of [at, nearby.gym[0].location, nearby.food[0]]) {
    const { x, y } = mapSpot(view, p);
    assert.ok(x > 0.03 && x < 0.97 && y > 0.08 && y < 0.97, `inside: ${x}, ${y}`);
  }
  const c = mapSpot(view, view);
  assert.ok(Math.abs(c.x - 0.5) < 1e-9 && Math.abs(c.y - 0.5) < 1e-9);
  // One zoom level up doubles the distance in pixels: 256 px across 360 degrees at zoom 0.
  const east = mapSpot({ ...view, zoom: 0 }, { lat: view.lat, lng: view.lng + 360 / 256 });
  assert.ok(Math.abs((east.x - 0.5) * 640 - 1) < 1e-6);
  assert.match(mapSrc(at, nearby, view), /center=[\d.]+%2C[\d.]+&zoom=\d+/);
  const q = new URLSearchParams(staticMapQuery(at, {}, view));
  assert.equal(q.get('zoom'), String(view.zoom));
});

test('listing links name their booking site', () => {
  assert.equal(listingSite('https://www.airbnb.com.vn/rooms/1'), 'Airbnb');
  assert.equal(listingSite('https://www.booking.com/hotel/vn/x.html'), 'Booking.com');
  assert.equal(listingSite('https://www.agoda.com/x/hotel/y.html'), 'Agoda');
  assert.equal(listingSite('https://example.com/stay'), 'the listing');
  assert.equal(listingSite(undefined), 'the listing');
  assert.equal(listingSite('not a url'), 'the listing');
});

test('review search: finds a topic through the US relay, keeping only real sites', async () => {
  const seen = [];
  const answer = { answer: 'Two guests mention a small gym.', mentions: [
    { site: 'airbnb', when: 'Nov 2026', tone: 'good', quote: 'Nice little gym downstairs' },
    { site: 'Google', when: 'Oct 2026', tone: 'sideways', quote: 'gym was closed' },
    { site: 'Yelp', when: '', tone: 'bad', quote: 'made up' },
    { site: 'Google', when: '', tone: 'bad', quote: '' },
  ] };
  const GEMINI_RELAY = { jurisdiction: (j) => ({ idFromName: (n) => `${j}:${n}`, get: () => ({ generate: async (model, body) => {
    seen.push(JSON.parse(body));
    return { status: 200, body: JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(answer) }] } }] }) };
  } }) }) };
  const ask = (body, env = { GEMINI_API_KEY: 'g', GEMINI_RELAY }) =>
    askReviews(new Request('https://span.test/api/check/ask', { method: 'POST', body: JSON.stringify(body) }), env);
  const f = fakeFetch(() => { throw new Error('no direct calls'); });
  try {
    const res = await ask({ topic: 'gym', url: 'https://www.airbnb.com/rooms/1', text: 'Reviews… Nice little gym downstairs', reviews: [{ rating: 3, text: 'gym was closed', when: daysAgo(60) }, { rating: 1, text: 'gym flooded long ago', when: daysAgo(500) }] });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.answer, 'Two guests mention a small gym.');
    assert.deepEqual(out.mentions, [
      { site: 'Airbnb', when: 'Nov 2026', tone: 'good', quote: 'Nice little gym downstairs' },
      { site: 'Google', when: 'Oct 2026', tone: 'mixed', quote: 'gym was closed' },
    ]);
    const prompt = JSON.stringify(seen[0].contents);
    assert.match(prompt, /Topic: gym/);
    assert.match(prompt, /listing page on Airbnb/);
    assert.match(prompt, /gym was closed/);
    assert.doesNotMatch(prompt, /flooded long ago/, 'old Google reviews are not searched');
    assert.match(JSON.stringify(seen[0].systemInstruction), /Weight newer reviews more/);
    assert.equal(f.calls.length, 0, 'Gemini is only reached through the relay');
    assert.equal((await ask({ topic: ' ', text: 'x' })).status, 400);
    assert.equal((await ask({ topic: 'gym' })).status, 400, 'nothing to search');
    assert.equal((await ask({ topic: 'gym', text: 'x' }, {})).status, 503, 'no LLM key');
  } finally {
    f.restore();
  }
});

test('review search: Google Maps reads more Google reviews, retrying without a schema when refused', async () => {
  const seen = [];
  const maps = { answer: 'Guests say the gym is small but has free weights.', mentions: [{ site: 'Google', when: 'Sep 2026', tone: 'good', quote: 'decent free weights' }, { site: 'Airbnb', when: '', tone: 'bad', quote: 'not Google' }] };
  const reply = (text, extra = {}) => ({ status: 200, body: JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] }, ...extra }] }) });
  const GEMINI_RELAY = { jurisdiction: () => ({ idFromName: (n) => n, get: () => ({ generate: async (model, raw) => {
    const body = JSON.parse(raw);
    seen.push(body);
    if (!body.tools) return reply(JSON.stringify({ answer: 'One Airbnb guest used the gym.', mentions: [{ site: 'Airbnb', when: '', tone: 'good', quote: 'used the gym' }] }));
    if (body.generationConfig.responseJsonSchema) return { status: 400, body: JSON.stringify({ error: { message: 'Tool use with a response mime type: application/json is unsupported' } }) };
    return reply('```json\n' + JSON.stringify(maps) + '\n```', { groundingMetadata: { groundingChunks: [
      { maps: { uri: 'https://maps.google.com/?cid=1', title: 'Dua Homestay' } },
      { maps: { uri: 'https://maps.google.com/?cid=1', title: 'Dua Homestay' } },
      { maps: { uri: 'javascript:alert(1)', title: 'Bad' } },
    ] } });
  } }) }) };
  const ask = (body, env) => askReviews(new Request('https://span.test/api/check/ask', { method: 'POST', body: JSON.stringify(body) }), { GEMINI_API_KEY: 'g', GEMINI_RELAY, ...env });
  const f = fakeFetch(() => { throw new Error('no direct calls'); });
  try {
    const place = { name: 'Dua Homestay', address: 'Mui Ne', lat: 10.95, lng: 108.2 };
    const out = await (await ask({ topic: 'gym', url: 'https://www.airbnb.com/rooms/1', text: 'used the gym', place })).json();
    assert.equal(out.answer, 'One Airbnb guest used the gym.');
    assert.equal(out.maps.answer, 'Guests say the gym is small but has free weights.');
    assert.deepEqual(out.maps.mentions, [{ site: 'Google', when: 'Sep 2026', tone: 'good', quote: 'decent free weights' }]);
    assert.deepEqual(out.maps.sources, [{ title: 'Dua Homestay', url: 'https://maps.google.com/?cid=1' }], 'Google Maps sources, once each, https only');
    const grounded = seen.filter((b) => b.tools);
    assert.equal(grounded.length, 2, 'asked again without the schema');
    assert.deepEqual(grounded[0].tools, [{ googleMaps: {} }]);
    assert.deepEqual(grounded[0].toolConfig.retrievalConfig.latLng, { latitude: 10.95, longitude: 108.2 });
    assert.match(grounded[0].contents[0].parts[0].text, /Dua Homestay, Mui Ne/);
    assert.deepEqual(out.notes, []);

    seen.length = 0;
    const saved = await (await ask({ topic: 'gym', place: { name: 'Dua Homestay' } })).json();
    assert.equal(saved.answer, '', 'a saved check has only Google Maps to search');
    assert.ok(saved.maps.answer);
    assert.equal(seen.filter((b) => !b.tools).length, 0);

    const off = await ask({ topic: 'gym', text: 'used the gym', place }, { MAPS_REVIEW_SEARCH: 'off' });
    assert.equal((await off.json()).maps, null);
    assert.equal((await ask({ topic: 'gym', place }, { MAPS_REVIEW_SEARCH: 'off' })).status, 400, 'nothing left to search');
  } finally {
    f.restore();
  }
});

test('review search: a failed Google Maps search becomes a note', async () => {
  const GEMINI_RELAY = { jurisdiction: () => ({ idFromName: (n) => n, get: () => ({ generate: async (model, raw) => (JSON.parse(raw).tools
    ? { status: 403, body: JSON.stringify({ error: { message: 'Grounding is not available on the free tier' } }) }
    : { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: 'No one mentions it.', mentions: [] }) }] } }] }) }) }) }) };
  const res = await askReviews(new Request('https://span.test/api/check/ask', { method: 'POST', body: JSON.stringify({ topic: 'pool', text: 'x', place: { name: 'Dua' } }) }), { GEMINI_API_KEY: 'g', GEMINI_RELAY });
  const out = await res.json();
  assert.equal(out.answer, 'No one mentions it.');
  assert.equal(out.maps, null);
  assert.match(out.notes[0], /Google Maps search failed: Gemini 403: Grounding is not available.*needs billing.*MAPS_REVIEW_SEARCH=off/);
});

test('Google search use: counted per query on grounded calls, read back for the bar', async () => {
  const ok = (meta) => ({ status: 200, body: JSON.stringify({ candidates: [{ groundingMetadata: meta }] }) });
  const tools = JSON.stringify({ tools: [{ google_search: {} }] });
  assert.equal(groundedSearches(JSON.stringify({ contents: [] }), ok({})), 0, 'no tool, no search');
  assert.equal(groundedSearches(tools, ok({ webSearchQueries: ['a', 'b', 'c'] })), 3);
  assert.equal(groundedSearches(JSON.stringify({ tools: [{ googleMaps: {} }] }), ok(undefined)), 1, 'a grounded call counts at least once');
  assert.equal(groundedSearches(tools, { status: 400, body: '{}' }), 0, 'refused calls are free');
  assert.equal(usageMonth(new Date('2026-12-31T23:59:00Z')), '2026-12');

  const asked = [];
  const GEMINI_RELAY = { jurisdiction: (j) => ({ idFromName: (n) => `${j}:${n}`, get: (id) => ({ searches: async (month) => { asked.push([id, month]); return 1234; } }) }) };
  const out = await (await checkUsage(new Request('https://span.test/api/check/usage'), { GEMINI_RELAY })).json();
  assert.deepEqual(out, { month: usageMonth(), used: 1234, free: 5000 });
  assert.deepEqual(asked, [['us:gemini', usageMonth()]]);
  assert.equal((await (await checkUsage(new Request('https://span.test/api/check/usage'), {})).json()).used, null, 'nothing to count without the relay');
});

test('reviews: counts by age read sensibly', () => {
  assert.equal(monthsAgo(3, new Date('2026-12-09T04:00:00Z')), '2026-09-09');
  assert.deepEqual(fixAges({ m3: 5, m6: 3, m12: -2 }), { m3: 5, m6: 5, m12: 5 });
  assert.deepEqual(fixAges(undefined), { m3: 0, m6: 0, m12: 0 });
  assert.deepEqual(fixAges({ m3: '2', m6: 7.4, m12: 20 }), { m3: 2, m6: 7, m12: 20 });
});

test('reviews: only the last year counts, newest first', () => {
  assert.equal(reviewCutoff(new Date('2026-12-08T10:00:00Z')), '2025-12-08');
  const r = (when) => ({ rating: 5, text: when, when, author: '' });
  assert.deepEqual(lastYear([r('2025-12-07T00:00:00Z'), r('2026-03-01T00:00:00Z'), r(''), r('2026-11-30T00:00:00Z'), r('2025-12-08T09:00:00Z')], '2025-12-08').map((x) => x.when.slice(0, 10)),
    ['2026-11-30', '2026-03-01', '2025-12-08']);
});
