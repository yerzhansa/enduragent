import { workoutCardId, type WorkoutCardView, type WorkoutFacts } from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { InfoTooltip } from "@enduragent/ui";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { useEnduragentStore } from "../../../state/store";
import { mayTakeFocus, moveFocus } from "../../focus-landing";
import { CardShell } from "../cards/CardShell";
import { cardAnswered, useCardShown } from "../cards/usage";
import { buttons, facts, isFull, notes, type Press } from "./card-state";
import { handOffFocus } from "../line-focus";
import { Line } from "./Line";
import { ManyWorkouts, StatusRows } from "./ManyWorkouts";
import { OneWorkout } from "./OneWorkout";
import { SameDayChoices, useSameDayChoice } from "./SameDay";
import { useWorkoutText } from "./text";

function useUpdatedFrom(view: WorkoutCardView): WorkoutFacts | null {
  const only = view.workouts.length === 1 ? view.workouts[0] : undefined;
  const current = only?.change === "create" ? only.after : null;
  const { setId, revision } = view;
  const [seen, setSeen] = useState({
    setId,
    revision,
    current,
    before: null as WorkoutFacts | null,
  });
  if (seen.setId !== setId) {
    setSeen({ setId, revision, current, before: null });
  } else if (revision > seen.revision) {
    setSeen({ setId, revision, current, before: seen.current });
  }
  return seen.setId === view.setId ? seen.before : null;
}

function outcomeOf(view: WorkoutCardView, mark: string | undefined): string | null {
  const { state } = view;
  if (mark !== undefined && mark !== "busy" && mark !== "gone") return `mark:${mark}`;
  if (state.kind === "partial" || state.kind === "unsure" || state.kind === "expired") {
    return state.kind;
  }
  if (state.kind !== "ready") return null;
  return ["changed", "unreachable", "not-connected"].includes(state.note) ? state.note : null;
}

interface Pressed {
  readonly control: Element;
  state: string | null;
  fresh: boolean;
}

function useCardFocus(view: WorkoutCardView, mark: string | undefined) {
  const root = useRef<HTMLDivElement>(null);
  const pressed = useRef<Pressed | null>(null);
  const cardId = workoutCardId(view.setId);
  const outcome = outcomeOf(view, mark);
  const state = outcomeOf(view, undefined);
  const marked = mark === undefined || mark === "busy" || mark === "gone" ? null : mark;
  const busy = mark === "busy";
  useLayoutEffect(() => {
    const card = root.current;
    return () => {
      if (card !== null && mayTakeFocus({ leaving: card })) handOffFocus(cardId, card);
    };
  }, [cardId]);
  useLayoutEffect(() => {
    const card = root.current;
    const press = pressed.current;
    if (press === null || card === null) return;
    if (state !== press.state) {
      press.state = state;
      press.fresh = true;
    }
    if (busy) return;
    if (marked !== null) press.fresh = true;
    if (!press.fresh || outcome === null) return;
    pressed.current = null;
    moveFocus(card.querySelector<HTMLElement>("[data-outcome]"), { pressedIn: press.control });
  }, [outcome, state, marked, busy]);
  const press = () => {
    const active = document.activeElement;
    pressed.current =
      active !== null && root.current?.contains(active) === true
        ? { control: active, state, fresh: false }
        : null;
  };
  return { root, pressed: press, outcome };
}

