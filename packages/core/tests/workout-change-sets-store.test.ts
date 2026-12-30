import { mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { RecordInput } from "../src/workout-change-sets/record.js";
import { DESKTOP_CHAT_ID, digest, openDesktopStore } from "../src/workout-change-sets/store.js";

const ACCOUNT = "fictional-account";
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

it("keeps the last save of the desktop chat after the store opens again", async () => {
  const store = await openDesktopStore(dataDir);
  await store.save(record(DESKTOP_CHAT_ID, 1));
  await store.save(record(DESKTOP_CHAT_ID, 2));

  const reopened = await openDesktopStore(dataDir);
  expect([...reopened.records.values()]).toEqual([record(DESKTOP_CHAT_ID, 2)]);
  const root = join(dataDir, "workout-change-sets");
  expect(await readdir(root)).toEqual([DESKTOP_CHAT_ID]);
  expect(await readdir(join(root, DESKTOP_CHAT_ID))).toEqual([`${digest(DESKTOP_CHAT_ID)}.json`]);
});

it("does not open the desktop chat when its record has another file name", async () => {
  const store = await openDesktopStore(dataDir);
  await store.save(record(DESKTOP_CHAT_ID, 1));
  const folder = join(dataDir, "workout-change-sets", DESKTOP_CHAT_ID);
  await rename(join(folder, `${digest(DESKTOP_CHAT_ID)}.json`), join(folder, "other.json"));
  await expect(openDesktopStore(dataDir)).rejects.toThrow("binding is invalid");
});
