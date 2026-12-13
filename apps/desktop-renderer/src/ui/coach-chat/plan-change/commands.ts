import type { ChatPlan, PlanChangeIntent, PlanChangeModel } from "@enduragent/coach-contract";
import { useRef, useState } from "react";
import { useEnduragentStore } from "../../../state/store";
import { markedRows } from "./text";

export type Outcome = "done" | "paused" | "failed";
type Decision = "apply" | "cancel" | "replace-edits" | "keep-edits";

const KEY = "plan-change-command";

function outcomeOf(
  result: { readonly status: string; readonly reason?: string } | null,
): Outcome | null {
  if (result === null) return null;
  if (result.status !== "rejected") return "done";
  return result.reason === "sync-stale" ? "paused" : "failed";
}

export function usePlanChangeCommands(plan: ChatPlan) {
  const actions = useEnduragentStore((store) => store.coachChatActions);
  const busy = useEnduragentStore((store) =>
    Object.entries(store.coachChat.actions).some(
      ([key, mark]) => key.startsWith(KEY) && mark === "busy",
    ),
  );
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const commandIds = useRef(new Map<string, string>());
  const active = plan.active;

  const commandId = (key: string): string => {
    const known = commandIds.current.get(key);
    if (known !== undefined) return known;
    const fresh = crypto.randomUUID();
    commandIds.current.set(key, fresh);
    return fresh;
  };

  const run = async (key: string, send: (commandId: string) => Promise<Outcome | null>) => {
    if (actions === null || active === null) return "failed";
    setOutcome(null);
    const result = await send(commandId(key));
    if (result !== null) commandIds.current.delete(key);
    const settled = result ?? "failed";
    setOutcome(settled);
    return settled;
  };

  const decide = (change: PlanChangeModel, decision: Decision) =>
    run(`${change.changeId}:${decision}`, (commandId) => {
      if (actions === null || active === null) return Promise.resolve(null);
      const plan = { commandId, planId: active.planId, expectedVersion: active.version };
      const key = `${KEY}:${change.changeId}:${decision}`;
      if (decision === "apply" || decision === "cancel") {
        return actions
          .ask(key, (client) =>
            client.call("plan_change.apply", { ...plan, changeId: change.changeId, decision }),
          )
          .then(outcomeOf);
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
          result === null ? null : result.status === "change-approved" ? "done" : "failed",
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
        .then(outcomeOf);
    });

  const notNow = async (change: PlanChangeModel) => {
    if ((await decide(change, "cancel")) !== "done" || actions === null) return;
    await actions.ask(`${KEY}:not-now`, (client) =>
      client.call("answerCoachCard", { answer: "not-now", changeId: change.changeId }),
    );
  };

  return {
    busy: busy || actions === null,
    outcome,
    apply: (change: PlanChangeModel) => decide(change, "apply"),
    cancel: (change: PlanChangeModel) => decide(change, "cancel"),
    approveKept: (change: PlanChangeModel, choice: "replace-edits" | "keep-edits") =>
      decide(change, choice),
    notNow,
    preview,
  };
}
