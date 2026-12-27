import type { ResolvedModelProfile } from "@enduragent/coach-contract";
import type { UsageLedgerLine } from "@enduragent/engine";
import { describe, expect, it } from "vitest";
import { coachReplyFinishedEvent } from "../src/usage-events/coach-reply.js";

const CHAT = {
  kind: "catalog",
  provider: "openai",
  model: "gpt-5.4",
} as const as unknown as ResolvedModelProfile;

const LINE = {
  ts: 0,
  kind: "turn",
  provider: "openai",
  model: "gpt-5.4",
  durationMs: 900,
  outcome: "ok",
} satisfies UsageLedgerLine;

describe("coach_reply_finished steps and cache tokens", () => {
  it("leaves out what the reply did not measure", () => {
    const properties = coachReplyFinishedEvent(LINE, CHAT)?.properties;
    for (const field of ["steps", "cache_read_tokens", "cache_write_tokens"])
      expect(properties).not.toHaveProperty(field);
  });

  it("sends each measured count, also zero, and never more than its limit", () => {
    const counts = (values: Partial<UsageLedgerLine>) =>
      coachReplyFinishedEvent({ ...LINE, ...values }, CHAT)?.properties;
    expect(counts({ steps: 3, cacheReadTokens: 1200, cacheWriteTokens: 0 })).toMatchObject({
      steps: 3,
      cache_read_tokens: 1200,
      cache_write_tokens: 0,
    });
    expect(counts({ steps: 1e9, cacheReadTokens: 1e12, cacheWriteTokens: 1e12 })).toMatchObject({
      steps: 1000,
      cache_read_tokens: 100_000_000,
      cache_write_tokens: 100_000_000,
    });
  });
});
