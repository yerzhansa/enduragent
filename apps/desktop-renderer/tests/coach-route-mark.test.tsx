import type { AiCheckView, ChatState } from "@enduragent/coach-contract";
import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProviderModelSettingsState } from "../src/settings/provider-model-controller";
import { useEnduragentStore } from "../src/state/store";
import { CoachSection } from "../src/ui/settings/CoachSection";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { resetOnboardingStore, TEST_LLM_CONFIGURATION } from "./onboarding-harness";

const { providers, catalogRevision } = TEST_LLM_CONFIGURATION;
const DEEPSEEK = providers.find(({ provider }) => provider === "deepseek")!;
const ACTIVE = { provider: "deepseek", model: DEEPSEEK.defaultModel } as const;

const route = (values: Partial<ProviderModelSettingsState> = {}) =>
  ({
    status: "ready",
    catalogRevision,
    providers,
    active: ACTIVE,
    draft: {
      provider: DEEPSEEK,
      modelChoice: DEEPSEEK.defaultModel,
      customModel: "",
      endpointMode: "default",
      customEndpoint: "",
    },
    providerChangeRequired: false,
    dirty: false,
    validationError: null,
    ...values,
  }) as unknown as ProviderModelSettingsState;

describe("the mark of the Coach route in Settings", () => {
  let chat: ReturnType<typeof startChatOnScreen>;
  const before = useEnduragentStore.getState().settings;
  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => {
    chat.close();
    useEnduragentStore.setState({ settings: before });
    resetOnboardingStore();
  });

  const marked = async (values: Partial<ChatState>, coach = route()) => {
    useEnduragentStore.setState({ settings: { ...before, coach } });
    await act(() => chat.show(chatState(values)));
    renderLocalized(<CoachSection />);
    const row = screen.getByText("Coach route").closest(".settings-row");
    const mark = row?.querySelector<HTMLElement>("[data-state]");
    return [mark?.dataset.state, mark?.textContent];
  };
  const checked = (status: AiCheckView["status"]) => ({
    aiCheck: { provider: "deepseek", status } as const,
  });
  const refuses = (failure: "auth" | "billing" | "model") => ({
    sending: { kind: "ai-refused", failure, provider: "deepseek" } as const,
  });

  it.each([
    ["the AI refused the last message", checked("refused")],
    ["the test message got no answer", checked("not-answering")],
    ["the AI can't be reached", checked("unreachable")],
    ["the key is refused", refuses("auth")],
    ["the credits are used up", refuses("billing")],
  ])("needs attention in amber when %s", async (_what, values) => {
    expect(await marked(values)).toEqual(["attention", "Needs attention"]);
  });

  it("says that it verifies while a check runs", async () => {
    expect(await marked(checked("checking"))).toEqual(["verifying", "Verifying…"]);
  });

  it("is active when the AI works", async () => {
    expect(await marked(checked("works"))).toEqual(["active", "Active"]);
  });

  it("is active when the warning is about another AI", async () => {
    const other = { aiCheck: { provider: "zai", status: "unreachable" } as const };
    expect(await marked(other)).toEqual(["active", "Active"]);
  });

  it("a choice that is not saved keeps its own mark", async () => {
    expect(await marked(checked("refused"), route({ dirty: true }))).toEqual(["active", "Unsaved"]);
  });
});
