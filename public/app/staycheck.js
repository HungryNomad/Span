// @ts-check
/**
 * Stay checker helpers shared by the checker page, the plan model and the
 * detail sheet: the bookmarklet that reads a listing page, decoding what it
 * sends, guessing a name from a listing link, and the check saved on a stay.
 * Pure (no DOM at import time), so it runs under `node --test`.
 *
 * @module
 */

/** @typedef {'gym' | 'grocery' | 'food'} NearbyKind */

/**
 * A place near a stay.
 * @typedef {object} NearPlace
 * @property {string} name
 * @property {number | null} rating
 * @property {number} count Number of Google ratings.
 * @property {string} url Google Maps link.
 * @property {number} metres Straight-line distance.
 * @property {number} minutes Rough walking time.
 * @property {number} lat
 * @property {number} lng
 */

/**
 * One problem guests report.
 * @typedef {object} Issue
 * @property {string} topic
 * @property {'high' | 'medium' | 'low'} severity
 * @property {string} detail
 * @property {number} mentions
 * @property {string} latest Month of the latest mention, or ''.
 * @property {string} quote
 */

/**
 * The review summary.
 * @typedef {object} Summary
 * @property {string} verdict
 * @property {string} window Date range of the reviews used.
 * @property {number} used
 * @property {number} recent
 * @property {Issue[]} issues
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
export const KINDS = /** @type {[NearbyKind, string, string][]} */ ([['gym', 'Gyms', 'gym'], ['grocery', 'Groceries', 'grocery'], ['food', 'Restaurants', 'restaurant']]);

/** Most nearby places kept per kind on a saved check. */
const KEEP = 5;

/**
 * Runs on the listing page, inside the bookmarklet (so it must not use
 * anything outside its own body): reads the name, map spot, structured data
 * and visible text (open dialogs first, where "all reviews" usually shows),
 * gzips it, and opens Span's checker with it in the address's `#import=`.
 * @param {string} origin Span's origin, like `https://span.example.com`.
 */
function grab(origin) {
  const win = window.open('about:blank', '_blank');
  const lds = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '');
  const objs = lds.flatMap((s) => { try { return [JSON.parse(s)].flat(); } catch { return []; } }).flatMap((o) => [o, ...(o?.['@graph'] ?? [])]);
  const lodge = objs.find((o) => /Hotel|Lodging|Apartment|Hostel|Resort|BedAndBreakfast|VacationRental|House|Accommodation/.test(String(o?.['@type'])));
  const html = document.documentElement.innerHTML;
  const geo = lodge?.geo?.latitude ? [0, lodge.geo.latitude, lodge.geo.longitude]
    : /data-atlas-latlng="(-?[\d.]+),(-?[\d.]+)"/.exec(html) ?? /"lat(?:itude)?"\s*:\s*"?(-?\d{1,2}\.\d{3,})"?\s*,\s*"(?:lng|lon|longitude)"\s*:\s*"?(-?\d{1,3}\.\d{3,})/.exec(html);
  const og = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
  const dialogs = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].map((d) => /** @type {HTMLElement} */ (d).innerText).join('\n');
  const data = {
    url: location.origin + location.pathname,
    name: String(lodge?.name ?? document.querySelector('h1')?.textContent ?? og ?? document.title).trim(),
    lat: geo ? Number(geo[1]) : undefined,
    lng: geo ? Number(geo[2]) : undefined,
    ld: lds.join('\n').slice(0, 20000),
    text: `${dialogs}\n\n${document.body.innerText}`.slice(0, 60000),
  };
  new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer().then((buf) => {
    let bin = '';
    for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
    const url = `${origin}/check#import=${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    if (win) win.location.href = url; else location.href = url;
  });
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
      verdict: str(s.verdict, 500), window: str(s.window, 60), used: Math.max(0, Math.round(num(s.used, 0))), recent: Math.max(0, Math.round(num(s.recent, 0))),
      issues: (Array.isArray(s.issues) ? s.issues : []).slice(0, 10).filter((/** @type {any} */ i) => i && str(i.topic, 1)).map((/** @type {any} */ i) => ({
        topic: str(i.topic, 60), severity: ['high', 'medium', 'low'].includes(i.severity) ? i.severity : 'low', detail: str(i.detail, 300),
        mentions: Math.max(0, Math.round(num(i.mentions, 0))), latest: str(i.latest, 30), quote: str(i.quote, 160),
      })),
      positives: (Array.isArray(s.positives) ? s.positives : []).map((/** @type {unknown} */ p) => str(p, 160)).filter(Boolean).slice(0, 5),
    };
  }
  if (r.nearby && typeof r.nearby === 'object') {
    out.nearby = /** @type {Record<NearbyKind, NearPlace[]>} */ (Object.fromEntries(KINDS.map(([k]) => [k,
      (Array.isArray(r.nearby[k]) ? r.nearby[k] : []).flatMap((/** @type {any} */ p) => {
        const pos = latLng(p?.location ?? p);
        return pos && str(p.name, 1) ? [{
          name: str(p.name, 120), rating: num(p.rating, null), count: Math.max(0, Math.round(num(p.count, 0))), url: link(p.url),
          metres: Math.max(0, Math.round(num(p.metres, 0))), minutes: Math.max(1, Math.round(num(p.minutes, 1))), ...pos,
        }] : [];
      }).sort((/** @type {NearPlace} */ a, /** @type {NearPlace} */ b) => a.metres - b.metres).slice(0, KEEP),
    ])));
  }
  return out;
}

/**
 * The nearest place of each kind, as short text: "gym 4 min · grocery 2 min".
 * @param {StayCheck} check
 * @returns {string}
 */
export function nearestText(check) {
  return KINDS.map(([k, , label]) => {
    const p = check.nearby?.[k]?.[0];
    return p ? `${label} ${p.minutes} min` : '';
  }).filter(Boolean).join(' · ');
}
