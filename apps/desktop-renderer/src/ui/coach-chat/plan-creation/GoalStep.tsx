import type {
  PlanCreationCardModel,
  PlanCreationFocus,
  PlanCreationInputGoal,
} from "@enduragent/coach-contract";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useId, useState, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { RadioRow } from "../../kit/RadioRow";
import { SegmentedPill } from "../../kit/SegmentedPill";
import { Stepper } from "../../kit/Stepper";
import { SectionLabel } from "./parts";
import { FOCUS_DETAILS, FOCUS_LABELS, type PlanCreationText } from "./text";

const FOCUSES: readonly PlanCreationFocus[] = ["raise-ftp", "endurance", "climbing", "general"];
const MIN_WEEKS = 4;
const MAX_WEEKS = 24;

type Length = "8" | "12" | "other";

function initialLength(goal: PlanCreationInputGoal | null): {
  readonly length: Length;
  readonly other: number;
} {
  if (goal?.kind !== "focus") return { length: "8", other: 10 };
  if (goal.weeks === 8 || goal.weeks === 12)
    return { length: goal.weeks === 8 ? "8" : "12", other: 10 };
  return { length: "other", other: goal.weeks };
}

function AnotherEvent(props: {
  readonly text: PlanCreationText;
  readonly id: string;
  readonly initial: { readonly name: string; readonly date: string };
  readonly disabled: boolean;
  readonly onSubmit: (name: string, date: string) => void;
}): ReactElement {
  const { say } = props.text;
  const [name, setName] = useState(props.initial.name);
  const [date, setDate] = useState(props.initial.date);
  const ready = name.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/u.test(date);
  return (
    <form
      id={props.id}
      className="ml-9.5 grid gap-2 pt-1 pr-2 pb-2"
      data-parity="goal.another-event"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) props.onSubmit(name.trim(), date);
      }}
    >
      <label className="grid gap-1 text-xs leading-4 text-ink-2">
        {say("coachChat.planCreation.goal.eventName")}
        <input
          value={name}
          maxLength={512}
          onChange={(event) => setName(event.currentTarget.value)}
          className="h-8 rounded-ctl border border-line-2 bg-surface px-3 text-sm leading-5 text-ink outline-none focus:border-ring"
        />
      </label>
      <label className="grid gap-1 text-xs leading-4 text-ink-2">
        {say("coachChat.planCreation.goal.eventDate")}
        <input
          type="date"
          value={date}
          onChange={(event) => setDate(event.currentTarget.value)}
          className="h-8 w-44 rounded-ctl border border-line-2 bg-surface px-3 text-sm leading-5 text-ink outline-none focus:border-ring"
        />
      </label>
      <div>
        <Button
          type="submit"
          size="xs"
          data-usage="plan-creation.goal.use-event"
          disabled={props.disabled || !ready}
        >
          {say("coachChat.planCreation.goal.useEvent")}
        </Button>
      </div>
    </form>
  );
}

