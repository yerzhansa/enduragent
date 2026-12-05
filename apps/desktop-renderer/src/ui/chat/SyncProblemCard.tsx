import type { SyncProblemCard } from "@enduragent/coach-contract";
import { useState, type ReactElement } from "react";
import type { CoachCardView } from "../../chat/coach-cards";
import { dateKeyOfTime } from "../../chat/timeline-dividers";
import { useEnduragentStore } from "../../state/store";
import { intervalsSignInNeedsRenewal } from "../../state/sync-slice";
import { CardReceipt, CoachCardShell } from "./coach-card-shell";
import { useCardText } from "./card-text";

export function SyncProblem(props: {
  readonly view: CoachCardView;
  readonly card: SyncProblemCard;
}): ReactElement {
  const text = useCardText();
  const actions = useEnduragentStore((store) => store.coachCardActions);
  const signInRejected = useEnduragentStore(intervalsSignInNeedsRenewal);
  const syncBusy = useEnduragentStore((store) => store.sync.busy);
  const { card, view } = props;
  const [openWhenShown] = useState(view.resolution === null);
  if (view.resolution?.answer === "synced-again") {
    return (
      <CardReceipt cardType={card.cardType} answeredNow={openWhenShown}>
        {text.say("chat.card.syncProblem.receipt", {
          time: text.clock(view.resolvedAtMs ?? view.occurredAtMs),
        })}
      </CardReceipt>
    );
  }
  const rejected = card.cause === "sign-in-rejected" || signInRejected;
  const lastGoodMs = card.lastGoodSyncAt === null ? null : Date.parse(card.lastGoodSyncAt);
  return (
    <CoachCardShell
      cardType={card.cardType}
      eyebrow={text.say("chat.card.syncProblem.eyebrow", { time: text.clock(view.occurredAtMs) })}
      title={
        rejected || lastGoodMs === null
          ? text.say("chat.card.syncProblem.titleRejected")
          : text.say("chat.card.syncProblem.titleNotSyncing", {
              day: text.weekdayDayMonth(dateKeyOfTime(lastGoodMs)),
            })
      }
      facts={[
        {
          id: "last-good-sync",
          label: text.say("chat.card.syncProblem.lastGoodSync"),
          value:
            lastGoodMs === null
              ? null
              : text.say("chat.card.syncProblem.lastGoodSyncValue", {
                  day: text.weekdayDayMonth(dateKeyOfTime(lastGoodMs)),
                  time: text.clock(lastGoodMs),
                }),
        },
        {
          id: "waiting",
          label: text.say("chat.card.syncProblem.waiting"),
          value: text.say("chat.card.syncProblem.waitingValue"),
        },
      ]}
      body={text.say("chat.card.syncProblem.body")}
      actions={[
        rejected
          ? {
              id: "sign-in-again",
              label: text.say("chat.card.syncProblem.signInAgain"),
              emphasis: "primary",
              disabled: actions === null,
              onClick: () => actions?.signInAgain(),
            }
          : {
              id: "sync-now",
              label: text.say("chat.card.syncProblem.syncNow"),
              emphasis: "primary",
              disabled: syncBusy || actions === null,
              onClick: () => actions?.syncNow(),
            },
      ]}
    />
  );
}
