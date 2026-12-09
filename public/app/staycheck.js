// @ts-check
/**
 * Stay checker helpers shared by the checker page, the plan model and the
 * detail sheet: the bookmarklet that reads a listing page, decoding what it
 * sends, guessing a name from a listing link, and the check saved on a stay.
 * Pure (no DOM at import time), so it runs under `node --test`.
 *
 * @module
 */

/** @typedef {'gym' | 'food'} NearbyKind */

/**
 * A place near a stay.
 * @typedef {object} NearPlace
 * @property {string} name
 * @property {number | null} rating
 * @property {number} count Number of Google ratings.
 * @property {string} url Google Maps link.
 * @property {number} metres Straight-line distance.
 * @property {number} minutes Rough walking time (straight line plus a third).
 * @property {number} [walk] Walking time by Google's routes, in minutes.
 * @property {number} [drive] Driving time by Google's routes (no traffic), in minutes.
 * @property {GymPass} [pass] Day or week pass prices found for a gym.
 * @property {string} [passWhy] Why a gym has no pass price.
 * @property {number} lat
 * @property {number} lng
 */

/**
 * Gym pass prices the LLM found in reviews, Google's info, the gym's site or a web search.
 * Unverified: shown with where they came from.
 * @typedef {object} GymPass
 * @property {string} day Day pass price as written, or ''.
 * @property {string} week Week pass price as written, or ''.
 * @property {'review' | 'website' | 'google' | 'web'} source
 * @property {string} when Month of the review, `YYYY-MM`, or ''.
 * @property {string} quote The words the price comes from.
 */

/** Static map pin labels per kind, in list order (matches the Worker's `MAP_MARKS`). */
export const MAP_LABELS = /** @type {Record<NearbyKind, string>} */ ({ gym: '123456', food: 'ABCDEFGH' });

/**
 * One problem guests report.
 * @typedef {object} Issue
 * @property {string} topic
 * @property {'high' | 'medium' | 'low'} severity
 * @property {string} detail
 * @property {number} mentions
 * @property {string} latest Month of the latest mention, or ''.
 * @property {string} quote
 * @property {string[]} sites Sites whose reviews raise it (empty on older checks).
 */

/**
 * The review summary.
 * @typedef {object} Summary
 * @property {string} verdict
 * @property {string} window Date range of the reviews used.
 * @property {number} used
 * @property {number} recent
 * @property {{ site: string, count: number }[]} sources Reviews used per site (empty on older checks).
 * @property {{ m3: number, m6: number, m12: number }} [ages] Reviews seen in the last 3, 6 and 12 months (missing on older checks).
 * @property {Issue[]} issues
 * @property {{ topic: string, tone: string, detail: string }[]} details Topic-by-topic rundown (empty on older checks).
 * @property {string[]} positives
 */

/**
 * A stay check as saved on a stay item (`Item.check`).
 * @typedef {object} StayCheck
 * @property {string} at Day it was checked, `YYYY-MM-DD`.
 * @property {string} name
 * @property {string} [url] Listing link.
 * @property {number} months How far back reviews counted as recent.
 * @property {{lat: number, lng: number}} [location]
 * @property {{id: string, name: string, rating: number | null, count: number, url: string}} [google]
 * @property {Summary} [summary]
 * @property {Record<NearbyKind, NearPlace[]>} [nearby]
 */

/** Nearby lists: key, heading and one-word label, in display order. */
export const KINDS = /** @type {[NearbyKind, string, string][]} */ ([['gym', 'Gyms', 'gym'], ['food', 'Restaurants', 'restaurant']]);

/** Most nearby places kept per kind on a saved check. */
const KEEP = 5;

/**
 * Runs on the listing page, inside the bookmarklet (so it must not use
 * anything outside its own body): reads the name, map spot, structured data
 * and visible text (open dialogs first, where "all reviews" usually shows),
 * gzips it, and opens Span's checker with it in the address's `#import=`.
 *
 * On Airbnb it first opens "Show all reviews" and scrolls that list until
 * no more load (or about 45k characters), showing its progress on the page.
 * That takes a few seconds, after which the browser may block opening a new
 * tab, so it then offers an "Open in Span" button instead.
 * @param {string} origin Span's origin, like `https://span.example.com`.
 */
