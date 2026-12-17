import type { ChatQueueHold, FreeCoachView } from "@enduragent/coach-contract";
import type { Message } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, expect, it } from "vitest";
import type { LlmProvider } from "@enduragent/coach-contract";
import type { OpenRouterFreeRouteView } from "../src/onboarding/bridge";
import {
  coachSetupView,
  freeCoachSetupFacts,
  type CoachSetupInputs,
} from "../src/onboarding/coach-setup";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { READY_ONBOARDING, nextConnectedAt } from "../src/state/onboarding-slice";
import { coachReceiptMessage, receiptProviderName } from "../src/ui/onboarding/CoachSetupTimeline";

const BASE: CoachSetupInputs = {
  languageDone: true,
  setupStatus: "loaded",
  ai: "none",
  aiProvider: null,
  training: null,
  aiConnectedAtMs: null,
  trainingConnectedAtMs: null,
  ridesChipDismissed: false,
  usageLine: false,
  hold: null,
  signIn: null,
  conversationEmpty: true,
  openRouter: null,
  freeModelBlocked: false,
};

const WAITING: ChatQueueHold = { kind: "no-ai" };

const freeCoachHold = (errorKind: "billing" | "auth" | "model") =>
  ({
    kind: "ai-failed",
    errorKind,
    provider: "enduragent-free",
    access: "access-1",
  }) as const satisfies ChatQueueHold;

const RAN_OUT_OFFER: OpenRouterFreeRouteView = {
  credit: "paid",
  inUse: false,
  offer: "payment-required",
};

const NO_CREDITS: FreeCoachView = {
  ...FREE_COACH_SIGNED_OUT,
  state: "out-of-credits",
  selected: true,
  credits: 0,
  keyStored: false,
  usedBefore: true,
};

const view = (input: Partial<CoachSetupInputs>) => coachSetupView({ ...BASE, ...input });

describe("the Free Coach facts the Setup card reads", () => {
  it("are all off with no feed, and only mark a signed-out Free Coach as not selected", () => {
    expect(freeCoachSetupFacts(undefined, false)).toEqual({
      freeCoachOutWithoutKey: false,
      freeCoachSigningIn: false,
      freeCoachCredits: null,
      freeCoachKeyed: false,
      freeCoachUnselected: false,
    });
    expect(freeCoachSetupFacts(FREE_COACH_SIGNED_OUT, false)).toEqual({
      freeCoachOutWithoutKey: false,
      freeCoachSigningIn: false,
      freeCoachCredits: null,
      freeCoachKeyed: false,
      freeCoachUnselected: true,
    });
  });

  it("mark a keyless Free Coach that is out of credits only while it is selected (P1-3)", () => {
    expect(freeCoachSetupFacts(NO_CREDITS, false).freeCoachOutWithoutKey).toBe(true);
    expect(freeCoachSetupFacts({ ...NO_CREDITS, selected: false }, false)).toEqual({
      freeCoachOutWithoutKey: false,
      freeCoachSigningIn: false,
      freeCoachCredits: 0,
      freeCoachKeyed: false,
      freeCoachUnselected: true,
    });
    expect(
      freeCoachSetupFacts({ ...NO_CREDITS, keyStored: true }, false).freeCoachOutWithoutKey,
    ).toBe(false);
  });

  it("count a sign-in from the feed or from this window's running flow", () => {
    const signingIn = { ...FREE_COACH_SIGNED_OUT, signIn: { phase: "waiting-for-browser" } };
    expect(freeCoachSetupFacts(signingIn as FreeCoachView, false).freeCoachSigningIn).toBe(true);
    expect(freeCoachSetupFacts(FREE_COACH_SIGNED_OUT, true).freeCoachSigningIn).toBe(true);
  });
});

