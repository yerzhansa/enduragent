import { mainChatPendingChange } from "../calendar/life-happened";
import type {
  AttachmentAdmissionReadModel,
  ChatAttachmentComposerReadModel,
  ChatQueueHold,
  ChatQueueRecoveryClaim,
  CoachDecisionAnswer,
  CoachDecisionReadModel,
  PlanCreationCardModel,
  PlanCreationQuickChange,
  ListPlansResult,
  PlanChangeIntent,
  PlanChangeRequest,
  PlanChangePendingCheck,
  ListTimelineDaysRpcParams,
  ListTimelineDaysRpcResult,
  SearchTimelineRpcParams,
  SearchTimelineRpcResult,
} from "@enduragent/coach-contract";
import type { CoachCardView } from "../chat/coach-cards";
import type { ActivePlanKnowledge, ConversationMigrationView } from "../chat/controller-helpers";
import type {
  PlanCreationEditableStep,
  PlanCreationFocusTarget,
  PlanCreationLimitsEditor,
  PlanCreationSetInput,
} from "../chat/plan-creation-flow";
import type { WireMessage } from "../chat/message-state";
import type { StateCreator } from "zustand";
import type {
  TimelineWindowAnchor,
  TranscriptHydrationChange,
  TranscriptHydrationStatus,
} from "../chat/hydration";
import type { FirstSyncState } from "../first-sync";
import type { ChatStatus, ChatTranscriptMessage } from "../turn-state";
import type { EnduragentState } from "./store";

export interface ChatMessageView {
  readonly id: string;
  readonly occurredAtMs?: number;
  readonly localDay?: string;
  readonly seq?: number;
  readonly turnId?: string;
  readonly decisionId?: string;
  readonly role: ChatTranscriptMessage["role"];
  readonly delivery: ChatTranscriptMessage["delivery"];
  readonly historical: boolean;
  readonly text: string;
  readonly message?: WireMessage;
  readonly attachments?: ChatTranscriptMessage["attachments"];
  readonly planReference?: ChatTranscriptMessage["planReference"];
  readonly planHandoff?: ChatTranscriptMessage["planHandoff"];
  readonly retry?: true;
  readonly error?: string;
  readonly errorMessage?: WireMessage;
  readonly errorNotice?: FailedMessageNotice;
  readonly caption?: "sent";
}

export type FailedMessageNotice = "message" | "add-credits" | "free-model-blocked";

export interface ChatQueuedView {
  readonly id: string;
  readonly text: string;
  readonly command: boolean;
  readonly restored: boolean;
}

export interface ChatChoiceView {
  readonly id: string;
  readonly occurredAtMs?: number;
  readonly localDay?: string;
  readonly seq?: number;
  readonly label: string;
  readonly consequence: string | null;
  readonly skipped: boolean;
  readonly historical: boolean;
}

export type ChatTranscriptItemView =
  | { readonly kind: "message"; readonly message: ChatMessageView }
  | { readonly kind: "choice"; readonly choice: ChatChoiceView }
  | { readonly kind: "plan-creation"; readonly model: PlanCreationCardModel | null }
  | { readonly kind: "plan-creation-discard"; readonly eventId: string }
  | { readonly kind: "coach-card"; readonly card: CoachCardView };

export type ChatDecisionPhase = "idle" | "continuing" | "recovering";

