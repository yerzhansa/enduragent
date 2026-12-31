import { describe, expect, it, vi } from "vitest";
import { COACH_RPC_CALL_TIMEOUT_MS } from "../../../packages/coach-client/src/call-timeouts.js";
import { RUNTIME_CONFIGURATION_DEADLINE_MS } from "../../../packages/coach/src/operations.js";
import { pass } from "../../../packages/coach/tests/helpers/coach-clock.js";
import {
  NEW_KEY,
  SAVED_KEYS,
  appWithASavedKey,
  aRemovalIsNeverUndone,
  closeAppsAfterEachTest,
  hasEnded,
  type AppWithASavedKey,
} from "./helpers/app-with-a-saved-key.js";

const NOT_DELETED = "The credential was not deleted. Reconnecting to the coach…";
const REFUSED = "The coach could not stop using this credential safely. It was not deleted.";
const LATER_MS = 60_000;
const CLIENT_GIVES_UP_MS = COACH_RPC_CALL_TIMEOUT_MS.configureRuntime ?? Infinity;

closeAppsAfterEachTest();

async function keyIsRemovedAndTheAnswerWaits(app: AppWithASavedKey): Promise<() => void> {
  let lane: ReturnType<AppWithASavedKey["coach"]["holdStoreLane"]> | undefined;
  app.writeSettings.atDisconnect = () => {
    lane = app.coach.holdStoreLane();
  };
  app.pressDisconnect();
  await vi.waitFor(() => expect(lane).toBeDefined());
  return () => {
    expect(app.revoke, "the access ends only after the answer").not.toHaveBeenCalled();
    lane?.open();
  };
}

async function answersTooLate(app: AppWithASavedKey): Promise<void> {
  const answer = await keyIsRemovedAndTheAnswerWaits(app);
  await pass(RUNTIME_CONFIGURATION_DEADLINE_MS);
  answer();
}

async function answersAfterTheAppGaveUp(app: AppWithASavedKey): Promise<void> {
  const answer = await keyIsRemovedAndTheAnswerWaits(app);
  await pass(CLIENT_GIVES_UP_MS + 3_000);
  answer();
}

async function losesItsCaller(app: AppWithASavedKey): Promise<void> {
  const answer = await keyIsRemovedAndTheAnswerWaits(app);
  await app.dropTheConnection();
  await pass(1_000);
  answer();
}

async function staysDisconnected(app: AppWithASavedKey): Promise<void> {
  await vi.waitFor(() => expect(app.settings.state().status).not.toBe("deleting"));
  await pass(LATER_MS);
  expect({
    keysSentAfterwards: app.sent.filter((kind) => kind === "the saved key"),
    coachHasTheKey: await app.coachHasTheKey(),
    savedKey: await app.savedKey(),
    newDownloads: app.coach.downloads() - app.downloadsBefore,
  }).toEqual({
    keysSentAfterwards: [],
    coachHasTheKey: false,
    savedKey: "missing",
    newDownloads: 0,
  });
}

