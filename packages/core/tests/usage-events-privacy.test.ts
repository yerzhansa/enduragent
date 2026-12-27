import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import {
  parseUsageEventBody,
  USAGE_EVENT_NAMES,
  USAGE_EVENT_SURFACE_ONLY,
  USAGE_EVENT_SURFACES_WITH_OS,
  UsageEventPropertySchemas,
  usageEventModel,
  type ResolvedModelProfile,
} from "@enduragent/coach-contract";
import type { UsageLedgerLine } from "@enduragent/engine";
import { describe, expect, it } from "vitest";
import {
  coachReplyFinishedEvent,
  usagePortWithCoachReplies,
} from "../src/usage-events/coach-reply.js";
import { sampleProperties } from "./helpers/usage-event-samples.js";

const INSTALL_ID = createHash("sha256").update("usage-privacy-fixture").digest("hex");
const ALLOWED_PROPERTY_KEYS = [
  "ai_lane",
  "answer",
  "appearance",
  "by",
  "cache_read_tokens",
  "cache_write_tokens",
  "card",
  "cause",
  "change",
  "choice",
  "command",
  "control",
  "credential",
  "decision",
  "duration_ms",
  "error_kind",
  "feedback_id",
  "field",
  "focus",
  "format",
  "from",
  "from_version",
  "ftp",
  "has_plan",
  "has_rides",
  "how",
  "input_tokens",
  "intervals",
  "item",
  "kept_edits",
  "kind",
  "lane",
  "language",
  "launch",
  "model",
  "on",
  "option",
  "outcome",
  "output_tokens",
  "page",
  "palette",
  "placement",
  "provider",
  "reason",
  "removed_changes",
  "result",
  "scope",
  "service",
  "setting",
  "source",
  "spend_cap",
  "stage",
  "start_at_login",
  "starter",
  "state",
  "step",
  "steps",
  "swap",
  "target",
  "telegram",
  "to_version",
  "trigger",
  "units",
  "updates",
  "value",
  "week_delivery",
  "where",
  "workout_count",
];
const FORBIDDEN_KEYS = [
  "text",
  "message",
  "content",
  "prompt",
  "reply",
  "plan",
  "workout",
  "activity",
  "ride",
  "athlete",
  "athlete_id",
  "chat_id",
  "user_id",
  "email",
  "name",
  "api_key",
  "key",
  "token",
  "secret",
  "path",
  "ip",
  "timestamp",
  "google_id",
  "id_token",
  "balance",
  "credits",
  "key_digest",
  "limit_remaining",
];
const FREE_COACH_EVENTS = [
  "free_credits_low",
  "free_credits_exhausted",
  "free_grants_paused_shown",
  "enduragent_account_erased",
  "buy_credits_clicked",
];
const SOURCE_DIR = new URL("../src/usage-events/", import.meta.url);

function catalogProfile(provider: "anthropic" | "openai", model: string): ResolvedModelProfile {
  return {
    kind: "catalog",
    catalogRevision: 1,
    provider,
    model,
    compatibilityProfile: "openai-ai-sdk-v1",
    contextWindowTokens: 200_000,
    imageInput: "supported",
    pricing: { kind: "unknown" },
  };
}

function turn(overrides: Partial<UsageLedgerLine> = {}): UsageLedgerLine {
  return {
    ts: 904_363_200_000,
    kind: "turn",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    durationMs: 4_321.6,
    outcome: "ok",
    inputTokens: 1_200,
    outputTokens: 340,
    stopReason: "the athlete asked about the long ride",
    templateHash: "fixture-template",
    ...overrides,
  };
}

