import {
  workoutCardId,
  type ChatAction,
  type ChatActResult,
  type WorkoutCardView,
} from "@enduragent/coach-contract";
import {
  openDesktopWorkoutSet,
  recordUsageEvent,
  type DesktopWorkoutSet,
  type LookAgain,
  type PressResult,
  type UnpostedCard,
} from "@enduragent/core";
import type { EngineHostPorts, WorkoutPreparationPort } from "@enduragent/engine";
import { cardResolvedEntryId } from "../coach-timeline/card-records.js";
import { customWorkoutLedger } from "../custom-workouts/ledger.js";
import { newRideDays, planRidesOn } from "../custom-workouts/same-day.js";
import { TIMELINE_CHAT_ID } from "../coach-timeline/records.js";
import type { ChatWorkouts, DesktopChatPorts, WorkoutHistoryClose } from "./ports.js";
import { chatQueue } from "./state.js";
import { cardItem, cardLine } from "./workout-facts.js";

const SEND_KEY = "desktop-workout";
const CHECK_ACCOUNT_MS = 60_000;
const TRY_AGAIN_MS = 1_000;

export interface WorkoutCard extends ChatWorkouts, WorkoutHistoryClose {
  readonly enginePorts: Pick<EngineHostPorts, "workoutToolPolicy" | "workoutPreparation">;
  press(request: Extract<ChatAction, { kind: "workout" }>): Promise<ChatActResult>;
  turnEnded(turnId: string, outcome: "stored" | "discarded"): Promise<void>;
}

