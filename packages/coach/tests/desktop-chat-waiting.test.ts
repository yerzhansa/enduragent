import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  missedWorkoutCardId,
  morningCheckCardId,
  rideDebriefCardId,
  syncProblemCardId,
  type ChatState,
  type ListPlansResult,
  type WorkoutCardView,
} from "@enduragent/coach-contract";
import { replyCommandId, waitingCards } from "../src/desktop-chat/waiting.js";
import {
  changeIdAt,
  desktopChatPorts,
  NO_PLAN,
  NO_QUEUE,
  planChange,
  type DesktopChatPortsHarness,
} from "./helpers/desktop-chat-ports.js";

const CHANGE = changeIdAt("1998-03-03T08:30:00Z");
const DAY_START = Date.parse("1998-03-03T00:00:00Z");

function planWith(changes: ListPlansResult["changes"], eligible = 0): ListPlansResult {
  return {
    ...NO_PLAN,
    changes,
    active: {
      todayChoice: {
        date: "1998-03-03",
        dayStartMs: DAY_START,
        eligible: Array.from({ length: eligible }, (_, n) => ({
          workoutId: `workout-${n}`,
          name: "Easy ride",
          minutes: 60,
          kind: "endurance",
        })),
        blocked: [],
        reason: null,
      },
    } as unknown as ListPlansResult["active"],
  };
}

function workoutIn(
  state: WorkoutCardView["state"],
  entrySeq: number | null = null,
): WorkoutCardView {
  return { setId: "set-1", revision: 1, entrySeq, workouts: [], state };
}

