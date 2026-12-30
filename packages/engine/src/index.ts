export type {
  PreparedChange,
  PendingSetReference,
  PendingWorkoutSet,
  PendingWorkoutItem,
  PendingWorkoutSnapshot,
  WorkoutPatch,
  Preparation,
  PreparationResult,
  WorkoutPreparationPort,
  WorkoutPreparationCapability,
  JsonValue,
} from "./workout-change-sets.js";
import type { CoachEngine, PlanIntakePatch } from "@enduragent/coach-contract";
import { CoachAgent, type DeferredPlanTurn } from "./agent/coach-agent.js";
import { describeLanguage } from "@enduragent/i18n";
import { extractAccountId } from "./agent/codex/jwt.js";
import type { EngineHostPorts } from "./host-ports.js";
import { createChatQueueRunner } from "./chat-queue-runner.js";
import type { Sport } from "./sport.js";
import type { ResolvedCs } from "@enduragent/kernel/reference/cs-resolution";
import type { SourceProvenance } from "./provenance.js";
import type { IntentTranslationPort } from "./intent-translation.js";

export type { IntentTranslationPort } from "./intent-translation.js";

export type { CoachEngine } from "@enduragent/coach-contract";
export type { ChatStreamTimeouts } from "./host-ports.js";
export {
  createAttachmentCapabilityResolver,
  transportForProvider,
  type ActiveAttachmentModel,
  type AttachmentCapabilityResolver,
  type AttachmentCapabilityResolverOptions,
  type NativeMediaTransport,
} from "./attachment-capabilities.js";
export {
  parseOpenRouterModelMetadataSnapshot,
  type OpenRouterModelMetadataCache,
  type OpenRouterModelMetadataSnapshot,
  type OpenRouterModelPricing,
  type ResolveOpenRouterModelMetadataInput,
} from "./openrouter-model-metadata.js";
export type {
  FreeCoachBlockedHold,
  FreeCoachCreditAnswer,
  FreeCoachModelAnswer,
  FreeCoachPort,
} from "./free-coach-port.js";
export type {
  AiAccessIdentity,
  AiAccessPort,
  AthleteDataReaderPort,
  AthleteReadResult,
  AthleteStateReaderPort,
  CalendarEventForDelete,
  CalendarEventUpdate,
  CallerRole,
  ChatSenderPort,
  ClaimedTurn,
  ChatLineage,
  ChatStorePort,
  MaybePromise,
  ChatAttachmentActivitySummary,
  ChatAttachmentTurnPort,
  ChatAttachmentTurnPreparation,
  ChatNativeMediaInput,
  AttachmentCapabilitiesPort,
  CoachDecisionStorePort,
  ConversationResetInput,
  ConversationSearchPort,
  ConversationSearchRequest,
  ConversationSearchSnippet,
  EngineConfig,
  EngineDataSource,
  EngineHostPorts,
  EngineLlmProvider,
  EngineResolvedModelProfiles,
  EnvSecretRef,
  ExecSecretRef,
  FailureReason,
  LoggerFields,
  LoggerPort,
  MemorySnapshot,
  MemoryStorePort,
  MemoryWriteSource,
  ModelTransport,
  ModelTransportDecorator,
  ModelTransportRequest,
  PlatformCalendarMutationsPort,
  PlatformClientPort,
  PlanChangeCheckResult,
  PlanChangeInReplyPort,
  PlannedWorkoutRow,
  PlanningReadPort,
  PlanCreationChangeResult,
  PlanCreationOpenResult,
  PlanCreationPort,
  ReferenceStateSnapshot,
  SecretRef,
  SecretsPort,
  StoredDataFreshness,
  ToolConfirmationPort,
  TranscriptCompletedTurnInput,
  TranscriptConversationBoundaryReason,
  TranscriptInterruptedTurnInput,
  TranscriptWriterPort,
  UsageCost,
  UsageCostBasis,
  UsageLedgerLine,
  UsagePort,
  WorkoutToolMode,
  WorkoutToolPolicyPort,
} from "./host-ports.js";

export { isFailedCallWithoutKnownUsage } from "./agent/turn-usage.js";
export type { PlanCreationChange } from "./agent/plan-creation-tool.js";
export type { TurnBudget } from "./agent/turn-budget.js";

export interface CreateCoachEngineInput {
  readonly sport: Sport;
  readonly ports: EngineHostPorts;
}