export interface ChatSurfaceState {
  readonly messages: readonly ChatMessageView[];
  readonly queued: readonly ChatQueuedView[];
  readonly queueHold: ChatQueueHold | null;
  readonly retryRequired: ChatQueueRecoveryClaim | null;
  readonly decision: CoachDecisionReadModel | null;
  readonly decisionPhase: ChatDecisionPhase;
  readonly decisionAnswerLabel: string | null;
  readonly decisionError: string | null;
  readonly decisionLoadError: string | null;
  readonly queueMutationError?: string | null;
  readonly attachments: ChatAttachmentComposerReadModel | null;
  readonly attachmentAdmissions: readonly AttachmentAdmissionReadModel[];
  readonly attachmentBusy: boolean;
  readonly draftError: string | null;
  readonly attachmentError: string | null;
  readonly sentHandoffMessageIds: readonly string[] | null;
  readonly planCreation: PlanCreationCardModel | null;
  readonly planCreationLoaded: boolean;
  readonly planCreationLoadError: string | null;
  readonly planCreationLoading: boolean;
  readonly planCreationBusy: boolean;
  readonly planCreationError: string | null;
  readonly planCreationEditing: PlanCreationEditableStep | null;
  readonly planCreationLimits: PlanCreationLimitsEditor | null;
  readonly planCreationDraftChanged: boolean;
  readonly planCreationDiscardConfirmationOpen: boolean;
  readonly planCreationActivateConfirmationOpen: boolean;
  readonly planCreationActivePlanKnowledge: ActivePlanKnowledge;
  readonly planCreationFocusRequest: {
    readonly target: PlanCreationFocusTarget;
    readonly revision: number;
  } | null;
  readonly timeline: readonly ChatTranscriptItemView[];
  readonly status: ChatStatus;
  readonly notice: string | null;
  readonly noticeMessage?: WireMessage;
  readonly noticeTone: "danger" | "neutral";
  readonly noticeRetry: boolean;
  readonly noticeAddCredits: boolean;
  readonly coachProgress: string | null;
  readonly interrupted: boolean;
  readonly workBlocked: boolean;
  readonly sendDisabled: boolean;
  readonly inputDisabled: boolean;
  readonly composerPlaceholder: string;
  readonly composerStatus: string | null;
  readonly announcement: string | null;
  readonly hydrationStatus: TranscriptHydrationStatus;
  readonly hydrationHasEarlier: boolean;
  readonly hydrationHasLater: boolean;
  readonly hydrationRevision: number;
  readonly hydrationChange: TranscriptHydrationChange;
  readonly migration: ConversationMigrationView;
}

export interface ChatActions {
  closePlanChange(): void;
  previewPlanChange(
    intent: PlanChangeIntent | Extract<PlanChangeRequest, { kind: "text" | "check-action" }>,
  ): void;
  applyPlanChange(decision: "apply" | "cancel"): void;
  submit(message: string, attachmentIds?: readonly string[]): Promise<boolean>;
  chooseAttachments(): Promise<void>;
  pasteAttachment(): Promise<void>;
  receiveAttachmentAdmissions(results: readonly AttachmentAdmissionReadModel[]): void;
  saveAttachmentDraftText(text: string): void;
  removeAttachment(attachmentId: string): void;
  retryAttachment(attachmentId: string): void;
  selectAttachmentWorkout(attachmentId: string, workoutId: string): void;
  retryPlanCreationLoad(): void;
  openPlanCreation(): void;
  startPlanCreation(): void;
  setPlanCreation(input: PlanCreationSetInput): void;
  quickChangePlanCreation(change: PlanCreationQuickChange): void;
  editPlanCreationStep(step: PlanCreationEditableStep | null): void;
  readPlanCreationLimits(text: string): void;
  removePlanCreationLimit(index: number): void;
  confirmPlanCreationLimits(): void;
  openPlanCreationDiscard(): void;
  cancelPlanCreationDiscard(): void;
  confirmPlanCreationDiscard(): void;
  openPlanCreationActivate(): void;
  cancelPlanCreationActivate(): void;
  confirmPlanCreationActivate(): void;
  stop(): void;
  removeQueued(id: string): void;
  runQueuedCommand(id: string): void;
  retryQueuedTurn(claimId: string): void;
  retry(): void;
  discardRetry(): void;
  openOpenRouterCredits(): void;
  recheckHeldAi(): void;
  loadEarlier(): void;
  loadLater(): void;
  loadTimelineWindow(anchor: TimelineWindowAnchor | { readonly kind: "latest" }): void;
  searchTimeline(request: SearchTimelineRpcParams): Promise<SearchTimelineRpcResult>;
  listTimelineDays(request: ListTimelineDaysRpcParams): Promise<ListTimelineDaysRpcResult>;
  retryHydration(): void;
  retryMigration(): void;
  retryDecision(): void;
  retryFirstSync(): void;
  answerDecision(decisionId: string, answer: CoachDecisionAnswer): void;
  skipDecision(decisionId: string): void;
}

