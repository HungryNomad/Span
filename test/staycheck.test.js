import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../public/app/staycheck.js';
import { normalize } from '../public/app/model.js';
import { checkStay, isMatch, metresBetween, nameWords, walkMinutes } from '../src/staycheck.ts';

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

const post = (body) => new Request('https://span.test/api/check', { method: 'POST', body: JSON.stringify(body) });

test('checker: match, summary and nearby in one go', async () => {
  const summary = { name: 'Dua Homestay', area: 'Mui Ne', verdict: 'Fine.', window: 'Jun - Nov 2026', used: 6, recent: 5, issues: [], positives: [] };
  const f = fakeFetch((url, body) => {
    if (url.endsWith(':searchText')) return { places: [place('Dua Homestay', 10.9502, 108.2, { rating: 4.7, userRatingCount: 40, reviews: [{ rating: 5, text: { text: 'Lovely' }, publishTime: '2026-11-01T00:00:00Z' }] })] };
    if (url.endsWith(':searchNearby')) return { places: [place(`${body.includedTypes[0]} far`, 10.96, 108.2), place(`${body.includedTypes[0]} near`, 10.951, 108.2, { rating: 4.2 })] };
    return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(summary) } }] };
  });
  try {
    const res = await checkStay(post({ name: 'Dua Homestay', lat: 10.95, lng: 108.2, text: 'reviews…' }), { GOOGLE_MAPS_API_KEY: 'k', FIREWORKS_API_KEY: 'f' });
    const out = await res.json();
    assert.equal(out.google.name, 'Dua Homestay');
    assert.equal(out.location.source, 'google');
    assert.equal(out.summary.verdict, 'Fine.');
    assert.deepEqual(out.nearby.gym.map((p) => p.name), ['gym near', 'gym far']);
    assert.deepEqual(out.notes, []);
    const llm = f.calls.find((c) => c.url.includes('fireworks'));
    assert.match(llm.body.messages[1].content, /Lovely/, 'Google reviews reach the summary');
    assert.equal(f.calls.length, 5, 'one search, three nearby lists, one summary');
  } finally {
    f.restore();
  }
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
    assert.match(llm.url, /models\/gemini-2\.5-flash-lite:generateContent$/);
    assert.equal(llm.body.generationConfig.responseMimeType, 'application/json');
    assert.ok(llm.body.generationConfig.responseJsonSchema.properties.issues, 'the schema is sent');
    assert.match(llm.body.contents[0].parts[0].text, /Dua Homestay/);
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
