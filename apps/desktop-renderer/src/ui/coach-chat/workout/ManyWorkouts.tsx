import type { WorkoutCardItem } from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { cn } from "@enduragent/ui";
import { ChevronDown } from "lucide-react";
import { useState, type ReactElement } from "react";
import { FactsRow } from "../../kit-next/card-rows";
import { facts, type Delivery, type Tone } from "./card-state";
import { ICON } from "./Line";
import { MiniChart } from "./PowerChart";
import { Steps } from "./steps";
import { useWorkoutText } from "./text";

const ROW: Readonly<Record<Delivery, [CatalogKey, Tone]>> = {
  "not-tried": ["coachChat.workout.row.notSent", "neutral"],
  sent: ["coachChat.workout.row.sent", "ok"],
  refused: ["coachChat.workout.row.refused", "danger"],
  unreachable: ["coachChat.workout.row.unreachable", "danger"],
  "not-connected": ["coachChat.workout.row.notConnected", "danger"],
  unknown: ["coachChat.workout.row.unsure", "warn"],
};

function WorkoutRow(props: { readonly item: WorkoutCardItem }): ReactElement {
  const text = useWorkoutText();
  const [open, setOpen] = useState(false);
  const one = facts(props.item);
  const detail: CatalogKey =
    props.item.delivery === "sent"
      ? "coachChat.workout.rowSent"
      : props.item.change === "create"
        ? "coachChat.workout.rowNew"
        : props.item.change === "change"
          ? "coachChat.workout.rowChange"
          : "coachChat.workout.rowDelete";
  return (
    <li className="flex flex-col gap-2 py-2.5 not-first:border-t not-first:border-line">
      <div className="flex items-center gap-3">
        <MiniChart steps={one.steps} power={one.power} />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-sm font-semibold wrap-anywhere">{one.name}</p>
          <p className="m-0 text-xs text-ink-2">
            {text.say(detail, {
              date: text.day(one.date),
              duration: text.duration(one.durationSeconds),
            })}
          </p>
        </div>
        {one.steps.length === 0 ? null : (
          <button
            type="button"
            data-usage="chat.workout.toggle-steps"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-ctl px-2.5 text-sm font-medium text-ink hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {text.say(open ? "coachChat.workout.hideSteps" : "coachChat.workout.steps")}
            <ChevronDown aria-hidden="true" className={cn("size-3.5", open && "rotate-180")} />
          </button>
        )}
      </div>
      {open ? <Steps steps={one.steps} /> : null}
    </li>
  );
}

export function ManyWorkouts(props: {
  readonly workouts: readonly WorkoutCardItem[];
}): ReactElement {
  const text = useWorkoutText();
  const { say } = text;
  const toSend = props.workouts.filter(({ delivery }) => delivery !== "sent");
  const someSent = toSend.length < props.workouts.length;
  const allNew = props.workouts.every(({ change }) => change === "create");
  const seconds = toSend.reduce((total, item) => total + facts(item).durationSeconds, 0);
  return (
    <>
      <FactsRow
        facts={[
          someSent
            ? {
                id: "workouts",
                label: say("coachChat.workout.stillToSend"),
                value: say("coachChat.workout.workoutCount", { count: toSend.length }),
              }
            : {
                id: "workouts",
                label: say("coachChat.workout.workouts"),
                value: allNew
                  ? say("coachChat.workout.workoutsNew", { count: toSend.length })
                  : say("coachChat.workout.workoutCount", { count: toSend.length }),
              },
          { id: "time", label: say("coachChat.workout.totalTime"), value: text.duration(seconds) },
        ]}
      />
      <ul className="m-0 list-none border-b border-line p-0">
        {props.workouts.map((item) => (
          <WorkoutRow key={item.id} item={item} />
        ))}
      </ul>
    </>
  );
}

export function StatusRows(props: {
  readonly workouts: readonly WorkoutCardItem[];
  readonly otherAccount: boolean;
  readonly outcome?: boolean;
}): ReactElement {
  const text = useWorkoutText();
  const outcome = props.outcome === true;
  return (
    <ul
      data-outcome={outcome ? "" : undefined}
      tabIndex={outcome ? -1 : undefined}
      className="m-0 grid list-none gap-2.5 p-0 focus:outline-none"
    >
      {props.workouts.map((item) => {
        const [key, tone] =
          item.delivery === "sent" && props.otherAccount
            ? (["coachChat.workout.row.sentFirst", "ok"] as const)
            : ROW[item.delivery];
        const one = facts(item);
        return (
          <li
            key={item.id}
            data-tone={tone}
            className="m-0 flex items-start gap-2 text-sm text-ink"
          >
            {ICON[tone]}
            <span className="min-w-0 wrap-anywhere">
              {text.say(key, { name: one.name, date: text.day(one.date) })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
