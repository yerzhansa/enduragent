import {
  CoachClientCallAbortedError,
  CoachClientCallTimeoutError,
  CoachClientDisconnectedError,
  type CoachClientCallOptions,
} from "@enduragent/coach-client";
import {
  type AttachmentAdmissionReadModel,
  type ChatAttachmentComposerReadModel,
  type ChatQueueRunResult,
  type CoachDecisionAnswer,
  type CoachDecisionReadModel,
  type PlanChangeIntent,
  type PlanChangeIntervals,
  type PlanChangeRequest,
  type PlanCreationQuickChange,
  type SpendCapRefusal,
  type TurnRefusal,
} from "@enduragent/coach-contract";
import type { DesktopCoachClient } from "../coach-client";
import { DESKTOP_CHAT_ID, type ChatAction } from "../turn-state";
import type { TimelineHydrationControls, TranscriptHydrator } from "./hydration";
import type { ChatState } from "./message-state";
import type {
  PlanCreationEditableStep,
  PlanCreationFlowSurface,
  PlanCreationSetInput,
} from "./plan-creation-flow";

export type ActivePlanKnowledge =
  | { readonly kind: "unknown" }
  | { readonly kind: "none" }
  | { readonly kind: "active"; readonly name: string };

export const DROPPED_ATTACHMENT_ADMISSION_TIMEOUT_MS = 30_000;
export const PLAN_CHANGE_TEXT_LENGTH_COPY = "Keep your change request to 2000 characters or fewer.";
export const PLAN_CHANGE_ONE_AT_A_TIME_COPY = "Finish the open Plan change first, then ask again.";

export const CHAT_CONNECTION_INTERRUPTED_COPY =
  "Connection interrupted. Your partial response is preserved.";
export const CHAT_RESPONSE_STOPPED_COPY = "Response stopped. Your partial response is preserved.";
export const CHAT_PROTOCOL_FAILURE_COPY =
  "The coaching response could not be verified. Please try again.";
export const CHAT_FAILURE_COPY = "The coach couldn't respond. Please try again.";
export const CHAT_EMPTY_RESPONSE_COPY = "The coach returned an empty response. Please try again.";
export const CHAT_DECISION_FAILURE_COPY =
  "We couldn’t continue from your choice. Please try again.";
export const CHAT_DECISION_SKIP_FAILURE_COPY = "We couldn’t skip this question. Please try again.";
export const CHAT_DECISION_LOAD_FAILURE_COPY =
  "We couldn’t check for a saved Coach question. Reconnect and try again.";
export const CHAT_QUEUE_LOAD_FAILURE_COPY =
  "We couldn’t check your saved messages. Reconnect and try again.";
export const CHAT_QUEUE_REMOVE_FAILURE_COPY = "We couldn’t remove that saved message. Try again.";
export const CHAT_ATTACHMENT_FAILURE_COPY =
  "We couldn’t update that attachment. Your message draft is preserved.";
export const CHAT_DRAFT_SAVE_FAILURE_COPY =
  "Couldn’t reach the coach, so your message is still in the box.";
export const CHAT_SEND_CONNECTING_COPY = "Chat is still connecting, so Send isn’t ready yet.";
export const CHAT_MESSAGE_PLACEHOLDER_COPY = "Message your coach";
export const CHAT_DRAFT_PLACEHOLDER_COPY = "Ask your coach to change this Draft";
export const CHAT_PLAN_CREATION_LOAD_FAILURE_COPY =
  "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.";
export const CHAT_PLAN_CREATION_FAILURE_COPY = "Plan Creation couldn’t save that. Try again.";
export const CHAT_PLAN_CREATION_DISCARD_STALE_COPY =
  "Plan Creation changed before it could be discarded. The latest version is shown.";
export const CHAT_PLAN_CREATION_DISCARD_CONFLICT_COPY =
  "Plan Creation wasn’t discarded. Try again.";
export const CHAT_PLAN_CREATION_DISCARD_MISSING_COPY =
  "There is no unfinished Plan Creation to discard.";
