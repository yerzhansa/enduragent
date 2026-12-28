export type { BinaryConfig } from "./binary.js";
export { getCoachHome } from "./coach-home.js";

export { runSetup } from "./setup.js";

export { runBinary } from "./run-binary.js";
export type { PreparedCoachComposition, RunBinaryHooks } from "./run-binary.js";
export { reportFatal } from "./process-guard.js";

export type {
  CoreDeps,
  DerivedPreserveTokens,
  IntervalsActivityType,
  MemorySectionSpec,
  Person,
  PreserveTokens,
  Sport,
  SportId,
  SportMemoryShape,
  SportPersona,
  ToolRegistration,
} from "./sport.js";
export {
  createCoreToolsWithSportConfig,
  createMemoryQueryTool,
  createMemoryReadTool,
  createMemorySnapshot,
  createMemoryTools,
  createPureCoreIntervalsTools,
  getEffectiveSections,
  mergeSportSkills,
} from "./sport.js";

export * from "./reference/index.js";
export { bootstrapReference } from "./reference/runtime.js";
export type { BootstrapReferenceDeps, ReferenceRuntime } from "./reference/runtime.js";
export { wrapFetchWithSignal } from "./reference/sync/intervals-client-factory.js";
export { makeAbortableClient, makeChatClient } from "./reference/sync/intervals-client-factory.js";

export {
  appendUsageLine,
  readUsageLedger,
  USAGE_LEDGER_FILE,
  USAGE_LEDGER_MAX_BYTES,
  type UsageLedgerReadResult,
} from "./usage-ledger.js";
export { usageLedgerPort } from "./usage-ledger-port.js";
export { atomicWriteJson } from "./io/atomic-write-json.js";
export {
  MODEL_CATALOG_ENDPOINT,
  MODEL_CATALOG_REFRESH_INTERVAL_MS,
  MODEL_CATALOG_REQUEST_TIMEOUT_MS,
  MODEL_CATALOG_RESPONSE_LIMIT_BYTES,
  openModelCatalog,
  readAcceptedInstallationCatalog,
  resolveModelCatalogPaths,
} from "./model-catalog-owner.js";
export {
  acceptModelCatalogSnapshot,
  bundledAcceptedCatalog,
  evaluateModelCatalogCandidate,
  modelCatalogSelectorConfiguration,
} from "./model-catalog.js";
export type {
  AcceptedModelCatalogRecord,
  EffectiveCatalogModel,
  EffectiveCatalogProvider,
  EffectiveModelCatalog,
  ModelCatalogCandidateEvaluation,
  ModelCatalogSelectorConfiguration,
  ModelCatalogSelectorProvider,
} from "./model-catalog.js";
export {
  CONSERVATIVE_MODEL_CONTEXT_WINDOW_TOKENS,
  persistResolvedModelProfiles,
  resolveModelRuntimeGeneration,
  SELECTED_MODEL_PROFILES_FILE,
} from "./model-runtime-generation.js";
export type {
  ModelRuntimeGeneration,
  ResolveModelRuntimeGenerationInput,
} from "./model-runtime-generation.js";
export type {
  LocalModelCatalogOrigin,
  LocalModelCatalogSnapshot,
  ModelCatalog,
  ModelCatalogDiagnostics,
  ModelCatalogLifecycleOutcome,
  ModelCatalogOpenInput,
  ModelCatalogPaths,
  ModelCatalogRefreshOutcome,
  ModelCatalogRefreshRetainedReason,
} from "./model-catalog-owner.js";

export {
  createSubsystemLogger,
  createSubsystemLoggers,
  redactObject,
  REDACTION_SENTINEL,
  serializeError,
  LOG_LEVELS,
  normalizeLogLevel,
} from "./logging/index.js";
export type { LogLine, LogLevel, SubsystemLogger, Subsystem } from "./logging/index.js";

