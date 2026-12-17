import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blockRealHosts, closeAll, openFreeCoachApp } from "./helpers/free-coach-composition.js";

const UNCACHED_MODEL = "vendor/free-coach-model-uncached";

beforeEach(blockRealHosts);
afterEach(closeAll);

function fetchedUrls(): string[] {
  return vi
    .mocked(globalThis.fetch)
    .mock.calls.map(([input]) => (input instanceof Request ? input.url : String(input)));
}

describe("Free Coach model data", () => {
  it("is read from the runtime's OpenRouter base URL, never from the real host (C-001a rows 5 and 6)", async () => {
    const app = await openFreeCoachApp({ model: UNCACHED_MODEL });
    try {
      await app.lifecycle.operations.getChatAttachmentComposer?.({ chatId: "desktop" });
      const urls = fetchedUrls();
      expect(urls).toContain(`${app.openRouter.baseUrl}/model/${UNCACHED_MODEL}`);
      expect(urls.filter((url) => new URL(url).hostname !== "127.0.0.1")).toEqual([]);
    } finally {
      await app.close();
    }
  }, 30_000);
});