export const FEEDBACK_USAGE_COPY = "Send /feedback followed by your note.";
export const FEEDBACK_TOO_LONG_COPY =
  "Keep your note to 4000 characters or fewer. Nothing was sent.";
export const FEEDBACK_SENT_COPY = "Thanks — we received your note.";
export const FEEDBACK_FAILED_COPY = "Couldn't send that note. It's still in the box — try again.";

export interface QueuedRetry {
  readonly requestKey: number;
  readonly promise: Promise<void>;
  readonly token: object;
}

export type ChatQueueCall =
  | {
      readonly method: "runQueuedCommand";
      readonly queuedMessageId: string;
      readonly queuedMessageIds: readonly string[];
    }
  | {
      readonly method: "retryQueuedTurn";
      readonly claimId: string;
      readonly queuedMessageIds: readonly string[];
    }
  | {
      readonly method: "resumeChatQueue";
      readonly queuedMessageIds: readonly string[];
      readonly recheckHeldAi?: true;
    };

export function connectionLost(error: unknown): boolean {
  return (
    error instanceof CoachClientDisconnectedError ||
    error instanceof CoachClientCallTimeoutError ||
    error instanceof CoachClientCallAbortedError
  );
}

export function waitsForAi(refusal: TurnRefusal | undefined): boolean {
  return refusal?.kind === "no-ai" || refusal?.kind === "ai-failed";
}

type ChatQueueCallOptions = CoachClientCallOptions<"resumeChatQueue"> &
  CoachClientCallOptions<"runQueuedCommand"> &
  CoachClientCallOptions<"retryQueuedTurn">;

export function callChatQueue(
  client: DesktopCoachClient,
  call: ChatQueueCall | undefined,
  options: ChatQueueCallOptions,
): Promise<ChatQueueRunResult> | undefined {
  switch (call?.method) {
    case "resumeChatQueue":
      return client.call(
        "resumeChatQueue",
        call.recheckHeldAi === true
          ? { chatId: DESKTOP_CHAT_ID, recheckHeldAi: true }
          : { chatId: DESKTOP_CHAT_ID },
        options,
      );
    case "runQueuedCommand":
      return client.call(
        "runQueuedCommand",
        { chatId: DESKTOP_CHAT_ID, queuedMessageId: call.queuedMessageId },
        options,
      );
    case "retryQueuedTurn":
      return client.call(
        "retryQueuedTurn",
        { chatId: DESKTOP_CHAT_ID, claimId: call.claimId },
        options,
      );
    case undefined:
      return undefined;
  }
}

export interface InterruptedQueueOrigin {
  readonly requestKey: number;
  readonly call: ChatQueueCall;
}

export interface ChatRun {
  readonly task: Promise<void>;
  allowInterruptedDrain(): boolean;
}

export type BootProbeStatus = "idle" | "succeeded" | "failed";

export interface ActiveStopRequest {
  readonly requestKey: number;
  request(): void;
}

const SPEND_CAP_REFUSAL_PREFIX = "Today’s model spend has reached your ";

export function spendCapRefusalCopy(refusal: SpendCapRefusal): string {
  const cap = refusal.dailyCapUsd.toFixed(2);
  return `${SPEND_CAP_REFUSAL_PREFIX}$${cap} daily cap, so the coach didn’t answer. To keep going today, raise the cap or switch it to Warn in Settings › Spending.`;
}

export function answerLabel(
  currentDecision: CoachDecisionReadModel | undefined,
  answer: CoachDecisionAnswer,
): string {
  if (answer.kind === "custom") return answer.text;
  const optionId = answer.kind === "option" ? answer.optionId : null;
  return currentDecision?.options.find((option) => option.id === optionId)?.label ?? "Saved choice";
}

export function savedChoicePending(
  decision: CoachDecisionReadModel | null | undefined,
): decision is Extract<CoachDecisionReadModel, { status: "answered" }> {
  return decision?.status === "answered" && decision.continuation.status === "pending";
}