async function grab(origin) {
  const airbnb = /(^|\.)airbnb\./.test(location.hostname);
  // Elsewhere nothing waits, so the tab can open while the click still counts.
  const early = airbnb ? null : window.open('about:blank', '_blank');
  const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
  const box = document.createElement('div');
  box.setAttribute('style', 'position:fixed;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);background:#1f2933;color:#fff;font:14px/1.4 system-ui,sans-serif;padding:10px 14px;border-radius:10px;box-shadow:0 4px 18px rgba(0,0,0,.3);display:flex;gap:10px;align-items:center');
  const say = (/** @type {string} */ t) => { box.textContent = t; if (!box.isConnected) document.body.append(box); };
  const dialogs = () => [...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].map((d) => /** @type {HTMLElement} */ (d));
  const reviewsDialog = () => dialogs().find((d) => /review/i.test(d.innerText) && d.innerText.length > 300);

  if (airbnb) {
    say('Span: opening the reviews…');
    let dlg = reviewsDialog();
    if (!dlg) {
      const btns = [...document.querySelectorAll('button,a')].map((b) => /** @type {HTMLElement} */ (b));
      const open = btns.find((b) => /show (all|more)\b.*reviews?/i.test(b.innerText)) ?? btns.find((b) => /^\s*[\d,.]+\s+reviews?\s*$/i.test(b.innerText));
      open?.click();
      for (let i = 0; i < 20 && !(dlg = reviewsDialog()); i++) await sleep(250);
    }
    if (dlg) {
      // The list scrolls inside the dialog; scrolling it to the end loads the next batch.
      const scroller = () => [dlg, ...dlg.querySelectorAll('*')].map((e) => /** @type {HTMLElement} */ (e))
        .filter((e) => e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY))
        .sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      let last = 0, still = 0;
      for (let i = 0; i < 150 && still < 3; i++) {
        const el = scroller();
        if (el) el.scrollTop = el.scrollHeight;
        await sleep(900);
        const len = dlg.innerText.length;
        say(`Span: loading reviews… ${Math.round(len / 1000)}k characters`);
        if (len >= 150000) break;
        still = len > last ? 0 : still + 1;
        last = len;
      }
    }
  }

  const lds = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '');
  const objs = lds.flatMap((s) => { try { return [JSON.parse(s)].flat(); } catch { return []; } }).flatMap((o) => [o, ...(o?.['@graph'] ?? [])]);
  const lodge = objs.find((o) => /Hotel|Lodging|Apartment|Hostel|Resort|BedAndBreakfast|VacationRental|House|Accommodation/.test(String(o?.['@type'])));
  const html = document.documentElement.innerHTML;
  const geo = lodge?.geo?.latitude ? [0, lodge.geo.latitude, lodge.geo.longitude]
    : /data-atlas-latlng="(-?[\d.]+),(-?[\d.]+)"/.exec(html) ?? /"lat(?:itude)?"\s*:\s*"?(-?\d{1,2}\.\d{3,})"?\s*,\s*"(?:lng|lon|longitude)"\s*:\s*"?(-?\d{1,3}\.\d{3,})/.exec(html);
  const og = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
  const dtexts = dialogs().map((d) => d.innerText);
  // The page text includes the dialogs too; drop them there so they aren't sent twice.
  const body = dtexts.reduce((t, d) => (d.length > 200 ? t.replace(d, '') : t), document.body.innerText);
  const data = {
    url: location.origin + location.pathname.replace(/\/reviews\/?$/, ''),
    name: String(lodge?.name ?? document.querySelector('h1')?.textContent ?? og ?? document.title).trim(),
    lat: geo ? Number(geo[1]) : undefined,
    lng: geo ? Number(geo[2]) : undefined,
    ld: lds.join('\n').slice(0, 20000),
    text: `${dtexts.join('\n')}\n\n${body}`.slice(0, 200000),
  };
  const buf = await new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  let bin = '';
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  const url = `${origin}/check#import=${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  if (early) { early.location.href = url; box.remove(); return; }
  if (!airbnb) { location.href = url; return; }
  if (window.open(url, '_blank')) { box.remove(); return; }
  say(`Span: read ${Math.round(data.text.length / 1000)}k characters.`);
  const go = document.createElement('button');
  go.textContent = 'Open in Span';
  go.setAttribute('style', 'font:inherit;font-weight:600;background:#fff;color:#1f2933;border:0;border-radius:8px;padding:6px 12px;cursor:pointer');
  go.onclick = () => { if (!window.open(url, '_blank')) location.href = url; box.remove(); };
  box.append(go);
}

/**
 * The bookmarklet's address (`javascript:…`), bound to Span's origin.
 * @param {string} origin Span's origin.
 * @returns {string}
 */
export const bookmarklet = (origin) => `javascript:${encodeURIComponent(`(${grab})(${JSON.stringify(origin)})`)}`;

/**
 * Decodes what the bookmarklet put after `#import=`.
 * @param {string} b64 URL-safe base64 of gzipped JSON.
 * @returns {Promise<{url?: string, name?: string, lat?: number, lng?: number, ld?: string, text?: string}>}
 * @throws {Error} When it isn't valid.
 */
