import type { AiCheckView, ChatState, StoppedReply } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { chatNotice } from "../src/coach-chat/notice";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import { coachSetupView, type CoachSetupInputs } from "../src/onboarding/coach-setup";
import { noticeView, type NoticeNames } from "../src/ui/coach-chat/notice-view";
import { aiCheckRow } from "../src/ui/onboarding/ai-check-row";
import { coachReceiptMessage } from "../src/ui/onboarding/CoachSetupTimeline";
import { chatState } from "./coach-chat-harness";

const NAMES: NoticeNames = {
  provider: (id) => `<${id}>`,
  activeProvider: "zai",
  amount: String,
};
const NO_PROBLEM = { keyNotice: null, freeModelInUse: false };

const open = (values: Partial<ChatState>) =>
  ({ ...EMPTY_CHAT, link: "open", state: chatState(values) }) as const;

function afterFailure(reason: StoppedReply["reason"], names = NAMES) {
  const stopped: StoppedReply = { turnId: "turn", messages: [], text: "", reason };
  const notice = chatNotice(open({ stopped }), NO_PROBLEM);
  if (notice === null) throw new Error("no notice");
  const view = noticeView(notice, names);
  return { text: view.text, buttons: view.buttons };
}

describe("a failed reply says what to do", () => {
  it("offers another AI when the provider refused the request", () => {
    expect(afterFailure("provider-refused")).toEqual({
      text: { key: "coachChat.notice.refused", vars: { provider: "<zai>" } },
      buttons: ["changeAi", "retry", "discard"],
    });
  });

  it("offers the fix for a key, credit or model problem that came after the reply began", () => {
    expect(afterFailure("provider-auth")).toEqual({
      text: { key: "coachChat.notice.key.auth", vars: { provider: "<zai>" } },
      buttons: ["fixKey", "retry", "discard"],
    });
    expect(afterFailure("provider-credits")).toEqual({
      text: { key: "coachChat.notice.key.billing", vars: { provider: "<zai>" } },
      buttons: ["changeAi", "retry", "discard"],
    });
    expect(afterFailure("openrouter-credits")).toEqual({
      text: { key: "coachChat.notice.key.billingOpenRouter", vars: { provider: "OpenRouter" } },
      buttons: ["addCredits", "retry", "discard"],
    });
    expect(afterFailure("model-unavailable")).toEqual({
      text: { key: "coachChat.notice.key.model" },
      buttons: ["pickModel", "retry", "discard"],
    });
  });

  it("keeps Retry first for a failure nobody explained, with a way out next to it", () => {
    expect(afterFailure("unknown")).toEqual({
      text: { key: "coachChat.notice.failed" },
      buttons: ["retry", "discard", "changeAiLast"],
    });
  });

  it("names no provider when none is active", () => {
    const names = { ...NAMES, activeProvider: null };
    expect(afterFailure("provider-refused", names).text.key).toBe("coachChat.notice.failed");
    expect(afterFailure("provider-auth", names).text.key).toBe("coachChat.notice.failed");
  });
});

