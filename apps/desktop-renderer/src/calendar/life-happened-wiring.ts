import type { DesktopCoachClientProvider } from "../coach-client";
import { applyPlanChange, previewPlanChange } from "../chat/plan-change-rpc";
import type { useEnduragentStore } from "../state/store";
import type { PlanCalendarRead } from "./grid";
import { createLifeHappenedController } from "./life-happened-controller";

export function startLifeHappened(
  store: typeof useEnduragentStore,
  clients: DesktopCoachClientProvider,
  refreshCalendar: () => Promise<void>,
): { readonly observe: (read: PlanCalendarRead) => void; readonly dispose: () => void } {
  const controller = createLifeHappenedController({
    call: async (request) => (await clients.getClient()).call("plan.calendar", request),
    preview: (request) => previewPlanChange(clients, request),
    apply: (request) => applyPlanChange(clients, request),
    readCalendar: () => {
      const calendar = store.getState().calendar;
      return calendar.kind === "ready" ? calendar.read : null;
    },
    readLibrary: () => store.getState().planLibrary.value,
    newCommandId: () => globalThis.crypto.randomUUID(),
    refresh: async () => {
      await Promise.all([refreshCalendar(), store.getState().planLibraryActions?.refresh()]);
    },
    publish: (next) => store.getState().setLifeHappened(next),
  });
  store.getState().bindLifeHappenedActions({
    open: (surface) => controller.open(surface),
    close: () => controller.close(),
    tap: (option) => void controller.tap(option),
    keepEasy: () => void controller.keepEasy(),
    feelBetter: () => void controller.feelBetter(),
    approve: () => void controller.approve(),
    notNow: () => void controller.notNow(),
  });
  return {
    observe: (read) => controller.observe(read),
    dispose: () => store.getState().bindLifeHappenedActions(null),
  };
}
