import type { ListPlansResult, PlanChangeModel } from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createChatController } from "../src/chat/controller";
import { EMPTY_CHAT_SURFACE, type PlanChangeSurfaceState } from "../src/state/chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { ConversationTimeline } from "../src/ui/chat/ConversationTimeline";
import { renderLocalized as render } from "./language-harness";

const ERASED_AT = Date.UTC(1998, 8, 20, 12);

const active: NonNullable<ListPlansResult["active"]> = {
  supportingEventCandidates: [],
  planId: "active-change",
  version: 7,
  name: "Build steady power",
  start: "1998-09-07",
  end: "1998-10-04",
  weeks: 4,
  status: "active",
  closeReason: null,
  closedAt: null,
  activatedAt: "1998-09-07",
  todayChoice: null,
  calendar: { status: "pending", window: null, currentThrough: null, error: null },
  creationId: null,
};

function ulidAt(occurredAtMs: number, suffix: string): string {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let remaining = occurredAtMs;
  let time = "";
  for (let index = 0; index < 10; index += 1) {
    time = alphabet[remaining % 32]! + time;
    remaining = Math.floor(remaining / 32);
  }
  return `${time}${suffix.padStart(16, "0")}`;
}

function change(patch: Partial<PlanChangeModel>): PlanChangeModel {
  const workout = {
    id: "workout-one",
    name: "Endurance ride",
    kind: "endurance" as const,
    date: "1998-09-23",
    minutes: 60,
    pinned: false,
    guidance: "Ride comfortably",
    power: null,
  };
  return {
    changeId: ulidAt(ERASED_AT - 60_000, "1"),
    planId: active.planId,
    baseRevisionNumber: 1,
    status: "applied",
    title: "Limit Wednesday training",
    intent: { kind: "weekday-duration", day: 3, minutes: 30 },
    diff: [{ workoutId: workout.id, before: workout, after: { ...workout, minutes: 30 } }],
    totals: {
      before: { plan: 1234, weeks: [{ number: 1, minutes: 321 }] },
      after: { plan: 1204, weeks: [{ number: 1, minutes: 291 }] },
    },
    supersedes: null,
    supersededBy: null,
    resultRevisionNumber: 2,
    undo: null,
    confidence: "Confirmed schedule limits",
    premises: [],
    ...patch,
  };
}

function library(changes: PlanChangeModel[], erasedBeforeMs: number | undefined): ListPlansResult {
  return {
    calendarConnected: false,
    legacy: null,
    active,
    creation: null,
    closed: [],
    pendingChangeCheck: null,
    changesPaused: null,
    changes,
    ...(erasedBeforeMs === undefined ? {} : { conversationErasedBeforeMs: erasedBeforeMs }),
  } as ListPlansResult;
}

const surface: PlanChangeSurfaceState = {
  open: true,
  textRouting: true,
  planId: active.planId,
  busy: false,
  error: null,
  notice: "Change cancelled. Training is unchanged; the preview remains in history.",
  focusRequest: { target: "change", revision: 3 },
};

beforeEach(() => {
  useEnduragentStore.setState({
    activeView: "chat",
    chat: EMPTY_CHAT_SURFACE,
    planChange: surface,
    planLibrary: { status: "ready", value: library([], undefined) },
    planLibraryActions: null,
    calendarActions: null,
  });
});

function renderTimeline(): void {
  render(
    <ConversationTimeline
      onDecisionEditorOpenChange={() => {}}
      onPlanChangeEditorOpenChange={() => {}}
    />,
  );
}

function projection(changeId: string): Element | null {
  return document.querySelector(`[data-conversation-projection="plan-change:${changeId}"]`);
}

describe("Delete history and Plan Change cards", () => {
  it("drops Plan Change history cards and their Undo from the Coach once their conversation is erased", () => {
    const erasedApplied = change({
      changeId: ulidAt(ERASED_AT - 120_000, "1"),
      title: "Erased applied change",
      undo: { eligible: true },
    });
    const erasedCancelled = change({
      changeId: ulidAt(ERASED_AT - 60_000, "2"),
      title: "Erased cancelled change",
      status: "cancelled",
      resultRevisionNumber: null,
    });
    const later = change({
      changeId: ulidAt(ERASED_AT + 60_000, "3"),
      title: "Change after the erase",
      undo: { eligible: false, reason: "not-newest" },
    });
    act(() =>
      useEnduragentStore.setState({
        planLibrary: {
          status: "ready",
          value: library([erasedApplied, erasedCancelled, later], ERASED_AT),
        },
      }),
    );
    renderTimeline();
    const log = screen.getByRole("log");

    expect(projection(erasedApplied.changeId)).toBeNull();
    expect(projection(erasedCancelled.changeId)).toBeNull();
    expect(within(log).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(
      projection(later.changeId),
      "a Change made after Delete history is new conversation",
    ).not.toBeNull();
  });

  it("keeps a pending Plan Change from before the erase, because it still needs an answer", () => {
    const pending = change({
      changeId: ulidAt(ERASED_AT - 60_000, "4"),
      title: "Pending change",
      status: "pending",
      resultRevisionNumber: null,
    });
    act(() =>
      useEnduragentStore.setState({
        planLibrary: { status: "ready", value: library([pending], ERASED_AT) },
      }),
    );
    renderTimeline();

    expect(projection(pending.changeId)).not.toBeNull();
  });

  it("clears the stale Plan Change notice and rereads the Plan library after Delete history", async () => {
    const refreshPlanLibrary = vi.fn(async () => {});
    const call = vi.fn(async () => ({
      schemaVersion: 1,
      status: "page",
      items: [],
      reachedStart: true,
      reachedEnd: true,
    }));
    const client = { call } as never;
    const controller = createChatController({
      clients: {
        getClient: vi.fn(async () => client),
        reconnect: vi.fn(async () => client),
        onConnectionOpen: () => () => {},
        close: vi.fn(async () => {}),
      },
      view: { render: vi.fn() },
      refreshTrainingContext: async () => {},
      refreshSpend: async () => {},
      readPlanLibrary: () => useEnduragentStore.getState().planLibrary.value,
      readPlanChange: () => useEnduragentStore.getState().planChange,
      publishPlanChange: (planChange) => useEnduragentStore.setState({ planChange }),
      refreshPlanLibrary,
      readTimelinePage: async () => ({
        schemaVersion: 1,
        status: "page",
        items: [],
        reachedStart: true,
        reachedEnd: true,
      }),
    });

    await controller.historyErased();

    expect(refreshPlanLibrary).toHaveBeenCalled();
    expect(useEnduragentStore.getState().planChange).toMatchObject({
      notice: null,
      error: null,
      open: false,
      textRouting: false,
      focusRequest: null,
    });
    controller.dispose();
  });
});
