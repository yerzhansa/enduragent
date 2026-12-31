import { describe, expect, it, vi } from "vitest";
import { RUNTIME_CONFIGURATION_DEADLINE_MS } from "../../../packages/coach/src/operations.js";
import { pass } from "../../../packages/coach/tests/helpers/coach-clock.js";
import {
  appWithASavedKey,
  aRemovalIsNeverUndone,
  closeAppsAfterEachTest,
  hasEnded,
  type AppWithASavedKey,
} from "./helpers/app-with-a-saved-key.js";

const REFUSED = "The coach could not stop using this credential safely. It was not deleted.";

closeAppsAfterEachTest();

async function openSettings(): Promise<AppWithASavedKey> {
  const app = await appWithASavedKey("anthropic");
  await app.settings.activate();
  return app;
}

function removedAndTheAnswerIsLost(app: AppWithASavedKey): void {
  app.writeSettings.atDisconnect = () => void app.dropTheConnection();
  app.pressDisconnect();
}

async function staysDeleted(app: AppWithASavedKey): Promise<void> {
  await aRemovalIsNeverUndone(app, true);
  expect(app.sent).not.toContain("the saved key");
}

async function waitsBehindAnotherChange() {
  const app = await openSettings();
  const lane = app.coach.holdStoreLane();
  app.coach.save({ intervals: { athlete_id: "0" } });
  app.pressDisconnect();
  await vi.waitFor(() => expect(app.sent).toContain("remove the key"));
  return { app, lane };
}

describe("Delete of an AI provider's key in Settings", { timeout: 30_000 }, () => {
  it("control: removes the key and sends nothing again", async () => {
    const app = await openSettings();
    app.pressDisconnect();
    await staysDeleted(app);
    expect(app.settings.state().status).toBe("deleted");
  });

  it("control: a delete that removed nothing leaves the key in use", async () => {
    const app = await openSettings();
    app.writeSettings.atDisconnect = () => {
      throw new Error("synthetic disk is full");
    };
    app.pressDisconnect();
    await aRemovalIsNeverUndone(app, false);
    expect(app.shown).toContain("The credential was not deleted. Reconnecting to the coach…");
  });

  describe("removed the key, and then the answer is lost", () => {
    it("stays deleted", async () => {
      const app = await openSettings();
      removedAndTheAnswerIsLost(app);
      await staysDeleted(app);
    });

    it("does not say that the credential was not deleted", async () => {
      const app = await openSettings();
      removedAndTheAnswerIsLost(app);
      await hasEnded(app);
      expect(app.shown.filter((text) => text.includes("not deleted"))).toEqual([]);
    });

    it("stays deleted when the coach process starts again and Settings is gone", async () => {
      const app = await openSettings();
      removedAndTheAnswerIsLost(app);
      app.settings.dispose();
      await vi.waitFor(() => expect(app.sent).toContain("Disconnect has ended"));
      await app.sendTheSavedKeysAsAfterARestart();
      await staysDeleted(app);
    });
  });

  it.each([
    [RUNTIME_CONFIGURATION_DEADLINE_MS - 1_000, true],
    [RUNTIME_CONFIGURATION_DEADLINE_MS + 1_000, false],
    [RUNTIME_CONFIGURATION_DEADLINE_MS + 8_000, false],
    [RUNTIME_CONFIGURATION_DEADLINE_MS + 25_000, false],
  ])(
    "waits %i ms behind another change: a removal is never undone",
    async (turnAfterMs, removed) => {
      const { app, lane } = await waitsBehindAnotherChange();
      await pass(turnAfterMs);
      lane.open();
      await aRemovalIsNeverUndone(app, removed);
    },
  );

  it.each([1_000, 20_000])(
    "loses its connection and gets its turn %i ms later: a removal is never undone",
    async (turnAfterMs) => {
      const { app, lane } = await waitsBehindAnotherChange();
      await app.dropTheConnection();
      await pass(turnAfterMs);
      lane.open();
      await aRemovalIsNeverUndone(app, false);
    },
  );

  it("ends before a new coach process gets the saved keys", async () => {
    const { app, lane } = await waitsBehindAnotherChange();
    const sentAgain = await app.restartTheCoach();
    lane.open();
    await sentAgain();
    await hasEnded(app);
    const ended = app.sent.indexOf("Disconnect has ended");
    expect(app.sent.slice(0, ended)).not.toContain("the saved key");
  });

  it("is refused while a reply runs, and the key stays", async () => {
    const app = await openSettings();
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
