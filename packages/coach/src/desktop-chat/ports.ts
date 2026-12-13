import type {
  ChatAttachmentComposerReadModel,
  ChatAttachmentReference,
  CoachEngine,
  ConversationMigrationRpcResult,
  ListPlansResult,
  RunningReply,
  StoppedReply,
  WorkoutCardView,
} from "@enduragent/coach-contract";
import type { IntervalsClient } from "@enduragent/core";
import type { AiAccessPort, ChatAttachmentTurnPort } from "@enduragent/engine";
import type { CoachTimelineRepository, SqlStore } from "@enduragent/kernel/store";
import type { CoachCards } from "../coach-timeline/cards.js";
import type { SqliteConversationStore } from "../coach-timeline/sqlite-conversation-store.js";
import type { InvocationCoordinator } from "../daemon/invocation-coordinator.js";
import type { PlanChangePreview } from "../plan-change-preview.js";
import type { RuntimeBundle } from "../runtime-bundle.js";

export type ChatPart =
  | { readonly kind: "items"; readonly seq: number }
  | { readonly kind: "everything" | "reply" | "composer" | "rest" };

export interface ChatSignals {
  changed(part: ChatPart): void;
  listen(listener: (part: ChatPart) => void): () => void;
}

export interface ChatReplies {
  running(): RunningReply | null;
  stopReason(turnId: string): StoppedReply["reason"];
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
}

export interface DesktopChatPorts extends DesktopChatHost {
  readonly store: Pick<SqlStore, "all" | "run">;
  readonly timeline: CoachTimelineRepository;
  readonly conversation: SqliteConversationStore;
  readonly migration: () => Promise<ConversationMigrationRpcResult>;
  readonly cards: Pick<CoachCards, "postAfterTurn" | "find" | "resolve">;
  readonly bundle: () => RuntimeBundle;
  readonly engine: CoachEngine;
  readonly aiAccess: () => AiAccessPort;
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
}
