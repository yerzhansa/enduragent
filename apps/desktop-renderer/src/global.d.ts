interface EnduragentAuth {
  readonly platform: DesktopPlatformProjection;
  onOpenSettings(listener: () => void): () => void;
  getDaemonConnection(failedGeneration?: number): Promise<{
    readonly url: `ws://127.0.0.1:${number}/rpc`;
    readonly rendererCapability: string;
    readonly generation: number;
  }>;
  initialSetupStatusSettled(input: { readonly generation: number }): Promise<void>;
  getTimelinePage(
    input: import("@enduragent/coach-contract").GetTimelinePageRpcParams,
  ): Promise<import("@enduragent/coach-contract").GetTimelinePageRpcResult>;
  answerCoachCard(
    input: import("@enduragent/coach-contract").AnswerCoachCardRpcParams,
  ): Promise<import("@enduragent/coach-contract").AnswerCoachCardRpcResult>;
  getConversationHistory(): Promise<
    import("@enduragent/coach-contract").ConversationHistoryRpcResult
  >;
  deleteConversationHistory(
    scope: import("@enduragent/coach-contract").ConversationHistoryScope,
  ): Promise<import("@enduragent/coach-contract").DeleteConversationHistoryRpcResult>;
  getConversationMigration(): Promise<
    import("@enduragent/coach-contract").ConversationMigrationRpcResult
  >;
  retryConversationMigration(): Promise<
    import("@enduragent/coach-contract").ConversationMigrationRpcResult
  >;
  getPlanningReadModel(): Promise<DesktopPlanningReadModel>;
  credentialStatuses(): Promise<readonly CredentialSlotStatus[]>;
  retryFailedCredentials(): Promise<readonly CredentialSlotStatus[]>;
  writeCredential(input: {
    readonly slot: DesktopCredentialSlot;
    readonly value: string;
    readonly selection?: OnboardingLlmSelection;
  }): Promise<CredentialWriteResult>;
  signInWithIntervals(): Promise<DesktopIntervalsCredentialMutationResult>;
  cancelIntervalsSignIn(): Promise<boolean>;
  reopenIntervalsSignIn(): Promise<boolean>;
  onIntervalsSignInProgress(
    listener: (phase: "waiting-for-browser" | "completing-sign-in") => void,
  ): () => void;
  onIntervalsSignInSettled(listener: () => void): () => void;
  openRouterSignIn(input: OpenRouterSignInInput): Promise<OpenRouterSignInResult>;
  startOpenRouterCodeSignIn(input: OpenRouterSignInInput): Promise<OpenRouterSignInResult>;
  useCopiedOpenRouterCode(operationId: string): Promise<OpenRouterSignInResult>;
  cancelOpenRouterSignIn(operationId: string): Promise<boolean>;
  reopenOpenRouterSignIn(operationId: string): Promise<boolean>;
  openRouterFreeRoute(): Promise<OpenRouterFreeRouteView>;
  useOpenRouterFreeModel(): Promise<OpenRouterFreeRouteView | null>;
  openOpenRouterPage(page: "credits" | "keys" | "privacy"): Promise<boolean>;
  onOpenRouterSignInProgress(listener: (progress: OpenRouterSignInProgress) => void): () => void;
  freeCoachOffered(): Promise<boolean>;
  freeCoachSignIn(): Promise<FreeCoachSignInAnswer>;
  freeCoachCancel(): Promise<boolean>;
  freeCoachReopen(): Promise<boolean>;
  freeCoachSignOut(): Promise<FreeCoachSignOutAnswer>;
  freeCoachDelete(): Promise<FreeCoachDeleteAnswer>;
  freeCoachReadCatalog(): Promise<boolean>;
  deleteCredential(input: {
    readonly credential: DesktopCredentialId;
  }): Promise<CredentialDeleteResult>;
  credentialRecoveryStatus(): Promise<CredentialRecoveryStatus>;
  retryCredentialRecovery(): Promise<CredentialRecoveryStatus>;
  resetAllCredentials(): Promise<CredentialResetResult>;
  llmConfiguration(): Promise<OnboardingLlmConfiguration>;
  applyLlmSelection(input: OnboardingLlmSelection): Promise<OnboardingLlmSelectionResult>;
  chatgptStatus(): Promise<ChatGptStatus>;
  chatgptLogin(input: ChatGptLoginInput): Promise<ChatGptLoginResult>;
  cancelChatgptLogin(operationId: string): Promise<ChatGptCancelLoginResult>;
  onChatgptLoginProgress(listener: (progress: ChatGptLoginProgress) => void): () => void;
  claudeCliStatus(): Promise<ClaudeCliStatus>;
  claudeCliRecheck(): Promise<ClaudeCliStatus>;
  setAppearance(appearance: "system" | "light" | "dark"): void;
  chooseImportFiles(): Promise<readonly string[]>;
  chooseChatAttachments(): Promise<readonly DesktopAttachmentAdmission[]>;
  pasteChatAttachment(): Promise<readonly DesktopAttachmentAdmission[]>;
  onDroppedChatAttachments(
    listener: (event: DesktopDroppedChatAttachmentEvent) => boolean | void,
  ): () => void;
  exportTrainingFile(input: DesktopTrainingExportRequest): Promise<DesktopTrainingExportResult>;
  onDroppedImportFiles(listener: (paths: readonly string[]) => void): () => void;
  getUpdateState(): Promise<DesktopUpdateState>;
  checkForUpdates(): Promise<DesktopUpdateState>;
  restartToUpdate(): Promise<DesktopUpdateState>;
  readStartAtLogin(): Promise<import("./calendar/settings-controller").StartAtLoginReply>;
  setStartAtLogin(
    enabled: boolean,
  ): Promise<import("./calendar/settings-controller").StartAtLoginReply>;
  onUpdateState(listener: (state: DesktopUpdateState) => void): () => void;
  readUsageEvents(): Promise<import("./usage-events/types").UsageEventsView>;
  changeUsageEvents(
    change: import("./usage-events/types").UsageEventsChange,
  ): Promise<import("./usage-events/types").UsageEventsView>;
  recordUsageEvent(event: import("./usage-events/types").RendererUsageEvent): Promise<void>;
  submitAthleteFeedback(input: {
    readonly text: string;
  }): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: "invalid" | "rejected" | "unavailable" }
  >;
}

