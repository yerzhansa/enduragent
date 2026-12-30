import { DERIVED_TABLES } from "../store/dump.js";
import type { SqlStore } from "../store/ports.js";

export async function deleteAllDerivedRowsInTransaction(store: SqlStore): Promise<void> {
  await store.run("UPDATE ingest_incremental_state SET initialized=0 WHERE singleton=1");
  for (const table of DERIVED_TABLES) await store.exec(`DELETE FROM ${table}`);
}
