import { describe, expect, it } from "vitest";
import {
  AiFailedHoldSchema,
  BuyCreditsPlacementSchema,
  ChatActionSchema,
  ChatChangeSchema,
  ChatStateSchema,
  FreeCoachCreditsOriginSchema,
  FreeCoachEventSchema,
  FreeCoachMainEventSchema,
  FreeCoachRecordSchema,
  FreeCoachViewSchema,
  FreeCoachWindowEventSchema,
  LlmProviderSchema,
  SendingStateSchema,
  UsageEventPropertySchemas,
  type ChatState,
  type FreeCoachRecord,
  type FreeCoachView,
} from "../src/index.js";

const FREE_COACH = "enduragent-free";

const RECORD: FreeCoachRecord = {
  version: 1,
  usedBefore: true,
  selectedWithoutKey: false,
  creditsPerUsd: 7,
  catalog: { model: "vendor/model-a", starterCredits: 3, freeGrants: "open" },
  balance: { credits: 4, at: "1998-03-03T09:00:00.000Z", source: "read" },
  stale: false,
  confirmedOut: null,
  otherDevice: false,
  markers: { low: false, exhausted: false },
};

const VIEW: FreeCoachView = {
  state: "connected",
  selected: true,
  credits: 4,
  stale: false,
  keyStored: true,
  usedBefore: true,
  catalog: { model: "vendor/model-a", starterCredits: 3, freeGrants: "paused" },
  signIn: null,
  erase: null,
  modelUpdate: null,
  lastFailure: null,
};

const STATE: ChatState = {
  today: "1998-03-03",
  items: [],
  reachedStart: true,
  migration: "ready",
  waiting: [],
  reply: null,
  stopped: null,
  sending: { kind: "no-ai" },
  question: null,
  workout: null,
  plan: null,
  planPlaces: [],
  composer: null,
  waitingCards: [],
  unread: [],
};

const CATALOG_EVENT = {
  kind: "catalog",
  model: "vendor/model-b",
  creditsPerUsd: 7,
  starterCredits: 3,
  freeGrants: "open",
  creditsOrigin: null,
} as const;

const MAIN_EVENTS = [
  { kind: "sign-in-started" },
  { kind: "sign-in-phase", phase: "waiting-for-browser" },
  { kind: "sign-in-phase", phase: "completing-sign-in" },
  { kind: "sign-in-ended", outcome: { status: "granted", remainingCredits: 4, creditsPerUsd: 7 } },
  { kind: "sign-in-ended", outcome: { status: "rotated", remainingCredits: 0, creditsPerUsd: 7 } },
  { kind: "sign-in-ended", outcome: { status: "noCredits" } },
  { kind: "sign-in-ended", outcome: { status: "noCreditsKept" } },
  { kind: "sign-in-ended", outcome: { status: "noCreditsUnchanged" } },
  { kind: "sign-in-ended", outcome: { status: "paused" } },
  { kind: "sign-in-ended", outcome: { status: "canceled" } },
  { kind: "sign-in-ended", outcome: { status: "not-finished" } },
  { kind: "sign-in-ended", outcome: { status: "not-switched" } },
  { kind: "sign-in-ended", outcome: { status: "not-saved", refusal: "encryption-unavailable" } },
  { kind: "sign-in-ended", outcome: { status: "failed" } },
  { kind: "sign-in-ended", outcome: { status: "rate-limited" } },
  { kind: "sign-in-ended", outcome: { status: "unavailable" } },
  { kind: "delete-started" },
  { kind: "delete-phase", phase: "erase-with-key" },
  { kind: "delete-phase", phase: "google-for-erase" },
  { kind: "delete-phase", phase: "erase-with-code" },
  { kind: "delete-ended", outcome: "erased" },
  { kind: "delete-ended", outcome: "failed" },
  { kind: "delete-ended", outcome: "canceled" },
  { kind: "switch-committed" },
  { kind: "signed-out" },
  { kind: "key-lost" },
  CATALOG_EVENT,
] as const;