export function liftedSpendRefusal(
  decision: CoachDecisionReadModel | null,
  error: string | null,
): { readonly error: string | null; readonly resume: CoachDecisionReadModel | null } {
  if (error === null || !error.startsWith(SPEND_CAP_REFUSAL_PREFIX)) return { error, resume: null };
  const saved = savedChoicePending(decision);
  return { error: saved ? error : null, resume: saved ? decision : null };
}

export function stillRefusedChoice(
  lifted: CoachDecisionReadModel | null,
  decision: CoachDecisionReadModel | null,
  error: string | null,
): CoachDecisionReadModel | null {
  const current = liftedSpendRefusal(decision, error).resume;
  return lifted !== null && current?.decisionId === lifted.decisionId ? current : null;
}

export function idleBootProbes(): Record<
  "decision" | "queue" | "attachments" | "planCreation",
  BootProbeStatus
> {
  return {
    decision: "idle",
    queue: "idle",
    attachments: "idle",
    planCreation: "idle",
  };
}

export function unansweredDrainAction(
  requestKey: number,
  refusal: TurnRefusal | undefined,
): ChatAction {
  return refusal?.kind === "spend-cap-reached"
    ? { type: "discard-submission", requestKey, copy: spendCapRefusalCopy(refusal) }
    : { type: "discard-submission", requestKey };
}

export function decisionFailureCopy(refusal: TurnRefusal | undefined): string {
  return refusal?.kind === "spend-cap-reached"
    ? spendCapRefusalCopy(refusal)
    : CHAT_DECISION_FAILURE_COPY;
}

export function unfinishedDecision(result: {
  readonly decision: CoachDecisionReadModel | null;
  readonly refusal?: TurnRefusal;
}): { readonly phase: "idle" | "recovering"; readonly error: string | null } {
  const { decision, refusal } = result;
  if (refusal?.kind === "no-ai") return { phase: "idle", error: null };
  const saved = decision?.status === "answered" && decision.continuation.status === "pending";
  return {
    phase: refusal === undefined || saved ? "recovering" : "idle",
    error: decisionFailureCopy(refusal),
  };
}

export interface ChatAppendDelta {
  readonly messageId: string;
  readonly previousTextLength: number;
  readonly nextTextLength: number;
  readonly delta: string;
}

export interface PlanCreationDiscardEvent {
  readonly eventId: string;
  readonly afterMessageId: string | null;
}

export interface ChatViewControls {
  readonly workBlocked: boolean;
  readonly decisionLoading?: boolean;
  readonly decisionLoadError?: string | null;
  readonly queueLoadError?: string | null;
  readonly queueMutationError?: string | null;
  readonly attachments?: {
    readonly value: ChatAttachmentComposerReadModel | null;
    readonly admissions: readonly AttachmentAdmissionReadModel[];
    readonly busy: boolean;
    readonly draftError: string | null;
    readonly error: string | null;
  };
  readonly sentHandoffMessageIds?: readonly string[] | null;
  readonly planCreationLoadError?: string | null;
  readonly planCreationLoading?: boolean;
  readonly planCreation?: PlanCreationFlowSurface;
  readonly appendDelta?: ChatAppendDelta;
  readonly hydration?: TimelineHydrationControls;
  readonly migration?: ConversationMigrationView;
  readonly decision?: {
    readonly value: CoachDecisionReadModel | null;
    readonly phase: "idle" | "continuing" | "recovering";
    readonly answerLabel: string | null;
    readonly error: string | null;
  };
}

export type ConversationMigrationView = "ok" | "failed" | "retrying";

export interface ChatView {
  render(state: ChatState, controls?: ChatViewControls): void;
}

