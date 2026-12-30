import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import type { FreeCoachBridge } from "../src/free-coach/bridge";
import { startFreeCoach } from "../src/free-coach/wiring";
import { CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { USAGE_SURFACE_START } from "../src/state/usage-slice";
import type { RendererUsageEvent, UsageEventsView } from "../src/usage-events/types";
import { followUsageEvents } from "../src/usage-events/wiring";
import { READY_ONBOARDING } from "./onboarding-fixture";

const SHARING_ON: UsageEventsView = {
  canSend: true,
  sharing: true,
  lock: null,
  checkInOffBy: null,
};
const PLACEMENTS: readonly BuyCreditsPlacement[] = [
  "settings",
  "low_credits_notice",
  "exhausted_card",
];

const loaded = (provider: string | null, ready = provider !== null) =>
  ({
    ...READY_ONBOARDING,
    readiness: { provider: ready, trainingData: false },
    configuration: provider === null ? null : { active: { provider, model: "m" } },
  }) as never;

const bridge = (): FreeCoachBridge => ({
  freeCoachOffered: vi.fn(async () => true),
  freeCoachSignIn: vi.fn(async () => ({ status: "canceled" }) as const),
  freeCoachCancel: vi.fn(async () => true),
  freeCoachSignOut: vi.fn(async () => ({ status: "signed-out" }) as const),
  freeCoachDelete: vi.fn(async () => ({ status: "canceled" }) as const),
  freeCoachReadCatalog: vi.fn(async () => true),
});

describe("provider_connected with Free Coach", () => {
  const recorded: RendererUsageEvent[] = [];
  let stop: () => void = () => undefined;

  beforeEach(() => {
    recorded.length = 0;
    useEnduragentStore.setState({
      activeView: "chat",
      onboarding: loaded("anthropic"),
      onboardingStartupSettled: false,
      rideReview: RIDE_REVIEW_NONE,
    });
    stop = followUsageEvents(useEnduragentStore, { record: (event) => recorded.push(event) });
    useEnduragentStore.setState({ onboardingStartupSettled: true });
  });

  afterEach(() => {
    stop();
    useEnduragentStore.setState({
      onboarding: CLOSED_ONBOARDING,
      onboardingStartupSettled: false,
      usage: USAGE_SURFACE_START,
    });
  });

  const connections = () => recorded.filter((event) => event.name === "provider_connected");

  it("never fires it for enduragent-free, which main reports, also with no key after noCredits", () => {
    useEnduragentStore.setState({ onboarding: loaded("enduragent-free") });
    useEnduragentStore.setState({ onboarding: loaded("enduragent-free", false) });
    useEnduragentStore.setState({ onboarding: loaded("enduragent-free") });
    expect(connections()).toEqual([]);
  });

  it("still fires it for each of the four lanes, also right after Free Coach", () => {
    for (const provider of ["openrouter", "openai-codex", "claude-cli", "anthropic"]) {
      useEnduragentStore.setState({ onboarding: loaded("enduragent-free") });
      useEnduragentStore.setState({ onboarding: loaded(provider) });
    }
    expect(connections()).toEqual(
      ["openrouter", "openai-codex", "claude-cli", "anthropic"].map((provider) => ({
        name: "provider_connected",
        properties: { provider },
      })),
    );
  });
});

describe("buy_credits_clicked", () => {
  afterEach(() => {
    useEnduragentStore.setState({ usage: USAGE_SURFACE_START });
  });

  it("fires with each placement when usage data is on", () => {
    useEnduragentStore.setState({ usage: { view: SHARING_ON, busy: false } });
    const record = vi.fn<(event: RendererUsageEvent) => void>();
    const stop = startFreeCoach(useEnduragentStore, bridge(), { record });
    for (const placement of PLACEMENTS) {
      useEnduragentStore.getState().freeCoachActions?.buyCredits(placement);
    }
    expect(record.mock.calls.map(([event]) => event)).toEqual(
      PLACEMENTS.map((placement) => ({ name: "buy_credits_clicked", properties: { placement } })),
    );
    stop();
  });

  it.each([
    ["sharing is off", { ...SHARING_ON, sharing: false }],
    [
      "sending is locked",
      { ...SHARING_ON, lock: { kind: "variable", variable: "DO_NOT_TRACK=1" } },
    ],
    ["the app cannot send", { ...SHARING_ON, canSend: false }],
  ] as const)("does not fire at all when %s, and still shows the message", (_, view) => {
    useEnduragentStore.setState({ usage: { view, busy: false } });
    const record = vi.fn<(event: RendererUsageEvent) => void>();
    const stop = startFreeCoach(useEnduragentStore, bridge(), { record });
    for (const placement of PLACEMENTS) {
      useEnduragentStore.getState().freeCoachActions?.buyCredits(placement);
      expect(useEnduragentStore.getState().freeCoachFlows.buyCredits).toBe(placement);
    }
    expect(record).not.toHaveBeenCalled();
    stop();
  });

  it("does not fire before the usage setting is read", () => {
    const record = vi.fn<(event: RendererUsageEvent) => void>();
    const stop = startFreeCoach(useEnduragentStore, bridge(), { record });
    useEnduragentStore.getState().freeCoachActions?.buyCredits("settings");
    expect(record).not.toHaveBeenCalled();
    stop();
  });
});
