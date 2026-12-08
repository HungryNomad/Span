// @ts-check
/**
 * Thin client for the Worker's `/api/plans` endpoints.
 *
 * @module
 */

/**
 * A stored plan as the API returns it.
 * @typedef {{id: string, name: string, updated_at: number, created_at?: number, body?: unknown}} PlanRecord
 */

/**
 * Calls the API and decodes JSON.
 * @param {string} method HTTP method.
 * @param {string} path Path under `/api`, e.g. `/plans`.
 * @param {unknown} [body] JSON body.
 * @param {RequestInit} [init] Extra fetch options (e.g. `keepalive`).
 * @returns {Promise<any>} Parsed JSON, or null for 204.
 * @throws {Error} With the server's message when the response isn't OK.
 */
async function call(method, path, body, init = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...init,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

/**
 * Lists plans, newest first.
 * @returns {Promise<PlanRecord[]>}
 */
export const listPlans = () => call('GET', '/plans');

/**
 * Loads one plan with its body.
 * @param {string} id
 * @returns {Promise<PlanRecord>}
 */
export const getPlan = (id) => call('GET', `/plans/${encodeURIComponent(id)}`);

/**
 * Creates a plan.
 * @param {string} name
 * @param {object} body Plan document.
 * @returns {Promise<PlanRecord>}
 */
export const createPlan = (name, body) => call('POST', '/plans', { name, body });

/**
 * Updates a plan's name and/or body.
 * @param {string} id
 * @param {{name?: string, body?: object}} patch
 * @param {boolean} [keepalive] Let the request outlive the page (for saves on close).
 * @returns {Promise<PlanRecord>}
 */
export const updatePlan = (id, patch, keepalive = false) =>
  call('PUT', `/plans/${encodeURIComponent(id)}`, patch, { keepalive });

/**
 * Deletes a plan.
 * @param {string} id
 * @returns {Promise<null>}
 */
export const deletePlan = (id) => call('DELETE', `/plans/${encodeURIComponent(id)}`);

/**
 * URL of a stored picture.
 * @param {string} id Image id (a UUID).
 * @param {boolean} [thumb] The small version.
 * @returns {string}
 */
export const imageUrl = (id, thumb = false) => `/api/images/${encodeURIComponent(id)}${thumb ? '/thumb' : ''}`;

/**
 * Uploads a picture (full size and thumbnail, already resized).
 * @param {Blob} full
 * @param {Blob} thumb
 * @returns {Promise<{id: string}>}
 * @throws {Error} With the server's message when the upload fails.
 */
export async function uploadImage(full, thumb) {
  const form = new FormData();
  form.append('full', full);
  form.append('thumb', thumb);
  const res = await fetch('/api/images', { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

/**
 * Deletes a stored picture.
 * @param {string} id
 * @returns {Promise<null>}
 */
export const deleteImage = (id) => call('DELETE', `/images/${encodeURIComponent(id)}`);

/**
 * Runs the stay checker on a listing: Google match, review summary, nearby places.
 * @param {object} input What was read off the listing (`url`, `name`, `area`, `text`, `ld`, `lat`, `lng`, `placeId`, `months`).
 * @returns {Promise<any>} The checker's answer (see `src/staycheck.ts`).
 */
export const checkStay = (input) => call('POST', '/check', input);

/**
 * Searches a check's reviews for one topic.
 * @param {{ topic: string, url?: string, text?: string, reviews?: object[], place?: object }} body
 * @returns {Promise<{ answer: string, mentions: Mention[], maps: { answer: string, mentions: Mention[], sources: { title: string, url: string }[] } | null, notes?: string[] }>}
 * @typedef {{ site: string, when: string, tone: string, quote: string }} Mention
 */
export const askReviews = (body) => call('POST', '/check/ask', body);

/**
 * Google searches Gemini has made this month (gym prices and Google Maps), against the free allowance.
 * @returns {Promise<{ month: string, used: number | null, free: number }>}
 */
export const checkUsage = () => call('GET', '/check/usage');

/**
 * Loads image addresses for a gym's remaining Google photos (billed per photo, so only on request).
 * @param {string[]} names Google photo resource names from the check's `morePhotos`.
 * @returns {Promise<{photos: {name: string, url: string}[]}>}
 */
export const gymPhotos = (names) => call('POST', '/check/photos', { names });