export async function decodeImport(b64) {
  const bytes = Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object') throw new Error('not a listing');
  return data;
}

/**
 * Words of a link slug in title case: `la-charm-hoi-an` → `La Charm Hoi An`.
 * @param {string} slug
 * @returns {string}
 */
const words = (slug) => decodeURIComponent(slug).split(/[-_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/**
 * Which listing site a link is on, and what its address gives away: Booking
 * and Agoda links carry the property's name (Agoda also its city); Airbnb
 * links carry only a number.
 * @param {string} url
 * @returns {{site: 'Airbnb' | 'Booking' | 'Agoda' | null, name?: string, area?: string}}
 */
export function fromLink(url) {
  let u;
  try { u = new URL(url); } catch { return { site: null }; }
  const host = u.hostname.toLowerCase(), path = u.pathname;
  if (/(^|\.)airbnb\.[a-z.]+$/.test(host)) return { site: 'Airbnb' };
  if (/(^|\.)booking\.com$/.test(host)) {
    const m = /\/hotel\/[a-z]{2}\/([^/.]+)/.exec(path);
    return { site: 'Booking', ...(m && { name: words(m[1]) }) };
  }
  if (/(^|\.)agoda\.com$/.test(host)) {
    const m = /\/([^/]+)\/hotel\/(?:all\/)?([^/]+?)(?:-[a-z]{2})?\.html/.exec(path);
    return { site: 'Agoda', ...(m && { name: words(m[1]), area: words(m[2]) }) };
  }
  return { site: null };
}

/**
 * A trimmed string capped at a length.
 * @param {unknown} v
 * @param {number} max
 * @returns {string}
 */
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * A finite number, else a fallback.
 * @template F
 * @param {unknown} v
 * @param {F} fallback
 * @returns {number | F}
 */
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * Review counts over the last 3, 6 and 12 months: whole, non-negative, and
 * never fewer in a longer window than in a shorter one.
 * @param {any} a
 * @returns {{ m3: number, m6: number, m12: number }}
 */
function ages(a) {
  const n = (/** @type {unknown} */ v) => Math.max(0, Math.round(num(v, 0)));
  const m3 = n(a.m3), m6 = Math.max(m3, n(a.m6));
  return { m3, m6, m12: Math.max(m6, n(a.m12)) };
}

/**
 * An http(s) link, or ''.
 * @param {unknown} v
 * @returns {string}
 */
const link = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) && v.length <= 2000 ? v : '');

/**
 * A lat/lng pair, or undefined.
 * @param {any} v
 * @returns {{lat: number, lng: number} | undefined}
 */
function latLng(v) {
  const lat = num(v?.lat, NaN), lng = num(v?.lng, NaN);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined;
}

/**
 * Cleans gym pass prices, or undefined when there's no price.
 * @param {any} v
 * @returns {GymPass | undefined}
 */
function normPass(v) {
  const day = str(v?.day, 40), week = str(v?.week, 40);
  if (!day && !week) return undefined;
  return {
    day, week, source: ['review', 'website', 'google', 'web'].includes(v.source) ? v.source : 'review',
    when: /^\d{4}-\d{2}$/.test(v.when) ? v.when : '', quote: str(v.quote, 200),
  };
}

/**
 * Walking (and driving) time of a place as short text: "6 min walk · 2 min drive",
 * or "~6 min walk" when only the straight-line estimate is known.
 * @param {NearPlace} p
 * @returns {string}
 */
export const travelText = (p) => [p.walk ? `${p.walk} min walk` : `~${p.minutes} min walk`, p.drive ? `${p.drive} min drive` : ''].filter(Boolean).join(' · ');

