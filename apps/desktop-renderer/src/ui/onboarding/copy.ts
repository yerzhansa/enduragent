import type { FreeCoachView } from "@enduragent/coach-contract";
import type { ClaudeCliState } from "../../onboarding/constants";
import { chatGptSignedIn, claudeCliReady, type OnboardingState } from "../../onboarding/machine";
import type { OnboardingLlmConfiguration } from "../../onboarding/bridge";
import { msg, type Message } from "@enduragent/i18n";
import type { ChatGptLoginRefusalReason } from "../../onboarding/constants";
import type { CoachSignInProvider } from "../../onboarding/coach-setup";
import type { SetupLane } from "../../onboarding/lanes";
import { FREE_COACH_NAME } from "../../free-coach/terms";
import type { ChatGptUiPhase, OnboardingErrorCode } from "../../onboarding/machine";
import { PLATFORM_COPY, platformCredentialEncryptionUnavailable } from "../../platform-copy";
import {
  FREE_COACH_COPY,
  FREE_COACH_STARTER_CREDITS_FALLBACK,
  freeCoachCountCopy,
} from "../free-coach/copy";
import {
  IDLE_OPENROUTER_SIGN_IN,
  type OpenRouterSignInView,
} from "../../onboarding/openrouter-sign-in";

export const ERROR_COPY: Readonly<Record<OnboardingErrorCode, Message>> = {
  "credential-required": msg("setup.error.credentialRequired", { chatgpt: "ChatGPT" }),
  "credential-save-failed": msg("setup.error.credentialSaveFailed"),
  "invalid-input": msg("setup.error.invalidInput"),
  "encryption-unavailable": platformCredentialEncryptionUnavailable(),
  "unsafe-backend": msg("setup.error.unsafeBackend"),
  "storage-failed": msg("setup.error.storageFailed"),
  "storage-uncertain": msg("setup.error.storageUncertain"),
  "runtime-unavailable": msg("setup.error.runtimeUnavailable"),
  "credential-status-unavailable": msg("setup.error.credentialStatusUnavailable"),
  "credential-reenter-required": msg("setup.error.credentialReenterRequired"),
  "configuration-unavailable": msg("setup.error.configurationUnavailable"),
  "model-selection-required": msg("setup.error.modelSelectionRequired"),
  "endpoint-invalid": msg("setup.error.endpointInvalid"),
  "model-runtime-unavailable": msg("setup.error.modelRuntimeUnavailable"),
  "claude-cli-check-failed": msg("setup.error.claudeCliCheckFailed", {
    product: "Enduragent",
    claudeCode: "Claude Code",
    computer: PLATFORM_COPY.computer,
  }),
  "training-account-mismatch": msg("setup.error.trainingAccountMismatch", {
    intervalsLower: "intervals.icu",
    computer: PLATFORM_COPY.computer,
  }),
  "intervals-sign-in-denied": msg("setup.error.intervalsSignInDenied", {
    intervals: "Intervals.icu",
  }),
  "intervals-sign-in-timed-out": msg("setup.error.intervalsSignInTimedOut"),
  "intervals-sign-in-unreachable": msg("setup.error.intervalsSignInUnreachable", {
    product: "Enduragent",
    intervals: "Intervals.icu",
  }),
  "intervals-sign-in-failed": msg("setup.error.intervalsSignInFailed", {
    intervals: "Intervals.icu",
  }),
  "intervals-sign-in-rejected": msg("setup.error.intervalsSignInRejected", {
    intervals: "Intervals.icu",
  }),
  "intervals-validation-unavailable": msg("setup.error.intervalsValidationUnavailable", {
    product: "Enduragent",
    intervals: "Intervals.icu",
  }),
  "intervals-owner-unavailable": msg("setup.error.intervalsOwnerUnavailable", {
    computer: PLATFORM_COPY.computer,
    product: "Enduragent",
    intervals: "Intervals.icu",
  }),
  "intervals-storage-uncertain": msg("setup.error.intervalsStorageUncertain", {
    product: "Enduragent",
  }),
  "intervals-runtime-unavailable": msg("setup.error.intervalsRuntimeUnavailable", {
    intervals: "Intervals.icu",
  }),
  "intervals-saved-not-active": msg("setup.error.intervalsSavedNotActive", {
    intervals: "Intervals.icu",
  }),
  "training-data-required": msg("setup.error.trainingDataRequired", {
    intervalsLower: "intervals.icu",
  }),
};

