import type { ResolvedCs } from "@enduragent/kernel/reference/cs-resolution";
import type { LanguageResolution } from "@enduragent/i18n";
import { EMPTY_PROVENANCE, type SourceProvenance } from "../provenance.js";
import type {
  CoachDecisionReadModel,
  PlanIntakePatch,
  PlanHandoffSuggestion,
  PlanReferenceSelection,
} from "@enduragent/coach-contract";

export interface TurnWriteRecord {
  writesCommitted: number;
  lastWriteSummary?: string;
}

export interface TurnProvenanceRecord {
  value: SourceProvenance;
}

export interface TurnDecisionRecord {
  requested: CoachDecisionReadModel | null;
  fallbackText: string | null;
}

export interface TurnPlanReferenceRecord {
  selection: PlanReferenceSelection | null;
}

export interface TurnPlanHandoffRecord {
  suggestion: PlanHandoffSuggestion | null;
}

export interface TurnPlanIntakeRecord {
  patch: PlanIntakePatch | null;
}

export interface TurnContext {
  readonly language: LanguageResolution;
  readonly resolvedCs: ResolvedCs | null;
  readonly chatId: string;
  readonly turnId: string;
  readonly athleteText: string;
  readonly readToolCache: Map<string, unknown>;
  readonly turnWrites: TurnWriteRecord;
  readonly toolExecution: {
    failed: boolean;
    failureCount: number;
    readonly failedTools: Set<string>;
  };
  readonly provenance: TurnProvenanceRecord;
  readonly referenceProvenance: SourceProvenance;
  readonly decision: TurnDecisionRecord;
  readonly planReference: TurnPlanReferenceRecord;
  readonly planHandoff: TurnPlanHandoffRecord;
  readonly planIntake: TurnPlanIntakeRecord;
}

const TURN_CONTEXT_BRAND = Symbol("turn-context");

interface BrandedTurnContext extends TurnContext {
  readonly [TURN_CONTEXT_BRAND]: true;
}

export function createTurnContext({
  language,
  resolvedCs,
  chatId = "",
  referenceProvenance = EMPTY_PROVENANCE,
  athleteText = "",
  turnId = "",
}: {
  language: LanguageResolution;
  resolvedCs: ResolvedCs | null;
  chatId?: string;
  referenceProvenance?: SourceProvenance;
  athleteText?: string;
  turnId?: string;
}): TurnContext {
  const ctx: BrandedTurnContext = {
    [TURN_CONTEXT_BRAND]: true,
    language,
    resolvedCs,
    chatId,
    turnId,
    athleteText,
    readToolCache: new Map<string, unknown>(),
    turnWrites: { writesCommitted: 0 },
    toolExecution: { failed: false, failureCount: 0, failedTools: new Set() },
    provenance: { value: EMPTY_PROVENANCE },
    referenceProvenance,
    decision: { requested: null, fallbackText: null },
    planReference: { selection: null },
    planHandoff: { suggestion: null },
    planIntake: { patch: null },
  };
  return ctx;
}

export function getTurnContext(options: unknown): TurnContext | undefined {
  if (options === null || typeof options !== "object") return undefined;
  const candidate = (options as { experimental_context?: unknown }).experimental_context;
  if (candidate === null || typeof candidate !== "object") return undefined;
  return (candidate as Partial<BrandedTurnContext>)[TURN_CONTEXT_BRAND] === true
    ? (candidate as TurnContext)
    : undefined;
}

export function markTurnToolFailure(context: unknown, toolName: string): void {
  const turn = getTurnContext({ experimental_context: context });
  if (turn !== undefined) {
    turn.toolExecution.failed = true;
    turn.toolExecution.failureCount += 1;
    turn.toolExecution.failedTools.add(toolName);
  }
}
