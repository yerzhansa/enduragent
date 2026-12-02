import type {
  PlanCreationAnswerInput,
  PlanCreationAnswerSummary,
  PlanCreationCardModel,
  PlanCreationOpenQuestion,
  PlanWorkoutContent,
} from "@enduragent/coach-contract";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createChatController } from "../src/chat/controller";
import { refreshOpenFtpQuestion } from "../src/page-wiring";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE } from "../src/state/chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { WorkoutContentDetail, WorkoutContentMeta } from "../src/ui/calendar/WorkoutContent";
import { PlanCreationDraftCards } from "../src/ui/chat/PlanCreationDraftCards";
import { PlanCreationQuestionCard } from "../src/ui/chat/PlanCreationQuestionCard";
import { renderLocalized } from "./language-harness";
import { planCreationDraft } from "./plan-creation-draft-fixtures";

type FtpQuestion = Extract<PlanCreationOpenQuestion, { kind: "ftp-question" }>;

const testRow = {
  choice: "test-first",
  label: "Plan a 20-minute test first",
  detail:
    "Your Plan starts with the test on Mon 5 Jan. Targets are by feel until it sets your FTP.",
} as const;
const byFeelRow = {
  choice: "by-feel",
  label: "Build without an FTP for now (targets by feel)",
  detail: "Workouts go to intervals.icu without watts. Set an FTP later and they get targets.",
} as const;
const eftpRow = {
  choice: "eftp",
  watts: 276,
  label: "Use 276 W as my FTP",
  detail:
    "intervals.icu’s estimate from your rides (eFTP). Set as your FTP in intervals.icu when you approve your first two weeks.",
} as const;
const typedRow = (estimateWatts: number | null) => ({
  label: "Type my FTP",
  detail: "Whole watts, from 50 to 600.",
  estimateWatts,
});

function question(overrides: Partial<FtpQuestion> = {}): FtpQuestion {
  return {
    kind: "ftp-question",
    step: { current: 10, total: 10 },
    prompt: "Set your FTP before the Plan is built",
    options: [eftpRow, testRow],
    typedOption: typedRow(276),
    note: "intervals.icu has no FTP for you, only an estimate. Every target is a % of FTP, so this number sets every workout.",
    ...overrides,
  };
}

function renderQuestion(value: FtpQuestion, currentAnswer: PlanCreationAnswerInput | null = null) {
  const onAnswer = vi.fn<(answer: PlanCreationAnswerInput) => void>();
  renderLocalized(
    <PlanCreationQuestionCard
      question={value}
      currentAnswer={currentAnswer}
      editing={false}
      busy={false}
      error={null}
      focusRevision={0}
      onAnswer={onAnswer}
      onLater={vi.fn()}
      onCancel={vi.fn()}
      onEditorOpenChange={vi.fn()}
    />,
  );
  return onAnswer;
}

const rowNames = () =>
  screen
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"))
    .filter((name) => name !== "Later");

function openTyped(): HTMLInputElement {
  fireEvent.click(screen.getByRole("button", { name: "Type my FTP" }));
  const field = screen.getByRole("spinbutton", { name: /Your FTP/u });
  if (!(field instanceof HTMLInputElement)) throw new TypeError("Expected the FTP field");
  return field;
}

