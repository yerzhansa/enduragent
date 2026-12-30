import { afterEach, describe, expect, it, vi } from "vitest";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import {
  APP_STATE_RECHECK_MS,
  APP_STATE_SETTLE_MS,
  appStateOf,
  appStateReads,
  followAppState,
  type AppStateReads,
} from "../src/usage-events/followers/app-state";
import type { DesktopUpdateState } from "../src/update/controller";
import type { RendererUsageEvent, UsageEventsView } from "../src/usage-events/types";

const START = useEnduragentStore.getState();
const SHARING: UsageEventsView = { canSend: true, sharing: true, lock: null, checkInOffBy: null };

function loaded(
  active: { provider: string; model: string; kind: string } | null,
  intervals = true,
) {
  return {
    ...READY_ONBOARDING,
    readiness: { provider: active !== null, trainingData: intervals },
    configuration: active === null ? null : { active },
    wizard: {
      ...READY_ONBOARDING.wizard,
      credentialStatus: {
        ...READY_ONBOARDING.wizard.credentialStatus,
        "intervals-icu": intervals ? "configured" : "missing",
      },
    },
  } as never;
}

function settle(
  active: { provider: string; model: string; kind: string } | null = {
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    kind: "listed",
  },
): void {
  useEnduragentStore.setState({
    onboarding: loaded(active),
    onboardingStartupSettled: true,
    usage: { ...START.usage, view: SHARING },
  });
}

function clock(start = new Date(2026, 11, 27, 9).getTime()) {
  let now = start;
  const waits: Array<{ run: () => void; at: number; live: boolean }> = [];
  const repeats: Array<{ run: () => void; live: boolean }> = [];
  return {
    port: {
      now: () => now,
      later(run: () => void, ms: number) {
        const wait = { run, at: now + ms, live: true };
        waits.push(wait);
        return () => {
          wait.live = false;
        };
      },
      every(run: () => void) {
        const repeat = { run, live: true };
        repeats.push(repeat);
        return () => {
          repeat.live = false;
        };
      },
    },
    waiting: () => waits.filter((wait) => wait.live).length,
    async advance(ms: number) {
      now += ms;
      for (const wait of waits.splice(0)) {
        if (!wait.live) continue;
        if (wait.at <= now) wait.run();
        else waits.push(wait);
      }
      for (const repeat of repeats) if (repeat.live) repeat.run();
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    },
  };
}

const READS: AppStateReads = {
  weekDelivery: async () => "approve-each-week",
  startAtLogin: async () => true,
  hasRides: async () => false,
};

afterEach(() => {
  useEnduragentStore.setState(START, true);
});

describe("app state facts", () => {
  it("has nothing to say before the setup state is known", () => {
    expect(appStateOf(useEnduragentStore.getState())).toBeUndefined();
    useEnduragentStore.setState({ onboarding: loaded(null) });
    expect(appStateOf(useEnduragentStore.getState())).toBeUndefined();
  });

  it("names the AI lane, model and connections, and leaves out what has not loaded", () => {
    settle();
    expect(appStateOf(useEnduragentStore.getState())).toEqual({
      ai_lane: "api-key",
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      intervals: "connected",
      language: "en",
      appearance: START.appearance,
      palette: START.paletteId,
    });
  });

  it("never sends a model name the athlete typed", () => {
    settle({ provider: "openrouter", model: "my-team/private-finetune", kind: "custom" });
    expect(appStateOf(useEnduragentStore.getState())).toMatchObject({
      ai_lane: "openrouter",
      provider: "openrouter",
      model: "custom",
    });
  });

  it("reports no AI lane and the loaded Plan, units, spend cap and update facts", () => {
    useEnduragentStore.setState({
      onboarding: loaded(null, false),
      onboardingStartupSettled: true,
      planSurface: { status: "ready", value: { status: "no-plan" } } as never,
      settings: {
        ...START.settings,
        units: { status: "ready", value: "imperial", source: "athlete" },
        spend: { ...START.settings.spend, summary: { capMode: "enforce" } as never },
        update: { state: { status: "disabled" }, pendingAction: "none" },
      },
    });
    expect(appStateOf(useEnduragentStore.getState())).toEqual({
      ai_lane: "none",
      intervals: "not-connected",
      has_plan: "no",
      language: "en",
      units: "imperial",
      appearance: START.appearance,
      palette: START.paletteId,
      spend_cap: "enforce",
      updates: "off",
    });
  });

  it("reports updates as off for a Store install", () => {
    settle();
    useEnduragentStore.setState({
      settings: {
        ...START.settings,
        update: { state: { status: "store-managed" }, pendingAction: "none" },
      },
    });
    expect(appStateOf(useEnduragentStore.getState())).toMatchObject({ updates: "off" });
  });

  const EVERY_UPDATE_STATE: Readonly<
    Record<DesktopUpdateState["status"], readonly [DesktopUpdateState, "on" | "off"]>
  > = {
    disabled: [{ status: "disabled" }, "off"],
    "store-managed": [{ status: "store-managed" }, "off"],
    idle: [{ status: "idle" }, "on"],
    checking: [{ status: "checking" }, "on"],
    current: [{ status: "current" }, "on"],
    available: [{ status: "available", notice: "not-installed" }, "on"],
    "asking-store": [{ status: "asking-store" }, "on"],
    "asking-permission": [{ status: "asking-permission" }, "on"],
    downloading: [{ status: "downloading", afterClick: true }, "on"],
    preparing: [{ status: "preparing", version: "0.18.0" }, "on"],
    downloaded: [{ status: "downloaded" }, "on"],
    "asking-restart": [{ status: "asking-restart" }, "on"],
    installing: [{ status: "installing", installCall: "window" }, "on"],
    "restart-required": [{ status: "restart-required", stage: "check" }, "on"],
    failed: [{ status: "failed", stage: "install" }, "on"],
  };

  it.each(Object.values(EVERY_UPDATE_STATE))(
    "with %j says that updates are %s",
    (state, updates) => {
      settle();
      useEnduragentStore.setState({
        settings: { ...START.settings, update: { state, pendingAction: "none" } },
      });
      expect(appStateOf(useEnduragentStore.getState())).toMatchObject({ updates });
    },
  );
});

