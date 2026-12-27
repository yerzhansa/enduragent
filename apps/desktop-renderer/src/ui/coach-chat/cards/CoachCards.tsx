import {
  KnownCoachCardResolutionSchema,
  KnownCoachCardSchema,
  type MorningCheckCard,
  type RideDebriefCard,
  type SyncProblemCard,
  type TimelinePageItem,
} from "@enduragent/coach-contract";
import type { ReactElement } from "react";
import { localDayOfTime } from "../../../calendar/dates";
import { syncProblemNeedsSignIn } from "../../../state/sync-slice";
import { useEnduragentStore } from "../../../state/store";
import { askSyncFrom } from "../../../training-context/sync-asked-from";
import type { FactItem } from "../../kit-next/card-rows";
import { CardLine, CardShell, CardText, HandOffCard, OwedCardLine } from "./CardShell";
import { WorkoutEntry } from "../workout/WorkoutEntry";
import { MissedWorkout, WeekReview } from "./PlanCards";
import { askFromCard, cardAnswered, useCardShown } from "./usage";
import { useCardText, useDayPassed, type CardText as Text, type CardView } from "./text";

function useResolution(cardId: string) {
  return useEnduragentStore((store) => {
    for (const { entry } of store.coachChat.state?.items ?? []) {
      if (entry.kind === "card-resolved" && entry.cardId === cardId) return entry;
    }
    return null;
  });
}

const ANSWER_KEY = "card-answer";

function useCardAnswer(key: string) {
  const actions = useEnduragentStore((store) => store.coachChatActions);
  const mark = useEnduragentStore((store) => store.coachChat.actions[`${ANSWER_KEY}:${key}`]);
  return {
    busy: mark === "busy" || actions === null,
    failed: mark !== undefined && mark !== "busy",
    answer: async (localDay: string): Promise<void> => {
      const result = await actions?.ask(`${ANSWER_KEY}:${key}`, (client) =>
        client.call("answerCoachCard", { answer: "ride-as-planned", localDay }),
      );
      if (result?.status === "answered") cardAnswered("morning-check", "ride-as-planned");
    },
  };
}

