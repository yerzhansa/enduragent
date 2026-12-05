import type { MorningCheckCard, RideDebriefCard } from "@enduragent/coach-contract";
import { Card } from "@enduragent/ui";
import { useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import type { CoachCardView } from "../../chat/coach-cards";
import { useEnduragentStore } from "../../state/store";
import { ActionRow, FactsRow, type CardAction, type FactItem } from "../kit-next/card-rows";
import { ReceiptRow } from "../kit-next/timeline";
import { useCardText, type CardText } from "./card-text";

export function CoachCardShell(props: {
  readonly cardType: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly facts?: readonly FactItem[];
  readonly body?: ReactNode;
  readonly bodyClamped?: boolean;
  readonly actions: readonly CardAction[];
  readonly actionsDescribedBy?: string;
  readonly error?: string | null;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly pendingNavigationKey?: string;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <Card
      role="region"
      aria-label={props.title}
      data-coach-card={props.cardType}
      data-pending-navigation-card={props.pendingNavigationKey}
      className="min-w-0 gap-2.5 border-line-2 p-5"
    >
      <p className="m-0 text-xs font-semibold tracking-wide text-ink-2 uppercase">
        {props.eyebrow}
      </p>
      <h3
        ref={props.headingRef}
        tabIndex={props.headingRef === undefined ? undefined : -1}
        data-pending-navigation-heading={props.pendingNavigationKey}
        className="m-0 text-base leading-6 font-semibold break-words"
      >
        {props.title}
      </h3>
      {props.facts === undefined ? null : <FactsRow facts={props.facts} />}
      {props.children}
      {props.body === undefined ? null : (
        <p
          className={`m-0 text-sm leading-5 whitespace-pre-line text-ink ${props.bodyClamped === true ? "line-clamp-4" : ""}`}
        >
          {props.body}
        </p>
      )}
      <ActionRow
        actions={props.actions}
        data-pending-navigation-source={props.pendingNavigationKey}
        {...(props.actionsDescribedBy === undefined
          ? {}
          : { role: "group", "aria-describedby": props.actionsDescribedBy })}
      />
      {props.error ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {props.error}
        </p>
      ) : null}
    </Card>
  );
}

export function CardReceipt(props: {
  readonly answeredNow: boolean;
  readonly children: ReactNode;
  readonly cardType: string;
}): ReactElement {
  return (
    <ReceiptRow
      data-coach-card-receipt={props.cardType}
      {...(props.answeredNow ? { role: "status" } : {})}
    >
      {props.children}
    </ReceiptRow>
  );
}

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
    default: {
      const exhaustive: never = card;
      return exhaustive;
    }
  }
}
