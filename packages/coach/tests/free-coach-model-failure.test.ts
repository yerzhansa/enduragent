import type { ConfigureRuntimeRpcResult } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createModelApply,
  FIRST_APPLY_RETRY_MS,
  LONGEST_APPLY_RETRY_MS,
} from "../src/free-coach/model-apply.js";
import {
  blockRealHosts,
  closeAll,
  connectedApp,
  fakeCatalog,
  MODEL_A,
  MODEL_B,
  MODEL_C,
  until,
  type FreeCoachApp,
  type FreeCoachAppOptions,
} from "./helpers/free-coach-composition.js";
import { TEST_CREDITS_PER_USD, TEST_STARTER_CREDITS } from "./helpers/free-coach-service.js";

const MESSAGE = "How should I ride today?";
const NO_ENDPOINTS = {
  kind: "refuse",
  status: 404,
  error: { message: "No endpoints found." },
} as const;
const BUSY = { schemaVersion: 3, status: "refused", reason: "busy-replying" } as const;
const APPLIED = {
  schemaVersion: 3,
  status: "applied",
  applied: { llm: true, intervals: false, session: false },
} as const;

beforeEach(blockRealHosts);
afterEach(async () => {
  vi.useRealTimers();
  await closeAll();
});

async function withCatalog(catalogModel: string, options?: FreeCoachAppOptions) {
  const catalog = await fakeCatalog(MODEL_A);
  const app = await connectedApp(40, options);
  await app.freeCoach({
    kind: "catalog",
    model: MODEL_A,
    creditsPerUsd: TEST_CREDITS_PER_USD,
    starterCredits: TEST_STARTER_CREDITS,
    freeGrants: "open",
    creditsOrigin: catalog.origin,
  });
  catalog.state.model = catalogModel;
  return { app, catalog };
}

const models = (app: FreeCoachApp) => app.openRouter.turnsSent().map(({ model }) => model);
const sentText = (app: FreeCoachApp) =>
  app.openRouter.turnsSent().map(({ body }) => JSON.stringify(body).includes(MESSAGE));

async function sentAgainOn(app: FreeCoachApp, model: string) {
  return until(app, (state) => {
    expect(models(app).at(-1)).toBe(model);
    expect(state.waiting).toEqual([]);
    expect(state.reply).toBeNull();
    expect(state.freeCoach?.modelUpdate).toBeNull();
  });
}

describe("the model apply after a Free Coach model failure", () => {
  it("retries a busy runtime from 100 ms, doubling to 2 s, until it lands", async () => {
    const waits: number[] = [];
    const updates: unknown[] = [];
    const answers: ConfigureRuntimeRpcResult[] = [...Array(7).fill(BUSY), APPLIED];
    const apply = createModelApply({
      configure: async () => answers.shift() ?? APPLIED,
      stillFreeCoach: () => true,
      wait: async (ms) => void waits.push(ms),
      update: (state) => updates.push(state),
      failed: (error) => {
        throw error;
      },
    });
    apply.apply(MODEL_B);
    await apply.settled();
    expect(FIRST_APPLY_RETRY_MS).toBe(100);
    expect(LONGEST_APPLY_RETRY_MS).toBe(2_000);
    expect(waits).toEqual([100, 200, 400, 800, 1_600, 2_000, 2_000]);
    expect(updates).toEqual(["applying", null]);
  });

  it("stops when Free Coach is no longer selected, and fails on another refusal", async () => {
    let selected = true;
    const updates: unknown[] = [];
    const stopping = createModelApply({
      configure: async () => {
        selected = false;
        return BUSY;
      },
      stillFreeCoach: () => selected,
      wait: async () => undefined,
      update: (state) => updates.push(state),
      failed: () => undefined,
    });
    stopping.apply(MODEL_B);
    await stopping.settled();
    expect(updates).toEqual(["applying", null]);
    const refusing = createModelApply({
      configure: async () => ({
        schemaVersion: 3,
        status: "refused",
        reason: "ownership-unavailable",
      }),
      stillFreeCoach: () => true,
      wait: async () => undefined,
      update: (state) => updates.push(state),
      failed: () => undefined,
    });
    refusing.apply(MODEL_B);
    await refusing.settled();
    expect(updates.slice(2)).toEqual(["applying", "failed"]);
  });
});