describe("the check after connecting an AI", () => {
  const checked = (status: AiCheckView["status"], values: Partial<ChatState> = {}) =>
    chatNotice(open({ ...values, aiCheck: { provider: "zai", status } }), NO_PROBLEM);

  it("warns above the text box when the AI did not answer, and never blocks typing", () => {
    const notice = checked("not-answering");
    expect(notice).toEqual({ kind: "ai-check", status: "not-answering", provider: "zai" });
    expect(noticeView(notice!, NAMES)).toEqual({
      text: { key: "coachChat.notice.check.notAnswering", vars: { provider: "<zai>" } },
      danger: false,
      buttons: ["changeAi", "checkAgain"],
    });
    const unreachable = noticeView(checked("unreachable")!, NAMES);
    expect(unreachable.text).toEqual({
      key: "coachChat.notice.check.unreachable",
      vars: { product: "Enduragent", provider: "<zai>" },
    });
    expect(unreachable.buttons).toEqual(["changeAi", "checkAgain"]);
  });

  it("after a refused message, asks for another one and offers no check, which could not clear it", () => {
    const notice = checked("refused");
    expect(noticeView(notice!, NAMES)).toEqual({
      text: { key: "coachChat.notice.check.refused", vars: { provider: "<zai>" } },
      danger: false,
      buttons: ["changeAi"],
    });
  });

  it("says nothing while checking or when the AI works", () => {
    expect(checked("checking")).toBeNull();
    expect(checked("works")).toBeNull();
  });

  it("leaves a failed reply its own notice", () => {
    const stopped: StoppedReply = { turnId: "turn", messages: [], text: "", reason: "unknown" };
    expect(checked("not-answering", { stopped })?.kind).toBe("stopped");
  });

  const CONNECTED: CoachSetupInputs = {
    languageDone: true,
    setupStatus: "loaded",
    ai: "connected",
    aiProvider: "zai",
    training: null,
    aiConnectedAtMs: 1,
    trainingConnectedAtMs: null,
    ridesChipDismissed: false,
    usageLine: false,
    hold: null,
    signIn: null,
    conversationEmpty: true,
    openRouter: null,
    freeModelBlocked: false,
    aiCheck: null,
  };
  const receipt = (aiCheck: CoachSetupInputs["aiCheck"]) =>
    coachSetupView({ ...CONNECTED, aiCheck }).receipts[0];

  it("shows the result where the athlete connected the AI in Chat", () => {
    expect(receipt(null)).toMatchObject({ state: "connected" });
    expect(receipt("works")).toMatchObject({ state: "connected" });
    expect(receipt("checking")).toMatchObject({ state: "checking" });
    expect(receipt("not-answering")).toMatchObject({ state: "not-answering" });
    expect(receipt("unreachable")).toMatchObject({ state: "unreachable" });
    const refused = receipt("refused");
    expect(refused).toMatchObject({ state: "refused" });
    expect(coachReceiptMessage(refused!, "Z.AI")).toEqual({
      key: "setup.coach.receipt.aiRefused",
      vars: { provider: "Z.AI" },
    });
  });

  it("shows a refused key as a key problem as soon as the check ends", () => {
    const hold = { kind: "ai-failed", errorKind: "auth", provider: "zai", access: "" } as const;
    const view = coachSetupView({ ...CONNECTED, hold, aiCheck: "auth" });
    expect(view.keyNotice).toEqual(hold);
    expect(view.receipts[0]).toMatchObject({ state: "key-failed" });
  });

  const name = (id: string) => `<${id}>`;
  const row = (status: AiCheckView["status"]) =>
    aiCheckRow({ kind: "ready", capReachedUsd: null }, { provider: "zai", status }, "zai", name);

  it("shows the result where the athlete connected the AI in Settings", () => {
    expect(row("works")).toBeNull();
    expect(row("checking")).toEqual({
      status: "pending",
      subtitle: { key: "setup.ai.check.checking", vars: { provider: "<zai>" } },
    });
    expect(row("not-answering")).toEqual({
      status: "attention",
      subtitle: { key: "coachChat.notice.check.notAnswering", vars: { provider: "<zai>" } },
    });
    expect(row("unreachable")?.status).toBe("attention");
    expect(row("refused")).toEqual({
      status: "attention",
      subtitle: { key: "coachChat.notice.check.refused", vars: { provider: "<zai>" } },
    });
  });

  it("names the key, credit or model problem on the Settings row", () => {
    const held = (failure: "auth" | "billing" | "model", provider: AiCheckView["provider"]) =>
      aiCheckRow({ kind: "ai-refused", failure, provider }, null, provider, name)?.subtitle.key;
    expect(held("auth", "zai")).toBe("coachChat.notice.key.auth");
    expect(held("auth", "openai-codex")).toBe("coachChat.notice.signInEnded");
    expect(held("billing", "zai")).toBe("coachChat.notice.key.billing");
    expect(held("billing", "openrouter")).toBe("coachChat.notice.key.billingOpenRouter");
    expect(held("model", "zai")).toBe("coachChat.notice.key.model");
  });

  it("says nothing about an AI the row does not show", () => {
    const other = { provider: "zai", status: "not-answering" } as const;
    expect(aiCheckRow(undefined, other, "anthropic", name)).toBeNull();
  });
});
