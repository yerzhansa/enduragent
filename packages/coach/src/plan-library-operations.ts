import { z } from "zod";
import {
  ListPlansParamsSchema,
  ListPlansResultSchema,
  ReadPlanChangeParamsSchema,
  ReadPlanChangeResultSchema,
  PlanCloseRpcParamsSchema,
  PlanCloseResultSchema,
  PlanCreationDraftSchema,
  type LegacyPlanSummary,
  type ListPlansParams,
  type ListPlansResult,
  type PlanCalendarStatus,
  type PlanChangeEventSource,
  type PlanCloseRpcParams,
  type PlanCloseResult,
  type PlanCreationCardModel,
  type ReadPlanChangeParams,
  type ReadPlanChangeResult,
} from "@enduragent/coach-contract";
import {
  addCivilDays,
  createPlanChangeRepository,
  createPlanLifecycleRepository,
  createPlanReconciliationRepository,
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanCreationCommandStamp,
  type PlanCreationRepository,
  type PlanCreationSnapshot,
  type PlanReconciliationJobRecord,
  type PlanSummaryRecord,
} from "@enduragent/kernel/planning";
import {
  createCoachTimelineRepository,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import type { AuthoredIdentity } from "@enduragent/kernel-node/home";
import { dateText, planCalendarStatus, plansWaitingForApprove } from "./plan-calendar-status.js";
import { projectPendingChangeCheck } from "./plan-change-operations.js";
import {
  insideTransaction,
  readPlanChangesPaused,
  projectTodayChoice,
  readClosedPlanOccupiesToday,
} from "./plan-change-preview.js";
import { markKeptEdits } from "./plan-change-kept-edits.js";
import { createPlanChangeReader, decidedPlanChange } from "./plan-change-read.js";
import { projectPlanChanges } from "./plan-change-undo.js";
import { withReceipts } from "./plan-change-receipts.js";

export interface PlanLibraryOperations {
  "plan.list"(request: ListPlansParams): Promise<ListPlansResult>;
  "plan_change.read"(request: ReadPlanChangeParams): Promise<ReadPlanChangeResult>;
  "plan.close"(request: PlanCloseRpcParams): Promise<PlanCloseResult>;
}

async function readConversationErasedChangeIds(
  store: SqlStore & Pick<MigratorStore, "transaction">,
  planId: string,
): Promise<string[] | undefined> {
  const erasedBeforeMs = await createCoachTimelineRepository(store).readErasedBeforeMs();
  if (erasedBeforeMs === undefined) return undefined;
  const rows = await store.all(
    "SELECT id FROM plan_change WHERE plan_id=? AND terminal_at_ms < ? ORDER BY created_at_ms, id",
    [planId, erasedBeforeMs],
  );
  return rows.map((row) => z.string().parse(row.id));
}

export function createPlanLibraryOperations(input: {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly lightPlanList: boolean;
  readonly repository: PlanCreationRepository;
  readonly identity: Pick<AuthoredIdentity, "newUlid">;
  readonly crypto: Crypto;
  readonly eventSources: { read(): Promise<PlanChangeEventSource[]> };
  readonly calendarConnected: () => boolean;
  readonly intervalsConfigured: () => boolean;
  readonly legacyPlan: () => Promise<LegacyPlanSummary | null>;
  readonly todayDateKey: () => number;
  readonly timezone: () => string;
  readonly now: () => number;
  readonly stamp: (commandId: string, digest: string) => Promise<PlanCreationCommandStamp>;
  readonly digest: (value: unknown) => Promise<string>;
  readonly project: (snapshot: PlanCreationSnapshot) => Promise<PlanCreationCardModel>;
}): PlanLibraryOperations {
  const {
    calendarConnected,
    intervalsConfigured,
    legacyPlan,
    todayDateKey,
    timezone,
    now,
    stamp,
    digest,
    project,
  } = input;
  const plans = createPlanRepository(input.store);
  const readPlanChanges = createPlanChangeReader({ todayDateKey, timezone });
  const lifecycle = createPlanLifecycleRepository(input.store, {
    newId: () => input.identity.newUlid(),
  });
  const timestampDate = (value: number | null): string | null =>
    value === null ? null : new Date(value).toISOString().slice(0, 10);
  const summarizeCalendar = (
    job: PlanReconciliationJobRecord | undefined,
    waitingForApprove = false,
  ): PlanCalendarStatus =>
    planCalendarStatus({ job, connected: calendarConnected(), waitingForApprove });
  const summarizePlan = (plan: PlanSummaryRecord) => ({
    planId: plan.planId,
    version: plan.version,
    name: plan.name,
    start: dateText(plan.startDateKey),
    end: dateText(addCivilDays(plan.startDateKey, plan.totalWeeks * 7 - 1)),
    weeks: plan.totalWeeks,
    status: plan.status,
    closeReason: plan.closeReason,
    closedAt: timestampDate(plan.closedAtMs),
    activatedAt: timestampDate(plan.activatedAtMs),
    creationId: plan.creationId,
  });
  const supportingEventCandidates = async (planId: string, sources: PlanChangeEventSource[]) => {
    if (sources.length === 0) return [];
    const revision = await input.store.get(
      "SELECT snapshot_json FROM plan_revision WHERE plan_id=? ORDER BY revision_number DESC LIMIT 1",
      [planId],
    );
    const accepted = new Set(
      revision === undefined
        ? []
        : PlanCreationDraftSchema.parse(
            JSON.parse(z.string().parse(revision.snapshot_json)),
          ).supportingEvents.flatMap((event) =>
            event.source.kind === "synced" ? [event.source.providerId] : [],
          ),
    );
    return sources
      .filter((source) => !accepted.has(source.providerId))
      .map(({ providerId, name, date, category }) => ({
        providerId,
        name,
        date,
        category,
        sourceLabel: "Intervals.icu event",
      }));
  };
  const changesIn = (store: ReturnType<typeof insideTransaction>) =>
    createPlanChangeRepository(store, {
      newId: () => input.identity.newUlid(),
      sha256: async (text) => {
        const digest = await input.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("");
      },
    });
  const changesOf = async (
    store: ReturnType<typeof insideTransaction>,
    planId: string | null,
  ): Promise<Pick<ListPlansResult, "decided"> & { readonly changes: readonly unknown[] }> => {
    if (input.lightPlanList) {
      const listed = planId === null ? [] : await readPlanChanges(store, changesIn(store), planId);
      return {
        changes: listed.filter(({ status }) => status === "pending"),
        decided: listed.flatMap((change) =>
          "changedWorkouts" in change ? [decidedPlanChange(change)] : [],
        ),
      };
    }
    if (planId === null) return { changes: [] };
    const day = { todayDateKey: todayDateKey(), timezone: timezone() };
    const changes = await projectPlanChanges({
      repository: changesIn(store),
      store,
      planId,
      ...day,
    });
    return { changes: withReceipts(await markKeptEdits(store, planId, changes), day) };
  };
  return {
    async "plan.list"(request) {
      ListPlansParamsSchema.parse(request);
      const legacy = await legacyPlan();
      const sources = intervalsConfigured() ? await input.eventSources.read() : [];
      return input.store.transaction(async () => {
        const transactionStore = insideTransaction(input.store);
        await createPlanLifecycleRepository(transactionStore, {
          newId: () => input.identity.newUlid(),
        }).completeExpired({ todayDateKey: todayDateKey(), nowMs: now() });
        const creation = await input.repository.readUnfinished();
        const records = await plans.listPlans();
        const reconciliation = createPlanReconciliationRepository(transactionStore);
        const jobs = new Map(
          (await reconciliation.readLatestJobsForLibrary()).map((job) => [
            `${job.planId}:${job.kind}`,
            job,
          ]),
        );
        const barrier = await reconciliation.readCleanupBarrier();
        const holding = barrier?.status !== "verified" ? barrier : undefined;
        const waiting = await plansWaitingForApprove(transactionStore);
        const summaries = records.map((plan) => ({
          ...summarizePlan(plan),
          calendar: summarizeCalendar(
            (plan.status === "active" ? holding : undefined) ??
              jobs.get(`${plan.planId}:${plan.status === "active" ? "mirror" : "cleanup"}`),
            waiting.has(plan.planId),
          ),
        }));
        const active = summaries.find((plan) => plan.status === "active") ?? null;
        const choiceDateKey = todayDateKey();
        const activeRevision =
          active === null
            ? undefined
            : await transactionStore.get(
                `SELECT revision.snapshot_json FROM planning_plan plan
          JOIN plan_revision revision ON revision.plan_id=plan.plan_id AND revision.revision_number=plan.current_revision_number
          WHERE plan.plan_id=?`,
                [active.planId],
              );
        const activeDraft =
          activeRevision === undefined
            ? null
            : PlanCreationDraftSchema.safeParse(
                JSON.parse(z.string().parse(activeRevision.snapshot_json)),
              );
        const todayChoice = !activeDraft?.success
          ? null
          : projectTodayChoice(
              activeDraft.data,
              choiceDateKey,
              await readClosedPlanOccupiesToday(transactionStore, choiceDateKey),
              new Set(),
              timezone(),
            );
        const conversationErasedChangeIds =
          active === null
            ? undefined
            : await readConversationErasedChangeIds(transactionStore, active.planId);
        return ListPlansResultSchema.parse({
          ...(conversationErasedChangeIds === undefined ? {} : { conversationErasedChangeIds }),
          calendarConnected: calendarConnected(),
          legacy,
          creation: creation === undefined ? null : await project(creation),
          active:
            active === null
              ? null
              : {
                  ...active,
                  todayChoice,
                  supportingEventCandidates: await supportingEventCandidates(
                    active.planId,
                    sources,
                  ),
                },
          changesPaused:
            active === null
              ? null
              : await readPlanChangesPaused({
                  calendarConnected: async () => intervalsConfigured(),
                  syncStatus: () =>
                    createPlanWorkoutMatchRepository(transactionStore).readSyncStatus(),
                  now,
                }),
          pendingChangeCheck:
            active === null
              ? null
              : await projectPendingChangeCheck(transactionStore, active.planId),
          ...(await changesOf(transactionStore, active?.planId ?? null)),
          closed: summaries.filter((plan) => plan.status === "closed"),
        });
      });
    },
    async "plan_change.read"(request) {
      const { changeId } = ReadPlanChangeParamsSchema.parse(request);
      return input.store.transaction(async () => {
        const store = insideTransaction(input.store);
        const plan = await store.get(
          "SELECT plan_id FROM planning_plan WHERE status='active' AND plan_id=(SELECT plan_id FROM plan_change WHERE id=?)",
          [changeId],
        );
        const planId = plan === undefined ? null : z.string().parse(plan.plan_id);
        const erased =
          planId === null ? undefined : await readConversationErasedChangeIds(store, planId);
        if (planId === null || erased?.includes(changeId) === true) return { status: "gone" };
        const listed = await readPlanChanges(store, changesIn(store), planId, changeId);
        const change = listed.find((candidate) => candidate.changeId === changeId);
        return ReadPlanChangeResultSchema.parse(
          change === undefined ? { status: "gone" } : { status: "found", change },
        );
      });
    },
    async "plan.close"(request) {
      const parsed = PlanCloseRpcParamsSchema.parse(request);
      const command = await stamp(parsed.commandId, await digest(parsed));
      return PlanCloseResultSchema.parse(
        await lifecycle.close({
          command,
          planId: parsed.planId,
          expectedVersion: parsed.expectedVersion,
          closedAtMs: now(),
          todayDateKey: todayDateKey(),
          cleanupJobId: input.identity.newUlid(),
        }),
      );
    },
  };
}
