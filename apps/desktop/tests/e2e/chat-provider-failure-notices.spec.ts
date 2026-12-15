import type { ChatState } from "@enduragent/coach-contract";
import { expect } from "@playwright/test";
import { fakeCoachTest } from "../helpers/fake-coach-test.js";
import { chatRpcDefault } from "../helpers/hidden-chat-app.js";

const PROMPT = "How long should Saturday's endurance ride be?";
const REPLY = "Plan about two hours at an easy, conversational effort.";

const messages = [{ messageId: "m1", text: PROMPT, attachments: [] }];
const ready = { kind: "ready", capReachedUsd: null } as const;

const FAILURES: readonly {
  readonly name: string;
  readonly state: Partial<ChatState>;
  readonly copy: string;
}[] = [
  {
    name: "Claude Code sign-in ended",
    state: {
      stopped: { turnId: "t1", messages, text: "", reason: "subscription-signed-out" },
    },
    copy: "Your Claude Code sign-in is no longer valid.",
  },
  {
    name: "DeepSeek out of credits",
    state: { sending: { kind: "ai-refused", failure: "billing", provider: "deepseek" } },
    copy: "This DeepSeek key has no API credit.",
  },
  {
    name: "DeepSeek model gone",
    state: { sending: { kind: "ai-refused", failure: "model", provider: "deepseek" } },
    copy: "The chosen model isn’t available.",
  },
];

const test = fakeCoachTest(
  {},
  {
    onRequest: (request) =>
      request.method === "getRuntimeConfig"
        ? chatRpcDefault(request).map((line) => line.replace("codex-agent", "claude-cli"))
        : undefined,
  },
);

test("says what went wrong when the sign-in ends, credits run out or the model is gone", async ({
  chat,
}, testInfo) => {
  const { page, feed, notice, athleteMessages } = chat;
  const waiting: ChatState["waiting"] = [
    { kind: "message", submissionId: "m1", text: PROMPT, attachments: [], answersQuestionId: null },
  ];

  for (const [index, { name, state, copy }] of FAILURES.entries()) {
    feed.show({
      sending: ready,
      stopped: null,
      waiting: "stopped" in state ? [] : waiting,
      ...state,
    });
    await expect(notice, `${name}: Chat does not say what went wrong`).toContainText(copy);
    await expect(notice).toHaveRole("alert");
    await expect(page.getByText(copy, { exact: true })).toHaveCount(1);
    await expect(notice.getByRole("button", { name: "Add credits" })).toHaveCount(0);
    await expect(athleteMessages).toContainText([PROMPT]);
    await page.screenshot({ path: testInfo.outputPath(`notice-${index + 1}.png`) });
  }

  feed.show({ sending: ready });
  feed.startReply(messages);
  feed.finishReply(REPLY);
  await expect(chat.coachMessages.getByText(REPLY, { exact: true })).toBeVisible();
  await expect(athleteMessages).toHaveCount(1);
  await expect(notice).toHaveCount(0);
});