export type { MemorySnapshot, MemoryStore, MemoryWriteSource } from "./memory.js";
export { Memory, type MemoryOptions } from "./memory/store.js";
export {
  removeCompactionSummaries,
  type CompactionCleanupOptions,
} from "./memory/compaction-cleanup.js";
export type { MemoryJournalEntry } from "./memory/journal.js";

export type { EnvSecretRef, ExecSecretRef, SecretRef, SecretsResolver } from "./secrets/types.js";
export { SecretResolutionError, isSecretRef } from "./secrets/types.js";
export { resolveSecretRef, _resolveSecretRefWithOverrides } from "./secrets/resolve.js";
export {
  detectBackends,
  _detectBackendsWithOverrides,
  findInPath,
} from "./secrets/backends/detect.js";
export type { BackendAvailability, KeychainState, OpState } from "./secrets/backends/detect.js";
export {
  KeychainUnsafeValueError,
  KeychainUnsupportedPlatformError,
  assertKeychainSafeValue,
  keychainItemDelete,
  keychainItemExists,
  keychainItemUpsert,
  keychainLoginPath,
  keychainSecretRef,
} from "./secrets/backends/keychain.js";
export type { KeychainOverrides } from "./secrets/backends/keychain.js";
export {
  OpVaultAmbiguousError,
  SecretTooLargeError,
  opItemCreate,
  opItemDelete,
  opItemGet,
  opItemUpdate,
  opSecretRef,
  opVaultList,
  redactTemplateForLog,
} from "./secrets/backends/op.js";

export type { IntervalsClient } from "./intervals.js";

export { CoachAgent } from "./agent/coach-agent.js";
export { createCoachEngine } from "./agent/coach-engine.js";
export type { LegacyEngineOverrides, LocalCoachEngine } from "./agent/coach-engine.js";
export {
  ConfirmationGate,
  GATED_TOOL_NAMES,
  PROPOSAL_TTL_MS,
  createProposalSummarizers,
  createToolConfirmationPort,
} from "./agent/confirmation-gate.js";
export type { ConfirmOutcome, ProposalSummarizer, Summarized } from "./agent/confirmation-gate.js";
export { ChatStore } from "./agent/chat-store.js";
export {
  ConversationRecoveryError,
  createConversationStore,
  type ConversationStoreOptions,
  type ConversationStorePort,
} from "./agent/conversation-store.js";
export {
  acceptMessage,
  addOption,
  claimedItems,
  claimNext,
  isAccepted,
  removeMessage,
  waitAgain,
  waitingItems,
  withoutClaim,
  withoutHold,
  withoutItem,
  type ChatQueueItem,
  type ChatQueueRecord,
} from "./agent/chat-queue-record.js";
export {
  MAX_TRANSCRIPT_RECORD_BYTES,
  UnsafeTranscriptTargetError,
} from "./agent/transcript-store.js";
export type {
  TranscriptInterruptedTurnRecord,
  TranscriptTurnRecord,
  TranscriptDecisionAnsweredInput,
  TranscriptDecisionContinuationCompletedInput,
  TranscriptDecisionRequestedInput,
  TranscriptDecisionSkippedInput,
  TranscriptDecisionRecord,
} from "./agent/transcript-store.js";
export {
  WindowsPrivatePathPolicyError,
  assertWindowsPrivateDirectoryStable,
  assertWindowsPrivateFileBinding,
  assertWindowsPrivateFileMetadata,
  assertWindowsPrivatePathRead,
  bindWindowsPrivateDirectory,
  classifyWindowsPrivatePathDurability,
  classifyWindowsPrivatePathFailure,
  sameWindowsPrivatePathIdentity,
  windowsPrivatePathIdentity,
} from "./io/windows-private-path-policy.js";
export type {
  WindowsPrivateDirectoryBinding,
  WindowsPrivatePathIdentity,
  WindowsPrivatePathPolicyStage,
} from "./io/windows-private-path-policy.js";
export { engineConfigFromConfig } from "./agent/engine-host-adapter.js";
export { classifyFailure, extractRetryAfterMs } from "./agent/token-utils.js";
export {
  DATE_KEY_RE,
  dateKeySchema,
  INTERVALS_LIST_MAX_RANGE_DAYS,
  validateListRange,
  validateWorkoutCreationDate,
} from "./agent/date-schema.js";
export {
  COACH_EVENT_TAG,
  COACH_EXTERNAL_ID_PREFIX,
  buildCoachEventProvenance,
  buildCoachExternalId,
  isCoachOwnedEvent,
} from "./agent/event-provenance.js";

