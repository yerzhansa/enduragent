import type { ChatChange, ChatState, ChatWatchEvent } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  blockRealHosts,
  closeAll,
  connectedApp,
  type FreeCoachApp,
} from "./helpers/free-coach-composition.js";
import { usdFor } from "./helpers/free-coach-service.js";

beforeEach(blockRealHosts);
afterEach(closeAll);

function follow(app: FreeCoachApp) {
  let shown: ChatState | null = null;
  const watch = app.chat.watch((event: ChatWatchEvent) => {
    if (event.kind === "state") shown = event.state;
    if (event.kind === "change" && shown !== null) shown = withChange(shown, event.change);
    return true;
  });
  const now = async (check: (state: ChatState) => void) =>
    vi.waitFor(
      () => {
        if (shown === null) throw new Error("no state yet");
        check(shown);
      },
      { timeout: 15_000, interval: 25 },
    );
  return { now, end: () => watch.end("closing") };
}

function withChange(state: ChatState, change: ChatChange): ChatState {
  if (change.kind === "erased") return change.state;
  if (change.kind === "items" || change.kind === "reply-text") return state;
  const { kind: _, ...value } = change;
  return { ...state, ...value };
}

describe("a Chat window that follows the Free Coach", () => {
  it("sees Free Coach let go as soon as another lane connects", async () => {
    const app = await connectedApp(30);
    const chat = follow(app);
    try {
      app.openRouter.state.turns.push({ kind: "refuse", status: 402 });
      app.openRouter.state.keys.push(usdFor(1));
      await app.send("How should I ride today?");
      await chat.now((state) => expect(state.freeCoach?.state).toBe("out-of-credits"));
      await app.lifecycle.operations.configureRuntime({
        llm: {
          provider: "openrouter",
          model: "vendor/openrouter-model",
          api_key: "synthetic-openrouter-key",
          base_url: app.openRouter.baseUrl,
        },
      });
      await chat.now((state) =>
        expect(state.freeCoach).toMatchObject({ selected: false, state: "signed-out" }),
      );
    } finally {
      chat.end();
      await app.close();
    }
  }, 30_000);

  it("ends the reply and shows the message waiting after a 401", async () => {
    const app = await connectedApp(30);
    const chat = follow(app);
    try {
      app.openRouter.state.turns.push({ kind: "refuse", status: 401 });
      await app.send("How should I ride today?");
      await chat.now((state) => {
        expect(state.freeCoach?.state).toBe("other-device");
        expect(state.reply).toBeNull();
        expect(state.sending).toMatchObject({ kind: "ai-refused", failure: "auth" });
        expect(state.waiting).toHaveLength(1);
      });
    } finally {
      chat.end();
      await app.close();
    }
  }, 30_000);
});