describe("the FTP question card", () => {
  it.each([
    ["an eFTP", question(), ["Use 276 W as my FTP", "Plan a 20-minute test first", "Type my FTP"]],
    [
      "no FTP and no eFTP",
      question({ options: [testRow, byFeelRow], typedOption: typedRow(null) }),
      [
        "Plan a 20-minute test first",
        "Build without an FTP for now (targets by feel)",
        "Type my FTP",
      ],
    ],
    [
      "no Ride settings",
      question({ options: [testRow, byFeelRow], typedOption: undefined }),
      ["Plan a 20-minute test first", "Build without an FTP for now (targets by feel)"],
    ],
  ] as const)(
    "shows numbered rows for %s, Type my FTP last with the plus mark",
    (_label, value, names) => {
      renderQuestion(value);
      expect(screen.getByText("Plan creation · question 10 of 10")).toBeVisible();
      expect(
        screen.getByRole("heading", { name: "Set your FTP before the Plan is built" }),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Later" })).toBeVisible();
      expect(rowNames()).toEqual(names);
      const numbers = screen
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-label") !== "Later")
        .map((button) => button.querySelector('[data-parity="choice.row.number"]')?.textContent);
      expect(numbers).toEqual(
        names.map((name, index) => (name === "Type my FTP" ? "" : String(index + 1))),
      );
      expect(screen.getByText(value.note)).toBeVisible();
    },
  );

  it("puts the note under the rows", () => {
    renderQuestion(
      question({ note: "No test: no training day in your Plan has 60 minutes for it." }),
    );
    const note = screen.getByText("No test: no training day in your Plan has 60 minutes for it.");
    const typed = screen.getByRole("button", { name: "Type my FTP" });
    expect(typed.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["Use 276 W as my FTP", { kind: "eftp", watts: 276 }],
    ["Plan a 20-minute test first", { kind: "test-first" }],
  ] as const)("answers with one click on %s", (name, ftp) => {
    const onAnswer = renderQuestion(question());
    fireEvent.click(screen.getByRole("button", { name }));
    expect(onAnswer).toHaveBeenCalledWith({ kind: "ftp", ftp });
  });

  it("offers intervals.icu's FTP and the test once intervals.icu has an FTP, with no Type row", () => {
    const intervalsRow = {
      choice: "intervals-ftp",
      label: "Use 281 W from intervals.icu",
      detail: "Your FTP in intervals.icu. The app doesn’t change it.",
    } as const;
    const onAnswer = renderQuestion(
      question({
        options: [
          intervalsRow,
          {
            ...testRow,
            detail:
              "Your Plan starts with the test on Mon 5 Jan. Targets use 281 W until you confirm the FTP it proposes.",
          },
        ],
        typedOption: undefined,
        note: "intervals.icu now has an FTP: 281 W, so the Plan uses it. Every target is a % of FTP.",
      }),
      { kind: "ftp", ftp: { kind: "intervals-ftp" } },
    );
    expect(rowNames()).toEqual(["Use 281 W from intervals.icu", "Plan a 20-minute test first"]);
    const row = screen.getByRole("button", { name: intervalsRow.label });
    expect(row).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(row);
    expect(onAnswer).toHaveBeenCalledWith({ kind: "ftp", ftp: { kind: "intervals-ftp" } });
  });

  it("answers Build without with one click and marks the current answer when editing", () => {
    const onAnswer = renderQuestion(
      question({ options: [testRow, byFeelRow], typedOption: typedRow(null) }),
      { kind: "ftp", ftp: { kind: "by-feel" } },
    );
    const byFeel = screen.getByRole("button", { name: byFeelRow.label });
    expect(byFeel).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: testRow.label })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(byFeel);
    expect(onAnswer).toHaveBeenCalledWith({ kind: "ftp", ftp: { kind: "by-feel" } });
  });
});

describe("Type my FTP", () => {
  it("opens a watts field with its help line and the Back and Continue actions", async () => {
    renderQuestion(question());
    const field = openTyped();
    await waitFor(() => expect(field).toHaveFocus());
    expect(screen.getByText("W")).toBeVisible();
    expect(screen.getByText("Whole watts, from 50 to 600.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Type my FTP" })).toBeVisible();
  });

  it.each(["", "49", "601", "2760", "276.5"])(
    "marks %o invalid on Continue and sends nothing",
    (value) => {
      const onAnswer = renderQuestion(question());
      const field = openTyped();
      fireEvent.change(field, { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(onAnswer).not.toHaveBeenCalled();
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("alert")).toHaveTextContent("Enter whole watts from 50 to 600.");
    },
  );

  it.each([50, 600, 280])("sends %i whole watts", (watts) => {
    const onAnswer = renderQuestion(question());
    fireEvent.change(openTyped(), { target: { value: String(watts) } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onAnswer).toHaveBeenCalledWith({ kind: "ftp", ftp: { kind: "typed", watts } });
  });

  it.each([
    ["376", "376 W is 36% above your eFTP of 276 W. Check it: every target is a % of this number."],
    ["200", "200 W is 28% below your eFTP of 276 W. Check it: every target is a % of this number."],
  ])("warns without blocking when %s W is more than 15%% from the eFTP", (value, warning) => {
    const onAnswer = renderQuestion(question());
    fireEvent.change(openTyped(), { target: { value } });
    expect(screen.getByRole("status")).toHaveTextContent(warning);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onAnswer).toHaveBeenCalledWith({
      kind: "ftp",
      ftp: { kind: "typed", watts: Number(value) },
    });
  });

  it.each([
    ["317 W, 14.9% above", question(), "317"],
    ["235 W, 14.9% below", question(), "235"],
    ["any value with no eFTP", question({ typedOption: typedRow(null) }), "500"],
  ])("does not warn at %s", (_label, value, text) => {
    renderQuestion(value);
    fireEvent.change(openTyped(), { target: { value: text } });
    expect(screen.queryByRole("status")).toBeNull();
  });
});

