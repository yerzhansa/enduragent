import type { SameDayChoice, WorkoutCardView } from "@enduragent/coach-contract";
import { cn } from "@enduragent/ui";
import { useId, useState, type ReactElement } from "react";
import { useWorkoutText } from "./text";

export type SameDay = NonNullable<WorkoutCardView["sameDay"]>;

export function useSameDayChoice(view: WorkoutCardView): {
  readonly choice: SameDayChoice;
  choose(choice: SameDayChoice): void;
} {
  const { setId, revision } = view;
  const given = view.sameDay?.choice ?? "alongside";
  const [picked, setPicked] = useState({ setId, revision, choice: given });
  const current = picked.setId === setId && picked.revision === revision;
  if (!current) setPicked({ setId, revision, choice: given });
  return {
    choice: current ? picked.choice : given,
    choose: (choice) => setPicked({ setId, revision, choice }),
  };
}

function Option(props: {
  readonly name: string;
  readonly value: SameDayChoice;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly help: string;
  readonly onChoose: (choice: SameDayChoice) => void;
}): ReactElement {
  return (
    <label
      className={cn(
        "flex min-w-0 flex-1 basis-56 cursor-pointer items-start gap-2.5 rounded-ctl border bg-surface px-3 py-2.5",
        props.checked ? "border-brand" : "border-line-2",
        props.disabled && "cursor-default opacity-64",
      )}
    >
      <input
        type="radio"
        data-usage="chat.workout.same-day"
        name={props.name}
        value={props.value}
        checked={props.checked}
        disabled={props.disabled}
        onChange={() => props.onChoose(props.value)}
        className="mt-0.5 size-4 shrink-0 accent-brand"
      />
      <span className="grid min-w-0 gap-0.5">
        <span className="text-sm font-medium wrap-anywhere text-ink">{props.label}</span>
        <span className="text-xs text-ink-2">{props.help}</span>
      </span>
    </label>
  );
}

export function SameDayChoices(props: {
  readonly sameDay: SameDay;
  readonly choice: SameDayChoice;
  readonly disabled: boolean;
  readonly onChoose: (choice: SameDayChoice) => void;
}): ReactElement {
  const text = useWorkoutText();
  const { say, list } = text;
  const id = useId();
  const rides = props.sameDay.planRides;
  const names = list(rides.map(({ name }) => name));
  const said = rides.map(({ name, durationSeconds }) =>
    durationSeconds === null
      ? name
      : say("coachChat.workout.sameDay.ride", { name, duration: text.duration(durationSeconds) }),
  );
  return (
    <div role="radiogroup" aria-labelledby={id} className="grid" data-same-day={props.choice}>
      <p id={id} className="m-0 pb-2 text-sm font-medium text-ink">
        {say("coachChat.workout.sameDay.planHas", { rides: list(said) })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Option
          name={id}
          value="alongside"
          checked={props.choice === "alongside"}
          disabled={props.disabled}
          label={say("coachChat.workout.sameDay.addAlongside")}
          help={say("coachChat.workout.sameDay.addAlongsideHelp")}
          onChoose={props.onChoose}
        />
        <Option
          name={id}
          value="replace"
          checked={props.choice === "replace"}
          disabled={props.disabled}
          label={say("coachChat.workout.sameDay.replacePlanRide", { name: names })}
          help={say("coachChat.workout.sameDay.replacePlanRideHelp")}
          onChoose={props.onChoose}
        />
      </div>
    </div>
  );
}