describe("Free Coach provider value", () => {
  it("parses in every contract built on the provider list", () => {
    expect(LlmProviderSchema.parse(FREE_COACH)).toBe(FREE_COACH);
    expect(LlmProviderSchema.options.at(-1)).toBe(FREE_COACH);
    expect(
      AiFailedHoldSchema.parse({
        kind: "ai-failed",
        errorKind: "billing",
        provider: FREE_COACH,
        access: "fingerprint-1",
      }).provider,
    ).toBe(FREE_COACH);
    expect(
      SendingStateSchema.parse({ kind: "ai-refused", failure: "auth", provider: FREE_COACH }),
    ).toEqual({ kind: "ai-refused", failure: "auth", provider: FREE_COACH });
    expect(UsageEventPropertySchemas.provider_connected.parse({ provider: FREE_COACH })).toEqual({
      provider: FREE_COACH,
    });
    expect(
      UsageEventPropertySchemas.coach_reply_finished.parse({
        provider: FREE_COACH,
        model: "vendor/model-a",
        input_tokens: 1,
        output_tokens: 1,
        duration_ms: 1,
        outcome: "failed",
        error_kind: "billing",
      }).provider,
    ).toBe(FREE_COACH);
  });
});

describe("Free Coach record, view, action and change", () => {
  it("parses the record and refuses an unknown field", () => {
    expect(FreeCoachRecordSchema.parse(RECORD)).toEqual(RECORD);
    expect(
      FreeCoachRecordSchema.parse({ ...RECORD, confirmedOut: { threshold: 2 }, catalog: null }),
    ).toMatchObject({ confirmedOut: { threshold: 2 }, catalog: null });
    expect(FreeCoachRecordSchema.safeParse({ ...RECORD, key: "sk-fixture" }).success).toBe(false);
    expect(FreeCoachRecordSchema.safeParse({ ...RECORD, version: 2 }).success).toBe(false);
    expect(
      FreeCoachRecordSchema.safeParse({ ...RECORD, markers: { low: true, exhausted: false, x: 1 } })
        .success,
    ).toBe(false);
    expect(
      FreeCoachRecordSchema.safeParse({ ...RECORD, balance: { ...RECORD.balance, credits: 1.5 } })
        .success,
    ).toBe(false);
  });

  it("parses the view with its selection and model update, and refuses an unknown field", () => {
    expect(FreeCoachViewSchema.parse(VIEW)).toEqual(VIEW);
    for (const modelUpdate of ["applying", "failed", null] as const) {
      expect(FreeCoachViewSchema.parse({ ...VIEW, modelUpdate }).modelUpdate).toBe(modelUpdate);
    }
    expect(
      FreeCoachViewSchema.parse({
        ...VIEW,
        state: "signing-in",
        selected: false,
        signIn: { phase: "waiting-for-browser" },
        lastFailure: { kind: "no-credits" },
      }),
    ).toMatchObject({ selected: false, lastFailure: { kind: "no-credits" } });
    expect(
      FreeCoachViewSchema.parse({
        ...VIEW,
        lastFailure: { kind: "sign-in", reason: "rate-limited" },
      }).lastFailure,
    ).toEqual({ kind: "sign-in", reason: "rate-limited" });
    expect(FreeCoachViewSchema.safeParse({ ...VIEW, balanceUsd: 1 }).success).toBe(false);
    const { selected: _selected, ...withoutSelected } = VIEW;
    expect(FreeCoachViewSchema.safeParse(withoutSelected).success).toBe(false);
    expect(FreeCoachViewSchema.safeParse({ ...VIEW, modelUpdate: "done" }).success).toBe(false);
  });

  it("parses the free-coach chat action and refuses an unknown field", () => {
    const action = { kind: "free-coach", event: { kind: "focus" } };
    expect(ChatActionSchema.parse(action)).toEqual(action);
    expect(ChatActionSchema.safeParse({ ...action, extra: true }).success).toBe(false);
    expect(
      ChatActionSchema.safeParse({ kind: "free-coach", event: { kind: "focus", at: 1 } }).success,
    ).toBe(false);
    for (const event of MAIN_EVENTS) {
      expect(ChatActionSchema.safeParse({ kind: "free-coach", event }).success, event.kind).toBe(
        true,
      );
    }
  });

  it("parses the free-coach chat change and refuses an unknown field", () => {
    const change = { kind: "free-coach", freeCoach: VIEW };
    expect(ChatChangeSchema.parse(change)).toEqual(change);
    expect(ChatChangeSchema.safeParse({ ...change, extra: true }).success).toBe(false);
    expect(ChatChangeSchema.safeParse({ kind: "free-coach" }).success).toBe(false);
  });

  it("keeps a chat state with no Free Coach field, and carries the view when present", () => {
    expect(ChatStateSchema.parse(STATE)).toEqual(STATE);
    expect(ChatStateSchema.parse({ ...STATE, freeCoach: VIEW }).freeCoach).toEqual(VIEW);
    expect(
      ChatStateSchema.safeParse({ ...STATE, freeCoach: { ...VIEW, key: "sk-fixture" } }).success,
    ).toBe(false);
  });
});

