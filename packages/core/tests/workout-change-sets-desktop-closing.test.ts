import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PreparedChange } from "@enduragent/engine";
import { COACH_EVENT_TAG } from "@enduragent/engine/sport";
import {
  desktopWorkoutSet,
  ride,
  type DesktopWorkoutSetHarness,
} from "./helpers/desktop-workout-set.js";
import { FIRST_ACCOUNT, SECOND_ACCOUNT } from "./helpers/filled-calendar.js";

const THREE = [
  ride({ name: "One", date: "1998-03-05" }),
  ride({ name: "Two", date: "1998-03-06" }),
  ride({ name: "Three", date: "1998-03-07" }),
];
const NEW_DAY = ride({ name: "New day", date: "1998-03-20" });
const UNSURE = { kind: "unsure", cause: "answer-lost", checking: null };

describe("a workout set of the desktop Chat that cannot go on", () => {
  let chat: DesktopWorkoutSetHarness;
  beforeEach(async () => {
    chat = await desktopWorkoutSet();
  });
  afterEach(() => chat.remove());

  const deliveries = () => chat.view().changes.map(({ delivery }) => delivery);
  const closed = () =>
    chat
      .set()
      .unposted()
      .filter(({ result }) => result !== null)
      .map(({ result, changes }) => [result, ...changes.map(({ delivery }) => delivery)]);
  const ask = (turnId: string, changes: readonly PreparedChange[] = [NEW_DAY]) =>
    chat.prepare({ kind: "complete", changes }, turnId);
  const coachReads = () => chat.set().preparation.readPending({ chatId: "desktop" });
  const laterOn = (day: string) => void (chat.now.ms = Date.parse(`${day}T10:00:00.000Z`));
  const connect = async (account: string) => {
    chat.calendar.now.account = account;
    await chat.set().checkAccount();
  };
  const sentRide = () =>
    chat.calendar.add({
      category: "WORKOUT",
      name: "Tempo",
      startDateLocal: "1998-03-05T00:00:00",
      movingTime: 3_600,
      tags: [COACH_EVENT_TAG],
    });

  describe("Dismiss on an unsure set looks once and writes nothing", () => {
    it.each([
      ["it is there", "lose-the-answer", ["sent"]],
      ["it is not there, so it can still arrive", "never-arrives", ["canceled", "unknown"]],
    ] as const)("%s", async (_name, fate, result) => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites(fate);
      expect(await chat.press("send")).toEqual(UNSURE);
      expect(await chat.press("dismiss")).toBe("decided");
      expect(closed()).toEqual([result[0] === "sent" ? ["sent", "sent"] : result]);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("what was found counts as sent, and the rest as not sent", async () => {
      await chat.commit(THREE);
      chat.calendar.nextWrites(null, "lose-the-answer");
      await chat.press("send");
      await chat.press("dismiss");
      expect(closed()).toEqual([["canceled", "sent", "sent", "not-tried"]]);
    });

    it.each([
      ["the network is off", () => void (chat.calendar.now.online = false)],
      ["the calendar cannot be read", () => void (chat.calendar.now.readable = false)],
      ["another account is connected", () => void (chat.calendar.now.account = SECOND_ACCOUNT)],
      ["no account is connected", () => void (chat.calendar.now.account = null)],
    ])("it stays unknown when %s, also after a restart", async (_name, happens) => {
      await chat.commit(THREE);
      chat.calendar.nextWrites("lose-the-answer");
      await chat.press("send");
      happens();
      expect(await chat.press("dismiss")).toBe("decided");
      const result = [["canceled", "unknown", "not-tried", "not-tried"]];
      expect(closed()).toEqual(result);
      await chat.restart();
      expect(closed()).toEqual(result);
      expect(chat.calendar.tried).toHaveLength(1);
      expect(chat.calendar.events(SECOND_ACCOUNT)).toEqual([]);
    });

    it("it stays unknown when somebody changed the workout since", async () => {
      const { id } = sentRide();
      await chat.commit([{ kind: "edit", eventId: id, patch: { name: "Easy" } }]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      chat.calendar.edit(id, { name: "Hard" });
      await chat.press("dismiss");
      expect(closed()).toEqual([["canceled", "unknown"]]);
    });

    it("no other press fits while it looks", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("lose-the-answer");
      await chat.press("send");
      const seen = chat.view();
      const result = await chat.set().press({ ...seen, press: "dismiss" });
      expect(chat.view().state).toEqual({ ...UNSURE, checking: "dismiss" });
      expect(await chat.press("check-again", seen)).toBe("gone");
      laterOn("1998-03-06");
      expect(await ask("turn-2")).toMatchObject({
        kind: "refused",
        message: expect.stringContaining("wait until it is done"),
      });
      expect(await chat.press("dismiss", seen)).toBe("gone");
      if (result.status === "accepted") await result.run();
      expect(closed()).toEqual([["sent", "sent"]]);
      expect(chat.calendar.tried).toHaveLength(1);
    });
  });

  it("a look that gets no answer from the calendar of the right account stays unsure and writes nothing", async () => {
    await chat.commit([ride()]);
    chat.calendar.nextWrites("lose-the-answer");
    await chat.press("send");
    chat.calendar.now.readable = false;
    expect(await chat.press("check-again")).toEqual(UNSURE);
    expect(chat.calendar.tried).toHaveLength(1);
    chat.calendar.now.readable = true;
    expect(await chat.press("check-again")).toBe("decided");
    expect(chat.calendar.tried).toHaveLength(1);
  });

  describe("each workout says why it was not sent", () => {
    it.each([
      ["intervals.icu refused it", () => chat.calendar.nextWrites(null, "refuse"), "refused"],
      [
        "there is no network",
        () => void (chat.calendar.now.beforeWrite = () => void (chat.calendar.now.online = false)),
        "unreachable",
      ],
      [
        "no account is connected",
        () => void (chat.calendar.now.beforeWrite = () => void (chat.calendar.now.account = null)),
        "not-connected",
      ],
      ["its answer was lost", () => chat.calendar.nextWrites(null, "never-arrives"), "unknown"],
    ])("%s, also after a restart", async (_name, happens, reason) => {
      await chat.commit(THREE);
      happens();
      await chat.press("send");
      expect(deliveries()).toEqual(["sent", reason, "not-tried"]);
      await chat.restart();
      expect(deliveries()).toEqual(["sent", reason, "not-tried"]);
    });

    it("the reason goes away with the next press", async () => {
      await chat.commit(THREE);
      chat.calendar.nextWrites(null, "refuse");
      await chat.press("send");
      chat.calendar.now.online = false;
      expect(await chat.press("retry-remaining")).toEqual({ kind: "partial", done: 1 });
      expect(deliveries()).toEqual(["sent", "unreachable", "not-tried"]);
      chat.calendar.now.online = true;
      expect(await chat.press("retry-remaining")).toBe("decided");
    });
  });

  it("a workout that was deleted in intervals.icu has its own cause", async () => {
    const { id } = sentRide();
    await chat.commit([{ kind: "edit", eventId: id, patch: { name: "Easy" } }]);
    chat.calendar.remove(id);
    expect(await chat.press("send")).toEqual({ kind: "expired", cause: "deleted" });
    expect(chat.calendar.tried).toEqual([]);
  });

  describe("a new request", () => {
    it("closes a set whose day passed, and makes a new one", async () => {
      await chat.commit([ride()]);
      laterOn("1998-03-06");
      expect(await coachReads()).toMatchObject({
        kind: "unavailable",
        reason: expect.stringContaining("new complete set"),
      });
      expect(await ask("turn-2")).toEqual({ kind: "prepared", changeCount: 1 });
      await chat.settle("turn-2", "commit");
      expect(closed()).toEqual([["canceled", "not-tried"]]);
      expect(chat.view().changes).toMatchObject([{ change: { prepared: { name: "New day" } } }]);
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.events().map(({ name }) => name)).toEqual(["New day"]);
    });

    it("closes a set that was made for another account and never sent", async () => {
      await chat.commit([ride()]);
      chat.calendar.now.account = SECOND_ACCOUNT;
      expect((await ask("turn-2")).kind).toBe("prepared");
      await chat.settle("turn-2", "commit");
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.tried).toMatchObject([
        { account: SECOND_ACCOUNT, input: { name: "New day" } },
      ]);
    });

    it("closes a set with a workout that somebody moved to a past day", async () => {
      const { id } = sentRide();
      await chat.commit([{ kind: "edit", eventId: id, patch: { date: "1998-03-09" } }]);
      chat.calendar.edit(id, { startDateLocal: "1998-03-02T00:00:00" });
      expect(await chat.press("send")).toEqual({ kind: "expired", cause: "past" });
      expect((await ask("turn-2")).kind).toBe("prepared");
      expect(closed()).toEqual([["canceled", "not-tried"]]);
    });

    it.each([
      [
        "a set that was sent in part and whose day passed",
        async () => {
          chat.calendar.nextWrites(null, "refuse");
          await chat.press("send");
          laterOn("1998-03-08");
        },
      ],
      [
        "an unsure set whose day passed, also when another account is connected",
        async () => {
          chat.calendar.nextWrites("lose-the-answer");
          await chat.press("send");
          laterOn("1998-03-08");
          await connect(SECOND_ACCOUNT);
        },
      ],
      [
        "a set that was sent in part, when another account is connected",
        async () => {
          chat.calendar.nextWrites(null, "refuse");
          await chat.press("send");
          await connect(SECOND_ACCOUNT);
        },
      ],
      [
        "an unsure set, when another account is connected",
        async () => {
          chat.calendar.nextWrites("lose-the-answer");
          await chat.press("send");
          await connect(SECOND_ACCOUNT);
        },
      ],
      [
        "a set that was sent in part",
        async () => {
          chat.calendar.nextWrites(null, "refuse");
          await chat.press("send");
        },
      ],
      [
        "a set whose first workout intervals.icu refused",
        async () => {
          chat.calendar.nextWrites("refuse");
          await chat.press("send");
        },
      ],
      [
        "a set with a workout that is not the Coach's any more",
        async () => {
          const { id } = sentRide();
          await chat.press("cancel");
          await chat.commit([{ kind: "edit", eventId: id, patch: { name: "Easy" } }]);
          chat.calendar.edit(id, { tags: [] });
          await chat.press("send");
        },
      ],
      [
        "an unsure set",
        async () => {
          chat.calendar.nextWrites("never-arrives");
          await chat.press("send");
        },
      ],
    ])("does not close %s: the athlete must press Dismiss first", async (_name, happens) => {
      await chat.commit(THREE);
      await happens();
      const before = chat.view();
      for (const turnId of ["turn-7", "turn-8"]) {
        const refused = await ask(turnId);
        expect("message" in refused && refused.message).toContain("press Dismiss");
      }
      expect(await coachReads()).toMatchObject({
        kind: "unavailable",
        reason: expect.stringContaining("press Dismiss"),
      });
      expect(chat.view()).toEqual(before);
      await chat.press("dismiss");
      expect((await ask("turn-9")).kind).toBe("prepared");
    });

    it("changes nothing of a set that was sent in part and is ready again", async () => {
      await chat.commit(THREE);
      chat.calendar.nextWrites(null, "refuse");
      await chat.press("send");
      chat.calendar.add({
        category: "WORKOUT",
        name: "Was not there",
        startDateLocal: "1998-03-06T00:00:00",
        movingTime: 3_600,
      });
      expect(await chat.press("retry-remaining")).toMatchObject({ note: "day-changed" });
      const before = chat.view();
      expect(before.changes.map(({ delivery }) => delivery)).toEqual([
        "sent",
        "not-tried",
        "not-tried",
      ]);
      const base = { setId: before.setId, revision: before.revision };
      const replacements = [{ id: before.changes[1]!.change.id, change: NEW_DAY }];
      for (const change of [
        { kind: "replace", base, changes: THREE },
        { kind: "complete", changes: THREE },
        { kind: "revise", base, replacements },
      ] as const)
        expect(await chat.prepare(change, `turn-${change.kind}`)).toMatchObject({
          kind: "refused",
          message: expect.stringContaining("or Cancel"),
        });
      expect(await coachReads()).toMatchObject({ kind: "unavailable" });
      expect(chat.view()).toEqual(before);
      await chat.press("cancel");
      expect(closed()).toEqual([["canceled", "sent", "not-tried", "not-tried"]]);
      expect((await ask("turn-9")).kind).toBe("prepared");
    });

    it("a change of a set that can only be closed does not close it", async () => {
      const { setId, revision } = await chat.commit([ride()]);
      laterOn("1998-03-06");
      const change = {
        kind: "replace",
        base: { setId, revision },
        changes: [NEW_DAY],
      } as const;
      expect(await chat.prepare(change, "turn-2")).toMatchObject({
        kind: "refused",
        message: expect.stringContaining("complete"),
      });
      expect(chat.view().state).toEqual({ kind: "expired", cause: "day-passed" });
    });

    it("that is stopped leaves no card, and the old set stays closed", async () => {
      await chat.commit([ride()]);
      laterOn("1998-03-06");
      await ask("turn-2");
      await chat.settle("turn-2", "abandon");
      expect(chat.set().read()).toBeNull();
      expect(closed()).toEqual([["canceled", "not-tried"]]);
      expect(chat.calendar.tried).toEqual([]);
      expect((await ask("turn-3")).kind).toBe("prepared");
    });
  });

  it("the first account gets nothing when it comes back after the new set was made", async () => {
    await chat.commit([ride()]);
    await connect(SECOND_ACCOUNT);
    await ask("turn-2");
    await chat.settle("turn-2", "commit");
    await connect(FIRST_ACCOUNT);
    expect(await chat.press("send")).toBe("changed");
    expect(chat.calendar.tried).toEqual([]);
  });
});
