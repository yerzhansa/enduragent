import { describe, expect, it } from "vitest";
import {
  coachSetupView,
  type CoachAiConnection,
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
};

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

  it("OnePlaceToChooseAI: exactly one chooser while no AI is saved, none otherwise", () => {
    for (const input of inputs) {
      const view = coachSetupView(input);
      const noAiKnown = input.languageDone && input.setupStatus === "loaded" && input.ai === "none";
      expect(view.chooser, JSON.stringify(input)).toBe(noAiKnown ? "setup-row" : null);
      if (view.chooser !== null) expect(view.setupCard, JSON.stringify(input)).not.toBeNull();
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
      expected: { setupCard: null, ridesChip: false, chooser: null, receipts: [] },
    },
    {
      name: "setup still checking: no card yet, so a saved AI never flashes a Setup card",
      input: { setupStatus: "checking" },
      expected: {
        setupCard: null,
        ridesChip: false,
        chooser: null,
        receipts: [],
      },
    },
    {
      name: "setup check failed: card offers Retry, no chooser",
      input: { setupStatus: "unavailable" },
      expected: {
        setupCard: { status: "unavailable", trainingRow: true, usageLine: false },
        ridesChip: false,
        chooser: null,
        receipts: [],
      },
    },
    {
      name: "first launch (Board 1): both rows, usage line when active, the AI row is the chooser",
      input: { usageLine: true },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: true },
        ridesChip: false,
        chooser: "setup-row",
        receipts: [],
      },
    },
    {
      name: "first launch with usage off or locked: hides usage line",
      input: { usageLine: false },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        chooser: "setup-row",
        receipts: [],
      },
    },
    {
      name: "a sign-in is running: the row shows it, no second chooser",
      input: { ai: "connecting" },
      expected: {
        setupCard: { status: "loaded", trainingRow: true, usageLine: false },
        ridesChip: false,
        chooser: null,
        receipts: [],
      },
    },
    {
      name: "AI disconnected in Settings with rides kept: only the missing row comes back",
      input: { training: "intervals" },
      expected: {
        setupCard: { status: "loaded", trainingRow: false, usageLine: false },
        ridesChip: false,
        chooser: "setup-row",
        receipts: [],
      },
    },
    {
      name: "AI connected this session, no rides (Board 6b): receipt and rides chip",
      input: { ai: "connected", aiProvider: "openai-codex", aiConnectedAtMs: 5 },
      expected: {
        setupCard: null,
        ridesChip: true,
        chooser: null,
        receipts: [{ kind: "ai", provider: "openai-codex", occurredAtMs: 5 }],
      },
    },
    {
      name: "rides chip dismissed: stays hidden",
      input: { ai: "connected", aiProvider: "openrouter", ridesChipDismissed: true },
      expected: { setupCard: null, ridesChip: false, chooser: null, receipts: [] },
    },
    {
      name: "returning athlete with both saved: nothing to set up and no receipts",
      input: { ai: "connected", aiProvider: "openrouter", training: "files" },
      expected: { setupCard: null, ridesChip: false, chooser: null, receipts: [] },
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
        chooser: null,
        receipts: [
          { kind: "ai", provider: "openrouter", occurredAtMs: 7 },
          { kind: "training", source: "intervals", occurredAtMs: 9 },
        ],
      },
    },
  ];

  it.each(table)("$name", ({ input, expected }) => {
    expect(coachSetupView({ ...BASE, ...input })).toEqual(expected);
  });
});
