import {
  LifeHappenedIntentSchema,
  PlanChangeIntentSchema,
  PlanCreationDraftSchema,
  StoredPlanChangeIntentSchema,
  isAthletePlanChangeIntent,
  type PlanCalendarRpcParams,
  type PlanCalendarRpcResult,
  type PlanChangeIntent,
  type PlanChangeKeptEdit,
  type PlanChangeModel,
  type PlanCreationDraft,
} from "@enduragent/coach-contract";
import {
  changeSetTargetView,
  icuCopyChangeApproved,
  icuCopyEditReplaced,
  readIcuCopies,
  saveIcuCopy,
  storedIcuCopy,
  type IcuCopy,
} from "@enduragent/engine/calendar";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  createPlanCalendarMirrorRepository,
  createPlanChangeRepository,
  PlanChangeEnvelopeSchema,
  type PlanChangeEnvelope,
  type PlanCreationStore,
  type PlanIcuCopyRecord,
} from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";
import { rodeOn } from "./life-happened-today.js";
import type { PlanCalendarChangeDeps } from "./plan-calendar-changes.js";
import {
  planChangeIntervals,
  planWorkoutIds,
  type PlanChangeSendingDeps,
} from "./plan-change-sending.js";
import { draftIdOf, sha256 } from "./plan-calendar-edit.js";
import type { PlanChangeHost } from "./plan-change-operations.js";

type Premise = PlanChangeEnvelope["premises"][number];
type DiffRow = { readonly workoutId: string; readonly after: unknown };
type ApproveRequest = Extract<PlanCalendarRpcParams, { action: "approve-change" }>;

export interface ReproposeRequest {
  readonly store?: PlanCreationStore;
  readonly planId: string;
  readonly expectedVersion: number;
  readonly intent: PlanChangeIntent;
  readonly premises: readonly Premise[];
}

interface PendingCoachChange {
  readonly changeId: string;
  readonly intent: PlanChangeIntent;
  readonly premises: readonly Premise[];
}

interface KeptRow {
  readonly workoutId: string;
  readonly planWorkoutId: string;
  readonly dateKey: number;
  readonly basis: string;
  readonly copy: IcuCopy;
  readonly stored: PlanIcuCopyRecord | undefined;
}

const APPROVAL = "intervals-edits";
const UPDATE = "kept-edit-update";
const UPDATED: PlanCalendarRpcResult = { status: "change-updated" };
const REFUSED: PlanCalendarRpcResult = { status: "refused", reason: "plan-change-refused" };

const ShownRowSchema = z.object({ planWorkoutId: z.string(), basis: z.string() }).strict();
const ApprovalSchema = z
  .object({
    replaces: z.string(),
    choice: z.enum(["replace-edits", "keep-edits"]),
    rows: z.array(ShownRowSchema),
  })
  .strict();
const UpdateSchema = z
  .object({ replaces: z.string(), planWorkoutIds: z.array(z.string()) })
  .strict();
const ReplacesSchema = z.object({ replaces: z.string() }).loose();
const WorkoutRowSchema = z.object({
  id: z.string(),
  date_key: z.number(),
  name: z.string(),
  sport: z.string(),
  duration_s: z.number().nullable(),
  structure_json: z.string(),
});

export function isLifeHappened(intent: unknown): boolean {
  return StoredPlanChangeIntentSchema.safeParse(intent).data?.kind === "life-happened";
}

function reproposable(intent: PlanChangeIntent): boolean {
  return (
    intent.kind !== "inverse" &&
    intent.kind !== "choose-workout" &&
    intent.kind !== "ftp" &&
    intent.kind !== "no-hard-training" &&
    intent.kind !== "end-no-hard-training"
  );
}

export async function keptRows(
  store: SqlStore,
  planId: string,
  diff: readonly DiffRow[],
  lifeHappened: boolean,
): Promise<KeptRow[]> {
  const workouts = (
    await store.all(
      "SELECT id,date_key,name,sport,duration_s,structure_json FROM plan_workout WHERE plan_id=?",
      [planId],
    )
  ).map((row) => WorkoutRowSchema.parse(row));
  const byDraftId = new Map(
    workouts.map((workout) => [draftIdOf(workout.structure_json), workout]),
  );
  const copies = await readIcuCopies(createPlanCalendarMirrorRepository(store), planId);
  const rows: KeptRow[] = [];
  for (const { workoutId, after } of diff) {
    const workout = byDraftId.get(workoutId);
    if (workout === undefined) continue;
    const stored = copies.get(workout.id);
    const copy = storedIcuCopy(stored);
    const view = changeSetTargetView(
      copy,
      JSON.stringify([
        workout.date_key,
        workout.name,
        workout.sport,
        workout.duration_s,
        workout.structure_json,
      ]),
    );
    if (view.mark !== "replaces-your-edit" && !(lifeHappened && copy.kind === "changed-in-icu"))
      continue;
    if (copy.kind === "removed-by-you" && after === null) continue;
    rows.push({
      workoutId,
      planWorkoutId: workout.id,
      dateKey: workout.date_key,
      basis: await sha256(view.basis),
      copy,
      stored,
    });
  }
  return rows;
}

