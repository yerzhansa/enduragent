import type { ChatState, TimelinePageItem } from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Entry } from "../src/ui/coach-chat/Messages";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const OPTIONS = [
  {
    id: "tempo",
    label: "Keep tempo",
    description: "Keep the planned workout.",
    recommended: false,
    consequence: "Tempo stays.",
  },
  {
    id: "rest",
    label: "Prioritize recovery",
    description: "Choose an easy day.",
    recommended: true,
    consequence: "Easy day.",
  },
];

const asked: TimelinePageItem = {
  seq: 4,
  localDay: "2031-05-14",
  entry: {
    kind: "decision-requested",
    recordedAt: "2031-05-14T08:00:00.000Z",
    athleteText: "What should tomorrow look like?",
    decision: {
      status: "unanswered",
      decisionId: "q1",
      chatId: "desktop",
      messageId: "m1",
      question: "Choose tomorrow’s priority",
      options: OPTIONS,
    },
  },
};

const later = (seq: number, entry: object): TimelinePageItem =>
  ({ seq, localDay: "2031-05-14", entry }) as TimelinePageItem;

const OPEN: ChatState["question"] = {
  questionId: "q1",
  entrySeq: 4,
  answer: "open",
  optionId: null,
};

const card = () => screen.getByRole("region", { name: "Choose tomorrow’s priority" });
const option = (name: RegExp) => within(card()).getByRole("button", { name });
const skip = () => within(card()).getByRole("button", { name: "Skip question" });

describe("the Coach Question card", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const show = async (values: Partial<ChatState>, item = asked) => {
    await act(() => chat.show(chatState({ items: [asked], ...values })));
    return renderLocalized(<Entry item={item} />);
  };

  it("one click on an option answers, and the recommended option is first", async () => {
    await show({ question: OPEN });
    const options = within(card())
      .getAllByRole("button")
      .filter((button) => button !== skip());
    expect(options.map((button) => button.textContent)).toEqual([
      expect.stringContaining("Prioritize recovery"),
      expect.stringContaining("Keep tempo"),
    ]);
    expect(within(card()).getByText("Or type your own answer in the message box.")).toBeTruthy();
    await userEvent.click(option(/Keep tempo/u));
    expect(chat.coach.actions).toEqual([
      { kind: "answer-option", questionId: "q1", optionId: "tempo" },
    ]);
  });

  it("with no AI the options are off and Skip works", async () => {
    await show({ question: OPEN, sending: { kind: "no-ai" } });
    expect(option(/Prioritize recovery/u)).toHaveProperty("disabled", true);
    expect(
      within(card()).getByText("Connect an AI to answer, or skip this question."),
    ).toBeTruthy();
    await userEvent.click(skip());
    expect(chat.coach.actions).toEqual([{ kind: "skip-question", questionId: "q1" }]);
  });

  it("number keys and Escape act only with the focus inside the card", async () => {
    await show({ question: OPEN });
    const outside = document.createElement("textarea");
    document.body.append(outside);
    outside.focus();
    await userEvent.keyboard("1{Escape}");
    document.body.focus();
    await userEvent.keyboard("2{Escape}");
    expect(chat.coach.actions).toEqual([]);
    outside.remove();

    option(/Keep tempo/u).focus();
    await userEvent.keyboard("1");
    expect(chat.coach.actions).toEqual([
      { kind: "answer-option", questionId: "q1", optionId: "rest" },
    ]);
  });

  it("Escape inside the card skips the question", async () => {
    await show({ question: OPEN });
    option(/Keep tempo/u).focus();
    await userEvent.keyboard("{Escape}");
    expect(chat.coach.actions).toEqual([{ kind: "skip-question", questionId: "q1" }]);
  });

  it("a saved click turns the options and Skip off while the Coach continues", async () => {
    await show({ question: { ...OPEN, answer: "option-waiting", optionId: "rest" } });
    expect(option(/Prioritize recovery/u)).toHaveProperty("disabled", true);
    expect(option(/Prioritize recovery/u).getAttribute("aria-pressed")).toBe("true");
    expect(skip()).toHaveProperty("disabled", true);
    expect(within(card()).getByText("Continuing with your choice…")).toBeTruthy();
  });

  it("a saved click that waits for the spend limit or the key says so, and Skip takes it back", async () => {
    const waiting = { question: { ...OPEN, answer: "option-waiting", optionId: "rest" } } as const;
    const { unmount } = await show({
      ...waiting,
      sending: { kind: "spend-cap", capUsd: 2, opensAt: "2031-05-15T00:00:00.000Z" },
    });
    expect(within(card()).getByText("Your choice is saved")).toBeTruthy();
    expect(
      within(card()).getByText(
        "Daily spend cap reached, so it sends tomorrow or when you raise the cap.",
      ),
    ).toBeTruthy();
    expect(skip()).toHaveProperty("disabled", false);
    unmount();
    await show({
      ...waiting,
      sending: { kind: "ai-refused", failure: "auth", provider: "anthropic" },
    });
    expect(
      within(card()).getByText("Your AI key was not accepted, so it sends after you fix the key."),
    ).toBeTruthy();
  });

  it("a click that could not be saved shows its error on the card", async () => {
    chat.coach.act = () => ({ status: "refused", reason: "failed" });
    await show({ question: OPEN });
    await userEvent.click(option(/Keep tempo/u));
    expect(within(card()).getByRole("alert").textContent).toBe(
      "We couldn’t continue from your choice. Please try again.",
    );
  });

  it("a closed question is one line, and its closing entry shows nothing more", async () => {
    const answered = later(5, {
      kind: "decision-answered",
      recordedAt: "2031-05-14T08:01:00.000Z",
      decisionId: "q1",
      answer: { kind: "option", optionId: "rest" },
      consequence: "Easy day.",
      continuationId: "c1",
    });
    const { container, unmount } = await show({ items: [asked, answered] });
    expect(screen.queryByRole("region")).toBeNull();
    expect(container.textContent).toContain(
      "Answered · Choose tomorrow’s priority: Prioritize recovery",
    );
    unmount();
    const rest = await show({ items: [asked, answered] }, answered);
    expect(rest.container.textContent).toBe("");
    rest.unmount();

    const skipped = later(5, {
      kind: "decision-skipped",
      recordedAt: "2031-05-14T08:01:00.000Z",
      decisionId: "q1",
    });
    const second = await show({ items: [asked, skipped] });
    expect(second.container.textContent).toContain("Question skipped · Choose tomorrow’s priority");
    second.unmount();

    const typed = later(5, {
      kind: "decision-answered",
      recordedAt: "2031-05-14T08:01:00.000Z",
      decisionId: "q1",
      answer: { kind: "message", messageId: "m9" },
      consequence: "Typed.",
      continuationId: "c2",
    });
    const third = await show({ items: [asked, typed] });
    expect(third.container.textContent).toContain(
      "Answered in your message · Choose tomorrow’s priority",
    );
  });

  it("a message saved as the answer closes the card to one line at once", async () => {
    const { container } = await show({ question: { ...OPEN, answer: "message-waiting" } });
    expect(screen.queryByRole("region")).toBeNull();
    expect(container.textContent).toContain(
      "Answered in your message · Choose tomorrow’s priority",
    );
  });
});