const ftpSummary = (
  answer: Extract<PlanCreationAnswerInput, { kind: "ftp" }>["ftp"],
  detail: string,
): PlanCreationAnswerSummary => ({
  answerKey: "ftp",
  title: "FTP",
  detail,
  source: { kind: "athlete" },
  question: question(),
  answer: { kind: "ftp", ftp: answer },
});
const restrictionSummary: PlanCreationAnswerSummary = {
  answerKey: "restriction",
  title: "Training Restriction",
  detail: "No training restrictions",
  source: { kind: "athlete" },
  question: {
    kind: "restriction-question",
    step: { current: 9, total: 10 },
    prompt: "Does anything need to limit training right now?",
    options: [
      { kind: "none", label: "No training restrictions" },
      { kind: "no-training", label: "No training for now" },
      { kind: "no-hard-training", label: "No hard training for now" },
      { kind: "max-duration", label: "I have a duration limit" },
    ],
  },
  answer: { kind: "restriction", restriction: { kind: "none" } },
};

const ftpTest: PlanWorkoutContent = {
  version: 1,
  zone: "ftp-test",
  load: 53,
  why: "set-ftp",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 840, target: { kind: "ramp", from: 45, to: 65 } },
    },
    {
      kind: "repeat",
      times: 2,
      steps: [
        { part: "interval", seconds: 60, target: { kind: "steady", percent: 110 } },
        { part: "recovery", seconds: 120, target: { kind: "steady", percent: 50 } },
      ],
    },
    {
      kind: "step",
      step: { part: "recovery", seconds: 300, target: { kind: "steady", percent: 50 } },
    },
    { kind: "step", step: { part: "main", seconds: 1200, target: { kind: "max" } } },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 900, target: { kind: "steady", percent: 45 } },
    },
  ],
};

const enduranceRide: PlanWorkoutContent = {
  version: 1,
  zone: "endurance",
  load: 42,
  why: "endurance",
  blocks: [
    {
      kind: "step",
      step: { part: "main", seconds: 3600, target: { kind: "steady", percent: 65 } },
    },
  ],
};

function draftWith(summaries: PlanCreationAnswerSummary[], withTest = true) {
  const draft = planCreationDraft(summaries);
  const first = withTest
    ? { id: "w1-ftp-test", name: "FTP test", kind: "ftp-test" as const, content: ftpTest }
    : { id: "w1-ride", name: "Endurance ride", kind: "endurance" as const, content: enduranceRide };
  return {
    ...draft,
    mode: "fixed" as const,
    weeks: draft.weeks.map((week) =>
      week.number === 1
        ? {
            ...week,
            workouts: [
              {
                ...first,
                date: "1998-09-07",
                minutes: 60,
                pinned: false,
                guidance: "Use comfortable perceived effort or your known heart-rate guidance",
                power: null,
              },
            ],
          }
        : week,
    ),
  };
}

function renderDraft(
  summaries: PlanCreationAnswerSummary[],
  ftpWatts: number | null = null,
  withTest = true,
) {
  const draft = draftWith(summaries, withTest);
  const model: PlanCreationCardModel = {
    creationId: "creation-ftp",
    version: 12,
    status: "review",
    draft,
    draftStale: false,
    calendarWindow: null,
    pendingCheck: null,
    pendingCommitment: null,
    readiness: "ready",
    answeredSummaries: summaries,
    openQuestion: null,
    ftpWatts,
  };
  renderLocalized(<PlanCreationDraftCards model={model} draft={draft} onEditAnswers={vi.fn()} />);
}

const guidance = () =>
  within(screen.getByRole("table", { name: "How this Plan was built" }))
    .getByText("Guidance")
    .closest('[role="row"]');

