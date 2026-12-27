import { UsageEventPropertySchemas, type SpendSummary } from "@enduragent/coach-contract";
import { PALETTES } from "@enduragent/ui";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALENDAR_SETTINGS_START } from "../src/calendar/settings-controller";
import { createConversationHistoryController } from "../src/settings/conversation-history-controller";
import { credentialSettingsBridge } from "../src/settings/credential-bridge";
import type { CredentialSettingsState } from "../src/settings/credential-controller";
import {
  createTelegramSettingsController,
  type TelegramAllowedSendersMutationResult,
  type TelegramControlStatus,
  type TelegramMutationResult,
  type TelegramSettingsBridge,
  type TelegramSettingsState,
  type TelegramSettingsView,
} from "../src/settings/telegram-controller";
import { CONVERSATION_HISTORY_START } from "../src/state/conversation-history-slice";
import { EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import { ActionRow } from "../src/ui/kit-next/card-rows";
import { TimelineStatus } from "../src/ui/kit-next/timeline";
import { DayToggles } from "../src/ui/kit/DayToggles";
import { MonthGrid } from "../src/ui/kit/MonthGrid";
import { RadioRow } from "../src/ui/kit/RadioRow";
import { RemovableChip } from "../src/ui/kit/RemovableChip";
import { SegmentedPill } from "../src/ui/kit/SegmentedPill";
import { Stepper } from "../src/ui/kit/Stepper";
import { ApplicationSection } from "../src/ui/settings/ApplicationSection";
import { PrivacySection } from "../src/ui/settings/PrivacySection";
import { TelegramSection } from "../src/ui/settings/TelegramSection";
import { tapTelegramUsageEvents, telegramNeedsAttention } from "../src/usage-events/telegram-tap";
import { Sidebar } from "../src/ui/sidebar/Sidebar";
import { followControlUse } from "../src/usage-events/controls";
import { followSettingsUsageEvents } from "../src/usage-events/followers/settings";
import { bindUsageRecorder } from "../src/usage-events/record";
import { createSettingsTap } from "../src/usage-events/taps/settings";
import type { RendererUsageEvent, UsageEventsView } from "../src/usage-events/types";
import { startUsageEvents } from "../src/usage-events/wiring";
import { renderLocalized as render } from "./language-harness";

const CAP = 73.19;
const ZONE = "Pacific/Chatham";
const SENDER = 900_144_771;
const recorder = { record: (event: RendererUsageEvent) => void recorded.push(event) };
let recorded: RendererUsageEvent[] = [];

type Settings = typeof EMPTY_SETTINGS_SURFACE;

const errorAt = (where: string) => ({ name: "error_shown", properties: { where } });
const settingChanged = (setting: string, value?: string) => ({
  name: "setting_changed",
  properties: value === undefined ? { setting } : { setting, value },
});
const patch = (next: Partial<Settings>): void => useEnduragentStore.getState().patchSettings(next);

beforeEach(() => {
  recorded = [];
  useEnduragentStore.setState({
    activeView: "chat",
    appearance: "system",
    paletteId: "patrol",
    settings: {
      ...EMPTY_SETTINGS_SURFACE,
      language: { status: "ready", value: "en" },
      units: { status: "ready", value: "metric", source: "default" },
    },
    settingsPorts: null,
    calendarSettings: CALENDAR_SETTINGS_START,
    conversationHistory: CONVERSATION_HISTORY_START,
    usage: USAGE_SURFACE_START,
  });
  bindUsageRecorder(recorder);
});

afterEach(() => {
  bindUsageRecorder(null);
  vi.unstubAllGlobals();
  for (const event of recorded) {
    const schema = UsageEventPropertySchemas[event.name];
    expect(schema.safeParse(event.properties ?? {}).success, JSON.stringify(event)).toBe(true);
  }
  const sent = JSON.stringify(recorded);
  for (const secret of [String(CAP), "Chatham", String(SENDER), "synthetic_bot", "A1B2C3"])
    expect(sent).not.toContain(secret);
  useEnduragentStore.setState({
    activeView: "chat",
    settings: EMPTY_SETTINGS_SURFACE,
    settingsPorts: null,
    calendarSettings: CALENDAR_SETTINGS_START,
    conversationHistory: CONVERSATION_HISTORY_START,
    usage: USAGE_SURFACE_START,
  });
});

describe("changed settings", () => {
  let stop: () => void;
  beforeEach(() => {
    stop = followSettingsUsageEvents(useEnduragentStore, recorder);
  });
  afterEach(() => stop());

  it("records a language and units only once a different value is saved", () => {
    patch({ language: { status: "saving", value: "en" } });
    expect(recorded).toEqual([]);
    patch({ language: { status: "ready", value: "de" } });
    patch({ language: { status: "saving", value: "de" } });
    patch({ language: { status: "ready", value: null } });
    patch({ units: { status: "saving", value: "metric", source: "default" } });
    patch({ units: { status: "ready", value: "imperial", source: "athlete" } });
    expect(recorded).toEqual([
      settingChanged("language", "de"),
      settingChanged("language", "automatic"),
      settingChanged("units", "imperial"),
    ]);
  });

  it("records nothing for a reread, the same choice again, or a failed save", () => {
    patch({ language: { status: "ready", value: "fr" } });
    patch({ units: { status: "saving", value: "metric", source: "default" } });
    patch({ units: { status: "ready", value: "metric", source: "athlete" } });
    patch({ language: { status: "saving", value: "fr" } });
    patch({ language: { status: "unavailable", value: "fr" } });
    patch({ language: { status: "ready", value: "de" } });
    expect(recorded).toEqual([]);
  });

  it("records week delivery and start at login from the saved state, not from a failed one", () => {
    const set = (next: Partial<typeof CALENDAR_SETTINGS_START>): void =>
      useEnduragentStore.setState((state) => ({
        calendarSettings: { ...state.calendarSettings, ...next },
      }));
    set({
      weekDelivery: { kind: "ready", value: "approve-each-week" },
      startAtLogin: { kind: "ready", enabled: false },
    });
    set({ weekDelivery: { kind: "saving", value: "send-each-week" } });
    set({ weekDelivery: { kind: "ready", value: "approve-each-week" } });
    expect(recorded).toEqual([]);
    set({ weekDelivery: { kind: "saving", value: "send-each-week" } });
    set({ weekDelivery: { kind: "ready", value: "send-each-week" } });
    set({ startAtLogin: { kind: "saving", enabled: true } });
    set({ startAtLogin: { kind: "ready", enabled: true } });
    set({ startAtLogin: { kind: "ready", enabled: false } });
    expect(recorded).toEqual([
      settingChanged("week-delivery", "send-each-week"),
      settingChanged("start-at-login", "on"),
    ]);
  });

  it("records an appearance and a palette when they change", () => {
    useEnduragentStore.getState().setAppearance("dark");
    useEnduragentStore.getState().setAppearance("dark");
    for (const { id } of PALETTES) useEnduragentStore.getState().setPaletteId(id);
    expect(recorded).toEqual([
      settingChanged("appearance", "dark"),
      ...PALETTES.filter(({ id }) => id !== "patrol").map(({ id }) =>
        settingChanged("palette", id),
      ),
    ]);
  });

  it("names the spend setting that changed and never the amount", () => {
    const spend = (
      kind: "idle" | "saving" | "error",
      dailyCapUsd: number,
      capMode: "warn" | "enforce",
    ): void => {
      const current = useEnduragentStore.getState().settings.spend;
      patch({
        spend: {
          ...current,
          status: "ready",
          summary: { dailyCapUsd, capMode } as SpendSummary,
          capOperation: kind === "error" ? { kind, reason: "request-failed" } : { kind },
        },
      });
    };
    spend("idle", 5, "warn");
    spend("idle", 6, "warn");
    expect(recorded).toEqual([]);
    spend("saving", 6, "warn");
    spend("saving", 6, "enforce");
    spend("idle", 6, "enforce");
    expect(recorded).toEqual([settingChanged("spend-cap-mode", "enforce")]);
    spend("saving", 6, "enforce");
    spend("error", 6, "enforce");
    expect(recorded).toHaveLength(1);
    spend("saving", CAP, "enforce");
    spend("idle", CAP, "enforce");
    expect(recorded.slice(1)).toEqual([settingChanged("spend-cap")]);
  });

  it("records sharing only when it is turned on", () => {
    const share = (sharing: boolean): void => {
      const view: UsageEventsView = { canSend: true, sharing, lock: null, checkInOffBy: null };
      useEnduragentStore.getState().setUsage({ view, busy: false });
    };
    share(true);
    share(false);
    expect(recorded).toEqual([]);
    share(true);
    expect(recorded).toEqual([{ name: "usage_sharing_turned_on" }]);
  });

  it("sends the turned on event through the app's own wiring after main has changed it", async () => {
    const calls: unknown[] = [];
    const off: UsageEventsView = { canSend: true, sharing: false, lock: null, checkInOffBy: null };
    const usage = startUsageEvents(useEnduragentStore, {
      readUsageEvents: async () => off,
      changeUsageEvents: async (change) => {
        calls.push(change);
        return { ...off, sharing: true };
      },
      recordUsageEvent: async (event) => {
        calls.push(event);
      },
    });
    await vi.waitFor(() => expect(useEnduragentStore.getState().usage.view).toEqual(off));
    calls.length = 0;
    useEnduragentStore.getState().usageActions?.setSharing(true);
    await vi.waitFor(() =>
      expect(calls).toEqual([
        { kind: "sharing", sharing: true },
        { name: "usage_sharing_turned_on" },
      ]),
    );
    usage.dispose();
  });

  it("records the timezone setting without the zone, and only when it was applied", () => {
    const tap = createSettingsTap(recorder);
    const session = { timezone: ZONE };
    const applied = { status: "applied", applied: { llm: false, intervals: false, session: true } };
    tap("configureRuntime", { session }, { status: "rejected" });
    tap(
      "configureRuntime",
      { session },
      { status: "fulfilled", result: { status: "refused", reason: "credential-required" } },
    );
    tap("configureRuntime", { intervals: {} }, { status: "fulfilled", result: applied });
    tap("getRuntimeConfig", {}, { status: "fulfilled", result: applied });
    expect(recorded).toEqual([]);
    tap("configureRuntime", { session }, { status: "fulfilled", result: applied });
    expect(recorded).toEqual([settingChanged("timezone")]);
  });
});

const CREDENTIALS = {
  status: "ready",
  entries: [],
  providerStatuses: [],
  confirmation: null,
  announcement: "",
  recovery: { state: "ready", unverifiedEnvelopes: 0 },
  repairCredential: null,
  recoveryAvailable: false,
  focus: null,
} as const satisfies CredentialSettingsState;

const TELEGRAM_OFF = {
  channel: { desiredState: "disabled", state: "disabled" },
  bot: { state: "unconfigured" },
  pairing: { state: "unpaired" },
  credentialConfigured: false,
  gapWarning: { state: "clear" },
} as const satisfies TelegramControlStatus;

const TELEGRAM_ON = {
  ...TELEGRAM_OFF,
  channel: { desiredState: "enabled", state: "online" },
  bot: { state: "ready", username: "synthetic_bot" },
  pairing: { state: "paired" },
  credentialConfigured: true,
} as const satisfies TelegramControlStatus;

function telegramReady(
  telegram: TelegramControlStatus,
  tone: "error" | "warning" | "success" | null = null,
): TelegramSettingsState {
  return {
    status: "ready",
    telegram,
    allowedSenders: null,
    senderLoadFailed: false,
    announcement: "",
    healthAnnouncement: "",
    feedback: tone === null ? null : { tone, message: "Synthetic" },
  };
}

describe("shown errors", () => {
  let stop: () => void;
  beforeEach(() => {
    stop = followSettingsUsageEvents(useEnduragentStore, recorder);
  });
  afterEach(() => stop());

  const open = (): void => useEnduragentStore.setState({ activeView: "settings" });

  it("records an error once it can be seen, once while it stays, and again when it returns", () => {
    const spend = (status: "ready" | "unavailable"): void =>
      patch({ spend: { ...useEnduragentStore.getState().settings.spend, status } });
    spend("unavailable");
    expect(recorded).toEqual([]);
    open();
    spend("unavailable");
    expect(recorded).toEqual([errorAt("settings.spend-failed")]);
    spend("ready");
    spend("unavailable");
    expect(recorded).toEqual([errorAt("settings.spend-failed"), errorAt("settings.spend-failed")]);
  });

  it.each<[string, () => void]>([
    [
      "settings.coach-failed",
      () =>
        patch({ coach: { status: "error", kind: "load", reason: "configuration-unavailable" } }),
    ],
    [
      "settings.conversation-failed",
      () =>
        patch({ conversation: { status: "error", kind: "load", reason: "runtime-unavailable" } }),
    ],
    [
      "settings.conversation-failed",
      () =>
        useEnduragentStore.setState({
          conversationHistory: {
            ...CONVERSATION_HISTORY_START,
            summary: { status: "unavailable" },
          },
        }),
    ],
    [
      "settings.spend-failed",
      () =>
        patch({
          spend: {
            ...EMPTY_SETTINGS_SURFACE.spend,
            capOperation: { kind: "error", reason: "request-failed" },
          },
        }),
    ],
    [
      "settings.credentials-failed",
      () => patch({ credentials: { ...CREDENTIALS, recovery: { state: "locked" } } }),
    ],
    [
      "settings.credentials-failed",
      () =>
        patch({
          credentials: { ...CREDENTIALS, recovery: { state: "ready", unverifiedEnvelopes: 1 } },
        }),
    ],
    [
      "settings.credentials-failed",
      () => patch({ credentials: { ...CREDENTIALS, repairCredential: "anthropic" } }),
    ],
    [
      "settings.credentials-failed",
      () =>
        patch({
          credentials: { ...CREDENTIALS, status: "error", kind: "delete", reason: "not-found" },
        }),
    ],
    [
      "settings.telegram-attention",
      () =>
        patch({
          telegram: telegramReady({
            ...TELEGRAM_ON,
            channel: { desiredState: "enabled", state: "conflict" },
          }),
        }),
    ],
    ["settings.telegram-attention", () => patch({ telegram: telegramReady(TELEGRAM_ON, "error") })],
    [
      "settings.telegram-attention",
      () =>
        patch({
          telegram: telegramReady({
            ...TELEGRAM_ON,
            pairing: { state: "failed", errorCode: "telegram-pairing-refused" },
          }),
        }),
    ],
    [
      "settings.preferences-failed",
      () => patch({ language: { status: "unavailable", value: "en" } }),
    ],
    [
      "settings.preferences-failed",
      () => patch({ units: { status: "unavailable", value: "metric", source: "default" } }),
    ],
    [
      "settings.preferences-failed",
      () =>
        useEnduragentStore.setState({
          calendarSettings: { ...CALENDAR_SETTINGS_START, weekDelivery: { kind: "unavailable" } },
        }),
    ],
  ])("records %s", (where, fail) => {
    open();
    patch({ credentials: CREDENTIALS, telegram: telegramReady(TELEGRAM_ON, "success") });
    expect(recorded).toEqual([]);
    fail();
    expect(recorded).toEqual([errorAt(where)]);
  });

  it("records a refused removal of all credentials, not a finished or canceled one", () => {
    open();
    const removing = { ...CREDENTIALS, status: "deleting", confirmation: "all" } as const;
    patch({ credentials: removing });
    patch({ credentials: { ...CREDENTIALS, status: "deleted" } });
    patch({ credentials: { ...CREDENTIALS, status: "confirming", confirmation: "all" } });
    patch({ credentials: CREDENTIALS });
    expect(recorded).toEqual([]);
    patch({ credentials: removing });
    patch({ credentials: CREDENTIALS });
    expect(recorded).toEqual([errorAt("settings.credentials-failed")]);
  });

  it("records one error when a single change shows it in two ways", () => {
    open();
    patch({
      credentials: { ...CREDENTIALS, status: "deleting", confirmation: "all" },
      telegram: telegramReady(TELEGRAM_ON),
    });
    patch({ credentials: { ...CREDENTIALS, recovery: { state: "locked" } } });
    expect(recorded).toEqual([errorAt("settings.credentials-failed")]);
    const conflict = { desiredState: "enabled", state: "conflict" } as const;
    patch({ telegram: telegramReady({ ...TELEGRAM_ON, channel: conflict }, "error") });
    expect(recorded.slice(1)).toEqual([errorAt("settings.telegram-attention")]);
  });

  it("records every failed history delete, and none that was refused", () => {
    open();
    const finish = (result: "failed" | "reply-running" | "deleted"): void => {
      useEnduragentStore.setState({
        conversationHistory: { ...CONVERSATION_HISTORY_START, deleting: true },
      });
      useEnduragentStore.setState({
        conversationHistory: { ...CONVERSATION_HISTORY_START, result },
      });
    };
    finish("reply-running");
    finish("deleted");
    expect(recorded).toEqual([]);
    finish("failed");
    finish("failed");
    expect(recorded).toEqual([
      errorAt("settings.conversation-failed"),
      errorAt("settings.conversation-failed"),
    ]);
  });

  it("agrees with the Telegram section about when attention is shown", () => {
    const channels = [
      "disabled",
      "waiting-for-credential",
      "starting",
      "suspended",
      "online",
      "offline-retrying",
      "conflict",
      "invalid-token",
      "transfer-required",
      "failed",
    ] as const;
    for (const state of channels) {
      for (const credentialConfigured of [true, false]) {
        for (const bot of [TELEGRAM_ON.bot, TELEGRAM_OFF.bot]) {
          const telegram: TelegramControlStatus = {
            ...TELEGRAM_OFF,
            channel: { desiredState: "enabled", state },
            credentialConfigured,
            bot,
          };
          patch({ telegram: telegramReady(telegram) });
          const view = render(<TelegramSection />);
          expect(
            screen.queryAllByRole("alert").length > 0,
            JSON.stringify([state, credentialConfigured, bot.state]),
          ).toBe(telegramNeedsAttention(telegram));
          view.unmount();
        }
      }
    }
  });
});

describe("removed credentials and history", () => {
  it("records which kind of credential was removed, and nothing when it was not", async () => {
    const deleteCredential = vi.fn(async (value: { credential: string }) => ({
      ...value,
      status: "deleted",
    }));
    const resetAllCredentials = vi.fn(async () => ({ status: "reset", keyCleanupPending: false }));
    const bridge = credentialSettingsBridge({
      deleteCredential,
      resetAllCredentials,
    } as unknown as EnduragentAuth);
    await bridge.deleteCredential({ credential: "anthropic" });
    await bridge.deleteCredential({ credential: "openai-codex" });
    await bridge.deleteCredential({ credential: "intervals-icu" });
    await bridge.resetAllCredentials();
    const removed = ["ai-key", "chatgpt", "intervals", "all"].map((credential) => ({
      name: "credential_removed",
      properties: { credential },
    }));
    expect(recorded).toEqual(removed);

    deleteCredential.mockResolvedValueOnce({ credential: "anthropic", status: "refused" });
    resetAllCredentials.mockRejectedValueOnce(new Error("synthetic"));
    await bridge.deleteCredential({ credential: "anthropic" });
    await expect(bridge.resetAllCredentials()).rejects.toThrow("synthetic");
    expect(recorded).toEqual(removed);
  });

  it("records the scope of deleted history, also when the refresh after it fails", async () => {
    const erase = vi.fn(async () => ({
      schemaVersion: 1 as const,
      status: "deleted" as const,
      deletedEntries: 2,
    }));
    const controller = createConversationHistoryController({
      read: async () => ({ schemaVersion: 1, messages: 0, firstLocalDay: null }),
      erase,
      afterErase: async () => Promise.reject(new Error("synthetic")),
      publish: () => undefined,
      shown: () => true,
    });
    await controller.erase("older-than-90-days");
    await controller.erase("older-than-1-year");
    await controller.erase("everything");
    erase.mockRejectedValueOnce(new Error("synthetic"));
    await controller.erase("everything");
    controller.dispose();
    expect(recorded).toEqual(
      ["90-days", "1-year", "everything"].map((scope) => ({
        name: "history_deleted",
        properties: { scope },
      })),
    );
  });
});

describe("Telegram changes", () => {
  function telegramHarness() {
    let handlers!: Parameters<TelegramSettingsView["bind"]>[0];
    const applied = (current: TelegramControlStatus): TelegramMutationResult => ({
      outcome: "applied",
      current,
    });
    const senders = vi.fn(async (): Promise<TelegramAllowedSendersMutationResult> => ({
      outcome: "applied",
      current: { senders: [] },
    }));
    const bridge = {
      enable: vi.fn(async () => applied(TELEGRAM_ON)),
      disable: vi.fn(async () => applied(TELEGRAM_ON)),
      reconcile: vi.fn(async () => applied(TELEGRAM_ON)),
      beginPairing: vi.fn(async () =>
        applied({
          ...TELEGRAM_ON,
          pairing: {
            state: "awaiting-code",
            code: "A1B2C3",
            expiresAt: "1998-07-06T12:01:00.000Z",
          },
        }),
      ),
      listAllowedSenders: vi.fn(async () => ({ senders: [] })),
      addAllowedSender: senders,
      removeAllowedSender: senders,
    };
    const release = vi.fn();
    const controller = createTelegramSettingsController({
      bridge: tapTelegramUsageEvents(bridge as unknown as TelegramSettingsBridge, recorder),
      beginMutation: () => release,
      view: {
        bind: (next) => {
          handlers = next;
        },
        close: () => undefined,
        render: () => undefined,
        dispose: () => undefined,
      },
    });
    const run = async (act: (on: typeof handlers) => void): Promise<void> => {
      const before = release.mock.calls.length;
      act(handlers);
      await vi.waitFor(() => expect(release.mock.calls.length).toBe(before + 1));
    };
    return { bridge, controller, senders, run };
  }

  it("records switching, pairing and allowed users once each is applied", async () => {
    const { controller, run } = telegramHarness();
    await run((on) => on.onDisable());
    await run((on) => on.onEnable());
    await run((on) => on.onReconcile());
    await run((on) => on.onBeginPairing());
    await run((on) => on.onAddSender(SENDER));
    await run((on) => on.onRemoveSender(SENDER));
    controller.dispose();
    expect(recorded).toEqual([
      { name: "telegram_switched", properties: { state: "off" } },
      { name: "telegram_switched", properties: { state: "on" } },
      { name: "telegram_pairing_started" },
      { name: "telegram_user_changed", properties: { change: "added" } },
      { name: "telegram_user_changed", properties: { change: "removed" } },
    ]);
  });

  it("records nothing when the change is refused or uncertain", async () => {
    const { bridge, controller, senders, run } = telegramHarness();
    bridge.enable.mockResolvedValueOnce({
      outcome: "refused",
      reason: "storage-failed",
      current: TELEGRAM_ON,
    } as TelegramMutationResult);
    bridge.beginPairing.mockResolvedValueOnce({
      outcome: "uncertain",
      reason: "control-uncertain",
      current: TELEGRAM_ON,
    });
    bridge.disable.mockRejectedValueOnce(new Error("synthetic"));
    senders.mockResolvedValueOnce({ outcome: "refused", reason: "invalid-state" });
    await run((on) => on.onEnable());
    await run((on) => on.onBeginPairing());
    await run((on) => on.onDisable());
    await run((on) => on.onAddSender(SENDER));
    controller.dispose();
    expect(recorded).toEqual([]);
  });
});

describe("buttons and links", () => {
  const updatePort = (activate: () => void) =>
    useEnduragentStore.setState({ settingsPorts: { update: { activate } } as never });
  const updateState = (state: Settings["update"]["state"]): void =>
    patch({ update: { state, pendingAction: "none" } });

  it("records a restart before it starts, from either button", async () => {
    const order: string[] = [];
    updatePort(() => order.push(`activated after ${recorded.length}`));
    updateState({ status: "downloaded", version: "0.17.0" });
    const settings = render(<ApplicationSection />);
    await userEvent.click(settings.container.querySelector("button")!);
    settings.unmount();
    render(<Sidebar />);
    await userEvent.click(document.querySelector("button.update-button")!);
    expect(recorded).toEqual(
      ["settings", "sidebar"].map((placement) => ({
        name: "update_restart_pressed",
        properties: { placement, to_version: "0.17.0" },
      })),
    );
    expect(order).toEqual(["activated after 1", "activated after 2"]);
  });

  it("records no restart when the same button checks for updates or tries again", async () => {
    const activate = vi.fn();
    updatePort(activate);
    updateState({ status: "current" });
    const { container } = render(<ApplicationSection />);
    await userEvent.click(container.querySelector("button")!);
    act(() => updateState({ status: "failed", stage: "check" }));
    await userEvent.click(container.querySelector("button")!);
    expect(activate).toHaveBeenCalledTimes(2);
    expect(recorded).toEqual([]);
  });

  it("records the page the note was opened from, and a send that failed", async () => {
    const submitAthleteFeedback = vi.fn(async () => ({ ok: false }));
    vi.stubGlobal("enduragentAuth", { submitAthleteFeedback });
    useEnduragentStore.setState({ activeView: "calendar" });
    render(<Sidebar />);
    await userEvent.click(screen.getByRole("button", { name: "Feedback" }));
    await userEvent.type(await screen.findByRole("textbox"), "Synthetic note");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("alert");
    expect(recorded).toEqual([
      { name: "feedback_opened", properties: { page: "calendar" } },
      errorAt("feedback.send-failed"),
    ]);
    expect(JSON.stringify(recorded)).not.toContain("Synthetic note");
  });

  it("records the privacy link by a fixed name", async () => {
    render(<PrivacySection />);
    const link = document.querySelector('[data-usage="settings.privacy.learn-more"]')!;
    link.addEventListener("click", (event) => event.preventDefault());
    await userEvent.click(link);
    expect(recorded).toEqual([
      { name: "external_link_opened", properties: { target: "privacy-page" } },
    ]);
  });

  it("gives each kit control a general id that a caller can replace", async () => {
    const none = (): void => undefined;
    const month = {
      year: 1998,
      month: 6,
      title: "Synthetic month",
      weekdayLabels: [],
      firstWeekday: 1,
      selected: null,
      isDisabled: () => false,
      dayLabel: (date: string) => date,
      onSelect: none,
      previousLabel: "Previous",
      nextLabel: "Next",
      canPrevious: true,
      canNext: true,
      onPrevious: none,
      onNext: none,
    };
    const step = {
      value: "1",
      decreaseLabel: "Less",
      increaseLabel: "More",
      canDecrease: true,
      canIncrease: true,
      onDecrease: none,
      onIncrease: none,
    };
    const days = { days: [{ value: 1, short: "D", long: "Day" }], selected: [], onToggle: none };
    const retry = { kind: "failed", label: "Failed", retryLabel: "Retry", onRetry: none } as const;
    const id = "settings.units.choose";
    const ids = (view: { readonly container: HTMLElement; unmount(): void }): string[] => {
      const found = [...view.container.querySelectorAll("button")].map(
        (button) => button.dataset.usage ?? "missing",
      );
      view.unmount();
      return [...new Set(found)];
    };
    expect(
      ids(
        render(
          <>
            <MonthGrid {...month} />
            <Stepper {...step} />
            <DayToggles {...days} />
            <RadioRow checked={false} label="Row" onSelect={none} />
            <RemovableChip removeLabel="Remove" onRemove={none}>
              Chip
            </RemovableChip>
            <SegmentedPill options={[{ value: "a", label: "A" }]} value="a" onChange={none} />
            <ActionRow actions={[{ id: "a", label: "Act", onClick: none }]} />
            <TimelineStatus state={retry} />
          </>,
        ),
      ),
    ).toEqual([
      "kit.month-grid.previous",
      "kit.month-grid.next",
      "kit.month-grid.day",
      "kit.stepper.decrease",
      "kit.stepper.increase",
      "kit.day-toggles.day",
      "kit.radio-row.select",
      "kit.chip.remove",
      "kit.segmented-pill.select",
      "kit.action-row.action",
      "kit.timeline.retry",
    ]);
    expect(
      ids(
        render(
          <>
            <MonthGrid {...month} usage={{ previous: id, next: id, day: id }} />
            <Stepper {...step} usage={{ decrease: id, increase: id }} />
            <DayToggles {...days} usage={id} />
            <RadioRow checked={false} label="Row" onSelect={none} usage={id} />
            <RemovableChip removeLabel="Remove" onRemove={none} usage={id}>
              Chip
            </RemovableChip>
            <SegmentedPill
              options={[{ value: "a", label: "A" }]}
              value="a"
              onChange={none}
              usage={id}
            />
            <ActionRow actions={[{ id: "a", label: "Act", onClick: none, usage: id }]} />
            <TimelineStatus state={{ ...retry, usage: id }} />
          </>,
        ),
      ),
    ).toEqual([id]);
  });

  it("reaches the click listener through the design system's button, dialog and select", async () => {
    const stop = followControlUse(document, recorder);
    vi.stubGlobal("enduragentAuth", {});
    render(<Sidebar />);
    await userEvent.click(screen.getByRole("button", { name: "Feedback" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    stop();
    expect(recorded.filter((event) => event.name === "control_used")).toEqual(
      ["feedback.form.open", "feedback.form.cancel"].map((control) => ({
        name: "control_used",
        properties: { control },
      })),
    );
  });
});