describe("Disconnect of intervals.icu in Settings", { timeout: 30_000 }, () => {
  it("control: removes the key, revokes the access and sends nothing again", async () => {
    const app = await appWithASavedKey("intervals-icu");
    await app.settings.activate();
    app.pressDisconnect();
    await staysDisconnected(app);
    expect(app.revoke).toHaveBeenCalledOnce();
    expect(app.settings.state().status).toBe("deleted");
  });

  it("control: a disconnect that removed nothing leaves intervals.icu connected", async () => {
    const app = await appWithASavedKey("intervals-icu");
    await app.settings.activate();
    app.writeSettings.atDisconnect = () => {
      throw new Error("synthetic disk is full");
    };
    app.pressDisconnect();
    await vi.waitFor(() => expect(app.shown).toContain(NOT_DELETED));
    await pass(LATER_MS);
    expect(await app.coachHasTheKey()).toBe(true);
    expect(await app.savedKey()).toBe("configured");
    expect(app.revoke).not.toHaveBeenCalled();
  });

  describe.each([
    ["the answer comes after the time limit", answersTooLate],
    ["the answer comes after the app stopped waiting for it", answersAfterTheAppGaveUp],
    ["the connection to the coach is lost", losesItsCaller],
  ] as const)("removed the key, and then %s", (_name, goesWrong) => {
    it("stays disconnected", async () => {
      const app = await appWithASavedKey("intervals-icu");
      await app.settings.activate();
      await goesWrong(app);
      await staysDisconnected(app);
    });

    it("ends the access of the removed key at intervals.icu, once", async () => {
      const app = await appWithASavedKey("intervals-icu");
      await app.settings.activate();
      await goesWrong(app);
      await hasEnded(app);
      expect(app.revoke.mock.calls).toEqual([[SAVED_KEYS["intervals-icu"]]]);
    });

    it("does not say that the credential was not deleted", async () => {
      const app = await appWithASavedKey("intervals-icu");
      await app.settings.activate();
      await goesWrong(app);
      await vi.waitFor(() => expect(app.settings.state().status).not.toBe("deleting"));
      await pass(LATER_MS);
      expect(app.shown.filter((text) => text.includes("not deleted"))).toEqual([]);
    });

    it("stays disconnected when the coach process starts again and Settings is gone", async () => {
      const app = await appWithASavedKey("intervals-icu");
      await app.settings.activate();
      await goesWrong(app);
      app.settings.dispose();
      await vi.waitFor(async () => expect(await app.savedKey()).toBeDefined());
      await app.sendTheSavedKeysAsAfterARestart();
      await staysDisconnected(app);
    });
  });

  describe("waits for its turn at the store before it can remove the key", () => {
    async function waitsForItsTurn() {
      const app = await appWithASavedKey("intervals-icu");
      await app.settings.activate();
      const lane = app.coach.holdStoreLane();
      app.pressDisconnect();
      await vi.waitFor(() => expect(app.sent).toContain("remove the key"));
      return { app, lane };
    }

    it.each([
      [24_000, true],
      [RUNTIME_CONFIGURATION_DEADLINE_MS + 1_000, false],
      [CLIENT_GIVES_UP_MS - 250, false],
      [CLIENT_GIVES_UP_MS + 250, false],
      [CLIENT_GIVES_UP_MS + 3_000, false],
      [CLIENT_GIVES_UP_MS + 9_000, false],
      [CLIENT_GIVES_UP_MS + 20_000, false],
    ])("for %i ms: a removal is never undone", async (turnAfterMs, removed) => {
      const { app, lane } = await waitsForItsTurn();
      await pass(turnAfterMs);
      lane.open();
      await aRemovalIsNeverUndone(app, removed);
    });

    it.each([0, 1_000, 9_000, 20_000])(
      "and loses its connection, and gets its turn %i ms later: a removal is never undone",
      async (turnAfterMs) => {
        const { app, lane } = await waitsForItsTurn();
        await app.dropTheConnection();
        await pass(turnAfterMs);
        lane.open();
        await hasEnded(app);
        await aRemovalIsNeverUndone(app, app.sent.includes("the key is removed"));
      },
    );
  });

  it.each([
    ["in time", 1_000],
    ["too late", RUNTIME_CONFIGURATION_DEADLINE_MS],
  ])(
    "leaves a new key alone that is saved while it waits for the answer, which comes %s",
    async (_name, answerAfterMs) => {
      const app = await appWithASavedKey("intervals-icu");
      await app.settings.activate();
      const answer = await keyIsRemovedAndTheAnswerWaits(app);
      app.writeSettings.atDisconnect = () => undefined;
      const saved = app.saveANewKey();
      await pass(answerAfterMs);
      answer();
      await expect(saved).resolves.toMatchObject({ status: "configured", runtimeReady: true });
      await hasEnded(app);
      expect(await app.savedValue()).toBe(NEW_KEY);
      expect(await app.coachHasTheKey()).toBe(true);
      expect(app.revoke.mock.calls).toEqual([[SAVED_KEYS["intervals-icu"]]]);
    },
  );

  it("ends before a new coach process gets the saved keys", async () => {
    const app = await appWithASavedKey("intervals-icu");
    await app.settings.activate();
    const answer = await keyIsRemovedAndTheAnswerWaits(app);
    const sentAgain = await app.restartTheCoach();
    answer();
    await sentAgain();
    await hasEnded(app);
    const ended = app.sent.indexOf("Disconnect has ended");
    expect(app.sent.slice(0, ended)).toEqual(["remove the key", "the key is removed"]);
  });

  it("is refused while a reply runs, and the key stays", async () => {
    const app = await appWithASavedKey("intervals-icu");
    await app.settings.activate();
    await app.coach.send("a question");
    await app.coach.replyRuns();
    app.pressDisconnect();
    await hasEnded(app);
    expect(app.sent).toEqual(["remove the key", "Disconnect has ended"]);
    expect(app.shown.at(-1)).toBe(REFUSED);
    expect(await app.savedKey()).toBe("configured");
    app.coach.modelAnswer.open();
    await app.coach.replyEnds();
    expect(await app.coachHasTheKey()).toBe(true);
  });
});