export const CLAUDE_CLI_LANE_COPY = msg("setup.ai.claude.detail", {
  computer: PLATFORM_COPY.computer,
  claudeCode: "Claude Code",
});

export const CLAUDE_CLI_RECHECK_LABEL = msg("setup.ai.claude.recheck");

export const CHATGPT_REFUSAL_COPY: Readonly<Record<ChatGptLoginRefusalReason, Message>> = {
  "already-in-progress": msg("setup.chatgpt.refusal.alreadyInProgress", { chatgpt: "ChatGPT" }),
  "callback-unavailable": msg("setup.chatgpt.refusal.callbackUnavailable"),
  "timed-out": msg("setup.chatgpt.refusal.timedOut", { chatgpt: "ChatGPT" }),
  cancelled: msg("setup.chatgpt.refusal.cancelled", { chatgpt: "ChatGPT" }),
  "exchange-failed": msg("setup.chatgpt.refusal.exchangeFailed", { chatgpt: "ChatGPT" }),
  "storage-failed": msg("setup.chatgpt.refusal.storageFailed", { chatgpt: "ChatGPT" }),
  "runtime-unavailable": msg("setup.chatgpt.refusal.runtimeUnavailable", { chatgpt: "ChatGPT" }),
};

export const SETUP_HEADING = msg("setup.heading");
export const SETUP_SETTINGS_HEADING = msg("setup.settingsHeading");

export const SETUP_CHAT_SUBTITLE = msg("setup.chatSubtitle", { telegram: "Telegram" });

export const SETUP_CHECKING_HEADING = msg("setup.checking.heading");

export const SETUP_CHECKING_SUBTITLE = msg("setup.checking.subtitle");

export const SETUP_STATUS_CHECKING_COPY = msg("setup.checking.status");

export const SETUP_ROW_CHECKING_SUBTITLE = msg("setup.checking.rowSubtitle");
export const SETUP_STATUS_UNAVAILABLE_COPY = msg("setup.statusUnavailable", {
  product: "Enduragent",
});

export const RETRY_SETUP_STATUS_LABEL = msg("setup.retryStatus");

export const SETUP_MENU_LABEL = msg("setup.ai.menuLabel");

export const SETUP_LANE_LABELS = {
  "claude-cli": "Claude Code",
  "openai-codex": "ChatGPT subscription",
  openrouter: "OpenRouter",
  "api-key": "API key",
  "free-coach": FREE_COACH_NAME,
} as const satisfies Readonly<Record<SetupLane, string>>;

export const SETUP_LANE_MENU_HINTS = {
  "claude-cli": msg("setup.ai.laneHint.claudeCli", { claude: "Claude" }),
  "openai-codex": msg("setup.ai.laneHint.openaiCodex"),
  openrouter: msg("setup.ai.laneHint.openrouter"),
  "api-key": msg("setup.ai.laneHint.apiKey", { providers: 9 }),
  "free-coach": freeCoachCountCopy("laneHint", FREE_COACH_STARTER_CREDITS_FALLBACK),
} as const satisfies Readonly<Record<SetupLane, Message>>;

export function freeCoachMenuHint(
  view: Pick<FreeCoachView, "selected" | "credits" | "catalog" | "state">,
): Message {
  if (view.selected && view.credits !== null) {
    return freeCoachCountCopy("creditsLeft", view.credits);
  }
  if (view.catalog?.freeGrants === "paused" || view.state === "paused") {
    return FREE_COACH_COPY.pausedSubtitle;
  }
  return freeCoachCountCopy(
    "laneHint",
    view.catalog?.starterCredits ?? FREE_COACH_STARTER_CREDITS_FALLBACK,
  );
}

export const AI_ROW_UNSET = {
  title: "AI that powers your coach",
  subtitle: "Required — Enduragent doesn't include one",
} as const;

