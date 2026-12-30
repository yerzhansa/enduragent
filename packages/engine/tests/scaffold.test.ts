import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { CoachEngine as ContractCoachEngine } from "@enduragent/coach-contract";
import type { CoachEngine, CreateCoachEngineInput, EngineHostPorts } from "@enduragent/engine";
import type { Sport } from "@enduragent/engine/sport";

// @ts-expect-error The export map must deny every engine-internal deep import.
import type { EngineHostPorts as ForbiddenDeepImport } from "@enduragent/engine/host-ports";

const deepImportMustStayUnresolvable = null as unknown as ForbiddenDeepImport;
void deepImportMustStayUnresolvable;

describe("engine scaffold", () => {
  it("pins the only four public package entry points", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { exports: unknown };
    expect(manifest.exports).toEqual({
      ".": {
        types: "./dist/index.d.ts",
        import: "./dist/index.js",
      },
      "./sport": {
        types: "./dist/sport.d.ts",
        import: "./dist/sport.js",
      },
      "./calendar": {
        types: "./dist/calendar.d.ts",
        import: "./dist/calendar.js",
      },
      "./coach-text-writer": {
        types: "./dist/coach-text-writer.d.ts",
        import: "./dist/coach-text-writer.js",
      },
    });
  });

  it("exports only the canonical factory and authorized account-id helper at runtime", async () => {
    expect(Object.keys(await import("@enduragent/engine")).sort()).toEqual([
      "API_KEY_BILLING_IDENTITY_LINE",
      "ATHLETE_CONTEXT_FENCE_CLOSE",
      "ATHLETE_CONTEXT_FENCE_OPEN",
      "ATHLETE_CONTEXT_TRUNCATION_NOTICE",
      "CLAUDE_CLI_PRICE_TABLE",
      "CODEX_AGENT_PRICE_TABLE",
      "COMPACTION_SUMMARY_END_MARKER",
      "COMPACTION_SUMMARY_MARKER",
      "ClaudeCliConfigError",
      "ClaudeWorkingAreaError",
      "CodexAgentConfigError",
      "ConversationCompactionScheduler",
      "DATE_KEY_RE",
      "EMPTY_PROVENANCE",
      "FENCE_TOKEN_REPLACEMENT",
      "FREE_COACH_MAX_OUTPUT_TOKENS",
      "GARMIN_DATA_ATTRIBUTION",
      "INTERVALS_LIST_MAX_RANGE_DAYS",
      "MAX_EFFECTIVE_WINDOW_ESTIMATOR_TOKENS",
      "PLAN_MIRROR_DAYS",
      "PLAN_MIRROR_EXTERNAL_ID_PREFIX",
      "SUMMARY_PREFIX",
      "TOOL_RESULT_MAX_TOKENS",
      "UNKNOWN_PROVENANCE",
      "WORKOUT_MATCH_AS_PLANNED_MAX_SECONDS",
      "WORKOUT_MATCH_AS_PLANNED_MIN_SECONDS",
      "WORKOUT_MATCH_AS_PLANNED_RATIO",
      "WORKOUT_MATCH_DURATION_MAX_SECONDS",
      "WORKOUT_MATCH_DURATION_MIN_SECONDS",
      "WORKOUT_MATCH_DURATION_RATIO",
      "_resetOrphanWarnCacheForTesting",
      "bindToolResult",
      "boundToolResultProvenance",
      "cacheReadSavingsUsd",
      "capToolResult",
      "carryBoundToolResultProvenance",
      "classifyActivities",
      "classifyActivity",
      "classifySpendCaching",
      "classifyTrustedSource",
      "claudeCliCacheReadSavingsUsd",
      "claudeCliStateEnv",
      "claudeIdentityLine",
      "cleanupPlanMirror",
      "codexAgentCacheReadSavingsUsd",
      "codexIdentityLine",
      "contentDigest",
      "conversationMessages",
      "createAttachmentCapabilityResolver",
      "createClaudeWorkingArea",
      "createCoachEngine",
      "createConnectionCheck",
      "dateKeySchema",
      "decisionConsequence",
      "decisionRequestInput",
      "demoteSummaryHeadings",
      "ensureClaudeCliReady",
      "ensureCodexAgentReady",
      "estimateMessagesTokens",
      "extractAccountId",
      "formatCompactionNote",
      "getMessageProvenance",
      "invalidateClaudeAccountProbeCache",
      "invalidateCodexAgentProbeCache",
      "isFailedCallWithoutKnownUsage",
      "isNonEmptyData",
      "isProviderAuthFailure",
      "isRacePlanWorkout",
      "isSessionLockHeld",
      "isSourceProvenance",
      "isUntrustedEnvelope",
      "makeSummaryMessage",
      "markProviderAuthFailure",
      "markUntrustedResult",
      "parseOpenRouterModelMetadataSnapshot",
      "persistCompactionSummary",
      "planMirrorExternalId",
      "planMirrorExternalIdPrefix",
      "priceClaudeCliInclusiveUsage",
      "priceCodexAgentInclusiveUsage",
      "priceInclusiveUsage",
      "probeClaudeAccountCached",
      "provenanceForSourceBearingData",
      "provenanceOfMessages",
      "recheckClaudeAccount",
      "refreshPlanWorkoutMatches",
      "renderGarminAttribution",
      "resolveClaudeCliPriceId",
      "resolveCodexAgentPriceId",
      "sanitizeUntrustedText",
      "setMessageProvenance",
      "splitHistoryByBudget",
      "transportForProvider",
      "truncateUtf16Safe",
      "turnFailureKind",
      "unionProvenance",
      "unwrapBoundToolResult",
      "validateListRange",
      "validateWorkoutCreationDate",
      "warnOrphanSections",
      "withSessionLock",
      "withToolResultsAdjacent",
      "wrapAthleteContextFence",
    ]);
  });

  it("reuses the contract and pins the injected factory input", () => {
    expectTypeOf<CoachEngine>().toEqualTypeOf<ContractCoachEngine>();
    expectTypeOf<CreateCoachEngineInput>().toEqualTypeOf<{
      readonly sport: Sport;
      readonly ports: EngineHostPorts;
    }>();
  });
});
