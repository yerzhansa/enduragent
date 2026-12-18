import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Config } from "@enduragent/core";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { readFreeCoachKey } from "../src/free-coach/key-status.js";
import { wholeCredits } from "../src/free-coach/machine.js";
import { runtimeAiAccess } from "../src/runtime-credential-configured.js";
import {
  FREE_COACH_KEY,
  removeServiceFolders,
  serviceFolder,
  serviceHarness,
  TEST_CREDITS_PER_USD,
  usd,
  usdFor,
} from "./helpers/free-coach-service.js";

const servers: Server[] = [];

afterEach(async () => {
  await removeServiceFolders();
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

async function connected(credits = 40, options: Parameters<typeof serviceHarness>[0] = {}) {
  const h = serviceHarness({ ...options, reads: [usd(credits), ...(options.reads ?? [])] });
  await h.signIn({
    status: "granted",
    remainingCredits: credits,
    creditsPerUsd: TEST_CREDITS_PER_USD,
  });
  await h.settled();
  h.asked.length = 0;
  return h;
}

function config(llm: Partial<Config["llm"]>): Config {
  return {
    dataSource: "store",
    llm: { provider: "enduragent-free", model: "vendor/free-coach-model", apiKey: "", ...llm },
    intervals: { apiKey: "", athleteId: "synthetic" },
    telegram: { botToken: "" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 200_000,
    dataDir: "/nonexistent",
  } as Config;
}

describe("balance reads", () => {
  it("read once at start", async () => {
    const h = serviceHarness({ reads: [usd(30)] });
    await h.signIn({
      status: "granted",
      remainingCredits: 40,
      creditsPerUsd: TEST_CREDITS_PER_USD,
    });
    await h.settled();
    const restarted = serviceHarness({ folder: h.folder, reads: [usd(25)] });
    restarted.service.start();
    await restarted.settled();
    expect(restarted.asked).toHaveLength(1);
    expect(restarted.service.view().credits).toBe(25);
  });

  it("read on focus at most once a minute", async () => {
    const h = await connected(40, { reads: [usd(30), usd(29), usd(28)] });
    await h.act({ kind: "focus" });
    await h.settled();
    expect(h.asked).toHaveLength(0);
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    await h.settled();
    h.clock.ms += 30_000;
    await h.act({ kind: "focus" });
    await h.settled();
    expect(h.asked).toHaveLength(1);
    h.clock.ms += 31_000;
    await h.act({ kind: "focus" });
    await h.settled();
    expect(h.asked).toHaveLength(2);
  });

  it("read once after each reply, from desktop Chat and from Telegram alike", async () => {
    const h = await connected(40, { reads: [usd(39), usd(38)] });
    h.service.enginePort.replyFinished({ costUsd: 0.004 });
    await h.settled();
    h.service.enginePort.replyFinished({ costUsd: undefined });
    await h.settled();
    expect(h.asked).toHaveLength(2);
    expect(h.service.view().credits).toBe(38);
  });

  it("round whole credits down, exact for whole credits", () => {
    expect(wholeCredits(usdFor(61), TEST_CREDITS_PER_USD)).toBe(61);
    expect(wholeCredits(usdFor(8.75), TEST_CREDITS_PER_USD)).toBe(8);
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        (perUsd, credits) => {
          expect(wholeCredits(credits / perUsd, perUsd)).toBe(credits);
        },
      ),
    );
  });

  it("keep the last balance and mark it stale on a failed read, with no notice change", async () => {
    const h = await connected(8, { reads: [{ kind: "failed" }] });
    const before = h.service.view();
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    await h.settled();
    expect(h.service.view()).toEqual({ ...before, stale: true });
  });

  it("move to another device on a 401 read and hold the next message with no request", async () => {
    const h = await connected(30, { reads: [{ kind: "refused" }] });
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    await h.settled();
    expect(h.service.view().state).toBe("other-device");
    expect(h.service.blockedHold()).toBe("auth");
  });

  it("go from Connected to Out of credits on a 0 read, and stay out at 2, also after a restart", async () => {
    const h = await connected(30, { reads: [usd(0), usd(2)] });
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    await h.settled();
    expect(h.service.view().state).toBe("out-of-credits");
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    await h.settled();
    expect(h.service.view().state).toBe("out-of-credits");
    const restarted = serviceHarness({ folder: h.folder, reads: [usd(2)] });
    restarted.service.start();
    await restarted.settled();
    expect(restarted.service.view().state).toBe("out-of-credits");
  });

  it("take the key and the base URL from the runtime, and read the fake at that URL", async () => {
    const requests: { url: string; authorization: string | undefined }[] = [];
    const server = createServer((request, response) => {
      requests.push({ url: request.url ?? "", authorization: request.headers.authorization });
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: { limit_remaining: usdFor(4) } }));
    });
    servers.push(server);
    await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    const access = runtimeAiAccess(serviceFolder(), config({ apiKey: FREE_COACH_KEY, baseUrl }));
    expect(access.freeCoachKey()).toBe(FREE_COACH_KEY);
    expect(access.selection()).toEqual({
      provider: "enduragent-free",
      model: "vendor/free-coach-model",
      baseUrl,
    });
    const read = await readFreeCoachKey({
      key: access.freeCoachKey() ?? "",
      baseUrl: access.selection().baseUrl ?? "",
      signal: AbortSignal.timeout(5_000),
    });
    expect(read).toEqual({ kind: "balance", usd: usdFor(4) });
    expect(requests).toEqual([{ url: "/api/v1/key", authorization: `Bearer ${FREE_COACH_KEY}` }]);
  });

  it("see no key after a keyless provider change, so main's keyless events pass", async () => {
    const access = runtimeAiAccess(serviceFolder(), config({ apiKey: "" }));
    expect(access.freeCoachKey()).toBeNull();
    expect(access.selection().provider).toBe("enduragent-free");
    expect(
      runtimeAiAccess(serviceFolder(), {
        ...config({ apiKey: FREE_COACH_KEY }),
        llm: { provider: "openrouter", model: "vendor/m", apiKey: FREE_COACH_KEY },
      } as Config).freeCoachKey(),
    ).toBeNull();
    const h = await connected(30);
    h.runtime.key = "";
    for (const kind of ["signed-out", "key-lost"] as const) {
      expect(await h.act({ kind })).toEqual({ status: "accepted" });
    }
    await h.act({ kind: "delete-started" });
    expect(await h.act({ kind: "delete-ended", outcome: "erased" })).toEqual({
      status: "accepted",
    });
    expect(await h.signIn({ status: "noCredits" })).toEqual({ status: "accepted" });
    await h.settled();
  });

  it("keep the lower balance when a read and a reply meet", async () => {
    const h = await connected(30);
    h.holdNextRead();
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    h.clock.ms += 1_000;
    h.service.enginePort.replyFinished({ costUsd: usdFor(5) });
    h.reads.push({ kind: "failed" });
    h.answerHeldRead(usd(28));
    await h.settled();
    expect(h.asked).toHaveLength(2);
    expect(h.service.view().credits).toBe(25);
  });

  it("hold only whole credits in the view, never dollars", async () => {
    const h = await connected(40, { reads: [usd(12.345)] });
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    await h.settled();
    const view = h.service.view();
    expect(view.credits).toBe(12);
    expect(JSON.stringify(view)).not.toMatch(/usd|limit_remaining|\$/iu);
  });
});

