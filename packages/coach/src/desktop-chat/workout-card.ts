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
  type UnpostedCard,
} from "@enduragent/core";
import type { EngineHostPorts, WorkoutPreparationPort } from "@enduragent/engine";
import { cardResolvedEntryId } from "../coach-timeline/card-records.js";
import { TIMELINE_CHAT_ID } from "../coach-timeline/records.js";
import type { ChatWorkouts, DesktopChatPorts, WorkoutHistoryClose } from "./ports.js";
import { cardItem, cardLine } from "./workout-facts.js";

const SEND_KEY = "desktop-workout";
const CHECK_ACCOUNT_MS = 60_000;

export interface WorkoutCard extends ChatWorkouts, WorkoutHistoryClose {
  readonly enginePorts: Pick<EngineHostPorts, "workoutToolPolicy" | "workoutPreparation">;
  press(request: Extract<ChatAction, { kind: "workout" }>): Promise<ChatActResult>;
  /** Call it after the turn is stored, or after the athlete left a stopped turn. */
  turnEnded(turnId: string, outcome: "stored" | "discarded"): Promise<void>;
}

export function createWorkoutCard(ports: () => DesktopChatPorts, dataDir: string): WorkoutCard {
  let opening: Promise<DesktopWorkoutSet> | undefined;
  let posting: Promise<void> = Promise.resolve();
  let checked: { readonly accountId: string; readonly atMs: number } | undefined;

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

  /** No reply and no option can still store or repeat the turn that made the card. */
  async function isQuiet(): Promise<boolean> {
    const queue = ports().bundle().chatStore.getChatQueue?.(TIMELINE_CHAT_ID);
    if (queue === undefined || queue.items.length > 0 || queue.retryRequired !== undefined)
      return false;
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
        sent: workout.sent,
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
      for (const owed of set.unposted()) {
        const mayPost =
          owed.posted ||
          owed.turnId === endedTurnId ||
          ports().conversation.terminalTurnIdSet().has(owed.turnId) ||
          (await isQuiet());
        if (mayPost) await post(set, owed);
      }
    });
    posting = next.catch(() => undefined);
    return next;
  }
  /** A line that could not be saved is still owed. The next turn, press or start posts it. */
  const postLater = () => void postOwed().catch(() => undefined);

  function checkAccount(set: DesktopWorkoutSet): void {
    const [accountId, atMs] = [ports().accountId(), ports().now()];
    if (checked?.accountId === accountId && atMs - checked.atMs < CHECK_ACCOUNT_MS) return;
    checked = { accountId, atMs };
    void set.checkAccount().then(postLater, () => undefined);
  }

  const preparation: WorkoutPreparationPort = {
    namesAttempts: true,
    readPending: async (request) => (await opened()).preparation.readPending(request),
    prepare: async (request) => (await opened()).preparation.prepare(request),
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
      const set = await opened();
      const card = set.read();
      if (card === null) return null;
      checkAccount(set);
      const { setId, revision, state, changes } = card;
      const entry = await ports().conversation.readCardEntry(workoutCardId(setId));
      return {
        setId,
        revision,
        entrySeq: entry?.seq ?? null,
        workouts: changes.map(cardItem),
        state,
      };
    },

    async press({ setId, revision, press }) {
      let reservation: ReturnType<DesktopChatPorts["invocations"]["reserve"]> | undefined;
      try {
        const set = await opened();
        reservation = ports().invocations.reserve({ key: SEND_KEY });
        const result = await set.press({ setId, revision, press });
        if (result.status === "refused") {
          reservation.cancel();
          return result;
        }
        void reservation.run(() => result.run().finally(postOwed)).catch(() => undefined);
        return { status: "accepted" };
      } catch {
        reservation?.cancel();
        return { status: "refused", reason: "failed" };
      }
    },

    turnEnded: (turnId) => postOwed(turnId),

    closePostedBefore: async (beforeMs) => (await opened()).closePostedBefore(beforeMs),
  };
}
