// @ts-check
/**
 * The stay checker page (`/check`): takes a listing (from the bookmarklet,
 * a link, or pasted text), asks the Worker to match it on Google, sum up its
 * recent reviews and list what's nearby, and saves the result onto a stay in
 * a plan. Opened as `/check?plan=<id>&item=<id>` it starts from that stay
 * (and shows its saved check, if any).
 *
 * @module
 */
import * as api from './api.js';
import { byId, MAX_LINKS, normalize } from './model.js';
import { bookmarklet, decodeImport, fromLink, KINDS, MAP_LABELS, mapSpot, mapSrc, mapView, normCheck, travelText } from './staycheck.js';
import { $, esc } from './ui.js';

/** @typedef {import('./staycheck.js').StayCheck} StayCheck */
/** @typedef {import('./staycheck.js').NearPlace} NearPlace */

/**
 * What the page shows: the checker's answer, or a saved check shaped the same way.
 * @typedef {object} View
 * @property {string} name
 * @property {string} [url]
 * @property {number} months
 * @property {{lat: number, lng: number, source?: string} | null} [location]
 * @property {any} [google] The matched Google place (`name`, `rating`, `count`, `url`, maybe `address`, `reviews`).
 * @property {any[]} [candidates] Other Google places it could be.
 * @property {import('./staycheck.js').Summary | null} [summary]
 * @property {Record<string, any[]> | null} [nearby]
 * @property {string[]} [notes]
 * @property {string} [saved] Day it was saved, for a saved check.
 */

/** Dot colors for the nearby kinds. */
const KIND_COLOR = { gym: 'var(--c-blue)', food: 'var(--c-orange)' };
/** Severity words. */
const SEV = { high: 'Serious', medium: 'Worth knowing', low: 'Minor' };

const form = /** @type {HTMLFormElement} */ ($('#ck-form'));
const field = (/** @type {string} */ name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
const query = new URLSearchParams(location.search);

/** Extra listing data the form doesn't show (from the bookmarklet). */
let extra = /** @type {{ld?: string, lat?: number, lng?: number}} */ ({});
/** The last answer shown. */
let view = /** @type {View | null} */ (null);

/**
 * The form as checker input.
 * @param {string | null} [placeId] A Google place picked by hand (`null` = not on Google).
 * @returns {object}
 */
function input(placeId) {
  return {
    url: field('url').value.trim() || undefined,
    name: field('name').value.trim() || undefined,
    area: field('area').value.trim() || undefined,
    text: field('text').value.trim() || undefined,
    months: Number(field('months').value),
    ...extra,
    ...(placeId !== undefined && { placeId }),
  };
}

/**
 * Fills the name (and area) from a listing link, unless already typed.
 * @param {string} url
 */
function guessFrom(url) {
  const g = fromLink(url);
  if (g.name && !field('name').value) field('name').value = g.name;
  if (g.area && !field('area').value) field('area').value = g.area;
}

/**
 * Runs the checker and shows the answer.
 * @param {string | null} [placeId] A Google place picked by hand.
 */
async function run(placeId) {
  const btn = /** @type {HTMLButtonElement} */ ($('#ck-run'));
  btn.disabled = true;
  guessFrom(field('url').value);
  $('#ck-out').innerHTML = '<p class="ck-busy">Checking… reading reviews can take up to a minute.</p>';
  try {
    const res = await api.checkStay(input(placeId));
    // Picking a different Google place keeps the list to pick from.
    if (placeId !== undefined && view?.candidates) res.candidates = view.candidates;
    view = { ...res, url: field('url').value.trim() || undefined, months: Number(field('months').value) };
    if (!field('name').value && res.name) field('name').value = res.name;
    render();
  } catch (e) {
    $('#ck-out').innerHTML = `<p class="warn gap">The check didn't run: ${esc(/** @type {Error} */ (e).message)}</p>`;
  } finally {
    btn.disabled = false;
  }
}

/**
 * Stars and count, like "4.6★ (312)".
 * @param {number | null | undefined} rating
 * @param {number} [count]
 * @returns {string}
 */
const stars = (rating, count) => (rating ? `${rating.toFixed(1)}★${count ? ` (${count})` : ''}` : 'no rating');

/**
 * A link that opens in a new tab, or plain text when there's no address.
 * @param {string | undefined} url
 * @param {string} text Already escaped.
 * @returns {string}
 */
const out = (url, text) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text);

