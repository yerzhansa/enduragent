import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecordInput } from "./record.js";
import { DESKTOP_CHAT_ID, openDesktopStore } from "./store.js";

const LAST_REVISION = 2;

function record(revision: number): RecordInput {
  return {
    version: 1,
    account: "self-test-account",
    chatId: DESKTOP_CHAT_ID,
    setId: "self-test-set",
    revision,
    settledTurns: [],
    state: { kind: "completed", finished: [] },
  };
}

export async function checkWorkoutStore(): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), "enduragent-workout-store-"));
  try {
    const store = await openDesktopStore(dataDir);
    await store.save(record(1));
    await store.save(record(LAST_REVISION));
    const { records } = await openDesktopStore(dataDir);
    if (records.size !== 1 || records.get(DESKTOP_CHAT_ID)?.revision !== LAST_REVISION)
      throw new Error("The workout store did not keep its last save.");
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
