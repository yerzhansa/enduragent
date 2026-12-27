import type {
  ChatPlan,
  PlanChangeApplyRpcResult,
  PlanChangeIntent,
  PlanChangeIntervals,
  PlanChangeModel,
  PlanChangePreviewResult,
} from "@enduragent/coach-contract";
import { useRef, useState } from "react";
import { useEnduragentStore } from "../../../state/store";
import { recordUsage } from "../../../usage-events/record";
import { markedRows, REFUSED_LINES, type Refusal } from "./text";

export type Outcome = "done" | "paused" | "failed";
type Decision = "apply" | "cancel" | "replace-edits" | "keep-edits";

interface Settled {
  readonly outcome: Outcome;
  readonly sent: PlanChangeIntervals | null;
  readonly refused: Refusal | null;
}

const KEY = "plan-change-command";
const DONE: Settled = { outcome: "done", sent: null, refused: null };
const PAUSED: Settled = { outcome: "paused", sent: null, refused: null };
const FAILED: Settled = { outcome: "failed", sent: null, refused: null };

function applied(result: PlanChangeApplyRpcResult | null): Settled | null {
  if (result === null) return null;
  if (result.status === "applied") return { ...DONE, sent: result.intervals };
  if (result.status !== "rejected") return DONE;
  if (result.reason === "sync-stale") return PAUSED;
  return result.reason in REFUSED_LINES ? { ...FAILED, refused: result.reason as Refusal } : FAILED;
}

function previewed(result: PlanChangePreviewResult | null): Settled | null {
  if (result === null) return null;
  if (result.status !== "rejected") return DONE;
  if (result.reason === "sync-stale") return PAUSED;
  return result.reason === "race-window" ? { ...FAILED, refused: "race-window" } : FAILED;
}

export type PlanChangeCommands = ReturnType<typeof usePlanChangeCommands>;

export function usePlanChangeCommands(plan: ChatPlan) {
  const actions = useEnduragentStore((store) => store.coachChatActions);
  const busy = useEnduragentStore((store) =>
    Object.entries(store.coachChat.actions).some(
      ([key, mark]) => key.startsWith(KEY) && mark === "busy",
    ),
  );
  const [settled, setSettled] = useState<Settled | null>(null);
  const commandIds = useRef(new Map<string, string>());
  const active = plan.active;

  const commandId = (key: string): string => {
    const known = commandIds.current.get(key);
    if (known !== undefined) return known;
    const fresh = crypto.randomUUID();
    commandIds.current.set(key, fresh);
    return fresh;
  };

  const run = async (
    key: string,
    send: (commandId: string) => Promise<Settled | null>,
  ): Promise<Outcome> => {
    if (actions === null || active === null) return "failed";
    setSettled(null);
    const result = await send(commandId(key));
    if (result !== null) commandIds.current.delete(key);
    const done = result ?? FAILED;
    setSettled(done);
    if (done.outcome === "failed")
      recordUsage({ name: "error_shown", properties: { where: "plan-change.failed" } });
    return done.outcome;
  };

  const decide = async (change: PlanChangeModel, decision: Decision): Promise<Outcome> => {
    const outcome = await send(change, decision);
    if (outcome === "done" && decision !== "cancel" && change.intent.kind === "inverse")
      recordUsage({ name: "plan_change_undone" });
    return outcome;
  };

  const send = (change: PlanChangeModel, decision: Decision) =>
    run(`${change.changeId}:${decision}`, (commandId) => {
      if (actions === null || active === null) return Promise.resolve(null);
      const plan = { commandId, planId: active.planId, expectedVersion: active.version };
      const key = `${KEY}:${change.changeId}:${decision}`;
      if (decision === "apply" || decision === "cancel") {
        return actions
          .ask(key, (client) =>
            client.call("plan_change.apply", { ...plan, changeId: change.changeId, decision }),
          )
          .then(applied);
      }
      return actions
        .ask(key, (client) =>
          client.call("plan.calendar", {
            action: "approve-change",
            planId: active.planId,
            changeId: change.changeId,
            expectedVersion: active.version,
            choice: decision,
            shown: markedRows(change).map(({ keptEdit }) => ({
              planWorkoutId: keptEdit.planWorkoutId,
              basis: keptEdit.basis,
            })),
          }),
        )
        .then((result) =>
          result === null ? null : result.status === "change-approved" ? DONE : FAILED,
        );
    });

  const preview = (intent: PlanChangeIntent) =>
    run(`preview:${JSON.stringify(intent)}`, (commandId) => {
      if (actions === null || active === null) return Promise.resolve(null);
      return actions
        .ask(`${KEY}:preview`, (client) =>
          client.call("plan_change.preview", {
            commandId,
            planId: active.planId,
            expectedVersion: active.version,
            intent,
          }),
        )
        .then(previewed);
    });

  const notNow = async (change: PlanChangeModel): Promise<Outcome> => {
    const outcome = await decide(change, "cancel");
    if (outcome !== "done" || actions === null) return outcome;
    await actions.ask(`${KEY}:not-now`, (client) =>
      client.call("answerCoachCard", { answer: "not-now", changeId: change.changeId }),
    );
    return outcome;
  };

  return {
    busy: busy || actions === null,
    outcome: settled?.outcome ?? null,
    sent: settled?.sent ?? null,
    refused: settled?.refused ?? null,
    apply: (change: PlanChangeModel) => decide(change, "apply"),
    cancel: (change: PlanChangeModel) => decide(change, "cancel"),
    approveKept: (change: PlanChangeModel, choice: "replace-edits" | "keep-edits") =>
      decide(change, choice),
    notNow,
    preview,
  };
}
