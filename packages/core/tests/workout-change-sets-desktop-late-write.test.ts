import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { COACH_EVENT_TAG } from "@enduragent/engine/sport";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  desktopWorkoutSet,
  ride,
  type DesktopWorkoutSetHarness,
} from "./helpers/desktop-workout-set.js";
import { SECOND_ACCOUNT } from "./helpers/filled-calendar.js";

const WAIT_MS = 60_000;
const UNSURE = { kind: "unsure", cause: "answer-lost", checking: null };
const WAITING = { ...UNSURE, checking: "check-again" };
const NOT_SENT = { kind: "partial", done: 0 };

describe("a write that intervals.icu may still get", () => {
  let chat: DesktopWorkoutSetHarness;
  beforeEach(async () => {
    chat = await desktopWorkoutSet();
  });
  afterEach(() => chat.remove());

  const loseAWrite = async (fate: "arrives-late" | "never-arrives" = "arrives-late") => {
    await chat.commit([ride()]);
    chat.calendar.nextWrites(fate);
    expect(await chat.press("send")).toEqual(UNSURE);
  };
  const later = (ms: number) => void (chat.now.ms += ms);
  const state = () => chat.set().read()?.state ?? "decided";
  const results = () =>
    chat
      .set()
      .unposted()
      .filter(({ result }) => result !== null)
      .map(({ result, changes }) => [result, ...changes.map(({ delivery }) => delivery)]);
  const lookAtStart = async () => {
    await chat.restart();
    await chat.set().checkAccount();
  };

  describe("Check and try again", () => {
    it("a late write inside the waiting time makes no second workout", async () => {
      await loseAWrite();
      expect(await chat.press("check-again")).toEqual(WAITING);
      expect(chat.planned()?.inMs).toBe(WAIT_MS);
      chat.calendar.deliverLateWrites();
      expect(await chat.plannedLook()).toBe("decided");
      expect(results()).toEqual([["sent", "sent"]]);
      expect(chat.calendar.events()).toHaveLength(1);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("looks at once, and a workout that is there is sent with no waiting", async () => {
      await loseAWrite();
      chat.calendar.deliverLateWrites();
      expect(await chat.press("check-again")).toBe("decided");
      expect(chat.planned()).toBeUndefined();
    });

    it("writes only after the waiting time, and only when the second look finds nothing", async () => {
      await loseAWrite("never-arrives");
      later(WAIT_MS - 1);
      expect(await chat.press("check-again")).toEqual(WAITING);
      expect(chat.planned()?.inMs).toBe(1);
      expect(chat.calendar.tried).toHaveLength(1);
      expect(await chat.plannedLook()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
      expect(chat.calendar.events()).toHaveLength(1);
    });

    it("after the waiting time, writes at once", async () => {
      await loseAWrite("never-arrives");
      later(WAIT_MS);
      expect(await chat.press("check-again")).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
    });

    it("waits again after a second write with no answer", async () => {
      await loseAWrite("never-arrives");
      later(WAIT_MS);
      chat.calendar.nextWrites("arrives-late");
      expect(await chat.press("check-again")).toEqual(UNSURE);
      expect(await chat.press("check-again")).toEqual(WAITING);
      expect(chat.planned()?.inMs).toBe(WAIT_MS);
      chat.calendar.deliverLateWrites();
      expect(await chat.plannedLook()).toBe("decided");
      expect(chat.calendar.events()).toHaveLength(1);
    });

    it("counts from the end of the write, not from its start", async () => {
      await chat.commit([ride()]);
      chat.calendar.now.beforeWrite = () => later(30_000);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      expect(await chat.press("check-again")).toEqual(WAITING);
      expect(chat.planned()?.inMs).toBe(WAIT_MS);
    });

    it("does not trust a look that started inside the waiting time and ended after it", async () => {
      await loseAWrite();
      later(WAIT_MS - 1);
      chat.calendar.now.afterLook = () => later(5);
      expect(await chat.press("check-again")).toEqual(WAITING);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("waits again when the planned look starts too early", async () => {
      await loseAWrite("never-arrives");
      await chat.press("check-again");
      later(-10);
      expect(await chat.plannedLook()).toEqual(WAITING);
      expect(chat.planned()?.inMs).toBe(10);
      expect(chat.calendar.tried).toHaveLength(1);
      expect(await chat.plannedLook()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
    });

    it("plans nothing when intervals.icu does not answer", async () => {
      await loseAWrite("never-arrives");
      chat.calendar.now.readable = false;
      expect(await chat.press("check-again")).toEqual(UNSURE);
      expect(chat.planned()).toBeUndefined();
    });

    it("a refused second write was not sent, because the first one is dead", async () => {
      await loseAWrite("never-arrives");
      later(WAIT_MS);
      chat.calendar.nextWrites("refuse");
      expect(await chat.press("check-again")).toEqual(NOT_SENT);
      expect(chat.view().changes).toMatchObject([{ delivery: "refused" }]);
    });

    it("a workout that did not arrive follows the day that the athlete reviewed", async () => {
      await loseAWrite("never-arrives");
      await chat.press("check-again");
      chat.calendar.add({
        category: "WORKOUT",
        name: "Group ride",
        startDateLocal: "1998-03-05T00:00:00",
      });
      expect(await chat.plannedLook()).toMatchObject({ kind: "ready", note: "day-changed" });
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("waits also before it writes a change again", async () => {
      const { id } = chat.calendar.add({
        category: "WORKOUT",
        name: "Tempo",
        startDateLocal: "1998-03-05T00:00:00",
        tags: [COACH_EVENT_TAG],
      });
      await chat.commit([{ kind: "edit", eventId: id, patch: { name: "Easy" } }]);
      chat.calendar.nextWrites("arrives-late");
      await chat.press("send");
      expect(await chat.press("check-again")).toEqual(WAITING);
      chat.calendar.deliverLateWrites();
      expect(await chat.plannedLook()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(1);
    });
  });

  describe("while the app waits", () => {
    beforeEach(async () => {
      await loseAWrite();
      expect(await chat.press("check-again")).toEqual(WAITING);
    });

    it("a second Check and try again does not fit", async () => {
      expect(await chat.press("check-again")).toBe("gone");
      expect(await chat.plannedLook()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
    });

    it("Dismiss works, saves unknown, and the planned look does nothing", async () => {
      expect(await chat.press("dismiss")).toBe("decided");
      expect(results()).toEqual([["canceled", "unknown"]]);
      const before = [...chat.calendar.looks];
      expect(await chat.plannedLook()).toBe("gone");
      expect(chat.calendar.looks).toEqual(before);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("the planned look does not start while Dismiss looks", async () => {
      const dismiss = await chat.set().press({ ...chat.view(), press: "dismiss" });
      expect(state()).toEqual({ ...UNSURE, checking: "dismiss" });
      expect(await chat.plannedLook()).toBe("gone");
      if (dismiss.status === "accepted") await dismiss.run();
      expect(results()).toEqual([["canceled", "not-tried"]]);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("the planned look of a closed set leaves the next one alone", async () => {
      const planned = chat.planned();
      await chat.press("dismiss");
      await loseAWrite("never-arrives");
      expect(await chat.press("check-again")).toEqual(WAITING);
      expect(await planned?.start()).toEqual({ status: "refused", reason: "gone" });
      expect(state()).toEqual(WAITING);
    });

    it("another account ends it, and nothing is written", async () => {
      chat.calendar.now.account = SECOND_ACCOUNT;
      await chat.set().checkAccount();
      expect(state()).toEqual({ kind: "expired", cause: "account-changed" });
      expect(await chat.plannedLook()).toBe("changed");
      chat.calendar.now.account = "i1001";
      await chat.set().checkAccount();
      expect(state()).toEqual(UNSURE);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("another account that shows only at the planned look gets no write", async () => {
      chat.calendar.now.account = SECOND_ACCOUNT;
      expect(await chat.plannedLook()).toEqual({ kind: "expired", cause: "account-changed" });
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("a day that passed ends it, and nothing is written", async () => {
      later(Date.parse("1998-03-06T10:00:00.000Z") - chat.now.ms);
      expect(state()).toEqual({ kind: "expired", cause: "day-passed" });
      expect(await chat.plannedLook()).toBe("changed");
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("Delete history closes the set, and the planned look does nothing", async () => {
      await chat.set().posted(chat.view().setId, chat.now.ms, null);
      expect(await chat.set().closePostedBefore(Number.MAX_SAFE_INTEGER)).toBe("closed");
      expect(await chat.plannedLook()).toBe("gone");
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("after a restart nothing goes by itself, and the time that passed still counts", async () => {
      later(20_000);
      await chat.restart();
      expect(state()).toEqual(UNSURE);
      expect(await chat.press("check-again")).toEqual(WAITING);
      expect(chat.planned()?.inMs).toBe(WAIT_MS - 20_000);
      expect(chat.calendar.tried).toHaveLength(1);
    });
  });

  describe("a look that finds nothing is trusted only after the waiting time", () => {
    const looks = [
      ["the look at a start", lookAtStart, UNSURE, NOT_SENT],
      ["the look of Dismiss", () => chat.press("dismiss"), "decided", "decided"],
    ] as const;

    it.each(looks)("%s, before", async (_name, look, before) => {
      await loseAWrite();
      later(WAIT_MS - 1);
      await look();
      expect(state()).toEqual(before);
      const unknown = before === "decided" ? results()[0]?.[1] : chat.view().changes[0]?.delivery;
      expect(unknown).toBe("unknown");
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it.each(looks)("%s, after", async (_name, look, _before, after) => {
      await loseAWrite("never-arrives");
      later(WAIT_MS);
      await look();
      expect(state()).toEqual(after);
      const notSent = after === "decided" ? results()[0]?.[1] : chat.view().changes[0]?.delivery;
      expect(notSent).toBe("not-tried");
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it.each(
      looks.flatMap(([name, look]) => [
        [name, "inside", WAIT_MS - 1, look] as const,
        [name, "after", WAIT_MS, look] as const,
      ]),
    )("%s finds a late write %s the waiting time", async (_name, _when, ms, look) => {
      await loseAWrite();
      chat.calendar.deliverLateWrites();
      later(ms);
      await look();
      expect(state()).toBe("decided");
      expect(results()).toEqual([["sent", "sent"]]);
    });

    it("the look at a start stays unsure, and after a late write the next one finds it", async () => {
      await loseAWrite();
      await lookAtStart();
      expect(state()).toEqual(UNSURE);
      chat.calendar.deliverLateWrites();
      later(WAIT_MS);
      await lookAtStart();
      expect(results()).toEqual([["sent", "sent"]]);
      expect(chat.calendar.events()).toHaveLength(1);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it.each([
      ["before", 0],
      ["after", WAIT_MS],
    ])("a new request looks for nothing and decides nothing, %s", async (_when, ms) => {
      await loseAWrite();
      later(ms);
      const looked = chat.calendar.looks.length;
      const asked = await chat.prepare({ kind: "complete", changes: [ride()] }, "turn-7");
      expect(asked).toMatchObject({ kind: "refused" });
      expect(await chat.set().preparation.readPending({ chatId: "desktop" })).toMatchObject({
        kind: "unavailable",
      });
      expect(chat.calendar.looks).toHaveLength(looked);
      expect(chat.view()).toMatchObject({ state: UNSURE, changes: [{ delivery: "unknown" }] });
    });
  });

  describe("the saved time", () => {
    const editRecord = async (edit: (state: Record<string, unknown>) => void) => {
      const folder = join(chat.dataDir, "workout-change-sets", "desktop");
      const [file] = (await readdir(folder)).filter((name) => name.endsWith(".json"));
      const path = join(folder, file ?? "");
      const record = JSON.parse(await readFile(path, "utf8"));
      edit(record.state);
      await writeFile(path, JSON.stringify(record));
    };

    it.each([
      ["the clock of the computer went back", async () => later(-3_600_000)],
      ["the record has none", () => editRecord((saved) => void delete saved.unansweredAtMs)],
    ])("starts again when %s, and then ends", async (_name, happens) => {
      await loseAWrite("never-arrives");
      later(WAIT_MS);
      await happens();
      await lookAtStart();
      expect(state()).toEqual(UNSURE);
      later(WAIT_MS - 1);
      await lookAtStart();
      expect(state()).toEqual(UNSURE);
      later(1);
      await lookAtStart();
      expect(state()).toEqual(NOT_SENT);
    });

    it("starts when the app opens again after it quit during the write", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("the-app-quits-first");
      void chat.press("send");
      await expect.poll(() => chat.calendar.tried.length).toBe(1);
      later(3_600_000);
      await lookAtStart();
      expect(state()).toEqual({ ...UNSURE, cause: "app-closed" });
      later(WAIT_MS);
      await lookAtStart();
      expect(state()).toEqual(NOT_SENT);
      expect(chat.calendar.tried).toHaveLength(1);
    });
  });

  it("two workouts with one external id count as sent, and both stay", async () => {
    await loseAWrite();
    later(WAIT_MS);
    chat.calendar.nextWrites("lose-the-answer");
    expect(await chat.press("check-again")).toEqual(UNSURE);
    chat.calendar.deliverLateWrites();
    expect(await chat.press("check-again")).toBe("decided");
    expect(chat.calendar.events()).toHaveLength(2);
    expect(chat.set().unposted()).toMatchObject([
      { result: "sent", changes: [{ delivery: "sent", isTwice: true }] },
    ]);
  });
});
