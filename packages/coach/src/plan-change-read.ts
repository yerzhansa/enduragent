import {
  DecidedPlanChangeSchema,
  PlanChangeEventSourceSchema,
  PlanChangeModelSchema,
  type DecidedPlanChange,
  type PlanChangeModel,
} from "@enduragent/coach-contract";
import { PlanChangeEnvelopeSchema, type PlanChangeEnvelope } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";
import { markKeptEdits } from "./plan-change-kept-edits.js";
import { withReceipts } from "./plan-change-receipts.js";
import { readCompletedWorkoutIds, undoOf } from "./plan-change-undo.js";

const { title, intent, premises, supersedes } = PlanChangeModelSchema.shape;
const ShortWorkoutSchema = DecidedPlanChangeSchema.shape.shortDiff.element.shape.before;
const JsonSchema = z.string().transform((text): unknown => JSON.parse(text));

const ChangeRowSchema = z.object({
  id: z.string(),
  status: z.enum(["preview", "applied", "discarded", "stale"]),
  base_revision_number: z.number(),
  result_revision_number: z.number().nullable(),
});

const SHORT_FIELDS = ["name", "kind", "date", "minutes", "supportingEventId"] as const;

const ShortRowSchema = z.array(z.unknown()).transform(([workoutId, ...values]) => {
  const workout = (from: number) => {
    const [name, kind, date, minutes, eventId] = values.slice(from, from + SHORT_FIELDS.length);
    const supportingEventId = eventId ?? undefined;
    return name === null
      ? null
      : ShortWorkoutSchema.parse({ name, kind, date, minutes, supportingEventId });
  };
  return {
    workoutId: String(workoutId),
    before: workout(0),
    after: workout(SHORT_FIELDS.length),
  };
});

const ShortFactsSchema = z.object({
  title,
  intent: JsonSchema.pipe(intent),
  premises: JsonSchema.pipe(premises),
  supersedes,
  createdAtMs: z.number(),
  changedWorkouts: z.number(),
  diff: JsonSchema.pipe(z.array(ShortRowSchema)),
});
type ShortFacts = z.infer<typeof ShortFactsSchema>;

export interface ShortPlanChange
  extends ShortFacts, Pick<PlanChangeModel, "changeId" | "resultRevisionNumber" | "undo"> {
  readonly status: DecidedPlanChange["status"];
  readonly receipt?: PlanChangeModel["receipt"];
}

export type ListedPlanChange = PlanChangeModel | ShortPlanChange;

const SHORT_PATHS = ["before", "after"].flatMap((side) =>
  SHORT_FIELDS.map((field) => `'$.${side}.${field}'`),
);

const SHORT_FACTS_SQL = `SELECT rationale AS title,premises_json AS premises,created_at_ms AS createdAtMs,
  json_extract(diff_json,'$.intent') AS intent,
  json_extract(diff_json,'$.supersedes') AS supersedes,
  json_array_length(diff_json,'$.diff') AS changedWorkouts,
  (SELECT json_group_array(json_extract(workout.value,'$.workoutId',${SHORT_PATHS.join(",")}))
   FROM json_each(diff_json,'$.diff') workout) AS diff
  FROM plan_change WHERE id=?`;

const UNDO_SQL = `SELECT plan.current_revision_number AS currentRevisionNumber,now.snapshot_json AS snapshotJson,
  before.snapshot_json AS previousSnapshotJson
  FROM planning_plan plan
  JOIN plan_revision now ON now.plan_id=plan.plan_id AND now.revision_number=plan.current_revision_number
  LEFT JOIN plan_revision before ON before.plan_id=plan.plan_id AND before.revision_number=?
  WHERE plan.plan_id=?`;

const UndoRowSchema = z.object({
  currentRevisionNumber: z.number(),
  snapshotJson: z.string(),
  previousSnapshotJson: z.string().nullable(),
});

function statusOf(
  stored: z.infer<typeof ChangeRowSchema>["status"],
  supersededBy: string | null,
): PlanChangeModel["status"] {
  if (stored === "preview") return "pending";
  if (stored !== "discarded") return stored;
  return supersededBy === null ? "cancelled" : "superseded";
}

function isShort({ changedWorkouts }: ShortFacts, { before, after }: ShortFacts["diff"][number]) {
  return changedWorkouts === 1 || Boolean(before?.supportingEventId ?? after?.supportingEventId);
}

