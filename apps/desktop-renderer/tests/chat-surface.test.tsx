import { renderLocalized as render } from "./language-harness";
import { readUiStylesheet } from "./ui-styles";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AttachmentCapabilitiesReadModel,
  ChatAttachmentComposerReadModel,
  CoachDecisionReadModel,
  PlanChangePendingCheck,
} from "@enduragent/coach-contract";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../src/app/Shell";
import {
  EMPTY_CHAT_SURFACE,
  type ChatActions,
  type ChatMessageView,
  type ChatSurfaceState,
} from "../src/state/chat-slice";
import { resetChatStream } from "../src/state/chat-stream";
import { CLOSED_ONBOARDING, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { useEnduragentStore } from "../src/state/store";
import { SLASH_COMMANDS } from "../src/chat/commands";
import { ChatView } from "../src/ui/chat/ChatView";
import { CoachDecisionPanel } from "../src/ui/chat/CoachDecisionPanel";

function stubActions(): ChatActions {
  return {
    closePlanChange: vi.fn(),
    previewPlanChange: vi.fn(),
    applyPlanChange: vi.fn(),
    submit: vi.fn(async () => true),
    chooseAttachments: vi.fn(),
    pasteAttachment: vi.fn(),
    receiveAttachmentAdmissions: vi.fn(),
    saveAttachmentDraftText: vi.fn(),
    removeAttachment: vi.fn(),
    retryAttachment: vi.fn(),
    selectAttachmentWorkout: vi.fn(),
    retryPlanCreationLoad: vi.fn(),
    startPlanCreation: vi.fn(),
    setPlanCreation: vi.fn(),
    quickChangePlanCreation: vi.fn(),
    editPlanCreationStep: vi.fn(),
    readPlanCreationLimits: vi.fn(),
    removePlanCreationLimit: vi.fn(),
    confirmPlanCreationLimits: vi.fn(),
    openPlanCreation: vi.fn(),
    openPlanCreationDiscard: vi.fn(),
    cancelPlanCreationDiscard: vi.fn(),
    confirmPlanCreationDiscard: vi.fn(),
    openPlanCreationActivate: vi.fn(),
    cancelPlanCreationActivate: vi.fn(),
    confirmPlanCreationActivate: vi.fn(),
    stop: vi.fn(),
    removeQueued: vi.fn(),
    runQueuedCommand: vi.fn(),
    retryQueuedTurn: vi.fn(),
    retry: vi.fn(),
    discardRetry: vi.fn(),
    loadEarlier: vi.fn(),
    loadLater: vi.fn(),
    loadTimelineWindow: vi.fn(),
    searchTimeline: vi.fn(),
    listTimelineDays: vi.fn(),
    retryHydration: vi.fn(),
    retryMigration: vi.fn(),
    retryDecision: vi.fn(),
    retryFirstSync: vi.fn(),
    openOpenRouterCredits: vi.fn(),
    recheckHeldAi: vi.fn(),
    answerDecision: vi.fn(),
    skipDecision: vi.fn(),
  };
}

function setChat(patch: Partial<ChatSurfaceState>): void {
  act(() => {
    useEnduragentStore.setState({ chat: { ...useEnduragentStore.getState().chat, ...patch } });
  });
}

function Harness(): ReactElement {
  return <ChatView />;
}

function connectIntervals(): void {
  const onboarding = useEnduragentStore.getState().onboarding;
  useEnduragentStore.setState({
    onboarding: {
      ...onboarding,
      wizard: {
        ...onboarding.wizard,
        credentialStatus: { ...onboarding.wizard.credentialStatus, "intervals-icu": "configured" },
      },
    },
  });
}

function composer(): HTMLTextAreaElement {
  const element = document.querySelector("textarea#message");
  if (!(element instanceof HTMLTextAreaElement)) throw new TypeError("composer missing");
  return element;
}

const ATTACHMENT_CAPABILITIES: AttachmentCapabilitiesReadModel = {
  schemaVersion: 1,
  active: { provider: "test", model: "vision", transport: "test" },
  documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
  completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
  plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
  images: {
    enabled: true,
    mediaTypes: ["image/png", "image/jpeg", "image/webp"],
    reason: "supported",
    source: "maintained_catalogue",
    checkedAt: "2026-08-26T00:00:00.000Z",
  },
};

function attachmentSurface(
  attachment: NonNullable<ChatAttachmentComposerReadModel["draft"]>["attachments"][number],
  text = "Review this",
  state: "active" | "restored" = "active",
): ChatAttachmentComposerReadModel {
  return {
    schemaVersion: 1,
    capabilities: ATTACHMENT_CAPABILITIES,
    draft: {
      schemaVersion: 1,
      chatId: "desktop",
      text,
      state,
      updatedAt: "2026-08-26T00:00:00.000Z",
      attachments: [attachment],
    },
  };
}

function unansweredDecision(): Extract<CoachDecisionReadModel, { status: "unanswered" }> {
  return {
    decisionId: "decision-1",
    chatId: "desktop",
    messageId: "message-1",
    question: "Choose tomorrow’s priority.",
    status: "unanswered",
    options: [
      {
        id: "recovery",
        label: "Prioritize recovery",
        description: "Choose an easy day to protect the weekend session.",
        recommended: true,
        consequence: "Tomorrow becomes a recovery day.",
      },
      {
        id: "tempo",
        label: "Keep the tempo session",
        description: "Keep the planned workout if your legs feel normal.",
        recommended: false,
        consequence: "Tomorrow keeps the planned tempo session.",
      },
    ],
  };
}

let actions: ChatActions;

describe("chat surface", () => {
  beforeEach(() => {
    actions = stubActions();
    useEnduragentStore.setState({
      activeView: "chat",
      runtimeReady: true,
      chat: EMPTY_CHAT_SURFACE,
      firstSync: { status: "idle" },
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: { status: "loading", value: null },
      planSurface: { status: "loading", value: null },
      chatActions: actions,
      onboarding: READY_ONBOARDING,
    });
  });

  afterEach(() => {
    useEnduragentStore.setState({
      chat: EMPTY_CHAT_SURFACE,
      firstSync: { status: "idle" },
      training: EMPTY_TRAINING_SURFACE,
      planLibrary: { status: "loading", value: null },
      planSurface: { status: "loading", value: null },
      chatActions: null,
      onboarding: CLOSED_ONBOARDING,
    });
    resetChatStream();
  });

  it("renders no completed Plan creation transcript content", () => {
    render(<Harness />);
    setChat({
      planCreation: null,
      planCreationLoaded: true,
      timeline: [{ kind: "plan-creation", model: null }],
    });
    expect(screen.queryByText("Plan activated locally.")).toBeNull();
    expect(screen.queryByRole("region", { name: "Plan Creation" })).toBeNull();
    expect(document.querySelector(".chat-notice")).not.toBeVisible();
  });

  it("preserves and focuses the draft after enqueue failure and clears only after acknowledgment", async () => {
    const user = userEvent.setup();
    let reject!: (error: Error) => void;
    const failed = new Promise<boolean>((_resolve, fail) => {
      reject = fail;
    });
    vi.mocked(actions.submit).mockReturnValueOnce(failed).mockResolvedValueOnce(true);
    render(<Harness />);
    const input = composer();
    await user.type(input, "Keep this draft");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(input).toHaveValue("Keep this draft");
    reject(new Error("durable enqueue failed"));
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue("Keep this draft");

    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(input).toHaveValue(""));
  });

  describe("Coach decision", () => {
    it("blocks normal Send and submits a numbered option through the decision action", async () => {
      const user = userEvent.setup();
      setChat({
        decision: unansweredDecision(),
        sendDisabled: true,
        inputDisabled: false,
      });
      render(<Harness />);

      expect(screen.getByText("Coach needs your answer")).toBeVisible();
      expect(screen.getByRole("heading", { name: "Choose tomorrow’s priority." })).toBeVisible();
      expect(screen.getByText("Recommended")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
      expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

      await user.click(screen.getByRole("button", { name: /Keep the tempo session/u }));
      expect(actions.answerDecision).toHaveBeenCalledWith("decision-1", {
        kind: "option",
        optionId: "tempo",
      });
      await user.keyboard("{Escape}");
      expect(actions.skipDecision).toHaveBeenCalledWith("decision-1");
    });

    it("ignores Escape and number shortcuts while ChatView is hidden behind another view", async () => {
      const user = userEvent.setup();
      setChat({
        decision: unansweredDecision(),
        sendDisabled: true,
        inputDisabled: false,
      });
      render(<Shell onReady={() => {}} />);

      await user.click(screen.getByRole("button", { name: "Calendar" }));
      expect(useEnduragentStore.getState().activeView).toBe("calendar");

      await user.keyboard("1");
      await user.keyboard("{Escape}");
      expect(actions.answerDecision).not.toHaveBeenCalled();
      expect(actions.skipDecision).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Coach" }));
      expect(useEnduragentStore.getState().activeView).toBe("chat");

      await user.keyboard("1");
      expect(actions.answerDecision).toHaveBeenCalledWith("decision-1", {
        kind: "option",
        optionId: "recovery",
      });
      await user.keyboard("{Escape}");
      expect(actions.skipDecision).toHaveBeenCalledWith("decision-1");
    });

    it("keeps surface-backed CoachDecisionPanel shortcuts active on another view", async () => {
      const user = userEvent.setup();
      const surface = {
        decision: unansweredDecision(),
        phase: "idle" as const,
        answerLabel: null,
        error: null,
        loadError: null,
        answer: vi.fn(),
        skip: vi.fn(),
        retry: vi.fn(),
      };
      act(() => {
        useEnduragentStore.getState().setActiveView("calendar");
      });
      render(<CoachDecisionPanel onCustomOpenChange={vi.fn()} surface={surface} />);

      await user.keyboard("1");
      expect(surface.answer).toHaveBeenCalledWith("decision-1", {
        kind: "option",
        optionId: "recovery",
      });
      await user.keyboard("{Escape}");
      expect(surface.skip).toHaveBeenCalledWith("decision-1");
    });

    it("replaces all options with one custom editor and preserves the normal draft", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      const normalComposer = composer();
      await user.type(normalComposer, "Keep this draft");
      setChat({ decision: unansweredDecision(), sendDisabled: true, inputDisabled: false });

      await user.click(screen.getByRole("button", { name: /Something else/u }));
      expect(screen.queryByRole("button", { name: /Prioritize recovery/u })).toBeNull();
      expect(composer()).toBe(normalComposer);
      expect(normalComposer).toBeDisabled();
      expect(normalComposer).toHaveValue("Keep this draft");
      expect(normalComposer).toHaveAttribute("placeholder", "Finish your answer above");
      const custom = screen.getByLabelText("What would work better?");
      expect(
        document.querySelector('[data-pending-navigation-source="coach-decision:decision-1"]'),
      ).toContainElement(custom);
      await user.type(custom, "Move tempo to Thursday");
      const back = screen.getByRole("button", { name: "Back" });
      const continueButton = screen.getByRole("button", { name: "Continue" });
      expect(
        back.compareDocumentPosition(continueButton) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      await user.click(continueButton);
      expect(actions.answerDecision).toHaveBeenCalledWith("decision-1", {
        kind: "custom",
        text: "Move tempo to Thursday",
      });
      await user.click(back);
      expect(composer()).toHaveValue("Keep this draft");
      expect(composer()).toBeEnabled();
      expect(screen.getByRole("button", { name: /Something else/u })).toHaveFocus();
    });

    it("keeps Stop responding live under the locked message box while the custom editor is open", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({
        decision: unansweredDecision(),
        sendDisabled: true,
        inputDisabled: false,
        status: "streaming",
      });

      await user.click(screen.getByRole("button", { name: /Something else/u }));
      const custom = screen.getByLabelText("What would work better?");
      expect(composer()).toBeDisabled();
      expect(composer()).toHaveAttribute("placeholder", "Coach is replying…");
      const stop = screen.getByRole("button", { name: "Stop responding" });
      expect(stop).toBeEnabled();

      await user.type(custom, "/plan{Enter}");
      expect(actions.submit).not.toHaveBeenCalled();
      await user.click(stop);
      expect(actions.stop).toHaveBeenCalledTimes(1);

      setChat({ status: "interrupted" });
      expect(composer()).toBeDisabled();
      expect(composer()).toHaveAttribute("placeholder", "Finish your answer above");
      expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    });

    it("unlocks the message box with its draft when the decision closes while its custom editor is open", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      await user.type(composer(), "Keep this draft");
      setChat({ decision: unansweredDecision(), sendDisabled: true, inputDisabled: false });

      await user.click(screen.getByRole("button", { name: /Something else/u }));
      expect(screen.getByLabelText("What would work better?")).toBeVisible();
      expect(composer()).toBeDisabled();

      setChat({ decision: null, sendDisabled: false });

      expect(screen.queryByLabelText("What would work better?")).toBeNull();
      expect(composer()).toBeEnabled();
      expect(composer()).toHaveValue("Keep this draft");
    });

    it("shows continuing and relaunch recovery states", () => {
      const pending: CoachDecisionReadModel = {
        ...unansweredDecision(),
        status: "answered",
        answer: { kind: "option", optionId: "recovery" },
        consequence: "Tomorrow becomes a recovery day.",
        continuation: { continuationId: "continuation-1", status: "pending" },
      };
      setChat({
        decision: pending,
        decisionPhase: "continuing",
        decisionAnswerLabel: "Prioritize recovery",
        sendDisabled: true,
        inputDisabled: false,
      });
      const { rerender } = render(<Harness />);
      expect(screen.getByText("Continuing with your choice…")).toBeVisible();

      setChat({ decisionPhase: "recovering" });
      rerender(<Harness />);
      expect(screen.getByText("Finishing your saved choice…")).toBeVisible();
      expect(screen.getByText(/was saved before Enduragent reopened/u)).toBeVisible();
    });

    it("shows a settled retry state when a saved continuation stops", async () => {
      const user = userEvent.setup();
      const pending: CoachDecisionReadModel = {
        ...unansweredDecision(),
        status: "answered",
        answer: { kind: "option", optionId: "recovery" },
        consequence: "Tomorrow becomes a recovery day.",
        continuation: { continuationId: "continuation-1", status: "pending" },
      };
      setChat({
        decision: pending,
        decisionPhase: "recovering",
        decisionAnswerLabel: "Prioritize recovery",
        decisionError: "Response stopped. Your partial response is preserved.",
        sendDisabled: true,
        inputDisabled: false,
      });
      render(<Harness />);

      const title = screen.getByText("Your choice is saved");
      const panel = title.closest("section");
      expect(panel).not.toBeNull();
      expect(panel).not.toHaveAttribute("aria-busy");
      expect(panel?.querySelector(".animate-spin")).toBeNull();
      expect(screen.getByText("Prioritize recovery")).toBeVisible();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Response stopped. Your partial response is preserved.",
      );
      expect(screen.queryByText(/before Enduragent reopened/u)).toBeNull();
      expect(screen.queryByText("Finishing your saved choice…")).toBeNull();

      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(actions.retryDecision).toHaveBeenCalledOnce();
    });

    it("surfaces a decision hydration failure with a reconnect action", async () => {
      const user = userEvent.setup();
      setChat({
        decisionLoadError: "We couldn’t check for a saved Coach question.",
        sendDisabled: true,
        inputDisabled: false,
      });
      render(<Harness />);

      expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
      expect(screen.getByRole("alert")).toHaveTextContent("saved Coach question");
      await user.click(screen.getByRole("button", { name: "Reconnect" }));
      expect(actions.retryDecision).toHaveBeenCalledOnce();
    });

    it("renders recorded and skipped consequences as compact transcript items", () => {
      setChat({
        timeline: [
          {
            kind: "choice",
            choice: {
              id: "decision-1",
              label: "Prioritize recovery",
              consequence: "Tomorrow becomes a recovery day.",
              skipped: false,
              historical: false,
            },
          },
          {
            kind: "choice",
            choice: {
              id: "decision-2",
              label: "Question skipped",
              consequence: "No coaching choice was applied.",
              skipped: true,
              historical: true,
            },
          },
          {
            kind: "choice",
            choice: {
              id: "decision-3",
              label: "Move tempo to Thursday",
              consequence: null,
              skipped: false,
              historical: true,
            },
          },
        ],
      });
      render(<Harness />);

      expect(screen.getAllByLabelText("Choice consequence")).toHaveLength(3);
      expect(screen.getByText("Prioritize recovery")).toBeVisible();
      expect(screen.getByText("Question skipped")).toBeVisible();
      expect(screen.getAllByText("Move tempo to Thursday")).toHaveLength(1);
    });

    it("leaves provider text fallback as an ordinary Coach response", () => {
      setChat({
        messages: [
          {
            id: "fallback",
            role: "coach",
            delivery: "complete",
            historical: false,
            text: "1. Prioritize recovery\n2. Keep the tempo session\nYou can answer in your own words or say skip.",
          },
        ],
        timeline: [
          {
            kind: "message",
            message: {
              id: "fallback",
              role: "coach",
              delivery: "complete",
              historical: false,
              text: "1. Prioritize recovery\n2. Keep the tempo session\nYou can answer in your own words or say skip.",
            },
          },
        ],
      });
      render(<Harness />);

      expect(screen.queryByText("Coach needs your answer")).toBeNull();
      expect(screen.getByText(/Prioritize recovery/u)).toBeVisible();
    });
  });

  describe("Reading room shell", () => {
    it("renders one quiet header and toggles the wide Training context", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      expect(screen.getByRole("heading", { name: "Coach" })).toBeInTheDocument();
      expect(screen.getByRole("complementary", { name: "Training context" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Hide training context" }));
      expect(screen.queryByRole("complementary", { name: "Training context" })).toBeNull();
      expect(screen.getByRole("button", { name: "Show training context" })).toBeInTheDocument();
    });

    it("keeps compact drawer focus trapped and lets Escape restore its trigger", async () => {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(private readonly callback: ResizeObserverCallback) {}

          observe(): void {
            this.callback(
              [{ contentRect: { width: 760 } } as ResizeObserverEntry],
              this as unknown as ResizeObserver,
            );
          }

          disconnect(): void {}

          unobserve(): void {}
        },
      );
      const user = userEvent.setup();
      setChat({ decision: unansweredDecision(), sendDisabled: true, inputDisabled: false });

      try {
        render(<Harness />);
        const trigger = await screen.findByRole("button", { name: "Show training context" });
        await user.click(trigger);
        const dialog = screen.getByRole("dialog", { name: "Training context" });

        await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
        await user.tab();
        await user.tab();
        await user.tab({ shift: true });
        await user.tab({ shift: true });
        expect(dialog).toBeInTheDocument();
        expect(trigger).not.toHaveFocus();
        await user.keyboard("{Escape}");

        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await waitFor(() => expect(trigger).toHaveFocus());
        expect(actions.skipDecision).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("projects only available workout, Load, and cycling-anchor facts", () => {
      act(() => {
        useEnduragentStore.setState({
          planSurface: {
            status: "ready",
            value: {
              schemaVersion: 1,
              status: "ready",
              asOfDateKey: 19980825,
              plan: {
                id: "plan-1",
                name: "Eight-week consistency",
                goal: "Build consistency",
                lifecycle: "active",
                startDateKey: 19980824,
                targetDateKey: null,
                currentWeek: 1,
                totalWeeks: 8,
                phase: "Base",
                weekStartDateKey: 19980824,
                weekEndDateKey: 19980830,
                workouts: [
                  {
                    id: "workout-1",
                    dateKey: 19980825,
                    sport: "cycling",
                    name: "Tempo builder",
                    durationSeconds: 3_600,
                    origin: "coach",
                    navigation: { destination: "plan", focus: "workout", entityId: "workout-1" },
                  },
                  {
                    id: "workout-2",
                    dateKey: 19980827,
                    sport: "cycling",
                    name: "Recovery spin",
                    durationSeconds: 2_700,
                    origin: "coach",
                    navigation: { destination: "plan", focus: "workout", entityId: "workout-2" },
                  },
                ],
                todayWorkout: {
                  id: "workout-1",
                  dateKey: 19980825,
                  sport: "cycling",
                  name: "Tempo builder",
                  durationSeconds: 3_600,
                  origin: "coach",
                  navigation: { destination: "plan", focus: "workout", entityId: "workout-1" },
                },
                navigation: { destination: "plan", focus: "active-plan", entityId: "plan-1" },
              },
            },
          },
          training: {
            ...EMPTY_TRAINING_SURFACE,
            status: "ready",
            trainingContext: {
              ...EMPTY_TRAINING_SURFACE.trainingContext,
              plan: {
                kind: "computed",
                asOf: "1998-08-24",
                items: [
                  {
                    id: "workout-1",
                    date: "1998-08-25",
                    name: "Tempo builder",
                    category: "cycling",
                    workoutType: "Tempo",
                  },
                  {
                    id: "workout-2",
                    date: "1998-08-27",
                    name: "Recovery spin",
                    category: "cycling",
                    workoutType: "Recovery",
                  },
                ],
              },
              cyclingLoad: {
                kind: "computed",
                asOf: "1998-08-24",
                source: "intervals.icu",
                windowDays: 7,
                value: 42,
                activityCount: 4,
                missingLoadCount: 0,
              },
              anchorZones: {
                kind: "computed",
                asOf: "1998-08-24",
                anchor: {
                  watts: 182,
                  validFrom: "1998-08-01",
                  source: "manual",
                  confidence: "manual",
                  ageDays: 23,
                  stalenessBand: "fresh",
                  stale: false,
                },
                zones: Array.from({ length: 6 }, (_, index) => ({
                  name: `Zone ${index + 1}`,
                  range: `${index + 1} W`,
                  overlaps: false,
                })),
              },
            },
          },
        });
      });

      render(<Harness />);
      const context = screen.getByRole("complementary", { name: "Training context" });
      expect(context).toHaveTextContent("Tempo builder");
      expect(context).toHaveTextContent("60 min · cycling");
      expect(context).toHaveTextContent("Eight-week consistency");
      expect(context).toHaveTextContent("Week 1 of 8 · Base");
      expect(context).toHaveTextContent("4 cycling activities · 7 days");
      expect(context).toHaveTextContent("182 W");
      expect(context).not.toHaveTextContent(/Fitness|Fatigue|Form|Memory|Updated|Fresh 2m/u);
    });

    it("counts a single recent cycling activity in the singular", () => {
      act(() => {
        useEnduragentStore.setState({
          training: {
            ...EMPTY_TRAINING_SURFACE,
            status: "ready",
            trainingContext: {
              ...EMPTY_TRAINING_SURFACE.trainingContext,
              cyclingLoad: {
                kind: "computed",
                asOf: "1998-08-24",
                source: "intervals.icu",
                windowDays: 7,
                value: 38,
                activityCount: 1,
                missingLoadCount: 0,
              },
            },
          },
        });
      });

      render(<Harness />);
      const context = screen.getByRole("complementary", { name: "Training context" });
      expect(context).toHaveTextContent("1 cycling activity · 7 days");
      expect(context).not.toHaveTextContent("1 cycling activities");
    });

    it("keeps unavailable and saved-context states explicit", () => {
      render(<Harness />);
      expect(screen.getByText("Loading training context…")).toBeVisible();

      act(() => {
        useEnduragentStore.setState({
          training: { ...EMPTY_TRAINING_SURFACE, status: "unavailable" },
        });
      });
      expect(screen.getByText("Training context is temporarily unavailable.")).toBeVisible();

      act(() => {
        useEnduragentStore.setState({
          training: { ...EMPTY_TRAINING_SURFACE, status: "refresh-unavailable" },
        });
      });
      expect(screen.getByText("Showing saved context; refresh is unavailable.")).toBeVisible();
    });
  });

  describe("slash popup", () => {
    it("filters as the athlete types after a slash", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/");
      expect(screen.getAllByRole("option")).toHaveLength(SLASH_COMMANDS.length);

      await user.keyboard("st");
      expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
        "/statusCheck current fitness, fatigue, and form",
      ]);

      await user.keyboard("zz");
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("does not offer /review, which the ride cards replace", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/rev");
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("closes once the draft carries whitespace", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/plan");
      expect(screen.getByRole("listbox", { name: "Commands" })).toBeInTheDocument();

      await user.keyboard(" ");
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("exposes the command list as the composer's active suggestion list", async () => {
      const user = userEvent.setup();
      connectIntervals();
      render(<Harness />);
      const input = composer();

      expect(input).toHaveAttribute("role", "combobox");
      expect(input).toHaveAttribute("aria-autocomplete", "list");
      expect(input).toHaveAttribute("aria-expanded", "false");
      expect(input).not.toHaveAttribute("aria-controls");
      expect(input).not.toHaveAttribute("aria-activedescendant");

      await user.click(input);
      await user.keyboard("/s");

      const listbox = screen.getByRole("listbox", { name: "Commands" });
      const options = screen.getAllByRole("option");
      const first = options.at(0);
      const second = options.at(1);
      if (first === undefined || second === undefined) {
        throw new TypeError("command options missing");
      }
      expect(input).toHaveAttribute("aria-expanded", "true");
      expect(input).toHaveAttribute("aria-controls", listbox.id);
      expect(input).toHaveAttribute("aria-activedescendant", first.id);

      await user.keyboard("{ArrowDown}");
      expect(input).toHaveAttribute("aria-activedescendant", second.id);

      await user.keyboard("{Escape}");
      expect(input).toHaveAttribute("aria-expanded", "false");
      expect(input).not.toHaveAttribute("aria-controls");
      expect(input).not.toHaveAttribute("aria-activedescendant");
      expect(document.activeElement).toBe(input);
    });

    it("moves the selection with the arrow keys and accepts with Enter", async () => {
      const user = userEvent.setup();
      connectIntervals();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/s");
      expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");

      await user.keyboard("{ArrowDown}");
      expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");

      await user.keyboard("{ArrowUp}{ArrowUp}");
      expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");

      await user.keyboard("{Enter}");
      expect(composer()).toHaveValue("/sync ");
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(actions.submit).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(composer());
    });

    it("keeps /sync visible but greyed with a reason until intervals.icu is connected", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/s");
      const sync = screen.getByRole("option", { name: /^\/sync/u });
      expect(sync).toHaveAttribute("aria-disabled", "true");
      expect(sync).toHaveTextContent("/syncConnect intervals.icu in Settings to use this.");
      expect(screen.getByRole("option", { name: /^\/status/u })).not.toHaveAttribute(
        "aria-disabled",
      );

      act(() => {
        connectIntervals();
      });
      expect(sync).not.toHaveAttribute("aria-disabled");
      expect(sync).toHaveTextContent("/syncForce-refresh training data from intervals.icu");
    });

    it("skips /sync with the arrow keys and the pointer while intervals.icu is not connected", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      const input = composer();

      await user.click(input);
      await user.keyboard("/s");
      const status = screen.getByRole("option", { name: /^\/status/u });
      const sync = screen.getByRole("option", { name: /^\/sync/u });
      expect(input).toHaveAttribute("aria-activedescendant", status.id);

      await user.keyboard("{ArrowDown}");
      expect(input).toHaveAttribute("aria-activedescendant", status.id);
      await user.keyboard("{ArrowUp}");
      expect(input).toHaveAttribute("aria-activedescendant", status.id);

      await user.hover(sync);
      expect(sync).toHaveAttribute("aria-selected", "false");
      await user.click(sync);
      expect(input).toHaveValue("/s");
      expect(document.activeElement).toBe(input);

      await user.keyboard("{Enter}");
      expect(input).toHaveValue("/status ");
    });

    it("neither sends nor inserts /sync when it is the only match and intervals.icu is not connected", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      const input = composer();

      await user.click(input);
      await user.keyboard("/sync");
      expect(screen.getByRole("option", { name: /^\/sync/u })).toHaveAttribute(
        "aria-selected",
        "false",
      );
      expect(input).not.toHaveAttribute("aria-activedescendant");

      await user.keyboard("{Tab}{Enter}");
      expect(input).toHaveValue("/sync");
      expect(actions.submit).not.toHaveBeenCalled();
      expect(screen.getByRole("listbox", { name: "Commands" })).toBeInTheDocument();
    });

    it("accepts a command on click without sending it", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/wor");
      setChat({ status: "streaming", sendDisabled: true });
      await user.click(screen.getByRole("option", { name: /\/workout/u }));

      expect(composer()).toHaveValue("/workout ");
      expect(actions.submit).not.toHaveBeenCalled();
    });

    it("persists an accepted slash command and keeps it while a custom editor is open", async () => {
      const user = userEvent.setup();
      setChat({ decision: unansweredDecision(), sendDisabled: true, inputDisabled: false });
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/wor");
      await user.click(screen.getByRole("option", { name: /\/workout/u }));
      expect(composer()).toHaveValue("/workout ");

      await user.click(screen.getByRole("button", { name: /Something else/u }));
      expect(composer()).toHaveValue("/workout ");
      await waitFor(() =>
        expect(actions.saveAttachmentDraftText).toHaveBeenCalledWith("/workout "),
      );

      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(composer()).toHaveValue("/workout ");
    });

    it("flushes a pending debounced draft when Composer unmounts before the timer fires", () => {
      vi.useFakeTimers();
      try {
        const view = render(<Harness />);
        fireEvent.change(composer(), { target: { value: "Unsaved draft before unmount" } });
        expect(actions.saveAttachmentDraftText).not.toHaveBeenCalled();

        view.unmount();

        expect(actions.saveAttachmentDraftText).toHaveBeenCalledWith(
          "Unsaved draft before unmount",
        );
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it("closes on Escape and keeps the draft", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("/pl");
      await user.keyboard("{Escape}");

      expect(screen.queryByRole("listbox")).toBeNull();
      expect(composer()).toHaveValue("/pl");
    });
  });

  describe("composer", () => {
    it("gives the composer and adjacent work one unclipped outer shell", () => {
      render(<Harness />);
      const form = composer().closest("form");
      const shell = document.querySelector(".composer-shell");

      expect(form).toHaveAttribute("class", "composer relative");
      expect(form).toHaveAttribute("data-parity", "composer");
      expect(composer()).toHaveAttribute("data-parity", "composer.textarea");
      expect(shell).toHaveClass(
        "rounded-card",
        "border",
        "border-line-2",
        "bg-surface",
        "shadow-elev-2",
      );
      expect(shell).not.toHaveClass("overflow-hidden");
      expect(form?.parentElement).toBe(shell);
    });

    it("places the medical disclaimer directly below the composer shell", () => {
      render(<Harness />);

      const disclaimer = screen.getByText(
        "Not medical advice, and not a substitute for a doctor or a certified coach.",
      );
      const form = composer().closest("form");

      expect(form?.parentElement?.nextElementSibling).toBe(disclaimer);
      expect(disclaimer.parentElement).toHaveClass("composer-wrap");
      expect(disclaimer.parentElement).toHaveClass("bg-bg");
      expect(disclaimer.parentElement).toHaveClass("max-h-full");
      expect(disclaimer.parentElement).not.toHaveClass("overflow-hidden");
      expect(disclaimer).toHaveClass("mt-inset", "text-xs");
      expect(document.querySelector(".conversation")).toHaveClass("overflow-auto");
    });

    it("keeps decision cards outside the shared attachment and composer shell", () => {
      setChat({
        decision: unansweredDecision(),
        sendDisabled: true,
        inputDisabled: false,
        attachmentBusy: true,
        queued: [{ id: "queued-1", text: "Later work", command: false, restored: false }],
      });
      render(<Harness />);

      const conversation = document.querySelector(".conversation");
      const transcript = screen.getByRole("log", { name: "Coach conversation" });
      const shell = document.querySelector(".composer-shell");
      const adjacent = document.querySelector(".composer-adjacent");
      const decision = screen
        .getByText("Coach needs your answer")
        .closest("section")?.parentElement;
      const attachment = screen.getByText("Adding files…").parentElement;
      const queue = screen.getByRole("region", { name: "Queued messages, 1 queued message" });
      const form = composer().closest("form");

      if (
        !(conversation instanceof HTMLElement) ||
        !(shell instanceof HTMLElement) ||
        !(adjacent instanceof HTMLElement) ||
        !(decision instanceof HTMLElement) ||
        !(attachment instanceof HTMLElement) ||
        !(form instanceof HTMLFormElement)
      ) {
        throw new TypeError("Composer projections are incomplete.");
      }
      expect(transcript).toContainElement(decision);
      expect(conversation).toContainElement(decision);
      expect(shell).not.toContainElement(decision);
      expect(attachment.parentElement).toBe(adjacent);
      expect(queue.parentElement).toBe(adjacent);
      expect(
        attachment.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(adjacent.nextElementSibling).toBe(form);
    });

    it("focuses the enabled composer when Chat mounts after required setup", () => {
      render(<Harness />);

      expect(composer()).toBeEnabled();
      expect(composer()).toHaveFocus();
    });

    it("returns focus after an explicit check clear even when the library snapshot is stale", async () => {
      const pendingChangeCheck: PlanChangePendingCheck = {
        schemaVersion: 1,
        checkId: "check-stale",
        commandId: "command-stale",
        sourceVersion: 1,
        attempt: 1,
        submission: { field: "change", text: "Keep my week to six hours" },
        state: "ready",
        result: {
          outcome: "understood",
          title: "Six hours each week?",
          body: "Confirm before reviewing the exact change.",
          value: { kind: "weekly-duration", hours: 6 },
        },
      };
      useEnduragentStore.setState({
        planLibrary: {
          status: "ready",
          value: {
            calendarConnected: false,
            legacy: null,
            creation: null,
            active: {
              supportingEventCandidates: [],
              planId: "plan-focus",
              version: 1,
              name: "Build steady power",
              start: "1998-09-07",
              end: "1998-10-04",
              weeks: 4,
              status: "active",
              closeReason: null,
              closedAt: null,
              activatedAt: "1998-09-07",
              todayChoice: null,
              calendar: {
                status: "not-connected",
                window: null,
                currentThrough: null,
                error: null,
              },
              creationId: null,
            },
            closed: [],
            pendingChangeCheck,
            changesPaused: null,
            changes: [],
          },
        },
        planChange: {
          ...useEnduragentStore.getState().planChange,
          open: true,
          planId: "plan-focus",
          pendingCheck: null,
        },
      });
      render(<Harness />);
      composer().blur();

      act(() => {
        useEnduragentStore.setState({
          planChange: {
            ...useEnduragentStore.getState().planChange,
            focusRequest: { target: "change", revision: 1 },
          },
        });
      });

      await waitFor(() => expect(composer()).toHaveFocus());
      expect(screen.queryByText("Six hours each week?")).toBeNull();
    });

    it("removes the file drop target while chat work is blocked", () => {
      render(<Harness />);
      const form = composer().closest("form");

      expect(form).toHaveAttribute("data-chat-attachment-dropzone", "true");
      setChat({ inputDisabled: true });
      expect(form).not.toHaveAttribute("data-chat-attachment-dropzone");
    });

    it("leaves the composer unfocused when the app mounts on another destination", () => {
      useEnduragentStore.setState({ activeView: "calendar" });
      render(<Harness />);

      expect(composer()).not.toHaveFocus();
    });

    it("never submits while an IME composition is in flight", async () => {
      render(<Harness />);
      const textarea = composer();
      const draft = "回復走を";
      textarea.focus();
      textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      act(() => {
        textarea.value = draft;
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });

      const composing = new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        textarea.dispatchEvent(composing);
      });

      expect(composing.defaultPrevented).toBe(false);
      expect(actions.submit).not.toHaveBeenCalled();
      expect(textarea).toHaveValue(draft);
      expect(document.activeElement).toBe(textarea);

      textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      const committed = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        textarea.dispatchEvent(committed);
      });

      expect(committed.defaultPrevented).toBe(true);
      expect(actions.submit).toHaveBeenCalledWith(draft);
      await waitFor(() => expect(textarea).toHaveValue(""));
    });

    it("keeps Shift+Enter as a newline and ignores blank drafts", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(composer());
      await user.keyboard("first{Shift>}{Enter}{/Shift}second");
      expect(composer()).toHaveValue("first\nsecond");
      expect(actions.submit).not.toHaveBeenCalled();

      await user.clear(composer());
      await user.keyboard("   {Enter}");
      expect(actions.submit).not.toHaveBeenCalled();

      await user.keyboard("ride{Enter}");
      expect(actions.submit).toHaveBeenCalledWith("   ride");
    });

    it("keeps the draft available while streaming and exposes a truthful Stop control", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      const textarea = composer();
      await user.click(textarea);
      await user.keyboard("Plan tomorrow");
      setChat({ status: "streaming", sendDisabled: false, inputDisabled: false });

      expect(textarea).toBeEnabled();
      expect(textarea).toHaveFocus();
      const stop = screen.getByRole("button", { name: "Stop responding" });
      expect(stop).toBeEnabled();
      expect(stop.querySelector("svg")).toHaveClass("size-2.5", "fill-current", "stroke-none");
      expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();

      await user.keyboard("{Enter}");

      expect(actions.submit).toHaveBeenCalledWith("Plan tomorrow");
      expect(textarea).toHaveValue("");
      expect(textarea).toHaveFocus();
      await user.click(stop);
      expect(actions.stop).toHaveBeenCalledTimes(1);
    });

    it("locks the composer while work is blocked", () => {
      render(<Harness />);
      setChat({ sendDisabled: true, inputDisabled: true });

      expect(composer()).toBeDisabled();
      expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    });

    it("does not render a fixed shortcut row", () => {
      render(<Harness />);
      expect(screen.queryByRole("group", { name: "Coaching shortcuts" })).toBeNull();
      expect(screen.queryByRole("button", { name: /command$/u })).toBeNull();
    });
  });

  describe("attachments", () => {
    it("keeps Send off until the draft has text or a file", async () => {
      const user = userEvent.setup();
      setChat({ sendDisabled: false, attachments: null });
      render(<Harness />);
      const send = screen.getByRole("button", { name: "Send message" });
      expect(send, "an empty draft cannot be sent").toBeDisabled();
      await user.type(composer(), "   ");
      expect(send, "a blank draft cannot be sent").toBeDisabled();
      await user.type(composer(), "Easy spin?");
      expect(send).toBeEnabled();
      await user.clear(composer());
      expect(send).toBeDisabled();

      setChat({
        attachments: attachmentSurface(
          {
            schemaVersion: 1,
            attachmentId: "attachment-notes",
            displayName: "notes.txt",
            kind: "document",
            extension: "txt",
            byteSize: 900,
            status: "ready",
            preview: { kind: "document", extractedTextChars: 40, visualPageCount: 0 },
          },
          "",
        ),
      });
      expect(send, "a file alone can be sent").toBeEnabled();
    });

    it("lets the composer grow with the draft and scroll past its max height", () => {
      render(<Harness />);
      expect(composer().className).toMatch(/(^|\s)field-sizing-content(\s|$)/u);
      expect(composer().className).toMatch(/(^|\s)overflow-y-auto(\s|$)/u);
    });

    it("names the 5-file limit and offers only Dismiss", async () => {
      const user = userEvent.setup();
      setChat({
        attachmentAdmissions: [
          {
            selectionId: "over-limit",
            displayName: "extra-6.txt",
            status: "rejected",
            reason: "message_limit",
          },
        ],
      });
      render(<Harness />);
      const row = screen.getByRole("alert");
      expect(row).toHaveTextContent("Up to 5 files per message");
      expect(row).toHaveTextContent("Send these first, then add extra-6.txt.");
      expect(row).not.toHaveTextContent("Could not add file");
      expect(
        within(row)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Dismiss"]);
      await user.click(within(row).getByRole("button", { name: "Dismiss" }));
      expect(actions.receiveAttachmentAdmissions).toHaveBeenCalledWith([]);
    });

    it.each([
      [false, "Supported: FIT, TCX, GPX, ZWO, ERG, MRC, PDF, TXT, CSV and DOCX."],
      [true, "Supported: FIT, TCX, GPX, ZWO, ERG, MRC, PDF, TXT, CSV, DOCX, PNG, JPG and WEBP."],
    ])("lists the formats this model takes when images=%s", async (images, formats) => {
      const user = userEvent.setup();
      setChat({
        attachments: {
          schemaVersion: 1,
          capabilities: images
            ? ATTACHMENT_CAPABILITIES
            : {
                ...ATTACHMENT_CAPABILITIES,
                images: {
                  enabled: false,
                  mediaTypes: [],
                  reason: "model_incompatible",
                  source: "maintained_catalogue",
                  checkedAt: "1998-08-26T00:00:00.000Z",
                },
              },
          draft: null,
        },
        attachmentAdmissions: [
          {
            selectionId: "unsupported",
            displayName: "archive.zip",
            status: "rejected",
            reason: "format_unsupported",
          },
        ],
      });
      render(<Harness />);
      const row = screen.getByRole("alert");
      expect(row).toHaveTextContent("This file type isn’t supported");
      expect(row).toHaveTextContent(
        "archive.zip can’t be added; use a ride, workout or document file.",
      );
      expect(within(row).getByRole("button", { name: "Choose another file" })).toBeVisible();
      await user.hover(within(row).getByRole("button", { name: "Supported files" }));
      expect(await screen.findByText(formats)).toBeVisible();
    });

    it("uses plain document copy, — for a near-zero duration, and visible file icons", () => {
      setChat({
        attachments: {
          schemaVersion: 1,
          capabilities: ATTACHMENT_CAPABILITIES,
          draft: {
            schemaVersion: 1,
            chatId: "desktop",
            text: "",
            state: "active",
            updatedAt: "1998-08-26T00:00:00.000Z",
            attachments: [
              {
                schemaVersion: 1,
                attachmentId: "attachment-notes",
                displayName: "race-notes.txt",
                kind: "document",
                extension: "txt",
                byteSize: 900,
                status: "ready",
                preview: { kind: "document", extractedTextChars: 40, visualPageCount: 0 },
              },
              {
                schemaVersion: 1,
                attachmentId: "attachment-gpx",
                displayName: "fallback-cycling.gpx",
                kind: "activity",
                extension: "gpx",
                byteSize: 1_100,
                status: "ready",
                preview: {
                  kind: "activity",
                  sourceFormat: "gpx",
                  sessions: [
                    {
                      sport: "cycling",
                      startUtc: 899_553_600,
                      durationSeconds: 2,
                      distanceMeters: null,
                    },
                  ],
                },
              },
            ],
          },
        },
      });
      render(<Harness />);
      const notes = screen.getByLabelText("race-notes.txt attachment");
      expect(notes).toHaveTextContent("Your coach can read this file.");
      const ride = screen.getByLabelText("fallback-cycling.gpx attachment");
      const value = (name: string) =>
        within(
          within(ride).getByRole("rowheader", { name }).closest("[role=row]") as HTMLElement,
        ).getByRole("cell").textContent;
      expect(value("Distance")).toBe("—");
      expect(value("Duration")).toBe("—");
      for (const card of [notes, ride]) {
        const icon = card.querySelector("span:has(> svg)");
        expect(icon?.className).toMatch(/(^|\s)bg-sunk(\s|$)/u);
        expect(icon?.className).toMatch(/(^|\s)text-ink-2(\s|$)/u);
      }
    });

    it("restores document text and sends the stable attachment without requiring message text", async () => {
      const user = userEvent.setup();
      setChat({
        attachments: attachmentSurface(
          {
            schemaVersion: 1,
            attachmentId: "attachment-doc",
            displayName: "training-notes.pdf",
            kind: "document",
            extension: "pdf",
            byteSize: 1_800_000,
            status: "ready",
            preview: { kind: "document", extractedTextChars: 12_000, visualPageCount: 0 },
          },
          "",
          "restored",
        ),
      });
      render(<Harness />);

      expect(screen.getByLabelText("training-notes.pdf attachment")).toBeVisible();
      expect(screen.getByText("Stored locally")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(actions.saveAttachmentDraftText).toHaveBeenCalledWith("");
      expect(actions.submit).toHaveBeenCalledWith("", ["attachment-doc"]);
    });

    it("previews a completed activity and keeps Remove scoped to that attachment", async () => {
      const user = userEvent.setup();
      setChat({
        attachments: attachmentSurface({
          schemaVersion: 1,
          attachmentId: "attachment-fit",
          displayName: "sunday-endurance.fit",
          kind: "activity",
          extension: "fit",
          byteSize: 842_000,
          status: "ready",
          preview: {
            kind: "activity",
            sourceFormat: "fit",
            sessions: [
              {
                sport: "cycling",
                startUtc: 1_777_000_000,
                durationSeconds: 8_040,
                distanceMeters: 68_400,
              },
            ],
          },
        }),
      });
      render(<Harness />);

      expect(screen.getByText("Will be imported when sent")).toBeVisible();
      expect(screen.getByText("68.4 km")).toBeVisible();
      const evidence = screen.getByRole("table", { name: "Recorded activity" });
      expect(evidence).toHaveTextContent("Duration2h 14m");
      expect(evidence).toHaveTextContent("Distance68.4 km");
      await user.click(screen.getByRole("button", { name: "Remove" }));
      expect(actions.removeAttachment).toHaveBeenCalledWith("attachment-fit");
    });

    it("requires and records one planned-Workout selection", async () => {
      const user = userEvent.setup();
      setChat({
        sendDisabled: true,
        attachments: attachmentSurface({
          schemaVersion: 1,
          attachmentId: "attachment-workout",
          displayName: "workouts.zwo",
          kind: "workout",
          extension: "zwo",
          byteSize: 2_400,
          status: "ready",
          preview: {
            kind: "workout",
            sourceFormat: "zwo",
            selectedWorkoutId: null,
            workouts: [
              {
                workoutId: "vo2",
                title: "VO₂ step builder",
                durationSeconds: 3_300,
                target: "105–120% FTP",
                purpose: "Build aerobic power",
              },
              {
                workoutId: "tempo",
                title: "Tempo 3 × 12",
                durationSeconds: 3_840,
                target: "88–92% FTP",
                purpose: "Sustainable power",
              },
            ],
          },
        }),
      });
      render(<Harness />);

      expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: /Tempo 3 × 12/u }));
      expect(actions.selectAttachmentWorkout).toHaveBeenCalledWith("attachment-workout", "tempo");
    });

    it("says Send asks the coach about the selected Workout, with no Review in Plan", () => {
      setChat({
        attachments: attachmentSurface({
          schemaVersion: 1,
          attachmentId: "attachment-workout",
          displayName: "tempo.mrc",
          kind: "workout",
          extension: "mrc",
          byteSize: 2_400,
          status: "ready",
          preview: {
            kind: "workout",
            sourceFormat: "mrc",
            selectedWorkoutId: "tempo",
            workouts: [
              {
                workoutId: "tempo",
                title: "Tempo 3 × 12",
                durationSeconds: 3_840,
                target: "88–92% FTP",
                purpose: "Sustainable power",
              },
            ],
          },
        }),
      });
      render(<Harness />);

      expect(screen.getByText("Tempo 3 × 12 selected")).toBeVisible();
      expect(screen.getByText("Send asks the coach to analyze it.")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Review in Plan" })).toBeNull();
    });

    it("keeps an old handoff card's title, says the request went to the old Plan page and offers no button", () => {
      const message: ChatMessageView = {
        id: "message-live-1",
        turnId: "turn-1",
        role: "coach",
        delivery: "complete",
        historical: false,
        text: "This change should be reviewed in Plan.",
        planHandoff: {
          kind: "plan_change",
          title: "Review a lighter Friday",
          intent: "Move Friday's endurance Workout to Saturday and keep Friday easy.",
        },
      };
      setChat({
        messages: [message],
        timeline: [{ kind: "message", message }],
        sentHandoffMessageIds: [],
      });
      render(<Harness />);

      const card = screen
        .getByRole("heading", { name: "Review a lighter Friday" })
        .closest("aside");
      if (card === null) throw new TypeError("the handoff card is missing");
      expect(within(card).getByText("Plan request")).toBeVisible();
      expect(
        within(card).getByText(
          "This request went to the old Plan page. Ask here in Chat to continue.",
        ),
      ).toBeVisible();
      expect(within(card).queryByRole("button")).toBeNull();
      expect(screen.queryByRole("button", { name: "Continue in Plan" })).toBeNull();
    });

    it.each(["plan_change", "plan_question", "plan_creation"] as const)(
      "shows the ended line for every kind with an active Plan: %s",
      (kind) => {
        useEnduragentStore.setState({
          planLibrary: {
            status: "ready",
            value: {
              calendarConnected: false,
              legacy: null,
              creation: null,
              closed: [],
              pendingChangeCheck: null,
              changesPaused: null,
              changes: [],
              active: {
                planId: "plan-active",
                version: 1,
                name: "Build fitness",
                start: "1998-07-06",
                end: "1998-10-04",
                weeks: 12,
                status: "active",
                supportingEventCandidates: [],
                closeReason: null,
                closedAt: null,
                activatedAt: "1998-07-06",
                todayChoice: null,
                creationId: null,
                calendar: { status: "pending", window: null, currentThrough: null, error: null },
              },
            },
          },
        });
        const message: ChatMessageView = {
          id: "message-handoff",
          role: "coach",
          delivery: "complete",
          historical: false,
          text: "We can review your training.",
          planHandoff: { kind, title: "Review training", intent: "Review my training." },
        };
        setChat({
          messages: [message],
          timeline: [{ kind: "message", message }],
          sentHandoffMessageIds: [],
        });
        render(<Harness />);
        expect(screen.getByText(message.text)).toBeVisible();
        expect(screen.getByText(/went to the old Plan page/u)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Continue in Plan" })).toBeNull();
      },
    );

    it("keeps an old handoff card's title, says the request went to the old Plan page and offers no button while the library is unavailable", () => {
      const message: ChatMessageView = {
        id: "message-live-1",
        turnId: "turn-1",
        role: "coach",
        delivery: "complete",
        historical: false,
        text: "This change should be reviewed in Plan.",
        planHandoff: {
          kind: "plan_change",
          title: "Review a lighter Friday",
          intent: "Move Friday's endurance Workout to Saturday and keep Friday easy.",
        },
      };
      setChat({
        messages: [message],
        timeline: [{ kind: "message", message }],
        sentHandoffMessageIds: [],
      });
      render(<Harness />);

      const card = screen
        .getByRole("heading", { name: "Review a lighter Friday" })
        .closest("aside");
      if (card === null) throw new TypeError("the handoff card is missing");
      expect(within(card).getByText("Plan request")).toBeVisible();
      expect(
        within(card).getByText(
          "This request went to the old Plan page. Ask here in Chat to continue.",
        ),
      ).toBeVisible();
      expect(within(card).queryByRole("button")).toBeNull();
      expect(screen.queryByRole("button", { name: "Continue in Plan" })).toBeNull();
    });

    it.each(["plan_change", "plan_question", "plan_creation"] as const)(
      "shows the ended line for every kind with an active Plan: %s",
      (kind) => {
        useEnduragentStore.setState({
          planLibrary: {
            status: "unavailable",
            value: {
              calendarConnected: false,
              legacy: null,
              creation: null,
              closed: [],
              pendingChangeCheck: null,
              changesPaused: null,
              changes: [],
              active: {
                planId: "plan-active",
                version: 1,
                name: "Build fitness",
                start: "1998-07-06",
                end: "1998-10-04",
                weeks: 12,
                status: "active",
                supportingEventCandidates: [],
                closeReason: null,
                closedAt: null,
                activatedAt: "1998-07-06",
                todayChoice: null,
                creationId: null,
                calendar: { status: "pending", window: null, currentThrough: null, error: null },
              },
            },
          },
        });
        const message: ChatMessageView = {
          id: "message-handoff",
          role: "coach",
          delivery: "complete",
          historical: false,
          text: "We can review your training.",
          planHandoff: { kind, title: "Review training", intent: "Review my training." },
        };
        setChat({
          messages: [message],
          timeline: [{ kind: "message", message }],
          sentHandoffMessageIds: [],
        });
        render(<Harness />);
        expect(screen.getByText(message.text)).toBeVisible();
        expect(screen.getByText(/went to the old Plan page/u)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Continue in Plan" })).toBeNull();
      },
    );

    it("shows model-incompatible image recovery and retryable parser failure", async () => {
      const user = userEvent.setup();
      setChat({
        attachments: attachmentSurface({
          schemaVersion: 1,
          attachmentId: "attachment-image",
          displayName: "bike-position.jpg",
          kind: "image",
          extension: "jpg",
          byteSize: 2_400_000,
          status: "blocked",
          reason: "model_incompatible",
        }),
      });
      render(<Harness />);
      expect(screen.getByText("This model can’t view this file")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Open Settings" }));
      expect(useEnduragentStore.getState().activeView).toBe("settings");

      setChat({
        attachments: attachmentSurface({
          schemaVersion: 1,
          attachmentId: "attachment-failed",
          displayName: "broken.csv",
          kind: "document",
          extension: "csv",
          byteSize: 2_000,
          status: "failed",
          stage: "parsing",
          failureCode: "csv_invalid",
          retryable: true,
        }),
      });
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(actions.retryAttachment).toHaveBeenCalledWith("attachment-failed");
    });

    it("explains an unknown format without losing or sending the restored draft", async () => {
      setChat({
        sendDisabled: true,
        attachments: {
          schemaVersion: 1,
          capabilities: ATTACHMENT_CAPABILITIES,
          draft: {
            schemaVersion: 1,
            chatId: "desktop",
            text: "Keep my question",
            state: "restored",
            updatedAt: "1998-08-26T00:00:00.000Z",
            attachments: [],
          },
        },
        attachmentAdmissions: [
          {
            selectionId: "selection-unknown",
            displayName: "ride-data.xyz",
            status: "rejected",
            reason: "format_unsupported",
          },
        ],
      });
      render(<Harness />);
      await waitFor(() => expect(composer()).toHaveValue("Keep my question"));
      expect(screen.getByText("This file type isn’t supported")).toBeVisible();
      expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
      expect(actions.submit).not.toHaveBeenCalled();
    });

    it("lets the athlete dismiss an attachment admission failure while attachmentBusy is true", async () => {
      const user = userEvent.setup();
      setChat({
        attachmentBusy: true,
        attachmentAdmissions: [
          {
            selectionId: "selection-busy-dismiss",
            displayName: "broken.xyz",
            status: "rejected",
            reason: "format_unsupported",
          },
        ],
      });
      render(<Harness />);

      await user.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(actions.receiveAttachmentAdmissions).toHaveBeenCalledTimes(1);
      expect(actions.receiveAttachmentAdmissions).toHaveBeenCalledWith([]);
    });

    it("shows a truthful draft-save failure with no attachments", () => {
      setChat({
        attachments: { schemaVersion: 1, capabilities: ATTACHMENT_CAPABILITIES, draft: null },
        draftError: "Couldn’t reach the coach, so your message is still in the box.",
      });
      render(<Harness />);

      expect(
        screen.getByText("Couldn’t reach the coach, so your message is still in the box."),
      ).toBeVisible();
      expect(screen.queryByText(/update that attachment/u)).toBeNull();
    });

    it("explains why Send is off while Chat is still connecting", () => {
      setChat({
        sendDisabled: true,
        inputDisabled: false,
        composerStatus: "Chat is still connecting, so Send isn’t ready yet.",
      });
      render(<Harness />);

      expect(screen.getByText("Chat is still connecting, so Send isn’t ready yet.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    });

    it("does not show a leftover draft-save failure after Chat finishes connecting", () => {
      vi.useFakeTimers();
      try {
        actions.saveAttachmentDraftText = vi.fn(() => {
          setChat({
            draftError: "Couldn’t reach the coach, so your message is still in the box.",
          });
        });
        setChat({
          sendDisabled: true,
          inputDisabled: false,
          composerStatus: "Chat is still connecting, so Send isn’t ready yet.",
        });
        render(<Harness />);
        fireEvent.change(composer(), { target: { value: "test" } });
        act(() => {
          vi.advanceTimersByTime(300);
        });
        setChat({
          sendDisabled: false,
          composerStatus: null,
        });
        expect(
          screen.queryByText("Couldn’t reach the coach, so your message is still in the box."),
        ).toBeNull();
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it("opens the native picker from the centered Composer attachment control", async () => {
      const user = userEvent.setup();
      setChat({
        attachments: { schemaVersion: 1, capabilities: ATTACHMENT_CAPABILITIES, draft: null },
      });
      render(<Harness />);
      await user.click(screen.getByRole("button", { name: "Attach files" }));
      expect(actions.chooseAttachments).toHaveBeenCalledOnce();
    });
  });

  describe("queued messages", () => {
    function strip(): HTMLElement | null {
      const element = document.querySelector(".chat-queue");
      return element instanceof HTMLElement ? element : null;
    }

    function texts(): readonly string[] {
      return [...document.querySelectorAll(".chat-queue__text")].map(
        (node) => node.textContent ?? "",
      );
    }

    it("stays out of the way until a message is queued", () => {
      render(<Harness />);
      expect(strip()).toBeNull();

      setChat({
        queued: [{ id: "queued-1", text: "And my long ride?", command: false, restored: false }],
      });

      expect(strip()).not.toBeNull();
      expect(texts()).toEqual(["And my long ride?"]);
      expect(document.querySelectorAll(".chat-message")).toHaveLength(0);
    });

    it("hands each remove button to the controller with its own message id", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({
        queued: [
          { id: "queued-1", text: "And my long ride?", command: false, restored: false },
          { id: "queued-2", text: "/status", command: true, restored: false },
        ],
      });

      expect(texts()).toEqual(["And my long ride?", "/status"]);
      await user.click(screen.getByRole("button", { name: "Remove queued message 2" }));
      expect(actions.removeQueued).toHaveBeenCalledWith("queued-2");

      await user.click(screen.getByRole("button", { name: "Remove queued message 1" }));
      expect(actions.removeQueued).toHaveBeenNthCalledWith(2, "queued-1");
    });

    it("runs only restored commands and retries a failed send from the athlete message", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({
        messages: [
          {
            id: "athlete-1",
            role: "athlete",
            delivery: "complete",
            historical: false,
            text: "Try this again",
            retry: true,
          },
        ],
        queued: [{ id: "queued-2", text: "/status", command: true, restored: true }],
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["queued-1"],
          turnId: "turn-1",
          status: "retry-required",
        },
      });

      expect(screen.queryByRole("button", { name: "Retry interrupted message" })).toBeNull();
      expect(screen.getByRole("button", { name: "Retry message" })).toBeEnabled();
      expect(texts()).toEqual(["/status"]);
      expect(screen.getByRole("button", { name: "Remove queued message 1" })).toBeEnabled();
      const ordinaryRetry = document.querySelector(".chat-retry");
      expect(ordinaryRetry).toBeInstanceOf(HTMLButtonElement);
      expect((ordinaryRetry as HTMLButtonElement).hidden).toBe(true);
      await user.click(screen.getByRole("button", { name: "Retry message" }));
      expect(actions.retry).toHaveBeenCalledTimes(1);

      setChat({ retryRequired: null, messages: [] });
      await user.click(screen.getByRole("button", { name: "Run command" }));
      expect(actions.runQueuedCommand).toHaveBeenCalledWith("queued-2");
    });

    it("keeps a failed send on the athlete bubble instead of the pinned notice", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({
        notice: null,
        noticeRetry: false,
        messages: [
          {
            id: "athlete-1",
            role: "athlete",
            delivery: "complete",
            historical: false,
            text: "How is my form?",
            retry: true,
            error: "Rate limited — please try again shortly.",
          },
        ],
      });

      expect(screen.queryByRole("region", { name: /Queued messages/u })).toBeNull();
      const retry = screen.getByRole("button", { name: "Retry message" });
      expect(retry).toBeEnabled();
      expect(retry.textContent?.trim()).toBe("");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Rate limited — please try again shortly.",
      );
      const athlete = retry.closest(".chat-message--athlete");
      expect(athlete).toBeInstanceOf(HTMLElement);
      expect(athlete).toContainElement(retry);
      expect(athlete).toContainElement(screen.getByRole("alert"));
      expect(athlete).toHaveTextContent("How is my form?");
      const pinned = document.querySelector(".chat-notice");
      expect(pinned).toBeInstanceOf(HTMLElement);
      expect((pinned as HTMLElement).hidden).toBe(true);
      await user.click(retry);
      expect(actions.retry).toHaveBeenCalledTimes(1);
    });

    it("offers Dismiss before Retry message only while a message waits for retry", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({ notice: "Connection interrupted.", noticeRetry: true, retryRequired: null });
      expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();

      setChat({
        notice: "Response stopped. Your partial response is preserved.",
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["queued-1"],
          turnId: "turn-1",
          status: "retry-required",
        },
      });
      const discard = screen.getByRole("button", { name: "Dismiss" });
      const pinned = discard.closest(".chat-notice");
      if (!(pinned instanceof HTMLElement)) throw new TypeError("notice missing");
      const buttons = Array.from(pinned.querySelectorAll("button")).filter((b) => !b.hidden);
      expect(buttons.map((button) => button.textContent)).toEqual(["Dismiss", "Retry message"]);
      await user.click(discard);
      expect(actions.discardRetry).toHaveBeenCalledTimes(1);
      expect(actions.retry).not.toHaveBeenCalled();

      setChat({ workBlocked: true });
      expect(discard).toBeDisabled();
    });

    it("puts Discard before Retry on a failed message and explains why later messages wait", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({
        notice: null,
        noticeRetry: false,
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["queued-1"],
          turnId: "turn-1",
          status: "retry-required",
        },
        queued: [{ id: "queued-2", text: "And my long ride?", command: false, restored: false }],
        messages: [
          {
            id: "athlete-1",
            role: "athlete",
            delivery: "complete",
            historical: false,
            text: "How is my form?",
            retry: true,
          },
        ],
      });

      const discard = screen.getByRole("button", { name: "Discard message" });
      const athlete = discard.closest(".chat-message--athlete");
      if (!(athlete instanceof HTMLElement)) throw new TypeError("athlete row missing");
      expect(Array.from(athlete.querySelectorAll("button"))).toEqual([
        discard,
        screen.getByRole("button", { name: "Retry message" }),
      ]);
      await user.click(discard);
      expect(actions.discardRetry).toHaveBeenCalledTimes(1);
      const queue = screen.getByRole("region", { name: "Queued messages, 1 queued message" });
      expect(queue).toHaveTextContent("Sends after you retry or discard the earlier message.");

      setChat({ queueMutationError: "We couldn’t remove that saved message. Try again." });
      expect(queue).not.toHaveTextContent("Sends after you retry");
      expect(queue).toHaveTextContent("We couldn’t remove that saved message. Try again.");

      setChat({ queueMutationError: null, retryRequired: null });
      expect(queue).not.toHaveTextContent("Sends after you retry");
      expect(screen.queryByRole("button", { name: "Discard message" })).toBeNull();
    });

    it("retries restored recovery from the pinned notice when no athlete row is in view", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({
        noticeRetry: true,
        queued: [{ id: "queued-2", text: "/status", command: true, restored: true }],
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["queued-1"],
          turnId: "turn-1",
          status: "retry-required",
        },
      });

      expect(screen.queryByRole("button", { name: "Retry interrupted message" })).toBeNull();
      expect(texts()).toEqual(["/status"]);
      const ordinaryRetry = document.querySelector(".chat-retry");
      expect(ordinaryRetry).toBeInstanceOf(HTMLButtonElement);
      expect((ordinaryRetry as HTMLButtonElement).hidden).toBe(false);
      expect(document.querySelector(".chat-message-retry")).toBeNull();
      await user.click(ordinaryRetry as HTMLButtonElement);
      expect(actions.retry).toHaveBeenCalledTimes(1);
    });

    it("wraps long rows, announces queue changes, and shows removal feedback", () => {
      render(<Harness />);
      setChat({
        queued: [
          {
            id: "queued-1",
            text: "This is a very long queued question that must wrap on compact and wide layouts without hiding its actions",
            command: false,
            restored: false,
          },
          { id: "queued-2", text: "/status", command: true, restored: true },
        ],
        queueMutationError: "We couldn’t remove that saved message. Try again.",
      });

      expect(
        screen.getByRole("region", { name: "Queued messages, 2 queued messages" }),
      ).toBeVisible();
      const live = strip()?.querySelector('[role="status"][aria-live="polite"]');
      expect(live).toHaveTextContent("2 queued messages");
      expect(document.querySelector(".chat-queue__text")).toHaveClass(
        "whitespace-pre-wrap",
        "break-words",
      );
      expect(document.querySelector(".chat-queue__text")).not.toHaveClass("truncate");
      expect(strip()).toHaveClass("rounded-card", "shadow-elev-2");
      expect(screen.getByRole("heading", { name: "Queued messages" })).toHaveClass(
        "text-xs",
        "font-semibold",
      );
      expect(document.querySelector(".chat-queue__item")).toHaveClass("flex-wrap", "items-center");
      expect(screen.getByRole("button", { name: "Run command" })).toHaveClass("text-xs");
      expect(screen.getByRole("button", { name: "Remove queued message 1" })).toHaveClass(
        "text-xs",
      );
      expect(screen.getByText("We couldn’t remove that saved message. Try again.")).toBeVisible();
    });

    it("marks queued commands without restoring the legacy monospace face", () => {
      render(<Harness />);
      setChat({
        queued: [
          { id: "queued-1", text: "And my long ride?", command: false, restored: false },
          { id: "queued-2", text: "/status", command: true, restored: false },
        ],
      });

      expect(
        [...document.querySelectorAll(".chat-queue__text")].map((node) =>
          node.classList.contains("chat-queue__command"),
        ),
      ).toEqual([false, true]);
      expect(document.querySelector(".chat-queue__command")).not.toHaveClass("font-mono");
    });

    it("locks removal while work is blocked", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({
        queued: [{ id: "queued-1", text: "And my long ride?", command: false, restored: false }],
        workBlocked: true,
      });

      const remove = screen.getByRole("button", { name: "Remove queued message 1" });
      expect(remove).toBeDisabled();
      await user.click(remove);
      expect(actions.removeQueued).not.toHaveBeenCalled();
    });

    it("keeps the strip inert until the chat actions are bound", () => {
      act(() => {
        useEnduragentStore.setState({ chatActions: null });
      });
      render(<Harness />);
      setChat({
        queued: [{ id: "queued-1", text: "And my long ride?", command: false, restored: false }],
      });

      const remove = screen.getByRole("button", { name: "Remove queued message 1" });
      expect(remove).toBeDisabled();
      act(() => {
        remove.click();
      });
      expect(actions.removeQueued).not.toHaveBeenCalled();
    });

    it("lets the athlete remove a queued message while setup is still checking or has no AI, while keeping Run command disabled", async () => {
      const user = userEvent.setup();
      act(() => {
        useEnduragentStore.setState({ onboarding: CLOSED_ONBOARDING });
      });
      render(<Harness />);
      setChat({
        queued: [
          { id: "queued-1", text: "Wait for me", command: false, restored: false },
          { id: "queued-2", text: "/status", command: true, restored: true },
        ],
      });

      const run = screen.getByRole("button", { name: "Run command" });
      expect(run).toBeDisabled();

      const remove = screen.getByRole("button", { name: "Remove queued message 1" });
      expect(remove).toBeEnabled();
      await user.click(remove);
      expect(actions.removeQueued).toHaveBeenCalledWith("queued-1");
    });
  });

  describe("transcript notice and retry", () => {
    function notice(): HTMLElement {
      const element = document.querySelector(".chat-notice");
      if (!(element instanceof HTMLElement)) throw new TypeError("notice missing");
      return element;
    }

    function retry(): HTMLButtonElement {
      const element = document.querySelector(".chat-retry");
      if (!(element instanceof HTMLButtonElement)) throw new TypeError("retry bar missing");
      return element;
    }

    it("hides the notice until the coach reports progress or an error", () => {
      render(<Harness />);
      expect(notice().hidden).toBe(true);
      expect(notice().querySelector("span")?.textContent).toBe("");

      setChat({ notice: "Coach is replying…" });
      expect(notice().hidden).toBe(false);
      expect(notice()).toHaveTextContent("Coach is replying…");

      setChat({ notice: "The coach is unreachable right now." });
      expect(notice()).toHaveTextContent("The coach is unreachable right now.");

      setChat({ notice: null });
      expect(notice().hidden).toBe(true);
    });

    it("does not leave a blank label beside Retry when notice text is missing", () => {
      render(<Harness />);
      setChat({ noticeRetry: true });

      expect(notice().hidden).toBe(false);
      expect(retry().hidden).toBe(false);
      expect(notice().firstElementChild).toBe(retry().parentElement);
      expect(notice().textContent?.replace(/\s+/gu, " ").trim()).toBe("Retry message");
    });

    it("renders Coach progress after the transcript instead of above the composer", () => {
      setChat({ status: "streaming", coachProgress: "Coach is replying…" });
      render(<Harness />);

      const progress = document.querySelector(".coach-progress");
      if (!(progress instanceof HTMLElement)) throw new TypeError("progress missing");
      expect(progress).toHaveTextContent("Coach is replying…");
      expect(progress).toHaveAttribute("aria-busy", "true");
      expect(progress.querySelector(".animate-spin")).not.toBeNull();
      expect(progress.className).not.toMatch(/rounded-card|border|bg-surface|p-ctl-px/);
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(progress.closest(".thread")).not.toBeNull();
      expect(progress.closest(".composer-wrap")).toBeNull();
    });

    it("offers the retry bar only on an interrupted turn and hands the click to the controller", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      expect(retry().hidden).toBe(true);

      setChat({ noticeRetry: true });
      expect(retry().hidden).toBe(false);
      await user.click(retry());
      expect(actions.retry).toHaveBeenCalledTimes(1);

      setChat({ workBlocked: true });
      expect(retry()).toBeDisabled();
      await user.click(retry());
      expect(actions.retry).toHaveBeenCalledTimes(1);

      setChat({ workBlocked: false, noticeRetry: false });
      expect(retry().hidden).toBe(true);
    });

    it("groups interrupted recovery above later queued messages", () => {
      setChat({
        notice: "Response stopped. Your partial response is preserved.",
        noticeRetry: true,
        queued: [
          {
            id: "queued-1",
            text: "Also account for Sunday’s long ride.",
            command: false,
            restored: false,
          },
          { id: "queued-2", text: "/status", command: true, restored: false },
        ],
      });
      render(<Harness />);

      const feedback = document.querySelector(".composer-feedback");
      const queue = screen.getByRole("region", { name: "Queued messages, 2 queued messages" });
      if (!(feedback instanceof HTMLElement)) throw new TypeError("composer feedback missing");

      expect(feedback).toContainElement(notice());
      expect(document.querySelector(".chat-pinned-row")).not.toContainElement(notice());
      expect(notice()).toContainElement(retry());
      expect(queue).not.toContainElement(retry());
      expect(
        retry().compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("shows a turn error above the composer in the danger tone with the retry action beside it", () => {
      setChat({
        notice: "Rate limited — please try again shortly.",
        noticeTone: "danger",
        noticeRetry: true,
      });
      render(<Harness />);

      expect(notice()).toHaveAttribute("role", "alert");
      expect(notice()).toHaveAttribute("data-tone", "danger");
      expect(notice()).toHaveClass("text-danger", "border-danger/40");
      expect(notice().querySelector("svg")).not.toBeNull();
      expect(notice()).toContainElement(retry());
      expect(retry().hidden).toBe(false);
      expect(document.querySelector(".composer-feedback")).toContainElement(notice());
      expect(document.querySelector(".chat-pinned-row")).not.toContainElement(retry());

      setChat({ notice: "Coach is replying…", noticeTone: "neutral", noticeRetry: false });
      expect(notice()).toHaveAttribute("role", "status");
      expect(notice()).not.toHaveClass("text-danger");
      expect(notice().querySelector("svg")).toBeNull();
    });

    it("keeps the pinned row inside the reading column beside the Training context", () => {
      setChat({ notice: "Rate limited — please try again shortly.", noticeTone: "danger" });
      render(<Harness />);

      const pinned = document.querySelector(".chat-pinned-row");
      const column = document.querySelector(".chat-reading-column");
      const surface = document.querySelector(".chat-surface");
      const context = screen.getByRole("complementary", { name: "Training context" });
      if (!(pinned instanceof HTMLElement) || !(column instanceof HTMLElement)) {
        throw new TypeError("reading column missing");
      }

      expect(column).toContainElement(pinned);
      expect(column.firstElementChild).toBe(pinned);
      expect(column).not.toContainElement(context);
      expect(column.parentElement).toBe(context.parentElement);
      expect(surface).toHaveClass("grid-rows-[52px_auto_minmax(0,1fr)]");
      expect(pinned.className).not.toMatch(/grid-cols/);
    });

    it("keeps the conversation and composer in their rows while the pinned row is hidden", () => {
      render(<Harness />);

      const pinned = document.querySelector(".chat-pinned-row");
      const conversation = document.querySelector(".conversation");
      const composer = document.querySelector(".composer-wrap");
      if (!(pinned instanceof HTMLElement)) throw new TypeError("pinned row missing");

      expect(pinned.hidden).toBe(true);
      expect(conversation).toHaveClass("row-start-2");
      expect(composer).toHaveClass("row-start-3");
    });

    it("keeps the retry bar inert until the chat actions are bound", () => {
      act(() => {
        useEnduragentStore.setState({ chatActions: null });
      });
      render(<Harness />);
      setChat({ noticeRetry: true });

      act(() => {
        retry().click();
      });
      expect(actions.retry).not.toHaveBeenCalled();
    });
  });

  describe("command chips", () => {
    function messages(...texts: readonly string[]): readonly ChatMessageView[] {
      return texts.map((text, index) => ({
        id: `a${index}`,
        role: "athlete" as const,
        delivery: "complete" as const,
        historical: false,
        text,
      }));
    }

    function chipped(): readonly (string | null)[] {
      return [...document.querySelectorAll(".chat-message--athlete .chat-message__text")].map(
        (node) => (node.classList.contains("chat-message__command") ? "command" : null),
      );
    }

    it("marks athlete turns that open with a known slash command", () => {
      render(<Harness />);
      setChat({
        messages: messages(
          "/status",
          "  /WORKOUT tomorrow  ",
          "/plan my week",
          "what is /status",
          "/synthetic-unknown",
          "Plan my week",
        ),
      });

      expect(chipped()).toEqual(["command", "command", "command", null, null, null]);
    });

    it("leaves the command face off coach turns", () => {
      render(<Harness />);
      setChat({
        messages: [
          {
            id: "c1",
            role: "coach",
            delivery: "complete",
            historical: false,
            text: "/status is a command you can send me.",
          },
        ],
      });

      const coach = document.querySelector(".chat-message--coach .chat-message__text");
      expect(coach?.classList.contains("chat-message__command")).toBe(false);
    });
  });

  describe("hydration controls", () => {
    it("shows the loading row while earlier pages remain", () => {
      render(<Harness />);
      const history = document.querySelector('[data-timeline-status="history"]');
      if (!(history instanceof HTMLElement)) throw new TypeError("history status missing");
      expect(history.hidden).toBe(true);

      setChat({ hydrationHasEarlier: true, hydrationStatus: "ready" });
      expect(history.hidden).toBe(false);
      expect(history).toHaveAttribute("data-state", "loading");
      expect(history).toHaveTextContent("Loading earlier messages…");
    });

    it("swaps to the failure copy and a retry control when earlier messages fail", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({ hydrationHasEarlier: true, hydrationStatus: "failed" });

      const history = document.querySelector('[data-timeline-status="history"]');
      if (!(history instanceof HTMLElement)) throw new TypeError("history status missing");
      expect(history).toHaveAttribute("data-state", "failed");
      expect(history).toHaveTextContent("Couldn’t load earlier messages.");

      await user.click(within(history).getByRole("button", { name: "Try again" }));
      expect(actions.retryHydration).toHaveBeenCalledTimes(1);
    });

    it("marks the start of the conversation once every page is loaded", () => {
      const first: ChatMessageView = {
        id: "first",
        role: "athlete",
        delivery: "complete",
        historical: true,
        text: "First message",
        localDay: "1998-03-02",
      };
      render(<Harness />);
      setChat({
        hydrationHasEarlier: false,
        hydrationStatus: "ready",
        messages: [first],
        timeline: [{ kind: "message", message: first }],
      });
      const history = document.querySelector('[data-timeline-status="history"]');
      if (!(history instanceof HTMLElement)) throw new TypeError("history status missing");
      expect(history).toHaveAttribute("data-state", "start");
      expect(history).toHaveTextContent("Start of your conversation with your coach");
    });

    it("offers Try again on the migration notice", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      setChat({ migration: "failed" });
      const notice = document.querySelector('[data-timeline-status="migration"]');
      if (!(notice instanceof HTMLElement)) throw new TypeError("migration notice missing");
      expect(notice).toHaveTextContent(
        "Your earlier messages couldn’t be moved into this version.",
      );
      await user.click(within(notice).getByRole("button", { name: "Try again" }));
      expect(actions.retryMigration).toHaveBeenCalledTimes(1);
    });

    it("auto-loads earlier pages when the transcript is scrolled to the top", () => {
      render(<Harness />);
      setChat({ hydrationHasEarlier: true, hydrationStatus: "ready" });
      const conversation = document.querySelector(".conversation");
      if (!(conversation instanceof HTMLElement)) throw new TypeError("conversation missing");
      Object.defineProperty(conversation, "offsetParent", {
        configurable: true,
        value: document.body,
      });

      conversation.scrollTop = 0;
      act(() => {
        conversation.dispatchEvent(new Event("scroll"));
      });
      expect(actions.loadEarlier).toHaveBeenCalledTimes(1);

      setChat({ hydrationStatus: "loading" });
      act(() => {
        conversation.dispatchEvent(new Event("scroll"));
      });
      expect(actions.loadEarlier).toHaveBeenCalledTimes(1);
    });

    it("ignores scroll resets while the transcript is hidden", () => {
      render(<Harness />);
      setChat({ hydrationHasEarlier: true, hydrationStatus: "ready" });
      const conversation = document.querySelector(".conversation");
      if (!(conversation instanceof HTMLElement)) throw new TypeError("conversation missing");

      conversation.scrollTop = 0;
      act(() => {
        conversation.dispatchEvent(new Event("scroll"));
      });

      expect(actions.loadEarlier).not.toHaveBeenCalled();
    });
  });

  describe("chat announcement", () => {
    it("announces feedback in the chat live region", () => {
      render(<Harness />);
      setChat({ announcement: "Thanks — we received your note." });
      const region = document.querySelector(".chat-announcement");
      expect(region).toHaveAttribute("role", "status");
      expect(region).toHaveTextContent("Thanks — we received your note.");
    });
  });

  describe("first sync status", () => {
    it("does not add synchronization status to the conversation", () => {
      render(<Harness />);
      expect(document.querySelector(".first-sync")).toBeNull();

      act(() => {
        useEnduragentStore.setState({ firstSync: { status: "syncing" } });
      });
      expect(document.querySelector(".first-sync")).toBeNull();

      act(() => {
        useEnduragentStore.setState({
          firstSync: { status: "failed", kind: "operation", retryable: true },
        });
      });
      expect(document.querySelector(".first-sync")).toBeNull();

      act(() => {
        useEnduragentStore.setState({
          firstSync: { status: "failed", kind: "protocol", retryable: false },
        });
      });
      expect(document.querySelector(".first-sync")).toBeNull();
    });
  });

  describe("coach prose", () => {
    function message(patch: Partial<ChatMessageView> & { readonly id: string }): ChatMessageView {
      return {
        role: "coach",
        delivery: "complete",
        historical: false,
        text: "Ride steady on Tuesday.",
        ...patch,
      };
    }

    it("uses shared body typography while preserving athlete turn geometry", () => {
      render(<Harness />);
      setChat({
        messages: [
          message({ id: "a1", role: "athlete", text: "Plan my week" }),
          message({ id: "c1", delivery: "streaming", text: "Ride " }),
          message({ id: "c2" }),
          message({ id: "c3", delivery: "interrupted", text: "Connection stopped." }),
          message({ id: "c4", historical: true, text: "Nice work last week." }),
        ],
      });

      for (const id of ["c1", "c2", "c3", "c4"]) {
        const row = document.querySelector(`[data-message-id="${id}"]`);
        expect(row).toHaveClass("text-sm", "leading-5", "max-w-full");
        expect(row).not.toHaveClass("text-base");
        expect(row).not.toHaveClass("leading-6");
        const copy = row?.querySelector(".chat-message__text");
        expect(copy).toHaveClass("leading-5");
        expect(copy).not.toHaveClass("leading-[1.6]");
      }
      const athlete = document.querySelector('[data-message-id="a1"]');
      expect(athlete).not.toHaveClass("text-base");
      expect(athlete).not.toHaveClass("text-sm");
      expect(athlete).not.toHaveClass("leading-5");
      expect(athlete?.classList.contains("chat-message--athlete")).toBe(true);
      expect(athlete).toHaveClass("max-w-[76%]");
      const athleteCopy = athlete?.querySelector(".chat-message__text");
      expect(athleteCopy).toHaveClass("text-sm", "leading-5");
      expect(athleteCopy).not.toHaveClass("leading-[1.6]");
      expect(screen.queryByText("Coach", { selector: ".chat-message *" })).toBeNull();
      expect(screen.queryByText("You")).toBeNull();
    });

    it("keeps the prose face on the row so streaming text never reflows when the turn settles", () => {
      render(<Harness />);
      setChat({ messages: [message({ id: "c1", delivery: "streaming", text: "Ride " })] });
      const row = document.querySelector('[data-message-id="c1"]');
      const streamingClassName = row?.className;

      setChat({ messages: [message({ id: "c1" })] });
      expect(document.querySelector('[data-message-id="c1"]')).toBe(row);
      expect(row?.className).toBe(streamingClassName);
    });

    it("declares the Inter and Geist font foundation", async () => {
      const [tokens, fonts] = await Promise.all([
        readUiStylesheet("tokens.css"),
        readUiStylesheet("fonts.css"),
      ]);
      expect(tokens).toMatch(/--font-size-sm:\s*14px;/u);
      expect(tokens).toMatch(/--line-height-sm:\s*20px;/u);
      expect(tokens).toMatch(/--f-prose:\s*var\(--f-ui\);/u);
      expect(tokens).toMatch(/--f-ui:\s*\n?\s*"Inter Variable", "Inter",/u);
      expect(tokens).toMatch(/--f-mono:\s*\n?\s*"Geist Mono Variable", "Geist Mono",/u);
      expect(tokens).toMatch(
        /body\s*\{[^}]*font-optical-sizing:\s*auto;[^}]*font-feature-settings:\s*"cv01",\s*"ss02";/su,
      );
      expect(fonts).toContain("font-family: 'Inter Variable'");
      expect(fonts).toContain("font-family: 'Geist Mono Variable'");
      expect(fonts).not.toContain("dm-sans");
    });

    it("keeps chat core on Tailwind and the Base UI-backed command menu", async () => {
      const sourceRoot = resolve(import.meta.dirname, "..", "src", "ui", "chat");
      const sources = await Promise.all(
        [
          "AthleteMessage.tsx",
          "ChatView.tsx",
          "CoachMessage.tsx",
          "Composer.tsx",
          "TimelineParts.tsx",
          "Notice.tsx",
          "SlashPopup.tsx",
          "StreamingMessage.tsx",
          "Transcript.tsx",
        ].map((name) => readFile(resolve(sourceRoot, name), "utf8")),
      );
      const source = sources.join("\n");
      expect(source).not.toContain(".module.css");
      expect(source).not.toContain("font-mono");
      expect(source).toContain("PopoverContent");
      expect(source).toContain("@enduragent/ui");
      expect(source).toContain("MessageContent");
    });

    it("keeps chat support cards and dialogs on shared UI primitives", async () => {
      const sourceRoot = resolve(import.meta.dirname, "..", "src", "ui", "chat");
      const sources = await Promise.all(
        [
          "FirstSyncCard.tsx",
          "plan-creation/chrome.tsx",
          "QueuedMessages.tsx",
          "SpendNotice.tsx",
          "TrainingContextPanel.tsx",
        ].map((name) => readFile(resolve(sourceRoot, name), "utf8")),
      );
      const source = sources.join("\n");
      expect(source).not.toContain(".module.css");
      expect(source).not.toContain("font-mono");
      expect(source).toContain("@enduragent/ui");
      expect(source).toContain("Card");
      expect(source).toContain("Dialog");
    });
  });
});