export const EMPTY_CHAT_SURFACE: ChatSurfaceState = Object.freeze({
  messages: Object.freeze([]),
  queued: Object.freeze([]),
  queueHold: null,
  retryRequired: null,
  decision: null,
  decisionPhase: "idle",
  decisionAnswerLabel: null,
  decisionError: null,
  decisionLoadError: null,
  queueMutationError: null,
  attachments: null,
  attachmentAdmissions: Object.freeze([]),
  attachmentBusy: false,
  draftError: null,
  attachmentError: null,
  sentHandoffMessageIds: null,
  planCreation: null,
  planCreationLoaded: false,
  planCreationLoadError: null,
  planCreationLoading: false,
  planCreationBusy: false,
  planCreationError: null,
  planCreationEditing: null,
  planCreationLimits: null,
  planCreationDraftChanged: false,
  planCreationDiscardConfirmationOpen: false,
  planCreationActivateConfirmationOpen: false,
  planCreationActivePlanKnowledge: { kind: "unknown" } satisfies ActivePlanKnowledge,
  planCreationFocusRequest: null,
  timeline: Object.freeze([]),
  status: "idle",
  notice: null,
  noticeTone: "neutral",
  noticeRetry: false,
  noticeAddCredits: false,
  coachProgress: null,
  interrupted: false,
  workBlocked: false,
  sendDisabled: false,
  inputDisabled: false,
  composerPlaceholder: "Message your coach",
  composerStatus: null,
  announcement: null,
  hydrationStatus: "idle",
  hydrationHasEarlier: false,
  hydrationHasLater: false,
  hydrationRevision: 0,
  hydrationChange: "none",
  migration: "ok",
});

export const IDLE_FIRST_SYNC: FirstSyncState = Object.freeze({ status: "idle" });

export const PLAN_CHANGES_PAUSED_NOTICE =
  "Plan Changes are paused because synchronized training is older than 24 hours. Refresh the connection, then request a fresh preview.";
export const PLAN_CHANGES_RESUMED_NOTICE =
  "Sources are available again. Request a fresh preview before applying.";

export interface PlanChangeSurfaceState {
  readonly pendingCheck?: PlanChangePendingCheck | null;
  readonly checkEditing?: boolean;
  readonly open: boolean;
  readonly textRouting: boolean;
  readonly planId: string | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly focusRequest: {
    readonly target: "preview" | "change" | "check";
    readonly revision: number;
  } | null;
}

export const EMPTY_PLAN_CHANGE_SURFACE: PlanChangeSurfaceState = Object.freeze({
  open: false,
  textRouting: false,
  planId: null,
  busy: false,
  error: null,
  notice: null,
  focusRequest: null,
});

export function planChangeAfterHistoryErased(
  surface: PlanChangeSurfaceState,
): PlanChangeSurfaceState {
  return { ...surface, error: null, notice: null, focusRequest: null };
}

export function planChangePendingCheck(
  surface: PlanChangeSurfaceState,
  library: ListPlansResult | null,
): PlanChangePendingCheck | null {
  return surface.pendingCheck === undefined
    ? (library?.pendingChangeCheck ?? null)
    : surface.pendingCheck;
}

export function planChangeOpenForActivePlan(
  surface: PlanChangeSurfaceState,
  library: ListPlansResult | null,
): boolean {
  return library?.active != null && surface.open && surface.planId === library.active.planId;
}

export function planChangePendingInLibrary(library: ListPlansResult | null): boolean {
  return library?.changes.some(mainChatPendingChange) ?? false;
}

export function planChangeCardsAllowed(
  surface: PlanChangeSurfaceState,
  library: ListPlansResult | null,
): boolean {
  return (
    library?.active != null &&
    (library.creation === null ||
      planChangePendingInLibrary(library) ||
      planChangeOpenForActivePlan(surface, library))
  );
}

