import type { ChatPlan, DecidedPlanChange, PlanChangeModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useState, type ReactElement } from "react";
import { calendarPlanChange } from "../../../calendar/life-happened";
import { useEnduragentStore } from "../../../state/store";
import { usePlanDate } from "../../plan-date";
import { CardLine } from "../cards/CardShell";
import { usePlanChangeCommands } from "./commands";
import { Difference } from "./Difference";
import { OneWorkoutLine } from "./OneWorkoutCard";
import { DECIDED_LINES, oneWorkoutChange, receiptLines, receiptText } from "./text";

function Receipts({ change }: { readonly change: DecidedPlanChange }): ReactElement | null {
  const { say } = usePhrasebook();
  const planDate = usePlanDate();
  if (change.status !== "applied" || change.receipt === undefined) return null;
  const day = (civil: string) =>
    planDate(civil, { weekday: "short", day: "numeric", month: "short" });
  return (
    <div className="grid gap-4">
      {receiptLines(change.receipt).map((line) => (
        <CardLine key={line.kind} card="plan-change-receipt">
          {receiptText(line, say, day)}
        </CardLine>
      ))}
    </div>
  );
}

function WhatChanged({ changeId }: { readonly changeId: string }): ReactElement | null {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((store) => store.coachChatActions);
  const mark = useEnduragentStore((store) => store.coachChat.actions[`plan-change:${changeId}`]);
  const [read, setRead] = useState<PlanChangeModel | "gone" | null>(null);
  const [open, setOpen] = useState(false);
  const toggle = async (): Promise<void> => {
    setOpen(!open);
    if (open || read !== null || actions === null) return;
    const result = await actions.readPlanChange(changeId);
    if (result !== null) setRead(result.status === "found" ? result.change : "gone");
  };
  return (
    <>
      {read === "gone" ? null : (
        <Button
          variant="ghost"
          size="xs"
          aria-expanded={open}
          disabled={mark === "busy"}
          onClick={() => void toggle()}
        >
          {say("coachChat.planChange.readDifference")}
        </Button>
      )}
      {open && read !== null && read !== "gone" ? (
        <div className="grid basis-full gap-2.5 pt-2">
          <Difference change={read} />
        </div>
      ) : null}
      {mark !== undefined && mark !== "busy" ? (
        <p role="alert" className="m-0 basis-full text-xs text-danger">
          {say("coachChat.actionFailed")}
        </p>
      ) : null}
    </>
  );
}

export function DecidedChange(props: {
  readonly change: DecidedPlanChange;
  readonly plan: ChatPlan;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const { change, plan } = props;
  const commands = usePlanChangeCommands(plan);
  if (calendarPlanChange(change)) return <Receipts change={change} />;
  const canUndo = change.status === "applied" && change.undo?.eligible === true;
  const undo = canUndo ? (
    <Button
      variant="ghost"
      size="xs"
      disabled={commands.busy || plan.changesPaused !== null || plan.pending.length > 0}
      onClick={() => void commands.preview({ kind: "inverse", changeId: change.changeId })}
    >
      {say("coachChat.planChange.undo")}
    </Button>
  ) : null;
  const failed =
    commands.outcome === "failed" ? (
      <p role="alert" className="m-0 basis-full text-xs text-danger">
        {say("coachChat.actionFailed")}
      </p>
    ) : null;
  const one = oneWorkoutChange(change);
  if (one !== null && (change.status === "applied" || change.status === "cancelled")) {
    return (
      <div className="grid gap-1">
        <OneWorkoutLine change={change} one={one} plan={plan} undo={undo} />
        {failed}
      </div>
    );
  }
  const undid = change.status === "applied" && change.intent.kind === "inverse";
  const { intent } = change;
  const undoneTitle =
    intent.kind === "inverse"
      ? plan.decided.find(({ changeId }) => changeId === intent.changeId)?.title
      : undefined;
  const line = undid
    ? say("coachChat.planChange.decided.undone", { title: undoneTitle ?? change.title })
    : say(DECIDED_LINES[change.status], { title: change.title });
  return (
    <CardLine
      card="plan-change"
      tone={change.status === "applied" ? "success" : "neutral"}
      action={
        change.status === "applied" ? (
          <>
            <WhatChanged changeId={change.changeId} />
            {undo}
            {failed}
          </>
        ) : null
      }
    >
      {line}
    </CardLine>
  );
}