export const AI_ROW_PREFIX = "Powers your coach";

export const AI_ROW_PENDING = {
  "claude-cli": "sign in from a terminal to finish",
  "openai-codex": "sign in to finish",
  openrouter: "sign in to finish",
  "api-key": "add a key to finish",
  "free-coach": "sign in to finish",
} as const satisfies Readonly<Record<SetupLane, string>>;

export const AI_TRIGGER_LABELS = {
  unset: msg("setup.ai.trigger.unset"),
  set: msg("setup.ai.trigger.set"),
} as const;

export const AI_SAVE_LABEL = msg("setup.ai.saveLabel");

export const AI_CANCEL_LABEL = msg("setup.ai.cancelLabel");

export const CHATGPT_CANCEL_LABEL = msg("setup.chatgpt.cancelLabel", { chatgpt: "ChatGPT" });

export const AI_PANEL_ANNOUNCEMENTS = {
  chatgpt: msg("setup.ai.announcement.chatgpt", { chatgpt: "ChatGPT" }),
  "api-key": msg("setup.ai.announcement.apiKey"),
  openrouter: msg("setup.ai.announcement.openrouter", { openrouter: "OpenRouter" }),
} as const;

export const AI_ROW_TOOLTIP = {
  label: msg("setup.ai.tooltip.label"),
  lead: msg("setup.ai.tooltip.lead", { product: "Enduragent" }),
  body: msg("setup.ai.tooltip.body", {
    computer: PLATFORM_COPY.computer,
    chatgpt: "ChatGPT",
    claudeCode: "Claude Code",
    openrouter: "OpenRouter",
  }),
} as const;

export function aiRowTooltipCopy(freeCoachOffered: boolean): {
  readonly label: Message;
  readonly lead: Message;
  readonly body: Message;
} {
  if (!freeCoachOffered) return AI_ROW_TOOLTIP;
  return {
    label: AI_ROW_TOOLTIP.label,
    lead: FREE_COACH_COPY.aiTooltipLead,
    body: FREE_COACH_COPY.aiTooltipBody,
  };
}

export const CHATGPT_SIGN_IN_LABEL = msg("setup.chatgpt.signIn", { chatgpt: "ChatGPT" });

export const CHATGPT_CANCEL_SIGN_IN_LABEL = msg("setup.chatgpt.cancelSignIn");

export const CHATGPT_RETRY_ACTIVATION_LABEL = msg("setup.chatgpt.retryActivation");

export const CHATGPT_ACTIVATION_FAILURE_COPY = msg("setup.chatgpt.activationFailure");

export const CHATGPT_PHASE_COPY: Readonly<
  Record<Exclude<ChatGptUiPhase, "idle" | "login-failed" | "activation-failed">, Message>
> = {
  "waiting-for-browser": msg("setup.chatgpt.phase.waitingForBrowser"),
  "completing-sign-in": msg("setup.chatgpt.phase.completingSignIn"),
  "signed-in": msg("setup.chatgpt.phase.signedIn"),
  "activating-coach": msg("setup.chatgpt.phase.activatingCoach"),
  ready: msg("setup.chatgpt.phase.ready"),
  "sign-in-expired": msg("setup.chatgpt.phase.signInExpired", { chatgpt: "ChatGPT" }),
};

export function chatGptPanelMessages(
  phase: ChatGptUiPhase,
  retryActivation: boolean,
): { readonly action: Message; readonly status: Message | null } {
  const action =
    phase === "waiting-for-browser" ||
    phase === "completing-sign-in" ||
    phase === "activating-coach"
      ? CHATGPT_PHASE_COPY[phase]
      : retryActivation
        ? CHATGPT_RETRY_ACTIVATION_LABEL
        : CHATGPT_SIGN_IN_LABEL;
  switch (phase) {
    case "activating-coach":
      return { action, status: msg("setup.ai.chatgptActivating") };
    case "activation-failed":
      return { action, status: CHATGPT_ACTIVATION_FAILURE_COPY };
    case "idle":
    case "login-failed":
      return { action, status: null };
    case "waiting-for-browser":
    case "completing-sign-in":
    case "signed-in":
    case "ready":
    case "sign-in-expired":
      return { action, status: CHATGPT_PHASE_COPY[phase] };
  }
}

