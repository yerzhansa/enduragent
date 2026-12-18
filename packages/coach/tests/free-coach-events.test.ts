import type { UsageEvent } from "@enduragent/coach-contract";
import { createDesktopDaemonUsage, writeDesktopUsageEventsState } from "@enduragent/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChatWiring } from "../src/desktop-chat/wire.js";
import { desktopChatPorts } from "./helpers/desktop-chat-ports.js";
import {
  removeServiceFolders,
  serviceFolder,
  serviceHarness,
  TEST_CREDITS_PER_USD,
  usd,
} from "./helpers/free-coach-service.js";

const LOOPBACK = "http://127.0.0.1:43210/v1/events";
const ROTATED_KEY = "synthetic-rotated-free-coach-key";

afterEach(() => removeServiceFolders());

async function connected(credits: number, options: Parameters<typeof serviceHarness>[0] = {}) {
  const h = serviceHarness({ ...options, reads: [usd(credits), ...(options.reads ?? [])] });
  await h.signIn({
    status: "granted",
    remainingCredits: credits,
    creditsPerUsd: TEST_CREDITS_PER_USD,
  });
  await h.settled();
  return h;
}

async function readEach(h: ReturnType<typeof serviceHarness>, credits: readonly number[]) {
  for (const value of credits) {
    h.reads.push(usd(value));
    h.clock.ms += 61_000;
    await h.act({ kind: "focus" });
    await h.settled();
  }
}