beforeEach(() => {
  const state = useEnduragentStore.getState();
  useEnduragentStore.setState({
    chat: { ...EMPTY_CHAT_SURFACE, planCreationLoaded: true },
    chatActions: null,
    planLibrary: { status: "loading", value: null },
    planLibraryActions: null,
    settings: state.settings,
  });
});

describe("the Draft with an FTP answer", () => {
  it("shows the FTP row after Training restriction in Draft inputs", () => {
    renderDraft([
      restrictionSummary,
      ftpSummary({ kind: "eftp", watts: 276 }, "276 W, set in intervals.icu when you approve"),
    ]);
    const rows = within(screen.getByRole("table", { name: "Draft inputs" }))
      .getAllByRole("row")
      .map((row) => row.textContent ?? "");
    const restriction = rows.findIndex((row) =>
      row.startsWith("Training restriction · your answer"),
    );
    expect(rows[restriction + 1]).toBe(
      "FTP · your answer276 W, set in intervals.icu when you approve",
    );
  });

  it.each([
    [ftpSummary({ kind: "eftp", watts: 276 }, "276 W"), null, "Targets as % of FTP 276 W."],
    [ftpSummary({ kind: "typed", watts: 281 }, "281 W"), null, "Targets as % of FTP 281 W."],
    [
      ftpSummary({ kind: "test-first" }, "Test first, on Mon 7 Sept"),
      null,
      "Targets by feel until your FTP test sets an FTP.",
    ],
    [
      ftpSummary({ kind: "by-feel" }, "None for now, targets by feel"),
      null,
      "Targets by feel until an FTP is set.",
    ],
    [null, null, "Targets by feel until an FTP is set."],
    [
      ftpSummary({ kind: "typed", watts: 281 }, "281 W"),
      290,
      "Targets as % of your FTP in intervals.icu.",
    ],
  ] as const)(
    "reads guidance for %o with intervals.icu FTP %o as %s",
    (summary, ftpWatts, line) => {
      renderDraft(summary === null ? [] : [summary], ftpWatts);
      expect(guidance()).toHaveTextContent(line);
    },
  );

  it("reads intervals.icu's FTP as the intervals.icu guidance line", () => {
    renderDraft([ftpSummary({ kind: "intervals-ftp" }, "281 W from intervals.icu")]);
    expect(guidance()).toHaveTextContent("Targets as % of your FTP in intervals.icu.");
  });

  it("goes back to by-feel guidance when a Change removed the test", () => {
    renderDraft([ftpSummary({ kind: "test-first" }, "Test first, on Mon 7 Sept")], null, false);
    expect(guidance()).toHaveTextContent("Targets by feel until an FTP is set.");
  });

  it("lists the test in the outline as FTP test · 60 min, without watts", () => {
    renderDraft([ftpSummary({ kind: "test-first" }, "Test first, on Mon 7 Sept")]);
    expect(screen.getByText("FTP test · 60 min")).toBeVisible();
    expect(screen.queryByText(/\d+ W\b/u)).toBeNull();
  });
});

describe("the FTP test's workout card", () => {
  const rows = () =>
    within(screen.getByRole("list", { name: "Steps" }))
      .getAllByRole("listitem")
      .map((row) => [...row.children].map((cell) => cell.textContent));

  it("shows the all-out step as All out, steady with the target Max, by feel", () => {
    renderLocalized(
      <>
        <WorkoutContentMeta content={ftpTest} />
        <WorkoutContentDetail content={ftpTest} ftp={null} />
      </>,
    );
    expect(screen.getByText("Load ≈ 53")).toBeVisible();
    expect(screen.getByText("FTP test")).toBeVisible();
    expect(rows()[3]).toEqual(["20m", "All out, steady", "Max"]);
    expect(screen.getByText("Targets by feel until an FTP is set.")).toBeVisible();
    expect(
      screen.getByText(
        "Sets your FTP: the coach proposes 95% of your best 20 minutes, and you confirm it.",
      ),
    ).toBeVisible();
  });

  it("keeps Max with no watts when an FTP is known", () => {
    renderLocalized(
      <WorkoutContentDetail content={ftpTest} ftp={{ watts: 276, dateKey: 19980105 }} />,
    );
    expect(rows()[3]).toEqual(["20m", "All out, steady", "Max"]);
    expect(rows()[4]?.[2]).toBe("45% · 124 W");
  });
});