export {
  RefreshTokenReusedError,
  getFreshToken,
  loadProfile,
  saveProfile,
} from "./auth/profiles.js";
export type { OAuthCredential } from "./auth/profiles.js";
export {
  compareAndSaveStoredProfile,
  deleteStoredProfile,
  loadStoredProfileSnapshot,
  recoverAndSaveStoredProfile,
  saveStoredProfile,
} from "./auth/profile-store.js";
export type {
  CompareAndSaveStoredProfileResult,
  DeleteStoredProfileResult,
  StoredProfile,
  StoredProfileSnapshot,
} from "./auth/profile-store.js";
export {
  markSignInRejected,
  signInRejected,
  withoutSignInRejection,
} from "./auth/sign-in-rejection.js";
export { TokenRefreshError } from "./auth/refresh-failure.js";
export type { RefreshFailure, RefreshFailureReason } from "./auth/refresh-failure.js";
export { runCodexLogin } from "./auth/openai-codex-login.js";
export { CodexLoginError, loginCodex, refreshCodexToken } from "./agent/codex/oauth.js";
export type {
  CodexCredentials,
  CodexLoginErrorReason,
  CodexLoginOptions,
  CodexLoginProgressPhase,
} from "./agent/codex/oauth.js";
export {
  INTERVALS_OAUTH_CLIENT_ID,
  INTERVALS_OAUTH_SCOPE,
  IntervalsSignInError,
  revokeIntervalsAccess,
  signInWithIntervals,
} from "./auth/intervals-oauth.js";
export type {
  IntervalsOAuthGrant,
  IntervalsRevokeResult,
  IntervalsSignInFailure,
  IntervalsSignInOptions,
  IntervalsSignInPhase,
} from "./auth/intervals-oauth.js";
export {
  OPENROUTER_CREDITS_PAGE_URL,
  OPENROUTER_KEYS_PAGE_URL,
  OPENROUTER_KEY_EXCHANGE_URL,
  OPENROUTER_KEY_STATUS_URL,
  OPENROUTER_PRIVACY_SETTINGS_URL,
  OpenRouterSignInError,
  parseOpenRouterCode,
  readOpenRouterCreditStatus,
  signInWithOpenRouter,
  startOpenRouterCodeSignIn,
} from "./auth/openrouter-oauth.js";
export {
  LOOPBACK_INACTIVE_PAGE,
  LOOPBACK_LISTEN_HOST,
  loopbackResultPage,
  positiveTimeout,
  runLoopbackSignIn,
} from "./auth/loopback-sign-in.js";
export type {
  LoopbackCallbackOutcome,
  LoopbackSignInFlow,
  LoopbackSignInHooks,
  LoopbackSignInPhase,
  LoopbackSignInStop,
} from "./auth/loopback-sign-in.js";
export {
  FREE_COACH_CREDITS_ORIGIN,
  GOOGLE_DESKTOP_CLIENT_ID,
} from "./free-coach/build-settings.js";
export { createFreeCoachCreditsClient } from "./free-coach/credits-client.js";
export type {
  FreeCoachCreditsClient,
  FreeCoachCreditsClientOptions,
  FreeCoachCreditsFailure,
  FreeCoachCreditsResult,
  FreeCoachEraseInput,
  FreeCoachGoogleCode,
} from "./free-coach/credits-client.js";
export type {
  OpenRouterCodeSignIn,
  OpenRouterCreditStatus,
  OpenRouterSignInFailure,
  OpenRouterSignInOptions,
  OpenRouterSignInPhase,
} from "./auth/openrouter-oauth.js";
export {
  OPENROUTER_FREE_ROUTE,
  OPENROUTER_FREE_ROUTER_ID,
  decideOpenRouterFreeRoute,
  isOpenRouterFreeModelId,
  withAcceptedOpenRouterFreeRoute,
} from "./openrouter-free-route.js";
export type {
  FreeModelOfferReason,
  OpenRouterFreeConsent,
  OpenRouterFreeRoute,
  OpenRouterFreeRouteDecision,
} from "./openrouter-free-route.js";
export { intervalsCredentialKind } from "./intervals-credential.js";
export {
  isIntervalsCredentialChecked,
  isIntervalsCredentialRejected,
  recordIntervalsCredentialResponse,
} from "./intervals-credential-health.js";

