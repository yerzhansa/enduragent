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
import { newChatArguments, newChatFromArguments } from "../src/main/new-chat-argument.js";
import { desktopPlatformProjection } from "../src/main/platform-copy.js";
import { createUtilityEnvironment } from "../src/main/supervisor.js";

const chatId = "desktop" as const;
const PLAN_CHAT = "plan:01J00000000000000000000001";

describe("the switch between the old and the new Chat", () => {
  const cleanups: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  const start = async (newChat: string) => {
    const old = await openOldDesktopHome("waiting", newChat);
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

  it("with the switch on chat.watch sends the state", async () => {
    const { client } = await start("1");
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

  it("with it off chat.watch and chat.act are refused", async () => {
    const { client } = await start("");
    await expect(client.call("chat.watch", { chatId })).rejects.toMatchObject(refused);
    await expect(
      client.call("chat.act", {
        chatId,
        actionId: "action-1",
        action: { kind: "stop", turnId: "turn-1" },
      }),
    ).rejects.toMatchObject(refused);
    await expect(client.call("getChatQueue", { chatId })).resolves.toMatchObject({
      items: [{}, {}, {}],
    });
  });

  it("a window and a coach process with different switches: the request is refused in both directions and no message is sent", async () => {
    const newCoach = await start("1");
    const message = { chatId, submissionId: "submission-1", text: "Shorten my ride" };
    const turn = { chatId, claimId: "claim-1" };
    const decision = { chatId, decisionId: "decision-1" };
    const { client } = newCoach;
    for (const request of [
      () => client.call("chat", { chatId, message: "Shorten my ride" }),
      () => client.call("enqueueChatMessage", message),
      () => client.call("getChatQueue", { chatId }),
      () => client.call("resumeChatQueue", { chatId }),
      () => client.call("removeQueuedChatMessage", { chatId, queuedMessageId: "queued-1" }),
      () => client.call("runQueuedCommand", { chatId, queuedMessageId: "queued-1" }),
      () => client.call("retryQueuedTurn", turn),
      () => client.call("discardQueuedTurn", turn),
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
    await expect(client.call("getChatQueue", { chatId: PLAN_CHAT })).resolves.toMatchObject({
      items: [],
    });

    const oldCoach = await start("");
    await expect(
      oldCoach.client.call("chat.act", {
        chatId,
        actionId: "action-1",
        action: {
          kind: "send",
          submissionId: "submission-1",
          text: "Shorten my ride",
          attachmentIds: [],
          seenQuestionId: null,
        },
      }),
    ).rejects.toMatchObject(refused);
    await oldCoach.nothingWasSent();
  });

  it("the window and the coach process get the switch from the app, and it is off by default", () => {
    expect(newChatArguments({})).toEqual([]);
    expect(newChatArguments({ ENDURAGENT_NEW_CHAT: "true" })).toEqual([]);
    const [argument = ""] = newChatArguments({ ENDURAGENT_NEW_CHAT: "1" });
    expect(newChatFromArguments(["/app", argument])).toEqual({ newChat: true });
    expect(desktopPlatformProjection()).not.toHaveProperty("newChat");
    expect(createUtilityEnvironment({ ENDURAGENT_NEW_CHAT: "1" })).toEqual({
      ENDURAGENT_NEW_CHAT: "1",
    });
  });
});