export function currentPlanChangeCardsVisible(
  surface: PlanChangeSurfaceState,
  library: ListPlansResult | null,
): boolean {
  return library?.active != null && (surface.error !== null || library.active.todayChoice != null);
}

export type ComposerPrefillMode = "append" | "plan-change";

export interface ComposerPrefill {
  readonly text: string;
  readonly mode: ComposerPrefillMode;
  readonly revision: number;
}

export interface ChatSlice {
  readonly composerPrefill: ComposerPrefill | null;
  requestComposerPrefill: (text: string, mode?: ComposerPrefillMode) => void;
  clearComposerPrefill: (revision: number) => void;
  readonly planChange: PlanChangeSurfaceState;
  setPlanChange: (next: PlanChangeSurfaceState) => void;
  readonly chat: ChatSurfaceState;
  readonly chatActions: ChatActions | null;
  readonly firstSync: FirstSyncState;
  setChatSurface: (next: ChatSurfaceState) => void;
  setFirstSync: (next: FirstSyncState) => void;
  bindChatActions: (actions: ChatActions | null) => void;
}

export function sameChatMessages(
  left: readonly ChatMessageView[],
  right: readonly ChatMessageView[],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((message, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      message.id === other.id &&
      message.occurredAtMs === other.occurredAtMs &&
      message.localDay === other.localDay &&
      message.seq === other.seq &&
      message.turnId === other.turnId &&
      message.decisionId === other.decisionId &&
      message.role === other.role &&
      message.delivery === other.delivery &&
      message.historical === other.historical &&
      message.text === other.text &&
      JSON.stringify(message.message) === JSON.stringify(other.message) &&
      JSON.stringify(message.planReference) === JSON.stringify(other.planReference) &&
      JSON.stringify(message.planHandoff) === JSON.stringify(other.planHandoff) &&
      message.retry === other.retry &&
      message.error === other.error &&
      JSON.stringify(message.errorMessage) === JSON.stringify(other.errorMessage) &&
      message.errorNotice === other.errorNotice &&
      message.caption === other.caption &&
      sameAttachments(message.attachments, other.attachments)
    );
  });
}

function sameAttachments(
  left: ChatTranscriptMessage["attachments"],
  right: ChatTranscriptMessage["attachments"],
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  return left.every((attachment, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      attachment.attachmentId === other.attachmentId &&
      attachment.displayName === other.displayName &&
      attachment.kind === other.kind &&
      attachment.extension === other.extension
    );
  });
}

export function sameChatQueued(
  left: readonly ChatQueuedView[],
  right: readonly ChatQueuedView[],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((message, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      message.id === other.id &&
      message.text === other.text &&
      message.command === other.command &&
      message.restored === other.restored
    );
  });
}

export function sameChatTimeline(
  left: readonly ChatTranscriptItemView[],
  right: readonly ChatTranscriptItemView[],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((item, index) => {
    const other = right[index];
    if (other === undefined || item.kind !== other.kind) return false;
    if (item.kind === "message" && other.kind === "message") {
      return sameChatMessages([item.message], [other.message]);
    }
    if (item.kind === "choice" && other.kind === "choice") {
      return (
        item.choice.id === other.choice.id &&
        item.choice.occurredAtMs === other.choice.occurredAtMs &&
        item.choice.localDay === other.choice.localDay &&
        item.choice.seq === other.choice.seq &&
        item.choice.label === other.choice.label &&
        item.choice.consequence === other.choice.consequence &&
        item.choice.skipped === other.choice.skipped &&
        item.choice.historical === other.choice.historical
      );
    }
    if (item.kind === "plan-creation" && other.kind === "plan-creation") {
      return JSON.stringify(item.model) === JSON.stringify(other.model);
    }
    if (item.kind === "plan-creation-discard" && other.kind === "plan-creation-discard") {
      return item.eventId === other.eventId;
    }
    if (item.kind === "coach-card" && other.kind === "coach-card") {
      return JSON.stringify(item.card) === JSON.stringify(other.card);
    }
    return false;
  });
}

