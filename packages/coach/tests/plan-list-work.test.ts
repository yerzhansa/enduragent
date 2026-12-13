import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ChatChange } from "@enduragent/coach-contract";
import type { Row } from "@enduragent/kernel/store";
import { chatWatchNotification } from "../src/daemon/chat-rpc.js";
import { chatPlan } from "../src/desktop-chat/plan.js";
import { createChatStateReader } from "../src/desktop-chat/state.js";
import { desktopChatPorts, withShortDecided } from "./helpers/desktop-chat-ports.js";
import { serveDesktopChat } from "./helpers/desktop-chat-server.js";
import { openOldDesktopHome } from "./helpers/old-desktop-homes.js";
import { planWithChanges } from "./helpers/plan-with-changes.js";

const ONLY_IN_A_WHOLE_WORKOUT = "stay seated";

async function chatWith(large: number) {
  const h = await desktopChatPorts();
  onTestFinished(() => h.close());
  const plan = await planWithChanges({ store: h.store, lightPlanList: true });
  const ids = await plan.seedLargeCanceled(large);
  const ports = { ...h.ports, plans: () => plan.creation["plan.list"]({}) };
  const reader = createChatStateReader(ports, h.replies, h.workouts, (error) => {
    throw error;
  });
  let fullReads = 0;
  const count = (rows: readonly Row[]) => {
    for (const row of rows) {
      if (Object.values(row).some((value) => String(value).includes(ONLY_IN_A_WHOLE_WORKOUT)))
        fullReads += 1;
    }
  };
  const { get, all } = h.store;
  vi.spyOn(h.store, "get").mockImplementation(async (...request) => {
    const row = await get(...request);
    count(row === undefined ? [] : [row]);
    return row;
  });
  vi.spyOn(h.store, "all").mockImplementation(async (...request) => {
    const rows = await all(...request);
    count(rows);
    return rows;
  });
  return {
    ...plan,
    h,
    ids,
    async look() {
      fullReads = 0;
      const state = await reader.everything();
      return { state, fullReads };
    },
  };
}

const RACE = {
  providerId: "fixture-race",
  name: "Synchronized autumn ride",
  date: "1998-09-05",
  category: "RACE_B",
  sourceRevision: "a".repeat(64),
} as const;

describe("the work of one look at the Plan", () => {
  it("a look at the Chat reads no decided Plan Change in full: 60 large ones cost the same as none", async () => {
    for (const large of [0, 60]) {
      const chat = await chatWith(large);
      const { state, fullReads } = await chat.look();
      expect(state.plan?.decided.map(({ changeId }) => changeId)).toEqual(chat.ids);
      expect(state.unread).toEqual([]);
      expect(fullReads).toBe(0);
    }
  });

  it("a look after a save of the draft reads only the waiting Plan Change again", async () => {
    const chat = await chatWith(3);
    const waiting = await chat.preview();
    const spy = vi.mocked(chat.h.store.get);
    const contentReads = () =>
      spy.mock.calls.filter(([sql]) => sql.includes("diff_json") || sql.includes("premises_json"));
    await chat.look();
    expect(contentReads()).toHaveLength(5);
    spy.mockClear();

    chat.h.now.composer = { ...chat.h.now.composer };
    const { state } = await chat.look();
    expect(state.plan?.pending).toEqual([waiting]);
    expect(state.plan?.decided).toHaveLength(3);
    expect(contentReads().map(([, parameters]) => parameters)).toEqual([[waiting.changeId]]);
  });

  it("300 large Plan Changes stay under 1 MiB and keep the connection", async () => {
    const plan = await planWithChanges({ lightPlanList: true });
    onTestFinished(() => plan.close());
    await plan.seedLargeCanceled(300);
    const server = await serveDesktopChat({
      operations: { "plan.list": plan.creation["plan.list"] },
      athleteHome: "/synthetic/home",
    } as unknown as Parameters<typeof serveDesktopChat>[0]);
    onTestFinished(() => server.close());
    const { client } = await server.connect();

    const list = await client.call("plan.list", {});
    expect(list.decided).toHaveLength(300);
    expect(Buffer.byteLength(JSON.stringify(list))).toBeLessThan(200_000);
    await expect(client.call("plan.list", {})).resolves.toEqual(list);
  });
});

describe("the light plan.list", () => {
  it("says the same as the full one about each decided Plan Change, and keeps the waiting one whole", async () => {
    const plan = await planWithChanges({ lightPlanList: true, races: [RACE] });
    onTestFinished(() => plan.close());
    const same = async () => {
      const light = await plan.creation["plan.list"]({});
      expect(light).toEqual(withShortDecided(await plan.fullList()));
      return light;
    };
    const steps = [
      [{ kind: "longest-workout", minutes: 100 }, "cancel"],
      [{ kind: "longest-workout", minutes: 90 }, null],
      [{ kind: "no-hard-training", start: "1998-09-03", end: "1998-09-09" }, "apply"],
      [{ kind: "longest-workout", minutes: 60 }, "apply"],
      [
        {
          kind: "supporting-event",
          operation: "add",
          name: RACE.name,
          date: RACE.date,
          role: "Training",
          providerId: RACE.providerId,
        },
        "apply",
      ],
    ] as const;
    for (const [intent, decision] of steps) {
      plan.clock.ms += 60_000;
      const change = await plan.preview(intent);
      expect((await same()).changes).toEqual([change]);
      if (decision === null) continue;
      await plan.decide(change.changeId, decision);
      expect((await same()).changes).toEqual([]);
    }

    const { decided } = await same();
    expect(decided?.map(({ status, undo, receipt }) => [status, undo, receipt?.kind])).toEqual([
      ["cancelled", null, undefined],
      ["superseded", null, undefined],
      ["applied", { eligible: false, reason: "not-newest" }, "keep-easy"],
      ["applied", { eligible: false, reason: "not-newest" }, undefined],
      ["applied", { eligible: true }, undefined],
    ]);
    expect(decided?.at(-1)).toMatchObject({
      eventSource: RACE,
      shortDiff: expect.arrayContaining([
        expect.objectContaining({ after: expect.objectContaining({ name: RACE.name }) }),
      ]),
    });
    const chat = chatPlan(await same());
    expect(chat.decided).toEqual(decided);
    const change: ChatChange = { kind: "plan", plan: chat, planPlaces: [] };
    const sent = chatWatchNotification(1, { kind: "change", epoch: "e", seq: 1, change });
    expect(JSON.parse(sent).params.event.change).toStrictEqual(change);
  });

  it.each([
    ["0", ["changes"]],
    ["1", ["changes", "decided"]],
  ])("with the switch at %s, the coach process answers with %j", async (newChat, parts) => {
    const old = await openOldDesktopHome("waiting", newChat);
    onTestFinished(old.close);
    const list = await old.coach.operations["plan.list"]?.({});
    expect(Object.keys(list ?? {}).filter((key) => ["changes", "decided"].includes(key))).toEqual(
      parts,
    );
    expect(list?.changes).toMatchObject([{ status: "pending", diff: expect.any(Array) }]);
  });
});