describe("usage events never carry personal data", () => {
  it("allows only the catalog's anonymous property keys", () => {
    const keys = new Set(
      Object.values(UsageEventPropertySchemas).flatMap((schema) => Object.keys(schema.shape)),
    );
    expect([...keys].sort()).toEqual(ALLOWED_PROPERTY_KEYS);
  });

  it("checks every Free Coach event for forbidden fields", () => {
    for (const name of FREE_COACH_EVENTS)
      expect(USAGE_EVENT_NAMES as readonly string[]).toContain(name);
  });

  for (const name of USAGE_EVENT_NAMES) {
    it(`refuses every forbidden field on ${name}`, () => {
      const surface = USAGE_EVENT_SURFACE_ONLY[name]?.[0] ?? "desktop";
      const valid = {
        event: name,
        install_id: INSTALL_ID,
        surface,
        app_version: "0.6.0",
        ...(USAGE_EVENT_SURFACES_WITH_OS.has(surface) ? { os: "macos" } : {}),
        properties: sampleProperties(name),
      };
      expect(parseUsageEventBody(valid)).toBeDefined();
      for (const key of FORBIDDEN_KEYS) {
        expect(
          parseUsageEventBody({ ...valid, properties: { ...valid.properties, [key]: "x" } }),
        ).toBeUndefined();
        expect(parseUsageEventBody({ ...valid, [key]: "x" })).toBeUndefined();
      }
    });
  }

  it("sends a model id only for the active catalog model and never a key-shaped one", () => {
    expect(usageEventModel("claude-sonnet-4-5", true)).toBe("claude-sonnet-4-5");
    expect(usageEventModel("my-private-finetune", false)).toBe("custom");
    expect(usageEventModel("sk-fixture-not-a-key", true)).toBe("custom");
  });

  it("maps a coach turn to counts only, never its text", () => {
    const event = coachReplyFinishedEvent(turn(), catalogProfile("anthropic", "claude-sonnet-4-5"));
    expect(event).toEqual({
      name: "coach_reply_finished",
      properties: {
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        input_tokens: 1_200,
        output_tokens: 340,
        duration_ms: 4_322,
        outcome: "completed",
      },
    });
    expect(JSON.stringify(event)).not.toContain("long ride");
  });

  it("reports a model outside the active catalog profile as custom", () => {
    const profile = catalogProfile("anthropic", "claude-sonnet-4-5");
    expect(
      coachReplyFinishedEvent(turn({ model: "claude-private-tune" }), profile)?.properties,
    ).toMatchObject({ model: "custom" });
    expect(
      coachReplyFinishedEvent(turn(), {
        kind: "custom",
        catalogRevision: 1,
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        contextWindowTokens: 200_000,
        imageInput: "unknown",
        pricing: { kind: "unknown" },
      })?.properties,
    ).toMatchObject({ model: "custom" });
  });

  it("maps outcomes and bounds counts", () => {
    const profile = catalogProfile("openai", "gpt-5");
    const stopped = coachReplyFinishedEvent(
      turn({ provider: "openai", model: "gpt-5", outcome: "error", errorClass: "aborted" }),
      profile,
    );
    const failed = coachReplyFinishedEvent(
      turn({
        provider: "openai",
        model: "gpt-5",
        outcome: "error",
        errorClass: "overflow",
        inputTokens: Number.POSITIVE_INFINITY,
        outputTokens: 5e9,
        durationMs: 9e9,
      }),
      profile,
    );
    expect(stopped?.properties).toMatchObject({ outcome: "stopped" });
    expect(failed?.properties).toMatchObject({
      outcome: "failed",
      input_tokens: 0,
      output_tokens: 100_000_000,
      duration_ms: 86_400_000,
    });
  });

  it("ignores ledger lines that are not coach turns or name an unknown provider", () => {
    const profile = catalogProfile("anthropic", "claude-sonnet-4-5");
    expect(coachReplyFinishedEvent(turn({ kind: "generate" }), profile)).toBeUndefined();
    expect(coachReplyFinishedEvent(turn({ provider: "acme" }), profile)).toBeUndefined();
  });

  it("keeps usage-event code free of logging", () => {
    for (const file of readdirSync(SOURCE_DIR)) {
      const source = readFileSync(new URL(file, SOURCE_DIR), "utf8");
      expect(source, file).not.toMatch(/console\.|createSubsystemLogger|logger\./u);
    }
  });
});

describe("usage ledger tee", () => {
  it("keeps writing the ledger and reports each finished coach turn", () => {
    const written: UsageLedgerLine[] = [];
    const events: unknown[] = [];
    const port = usagePortWithCoachReplies(
      { append: (line) => written.push(line) },
      catalogProfile("anthropic", "claude-sonnet-4-5"),
      (event) => events.push(event),
    );
    port.append(turn());
    port.append(turn({ kind: "generate" }));
    expect(written).toHaveLength(2);
    expect(events).toHaveLength(1);
  });

  it("returns the ledger untouched when nobody listens", () => {
    const ledger = { append: (_line: UsageLedgerLine) => undefined };
    expect(usagePortWithCoachReplies(ledger, catalogProfile("openai", "gpt-5"), undefined)).toBe(
      ledger,
    );
  });
});
