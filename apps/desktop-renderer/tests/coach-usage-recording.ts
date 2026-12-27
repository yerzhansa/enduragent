import { buildUsageEventBody } from "@enduragent/coach-contract";
import { expect } from "vitest";
import { bindUsageRecorder } from "../src/usage-events/record";
import type { RendererUsageEvent } from "../src/usage-events/types";

const INSTALL = {
  installId: "0".repeat(64),
  surface: "desktop",
  appVersion: "1.0.0",
  os: "macos",
} as const;

export function recordCoachUsage() {
  const events: RendererUsageEvent[] = [];
  const recorder = { record: (event: RendererUsageEvent) => void events.push(event) };
  bindUsageRecorder(recorder);
  return {
    events,
    recorder,
    named: (name: RendererUsageEvent["name"]) => events.filter((event) => event.name === name),
    stop: (secrets: readonly string[] = []) => {
      bindUsageRecorder(null);
      const sent = JSON.stringify(events);
      for (const secret of secrets) expect(sent).not.toContain(secret);
      for (const event of events)
        expect(buildUsageEventBody(INSTALL, event), event.name).toBeDefined();
    },
  };
}