/** Static map size in CSS pixels (the Worker asks Google for it at scale 2). */
export const MAP_SIZE = /** @type {const} */ ({ w: 640, h: 400 });

/**
 * A point's position in Web Mercator world pixels at a zoom level.
 * @param {{lat: number, lng: number}} p
 * @param {number} zoom
 * @returns {[number, number]}
 */
function worldPx(p, zoom) {
  const size = 256 * 2 ** zoom, s = Math.sin(Math.max(-85, Math.min(85, p.lat)) * Math.PI / 180);
  return [(p.lng + 180) / 360 * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
}

/**
 * The places' points (in list order, as many as have pins) by kind.
 * @param {Partial<Record<NearbyKind, {lat?: number, lng?: number, location?: {lat: number, lng: number}}[]>>} nearby
 * @returns {Record<NearbyKind, {lat: number, lng: number}[]>}
 */
function pinPoints(nearby) {
  return /** @type {Record<NearbyKind, {lat: number, lng: number}[]>} */ (Object.fromEntries(KINDS.map(([k]) => [k,
    (nearby[k] ?? []).slice(0, MAP_LABELS[k].length).map((p) => latLng(p.location ?? p)).filter((p) => !!p)])));
}

/**
 * Centre and zoom that fit the stay, its pins and its five-minute ring in the
 * static map with some margin, so the page knows where each pin lands.
 * @param {{lat: number, lng: number}} at
 * @param {Partial<Record<NearbyKind, any[]>>} nearby
 * @returns {{lat: number, lng: number, zoom: number}}
 */
export function mapView(at, nearby) {
  const ring = 5 * 80 / 1.3, dLat = ring / 110_540, dLng = ring / (111_320 * Math.cos(at.lat * Math.PI / 180));
  const pts = [at, { lat: at.lat + dLat, lng: at.lng + dLng }, { lat: at.lat - dLat, lng: at.lng - dLng }, ...Object.values(pinPoints(nearby)).flat()];
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
  const centre = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
  let zoom = 18;
  for (; zoom > 2; zoom--) {
    const xy = pts.map((p) => worldPx(p, zoom)), xs = xy.map((q) => q[0]), ys = xy.map((q) => q[1]);
    // Room for pin heads above the top point and a margin all round.
    if (Math.max(...xs) - Math.min(...xs) <= MAP_SIZE.w - 60 && Math.max(...ys) - Math.min(...ys) <= MAP_SIZE.h - 80) break;
  }
  // Nudge the centre down a little so the pins at the top keep their heads.
  const [cx, cy] = worldPx(centre, zoom), size = 256 * 2 ** zoom, y = cy - 10;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / size))) * 180 / Math.PI;
  return { lat, lng: cx / size * 360 - 180, zoom };
}

/**
 * Where a point lands on the static map, as fractions of its width and height.
 * @param {{lat: number, lng: number, zoom: number}} view From {@link mapView}.
 * @param {{lat: number, lng: number}} p
 * @returns {{x: number, y: number}}
 */
export function mapSpot(view, p) {
  const [cx, cy] = worldPx(view, view.zoom), [px, py] = worldPx(p, view.zoom);
  return { x: 0.5 + (px - cx) / MAP_SIZE.w, y: 0.5 + (py - cy) / MAP_SIZE.h };
}

/**
 * The address of the Worker's static map of the nearby places.
 * @param {{lat: number, lng: number}} at The stay.
 * @param {Partial<Record<NearbyKind, {lat?: number, lng?: number, location?: {lat: number, lng: number}}[]>>} nearby
 * @param {{lat: number, lng: number, zoom: number}} [view] Centre and zoom; Google fits the map itself without it.
 * @returns {string}
 */
