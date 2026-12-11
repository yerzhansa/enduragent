import { describe, expect, it } from "vitest";
import type { ChatQueueHold } from "@enduragent/coach-contract";
import type { OpenRouterFreeRouteView } from "../src/onboarding/bridge";
import {
  coachSetupView,
  type CoachAiConnection,
  type CoachSignInProvider,
  type CoachSetupInputs,
  type SetupStatus,
  type TrainingSource,
} from "../src/onboarding/coach-setup";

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
const KEY_FAILED = {
  kind: "ai-failed",
  errorKind: "auth",
  provider: "openai",
  access: "access-1",
} as const satisfies ChatQueueHold;
const OPENROUTER_BILLING = {
  kind: "ai-failed",
  errorKind: "billing",
  provider: "openrouter",
  access: "access-2",
} as const satisfies ChatQueueHold;
const OPENROUTER_KEY_FAILED = { ...KEY_FAILED, provider: "openrouter" } as const;
const OPENAI_BILLING = { ...OPENROUTER_BILLING, provider: "openai" } as const;

const NEVER_PAID_OFFER: OpenRouterFreeRouteView = {
  credit: "never-paid",
  inUse: false,
  offer: "never-paid",
};
const RAN_OUT_OFFER: OpenRouterFreeRouteView = {
  credit: "paid",
  inUse: false,
  offer: "payment-required",
};
const CREDIT_UNKNOWN: OpenRouterFreeRouteView = { credit: "unknown", inUse: false, offer: null };
const FREE_IN_USE: OpenRouterFreeRouteView = { credit: "never-paid", inUse: true, offer: null };

const SIGN_INS = [
  null,
  "openrouter",
  "chatgpt",
] as const satisfies readonly (CoachSignInProvider | null)[];

function everyInput(): readonly CoachSetupInputs[] {
  const inputs: CoachSetupInputs[] = [];
  for (const languageDone of [false, true])
    for (const setupStatus of [
      "checking",
      "loaded",
      "unavailable",
    ] as const satisfies readonly SetupStatus[])
      for (const ai of [
        "none",
        "connecting",
        "connected",
      ] as const satisfies readonly CoachAiConnection[])
        for (const training of [
          null,
          "intervals",
          "files",
        ] as const satisfies readonly (TrainingSource | null)[])
          for (const ridesChipDismissed of [false, true])
            for (const stamped of [false, true])
              for (const usageLine of [false, true])
                for (const hold of [null, WAITING, KEY_FAILED])
                  for (const signIn of ai === "none" ? [null] : SIGN_INS)
                    for (const conversationEmpty of [false, true])
                      inputs.push({
                        languageDone,
                        setupStatus,
                        ai,
                        aiProvider: ai === "connected" ? "openrouter" : null,
                        training,
                        aiConnectedAtMs: stamped ? 1_000 : null,
                        trainingConnectedAtMs: stamped ? 2_000 : null,
                        ridesChipDismissed,
                        usageLine,
                        hold,
                        signIn,
                        conversationEmpty,
                        openRouter: null,
                        freeModelBlocked: false,
                      });
  return inputs;
}

