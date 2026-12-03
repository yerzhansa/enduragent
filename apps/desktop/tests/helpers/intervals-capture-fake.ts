import { join } from "node:path";
import { runReferenceCapture } from "@enduragent/coach/capture";
import type { CoachStoreWriterContext } from "@enduragent/coach/runtime";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";

const ATHLETE_ID = "synthetic-athlete";
const API_KEY = "synthetic-api-key-capture";

export interface UpstreamRide {
  readonly id: string;
  readonly date: string;
  readonly name: string;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function activity(ride: UpstreamRide) {
  return {
    id: ride.id,
    name: ride.name,
    type: "Ride",
    start_date: `${ride.date}T06:00:00Z`,
    start_date_local: `${ride.date}T06:00:00`,
    moving_time: 3_600,
    elapsed_time: 3_700,
    distance: 30_000,
    source: "MANUAL",
    file_type: null,
  };
}

export function createIntervalsCaptureFake(
  home: string,
  options: { readonly apiKey?: string } = {},
) {
  const state = {
    rides: [] as UpstreamRide[],
    /** Requests that reached this fake intervals.icu. */
    requests: 0,
    /** When set, the next request gets a 429 with this Retry-After value. */
    nextRetryAfter: null as (() => string) | null,
  };
  let captures = 0;
  let previous: string | undefined;
  let monotonic = 0;
  const fetch: typeof globalThis.fetch = async (input) => {
    state.requests += 1;
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (state.nextRetryAfter !== null) {
      const retryAfter = state.nextRetryAfter();
      state.nextRetryAfter = null;
      return new Response(JSON.stringify({ status: 429, error: "Too Many Requests" }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": retryAfter },
      });
    }
    if (url.pathname === `/api/v1/athlete/${ATHLETE_ID}`) {
      return json({
        sportSettings: [
          { id: 7, athlete_id: ATHLETE_ID, types: ["Ride"], ftp: 250, power_zones: [125, 200] },
        ],
      });
    }
    if (url.pathname.endsWith("/activities")) {
      const oldest = url.searchParams.get("oldest") ?? "";
      const newest = url.searchParams.get("newest") ?? "";
      return json(
        state.rides.filter((ride) => ride.date >= oldest && ride.date <= newest).map(activity),
      );
    }
    if (url.pathname.endsWith("/wellness")) return json([]);
    const single = /^\/api\/v1\/activity\/([^/]+)$/u.exec(url.pathname)?.[1];
    if (single !== undefined) {
      const id = decodeURIComponent(single);
      const ride = state.rides.find((candidate) => candidate.id === id);
      if (ride !== undefined) return json(activity(ride));
      return new Response(JSON.stringify({ status: 404, error: `Activity ${id} not found` }), {
        status: 404,
        headers: { "content-type": "application/json;charset=utf-8" },
      });
    }
    return json({ status: 404, error: "Not Found" }, 404);
  };
  return {
    state,
    async capture(store: SqlStore & MigratorStore, today: string): Promise<void> {
      captures += 1;
      const captureId = `12345678-1234-4123-8123-${String(captures).padStart(12, "0")}`;
      await runReferenceCapture(
        {
          env: {},
          writerContext: {
            home: {
              root: home,
              storeDir: join(home, "store"),
              archiveDir: join(home, "archive"),
              configDir: join(home, "config"),
            },
            store,
            listener: {} as CoachStoreWriterContext["listener"],
          },
          apiKey: options.apiKey ?? API_KEY,
          athleteId: ATHLETE_ID,
          calendarTimeZone: "UTC",
          reviewedOn: today,
          reason: previous === undefined ? "initial" : "provider-refresh",
          ...(previous === undefined ? {} : { replacesCaptureId: previous }),
          baseFetch: fetch,
        },
        {
          wallClock: () => new Date(`${today}T12:00:00.000Z`),
          uuid: () => captureId,
          monotonicNow: () => (monotonic += 250),
          sleep: async () => {},
        },
      );
      previous = captureId;
    },
  };
}
