import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorkoutPatch } from "@enduragent/engine";
import { COACH_EVENT_TAG } from "@enduragent/engine/sport";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  desktopWorkoutSet,
  ride,
  type DesktopWorkoutSetHarness,
} from "./helpers/desktop-workout-set.js";
import { FIRST_ACCOUNT, SECOND_ACCOUNT } from "./helpers/filled-calendar.js";

const UNSURE = { kind: "unsure", cause: "answer-lost", checking: false };
const READY = { kind: "ready", note: "none" };

describe("the workout set of the desktop Chat", () => {
  let chat: DesktopWorkoutSetHarness;
  beforeEach(async () => {
    chat = await desktopWorkoutSet();
  });
  afterEach(() => chat.remove());

  const sentRide = () =>
    chat.calendar.add({
      category: "WORKOUT",
      name: "Tempo",
      startDateLocal: "1998-03-06T00:00:00",
      movingTime: 3_600,
      description: "- 60m 150w",
      icuTrainingLoad: 50,
      workoutDoc: { steps: [{ duration: 3_600 }] } as never,
      tags: [COACH_EVENT_TAG],
    });
  const changeOf = (eventId: number, patch: WorkoutPatch) => ({
    kind: "edit" as const,
    eventId,
    patch,
  });
  const firstEvent = () => {
    const [event] = chat.calendar.events();
    if (event === undefined) throw new Error("The calendar is empty.");
    return event;
  };

  describe("a lost answer", () => {
    it.each([
      ["its external id", { uid: "changed-by-the-server" }],
      ["its uid", { externalId: undefined }],
    ])(
      "a sent workout is found by %s, also when intervals.icu filled in steps, load and duration",
      async (_by, change) => {
        await chat.commit([ride()]);
        chat.calendar.nextWrites("lose-the-answer");
        expect(await chat.press("send")).toEqual(UNSURE);
        chat.calendar.edit(firstEvent().id, {
          ...change,
          movingTime: 3_010,
          icuTrainingLoad: 77,
          workoutDoc: { steps: [{ duration: 3_010 }] } as never,
        });
        expect(await chat.press("check-again")).toBe("decided");
        expect(chat.calendar.tried).toHaveLength(1);
        expect(chat.calendar.events()).toHaveLength(1);
      },
    );

    it("a workout that never arrived is written again with the same uid", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      expect(chat.calendar.events()).toHaveLength(0);
      expect(await chat.press("check-again")).toBe("decided");
      const [first, second] = chat.calendar.tried;
      expect(first?.input?.uid).toEqual(expect.stringMatching(/\S/u));
      expect(second?.input?.uid).toBe(first?.input?.uid);
      expect([first?.upsertOnUid, second?.upsertOnUid]).toEqual([true, true]);
    });

    it("a first write that arrives after the second one makes no second workout", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("arrives-late");
      await chat.press("send");
      await chat.press("check-again");
      chat.calendar.deliverLateWrites();
      expect(chat.calendar.events()).toHaveLength(1);
    });

    const everyField = {
      date: "1998-03-07",
      name: "Longer tempo",
      durationSeconds: 4_200,
      description: "- 70m 150w",
      trainingLoad: 61,
      structure: { steps: [{ duration: 4_200 }] },
    } satisfies WorkoutPatch;
    it.each([
      ["date", { startDateLocal: "1998-03-06T00:00:00" }],
      ["name", { name: "Tempo" }],
      ["duration", { movingTime: 3_600 }],
      ["description", { description: "- 60m 150w" }],
      ["training load", { icuTrainingLoad: 50 }],
      ["structure", { workoutDoc: { steps: [{ duration: 3_600 }] } as never }],
    ])(
      "a change counts as sent only when every sent field is the same: not with another %s",
      async (_field, notTheSame) => {
        const event = sentRide();
        await chat.commit([changeOf(event.id, everyField)]);
        chat.calendar.nextWrites("lose-the-answer");
        expect(await chat.press("send")).toEqual(UNSURE);
        const arrived = firstEvent();
        chat.calendar.edit(event.id, notTheSame);
        expect(await chat.press("check-again")).toEqual(UNSURE);
        expect(chat.calendar.tried).toHaveLength(1);

        chat.calendar.edit(event.id, arrived);
        expect(await chat.press("check-again")).toBe("decided");
        expect(chat.calendar.tried).toHaveLength(1);
      },
    );

    it("a field that was not sent does not count", async () => {
      const event = sentRide();
      await chat.commit([changeOf(event.id, { name: "Longer tempo" })]);
      chat.calendar.nextWrites("lose-the-answer");
      await chat.press("send");
      chat.calendar.edit(event.id, { icuTrainingLoad: 99, movingTime: 10 });
      expect(await chat.press("check-again")).toBe("decided");
    });

    it("Check and try again writes nothing when the event is not as reviewed and not as sent", async () => {
      const event = sentRide();
      await chat.commit([changeOf(event.id, { durationSeconds: 4_200 })]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      chat.calendar.edit(event.id, { name: "Changed by the athlete" });
      expect(await chat.press("check-again")).toEqual(UNSURE);
      expect(chat.calendar.tried).toHaveLength(1);
      expect(firstEvent().name).toBe("Changed by the athlete");
    });

    it("a change whose workout is gone stays unsure", async () => {
      const event = sentRide();
      await chat.commit([changeOf(event.id, { durationSeconds: 4_200 })]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      chat.calendar.remove(event.id);
      expect(await chat.press("check-again")).toEqual(UNSURE);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("a deleted workout that is not found is done", async () => {
      const event = sentRide();
      await chat.commit([{ kind: "delete", eventId: event.id }]);
      chat.calendar.nextWrites("lose-the-answer");
      expect(await chat.press("send")).toEqual(UNSURE);
      expect(await chat.press("check-again")).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("a refused second write stays unsure, because the first one can still arrive", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("arrives-late", "refuse");
      await chat.press("send");
      expect(await chat.press("check-again")).toEqual(UNSURE);
      chat.calendar.deliverLateWrites();
      expect(await chat.press("check-again")).toBe("decided");
      expect(chat.calendar.events()).toHaveLength(1);
      expect(chat.calendar.tried).toHaveLength(2);
    });

    it("with no answer from intervals.icu, the look changes nothing", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      chat.calendar.now.online = false;
      expect(await chat.press("check-again")).toEqual(UNSURE);
      chat.calendar.now.account = null;
      expect(await chat.press("check-again")).toEqual(UNSURE);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("after the lost one was found, the rest of the set goes too", async () => {
      await chat.commit([ride({ name: "One" }), ride({ name: "Two", date: "1998-03-06" })]);
      chat.calendar.nextWrites("lose-the-answer");
      expect(await chat.press("send")).toEqual(UNSURE);
      expect(await chat.press("check-again")).toBe("decided");
      expect(chat.calendar.tried.map(({ input }) => input?.name)).toEqual(["One", "Two"]);
    });
  });

  describe("a press", () => {
    it("that names an old revision gets changed", async () => {
      const old = await chat.commit([ride()]);
      const [item] = old.changes;
      await chat.prepare(
        {
          kind: "revise",
          base: { setId: old.setId, revision: old.revision },
          replacements: [{ id: item?.change.id ?? "", change: ride({ durationSeconds: 1_800 }) }],
        },
        "turn-revise",
      );
      expect(chat.view().state).toEqual({ kind: "updating" });
      expect(await chat.press("send", old)).toBe("changed");
      await chat.settle("turn-revise", "commit");
      expect(chat.view().revision).toBeGreaterThan(old.revision);
      for (const press of ["send", "cancel"] as const) {
        expect(await chat.press(press, old)).toBe("changed");
      }
      expect(chat.calendar.tried).toEqual([]);
    });

    it("on a set that was decided, or that is another one, is gone", async () => {
      const seen = await chat.commit([ride()]);
      expect(await chat.press("send", { ...seen, setId: "another-set" })).toBe("gone");
      expect(await chat.press("cancel")).toBe("decided");
      expect(await chat.press("send", seen)).toBe("gone");
      expect(chat.calendar.tried).toEqual([]);
    });

    it("that does not fit the state of the card is gone", async () => {
      await chat.commit([ride()]);
      expect(await chat.press("retry-remaining")).toBe("gone");
      expect(await chat.press("check-again")).toBe("gone");
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      expect(await chat.press("send")).toBe("gone");
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("two at the same time write once", async () => {
      const seen = await chat.commit([ride()]);
      const results = await Promise.all([chat.press("send", seen), chat.press("send", seen)]);
      expect(results.filter((result) => result === "gone")).toHaveLength(1);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("Dismiss closes an unsure set, and the next workout can be made", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      expect(await chat.press("dismiss")).toBe("decided");
      expect((await chat.commit([ride()])).state).toEqual(READY);
    });
  });

  describe("the account", () => {
    it("prepare works with no account", async () => {
      chat.calendar.now.account = null;
      expect((await chat.commit([ride()])).state).toEqual(READY);
      chat.calendar.now.account = FIRST_ACCOUNT;
      chat.calendar.now.online = false;
      await chat.press("cancel");
      expect((await chat.commit([ride()])).state).toEqual(READY);
      expect(chat.calendar.tried).toEqual([]);
    });

    it("a change of a sent workout needs intervals.icu", async () => {
      chat.calendar.now.account = null;
      const result = await chat.prepare(
        { kind: "complete", changes: [changeOf(1, { name: "Other" })] },
        "turn-1",
      );
      expect(result.kind).toBe("refused");
    });

    it("a set that was prepared with no account takes the connected one at the first Send, also when another one was connected before", async () => {
      chat.calendar.now.account = null;
      await chat.commit([ride(), ride({ date: "1998-03-06" })]);
      chat.calendar.now.account = SECOND_ACCOUNT;
      await chat.set().checkAccount();
      expect(chat.view().state).toEqual(READY);
      chat.calendar.now.account = null;
      expect(await chat.press("send")).toEqual({ kind: "ready", note: "not-connected" });
      chat.calendar.now.account = FIRST_ACCOUNT;
      expect(chat.view().state).toEqual(READY);
      chat.calendar.nextWrites(null, "refuse");
      expect(await chat.press("send")).toEqual({ kind: "partial", done: 1 });

      chat.calendar.now.account = SECOND_ACCOUNT;
      await chat.press("retry-remaining");
      expect(chat.view().state).toEqual({ kind: "expired", cause: "account-changed" });
      expect(chat.calendar.events(SECOND_ACCOUNT)).toEqual([]);
    });

    it("a set that was prepared for one account is never sent to another", async () => {
      await chat.commit([ride()]);
      chat.calendar.now.account = SECOND_ACCOUNT;
      await chat.press("send");
      expect(chat.view().state).toEqual({ kind: "expired", cause: "account-changed" });
      expect(await chat.press("send")).toBe("changed");
      expect(chat.calendar.tried).toEqual([]);

      chat.calendar.now.account = FIRST_ACCOUNT;
      await chat.set().checkAccount();
      expect(chat.view().state).toEqual(READY);
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.tried.map(({ account }) => account)).toEqual([FIRST_ACCOUNT]);
    });

    it("a card that was made with no account takes the account of its next change", async () => {
      chat.calendar.now.account = null;
      const { setId, revision } = await chat.commit([ride()]);
      chat.calendar.now.account = FIRST_ACCOUNT;
      const change = { kind: "replace", base: { setId, revision } } as const;
      await chat.prepare({ ...change, changes: [ride({ name: "Other" })] }, "turn-change");
      await chat.settle("turn-change", "commit");
      chat.calendar.now.account = SECOND_ACCOUNT;
      await chat.press("send");
      expect(chat.view().state).toEqual({ kind: "expired", cause: "account-changed" });
      expect(chat.calendar.tried).toEqual([]);
    });

    it("the account is read before each write, from the client that writes", async () => {
      await chat.commit([ride(), ride({ date: "1998-03-06" }), ride({ date: "1998-03-07" })]);
      chat.calendar.log.length = 0;
      await chat.press("send");
      const { log } = chat.calendar;
      const writes = log.flatMap((line, index) => (line.startsWith("write") ? [index] : []));
      expect(writes).toHaveLength(3);
      for (const index of writes) expect(log[index - 1]).toBe(`account ${FIRST_ACCOUNT}`);
    });

    it("the rest waits when the account changes between two writes", async () => {
      await chat.commit([ride(), ride({ date: "1998-03-06" }), ride({ date: "1998-03-07" })]);
      chat.calendar.now.beforeWrite = () => void (chat.calendar.now.account = SECOND_ACCOUNT);
      await chat.press("send");
      expect(chat.calendar.tried.map(({ account }) => account)).toEqual([FIRST_ACCOUNT]);
      expect(chat.view().state).toEqual({ kind: "expired", cause: "account-changed" });
      expect(chat.view().changes.map(({ delivery }) => delivery)).toEqual([
        "sent",
        "not-tried",
        "not-tried",
      ]);

      chat.calendar.now.beforeWrite = undefined;
      chat.calendar.now.account = FIRST_ACCOUNT;
      await chat.set().checkAccount();
      expect(chat.view().state).toEqual({ kind: "partial", done: 1 });
      expect(await chat.press("retry-remaining")).toBe("decided");
      expect(chat.calendar.events()).toHaveLength(3);
    });

    it("the Coach cannot change a set of another account, and can after Dismiss", async () => {
      const seen = await chat.commit([ride()]);
      chat.calendar.now.account = SECOND_ACCOUNT;
      const replace = {
        kind: "replace",
        base: { setId: seen.setId, revision: seen.revision },
        changes: [ride()],
      } as const;
      expect((await chat.prepare(replace, "turn-2")).kind).toBe("refused");
      expect(chat.view().state).toEqual({ kind: "expired", cause: "account-changed" });
      await chat.press("dismiss");
      await chat.commit([ride()]);
      expect(await chat.press("send")).toBe("decided");
      expect(chat.calendar.tried.map(({ account }) => account)).toEqual([SECOND_ACCOUNT]);
    });
  });

  describe("the day", () => {
    it("a new workout on the day shows before the first write", async () => {
      chat.calendar.add({
        category: "WORKOUT",
        name: "Was there",
        startDateLocal: "1998-03-05T00:00:00",
      });
      const seen = await chat.commit([ride()]);
      chat.calendar.add({
        category: "WORKOUT",
        name: "Group ride",
        startDateLocal: "1998-03-05T00:00:00",
        movingTime: 7_200,
      });
      expect(await chat.press("send")).toEqual({
        kind: "ready",
        note: "day-changed",
        newOnDay: [{ date: "1998-03-05", name: "Group ride", durationSeconds: 7_200 }],
      });
      expect(chat.view().revision).toBeGreaterThan(seen.revision);
      expect(chat.calendar.tried).toEqual([]);
      expect(await chat.press("send", seen)).toBe("changed");
      expect(await chat.press("send")).toBe("decided");
    });

    it("a day that the app never read is not called changed", async () => {
      chat.calendar.add({
        category: "WORKOUT",
        name: "Group ride",
        startDateLocal: "1998-03-05T00:00:00",
      });
      chat.calendar.now.online = false;
      await chat.commit([ride()]);
      chat.calendar.now.online = true;
      expect(await chat.press("send")).toBe("decided");
    });

    it("the app does not call its own workout new on the day", async () => {
      await chat.commit([ride({ name: "One" }), ride({ name: "Two" })]);
      chat.calendar.nextWrites(null, "refuse");
      expect(await chat.press("send")).toEqual({ kind: "partial", done: 1 });
      expect(await chat.press("retry-remaining")).toBe("decided");
    });

    it("a workout that somebody changed is reviewed again before it is written", async () => {
      const event = sentRide();
      await chat.commit([changeOf(event.id, { durationSeconds: 4_200 })]);
      chat.calendar.edit(event.id, { name: "Changed by the athlete" });
      expect(await chat.press("send")).toEqual({ kind: "ready", note: "changed" });
      expect(chat.calendar.tried).toEqual([]);
      expect(chat.view().changes[0]?.change).toMatchObject({
        desired: { name: "Changed by the athlete", durationSeconds: 4_200 },
      });
      expect(await chat.press("send")).toBe("decided");
    });

    it("the rest of a set whose workout was changed after the first write is reviewed again", async () => {
      const event = sentRide();
      await chat.commit([ride(), changeOf(event.id, { durationSeconds: 4_200 })]);
      chat.calendar.nextWrites(null, "refuse");
      expect(await chat.press("send")).toEqual({ kind: "partial", done: 1 });
      chat.calendar.edit(event.id, { name: "Changed by the athlete" });
      expect(await chat.press("retry-remaining")).toEqual({ kind: "ready", note: "changed" });
      expect(chat.view().changes.map(({ delivery }) => delivery)).toEqual(["sent", "not-tried"]);
      expect(chat.calendar.tried).toHaveLength(2);
      expect(await chat.press("send")).toBe("decided");
    });

    it("a workout whose day passed cannot be sent, and a set that is being sent finishes", async () => {
      await chat.commit([ride({ date: "1998-03-03" }), ride({ date: "1998-03-03", name: "Two" })]);
      chat.calendar.now.beforeWrite = () =>
        void (chat.now.ms = Date.parse("1998-03-04T00:00:01.000Z"));
      expect(await chat.press("send")).toBe("decided");

      chat.calendar.now.beforeWrite = undefined;
      await chat.commit([ride({ date: "1998-03-04" })]);
      chat.now.ms = Date.parse("1998-03-05T00:00:01.000Z");
      expect(chat.view().state).toEqual({ kind: "expired", cause: "day-passed" });
      expect(await chat.press("send")).toBe("changed");
      expect(chat.calendar.tried).toHaveLength(2);
    });

    it("a workout that is no longer the Coach's cannot be sent", async () => {
      const event = sentRide();
      await chat.commit([changeOf(event.id, { durationSeconds: 4_200 })]);
      chat.calendar.edit(event.id, { tags: [] });
      expect(await chat.press("send")).toEqual({ kind: "expired", cause: "not-ours" });
      expect(await chat.press("dismiss")).toBe("decided");
      expect(chat.calendar.tried).toEqual([]);
    });
  });

  describe("a restart", () => {
    const stateOnDisk = async (change: (record: Record<string, unknown>) => unknown) => {
      const folder = join(chat.dataDir, "workout-change-sets", "desktop");
      const [file] = (await readdir(folder)).filter((name) => name.endsWith(".json"));
      if (file === undefined) throw new Error("No set was saved.");
      const path = join(folder, file);
      await writeFile(path, JSON.stringify(change(JSON.parse(await readFile(path, "utf8")))));
      await chat.restart();
    };
    const while_ = (kind: "preflighting" | "executing") =>
      stateOnDisk((record) => {
        const { pending, finished, context, notice } = record.state as {
          readonly pending: readonly unknown[];
        } & Record<string, unknown>;
        const payload = { finished, context, notice };
        const [attempting, ...rest] = pending;
        return {
          ...record,
          state:
            kind === "preflighting"
              ? { kind, ...payload, pending }
              : { kind, ...payload, pending: rest, attempting, attemptId: "a" },
        };
      });

    it("opens with no network and writes nothing", async () => {
      await chat.commit([ride()]);
      chat.calendar.now.online = false;
      await while_("executing");
      expect(chat.view().state).toEqual({ kind: "unsure", cause: "app-closed", checking: false });
      await chat.set().checkAccount();
      expect(chat.view().state).toEqual({ kind: "unsure", cause: "app-closed", checking: false });
      chat.calendar.now.online = true;
      await chat.set().checkAccount();
      expect(chat.view().state).toEqual({ kind: "unsure", cause: "app-closed", checking: false });
      expect(chat.calendar.tried).toEqual([]);
      expect(await chat.press("check-again")).toBe("decided");
      expect(chat.calendar.events()).toHaveLength(1);
    });

    it("finds a workout that arrived while the app was closed, with no press", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("lose-the-answer");
      await chat.press("send");
      await chat.restart();
      await chat.set().checkAccount();
      expect(chat.set().read()).toBeNull();
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("looks in no other account", async () => {
      await chat.commit([ride()]);
      chat.calendar.nextWrites("lose-the-answer");
      await chat.press("send");
      await chat.restart();
      chat.calendar.now.account = SECOND_ACCOUNT;
      chat.calendar.looks.length = 0;
      await chat.set().checkAccount();
      expect(chat.view().state).toEqual({ kind: "expired", cause: "account-changed" });
      expect(chat.calendar.looks).toEqual([]);
    });

    it("before the first write, says that the app closed, and sends after a press", async () => {
      await chat.commit([ride()]);
      await while_("preflighting");
      expect(chat.view().state).toEqual({ kind: "unsure", cause: "app-closed", checking: false });
      expect(chat.calendar.tried).toEqual([]);
      expect(await chat.press("check-again")).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("gives back the old version of a card that was being changed", async () => {
      const seen = await chat.commit([ride()]);
      await chat.prepare(
        {
          kind: "replace",
          base: { setId: seen.setId, revision: seen.revision },
          changes: [ride({ name: "Other" })],
        },
        "turn-2",
      );
      await chat.restart();
      expect(chat.view()).toEqual(seen);
    });
  });
});
