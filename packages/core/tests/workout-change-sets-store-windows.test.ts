import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordInput } from "../src/workout-change-sets/record.js";
import { DESKTOP_CHAT_ID, openDesktopStore, openStore } from "../src/workout-change-sets/store.js";
import { checkWorkoutStore } from "../src/workout-change-sets/store-check.js";

const refused = vi.hoisted(() => ({ kinds: new Set<"directory" | "file">() }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const open: typeof actual.open = async (...args) => {
    const handle = await actual.open(...args);
    const kind = (await handle.stat()).isDirectory() ? "directory" : "file";
    if (refused.kinds.has(kind)) {
      handle.sync = async () => {
        throw Object.assign(new Error("EPERM: operation not permitted, fsync"), {
          code: "EPERM",
          errno: -4048,
          syscall: "fsync",
        });
      };
    }
    return handle;
  };
  return { ...actual, open };
});

const ACCOUNT = "fictional-account";
const CHAT = "fictional-chat";
const REFUSED = { code: "EPERM", syscall: "fsync" };
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
let dataDir: string;

function runOn(value: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { ...platform, value });
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "workout-store-windows-"));
});

afterEach(async () => {
  Object.defineProperty(process, "platform", platform);
  refused.kinds.clear();
  await rm(dataDir, { recursive: true, force: true });
});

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

describe("on Windows, which refuses to sync a folder", () => {
  beforeEach(() => {
    runOn("win32");
    refused.kinds.add("directory");
  });

  it("opens, saves over a record, closes and opens again", async () => {
    const store = await openStore(dataDir, ACCOUNT);
    await store.save(record(CHAT, 1));
    await store.save(record(CHAT, 2));
    store.close();

    const reopened = await openStore(dataDir, ACCOUNT);
    expect([...reopened.records.values()]).toEqual([record(CHAT, 2)]);
    reopened.close();
  });

  it("saves and reopens the desktop chat", async () => {
    const store = await openDesktopStore(dataDir);
    await store.save(record(DESKTOP_CHAT_ID, 1));
    await store.save(record(DESKTOP_CHAT_ID, 2));

    const reopened = await openDesktopStore(dataDir);
    expect([...reopened.records.values()]).toEqual([record(DESKTOP_CHAT_ID, 2)]);
  });

  it("passes the packaged self-test's store check", async () => {
    await expect(checkWorkoutStore()).resolves.toBeUndefined();
  });

  it("still fails a save whose record file cannot be synced", async () => {
    const store = await openDesktopStore(dataDir);
    refused.kinds.add("file");
    await expect(store.save(record(DESKTOP_CHAT_ID, 1))).rejects.toMatchObject(REFUSED);
    expect(store.records.size).toBe(0);
  });
});

it.each(["darwin", "linux"] as const)(
  "still fails to open on %s when a folder cannot be synced",
  async (value) => {
    runOn(value);
    refused.kinds.add("directory");
    await expect(openStore(dataDir, ACCOUNT)).rejects.toMatchObject(REFUSED);
    await expect(openDesktopStore(dataDir)).rejects.toMatchObject(REFUSED);
  },
);
