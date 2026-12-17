import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  blockRealHosts,
  closeAll,
  connectedApp,
  MODEL_A,
  until,
  type FreeCoachApp,
} from "./helpers/free-coach-composition.js";
import { TEST_CREDITS_PER_USD, usdFor } from "./helpers/free-coach-service.js";

const FIRST_KEY = `sk-or-v1-${"a".repeat(64)}`;
const NEXT_KEY = `sk-or-v1-${"b".repeat(64)}`;
const HELD = {
  auth: { kind: "ai-refused", failure: "auth", provider: "enduragent-free" },
  billing: { kind: "ai-refused", failure: "billing", provider: "enduragent-free" },
} as const;
type Refusal = keyof typeof HELD;

beforeEach(blockRealHosts);
afterEach(closeAll);

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

function keyDigests(app: FreeCoachApp, key: string): string[] {
  const route = JSON.stringify(["enduragent-free", MODEL_A, app.openRouter.baseUrl, null, key]);
  return [sha256(route), sha256(key)].map((digest) => digest.slice(0, 32));
}

async function filesUnder(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return filesUnder(path);
      return entry.isFile() ? [path] : [];
    }),
  );
  return nested.flat();
}

async function filesHolding(root: string, needles: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const path of await filesUnder(root)) {
    const text = await readFile(path, "latin1").catch(() => "");
    if (needles.some((needle) => text.includes(needle))) found.push(relative(root, path));
  }
  return found;
}

async function holdOnDisk(app: FreeCoachApp): Promise<unknown> {
  const folder = join(app.home.root, "chat-queues");
  for (const name of await readdir(folder).catch(() => [])) {
    if (!name.endsWith(".json")) continue;
    const text = await readFile(join(folder, name), "utf8").catch(() => "{}");
    const { hold } = JSON.parse(text) as { hold?: unknown };
    if (hold !== undefined) return hold;
  }
  return undefined;
}

async function heldAfter(app: FreeCoachApp, refusal: Refusal): Promise<void> {
  if (refusal === "auth") {
    app.openRouter.state.turns.push({ kind: "refuse", status: 401 });
  } else {
    app.openRouter.state.turns.push({ kind: "refuse", status: 402 });
    app.openRouter.state.keys.push(usdFor(1));
  }
  await app.send("How should I ride today?");
  const state = await until(app, (read) => expect(read.sending).toEqual(HELD[refusal]));
  expect(state.waiting).toHaveLength(1);
  await vi.waitFor(async () =>
    expect(await holdOnDisk(app)).toMatchObject({
      kind: "ai-failed",
      errorKind: refusal,
      provider: "enduragent-free",
    }),
  );
}

async function sentByItself(app: FreeCoachApp, turns: number): Promise<void> {
  await until(app, (read) => {
    expect(read.waiting).toEqual([]);
    expect(read.reply).toBeNull();
    expect(read.stopped).toBeNull();
  });
  expect(app.openRouter.turnsSent()).toHaveLength(turns);
}

async function signIn(app: FreeCoachApp, status: "granted" | "rotated", credits: number) {
  app.openRouter.state.balanceUsd = usdFor(credits);
  await app.freeCoach({ kind: "sign-in-started" });
  const stored = await app.lifecycle.operations.configureRuntime({
    llm: { provider: "enduragent-free", api_key: NEXT_KEY },
  });
  expect(stored.status).toBe("applied");
  await app.freeCoach({
    kind: "sign-in-ended",
    outcome: { status, remainingCredits: credits, creditsPerUsd: TEST_CREDITS_PER_USD },
  });
}

describe("the record of a waiting Free Coach message", () => {
  it.each([
    ["a refused key", "auth"],
    ["running out of credits", "billing"],
  ] as const)(
    "keeps no digest of the key on disk while a message waits after %s",
    async (_name, refusal) => {
      const app = await connectedApp(30, { key: FIRST_KEY });
      try {
        await heldAfter(app, refusal);
        const derived = [FIRST_KEY, ...keyDigests(app, FIRST_KEY)];
        expect(await filesHolding(app.home.root, derived)).toEqual([]);
      } finally {
        await app.close();
      }
    },
    30_000,
  );
});

describe("a waiting Free Coach message when the account or key changes", () => {
  it("keeps waiting after a recheck while the same key is refused", async () => {
    const app = await connectedApp(30, { key: FIRST_KEY });
    try {
      await heldAfter(app, "auth");
      await app.act({ kind: "recheck-ai" });
      await new Promise((settle) => setTimeout(settle, 200));
      const refused = await app.state();
      expect(refused.sending).toEqual(HELD.auth);
      expect(refused.waiting).toHaveLength(1);
      expect(refused.freeCoach?.state).toBe("other-device");
      expect(app.openRouter.turnsSent()).toHaveLength(1);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("goes by itself after Sign in again on this computer", async () => {
    const app = await connectedApp(30, { key: FIRST_KEY });
    try {
      await heldAfter(app, "auth");
      await signIn(app, "rotated", 30);
      await sentByItself(app, 2);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("goes by itself after a sign-in with another Google account", async () => {
    const app = await connectedApp(30, { key: FIRST_KEY });
    try {
      await heldAfter(app, "billing");
      await signIn(app, "granted", 45);
      await sentByItself(app, 2);
      await until(app, (read) =>
        expect(read.freeCoach).toMatchObject({ state: "connected", credits: 45 }),
      );
    } finally {
      await app.close();
    }
  }, 30_000);

  it.each([
    ["a refused key", "auth"],
    ["running out of credits", "billing"],
  ] as const)(
    "waits for an AI after Sign out following %s, and goes by itself after the next sign-in",
    async (_name, refusal) => {
      const app = await connectedApp(30, { key: FIRST_KEY });
      try {
        await heldAfter(app, refusal);
        const cleared = await app.lifecycle.operations.configureRuntime({
          llm: { provider: "enduragent-free", clear_credential: true },
        });
        expect(cleared.status).toBe("applied");
        await app.freeCoach({ kind: "signed-out" });
        const out = await until(app, (read) => expect(read.sending).toEqual({ kind: "no-ai" }));
        expect(out.waiting).toHaveLength(1);
        expect(app.openRouter.turnsSent()).toHaveLength(1);

        await signIn(app, "granted", 45);
        await sentByItself(app, 2);
      } finally {
        await app.close();
      }
    },
    30_000,
  );

  it("goes on the next recheck once a top-up raises the balance", async () => {
    let later = 0;
    const app = await connectedApp(30, { key: FIRST_KEY, now: () => Date.now() + later });
    try {
      await heldAfter(app, "billing");
      app.openRouter.state.balanceUsd = usdFor(40);
      later = 120_000;
      await app.freeCoach({ kind: "focus" });
      await until(app, (read) => expect(read.freeCoach?.credits).toBe(40));
      await app.act({ kind: "recheck-ai" });
      await sentByItself(app, 2);
    } finally {
      await app.close();
    }
  }, 30_000);
});
