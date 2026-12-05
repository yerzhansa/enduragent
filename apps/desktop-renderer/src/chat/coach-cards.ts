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
}

export function coachCardViews(
  items: readonly TimelinePageItem[],
): ReadonlyMap<string, CoachCardView> {
  const resolutions = new Map<string, KnownCoachCardResolution>();
  for (const { entry } of items) {
    if (entry.kind !== "card-resolved") continue;
    const parsed = KnownCoachCardResolutionSchema.safeParse(entry.resolution);
    if (parsed.success) resolutions.set(entry.cardId, parsed.data);
  }
  const views = new Map<string, CoachCardView>();
  for (const { entry, localDay } of items) {
    if (entry.kind !== "card") continue;
    const parsed = KnownCoachCardSchema.safeParse(entry.card);
    const occurredAtMs = Date.parse(entry.recordedAt);
    if (!parsed.success || !Number.isFinite(occurredAtMs)) continue;
    views.set(entry.cardId, {
      cardId: entry.cardId,
      occurredAtMs,
      localDay,
      card: parsed.data,
      resolution: resolutions.get(entry.cardId) ?? null,
    });
  }
  return views;
}
