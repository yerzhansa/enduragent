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

export async function feedComposer(
  backend: ChatAttachmentBackend,
  feed: NewChatFeed,
  held?: Promise<void>,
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
      if (!COMPOSER_CHANGES.has((value as { readonly method: string }).method)) return answer;
      if (held === undefined) await show();
      else void held.then(show);
      return answer;
    },
  };
}
