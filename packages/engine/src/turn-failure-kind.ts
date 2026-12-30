import type {
  AgentErrorKind,
  HeldTurnFailureKind,
  TurnFailureKind,
} from "@enduragent/coach-contract";
import type { TurnErrorClass } from "./host-ports.js";

const TURN_FAILURE_KINDS = {
  auth: "auth",
  reauth: "auth",
  payment_required: "billing",
  model_unavailable: "model",
  rate_limit: "rate",
  network: "network",
  timeout: "timeout",
  server_error: "network",
  free_data_policy: "data_policy",
  overflow: "other",
  invalid_request: "other",
  unknown: "other",
  budget: "other",
  cut: "other",
  aborted: null,
} as const satisfies Record<TurnErrorClass, TurnFailureKind | null>;

export function turnFailureKind(errorClass: TurnErrorClass): TurnFailureKind | null {
  return TURN_FAILURE_KINDS[errorClass];
}

const HELD_FAILURE_KINDS = {
  "provider-auth": "auth",
  "provider-credits": "billing",
  "openrouter-credits": "billing",
  "model-unavailable": "model",
  rate_limit: null,
  "provider-down": null,
  intervals: null,
  unknown: null,
  detached: null,
  "subscription-signed-out": null,
  "openrouter-free-data-policy": null,
  "free-coach-credits": "billing",
  "free-coach-other-device": "auth",
  "free-coach-unavailable": null,
  "provider-refused": null,
  "reply-cut": null,
} as const satisfies Record<AgentErrorKind, HeldTurnFailureKind | null>;

export function heldTurnFailureKind(kind: AgentErrorKind): HeldTurnFailureKind | null {
  return HELD_FAILURE_KINDS[kind];
}
