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
import { callGemini, type RelayAnswer } from "./staycheck";

/** The Durable Object that sends Gemini requests from the US (one shared instance). */
export class GeminiRelay extends DurableObject<Env> {
  /**
   * Calls Gemini's `generateContent` with the Worker's key.
   *
   * @param model - Model id, already URL-encoded.
   * @param body - The request body as JSON text.
   * @returns Google's status and response body.
   */
  async generate(model: string, body: string): Promise<RelayAnswer> {
    return callGemini(this.env.GEMINI_API_KEY ?? "", model, body);
  }
}