export const CHATGPT_PANEL_HINT = msg("setup.chatgpt.hint", { openai: "OpenAI" });

export const API_KEY_PANEL_HINT = msg("setup.ai.apiKeyHint");

const OPENROUTER = { openrouter: "OpenRouter" } as const;

export const OPENROUTER_COPY = {
  hint: msg("setup.openrouter.hint", { ...OPENROUTER, computer: PLATFORM_COPY.computer }),
  signIn: msg("setup.openrouter.signIn", OPENROUTER),
  signInAgain: msg("setup.training.signInAgain"),
  signInAgainHint: msg("setup.openrouter.signInAgainHint", {
    ...OPENROUTER,
    computer: PLATFORM_COPY.computer,
  }),
  pasteInstead: msg("setup.openrouter.pasteInstead"),
  enterCode: msg("setup.openrouter.enterCode"),
  cancelSignIn: msg("setup.training.cancelSignIn"),
  waiting: msg("setup.training.waiting"),
  waitingHint: msg("setup.training.waitingHint", { product: "Enduragent" }),
  reopen: msg("setup.training.reopen"),
  completing: msg("setup.training.completing"),
  completingHint: msg("setup.openrouter.completingHint", { computer: PLATFORM_COPY.computer }),
  noCreditsHint: msg("setup.openrouter.noCredits.hint", OPENROUTER),
  checkAgain: msg("setup.ai.claude.recheck"),
  addCredits: msg("setup.openrouter.noCredits.addCredits"),
  noCreditsStatus: msg("setup.openrouter.noCredits.status", { product: "Enduragent" }),
  tryAgain: msg("setup.openrouter.tryAgain"),
  notFinished: msg("setup.openrouter.failed.notFinished"),
  unreachable: msg("setup.openrouter.failed.unreachable", OPENROUTER),
  savedHint: msg("setup.openrouter.failed.savedHint", { computer: PLATFORM_COPY.computer }),
  savedNotActive: msg("setup.openrouter.failed.savedNotActive"),
  retryActivation: msg("setup.chatgpt.retryActivation"),
  activating: msg("setup.chatgpt.phase.activatingCoach"),
  notSaved: msg("setup.openrouter.failed.notSaved", {
    ...OPENROUTER,
    computer: PLATFORM_COPY.computer,
  }),
  openKeys: msg("setup.openrouter.failed.openKeys", OPENROUTER),
  codeHeading: msg("setup.openrouter.code.heading"),
  codeHint: msg("setup.openrouter.code.hint", { product: "Enduragent" }),
  codeSteps: [
    msg("setup.openrouter.code.step1"),
    msg("setup.openrouter.code.step2", OPENROUTER),
    msg("setup.openrouter.code.step3", { product: "Enduragent" }),
  ],
  codeOpen: msg("setup.openrouter.code.open"),
  codeUse: msg("setup.openrouter.code.use"),
  codeStatus: msg("setup.openrouter.code.status"),
  codeNoCode: msg("setup.openrouter.code.noCode", OPENROUTER),
  codeExpired: msg("setup.openrouter.code.expired"),
  codeNew: msg("setup.openrouter.code.newCode"),
} as const;

export const TRAINING_ROW_TITLE = "Intervals.icu";

export const TRAINING_ROW_SUBTITLES = {
  connected: msg("setup.training.subtitle.connected"),
  missing: msg("setup.training.subtitle.missing"),
  notWorking: msg("setup.training.subtitle.notWorking"),
  savedRides: msg("setup.training.subtitle.savedRides", { computer: PLATFORM_COPY.computer }),
  rejected: msg("setup.training.subtitle.rejected", { intervals: "Intervals.icu" }),
  legacyKey: msg("setup.training.subtitle.legacyKey", {
    intervals: "Intervals.icu",
    computer: PLATFORM_COPY.computer,
  }),
} as const;

export function trainingConnectedAsSubtitle(name: string): Message {
  return msg("setup.training.subtitle.connectedAs", { name });
}

