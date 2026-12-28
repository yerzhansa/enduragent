import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { acquireInterprocessFileLock } from "../io/interprocess-file-lock-sync.js";
import { classifyWindowsPrivatePathDurability } from "../io/windows-private-path-policy.js";
import { recordSchema, type Record, type RecordInput } from "./record.js";

export const DESKTOP_CHAT_ID = "desktop";

export function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function syncDirectory(path: string): Promise<void> {
  if (
    process.platform === "win32" &&
    classifyWindowsPrivatePathDurability("directory-sync").kind === "unavailable"
  )
    return;
  const directory = await open(path, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

async function makeRoot(dataDir: string): Promise<string> {
  const root = join(dataDir, "workout-change-sets");
  await mkdir(root, { recursive: true, mode: 0o700 });
  await syncDirectory(dataDir);
  return root;
}

async function openRecords(root: string, folder: string, belongs: (record: Record) => boolean) {
  const dir = join(root, folder);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await syncDirectory(root);
  const records = new Map<string, Record>();
  for (const file of await readdir(dir)) {
    if (!file.endsWith(".json")) continue;
    const record = recordSchema.parse(JSON.parse(await readFile(join(dir, file), "utf8")));
    if (!belongs(record) || file !== `${digest(record.chatId)}.json`)
      throw new Error("Workout approval account binding is invalid.");
    records.set(record.chatId, record);
  }
  return {
    records,
    async save(record: RecordInput) {
      const validated = recordSchema.parse(record);
      const temporary = join(dir, `${randomUUID()}.tmp`);
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify(validated));
        await file.sync();
      } finally {
        await file.close();
      }
      try {
        await rename(temporary, join(dir, `${digest(record.chatId)}.json`));
        await syncDirectory(dir);
        records.set(record.chatId, validated);
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}

export async function openStore(dataDir: string, account: string) {
  const root = await makeRoot(dataDir);
  const ownership = await acquireInterprocessFileLock(join(root, "writer.lock"), { timeoutMs: 0 });
  try {
    const opened = await openRecords(root, digest(account), (record) => record.account === account);
    return { ...opened, close: () => ownership.release() };
  } catch (error) {
    ownership.release();
    throw error;
  }
}

export async function openDesktopStore(dataDir: string) {
  return openRecords(await makeRoot(dataDir), DESKTOP_CHAT_ID, () => true);
}
