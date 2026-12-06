import { createHash } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TIMELINE_CHAT_ID } from "./records.js";

export const LEGACY_RETENTION_MS = 30 * 86_400_000;

const FLUSH_PENDING =
  /^\.flush-pending\.(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z)\.([a-f0-9]{64})$/u;

export interface LegacyDesktopFiles {
  readonly transcript: string | null;
  readonly session: string | null;
  readonly flushPendingResetIds: readonly string[];
  readonly all: readonly string[];
}

export function desktopDigest(): string {
  return createHash("sha256").update(TIMELINE_CHAT_ID, "utf8").digest("hex");
}

function names(directory: string): string[] {
  try {
    return readdirSync(directory).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export function listLegacyDesktopFiles(
  root: string,
  platform: NodeJS.Platform,
): LegacyDesktopFiles {
  const digest = desktopDigest();
  const transcripts = join(root, "transcripts");
  const sessions = join(root, "sessions");
  const transcriptNames = names(transcripts).filter((name) => name.startsWith(`${digest}.`));
  const sessionStems =
    platform === "win32" ? [digest, TIMELINE_CHAT_ID] : [TIMELINE_CHAT_ID, digest];
  const sessionNames = names(sessions).filter((name) =>
    sessionStems.some((stem) => name === `${stem}.jsonl` || name.startsWith(`${stem}.jsonl.`)),
  );
  const session = sessionStems.find((stem) => sessionNames.includes(`${stem}.jsonl`));
  const flushPendingResetIds = sessionNames.flatMap((name) => {
    const stem = sessionStems.find((candidate) => name.startsWith(`${candidate}.jsonl.`));
    const match =
      stem === undefined ? null : FLUSH_PENDING.exec(name.slice(`${stem}.jsonl`.length));
    return match?.[2] === undefined ? [] : [match[2]];
  });
  return {
    transcript: transcriptNames.includes(`${digest}.jsonl`)
      ? join(transcripts, `${digest}.jsonl`)
      : null,
    session: session === undefined ? null : join(sessions, `${session}.jsonl`),
    flushPendingResetIds,
    all: [
      ...transcriptNames.map((name) => join(transcripts, name)),
      ...sessionNames.map((name) => join(sessions, name)),
    ],
  };
}

export function deleteLegacyDesktopFiles(root: string, platform: NodeJS.Platform): number {
  const files = listLegacyDesktopFiles(root, platform).all;
  for (const file of files) rmSync(file, { force: true });
  return files.length;
}

export function chatQueuePath(root: string): string {
  return join(root, "chat-queues", `${desktopDigest()}.json`);
}