export function createCoachEngine(
  input: CreateCoachEngineInput,
): CoachEngine & IntentTranslationPort {
  const agent = new CoachAgent(input.sport, input.ports);
  const deferredPlanTurns = new Map<string, DeferredPlanTurn>();
  const deferredKey = (chatId: string, turnId: string): string => `${chatId}:${turnId}`;
  const queue = createChatQueueRunner(input.ports, agent, (turn) =>
    deferredPlanTurns.set(deferredKey(turn.chatId, turn.turnId), turn),
  );
  return {
    translateIntent: agent.translateIntent,
    chat: async (request, onEvent) => {
      let decision;
      let planIntakePatch: PlanIntakePatch | undefined;
      const text = await agent.chat(
        request.chatId,
        request.message,
        {
          ...(request.turn as
            | { resolvedCs?: ResolvedCs | null; referenceProvenance?: SourceProvenance }
            | undefined),
          language:
            request.turn?.language === undefined
              ? undefined
              : {
                  language: request.turn.language,
                  source: request.turn.languageSource ?? "default",
                  locale: describeLanguage(request.turn.language).defaultLocale,
                },
        },
        onEvent,
        (requested) => {
          decision = requested;
        },
        undefined,
        (patch) => {
          planIntakePatch = patch;
        },
        request.chatId.startsWith("plan:")
          ? (turn) => {
              deferredPlanTurns.set(deferredKey(turn.chatId, turn.turnId), turn);
            }
          : undefined,
      );
      return decision === undefined
        ? { text, ...(planIntakePatch === undefined ? {} : { planIntakePatch }) }
        : { text, decision, ...(planIntakePatch === undefined ? {} : { planIntakePatch }) };
    },
    stopChat: async (request) => ({ stopped: agent.stopChat(request.chatId, request.turnId) }),
    ...queue.operations,
    getCoachDecision: (request) => agent.decisions.getCoachDecision(request),
    answerCoachDecision: (request, onEvent) =>
      agent.decisions.answerCoachDecision(request, onEvent),
    skipCoachDecision: (request) => agent.decisions.skipCoachDecision(request),
    resumeCoachDecision: (request, onEvent) =>
      agent.decisions.resumeCoachDecision(request, onEvent),
    resetSession: (request) =>
      queue.withQueueAuthority(request.chatId, () => agent.resetSession(request.chatId)),
    settle: (request) => agent.settle(request?.chatId),
    hasSession: async (request) => ({ hasSession: agent.hasSession(request.chatId) }),
    getAthleteState: () => agent.getAthleteState(),
    replacePlanChatHistory: async (request) => {
      for (const [key, turn] of deferredPlanTurns) {
        if (turn.chatId === request.chatId) deferredPlanTurns.delete(key);
      }
      await agent.replacePlanConversationHistory(request.chatId, request.turns);
    },
    commitPlanChatTurn: async (request) => {
      const key = deferredKey(request.chatId, request.turnId);
      const turn = deferredPlanTurns.get(key);
      if (turn === undefined) return;
      await agent.commitDeferredPlanTurn(turn);
      deferredPlanTurns.delete(key);
    },
    getPlanDecisionIntakePatch: async (request) =>
      (await input.ports.coachDecisions?.getDecisionPlanIntakePatch?.(
        request.chatId,
        request.decisionId,
      )) ?? undefined,
  };
}

