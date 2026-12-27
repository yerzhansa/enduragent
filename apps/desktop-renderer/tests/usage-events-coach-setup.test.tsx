import { act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  IntervalsCredentialMutationResult,
  OpenRouterSignInResult,
} from "../src/onboarding/bridge";
import { CUSTOM_MODEL_SELECTION } from "../src/onboarding/constants";
import { createOpenRouterSignIn } from "../src/onboarding/openrouter-sign-in";
import { recordCoachUsage } from "./coach-usage-recording";
import {
  chooseLane,
  mountWizard,
  openApiKeyPanel,
  resetOnboardingStore,
  saveModelKey,
  seedSecret,
  testBridge,
  TEST_LLM_CONFIGURATION,
} from "./onboarding-harness";
import { openRouterTestBridge } from "./openrouter-test-bridge";

const SECRET = "private-value";

let usage: ReturnType<typeof recordCoachUsage>;
beforeEach(() => {
  usage = recordCoachUsage();
});
afterEach(() => {
  resetOnboardingStore();
  usage.stop([SECRET, "openrouter.ai"]);
});

const finished = (service: string, ...results: string[]) =>
  results.map((result) => ({ name: "sign_in_finished", properties: { service, result } }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("OpenRouter sign-in results", () => {
  const start = () => {
    const bridge = { ...openRouterTestBridge(), applyLlmSelection: vi.fn() };
    let operation = 0;
    const signIn = createOpenRouterSignIn({
      bridge,
      createOperationId: () => `op-${++operation}`,
      publish: () => undefined,
      configuration: () => TEST_LLM_CONFIGURATION,
      draft: () => undefined,
      canMutate: () => true,
      active: () => false,
      sync: async () => undefined,
      fail: vi.fn(),
      onWindowFocus: () => () => undefined,
    });
    return { bridge, signIn };
  };

  it.each([
    [{ status: "connected", operationId: "op-1", credit: "paid" }, "connected"],
    [{ status: "refused", operationId: "op-1", reason: "cancelled" }, "canceled"],
    [{ status: "refused", operationId: "op-1", reason: "not-finished" }, "failed"],
    [{ status: "refused", operationId: "op-1", reason: "saved-not-active" }, "failed"],
  ] as const)("reports %j as %s", async (result, expected) => {
    const { bridge, signIn } = start();
    bridge.openRouterSignIn.mockResolvedValueOnce(result as OpenRouterSignInResult);
    signIn.actions.start();
    await settle();
    expect(usage.named("sign_in_finished")).toEqual(finished("openrouter", expected));
  });

  it("reports a canceled code sign-in once, and a code that must be copied again not at all", async () => {
    const { bridge, signIn } = start();
    signIn.actions.enterCode();
    await settle();
    bridge.useCopiedOpenRouterCode.mockResolvedValueOnce({
      status: "refused",
      operationId: "op-1",
      reason: "clipboard-no-code",
    });
    signIn.actions.useCopiedCode();
    await settle();
    expect(usage.events).toEqual([]);
    signIn.actions.cancel();
    await settle();
    expect(usage.events).toEqual(finished("openrouter", "canceled"));
  });

  it("does not report connected for a sign-in that was reset before it ended", async () => {
    const { bridge, signIn } = start();
    let answer: (result: OpenRouterSignInResult) => void = () => undefined;
    bridge.openRouterSignIn.mockReturnValueOnce(new Promise((done) => (answer = done)));
    signIn.actions.start();
    bridge.emitOpenRouterProgress({ operationId: "op-1", phase: "completing-sign-in" });
    signIn.dispose();
    answer({ status: "connected", operationId: "op-1", credit: "paid" });
    await settle();
    expect(usage.events).toEqual([]);
  });

  it("counts a page only when it opened", async () => {
    const { bridge, signIn } = start();
    bridge.openOpenRouterPage.mockResolvedValueOnce(false);
    signIn.actions.addCredits();
    signIn.actions.openKeys();
    await settle();
    expect(usage.events).toEqual([
      { name: "external_link_opened", properties: { target: "openrouter-keys" } },
    ]);
  });
});

describe("Intervals.icu sign-in results", () => {
  const ACTIVE = { slot: "intervals-icu", state: "configured", runtimeState: "active" } as const;

  it("reports canceled for a new sign-in while an account is already connected", async () => {
    const bridge = testBridge(async () => ({ status: "refused", reason: "cancelled" }));
    bridge.credentialStatuses.mockResolvedValue([ACTIVE]);
    const results: IntervalsCredentialMutationResult[] = [
      { outcome: "refused", reason: "sign-in-cancelled", current: ACTIVE },
      { outcome: "refused", reason: "sign-in-timed-out", current: ACTIVE },
      { outcome: "applied", current: ACTIVE },
    ];
    for (const result of results) bridge.signInWithIntervals.mockResolvedValueOnce(result);
    const wizard = mountWizard({ bridge });
    await wizard.open();
    for (const expected of [1, 2, 3]) {
      act(() => wizard.controller.connectTrainingData());
      await waitFor(() => expect(usage.named("sign_in_finished")).toHaveLength(expected));
      await waitFor(() => expect(wizard.controller.state().busy).toBe(false));
    }
    expect(usage.named("sign_in_finished")).toEqual(
      finished("intervals", "canceled", "failed", "connected"),
    );
    wizard.controller.dispose();
  });
});

describe("ChatGPT sign-in results", () => {
  it.each([
    [async () => ({ status: "configured", runtimeReady: true }) as const, "connected"],
    [async () => ({ status: "refused", reason: "cancelled" }) as const, "canceled"],
    [async () => ({ status: "refused", reason: "exchange-failed" }) as const, "failed"],
    [() => Promise.reject(new Error("synthetic")), "failed"],
  ] as const)("reports how sign-in %# ended, once", async (login, expected) => {
    const bridge = testBridge(login);
    bridge.chatGptStatus.mockResolvedValue({ state: "absent", runtimeReady: false });
    const wizard = mountWizard({ bridge });
    await wizard.open();
    act(() => {
      wizard.controller.selectProvider("openai-codex");
      wizard.controller.startChatGptLogin();
    });
    await waitFor(() => expect(usage.named("sign_in_finished")).not.toEqual([]));
    expect(usage.named("sign_in_finished")).toEqual(finished("chatgpt", expected));
    wizard.controller.dispose();
  });
});

describe("the AI the athlete picks", () => {
  it("names the lane and the model once, and hides a model that is not in the catalog", async () => {
    const user = userEvent.setup();
    const bridge = testBridge(async () => ({ status: "configured", runtimeReady: true }));
    const wizard = mountWizard({ bridge });
    await wizard.open();
    await openApiKeyPanel(user);
    seedSecret("anthropic", SECRET);
    await saveModelKey(user);
    await waitFor(() => expect(usage.named("model_changed")).toHaveLength(1));
    expect(usage.named("ai_lane_chosen")).toEqual([
      { name: "ai_lane_chosen", properties: { lane: "api-key", from: "settings" } },
    ]);
    expect(usage.named("model_changed")).toEqual([
      {
        name: "model_changed",
        properties: { provider: "anthropic", model: "claude-sonnet-4-6" },
      },
    ]);

    await waitFor(() => expect(wizard.controller.state().busy).toBe(false));
    await chooseLane(user, "api-key");
    seedSecret("anthropic", SECRET);
    await saveModelKey(user);
    await waitFor(() => expect(bridge.writeCredential).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(wizard.controller.state().busy).toBe(false));
    expect(usage.named("model_changed")).toHaveLength(1);

    await chooseLane(user, "api-key");
    act(() => {
      wizard.controller.selectModel(CUSTOM_MODEL_SELECTION);
      wizard.controller.setCustomModel(`${SECRET}-model`);
    });
    seedSecret("anthropic", SECRET);
    await saveModelKey(user);
    await waitFor(() => expect(usage.named("model_changed")).toHaveLength(2));
    expect(usage.named("model_changed")[1]).toEqual({
      name: "model_changed",
      properties: { provider: "anthropic", model: "custom" },
    });
    wizard.controller.dispose();
  });
});
