import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { chatQueuePath } from "../src/coach-timeline/legacy-files.js";
import { hangs, liveChat, NO_AI, steady, type LiveChat } from "./helpers/live-chat.js";
import { OLD_DESKTOP_HOMES } from "./helpers/old-desktop-homes.js";
import { required } from "./helpers/record-old-desktop-home.js";

const textsOf = ({ waiting }: ChatState) =>
  waiting.map((item) => (item.kind === "message" ? item.text : item.kind));

async function sql(home: AthleteHome, text: string): Promise<void> {
  const store = openSqliteStorage(join(home.storeDir, "store.db"));
  await store.run(text, []);
  await store.close();
}

describe("the start of the coach process with data from the old version", () => {
  let live: LiveChat;
  afterEach(() => live.close());

  it("a claim that was running opens as stopped, and nothing starts until Retry", async () => {
    live = await liveChat("reply-running");
    await live.waits(30 * 60_000);
    const state = await live.state();
    expect(state).toMatchObject({
      reply: null,
      stopped: { reason: "app-closed", messages: [{ text: "Can I ride twice on Saturday?" }] },
    });
    expect(textsOf(state)).toEqual(["And what about Sunday?"]);
    expect(live.ai.asked).toEqual([]);
    await live.act({ kind: "retry", turnId: state.stopped?.turnId ?? "" });
    await live.asked(["Can I ride twice on Saturday?", "And what about Sunday?"]);
    await live.quiet();
  });

  it("a claim whose reply was stored closes, and the reply does not come again", async () => {
    live = await liveChat("plan-check", { reply: hangs });
    await live.send("One");
    await live.asked(["One"]);
    const queue = chatQueuePath(live.home.root);
    const claimed = `${queue}.claimed`;
    copyFileSync(queue, claimed);
    const turnId = (await live.state()).reply?.turnId ?? "";
    await live.act({ kind: "stop", turnId });
    await live.quiet();
    live.ai.reply = steady;
    await live.act({ kind: "retry", turnId });
    await live.asked(["One", "One"]);
    const before = await live.quiet();
    await live.restart(undefined, () => copyFileSync(claimed, queue));
    await live.waits(15_000);
    const after = await live.state();
    expect(after).toMatchObject({ stopped: null, waiting: [], reply: null });
    expect(after.items).toEqual(before.items);
    expect(live.ai.asked).toEqual(["One", "One"]);
  });

  const readyCheck =
    "(SELECT pending_check_json FROM planning_plan WHERE pending_check_json IS NOT NULL)";
  it.each([
    ["ready", readyCheck],
    ["busy", `json_remove(json_set(${readyCheck}, '$.state', 'busy'), '$.result')`],
    [
      "error",
      `json_remove(json_set(${readyCheck}, '$.state', 'error', '$.reason', 'unavailable'), '$.result')`,
    ],
  ])("the saved check is cleared in its busy, error and ready state: %s", async (_state, value) => {
    live = await liveChat("plan-check", {
      prepare: (home) =>
        sql(
          home,
          `UPDATE planning_plan SET pending_check_json=${value} WHERE pending_check_json IS NOT NULL`,
        ),
    });
    for (const start of [() => undefined, live.restart]) {
      await start();
      await live.state();
      expect(await required(live.coach.operations["plan.list"])({})).toMatchObject({
        pendingChangeCheck: null,
      });
    }
  });

  it("a Plan Change that waits for approval stays", async () => {
    live = await liveChat("waiting", { llm: NO_AI });
    const { plan } = await live.state();
    expect(plan?.pending).toHaveLength(1);
    await live.restart(NO_AI);
    expect((await live.state()).plan?.pending).toEqual(plan?.pending);
  });

  it("an option that the old version saved is a stopped reply, and Retry gives its one answer", async () => {
    live = await liveChat("option-saved");
    const { stopped, question } = await live.state();
    expect(stopped).toMatchObject({ reason: "app-closed", messages: [] });
    expect(question).toBeNull();
    await live.restart();
    await live.act({ kind: "retry", turnId: stopped?.turnId ?? "" });
    await expect.poll(() => live.ai.asked).toHaveLength(1);
    expect(live.ai.asked[0]).toContain("Saturday");
    const { items } = await live.quiet();
    expect(items.at(-1)?.entry).toMatchObject({ kind: "turn", coachText: "Ride easy." });
    await live.restart();
    expect(await live.state()).toMatchObject({ stopped: null, waiting: [] });
    expect(live.ai.asked).toHaveLength(1);
  });

  it.each(OLD_DESKTOP_HOMES)(
    "the old folders open with all their items, and a second start changes nothing: %s",
    async (name) => {
      live = await liveChat(name, { llm: NO_AI });
      const first = await live.state();
      expect(first.unread).toEqual([]);
      await live.restart(NO_AI);
      expect(await live.state()).toEqual(first);
    },
  );
});
