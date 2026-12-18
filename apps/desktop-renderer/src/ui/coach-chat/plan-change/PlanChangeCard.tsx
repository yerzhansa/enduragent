import type { ChatPlan, PlanChangeModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useId, useRef, useState, type ReactElement } from "react";
import { useEnduragentStore } from "../../../state/store";
import { useCalendarText } from "../../calendar/calendar-text";
import type { CardAction } from "../../kit-next/card-rows";
import { usePlanDate } from "../../plan-date";
import { CardShell } from "../cards/CardShell";
import { FactRow, FactTable } from "../cards/PlanCards";
import { PausedNote } from "./ChangeNote";
import { usePlanChangeCommands, type Outcome, type PlanChangeCommands } from "./commands";
import { DecidedChange, SentAnnouncement } from "./decided";
import { ChangeFacts, Difference } from "./Difference";
import { useHoldOnClose } from "../line-focus";
import { focusTextBox, useArrivalFocus } from "./focus";
import { OneWorkoutCard } from "./OneWorkoutCard";
import {
  keptDay,
  markedRows,
  oneWorkoutChange,
  premiseValue,
  REFUSED_LINES,
  sentLine,
} from "./text";
import { TodayChoice } from "./TodayChoice";

function Evidence({ change }: { readonly change: PlanChangeModel }): ReactElement {
  const phrasebook = usePhrasebook();
  const planDate = usePlanDate();
  const { say } = phrasebook;
  return (
    <section aria-label={say("coachChat.planChange.sourceDetails")} className="grid gap-2">
      <h4 className="m-0 text-sm font-semibold">{say("coachChat.planChange.sourceDetails")}</h4>
      <FactTable label={say("coachChat.planChange.sourceDetails")}>
        {change.premises.map((premise) => {
          const value = premiseValue(premise, phrasebook, (civil) => planDate(civil));
          return value === null ? null : (
            <FactRow
              key={premise.id}
              label={say("coachChat.planChange.sourceRow", {
                label: premise.label,
                source: premise.source,
              })}
            >
              <span className="whitespace-pre-line">{value}</span>
            </FactRow>
          );
        })}
      </FactTable>
    </section>
  );
}

function undoneTitle(change: PlanChangeModel): string | null {
  const undone = change.premises.find(({ id }) => id === "undone-change")?.value;
  return undone !== null && typeof undone === "object" && "title" in undone
    ? String(undone.title)
    : null;
}

function WaitingChange(props: {
  readonly change: PlanChangeModel;
  readonly plan: ChatPlan;
  readonly commands: PlanChangeCommands;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const { change, plan, commands } = props;
  const heading = useRef<HTMLHeadingElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useHoldOnClose(card);
  useArrivalFocus(change.changeId, heading);
  const [evidence, setEvidence] = useState(false);
  const paused = plan.changesPaused !== null;
  const pauseId = useId();
  const describedBy = paused ? pauseId : undefined;
  const closed = (outcome: Outcome) => outcome === "done" && focusTextBox(card.current);
  const marked = markedRows(change);
  const undoing = change.intent.kind === "inverse";
  const off = commands.busy;
  const evidenceAction: CardAction = {
    id: "evidence",
    label: say("coachChat.planChange.viewEvidence"),
    expanded: evidence,
    onClick: () => setEvidence((open) => !open),
  };
  const cancel: CardAction = {
    id: "cancel",
    label: say("coachChat.planChange.cancel"),
    disabled: off,
    onClick: () => void commands.cancel(change).then(closed),
  };
  const first = marked[0];
  const approve: readonly CardAction[] =
    change.intent.kind === "ftp"
      ? []
      : first === undefined
        ? [
            {
              id: "apply",
              label: say("coachChat.planChange.apply"),
              emphasis: "primary",
              disabled: off || paused,
              describedBy,
              onClick: () => void commands.apply(change).then(closed),
            },
          ]
        : [
            {
              id: "replace-edits",
              label: say("coachChat.planChange.keptEdit.approve", { count: change.diff.length }),
              emphasis: "primary",
              disabled: off || paused,
              describedBy,
              onClick: () => void commands.approveKept(change, "replace-edits").then(closed),
            },
            ...(marked.length < change.diff.length
              ? [
                  {
                    id: "keep-edits",
                    label:
                      marked.length === 1
                        ? say("coachChat.planChange.keptEdit.keepDay", {
                            day: keptDay(first, text),
                          })
                        : say("coachChat.planChange.keptEdit.keepEdits", { count: marked.length }),
                    disabled: off || paused,
                    describedBy,
                    onClick: () => void commands.approveKept(change, "keep-edits").then(closed),
                  },
                ]
              : []),
          ];
  return (
    <CardShell
      ref={card}
      card="plan-change"
      eyebrow={say("coachChat.planChange.eyebrow")}
      title={
        undoing
          ? say("coachChat.planChange.undoTitle", { title: undoneTitle(change) ?? change.title })
          : change.title
      }
      titleRef={heading}
      busy={off}
      actions={[...approve, cancel, evidenceAction]}
      error={
        commands.outcome !== "failed"
          ? null
          : say(
              commands.refused === null
                ? "coachChat.planChange.applyFailed"
                : REFUSED_LINES[commands.refused],
            )
      }
    >
      <p className="m-0 text-sm text-ink-2">
        {say(undoing ? "coachChat.planChange.undoSummary" : "coachChat.planChange.reviewSummary")}
      </p>
      {change.details === undefined ? null : (
        <p className="m-0 rounded-ctl bg-surface-2 p-3 text-xs text-ink-2">{change.details}</p>
      )}
      <Difference change={change} />
      <ChangeFacts change={change} goal={plan.active?.name ?? ""} />
      {evidence ? <Evidence change={change} /> : null}
      {change.intent.kind === "ftp" ? (
        <p className="m-0 text-xs text-ink-2">{say("coachChat.planChange.ftpElsewhere")}</p>
      ) : null}
      <PausedNote id={pauseId} paused={paused} outcome={commands.outcome} />
    </CardShell>
  );
}

function PlacedChange(props: {
  readonly changeId: string;
  readonly plan: ChatPlan;
}): ReactElement | null {
  const { changeId, plan } = props;
  const commands = usePlanChangeCommands(plan);
  const waiting = plan.pending.find((change) => change.changeId === changeId);
  const decided = plan.decided.find((change) => change.changeId === changeId);
  const [waited, setWaited] = useState(false);
  if (waiting !== undefined && !waited) setWaited(true);
  const shown = waiting ?? decided;
  if (shown === undefined) return null;
  return (
    <>
      {waiting !== undefined ? (
        oneWorkoutChange(waiting) === null ? (
          <WaitingChange change={waiting} plan={plan} commands={commands} />
        ) : (
          <OneWorkoutCard change={waiting} plan={plan} commands={commands} />
        )
      ) : decided !== undefined ? (
        <DecidedChange change={decided} plan={plan} commands={commands} />
      ) : null}
      {waited ? <SentAnnouncement said={sentLine(shown, commands.sent)} /> : null}
    </>
  );
}

export function PlanChangeCard(props: { readonly changeId: string | null }): ReactElement | null {
  const plan = useEnduragentStore((store) => store.coachChat.state?.plan ?? null);
  if (plan?.active == null) return null;
  if (props.changeId === null) return <TodayChoice plan={plan} />;
  return <PlacedChange changeId={props.changeId} plan={plan} />;
}
