import { useEffect } from "react";
import { recordUsage } from "../../../usage-events/record";
import type { RendererUsageEvent } from "../../../usage-events/types";
import { askTheCoach } from "./text";

type Answered = Extract<RendererUsageEvent, { readonly name: "coach_card_answered" }>["properties"];

const shownCards = new Set<string>();

export function useCardShown(card: Answered["card"], cardId: string, open: boolean): void {
  useEffect(() => {
    if (!open || shownCards.has(cardId)) return;
    shownCards.add(cardId);
    recordUsage({ name: "coach_card_shown", properties: { card } });
  }, [card, cardId, open]);
}

export function cardAnswered(card: Answered["card"], answer: Answered["answer"]): void {
  recordUsage({ name: "coach_card_answered", properties: { card, answer } });
}

export function askFromCard(
  card: Answered["card"],
  answer: Answered["answer"],
  draft: string,
): void {
  cardAnswered(card, answer);
  recordUsage({ name: "ask_coach_opened", properties: { from: "coach-card" } });
  askTheCoach(draft);
}
