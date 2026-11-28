import type { PlanCalendarRpcParams, PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { readWeekDelivery, saveWeekDelivery, weekDeliveryStep } from "@enduragent/engine/calendar";
import {
  createPlanCalendarMirrorRepository,
  createPlanReconciliationRepository,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import { ftpOwner, serially, type OneFtpDeps } from "./one-ftp.js";
import { recordAcceptedFtp } from "./one-ftp-store.js";
import { releaseReplacedPlans } from "./plan-calendar-replace.js";
import {
  readPlanStartChoice,
  savePlanStartOutcome,
  setPlanStartFtp,
  startFtpBlock,
  type PlanStartFtpChoice,
  type PlanStartFtpOutcome,
  type PlanStartFtpStep,
} from "./plan-start-ftp.js";

type ApproveRequest = Extract<PlanCalendarRpcParams, { action: "approve-weeks" }>;
type SetStep = Exclude<PlanStartFtpStep, { kind: "failed" }>;

interface StartFtp {
  readonly choice: PlanStartFtpChoice;
  readonly step: SetStep | null;
}

export interface PlanCalendarApproveDeps {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly todayDateKey: () => number;
  readonly now: () => number;
  readonly identity: { readonly newUlid: () => string };
  readonly calendarConnected: () => boolean;
  readonly changed: () => Promise<void>;
  readonly refreshFtp?: () => Promise<void>;
  readonly logger?: { warn(event: string): void };
  readonly ftp: OneFtpDeps;
}

const FTP_SYNC_WAIT_MS = 20_000;

async function deliveryStep(deps: PlanCalendarApproveDeps, request: ApproveRequest) {
  const active = await deps.store.get(
    "SELECT plan_id FROM planning_plan WHERE plan_id=? AND status='active'",
    [request.planId],
  );
  const plans = createLegacyPlanRepository(deps.store);
  const plan = active === undefined ? undefined : await plans.read(request.planId);
  if (plan === undefined || plan.status !== "active") {
    return { status: "refused", reason: "no-active-plan" } as const;
  }
  const todayDateKey = deps.todayDateKey();
  const delivery = await readWeekDelivery(createPlanCalendarMirrorRepository(deps.store), plan.id);
  const result = weekDeliveryStep(
    plan,
    delivery,
    request.scope.kind === "first-weeks"
      ? { type: "first-approve", todayDateKey }
      : { type: "approve-week", week: request.scope.week, todayDateKey },
  );
  if (result.kind === "refused") return { status: "refused", reason: result.reason } as const;
  return { status: "step", plan, state: result.state, todayDateKey } as const;
}

async function recordStart(
  deps: PlanCalendarApproveDeps,
  planId: string,
  start: StartFtp,
): Promise<void> {
  const outcome: PlanStartFtpOutcome =
    start.step === null
      ? { kind: "by-feel" }
      : start.step.kind === "written"
        ? { kind: "written", watts: start.choice.watts }
        : { kind: "icu-has", watts: start.step.watts };
  if (start.step?.kind === "written") {
    const recordAthlete = start.step.settings.record.athlete_id;
    const athleteId =
      typeof recordAthlete === "string" && recordAthlete.length > 0
        ? recordAthlete
        : await ftpOwner(deps.store, deps.ftp.athleteId());
    if (athleteId !== null) {
      await recordAcceptedFtp(deps.store, {
        id: deps.ftp.newId(),
        athleteId,
        watts: start.choice.watts,
        previousWatts: null,
        basis: start.choice.basis,
        icuUpdatedMs: start.step.settings.updatedMs,
        writtenAtMs: deps.now(),
      });
    }
  }
  await savePlanStartOutcome(deps.store, planId, outcome, deps.now());
}

async function approveInTransaction(
  deps: PlanCalendarApproveDeps,
  request: ApproveRequest,
  start: StartFtp | null,
): Promise<PlanCalendarRpcResult> {
  return deps.store.transaction(async () => {
    const step = await deliveryStep(deps, request);
    if (step.status === "refused") return step;
    const { plan, state, todayDateKey } = step;
    await saveWeekDelivery(
      createPlanCalendarMirrorRepository(deps.store),
      plan.id,
      state,
      deps.now(),
    );
    if (state.kind !== "approved") {
      return { status: "refused", reason: "not-approved-yet" } as const;
    }
    if (request.scope.kind === "first-weeks") {
      await releaseReplacedPlans(deps.store, {
        planId: plan.id,
        todayDateKey,
        nowMs: deps.now(),
        newId: () => deps.identity.newUlid(),
        ticked: request.ticked ?? [],
      });
    }
    if (start !== null) await recordStart(deps, plan.id, start);
    await createPlanReconciliationRepository(deps.store).reopenFailedCleanups(deps.now());
    const weeks =
      request.scope.kind === "first-weeks" ? [...state.firstSetWeeks] : [request.scope.week];
    if (start === null || start.step === null) return { status: "approved", weeks } as const;
    const icuWatts = start.step.kind === "written" ? start.choice.watts : start.step.watts;
    return { status: "approved", weeks, startFtp: startFtpBlock(start.choice, icuWatts) } as const;
  });
}

async function syncThenSend(deps: PlanCalendarApproveDeps): Promise<void> {
  const refresh = deps.refreshFtp;
  if (refresh !== undefined) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      refresh().catch(() => deps.logger?.warn("plan_start_ftp_sync_failed")),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FTP_SYNC_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
  }
  await deps.changed();
}

async function approve(
  deps: PlanCalendarApproveDeps,
  request: ApproveRequest,
  start: StartFtp | null,
): Promise<PlanCalendarRpcResult> {
  const approved = await approveInTransaction(deps, request, start);
  if (approved.status === "approved") {
    void (start !== null && start.step !== null ? syncThenSend(deps) : deps.changed());
  }
  return approved;
}

export async function approveWeeks(
  deps: PlanCalendarApproveDeps,
  request: ApproveRequest,
): Promise<PlanCalendarRpcResult> {
  if (request.scope.kind !== "first-weeks") return approve(deps, request, null);
  return serially(deps.store, async () => {
    const gate = await deliveryStep(deps, request);
    if (gate.status === "refused") return gate;
    const choice = await readPlanStartChoice(deps.store, request.planId);
    if (choice === null) return approve(deps, request, null);
    if (request.ftp === "skip") return approve(deps, request, { choice, step: null });
    if (!deps.calendarConnected()) return { status: "ftp-not-set", cause: "signed-out" } as const;
    const step = await setPlanStartFtp(deps.ftp.icu, choice.watts);
    if (step.kind === "failed") return { status: "ftp-not-set", cause: step.cause } as const;
    return approve(deps, request, { choice, step });
  });
}
