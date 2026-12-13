import type {
  ChatAction,
  WorkoutCardItem,
  WorkoutCardView,
  WorkoutFacts,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { cn, InfoTooltip } from "@enduragent/ui";
import { ChevronDown, Circle, CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
import { useEnduragentStore } from "../../../state/store";
import { FactsRow, type CardAction, type FactItem } from "../../kit-next/card-rows";
import { CardShell, CardText } from "../cards/CardShell";
import { MiniChart, PowerChart } from "./PowerChart";
import { Steps } from "./steps";
import { sameSteps, useWorkoutText, type WorkoutText } from "./text";

type Press = Extract<ChatAction, { kind: "workout" }>["press"];
type State = WorkoutCardView["state"];
type Delivery = WorkoutCardItem["delivery"];
type Tone = "warn" | "danger" | "ok" | "plain";

const NOT_SENT_ONE: Readonly<Record<Delivery, CatalogKey>> = {
  "not-tried": "coachChat.workout.one.notSent",
  sent: "coachChat.workout.one.notSent",
  refused: "coachChat.workout.one.refused",
  unreachable: "coachChat.workout.one.unreachable",
  "not-connected": "coachChat.workout.one.notConnected",
  unknown: "coachChat.workout.one.notSent",
};

const ROW: Readonly<Record<Delivery, [CatalogKey, Tone]>> = {
  "not-tried": ["coachChat.workout.row.notSent", "plain"],
  sent: ["coachChat.workout.row.sent", "ok"],
  refused: ["coachChat.workout.row.refused", "danger"],
  unreachable: ["coachChat.workout.row.unreachable", "danger"],
  "not-connected": ["coachChat.workout.row.notConnected", "danger"],
  unknown: ["coachChat.workout.row.unsure", "warn"],
};

const EXPIRED: Readonly<
  Record<Exclude<Extract<State, { kind: "expired" }>["cause"], "day-passed">, CatalogKey>
> = {
  past: "coachChat.workout.past",
  "not-ours": "coachChat.workout.notOurs",
  deleted: "coachChat.workout.deletedThere",
  "account-changed": "coachChat.workout.accountChanged",
};

const ICON = {
  warn: <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />,
  danger: <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />,
  ok: <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ok" />,
  plain: <Circle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-3" />,
} as const;

const facts = (item: WorkoutCardItem): WorkoutFacts => (item.after ?? item.before) as WorkoutFacts;

/** The full card shows while the workout can still be reviewed and sent. */
function isFull(state: State): boolean {
  return (
    state.kind === "updating" ||
    state.kind === "sending" ||
    (state.kind === "ready" && ["none", "changed", "day-changed"].includes(state.note))
  );
}

function Line(props: { readonly tone: Tone; readonly children: ReactNode }): ReactElement {
  return (
    <p className="m-0 flex items-start gap-2 text-sm text-ink">
      {props.tone === "plain" ? null : ICON[props.tone]}
      <span className="min-w-0 wrap-anywhere">{props.children}</span>
    </p>
  );
}

function Changed(props: { readonly before: string; readonly after: string }): ReactNode {
  if (props.before === props.after) return props.after;
  const text = `${props.before} → ${props.after}`;
  return <span className="-ml-1 rounded-chip bg-brand-soft px-1">{text}</span>;
}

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

function OneWorkout(props: {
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

function ManyWorkouts(props: { readonly workouts: readonly WorkoutCardItem[] }): ReactElement {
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

function StatusRows(props: {
  readonly workouts: readonly WorkoutCardItem[];
  readonly otherAccount: boolean;
}): ReactElement {
  const text = useWorkoutText();
  return (
    <ul className="m-0 grid list-none gap-2.5 p-0">
      {props.workouts.map((item) => {
        const [key, tone] =
          item.delivery === "sent" && props.otherAccount
            ? (["coachChat.workout.row.sentFirst", "ok"] as const)
            : ROW[item.delivery];
        const one = facts(item);
        return (
          <li key={item.id} className="m-0 flex items-start gap-2 text-sm text-ink">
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

function notes(text: WorkoutText, view: WorkoutCardView, changed: boolean): [Tone, string][] {
  const { say } = text;
  const { state, workouts } = view;
  const one = workouts.length === 1 ? workouts[0] : undefined;
  const said: [Tone, string][] = [];
  if (changed) said.push(["warn", say("coachChat.workout.justChanged")]);
  if (state.kind === "ready" && state.note === "day-changed") {
    const days = state.newOnDay.map(({ date }) => date);
    const dates = days.length === 0 ? workouts.map((item) => facts(item).date) : days;
    said.push([
      "warn",
      say("coachChat.workout.dayChanged", { date: text.dates([...new Set(dates)]) }),
    ]);
    if (state.newOnDay.length > 0) {
      const named = state.newOnDay.map(({ name, durationSeconds }) =>
        durationSeconds === null
          ? name
          : say("coachChat.workout.newOnDayItem", {
              name,
              duration: text.duration(durationSeconds),
            }),
      );
      said.push(["plain", say("coachChat.workout.newOnDay", { workouts: named.join(", ") })]);
    }
  }
  if (state.kind === "ready" && state.note === "not-connected") {
    said.push(["warn", say("coachChat.workout.notConnected")]);
  }
  if (state.kind === "ready" && state.note === "unreachable") {
    said.push(["warn", say("coachChat.workout.unreachable")]);
  }
  if (state.kind === "unsure") {
    const key = state.checking === "check-again" ? "unsureWaits" : "unsure";
    said.push(["warn", say(`coachChat.workout.${key}`)]);
  }
  if (state.kind === "partial" && one !== undefined) {
    said.push(["warn", say(NOT_SENT_ONE[one.delivery])]);
  }
  if (state.kind === "expired") {
    const anyGone = workouts.some(({ delivery }) => delivery === "sent" || delivery === "unknown");
    const sentence =
      state.cause !== "day-passed"
        ? say(EXPIRED[state.cause])
        : anyGone
          ? say("coachChat.workout.dayPassedSome")
          : one === undefined
            ? say("coachChat.workout.dayPassedNone")
            : say("coachChat.workout.dayPassed", { date: text.day(facts(one).date) });
    said.push(["warn", sentence]);
  }
  return said;
}

function buttons(
  text: WorkoutText,
  view: WorkoutCardView,
  press: (press: Press) => void,
  connect: () => void,
): CardAction[] {
  const { say } = text;
  const { state, workouts } = view;
  const one = workouts.length === 1 ? workouts[0] : undefined;
  const deletes = one?.change === "delete";
  const off = (label: string): CardAction => ({
    id: label,
    label,
    onClick: () => undefined,
    disabled: true,
  });
  const on = (label: string, onClick: () => void): CardAction => ({ id: label, label, onClick });
  const cancel = on(say("coachChat.workout.cancel"), () => press("cancel"));
  const dismiss = on(say("coachChat.workout.dismiss"), () => press("dismiss"));
  const send =
    one === undefined
      ? say("coachChat.workout.sendMany", {
          count: workouts.filter(({ delivery }) => delivery !== "sent").length,
        })
      : say(deletes ? "coachChat.workout.delete" : "coachChat.workout.send");
  switch (state.kind) {
    case "updating":
      return [off(say("coachChat.workout.updating")), { ...cancel, disabled: true }];
    case "sending":
      return [
        off(say(deletes ? "coachChat.workout.deleting" : "coachChat.workout.sending")),
        { ...cancel, disabled: true },
      ];
    case "ready":
      if (state.note === "not-connected")
        return [on(say("coachChat.workout.connect"), connect), cancel];
      if (state.note === "unreachable")
        return [on(say("coachChat.workout.tryAgain"), () => press("send")), cancel];
      return [on(send, () => press("send")), cancel];
    case "partial": {
      const someSent = workouts.some(({ delivery }) => delivery === "sent");
      const label = say(
        someSent ? "coachChat.workout.retryRemaining" : "coachChat.workout.tryAgain",
      );
      return [on(label, () => press("retry-remaining")), dismiss];
    }
    case "unsure": {
      const check = on(say("coachChat.workout.checkAgain"), () => press("check-again"));
      const checking = off(say("coachChat.workout.checking"));
      if (state.checking === "dismiss") return [{ ...check, disabled: true }, checking];
      if (state.checking === "check-again") return [checking, dismiss];
      return [check, dismiss];
    }
    case "expired":
      return [dismiss];
  }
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
