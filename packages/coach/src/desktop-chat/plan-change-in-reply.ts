import { AnswerCheckTextSchema, type PlanChangePreviewResult } from "@enduragent/coach-contract";
import type {
  EngineHostPorts,
  PlanChangeCheckResult,
  PlanChangeInReplyPort,
} from "@enduragent/engine";
import { PlanChangeEnvelopeSchema, PlanCreationStoreError } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";
import { insideTransaction } from "../plan-change-preview.js";
import { projectPendingChangeCheck } from "../plan-change-operations.js";
import type { DesktopChatPorts } from "./ports.js";
import { replyCommandId } from "./waiting.js";

type Reply = Parameters<PlanChangeInReplyPort["check"]>[0];
type Asked = { readonly turnId: string; readonly text: string };
type Change = Pick<z.infer<typeof PlanChangeEnvelopeSchema>, "title" | "diff">;

export interface PlanChangeInReply {
  readonly enginePorts: Pick<EngineHostPorts, "planChangeInReply">;
}

const SUMMARY_WORKOUTS = 5;
const NO_REASON = "The Plan cannot make this change.";

const DECIDED = {
  preview: "The card waits for the athlete.",
  applied: "The athlete already approved it.",
  discarded: "The card is closed, and the Plan did not change.",
  stale: "The card is closed, because the Plan changed first.",
} as const;

const CardRowSchema = z.object({
  id: z.string(),
  status: z.enum(["preview", "applied", "discarded", "stale"]),
  diff_json: z.string(),
});

const ShortWorkoutSchema = z
  .object({ name: z.string(), date: z.string().nullable(), minutes: z.number() })
  .nullable();

function shortWorkout(workout: unknown): string {
  const short = ShortWorkoutSchema.parse(workout);
  return short === null
    ? "nothing"
    : `${short.name}, ${short.date ?? "no day"}, ${short.minutes} min`;
}

function summaryOf({ title, diff }: Change, state: string): string {
  const rows = diff
    .slice(0, SUMMARY_WORKOUTS)
    .map(({ before, after }) => `- ${shortWorkout(before)} -> ${shortWorkout(after)}`);
  const more = diff.length - rows.length;
  return [
    `${title}. Workouts that change: ${diff.length}. ${state}`,
    ...rows,
    ...(more > 0 ? [`- and ${more} more`] : []),
  ].join("\n");
}

async function cardOf(store: SqlStore, commandId: string): Promise<PlanChangeCheckResult | null> {
  const row = await store.get(
    `SELECT change.id,change.status,change.diff_json FROM planning_command command
    JOIN plan_change change ON change.id=json_extract(command.aggregate_refs_json,'$.planChangeId')
    WHERE command.command_name='plan_change.preview' AND command.command_id=?`,
    [commandId],
  );
  if (row === undefined) return null;
  const { id, status, diff_json } = CardRowSchema.parse(row);
  const change = PlanChangeEnvelopeSchema.parse(JSON.parse(diff_json));
  return {
    status: "card",
    changeId: id,
    title: change.title,
    summary: summaryOf(change, DECIDED[status]),
  };
}

async function waitingOf(store: SqlStore, planId: string): Promise<PlanChangeCheckResult | null> {
  const row = await store.get(
    "SELECT rationale FROM plan_change WHERE plan_id=? AND status='preview'",
    [planId],
  );
  if (row !== undefined) return { status: "one-at-a-time", waitingTitle: String(row.rationale) };
  const check = await projectPendingChangeCheck(store, planId);
  return check?.state === "busy"
    ? { status: "one-at-a-time", waitingTitle: check.submission.text }
    : null;
}

function resultOf(preview: PlanChangePreviewResult): PlanChangeCheckResult {
  if (preview.status === "previewed") {
    const { change } = preview;
    return {
      status: "card",
      changeId: change.changeId,
      title: change.title,
      summary: summaryOf(change, DECIDED.preview),
    };
  }
  if (preview.status === "checked") return { status: "failed" };
  switch (preview.reason) {
    case "no-active-plan":
      return { status: "no-plan" };
    case "sync-stale":
      return { status: "paused" };
    case "stale-version":
    case "command-conflict":
      return { status: "failed" };
    case "race-window": {
      const { start, end } = preview.window;
      return {
        status: "not-possible",
        reason: `From ${start} to ${end}, before the event, the Plan only allows less training.`,
      };
    }
    case "invalid-intent":
      return {
        status: "not-possible",
        reason: preview.explanation ?? preview.message ?? NO_REASON,
      };
    default:
      return { status: "not-possible", reason: NO_REASON };
  }
}

async function requestOf(
  { conversation }: DesktopChatPorts,
  { turnId, text }: Reply,
  asked: Asked | null,
): Promise<string> {
  if (asked === null) return text;
  if (asked.turnId === turnId) return asked.text;
  const turns = await conversation.readCurrentConversation();
  const before = turns.filter((turn) => turn.turnId !== turnId).at(-1);
  return before?.kind === "turn-completed" && before.turnId === asked.turnId
    ? `${asked.text}\n${text}`
    : text;
}

async function checkInReply(
  ports: DesktopChatPorts,
  reply: Reply,
  last: { asked: Asked | null },
): Promise<PlanChangeCheckResult> {
  const { store, repository, admit, stamp, translate, previewIntent } = ports.planChangeInReply;
  const { turnId, signal } = reply;
  const commandId = replyCommandId(turnId);
  const made = await cardOf(store, commandId);
  if (made !== null) return made;
  const plan = await store.get("SELECT plan_id,version FROM planning_plan WHERE status='active'");
  if (plan === undefined) return { status: "no-plan" };
  const planId = String(plan.plan_id);
  const expectedVersion = Number(plan.version);
  const waiting = await waitingOf(store, planId);
  if (waiting !== null) return waiting;
  if ((await admit(store)) !== null) return { status: "paused" };

  const text = await requestOf(ports, reply, last.asked);
  if (!AnswerCheckTextSchema.safeParse(text).success) return { status: "too-long" };
  const expectedChangeSequence = await repository.captureChangeSequence(planId);
  const current = { planId, expectedVersion, expectedChangeSequence };
  const translator = ports.bundle().intentTranslator;
  const read = await translate({ ...current, text, translator, reply }).catch((error: unknown) => {
    if (error instanceof PlanCreationStoreError && error.code === "stale-version") return null;
    throw error;
  });
  signal.throwIfAborted();
  if (read === null) return (await waitingOf(store, planId)) ?? { status: "failed" };
  if (read.outcome !== "understood") {
    last.asked = { turnId, text };
    return { status: "unclear", question: read.body };
  }

  const command = await stamp({ commandId });
  const result = await store.transaction(async () => {
    const inside = insideTransaction(store);
    const now = await waitingOf(inside, planId);
    if (now !== null) return now;
    const intent = read.value;
    const preview = await previewIntent({
      ...current,
      store: inside,
      intent,
      submittedText: text,
      command,
    });
    signal.throwIfAborted();
    return resultOf(preview);
  });
  if (result.status === "card") ports.signals.changed({ kind: "rest" });
  return result;
}

export function createPlanChangeInReply(ports: () => DesktopChatPorts): PlanChangeInReply {
  const last: { asked: Asked | null } = { asked: null };
  return {
    enginePorts: { planChangeInReply: { check: (reply) => checkInReply(ports(), reply, last) } },
  };
}
