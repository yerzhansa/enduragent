import {
  FREE_COACH_PROVIDER,
  isKeylessProvider,
  type AiCheckView,
  type SendingState,
} from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import type { SetupRowStatus } from "./SetupRow";

export interface AiCheckRow {
  readonly status: SetupRowStatus;
  readonly subtitle: Message;
}

export function aiCheckRow(
  sending: SendingState | undefined,
  check: AiCheckView | null | undefined,
  shown: string | null,
  name: (provider: string) => string,
): AiCheckRow | null {
  if (shown === null || shown === FREE_COACH_PROVIDER) return null;
  const provider = name(shown);
  if (sending?.kind === "ai-refused" && sending.provider === shown) {
    const subtitle =
      sending.failure === "model"
        ? msg("coachChat.notice.key.model")
        : sending.failure === "billing"
          ? shown === "openrouter"
            ? msg("coachChat.notice.key.billingOpenRouter", { provider })
            : msg("coachChat.notice.key.billing", { provider })
          : isKeylessProvider(shown)
            ? msg("coachChat.notice.signInEnded", { provider })
            : msg("coachChat.notice.key.auth", { provider });
    return { status: "attention", subtitle };
  }
  if (check == null || check.provider !== shown) return null;
  switch (check.status) {
    case "checking":
      return { status: "pending", subtitle: msg("setup.ai.check.checking", { provider }) };
    case "refused":
      return {
        status: "attention",
        subtitle: msg("coachChat.notice.check.refused", { provider }),
      };
    case "not-answering":
      return {
        status: "attention",
        subtitle: msg("coachChat.notice.check.notAnswering", { provider }),
      };
    case "unreachable":
      return {
        status: "attention",
        subtitle: msg("coachChat.notice.check.unreachable", { product: "Enduragent", provider }),
      };
    default:
      return null;
  }
}
