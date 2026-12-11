import { buildUsageEventBody, type ResolvedModelProfile } from "@enduragent/coach-contract";
import type { UsageLedgerLine } from "@enduragent/engine";
import { describe, expect, it } from "vitest";
import { coachReplyFinishedEvent } from "../src/usage-events/coach-reply.js";

const CHAT = {
  kind: "catalog",
  provider: "openai",
  model: "gpt-5.4",
} as const as unknown as ResolvedModelProfile;

function line(outcome: UsageLedgerLine["outcome"], errorClass?: UsageLedgerLine["errorClass"]) {
  return {
    ts: 0,
    kind: "turn",
    provider: "openai",
    model: "gpt-5.4",
    durationMs: 900,
    outcome,
    ...(errorClass === undefined ? {} : { errorClass }),
  } satisfies UsageLedgerLine;
}

describe("coach_reply_finished error_kind", () => {
  it.each([
    ["auth", "auth"],
    ["reauth", "auth"],
    ["payment_required", "billing"],
    ["model_unavailable", "model"],
    ["rate_limit", "rate"],
    ["network", "network"],
    ["timeout", "network"],
    ["server_error", "network"],
    ["free_data_policy", "data_policy"],
    ["overflow", "other"],
    ["budget", "other"],
    ["unknown", "other"],
  ] as const)("sends a failed %s reply as error_kind %s", (errorClass, errorKind) => {
    const event = coachReplyFinishedEvent(line("error", errorClass), CHAT);
    expect(event?.properties).toMatchObject({ outcome: "failed", error_kind: errorKind });
  });

  it("sends no error_kind for a completed or stopped reply", () => {
    expect(coachReplyFinishedEvent(line("ok"), CHAT)?.properties).not.toHaveProperty("error_kind");
    const stopped = coachReplyFinishedEvent(line("error", "aborted"), CHAT);
    expect(stopped?.properties).toMatchObject({ outcome: "stopped" });
    expect(stopped?.properties).not.toHaveProperty("error_kind");
  });

  it("refuses error_kind on a reply that did not fail", () => {
    const body = buildUsageEventBody(
      { installId: "0".repeat(64), surface: "desktop", appVersion: "1.0.0", os: "macos" },
      {
        name: "coach_reply_finished",
        properties: {
          provider: "openai",
          model: "gpt-5.4",
          input_tokens: 0,
          output_tokens: 0,
          duration_ms: 1,
          outcome: "completed",
          error_kind: "auth",
        },
      },
    );
    expect(body).toBeUndefined();
  });
});
