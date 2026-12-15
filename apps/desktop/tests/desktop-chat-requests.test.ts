import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPreferredSystemLanguages: () => ["en-US"], getLocaleCountryCode: () => "US" },
  systemPreferences: { getUserDefault: () => ({}) },
  utilityProcess: { fork: vi.fn() },
}));

import type { ChatWatchEvent } from "@enduragent/coach-contract";
import { serveDesktopChat } from "../../../packages/coach/tests/helpers/desktop-chat-server.js";
import { openOldDesktopHome } from "../../../packages/coach/tests/helpers/old-desktop-homes.js";

const chatId = "desktop" as const;

describe("the desktop Chat takes requests only through chat.watch and chat.act (C-001)", () => {
  const cleanups: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  const start = async () => {
    const old = await openOldDesktopHome("waiting");
    cleanups.push(old.close);
    const server = await serveDesktopChat({
      engine: old.coach.engine,
      operations: old.coach.operations,
      invocations: old.invocations,
      desktopChat: old.chat,
      athleteHome: old.home.root,
    });
    cleanups.push(server.close);
    const connection = await server.connect();
    cleanups.push(() => connection.close());
    const folder = join(old.home.root, "chat-queues");
    const queues = () =>
      readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8"));
    const before = { queues: queues(), page: await page(old.coach) };
    return {
      client: connection.client,
      async nothingWasSent() {
        expect({ queues: queues(), page: await page(old.coach) }).toEqual(before);
      },
    };
  };
  const page = (coach: Awaited<ReturnType<typeof openOldDesktopHome>>["coach"]) =>
    coach.operations.getTimelinePage?.({ anchor: { kind: "latest" }, limit: 50 });
  const refused = { name: "CoachRpcRemoteError", code: -32601 };

  it("chat.watch sends the state, and chat.act answers", async () => {
    const { client } = await start();
    const state = await new Promise<ChatWatchEvent>((resolve) => {
      void client
        .call("chat.watch", { chatId }, { onEvent: resolve })
        .catch((error: unknown) => error);
    });
    expect(state).toMatchObject({ kind: "state", seq: 0, state: { today: "1998-03-03" } });
    await expect(
      client.call("chat.act", {
        chatId,
        actionId: "action-1",
        action: { kind: "stop", turnId: "turn-1" },
      }),
    ).resolves.toMatchObject({ status: "refused" });
  });

  it("the old window's requests are refused for the desktop Chat, and no message is sent", async () => {
    const newCoach = await start();
    const decision = { chatId, decisionId: "decision-1" };
    const { client } = newCoach;
    for (const request of [
      () => client.call("chat", { chatId, message: "Shorten my ride" }),
      () => client.call("stopChat", { chatId, turnId: "turn-1" }),
      () => client.call("getCoachDecision", { chatId }),
      () => client.call("skipCoachDecision", decision),
      () => client.call("resumeCoachDecision", decision),
      () =>
        client.call("answerCoachDecision", {
          ...decision,
          answer: { kind: "option", optionId: "option-1" },
        }),
    ]) {
      await expect(request()).rejects.toMatchObject(refused);
    }
    await newCoach.nothingWasSent();
    await expect(client.call("getCoachDecision", { chatId: "cli" })).resolves.toBeDefined();
  });
});