export function sameChatSurface(left: ChatSurfaceState, right: ChatSurfaceState): boolean {
  return (
    left.status === right.status &&
    left.notice === right.notice &&
    JSON.stringify(left.noticeMessage) === JSON.stringify(right.noticeMessage) &&
    left.noticeTone === right.noticeTone &&
    left.noticeRetry === right.noticeRetry &&
    left.noticeAddCredits === right.noticeAddCredits &&
    left.coachProgress === right.coachProgress &&
    left.interrupted === right.interrupted &&
    left.retryRequired === right.retryRequired &&
    left.queueHold?.kind === right.queueHold?.kind &&
    left.decision === right.decision &&
    left.decisionPhase === right.decisionPhase &&
    left.decisionAnswerLabel === right.decisionAnswerLabel &&
    left.decisionError === right.decisionError &&
    left.decisionLoadError === right.decisionLoadError &&
    left.queueMutationError === right.queueMutationError &&
    left.attachments === right.attachments &&
    left.attachmentAdmissions === right.attachmentAdmissions &&
    left.attachmentBusy === right.attachmentBusy &&
    left.draftError === right.draftError &&
    left.attachmentError === right.attachmentError &&
    JSON.stringify(left.sentHandoffMessageIds) === JSON.stringify(right.sentHandoffMessageIds) &&
    JSON.stringify(left.planCreation) === JSON.stringify(right.planCreation) &&
    left.planCreationLoaded === right.planCreationLoaded &&
    left.planCreationLoadError === right.planCreationLoadError &&
    left.planCreationLoading === right.planCreationLoading &&
    left.planCreationBusy === right.planCreationBusy &&
    left.planCreationError === right.planCreationError &&
    left.planCreationEditing === right.planCreationEditing &&
    left.planCreationLimits === right.planCreationLimits &&
    left.planCreationDraftChanged === right.planCreationDraftChanged &&
    left.planCreationDiscardConfirmationOpen === right.planCreationDiscardConfirmationOpen &&
    left.planCreationActivateConfirmationOpen === right.planCreationActivateConfirmationOpen &&
    left.planCreationActivePlanKnowledge === right.planCreationActivePlanKnowledge &&
    left.planCreationFocusRequest?.target === right.planCreationFocusRequest?.target &&
    left.planCreationFocusRequest?.revision === right.planCreationFocusRequest?.revision &&
    left.workBlocked === right.workBlocked &&
    left.sendDisabled === right.sendDisabled &&
    left.inputDisabled === right.inputDisabled &&
    left.composerPlaceholder === right.composerPlaceholder &&
    left.composerStatus === right.composerStatus &&
    left.announcement === right.announcement &&
    left.hydrationStatus === right.hydrationStatus &&
    left.hydrationHasEarlier === right.hydrationHasEarlier &&
    left.hydrationHasLater === right.hydrationHasLater &&
    left.hydrationRevision === right.hydrationRevision &&
    left.hydrationChange === right.hydrationChange &&
    left.migration === right.migration &&
    sameChatQueued(left.queued, right.queued) &&
    sameChatTimeline(left.timeline, right.timeline) &&
    sameChatMessages(left.messages, right.messages)
  );
}

export const createChatSlice: StateCreator<EnduragentState, [], [], ChatSlice> = (set, get) => ({
  composerPrefill: null,
  requestComposerPrefill(text, mode = "append") {
    set({
      composerPrefill: { text, mode, revision: (get().composerPrefill?.revision ?? 0) + 1 },
    });
  },
  clearComposerPrefill(revision) {
    if (get().composerPrefill?.revision === revision) set({ composerPrefill: null });
  },
  planChange: EMPTY_PLAN_CHANGE_SURFACE,
  setPlanChange(next) {
    set({ planChange: next });
  },
  chat: EMPTY_CHAT_SURFACE,
  chatActions: null,
  firstSync: IDLE_FIRST_SYNC,
  setChatSurface(next) {
    set({ chat: next });
  },
  setFirstSync(next) {
    set({ firstSync: next });
  },
  bindChatActions(actions) {
    set({ chatActions: actions });
  },
});