describe("a Free Coach model failure on the real configure path (FR-024)", () => {
  it("reads the catalog once, ends held, applies after the turn and sends the message once more", async () => {
    const { app, catalog } = await withCatalog(MODEL_B);
    try {
      app.openRouter.state.turns.push(NO_ENDPOINTS);
      await app.send(MESSAGE);
      await sentAgainOn(app, MODEL_B);
      expect(models(app)).toEqual([MODEL_A, MODEL_B]);
      expect(sentText(app)).toEqual([true, true]);
      expect(catalog.state.requests).toHaveLength(1);
      const applied = app.applies.filter(({ model }) => model === MODEL_B);
      expect(applied.at(-1)?.status).toBe("applied");
      expect(applied.slice(0, -1).every(({ status }) => status === "busy-replying")).toBe(true);
      expect(catalog.state.requests[0]).toMatchObject({ method: "GET", body: "" });
      expect(catalog.state.requests[0]?.url).toBe("/desktop/catalog");
    } finally {
      await app.close();
    }
  }, 30_000);

  it("waits behind another running turn, holds the message on every recheck, and sends it once on B (P2-7)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { app } = await withCatalog(MODEL_B);
    try {
      let release!: () => void;
      const telegramHeld = new Promise<void>((resolve) => (release = resolve));
      app.openRouter.state.turns.push({ kind: "hold", until: telegramHeld }, NO_ENDPOINTS);
      const telegram = app.lifecycle.engine.chat({ chatId: "424242", message: "Quick check" });
      await vi.waitFor(() => expect(app.openRouter.turnsSent()).toHaveLength(1));
      await app.send(MESSAGE);
      await until(app, (state) => {
        expect(state.freeCoach?.modelUpdate).toBe("applying");
        expect(state.sending).toMatchObject({ kind: "ai-refused", failure: "model" });
        expect(state.reply).toBeNull();
      });
      await vi.waitFor(() =>
        expect(
          app.applies.filter(({ status }) => status === "busy-replying").length,
        ).toBeGreaterThan(1),
      );
      await app.act({ kind: "recheck-ai" });
      await new Promise((settle) => setTimeout(settle, 150));
      vi.advanceTimersByTime(30 * 60_000);
      await new Promise((settle) => setTimeout(settle, 150));
      expect(models(app)).toEqual([MODEL_A, MODEL_A]);
      expect((await app.state()).waiting).toHaveLength(1);
      release();
      await telegram;
      await sentAgainOn(app, MODEL_B);
      expect(models(app)).toEqual([MODEL_A, MODEL_A, MODEL_B]);
      expect(app.applies.at(-1)).toEqual({ model: MODEL_B, status: "applied" });
    } finally {
      await app.close();
    }
  }, 30_000);

  it("keeps the hold and shows the apply failed when the runtime refuses for another reason", async () => {
    const { app } = await withCatalog(MODEL_B, {
      configure: async (request, real) =>
        request.llm?.model === MODEL_B
          ? { schemaVersion: 3, status: "refused", reason: "ownership-unavailable" }
          : real(request),
    });
    try {
      app.openRouter.state.turns.push(NO_ENDPOINTS);
      await app.send(MESSAGE);
      const state = await until(app, (read) => expect(read.freeCoach?.modelUpdate).toBe("failed"));
      expect(state.sending).toMatchObject({ kind: "ai-refused", failure: "model" });
      expect(state.waiting).toHaveLength(1);
      expect(models(app)).toEqual([MODEL_A]);
    } finally {
      await app.close();
    }
  }, 30_000);

  it.each([
    ["the catalog names the same model", MODEL_A, false],
    ["the catalog read fails", MODEL_B, true],
  ] as const)(
    "fails the reply with Retry when %s",
    async (_name, catalogModel, failing) => {
      const { app, catalog } = await withCatalog(catalogModel);
      try {
        catalog.state.failing = failing;
        app.openRouter.state.turns.push(NO_ENDPOINTS);
        await app.send(MESSAGE);
        const state = await until(app, (read) =>
          expect(read.stopped?.reason).toBe("free-coach-unavailable"),
        );
        expect(state.sending.kind).toBe("ready");
        expect(state.freeCoach?.modelUpdate).toBeNull();
        expect(models(app)).toEqual([MODEL_A]);
        expect(catalog.state.requests).toHaveLength(1);
      } finally {
        await app.close();
      }
    },
    30_000,
  );

  it("sends a message by itself only once, even when model B fails too and the catalog names C", async () => {
    const { app, catalog } = await withCatalog(MODEL_B);
    try {
      app.openRouter.state.turns.push(NO_ENDPOINTS, NO_ENDPOINTS);
      await app.send(MESSAGE);
      catalog.state.model = MODEL_B;
      await until(app, () => expect(catalog.state.requests).toHaveLength(1));
      catalog.state.model = MODEL_C;
      const state = await until(app, (read) =>
        expect(read.stopped?.reason).toBe("free-coach-unavailable"),
      );
      expect(models(app)).toEqual([MODEL_A, MODEL_B]);
      expect(catalog.state.requests).toHaveLength(2);
      await until(app, (read) => expect(read.freeCoach?.modelUpdate).toBeNull());
      await new Promise((settle) => setTimeout(settle, 200));
      expect(models(app)).toEqual([MODEL_A, MODEL_B]);
      expect(state.waiting).toEqual([]);
      expect(app.applies.at(-1)).toEqual({ model: MODEL_C, status: "applied" });
    } finally {
      await app.close();
    }
  }, 30_000);

  it("gives a later message its own retry after a successful reply", async () => {
    const { app, catalog } = await withCatalog(MODEL_B);
    try {
      app.openRouter.state.turns.push(NO_ENDPOINTS);
      await app.send(MESSAGE);
      await sentAgainOn(app, MODEL_B);
      catalog.state.model = MODEL_C;
      app.openRouter.state.turns.push(NO_ENDPOINTS);
      await app.send("And tomorrow?");
      await sentAgainOn(app, MODEL_C);
      expect(models(app)).toEqual([MODEL_A, MODEL_B, MODEL_B, MODEL_C]);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("ends on the catalog's model when main's launch apply runs at the same time", async () => {
    const { app } = await withCatalog(MODEL_B);
    try {
      app.openRouter.state.turns.push(NO_ENDPOINTS);
      await app.send(MESSAGE);
      await until(app, (state) => expect(state.freeCoach?.modelUpdate).not.toBeNull());
      const launch = await app.lifecycle.operations.configureRuntime({
        llm: { provider: "enduragent-free", model: MODEL_B },
      });
      expect(["applied", "refused"]).toContain(launch.status);
      await sentAgainOn(app, MODEL_B);
      expect(models(app).at(-1)).toBe(MODEL_B);
    } finally {
      await app.close();
    }
  }, 30_000);
});
