import type { PlanningReadModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import {
  currentPlanChangeCardsVisible,
  planChangeCardsAllowed,
  planChangePendingCheck,
  type ChatTranscriptItemView,
} from "../../state/chat-slice";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { CoachSetupCard } from "../onboarding/CoachSetupCard";
import { CoachSetupReceipt, RidesChip } from "../onboarding/CoachSetupTimeline";
import { AiNeededReply } from "./AiNeededCard";
import { CoachDecisionPanel } from "./CoachDecisionPanel";
import { localTodayDateKey } from "../../calendar/dates";
import {
  dateKeyOfLocalDay,
  dateKeyOfTime,
  withTimelineDividers,
  type RunningPlan,
} from "../../chat/timeline-dividers";
import { rendererPlatformProjection } from "../../platform-copy";
import { CoachProgress } from "./Notice";
import { StarterPrompts } from "./StarterPrompts";
import { TimelineDividerRow, TimelineTop } from "./TimelineParts";
import { CurrentPlanChangeCards, PlanChangeCard } from "./PlanChangeCards";
import { PlanChangeCheckDock } from "./PlanChangeCheckDock";
import { calendarChangeRows } from "./PlanChangeReceipts";
import { TranscriptItem, transcriptItemKey } from "./Transcript";
import {
  conversationProjectionKey,
  conversationUlidTime,
  orderConversationRows,
  type ConversationProjectionRow,
  type OrderedConversationRow,
} from "./conversation-timeline";

function transcriptItemOccurredAtMs(item: ChatTranscriptItemView): number | null {
  switch (item.kind) {
    case "message":
      return item.message.occurredAtMs ?? null;
    case "choice":
      return item.choice.occurredAtMs ?? null;
    case "plan-creation":
      return item.model === null ? null : conversationUlidTime(item.model.creationId);
    case "plan-creation-discard":
      return null;
    case "coach-card":
      return item.card.occurredAtMs;
    default: {
      const exhaustive: never = item;
      return exhaustive;
    }
  }
}

function itemLocalDay(item: ChatTranscriptItemView): string | undefined {
  if (item.kind === "message") return item.message.localDay;
  if (item.kind === "choice") return item.choice.localDay;
  if (item.kind === "coach-card") return item.card.localDay;
  return undefined;
}

function rowDateKey(
  row: OrderedConversationRow<ChatTranscriptItemView, ReactElement>,
): number | null {
  const localDay = row.kind === "durable" ? itemLocalDay(row.value) : undefined;
  const fromDay = localDay === undefined ? null : dateKeyOfLocalDay(localDay);
  if (fromDay !== null) return fromDay;
  return row.occurredAtMs === null ? null : dateKeyOfTime(row.occurredAtMs);
}

function runningPlan(model: PlanningReadModel | null): RunningPlan | null {
  if (model?.status !== "ready" || model.plan?.lifecycle !== "active") return null;
  return {
    name: model.plan.name,
    startDateKey: model.plan.startDateKey,
    totalWeeks: model.plan.totalWeeks,
  };
}

function restoredCardProjection(
  item: ChatTranscriptItemView,
): ConversationProjectionRow<ReactElement> | null {
  if (item.kind === "coach-card") {
    return {
      projection: { kind: "coach-card", id: item.card.cardId },
      value: <TranscriptItem item={item} bufferedStreaming />,
      occurredAtMs: item.card.occurredAtMs,
      pinned: true,
    };
  }
  if (item.kind !== "plan-creation" || item.model === null) return null;
  const occurredAtMs = conversationUlidTime(item.model.creationId);
  if (occurredAtMs === null) return null;
  return {
    projection: { kind: "plan-creation", id: item.model.creationId },
    value: <TranscriptItem item={item} bufferedStreaming />,
    occurredAtMs,
    pinned: true,
  };
}

export function ConversationTimeline(props: {
  readonly onDecisionEditorOpenChange: (open: boolean) => void;
  readonly onPlanChangeEditorOpenChange: (open: boolean) => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const timeline = useEnduragentStore((state) => state.chat.timeline);
  const messages = useEnduragentStore((state) => state.chat.messages);
  const decision = useEnduragentStore((state) => state.chat.decision);
  const decisionPhase = useEnduragentStore((state) => state.chat.decisionPhase);
  const decisionLoadError = useEnduragentStore((state) => state.chat.decisionLoadError);
  const coachProgress = useEnduragentStore((state) => state.chat.coachProgress);
  const hasEarlier = useEnduragentStore((state) => state.chat.hydrationHasEarlier);
  const planning = useEnduragentStore((state) => state.planSurface.value);
  const library = useEnduragentStore((state) => state.planLibrary.value);
  const planChange = useEnduragentStore((state) => state.planChange);
  const setup = useEnduragentStore(coachSetup);
  const coachShown = useEnduragentStore((state) => state.activeView === "chat");
  const pendingPlanChangeCheck = planChangePendingCheck(planChange, library);
  const items =
    timeline.length > 0
      ? timeline
      : messages.map((message) => ({ kind: "message" as const, message }));
  const timedConversation = items.every(
    (item) => item.kind !== "message" || item.message.occurredAtMs !== undefined,
  );
  const restored = new Map<ChatTranscriptItemView, ConversationProjectionRow<ReactElement>>();
  if (timedConversation) {
    for (const item of items) {
      const card = restoredCardProjection(item);
      if (card !== null) restored.set(item, card);
    }
  }
  const durable = items
    .filter((item) => !restored.has(item))
    .map((item) => ({
      key: transcriptItemKey(item),
      value: item,
      occurredAtMs: transcriptItemOccurredAtMs(item),
    }));
  const projections: ConversationProjectionRow<ReactElement>[] = [...restored.values()];

  if (planChangeCardsAllowed(planChange, library) && library?.active != null) {
    if (currentPlanChangeCardsVisible(planChange, library)) {
      projections.push({
        projection: { kind: "plan-change-current", id: library.active.planId },
        value: <CurrentPlanChangeCards />,
        occurredAtMs:
          library.active.todayChoice === null ? null : library.active.todayChoice.dayStartMs,
      });
    }
    const erased = new Set(library.conversationErasedChangeIds);
    for (const change of library.changes) {
      if (erased.has(change.changeId)) continue;
      const receipts = calendarChangeRows(change);
      if (receipts !== null) {
        projections.push(...receipts);
        continue;
      }
      projections.push({
        projection: { kind: "plan-change", id: change.changeId },
        value: <PlanChangeCard change={change} />,
        occurredAtMs: conversationUlidTime(change.changeId),
        ...(change.status === "pending" ? { pinned: true as const } : {}),
      });
    }
  }
  for (const receipt of setup.receipts) {
    projections.push({
      projection: { kind: "receipt", id: receipt.kind },
      value: <CoachSetupReceipt receipt={receipt} />,
      occurredAtMs: receipt.occurredAtMs,
    });
  }
  if (setup.setupCard !== null && coachShown) {
    projections.push({
      projection: { kind: "setup" },
      value: <CoachSetupCard view={setup.setupCard} />,
      occurredAtMs: null,
    });
  } else if (setup.ridesChip) {
    projections.push({
      projection: { kind: "rides-chip" },
      value: <RidesChip />,
      occurredAtMs: null,
    });
  }
  if (setup.waitingMessage !== null && coachShown) {
    projections.push({
      projection: { kind: "ai-needed" },
      value: <AiNeededReply />,
      occurredAtMs: null,
    });
  }
  if (coachProgress !== null) {
    projections.push({
      projection: { kind: "coach-progress" },
      value: <CoachProgress />,
      occurredAtMs: null,
    });
  }
  const decisionVisible =
    (decision !== null &&
      (decision.status === "unanswered" ||
        decisionPhase !== "idle" ||
        (decision.status === "answered" && decision.continuation.status === "pending"))) ||
    (decision === null && decisionLoadError !== null);
  if (decisionVisible) {
    projections.push({
      projection:
        decision === null
          ? { kind: "coach-decision-availability" }
          : { kind: "coach-decision", id: decision.decisionId },
      value: <CoachDecisionPanel onCustomOpenChange={props.onDecisionEditorOpenChange} />,
      occurredAtMs: null,
    });
  }
  if (library?.active != null && pendingPlanChangeCheck !== null) {
    projections.push({
      projection: { kind: "plan-change-check", id: pendingPlanChangeCheck.checkId },
      value: <PlanChangeCheckDock onEditorOpenChange={props.onPlanChangeEditorOpenChange} />,
      occurredAtMs: conversationUlidTime(pendingPlanChangeCheck.checkId),
      pinned: true,
    });
  }

  const rows = withTimelineDividers({
    rows: orderConversationRows({ durable, projections, earlierUnloaded: hasEarlier }),
    dateKeyOf: rowDateKey,
    plan: runningPlan(planning),
    firstDay: rendererPlatformProjection().firstDayOfWeek,
  });
  const todayDateKey = localTodayDateKey();
  const firstDivider = rows.find((row) => row.kind === "divider" && row.divider.kind === "day");
  return (
    <section
      className="chat-transcript grid gap-[18px]"
      role="log"
      aria-live="polite"
      aria-relevant="additions text"
      aria-atomic="false"
      aria-label={say("chat.transcript.label")}
    >
      <TimelineTop
        firstDateKey={
          firstDivider?.kind === "divider" && firstDivider.divider.kind === "day"
            ? firstDivider.divider.dateKey
            : rows.length > 0 && setup.setupCard !== null
              ? todayDateKey
              : null
        }
      />
      <div className="chat-messages grid gap-7">
        {rows.map((entry) => {
          if (entry.kind === "divider") {
            return (
              <TimelineDividerRow
                key={entry.divider.key}
                divider={entry.divider}
                todayDateKey={todayDateKey}
              />
            );
          }
          const row = entry.row;
          return row.kind === "durable" ? (
            <TranscriptItem key={row.key} item={row.value} bufferedStreaming />
          ) : (
            <div
              key={row.key}
              data-conversation-projection={conversationProjectionKey(row.projection)}
            >
              {row.value}
            </div>
          );
        })}
      </div>
      <StarterPrompts />
    </section>
  );
}