/**
 * Which Google place this is, with the others to pick from when unsure.
 * @param {View} v
 * @returns {string}
 */
function matchView(v) {
  const g = v.google, others = (v.candidates ?? []).filter((c) => c.id !== g?.id);
  const line = g
    ? `<p>On Google: ${out(g.url, `<b>${esc(g.name)}</b> ↗`)} · ${stars(g.rating, g.count)}${g.address ? ` · ${esc(g.address)}` : ''}${g.away !== undefined ? ` · ${g.away < 1000 ? `${g.away} m` : `${(g.away / 1000).toFixed(1)} km`} from the listing's map spot` : ''}</p>`
    : `<p>${v.saved ? 'Not matched on Google.' : 'No sure match on Google.'}${others.length ? ' Is it one of these?' : ''}</p>`;
  const pick = !v.saved && others.length
    ? `<ul class="ck-cands">${others.map((c) => `<li><button class="btn" data-place="${esc(c.id)}">Use this</button> <b>${esc(c.name)}</b> · ${stars(c.rating, c.count)} · ${esc(c.address)}</li>`).join('')}${g ? '<li><button class="btn" data-place="">Not on Google</button></li>' : ''}</ul>`
    : '';
  return line + pick;
}

/**
 * Names a review site for display; "the listing" (a page that isn't a known
 * booking site) reads as "the listing page".
 * @param {string} site
 * @returns {string}
 */
const siteName = (site) => (site === 'the listing' ? 'the listing page' : site);

/**
 * Joins site names as prose: "Airbnb", "Airbnb and Google", "A, B and C".
 * @param {string[]} names
 * @returns {string}
 */
function siteList(names) {
  const n = names.map(siteName);
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : (n[0] ?? '');
}

/**
 * The line under the verdict: how many reviews, from which sites, over what dates.
 * Older saved checks have no sources and keep the old wording.
 * @param {import('./staycheck.js').Summary} s
 * @returns {string}
 * @example basedOn(s) // "Based on 5 reviews from Airbnb (3) and Google (2), dated Jun - Nov 2026, 4 of them recent."
 */
function basedOn(s) {
  const from = (s.sources ?? []).map((x) => (s.sources.length > 1 ? `${siteName(x.site)} (${x.count})` : x.site));
  const sites = from.length ? ` from ${siteList(from)}` : '';
  const when = s.window ? (sites ? `, dated ${s.window}` : ` from ${s.window}`) : '';
  return `Based on ${s.used} review${s.used === 1 ? '' : 's'}${sites}${when}, ${s.recent} of them recent.`;
}

/**
 * What a topic search can read: the imported listing text (only for a fresh
 * check, since saved checks don't keep it), Google's reviews, and the matched
 * Google place, which Gemini can look up on Google Maps for more of its reviews.
 * @param {View} v
 * @returns {{ text: string, reviews: any[], place: object | undefined, label: string }}
 */
function searchable(v) {
  // Reviews older than a year aren't used (the server drops them too).
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const text = v.saved ? '' : field('text').value.trim();
  const reviews = (v.google?.reviews ?? []).filter((/** @type {any} */ r) => String(r.when).slice(0, 10) >= since);
  const g = v.google, at = g?.location ?? v.location;
  const place = g?.name ? { name: g.name, address: g.address, ...(at && { lat: at.lat, lng: at.lng }) } : undefined;
  const parts = [
    text && `${Math.max(1, Math.round(text.length / 1000))}k characters read from ${siteName(listingSiteOf(v.url))}`,
    reviews.length && `Google's ${reviews.length} review${reviews.length === 1 ? '' : 's'} from the last year`,
  ].filter(Boolean);
  return { text, reviews, place, label: siteList(parts) };
}

/**
 * The listing's site name from its link, matching the server's names.
 * @param {string} [url]
 * @returns {string}
 */
function listingSiteOf(url) {
  const site = url ? fromLink(url).site : null;
  return site === 'Booking' ? 'Booking.com' : site ?? 'the listing';
}

/**
 * The topic search box under the reviews.
 * @param {View} v
 * @returns {string}
 */