describe("coachSetupView mirrors the ADR-0095 TLC rules over every input", () => {
  const inputs = everyInput();

  it("OneSetupPrompt: never shows the Setup card and the rides chip together", () => {
    for (const input of inputs) {
      const view = coachSetupView(input);
      expect(view.setupCard !== null && view.ridesChip, JSON.stringify(input)).toBe(false);
    }
  });

  it("OnePlaceToChooseAI: one place to choose while no AI is saved, the reply below once a message waits", () => {
    for (const input of inputs) {
      const view = coachSetupView(input);
      const loaded = input.languageDone && input.setupStatus === "loaded";
      const noAiSaved = loaded && input.ai !== "connected";
      const waiting = noAiSaved && input.hold?.kind === "no-ai";
      const keyFailed = loaded && input.ai === "connected" && input.hold?.kind === "ai-failed";
      const signingIn = input.signIn !== null;
      expect(view.chooser, JSON.stringify(input)).toBe(
        waiting || (keyFailed && signingIn)
          ? "ai-needed-card"
          : keyFailed
            ? "key-notice"
            : noAiSaved && input.ai === "none"
              ? "setup-row"
              : null,
      );
      expect(view.aiNeededCard !== null, JSON.stringify(input)).toBe(
        waiting || (keyFailed && signingIn),
      );
      if (noAiSaved && view.chooser !== null) {
        expect(view.setupCard, JSON.stringify(input)).not.toBeNull();
      }
    }
  });

  it("OneSignInAtATime: while a sign-in runs no surface offers AI choices", () => {
    for (const input of inputs) {
      const view = coachSetupView(input);
      if (input.signIn !== null) {
        expect(view.aiNeededCard, JSON.stringify(input)).not.toBe("choose");
        expect(view.chooser, JSON.stringify(input)).not.toBe("setup-row");
      }
      if (view.aiNeededCard === "connecting") {
        expect(input.signIn, JSON.stringify(input)).not.toBeNull();
      }
    }
  });

  it("KeyProblemStaysVisible: a rejected key shows its notice, a warn receipt and the held message, never the rides chip", () => {
    for (const input of inputs) {
      const view = coachSetupView(input);
      const keyFailed =
        input.languageDone &&
        input.setupStatus === "loaded" &&
        input.ai === "connected" &&
        input.hold?.kind === "ai-failed";
      expect(view.waitingMessage === "ai-failed", JSON.stringify(input)).toBe(keyFailed);
      expect(view.keyNotice !== null, JSON.stringify(input)).toBe(
        keyFailed && input.signIn === null,
      );
      if (keyFailed) {
        expect(view.ridesChip, JSON.stringify(input)).toBe(false);
        expect(view.setupCard, JSON.stringify(input)).toBeNull();
        expect(view.receipts.filter((receipt) => receipt.kind === "ai")).toEqual([
          {
            kind: "ai",
            provider: "openai",
            occurredAtMs: input.aiConnectedAtMs,
            state: "key-failed",
          },
        ]);
      } else {
        expect(
          view.receipts.some((receipt) => receipt.kind === "ai" && receipt.state !== "connected"),
          JSON.stringify(input),
        ).toBe(false);
      }
    }
  });

  it("offers starters only to an empty conversation with a saved AI and nothing waiting", () => {
    for (const input of inputs) {
      const view = coachSetupView(input);
      const aiSaved =
        input.languageDone && input.setupStatus === "loaded" && input.ai === "connected";
      const ready = aiSaved && input.hold === null && input.conversationEmpty;
      expect(view.starters, JSON.stringify(input)).toBe(
        !ready ? null : input.training === null ? "without-rides" : "with-rides",
      );
      if (view.starters !== null) expect(view.setupCard, JSON.stringify(input)).toBeNull();
    }
  });

  it("shows the Setup card iff no AI is saved, once the language and the setup check are done", () => {
    for (const input of inputs) {
      const view = coachSetupView(input);
      const aiSaved = input.setupStatus === "loaded" && input.ai === "connected";
      const checked = input.setupStatus !== "checking";
      expect(view.setupCard !== null, JSON.stringify(input)).toBe(
        input.languageDone && checked && !aiSaved,
      );
    }
  });
});