export const TRAINING_ROW_TOOLTIP = {
  label: msg("setup.training.tooltip.label", { intervals: "Intervals.icu" }),
  lead: "Intervals.icu",
  body: msg("setup.training.tooltip.body"),
} as const;

export const TRAINING_TRIGGER_LABELS = {
  disconnected: msg("setup.training.trigger.disconnected", { intervals: "Intervals.icu" }),
} as const;

export const TRAINING_CANCEL_LABEL = msg("setup.training.cancelLabel", {
  intervals: "Intervals.icu",
});

export const TRAINING_CONNECT_TITLE = msg("setup.training.connectTitle", {
  intervals: "Intervals.icu",
});

export const INTERVALS_PANEL_HINT = msg("setup.training.hint", {
  product: "Enduragent",
  intervals: "Intervals.icu",
});

export const TRAINING_SIGN_IN_LABEL = msg("setup.training.signIn", { intervals: "Intervals.icu" });

export const TRAINING_SIGN_IN_AGAIN_LABEL = msg("setup.training.signInAgain");

export const TRAINING_SIGN_IN_SHORT_LABEL = msg("setup.training.signInShort");

export const TRAINING_SIGN_IN_AGAIN_TITLE = msg("setup.training.signInAgainTitle", {
  intervals: "Intervals.icu",
});

export const TRAINING_LEGACY_KEY_COPY = {
  title: msg("setup.training.legacyTitle"),
  hint: msg("setup.training.legacyHint", {
    product: "Enduragent",
    intervals: "Intervals.icu",
    computer: PLATFORM_COPY.computer,
  }),
} as const;

export const INTERVALS_PRIVACY_POLICY_HREF = "https://enduragent.icu/privacy.html";

export const INTERVALS_DISCLOSURE = {
  title: msg("setup.training.disclosure.title", {
    product: "Enduragent",
    intervals: "Intervals.icu",
  }),
  items: [
    msg("setup.training.disclosure.reads"),
    msg("setup.training.disclosure.writes"),
    msg("setup.training.disclosure.ai", { product: "Enduragent" }),
    msg("setup.training.disclosure.keeps", {
      product: "Enduragent",
      intervals: "Intervals.icu",
      computer: PLATFORM_COPY.computer,
    }),
  ],
  privacy: msg("setup.training.disclosure.privacy"),
} as const;

export const TRAINING_SIGN_IN_PHASE_COPY = {
  "waiting-for-browser": {
    hint: msg("setup.training.waitingHint", { product: "Enduragent" }),
    status: msg("setup.training.waiting"),
  },
  "completing-sign-in": {
    hint: msg("setup.training.completingHint", { computer: PLATFORM_COPY.computer }),
    status: msg("setup.training.completing"),
  },
} as const;

export const TRAINING_CANCEL_SIGN_IN_LABEL = msg("setup.training.cancelSignIn");

export const TRAINING_REOPEN_SIGN_IN_LABEL = msg("setup.training.reopen");

export const IMPORT_FILES_LABEL = msg("setup.training.importFiles");

export const TELEGRAM_ROW_TITLE = "Telegram";

export const TELEGRAM_OPTIONAL_LABEL = msg("setup.telegram.optional");

export const TELEGRAM_AVAILABILITY_COPY = msg("setup.telegram.availability", {
  computer: PLATFORM_COPY.computer,
  product: "Enduragent",
  telegram: "Telegram",
});

export const TELEGRAM_UNAVAILABLE_COPY = msg("settings.telegram.feedback.unavailable", {
  telegram: "Telegram",
});

export const TELEGRAM_RETRY_LABEL = msg("settings.telegram.retry");

export const TELEGRAM_VERIFIED_PREFIX = msg("setup.telegram.verifiedPrefix");

export const TELEGRAM_CREATE_TITLE = msg("setup.telegram.createTitle", { botFather: "BotFather" });

export const TELEGRAM_CREATE_COPY_AFTER_BOTFATHER = msg("setup.telegram.createAfterBotFather", {
  product: "Enduragent",
});

export const TELEGRAM_CREATE_COPY = msg("setup.telegram.createCopy", {
  botFather: "@BotFather",
  product: "Enduragent",
});