export function mapSrc(at, nearby, view) {
  const ll = (/** @type {{lat: number, lng: number}} */ p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const q = new URLSearchParams({ at: ll(at) });
  if (view) { q.set('center', ll(view)); q.set('zoom', String(view.zoom)); }
  for (const [k, pts] of Object.entries(pinPoints(nearby))) if (pts.length) q.set(k, pts.map(ll).join('|'));
  return `/api/check/map?${q}`;
}

/**
 * Cleans a saved stay check (from a stored plan or the checker's answer),
 * keeping only known fields within sane sizes.
 * @param {any} r Anything.
 * @returns {StayCheck | undefined}
 */
export function normCheck(r) {
  if (!r || typeof r !== 'object') return undefined;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(r.at) ? r.at : '';
  if (!at) return undefined;
  /** @type {StayCheck} */
  const out = { at, name: str(r.name, 200), months: [3, 6, 12].includes(r.months) ? r.months : 6 };
  if (link(r.url)) out.url = link(r.url);
  const loc = latLng(r.location);
  if (loc) out.location = loc;
  const g = r.google;
  if (g && typeof g === 'object' && str(g.id, 300)) {
    out.google = { id: str(g.id, 300), name: str(g.name, 200), rating: num(g.rating, null), count: Math.max(0, Math.round(num(g.count, 0))), url: link(g.url) };
  }
  const s = r.summary;
  if (s && typeof s === 'object' && str(s.verdict, 1)) {
    out.summary = {
      verdict: str(s.verdict, 800), window: str(s.window, 60), used: Math.max(0, Math.round(num(s.used, 0))), recent: Math.max(0, Math.round(num(s.recent, 0))),
      sources: (Array.isArray(s.sources) ? s.sources : []).filter((/** @type {any} */ x) => x && str(x.site, 1)).slice(0, 4)
        .map((/** @type {any} */ x) => ({ site: str(x.site, 40), count: Math.max(0, Math.round(num(x.count, 0))) })),
      ...(s.ages && typeof s.ages === 'object' ? { ages: ages(s.ages) } : {}),
      issues: (Array.isArray(s.issues) ? s.issues : []).slice(0, 10).filter((/** @type {any} */ i) => i && str(i.topic, 1)).map((/** @type {any} */ i) => ({
        topic: str(i.topic, 60), severity: ['high', 'medium', 'low'].includes(i.severity) ? i.severity : 'low', detail: str(i.detail, 500),
        mentions: Math.max(0, Math.round(num(i.mentions, 0))), latest: str(i.latest, 30), quote: str(i.quote, 160),
        sites: (Array.isArray(i.sites) ? i.sites : []).map((/** @type {unknown} */ x) => str(x, 40)).filter(Boolean).slice(0, 4),
      })),
      details: (Array.isArray(s.details) ? s.details : []).filter((/** @type {any} */ d) => d && str(d.topic, 1) && str(d.detail, 1)).slice(0, 12)
        .map((/** @type {any} */ d) => ({ topic: str(d.topic, 40), tone: ['good', 'bad'].includes(d.tone) ? d.tone : 'mixed', detail: str(d.detail, 500) })),
      positives: (Array.isArray(s.positives) ? s.positives : []).map((/** @type {unknown} */ p) => str(p, 220)).filter(Boolean).slice(0, 6),
    };
  }
  if (r.nearby && typeof r.nearby === 'object') {
    out.nearby = /** @type {Record<NearbyKind, NearPlace[]>} */ (Object.fromEntries(KINDS.map(([k]) => [k,
      (Array.isArray(r.nearby[k]) ? r.nearby[k] : []).flatMap((/** @type {any} */ p) => {
        const pos = latLng(p?.location ?? p);
        return pos && str(p.name, 1) ? [{
          name: str(p.name, 120), rating: num(p.rating, null), count: Math.max(0, Math.round(num(p.count, 0))), url: link(p.url),
          metres: Math.max(0, Math.round(num(p.metres, 0))), minutes: Math.max(1, Math.round(num(p.minutes, 1))), ...pos,
          ...(num(p.walk, 0) > 0 && { walk: Math.round(p.walk) }),
          ...(num(p.drive, 0) > 0 && { drive: Math.round(p.drive) }),
          ...(normPass(p.pass) && { pass: normPass(p.pass) }),
          ...(!normPass(p.pass) && str(p.passWhy, 1) && { passWhy: str(p.passWhy, 200) }),
        }] : [];
      }).sort((/** @type {NearPlace} */ a, /** @type {NearPlace} */ b) => a.metres - b.metres).slice(0, KEEP),
    ])));
  }
  return out;
}

/**
 * The nearest place of each kind, as short text: "gym 4 min · restaurant 2 min".
 * @param {StayCheck} check
 * @returns {string}
 */
export function nearestText(check) {
  return KINDS.map(([k, , label]) => {
    const p = check.nearby?.[k]?.[0];
    return p ? `${label} ${p.walk ?? p.minutes} min` : '';
  }).filter(Boolean).join(' · ');
}
