import type { ChatState } from "@enduragent/coach-contract";
import { FREE_COACH_MAX_OUTPUT_TOKENS } from "@enduragent/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  blockRealHosts,
  closeAll,
  MODEL_MAX_COMPLETION,
  openFreeCoachApp,
  SAMPLE_PRICES,
} from "./helpers/free-coach-composition.js";
import {
  TEST_CREDITS_PER_USD,
  TEST_STARTER_CREDITS,
  usdFor,
} from "./helpers/free-coach-service.js";

type App = Awaited<ReturnType<typeof openFreeCoachApp>>;

const OTHER_KEY = "synthetic-second-free-coach-key";
const HELD_BILLING = { kind: "ai-refused", failure: "billing", provider: "enduragent-free" };
const HELD_AUTH = { kind: "ai-refused", failure: "auth", provider: "enduragent-free" };

beforeEach(blockRealHosts);
afterEach(closeAll);

async function until(app: App, check: (state: ChatState) => void): Promise<ChatState> {
  let last: ChatState | undefined;
  await vi.waitFor(
    async () => {
      last = await app.state();
      check(last);
    },
    { timeout: 15_000, interval: 25 },
  );
  return last as ChatState;
}

async function connected(credits: number, options?: Parameters<typeof openFreeCoachApp>[0]) {
  const app = await openFreeCoachApp(options);
  app.openRouter.state.balanceUsd = usdFor(credits);
  await app.grant(credits);
  await vi.waitFor(() => expect(app.openRouter.state.keyReads.length).toBeGreaterThan(0));
  await until(app, (state) => expect(state.freeCoach?.credits).toBe(credits));
  return app;
}

const turnEnded = (state: ChatState) => expect(state.reply).toBeNull();

async function readsSettled(app: App): Promise<void> {
  let seen = -1;
  await vi.waitFor(
    () => {
      const count = app.openRouter.state.keyReads.length;
      const steady = count === seen;
      seen = count;
      expect(steady).toBe(true);
    },
    { timeout: 5_000, interval: 100 },
  );
}

