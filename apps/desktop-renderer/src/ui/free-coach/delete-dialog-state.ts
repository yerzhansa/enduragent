import { create } from "zustand";
import type { FreeCoachDeleteAnswer } from "../../free-coach/bridge";
import { freeCoachView } from "../../free-coach/view";
import type { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";

export type DeleteOrigin = "setup" | "privacy";
export type DeleteStep = "closed" | "confirm" | "running" | "failed" | "erased";
export type DeleteFocus = "entry" | "retry" | "result";

export interface DeleteDialog {
  readonly origin: DeleteOrigin | null;
  readonly step: DeleteStep;
  readonly google: boolean;
  readonly focus: DeleteFocus | null;
}

const CLOSED: DeleteDialog = Object.freeze({
  origin: null,
  step: "closed",
  google: false,
  focus: null,
});

export const useDeleteDialog = create<DeleteDialog>(() => CLOSED);

let stopWatching: (() => void) | null = null;

function stopWatch(): void {
  stopWatching?.();
  stopWatching = null;
}

export function deleteDialogOpen(dialog: DeleteDialog): boolean {
  return dialog.step === "confirm" || dialog.step === "running" || dialog.step === "failed";
}

export function openDeleteDialog(origin: DeleteOrigin): void {
  stopWatch();
  useDeleteDialog.setState({ origin, step: "confirm", google: false, focus: null });
}

export function closeDeleteDialog(): void {
  if (useDeleteDialog.getState().step === "running") return;
  useDeleteDialog.setState({ step: "closed", google: false, focus: "entry" });
}

export function consumeDeleteFocus(): void {
  if (useDeleteDialog.getState().focus !== null) useDeleteDialog.setState({ focus: null });
}

export function resetDeleteDialog(): void {
  stopWatch();
  useDeleteDialog.setState(CLOSED);
}

function settle(answer: FreeCoachDeleteAnswer | null): void {
  stopWatch();
  const { origin } = useDeleteDialog.getState();
  if (answer?.status === "erased") {
    useDeleteDialog.setState(
      origin === "privacy" ? { step: "erased", focus: "result" } : { ...CLOSED },
    );
    return;
  }
  if (answer?.status === "canceled") {
    useDeleteDialog.setState({ step: "closed", google: false, focus: "entry" });
    return;
  }
  useDeleteDialog.setState({ step: "failed", focus: "retry" });
  recordUsage({ name: "error_shown", properties: { where: "free-coach.failed" } });
}

export function beginDelete(store: typeof useEnduragentStore): void {
  const state = store.getState();
  const actions = state.freeCoachActions;
  const view = freeCoachView(state);
  if (actions === null || !deleteDialogOpen(useDeleteDialog.getState())) return;
  if (view.flows.running !== null || view.signIn !== null) return;
  const before = view.flows.delete;
  const { origin, step } = useDeleteDialog.getState();
  if (origin !== null && step === "confirm")
    recordUsage({ name: "account_delete_started", properties: { from: origin } });
  stopWatch();
  useDeleteDialog.setState({ step: "running", google: !view.keyStored, focus: null });
  stopWatching = store.subscribe((next) => {
    const phase = freeCoachView(next).erase?.phase;
    if (phase === "google-for-erase" || phase === "erase-with-code") {
      if (!useDeleteDialog.getState().google) useDeleteDialog.setState({ google: true });
    }
    const flows = next.freeCoachFlows;
    if (flows.running === "delete" || flows.delete === before) return;
    settle(flows.delete);
  });
  actions.deleteAccount();
  if (store.getState().freeCoachFlows.running !== "delete") settle(null);
}