function searchView(v) {
  const { label, place } = searchable(v);
  if (!label && !place) return v.saved ? '<p class="sh-note">Run the check again to search the reviews for a topic.</p>' : '';
  const maps = place
    ? `<label class="ck-check"><input type="checkbox" name="maps"> Also ask <span translate="no">Google Maps</span> for more Google reviews (uses one Google search)</label><div class="ck-usage" aria-live="polite"></div>`
    : '';
  return `<form class="ck-ask"><h3>Search the reviews</h3>
    <div class="ck-ask-row"><input name="topic" maxlength="80" placeholder="gym, breakfast, noise…" aria-label="Topic to look for in the reviews" required><button class="btn">Search</button></div>
    ${label ? `<p class="sh-note">Searches the ${esc(label)}, using only reviews from the last 12 months, newest first.</p>` : ''}${maps}<div class="ck-ask-out" aria-live="polite"></div></form>`;
}

/**
 * Shows this month's Google searches against the free allowance in the bar
 * under the search box. Quietly leaves it empty when the count can't be read.
 */
async function showUsage() {
  const el = /** @type {HTMLElement | null} */ (document.querySelector('.ck-usage'));
  if (!el) return;
  try {
    const u = await api.checkUsage();
    if (u.used === null) { el.innerHTML = ''; return; }
    const pct = Math.min(100, Math.round((u.used / u.free) * 100)), over = u.used - u.free;
    const tone = over >= 0 ? 'over' : pct >= 80 ? 'near' : '';
    el.innerHTML = `<div class="ck-bar ${tone}" role="progressbar" aria-valuemin="0" aria-valuemax="${u.free}" aria-valuenow="${Math.min(u.used, u.free)}"><span style="width:${pct}%"></span></div>
      <p class="sh-note">Google searches this month: ${u.used.toLocaleString()} of ${u.free.toLocaleString()} free${over > 0 ? `, ${over.toLocaleString()} over at $14 per 1,000` : ''}. Gym prices use them too; it resets on the 1st (UTC).</p>`;
  } catch {
    el.innerHTML = '';
  }
}

/**
 * Review quotes from a topic search, each with its site and month.
 * @param {{ site: string, when: string, tone: string, quote: string }[]} mentions
 * @returns {string}
 */
const saids = (mentions) => (mentions.length
  ? `<ul class="ck-saids">${mentions.map((m) => `<li class="ck-said tone-${esc(m.tone)}"><span class="ck-meta">${esc(siteName(m.site))}${m.when ? ` · ${esc(m.when)}` : ''}</span> <q>${esc(m.quote)}</q></li>`).join('')}</ul>`
  : '');

/**
 * Runs a topic search and shows what the reviews say.
 * @param {HTMLFormElement} f The search form.
 */
async function askReviews(f) {
  if (!view) return;
  const topic = /** @type {HTMLInputElement} */ (f.elements.namedItem('topic')).value.trim();
  const outEl = /** @type {HTMLElement} */ (f.querySelector('.ck-ask-out')), btn = /** @type {HTMLButtonElement} */ (f.querySelector('button'));
  if (!topic) return;
  const { text, reviews, place } = searchable(view);
  const useMaps = /** @type {HTMLInputElement | null} */ (f.elements.namedItem('maps'))?.checked && place;
  if (!text && !reviews.length && !useMaps) { outEl.innerHTML = '<p class="warn">Tick Google Maps to search this saved check.</p>'; return; }
  btn.disabled = true;
  outEl.innerHTML = `<p class="ck-busy">Reading the reviews for “${esc(topic)}”…</p>`;
  try {
    const res = await api.askReviews({ topic, url: view.url, text: text || undefined, place: useMaps ? place : undefined, reviews: reviews.map((r) => ({ rating: r.rating, text: r.text, when: r.when })) });
    const read = res.answer || res.mentions.length ? `<p>${esc(res.answer || 'No answer came back.')}</p>${saids(res.mentions)}` : '';
    const m = res.maps;
    // Google asks for Google Maps sources right after what they support, named and linked, and never translated.
    const maps = m ? `<div class="ck-maps"><h4 translate="no">Google Maps</h4><p>${esc(m.answer || 'No answer came back.')}</p>${saids(m.mentions)}${m.sources.length
      ? `<p class="sh-note">Sources: ${m.sources.map((x) => out(x.url, `${esc(x.title)} ↗`)).join(', ')} · <span translate="no">Google Maps</span></p>` : ''}</div>` : '';
    outEl.innerHTML = read + maps + (res.notes ?? []).map((n) => `<p class="warn">${esc(n)}</p>`).join('');
  } catch (e) {
    outEl.innerHTML = `<p class="warn">The search didn't run: ${esc(/** @type {Error} */ (e).message)}</p>`;
  } finally {
    btn.disabled = false;
    if (useMaps) showUsage();
  }
}