export function createWorkoutCard(ports: () => DesktopChatPorts, dataDir: string): WorkoutCard {
  let opening: Promise<DesktopWorkoutSet> | undefined;
  let posting: Promise<unknown> = Promise.resolve();
  let failure: { readonly error: unknown } | undefined;
  let checked: { readonly accountId: string; readonly atMs: number } | undefined;
  const ledger = customWorkoutLedger(dataDir);

  function opened(): Promise<DesktopWorkoutSet> {
    if (opening !== undefined) return opening;
    const { signals, recorded, intervals, timezone, now } = ports();
    opening = openDesktopWorkoutSet({
      dataDir,
      client: intervals,
      timezone,
      now,
      changed: () => signals.changed({ kind: "rest" }),
      record: (event) => recorded({ record: recordUsageEvent }).record(event),
    });
    opening.then(
      () => {
        signals.listen(({ kind }) => {
          if (kind === "everything") postLater();
        });
        postLater();
      },
      () => (opening = undefined),
    );
    return opening;
  }

  async function isQuiet(): Promise<boolean> {
    const queue = chatQueue(ports());
    if (queue.items.length > 0 || queue.claim !== undefined) return false;
    const decision = await ports().conversation.getDecision();
    return decision?.status !== "answered" || decision.continuation.status !== "pending";
  }

  async function post(set: DesktopWorkoutSet, owed: UnpostedCard): Promise<void> {
    const { cards, conversation, now } = ports();
    const cardId = workoutCardId(owed.setId);
    const [first, ...rest] = owed.changes.map(cardLine);
    if (first === undefined) return;
    let entry = await conversation.readCardEntry(cardId);
    if (entry === undefined && !owed.posted) {
      const card = { cardType: "workout" as const, workouts: [first, ...rest] };
      if ((await cards.postAfterTurn(owed.turnId, cardId, card)) === null) return;
      entry = await conversation.readCardEntry(cardId);
    }
    if (entry !== undefined && owed.result !== null) {
      const workouts = owed.changes.map((workout) => ({
        ...cardLine(workout),
        sent: workout.delivery === "unknown" ? ("unknown" as const) : workout.delivery === "sent",
        isTwice: workout.isTwice,
      }));
      const answer = owed.result === "sent" ? "workout-sent" : "workout-canceled";
      await cards.resolve(cardId, { answer, workouts });
      if ((await conversation.readCardEntry(cardResolvedEntryId(cardId))) === undefined) return;
    }
    await set.posted(owed.setId, entry?.occurredAtMs ?? now(), owed.result);
  }

  function postOwed(endedTurnId?: string): Promise<void> {
    const next = posting.then(async () => {
      const set = await opened();
      const open = set.read();
      if (open !== null) await ledger.sent(open.setId, open.changes, false);
      for (const owed of set.unposted()) {
        await ledger.sent(owed.setId, owed.changes, owed.result !== null);
        const mayPost =
          owed.posted ||
          owed.turnId === endedTurnId ||
          ports().conversation.terminalTurnIdSet().has(owed.turnId) ||
          (await isQuiet());
        if (mayPost) await post(set, owed);
      }
    });
    posting = next.catch((error: unknown) => error);
    return next;
  }

  function inBackground(work: Promise<unknown>): void {
    void work.catch((error: unknown) => {
      failure = { error };
      ports().signals.changed({ kind: "rest" });
    });
  }
  const postLater = () => inBackground(postOwed());

  function checkAccount(set: DesktopWorkoutSet): void {
    const [accountId, atMs] = [ports().accountId(), ports().now()];
    if (checked?.accountId === accountId && atMs - checked.atMs < CHECK_ACCOUNT_MS) return;
    checked = { accountId, atMs };
    inBackground(set.checkAccount().then(() => postOwed()));
  }

  function plan(look: LookAgain | undefined): void {
    if (look === undefined) return;
    setTimeout(() => {
      if (ports().invocations.canAdmit()) void carryOut(look.start);
      else plan({ ...look, inMs: TRY_AGAIN_MS });
    }, look.inMs).unref();
  }

  async function carryOut(press: () => Promise<PressResult>): Promise<ChatActResult> {
    let reservation: ReturnType<DesktopChatPorts["invocations"]["reserve"]> | undefined;
    try {
      reservation = ports().invocations.reserve({ key: SEND_KEY });
      const result = await press();
      if (result.status === "refused") {
        reservation.cancel();
        return result;
      }
      inBackground(reservation.run(() => result.run().then(plan).finally(postOwed)));
      return { status: "accepted" };
    } catch {
      reservation?.cancel();
      return { status: "refused", reason: "failed" };
    }
  }

  const preparation: WorkoutPreparationPort = {
    namesAttempts: true,
    readPending: async (request) => (await opened()).preparation.readPending(request),
    prepare: async (request) => {
      const result = await (await opened()).preparation.prepare(request);
      postLater();
      return result;
    },
    settleTurn: async (request) => (await opened()).preparation.settleTurn(request),
  };

  return {
    enginePorts: {
      workoutToolPolicy: {
        modeFor: (chatId) => {
          if (chatId === TIMELINE_CHAT_ID) return "review-card";
          return chatId.startsWith("telegram:") ? "direct-with-confirmation" : "none";
        },
      },
      workoutPreparation: preparation,
    },

    async view(): Promise<WorkoutCardView | null> {
      const failed = failure;
      failure = undefined;
      if (failed !== undefined) {
        ports().signals.changed({ kind: "rest" });
        throw failed.error;
      }
      const set = await opened();
      const card = set.read();
      if (card === null) return null;
      checkAccount(set);
      const { setId, revision, state, changes } = card;
      const { conversation, plans, store } = ports();
      const entry = await conversation.readCardEntry(workoutCardId(setId));
      const planRides = await planRidesOn(newRideDays(changes), plans, store).catch(() => []);
      const replacing = await ledger.replacing(setId);
      const sameDay = {
        planRides: planRides.map(({ date, name, durationSeconds }) => ({
          date,
          name,
          durationSeconds,
        })),
        choice: replacing?.revision === revision ? ("replace" as const) : ("alongside" as const),
      };
      return {
        setId,
        revision,
        entrySeq: entry?.seq ?? null,
        workouts: changes.map(cardItem),
        ...(planRides.length === 0 ? {} : { sameDay }),
        state,
      };
    },

    press: ({ setId, revision, press, sameDay }) =>
      carryOut(async () => {
        const set = await opened();
        const card = set.read();
        if (press !== "send" || card?.setId !== setId) return set.press({ setId, revision, press });
        const { plans, store } = ports();
        const rides = await planRidesOn(newRideDays(card.changes), plans, store);
        const result = await set.press({ setId, revision, press });
        if (result.status === "refused") return result;
        // Only an accepted Send records its same-day choice, before its first write.
        // A failed save still sends: the set is already sending.
        return {
          status: "accepted",
          run: async () => {
            const failed = await ledger
              .choose(setId, revision, sameDay === "replace" ? rides : [])
              .then(
                () => undefined,
                (error: unknown) => ({ error }),
              );
            const look = await result.run();
            if (failed !== undefined) throw failed.error;
            return look;
          },
        };
      }),

    turnEnded: (turnId) => postOwed(turnId),

    closePostedBefore: async (beforeMs) => (await opened()).closePostedBefore(beforeMs),
  };
}