type DesktopPlatformProjection = import("./platform-copy").DesktopPlatformProjection;
type DesktopAttachmentAdmission = import("@enduragent/coach-contract").AttachmentAdmissionReadModel;
type DesktopDroppedChatAttachmentEvent =
  | { readonly phase: "started"; readonly operationId: string }
  | {
      readonly phase: "settled";
      readonly operationId: string;
      readonly results: readonly DesktopAttachmentAdmission[] | null;
    };
type DesktopAttachmentReference = import("@enduragent/coach-contract").ChatAttachmentReference;
type DesktopPlanningReadModel = import("@enduragent/coach-contract").PlanningReadModel;
type CredentialRecoveryStatus = import("./onboarding/bridge").CredentialRecoveryStatus;
type OpenRouterSignInInput = import("./onboarding/bridge").OpenRouterSignInInput;
type OpenRouterSignInResult = import("./onboarding/bridge").OpenRouterSignInResult;
type OpenRouterFreeRouteView = import("./onboarding/bridge").OpenRouterFreeRouteView;
type OpenRouterSignInProgress = import("./onboarding/bridge").OpenRouterSignInProgress;
type CredentialResetResult = import("./onboarding/bridge").CredentialResetResult;
type FreeCoachSignInAnswer = import("./free-coach/bridge").FreeCoachSignInAnswer;
type FreeCoachSignOutAnswer = import("./free-coach/bridge").FreeCoachSignOutAnswer;
type FreeCoachDeleteAnswer = import("./free-coach/bridge").FreeCoachDeleteAnswer;

type DesktopTrainingExportRequest =
  | {
      readonly kind: "activity";
      readonly canonicalActivityId: string;
      readonly localDate: string;
      readonly format: "fit" | "gpx";
    }
  | {
      readonly kind: "workout-archive";
      readonly oldest: string;
      readonly newest: string;
      readonly format: "zwo" | "mrc" | "erg" | "fit";
    };