/**
 * How many reviews the check saw in the last 3, 6 and 12 months, as three
 * figures; empty on older checks that didn't count them.
 * @param {import('./staycheck.js').Summary} s
 * @returns {string}
 */
function agesView(s) {
  if (!s.ages) return '';
  const cell = (/** @type {number} */ n, /** @type {number} */ m) => `<div><b>${n}</b><span>last ${m} months</span></div>`;
  return `<div class="ck-ages" aria-label="Reviews seen">${cell(s.ages.m3, 3)}${cell(s.ages.m6, 6)}${cell(s.ages.m12, 12)}</div>`;
}

/**
 * The review summary: verdict, issues by severity, what guests like.
 * @param {import('./staycheck.js').Summary} s
 * @returns {string}
 */
function summaryView(s) {
  const issues = s.issues.map((i) => `<li class="ck-issue sev-${esc(i.severity)}"><div><span class="ck-sev">${SEV[i.severity] ?? ''}</span> <b>${esc(i.topic)}</b>${i.sites?.length ? ` · on ${esc(siteList(i.sites))}` : ''}${i.mentions ? ` · ${i.mentions} mention${i.mentions === 1 ? '' : 's'}` : ''}${i.latest ? ` · latest ${esc(i.latest)}` : ''}</div><div>${esc(i.detail)}</div>${i.quote ? `<q>${esc(i.quote)}</q>` : ''}</li>`).join('');
  return `<p class="ck-verdict">${esc(s.verdict)}</p>
    <p class="sh-note">${esc(basedOn(s))}</p>
    ${agesView(s)}
    ${issues ? `<h3>Possible issues</h3><ul class="ck-issues">${issues}</ul>` : '<p>No recurring problems in the reviews.</p>'}
    ${s.details?.length ? `<h3>What guests report</h3><dl class="ck-details">${s.details.map((d) => `<div class="tone-${esc(d.tone)}"><dt>${esc(d.topic)}</dt><dd>${esc(d.detail)}</dd></div>`).join('')}</dl>` : ''}
    ${s.positives.length ? `<h3>Guests like</h3><ul class="ck-likes">${s.positives.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}`;
}

/**
 * A small map of what's nearby: the stay in the middle, rings every five
 * minutes' walk, a dot per place (positions are straight-line, not streets).
 * @param {{lat: number, lng: number}} at
 * @param {Record<string, any[]>} nearby
 * @returns {string} SVG.
 */
function radar(at, nearby) {
  const R = 130, perMin = 80 / 1.3, all = KINDS.flatMap(([k]) => (nearby[k] ?? []).map((p) => ({ k, p })));
  const xy = (/** @type {{lat: number, lng: number}} */ p) => [
    (p.lng - at.lng) * Math.cos(at.lat * Math.PI / 180) * 111_320, (p.lat - at.lat) * 110_540,
  ];
  const far = Math.max(5 * perMin, ...all.map(({ p }) => Math.hypot(...xy(p.location ?? p))));
  const rings = [5, 10, 15, 20, 30].filter((m) => m * perMin <= far * 1.05);
  const scale = R / far;
  const dots = all.map(({ k, p }) => {
    const [x, y] = xy(p.location ?? p);
    return `<circle cx="${(x * scale).toFixed(1)}" cy="${(-y * scale).toFixed(1)}" r="5" fill="${KIND_COLOR[/** @type {'gym'} */ (k)]}"><title>${esc(p.name)} · ${p.minutes} min</title></circle>`;
  }).join('');
  return `<svg class="ck-radar" viewBox="-150 -150 300 300" role="img" aria-label="Map of places nearby">
    ${rings.map((m) => `<circle r="${(m * perMin * scale).toFixed(1)}" class="ring"/><text x="3" y="${(-m * perMin * scale + 11).toFixed(1)}" class="ringt">${m} min</text>`).join('')}
    ${dots}<circle r="7" class="home"/></svg>`;
}

/** Where a gym price came from, in words. */
const PASS_FROM = { review: 'a Google review', website: "the gym's website", google: "Google's info", web: 'a web search' };

/**
 * A gym's pass prices with where they came from, or '' when none were found.
 * @param {import('./staycheck.js').GymPass | undefined} pass
 * @returns {string}
 */
function passView(pass) {
  if (!pass) return '';
  const price = [pass.day && `Day pass ${esc(pass.day)}`, pass.week && `week pass ${esc(pass.week)}`].filter(Boolean).join(' · ');
  const when = pass.when ? ` from ${esc(pass.when)}` : '';
  return `<p class="ck-pass"><b>${price}</b> <span class="ck-meta">unverified, from ${PASS_FROM[pass.source]}${when}${pass.quote ? `: “${esc(pass.quote)}”` : ''}</span></p>`;
}

/**
 * One Google photo with its credit.
 * @param {{url: string, by?: string, byUrl?: string}} ph
 * @returns {string}
 */
function figure(ph) {
  return `<figure><img src="${esc(ph.url)}" alt="" decoding="async">${ph.by ? `<figcaption>${out(ph.byUrl, esc(ph.by))}</figcaption>` : ''}</figure>`;
}

/**
 * Loads a gym's remaining photos into its strip, only when its button is pressed
 * (each is a billed Google call), and keeps them in the view so a redraw shows them.
 * @param {HTMLButtonElement} btn The gym's "Load more photos" button.
 */
async function loadMorePhotos(btn) {
  const gym = (view?.nearby?.gym ?? []).find((/** @type {any} */ g) => (g.id ?? g.name) === btn.dataset.gym);
  const strip = /** @type {HTMLElement | null | undefined} */ (btn.closest('details')?.querySelector('.ck-photos'));
  if (!gym?.morePhotos?.length || !strip) return;
  btn.disabled = true;
  btn.textContent = 'Loading photos…';
  try {
    const { photos } = await api.gymPhotos(gym.morePhotos.map((/** @type {any} */ ph) => ph.name));
    const added = photos.flatMap((got) => {
      const ref = gym.morePhotos.find((/** @type {any} */ ph) => ph.name === got.name);
      return ref ? [{ url: got.url, by: ref.by, byUrl: ref.byUrl }] : [];
    });
    if (!added.length) throw new Error('Google sent no photos');
    gym.photos = [...(gym.photos ?? []), ...added];
    delete gym.morePhotos;
    const first = strip.children.length;
    strip.insertAdjacentHTML('beforeend', added.map(figure).join(''));
    btn.remove();
    // Bring the first new photo into view so it's plain where they went.
    const next = /** @type {HTMLElement | undefined} */ (strip.children[first]);
    if (next) strip.scrollTo({ left: next.offsetLeft - strip.offsetLeft, behavior: 'smooth' });
  } catch (e) {
    btn.disabled = false;
    btn.textContent = `Couldn't load photos (${/** @type {Error} */ (e).message}). Try again`;
  }
}