describe("the places and the count of the cards that wait", () => {
  let directory: string;
  let h: DesktopChatPortsHarness;

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "desktop-chat-waiting-"));
    h = await desktopChatPorts(join(directory, "store.db"));
  });
  afterEach(async () => {
    await h.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const read = () => h.reader().everything();
  const placeOf = async (changeId: string | null) =>
    (await read()).planPlaces.find((place) => place.changeId === changeId)?.afterSeq;
  const waiting = async () => (await read()).waitingCards;

  it("a Plan Change from a reply stands directly after that turn: message, reply, card, also after a restart and after Retry", async () => {
    h.now.plan = { ...NO_PLAN, changes: [planChange(CHANGE)] };
    await h.linkChange(CHANGE, replyCommandId("turn-1"));
    await h.turn("turn-0", "1998-03-03T08:00:00Z");
    const stopped = await h.turn("turn-1", "1998-03-03T09:00:00Z", "turn-interrupted");
    await h.turn("turn-2", "1998-03-03T09:30:00Z");
    expect(await placeOf(CHANGE)).toBe(stopped);

    const again = await h.turn("turn-1", "1998-03-03T09:45:00Z");
    await h.turn("turn-3", "1998-03-03T09:50:00Z");
    expect(again).toBeGreaterThan(stopped);
    expect(await placeOf(CHANGE)).toBe(again);

    const { plan } = h.now;
    await h.close();
    h = await desktopChatPorts(join(directory, "store.db"));
    h.now.plan = plan;
    expect(await placeOf(CHANGE)).toBe(again);
  });

  it("stands after the question or the answer that its reply saved", async () => {
    h.now.plan = { ...NO_PLAN, changes: [planChange(CHANGE)] };
    await h.linkChange(CHANGE, replyCommandId("turn-1"));
    const option = { label: "Saturday", description: "Saturday", consequence: "Saturday" };
    await h.ports.conversation.appendDecisionRequested({
      turnId: "turn-1",
      toolCallId: "call-1",
      athleteText: "Plan my ride",
      requestedAt: "1998-03-03T09:00:00.000Z",
      decision: {
        chatId: "desktop",
        decisionId: "decision-1",
        messageId: "message-1",
        question: "Which day?",
        options: [
          { ...option, id: "a", recommended: true },
          { ...option, id: "b", recommended: false },
        ],
        status: "unanswered",
      },
    });
    const { question } = await read();
    expect(question).toMatchObject({ questionId: "decision-1", answer: "open" });
    await h.turn("turn-2", "1998-03-03T09:30:00Z");
    expect(await placeOf(CHANGE)).toBe(question?.entrySeq);
  });

  it("it stands at the end while its reply runs, and after the stopped reply after Stop", async () => {
    h.now.plan = { ...NO_PLAN, changes: [planChange(CHANGE)] };
    await h.linkChange(CHANGE, replyCommandId("turn-1"));
    await h.turn("turn-0", "1998-03-03T08:00:00Z");
    h.now.reply = {
      turnId: "turn-1",
      messages: [],
      text: "",
      activity: "checking-plan",
      stopError: false,
    };
    expect(await placeOf(CHANGE)).toBeNull();

    const stopped = await h.turn("turn-1", "1998-03-03T09:00:00Z", "turn-interrupted");
    expect(await placeOf(CHANGE)).toBeNull();
    h.now.reply = null;
    expect(await placeOf(CHANGE)).toBe(stopped);
  });

  it("stands at the end while a turn with no entry is stopped or waits to go again", async () => {
    h.now.plan = { ...NO_PLAN, changes: [planChange(CHANGE)] };
    await h.linkChange(CHANGE, replyCommandId("turn-1"));
    const before = await h.turn("turn-0", "1998-03-03T08:00:00Z");
    for (const status of ["waiting", "retry-required"] as const) {
      h.now.queue = {
        schemaVersion: 4,
        revision: 2,
        items: [
          {
            queuedMessageId: "queued-1",
            messageId: "message-1",
            submissionId: "submission-1",
            text: "Shorten my long ride",
            kind: "ordinary",
            attachmentIds: [],
          },
        ],
        claim: { claimId: "claim-1", queuedMessageIds: ["queued-1"], turnId: "turn-1", status },
      };
      expect(await placeOf(CHANGE)).toBeNull();
    }
    h.now.queue = NO_QUEUE;
    expect(await placeOf(CHANGE)).toBe(before);
  });

  it("a Plan Change made outside a reply gets the place of the last entry before it, also when that page is not loaded", async () => {
    const fromCalendar = changeIdAt("1998-03-03T08:00:10Z", "1");
    const first = changeIdAt("1998-03-01T00:00:00Z", "2");
    h.now.plan = {
      ...planWith([planChange(first, "applied"), planChange(fromCalendar)]),
      conversationErasedChangeIds: [],
    };
    await h.linkChange(fromCalendar, "calendar-button");
    await h.turn("yesterday", "1998-03-02T23:59:59Z");
    const before = await h.turn("turn-0", "1998-03-03T08:00:00Z");
    for (let n = 1; n <= 60; n += 1) {
      await h.turn(`turn-${n}`, new Date(Date.parse("1998-03-03T08:01:00Z") + n).toISOString());
    }
    const state = await read();
    expect(state.items.some((item) => item.seq === before)).toBe(false);
    expect(state.planPlaces).toEqual([
      { changeId: first, afterSeq: 0 },
      { changeId: fromCalendar, afterSeq: before },
      { changeId: null, afterSeq: before - 1 },
    ]);
  });

  it("leaves out a Life happened change that waits for its OK in Calendar: no card, no place, no count", async () => {
    const at = (minute: number) => changeIdAt(`1998-03-03T08:${minute}:00Z`);
    const fromCalendar: ListPlansResult["changes"] = [
      {
        ...planChange(at(10)),
        intent: {
          kind: "life-happened",
          date: "1998-03-03",
          workoutId: "workout-1",
          rule: { kind: "time-off", offersKeepEasy: false },
        },
      },
      {
        ...planChange(at(20)),
        intent: { kind: "no-hard-training", start: "1998-03-03", end: "1998-03-09" },
      },
      {
        ...planChange(at(30)),
        intent: { kind: "end-no-hard-training", changeId: at(5), end: "1998-03-04" },
      },
    ];
    const fromChat = planChange(CHANGE);
    h.now.plan = { ...NO_PLAN, changes: [...fromCalendar, fromChat] };
    const state = await read();
    expect(state.plan?.pending).toEqual([fromChat]);
    expect(state.planPlaces.map(({ changeId }) => changeId)).toEqual([CHANGE]);
    expect(state.waitingCards.map(({ card }) => card)).toEqual(["plan-change"]);
  });

  it("gives no place to a Plan Change that Delete history took out of the conversation", async () => {
    h.now.plan = {
      ...NO_PLAN,
      changes: [planChange(CHANGE, "applied")],
      conversationErasedChangeIds: [CHANGE],
    };
    expect((await read()).planPlaces).toEqual([]);
  });

  async function postEveryDailyCard() {
    const day = (n: number) => `1998-03-0${n}`;
    const workout = { planWorkoutId: "0".repeat(26), name: "Ride", durationS: null };
    h.now.ms = Date.parse("1998-03-03T06:00:00Z");
    await h.cards.post(rideDebriefCardId("a".repeat(64)), {
      cardType: "ride-debrief",
      activityId: "a".repeat(64),
      title: { name: null, durationS: null, distanceM: null },
      facts: { load: null, intensity: null, averagePowerW: null, averageHeartRateBpm: null },
      body: "Good ride.",
      actions: ["open-activity-review"],
    });
    h.now.ms += 1;
    await h.cards.post(missedWorkoutCardId(day(2)), {
      cardType: "missed-workout",
      localDay: day(2),
      workouts: [workout],
      week: null,
      next: null,
      actions: ["move-it", "drop-it", "swap-it"],
    });
    h.now.ms += 1;
    await h.cards.post(morningCheckCardId(day(3)), {
      cardType: "morning-check",
      localDay: day(3),
      workout,
      facts: { hrv: null, sleepS: null, form: null, restingHeartRateBpm: null },
      body: null,
      actions: ["ride-as-planned", "make-it-easier"],
    });
    h.now.ms += 1;
    await h.cards.post(syncProblemCardId(1), {
      cardType: "sync-problem",
      cause: "not-syncing",
      lastGoodSyncAt: null,
    });
    return { workout };
  }

  it("counts each card in the table of B13 and no other", async () => {
    const { workout } = await postEveryDailyCard();
    const decided = (["applied", "cancelled", "superseded", "stale"] as const).map((status, n) =>
      planChange(changeIdAt("1998-03-03T07:00:00Z", String(n)), status),
    );
    const pending = changeIdAt("1998-03-03T07:00:00Z", "9");
    h.now.plan = {
      ...planWith([...decided, planChange(pending)], 1),
      creation: { creationId: "creation-1" } as unknown as ListPlansResult["creation"],
      legacy: { name: "Old" } as unknown as ListPlansResult["legacy"],
    };
    h.now.workout = workoutIn({ kind: "ready", note: "none" });
    const cards = async () => (await waiting()).map(({ card }) => card).sort();
    const all = [
      "missed-workout",
      "morning-check",
      "plan-change",
      "plan-creation",
      "sync-problem",
      "today-choice",
      "workout",
    ];
    expect(await cards()).toEqual(all);

    const states: Record<string, boolean> = {};
    for (const state of [
      { kind: "updating" },
      { kind: "ready", note: "not-connected" },
      { kind: "sending", done: 0 },
      { kind: "partial", done: 1 },
      { kind: "unsure", cause: "answer-lost", checking: null },
      { kind: "expired", cause: "day-passed" },
    ] as const) {
      h.now.workout = workoutIn(state);
      states[state.kind] = (await cards()).includes("workout");
    }
    expect(states).toEqual({
      updating: true,
      ready: true,
      sending: false,
      partial: true,
      unsure: true,
      expired: false,
    });

    h.now.workout = null;
    h.now.plan = planWith(decided);
    await h.cards.resolve(morningCheckCardId("1998-03-03"), {
      answer: "ride-as-planned",
      workout,
    });
    expect(await cards()).toEqual(["missed-workout", "sync-problem"]);
    h.now.ms = Date.parse("1998-03-04T00:00:00Z");
    expect(await cards()).toEqual(["sync-problem"]);
    await h.cards.resolve(syncProblemCardId(1), { answer: "synced-again" });
    expect(await cards()).toEqual([]);
  });

  it("counts an open question, and not one whose answer waits", async () => {
    const question = (answer: "open" | "option-waiting" | "message-waiting") =>
      waitingCards(h.ports, {
        today: "1998-03-03",
        plan: null,
        planPlaces: [],
        workout: null,
        question: { questionId: "decision-1", entrySeq: 4, answer },
      } as unknown as ChatState);
    expect(await question("open")).toEqual([{ seq: 4, card: "question" }]);
    expect(await question("option-waiting")).toEqual([]);
    expect(await question("message-waiting")).toEqual([]);
  });

  it("the oldest card is first", async () => {
    const early = changeIdAt("1998-03-01T00:00:00Z", "1");
    h.now.plan = {
      ...planWith([planChange(CHANGE), planChange(early)], 1),
      creation: { creationId: "creation-1" } as unknown as ListPlansResult["creation"],
    };
    const yesterday = await h.turn("yesterday", "1998-03-02T20:00:00Z");
    await postEveryDailyCard();
    h.now.ms = Date.parse("1998-03-03T10:00:00Z");
    const later = await h.turn("turn-9", "1998-03-03T09:30:00Z");
    const turn = await h.turn("turn-1", "1998-03-03T08:20:00Z");
    h.now.workout = workoutIn({ kind: "ready", note: "none" }, turn);
    const cards = await waiting();
    expect(later).toBeLessThan(turn);
    expect(cards.map(({ card }) => card)).toEqual([
      "plan-change",
      "today-choice",
      "missed-workout",
      "morning-check",
      "sync-problem",
      "workout",
      "plan-change",
      "plan-creation",
    ]);
    expect(cards[0]).toEqual({ seq: yesterday, card: "plan-change" });
    expect(cards.at(-2)).toEqual({ seq: turn, card: "plan-change" });
    expect(cards.at(-1)).toEqual({ seq: null, card: "plan-creation" });
  });

  it("has no entry to open in an empty conversation", async () => {
    h.now.plan = { ...NO_PLAN, changes: [planChange(CHANGE)] };
    expect(await waiting()).toEqual([{ seq: null, card: "plan-change" }]);
  });
});