describe("the FTP question after a sync", () => {
  const card = (openQuestion: PlanCreationOpenQuestion | null): PlanCreationCardModel => ({
    creationId: "creation-ftp",
    version: 11,
    status: "in-progress",
    draft: null,
    draftStale: false,
    calendarWindow: null,
    pendingCheck: null,
    pendingCommitment: null,
    readiness: "incomplete",
    answeredSummaries: [],
    openQuestion,
    ftpWatts: null,
  });

  it.each([
    ["rereads the open FTP question", question(), 1],
    ["leaves another open question alone", null, 0],
  ] as const)("%s", (_name, open, calls) => {
    useEnduragentStore.setState({
      chat: { ...useEnduragentStore.getState().chat, planCreation: card(open) },
    });
    const refresh = vi.fn();
    refreshOpenFtpQuestion(useEnduragentStore, refresh);
    expect(refresh).toHaveBeenCalledTimes(calls);
  });

  it("rereads the open FTP question through the Plan creation read alone", async () => {
    const before = card(question());
    const after = { ...card(question({ typedOption: typedRow(281) })), version: 12 };
    const call = vi
      .fn()
      .mockResolvedValueOnce({ deliveries: [], planCreation: before })
      .mockResolvedValueOnce({ deliveries: [], planCreation: after });
    const client = { call, close: vi.fn().mockResolvedValue(undefined) };
    const controller = createChatController({
      clients: {
        getClient: vi.fn().mockResolvedValue(client),
        reconnect: vi.fn().mockResolvedValue(client),
        onConnectionOpen: () => vi.fn(),
        close: vi.fn().mockResolvedValue(undefined),
      },
      view: createChatViewAdapter({
        publish: (next) => useEnduragentStore.getState().setChatSurface(next),
      }).view,
      refreshTrainingContext: vi.fn().mockResolvedValue(undefined),
      refreshSpend: vi.fn().mockResolvedValue(undefined),
    });
    controller.refreshPlanCreation();
    await waitFor(() => expect(useEnduragentStore.getState().chat.planCreation).toEqual(before));

    refreshOpenFtpQuestion(useEnduragentStore, () => controller.refreshPlanCreation());

    await waitFor(() => expect(useEnduragentStore.getState().chat.planCreation).toEqual(after));
    expect(call.mock.calls).toEqual([
      ["listPlanningRequests", { chatId: "desktop" }],
      ["listPlanningRequests", { chatId: "desktop" }],
    ]);
    controller.dispose();
  });

  it.each(["before", "after"] as const)(
    "rereads an answered FTP question when the athlete edits it %s the sync",
    async (editWhen) => {
      const answered = (value: FtpQuestion): PlanCreationCardModel => ({
        ...card(null),
        answeredSummaries: [
          { ...ftpSummary({ kind: "eftp", watts: 276 }, "276 W"), question: value },
        ],
      });
      const before = answered(question());
      const after = answered(question({ typedOption: typedRow(281) }));
      const call = vi
        .fn()
        .mockResolvedValueOnce({ deliveries: [], planCreation: before })
        .mockResolvedValueOnce({ deliveries: [], planCreation: after });
      const client = { call, close: vi.fn().mockResolvedValue(undefined) };
      const controller = createChatController({
        clients: {
          getClient: vi.fn().mockResolvedValue(client),
          reconnect: vi.fn().mockResolvedValue(client),
          onConnectionOpen: () => vi.fn(),
          close: vi.fn().mockResolvedValue(undefined),
        },
        view: createChatViewAdapter({
          publish: (next) => useEnduragentStore.getState().setChatSurface(next),
        }).view,
        refreshTrainingContext: vi.fn().mockResolvedValue(undefined),
        refreshSpend: vi.fn().mockResolvedValue(undefined),
      });
      controller.refreshPlanCreation();
      await waitFor(() => expect(useEnduragentStore.getState().chat.planCreation).toEqual(before));

      if (editWhen === "before") controller.editPlanCreation("ftp");
      refreshOpenFtpQuestion(useEnduragentStore, () => controller.refreshPlanCreation());
      if (editWhen === "after") controller.editPlanCreation("ftp");

      await waitFor(() => expect(useEnduragentStore.getState().chat.planCreation).toEqual(after));
      expect(useEnduragentStore.getState().chat.planCreationEditingKey).toBe("ftp");
      expect(call).toHaveBeenCalledTimes(2);
      controller.dispose();
    },
  );
});