/**
 * One gym: a row that opens to its pass prices and Google photos.
 * @param {any} p
 * @param {string} label Its pin on the map.
 * @param {string} spot Its `data-spot` attribute (where its pin is).
 * @returns {string}
 */
function gymRow(p, label, spot) {
  const photos = (p.photos ?? []).map(figure).join(''), more = p.morePhotos?.length ?? 0;
  const head = `<span class="ck-pin">${label}</span> ${esc(p.name)} <span class="ck-meta">${travelText(p)} · ${stars(p.rating, p.count)}${p.pass ? ' · pass price' : ''}</span>`;
  const why = !p.pass && p.passWhy ? `<p class="ck-meta">No pass price found. ${esc(p.passWhy)}</p>` : '';
  if (!photos && !more && !p.pass && !why) return `<li class="ck-gym"${spot}>${head} ${out(p.url, '↗')}</li>`;
  return `<li class="ck-gym"${spot}><details><summary>${head}</summary>${passView(p.pass)}${why}${photos || more ? `<div class="ck-strip"><button type="button" class="ck-scroll" data-dir="-1" aria-label="Earlier photos">‹</button><div class="ck-photos">${photos}</div><button type="button" class="ck-scroll" data-dir="1" aria-label="More photos">›</button></div>` : ''}<p>${more ? `<button type="button" class="btn ck-more" data-gym="${esc(p.id ?? p.name)}">Load ${more} more photo${more > 1 ? 's' : ''}</button> ` : ''}${out(p.url, 'Open on Google Maps ↗')}</p></details></li>`;
}

