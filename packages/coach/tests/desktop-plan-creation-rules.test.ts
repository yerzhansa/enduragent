import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { PlanCreationLimitRule } from "@enduragent/coach-contract";
import { Memory } from "@enduragent/core";
import type { CoreDeps } from "@enduragent/engine/sport";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { cyclingSport } from "@enduragent/sport-cycling";
import {
  LEGACY_PLAN_TOOL_NAMES,
  desktopSport,
  planCreationPort,
  withDesktopPlanCreation,
} from "../src/desktop-plan-creation-rules.js";
import { oneFtpCyclingSport } from "../src/one-ftp-coach.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import {
  FITNESS_GOAL,
  FITNESS_INPUTS,
  FIXED_WEEK,
  fillPlanCreation,
  setPlanCreationInputs,
  startPlanCreation,
} from "./helpers/plan-creation-v2.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function toolNames(sport: typeof cyclingSport): Promise<string[]> {
  const root = await mkdtemp(join(tmpdir(), "desktop-plan-rules-"));
  roots.push(root);
  const deps = { memory: new Memory(root), tz: "UTC" } as unknown as CoreDeps;
  return sport.tools(deps).map((tool) => tool.name);
}

function promptText(sport: typeof cyclingSport): string {
  return [sport.soul, ...Object.values(sport.skills)].join("\n");
}

async function creationPort() {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  let sequence = 100;
  const host = createPlanCreationOperations({
    store,
    repository: createPlanCreationRepository(store),
    identity: {
      deviceId: async () => "plan-creation-port-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: 904_694_400_000, counter: ++sequence }),
    },
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    today: () => "1998-09-02",
    now: () => 904_694_400_000,
  });
  const nextId = () => `command-${++sequence}`;
  return { host, nextId, port: planCreationPort(host, nextId) };
}

const THURSDAY_OFF: PlanCreationLimitRule = { kind: "weekday-unavailable", day: 4 };
const SHORT_SATURDAY: PlanCreationLimitRule = { kind: "weekday-duration", day: 6, minutes: 60 };

