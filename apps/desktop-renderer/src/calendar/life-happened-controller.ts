import type {
  LifeHappenedTap,
  ListPlansResult,
  PlanCalendarRpcParams,
  PlanCalendarRpcResult,
  PlanChangeApplyRpcParams,
  PlanChangeApplyRpcResult,
  PlanChangeModel,
  PlanChangePreviewResult,
  PlanChangePreviewRpcParams,
} from "@enduragent/coach-contract";
import type { PlanCalendarRead } from "./grid";
import { bannerConfirm, civilDate, todayConfirm } from "./life-happened";

export type LifeHappenedSurface = "none" | "today" | "banner";
export type LifeHappenedError = "failed" | "changed";

export interface LifeHappenedState {
  readonly open: LifeHappenedSurface;
  readonly busy: boolean;
  readonly error: LifeHappenedError | null;
}

export const LIFE_HAPPENED_START: LifeHappenedState = Object.freeze({
  open: "none",
  busy: false,
  error: null,
});

type CalendarRequest = Extract<
  PlanCalendarRpcParams,
  { action: "life-happened" | "approve-change" }
>;

export interface LifeHappenedControllerDeps {
  call(request: CalendarRequest): Promise<PlanCalendarRpcResult>;
  preview(request: PlanChangePreviewRpcParams): Promise<PlanChangePreviewResult>;
  apply(request: PlanChangeApplyRpcParams): Promise<PlanChangeApplyRpcResult>;
  readCalendar(): PlanCalendarRead | null;
  readLibrary(): ListPlansResult | null;
  newCommandId(): string;
  refresh(): Promise<void>;
  publish(next: LifeHappenedState): void;
}

export interface LifeHappenedController {
  open(surface: "today" | "banner"): void;
  close(): void;
  observe(read: PlanCalendarRead): void;
  tap(option: LifeHappenedTap): Promise<void>;
  keepEasy(): Promise<void>;
  feelBetter(): Promise<void>;
  approve(): Promise<void>;
  notNow(): Promise<void>;
}

export function createLifeHappenedController(
  deps: LifeHappenedControllerDeps,
): LifeHappenedController {
  let state = LIFE_HAPPENED_START;
  const patch = (next: Partial<LifeHappenedState>): void => {
    state = { ...state, ...next };
    deps.publish(state);
  };

  const plan = () => deps.readCalendar()?.plan ?? null;

  const run = async (
    work: () => Promise<LifeHappenedError | null>,
    after: Partial<LifeHappenedState> = {},
  ): Promise<void> => {
    if (state.busy) return;
    const surface = state.open;
    patch({ busy: true, error: null });
    let error: LifeHappenedError | null;
    try {
      error = await work();
    } catch {
      error = "failed";
    }
    try {
      await deps.refresh();
    } catch {
      error ??= "failed";
    }
    if (state.open !== surface) patch({ busy: false });
    else patch(error === null ? { busy: false, error, ...after } : { busy: false, error });
  };

  const confirmOpen = (): PlanChangeModel | null => {
    const read = deps.readCalendar();
    const library = deps.readLibrary();
    const confirm =
      state.open === "banner" ? bannerConfirm(read, library) : todayConfirm(read, library);
    return confirm?.change ?? null;
  };

  return {
    open(surface) {
      if (state.open !== surface) patch({ open: surface, error: null });
    },
    close() {
      if (state.open !== "none" || state.error !== null) patch({ open: "none", error: null });
    },
    observe(read) {
      const gone =
        (state.open === "today" && read.plan?.lifeHappened == null) ||
        (state.open === "banner" && read.plan?.keepingEasy == null);
      if (gone && !state.busy) patch({ open: "none", error: null });
    },
    async tap(option) {
      const current = plan();
      const view = current?.lifeHappened;
      if (current == null || view == null) return;
      await run(async () => {
        const result = await deps.call({
          action: "life-happened",
          planId: current.planId,
          expectedVersion: current.version,
          workoutId: view.workoutId,
          option,
        });
        if (result.status === "refused" && result.reason === "plan-change-refused") return "failed";
        return result.status === "life-happened-applied" ||
          result.status === "life-happened-confirm"
          ? null
          : "changed";
      });
    },
    async keepEasy() {
      const current = plan();
      const offer = current?.lifeHappened?.applied?.keepEasyOffer;
      if (current == null || offer == null) return;
      await run(async () => {
        const result = await deps.preview({
          commandId: deps.newCommandId(),
          planId: current.planId,
          expectedVersion: current.version,
          intent: {
            kind: "no-hard-training",
            start: civilDate(offer.startDateKey),
            end: civilDate(offer.endDateKey),
          },
        });
        return result.status === "previewed" ? null : "changed";
      });
    },
    async feelBetter() {
      const read = deps.readCalendar();
      const current = read?.plan;
      const easy = current?.keepingEasy;
      if (state.busy || read == null || current == null || easy == null) return;
      patch({ open: "banner", error: null });
      if (easy.pendingChangeId !== null) return;
      await run(async () => {
        const result = await deps.preview({
          commandId: deps.newCommandId(),
          planId: current.planId,
          expectedVersion: current.version,
          intent: {
            kind: "end-no-hard-training",
            changeId: easy.changeId,
            end: civilDate(read.todayDateKey),
          },
        });
        return result.status === "previewed" ? null : "changed";
      });
    },
    async approve() {
      const current = plan();
      const change = confirmOpen();
      if (current == null || change === null) return;
      const tap = change.intent.kind === "life-happened";
      await run(
        async () => {
          if (tap) {
            const result = await deps.call({
              action: "approve-change",
              planId: current.planId,
              changeId: change.changeId,
              expectedVersion: current.version,
              choice: "replace-edits",
              shown: change.diff.flatMap(({ keptEdit }) =>
                keptEdit === undefined
                  ? []
                  : [{ planWorkoutId: keptEdit.planWorkoutId, basis: keptEdit.basis }],
              ),
            });
            return result.status === "change-approved" ? null : "changed";
          }
          const result = await deps.apply({
            commandId: deps.newCommandId(),
            planId: current.planId,
            changeId: change.changeId,
            expectedVersion: current.version,
            decision: "apply",
          });
          return result.status === "applied" ? null : "changed";
        },
        tap ? {} : { open: "none" },
      );
    },
    async notNow() {
      const current = plan();
      const change = confirmOpen();
      if (current == null || change === null) return;
      await run(
        async () => {
          const result = await deps.apply({
            commandId: deps.newCommandId(),
            planId: current.planId,
            changeId: change.changeId,
            expectedVersion: current.version,
            decision: "cancel",
          });
          return result.status === "cancelled" ? null : "changed";
        },
        state.open === "banner" ? { open: "none" } : {},
      );
    },
  };
}