type DesktopTrainingExportRefusalReason =
  | "not-configured"
  | "source-not-found"
  | "ambiguous-source"
  | "provider-unavailable"
  | "not-supported"
  | "rate-limited"
  | "network"
  | "timeout"
  | "response-too-large"
  | "invalid-response"
  | "write-failed"
  | "commit-uncertain";

type DesktopTrainingExportResult =
  | { readonly status: "cancelled" }
  | { readonly status: "saved"; readonly byteLength: number }
  | { readonly status: "refused"; readonly reason: DesktopTrainingExportRefusalReason };

interface DesktopUpdateDownloadProgress {
  readonly percent: number;
  readonly transferredBytes: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
}

type DesktopUpdateState =
  | { readonly status: "disabled" | "store-managed" | "idle" | "checking" | "current" }
  | {
      readonly status: "downloading";
      readonly version: string;
      readonly progress?: DesktopUpdateDownloadProgress;
    }
  | {
      readonly status: "preparing" | "downloaded" | "installing";
      readonly version: string;
    }
  | { readonly status: "restart-required"; readonly stage: "check" | "download" }
  | { readonly status: "failed"; readonly stage: "check" | "download" };

type DesktopCredentialSlot =
  | "anthropic"
  | "openrouter"
  | "openai"
  | "google"
  | "deepseek"
  | "qwen"
  | "minimax"
  | "kimi"
  | "zai"
  | "intervals-icu"
  | "enduragent-free";

type DesktopCredentialId = DesktopCredentialSlot | "openai-codex";

type LlmProvider =
  | Exclude<DesktopCredentialSlot, "intervals-icu">
  | "openai-codex"
  | "claude-cli"
  | "codex-agent"
  | "enduragent-free";

interface OnboardingLlmModelOption {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
}

interface OnboardingLlmProviderConfiguration {
  readonly provider: LlmProvider;
  readonly defaultModel: string;
  readonly models: readonly OnboardingLlmModelOption[];
  readonly defaultBaseUrl?: string;
}

type SavedModel = { readonly provider: LlmProvider; readonly model: string } & (
  | { readonly kind: "listed" }
  | { readonly kind: "retired"; readonly replacedBy: string | null }
  | { readonly kind: "custom" }
);

interface OnboardingLlmConfiguration {
  readonly schemaVersion: 1;
  readonly catalogRevision: number;
  readonly providers: readonly OnboardingLlmProviderConfiguration[];
  readonly active: SavedModel | null;
}

type OnboardingLlmEndpointSelection =
  | { readonly mode: "automatic" }
  | { readonly mode: "default" }
  | { readonly mode: "custom"; readonly value: string };

interface OnboardingLlmSelection {
  readonly catalogRevision: number;
  readonly provider: LlmProvider;
  readonly model: string;
  readonly endpoint: OnboardingLlmEndpointSelection;
}

interface ChatGptLoginInput {
  readonly operationId: string;
  readonly selection: OnboardingLlmSelection;
}

type OnboardingLlmSelectionResult =
  | { readonly status: "configured"; readonly runtimeReady: true }
  | {
      readonly status: "stale-draft";
      readonly reason: "catalog-unavailable";
      readonly selection: OnboardingLlmSelection;
    }
  | {
      readonly status: "refused";
      readonly reason: "invalid-input" | "credential-required" | "runtime-unavailable";
    };

type CredentialState = "missing" | "configured" | "re-prompt";
type CredentialRuntimeState = "active" | "waiting" | "stored-inactive" | "failed" | "retired";

interface CredentialSlotStatus {
  readonly slot: DesktopCredentialSlot;
  readonly state: CredentialState;
  readonly runtimeState: CredentialRuntimeState | null;
}

type ChatGptStatus =
  | { readonly state: "configured" | "absent"; readonly runtimeReady: boolean }
  | {
      readonly state: "configured";
      readonly runtimeReady: false;
      readonly reason: "sign-in-expired";
    };

type ClaudeCliState =
  | "absent-binary"
  | "not-logged-in"
  | "api-key-token"
  | "ready"
  | "ready-api-key"
  | "disabled"
  | "working-area-unavailable";

interface ClaudeCliStatus {
  readonly state: ClaudeCliState;
  readonly email?: string;
  readonly plan?: string;
  readonly version?: string;
}