function replacedChangeIds(change: PlanChangeModel): string[] {
  return change.premises.flatMap((premise) => {
    if (premise.id !== APPROVAL && premise.id !== UPDATE) return [];
    const parsed = ReplacesSchema.safeParse(premise.value);
    return parsed.success ? [parsed.data.replaces] : [];
  });
}

function updatedWorkoutIds(premises: readonly Premise[]): string[] {
  return premises.flatMap((premise) =>
    premise.id === UPDATE ? (UpdateSchema.safeParse(premise.value).data?.planWorkoutIds ?? []) : [],
  );
}

function editOf(row: KeptRow, changes: readonly PlanChangeModel[]): PlanChangeKeptEdit["edit"] {
  if (row.copy.kind === "removed-by-you") return "deleted";
  const keep = changes
    .filter(
      ({ status, intent }) =>
        status === "applied" &&
        intent.kind === "keep-intervals-change" &&
        intent.planWorkoutId === row.planWorkoutId,
    )
    .at(-1);
  const entry = keep?.diff.find((candidate) => candidate.workoutId === row.workoutId);
  if (entry?.before == null || entry.after == null) return "changed";
  if (entry.before.date !== entry.after.date) return "moved";
  if (entry.after.minutes < entry.before.minutes) return "shortened";
  return entry.after.minutes > entry.before.minutes ? "lengthened" : "changed";
}

function editedAt(copy: IcuCopy): string | null {
  const updated =
    copy.kind === "on-icu" || copy.kind === "moving-by-you" || copy.kind === "changed-in-icu"
      ? copy.baseline.readBack.updated
      : "";
  return updated.length > 0 && updated.length <= 64 ? updated : null;
}

export async function markKeptEdits(
  store: SqlStore,
  planId: string,
  changes: readonly PlanChangeModel[],
): Promise<PlanChangeModel[]> {
  const replaced = new Set(changes.flatMap(replacedChangeIds));
  const listed = changes.filter(
    (change) => change.status !== "superseded" || !replaced.has(change.changeId),
  );
  const pending = listed.find(
    (change) => change.status === "pending" && !isAthletePlanChangeIntent(change.intent),
  );
  if (pending === undefined) return listed;
  const rows = await keptRows(store, planId, pending.diff, isLifeHappened(pending.intent));
  if (rows.length === 0) return listed;
  const updated = new Set(updatedWorkoutIds(pending.premises));
  const marks = new Map(
    rows.map((row): [string, PlanChangeKeptEdit] => [
      row.workoutId,
      {
        planWorkoutId: row.planWorkoutId,
        basis: row.basis,
        edit: editOf(row, changes),
        editedAt: editedAt(row.copy),
        updated: updated.has(row.planWorkoutId),
      },
    ]),
  );
  return listed.map((change) =>
    change !== pending
      ? change
      : {
          ...change,
          diff: change.diff.map((row) => {
            const keptEdit = marks.get(row.workoutId);
            return keptEdit === undefined ? row : { ...row, keptEdit };
          }),
        },
  );
}

export async function admitKeptEdits(
  store: SqlStore,
  planId: string,
  change: {
    readonly intent: unknown;
    readonly diff: readonly DiffRow[];
    readonly premises: readonly Premise[];
  },
): Promise<boolean> {
  const intent = StoredPlanChangeIntentSchema.safeParse(change.intent);
  if (intent.success && isAthletePlanChangeIntent(intent.data)) return true;
  const rows = await keptRows(store, planId, change.diff, isLifeHappened(change.intent));
  if (rows.length === 0) return true;
  const approval = ApprovalSchema.safeParse(
    change.premises.find((premise) => premise.id === APPROVAL)?.value,
  ).data;
  const approved = new Map<string, string>(
    approval?.choice === "replace-edits"
      ? approval.rows.map((row) => [row.planWorkoutId, row.basis])
      : [],
  );
  return rows.every((row) => approved.get(row.planWorkoutId) === row.basis);
}