describe("Free Coach turns against OpenRouter's affordability rule", () => {
  it("get a reply with 3 credits and a short prompt, because the request caps the reply", async () => {
    const app = await connected(3);
    try {
      await app.send("How should I ride today?");
      await until(app, (state) => {
        expect(state.waiting).toEqual([]);
        turnEnded(state);
      });
      const [sent] = app.openRouter.turnsSent();
      expect(sent?.maxTokens).toBe(FREE_COACH_MAX_OUTPUT_TOKENS);
      const promptTokens = Math.ceil(JSON.stringify(sent?.body).length / 4);
      const uncapped =
        promptTokens * SAMPLE_PRICES.prompt + MODEL_MAX_COMPLETION * SAMPLE_PRICES.completion;
      expect(uncapped).toBeGreaterThan(usdFor(3));
      expect((await app.state()).stopped).toBeNull();
    } finally {
      await app.close();
    }
  }, 30_000);

  it("end out of credits with 1 credit and a large prompt: 402, and the read shows 1", async () => {
    const app = await connected(1);
    try {
      await app.send(`Plan my season. ${"Long notes about my training. ".repeat(2_000)}`);
      const state = await until(app, (read) => expect(read.sending).toEqual(HELD_BILLING));
      expect(state.waiting).toHaveLength(1);
      expect(state.freeCoach).toMatchObject({ state: "out-of-credits", credits: 1 });
      expect(app.openRouter.turnsSent()).toHaveLength(1);
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("a Free Coach 402 or key-limit 403", () => {
  it("holds the message as billing at a read of 2 or less and sends free_credits_exhausted", async () => {
    const app = await connected(30);
    try {
      app.openRouter.state.turns.push({ kind: "refuse", status: 402 });
      app.openRouter.state.keys.push(usdFor(2));
      await app.send("How should I ride today?");
      const state = await until(app, (read) => expect(read.sending).toEqual(HELD_BILLING));
      expect(state.waiting).toHaveLength(1);
      await vi.waitFor(() => expect(app.names()).toContain("free_credits_exhausted"));
    } finally {
      await app.close();
    }
  }, 30_000);

  it.each([
    ["a read of 30", usdFor(30)],
    ["a failed read", 503],
  ] as const)(
    "fails the reply with %s, reports billing and no exhausted event",
    async (_name, key) => {
      const app = await connected(30);
      try {
        app.openRouter.state.turns.push({ kind: "refuse", status: 402 });
        app.openRouter.state.keys.push(key);
        await app.send("How should I ride today?");
        const state = await until(app, (read) =>
          expect(read.stopped?.reason).toBe("free-coach-unavailable"),
        );
        expect(state.sending.kind).toBe("ready");
        expect(app.usage).toContainEqual(
          expect.objectContaining({
            name: "coach_reply_finished",
            properties: expect.objectContaining({ outcome: "failed", error_kind: "billing" }),
          }),
        );
        expect(app.names()).not.toContain("free_credits_exhausted");
      } finally {
        await app.close();
      }
    },
    30_000,
  );

  it("shows unavailable twice and out of credits only on the third read (SC-010)", async () => {
    const app = await connected(30);
    try {
      app.openRouter.state.turns.push(
        { kind: "refuse", status: 402 },
        { kind: "refuse", status: 402 },
        { kind: "refuse", status: 402 },
      );
      app.openRouter.state.keys.push(usdFor(30), 503, usdFor(1));
      await app.send("How should I ride today?");
      let state = await until(app, (read) =>
        expect(read.stopped?.reason).toBe("free-coach-unavailable"),
      );
      await app.act({ kind: "retry", turnId: state.stopped?.turnId ?? "" });
      await until(app, () => expect(app.openRouter.turnsSent()).toHaveLength(2));
      state = await until(app, (read) => {
        turnEnded(read);
        expect(read.stopped?.reason).toBe("free-coach-unavailable");
      });
      await app.act({ kind: "retry", turnId: state.stopped?.turnId ?? "" });
      state = await until(app, (read) => expect(read.sending).toEqual(HELD_BILLING));
      expect(state.freeCoach).toMatchObject({ state: "out-of-credits", credits: 1 });
      expect(app.openRouter.turnsSent()).toHaveLength(3);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("ends out of credits on a key-limit 403 with a read of 2 or less", async () => {
    const app = await connected(30);
    try {
      const keyLimit = { metadata: { limit_source: "openrouter_key_limit" } };
      app.openRouter.state.turns.push({ kind: "refuse", status: 403, error: keyLimit });
      app.openRouter.state.keys.push(usdFor(1));
      await app.send("How should I ride today?");
      const state = await until(app, (read) => expect(read.sending).toEqual(HELD_BILLING));
      expect(state.freeCoach?.state).toBe("out-of-credits");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("never leads to another device on a 403 without the key-limit source", async () => {
    const app = await connected(30);
    try {
      await app.freeCoach({
        kind: "catalog",
        model: "vendor/free-coach-model-a",
        creditsPerUsd: TEST_CREDITS_PER_USD,
        starterCredits: TEST_STARTER_CREDITS,
        freeGrants: "open",
        creditsOrigin: "http://127.0.0.1:9",
      });
      app.openRouter.state.turns.push({
        kind: "refuse",
        status: 403,
        error: { message: "This request was blocked." },
      });
      await app.send("How should I ride today?");
      const state = await until(app, (read) =>
        expect(read.stopped?.reason).toBe("free-coach-unavailable"),
      );
      expect(state.freeCoach?.state).toBe("connected");
      expect(state.sending.kind).toBe("ready");
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("a Free Coach 401 and known balances", () => {
  it("holds the message as auth on a 401 turn and shows another device", async () => {
    const app = await connected(30);
    try {
      app.openRouter.state.turns.push({ kind: "refuse", status: 401 });
      await app.send("How should I ride today?");
      const state = await until(app, (read) => expect(read.sending).toEqual(HELD_AUTH));
      expect(state.waiting).toHaveLength(1);
      expect(state.freeCoach?.state).toBe("other-device");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("sends no request at a known 0 balance", async () => {
    const app = await connected(30);
    try {
      app.openRouter.state.keys.push(0);
      await app.send("How should I ride today?");
      await until(app, (read) => expect(read.freeCoach?.state).toBe("out-of-credits"));
      await app.send("And tomorrow?");
      await until(app, (read) => expect(read.sending).toEqual(HELD_BILLING));
      await app.act({ kind: "recheck-ai" });
      await new Promise((settle) => setTimeout(settle, 200));
      expect(app.openRouter.turnsSent()).toHaveLength(1);
      expect((await app.state()).waiting).toHaveLength(1);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("sends the waiting message by itself after a new key, and after another lane connects", async () => {
    const app = await connected(30);
    try {
      app.openRouter.state.turns.push({ kind: "refuse", status: 401 });
      await app.send("How should I ride today?");
      await until(app, (read) => expect(read.sending).toEqual(HELD_AUTH));
      await app.freeCoach({ kind: "sign-in-started" });
      await app.lifecycle.operations.configureRuntime({ llm: { api_key: OTHER_KEY } });
      await app.freeCoach({
        kind: "sign-in-ended",
        outcome: { status: "rotated", remainingCredits: 30, creditsPerUsd: TEST_CREDITS_PER_USD },
      });
      await until(app, (read) => {
        expect(read.waiting).toEqual([]);
        turnEnded(read);
      });
      expect(app.openRouter.turnsSent()).toHaveLength(2);
      await readsSettled(app);

      app.openRouter.state.turns.push({ kind: "refuse", status: 402 });
      app.openRouter.state.keys.push(usdFor(1));
      await app.send("And tomorrow?");
      await until(app, (read) => expect(read.sending).toEqual(HELD_BILLING));
      await app.lifecycle.operations.configureRuntime({
        llm: {
          provider: "openrouter",
          model: "vendor/openrouter-model",
          api_key: "synthetic-openrouter-key",
          base_url: app.openRouter.baseUrl,
        },
      });
      await app.freeCoach({ kind: "switch-committed" });
      const state = await until(app, (read) => {
        expect(read.waiting).toEqual([]);
        turnEnded(read);
      });
      expect(app.openRouter.turnsSent().at(-1)?.model).toBe("vendor/openrouter-model");
      expect(state.freeCoach?.selected).toBe(false);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("sends to the new lane after a switch away from a keyless out-of-credits Free Coach (P1-3)", async () => {
    const app = await openFreeCoachApp({ key: "" });
    try {
      await app.freeCoach({ kind: "sign-in-started" });
      await app.freeCoach({ kind: "sign-in-ended", outcome: { status: "noCredits" } });
      await app.send("How should I ride today?");
      await until(app, (read) => {
        expect(read.sending).toEqual({ kind: "no-ai" });
        expect(read.freeCoach).toMatchObject({ state: "out-of-credits", keyStored: false });
      });
      await app.lifecycle.operations.configureRuntime({
        llm: {
          provider: "openrouter",
          model: "vendor/openrouter-model",
          api_key: "synthetic-openrouter-key",
          base_url: app.openRouter.baseUrl,
        },
      });
      await app.freeCoach({ kind: "switch-committed" });
      const state = await until(app, (read) => {
        expect(read.waiting).toEqual([]);
        turnEnded(read);
      });
      expect(state.freeCoach).toMatchObject({ selected: false, state: "signed-out" });
      expect(app.openRouter.turnsSent()).toHaveLength(1);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("keeps later messages waiting after an unavailable reply until Retry or Discard", async () => {
    const app = await connected(30);
    try {
      app.openRouter.state.turns.push({ kind: "refuse", status: 402 });
      app.openRouter.state.keys.push(usdFor(30));
      await app.send("How should I ride today?");
      const failed = await until(app, (read) =>
        expect(read.stopped?.reason).toBe("free-coach-unavailable"),
      );
      await app.send("And tomorrow?");
      await new Promise((settle) => setTimeout(settle, 200));
      expect(app.openRouter.turnsSent()).toHaveLength(1);
      await app.act({ kind: "discard", turnId: failed.stopped?.turnId ?? "" });
      await until(app, (read) => {
        expect(read.waiting).toEqual([]);
        turnEnded(read);
      });
      expect(app.openRouter.turnsSent()).toHaveLength(2);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("fails the reply on a 402 whose key read gets 401, and holds the next 401 turn (CL-001)", async () => {
    const app = await connected(30);
    try {
      app.openRouter.state.turns.push({ kind: "refuse", status: 402 });
      app.openRouter.state.keys.push(401);
      await app.send("How should I ride today?");
      const failed = await until(app, (read) =>
        expect(read.stopped?.reason).toBe("free-coach-unavailable"),
      );
      expect(failed.freeCoach?.state).toBe("connected");
      expect(failed.sending.kind).toBe("ready");
      app.openRouter.state.turns.push({ kind: "refuse", status: 401 });
      await app.act({ kind: "retry", turnId: failed.stopped?.turnId ?? "" });
      const held = await until(app, (read) => expect(read.sending).toEqual(HELD_AUTH));
      expect(held.freeCoach?.state).toBe("other-device");
    } finally {
      await app.close();
    }
  }, 30_000);
});
