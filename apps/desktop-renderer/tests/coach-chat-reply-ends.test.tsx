import type {
  AiCheckView,
  ChatActResult,
  ChatState,
  StoppedReply,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chatNotice } from "../src/coach-chat/notice";
import { EMPTY_CHAT } from "../src/coach-chat/state";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { noticeView, type NoticeNames } from "../src/ui/coach-chat/notice-view";
import { chatState, startChatOnScreen, turnItem } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";
import { resetOnboardingStore } from "./onboarding-harness";

const HALF = "Two rest days give";
const NOT_COMPLETE = "This reply is not complete.";
const CUT = "The reply was cut off before its end.";
const NAMES: NoticeNames = {
  provider: (id) => `<${id}>`,
  activeProvider: "openai-codex",
  amount: String,
};
const CAP = { kind: "spend-cap", capUsd: 0.5, opensAt: "2031-05-15T00:00:00.000Z" } as const;

const stoppedBy = (
  reason: StoppedReply["reason"],
  values: Partial<StoppedReply> = {},
): StoppedReply => ({ turnId: "turn-1", messages: [], text: "", reason, ...values });

function halfReply(delivery: "interrupted" | "retried" = "interrupted"): TimelinePageItem {
  const item = turnItem(1, { coachText: HALF });
  return { ...item, entry: { ...item.entry, delivery } } as TimelinePageItem;
}

function viewOf(stopped: StoppedReply) {
  const state = chatState({ stopped });
  const notice = chatNotice(
    { ...EMPTY_CHAT, link: "open", state },
    { keyNotice: null, freeModelInUse: false },
  );
  if (notice === null) throw new Error("no notice");
  const { text, danger, info, buttons } = noticeView(notice, NAMES);
  const why = info === undefined ? null : [info.title.key, info.body.key];
  return { text: text.key, danger, why, buttons };
}

describe("what the notice says about a reply that did not finish", () => {
  const cut = {
    text: "coach.error.replyCut",
    danger: true,
    why: ["coach.error.replyCutInfoLabel", "coach.error.replyCutInfo"],
    buttons: ["retry", "discard"],
  };

  it("a cut reply says so in red, with what Retry and Discard do", () => {
    expect(viewOf(stoppedBy("reply-cut", { partWritten: true }))).toEqual(cut);
    expect(viewOf(stoppedBy("unknown", { partWritten: true }))).toEqual(cut);
  });

  it.each(["app-closed", "detached"] as const)(
    "after %s with a part, it says cut in grey, because nobody knows if the athlete stopped it",
    (reason) => {
      expect(viewOf(stoppedBy(reason, { partWritten: true }))).toEqual({ ...cut, danger: false });
    },
  );

  it("a reply with no text says that the coach couldn't respond, also after a restart", () => {
    const failed = {
      text: "coachChat.notice.failed",
      danger: true,
      why: null,
      buttons: ["retry", "discard", "changeAiLast"],
    };
    expect(viewOf(stoppedBy("unknown"))).toEqual(failed);
    expect(viewOf(stoppedBy("app-closed"))).toEqual(failed);
  });

  it("a known cause after some text keeps its own notice", () => {
    expect(viewOf(stoppedBy("provider-down", { partWritten: true }))).toMatchObject({
      text: "coachChat.notice.providerDown",
      why: null,
    });
  });

  it("a saved note is named, and the cause moves behind the info button with its buttons kept", () => {
    expect(viewOf(stoppedBy("provider-down", { savedNote: true }))).toEqual({
      text: "coach.error.noteSaved",
      danger: true,
      why: ["coach.error.noteSavedInfoLabel", "coachChat.notice.providerDown"],
      buttons: ["retry", "discard"],
    });
    expect(viewOf(stoppedBy("subscription-signed-out", { savedNote: true }))).toEqual({
      text: "coach.error.noteSaved",
      danger: true,
      why: ["coach.error.noteSavedInfoLabel", "coachChat.notice.signInEnded"],
      buttons: ["signInAgain", "retry", "discard"],
    });
  });

  it("a saved note next to a part of the answer says that the reply was cut off", () => {
    const values = { savedNote: true, partWritten: true } as const;
    expect(viewOf(stoppedBy("reply-cut", values))).toEqual({
      text: "coach.error.noteSavedReplyCut",
      danger: true,
      why: null,
      buttons: ["retry", "discard"],
    });
    expect(viewOf(stoppedBy("provider-down", values)).text).toBe("coach.error.noteSavedReplyCut");
  });

  it("with an unknown cause a saved note has no info button", () => {
    expect(viewOf(stoppedBy("unknown", { savedNote: true }))).toEqual({
      text: "coach.error.noteSaved",
      danger: true,
      why: null,
      buttons: ["retry", "discard"],
    });
  });

  it("a saved note changes nothing for a reply that the athlete stopped or that only needs a save", () => {
    expect(viewOf(stoppedBy("stopped", { savedNote: true })).text).toBe("coachChat.notice.stopped");
    expect(viewOf(stoppedBy("not-saved", { savedNote: true })).text).toBe(
      "coachChat.notice.notSaved",
    );
  });
});