export const TELEGRAM_DELETE_TITLE = msg("setup.telegram.deleteTitle", { telegram: "Telegram" });

export const TELEGRAM_DELETE_COPY = msg("setup.telegram.deleteCopy", {
  computer: PLATFORM_COPY.computer,
  telegram: "Telegram",
});

export const RETRY_SAVED_KEYS_LABEL = msg("setup.retrySavedKeys");

export const FOOTER_NOTE = msg("setup.footerNote", { computer: PLATFORM_COPY.computer });

export const PRIMARY_LABEL = msg("setup.startCoaching");

export function setupLaneMessage(
  lane: SetupLane,
): Message | "Claude Code" | "OpenRouter" | typeof FREE_COACH_NAME {
  switch (lane) {
    case "claude-cli":
      return "Claude Code";
    case "openrouter":
      return "OpenRouter";
    case "free-coach":
      return FREE_COACH_NAME;
    case "openai-codex":
      return msg("setup.ai.lane.chatgpt", { chatgpt: "ChatGPT" });
    case "api-key":
      return msg("setup.ai.lane.apiKey");
  }
}

export function aiRowMessageCopy(
  lane: SetupLane | null,
  wizard: OnboardingState,
  ready: boolean,
  identity = wizard.claudeCliIdentity,
  openRouter: OpenRouterSignInView = IDLE_OPENROUTER_SIGN_IN,
  freeCoachOffered = false,
): {
  readonly title: Message | "Claude Code" | "OpenRouter" | typeof FREE_COACH_NAME;
  readonly subtitle: Message;
} {
  if (lane === null)
    return {
      title: msg("setup.ai.title"),
      subtitle: freeCoachOffered
        ? FREE_COACH_COPY.aiSubtitle
        : msg("setup.ai.subtitle", { product: "Enduragent" }),
    };
  const title = setupLaneMessage(lane);
  if (!ready) {
    if (lane === "claude-cli" && wizard.claudeCliState === null && wizard.busy)
      return {
        title,
        subtitle: msg("setup.ai.pending.checkingClaude", { claudeCode: "Claude Code" }),
      };
    if (lane === "openai-codex" && wizard.chatGptCredentialState === "expired")
      return { title, subtitle: msg("setup.ai.pending.chatgptExpired") };
    if (lane === "openai-codex" && chatGptSignedIn(wizard))
      return { title, subtitle: msg("setup.ai.pending.activation") };
    if (lane === "openrouter" && openRouterKeySaved(wizard, openRouter))
      return { title, subtitle: msg("setup.ai.pending.activation") };
    switch (lane) {
      case "claude-cli":
        return { title, subtitle: msg("setup.ai.pending.claude") };
      case "openai-codex":
      case "openrouter":
      case "free-coach":
        return { title, subtitle: msg("setup.ai.pending.chatgpt") };
      case "api-key":
        return { title, subtitle: msg("setup.ai.pending.apiKey") };
    }
  }
  if (lane === "claude-cli" && wizard.claudeCliIdentity !== null)
    return {
      title,
      subtitle: msg("setup.ai.identity", { identity: identity ?? wizard.claudeCliIdentity }),
    };
  if (lane === "openrouter" && openRouter.credit === "never-paid")
    return { title, subtitle: msg("setup.ai.pending.openrouterCredits", OPENROUTER) };
  return { title, subtitle: msg("setup.ai.connected") };
}

function openRouterKeySaved(wizard: OnboardingState, openRouter: OpenRouterSignInView): boolean {
  return (
    wizard.credentialStatus.openrouter === "configured" ||
    (openRouter.signIn.phase === "failed" && openRouter.signIn.reason === "saved-not-active")
  );
}

export function claudeCliBadgeMessage(state: ClaudeCliState | null): Message {
  switch (state) {
    case "ready":
      return msg("setup.ai.claude.badge.ready");
    case "ready-api-key":
      return msg("setup.ai.claude.badge.readyApiKey");
    case "absent-binary":
      return msg("setup.ai.claude.badge.absentBinary");
    case "not-logged-in":
      return msg("setup.ai.claude.badge.notLoggedIn");
    case "api-key-token":
      return msg("setup.ai.claude.badge.apiKeyToken");
    case "disabled":
      return msg("setup.ai.claude.badge.disabled");
    case "working-area-unavailable":
      return msg("setup.ai.claude.badge.workingAreaUnavailable");
    case null:
      return msg("setup.ai.claude.badge.checking");
  }
}

