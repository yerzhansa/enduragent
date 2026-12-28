import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecordInput } from "./record.js";
import { DESKTOP_CHAT_ID, openDesktopStore, openStore } from "./store.js";

const ACCOUNT = "self-test-account";
const CHAT_ID = "self-test-chat";
const LAST_REVISION = 2;

function record(chatId: string, revision: number): RecordInput {
  return {
    version: 1,
    account: ACCOUNT,
    chatId,
    setId: "self-test-set",
    revision,
    settledTurns: [],
    state: { kind: "completed", finished: [] },
  };
}

type OpenedStore = Awaited<ReturnType<typeof openDesktopStore>>;

async function saveTwice(store: OpenedStore, chatId: string): Promise<void> {
  await store.save(record(chatId, 1));
  await store.save(record(chatId, LAST_REVISION));
}

function requireLastSave(store: OpenedStore, chatId: string): void {
  if (store.records.size !== 1 || store.records.get(chatId)?.revision !== LAST_REVISION)
    throw new Error("The workout store did not keep its last save.");
}

async function checkAccountStore(dataDir: string): Promise<void> {
  const store = await openStore(dataDir, ACCOUNT);
  try {
    await saveTwice(store, CHAT_ID);
  } finally {
    store.close();
  }
  const reopened = await openStore(dataDir, ACCOUNT);
  try {
    requireLastSave(reopened, CHAT_ID);
  } finally {
    reopened.close();
  }
}

export async function checkWorkoutStore(): Promise<void> {
  const dataDir = await mkdtemp(join(tmpdir(), "enduragent-workout-store-"));
  try {
    await checkAccountStore(dataDir);
    await saveTwice(await openDesktopStore(dataDir), DESKTOP_CHAT_ID);
    requireLastSave(await openDesktopStore(dataDir), DESKTOP_CHAT_ID);
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
