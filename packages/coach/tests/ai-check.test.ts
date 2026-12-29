import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectionCheckResult } from "@enduragent/engine";
import { afterEach, describe, expect, it } from "vitest";
import { createAiCheck } from "../src/desktop-chat/ai-check.js";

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

  it.each(["works", "rate_limit"] as const)(
    "does not take a passed check (%s) as proof after a refused reply, at the next start and on request",
    async (result) => {
      const { check, world, open } = opened(result);
      check.failed("provider-refused");
      expect(check.view()).toBeNull();
      const again = open();
      await again.run("at-open");
      expect(world.calls).toBe(1);
      expect(again.view()).toEqual({ provider: "deepseek", status: "not-answering" });
      expect(again.blockedHold(), "the athlete can still send").toBeNull();
      await again.run("again");
      expect(world.calls).toBe(2);
      expect(again.view()?.status).toBe("not-answering");
      const third = open();
      await third.run("at-open");
      expect(third.view()?.status).toBe("not-answering");
    },
  );

  it("asks again when the same AI is saved again after a refused reply", async () => {
    const { check, world } = opened("works");
    await check.run("if-unchecked");
    check.failed("provider-refused");
    await check.run("if-unchecked");
    expect(world.calls).toBe(2);
    expect(check.view()?.status).toBe("not-answering");
  });

  it("clears the warning after a real reply, also for the next start", async () => {
    const { check, world, open } = opened("works");
    check.failed("provider-refused");
    await check.run("again");
    expect(check.view()?.status).toBe("not-answering");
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
    expect(check.view()?.status).toBe("not-answering");
    const again = open();
    await again.run("at-open");
    expect(again.view()?.status).toBe("not-answering");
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
      expect(check.view()?.status, "the refused reply still counts").toBe("not-answering");
    },
  );

  it.each([
    "provider-auth",
    "subscription-signed-out",
    "provider-credits",
    "model-unavailable",
  ] as const)("believes a passed check after a failure it can see: %s", async (kind) => {
    const { check, world } = opened("works");
    check.failed(kind);
    await check.run("again");
    expect(world.calls).toBe(1);
    expect(check.view()?.status).toBe("works");
  });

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