describe("app state follower", () => {
  it("waits for the app to settle, then sends once with the facts it had to read", async () => {
    const recorded: RendererUsageEvent[] = [];
    const time = clock();
    const stop = followAppState(
      useEnduragentStore,
      { record: (event) => recorded.push(event) },
      READS,
      time.port,
    );
    expect(time.waiting()).toBe(0);
    settle();
    expect(time.waiting()).toBe(1);
    useEnduragentStore.setState({ activeView: "calendar" });
    expect(time.waiting()).toBe(1);
    await time.advance(APP_STATE_SETTLE_MS - 1);
    expect(recorded).toEqual([]);
    await time.advance(1);
    expect(recorded).toEqual([
      {
        name: "app_state",
        properties: {
          ai_lane: "api-key",
          provider: "anthropic",
          model: "claude-sonnet-4-5",
          intervals: "connected",
          language: "en",
          appearance: START.appearance,
          palette: START.paletteId,
          week_delivery: "approve-each-week",
          start_at_login: "yes",
          has_rides: "no",
        },
      },
    ]);
    useEnduragentStore.setState({ activeView: "settings" });
    await time.advance(APP_STATE_RECHECK_MS);
    expect(recorded).toHaveLength(1);
    stop();
  });

  it("sends again on the next local day while the app stays open", async () => {
    const recorded: RendererUsageEvent[] = [];
    const time = clock(new Date(2026, 11, 27, 23, 30).getTime());
    settle();
    const stop = followAppState(
      useEnduragentStore,
      { record: (event) => recorded.push(event) },
      READS,
      time.port,
    );
    await time.advance(APP_STATE_SETTLE_MS);
    expect(recorded).toHaveLength(1);
    await time.advance(APP_STATE_RECHECK_MS);
    await time.advance(APP_STATE_SETTLE_MS);
    expect(recorded).toHaveLength(2);
    stop();
  });

  it("reads and sends nothing while sharing is off, and still sends when a read fails", async () => {
    const recorded: RendererUsageEvent[] = [];
    const time = clock();
    const hasRides = vi.fn(async (): Promise<boolean | undefined> => {
      throw new Error("coach unavailable");
    });
    settle();
    useEnduragentStore.setState({
      usage: { ...START.usage, view: { ...SHARING, sharing: false } },
    });
    const stop = followAppState(
      useEnduragentStore,
      { record: (event) => recorded.push(event) },
      { ...READS, hasRides },
      time.port,
    );
    await time.advance(APP_STATE_SETTLE_MS);
    expect(hasRides).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);

    useEnduragentStore.setState({ usage: { ...START.usage, view: SHARING } });
    await time.advance(APP_STATE_SETTLE_MS);
    expect(hasRides).toHaveBeenCalledOnce();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ properties: { start_at_login: "yes" } });
    expect(Object.keys(recorded[0]?.properties ?? {})).not.toContain("has_rides");
    stop();
  });

  it("stops when disposed", async () => {
    const recorded: RendererUsageEvent[] = [];
    const time = clock();
    settle();
    const stop = followAppState(
      useEnduragentStore,
      { record: (event) => recorded.push(event) },
      READS,
      time.port,
    );
    stop();
    expect(time.waiting()).toBe(0);
    await time.advance(APP_STATE_SETTLE_MS);
    expect(recorded).toEqual([]);
  });
});

describe("app state reads", () => {
  it("asks the coach and the app, and treats any other answer as unknown", async () => {
    const call = vi.fn(async (_method: string, params: { action: string }) =>
      params.action === "read-settings"
        ? { status: "settings", weekDelivery: "send-each-week" }
        : { status: "rides", rides: [{}] },
    );
    const reads = appStateReads(
      { getClient: async () => ({ call }) as never },
      {
        readStartAtLogin: async () => ({ kind: "known", enabled: false }),
      },
    );
    expect(await reads.weekDelivery()).toBe("send-each-week");
    expect(await reads.hasRides()).toBe(true);
    expect(await reads.startAtLogin()).toBe(false);
    expect(call.mock.calls.map(([method, params]) => [method, params.action])).toEqual([
      ["plan.calendar", "read-settings"],
      ["plan.calendar", "rides"],
    ]);

    const refused = appStateReads(
      { getClient: async () => ({ call: async () => ({ status: "refused" }) }) as never },
      { readStartAtLogin: async () => ({ kind: "unavailable" }) },
    );
    expect(await refused.weekDelivery()).toBeUndefined();
    expect(await refused.hasRides()).toBeUndefined();
    expect(await refused.startAtLogin()).toBeUndefined();
  });
});