describe("coachSetupView rows, chip and receipts", () => {
  const table: readonly {
    readonly name: string;
    readonly input: Partial<CoachSetupInputs>;
    readonly expected: ReturnType<typeof coachSetupView>;
  }[] = [
    {
      name: "LanguageGate is still open: nothing in Coach",
      input: { languageDone: false },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: null,
      },
    },
    {
      name: "setup still checking: no card yet, so a saved AI never flashes a Setup card",
      input: { setupStatus: "checking" },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: null,
      },
    },
    {
      name: "setup check failed: card offers Retry, no chooser",
      input: { setupStatus: "unavailable" },
      expected: {
        setupCard: { status: "unavailable", trainingRow: true, usageLine: false },
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: null,
      },
    },
    {
      name: "first launch (Board 1): both rows, usage line when active, the AI row is the chooser",
      input: { usageLine: true },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: true },
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: "setup-row",
        receipts: [],
        starters: null,
      },
    },
    {
      name: "first launch with usage off or locked: hides usage line",
      input: { usageLine: false },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: "setup-row",
        receipts: [],
        starters: null,
      },
    },
    {
      name: "a sign-in is running: the row shows it, no second chooser",
      input: { ai: "connecting" },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: null,
      },
    },
    {
      name: "AI disconnected in Settings with rides kept: only the missing row comes back",
      input: { training: "intervals" },
      expected: {
        setupCard: { status: "loaded", trainingRow: false, usageLine: false },
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: "setup-row",
        receipts: [],
        starters: null,
      },
    },
    {
      name: "AI connected this session, no rides (Board 6b): receipt and rides chip",
      input: { ai: "connected", aiProvider: "openai-codex", aiConnectedAtMs: 5 },
      expected: {
        setupCard: null,
        ridesChip: true,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [{ kind: "ai", provider: "openai-codex", occurredAtMs: 5, state: "connected" }],
        starters: "without-rides",
      },
    },
    {
      name: "rides chip dismissed: stays hidden",
      input: { ai: "connected", aiProvider: "openrouter", ridesChipDismissed: true },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: "without-rides",
      },
    },
    {
      name: "returning athlete with both saved: nothing to set up and no receipts",
      input: { ai: "connected", aiProvider: "openrouter", training: "files" },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: "with-rides",
      },
    },
    {
      name: "both connected this session: two receipts in the order they happened",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        aiConnectedAtMs: 7,
        training: "intervals",
        trainingConnectedAtMs: 9,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [
          { kind: "ai", provider: "openrouter", occurredAtMs: 7, state: "connected" },
          { kind: "training", source: "intervals", occurredAtMs: 9 },
        ],
        starters: "with-rides",
      },
    },
    {
      name: "OnePlaceToChooseAI: a message waits with no AI (Board 3), so the reply below is the chooser",
      input: { hold: WAITING },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        aiNeededCard: "choose",
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "no-ai",
        chooser: "ai-needed-card",
        receipts: [],
        starters: null,
      },
    },
    {
      name: "OnePlaceToChooseAI: a key is saving while a message waits, so the reply keeps its choices",
      input: { hold: WAITING, ai: "connecting" },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        aiNeededCard: "choose",
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "no-ai",
        chooser: "ai-needed-card",
        receipts: [],
        starters: null,
      },
    },
    {
      name: "OneSignInAtATime: a sign-in runs while a message waits (Board 3c), so the reply shows it instead of choices",
      input: { hold: WAITING, ai: "connecting", signIn: "openrouter" },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        aiNeededCard: "connecting",
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "no-ai",
        chooser: "ai-needed-card",
        receipts: [],
        starters: null,
      },
    },
    {
      name: "OneSignInAtATime: a sign-in runs with nothing waiting, so the Setup row shows it and nothing else chooses",
      input: { ai: "connecting", signIn: "chatgpt" },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: null,
      },
    },
    {
      name: "WaitingMessageNeverStuck: the AI connects while the hold is still mirrored (Board 3b), so the card goes",
      input: { hold: WAITING, ai: "connected", aiProvider: "openrouter", aiConnectedAtMs: 5 },
      expected: {
        setupCard: null,
        ridesChip: true,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [{ kind: "ai", provider: "openrouter", occurredAtMs: 5, state: "connected" }],
        starters: null,
      },
    },
    {
      name: "a restart with a waiting message while setup is checking shows no card yet",
      input: { hold: WAITING, setupStatus: "checking" },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: null,
      },
    },
    {
      name: "Ready (Board 6a): intervals.icu connected, so the starters assume rides even while they sync",
      input: { ai: "connected", aiProvider: "openrouter", training: "intervals" },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: "with-rides",
      },
    },
    {
      name: "the conversation has started: no starters",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        training: "intervals",
        conversationEmpty: false,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [],
        starters: null,
      },
    },
    {
      name: "a key problem holds the first message (Board 5): the notice, no starters",
      input: { ai: "connected", aiProvider: "openai", hold: KEY_FAILED },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: KEY_FAILED,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "ai-failed",
        chooser: "key-notice",
        receipts: [{ kind: "ai", provider: "openai", occurredAtMs: null, state: "key-failed" }],
        starters: null,
      },
    },
    {
      name: "a never-paid OpenRouter account holds a message: the free-model card asks, no rides chip",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        hold: OPENROUTER_BILLING,
        openRouter: NEVER_PAID_OFFER,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: "never-paid",
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "free-offer",
        chooser: "free-model-card",
        receipts: [
          { kind: "ai", provider: "openrouter", occurredAtMs: null, state: "no-credits-yet" },
        ],
        starters: null,
      },
    },
    {
      name: "a paid OpenRouter account ran out of credits: the card offers the free model",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        hold: OPENROUTER_BILLING,
        openRouter: RAN_OUT_OFFER,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: "payment-required",
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "free-offer",
        chooser: "free-model-card",
        receipts: [
          { kind: "ai", provider: "openrouter", occurredAtMs: null, state: "credits-ran-out" },
        ],
        starters: null,
      },
    },
    {
      name: "OpenRouter credits are unknown: a billing hold keeps today's key notice",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        hold: OPENROUTER_BILLING,
        openRouter: CREDIT_UNKNOWN,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: OPENROUTER_BILLING,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "ai-failed",
        chooser: "key-notice",
        receipts: [{ kind: "ai", provider: "openrouter", occurredAtMs: null, state: "key-failed" }],
        starters: null,
      },
    },
    {
      name: "the free model is in use with nothing held: its notice shows",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        aiConnectedAtMs: 5,
        openRouter: FREE_IN_USE,
      },
      expected: {
        setupCard: null,
        ridesChip: true,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: true,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [{ kind: "ai", provider: "openrouter", occurredAtMs: 5, state: "connected" }],
        starters: "without-rides",
      },
    },
    {
      name: "the free model is in use but a key problem holds a message: the key notice, not the free-model notice",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        hold: OPENROUTER_KEY_FAILED,
        openRouter: FREE_IN_USE,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: OPENROUTER_KEY_FAILED,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "ai-failed",
        chooser: "key-notice",
        receipts: [{ kind: "ai", provider: "openrouter", occurredAtMs: null, state: "key-failed" }],
        starters: null,
      },
    },
    {
      name: "OpenRouter's privacy settings block the free model: a danger receipt, no rides chip",
      input: {
        ai: "connected",
        aiProvider: "openrouter",
        aiConnectedAtMs: 5,
        openRouter: FREE_IN_USE,
        freeModelBlocked: true,
        conversationEmpty: false,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: true,
        waitingMessage: null,
        chooser: null,
        receipts: [{ kind: "ai", provider: "openrouter", occurredAtMs: 5, state: "free-blocked" }],
        starters: null,
      },
    },
    {
      name: "another provider's billing hold ignores the OpenRouter view: the key notice, no offer",
      input: {
        ai: "connected",
        aiProvider: "openai",
        hold: OPENAI_BILLING,
        openRouter: NEVER_PAID_OFFER,
      },
      expected: {
        setupCard: null,
        ridesChip: false,
        aiNeededCard: null,
        keyNotice: OPENAI_BILLING,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: "ai-failed",
        chooser: "key-notice",
        receipts: [{ kind: "ai", provider: "openai", occurredAtMs: null, state: "key-failed" }],
        starters: null,
      },
    },
    {
      name: "another provider is saved: an OpenRouter free model left in use shows no notice",
      input: {
        ai: "connected",
        aiProvider: "openai",
        aiConnectedAtMs: 5,
        openRouter: FREE_IN_USE,
      },
      expected: {
        setupCard: null,
        ridesChip: true,
        aiNeededCard: null,
        keyNotice: null,
        freeOffer: null,
        freeModelInUse: false,
        freeModelBlocked: false,
        waitingMessage: null,
        chooser: null,
        receipts: [{ kind: "ai", provider: "openai", occurredAtMs: 5, state: "connected" }],
        starters: "without-rides",
      },
    },
  ];

  it.each(table)("$name", ({ input, expected }) => {
    expect(coachSetupView({ ...BASE, ...input })).toEqual(expected);
  });
});