export function GoalStep(props: {
  readonly model: PlanCreationCardModel;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
  readonly onSet: (goal: PlanCreationInputGoal) => void;
}): ReactElement {
  const { say, whole, shortDate } = props.text;
  const goal = props.model.goal;
  const anotherId = useId();
  const otherId = useId();
  const otherLabelId = useId();
  const [anotherOpen, setAnotherOpen] = useState(goal?.kind === "event-manual");
  const [{ length, other }, setLength] = useState(() => initialLength(goal));
  const weeks = length === "other" ? other : Number(length);
  const weeksLabel = (count: number): string =>
    say("coachChat.planCreation.goal.weeks", { count, weeks: whole(count) });
  const another = (
    <>
      <RadioRow
        data-parity="goal.another"
        checked={goal?.kind === "event-manual"}
        dashed
        label={say("coachChat.planCreation.goal.another")}
        detail={say("coachChat.planCreation.goal.anotherDetail")}
        trailing="expand"
        expanded={anotherOpen}
        controls={anotherOpen ? anotherId : undefined}
        disabled={props.disabled}
        onSelect={() => setAnotherOpen((open) => !open)}
      />
      {anotherOpen ? (
        <AnotherEvent
          text={props.text}
          id={anotherId}
          initial={
            goal?.kind === "event-manual"
              ? { name: goal.name, date: goal.date }
              : { name: "", date: "" }
          }
          disabled={props.disabled}
          onSubmit={(name, date) => props.onSet({ kind: "event-manual", name, date })}
        />
      ) : null}
    </>
  );
  const races = props.model.candidates.length > 0;
  return (
    <>
      {races ? (
        <div className="px-4 pt-3 pb-1">
          <SectionLabel>{say("coachChat.planCreation.goal.calendar")}</SectionLabel>
        </div>
      ) : null}
      <div
        role="radiogroup"
        aria-label={say("coachChat.planCreation.goal.races")}
        className={`flex flex-col px-2 ${races ? "" : "pt-2"}`}
        data-parity="goal.races"
      >
        {props.model.candidates.map((candidate) => (
          <RadioRow
            key={candidate.candidateId}
            data-parity="goal.race"
            checked={goal?.kind === "event-candidate" && goal.candidateId === candidate.candidateId}
            label={candidate.name}
            detail={
              candidate.priority === null
                ? say("coachChat.planCreation.goal.raceDetail", {
                    date: shortDate(candidate.date),
                    count: candidate.weeksAway,
                    weeks: whole(candidate.weeksAway),
                  })
                : say("coachChat.planCreation.goal.raceDetailPriority", {
                    date: shortDate(candidate.date),
                    priority: candidate.priority,
                    count: candidate.weeksAway,
                    weeks: whole(candidate.weeksAway),
                  })
            }
            trailing="next"
            disabled={props.disabled}
            onSelect={() =>
              props.onSet({ kind: "event-candidate", candidateId: candidate.candidateId })
            }
          />
        ))}
        {another}
      </div>
      <div className="mx-4 mt-2 border-t border-line" />
      <div className="flex flex-wrap items-center gap-3 px-4 pt-3 pb-2">
        <span className="flex-1">
          <SectionLabel>{say("coachChat.planCreation.goal.fitnessFor")}</SectionLabel>
        </span>
        <SegmentedPill<Length>
          label={say("coachChat.planCreation.goal.length")}
          data-parity="goal.length"
          disabled={props.disabled}
          value={length}
          onChange={(next) => setLength((current) => ({ ...current, length: next }))}
          options={[
            { value: "8", label: weeksLabel(8) },
            { value: "12", label: weeksLabel(12) },
            {
              value: "other",
              label: say("coachChat.planCreation.goal.other"),
              ariaLabel: say("coachChat.planCreation.goal.otherLabel"),
              title: length === "other" ? undefined : say("coachChat.planCreation.goal.otherTitle"),
              expanded: length === "other",
              controls: length === "other" ? otherId : undefined,
              trailing:
                length === "other" ? (
                  <ChevronUp className="size-3" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-3" aria-hidden="true" />
                ),
            },
          ]}
        />
        {length === "other" ? (
          <div id={otherId}>
            <span id={otherLabelId} className="sr-only">
              {say("coachChat.planCreation.goal.otherStepper")}
            </span>
            <Stepper
              compact
              tone="brand"
              data-parity="goal.length-stepper"
              labelledBy={otherLabelId}
              value={weeksLabel(other)}
              decreaseLabel={say("coachChat.planCreation.goal.fewerWeeks")}
              increaseLabel={say("coachChat.planCreation.goal.moreWeeks")}
              canDecrease={other > MIN_WEEKS}
              canIncrease={other < MAX_WEEKS}
              disabled={props.disabled}
              onDecrease={() => setLength((current) => ({ ...current, other: current.other - 1 }))}
              onIncrease={() => setLength((current) => ({ ...current, other: current.other + 1 }))}
            />
          </div>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2 px-4 pb-4" data-parity="goal.focus">
        {FOCUSES.map((focus) => {
          const chosen = goal?.kind === "focus" && goal.focus === focus;
          return (
            <button
              key={focus}
              type="button"
              aria-pressed={chosen}
              disabled={props.disabled}
              data-parity="goal.focus-tile"
              data-usage="plan-creation.goal.choose-focus"
              onClick={() => props.onSet({ kind: "focus", focus, weeks })}
              className={`flex flex-col items-start gap-0.5 rounded-ctl border px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default ${
                chosen ? "border-brand bg-brand-soft" : "border-line bg-surface"
              }`}
            >
              <span className="text-sm leading-5 font-medium text-ink">
                {say(FOCUS_LABELS[focus])}
              </span>
              <span className="text-xs leading-4 text-ink-2">{say(FOCUS_DETAILS[focus])}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
