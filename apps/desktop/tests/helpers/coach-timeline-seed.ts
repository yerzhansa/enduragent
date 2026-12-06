import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openReadonlySqliteStorage, openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { formatCompactionNote } from "../../../../packages/engine/src/agent/compaction-note.js";
import {
  fixtureAttachmentPath,
  seedFixtureAttachments,
  writeFixtureHome,
  type FixtureHome,
} from "../../../../packages/coach/tests/helpers/coach-timeline-homes.js";

export { formatCompactionNote };

export const storePath = (athleteHome: string): string => join(athleteHome, "store", "store.db");

export const attachmentBytesPath = (athleteHome: string, attachmentId: string): string =>
  join(athleteHome, "archive", fixtureAttachmentPath(attachmentId));

export async function seedThreeConversations(athleteHome: string): Promise<FixtureHome> {
  const fixture = writeFixtureHome("three-conversations", athleteHome);
  for (const child of ["store", "archive"]) {
    await mkdir(join(athleteHome, child), { recursive: true, mode: 0o700 });
  }
  const store = openSqliteStorage(storePath(athleteHome));
  try {
    await runMigrations(store, MIGRATIONS);
    await seedFixtureAttachments(store, join(athleteHome, "archive"), fixture.seed.attachments);
  } finally {
    await store.close();
  }
  return fixture;
}

export async function writeDailyNote(athleteHome: string, day: string, text: string) {
  await mkdir(join(athleteHome, "memory"), { recursive: true, mode: 0o700 });
  await writeFile(join(athleteHome, "memory", `${day}.md`), text, { mode: 0o600 });
}

export async function countInStore(athleteHome: string, sql: string): Promise<number> {
  const store = openReadonlySqliteStorage(storePath(athleteHome));
  try {
    return Number((await store.get(sql))?.count);
  } finally {
    await store.close();
  }
}
