import type {
  ChatAttachmentComposerItem,
  ChatAttachmentReference,
  ChatState,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import { attachmentCapabilities } from "./helpers/chat-attachment-backend.js";
import { createNewChatFeed, type NewChatFeed } from "./helpers/new-chat-feed.js";
import type { NewChatPage } from "./helpers/new-chat-page.js";
import { newChatWindows, runsDesktop } from "./helpers/new-chat-window.js";

const token = "l".repeat(43);
const ACTIVITY = "fallback-cycling.tcx";
const IMAGE = "Synthetic recovery image.png";
const IMAGE_TEXT = "Keep this recovery image for the next conversation.";
const PARTIAL = "I imported the synthetic ride and started reviewing";
const COMPLETED = "The synthetic ride is stored once in Training and ready for review.";

const ride: ChatAttachmentComposerItem = {
  schemaVersion: 1,
  attachmentId: "attachment-ride",
  displayName: ACTIVITY,
  kind: "activity",
  extension: "tcx",
  byteSize: 4_096,
  status: "ready",
  preview: {
    kind: "activity",
    sourceFormat: "tcx",
    sessions: [
      {
        sport: "cycling",
        startUtc: Date.UTC(1998, 6, 4, 7),
        durationSeconds: 3_600,
        distanceMeters: 30_000,
      },
    ],
  },
};
const rideReference: ChatAttachmentReference = {
  attachmentId: ride.attachmentId,
  displayName: ACTIVITY,
  kind: "activity",
  extension: "tcx",
};
const image: ChatAttachmentComposerItem = {
  schemaVersion: 1,
  attachmentId: "attachment-image",
  displayName: IMAGE,
  kind: "image",
  extension: "png",
  byteSize: 2_048,
  status: "ready",
  preview: { kind: "image", mediaType: "image/png", width: 64, height: 64 },
};
const SEES_IMAGES = attachmentCapabilities(true);
const TEXT_ONLY = attachmentCapabilities(false);

function composer(
  text: string,
  attachments: readonly ChatAttachmentComposerItem[],
  modelCapabilities: NonNullable<ChatState["composer"]>["capabilities"] = SEES_IMAGES,
): Partial<ChatState> {
  return {
    composer: {
      schemaVersion: 1,
      capabilities: modelCapabilities,
      draft:
        attachments.length === 0 && text === ""
          ? null
          : {
              schemaVersion: 1,
              chatId: "desktop",
              text,
              state: "active",
              updatedAt: "1998-07-04T08:00:00.000Z",
              attachments: [...attachments],
            },
    },
  };
}

function storedTurn(turnId: string): TimelinePageItem {
  const completedAt = "1998-07-04T08:05:00.000Z";
  return {
    seq: 1,
    localDay: "1998-07-04",
    entry: {
      kind: "turn",
      turnId,
      completedAt,
      athleteText: "",
      coachText: COMPLETED,
      attachments: [rideReference],
    },
  };
}

const rideChips = (chat: NewChatPage) => chat.athleteMessages.filter({ hasText: ACTIVITY });
const sent = (feed: NewChatFeed) => feed.actions.filter(({ kind }) => kind !== "recheck-ai");

async function readTurn(chat: NewChatPage) {
  return {
    retryCount: await chat.retry.count(),
    athleteAttachmentCount: await rideChips(chat).count(),
    partialCount: await chat.coachMessages.filter({ hasText: PARTIAL }).count(),
    completedCount: await chat.coachMessages.filter({ hasText: COMPLETED }).count(),
  };
}

const windows = newChatWindows();

afterEach(() => windows.close());

describe.skipIf(!runsDesktop)("Chat attachment production lifecycle", () => {
  it("keeps one ride message through Retry and relaunch, then restores and blocks an image draft", async () => {
    const feed = createNewChatFeed(composer("", [ride]));
    let turnId = "";
    feed.answer((action) => {
      if (action.kind === "send") {
        feed.show(composer("", []));
        const message = { messageId: action.submissionId, text: "", attachments: [rideReference] };
        turnId = feed.startReply([message], PARTIAL);
        feed.show({
          reply: null,
          stopped: { turnId, messages: [message], text: PARTIAL, reason: "unknown" },
        });
      }
      if (action.kind === "retry") {
        const messages = feed.state().stopped?.messages ?? [];
        const retried = {
          turnId: action.turnId,
          messages,
          text: "",
          activity: "thinking",
        } as const;
        feed.show({ stopped: null, reply: { ...retried, stopError: false } });
        feed.show({ reply: null, items: [storedTurn(action.turnId)] });
      }
      return { status: "accepted" };
    });
    const fixture = await windows.launch({
      feed,
      token,
      onRequest({ method, params }) {
        if (method !== "saveChatAttachmentDraftText") return undefined;
        const { composer: now } = feed.state();
        feed.show(composer(String(params.text), now?.draft?.attachments ?? [], now?.capabilities));
        return undefined;
      },
    });
    const chat = await windows.open(fixture);

    const row = chat.page.locator(`.composer-shell [data-chat-attachment="${ACTIVITY}"]`);
    await row.waitFor();
    expect({
      draft: await chat.box.inputValue(),
      attachmentCount: await chat.page.locator(".composer-shell [data-chat-attachment]").count(),
      importedOnSend: await row.getByText("Will be imported when sent").count(),
      sendEnabled: await chat.send.isEnabled(),
    }).toEqual({ draft: "", attachmentCount: 1, importedOnSend: 1, sendEnabled: true });

    await chat.send.click();
    await chat.retry.waitFor();
    const interrupted = await readTurn(chat);
    expect(interrupted).toEqual({
      retryCount: 1,
      athleteAttachmentCount: 1,
      partialCount: 1,
      completedCount: 0,
    });
    expect(await row.count()).toBe(0);
    expect(sent(feed)).toEqual([
      expect.objectContaining({ kind: "send", text: "", attachmentIds: [ride.attachmentId] }),
    ]);

    await fixture.relaunch();
    const restored = await windows.open(fixture);
    await restored.retry.waitFor();
    expect(await readTurn(restored)).toEqual(interrupted);

    await restored.retry.click();
    await restored.coachMessages.getByText(COMPLETED).waitFor();
    const completed = await readTurn(restored);
    expect(completed).toEqual({
      retryCount: 0,
      athleteAttachmentCount: 1,
      partialCount: 0,
      completedCount: 1,
    });
    expect(sent(feed).map(({ kind }) => kind)).toEqual(["send", "retry"]);

    await fixture.relaunch();
    const clean = await windows.open(fixture);
    await clean.coachMessages.getByText(COMPLETED).waitFor();
    expect(await readTurn(clean)).toEqual(completed);
    expect(sent(feed).map(({ kind }) => kind)).toEqual(["send", "retry"]);

    feed.show(composer("", [image]));
    await clean.page.locator(`.composer-shell [data-chat-attachment="${IMAGE}"]`).waitFor();
    await clean.box.fill(IMAGE_TEXT);
    await expect.poll(() => feed.state().composer?.draft?.text).toBe(IMAGE_TEXT);
    await fixture.relaunch();
    const withImage = await windows.open(fixture);
    const imageRow = withImage.page.locator(`.composer-shell [data-chat-attachment="${IMAGE}"]`);
    await imageRow.waitFor();
    expect({
      draft: await withImage.box.inputValue(),
      imageCount: await imageRow.count(),
      ready: await imageRow.getByText("Image input available").count(),
      activityTranscriptCount: await rideChips(withImage).count(),
      sendEnabled: await withImage.send.isEnabled(),
    }).toEqual({
      draft: IMAGE_TEXT,
      imageCount: 1,
      ready: 1,
      activityTranscriptCount: 1,
      sendEnabled: true,
    });

    // The coach process reads the text box again after a model change (changesComposer).
    const { preview: _, ...file } = image;
    const blocked = { ...file, status: "blocked", reason: "model_incompatible" } as const;
    feed.show(composer(IMAGE_TEXT, [blocked], TEXT_ONLY));
    await imageRow.getByText("This model can’t view this file.").waitFor();
    expect({
      settingsActionCount: await imageRow.getByRole("button", { name: "Open Settings" }).count(),
      draft: await withImage.box.inputValue(),
      sendEnabled: await withImage.send.isEnabled(),
    }).toEqual({ settingsActionCount: 1, draft: IMAGE_TEXT, sendEnabled: false });
    await imageRow.getByRole("button", { name: "Open Settings" }).click();
    await withImage.page.getByRole("region", { name: "Settings" }).waitFor();
    expect(sent(feed).map(({ kind }) => kind)).toEqual(["send", "retry"]);

    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 120_000);
});