export interface ChatController {
  closePlanChange(): void;
  previewPlanChange(
    intent: PlanChangeIntent | Extract<PlanChangeRequest, { kind: "text" | "check-action" }>,
  ): Promise<void>;
  applyPlanChange(decision: "apply" | "cancel"): Promise<void>;
  start(): Promise<void>;
  resume(): Promise<void>;
  recheckHeldAi(): Promise<void>;
  capLifted(): Promise<void>;
  refreshAttachments(): Promise<void>;
  beginDroppedAttachmentAdmission(operationId: string): boolean;
  settleDroppedAttachmentAdmission(
    operationId: string,
    results: readonly AttachmentAdmissionReadModel[] | null,
  ): void;
  submit(message: string, attachmentIds?: readonly string[]): Promise<boolean>;
  chooseAttachments(): Promise<void>;
  pasteAttachment(): Promise<void>;
  receiveAttachmentAdmissions(results: readonly AttachmentAdmissionReadModel[]): void;
  saveAttachmentDraftText(text: string): void;
  removeAttachment(attachmentId: string): void;
  retryAttachment(attachmentId: string): void;
  selectAttachmentWorkout(attachmentId: string, workoutId: string): void;
  retryPlanCreationLoad(): void;
  refreshPlanCreation(): void;
  requestPlanLibraryFocus(target: "change"): void;
  openPlanCreation(): Promise<boolean>;
  startPlanCreation(): Promise<void>;
  setPlanCreation(input: PlanCreationSetInput): Promise<void>;
  quickChangePlanCreation(change: PlanCreationQuickChange): Promise<void>;
  editPlanCreationStep(step: PlanCreationEditableStep | null): void;
  readPlanCreationLimits(text: string): Promise<void>;
  removePlanCreationLimit(index: number): void;
  confirmPlanCreationLimits(): Promise<void>;
  openPlanCreationDiscard(): void;
  cancelPlanCreationDiscard(): void;
  confirmPlanCreationDiscard(): Promise<void>;
  openPlanCreationActivate(): Promise<void>;
  cancelPlanCreationActivate(): void;
  confirmPlanCreationActivate(): Promise<void>;
  stop(): void;
  removeQueued(id: string): void;
  runQueuedCommand(id: string): Promise<void>;
  retryQueuedTurn(claimId: string): Promise<void>;
  retryInterrupted(): Promise<void>;
  retry(): Promise<void>;
  discardRetry(): Promise<void>;
  loadEarlier(): Promise<void>;
  readonly timeline: Pick<TranscriptHydrator, "loadLater" | "loadWindow" | "loadNewer" | "reload">;
  retryHydration(): Promise<void>;
  retryMigration(): Promise<void>;
  historyErased(): Promise<void>;
  retryDecision(): Promise<void>;
  answerDecision(decisionId: string, answer: CoachDecisionAnswer): Promise<void>;
  skipDecision(decisionId: string): Promise<void>;
  dispose(): void;
}

export function reportBestEffortSync(event: string, operation: () => void): void {
  try {
    operation();
  } catch {
    console.error(event);
  }
}

export async function reportBestEffortAsync(
  event: string,
  operation: () => Promise<unknown> | undefined,
): Promise<void> {
  try {
    const task = operation();
    if (task === undefined) return;
    await task;
  } catch {
    console.error(event);
  }
}

export function sendStopRequest(
  client: DesktopCoachClient,
  turnId: string,
  onFailure: () => void,
): void {
  void (async () => {
    try {
      const { stopped } = await client.call("stopChat", { chatId: DESKTOP_CHAT_ID, turnId });
      if (!stopped) onFailure();
    } catch {
      console.error("desktop-chat-stop-chat-failed");
      onFailure();
    }
  })();
}

export function planChangeNeedsAi(intent: PlanChangeIntent | PlanChangeRequest): boolean {
  return intent.kind === "text" || (intent.kind === "check-action" && intent.action === "retry");
}

export function planChangePreviewBlocked(
  intent: PlanChangeIntent | PlanChangeRequest,
  canDrain: boolean,
  hasPendingCheck: boolean,
  surface: { readonly busy: boolean; readonly checkEditing?: boolean },
): boolean {
  if (surface.busy || (!canDrain && planChangeNeedsAi(intent))) return true;
  return (
    hasPendingCheck &&
    intent.kind !== "check-action" &&
    !(intent.kind === "text" && surface.checkEditing === true)
  );
}

