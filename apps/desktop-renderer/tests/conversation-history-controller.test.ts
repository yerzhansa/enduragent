import type {
  ConversationHistoryRpcResult,
  DeleteConversationHistoryRpcResult,
} from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import { createConversationHistoryController } from "../src/settings/conversation-history-controller";
import type { ConversationHistoryState } from "../src/state/conversation-history-slice";

function subject(input: {
  readonly read?: () => Promise<ConversationHistoryRpcResult>;
  readonly erase?: () => Promise<DeleteConversationHistoryRpcResult>;
  readonly afterErase?: () => Promise<void>;
  readonly shown?: boolean;
}) {
  const states: ConversationHistoryState[] = [];
  const read = vi.fn(
    input.read ??
      (async () => ({ schemaVersion: 1 as const, messages: 4, firstLocalDay: "1998-03-02" })),
  );
  const erase = vi.fn(
    input.erase ??
      (async () => ({ schemaVersion: 1 as const, status: "deleted" as const, deletedEntries: 2 })),
  );
  const afterErase = vi.fn(input.afterErase ?? (async () => {}));
  const controller = createConversationHistoryController({
    read,
    erase,
    afterErase,
    publish: (next) => states.push(next),
    shown: () => input.shown ?? true,
  });
  return { controller, states, read, erase, afterErase, last: () => states.at(-1)! };
}

describe("conversation history controller", () => {
  it("counts the saved messages and the day the first was sent", async () => {
    const { controller, last } = subject({});
    controller.refresh();
    await vi.waitFor(() =>
      expect(last().summary).toEqual({ status: "ready", messages: 4, firstLocalDay: "1998-03-02" }),
    );
  });

  it("shows the count as unavailable when the daemon cannot answer", async () => {
    const { controller, last } = subject({
      read: async () => Promise.reject(new Error("offline")),
    });
    controller.refresh();
    await vi.waitFor(() => expect(last().summary).toEqual({ status: "unavailable" }));
  });

  it("reloads the timeline and recounts after a delete", async () => {
    const { controller, last, erase, afterErase, read } = subject({});

    await expect(controller.erase("older-than-90-days")).resolves.toBe(true);

    expect(erase).toHaveBeenCalledWith("older-than-90-days");
    expect(afterErase).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(last()).toMatchObject({ deleting: false, result: "deleted" });
  });

  it("keeps the dialog's refusal when the coach is busy or the move is unfinished", async () => {
    for (const status of ["busy", "migration-incomplete"] as const) {
      const { controller, last, afterErase } = subject({
        erase: async () => ({ schemaVersion: 1, status }),
      });
      await expect(controller.erase("everything")).resolves.toBe(false);
      expect(afterErase).not.toHaveBeenCalled();
      expect(last()).toMatchObject({ deleting: false, result: status });

      controller.dismissResult();
      expect(last().result).toBeNull();
    }
  });

  it("reports a failed delete without leaving the button stuck", async () => {
    const { controller, last } = subject({ erase: async () => Promise.reject(new Error("x")) });
    await expect(controller.erase("everything")).resolves.toBe(false);
    expect(last()).toMatchObject({ deleting: false, result: "failed" });
  });

  it("ignores a second delete while one is running", async () => {
    let finish!: () => void;
    const { controller, erase } = subject({
      erase: () =>
        new Promise((resolve) => {
          finish = () => resolve({ schemaVersion: 1, status: "deleted", deletedEntries: 0 });
        }),
    });
    const first = controller.erase("everything");
    await expect(controller.erase("everything")).resolves.toBe(false);
    finish();
    await expect(first).resolves.toBe(true);
    expect(erase).toHaveBeenCalledOnce();
  });
});