export function claudeCliDetailMessage(state: ClaudeCliState | null): Message | null {
  switch (state) {
    case "ready":
      return null;
    case "ready-api-key":
      return null;
    case "absent-binary":
      return msg("setup.ai.claude.statusDetail.absentBinary", { claudeCode: "Claude Code" });
    case "not-logged-in":
      return msg("setup.ai.claude.statusDetail.notLoggedIn", {
        command: "claude",
        claudeCode: "Claude Code",
        product: "Enduragent",
        claude: "Claude",
      });
    case "api-key-token":
      return msg("setup.ai.claude.statusDetail.apiKeyToken", {
        command: "claude",
        claudeCode: "Claude Code",
      });
    case "disabled":
      return msg("setup.ai.claude.statusDetail.disabled", {
        computer: PLATFORM_COPY.computer,
        claude: "Claude",
      });
    case "working-area-unavailable":
      return msg("setup.ai.claude.statusDetail.workingAreaUnavailable", {
        product: "Enduragent",
        claude: "Claude",
      });
    case null:
      return msg("setup.ai.claude.statusDetail.checking", {
        computer: PLATFORM_COPY.computer,
        claudeCode: "Claude Code",
      });
  }
}

export function claudeCliNoteMessage(
  configuration: OnboardingLlmConfiguration | null,
  wizard: OnboardingState,
  lane: SetupLane | null,
): Message | null {
  if (
    !configuration?.providers.some((entry) => entry.provider === "claude-cli") ||
    lane !== "claude-cli" ||
    claudeCliReady(wizard)
  )
    return null;
  if (wizard.claudeCliState === null && !wizard.busy)
    return msg("setup.ai.claude.checkAgain", { claudeCode: "Claude Code" });
  return claudeCliDetailMessage(wizard.claudeCliState);
}

export function claudeCliIdentityMessage(value: string): Message | null {
  if (value === "Using Anthropic API key billing - usage is charged to your API account.")
    return msg("setup.ai.claude.identity.apiKey", { anthropic: "Anthropic" });
  if (value === "Signed in") return msg("setup.ai.claude.identity.signedIn");
  const emailPlan = /^Signed in as (.+) - Claude (.+) subscription$/u.exec(value);
  if (emailPlan !== null)
    return msg("setup.ai.claude.identity.emailPlan", {
      email: emailPlan[1],
      plan: emailPlan[2],
      claude: "Claude",
    });
  const plan = /^Signed in - Claude (.+) subscription$/u.exec(value);
  if (plan !== null)
    return msg("setup.ai.claude.identity.plan", { plan: plan[1], claude: "Claude" });
  const email = /^Signed in as (.+)$/u.exec(value);
  return email === null ? null : msg("setup.ai.claude.identity.email", { email: email[1] });
}

export function modelHintMessage(value: string): Message | null {
  switch (value) {
    case "recommended":
      return msg("setup.ai.modelHints.recommended");
    case "fast & cheap":
      return msg("setup.ai.modelHints.fastAndCheap");
    case "most capable":
      return msg("setup.ai.modelHints.mostCapable");
    case "balanced":
      return msg("setup.ai.modelHints.balanced");
    case "cheapest":
      return msg("setup.ai.modelHints.cheapest");
    case "experimental":
      return msg("setup.ai.modelHints.experimental");
    case "faster":
      return msg("setup.ai.modelHints.faster");
    case "fast":
      return msg("setup.ai.modelHints.fast");
    case "cheaper":
      return msg("setup.ai.modelHints.cheaper");
    case "one key, many models":
      return msg("setup.ai.modelHints.manyModels");
    case "cheap":
      return msg("setup.ai.modelHints.cheap");
    default:
      return null;
  }
}