/**
 * Gyms and restaurants nearby, on a Google map with matching pins.
 * Falls back to the plain radar drawing when the map image can't load.
 * @param {View} v
 * @returns {string}
 */
function nearbyView(v) {
  if (!v.nearby || !v.location) return '';
  const view = mapView(v.location, v.nearby);
  const lists = KINDS.map(([k, head]) => {
    const labels = MAP_LABELS[k];
    /** Where a row's pin sits on the map, for the hover highlight. */
    const spotOf = (/** @type {any} */ p, /** @type {number} */ i) => {
      if (!labels[i]) return '';
      const { x, y } = mapSpot(view, p.location ?? p);
      return ` data-spot="${(x * 100).toFixed(2)},${(y * 100).toFixed(2)}" data-label="${labels[i]}"`;
    };
    const rows = (v.nearby?.[k] ?? []).map((p, i) => (k === 'gym' ? gymRow(p, labels[i] ?? '', spotOf(p, i)) : `<li${spotOf(p, i)}><span class="ck-pin">${labels[i] ?? ''}</span> ${out(p.url, esc(p.name))} <span class="ck-meta">${k === 'food' ? `${p.minutes} min walk` : travelText(p)} · ${stars(p.rating, p.count)}</span></li>`)).join('');
    return `<div class="ck-kind ck-${k}"><h3><span class="ck-dot" style="background:${KIND_COLOR[/** @type {'gym'} */ (k)]}"></span>${head}</h3>${rows ? `<ol>${rows}</ol>` : '<p class="sh-note">None found nearby.</p>'}</div>`;
  }).join('');
  const where = v.location.source === 'listing' ? ' The map spot is the listing\'s own, which can be a few hundred metres off.' : '';
  const routed = KINDS.some(([k]) => (v.nearby?.[k] ?? []).some((p) => p.walk));
  const gyms = v.nearby.gym ?? [];
  const photoNote = v.saved && gyms.length && !gyms.some((p) => p.photos) ? ' Run the check again to see gym photos.' : '';
  return `<section class="ck-card"><h2>Nearby</h2><div class="ck-near">
      <div class="ck-mapbox"><img class="ck-map" src="${esc(mapSrc(v.location, v.nearby, view))}" alt="Map of the stay (S) and the places nearby" width="640" height="400"><span class="ck-hl" hidden><span class="ck-hl-pin"></span></span><template>${radar(v.location, v.nearby)}</template></div>
      <div class="ck-lists">${lists}</div></div>
    <p class="sh-note">${routed ? 'Gym times follow Google\'s walking and driving routes (driving without traffic); restaurant times are rough, straight line plus a third.' : 'Walking times are rough: straight line plus a third.'}${where}${photoNote}</p></section>`;
}

/**
 * Shows a big pin over a place's spot on the map, or hides it.
 * @param {HTMLElement | null} row A list row with `data-spot`, or null to hide.
 */
function highlight(row) {
  const hl = /** @type {HTMLElement | null} */ (document.querySelector('.ck-hl'));
  if (!hl) return;
  const [x, y] = (row?.dataset.spot ?? '').split(',').map(Number);
  if (!row || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) { hl.hidden = true; return; }
  hl.style.left = `${x}%`;
  hl.style.top = `${y}%`;
  hl.dataset.kind = row.closest('.ck-kind')?.className.match(/ck-(gym|food)\b/)?.[1] ?? '';
  /** @type {HTMLElement} */ (hl.firstElementChild).textContent = row.dataset.label ?? '';
  hl.hidden = false;
}

/**
 * Starts loading every gym photo now, so opening a gym shows them at once,
 * and swaps a map that fails to load for the radar drawing.
 */
function afterRender() {
  for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (document.querySelectorAll('.ck-photos img'))) new Image().src = img.src;
  const map = /** @type {HTMLImageElement | null} */ (document.querySelector('.ck-map'));
  map?.addEventListener('error', () => {
    const box = map.parentElement, tpl = box?.querySelector('template');
    if (box && tpl) box.replaceChildren(tpl.content.cloneNode(true));
  }, { once: true });
}

