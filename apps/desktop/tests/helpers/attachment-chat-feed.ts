import type { ChatState } from "@enduragent/coach-contract";
import type { ChatAttachmentBackend } from "./chat-attachment-backend.js";
import type { DesktopFixtureScript } from "./desktop-fixture.js";
import type { NewChatFeed } from "./new-chat-feed.js";

const COMPOSER_CHANGES = new Set([
  "admitChatAttachment",
  "admitPastedChatAttachment",
  "saveChatAttachmentDraftText",
  "removeChatAttachment",
  "retryChatAttachment",
  "selectChatAttachmentWorkout",
  "clearChatAttachmentDraft",
]);

// The new window reads the text box only from chat.watch, so the fake backend's
// draft goes into the feed now and again after each request that changes it.
export async function feedComposer(
  backend: ChatAttachmentBackend,
  feed: NewChatFeed,
): Promise<DesktopFixtureScript> {
  const show = async (): Promise<void> => {
    const [answer] = await backend.script.onRequest({
      method: "getChatAttachmentComposer",
      params: { chatId: "desktop" },
    });
    feed.show({ composer: JSON.parse(answer ?? "null") as ChatState["composer"] });
  };
  await show();
  return {
    async onRequest(value) {
      const answer = await backend.script.onRequest(value);
      if (COMPOSER_CHANGES.has((value as { readonly method: string }).method)) await show();
      return answer;
    },
  };
}