async function handBack(
  deps: PlanCalendarChangeDeps,
  planId: string,
  rows: readonly KeptRow[],
  lifeHappened: boolean,
): Promise<void> {
  const mirror = createPlanCalendarMirrorRepository(deps.store);
  await deps.store.transaction(async () => {
    const copies = await readIcuCopies(mirror, planId);
    for (const row of rows) {
      const stored = copies.get(row.planWorkoutId);
      if (stored === undefined || stored.stateJson !== row.stored?.stateJson) continue;
      await saveIcuCopy(
        { mirror, now: deps.now },
        {
          planId,
          planWorkoutId: row.planWorkoutId,
          fallbackDateKey: row.dateKey,
          stored,
          copy: lifeHappened
            ? icuCopyEditReplaced(row.copy)
            : icuCopyChangeApproved(row.copy, "replaces-your-edit"),
          lastWrite: stored.lastWrite,
        },
      );
    }
  });
}

export async function pendingCoachChange(
  store: SqlStore,
  planId: string,
): Promise<PendingCoachChange | null> {
  const row = await store.get(
    "SELECT id,diff_json FROM plan_change WHERE plan_id=? AND status='preview'",
    [planId],
  );
  if (row === undefined) return null;
  const envelope = PlanChangeEnvelopeSchema.parse(JSON.parse(z.string().parse(row.diff_json)));
  const intent = PlanChangeIntentSchema.safeParse(envelope.intent);
  if (!intent.success || !reproposable(intent.data)) return null;
  return { changeId: z.string().parse(row.id), intent: intent.data, premises: envelope.premises };
}

export async function reproposeAfterKeep(
  deps: { readonly store: SqlStore; readonly changes: Pick<PlanChangeHost, "repropose"> },
  planId: string,
  coach: PendingCoachChange | null,
  planWorkoutId: string,
): Promise<void> {
  if (coach === null) return;
  const active = await deps.store.get(
    "SELECT version FROM planning_plan WHERE plan_id=? AND status='active'",
    [planId],
  );
  if (typeof active?.version !== "number") return;
  const planWorkoutIds = [...new Set([...updatedWorkoutIds(coach.premises), planWorkoutId])];
  await deps.changes.repropose({
    planId,
    expectedVersion: active.version,
    intent: coach.intent,
    premises: [
      ...coach.premises.filter((premise) => premise.id === "request"),
      {
        id: UPDATE,
        label: "Your kept intervals.icu edits",
        source: "intervals.icu",
        value: { replaces: coach.changeId, planWorkoutIds },
      },
    ],
  });
}

function minutesByWeek(draft: PlanCreationDraft) {
  const weeks = draft.weeks.map((week) => ({
    number: week.number,
    minutes: week.workouts.reduce(
      (sum, workout) => sum + (workout.date === null ? 0 : workout.minutes),
      0,
    ),
  }));
  return { plan: weeks.reduce((sum, week) => sum + week.minutes, 0), weeks };
}

function keepingEdits(
  snapshotJson: string,
  afterSnapshotJson: string,
  envelope: PlanChangeEnvelope,
  kept: ReadonlySet<string>,
): {
  afterSnapshotJson: string;
  diff: PlanChangeEnvelope["diff"];
  totals: PlanChangeEnvelope["totals"];
} | null {
  if (kept.size === 0) return { afterSnapshotJson, diff: envelope.diff, totals: envelope.totals };
  const base = PlanCreationDraftSchema.parse(JSON.parse(snapshotJson));
  const after = PlanCreationDraftSchema.parse(JSON.parse(afterSnapshotJson));
  const original = new Map(
    base.weeks.flatMap((week) =>
      week.workouts.map((workout): [string, { week: number; workout: typeof workout }] => [
        workout.id,
        { week: week.number, workout },
      ]),
    ),
  );
  for (const week of after.weeks) week.workouts = week.workouts.filter(({ id }) => !kept.has(id));
  for (const id of kept) {
    const source = original.get(id);
    const week = after.weeks.find((candidate) => candidate.number === source?.week);
    if (source === undefined || week === undefined) return null;
    week.workouts = [...week.workouts, source.workout].sort((left, right) =>
      (left.date ?? "").localeCompare(right.date ?? ""),
    );
  }
  const diff = envelope.diff.filter((row) => !kept.has(row.workoutId));
  if (
    diff.length === 0 ||
    after.weeks.some((week) => week.workouts.length > 6) ||
    !PlanCreationDraftSchema.safeParse(after).success
  )
    return null;
  return {
    afterSnapshotJson: canonicalJson(after),
    diff,
    totals: { before: envelope.totals.before, after: minutesByWeek(after) },
  };
}

