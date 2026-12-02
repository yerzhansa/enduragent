import type {
  PlanCalendarRideDecision,
  PlanCalendarRideExpected,
  PlanCalendarRideMatch,
  PlanCalendarRpcResult,
} from "@enduragent/coach-contract";
import { reviewRange, rideDecides, selectedRide, type ActivityReviewRead } from "./rides";

export type ReviewChoices = "closed" | "open" | "other-day";

export type ReviewSaving = "idle" | "saving" | "failed" | "refused";

export type ActivityReviewState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly read: ActivityReviewRead;
      readonly selectedId: string | null;
      readonly refresh: "idle" | "refreshing" | "failed";
      readonly choices: ReviewChoices;
      readonly saving: ReviewSaving;
    };

export const ACTIVITY_REVIEW_START: ActivityReviewState = Object.freeze({ kind: "loading" });

export interface ActivityReviewController {
  open(activityId?: string | null): Promise<void>;
  refresh(): Promise<void>;
  select(activityId: string): void;
  change(): void;
  otherDay(): void;
  closeChoices(): void;
  decide(decision: PlanCalendarRideDecision): Promise<void>;
}

export interface ActivityReviewControllerDeps {
  read(range: {
    readonly startDateKey: number;
    readonly endDateKey: number;
  }): Promise<PlanCalendarRpcResult>;
  decide(request: {
    readonly planId: string;
    readonly activityId: string;
    readonly expected: PlanCalendarRideExpected;
    readonly decision: PlanCalendarRideDecision;
  }): Promise<PlanCalendarRpcResult>;
  localTodayDateKey(): number;
  publish(state: ActivityReviewState): void;
}

function expectedOf(match: PlanCalendarRideMatch): PlanCalendarRideExpected {
  return match.kind === "none"
    ? { kind: "none" }
    : { kind: match.kind, planWorkoutId: match.planWorkoutId };
}

export function createActivityReviewController(
  deps: ActivityReviewControllerDeps,
): ActivityReviewController {
  let state: ActivityReviewState = ACTIVITY_REVIEW_START;
  let generation = 0;
  let deciding = false;

  const publish = (next: ActivityReviewState): void => {
    state = next;
    deps.publish(next);
  };

  const update = (
    patch: Partial<Pick<Extract<ActivityReviewState, { kind: "ready" }>, "choices" | "saving">>,
  ): void => {
    if (state.kind === "ready") publish({ ...state, ...patch });
  };

  const choose = (choices: ReviewChoices): void => {
    if (!deciding) update({ choices, saving: "idle" });
  };

  const load = async (open: boolean, target: string | null = null): Promise<void> => {
    generation += 1;
    const mine = generation;
    const before = state;
    const reset = open && !deciding;
    const opened = reset ? target : null;
    if (
      before.kind === "ready" &&
      (opened === null || before.read.rides.some((ride) => ride.activityId === opened))
    ) {
      publish({
        ...before,
        refresh: "refreshing",
        ...(reset ? { selectedId: opened, choices: "closed", saving: "idle" } : {}),
      });
    } else publish({ kind: "loading" });
    let result: PlanCalendarRpcResult | null;
    try {
      result = await deps.read(reviewRange(deps.localTodayDateKey()));
    } catch {
      result = null;
    }
    if (mine !== generation) return;
    const current = state;
    if (result?.status !== "rides") {
      publish(
        current.kind === "ready" ? { ...current, refresh: "failed" } : { kind: "unavailable" },
      );
      return;
    }
    if (current.kind !== "ready") {
      publish({
        kind: "ready",
        read: result,
        selectedId: opened,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      });
      return;
    }
    const shown = selectedRide(current.read, current.selectedId)?.activityId ?? null;
    const selectedId = reset ? opened : (selectedRide(result, shown)?.activityId ?? null);
    const same = selectedId === shown;
    publish({
      kind: "ready",
      read: result,
      selectedId,
      refresh: "idle",
      choices: same ? current.choices : "closed",
      saving: same || deciding ? current.saving : "idle",
    });
  };

  return {
    open: (activityId = null) => load(true, activityId),
    refresh: () => load(false),
    select(activityId) {
      if (state.kind !== "ready" || deciding) return;
      publish({ ...state, selectedId: activityId, choices: "closed", saving: "idle" });
    },
    change: () => choose("open"),
    otherDay: () => choose("other-day"),
    closeChoices: () => choose("closed"),
    async decide(decision) {
      if (state.kind !== "ready" || deciding) return;
      const ride = selectedRide(state.read, state.selectedId);
      if (ride === null || ride.plan === null || !rideDecides(ride)) return;
      const planId = ride.plan.planId;
      if (
        decision.kind === "confirm" &&
        ride.match.kind === "confirmed" &&
        ride.match.planWorkoutId === decision.planWorkoutId
      ) {
        update({ choices: "closed" });
        return;
      }
      publish({ ...state, selectedId: ride.activityId, saving: "saving" });
      deciding = true;
      let result: PlanCalendarRpcResult;
      try {
        result = await deps.decide({
          planId,
          activityId: ride.activityId,
          expected: expectedOf(ride.match),
          decision,
        });
      } catch {
        deciding = false;
        update({ saving: "failed" });
        return;
      }
      deciding = false;
      if (result.status === "ride") {
        const current = state;
        if (current.kind === "ready") {
          publish({
            ...current,
            read: {
              ...current.read,
              rides: current.read.rides.map((entry) =>
                entry.activityId === result.ride.activityId ? result.ride : entry,
              ),
            },
            choices: "closed",
            saving: "idle",
          });
        }
      } else {
        update({ saving: result.status === "refused" ? "refused" : "failed" });
      }
      await load(false);
    },
  };
}
