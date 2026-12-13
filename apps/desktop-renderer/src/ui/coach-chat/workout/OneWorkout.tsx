import type { WorkoutCardItem, WorkoutFacts } from "@enduragent/coach-contract";
import type { ReactElement, ReactNode } from "react";
import { FactsRow, type FactItem } from "../../kit-next/card-rows";
import { CardText } from "../cards/CardShell";
import { facts } from "./card-state";
import { Line } from "./Line";
import { PowerChart } from "./PowerChart";
import { Steps } from "./steps";
import { sameSteps, useWorkoutText, type WorkoutText } from "./text";

function Changed(props: { readonly before: string; readonly after: string }): ReactNode {
  if (props.before === props.after) return props.after;
  const text = `${props.before} → ${props.after}`;
  return <span className="-ml-1 rounded-chip bg-brand-soft px-1">{text}</span>;
}

function oneFacts(text: WorkoutText, item: WorkoutCardItem): FactItem[] {
  const { say } = text;
  const before = item.before ?? facts(item);
  const after = facts(item);
  const power = (value: WorkoutFacts) => (value.power === null ? null : text.power(value.power));
  const load = (value: WorkoutFacts) =>
    value.trainingLoad === null ? null : text.load(value.trainingLoad);
  const shown = (from: string | null, to: string | null) =>
    to === null ? null : <Changed before={from ?? to} after={to} />;
  return [
    {
      id: "date",
      label: say("coachChat.workout.date"),
      value: shown(text.day(before.date), text.day(after.date)),
    },
    {
      id: "duration",
      label: say("coachChat.workout.duration"),
      value: shown(text.duration(before.durationSeconds), text.duration(after.durationSeconds)),
    },
    {
      id: "power",
      label: say("coachChat.workout.power"),
      value: shown(power(before), power(after)),
    },
    { id: "load", label: say("coachChat.workout.load"), value: shown(load(before), load(after)) },
  ];
}

function Description(props: { readonly item: WorkoutCardItem }): ReactNode {
  const { say } = useWorkoutText();
  const { before, after, change } = props.item;
  if (
    change === "change" &&
    before !== null &&
    after !== null &&
    before.description !== after.description
  ) {
    return (["now", "afterSend"] as const).map((part) => {
      const label = say(`coachChat.workout.${part}`);
      const value = part === "now" ? before.description : after.description;
      return (
        <div key={part} role="group" aria-label={label} className="grid gap-1">
          <p className="m-0 text-xs text-ink-2">{label}</p>
          {value === null ? null : <CardText>{value}</CardText>}
        </div>
      );
    });
  }
  const value = facts(props.item).description;
  return value === null ? null : <CardText>{value}</CardText>;
}

function Charts(props: { readonly item: WorkoutCardItem }): ReactNode {
  const text = useWorkoutText();
  const { before, after, change } = props.item;
  const one = facts(props.item);
  if (one.power === null || one.steps.length === 0) return null;
  if (
    change === "create" ||
    before === null ||
    after === null ||
    sameSteps(before.steps, after.steps)
  ) {
    return (
      <PowerChart
        steps={one.steps}
        power={one.power}
        seconds={one.durationSeconds}
        caption={change === "delete" ? text.say("coachChat.workout.now") : undefined}
      />
    );
  }
  const longest = Math.max(before.durationSeconds, after.durationSeconds);
  return (
    <div className="grid gap-2">
      {([before, after] as const).map((value, index) =>
        value.power === null || value.steps.length === 0 ? null : (
          <PowerChart
            key={index}
            steps={value.steps}
            power={value.power}
            seconds={value.durationSeconds}
            caption={text.say(
              index === 0 ? "coachChat.workout.now" : "coachChat.workout.afterSend",
            )}
            share={value.durationSeconds / longest}
          />
        ),
      )}
    </div>
  );
}

/** One workout in full: what changed, facts, charts, text, steps and the time mismatch (FR-011). */
export function OneWorkout(props: {
  readonly item: WorkoutCardItem;
  readonly updatedFrom: WorkoutFacts | null;
}): ReactElement {
  const text = useWorkoutText();
  const { item, updatedFrom } = props;
  const { before, after, change, mismatch } = item;
  const updated =
    updatedFrom === null || after === null ? null : text.changes(updatedFrom, after, true);
  const stepsChange =
    change !== "change" || before === null || after === null || after.steps.length === 0
      ? null
      : sameSteps(before.steps, after.steps)
        ? text.say("coachChat.workout.stepsSame")
        : text.changes(before, after, false);
  return (
    <>
      {updated === null ? null : <p className="m-0 text-xs text-ink-2">{updated}</p>}
      <FactsRow facts={oneFacts(text, item)} />
      <Charts item={item} />
      {stepsChange === null ? null : <p className="m-0 text-xs text-ink-2">{stepsChange}</p>}
      <Description item={item} />
      <Steps steps={facts(item).steps} />
      {change === "delete" ? (
        <div className="grid gap-0.5">
          <p className="m-0 text-xs text-ink-2">{text.say("coachChat.workout.afterDelete")}</p>
          <p className="m-0 text-sm text-ink">{text.say("coachChat.workout.nothingThatDay")}</p>
        </div>
      ) : null}
      {mismatch === null ? null : (
        <Line tone="warn">
          {text.say("coachChat.workout.mismatch", {
            asked: text.duration(mismatch.askedSeconds),
            steps: text.duration(mismatch.stepsSeconds),
          })}
        </Line>
      )}
    </>
  );
}
