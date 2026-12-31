import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { createCoachTimelineRepository } from "@enduragent/kernel/store";
import {
  INTERVALS_KEY,
  REPLY_MUST_END_MS,
  afterAllReadyWork,
  closeCoachesAfterEachTest,
  gate,
  makeRoot,
  openCoach,
} from "./helpers/refreshing-coach.js";

closeCoachesAfterEachTest();

const sameKey = { intervals: { api_key: INTERVALS_KEY } };
const sameTimezone = { session: { timezone: "UTC" } };
const disconnect = { intervals: { clear_credential: true } } as const;
const busyReplying = { schemaVersion: 3, status: "refused", reason: "busy-replying" } as const;
const firstKey = { intervals: { api_key: "synthetic-first-key", athlete_id: "synthetic" } };

describe("a reply while the app swaps its coach settings", { timeout: 15_000 }, () => {
  it("ends a reply that runs when the first refresh starts", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("answers a message while intervals.icu still checks the account", async () => {
    const app = await openCoach();
    void app.refresh();
    await app.ownerAsked();
    app.modelAnswer.open();
    await app.send("during the check");
    await app.replyEnds();
    app.ownerAnswer.open();
    await app.swapIsDone();
  });

  it("ends a reply that runs when the account check ends", async () => {
    const app = await openCoach();
    void app.refresh();
    await app.ownerAsked();
    await app.send("during the check");
    await app.modelAsked();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("ends a reply that runs when a failed first refresh is tried again", async () => {
    const app = await openCoach({ ownerFailsFirst: true });
    await expect(app.refresh()).rejects.toThrow("synthetic network failure");
    await app.send("later");
    await app.modelAsked();
    await app.ownerAskedAgain();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("ends a reply and then the save when the same intervals.icu key is saved again", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    app.ownerAnswer.open();
    const saved = app.coach.operations.configureRuntime(sameKey);
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    await expect(saved).resolves.toMatchObject({ status: "applied" });
  });

  it("ends a reply when a save waits for it and the first refresh waits for the save", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    const saved = app.coach.operations.configureRuntime(sameTimezone);
    await app.swapWaits();
    void app.refresh();
    await app.ownerAsked();
    app.ownerAnswer.open();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    await expect(saved).resolves.toMatchObject({ status: "applied" });
  });

  it("ends the reply to a queued message that the app sends by itself after a new start", async () => {
    const root = await makeRoot();
    const before = await openCoach({ root, sendsNothing: true });
    await before.send("queued");
    await before.isQueued("queued");
    await before.close();

    const app = await openCoach({ root });
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    expect(app.timesModelAsked()).toBe(1);
  });

  it("ends a reply that uses its tools while the swap waits for it", async () => {
    const app = await openCoach({
      useTools: [
        { name: "read_plan_reference", input: {} },
        { name: "request_plan_change", input: {} },
        { name: "conversation_search", input: { query: "ride" } },
        { name: "intervals_fetch_athlete", input: {} },
        { name: "start_plan_creation", input: {} },
      ],
    });
    await app.send("early");
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    app.modelAnswer.open();
    await app.replyEnds();
    await app.swapIsDone();
    expect(app.toolAnswers, "every tool gave its real answer").toMatchObject([
      { data: { reason: "no-plan" } },
      { status: "no-plan" },
      { data: { status: "results" } },
      { data: { error: "store_read_unavailable" } },
      { status: "opened", outcome: "created" },
    ]);
  });

  it("stops a reply while intervals.icu still checks the account", async () => {
    const app = await openCoach();
    void app.refresh();
    await app.ownerAsked();
    await app.send("during the check");
    await app.modelAsked();
    await expect(app.stop()).resolves.toEqual({ status: "accepted" });
    await app.replyEnds();
    app.ownerAnswer.open();
    await app.swapIsDone();
  });

  it("stops a reply while the swap waits for it", async () => {
    const app = await openCoach();
    await app.send("early");
    await app.modelAsked();
    void app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    await expect(app.stop()).resolves.toEqual({ status: "accepted" });
    await app.replyEnds();
    await app.swapIsDone();
  });

  it("ends a reply that starts after the first refresh", async () => {
    const app = await openCoach();
    app.ownerAnswer.open();
    app.modelAnswer.open();
    await app.refresh().catch(() => undefined);
    await app.send("after");
    await app.replyEnds();
    await app.swapIsDone();
  });
});

describe(
  "a reply that is refused while a change of the settings waits",
  { timeout: 15_000 },
  () => {
    it.each([
      ["the first refresh", undefined],
      ["a save of the same intervals.icu key", sameKey],
      ["a save of the same time zone", sameTimezone],
    ])("is remembered after %s and after a new start", async (_name, save) => {
      const app = await openCoach({ refusesReplies: true });
      await app.send("early");
      await app.modelAsked();
      app.ownerAnswer.open();
      const change =
        save === undefined ? app.refresh() : app.coach.operations.configureRuntime(save);
      await app.swapWaits();
      await app.replyRuns();
      app.modelAnswer.open();
      await app.stoppedFor("provider-refused");
      await change;

      await app.checkTheAi();
      await app.aiCheckSays("refused");
      await app.close();

      const again = await openCoach({ root: app.root });
      await again.aiCheckSays("refused");
    });
  },
);

describe("a save while the first refresh waits for a reply", { timeout: 15_000 }, () => {
  async function openWithWaitingSwap(options: { readonly intervalsKey?: string } = {}) {
    const app = await openCoach(options);
    await app.send("early");
    await app.modelAsked();
    const refreshed = app.refresh();
    app.ownerAnswer.open();
    await app.swapWaits();
    return { app, refreshed };
  }

  it.each([
    ["a disconnect", disconnect],
    ["a new key", { intervals: { api_key: "synthetic-other-key" } }],
    ["another athlete", { intervals: { athlete_id: "synthetic-other" } }],
  ])("refuses %s at once, and the refresh still finishes", async (_name, change) => {
    const { app, refreshed } = await openWithWaitingSwap();
    const save = app.save(change);
    await vi.waitFor(() => expect(save.answer()).toEqual(busyReplying));
    const settings = await app.coach.operations.getRuntimeConfig({});
    expect(settings.intervals).toMatchObject({
      athlete_id: "synthetic",
      credential_configured: true,
      credential_verification_pending: true,
    });
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    await app.swapIsDone();
    expect(app.downloads()).toBe(1);
  });

  it("applies the same key after the reply, and the refresh finishes", async () => {
    const { app, refreshed } = await openWithWaitingSwap();
    const save = app.save(sameKey);
    await afterAllReadyWork();
    expect(save.answer()).toBeUndefined();
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    await vi.waitFor(() => expect(save.answer()).toMatchObject({ status: "applied" }));
    await app.swapIsDone();
  });

  it("answers a disconnect at once when there is no key to clear", async () => {
    const { app, refreshed } = await openWithWaitingSwap({ intervalsKey: "" });
    const newKey = app.save(firstKey);
    await vi.waitFor(() => expect(newKey.answer()).toEqual(busyReplying));
    const save = app.save(disconnect);
    await vi.waitFor(() =>
      expect(save.answer()).toEqual({
        schemaVersion: 3,
        status: "refused",
        reason: "credential-required",
      }),
    );
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    expect((await app.coach.operations.getRuntimeConfig({})).intervals).toMatchObject({
      credential_configured: false,
    });
  });

  it("downloads the training data by itself when a refused first key is sent again", async () => {
    const { app, refreshed } = await openWithWaitingSwap({ intervalsKey: "" });
    const refused = app.save(firstKey);
    await vi.waitFor(() => expect(refused.answer()).toEqual(busyReplying));
    app.modelAnswer.open();
    await app.replyEnds();
    await expect(refreshed).resolves.toBeUndefined();
    const downloadsBefore = app.downloads();

    const again = app.save(firstKey);
    await vi.waitFor(() => expect(again.answer()).toMatchObject({ status: "applied" }));
    await vi.waitFor(() => expect(app.downloads()).toBe(downloadsBefore + 1));
    await app.swapIsDone();
  });

  it("does not do a refused disconnect after the reply", async () => {
    const app = await openCoach();
    app.ownerAnswer.open();
    await app.refresh();
    await app.send("early");
    await app.modelAsked();
    const save = app.save(disconnect);
    await vi.waitFor(() => expect(save.answer()).toEqual(busyReplying));
    app.modelAnswer.open();
    await app.replyEnds();
    await afterAllReadyWork();
    await app.swapIsDone();
  });

  it("starts the refresh again when a disconnect ended it and is then refused", async () => {
    const held = gate();
    const app = await openCoach({ download: () => held.opened });
    app.ownerAnswer.open();
    const refreshed = app.refresh();
    await vi.waitFor(() => expect(app.downloads()).toBe(1));
    const save = app.save(disconnect);
    await app.send("after the disconnect");
    await app.replyRuns();
    held.open();
    await expect(refreshed).rejects.toThrow("intervals.icu credential cleared");
    await vi.waitFor(() => expect(save.answer()).toEqual(busyReplying));
    app.modelAnswer.open();
    await app.replyEnds();
    await vi.waitFor(() => expect(app.downloads()).toBe(2), { timeout: REPLY_MUST_END_MS });
    await app.swapIsDone();
  });
});

describe("a tried again Delete everything", { timeout: 15_000 }, () => {
  const erasedAt = Date.parse("1998-03-02T08:00:00Z");
  const oldTurn = {
    id: "turn-old",
    kind: "turn",
    occurredAtMs: erasedAt - 1,
    localDay: "1998-03-02",
    displayJson: JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: "old",
      completedAt: new Date(erasedAt - 1).toISOString(),
      athleteText: "Synthetic old question.",
      coachText: "Synthetic old answer.",
      attachments: [
        {
          attachmentId: "synthetic-attachment",
          displayName: "synthetic.pdf",
          kind: "document",
          extension: "pdf",
        },
      ],
    }),
    modelJson: null,
    modelTokens: 0,
    source: "live",
  } as const;

  it("ends together with a reply and a save that started while it ran", async () => {
    const app = await openCoach();
    const timeline = createCoachTimelineRepository(app.store);
    await timeline.insertEntries([oldTurn]);
    await timeline.recordErasure({
      beforeMs: Number.MAX_SAFE_INTEGER,
      scope: "everything",
      erasedAtMs: erasedAt,
    });
    const storeLane = app.holdStoreLane();
    const erased = app.coach.operations.retryConversationMigration!({});
    await storeLane.isWaitedFor();
    await app.send("while the erase runs");
    await app.replyRuns();
    const saved = app.coach.operations.configureRuntime(sameTimezone);
    await app.swapWaits();
    app.modelAnswer.open();
    storeLane.open();
    await app.replyEnds();
    await expect(erased).resolves.toMatchObject({ status: "empty" });
    await expect(saved).resolves.toMatchObject({ status: "applied" });
  });
});

describe("a first intervals.icu key", { timeout: 15_000 }, () => {
  it("lets no other store work run while its account claim is written", async () => {
    const steps: string[] = [];
    const written = gate();
    const app = await openCoach({
      intervalsKey: "",
      claim: async () => {
        steps.push("claim starts");
        await written.opened;
        steps.push("claim ends");
      },
    });
    app.ownerAnswer.open();
    const save = app.save(firstKey);
    await vi.waitFor(() => expect(steps).toEqual(["claim starts"]));
    const otherWork = app.coach.operations.getLanguagePreference!({}).then(() => {
      steps.push("other work ends");
    });
    await afterAllReadyWork();
    written.open();
    await otherWork;
    expect(steps).toEqual(["claim starts", "claim ends", "other work ends"]);
    await vi.waitFor(() => expect(save.answer()).toMatchObject({ status: "applied" }));
  });
});

describe("a first intervals.icu key that cannot be saved", { timeout: 15_000 }, () => {
  const before = "sentinel: unchanged\n";

  it("keeps the old settings and answers the next message when the account claim fails", async () => {
    const app = await openCoach({
      intervalsKey: "",
      claim: () => Promise.reject(new Error("synthetic claim failure")),
    });
    await writeFile(app.configFile, before);
    app.ownerAnswer.open();
    await expect(app.coach.operations.configureRuntime(firstKey)).rejects.toThrow(
      "synthetic claim failure",
    );
    expect(await readFile(app.configFile, "utf8")).toBe(before);
    await expect(app.coach.operations.getRuntimeConfig({})).resolves.toMatchObject({
      intervals: { credential_configured: false },
    });
    app.modelAnswer.open();
    await app.send("next");
    await app.replyEnds();
  });

  it("keeps the old settings and lets calls in when the store closes at the swap", async () => {
    const claim = vi.fn(async () => undefined);
    const app = await openCoach({ intervalsKey: "", claim });
    await writeFile(app.configFile, before);
    app.ownerAnswer.open();
    app.closeStoreAtTheSwap();
    await expect(app.coach.operations.configureRuntime(firstKey)).rejects.toThrow("closed");
    expect(claim).not.toHaveBeenCalled();
    expect(await readFile(app.configFile, "utf8")).toBe(before);
    await expect(app.coach.operations.getRuntimeConfig({})).resolves.toMatchObject({
      intervals: { credential_configured: false },
    });
    await expect(
      app.coach.engine.stopChat!({ chatId: "desktop", turnId: "turn-1" }),
    ).resolves.toEqual({ stopped: false });
  });
});
