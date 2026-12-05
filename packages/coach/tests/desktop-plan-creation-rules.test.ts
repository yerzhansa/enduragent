import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Memory } from "@enduragent/core";
import type { CoreDeps } from "@enduragent/engine/sport";
import { cyclingSport } from "@enduragent/sport-cycling";
import {
  LEGACY_PLAN_TOOL_NAMES,
  desktopSport,
  planCreationPort,
  withDesktopPlanCreation,
} from "../src/desktop-plan-creation-rules.js";
import { oneFtpCyclingSport } from "../src/one-ftp-coach.js";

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
      "- When asked for a plan, call start_plan_creation; Plan creation's questions build it, so never write one yourself",
    );
    expect(desktopSport.soul).not.toContain("before writing the plan");
    expect(desktopSport.skills["plan-creation"]).toContain(
      "call start_plan_creation and let its questions do the work",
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
    expect(promptText(cyclingSport)).toContain("build_plan_skeleton");
  });

  it("opens Plan creation through the same start as /plan, with a fresh command each time", async () => {
    const start = vi
      .fn()
      .mockResolvedValueOnce({ status: "started", outcome: "created", planCreation: {} })
      .mockResolvedValueOnce({ status: "rejected", reason: "command-conflict" });
    const ids = ["command-1", "command-2"];
    const port = planCreationPort({ "plan_creation.start": start }, () => ids.shift() ?? "none");
    await expect(port.open()).resolves.toEqual({ status: "opened", outcome: "created" });
    await expect(port.open()).resolves.toEqual({ status: "unavailable" });
    expect(start.mock.calls).toEqual([[{ commandId: "command-1" }], [{ commandId: "command-2" }]]);
  });
});
