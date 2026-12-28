import { mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { RecordInput } from "../src/workout-change-sets/record.js";
import {
  DESKTOP_CHAT_ID,
  digest,
  openDesktopStore,
  openStore,
} from "../src/workout-change-sets/store.js";

const ACCOUNT = "fictional-account";
const CHAT = "fictional-chat";
let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "workout-store-"));
});

afterEach(() => rm(dataDir, { recursive: true, force: true }));

function record(chatId: string, revision: number): RecordInput {
  return {
    version: 1,
    account: ACCOUNT,
    chatId,
    setId: "fictional-set",
    revision,
    settledTurns: [],
    state: { kind: "completed", finished: [] },
  };
}

it("keeps the last save of a chat after the store closes and opens again", async () => {
  const store = await openStore(dataDir, ACCOUNT);
  await store.save(record(CHAT, 1));
  await store.save(record(CHAT, 2));
  store.close();

  const reopened = await openStore(dataDir, ACCOUNT);
  try {
    expect([...reopened.records.values()]).toEqual([record(CHAT, 2)]);
  } finally {
    reopened.close();
  }
  const root = join(dataDir, "workout-change-sets");
  expect(await readdir(root)).toEqual([digest(ACCOUNT)]);
  expect(await readdir(join(root, digest(ACCOUNT)))).toEqual([`${digest(CHAT)}.json`]);
});

it("keeps the last save of the desktop chat after the store opens again", async () => {
  const store = await openDesktopStore(dataDir);
  await store.save(record(DESKTOP_CHAT_ID, 1));
  await store.save(record(DESKTOP_CHAT_ID, 2));

  const reopened = await openDesktopStore(dataDir);
  expect([...reopened.records.values()]).toEqual([record(DESKTOP_CHAT_ID, 2)]);
});

it("does not open the desktop chat when its record has another file name", async () => {
  const store = await openDesktopStore(dataDir);
  await store.save(record(DESKTOP_CHAT_ID, 1));
  const folder = join(dataDir, "workout-change-sets", DESKTOP_CHAT_ID);
  await rename(join(folder, `${digest(DESKTOP_CHAT_ID)}.json`), join(folder, "other.json"));
  await expect(openDesktopStore(dataDir)).rejects.toThrow("binding is invalid");
});