describe("free_credits_low and free_credits_exhausted", () => {
  it("fire once each over 20 reads around 10 and around 0", async () => {
    const h = await connected(40);
    await readEach(h, [12, 11, 10, 11, 9, 12, 10, 8, 11, 10, 4, 1, 0, 1, 0, 2, 0, 1, 0, 0]);
    expect(h.names()).toEqual(["free_credits_low", "free_credits_exhausted"]);
  });

  it("keep their markers over a restart", async () => {
    const h = await connected(40);
    await readEach(h, [9, 0]);
    const restarted = serviceHarness({ folder: h.folder });
    await readEach(restarted, [11, 9, 0]);
    expect(restarted.names()).toEqual([]);
  });

  it("are reset by granted and kept by rotated, sign out, switch and erase", async () => {
    const h = await connected(9);
    expect(h.names()).toEqual(["free_credits_low"]);
    await h.signIn({ status: "rotated", remainingCredits: 8, creditsPerUsd: TEST_CREDITS_PER_USD });
    h.runtime.key = "";
    await h.act({ kind: "signed-out" });
    h.runtime.key = ROTATED_KEY;
    await h.signIn({ status: "rotated", remainingCredits: 7, creditsPerUsd: TEST_CREDITS_PER_USD });
    h.runtime.provider = "openrouter";
    await h.act({ kind: "switch-committed" });
    h.runtime.provider = "enduragent-free";
    await h.signIn({ status: "rotated", remainingCredits: 6, creditsPerUsd: TEST_CREDITS_PER_USD });
    await h.act({ kind: "delete-started" });
    h.runtime.key = "";
    await h.act({ kind: "delete-ended", outcome: "erased" });
    h.runtime.key = ROTATED_KEY;
    await h.signIn({ status: "rotated", remainingCredits: 5, creditsPerUsd: TEST_CREDITS_PER_USD });
    await h.settled();
    expect(h.names()).toEqual(["free_credits_low"]);
    await h.signIn({ status: "granted", remainingCredits: 5, creditsPerUsd: TEST_CREDITS_PER_USD });
    await h.settled();
    expect(h.names()).toEqual(["free_credits_low", "free_credits_low"]);
  });

  it("keep the markers and forget the earlier use after an erase from Privacy, over a restart (CL-015)", async () => {
    const h = await connected(9);
    h.runtime.provider = "openrouter";
    await h.act({ kind: "switch-committed" });
    await h.act({ kind: "delete-started" });
    await expect(h.act({ kind: "delete-ended", outcome: "erased" })).resolves.toEqual({
      status: "accepted",
    });
    await h.settled();
    const restarted = serviceHarness({ folder: h.folder, runtime: h.runtime });
    expect(restarted.service.view()).toMatchObject({
      state: "signed-out",
      usedBefore: false,
      selected: false,
    });
    restarted.runtime.provider = "enduragent-free";
    await restarted.signIn({
      status: "rotated",
      remainingCredits: 7,
      creditsPerUsd: TEST_CREDITS_PER_USD,
    });
    await restarted.settled();
    expect(restarted.names()).toEqual([]);
  });

  it("send no second exhausted event for a noCredits sign-in after an erase (CL-006)", async () => {
    const h = await connected(30);
    await readEach(h, [0]);
    await h.act({ kind: "delete-started" });
    h.runtime.key = "";
    await h.act({ kind: "delete-ended", outcome: "erased" });
    await h.signIn({ status: "noCredits" });
    await h.settled();
    expect(h.names()).toEqual(["free_credits_exhausted"]);
  });

  it("fire exhausted on every way into Out of credits, never low on a thin rotated", async () => {
    const zero = await connected(30);
    await readEach(zero, [0]);
    expect(zero.names()).toEqual(["free_credits_exhausted"]);

    const confirmed = await connected(30, { reads: [usd(1)] });
    await expect(
      confirmed.service.enginePort.paymentRequired({ promptTokens: 1_000 }),
    ).resolves.toBe("not-enough");
    await confirmed.settled();
    expect(confirmed.names()).toEqual(["free_credits_exhausted"]);

    const keyless = serviceHarness();
    keyless.runtime.key = "";
    await keyless.signIn({ status: "noCredits" });
    await keyless.settled();
    expect(keyless.names()).toEqual(["free_credits_exhausted"]);

    const thin = serviceHarness();
    await thin.signIn({
      status: "rotated",
      remainingCredits: 2,
      creditsPerUsd: TEST_CREDITS_PER_USD,
    });
    await thin.settled();
    expect(thin.names()).toEqual(["free_credits_exhausted"]);

    const kept = serviceHarness();
    kept.runtime.provider = "openrouter";
    await kept.signIn({ status: "noCreditsKept" });
    await kept.settled();
    expect(kept.names()).toEqual([]);
  });

  it("go through the recorder in the desktop Chat host, and nothing is sent without one", async () => {
    for (const withRecorder of [true, false]) {
      const h = await desktopChatPorts();
      h.now.freeCoach = { model: "vendor/free-coach-model", key: "" };
      const recorded: UsageEvent[] = [];
      const wiring = createChatWiring(serviceFolder());
      const usage = { record: (event: UsageEvent) => void recorded.push(event) };
      const failures: unknown[] = [];
      const chat = wiring.open(withRecorder ? { ...h.ports, usage } : h.ports, (error) =>
        failures.push(error),
      );
      try {
        const act = (event: Parameters<typeof chat.act>[0]["action"]) =>
          chat.act({ chatId: "desktop", actionId: "free-coach-action", action: event });
        await act({ kind: "free-coach", event: { kind: "sign-in-started" } });
        await expect(
          act({
            kind: "free-coach",
            event: { kind: "sign-in-ended", outcome: { status: "noCredits" } },
          }),
        ).resolves.toEqual({ status: "accepted" });
        const names = () => recorded.map(({ name }) => name);
        if (withRecorder)
          await vi.waitFor(() => expect(names()).toEqual(["free_credits_exhausted"]));
        await new Promise((settle) => setTimeout(settle, 100));
        expect(names()).toEqual(withRecorder ? ["free_credits_exhausted"] : []);
        expect(failures).toEqual([]);
      } finally {
        chat.close();
        await h.close();
      }
    }
  });

  it("send nothing with ENDURAGENT_TELEMETRY=0, DO_NOT_TRACK=1, CI or sharing off", async () => {
    const root = serviceFolder();
    const endpoint = { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK };
    const cases = [
      { env: endpoint, sharing: true, sends: true },
      { env: { ...endpoint, ENDURAGENT_TELEMETRY: "0" }, sharing: true, sends: false },
      { env: { ...endpoint, DO_NOT_TRACK: "1" }, sharing: true, sends: false },
      { env: { ...endpoint, CI: "true" }, sharing: true, sends: false },
      { env: endpoint, sharing: false, sends: false },
    ];
    for (const { env, sharing, sends } of cases) {
      writeDesktopUsageEventsState(root, { sharing });
      const sent: unknown[] = [];
      const usage = createDesktopDaemonUsage({
        homeRoot: root,
        appVersion: "0.6.0",
        platform: "darwin",
        env,
        request: async (_url, init) => {
          sent.push(JSON.parse(String(init.body)));
          return { status: 202 };
        },
      });
      const h = await connected(30, { usage });
      await readEach(h, [0]);
      await h.settled();
      if (sends) await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
      await new Promise((settle) => setTimeout(settle, 100));
      expect({ env, sharing, sent: sent.length > 0 }).toEqual({ env, sharing, sent: sends });
      usage.close();
    }
  });
});
