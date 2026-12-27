import { Buffer } from "node:buffer";
import type { IntervalsClient } from "intervals-icu-api";
import type { ArchiveManager, ArchiveWriteResult } from "@enduragent/kernel/archive";
import { REFERENCE_CAPTURE_STREAM_TYPES } from "@enduragent/kernel/reference/capture";
import { MAX_JSON_BYTES } from "@enduragent/sync-intervals-icu";
import { MAX_RIDE_FILE_BYTES } from "./ride-file-parse.js";

export type RideFileAnswer =
  | { readonly kind: "file"; readonly bytes: Uint8Array }
  | { readonly kind: "too-large" }
  | { readonly kind: "none" };

export type RideStreamsAnswer =
  | {
      readonly kind: "streams";
      readonly payload: unknown;
      readonly archive: Pick<ArchiveWriteResult, "address" | "relPath">;
    }
  | { readonly kind: "none" };

export interface RideFilePort {
  read(providerActivityId: string): Promise<RideFileAnswer>;
  streams(providerActivityId: string, startS: number): Promise<RideStreamsAnswer>;
}

export type RideIntervalsAnswer =
  | { readonly kind: "intervals"; readonly payload: unknown }
  | { readonly kind: "none" };

export interface RideIntervalsPort {
  intervals(providerActivityId: string): Promise<RideIntervalsAnswer>;
}

const NO_CREDENTIALS = (): Promise<never> =>
  Promise.reject(new Error("Intervals credentials are required."));

export const NO_RIDE_FILE: RideFilePort = { read: NO_CREDENTIALS, streams: NO_CREDENTIALS };

async function bounded(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array | null> {
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) return Buffer.concat(chunks, total);
    total += next.value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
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

const BODILESS_ERRORS = [
  { onResponse: ({ response }: { response: Response }) => bodilessError(response) },
];

export function createIcuRideIntervalsPort(
  readClient: () => IntervalsClient | null,
): RideIntervalsPort {
  return Object.freeze({
    async intervals(providerActivityId: string): Promise<RideIntervalsAnswer> {
      const client = readClient();
      if (client === null) throw new Error("Intervals credentials are required.");
      const { response } = await client.raw.GET("/api/v1/activity/{id}/intervals", {
        params: { path: { id: providerActivityId } },
        parseAs: "stream",
        middleware: BODILESS_ERRORS,
      });
      if (response.status === 404) return { kind: "none" };
      if (!response.ok) {
        throw new Error("Intervals activity intervals request failed.", {
          cause: response.status,
        });
      }
      const bytes = await bounded(response.body, MAX_JSON_BYTES);
      if (bytes === null) throw new Error("Intervals activity intervals are too large.");
      const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      return { kind: "intervals", payload };
    },
  });
}

export function createIcuRideFilePort(
  readClient: () => IntervalsClient | null,
  archive: Pick<ArchiveManager, "writeSnapshot">,
): RideFilePort {
  const requiredClient = (): IntervalsClient => {
    const client = readClient();
    if (client === null) throw new Error("Intervals credentials are required.");
    return client;
  };
  return Object.freeze({
    async read(providerActivityId: string): Promise<RideFileAnswer> {
      const { response } = await requiredClient().raw.GET("/api/v1/activity/{id}/file", {
        params: { path: { id: providerActivityId } },
        parseAs: "stream",
        middleware: BODILESS_ERRORS,
      });
      if (response.status === 404) return { kind: "none" };
      if (!response.ok) {
        throw new Error("Intervals activity file request failed.", { cause: response.status });
      }
      const bytes = await bounded(response.body, MAX_RIDE_FILE_BYTES);
      return bytes === null ? { kind: "too-large" } : { kind: "file", bytes };
    },
    async streams(providerActivityId: string, startS: number): Promise<RideStreamsAnswer> {
      const { response } = await requiredClient().raw.GET("/api/v1/activity/{id}/streams{ext}", {
        params: {
          path: { id: providerActivityId, ext: ".json" },
          query: { types: [...REFERENCE_CAPTURE_STREAM_TYPES], includeDefaults: false },
        },
        parseAs: "stream",
        middleware: BODILESS_ERRORS,
      });
      if (response.status === 404) return { kind: "none" };
      if (!response.ok) {
        throw new Error("Intervals activity streams request failed.", { cause: response.status });
      }
      const bytes = await bounded(response.body, MAX_JSON_BYTES);
      if (bytes === null) throw new Error("Intervals activity streams are too large.");
      const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      const written = await archive.writeSnapshot(payload, { epochSeconds: startS });
      return {
        kind: "streams",
        payload,
        archive: { address: written.address, relPath: written.relPath },
      };
    },
  });
}
