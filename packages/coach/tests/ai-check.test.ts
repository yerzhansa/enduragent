import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AiCheckView, ChatAction } from "@enduragent/coach-contract";
import type { ConnectionCheckResult } from "@enduragent/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAiCheck } from "../src/desktop-chat/ai-check.js";
import { firstState, openOldDesktopHome } from "./helpers/old-desktop-homes.js";

const homes: string[] = [];
afterEach(() => homes.splice(0).forEach((home) => rmSync(home, { recursive: true, force: true })));

function opened(
  first: ConnectionCheckResult,
  route = { provider: "deepseek" as string, access: "first-access" },
) {
  const home = mkdtempSync(join(tmpdir(), "ai-check-"));
  homes.push(home);
  const file = join(home, "ai-check.json");
  const world = { result: first, route: route as typeof route | null, calls: 0, changes: 0 };
  const open = () =>
    createAiCheck({
      access: () => ({ identity: () => world.route as never }),
      check: () => async () => {
        world.calls += 1;
        return world.result;
      },
      changed: () => (world.changes += 1),
      file,
      failed: (error) => {
        throw error;
      },
    });
  return { world, open, file, check: open() };
}

describe("the check that runs when an AI is connected", () => {
  it.each([
    ["auth", "auth", "auth"],
    ["reauth", "auth", "auth"],
    ["payment_required", "billing", "billing"],
    ["model_unavailable", "model", "model"],
    ["invalid_request", "not-answering", null],
    ["unknown", "not-answering", null],
    ["network", "unreachable", null],
    ["timeout", "unreachable", null],
    ["works", "works", null],
    ["rate_limit", "works", null],
  ] as const)("shows %s as %s", async (result, status, hold) => {
    const { check } = opened(result);
    await check.run("if-unchecked");
    expect(check.view()).toEqual({ provider: "deepseek", status });
    expect(check.blockedHold()).toBe(hold);
  });

  it("shows that it is checking, and tells the Chat each time the answer changes", async () => {
    const { check, world } = opened("works");
    const running = check.run("if-unchecked");
    expect(check.view()).toEqual({ provider: "deepseek", status: "checking" });
    await running;
    expect(world.changes).toBe(2);
  });

  it("asks an AI that works once, also after the app starts again", async () => {
    const { check, world, open, file } = opened("works");
    await check.run("if-unchecked");
    await check.run("if-unchecked");
    expect(world.calls).toBe(1);
    const again = open();
    await again.run("at-open");
    expect(world.calls).toBe(1);
    expect(again.view()?.status).toBe("works");
    expect(readFileSync(file, "utf8")).not.toContain("deepseek");
  });

  it("asks nothing when the app opens with an AI it never asked", async () => {
    const { check, world } = opened("auth");
    await check.run("at-open");
    expect(world.calls).toBe(0);
    expect(check.view()).toBeNull();
  });

  it("asks again when the app opens with an AI that did not answer last time", async () => {
    const { check, world, open } = opened("auth");
    await check.run("if-unchecked");
    const again = open();
    await again.run("at-open");
    expect(world.calls).toBe(2);
    expect(again.blockedHold()).toBe("auth");
  });

  it("asks again when the key or the model changes, and forgets the old answer", async () => {
    const { check, world } = opened("auth");
    await check.run("if-unchecked");
    world.route = { provider: "deepseek", access: "second-access" };
    expect(check.view()).toBeNull();
    expect(check.blockedHold()).toBeNull();
    world.result = "works";
    await check.run("if-unchecked");
    expect(world.calls).toBe(2);
    expect(check.view()?.status).toBe("works");
  });

  it("asks a failing AI again on request", async () => {
    const { check, world } = opened("auth");
    await check.run("if-unchecked");
    world.result = "works";
    await check.run("again");
    expect(check.blockedHold()).toBeNull();
    expect(check.view()?.status).toBe("works");
  });

  it("takes a real reply as proof, and a refused reply as a reason to ask next time", async () => {
    const { check, world, open } = opened("invalid_request");
    await check.run("if-unchecked");
    check.replied();
    expect(check.view()?.status).toBe("works");
    check.failed("rate_limit");
    await open().run("at-open");
    expect(world.calls).toBe(1);
    check.failed("provider-auth");
    await open().run("at-open");
    expect(world.calls).toBe(2);
  });

  it.each([
    ["works", "provider-refused"],
    ["rate_limit", "provider-refused"],
    ["works", "model-unavailable"],
  ] as const)(
    "does not take a passed check (%s) as proof after a refused reply (%s), at the next start and on request",
    async (result, kind) => {
      const { check, world, open } = opened(result);
      check.failed(kind);
      expect(check.view()).toBeNull();
      const again = open();
      await again.run("at-open");
      expect(world.calls).toBe(1);
      expect(again.view()).toEqual({ provider: "deepseek", status: "refused" });
      expect(again.blockedHold(), "the athlete can still send").toBeNull();
      await again.run("again");
      expect(world.calls).toBe(2);
      expect(again.view()?.status).toBe("refused");
      const third = open();
      await third.run("at-open");
      expect(third.view()?.status).toBe("refused");
    },
  );

  it.each([
    "rate_limit",
    "provider-down",
    "reply-cut",
    "unknown",
    "provider-auth",
    "stopped",
  ] as const)(
    "the next reply ends the warning about the refused one, also when it ends with: %s",
    async (kind) => {
      const { check, open } = opened("works");
      check.failed("provider-refused");
      await check.run("again");
      expect(check.view()?.status).toBe("refused");
      check.failed(kind);
      expect(check.view()).toBeNull();
      const again = open();
      await again.run("at-open");
      expect(again.view()?.status).toBe("works");
    },
  );

  it("asks again when the same AI is saved again after a refused reply", async () => {
    const { check, world } = opened("works");
    await check.run("if-unchecked");
    check.failed("provider-refused");
    await check.run("if-unchecked");
    expect(world.calls).toBe(2);
    expect(check.view()?.status).toBe("refused");
  });

  it("clears the warning after a real reply, also for the next start", async () => {
    const { check, world, open } = opened("works");
    check.failed("provider-refused");
    await check.run("again");
    expect(check.view()?.status).toBe("refused");
    check.replied();
    expect(check.view()?.status).toBe("works");
    const again = open();
    await again.run("at-open");
    expect(world.calls).toBe(1);
    expect(again.view()?.status).toBe("works");
    await again.run("again");
    expect(again.view()?.status).toBe("works");
  });

  it("counts a reply that is refused while the check runs", async () => {
    const { check, open } = opened("works");
    const running = check.run("again");
    check.failed("provider-refused");
    await running;
    expect(check.view()?.status).toBe("refused");
    const again = open();
    await again.run("at-open");
    expect(again.view()?.status).toBe("refused");
  });

  it.each([
    ["auth", "auth"],
    ["payment_required", "billing"],
    ["model_unavailable", "model"],
    ["network", "unreachable"],
  ] as const)(
    "shows the reason a check gives after a refused reply: %s",
    async (result, status) => {
      const { check, world } = opened(result);
      check.failed("provider-refused");
      await check.run("again");
      expect(check.view()?.status).toBe(status);
      world.result = "works";
      await check.run("again");
      expect(check.view()?.status, "the refused reply still counts").toBe("refused");
    },
  );

  it.each(["provider-auth", "subscription-signed-out", "provider-credits"] as const)(
    "believes a passed check after a failure it can see: %s",
    async (kind) => {
      const { check, world } = opened("works");
      check.failed(kind);
      await check.run("again");
      expect(world.calls).toBe(1);
      expect(check.view()?.status).toBe("works");
    },
  );

  it("forgets the refused reply when the key or the model changes", async () => {
    const { check, world } = opened("works");
    check.failed("provider-refused");
    world.route = { provider: "deepseek", access: "second-access" };
    await check.run("if-unchecked");
    expect(check.view()?.status).toBe("works");
  });

  it("reads the file of an older version, which knows no refused reply", async () => {
    const { file, open } = opened("works");
    writeFileSync(file, JSON.stringify({ access: "first-access", works: false }));
    const check = open();
    await check.run("at-open");
    expect(check.view()?.status).toBe("works");
  });

  it("spends no free credits: Free Coach reads its own key and balance instead", async () => {
    const { check, world } = opened("auth", { provider: "enduragent-free", access: "free" });
    await check.run("if-unchecked");
    await check.run("again");
    check.replied();
    expect(world.calls).toBe(0);
    expect(check.view()).toBeNull();
    expect(check.blockedHold()).toBeNull();
  });

  it("shows nothing with no AI", async () => {
    const { check, world } = opened("works");
    world.route = null;
    await check.run("if-unchecked");
    expect(check.view()).toBeNull();
    expect(world.calls).toBe(0);
  });
});

