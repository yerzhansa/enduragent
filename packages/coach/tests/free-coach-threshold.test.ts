import { readFileSync } from "node:fs";
import { FREE_COACH_MAX_OUTPUT_TOKENS } from "@enduragent/engine";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FREE_COACH_SIGN_IN_LINE_CREDITS } from "@enduragent/coach-contract";
import { outOfCreditsThreshold, type FreeCoachPrices } from "../src/free-coach/threshold.js";
import { TEST_CREDITS_PER_USD } from "./helpers/free-coach-service.js";

const SAMPLE: FreeCoachPrices = { promptUsdPerToken: 2e-6, completionUsdPerToken: 1e-5 };

const price = fc.double({ min: 0, max: 1e-3, noNaN: true });
const prices = fc.record({ promptUsdPerToken: price, completionUsdPerToken: price });
const promptTokens = fc.integer({ min: 0, max: 2_000_000 });
const creditsPerUsd = fc.integer({ min: 1, max: 10_000 });

describe("the out-of-credits threshold", () => {
  it("uses the engine's largest Free Coach reply, imported and never copied", () => {
    const source = readFileSync(new URL("../src/free-coach/threshold.ts", import.meta.url), "utf8");
    expect(source).toMatch(
      /import \{[^}]*FREE_COACH_MAX_OUTPUT_TOKENS[^}]*\} from "@enduragent\/engine"/u,
    );
    expect(source).not.toMatch(/8_?192/u);
    const onlyReplies = { promptUsdPerToken: 0, completionUsdPerToken: 1e-3 };
    expect(outOfCreditsThreshold({ creditsPerUsd: 1, prices: onlyReplies, promptTokens: 0 })).toBe(
      Math.max(2, Math.ceil(FREE_COACH_MAX_OUTPUT_TOKENS * 1e-3)),
    );
  });

  it("is never below 2", () => {
    fc.assert(
      fc.property(creditsPerUsd, prices, promptTokens, (perUsd, known, tokens) => {
        expect(
          outOfCreditsThreshold({ creditsPerUsd: perUsd, prices: known, promptTokens: tokens }),
        ).toBeGreaterThanOrEqual(2);
      }),
    );
  });

  it("never goes down when a price or the prompt goes up", () => {
    fc.assert(
      fc.property(
        creditsPerUsd,
        prices,
        promptTokens,
        price,
        price,
        fc.integer({ min: 0, max: 1_000_000 }),
        (perUsd, known, tokens, morePrompt, moreCompletion, moreTokens) => {
          const base = outOfCreditsThreshold({
            creditsPerUsd: perUsd,
            prices: known,
            promptTokens: tokens,
          });
          const dearer = {
            promptUsdPerToken: known.promptUsdPerToken + morePrompt,
            completionUsdPerToken: known.completionUsdPerToken + moreCompletion,
          };
          expect(
            outOfCreditsThreshold({ creditsPerUsd: perUsd, prices: dearer, promptTokens: tokens }),
          ).toBeGreaterThanOrEqual(base);
          expect(
            outOfCreditsThreshold({
              creditsPerUsd: perUsd,
              prices: known,
              promptTokens: tokens + moreTokens,
            }),
          ).toBeGreaterThanOrEqual(base);
        },
      ),
    );
  });

  it("is 2 when the prices are unknown", () => {
    fc.assert(
      fc.property(
        fc.option(creditsPerUsd, { nil: null }),
        fc.option(promptTokens, { nil: null }),
        (perUsd, tokens) => {
          expect(
            outOfCreditsThreshold({ creditsPerUsd: perUsd, prices: null, promptTokens: tokens }),
          ).toBe(2);
        },
      ),
    );
  });

  it("never gives less for an unknown prompt than for any known one", () => {
    fc.assert(
      fc.property(creditsPerUsd, prices, promptTokens, (perUsd, known, tokens) => {
        const unknown = outOfCreditsThreshold({
          creditsPerUsd: perUsd,
          prices: known,
          promptTokens: null,
        });
        expect(unknown).toBeGreaterThanOrEqual(
          outOfCreditsThreshold({ creditsPerUsd: perUsd, prices: known, promptTokens: tokens }),
        );
      }),
    );
  });

  it("gives 2, 4, and 2 with no prompt, which is the sign-in line, at sample prices", () => {
    const at = (tokens: number) =>
      outOfCreditsThreshold({
        creditsPerUsd: TEST_CREDITS_PER_USD,
        prices: SAMPLE,
        promptTokens: tokens,
      });
    expect(at(100_000)).toBe(2);
    expect(at(200_000)).toBe(4);
    expect(at(0)).toBe(2);
    expect(FREE_COACH_SIGN_IN_LINE_CREDITS).toBe(at(0));
  });
});
