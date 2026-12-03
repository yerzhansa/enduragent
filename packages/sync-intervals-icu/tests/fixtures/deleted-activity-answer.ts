import type { HttpResponse } from "@enduragent/kernel/ports";

/**
 * What GET /api/v1/activity/{id} answered for an activity deleted a moment before, observed live
 * on a test athlete, with a synthetic id of the same length in place of the real one. The same
 * status, content type and body shape came back with `?intervals=true`, and for an id that never
 * existed.
 */
export function deletedActivityAnswer(externalId: string): HttpResponse {
  return {
    status: 404,
    headers: { "content-type": "application/json;charset=utf-8" },
    body: new TextEncoder().encode(
      JSON.stringify({ status: 404, error: `Activity ${externalId} not found` }),
    ),
  };
}
