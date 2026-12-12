import { afterEach, describe, expect, it } from "vitest";
import type { ChatChange, ChatWatchEvent } from "@enduragent/coach-contract";
import type { ModelTransportRequest } from "@enduragent/engine";
import { openOldDesktopHome } from "./helpers/old-desktop-homes.js";

type OpenHome = Awaited<ReturnType<typeof openOldDesktopHome>>;

const WITHIN = { timeout: 2_000 };

describe("cards that no window asked for, in the real coach process", () => {
  let home: OpenHome | undefined;
  afterEach(async () => {
    await home?.close();
    home = undefined;
  });

  const changesOf = (opened: OpenHome) => {
    const events: ChatWatchEvent[] = [];
    opened.chat?.watch((event) => events.push(event) > 0);
    const changes = (): ChatChange[] =>
      events.flatMap((event) => (event.kind === "change" ? [event.change] : []));
    return { events, changes };
  };

  it("a card that a background job writes after a sync shows within 2 seconds, without a tick", async () => {
    home = await openOldDesktopHome("waiting", "1", { backgroundJobs: true });
    const { events, changes } = changesOf(home);
    await expect.poll(() => events.length, WITHIN).toBeGreaterThan(0);
    const before = changes().length;
    await home.coach.operations.sync({});
    await expect
      .poll(() => changes().slice(before), WITHIN)
      .toContainEqual(
        expect.objectContaining({
          kind: "items",
          upsert: [
            expect.objectContaining({ entry: expect.objectContaining({ kind: "card-resolved" }) }),
          ],
        }),
      );
    expect(events.filter(({ kind }) => kind === "tick")).toEqual([]);
  });

  it("a Plan creation that the Coach opens shows while its reply still runs, without a tick", async () => {
    let sent: () => readonly ChatChange[] = () => [];
    const reply = async (request: ModelTransportRequest) => {
      const tool = request.options.tools?.start_plan_creation;
      if (tool?.execute === undefined) throw new Error("The Coach cannot open a Plan creation.");
      const opened = await tool.execute(
        {},
        { toolCallId: "call-1", messages: [], experimental_context: request.options.context },
      );
      expect(opened).toMatchObject({ status: "opened" });
      await expect
        .poll(() => sent().filter(({ kind }) => kind === "plan"), WITHIN)
        .toContainEqual(
          expect.objectContaining({
            plan: expect.objectContaining({ creation: expect.anything() }),
          }),
        );
      return "The questions are open.";
    };
    home = await openOldDesktopHome("reply-running", "1", { reply });
    const { events, changes } = changesOf(home);
    sent = changes;
    await expect.poll(() => events.length, WITHIN).toBeGreaterThan(0);
    await home.coach.engine.chat({ chatId: "desktop", message: "Make me a Plan." });
    expect(events.filter(({ kind }) => kind === "tick")).toEqual([]);
  });
});
