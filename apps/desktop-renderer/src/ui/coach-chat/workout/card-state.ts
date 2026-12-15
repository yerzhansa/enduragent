import type {
  ChatAction,
  WorkoutCardItem,
  WorkoutCardView,
  WorkoutFacts,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import type { CardAction } from "../../kit-next/card-rows";
import type { WorkoutText } from "./text";

export type Press = Extract<ChatAction, { kind: "workout" }>["press"];

type State = WorkoutCardView["state"];

export type Delivery = WorkoutCardItem["delivery"];

export type Tone = "warn" | "danger" | "ok" | "neutral" | "plain";

const NOT_SENT_ONE: Readonly<Record<Delivery, readonly [Tone, CatalogKey]>> = {
  "not-tried": ["neutral", "coachChat.workout.one.notSent"],
  sent: ["neutral", "coachChat.workout.one.notSent"],
  refused: ["danger", "coachChat.workout.one.refused"],
  unreachable: ["danger", "coachChat.workout.one.unreachable"],
  "not-connected": ["danger", "coachChat.workout.one.notConnected"],
  unknown: ["neutral", "coachChat.workout.one.notSent"],
};

const STAYS_IN_PLAN: Readonly<Partial<Record<Delivery, CatalogKey>>> = {
  refused: "coachChat.workout.sameDay.refusedStays",
  unreachable: "coachChat.workout.sameDay.unreachableStays",
  "not-connected": "coachChat.workout.sameDay.notConnectedStays",
};

const EXPIRED: Readonly<
  Record<Exclude<Extract<State, { kind: "expired" }>["cause"], "day-passed">, CatalogKey>
> = {
  past: "coachChat.workout.past",
  "not-ours": "coachChat.workout.notOurs",
  deleted: "coachChat.workout.deletedThere",
  "account-changed": "coachChat.workout.accountChanged",
};

export const facts = (item: WorkoutCardItem): WorkoutFacts =>
  (item.after ?? item.before) as WorkoutFacts;

export function isFull(state: State): boolean {
  return (
    state.kind === "updating" ||
    state.kind === "sending" ||
    (state.kind === "ready" && ["none", "changed", "day-changed"].includes(state.note))
  );
}

export function notes(
  text: WorkoutText,
  view: WorkoutCardView,
  changed: boolean,
  replacing: boolean,
): [Tone, string][] {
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
    said.push(["danger", say("coachChat.workout.notConnected")]);
  }
  if (state.kind === "ready" && state.note === "unreachable") {
    said.push(["danger", say("coachChat.workout.unreachable")]);
  }
  if (state.kind === "unsure") {
    const key = state.checking === "check-again" ? "unsureWaits" : "unsure";
    said.push(["warn", say(`coachChat.workout.${key}`)]);
  }
  if (state.kind === "partial" && one !== undefined) {
    const rides = view.sameDay?.planRides ?? [];
    const stays = replacing && rides.length > 0 ? STAYS_IN_PLAN[one.delivery] : undefined;
    const [tone, key] = NOT_SENT_ONE[one.delivery];
    said.push(
      stays === undefined
        ? [tone, say(key)]
        : [tone, say(stays, { name: text.list(rides.map((ride) => ride.name)) })],
    );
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
    const passedForOne = state.cause === "day-passed" && !anyGone && one !== undefined;
    said.push([passedForOne ? "neutral" : "danger", sentence]);
  }
  return said;
}

export function buttons(
  text: WorkoutText,
  view: WorkoutCardView,
  press: (press: Press) => void,
  connect: () => void,
  replacing: boolean,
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
  const dismiss: CardAction = {
    ...on(say("coachChat.workout.dismiss"), () => press("dismiss")),
    emphasis: "secondary",
  };
  const send = replacing
    ? say("coachChat.workout.sameDay.replaceAndSend")
    : one === undefined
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