export { createTelegramBot } from "./channels/telegram.js";
export type {
  CreateTelegramChannelInput,
  TelegramChannelRuntime,
  TelegramDrainSnapshot,
} from "./channels/telegram.js";
export { deleteTelegramWebhook, inspectTelegramCredential } from "./channels/telegram-setup.js";
export type {
  TelegramCredentialInspectionResult,
  TelegramSetupApi,
  TelegramSetupDependencies,
} from "./channels/telegram-setup.js";
export { createNpmTelegramHost, notifyNpmTelegramUpdate } from "./channels/npm-telegram-host.js";
export type {
  CreateNpmTelegramHostInput,
  TelegramUpdateMessageSender,
} from "./channels/npm-telegram-host.js";
export type {
  TelegramAccessCapabilities,
  TelegramAuthorizationCapabilities,
  TelegramConfirmationCapabilities,
  TelegramDiagnosticsCapabilities,
  TelegramHostCapabilities,
  TelegramInvocationCapabilities,
  TelegramInvocationReservation,
  TelegramOperationsCapabilities,
  TelegramReleaseBase,
  TelegramReleaseCapabilities,
  TelegramUsageCapabilities,
} from "./channels/telegram-host.js";
export { senderIsAllowed } from "./channels/telegram-host.js";

export {
  CONFIG_DIR,
  CONFIG_FILE,
  claudeCliDisabledByEnvironment,
  claudeCliPatchFrom,
  codexAgentPatchFrom,
  loadConfig,
  loadConfigFromYaml,
  readConfigYaml,
  readsGenericLlmApiKey,
  resolveConfigSecrets,
  sessionConfigEnvironmentOwnership,
} from "./config.js";
export type { Config, LoadConfigOptions, SessionConfigEnvironmentOwnership } from "./config.js";
export { DATA_SOURCES, resolveDataSource } from "./config.js";
export type { DataSource } from "./config.js";
export {
  COMPACT_MODEL_DEFAULTS,
  DEFAULT_MODELS,
  KEYLESS_LLM_PROVIDERS,
  LLM_MODEL_CATALOGUE,
  LLM_PROVIDERS,
  PROVIDER_BASE_URLS,
  contextWindowForModel,
  droppedModel,
  isKeylessProvider,
  resolveLlmProvider,
  resolveRuntimeConfig,
} from "./runtime-config.js";
export type {
  BackgroundModelChoice,
  ClaudeCliBilling,
  ClaudeCliRuntimeConfigPatch,
  ClaudeCliRuntimeSettings,
  CodexAgentReasoningEffort,
  CodexAgentRuntimeConfigPatch,
  CodexAgentRuntimeSettings,
  EffectiveRuntimeConfig,
  KeylessLlmProvider,
  LlmBackgroundModelChoices,
  LlmModelCatalogueEntry,
  LlmModelOption,
  LlmProvider,
  RuntimeConfigPatch,
  RuntimeConfigResolverOptions,
} from "./runtime-config.js";
export {
  assignPersistedLlmBackgroundModels,
  persistedLlmBackgroundModels,
} from "./background-model-persistence.js";
export type { PersistedLlmBackgroundModels } from "./background-model-persistence.js";
export {
  CLAUDE_CLI_DISABLED_MESSAGE,
  CODEX_AGENT_DISABLED_MESSAGE,
  CODEX_AGENT_REASONING_EFFORTS,
  CODEX_AGENT_WINDOWS_MESSAGE,
} from "./runtime-config.js";
export {
  ClaudeCliConfigError,
  ClaudeWorkingAreaError,
  claudeCliStateEnv,
  createClaudeWorkingArea,
  ensureClaudeCliReady,
  invalidateClaudeAccountProbeCache,
} from "@enduragent/engine";
export type {
  ClaudeAccountClass,
  ClaudeAccountProbeResult,
  ClaudeCliConfigErrorKind,
  ClaudeCliReadiness,
  ClaudeWorkingAreaPort,
  EnsureClaudeCliReadyDeps,
  EnsureClaudeCliReadyInput,
  ProbeClaudeAccountInput,
} from "@enduragent/engine";
export {
  createPlatformAthleteDataReader,
  createPlatformCalendarMutations,
  createMissingPlatformCalendarMutations,
  createStoreAthleteDataReader,
  formatStoreFreshness,
  isRealCivilDate,
  PlatformApiError,
  PlatformCredentialsRequiredError,
} from "./athlete-data.js";
export type {
  AthleteDataReader,
  AthleteReadResult,
  CalendarEventForDelete,
  CalendarEventUpdate,
  PlatformCalendarMutations,
  StoredDataFreshness,
} from "./athlete-data.js";
export {
  addSecondarySender,
  AllowedSendersCommitUncertainError,
  claimPrimaryOperator,
  listDesktopAllowedSenders,
  loadAllowedSendersFromFile,
  loadAllowedSendersWithSource,
  MAX_ALLOWED_SENDERS_FILE_BYTES,
  removeSecondarySender,
  resetDesktopAllowedSenders,
  bindDesktopTelegramAccess,
  SENDER_ID_RE,
} from "./channels/allowed-senders.js";
export type {
  AddSecondarySenderResult,
  AllowedSendersStorageOptions,
  ClaimPrimaryOperatorResult,
  DesktopAllowedSender,
  RemoveSecondarySenderResult,
} from "./channels/allowed-senders.js";
export { createAuthMiddleware } from "./channels/telegram-access.js";
export { escapeHtmlText } from "./channels/html-escape.js";
export type { CreateAuthMiddlewareOpts } from "./channels/telegram-access.js";

export {
  buildCheckUrl,
  checkForUpdate,
  getCurrentVersion,
  getInstanceId,
  getKnownTelegramChatIds,
  isManagedDeploy,
  isStableCalVer,
  isUpdateAvailable,
  MANAGED_DEPLOY_UPDATE_NOTICE,
  readUpdateNotice,
  recordUpdateNotice,
  selfUpdate,
} from "./updater.js";
export type { UpdateInfo, UpdateNotice } from "./updater.js";

export { fetchLatestReleaseNotes } from "./release-notes.js";
export type {
  FetchLatestReleaseNotesOptions,
  ReleaseNotesFetch,
  ReleaseNotesResult,
  RepoInfo,
} from "./release-notes.js";

export * from "./usage-events/index.js";

export { openDesktopWorkoutSet } from "./workout-change-sets/desktop.js";
export { checkWorkoutStore } from "./workout-change-sets/store-check.js";
export type {
  CardWorkout,
  DesktopWorkoutSet,
  LookAgain,
  PressResult,
  UnpostedCard,
} from "./workout-change-sets/desktop.js";