describe("an answer for a key this computer no longer stores", () => {
  const NEW_KEY = `sk-or-v1-${"1".repeat(64)}`;
  const rotated = {
    status: "rotated",
    remainingCredits: 30,
    creditsPerUsd: TEST_CREDITS_PER_USD,
  } as const;

  async function onAnotherDevice() {
    const h = await connected(30, { reads: [{ kind: "refused" }] });
    h.service.start();
    await h.settled();
    expect(h.service.view().state).toBe("other-device");
    return h;
  }

  it("is dropped when a read with the old key lands after Sign in again", async () => {
    const h = await onAnotherDevice();
    h.holdNextRead();
    h.service.start();
    h.runtime.key = NEW_KEY;
    await h.signIn(rotated);
    expect(h.service.view().state).toBe("connected");
    h.reads.push(usd(30));
    h.answerHeldRead({ kind: "refused" });
    await h.settled();
    expect(h.service.view().state).toBe("connected");
    expect(h.asked.at(-1)?.key).toBe(NEW_KEY);
  });

  it("is dropped when a turn that used the old key gets 401 after Sign in again", async () => {
    const h = await onAnotherDevice();
    h.runtime.key = NEW_KEY;
    h.reads.push(usd(30));
    await h.signIn(rotated);
    await h.settled();
    h.service.enginePort.keyRefused({ key: FREE_COACH_KEY });
    await h.settled();
    expect(h.service.view().state).toBe("connected");
    expect(h.service.blockedHold()).toBeNull();
    h.service.enginePort.keyRefused({ key: NEW_KEY });
    expect(h.service.view().state).toBe("other-device");
  });
});

describe("the key read after a 402 or key-limit 403", () => {
  it("answers used up at 0 credits and not enough at 1 or 2 (CL-018)", async () => {
    for (const [credits, answer] of [
      [0, "used-up"],
      [1, "not-enough"],
      [2, "not-enough"],
      [3, "unavailable"],
    ] as const) {
      const h = await connected(30, { reads: [usd(credits)] });
      await expect(h.service.enginePort.paymentRequired({ promptTokens: 1_000 })).resolves.toBe(
        answer,
      );
    }
  });

  it("answers not enough after a thin rotated left 2 credits (CL-018)", async () => {
    const h = serviceHarness({ reads: [usd(2), usd(2)] });
    await h.signIn({ status: "rotated", remainingCredits: 2, creditsPerUsd: TEST_CREDITS_PER_USD });
    await h.settled();
    expect(h.service.view()).toMatchObject({ state: "out-of-credits", credits: 2 });
    await expect(h.service.enginePort.paymentRequired({ promptTokens: 1_000 })).resolves.toBe(
      "not-enough",
    );
  });
});
