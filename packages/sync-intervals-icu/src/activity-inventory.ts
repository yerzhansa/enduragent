export interface ActivityWindowInventory {
  readonly oldest: string;
  readonly newest: string;
  readonly complete: boolean;
  readonly externalIds: readonly string[];
}

function listedId(row: unknown): string | null {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return null;
  const id: unknown = (row as { readonly id?: unknown }).id;
  if (typeof id === "string" && id.length > 0) return id;
  if (typeof id === "number" && Number.isSafeInteger(id) && !Object.is(id, -0)) return String(id);
  return null;
}

export function inventoryActivityWindow(
  window: { readonly oldest: string; readonly newest: string },
  payload: unknown,
): ActivityWindowInventory {
  const rows: readonly unknown[] = Array.isArray(payload) ? payload : [];
  const ids = rows.map(listedId);
  const externalIds = [...new Set(ids.filter((id): id is string => id !== null))].sort();
  return Object.freeze({
    oldest: window.oldest,
    newest: window.newest,
    complete: Array.isArray(payload) && ids.every((id) => id !== null),
    externalIds: Object.freeze(externalIds),
  });
}
