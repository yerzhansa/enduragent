import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ResolvedModelProfile, UsageEvent } from "@enduragent/coach-contract";
import type { UsageLedgerLine, UsagePort } from "@enduragent/engine";
import { afterEach, describe, expect, it } from "vitest";
import type { UsageEventRequest } from "../src/usage-events/client.js";
import { createDesktopDaemonUsage, createDesktopUsageEvents } from "../src/usage-events/desktop.js";
import {
  readDesktopUsageEventsState,
  writeDesktopUsageEventsState,
} from "../src/usage-events/desktop-state.js";
import { continuousIntegrationVariable } from "../src/usage-events/gate.js";
import {
  usagePortWithTurnRecorder,
  withUsageTurnRecorder,
} from "../src/usage-events/turn-recorder.js";

const LOOPBACK = "http://127.0.0.1:43210/v1/events";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function home(): string {
  const root = mkdtempSync(join(tmpdir(), "usage-desktop-turns-"));
  roots.push(root);
  return root;
}

function wire() {
  const sent: Array<Record<string, unknown>> = [];
  const request: UsageEventRequest = async (_url, init) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return { status: 202 };
  };
  return { sent, request };
}

const CHAT: ResolvedModelProfile = {
  kind: "catalog",
  catalogRevision: 1,
  provider: "anthropic",
  model: "claude-sonnet-4-5",
  compatibilityProfile: "openai-ai-sdk-v1",
  contextWindowTokens: 200_000,
  imageInput: "supported",
  pricing: { kind: "unknown" },
};

function turnLine(): UsageLedgerLine {
  return {
    ts: 904_363_200_000,
    kind: "turn",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    durationMs: 2_000,
    outcome: "ok",
    inputTokens: 10,
    outputTokens: 5,
    stopReason: "synthetic stop reason",
    templateHash: "fixture-template",
  };
}

function ledger(): { readonly lines: UsageLedgerLine[]; readonly port: UsagePort } {
  const lines: UsageLedgerLine[] = [];
  return { lines, port: { append: (line) => void lines.push(line) } };
}

describe("desktop usage notice seen without an answer", () => {
  it("drops the held events and saves the notice as seen", async () => {
    const root = home();
    const { sent, request } = wire();
    const events = createDesktopUsageEvents({
      homeRoot: root,
      appVersion: "0.6.0",
      platform: "darwin",
      env: {},
      endpoint: LOOPBACK,
      request,
    });
    events.record({ name: "app_opened" });
    events.record({ name: "page_opened", properties: { page: "chat" } });
    expect(events.stats().buffered).toBe(2);

    expect(events.markNoticeSeen()).toMatchObject({ consent: "granted", noticeAcknowledged: true });
    await events.settled();
    expect(sent).toEqual([]);
    expect(readDesktopUsageEventsState(root).state).toEqual({
      sharing: true,
      noticeAcknowledged: true,
    });

    events.record({ name: "page_opened", properties: { page: "settings" } });
    await events.settled();
    expect(sent.map((body) => body.event)).toEqual(["page_opened"]);
    events.close();
  });
});

describe("desktop daemon usage", () => {
  it("drops events while the notice is unanswered and never sends them later", async () => {
    const root = home();
    const { sent, request } = wire();
    const daemon = createDesktopDaemonUsage({
      homeRoot: root,
      appVersion: "0.6.0",
      platform: "darwin",
      env: { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK },
      request,
    });
    daemon.record({ name: "message_sent" });
    writeDesktopUsageEventsState(root, { sharing: true, noticeAcknowledged: true });
    daemon.record({ name: "plan_created" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.map((body) => body.event)).toEqual(["plan_created"]);
    expect(sent[0]).toMatchObject({ surface: "desktop", os: "macos", app_version: "0.6.0" });

    writeDesktopUsageEventsState(root, { sharing: false, noticeAcknowledged: true });
    daemon.record({ name: "message_sent" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toHaveLength(1);
    daemon.close();
  });

  it("stays silent without a loopback or official endpoint and when a variable turns it off", async () => {
    const root = home();
    writeDesktopUsageEventsState(root, { sharing: true, noticeAcknowledged: true });
    for (const env of [
      {},
      { ENDURAGENT_USAGE_EVENTS_ENDPOINT: "https://example.invalid/v1/events" },
      { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK, DO_NOT_TRACK: "1" },
      { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK, ENDURAGENT_TELEMETRY: "0" },
      { ENDURAGENT_USAGE_EVENTS_ENDPOINT: LOOPBACK, CI: "true" },
    ]) {
      const { sent, request } = wire();
      const daemon = createDesktopDaemonUsage({
        homeRoot: root,
        appVersion: "0.6.0",
        platform: "darwin",
        env,
        request,
      });
      daemon.record({ name: "message_sent" });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect({ env, sent }).toEqual({ env, sent: [] });
      daemon.close();
    }
  });
});

describe("per-turn usage recorder", () => {
  it("records a finished reply only for the surface whose call started the turn", async () => {
    const desktop: UsageEvent[] = [];
    const telegram: UsageEvent[] = [];
    const { lines, port } = ledger();
    const usage = usagePortWithTurnRecorder(port, CHAT);
    const engine = {
      async turn(): Promise<string> {
        await Promise.resolve();
        usage.append(turnLine());
        return "done";
      },
      label: "engine",
    };
    const fromDesktop = withUsageTurnRecorder(engine, { record: (event) => desktop.push(event) });
    const fromTelegram = withUsageTurnRecorder(engine, {
      record: (event) => telegram.push(event),
    });

    await expect(fromDesktop.turn()).resolves.toBe("done");
    await fromTelegram.turn();
    await engine.turn();
    expect(fromDesktop.label).toBe("engine");

    expect(lines).toHaveLength(3);
    expect(desktop).toEqual([
      {
        name: "coach_reply_finished",
        properties: {
          provider: "anthropic",
          model: "claude-sonnet-4-5",
          input_tokens: 10,
          output_tokens: 5,
          duration_ms: 2_000,
          outcome: "completed",
        },
      },
    ]);
    expect(telegram).toHaveLength(1);
    expect(JSON.stringify([...desktop, ...telegram])).not.toContain("synthetic stop reason");
  });
});

describe("continuous integration variable", () => {
  it("names the first CI variable that is set, ignoring empty and false values", () => {
    expect(continuousIntegrationVariable({})).toBeUndefined();
    expect(continuousIntegrationVariable({ CI: "", GITHUB_ACTIONS: "false" })).toBeUndefined();
    expect(continuousIntegrationVariable({ CI: "0", BUILDKITE: "true" })).toBe("BUILDKITE");
    expect(continuousIntegrationVariable({ CI: "true", GITHUB_ACTIONS: "true" })).toBe("CI");
  });
});