function rideTitle(card: RideDebriefCard, text: Text): string {
  const { name, durationS, distanceM } = card.title;
  return [
    name ?? text.say("coachChat.card.rideDebrief.untitled"),
    durationS === null ? null : text.duration(durationS),
    distanceM === null ? null : text.distance(distanceM),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function RideDebrief(props: { readonly view: CardView; readonly card: RideDebriefCard }) {
  const text = useCardText();
  const review = useEnduragentStore((store) => store.activityReviewActions);
  const { card, view } = props;
  const { facts } = card;
  useCardShown(card.cardType, view.cardId, true);
  return (
    <CardShell
      card={card.cardType}
      eyebrow={text.say("coachChat.card.rideDebrief.eyebrow", {
        time: text.clock(view.occurredAtMs),
      })}
      title={rideTitle(card, text)}
      facts={[
        {
          id: "load",
          label: text.say("coachChat.card.rideDebrief.load"),
          value: facts.load === null ? null : text.integer(facts.load),
        },
        {
          id: "intensity",
          label: text.say("coachChat.card.rideDebrief.intensity"),
          value: facts.intensity === null ? null : text.intensity(facts.intensity),
        },
        {
          id: "average-power",
          label: text.say("coachChat.card.rideDebrief.averagePower"),
          value: facts.averagePowerW === null ? null : text.watts(facts.averagePowerW),
        },
        {
          id: "average-heart-rate",
          label: text.say("coachChat.card.rideDebrief.averageHeartRate"),
          value: facts.averageHeartRateBpm === null ? null : text.bpm(facts.averageHeartRateBpm),
        },
      ]}
      actions={[
        {
          id: "open-activity-review",
          label: text.say("coachChat.card.rideDebrief.open"),
          disabled: review === null,
          onClick: () => {
            cardAnswered(card.cardType, "open-activity-review");
            review?.openRide(card.activityId);
          },
        },
      ]}
    >
      <div className="line-clamp-4">
        <CardText>{card.body}</CardText>
      </div>
    </CardShell>
  );
}

function easierDraft(card: MorningCheckCard, text: Text): string {
  const ask = text.say("coachChat.card.morningCheck.easierAsk", { workout: card.workout.name });
  const sleep = card.facts.sleepS === null ? null : text.duration(card.facts.sleepS);
  const change = card.facts.hrv?.changePercent ?? null;
  const percent = change !== null && change < 0 ? text.integer(Math.abs(change)) : null;
  if (sleep !== null && percent !== null)
    return `${ask} ${text.say("coachChat.card.morningCheck.easierSleepHrv", { sleep, percent })}`;
  if (sleep !== null)
    return `${ask} ${text.say("coachChat.card.morningCheck.easierSleep", { sleep })}`;
  if (percent !== null)
    return `${ask} ${text.say("coachChat.card.morningCheck.easierHrv", { percent })}`;
  return ask;
}

function morningFacts(card: MorningCheckCard, text: Text): readonly FactItem[] {
  const { hrv, sleepS, form, restingHeartRateBpm } = card.facts;
  const ms = hrv === null ? "" : text.integer(hrv.ms);
  return [
    {
      id: "hrv",
      label: text.say("coachChat.card.morningCheck.hrv"),
      value:
        hrv === null
          ? null
          : hrv.changePercent === null
            ? text.say("coachChat.card.morningCheck.hrvMs", { ms })
            : text.say("coachChat.card.morningCheck.hrvValue", {
                ms,
                change: text.signedPercent(hrv.changePercent),
              }),
    },
    {
      id: "sleep",
      label: text.say("coachChat.card.morningCheck.sleep"),
      value: sleepS === null ? null : text.duration(sleepS),
    },
    {
      id: "form",
      label: text.say("coachChat.card.morningCheck.form"),
      value: form === null ? null : text.signed(form),
    },
    {
      id: "resting-heart-rate",
      label: text.say("coachChat.card.morningCheck.restingHeartRate"),
      value: restingHeartRateBpm === null ? null : text.bpm(restingHeartRateBpm),
    },
  ];
}

function MorningCheck(props: { readonly view: CardView; readonly card: MorningCheckCard }) {
  const text = useCardText();
  const { card, view } = props;
  const dayPassed = useDayPassed(card.localDay);
  const { busy, failed, answer } = useCardAnswer(view.cardId);
  const { workout } = card;
  const lineKey = view.cardId;
  const planned = view.resolution?.answer === "ride-as-planned";
  useCardShown(card.cardType, view.cardId, !planned && !dayPassed);
  if (view.resolution?.answer === "ride-as-planned") {
    const done = view.resolution.workout;
    return (
      <OwedCardLine card={card.cardType} lineKey={lineKey}>
        {done.durationS === null
          ? text.say("coachChat.card.morningCheck.receiptNoDuration", { workout: done.name })
          : text.say("coachChat.card.morningCheck.receipt", {
              workout: done.name,
              duration: text.duration(done.durationS),
            })}
      </OwedCardLine>
    );
  }
  if (dayPassed) {
    return (
      <CardLine card={card.cardType} tone="neutral">
        {text.say("coachChat.card.morningCheck.collapsed", {
          day: text.shortWeekday(card.localDay),
        })}
      </CardLine>
    );
  }
  const duration = workout.durationS === null ? null : text.duration(workout.durationS);
  return (
    <HandOffCard
      lineKey={lineKey}
      card={card.cardType}
      eyebrow={text.say("coachChat.card.morningCheck.eyebrow", {
        time: text.clock(view.occurredAtMs),
      })}
      title={
        duration === null
          ? text.say("coachChat.card.morningCheck.titleNoDuration", { workout: workout.name })
          : text.say("coachChat.card.morningCheck.title", { workout: workout.name, duration })
      }
      facts={morningFacts(card, text)}
      busy={busy}
      actions={[
        {
          id: "ride-as-planned",
          label: text.say("coachChat.card.morningCheck.rideAsPlanned"),
          emphasis: "primary",
          disabled: busy,
          onClick: () => void answer(card.localDay),
        },
        {
          id: "make-it-easier",
          label: text.say("coachChat.card.morningCheck.makeItEasier"),
          onClick: () => askFromCard(card.cardType, "make-it-easier", easierDraft(card, text)),
        },
      ]}
      error={failed ? text.say("coachChat.card.answerFailed") : null}
    >
      <CardText>{card.body ?? text.say("coachChat.card.morningCheck.fallback")}</CardText>
    </HandOffCard>
  );
}

function SyncProblem(props: { readonly view: CardView; readonly card: SyncProblemCard }) {
  const text = useCardText();
  const { card, view } = props;
  const signIn = useEnduragentStore((store) => syncProblemNeedsSignIn(store, card));
  const syncBusy = useEnduragentStore((store) => store.sync.busy);
  useCardShown(card.cardType, view.cardId, view.resolution?.answer !== "synced-again");
  if (view.resolution?.answer === "synced-again") {
    return (
      <CardLine card={card.cardType}>
        {text.say("coachChat.card.syncProblem.receipt", {
          time: text.clock(view.resolvedAtMs ?? view.occurredAtMs),
        })}
      </CardLine>
    );
  }
  const lastGoodMs = card.lastGoodSyncAt === null ? null : Date.parse(card.lastGoodSyncAt);
  const lastGoodDay = lastGoodMs === null ? null : text.weekdayDayMonth(localDayOfTime(lastGoodMs));
  return (
    <CardShell
      card={card.cardType}
      eyebrow={text.say("coachChat.card.syncProblem.eyebrow", {
        time: text.clock(view.occurredAtMs),
      })}
      title={
        signIn || lastGoodDay === null
          ? text.say("coachChat.card.syncProblem.titleRejected")
          : text.say("coachChat.card.syncProblem.titleNotSyncing", { day: lastGoodDay })
      }
      facts={[
        {
          id: "last-good-sync",
          label: text.say("coachChat.card.syncProblem.lastGoodSync"),
          value:
            lastGoodMs === null || lastGoodDay === null
              ? null
              : text.say("coachChat.card.syncProblem.lastGoodSyncValue", {
                  day: lastGoodDay,
                  time: text.clock(lastGoodMs),
                }),
        },
        {
          id: "waiting",
          label: text.say("coachChat.card.syncProblem.waiting"),
          value: text.say("coachChat.card.syncProblem.waitingValue"),
        },
      ]}
      actions={[
        signIn
          ? {
              id: "sign-in-again",
              label: text.say("coachChat.card.syncProblem.signInAgain"),
              emphasis: "primary",
              onClick: () => {
                cardAnswered(card.cardType, "sign-in");
                useEnduragentStore.getState().requestIntervalsSignIn();
              },
            }
          : {
              id: "sync-now",
              label: text.say("coachChat.card.syncProblem.syncNow"),
              emphasis: "primary",
              disabled: syncBusy,
              onClick: () => {
                cardAnswered(card.cardType, "sync-again");
                askSyncFrom("coach-card", () =>
                  useEnduragentStore.getState().syncActions?.request("pointer"),
                );
              },
            },
      ]}
    >
      <CardText>{text.say("coachChat.card.syncProblem.body")}</CardText>
    </CardShell>
  );
}

function CardEntry(props: {
  readonly item: TimelinePageItem;
  readonly cardId: string;
  readonly card: unknown;
}) {
  const resolved = useResolution(props.cardId);
  const parsed = KnownCoachCardSchema.safeParse(props.card);
  const occurredAtMs =
    props.item.entry.kind === "card" ? Date.parse(props.item.entry.recordedAt) : Number.NaN;
  if (!parsed.success || !Number.isFinite(occurredAtMs)) return null;
  const resolution =
    resolved === null ? null : KnownCoachCardResolutionSchema.safeParse(resolved.resolution);
  const view: CardView = {
    cardId: props.cardId,
    localDay: props.item.localDay,
    occurredAtMs,
    resolution: resolution?.success === true ? resolution.data : null,
    resolvedAtMs: resolved === null ? null : Date.parse(resolved.recordedAt),
  };
  const card = parsed.data;
  switch (card.cardType) {
    case "ride-debrief":
      return <RideDebrief view={view} card={card} />;
    case "morning-check":
      return <MorningCheck view={view} card={card} />;
    case "missed-workout":
      return <MissedWorkout view={view} card={card} />;
    case "week-review":
      return <WeekReview view={view} card={card} />;
    case "sync-problem":
      return <SyncProblem view={view} card={card} />;
    default:
      return null;
  }
}

function isWorkoutRecord(entry: TimelinePageItem["entry"]): boolean {
  if (entry.kind === "card") return entry.card["cardType"] === "workout";
  if (entry.kind !== "card-resolved") return false;
  const { answer } = entry.resolution;
  return answer === "workout-sent" || answer === "workout-canceled";
}

export function CoachCard({ item }: { readonly item: TimelinePageItem }): ReactElement | null {
  const { entry } = item;
  if (isWorkoutRecord(entry)) return <WorkoutEntry item={item} />;
  if (entry.kind !== "card") return null;
  return <CardEntry item={item} cardId={entry.cardId} card={entry.card} />;
}