async function previewApproval(
  deps: PlanCalendarChangeDeps,
  request: ApproveRequest,
  version: number,
  pending: { readonly envelope: PlanChangeEnvelope; readonly afterSnapshotJson: string },
  rows: readonly KeptRow[],
): Promise<string | "stale" | null> {
  const kept = new Set(request.choice === "keep-edits" ? rows.map((row) => row.workoutId) : []);
  const clock = deps.identity.hlcStamp();
  const commandId = deps.identity.newUlid();
  const preview = await createPlanChangeRepository(deps.store, {
    newId: () => deps.identity.newUlid(),
    sha256,
  }).preview({
    command: {
      commandId,
      requestDigest: await sha256(canonicalJson({ commandId, approve: request })),
      nowMs: clock.physicalMs,
      deviceId: await deps.identity.deviceId(),
      hlcPhysicalMs: clock.physicalMs,
      hlcCounter: clock.counter,
    },
    planId: request.planId,
    expectedVersion: version,
    nowMs: clock.physicalMs,
    changeId: deps.identity.newUlid(),
    build({ snapshotJson }) {
      const approved = keepingEdits(
        snapshotJson,
        pending.afterSnapshotJson,
        pending.envelope,
        kept,
      );
      if (approved === null) return { status: "rejected", reason: "invalid-intent" };
      return {
        afterSnapshotJson: approved.afterSnapshotJson,
        envelope: {
          ...pending.envelope,
          diff: approved.diff,
          totals: approved.totals,
          supersedes: null,
          premises: [
            ...pending.envelope.premises.filter(
              (premise) => premise.id !== APPROVAL && premise.id !== UPDATE,
            ),
            {
              id: APPROVAL,
              label: "Your choice for your intervals.icu edits",
              source: "Your approval",
              value: {
                replaces: request.changeId,
                choice: request.choice,
                rows: rows.map(({ planWorkoutId, basis }) => ({ planWorkoutId, basis })),
              },
            },
          ],
        },
      };
    },
  });
  if (preview.status === "previewed") return preview.change.changeId;
  return preview.reason === "stale-version" ? "stale" : null;
}

export async function approveChange(
  deps: PlanCalendarChangeDeps & PlanChangeSendingDeps,
  request: ApproveRequest,
): Promise<PlanCalendarRpcResult> {
  const sinceMs = deps.now();
  const active = await deps.store.get(
    "SELECT version FROM planning_plan WHERE plan_id=? AND status='active'",
    [request.planId],
  );
  if (typeof active?.version !== "number") return { status: "refused", reason: "no-active-plan" };
  const row = await deps.store.get(
    "SELECT diff_json,reconciliation_effect_json FROM plan_change WHERE id=? AND plan_id=? AND status='preview'",
    [request.changeId, request.planId],
  );
  if (active.version !== request.expectedVersion || row === undefined) return UPDATED;
  const envelope = PlanChangeEnvelopeSchema.parse(JSON.parse(z.string().parse(row.diff_json)));
  const tapDate = LifeHappenedIntentSchema.safeParse(envelope.intent).data?.date;
  if (tapDate !== undefined && (await rodeOn(deps.store, tapDate))) return UPDATED;
  const { afterSnapshotJson } = z
    .object({ afterSnapshotJson: z.string() })
    .parse(JSON.parse(z.string().parse(row.reconciliation_effect_json)));
  const lifeHappened = isLifeHappened(envelope.intent);
  const rows = await keptRows(deps.store, request.planId, envelope.diff, lifeHappened);
  const shown = new Map(request.shown.map((entry) => [entry.planWorkoutId, entry.basis]));
  if (
    rows.length === 0 ||
    rows.length !== shown.size ||
    rows.some((kept) => shown.get(kept.planWorkoutId) !== kept.basis)
  )
    return UPDATED;
  const previewed = await previewApproval(
    deps,
    request,
    active.version,
    { envelope, afterSnapshotJson },
    rows,
  );
  if (previewed === "stale") return UPDATED;
  if (previewed === null) return REFUSED;
  const before = await planWorkoutIds(deps.store, request.planId);
  const applied = await deps.changes["plan_change.apply"]({
    commandId: deps.identity.newUlid(),
    planId: request.planId,
    changeId: previewed,
    expectedVersion: active.version,
    decision: "apply",
  });
  if (applied.status !== "applied")
    return applied.status === "rejected" && applied.reason === "stale-version" ? UPDATED : REFUSED;
  if (request.choice === "replace-edits") await handBack(deps, request.planId, rows, lifeHappened);
  const { planId } = request;
  const change = { planId, changeId: previewed, sinceMs, before };
  return { status: "change-approved", intervals: await planChangeIntervals(deps, change) };
}