describe("desktop Chat's one way into Plan creation", () => {
  it("keeps the legacy plan tools out of desktop Chat and leaves every other tool", async () => {
    const shared = await toolNames(cyclingSport);
    const desktop = await toolNames(desktopSport);
    expect(shared).toEqual(expect.arrayContaining([...LEGACY_PLAN_TOOL_NAMES]));
    expect(desktop).toEqual(shared.filter((name) => !LEGACY_PLAN_TOOL_NAMES.has(name)));
  });

  it("sends a plan request to Plan creation and never names a removed tool", () => {
    const prompt = promptText(desktopSport);
    for (const name of LEGACY_PLAN_TOOL_NAMES) expect(prompt).not.toContain(name);
    expect(desktopSport.soul).toContain(
      "- When asked for a plan, call start_plan_creation; Plan creation builds it, so never write one yourself",
    );
    expect(desktopSport.soul).not.toContain("before writing the plan");
    expect(desktopSport.skills["plan-creation"]).toContain(
      "call start_plan_creation and let its card do the work",
    );
    expect(desktopSport.skills["cycling-prescription-posture"]).toContain(
      "a request for a plan goes to `start_plan_creation`",
    );
    expect(desktopSport.skills["one-ftp"]).toBeDefined();
  });

  it("rewrites the coach's words the same way from a Windows checkout's line endings", () => {
    const crlf = (text: string): string => text.replace(/\n/gu, "\r\n");
    const windows = {
      ...oneFtpCyclingSport,
      soul: crlf(oneFtpCyclingSport.soul),
      skills: Object.fromEntries(
        Object.entries(oneFtpCyclingSport.skills).map(([key, text]) => [key, crlf(text)]),
      ),
    };

    const sport = withDesktopPlanCreation(windows);

    expect(sport.soul).toBe(desktopSport.soul);
    expect(sport.skills).toEqual(desktopSport.skills);
  });

  it("leaves the shared cycling coach, and so the npm bot and CLI, unchanged", () => {
    expect(cyclingSport.skills).not.toHaveProperty("plan-creation");
    expect(cyclingSport.soul).toContain("before writing the plan");
    expect(cyclingSport.soul).toContain("The output renders in a narrow mobile chat");
    expect(promptText(cyclingSport)).toContain("build_plan_skeleton");
  });

  it("opens Plan creation through the same start as /plan, with a fresh command each time", async () => {
    const start = vi
      .fn()
      .mockResolvedValueOnce({
        status: "started",
        outcome: "created",
        planCreation: { step: "goal" },
      })
      .mockResolvedValueOnce({ status: "rejected", reason: "command-conflict" });
    const ids = ["command-1", "command-2"];
    const port = planCreationPort(
      { "plan_creation.start": start, "plan_creation.set": vi.fn(), readCard: vi.fn() },
      () => ids.shift() ?? "none",
    );
    await expect(port.open()).resolves.toEqual({
      status: "opened",
      outcome: "created",
      draftReady: false,
    });
    await expect(port.open()).resolves.toEqual({ status: "unavailable" });
    expect(start.mock.calls).toEqual([[{ commandId: "command-1" }], [{ commandId: "command-2" }]]);
  });

  it("tells the coach when the Draft is ready, so its reply points to Activate Plan", async () => {
    const { host, nextId, port } = await creationPort();
    await expect(port.open()).resolves.toEqual({
      status: "opened",
      outcome: "created",
      draftReady: false,
    });
    await fillPlanCreation(host, FITNESS_INPUTS, nextId);
    await expect(port.open(), "asking for the plan again at the Draft").resolves.toEqual({
      status: "opened",
      outcome: "resumed",
      draftReady: true,
    });
    expect(desktopSport.skills["plan-creation"]).toContain(
      "tell them in one short sentence to press Activate Plan under the Draft",
    );
  });

  it("changes nothing and says so when no Plan creation is open", async () => {
    const { host, port } = await creationPort();
    await expect(port.change({ kind: "week", weeklyHoursLimit: 6 })).resolves.toEqual({
      status: "no-creation",
    });
    await expect(host.readCard()).resolves.toBeNull();
  });

  it("changes only the usual week field the athlete named", async () => {
    const { host, nextId, port } = await creationPort();
    const filled = await fillPlanCreation(host, FITNESS_INPUTS, nextId);
    await expect(port.change({ kind: "week", weeklyHoursLimit: 6 })).resolves.toEqual({
      status: "changed",
      draftReady: true,
    });
    await expect(host.readCard()).resolves.toMatchObject({
      version: filled.version + 1,
      week: { value: { ...FIXED_WEEK, weeklyHoursLimit: 6 } },
      limits: FITNESS_INPUTS.limits,
    });
  });

  it("adds one thing to plan around next to the ones already set", async () => {
    const { host, nextId, port } = await creationPort();
    await fillPlanCreation(
      host,
      { ...FITNESS_INPUTS, limits: { rules: [SHORT_SATURDAY] } },
      nextId,
    );
    await expect(port.change({ kind: "add-limit", rule: THURSDAY_OFF })).resolves.toEqual({
      status: "changed",
      draftReady: true,
    });
    expect((await host.readCard())?.limits).toEqual({ rules: [SHORT_SATURDAY, THURSDAY_OFF] });
  });

  it("removes one thing to plan around and keeps the rest", async () => {
    const { host, nextId, port } = await creationPort();
    await fillPlanCreation(
      host,
      { ...FITNESS_INPUTS, limits: { rules: [SHORT_SATURDAY, THURSDAY_OFF] } },
      nextId,
    );
    await expect(port.change({ kind: "remove-limit", rule: SHORT_SATURDAY })).resolves.toEqual({
      status: "changed",
      draftReady: true,
    });
    expect((await host.readCard())?.limits).toEqual({ rules: [THURSDAY_OFF] });
  });

  it("resets an override to its default with null and keeps the other overrides", async () => {
    const { host, nextId, port } = await creationPort();
    await fillPlanCreation(
      host,
      { ...FITNESS_INPUTS, overrides: { start: "1998-09-02", maxHardSessionsPerWeek: 1 } },
      nextId,
    );
    await expect(port.change({ kind: "overrides", start: null })).resolves.toEqual({
      status: "changed",
      draftReady: true,
    });
    const card = await host.readCard();
    expect(card?.overrides).toEqual({ maxHardSessionsPerWeek: 1 });
    expect(card?.draft?.start).toBe(card?.startDefault);
  });

  it.each([
    ["adds a limit already set", { kind: "add-limit", rule: THURSDAY_OFF }],
    ["removes a limit not set", { kind: "remove-limit", rule: SHORT_SATURDAY }],
    ["moves the start before today", { kind: "overrides", start: "1998-09-01" }],
  ] as const)("rejects a change that %s and leaves the creation as it was", async (_, change) => {
    const { host, nextId, port } = await creationPort();
    const filled = await fillPlanCreation(
      host,
      { ...FITNESS_INPUTS, limits: { rules: [THURSDAY_OFF] } },
      nextId,
    );
    await expect(port.change(change)).resolves.toEqual({
      status: "rejected",
      reason: "invalid-input",
    });
    await expect(host.readCard()).resolves.toEqual(filled);
  });

  it("rejects a usual week change before there is a week to change", async () => {
    const { host, nextId, port } = await creationPort();
    const started = await setPlanCreationInputs(
      host,
      await startPlanCreation(host, nextId()),
      { goal: FITNESS_GOAL },
      nextId,
    );
    expect(started.week).toMatchObject({ value: null, prefill: null });
    await expect(port.change({ kind: "week", weeklyHoursLimit: 6 })).resolves.toEqual({
      status: "rejected",
      reason: "invalid-input",
    });
    await expect(host.readCard()).resolves.toEqual(started);
  });
});
