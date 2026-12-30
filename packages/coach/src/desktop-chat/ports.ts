import type {
  ChatActResult,
  ChatAttachmentComposerReadModel,
  ChatAttachmentReference,
  CoachEngine,
  ConfigureRuntimeRpcParams,
  ConfigureRuntimeRpcResult,
  FreeCoachEvent,
  FreeCoachView,
  ConversationMigrationRpcResult,
  ListPlansResult,
  RunningReply,
  StoppedReply,
  WorkoutCardView,
} from "@enduragent/coach-contract";
import type { IntervalsClient, UsageEventRecorder } from "@enduragent/core";
import type { ChatAttachmentTurnPort, FreeCoachBlockedHold } from "@enduragent/engine";
import type { CoachTimelineRepository, SqlStore } from "@enduragent/kernel/store";
import type { CoachCards } from "../coach-timeline/cards.js";
import type { SqliteConversationStore } from "../coach-timeline/sqlite-conversation-store.js";
import type { InvocationCoordinator } from "../daemon/invocation-coordinator.js";
import type { PlanChangePreview } from "../plan-change-preview.js";
import type { RuntimeBundle } from "../runtime-bundle.js";
import type { RuntimeAiAccess } from "../runtime-credential-configured.js";
import type { AiCheck } from "./ai-check.js";

export type ChatPart =
  | { readonly kind: "items"; readonly seq: number }
  | { readonly kind: "everything" | "reply" | "composer" | "rest" | "free-coach" };

export interface ChatSignals {
  changed(part: ChatPart): void;
  listen(listener: (part: ChatPart) => void): () => void;
}

export interface ChatReplies {
  running(): RunningReply | null;
  stopReason(turnId: string): StoppedReply["reason"] | null;
}

export interface ChatWorkouts {
  view(): Promise<WorkoutCardView | null>;
}

export interface WorkoutHistoryClose {
  closePostedBefore(beforeMs: number): Promise<"closed" | "sending">;
}

export interface DesktopChatHost {
  readonly invocations: InvocationCoordinator;
  readonly recorded: <T extends object>(target: T) => T;
  readonly configureRuntime?: (
    request: ConfigureRuntimeRpcParams,
  ) => Promise<ConfigureRuntimeRpcResult>;
  readonly usage?: UsageEventRecorder;
}

export interface FreeCoachChat {
  view(): FreeCoachView;
  blockedHold(): FreeCoachBlockedHold | null;
  act(event: FreeCoachEvent): Promise<ChatActResult>;
}

export interface DesktopChatPorts extends DesktopChatHost {
  readonly store: Pick<SqlStore, "all" | "run">;
  readonly timeline: CoachTimelineRepository;
  readonly conversation: SqliteConversationStore;
  readonly migration: () => Promise<ConversationMigrationRpcResult>;
  readonly cards: Pick<CoachCards, "postAfterTurn" | "find" | "resolve">;
  readonly bundle: () => RuntimeBundle;
  readonly engine: CoachEngine;
  readonly aiAccess: () => RuntimeAiAccess;
  readonly intervals: () => IntervalsClient | null;
  readonly accountId: () => string;
  readonly plans: () => Promise<ListPlansResult>;
  readonly planChangeInReply: PlanChangePreview;
  readonly composer: (signal: AbortSignal) => Promise<ChatAttachmentComposerReadModel>;
  readonly attachments: (messageId: string) => Promise<readonly ChatAttachmentReference[]>;
  readonly linkAttachments: NonNullable<ChatAttachmentTurnPort["acceptQueuedMessage"]>;
  readonly signals: ChatSignals;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly freeCoach?: FreeCoachChat;
  readonly aiCheck?: Pick<AiCheck, "view" | "blockedHold" | "run" | "replied" | "failed">;
}