describe("the Setup card once the Free Coach key is stored", () => {
  const keyed: FreeCoachView = {
    ...FREE_COACH_SIGNED_OUT,
    state: "connected",
    selected: true,
    credits: 50,
    keyStored: true,
    signIn: { phase: "completing-sign-in" },
  };

  it("counts a stored key of the selected Free Coach, and nothing else", () => {
    expect(freeCoachSetupFacts(keyed, true).freeCoachKeyed).toBe(true);
    expect(freeCoachSetupFacts({ ...keyed, selected: false }, false).freeCoachKeyed).toBe(false);
    expect(freeCoachSetupFacts({ ...keyed, keyStored: false }, true).freeCoachKeyed).toBe(false);
  });

  it("shows Free Coach connected before Settings reads the new AI again (US1.4)", () => {
    const shown = view({
      ...freeCoachSetupFacts(keyed, true),
      conversationEmpty: false,
      aiConnectedAtMs: 1_000,
    });
    expect(shown.setupCard).toBeNull();
    expect(shown.aiNeededCard).toBeNull();
    expect(shown.receipts).toEqual([
      { kind: "ai", provider: "enduragent-free", occurredAtMs: 1_000, state: "connected" },
    ]);
  });
});

describe("the Setup card with Free Coach (T084)", () => {
  it("shows no AI choice and no chooser after noCredits with no key (FR-013, D-018, B4-08)", () => {
    const facts = freeCoachSetupFacts(NO_CREDITS, false);
    expect(view({ hold: WAITING, aiProvider: "enduragent-free", ...facts })).toEqual({
      setupCard: null,
      ridesChip: false,
      aiNeededCard: null,
      keyNotice: null,
      freeOffer: null,
      freeModelInUse: false,
      freeModelBlocked: false,
      waitingMessage: "no-ai",
      chooser: null,
      receipts: [
        { kind: "ai", provider: "enduragent-free", occurredAtMs: null, state: "credits-ran-out" },
      ],
      starters: null,
    });
  });

  it("shows today's view for the new lane when the same feed is no longer selected (P1-3)", () => {
    const stale = freeCoachSetupFacts({ ...NO_CREDITS, selected: false }, false);
    const today = view({ hold: WAITING });
    expect(view({ hold: WAITING, ...stale })).toEqual(today);
    expect(today.aiNeededCard).toBe("choose");
    expect(today.chooser).toBe("ai-needed-card");
    const connected = {
      ai: "connected",
      aiProvider: "openai",
      aiConnectedAtMs: 4,
    } as const satisfies Partial<CoachSetupInputs>;
    expect(view({ ...connected, ...stale })).toEqual(view(connected));
  });

  it("asks an athlete with a working AI for no first-run choice (FR-005)", () => {
    const facts = freeCoachSetupFacts(FREE_COACH_SIGNED_OUT, false);
    const working = view({ ai: "connected", aiProvider: "openrouter", ...facts });
    expect(working.setupCard).toBeNull();
    expect(working.aiNeededCard).toBeNull();
    expect(working.chooser).toBeNull();
  });

  it("never offers the shared free model for a Free Coach 402 hold (C-005, FR-044)", () => {
    const held = view({
      ai: "connected",
      aiProvider: "enduragent-free",
      hold: freeCoachHold("billing"),
      openRouter: RAN_OUT_OFFER,
      aiConnectedAtMs: 3,
    });
    expect(held.freeOffer).toBeNull();
    expect(held.freeModelInUse).toBe(false);
    expect(held.chooser).toBe("key-notice");
  });

  it("names the held Free Coach message in the setup timeline (US4.3, US4.4)", () => {
    const facts = { ai: "connected", aiProvider: "enduragent-free", aiConnectedAtMs: 3 } as const;
    expect(
      view({ ...facts, hold: freeCoachHold("billing"), freeCoachCredits: 0 }).receipts,
    ).toEqual([
      { kind: "ai", provider: "enduragent-free", occurredAtMs: 3, state: "credits-ran-out" },
    ]);
    expect(view({ ...facts, hold: freeCoachHold("auth") }).receipts).toEqual([
      { kind: "ai", provider: "enduragent-free", occurredAtMs: 3, state: "other-device" },
    ]);
  });

  it.each([1, 2, null])(
    "says not enough credits, as the notice does, at %s credits (CL-017)",
    (credits) => {
      const held = { ai: "connected", aiProvider: "enduragent-free", aiConnectedAtMs: 3 } as const;
      expect(
        view({ ...held, hold: freeCoachHold("billing"), freeCoachCredits: credits }).receipts,
      ).toEqual([
        {
          kind: "ai",
          provider: "enduragent-free",
          occurredAtMs: 3,
          state: "free-coach-not-enough",
        },
      ]);
      const keyless = freeCoachSetupFacts({ ...NO_CREDITS, credits }, false);
      expect(view({ hold: WAITING, aiProvider: "enduragent-free", ...keyless }).receipts).toEqual([
        {
          kind: "ai",
          provider: "enduragent-free",
          occurredAtMs: null,
          state: "free-coach-not-enough",
        },
      ]);
    },
  );

  it("names no Free Coach in the timeline once the coach has moved to another AI that Settings has not read yet (US4.4, FR-065)", () => {
    const configured = {
      ai: "connected",
      aiProvider: "enduragent-free",
      aiConnectedAtMs: 3,
      freeCoachCredits: 0,
    } as const;
    const left = freeCoachSetupFacts(FREE_COACH_SIGNED_OUT, false);
    const stillHeld = view({ ...configured, ...left, hold: freeCoachHold("billing") });
    expect(stillHeld.receipts).toEqual([]);
    const released = view({ ...configured, ...left });
    expect(released.receipts).toEqual([]);
    expect(released.setupCard).toBeNull();
    expect(view({ ...configured, hold: freeCoachHold("billing") }).receipts).toEqual([
      { kind: "ai", provider: "enduragent-free", occurredAtMs: 3, state: "credits-ran-out" },
    ]);
    const moved = { ...configured, ...left, aiProvider: "anthropic" } as const;
    expect(view(moved).receipts).toEqual([
      { kind: "ai", provider: "anthropic", occurredAtMs: 3, state: "connected" },
    ]);
  });

  it("shows a Free Coach sign-in as connecting in the reply while a message waits", () => {
    const signingIn = view({ hold: WAITING, freeCoachSigningIn: true });
    expect(signingIn.aiNeededCard).toBe("connecting");
    expect(signingIn.chooser).toBe("ai-needed-card");
  });

  it("keeps the Free Coach notice while Sign in again runs from it (B2-09)", () => {
    const held = view({
      ai: "connected",
      aiProvider: "enduragent-free",
      hold: freeCoachHold("auth"),
      freeCoachSigningIn: true,
    });
    expect(held.aiNeededCard).toBeNull();
    expect(held.keyNotice).toEqual(freeCoachHold("auth"));
    expect(held.chooser).toBe("key-notice");
  });
});

