import { USAGE_EVENT_SURFACES } from "@enduragent/coach-contract";
import { expect, it } from "vitest";
import { sampleEvents } from "../packages/core/tests/helpers/usage-event-samples.js";
import { usageEventVectors } from "./write-usage-event-vectors.js";

const vectors = usageEventVectors();

it("has every sample event on every surface, in the order of the samples", () => {
  expect(vectors.map(({ surface, event }) => [surface, event])).toEqual(
    USAGE_EVENT_SURFACES.flatMap((surface) => sampleEvents().map(({ name }) => [surface, name])),
  );
});

it("accepts a desktop update with and without a version, and refuses it on other surfaces", () => {
  const downloaded = vectors.filter(({ event }) => event === "update_downloaded");
  expect(downloaded).toHaveLength(2 * USAGE_EVENT_SURFACES.length);
  for (const vector of downloaded) expect(vector.accepted).toBe(vector.surface === "desktop");
  expect(downloaded.map(({ properties }) => properties)).toEqual(
    USAGE_EVENT_SURFACES.flatMap(() => [{}, { to_version: "0.17.0" }]),
  );
});
