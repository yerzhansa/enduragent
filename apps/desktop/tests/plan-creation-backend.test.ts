import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { createMemoryPlanCalendar } from "./helpers/plan-calendar-fake.js";
import { PlanCreationBackend, TRAINING_INPUTS } from "./helpers/plan-creation-backend.js";

it("forwards ordinary coaching events when the backend also streams answer checks", async () => {
  const backend = new PlanCreationBackend(":memory:");
  await backend.script.onRequest({
    method: "enqueueChatMessage",
    params: { submissionId: "ordinary-message", text: "How easy should an easy ride feel?" },
  });
  const events: unknown[] = [];
  const result = await backend.script.onStreamRequest?.(
    { method: "resumeChatQueue", params: {} },
    (frame) => events.push(JSON.parse(frame)),
  );
  expect(events).toEqual([
    { type: "turn-start", turnId: "ordinary-turn-1", chatId: "desktop" },
    {
      type: "text_delta",
      turnId: "ordinary-turn-1",
      delta: "Keep the effort conversational and finish feeling fresh.",
    },
    {
      type: "final-text",
      turnId: "ordinary-turn-1",
      text: "Keep the effort conversational and finish feeling fresh.",
    },
  ]);
  expect(JSON.parse(result ?? "null")).toMatchObject({
    snapshot: { items: [] },
    response: { text: "Keep the effort conversational and finish feeling fresh." },
  });
});

async function openBackend(today: string, connected = false) {
  const scratch = await mkdtemp(join(tmpdir(), "plan-creation-backend-"));
  const backend = new PlanCreationBackend(
    join(scratch, "store.db"),
    false,
    connected ? { calendar: createMemoryPlanCalendar(), calendarConnected: true } : {},
  );
  onTestFinished(async () => {
    await backend.close();
    await rm(scratch, { recursive: true, force: true });
  });
  backend.setCivilDate(today);
  await backend.open();
  return backend;
}

describe("the e2e backend's Plan creation", () => {
  it("activates a 4-week General fitness Plan from the first ride day on or after today", async () => {
    const backend = await openBackend("1998-01-01");

    const seed = await backend.seedActiveTraining();

    expect(seed.draft.start).toBe("1998-01-03");
    expect(seed.draft.weeks).toHaveLength(4);
    expect(seed.draft.input.goal).toEqual({ kind: "focus", focus: "general", weeks: 4 });
    expect((await backend.library()).active).toMatchObject({
      planId: seed.planId,
      name: "General fitness",
      start: "1998-01-03",
    });
    expect(await backend.card()).toBeNull();
  });

  it("names an event Plan after its event and ends it on the event day", async () => {
    const backend = await openBackend("1998-01-01");

    const seed = await backend.seedActiveTraining({ goal: "event" });

    expect(seed.draft.goal).toEqual({
      kind: "event",
      name: "Local cycling event",
      date: "1998-01-07",
    });
    expect((await backend.library()).active?.name).toBe("Local cycling event");
  });

  it("prefills the usual week from six covered weeks of rides", async () => {
    const backend = await openBackend("1998-03-05");
    backend.setFirstDay(1);

    await backend.seedUsualWeekHistory();
    const card = await backend.seedTrainingCreation({ goal: TRAINING_INPUTS.goal });

    expect(card.step).toBe("week");
    expect(card.week.window).toEqual({ start: "1998-01-19", end: "1998-03-01" });
    expect(card.week.prefill).toEqual({
      mode: "fixed",
      usableWeekdays: [2, 4, 6, 7],
      weeklyHoursLimit: 7,
      longestWorkoutHours: 3,
      baseline: "regular",
      source: { kind: "history", windowStart: "1998-01-19", windowEnd: "1998-03-01" },
    });
    expect(card.week.history?.weeks.map((week) => [week.rides, week.seconds])).toEqual(
      Array.from({ length: 6 }, () => [4, 25_200]),
    );
  });

  it("shows no prefill when the six weeks are not covered by a sync", async () => {
    const backend = await openBackend("1998-03-05");

    const card = await backend.seedTrainingCreation({ goal: TRAINING_INPUTS.goal });

    expect(card.week).toMatchObject({ prefill: null, history: null });
  });

  it("reads limits the test scripted and fails any other text", async () => {
    const backend = await openBackend("1998-01-05");
    backend.checker.understandLimits("No rides on Fridays, and I like gravel", {
      rules: [{ kind: "weekday-unavailable", day: 5 }],
      unmatched: ["I like gravel"],
    });
    const read = async (text: string) =>
      JSON.parse(
        (
          await backend.script.onRequest({ method: "plan_creation.read_limits", params: { text } })
        )[0] ?? "null",
      );

    expect(await read("No rides on Fridays, and I like gravel")).toEqual({
      status: "read",
      rules: [{ kind: "weekday-unavailable", day: 5 }],
      unmatched: ["I like gravel"],
    });
    expect(await read("Something else")).toEqual({ status: "failed" });
  });

  it("returns the rebuilt Draft when an FTP sync lands between preview and activate", async () => {
    const backend = await openBackend("1998-01-05", true);
    await backend.syncFtp();
    const card = await backend.seedTrainingCreation();
    const shown = await backend.previewCreation(card);

    await backend.landFtpChange(250);
    const result = await backend.activateCreation(card, shown);

    expect(shown.ftp).toBeNull();
    if (result.status !== "draft-changed")
      throw new Error(`Expected draft-changed: ${result.status}`);
    const rebuilt = result.planCreation.draft;
    expect(rebuilt?.ftp).toBe(250);
    expect(rebuilt?.outputFingerprint).not.toBe(shown.outputFingerprint);
    expect((await backend.library()).active).toBeNull();
    if (rebuilt === null || rebuilt === undefined) throw new Error("Expected the rebuilt Draft");
    expect(await backend.activateCreation(result.planCreation, rebuilt)).toMatchObject({
      status: "activated",
    });
  });
});
