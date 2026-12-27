import {
  usageEventModel,
  type PlanCalendarWeekDelivery,
  type UsageEventProperties,
} from "@enduragent/coach-contract";
import { reviewRange } from "../../activity-review/rides";
import { localDayOfTime, localTodayDateKey } from "../../calendar/dates";
import type { StartAtLoginReply } from "../../calendar/settings-controller";
import type { DesktopCoachClientProvider } from "../../coach-client";
import { resolvedLanguageTag } from "../../language";
import { laneForProvider } from "../../onboarding/lanes";
import type { EnduragentState, useEnduragentStore } from "../../state/store";
import { usageSharingActive } from "../../state/usage-slice";
import type { UsageEventRecorder } from "../types";

export type AppState = UsageEventProperties<"app_state">;

export const APP_STATE_SETTLE_MS = 15_000;
export const APP_STATE_RECHECK_MS = 30 * 60_000;

export interface AppStateReads {
  weekDelivery(): Promise<PlanCalendarWeekDelivery | undefined>;
  startAtLogin(): Promise<boolean | undefined>;
  hasRides(): Promise<boolean | undefined>;
}

function yesNo(value: boolean): "yes" | "no" {
  return value ? "yes" : "no";
}

export function appStateOf(state: EnduragentState): AppState | undefined {
  const surface = state.onboarding;
  if (
    !state.onboardingStartupSettled ||
    !surface.hasSuccessfulLoad ||
    surface.loading ||
    surface.loadUnavailable
  ) {
    return undefined;
  }
  const active = surface.readiness.provider ? (surface.configuration?.active ?? null) : null;
  const settings = state.settings;
  const telegram = "telegram" in settings.telegram ? settings.telegram.telegram : null;
  const units = settings.units;
  return {
    ai_lane: laneForProvider(active?.provider) ?? "none",
    ...(active === null
      ? {}
      : {
          provider: active.provider,
          model: usageEventModel(active.model, active.kind !== "custom"),
        }),
    intervals:
      surface.wizard.credentialStatus["intervals-icu"] === "configured"
        ? "connected"
        : "not-connected",
    ...(state.planSurface.status === "ready"
      ? { has_plan: yesNo(state.planSurface.value.status === "ready") }
      : {}),
    ...(telegram === null
      ? {}
      : { telegram: telegram.channel.desiredState === "enabled" ? "on" : "off" }),
    language: resolvedLanguageTag(state),
    ...(units.status === "ready" || units.status === "saving" ? { units: units.value } : {}),
    appearance: state.appearance,
    palette: state.paletteId,
    ...(settings.spend.summary === null ? {} : { spend_cap: settings.spend.summary.capMode }),
    ...(settings.update.pendingAction === "hydrating"
      ? {}
      : { updates: settings.update.state.status === "disabled" ? "off" : "on" }),
  };
}

export function appStateReads(
  clients: Pick<DesktopCoachClientProvider, "getClient">,
  bridge: { readStartAtLogin(): Promise<StartAtLoginReply> },
): AppStateReads {
  return {
    async weekDelivery() {
      const result = await (
        await clients.getClient()
      ).call("plan.calendar", { action: "read-settings" });
      return result.status === "settings" ? result.weekDelivery : undefined;
    },
    async startAtLogin() {
      const reply = await bridge.readStartAtLogin();
      return reply.kind === "known" ? reply.enabled : undefined;
    },
    async hasRides() {
      const result = await (
        await clients.getClient()
      ).call("plan.calendar", { action: "rides", ...reviewRange(localTodayDateKey()) });
      return result.status === "rides" ? result.rides.length > 0 : undefined;
    },
  };
}

async function settled<T>(read: () => Promise<T | undefined>): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

export function followAppState(
  store: typeof useEnduragentStore,
  recorder: UsageEventRecorder,
  reads: AppStateReads,
  clock: {
    readonly now: () => number;
    readonly later: (run: () => void, ms: number) => () => void;
    readonly every: (run: () => void, ms: number) => () => void;
  } = {
    now: Date.now,
    later(run, ms) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    every(run, ms) {
      const timer = setInterval(run, ms);
      return () => clearInterval(timer);
    },
  },
): () => void {
  let sentDay: string | undefined;
  let cancelWait: (() => void) | undefined;
  let reading = false;
  let stopped = false;

  const ready = (): AppState | undefined => {
    const state = store.getState();
    return usageSharingActive(state) ? appStateOf(state) : undefined;
  };

  const send = async (): Promise<void> => {
    cancelWait = undefined;
    if (stopped || ready() === undefined) return;
    const day = localDayOfTime(clock.now());
    reading = true;
    const [weekDelivery, startAtLogin, hasRides] = await Promise.all([
      settled(reads.weekDelivery),
      settled(reads.startAtLogin),
      settled(reads.hasRides),
    ]);
    reading = false;
    const facts = ready();
    if (stopped || facts === undefined) return;
    sentDay = day;
    recorder.record({
      name: "app_state",
      properties: {
        ...facts,
        ...(weekDelivery === undefined ? {} : { week_delivery: weekDelivery }),
        ...(startAtLogin === undefined ? {} : { start_at_login: yesNo(startAtLogin) }),
        ...(hasRides === undefined ? {} : { has_rides: yesNo(hasRides) }),
      },
    });
  };

  const consider = (): void => {
    if (stopped || reading || cancelWait !== undefined) return;
    if (sentDay === localDayOfTime(clock.now()) || ready() === undefined) return;
    cancelWait = clock.later(() => void send(), APP_STATE_SETTLE_MS);
  };

  consider();
  const unsubscribe = store.subscribe(consider);
  const stopRecheck = clock.every(consider, APP_STATE_RECHECK_MS);
  return () => {
    stopped = true;
    cancelWait?.();
    cancelWait = undefined;
    unsubscribe();
    stopRecheck();
  };
}
