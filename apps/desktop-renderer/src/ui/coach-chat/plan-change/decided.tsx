import type { ChatPlan, DecidedPlanChange, PlanChangeModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useState, type ReactElement } from "react";
import { calendarPlanChange } from "../../../calendar/life-happened";
import { useEnduragentStore } from "../../../state/store";
import { usePlanDate } from "../../plan-date";
import { CardLine } from "../cards/CardShell";
import { PausedNote } from "./ChangeNote";
import type { PlanChangeCommands } from "./commands";
import { Difference } from "./Difference";
import { OneWorkoutLine } from "./OneWorkoutCard";
import {
  DECIDED_LINES,
  oneWorkoutChange,
  receiptLines,
  receiptText,
  REFUSED_LINES,
  SENT_LINES,
} from "./text";

const UNDER_LINE = "m-0 basis-full pl-3.75 text-xs";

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

function SentNote(props: { readonly said: (typeof SENT_LINES)[keyof typeof SENT_LINES] }) {
  const { say } = usePhrasebook();
  return (
    <p role="status" className={`${UNDER_LINE} text-ink-2`}>
      {say(props.said)}
    </p>
  );
}

export function DecidedChange(props: {
  readonly change: DecidedPlanChange;
  readonly plan: ChatPlan;
  readonly commands: PlanChangeCommands;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const { change, plan, commands } = props;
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
      <p role="alert" className={`${UNDER_LINE} text-danger`}>
        {say(
          commands.refused === null ? "coachChat.actionFailed" : REFUSED_LINES[commands.refused],
        )}
      </p>
    ) : commands.outcome === "paused" ? (
      <div className={UNDER_LINE}>
        <PausedNote paused outcome="paused" />
      </div>
    ) : null;
  const { sent } = commands;
  const one = oneWorkoutChange(change);
  if (one !== null && (change.status === "applied" || change.status === "cancelled")) {
    const written = sent === "written" || sent === "written-later-weeks";
    return (
      <div className="grid gap-1">
        <OneWorkoutLine
          change={change}
          one={one}
          plan={plan}
          undo={undo}
          written={sent === null ? null : written}
        />
        {sent === null || written ? null : <SentNote said={SENT_LINES[sent]} />}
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
            {sent === null ? null : <SentNote said={SENT_LINES[sent]} />}
            {failed}
          </>
        ) : (
          failed
        )
      }
    >
      {line}
    </CardLine>
  );
}
