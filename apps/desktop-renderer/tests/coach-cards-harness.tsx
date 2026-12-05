import type { TimelinePageItem } from "@enduragent/coach-contract";
import { act } from "@testing-library/react";
import { vi } from "vitest";
import type { ChatViewControls } from "../src/chat/controller-helpers";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import type { CoachCardActions } from "../src/state/coach-card-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_CHAT_STATE } from "../src/turn-state";
import { ConversationTimeline } from "../src/ui/chat/ConversationTimeline";
import { renderLocalized } from "./language-harness";

export interface ItemTime {
  readonly localDay?: string;
  readonly recordedAt?: string;
}

export function cardItem(
  seq: number,
  cardId: string,
  card: Record<string, unknown>,
  at: ItemTime = {},
): TimelinePageItem {
  return {
    seq,
    localDay: at.localDay ?? "1998-03-12",
    entry: {
      kind: "card",
      recordedAt: at.recordedAt ?? `1998-03-12T0${seq}:00:00.000Z`,
      cardId,
      card,
    },
  };
}

export function resolvedItem(
  seq: number,
  cardId: string,
  resolution: Record<string, unknown>,
  at: ItemTime = {},
): TimelinePageItem {
  return {
    seq,
    localDay: at.localDay ?? "1998-03-12",
    entry: {
      kind: "card-resolved",
      recordedAt: at.recordedAt ?? `1998-03-12T0${seq}:00:00.000Z`,
      cardId,
      resolution,
    },
  };
}

export function publishTimeline(items: readonly TimelinePageItem[]): void {
  const adapter = createChatViewAdapter({
    publish: (next) => useEnduragentStore.getState().setChatSurface(next),
  });
  const controls: ChatViewControls = {
    workBlocked: false,
    hydration: {
      status: "ready",
      hasEarlier: false,
      hasLater: false,
      revision: 1,
      change: "initial",
      items,
    },
  };
  act(() => adapter.view.render(EMPTY_CHAT_STATE, controls));
}

export function stubCardActions() {
  return {
    answer: vi.fn<CoachCardActions["answer"]>(async () => true),
    notNow: vi.fn<CoachCardActions["notNow"]>(async () => true),
    openRide: vi.fn<CoachCardActions["openRide"]>(),
    askCoach: vi.fn<CoachCardActions["askCoach"]>(),
    openCalendarWeek: vi.fn<CoachCardActions["openCalendarWeek"]>(),
    signInAgain: vi.fn<CoachCardActions["signInAgain"]>(),
    syncNow: vi.fn<CoachCardActions["syncNow"]>(),
  } satisfies CoachCardActions;
}

export function renderTimeline() {
  return renderLocalized(
    <ConversationTimeline
      onDecisionEditorOpenChange={() => {}}
      onPlanCreationEditorOpenChange={() => {}}
      onPlanChangeEditorOpenChange={() => {}}
    />,
    "en-GB",
  );
}
