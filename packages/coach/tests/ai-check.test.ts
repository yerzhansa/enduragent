import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