describe("on the screen", () => {
  let chat: ReturnType<typeof startChatOnScreen>;
  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => {
    chat.close();
    resetOnboardingStore();
  });

  const shows = async (values: Partial<ChatState>) => {
    await act(() => chat.show(chatState(values)));
  };
  const notice = () => document.querySelector<HTMLElement>("[data-chat-notice]");
  const words = () => notice()?.textContent ?? "";

  describe("the line under a reply that is not complete", () => {
    const items = [halfReply()];
    const cutReply = stoppedBy("reply-cut", { partWritten: true });

    it.each([
      ["after Discard", { items }],
      ["when a Retry gave no text", { items, stopped: stoppedBy("provider-down") }],
      [
        "when the notice only names the cause",
        { items, stopped: stoppedBy("provider-auth", { partWritten: true }) },
      ],
      ["when the spend cap notice stands there after Retry", { items, sending: CAP }],
      [
        "when the notice is about another reply",
        { items, stopped: { ...cutReply, turnId: "turn-9" } },
      ],
    ] as const)("shows %s", async (_when, values) => {
      renderLocalized(<ChatView />);
      await shows(values as Partial<ChatState>);
      expect(screen.getByText(HALF)).toBeVisible();
      expect(screen.getByText(NOT_COMPLETE)).toBeVisible();
    });

    it.each([
      ["the notice says that it was cut", { items, stopped: cutReply }],
      ["the notice says that the athlete stopped it", { items, stopped: stoppedBy("stopped") }],
      ["the reply is whole", { items: [turnItem(1, { coachText: HALF })] }],
      ["a Retry replaced it", { items: [halfReply("retried")] }],
    ] as const)("does not show when %s", async (_when, values) => {
      renderLocalized(<ChatView />);
      await shows(values as Partial<ChatState>);
      expect(screen.getByText(HALF)).toBeVisible();
      expect(screen.queryByText(NOT_COMPLETE)).toBeNull();
    });
  });

  it("a Retry that finished but could not be saved keeps its whole text on the screen, with no line", async () => {
    const whole = "Two rest days give your legs time.";
    renderLocalized(<ChatView />);
    await shows({ items: [halfReply()], stopped: stoppedBy("not-saved", { text: whole }) });
    expect(screen.getByText(whole)).toBeVisible();
    expect(screen.queryByText(HALF)).toBeNull();
    expect(screen.queryByText(NOT_COMPLETE)).toBeNull();
  });

  it.each([
    ["warns", { kind: "ready", capReachedUsd: 0.5 }],
    ["blocks", CAP],
  ] as const)(
    "a cut reply goes before the spend cap notice when the cap %s",
    async (_what, sending) => {
      renderLocalized(<ChatView />);
      const stopped = stoppedBy("reply-cut", { partWritten: true });
      await shows({ items: [halfReply()], stopped, sending });
      expect(words()).toContain(CUT);
      await shows({ items: [halfReply()], sending });
      expect(notice()?.dataset.chatNotice).toBe("spend-cap");
    },
  );

  describe("Check again", () => {
    const checked = (status: AiCheckView["status"]): Partial<ChatState> => ({
      aiCheck: { provider: "zai", status },
    });
    const NOT_ANSWERING = "didn’t answer a test message";
    const CHECKING = "Checking that";
    const checkAgain = () => screen.getByRole("button", { name: "Check again" });

    const pressed = async () => {
      let answer = (_result: ChatActResult): void => undefined;
      renderLocalized(<ChatView />);
      await shows(checked("not-answering"));
      expect(words()).toContain(NOT_ANSWERING);
      chat.coach.act = () => new Promise((resolve) => (answer = resolve));
      await userEvent.setup().click(checkAgain());
      expect(chat.coach.actions).toContainEqual({ kind: "recheck-ai" });
      return () => act(async () => answer({ status: "accepted" }));
    };

    it("says that it checks, and the button keeps the focus", async () => {
      await pressed();
      await shows(checked("checking"));
      expect(words()).toContain(CHECKING);
      expect(words()).toContain("Choose another AI");
      expect(checkAgain()).toHaveFocus();
      expect(checkAgain()).toHaveAttribute("aria-disabled", "true");
    });

    it("the notice stays until the window knows the answer, and then offers the check again", async () => {
      const answered = await pressed();
      await shows(checked("checking"));
      await answered();
      expect(words()).toContain(CHECKING);
      await shows(checked("not-answering"));
      expect(words()).toContain(NOT_ANSWERING);
      expect(checkAgain()).toHaveFocus();
      expect(checkAgain()).not.toHaveAttribute("aria-disabled", "true");
      await shows(checked("checking"));
      expect(notice(), "the next check is not one that the athlete asked for").toBeNull();
    });

    it("when the AI answers, the notice goes away and the focus goes to the message box", async () => {
      const answered = await pressed();
      await shows(checked("checking"));
      await answered();
      await shows(checked("works"));
      expect(notice()).toBeNull();
      await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus());
    });

    it("the focus stays where it is when it was not in the notice", async () => {
      renderLocalized(<ChatView />);
      await shows(checked("not-answering"));
      const elsewhere = document.querySelector<HTMLElement>('[role="log"]');
      act(() => elsewhere?.focus());
      await shows(checked("works"));
      expect(notice()).toBeNull();
      expect(elsewhere).toHaveFocus();
    });

    it("a check at the start of the app says nothing", async () => {
      renderLocalized(<ChatView />);
      await shows(checked("checking"));
      expect(notice()).toBeNull();
    });

    it("a refused message has its own words, and no Check again", async () => {
      renderLocalized(<ChatView />);
      await shows(checked("refused"));
      expect(words()).toContain("refused your last message, so send another one to try again.");
      expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
      expect(screen.getByRole("button", { name: "Choose another AI" })).toBeVisible();
    });

    it("the focus stays in the notice when the check ends with a refused message", async () => {
      const answered = await pressed();
      await shows(checked("checking"));
      await answered();
      await shows(checked("refused"));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Choose another AI" })).toHaveFocus(),
      );
    });
  });
});
