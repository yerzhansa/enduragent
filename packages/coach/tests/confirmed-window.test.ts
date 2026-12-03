import { describe, expect, it } from "vitest";
import { MAX_ACTIVITY_CHECKS, activityChecks } from "../src/confirmed-window.js";

const SIX_HOURS_MS = 21_600_000;
const FIRST_SYNC_MS = Date.UTC(1998, 6, 18, 6);

function ids(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `i${String(100 + index)}`);
}

describe("the missing rides a sync asks intervals.icu about", () => {
  it("asks about every missing ride when there are no more than the cap", () => {
    expect(activityChecks([], FIRST_SYNC_MS)).toEqual([]);
    expect([...activityChecks(ids(3), FIRST_SYNC_MS)].sort()).toEqual(ids(3));
    expect([...activityChecks(ids(8), FIRST_SYNC_MS)].sort()).toEqual(ids(8));
  });

  it("asks about at most the cap, each ride once", () => {
    const asked = activityChecks(ids(20), FIRST_SYNC_MS);
    expect(asked).toHaveLength(MAX_ACTIVITY_CHECKS);
    expect(new Set(asked).size).toBe(MAX_ACTIVITY_CHECKS);
    expect(ids(20)).toEqual(expect.arrayContaining(asked));
  });

  it.each([9, 10, 12, 15, 16, 18, 20, 24, 25, 27, 30, 32, 40, 64])(
    "asks about each of %i missing rides over scheduled syncs 6 hours apart from a fixed start",
    (count) => {
      const missing = ids(count);
      const syncs = 6 * Math.ceil(count / MAX_ACTIVITY_CHECKS);
      const asked = new Set(
        Array.from({ length: syncs }, (_, sync) =>
          activityChecks(missing, FIRST_SYNC_MS + sync * SIX_HOURS_MS),
        ).flat(),
      );
      expect(asked).toEqual(new Set(missing));
    },
  );
});