export function modelLabelMessage(value: string): Message | null {
  const via = /^(.*) \(via (.*)\)$/u.exec(value);
  return via === null ? null : msg("setup.ai.modelVia", { model: via[1], provider: via[2] });
}

export const SIGN_IN_PROVIDER_NAMES = {
  openrouter: "OpenRouter",
  chatgpt: "ChatGPT",
  "free-coach": "Google",
} as const satisfies Readonly<Record<CoachSignInProvider, string>>;

export const COACH_SETUP_COPY = {
  eyebrow: msg("setup.coach.eyebrow"),
  title: msg("setup.coach.title"),
  aiTitle: msg("setup.coach.ai.title"),
  aiSubtitle: msg("setup.coach.ai.subtitle"),
  aiChoiceBelow: msg("setup.coach.ai.choiceBelow"),
  aiSigningInBelow: (provider: string): Message =>
    msg("setup.coach.ai.signingInBelow", { provider }),
  chooseAi: msg("setup.coach.ai.choose"),
  trainingTitle: msg("setup.coach.training.title"),
  optional: msg("setup.coach.training.optional"),
  trainingSubtitle: msg("setup.coach.training.subtitle"),
  connectIntervals: msg("setup.coach.training.connect", { intervalsLower: "intervals.icu" }),
  importFiles: msg("setup.coach.training.importFiles"),
  dismissRides: msg("setup.coach.rides.dismiss"),
} as const;

export const COACH_AI_PICKER_COPY = {
  title: msg("setup.coach.picker.title"),
  claudeBadge: msg("setup.coach.picker.claude.badge", { computer: PLATFORM_COPY.computer }),
  claudeHint: msg("setup.coach.picker.claude.hint", { computer: PLATFORM_COPY.computer }),
  claudeAction: msg("setup.coach.picker.claude.action", { claudeCode: "Claude Code" }),
  openRouterBadge: msg("setup.coach.picker.openrouter.badge"),
  openRouterHint: msg("setup.coach.picker.openrouter.hint"),
  openRouterAction: msg("setup.coach.picker.openrouter.action", { openrouter: "OpenRouter" }),
  openRouterInfoTitle: msg("setup.coach.picker.openrouter.infoTitle", {
    openrouter: "OpenRouter",
  }),
  openRouterInfoSteps: [
    msg("setup.coach.picker.openrouter.infoStep1", { openrouter: "OpenRouter" }),
    msg("setup.coach.picker.openrouter.infoStep2"),
    msg("setup.coach.picker.openrouter.infoStep3"),
  ],
  openRouterInfoNote: msg("setup.coach.picker.openrouter.infoNote", {
    openrouter: "OpenRouter",
    computer: PLATFORM_COPY.computer,
  }),
  chatGptHint: msg("setup.coach.picker.chatgpt.hint", { chatgpt: "ChatGPT" }),
  chatGptAction: msg("setup.coach.picker.chatgpt.action", { chatgpt: "ChatGPT" }),
  apiKeyInstead: msg("setup.coach.picker.apiKey"),
} as const;

export const COACH_RECEIPT_COPY = {
  connected: (provider: string): Message => msg("setup.coach.receipt.ai", { provider }),
  checking: (provider: string): Message => msg("setup.coach.receipt.aiChecking", { provider }),
  "not-answering": (provider: string): Message =>
    msg("setup.coach.receipt.aiNotAnswering", { provider }),
  unreachable: (provider: string): Message =>
    msg("setup.coach.receipt.aiUnreachable", { provider }),
  "key-failed": (provider: string): Message => msg("setup.coach.receipt.aiKeyFailed", { provider }),
  "no-credits-yet": (provider: string): Message =>
    msg("setup.coach.receipt.aiNoCredits", { provider }),
  "credits-ran-out": (provider: string): Message =>
    msg("setup.coach.receipt.aiCreditsRanOut", { provider }),
  "free-blocked": (provider: string): Message =>
    msg("setup.coach.receipt.aiFreeBlocked", { provider }),
  intervals: msg("setup.coach.receipt.training", { source: "intervals.icu" }),
  files: msg("setup.coach.receipt.trainingFiles"),
} as const;
