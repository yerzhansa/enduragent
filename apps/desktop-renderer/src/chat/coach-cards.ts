import {
  KnownCoachCardResolutionSchema,
  KnownCoachCardSchema,
  type KnownCoachCard,
  type KnownCoachCardResolution,
  type TimelinePageItem,
} from "@enduragent/coach-contract";

export interface CoachCardView {
  readonly cardId: string;
  readonly occurredAtMs: number;
  readonly localDay: string;
  readonly card: KnownCoachCard;
  readonly resolution: KnownCoachCardResolution | null;
  readonly resolvedAtMs: number | null;
}

export function coachCardViews(
  items: readonly TimelinePageItem[],
): ReadonlyMap<string, CoachCardView> {
  const resolutions = new Map<
    string,
    { readonly answer: KnownCoachCardResolution; readonly atMs: number }
  >();
  for (const { entry } of items) {
    if (entry.kind !== "card-resolved") continue;
    const parsed = KnownCoachCardResolutionSchema.safeParse(entry.resolution);
    const atMs = Date.parse(entry.recordedAt);
    if (parsed.success) resolutions.set(entry.cardId, { answer: parsed.data, atMs });
  }
  const views = new Map<string, CoachCardView>();
  for (const { entry, localDay } of items) {
    if (entry.kind !== "card") continue;
    const parsed = KnownCoachCardSchema.safeParse(entry.card);
    const occurredAtMs = Date.parse(entry.recordedAt);
    if (!parsed.success || !Number.isFinite(occurredAtMs)) continue;
    const resolved = resolutions.get(entry.cardId);
    views.set(entry.cardId, {
      cardId: entry.cardId,
      occurredAtMs,
      localDay,
      card: parsed.data,
      resolution: resolved?.answer ?? null,
      resolvedAtMs: resolved !== undefined && Number.isFinite(resolved.atMs) ? resolved.atMs : null,
    });
  }
  return views;
}