type Refuses = "nothing" | "tools" | "everything";

const MODEL = "vendor/coach-model";
const NO_ENDPOINTS = {
  tools:
    "No endpoints found that support tool use. To learn more about provider routing, visit: https://openrouter.ai/docs/provider-routing",
  everything: `No endpoints found for ${MODEL}.`,
};

function openRouterAnswer(streams: boolean): Response {
  const reply = { id: "synthetic", model: MODEL, created: 1 };
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
  const message = { role: "assistant", content: "Ride easy." };
  if (!streams) {
    return Response.json({
      ...reply,
      object: "chat.completion",
      choices: [{ index: 0, message, finish_reason: "stop" }],
      usage,
    });
  }
  const chunk = { ...reply, object: "chat.completion.chunk" };
  const events = [
    { ...chunk, choices: [{ index: 0, delta: message, finish_reason: null }] },
    { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage },
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`);
  return new Response([...events, "data: [DONE]\n\n"].join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

describe("the check after OpenRouter answers a reply with HTTP 404", () => {
  let home: Awaited<ReturnType<typeof openOldDesktopHome>> | undefined;
  afterEach(async () => {
    await home?.close();
    home = undefined;
    vi.unstubAllGlobals();
  });

  async function chatWith(first: Refuses) {
    const server = { refuses: first, checks: [] as number[], replies: [] as number[] };
    vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
      if (!String(url).endsWith("/chat/completions")) return new Response("{}", { status: 404 });
      const body = JSON.parse(String(init?.body)) as { tools?: unknown[]; stream?: boolean };
      const hasTools = (body.tools ?? []).length > 0;
      const { refuses } = server;
      const refused = refuses === "everything" || (refuses === "tools" && hasTools);
      (hasTools ? server.replies : server.checks).push(refused ? 404 : 200);
      if (!refused) return openRouterAnswer(body.stream === true);
      const error = { code: 404, message: NO_ENDPOINTS[refuses] };
      return Response.json({ error }, { status: 404 });
    });
    const opened = await openOldDesktopHome("plan-check", {
      llm: { provider: "openrouter", model: MODEL, apiKey: "synthetic" },
      sendsRealRequests: true,
    });
    home = opened;
    const state = () => firstState(opened.chat);
    const act = async (action: ChatAction) =>
      expect(await opened.chat?.act({ chatId: "desktop", actionId: randomUUID(), action })).toEqual(
        { status: "accepted" },
      );
    const send = (submissionId: string) =>
      act({
        kind: "send",
        submissionId,
        text: "How should I ride tomorrow?",
        attachmentIds: [],
        seenQuestionId: null,
      });
    const until = async (expected: object) => {
      await expect.poll(state, { timeout: 4_000, interval: 5 }).toMatchObject(expected);
    };
    return { server, state, act, send, until };
  }

  const status = (is: AiCheckView["status"]) => ({
    aiCheck: { provider: "openrouter", status: is },
  });
  const modelRefused = { sending: { kind: "ai-refused", failure: "model" } };
  const ready = { sending: { kind: "ready" } };

  it("does not say that a model works when it answers the check but refuses every tool", async () => {
    const { server, state, act, send, until } = await chatWith("tools");
    await send("refused");
    await until({ ...modelRefused, reply: null });
    expect(server).toMatchObject({ replies: [404], checks: [] });
    await act({ kind: "remove", submissionId: "refused" });

    await act({ kind: "recheck-ai" });
    expect(server).toMatchObject({ replies: [404], checks: [200] });
    expect(await state()).toMatchObject({ ...status("refused"), ...ready });

    server.refuses = "nothing";
    await send("answered");
    await until({ ...status("works"), ...ready, waiting: [], reply: null });
    expect(server.replies).toEqual([404, 200]);
    await act({ kind: "recheck-ai" });
    expect(await state(), "the warning does not come back").toMatchObject(status("works"));
  });

  it("shows a missing model as its own reason, and a completed reply leaves no warning", async () => {
    const { server, state, act, send, until } = await chatWith("everything");
    await send("held");
    await until({ ...modelRefused, reply: null });
    await act({ kind: "remove", submissionId: "held" });
    await act({ kind: "recheck-ai" });
    expect(server).toMatchObject({ replies: [404], checks: [404] });
    expect(await state()).toMatchObject({ ...status("model"), ...modelRefused });

    await send("answered-later");
    expect(await state()).toMatchObject({ ...modelRefused, waiting: [{ kind: "message" }] });
    server.refuses = "nothing";
    await act({ kind: "recheck-ai" });
    await until({ ...status("works"), ...ready, waiting: [], reply: null });
    expect(server).toMatchObject({ replies: [404, 200], checks: [404, 200] });
  });
});
