import type { WorkoutCardView, WorkoutFacts } from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { InfoTooltip } from "@enduragent/ui";
import { useState, type ReactElement } from "react";
import { useEnduragentStore } from "../../../state/store";
import { CardShell } from "../cards/CardShell";
import { buttons, facts, isFull, notes, type Press } from "./card-state";
import { Line } from "./Line";
import { ManyWorkouts, StatusRows } from "./ManyWorkouts";
import { OneWorkout } from "./OneWorkout";
import { useWorkoutText } from "./text";

/** B21: the card remembers the version it showed last, to say what an update changed. */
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

function Card(props: { readonly view: WorkoutCardView }): ReactElement {
  const text = useWorkoutText();
  const { say } = text;
  const { view } = props;
  const { state, workouts } = view;
  const key = `workout:${view.setId}`;
  const mark = useEnduragentStore((store) => store.coachChat.actions[key]);
  const chat = useEnduragentStore((store) => store.coachChatActions);
  const connect = useEnduragentStore((store) => store.requestIntervalsSignIn);
  const updatedFrom = useUpdatedFrom(view);
  const one = workouts.length === 1 ? workouts[0] : undefined;
  const full = isFull(state);
  const press = (press: Press) =>
    void chat?.act(key, { kind: "workout", setId: view.setId, revision: view.revision, press });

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
  const actions = buttons(text, view, press, connect).map((action, index) => ({
    ...action,
    emphasis: index === 0 ? ("primary" as const) : ("secondary" as const),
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
        />
      ) : null}
      {notes(text, view, changed).map(([tone, said]) => (
        <Line key={said} tone={tone}>
          {said}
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

/** The workout card in the conversation: review, send, retry or cancel a custom workout. */
export function WorkoutCard(): ReactElement | null {
  const view = useEnduragentStore((store) => store.coachChat.state?.workout ?? null);
  return view === null ? null : <Card view={view} />;
}
