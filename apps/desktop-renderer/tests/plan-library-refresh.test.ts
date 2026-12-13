import type { ListPlansResult, PlanCreationCardModel } from "@enduragent/coach-contract";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPlanController } from "../src/plan/controller";
import { subscribePlanLibraryRefresh } from "../src/plan/library-refresh";
import { useEnduragentStore } from "../src/state/store";
import { planCreationCard } from "./plan-creation-fixtures";

const creation: PlanCreationCardModel = planCreationCard("goal");
const active: NonNullable<ListPlansResult["active"]> = {
  supportingEventCandidates: [],
  planId: "active-library",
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
  calendar: { status: "pending", window: null, currentThrough: null, error: null },
  creationId: null,
};
const closed: ListPlansResult["closed"] = [
  {
    ...active,
    planId: "closed-recent",
    name: "Summer fitness",
    status: "closed",
    closedAt: "1998-09-06",
    closeReason: "completed",
  },
];

function library(overrides: Partial<ListPlansResult> = {}): ListPlansResult {
  return {
    calendarConnected: false,
    legacy: null,
    creation,
    active,
    closed,
    pendingChangeCheck: null,
    changesPaused: null,
    changes: [],
    decided: [],
    ...overrides,
  };
}

function controllerFor(listPlans: () => Promise<ListPlansResult>) {
  const store = useEnduragentStore;
  return createPlanController({
    listPlans,
    read: async () => ({
      schemaVersion: 1,
      status: "no-plan",
      asOfDateKey: 19980907,
      plan: null,
    }),
    renderLibrary: (next) => store.getState().setPlanLibrary(next),
    render: (next) => store.getState().setPlanSurface(next),
  });
}

function watchRefresh() {
  const refresh = vi.fn(async () => undefined);
  const unsubscribe = subscribePlanLibraryRefresh({
    refresh,
    start: vi.fn(async () => undefined),
    dispose: vi.fn(),
  });
  return { refresh, unsubscribe };
}

beforeEach(() => {
  useEnduragentStore.setState({
    activeView: "chat",
    planLibrary: { status: "loading", value: null },
    planLibraryActions: null,
  });
});

describe("Plan library refresh when a page opens", () => {
  it("refreshes the library when Chat or the Calendar opens, and not for Settings or Activity review", () => {
    useEnduragentStore.setState({ activeView: "settings" });
    const { refresh, unsubscribe } = watchRefresh();
    try {
      useEnduragentStore.getState().setActiveView("activity-review");
      useEnduragentStore.getState().setActiveView("settings");
      expect(refresh).not.toHaveBeenCalled();

      useEnduragentStore.getState().setActiveView("calendar");
      expect(refresh).toHaveBeenCalledExactlyOnceWith(true);

      useEnduragentStore.getState().setActiveView("chat");
      expect(refresh).toHaveBeenCalledTimes(2);
      expect(refresh).toHaveBeenLastCalledWith(true);

      useEnduragentStore.getState().setActiveView("chat");
      useEnduragentStore.getState().setActiveView("activity-review");
      expect(refresh).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });

  it("never polls the library, even while its calendar work is pending", async () => {
    vi.useFakeTimers();
    useEnduragentStore.setState({
      activeView: "calendar",
      planLibrary: { status: "ready", value: library() },
    });
    const { refresh, unsubscribe } = watchRefresh();
    try {
      await vi.advanceTimersByTimeAsync(120_000);
      expect(refresh).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it("queues a fresh library read when the Calendar opens during an earlier read", async () => {
    const store = useEnduragentStore;
    store.setState({ activeView: "settings" });
    let finishRead: (value: ListPlansResult) => void = () => undefined;
    const initial = new Promise<ListPlansResult>((resolve) => {
      finishRead = resolve;
    });
    const listPlans = vi
      .fn<() => Promise<ListPlansResult>>()
      .mockReturnValueOnce(initial)
      .mockResolvedValue(library({ creation: null, active: null }));
    const controller = controllerFor(listPlans);
    const unsubscribe = subscribePlanLibraryRefresh(controller);
    try {
      const started = controller.start();
      store.getState().setActiveView("calendar");
      finishRead(library({ creation: null }));
      await started;
      await vi.waitFor(() => expect(listPlans).toHaveBeenCalledTimes(2));
      expect(store.getState().planLibrary.value?.active).toBeNull();
    } finally {
      unsubscribe();
      controller.dispose();
    }
  });
});
