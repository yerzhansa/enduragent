import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";

export const V1_ACTIVATED_FIXTURES = {
  "fixed week with an eFTP": "activated-fixed-week-with-an-eftp",
  "fixed week with a typed FTP and time off": "activated-fixed-week-with-a-typed-ftp-and-time-off",
  "flexible week with weekday rules and a duration cap":
    "activated-flexible-week-with-weekday-rules-and-a-duration-cap",
  "flexible week with an unavailable Thursday and no training":
    "activated-flexible-week-with-an-unavailable-thursday-and-no-training",
} as const;

export const V1_UNFINISHED_FIXTURES = [
  "in-progress-fitness",
  "in-progress-pending-check",
  "in-review-event",
] as const;

export type V1FixtureName =
  | (typeof V1_ACTIVATED_FIXTURES)[keyof typeof V1_ACTIVATED_FIXTURES]
  | (typeof V1_UNFINISHED_FIXTURES)[number];

export const V1_FIXTURE_TODAY = "1998-01-05";
export const V1_FIXTURE_NOW = Date.parse("1998-01-05T09:00:00.000Z");

const Cell = z.union([z.string(), z.number(), z.null()]);
type Row = Record<string, z.infer<typeof Cell>>;

const V1FixtureSchema = z
  .object({
    scenario: z.string().min(1),
    planId: z.string().optional(),
    creationId: z.string().optional(),
    status: z.enum(["in-progress", "review"]).optional(),
    version: z.number().int().positive().optional(),
    pendingCheck: z.string().optional(),
    tables: z.record(z.string(), z.array(z.record(z.string(), Cell))),
  })
  .strict();
export type V1Fixture = z.infer<typeof V1FixtureSchema>;

export function readV1Fixture(name: V1FixtureName): V1Fixture {
  const path = join(import.meta.dirname, "..", "fixtures", "plan-creation-v1", `${name}.json`);
  return V1FixtureSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

type Store = SqlStore & Pick<MigratorStore, "exec" | "transaction">;

async function keyColumnsOf(store: Store, table: string): Promise<string[]> {
  const columns = await store.all(`PRAGMA table_info("${table}")`);
  return columns.filter((column) => Number(column.pk) > 0).map((column) => String(column.name));
}

async function landRow(store: Store, table: string, row: Row): Promise<void> {
  const columns = Object.keys(row);
  const keys = await keyColumnsOf(store, table);
  const where = keys.map((key) => `"${key}" = ?`).join(" AND ");
  const existing =
    keys.length === 0
      ? undefined
      : await store.get(
          `SELECT * FROM "${table}" WHERE ${where}`,
          keys.map((key) => row[key] ?? null),
        );
  if (existing === undefined) {
    await store.run(
      `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      Object.values(row),
    );
  } else if (JSON.stringify(existing) !== JSON.stringify(row)) {
    await store.run(
      `UPDATE "${table}" SET ${columns.map((column) => `"${column}" = ?`).join(", ")} WHERE ${where}`,
      [...Object.values(row), ...keys.map((key) => row[key] ?? null)],
    );
  }
}

export async function loadV1Fixture(store: Store, name: V1FixtureName): Promise<V1Fixture> {
  const fixture = readV1Fixture(name);
  await store.transaction(async () => {
    await store.exec("PRAGMA defer_foreign_keys = ON");
    for (const [table, rows] of Object.entries(fixture.tables)) {
      for (const row of rows) await landRow(store, table, row);
    }
  });
  return fixture;
}