export function decidedPlanChange(change: ShortPlanChange): DecidedPlanChange {
  const { changeId, status, resultRevisionNumber, undo, receipt, changedWorkouts } = change;
  const source = change.premises.find(({ id }) => id === "event-source")?.value;
  return {
    changeId,
    status,
    title: change.title,
    intent: change.intent,
    resultRevisionNumber,
    undo,
    ...(receipt === undefined ? {} : { receipt }),
    changedWorkouts,
    shortDiff: change.diff
      .filter((row) => isShort(change, row))
      .map(({ before, after }) => ({ before, after, keptEdit: false })),
    eventSource: PlanChangeEventSourceSchema.safeParse(source).data ?? null,
  };
}

export function createPlanChangeReader(context: {
  readonly todayDateKey: () => number;
  readonly timezone: () => string;
}) {
  const known = new Map<string, ShortFacts>();
  let waiting: { readonly id: string; readonly envelope: PlanChangeEnvelope } | undefined;

  const shortFacts = async (store: SqlStore, id: string): Promise<ShortFacts> => {
    const before = known.get(id);
    if (before !== undefined) return before;
    const facts = ShortFactsSchema.parse(await store.get(SHORT_FACTS_SQL, [id]));
    known.set(id, facts);
    return facts;
  };
  const readEnvelope = async (store: SqlStore, id: string): Promise<PlanChangeEnvelope> => {
    const row = await store.get("SELECT diff_json FROM plan_change WHERE id=?", [id]);
    return JsonSchema.pipe(PlanChangeEnvelopeSchema).parse(row?.diff_json);
  };
  const waitingEnvelope = async (store: SqlStore, id: string): Promise<PlanChangeEnvelope> => {
    if (waiting?.id !== id) waiting = { id, envelope: await readEnvelope(store, id) };
    return waiting.envelope;
  };

  const readUndo = async (
    store: SqlStore,
    planId: string,
    rows: readonly z.infer<typeof ChangeRowSchema>[],
  ) => {
    const applied = rows.filter(({ status }) => status === "applied");
    if (applied.length === 0) return () => null;
    const newest = applied.reduce((a, b) =>
      Number(a.result_revision_number) > Number(b.result_revision_number) ? a : b,
    );
    const row = await store.get(UNDO_SQL, [newest.base_revision_number, planId]);
    const facts = { ...UndoRowSchema.parse(row), newestAppliedId: newest.id };
    const completed = await readCompletedWorkoutIds(store, planId);
    return (change: Parameters<typeof undoOf>[0]) =>
      undoOf(change, facts, completed, context.todayDateKey());
  };

  return async (
    store: SqlStore,
    planId: string,
    inFull?: string,
  ): Promise<readonly ListedPlanChange[]> => {
    const rows = (
      await store.all(
        "SELECT id,status,base_revision_number,result_revision_number FROM plan_change WHERE plan_id=?",
        [planId],
      )
    ).map((row) => ChangeRowSchema.parse(row));
    const changes = await Promise.all(
      rows.map(async (row) => ({ row, facts: await shortFacts(store, row.id) })),
    );
    changes.sort(
      (a, b) =>
        Number(a.row.status === "preview") - Number(b.row.status === "preview") ||
        a.facts.createdAtMs - b.facts.createdAtMs ||
        (a.row.id < b.row.id ? -1 : 1),
    );
    const replacedBy = new Map(changes.map(({ row, facts }) => [facts.supersedes, row.id]));
    const undo = await readUndo(store, planId, rows);
    const listed = await Promise.all(
      changes.map(async ({ row, facts }): Promise<ListedPlanChange> => {
        const supersededBy = replacedBy.get(row.id) ?? null;
        const status = statusOf(row.status, supersededBy);
        const decided = {
          changeId: row.id,
          status,
          intent: facts.intent,
          resultRevisionNumber: row.result_revision_number,
        } as const;
        const state = { ...decided, undo: undo(decided) };
        if (status !== "pending" && row.id !== inFull) return { ...facts, ...state, status };
        const envelope = await (status === "pending" ? waitingEnvelope : readEnvelope)(
          store,
          row.id,
        );
        return PlanChangeModelSchema.parse({
          ...envelope,
          ...state,
          supersededBy,
          planId,
          baseRevisionNumber: row.base_revision_number,
        });
      }),
    );
    return withReceipts(await markKeptEdits(store, planId, listed), {
      todayDateKey: context.todayDateKey(),
      timezone: context.timezone(),
    });
  };
}
