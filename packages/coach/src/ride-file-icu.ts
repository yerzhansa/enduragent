import { Buffer } from "node:buffer";
import type { IntervalsClient } from "intervals-icu-api";
import { MAX_RIDE_FILE_BYTES } from "./ride-file-parse.js";

export type RideFileAnswer =
  | { readonly kind: "file"; readonly bytes: Uint8Array }
  | { readonly kind: "too-large" }
  | { readonly kind: "none" };

export interface RideFilePort {
  read(providerActivityId: string): Promise<RideFileAnswer>;
}

export const NO_RIDE_FILE: RideFilePort = {
  read: () => Promise.reject(new Error("Intervals credentials are required.")),
};

async function boundedFile(body: ReadableStream<Uint8Array> | null): Promise<RideFileAnswer> {
  if (body === null) return { kind: "file", bytes: new Uint8Array(0) };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) return { kind: "file", bytes: Buffer.concat(chunks, total) };
    total += next.value.byteLength;
    if (total > MAX_RIDE_FILE_BYTES) {
      await reader.cancel();
      return { kind: "too-large" };
    }
    chunks.push(next.value);
  }
}

async function bodilessError(response: Response): Promise<Response> {
  if (response.ok) return response;
  await response.body?.cancel();
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export function createIcuRideFilePort(readClient: () => IntervalsClient | null): RideFilePort {
  return Object.freeze({
    async read(providerActivityId: string): Promise<RideFileAnswer> {
      const client = readClient();
      if (client === null) throw new Error("Intervals credentials are required.");
      const { response } = await client.raw.GET("/api/v1/activity/{id}/file", {
        params: { path: { id: providerActivityId } },
        parseAs: "stream",
        middleware: [{ onResponse: ({ response: answer }) => bodilessError(answer) }],
      });
      if (response.status === 404) return { kind: "none" };
      if (!response.ok) {
        throw new Error("Intervals activity file request failed.", { cause: response.status });
      }
      return boundedFile(response.body);
    },
  });
}
