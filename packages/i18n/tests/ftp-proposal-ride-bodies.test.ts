import { readFileSync } from "node:fs";
import { LanguageTagSchema } from "@enduragent/coach-contract";
import { expect, it } from "vitest";
import { z } from "zod";

const PAIRS: readonly (readonly [string, string])[] = [
  ["driftAboveBody", "driftAboveRideBody"],
  ["driftBelowBody", "driftBelowRideBody"],
  ["driftAboveLapsed", "driftAboveLapsedRide"],
  ["driftBelowLapsed", "driftBelowLapsedRide"],
];

const CatalogSchema = z.object({
  activity: z.object({
    review: z.object({
      ftp: z.object({
        proposal: z.object(
          Object.fromEntries(PAIRS.flatMap((pair) => pair.map((key) => [key, z.string()]))),
        ),
      }),
    }),
  }),
});

const SENTENCE_END = /[.!?](?= )|。/u;

function withRide(base: string, tag: string): string {
  const end = SENTENCE_END.exec(base);
  if (end === null) throw new TypeError(`${tag}: no sentence end in ${base}`);
  const at = end.index + end[0].length;
  const unspaced = end[0] === "。" && (tag === "ja" || tag.startsWith("zh"));
  return `${base.slice(0, at)}${unspaced ? "" : " "}{{ride}}${base.slice(at)}`;
}

it("keeps each FTP proposal ride body equal to its shipped body with the ride sentence after the first sentence", () => {
  const findings: string[] = [];
  for (const tag of LanguageTagSchema.options) {
    const catalog = CatalogSchema.parse(
      JSON.parse(readFileSync(new URL(`../catalogs/${tag}.json`, import.meta.url), "utf8")),
    );
    const proposal = catalog.activity.review.ftp.proposal;
    for (const [baseKey, rideKey] of PAIRS) {
      const expected = withRide(proposal[baseKey] ?? "", tag);
      if (proposal[rideKey] !== expected) {
        findings.push(
          `${tag} ${rideKey}: ${JSON.stringify(proposal[rideKey])} is not ${JSON.stringify(expected)}`,
        );
      }
    }
  }
  expect(findings).toEqual([]);
});
