import type { RendererUsageEventName, UsageEvent } from "@enduragent/coach-contract";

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

export type RendererUsageEvent = Extract<UsageEvent, { readonly name: RendererUsageEventName }>;

export interface UsageEventsBridge {
  readUsageEvents(): Promise<UsageEventsView>;
  changeUsageEvents(change: UsageEventsChange): Promise<UsageEventsView>;
  recordUsageEvent(event: RendererUsageEvent): Promise<void>;
}

export interface UsageEventRecorder {
  record(event: RendererUsageEvent): void;
}