describe("who may send which Free Coach event", () => {
  it("lets the window send only the focus event", () => {
    expect(FreeCoachWindowEventSchema.parse({ kind: "focus" })).toEqual({ kind: "focus" });
    for (const event of MAIN_EVENTS) {
      expect(FreeCoachWindowEventSchema.safeParse(event).success, event.kind).toBe(false);
    }
  });

  it("parses the main-only events only with the main schema", () => {
    for (const event of MAIN_EVENTS) {
      expect(FreeCoachMainEventSchema.safeParse(event).success, event.kind).toBe(true);
      expect(FreeCoachEventSchema.safeParse(event).success, event.kind).toBe(true);
    }
    expect(FreeCoachMainEventSchema.safeParse({ kind: "focus" }).success).toBe(false);
    expect(FreeCoachEventSchema.safeParse({ kind: "focus" }).success).toBe(true);
  });

  it("accepts the kept-lane sign-in outcome", () => {
    expect(
      FreeCoachMainEventSchema.parse({
        kind: "sign-in-ended",
        outcome: { status: "noCreditsKept" },
      }),
    ).toEqual({ kind: "sign-in-ended", outcome: { status: "noCreditsKept" } });
  });

  it("refuses a sign-in result that misses or adds a field", () => {
    for (const outcome of [
      { status: "granted" },
      { status: "granted", remainingCredits: 4 },
      { status: "rotated", remainingCredits: -1, creditsPerUsd: 7 },
      { status: "granted", remainingCredits: 4, creditsPerUsd: 0 },
      { status: "noCredits", remainingCredits: 0 },
      { status: "granted", remainingCredits: 4, creditsPerUsd: 7, key: "sk-fixture" },
      { status: "erased" },
    ]) {
      expect(
        FreeCoachMainEventSchema.safeParse({ kind: "sign-in-ended", outcome }).success,
        JSON.stringify(outcome),
      ).toBe(false);
    }
  });
});

describe("the Credits origin a catalog event may carry", () => {
  it("accepts no origin or a loopback origin with a port", () => {
    for (const creditsOrigin of [null, "http://127.0.0.1:1", "http://127.0.0.1:43123"]) {
      expect(
        FreeCoachCreditsOriginSchema.safeParse(creditsOrigin).success,
        String(creditsOrigin),
      ).toBe(true);
      expect(FreeCoachMainEventSchema.safeParse({ ...CATALOG_EVENT, creditsOrigin }).success).toBe(
        true,
      );
    }
  });

  it("refuses the production origin, another host, a path or a query", () => {
    for (const creditsOrigin of [
      "https://credits.enduragent.icu",
      "http://credits.enduragent.icu",
      "https://127.0.0.1:43123",
      "http://localhost:43123",
      "http://127.0.0.2:43123",
      "http://127.0.0.1",
      "http://127.0.0.1:0",
      "http://127.0.0.1:65536",
      "http://127.0.0.1:43123/",
      "http://127.0.0.1:43123/desktop/catalog",
      "http://127.0.0.1:43123?next=1",
      "http://127.0.0.1:43123#x",
      "http://user@127.0.0.1:43123",
      "",
    ]) {
      expect(FreeCoachCreditsOriginSchema.safeParse(creditsOrigin).success, creditsOrigin).toBe(
        false,
      );
      expect(
        FreeCoachMainEventSchema.safeParse({ ...CATALOG_EVENT, creditsOrigin }).success,
        creditsOrigin,
      ).toBe(false);
    }
    const { creditsOrigin: _origin, ...withoutOrigin } = CATALOG_EVENT;
    expect(FreeCoachMainEventSchema.safeParse(withoutOrigin).success).toBe(false);
  });
});

describe("Buy credits placement", () => {
  it("names exactly the three places the button shows", () => {
    expect(BuyCreditsPlacementSchema.options).toEqual([
      "settings",
      "low_credits_notice",
      "exhausted_card",
    ]);
  });
});
