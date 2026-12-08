import { describe, expect, it, onTestFinished } from "vitest";
import type { ConversationHistoryScope } from "@enduragent/coach-contract";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { erasureCutoffMs } from "../src/coach-timeline/delete-history.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";

const TIMEZONE = "Europe/Madrid";
const FIRST_ERASE = Date.parse("1998-06-05T12:00:00.000Z");
const LATER_ERASE = Date.parse("1998-09-05T12:00:00.000Z");

async function library() {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  let sequence = 0;
  const operations = createPlanCreationOperations({
    store,
    repository: createPlanCreationRepository(store),
    identity: { newUlid: () => String(++sequence).padStart(26, "0") } as never,
    crypto: globalThis.crypto,
    todayDateKey: () => 19980905,
    now: () => LATER_ERASE,
    calendarConnected: () => false,
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    today: () => "1998-09-05",
    timezone: () => TIMEZONE,
  });
  const timeline = createCoachTimelineRepository(store);
  return {
    erase: (scope: ConversationHistoryScope, erasedAtMs: number) =>
      timeline.recordErasure({
        scope,
        beforeMs: erasureCutoffMs(scope, erasedAtMs, TIMEZONE),
        erasedAtMs,
      }),
    erasedBefore: async () => (await operations["plan.list"]({})).conversationErasedBeforeMs,
  };
}

describe("plan.list conversation erasure cut-off", () => {
  it("reports no cut-off before Delete history runs", async () => {
    const subject = await library();

    expect(await subject.erasedBefore()).toBeUndefined();
  });

  it("covers everything up to the moment Delete everything ran, not later Changes", async () => {
    const subject = await library();
    await subject.erase("everything", FIRST_ERASE);

    expect(await subject.erasedBefore()).toBe(FIRST_ERASE + 1);
  });

  it("uses the start of the cut-off day for the narrower scopes", async () => {
    const subject = await library();
    await subject.erase("older-than-90-days", LATER_ERASE);

    expect(await subject.erasedBefore()).toBe(
      erasureCutoffMs("older-than-90-days", LATER_ERASE, TIMEZONE),
    );
    expect(await subject.erasedBefore()).toBeLessThan(LATER_ERASE);
  });

  it("never moves the cut-off back when a narrower delete follows Delete everything", async () => {
    const subject = await library();
    await subject.erase("everything", FIRST_ERASE);
    await subject.erase("older-than-1-year", LATER_ERASE);

    expect(await subject.erasedBefore()).toBe(FIRST_ERASE + 1);
  });

  it("moves the cut-off forward when a later delete covers more", async () => {
    const subject = await library();
    await subject.erase("older-than-90-days", FIRST_ERASE);
    await subject.erase("everything", LATER_ERASE);

    expect(await subject.erasedBefore()).toBe(LATER_ERASE + 1);
  });
});
