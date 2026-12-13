import { describe, expect, it, onTestFinished } from "vitest";
import { createCoachTimelineRepository } from "@enduragent/kernel/store";
import { serveDesktopChat } from "./helpers/desktop-chat-server.js";
import { openOldDesktopHome } from "./helpers/old-desktop-homes.js";
import { planWithChanges } from "./helpers/plan-with-changes.js";

async function readerOfOne() {
  const plan = await planWithChanges({ lightPlanList: true });
  onTestFinished(() => plan.close());
  const server = await serveDesktopChat({
    operations: { "plan_change.read": plan.creation["plan_change.read"] },
    athleteHome: "/synthetic/home",
  } as unknown as Parameters<typeof serveDesktopChat>[0]);
  onTestFinished(() => server.close());
  const { client } = await server.connect();
  return {
    ...plan,
    read: (changeId: string) => client.call("plan_change.read", { changeId }),
    inFullList: async (changeId: string) =>
      (await plan.fullList()).changes.find((change) => change.changeId === changeId),
  };
}

describe("the request that reads one Plan Change", () => {
  it.each([null, "apply", "cancel"] as const)(
    "one Plan Change comes by its id with its full list of workouts, after the decision %s",
    async (decision) => {
      const t = await readerOfOne();
      await t.seedLargeCanceled(3);
      const { changeId, diff } = await t.preview();
      if (decision !== null) await t.decide(changeId, decision);

      const answer = await t.read(changeId);
      expect(answer).toEqual({ status: "found", change: await t.inFullList(changeId) });
      expect(answer).toMatchObject({ change: { diff } });
      expect(diff.length).toBeGreaterThan(1);
    },
  );

  it("a replaced Plan Change says which one replaced it", async () => {
    const t = await readerOfOne();
    const { changeId: first } = await t.preview();
    const { changeId: second } = await t.preview({ kind: "longest-workout", minutes: 45 });

    expect(await t.read(first)).toMatchObject({
      change: { status: "superseded", supersededBy: second },
    });
    expect(await t.read(first)).toEqual({ status: "found", change: await t.inFullList(first) });
  });

  it("an id that is gone gets a clear answer, and the connection stays", async () => {
    const t = await readerOfOne();
    const { changeId: erased } = await t.preview();
    await t.decide(erased, "cancel");
    t.clock.ms += 1_000;
    await createCoachTimelineRepository(t.store).recordErasure({
      scope: "everything",
      beforeMs: t.clock.ms,
      erasedAtMs: t.clock.ms,
    });
    t.clock.ms += 1_000;
    const { changeId: kept } = await t.preview();

    expect(await t.read("01J00000000000000000000009")).toEqual({ status: "gone" });
    expect(await t.read(erased)).toEqual({ status: "gone" });
    expect(await t.read(kept)).toMatchObject({ status: "found", change: { changeId: kept } });

    await t.creation["plan.close"]({
      commandId: "close-plan",
      planId: t.planId,
      expectedVersion: await t.version(),
    });
    expect(await t.read(kept)).toEqual({ status: "gone" });
  });

  it("the coach process of the app answers it", async () => {
    const old = await openOldDesktopHome("waiting");
    onTestFinished(old.close);
    const waiting = (await old.coach.operations["plan.list"]?.({}))?.changes[0];
    if (waiting === undefined) throw new Error("The folder has no waiting Plan Change.");
    expect(
      await old.coach.operations["plan_change.read"]?.({ changeId: waiting.changeId }),
    ).toEqual({ status: "found", change: waiting });
  });
});