describe("where the AI line sits in Chat after a switch", () => {
  const active = (provider: LlmProvider) =>
    ({
      ...READY_ONBOARDING,
      configuration: {
        schemaVersion: 1,
        catalogRevision: 1,
        providers: [],
        active: { provider, model: "model-a", kind: "listed" },
      },
    }) as const;
  const at = { ai: 1_000, training: null } as const;

  it("moves to the switch when the athlete leaves Free Coach for another AI (US4.4, US7.2)", () => {
    expect(nextConnectedAt(active("enduragent-free"), active("anthropic"), at, 5_000).ai).toBe(
      5_000,
    );
  });

  it("stays where it was for any other change", () => {
    expect(nextConnectedAt(active("openai"), active("anthropic"), at, 5_000).ai).toBe(1_000);
    expect(
      nextConnectedAt(active("enduragent-free"), active("enduragent-free"), at, 5_000).ai,
    ).toBe(1_000);
  });
});

const phrasebook = await createPhrasebook({ tag: "en", locale: "en-US" });
const say = (message: Message): string => phrasebook.say(message.key, message.vars);

describe("the Free Coach receipts", () => {
  it.each([
    [
      "credits-ran-out",
      "setup.coach.receipt.aiCreditsRanOut",
      "Coach AI: Free Coach, credits ran out",
    ],
    [
      "free-coach-not-enough",
      "freeCoach.receiptNotEnough",
      "Coach AI: Free Coach, not enough free credits for a reply",
    ],
    [
      "other-device",
      "freeCoach.receiptOtherDevice",
      "Coach AI: Free Coach signed in on another device",
    ],
  ] as const)("reads %s", (state, key, text) => {
    const message = coachReceiptMessage(
      { kind: "ai", provider: "enduragent-free", occurredAtMs: 3, state },
      receiptProviderName("enduragent-free", say),
    );
    expect(message.key).toBe(key);
    expect(say(message)).toBe(text);
  });
});
