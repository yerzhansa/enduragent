import type { HttpResponse } from "@enduragent/kernel/ports";

export function observedDeletedActivityAnswer(externalId: string): HttpResponse {
  return {
    status: 404,
    headers: { "content-type": "application/json;charset=utf-8" },
    body: new TextEncoder().encode(
      JSON.stringify({ status: 404, error: `Activity ${externalId} not found` }),
    ),
  };
}
