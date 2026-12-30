import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  canonicalPick,
  type Candidate,
  type ConcernValue,
} from "../../src/ingest/canonical-pick.js";

const DAY_S = 86_400;
const FIRST_DAY_S = Date.parse("1998-05-01T00:00:00Z") / 1_000;
const RANK = { fit: 400, platform: 300, tcx: 200, gpx: 100 } as const;

type Source =
  | { readonly kind: "fit"; readonly localTime: boolean; readonly power: boolean }
  | { readonly kind: "platform" | "tcx" | "gpx" };

interface Ride {
  readonly startS: number;
  readonly offsetS: number;
}

function dayOf(epochS: number): number {
  return Number(new Date(epochS * 1_000).toISOString().slice(0, 10).replaceAll("-", ""));
}

function knowsTheDay(source: Source): boolean {
  return source.kind === "platform" || (source.kind === "fit" && source.localTime);
}

function candidateOf(source: Source, index: number, ride: Ride): Candidate {
  const digest = index.toString(16).padStart(64, "0");
  const seconds = [ride.startS, ride.startS + 1];
  const concerns: Record<string, ConcernValue> = {
    "session.sport": "cycling",
    "session.start_utc": ride.startS,
    "session.local_date_key": dayOf(ride.startS + (knowsTheDay(source) ? ride.offsetS : 0)),
    "session.elapsed_s": 3_600 + index,
    "session.is_transition": false,
    "stream:time": { timestamps: seconds, values: seconds },
    ...(source.kind === "fit" && source.localTime ? { "session.tz_offset_s": ride.offsetS } : {}),
    ...(source.kind === "fit" && source.power
      ? { "stream:power": { timestamps: seconds, values: [200, 210] } }
      : {}),
  };
  const shared = { workoutOrdinal: 0, sessionOrdinal: 0, rank: RANK[source.kind], concerns };
  return source.kind === "platform"
    ? {
        ...shared,
        id: `platform_api:${digest}:0:0`,
        origin: {
          kind: "platform",
          source: "intervals-icu",
          sourceRecordId: digest,
          persistedQualityRank: 300,
        },
      }
    : {
        ...shared,
        id: `${source.kind}:${digest}:0:0`,
        origin: { kind: "file", format: source.kind, rawSha256: digest },
      };
}

function pick(sources: readonly Source[], ride: Ride) {
  const candidates = sources.map((source, index) => candidateOf(source, index, ride));
  const picked = canonicalPick({
    id: "ride",
    candidates,
    fitSerialByCandidateId: Object.fromEntries(
      candidates.flatMap(({ id }) => (id.startsWith("fit:") ? [[id, null]] : [])),
    ),
  });
  const winner = (concern: string) => picked.winners.find((entry) => entry.concern === concern);
  return { picked, candidates, winner };
}

const source: fc.Arbitrary<Source> = fc.oneof(
  fc.record({
    kind: fc.constant("fit" as const),
    localTime: fc.boolean(),
    power: fc.boolean(),
  }),
  fc.constantFrom<Source>({ kind: "platform" }, { kind: "tcx" }, { kind: "gpx" }),
);

const ride: fc.Arbitrary<Ride> = fc
  .record({
    day: fc.integer({ min: 0, max: 60 }),
    second: fc.integer({ min: 0, max: DAY_S - 1 }),
    quarterHours: fc.integer({ min: -48, max: 56 }),
  })
  .map(({ day, second, quarterHours }) => ({
    startS: FIRST_DAY_S + day * DAY_S + second,
    offsetS: quarterHours * 900,
  }));

const sources = fc.array(source, { minLength: 1, maxLength: 5 });

describe("the day of a ride that several sources describe", () => {
  it("is the day the athlete rode it when any source knows it, whatever the others guess", () => {
    fc.assert(
      fc.property(sources, ride, (described, ridden) => {
        const { picked, winner } = pick(described, ridden);
        const known = described.some(knowsTheDay);

        expect(winner("session.local_date_key")?.value).toBe(
          dayOf(ridden.startS + (known ? ridden.offsetS : 0)),
        );
        expect(picked.materialization).toEqual({ status: "ready" });
      }),
      { numRuns: 1_000 },
    );
  });

  it("does not depend on the order in which the sources landed", () => {
    fc.assert(
      fc.property(
        sources.chain((described) =>
          fc.tuple(
            fc.constant(described),
            fc.shuffledSubarray(
              described.map((_, index) => index),
              { minLength: described.length },
            ),
          ),
        ),
        ride,
        ([described, order], ridden) => {
          const { candidates, picked } = pick(described, ridden);
          const landedInOrder = canonicalPick({
            id: "ride",
            candidates: order.flatMap((index) => candidates[index] ?? []),
            fitSerialByCandidateId: Object.fromEntries(
              candidates.flatMap(({ id }) => (id.startsWith("fit:") ? [[id, null]] : [])),
            ),
          });
          expect(landedInOrder).toEqual(picked);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("changes no other field: the best file still gives the ride's length and its samples", () => {
    fc.assert(
      fc.property(sources, ride, (described, ridden) => {
        const { candidates, winner } = pick(described, ridden);
        const best = Math.max(...candidates.map(({ rank }) => rank));

        for (const concern of ["session.sport", "session.elapsed_s", "stream:time"]) {
          expect(winner(concern)?.rank, concern).toBe(best);
        }
      }),
      { numRuns: 300 },
    );
  });
});
