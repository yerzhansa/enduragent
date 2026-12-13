import type {
  ChatAttachmentComposerItem,
  ChatState,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import type { Page } from "@playwright/test";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatRpcRequest } from "./helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem } from "./helpers/new-chat-feed.js";
import type { NewChatPage } from "./helpers/new-chat-page.js";
import { newChatWindows, runsDesktop } from "./helpers/new-chat-window.js";

const token = "r".repeat(43);
const QUESTION = "Which priority should guide the next workout?";
const WAITING = "Also preserve my easy Friday ride.";
const DRAFT = "Compare this workout with my current week.";
const TRANSCRIPT = [
  ["Keep the first recovery message.", "Recovered recovery guidance."],
  ["Later one\n\nLater two", "Later reply."],
] as const;

const asked: TimelinePageItem = {
  seq: 3,
  localDay: "1998-08-24",
  entry: {
    kind: "decision-requested",
    recordedAt: "1998-08-24T08:00:00.000Z",
    athleteText: "Help me choose the next workout priority.",
    decision: {
      status: "unanswered",
      decisionId: "decision-recovery",
      chatId: "desktop",
      messageId: "message-decision-recovery",
      question: QUESTION,
      options: [
        {
          id: "recover",
          label: "Protect recovery",
          description: "Keep the next session controlled.",
          recommended: true,
          consequence: "The next workout stays controlled.",
        },
        {
          id: "progress",
          label: "Progress intensity",
          description: "Add more work if recovery supports it.",
          recommended: false,
          consequence: "The next workout adds intensity.",
        },
      ],
    },
  },
};

const workout: ChatAttachmentComposerItem = {
  schemaVersion: 1,
  attachmentId: "attachment-recovery",
  displayName: "recovery-tempo.zwo",
  kind: "workout",
  extension: "zwo",
  byteSize: 512,
  status: "ready",
  preview: {
    kind: "workout",
    sourceFormat: "zwo",
    selectedWorkoutId: "workout-recovery",
    workouts: [
      {
        workoutId: "workout-recovery",
        title: "Recovery tempo",
        durationSeconds: 1800,
        target: "FTP",
        purpose: "Controlled aerobic pressure",
      },
    ],
  },
};

const RESTORED: Partial<ChatState> = {
  items: [
    ...TRANSCRIPT.map(([athlete, coach], index) =>
      turnItem(index + 1, athlete, coach, new Date(Date.UTC(1998, 7, 24, 7, 58 + index))),
    ),
    asked,
  ],
  question: { questionId: "decision-recovery", entrySeq: 3, answer: "open", optionId: null },
  waiting: [
    {
      kind: "message",
      submissionId: "queued-recovery",
      text: WAITING,
      attachments: [],
      answersQuestionId: null,
    },
  ],
};

const OLD_PLAN_REQUESTS = new Set(["listPlanningRequests", "resumePlanningRequests"]);

const windows = newChatWindows();

afterEach(() => windows.close());

async function readSurface(chat: NewChatPage & { readonly page: Page }) {
  const { page } = chat;
  const card = page.getByRole("region", { name: QUESTION });
  await card.waitFor();
  const frame = page.locator(".composer-shell");
  return {
    questionCount: await card.count(),
    questionInConversation: await chat.log.getByRole("region", { name: QUESTION }).count(),
    attachmentInComposer: await frame
      .locator('[data-chat-attachment="recovery-tempo.zwo"]')
      .count(),
    selectedWorkout: await frame
      .locator('[data-chat-attachment="recovery-tempo.zwo"]')
      .getByText("Recovery tempo selected")
      .count(),
    waitingInFrame: await frame.getByRole("region", { name: /^Queued messages/u }).count(),
    planRequestCount: await page.locator("[data-planning-request-id]").count(),
    draft: await chat.box.inputValue(),
    sendEnabled: await chat.send.isEnabled(),
    boxEnabled: await chat.box.isEnabled(),
    transcript: {
      athlete: await chat.athleteMessages.allInnerTexts(),
      coach: await chat.coachMessages.allInnerTexts(),
    },
  };
}

describe.skipIf(!runsDesktop)("Chat durable recovery relaunch", () => {
  it("restores the waiting message, the question and the draft with its file once, with no old Plan request card", async () => {
    const feed = createNewChatFeed();
    const asks: string[] = [];
    const fixture = await windows.launch({
      feed,
      token,
      onRequest({ method }: ChatRpcRequest) {
        asks.push(method);
        return undefined;
      },
    });
    const first = await windows.open(fixture);
    await first.log.getByText("Try asking").waitFor();
    expect({
      waiting: await first.waiting.count(),
      files: await first.page.locator("[data-chat-attachment]").count(),
      planRequests: await first.page.locator("[data-planning-request-id]").count(),
      draft: await first.box.inputValue(),
    }).toEqual({ waiting: 0, files: 0, planRequests: 0, draft: "" });

    await fixture.relaunch(() => {
      feed.show(RESTORED);
      feed.showDraft(DRAFT, [workout]);
    });
    const firstSurface = await readSurface(await windows.open(fixture));
    expect(firstSurface).toEqual({
      questionCount: 1,
      questionInConversation: 1,
      attachmentInComposer: 1,
      selectedWorkout: 1,
      // The new Chat shows the first waiting message as the next message (FR-004). An open
      // question does not hold it back (spec edge case "a message that was already waiting").
      waitingInFrame: 0,
      planRequestCount: 0,
      draft: DRAFT,
      // FR-001, D-002: an open question no longer turns Send off.
      sendEnabled: true,
      boxEnabled: true,
      transcript: {
        athlete: [
          ...TRANSCRIPT.map(([athlete]) => expect.stringContaining(athlete.split("\n")[0])),
          expect.stringContaining("Help me choose the next workout priority."),
          expect.stringContaining(WAITING),
        ],
        coach: TRANSCRIPT.map(([, coach]) => expect.stringContaining(coach)),
      },
    });

    await fixture.relaunch();
    expect(await readSurface(await windows.open(fixture))).toEqual(firstSurface);
    expect(feed.actions.filter(({ kind }) => kind !== "recheck-ai")).toEqual([]);
    expect(asks.filter((method) => OLD_PLAN_REQUESTS.has(method))).toEqual([]);
    expect(feed.state().composer?.draft?.text).toBe(DRAFT);

    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 120_000);
});
