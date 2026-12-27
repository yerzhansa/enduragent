import type { ChatPlan, DecidedPlanChange, PlanChangeModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useId, useState, type ReactElement } from "react";
import { calendarPlanChange } from "../../../calendar/life-happened";
import { useEnduragentStore } from "../../../state/store";
import { recordUsage } from "../../../usage-events/record";
import { usePlanDate } from "../../plan-date";
import { CardLine } from "../cards/CardShell";
import { PausedNote } from "./ChangeNote";
import type { PlanChangeCommands } from "./commands";
import { Difference } from "./Difference";
import { markArrivalFrom } from "./focus";
import { OneWorkoutLine } from "./OneWorkoutCard";
import {
  DECIDED_LINES,
  oneWorkoutChange,
  receiptLines,
  receiptText,
  REFUSED_LINES,
  sentLine,
  written,
  type SentLine,
} from "./text";
import { KeepFocusButton } from "../../kit-next/keep-focus";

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
    else recordUsage({ name: "error_shown", properties: { where: "plan-change.failed" } });
  };
  return (
    <>
      {read === "gone" ? null : (
        <Button
          variant="ghost"
          size="xs"
          data-usage="plan-change.what-changed"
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

function SentNote({ said }: { readonly said: SentLine | null }): ReactElement | null {
  const { say } = usePhrasebook();
  return said === null ? null : (
    <p aria-hidden="true" className={`${UNDER_LINE} text-ink-2`}>
      {say(said)}
    </p>
  );
}

export function SentAnnouncement({ said }: { readonly said: SentLine | null }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <p role="status" className="sr-only">
      {said === null ? null : say(said)}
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
  const pauseId = useId();
  if (calendarPlanChange(change)) return <Receipts change={change} />;
  const canUndo = change.status === "applied" && change.undo?.eligible === true;
  const paused = plan.changesPaused !== null;
  const undo = canUndo ? (
    <KeepFocusButton
      variant="ghost"
      size="xs"
      data-usage="plan-change.undo"
      disabled={commands.busy || paused || plan.pending.length > 0}
      aria-describedby={paused ? pauseId : undefined}
      onClick={(event) => {
        markArrivalFrom(event.currentTarget);
        void commands.preview({ kind: "inverse", changeId: change.changeId });
      }}
    >
      {say("coachChat.planChange.undo")}
    </KeepFocusButton>
  ) : null;
  const failed =
    commands.outcome === "failed" ? (
      <p role="alert" className={`${UNDER_LINE} text-danger`}>
        {say(
          commands.refused === null ? "coachChat.actionFailed" : REFUSED_LINES[commands.refused],
        )}
      </p>
    ) : commands.outcome === "paused" || (canUndo && paused) ? (
      <div className={UNDER_LINE} hidden={commands.outcome !== "paused"}>
        <PausedNote id={pauseId} paused outcome="paused" />
      </div>
    ) : null;
  const { sent } = commands;
  const said = sentLine(change, sent);
  const one = oneWorkoutChange(change);
  if (one !== null && (change.status === "applied" || change.status === "cancelled")) {
    return (
      <div className="grid gap-1">
        <OneWorkoutLine
          change={change}
          one={one}
          plan={plan}
          undo={undo}
          written={sent === null ? null : written(sent)}
        />
        <SentNote said={said} />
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
            <SentNote said={said} />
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