/** Draws the answer (or saved check). */
function render() {
  const v = view;
  if (!v) return;
  const notes = (v.notes ?? []).map((n) => `<p class="warn ovl">${esc(n)}</p>`).join('');
  const reviews = v.google?.reviews?.length
    ? `<details class="ck-card"><summary>Google's ${v.google.reviews.length} newest reviews</summary><ul class="ck-revs">${v.google.reviews.map((/** @type {any} */ r) => `<li><span class="ck-meta">${esc(r.when.slice(0, 10))} · ${r.rating}★</span> ${esc(r.text)}</li>`).join('')}</ul></details>`
    : '';
  $('#ck-out').innerHTML = `${notes}
    <section class="ck-card"><h2>${esc(v.name || 'This stay')}</h2>${v.saved ? `<p class="sh-note">Saved check from ${esc(v.saved)}. Run it again for fresh reviews.</p>` : ''}${matchView(v)}</section>
    ${v.summary || searchable(v).label ? `<section class="ck-card"><h2>Reviews</h2>${v.summary ? summaryView(v.summary) : ''}${searchView(v)}</section>` : ''}
    ${nearbyView(v)}${reviews}`;
  afterRender();
  showUsage();
  $('#ck-save').hidden = !!v.saved;
}

/**
 * The answer shown, as a check to save on a stay.
 * @returns {StayCheck | undefined}
 */
function toCheck() {
  if (!view) return undefined;
  const g = view.google, d = new Date();
  return normCheck({
    at: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    name: view.name, url: view.url, months: view.months, location: view.location, summary: view.summary, nearby: view.nearby,
    ...(g && { google: { id: g.id, name: g.name, rating: g.rating, count: g.count, url: g.url } }),
  });
}

/**
 * A saved check as a view.
 * @param {StayCheck} c
 * @returns {View}
 */
const fromCheck = (c) => ({ ...c, saved: c.at, nearby: c.nearby ?? null, summary: c.summary ?? null });

/** Plans for the save picker, and the open one's stays. */
let plans = /** @type {import('./api.js').PlanRecord[]} */ ([]);

/**
 * Fills the stay picker for a plan.
 * @param {string} planId
 * @param {string | null} [itemId] Stay to select.
 * @returns {Promise<import('./model.js').PlanDoc>}
 */
async function loadStays(planId, itemId) {
  const doc = normalize((await api.getPlan(planId)).body);
  const stays = doc.items.filter((it) => it.kind === 'item' && it.type === 'stay');
  $('#ck-item').innerHTML = stays.length
    ? stays.map((it) => `<option value="${esc(it.id)}"${it.id === itemId ? ' selected' : ''}>${esc(it.name)}${it.check ? ' (checked)' : ''}</option>`).join('')
    : '<option value="">No stays in this plan</option>';
  return doc;
}

/** Saves the answer onto the chosen stay, and tells an open Span tab. */
async function save() {
  const planId = /** @type {HTMLSelectElement} */ ($('#ck-plan')).value, itemId = /** @type {HTMLSelectElement} */ ($('#ck-item')).value;
  const msg = $('#ck-save-msg'), check = toCheck();
  if (!planId || !itemId || !check) { msg.textContent = 'Pick a plan and a stay first.'; return; }
  try {
    const doc = normalize((await api.getPlan(planId)).body), it = byId(doc, itemId);
    if (!it) throw new Error('that stay is gone');
    it.check = check;
    if (check.url && !it.links.includes(check.url) && it.links.length < MAX_LINKS) it.links.push(check.url);
    await api.updatePlan(planId, { body: doc });
    new BroadcastChannel('span').postMessage({ plan: planId, item: itemId });
    msg.textContent = `Saved on ${it.name}.`;
  } catch (e) {
    msg.textContent = `Not saved: ${/** @type {Error} */ (e).message}`;
  }
}

