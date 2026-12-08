/**
 * Gemini relay: a Durable Object pinned to the US that makes the Gemini API
 * calls for the stay check. A Worker runs in the Cloudflare data center
 * nearest the visitor, and Gemini refuses some of those regions ("User
 * location is not supported", for example from Hong Kong). The relay always
 * runs in the US, so Google sees a US caller wherever the visitor is.
 *
 * @module
 */

import { DurableObject } from "cloudflare:workers";
import { callGemini, groundedSearches, usageMonth, type RelayAnswer } from "./staycheck";

/**
 * The Durable Object that sends Gemini requests from the US (one shared
 * instance). Since every call passes through it, it also counts the Google
 * searches grounded calls use each month, for the usage bar.
 */
export class GeminiRelay extends DurableObject<Env> {
  /**
   * Calls Gemini's `generateContent` with the Worker's key, and adds any
   * Google searches it used to this month's count.
   *
   * @param model - Model id, already URL-encoded.
   * @param body - The request body as JSON text.
   * @returns Google's status and response body.
   */
  async generate(model: string, body: string): Promise<RelayAnswer> {
    const answer = await callGemini(this.env.GEMINI_API_KEY ?? "", model, body);
    const used = groundedSearches(body, answer);
    if (used) {
      const key = `searches:${usageMonth()}`;
      await this.ctx.storage.put(key, ((await this.ctx.storage.get<number>(key)) ?? 0) + used);
    }
    return answer;
  }

  /**
   * Google searches counted in a month.
   *
   * @param month - `YYYY-MM` (UTC).
   * @returns The count, 0 when none.
   */
  async searches(month: string): Promise<number> {
    return (await this.ctx.storage.get<number>(`searches:${month}`)) ?? 0;
  }
}
