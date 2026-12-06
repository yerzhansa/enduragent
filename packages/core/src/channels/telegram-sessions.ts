import { createHash } from "node:crypto";
import { createReadStream, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export interface TelegramSessionFile {
  chatId: string;
  path: string;
  mtimeMs: number;
}

export interface TelegramSenders {
  readonly allowFrom: readonly string[];
  readonly primaryOperator: string | null;
}

export interface TelegramSessionLookup {
  readonly platform?: NodeJS.Platform;
  readonly senders?: TelegramSenders;
}

export interface SessionCandidate {
  chatId: string;
  lineCount: number;
  mtime: number;
  lastModified: string;
}

interface SessionFileName {
  readonly chatId: string;
  readonly name: string;
}

const PREFIX = "telegram:";
const SUFFIX = ".jsonl";

function windowsSessionFileNames(senders: TelegramSenders | undefined): SessionFileName[] {
  if (senders === undefined) return [];
  const chatIds = new Set(senders.allowFrom);
  if (senders.primaryOperator !== null) chatIds.add(senders.primaryOperator);
  return [...chatIds].map((chatId) => ({
    chatId,
    name: `${createHash("sha256").update(`${PREFIX}${chatId}`, "utf8").digest("hex")}${SUFFIX}`,
  }));
}

function posixSessionFileNames(sessionsDir: string): SessionFileName[] {
  let entries: string[];
  try {
    entries = readdirSync(sessionsDir);
  } catch {
    return [];
  }
  return entries
    .filter((name) => name.startsWith(PREFIX) && name.endsWith(SUFFIX))
    .map((name) => ({ chatId: name.slice(PREFIX.length, -SUFFIX.length), name }));
}

function modifiedAtMs(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

export function enumerateTelegramSessions(
  dataDir: string,
  lookup: TelegramSessionLookup = {},
): TelegramSessionFile[] {
  const sessionsDir = join(dataDir, "sessions");
  const names =
    (lookup.platform ?? process.platform) === "win32"
      ? windowsSessionFileNames(lookup.senders)
      : posixSessionFileNames(sessionsDir);
  return names.flatMap(({ chatId, name }) => {
    const path = join(sessionsDir, name);
    const mtimeMs = modifiedAtMs(path);
    return mtimeMs === null ? [] : [{ chatId, path, mtimeMs }];
  });
}

async function countLines(path: string): Promise<number> {
  let n = 0;
  let lastByte = -1;
  try {
    for await (const buf of createReadStream(path) as AsyncIterable<Buffer>) {
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] === 0x0a) n++;
        lastByte = buf[i];
      }
    }
  } catch {
    return 0;
  }
  if (lastByte !== -1 && lastByte !== 0x0a) n++;
  return n;
}

export async function readKnownSessions(
  dataDir: string,
  lookup: TelegramSessionLookup = {},
): Promise<SessionCandidate[]> {
  return Promise.all(
    enumerateTelegramSessions(dataDir, lookup).map(async (s) => ({
      chatId: s.chatId,
      lineCount: await countLines(s.path),
      mtime: s.mtimeMs,
      lastModified: new Date(s.mtimeMs).toISOString(),
    })),
  );
}