function Card(props: { readonly view: WorkoutCardView }): ReactElement {
  const text = useWorkoutText();
  const { say } = text;
  const { view } = props;
  const { state, workouts } = view;
  const key = `workout:${view.setId}`;
  const mark = useEnduragentStore((store) => store.coachChat.actions[key]);
  const chat = useEnduragentStore((store) => store.coachChatActions);
  const requestSignIn = useEnduragentStore((store) => store.requestIntervalsSignIn);
  const connect = (): void => {
    cardAnswered("workout", "sign-in");
    requestSignIn();
  };
  useCardShown("workout", workoutCardId(view.setId), state.kind !== "expired");
  const updatedFrom = useUpdatedFrom(view);
  const sameDay = useSameDayChoice(view);
  const one = workouts.length === 1 ? workouts[0] : undefined;
  const full = isFull(state);
  const replacing = view.sameDay !== undefined && sameDay.choice === "replace";
  const focus = useCardFocus(view, mark);
  const press = (press: Press) => {
    focus.pressed();
    void chat?.act(key, {
      kind: "workout",
      setId: view.setId,
      revision: view.revision,
      press,
      ...(press === "send" && view.sameDay !== undefined ? { sameDay: sameDay.choice } : {}),
    });
  };

  const eyebrow =
    one === undefined
      ? say(
          workouts.every(({ change }) => change === "create")
            ? "coachChat.workout.newSet"
            : "coachChat.workout.changeSet",
          { count: workouts.length },
        )
      : one.change !== "create"
        ? say("coachChat.workout.change")
        : say(one.sport === "strength" ? "coachChat.workout.newStrength" : "coachChat.workout.new");
  const title =
    one === undefined
      ? say(
          workouts.some(({ sport }) => sport === "strength")
            ? "coachChat.workout.workoutsTitle"
            : "coachChat.workout.ridesTitle",
          {
            number: text.count(workouts.length),
            dates: text.dates(workouts.map((item) => facts(item).date)),
          },
        )
      : one.change === "create"
        ? facts(one).name
        : say(
            one.change === "change"
              ? "coachChat.workout.changeTitle"
              : "coachChat.workout.deleteTitle",
            {
              name: facts(one).name,
            },
          );
  const changed = mark === "changed" || (state.kind === "ready" && state.note === "changed");
  const failed = mark !== undefined && !["busy", "changed", "gone"].includes(mark);
  const said = notes(text, view, changed, replacing);
  const outcomeLine = !failed && focus.outcome !== null && said.length > 0;
  const actions = buttons(text, view, press, connect, replacing && full).map((action, index) => ({
    ...action,
    id: String(index),
    emphasis: action.emphasis ?? (index === 0 ? ("primary" as const) : ("secondary" as const)),
    disabled: action.disabled === true || mark === "busy",
  }));
  const helper: CatalogKey =
    one === undefined
      ? "coachChat.workout.askBefore"
      : one.change === "create"
        ? "coachChat.workout.separate"
        : one.change === "change"
          ? "coachChat.workout.replaces"
          : "coachChat.workout.removes";

  return (
    <CardShell
      ref={focus.root}
      card="workout"
      eyebrow={eyebrow}
      title={title}
      corner={
        updatedFrom === null ? null : (
          <span className="inline-flex h-5 items-center rounded-chip bg-brand-soft px-1.5 text-xs font-medium text-brand">
            {say("coachChat.workout.updated")}
          </span>
        )
      }
      actions={actions}
      error={failed ? say("coachChat.actionFailed") : null}
      busy={mark === "busy" || state.kind === "sending" || state.kind === "updating"}
    >
      {!full && one !== undefined && one.change !== "create" ? (
        <p className="m-0 text-xs text-ink-2">
          {say("coachChat.workout.dayDuration", {
            date: text.day(facts(one).date),
            duration: text.duration(facts(one).durationSeconds),
          })}
        </p>
      ) : null}
      {full && one !== undefined ? <OneWorkout item={one} updatedFrom={updatedFrom} /> : null}
      {full && one === undefined ? <ManyWorkouts workouts={workouts} /> : null}
      {!full && one === undefined ? (
        <StatusRows
          workouts={workouts}
          otherAccount={state.kind === "expired" && state.cause === "account-changed"}
          outcome={!failed && focus.outcome !== null && said.length === 0}
        />
      ) : null}
      {full && view.sameDay !== undefined ? (
        <SameDayChoices
          sameDay={view.sameDay}
          choice={sameDay.choice}
          disabled={state.kind !== "ready" || mark === "busy"}
          onChoose={sameDay.choose}
        />
      ) : null}
      {said.map(([tone, line], index) => (
        <Line key={index} tone={tone} outcome={outcomeLine && index === 0}>
          {line}
        </Line>
      ))}
      {full ? (
        <p className="m-0 flex min-h-6 items-center gap-0.5 text-xs text-ink-2">
          <span className="min-w-0 wrap-anywhere">{say(helper)}</span>
          {helper === "coachChat.workout.separate" ? (
            <InfoTooltip
              label={say("coachChat.workout.sendingInfoLabel")}
              title={say("coachChat.workout.sendingInfoLabel")}
            >
              {say("coachChat.workout.sendingInfo")}
            </InfoTooltip>
          ) : null}
        </p>
      ) : null}
    </CardShell>
  );
}

export function WorkoutCard(): ReactElement | null {
  const view = useEnduragentStore((store) => store.coachChat.state?.workout ?? null);
  return view === null ? null : <Card view={view} />;
}
