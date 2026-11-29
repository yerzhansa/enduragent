import {
  PLAN_START_FTP_SYNC_WAIT_MS,
  type PlanCalendarRpcParams,
  type PlanCalendarRpcResult,
  type PlanCalendarStartFtpFailure,
} from "@enduragent/coach-contract";
import { readWeekDelivery, saveWeekDelivery, weekDeliveryStep } from "@enduragent/engine/calendar";
import {
  createPlanCalendarMirrorRepository,
  createPlanReconciliationRepository,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import { ftpOwner, readOneFtp, serially, type OneFtpDeps } from "./one-ftp.js";
import type { IcuRideSettings } from "./one-ftp-icu.js";
import { recordAcceptedFtp } from "./one-ftp-store.js";
import { releaseReplacedPlans } from "./plan-calendar-replace.js";
import {
  readPlanStartChoice,
  readPlanStartRecord,
  savePlanStartRecord,
  setPlanStartFtp,
  startFtpBlock,
  triedToSet,
  type PlanStartFtpChoice,
  type PlanStartFtpOutcome,
  type PlanStartFtpStep,
} from "./plan-start-ftp.js";

type ApproveRequest = Extract<PlanCalendarRpcParams, { action: "approve-weeks" }>;

interface StartFtp {
  readonly choice: PlanStartFtpChoice;
  readonly outcome: PlanStartFtpOutcome;
  readonly syncFirst: boolean;
}

type Settled =
  | { readonly kind: "settled"; readonly outcome: PlanStartFtpOutcome; readonly syncFirst: boolean }
  | { readonly kind: "failed"; readonly cause: PlanCalendarStartFtpFailure };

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

async function recordWritten(
  deps: PlanCalendarApproveDeps,
  planId: string,
  choice: PlanStartFtpChoice,
  settings: IcuRideSettings,
): Promise<void> {
  const recordAthlete = settings.record.athlete_id;
  const athleteId =
    typeof recordAthlete === "string" && recordAthlete.length > 0
      ? recordAthlete
      : await ftpOwner(deps.store, deps.ftp.athleteId());
  await deps.store.transaction(async () => {
    const record = await readPlanStartRecord(deps.store, planId);
    if (record?.kind === "written" && record.watts === choice.watts) return;
    if (athleteId !== null) {
      await recordAcceptedFtp(deps.store, {
        id: deps.ftp.newId(),
        athleteId,
        watts: choice.watts,
        previousWatts: null,
        basis: choice.basis,
        icuUpdatedMs: settings.updatedMs,
        writtenAtMs: deps.now(),
      });
    }
    await savePlanStartRecord(
      deps.store,
      planId,
      { kind: "written", watts: choice.watts },
      deps.now(),
    );
  });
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
    if (start !== null) await savePlanStartRecord(deps.store, plan.id, start.outcome, deps.now());
    await createPlanReconciliationRepository(deps.store).reopenFailedCleanups(deps.now());
    const weeks =
      request.scope.kind === "first-weeks" ? [...state.firstSetWeeks] : [request.scope.week];
    if (start === null || start.outcome.kind === "by-feel") {
      return { status: "approved", weeks } as const;
    }
    const icuWatts = start.outcome.kind === "written" ? null : start.outcome.watts;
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
        timer = setTimeout(resolve, PLAN_START_FTP_SYNC_WAIT_MS);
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
    void (start?.syncFirst === true ? syncThenSend(deps) : deps.changed());
  }
  return approved;
}

async function settleStartFtp(
  deps: PlanCalendarApproveDeps,
  request: ApproveRequest,
  choice: PlanStartFtpChoice,
): Promise<Settled> {
  const stored = (await readOneFtp(deps.store, deps.ftp.athleteId())).current;
  const record = await readPlanStartRecord(deps.store, request.planId);
  const settled = (outcome: PlanStartFtpOutcome, syncFirst: boolean): Settled => ({
    kind: "settled",
    outcome,
    syncFirst,
  });
  const found = (watts: number): Settled =>
    record?.kind === "written" && record.watts === watts && watts === choice.watts
      ? settled({ kind: "written", watts }, false)
      : settled({ kind: "icu-has", watts }, watts !== stored?.watts);
  if (request.ftp === "skip") {
    return stored === null ? settled({ kind: "by-feel" }, false) : found(stored.watts);
  }
  const step: PlanStartFtpStep = deps.calendarConnected()
    ? await setPlanStartFtp(deps.ftp.icu, choice.watts, {
        made: triedToSet(record, choice),
        record: () =>
          savePlanStartRecord(
            deps.store,
            request.planId,
            { kind: "attempted", watts: choice.watts },
            deps.now(),
          ),
      })
    : { kind: "failed", cause: "signed-out" };
  switch (step.kind) {
    case "written":
      await recordWritten(deps, request.planId, choice, step.settings);
      return settled({ kind: "written", watts: choice.watts }, false);
    case "icu-has":
      return found(step.watts);
    case "failed":
      return stored === null ? step : found(stored.watts);
  }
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
    const settled = await settleStartFtp(deps, request, choice);
    if (settled.kind === "failed") return { status: "ftp-not-set", cause: settled.cause } as const;
    return approve(deps, request, {
      choice,
      outcome: settled.outcome,
      syncFirst: settled.syncFirst,
    });
  });
}