/** Sets up the save picker, starting from the stay in the address if any. */
async function setupSave() {
  const planId = query.get('plan'), itemId = query.get('item');
  try {
    plans = await api.listPlans();
  } catch { return; }
  const pick = plans.find((p) => p.id === planId) ? planId : plans[0]?.id;
  $('#ck-plan').innerHTML = plans.map((p) => `<option value="${esc(p.id)}"${p.id === pick ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  if (!pick) return;
  const doc = await loadStays(pick, itemId);
  const it = itemId ? byId(doc, itemId) : undefined;
  if (!it) return;
  // Start from the stay: its listing link and name, and its saved check.
  const listing = it.links.find((u) => fromLink(u).site) ?? '';
  if (!field('url').value) field('url').value = it.check?.url ?? listing;
  if (!field('name').value) field('name').value = it.check?.name || it.name;
  if (field('url').value) guessFrom(field('url').value);
  if (it.check && !view) {
    view = fromCheck(it.check);
    render();
  }
}

/** Takes in what the bookmarklet sent, then runs the check. */
async function takeImport() {
  const m = /^#import=([\w-]+)$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const d = await decodeImport(m[1]);
    for (const k of /** @type {const} */ (['url', 'name', 'text'])) if (typeof d[k] === 'string') field(k).value = d[k];
    extra = {
      ...(typeof d.ld === 'string' && d.ld && { ld: d.ld }),
      ...(Number.isFinite(d.lat) && Number.isFinite(d.lng) && { lat: d.lat, lng: d.lng }),
    };
    guessFrom(field('url').value);
    const src = $('#ck-src');
    src.hidden = false;
    src.textContent = `Read from the listing page: ${Math.round((d.text?.length ?? 0) / 1000)}k characters of text${extra.lat !== undefined ? ', with its map spot' : ', no map spot'}.`;
    await run();
    return true;
  } catch (e) {
    $('#ck-out').innerHTML = `<p class="warn gap">Couldn't read what the bookmark sent (${esc(/** @type {Error} */ (e).message)}). Try it again on the listing page.</p>`;
    return true;
  }
}

form.addEventListener('submit', (e) => { e.preventDefault(); run(); });
field('url').addEventListener('change', () => {
  // A new listing: forget what the bookmarklet read from the old one.
  extra = {};
  $('#ck-src').hidden = true;
  guessFrom(field('url').value);
});
// Hovering (or focusing) a place in the lists makes its pin stand out on the map.
for (const type of ['mouseover', 'focusin']) {
  $('#ck-out').addEventListener(type, (e) => highlight(/** @type {HTMLElement} */ (e.target).closest('.ck-kind [data-spot]')));
}
$('#ck-out').addEventListener('mouseleave', () => highlight(null));
$('#ck-out').addEventListener('click', (e) => {
  // The arrows beside a gym's photos scroll the strip most of a width at a time.
  const arrow = /** @type {HTMLElement} */ (e.target).closest('.ck-scroll');
  const strip = arrow?.parentElement?.querySelector('.ck-photos');
  if (arrow && strip) { strip.scrollBy({ left: Number(/** @type {HTMLElement} */ (arrow).dataset.dir) * strip.clientWidth * 0.8, behavior: 'smooth' }); return; }
  const more = /** @type {HTMLElement} */ (e.target).closest('.ck-more');
  if (more) { loadMorePhotos(/** @type {HTMLButtonElement} */ (more)); return; }
  const b = /** @type {HTMLElement} */ (e.target).closest('[data-place]');
  if (b) run(/** @type {HTMLElement} */ (b).dataset.place || null);
});
$('#ck-out').addEventListener('submit', (e) => {
  const f = /** @type {HTMLElement} */ (e.target).closest('.ck-ask');
  if (f) { e.preventDefault(); askReviews(/** @type {HTMLFormElement} */ (f)); }
});
$('#ck-plan').addEventListener('change', (e) => loadStays(/** @type {HTMLSelectElement} */ (e.target).value));
$('#ck-save-btn').addEventListener('click', save);

const code = bookmarklet(location.origin);
$('#ck-bm-link').setAttribute('href', code);
$('#ck-bm-link').addEventListener('click', (e) => { e.preventDefault(); $('#ck-bm-msg').textContent = 'Drag it to your bookmarks bar instead of clicking it here.'; });
$('#ck-bm-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(code);
    $('#ck-bm-msg').textContent = 'Copied.';
  } catch {
    $('#ck-bm-msg').textContent = 'Couldn\'t copy. Long-press Span import and copy its link instead.';
  }
});

await Promise.allSettled([setupSave(), takeImport()]);
