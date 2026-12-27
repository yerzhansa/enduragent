import type { UsageEvent } from "@enduragent/coach-contract";

export type UsageEventsLock =
  | { readonly kind: "variable"; readonly variable: string }
  | { readonly kind: "ci"; readonly variable: string };

export interface UsageEventsView {
  readonly canSend: boolean;
  readonly sharing: boolean;
  readonly lock: UsageEventsLock | null;
  readonly checkInOffBy: string | null;
}

export type UsageEventsChange = { readonly kind: "sharing"; readonly sharing: boolean };

export type RendererUsageEvent = Extract<
  UsageEvent,
  {
    readonly name:
      | "page_opened"
      | "provider_connected"
      | "intervals_connected"
      | "message_sent"
      | "plan_created"
      | "plan_creation_step_reached"
      | "plan_creation_week_accepted"
      | "plan_creation_discarded"
      | "plan_activate_pressed"
      | "plan_activate_finished"
      | "change_set_decided"
      | "life_happened_applied"
      | "life_happened_undone"
      | "keep_it_easy_decided"
      | "activity_review_opened"
      | "telegram_bot_connected"
      | "telegram_paired"
      | "telegram_disconnected"
      | "free_model_offered"
      | "free_model_used"
      | "buy_credits_clicked"
      | "setup_shown"
      | "sign_in_started";
  }
>;

export interface UsageEventsBridge {
  readUsageEvents(): Promise<UsageEventsView>;
  changeUsageEvents(change: UsageEventsChange): Promise<UsageEventsView>;
  recordUsageEvent(event: RendererUsageEvent): Promise<void>;
}

export interface UsageEventRecorder {
  record(event: RendererUsageEvent): void;
}