type ChatGptLoginResult =
  | { readonly status: "stored"; readonly operationId: string }
  | {
      readonly status: "stale-draft";
      readonly operationId: string;
      readonly reason: "catalog-unavailable";
      readonly selection: OnboardingLlmSelection;
    }
  | {
      readonly status: "refused";
      readonly operationId: string;
      readonly reason:
        | "already-in-progress"
        | "callback-unavailable"
        | "timed-out"
        | "cancelled"
        | "exchange-failed"
        | "storage-failed"
        | "runtime-unavailable";
    };

interface ChatGptLoginProgress {
  readonly operationId: string;
  readonly phase: "waiting-for-browser" | "completing-sign-in";
}

interface ChatGptCancelLoginResult {
  readonly status: "cancelling" | "not-active";
  readonly operationId: string;
}

type CredentialWriteResult =
  | {
      readonly slot: DesktopCredentialSlot;
      readonly status: "configured";
      readonly runtimeReady: boolean;
    }
  | {
      readonly slot: DesktopCredentialSlot;
      readonly status: "stale-draft";
      readonly reason: "catalog-unavailable";
      readonly selection: OnboardingLlmSelection;
    }
  | {
      readonly slot: DesktopCredentialSlot;
      readonly status: "refused";
      readonly reason:
        | "invalid-input"
        | "encryption-unavailable"
        | "unsafe-backend"
        | "storage-failed"
        | "runtime-unavailable"
        | "training-account-mismatch";
    }
  | {
      readonly slot: DesktopCredentialSlot;
      readonly status: "uncertain";
      readonly reason: "storage-uncertain";
    };

type CredentialDeleteResult =
  | {
      readonly credential: Exclude<DesktopCredentialId, "intervals-icu">;
      readonly status: "deleted";
      readonly cleanupPending: boolean;
    }
  | {
      readonly credential: "intervals-icu";
      readonly status: "deleted";
      readonly cleanupPending: boolean;
      readonly revoke: "revoked" | "already-invalid" | "not-signed-in" | "failed";
    }
  | {
      readonly credential: DesktopCredentialId;
      readonly status: "refused";
      readonly reason:
        | "not-found"
        | "managed-by-environment"
        | "encryption-unavailable"
        | "storage-failed"
        | "runtime-unavailable"
        | "runtime-state-diverged";
    }
  | {
      readonly slot: DesktopCredentialSlot;
      readonly status: "uncertain";
      readonly reason: "storage-uncertain";
    };

interface DesktopIntervalsCredentialStatus {
  readonly slot: "intervals-icu";
  readonly state: CredentialState;
  readonly runtimeState: CredentialRuntimeState | null;
}

type DesktopIntervalsCredentialMutationRefusalReason =
  | "sign-in-denied"
  | "sign-in-failed"
  | "sign-in-timed-out"
  | "sign-in-cancelled"
  | "sign-in-unreachable"
  | "credential-rejected"
  | "malformed-athlete-response"
  | "validation-timeout"
  | "validation-aborted"
  | "validation-unavailable"
  | "training-account-mismatch"
  | "owner-unresolved"
  | "store-unavailable"
  | "encryption-unavailable"
  | "unsafe-backend"
  | "storage-failed"
  | "runtime-unavailable";

type DesktopIntervalsCredentialMutationResult =
  | {
      readonly outcome: "applied";
      readonly current: DesktopIntervalsCredentialStatus;
      readonly athleteName?: string;
    }
  | {
      readonly outcome: "refused";
      readonly reason: DesktopIntervalsCredentialMutationRefusalReason;
      readonly current: DesktopIntervalsCredentialStatus;
    }
  | {
      readonly outcome: "saved-not-active";
      readonly current: DesktopIntervalsCredentialStatus;
    }
  | {
      readonly outcome: "uncertain";
      readonly reason: "storage-uncertain";
      readonly current: DesktopIntervalsCredentialStatus;
    };

interface Window {
  readonly enduragentAuth: EnduragentAuth;
}

interface WindowEventMap {
  readonly "enduragent-lifecycle": CustomEvent<{
    readonly status: "ready" | "recovering" | "terminal" | "closing";
    readonly generation: number;
  }>;
}

declare const __ENDURAGENT_APP_VERSION__: string;

declare module "*.css" {}