export { extractAccountId };
export {
  PLAN_MIRROR_DAYS,
  PLAN_MIRROR_EXTERNAL_ID_PREFIX,
  cleanupPlanMirror,
  planMirrorExternalId,
  planMirrorExternalIdPrefix,
  type PlanMirrorCalendarPort,
  type PlanMirrorCreateInput,
  type PlanMirrorEvent,
  type PlanMirrorUpdateInput,
  type PlanReconciliationDomainState,
  type PlanReconcilerDeps,
  type PlanReconcilerIdentity,
} from "./planning/reconciler.js";
export {
  type PlanFtpAdapter,
  type PlanFtpSnapshot,
  type PlanFtpSource,
  type PlanFtpSourceValue,
} from "./planning/ftp.js";
export {
  WORKOUT_MATCH_AS_PLANNED_MAX_SECONDS,
  WORKOUT_MATCH_AS_PLANNED_MIN_SECONDS,
  WORKOUT_MATCH_AS_PLANNED_RATIO,
  WORKOUT_MATCH_DURATION_MAX_SECONDS,
  WORKOUT_MATCH_DURATION_MIN_SECONDS,
  WORKOUT_MATCH_DURATION_RATIO,
  isRacePlanWorkout,
  refreshPlanWorkoutMatches,
  type WorkoutMatchDisplayStatus,
  type WorkoutMatchIdentity,
} from "./planning/workout-match.js";
export { makeSummaryMessage, splitHistoryByBudget, SUMMARY_PREFIX } from "./agent/history-limit.js";
export { ConversationCompactionScheduler } from "./agent/compaction-scheduler.js";
export type { CompactionControl } from "./agent/compaction-scheduler.js";
export { conversationMessages } from "./agent/conversation-context.js";
export { withToolResultsAdjacent } from "./agent/tool-result-order.js";
export type {
  ContextEntry,
  ContextEntryFacts,
  ContextEntryKind,
  ContextEpisode,
  ConversationContextPort,
  ConversationContextSnapshot,
  EpisodeDraft,
} from "./agent/conversation-context.js";
export { isSessionLockHeld, withSessionLock } from "./agent/session-lock.js";
export {
  estimateMessagesTokens,
  MAX_EFFECTIVE_WINDOW_ESTIMATOR_TOKENS,
} from "./agent/token-utils.js";
export { decisionConsequence, decisionRequestInput } from "./agent/coach-decision-tool.js";
export { truncateUtf16Safe } from "./text-truncate.js";
export { warnOrphanSections, _resetOrphanWarnCacheForTesting } from "./sport/orphan-sections.js";
export { capToolResult, TOOL_RESULT_MAX_TOKENS } from "./agent/tool-result-cap.js";
export {
  COMPACTION_SUMMARY_END_MARKER,
  COMPACTION_SUMMARY_MARKER,
  demoteSummaryHeadings,
  formatCompactionNote,
  persistCompactionSummary,
} from "./agent/compaction-note.js";
export {
  bindToolResult,
  boundToolResultProvenance,
  carryBoundToolResultProvenance,
  unwrapBoundToolResult,
} from "./sport/bound-tool-result.js";
export {
  DATE_KEY_RE,
  INTERVALS_LIST_MAX_RANGE_DAYS,
  dateKeySchema,
  validateListRange,
  validateWorkoutCreationDate,
} from "./sport/date-schema.js";
export { GARMIN_DATA_ATTRIBUTION, renderGarminAttribution } from "./agent/garmin-attribution.js";
export {
  ATHLETE_CONTEXT_FENCE_CLOSE,
  ATHLETE_CONTEXT_FENCE_OPEN,
  ATHLETE_CONTEXT_TRUNCATION_NOTICE,
  FENCE_TOKEN_REPLACEMENT,
  isUntrustedEnvelope,
  markUntrustedResult,
  sanitizeUntrustedText,
  wrapAthleteContextFence,
} from "./agent/prompt-fence.js";
export {
  EMPTY_PROVENANCE,
  UNKNOWN_PROVENANCE,
  classifyActivities,
  classifyActivity,
  classifyTrustedSource,
  contentDigest,
  getMessageProvenance,
  isNonEmptyData,
  isSourceProvenance,
  provenanceForSourceBearingData,
  provenanceOfMessages,
  setMessageProvenance,
  unionProvenance,
  type SourceProvenance,
} from "./provenance.js";
export { turnFailureKind } from "./turn-failure-kind.js";
export {
  createConnectionCheck,
  type ConnectionCheck,
  type ConnectionCheckResult,
} from "./connection-check.js";
export { FREE_COACH_MAX_OUTPUT_TOKENS } from "./caller-options.js";
export {
  isProviderAuthFailure,
  markProviderAuthFailure,
  type ProviderAuthFailure,
} from "./provider-auth-failure.js";
export {
  cacheReadSavingsUsd,
  classifySpendCaching,
  priceInclusiveUsage,
  type UsageTokenCounts,
} from "./usage-cost.js";
export {
  CLAUDE_CLI_PRICE_TABLE,
  claudeCliCacheReadSavingsUsd,
  priceClaudeCliInclusiveUsage,
  resolveClaudeCliPriceId,
} from "./agent/claude-cli/cost.js";
export {
  ClaudeCliConfigError,
  ClaudeWorkingAreaError,
  type ClaudeCliConfigErrorKind,
  type ClaudeWorkingAreaFailureCategory,
  type ClaudeWorkingAreaStage,
} from "./agent/claude-cli/errors.js";
export { claudeCliStateEnv } from "./agent/claude-cli/env.js";
export {
  createClaudeWorkingArea,
  type ClaudeLaunchPurpose,
  type ClaudeWorkingAreaBinding,
  type ClaudeWorkingAreaPort,
  type CreateClaudeWorkingAreaInput,
} from "./agent/claude-cli/working-area.js";
export {
  CODEX_AGENT_PRICE_TABLE,
  codexAgentCacheReadSavingsUsd,
  priceCodexAgentInclusiveUsage,
  resolveCodexAgentPriceId,
} from "./agent/codex-agent/cost.js";
export {
  CodexAgentConfigError,
  type CodexAgentConfigErrorKind,
} from "./agent/codex-agent/errors.js";
export {
  codexIdentityLine,
  ensureCodexAgentReady,
  invalidateCodexAgentProbeCache,
  type CodexAgentReadinessRefusal,
  type CodexAgentReadinessReport,
  type CodexAgentReadinessResult,
  type EnsureCodexAgentReadyDeps,
  type EnsureCodexAgentReadyInput,
} from "./agent/codex-agent/probe.js";
export {
  API_KEY_BILLING_IDENTITY_LINE,
  claudeIdentityLine,
  ensureClaudeCliReady,
  invalidateClaudeAccountProbeCache,
  probeClaudeAccountCached,
  recheckClaudeAccount,
  type CachedProbeDeps,
  type ClaudeAccountClass,
  type ClaudeAccountProbeFailure,
  type ClaudeAccountProbeResult,
  type ClaudeCliReadiness,
  type EnsureClaudeCliReadyDeps,
  type EnsureClaudeCliReadyInput,
  type ProbeClaudeAccountDeps,
  type ProbeClaudeAccountInput,
} from "./agent/claude-cli/probe.js";