export function shouldRouteTextToPlanChange(
  library:
    | {
        readonly active?: { readonly planId: string } | null;
        readonly changes: readonly { readonly status: string; readonly planId: string }[];
      }
    | null
    | undefined,
  surface: { readonly textRouting: boolean; readonly planId: string | null },
  implicitRouting: boolean,
): boolean {
  if (library == null || library.active == null) return false;
  const active = library.active;
  return (
    (surface.textRouting && surface.planId === active.planId) ||
    (implicitRouting &&
      library.changes.some(
        (change) => change.status === "pending" && change.planId === active.planId,
      ))
  );
}

export function planChangeParameterCopy(
  intent: PlanChangeIntent | Extract<PlanChangeRequest, { kind: "text" | "check-action" }>,
): string {
  if (intent.kind === "text") return PLAN_CHANGE_TEXT_LENGTH_COPY;
  if (intent.kind === "choose-workout") return "This Workout is no longer eligible.";
  if (intent.kind === "ftp") return "Enter FTP above zero.";
  if (intent.kind === "supporting-event") {
    return "eventId" in intent && !intent.eventId.trim()
      ? "Choose a Supporting Event already accepted in this Plan."
      : "Enter the event name and exact date.";
  }
  if (intent.kind === "weekly-duration") {
    return Number.isFinite(intent.hours) && intent.hours > 0 && !Number.isInteger(intent.hours * 4)
      ? "Enter weekly hours in quarter-hour steps, like 2.25."
      : "Enter a weekly duration above zero.";
  }
  if ("day" in intent && (!Number.isInteger(intent.day) || intent.day < 1 || intent.day > 7)) {
    return "Choose the weekday to change.";
  }
  if (intent.kind === "weekday-unavailable" || intent.kind === "hard-weekday") {
    return "Choose the weekday to change.";
  }
  return "Enter a duration above zero.";
}

export function planChangeApplyRejectionCopy(reason: string): string {
  if (reason === "day-changed") {
    return "The day changed while this choice was open. Request a fresh choice for today; no date was assigned.";
  }
  if (reason === "not-eligible") return "This Workout is no longer eligible.";
  if (reason === "event-source-changed") {
    return "The synchronized event changed. Request a fresh preview before applying.";
  }
  if (reason === "race-window") {
    return "Only training reductions are allowed in the current race window. This Change was not applied.";
  }
  if (reason === "ftp-sources-changed") {
    return "The FTP sources changed. Request a fresh preview before applying this correction.";
  }
  if (reason === "stale-version") {
    return "This preview is stale because the Plan or its sources changed. Request a fresh preview; no training changed.";
  }
  if (reason === "not-pending") {
    return "This preview is no longer pending. Training is unchanged.";
  }
  return "This Change could not be applied. Training and the pending preview are unchanged.";
}

const LIBRARY_REFRESHING_REJECTIONS: ReadonlySet<string> = new Set([
  "stale-version",
  "not-pending",
  "race-window",
  "ftp-sources-changed",
  "event-source-changed",
  "day-changed",
  "not-eligible",
]);

export function planChangeRejectionRefreshesLibrary(reason: string): boolean {
  return LIBRARY_REFRESHING_REJECTIONS.has(reason);
}

export function planChangeAppliedCopy(intervals: PlanChangeIntervals): string {
  switch (intervals) {
    case "written":
      return "Change applied. intervals.icu has it now.";
    case "written-later-weeks":
      return "Change applied. intervals.icu has it for the weeks already sent; later weeks get it when they go out.";
    case "later-weeks":
      return "Change applied to your Plan. It goes to intervals.icu when its Training Week goes out.";
    case "waiting":
      return "Change applied to your Plan. It is not on intervals.icu yet.";
    case "not-connected":
      return "Change applied to your Plan. intervals.icu is not connected, so nothing was sent.";
    case "unchanged":
      return "Change applied to your Plan. Nothing on intervals.icu changed.";
  }
}

export function planCreationDiscardNoticeCopy(
  reason: "stale-version" | "command-conflict" | "no-unfinished-creation",
): string {
  if (reason === "stale-version") return CHAT_PLAN_CREATION_DISCARD_STALE_COPY;
  if (reason === "command-conflict") return CHAT_PLAN_CREATION_DISCARD_CONFLICT_COPY;
  return CHAT_PLAN_CREATION_DISCARD_MISSING_COPY;
}
