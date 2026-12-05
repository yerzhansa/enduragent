import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SqlStore } from "@enduragent/kernel/store";
import {
  COACH_TIMELINE_FIXTURE_DIR,
  readFixtureHome,
  type FixtureAttachmentSeed,
  type FixtureGolden,
  type FixtureSeed,
} from "../../../../tools/build-coach-timeline-fixtures.js";

export const COACH_TIMELINE_FIXTURE_NAMES = [
  "three-conversations",
  "deleted-past-chat-windows",
  "never-reset",
] as const;
export type CoachTimelineFixtureName = (typeof COACH_TIMELINE_FIXTURE_NAMES)[number];

export interface FixtureHome {
  readonly seed: FixtureSeed;
  readonly golden: FixtureGolden;
}

export interface CopiedFixtureHome extends FixtureHome {
  readonly root: string;
  readonly home: string;
}

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

function readFixtureSeed(name: CoachTimelineFixtureName): FixtureSeed {
  return JSON.parse(
    readFileSync(join(COACH_TIMELINE_FIXTURE_DIR, name, "seed.json"), "utf8"),
  ) as FixtureSeed;
}

export function fixtureRunsHere(name: CoachTimelineFixtureName): boolean {
  return process.platform !== "win32" || readFixtureSeed(name).platform === "win32";
}

export function writeFixtureHome(name: CoachTimelineFixtureName, home: string): FixtureHome {
  const source = join(COACH_TIMELINE_FIXTURE_DIR, name);
  for (const [relative, bytes] of readFixtureHome(source)) {
    const parts = relative.split("/");
    let directory = home;
    for (const part of parts.slice(0, -1)) {
      directory = join(directory, part);
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      chmodSync(directory, 0o700);
    }
    const target = join(home, relative);
    writeFileSync(target, bytes, { mode: 0o600 });
    chmodSync(target, 0o600);
  }
  return {
    seed: readFixtureSeed(name),
    golden: JSON.parse(readFileSync(join(source, "golden.json"), "utf8")) as FixtureGolden,
  };
}

export function copyFixtureHome(name: CoachTimelineFixtureName): CopiedFixtureHome {
  const root = mkdtempSync(join(tmpdir(), `coach-timeline-${name}-`));
  const home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  return { root, home, ...writeFixtureHome(name, home) };
}

export function fixtureAttachmentPath(attachmentId: string): string {
  return `chat-attachments/${sha256("desktop")}/${attachmentId}`;
}

export async function seedFixtureAttachments(
  store: Pick<SqlStore, "run">,
  objectRoot: string,
  attachments: readonly FixtureAttachmentSeed[],
): Promise<void> {
  const ordinals = new Map<string, number>();
  for (const attachment of attachments) {
    const at = Date.parse(attachment.createdAt);
    const relativePath = fixtureAttachmentPath(attachment.attachmentId);
    mkdirSync(join(objectRoot, "chat-attachments", sha256("desktop")), {
      recursive: true,
      mode: 0o700,
    });
    writeFileSync(join(objectRoot, relativePath), "abc", { mode: 0o600 });
    await store.run(
      "INSERT INTO chat_attachment_object (id, conversation_id, conversation_key, sha256, byte_size, relative_path, status, failure_code, created_at_ms, updated_at_ms) VALUES (?, 'desktop', ?, ?, 3, ?, 'durable', NULL, ?, ?)",
      [
        `obj-${attachment.attachmentId}`,
        sha256("desktop"),
        sha256(attachment.attachmentId),
        relativePath,
        at,
        at,
      ],
    );
    await store.run(
      "INSERT INTO chat_attachment (id, schema_version, conversation_id, object_id, kind, display_name, media_type, extension, byte_size, sha256, status, state_json, message_id, created_at_ms, updated_at_ms) VALUES (?, 1, 'desktop', ?, 'document', ?, 'text/plain', 'txt', 3, ?, 'sent', NULL, ?, ?, ?)",
      [
        attachment.attachmentId,
        `obj-${attachment.attachmentId}`,
        attachment.displayName,
        sha256(attachment.attachmentId),
        attachment.messageId,
        at,
        at,
      ],
    );
    const ordinal = ordinals.get(attachment.messageId) ?? 0;
    ordinals.set(attachment.messageId, ordinal + 1);
    await store.run(
      "INSERT INTO chat_message_attachment (message_id, conversation_id, attachment_id, ordinal, created_at_ms) VALUES (?, 'desktop', ?, ?, ?)",
      [attachment.messageId, attachment.attachmentId, ordinal, at],
    );
  }
}
