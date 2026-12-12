import type { MorningCheckCard, RideDebriefCard } from "@enduragent/coach-contract";
import { useRef, useState, type ReactElement } from "react";
import type { CoachCardView } from "../../chat/coach-cards";
import { useEnduragentStore } from "../../state/store";
import type { FactItem } from "../kit-next/card-rows";
import { CardReceipt, CoachCardShell, dayEnded } from "./coach-card-shell";
import { MissedWorkout, WeekReview } from "./PlanWeekCards";
import { SyncProblem } from "./SyncProblemCard";
import { dateKeyOf, useCardText, type CardText } from "./card-text";

function rideTitle(card: RideDebriefCard, text: CardText): string {
  return [
    card.title.name ?? text.say("chat.card.rideDebrief.untitled"),
    card.title.durationS === null ? null : text.duration(card.title.durationS),
    card.title.distanceM === null ? null : text.distance(card.title.distanceM),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function RideDebrief(props: { readonly view: CoachCardView; readonly card: RideDebriefCard }) {
  const text = useCardText();
  const actions = useEnduragentStore((store) => store.coachCardActions);
  const { card } = props;
  const facts = card.facts;
  return (
    <CoachCardShell
      cardType={card.cardType}
      eyebrow={text.say("chat.card.rideDebrief.eyebrow", {
        time: text.clock(props.view.occurredAtMs),
      })}
      title={rideTitle(card, text)}
      facts={[
        {
          id: "load",
          label: text.say("chat.card.rideDebrief.load"),
          value: facts.load === null ? null : text.integer(facts.load),
        },
        {
          id: "intensity",
          label: text.say("chat.card.rideDebrief.intensity"),
          value: facts.intensity === null ? null : text.intensity(facts.intensity),
        },
        {
          id: "average-power",
          label: text.say("chat.card.rideDebrief.averagePower"),
          value: facts.averagePowerW === null ? null : text.watts(facts.averagePowerW),
        },
        {
          id: "average-heart-rate",
          label: text.say("chat.card.rideDebrief.averageHeartRate"),
          value: facts.averageHeartRateBpm === null ? null : text.bpm(facts.averageHeartRateBpm),
        },
      ]}
      body={card.body}
      bodyClamped
      actions={[
        {
          id: "open-activity-review",
          label: text.say("chat.card.rideDebrief.open"),
          disabled: actions === null,
          onClick: () => actions?.openRide(card.activityId),
        },
      ]}
    />
  );
}

function easierDraft(card: MorningCheckCard, text: CardText): string {
  const ask = text.say("chat.card.morningCheck.easierAsk", { workout: card.workout.name });
  const sleep = card.facts.sleepS === null ? null : text.duration(card.facts.sleepS);
  const change = card.facts.hrv?.changePercent ?? null;
  const percent = change !== null && change < 0 ? text.integer(Math.abs(change)) : null;
  if (sleep !== null && percent !== null) {
    return `${ask} ${text.say("chat.card.morningCheck.easierSleepHrv", { sleep, percent })}`;
  }
  if (sleep !== null) return `${ask} ${text.say("chat.card.morningCheck.easierSleep", { sleep })}`;
  if (percent !== null)
    return `${ask} ${text.say("chat.card.morningCheck.easierHrv", { percent })}`;
  return ask;
}

function morningFacts(card: MorningCheckCard, text: CardText): readonly FactItem[] {
  const { hrv, sleepS, form, restingHeartRateBpm } = card.facts;
  return [
    {
      id: "hrv",
      label: text.say("chat.card.morningCheck.hrv"),
      value:
        hrv === null
          ? null
          : hrv.changePercent === null
            ? text.say("chat.card.morningCheck.hrvMs", { ms: text.integer(hrv.ms) })
            : text.say("chat.card.morningCheck.hrvValue", {
                ms: text.integer(hrv.ms),
                change: text.signedPercent(hrv.changePercent),
              }),
    },
    {
      id: "sleep",
      label: text.say("chat.card.morningCheck.sleep"),
      value: sleepS === null ? null : text.duration(sleepS),
    },
    {
      id: "form",
      label: text.say("chat.card.morningCheck.form"),
      value: form === null ? null : text.signed(form),
    },
    {
      id: "resting-heart-rate",
      label: text.say("chat.card.morningCheck.restingHeartRate"),
      value: restingHeartRateBpm === null ? null : text.bpm(restingHeartRateBpm),
    },
  ];
}

function MorningCheck(props: { readonly view: CoachCardView; readonly card: MorningCheckCard }) {
  const text = useCardText();
  const actions = useEnduragentStore((store) => store.coachCardActions);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const answeredHere = useRef(false);
  const { card, view } = props;
  const workout = card.workout;
  const duration = workout.durationS === null ? null : text.duration(workout.durationS);
  if (view.resolution?.answer === "ride-as-planned") {
    const done = view.resolution.workout;
    return (
      <CardReceipt cardType={card.cardType} answeredNow={answeredHere.current}>
        {done.durationS === null
          ? text.say("chat.card.morningCheck.receiptNoDuration", { workout: done.name })
          : text.say("chat.card.morningCheck.receipt", {
              workout: done.name,
              duration: text.duration(done.durationS),
            })}
      </CardReceipt>
    );
  }
  if (dayEnded(view)) {
    return (
      <CardReceipt cardType={card.cardType} answeredNow={false} tone="neutral">
        {text.say("chat.card.morningCheck.collapsed", {
          day: text.weekdayDayMonth(dateKeyOf(card.localDay)),
        })}
      </CardReceipt>
    );
  }
  const rideAsPlanned = async (): Promise<void> => {
    if (actions === null) return;
    setBusy(true);
    setFailed(false);
    answeredHere.current = true;
    const answered = await actions.answer({ answer: "ride-as-planned", localDay: card.localDay });
    setBusy(false);
    setFailed(!answered);
    answeredHere.current = answered;
  };
  return (
    <CoachCardShell
      cardType={card.cardType}
      eyebrow={text.say("chat.card.morningCheck.eyebrow", { time: text.clock(view.occurredAtMs) })}
      title={
        duration === null
          ? text.say("chat.card.morningCheck.titleNoDuration", { workout: workout.name })
          : text.say("chat.card.morningCheck.title", { workout: workout.name, duration })
      }
      facts={morningFacts(card, text)}
      body={card.body ?? text.say("chat.card.morningCheck.fallback")}
      actions={[
        {
          id: "ride-as-planned",
          label: text.say("chat.card.morningCheck.rideAsPlanned"),
          emphasis: "primary",
          disabled: busy || actions === null,
          onClick: () => void rideAsPlanned(),
        },
        {
          id: "make-it-easier",
          label: text.say("chat.card.morningCheck.makeItEasier"),
          disabled: busy || actions === null,
          onClick: () => actions?.askCoach(easierDraft(card, text)),
        },
      ]}
      error={failed ? text.say("chat.card.answerFailed") : null}
    />
  );
}

export function CoachCard(props: { readonly view: CoachCardView }): ReactElement | null {
  const card = props.view.card;
  switch (card.cardType) {
    case "ride-debrief":
      return <RideDebrief view={props.view} card={card} />;
    case "morning-check":
      return <MorningCheck view={props.view} card={card} />;
    case "missed-workout":
      return <MissedWorkout view={props.view} card={card} />;
    case "week-review":
      return <WeekReview view={props.view} card={card} />;
    case "sync-problem":
      return <SyncProblem view={props.view} card={card} />;
    case "workout":
      return null;
    default: {
      const exhaustive: never = card;
      return exhaustive;
    }
  }
}
