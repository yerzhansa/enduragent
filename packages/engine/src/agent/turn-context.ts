import type { ResolvedCs } from "@enduragent/kernel/reference/cs-resolution";
import type { LanguageResolution } from "@enduragent/i18n";
import type { SavedNote } from "../host-ports.js";
import type { TurnBudget } from "./turn-budget.js";
import { EMPTY_PROVENANCE, type SourceProvenance } from "../provenance.js";
import type {
  CoachDecisionReadModel,
  PlanIntakePatch,
  PlanHandoffSuggestion,
  PlanReferenceSelection,
} from "@enduragent/coach-contract";

export interface TurnWriteRecord {
  writesCommitted: number;
  notesSaved: number;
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

export interface TurnReplyRecord {
  limits: { readonly signal: AbortSignal; readonly budget: TurnBudget } | null;
}

export interface TurnSavedNotes {
  readonly before: readonly SavedNote[];
  readonly told: Set<string>;
  readonly keep: (note: SavedNote) => void;
}

export interface TurnContext {
  readonly language: LanguageResolution;
  readonly resolvedCs: ResolvedCs | null;
  readonly chatId: string;
  readonly turnId: string;
  readonly athleteText: string;
  readonly readToolCache: Map<string, unknown>;
  readonly turnWrites: TurnWriteRecord;
  readonly savedNotes: TurnSavedNotes;
  readonly acted: Set<string>;
  readonly toolExecution: {
    failureCount: number;
    readonly failedTools: Set<string>;
  };
  readonly provenance: TurnProvenanceRecord;
  readonly referenceProvenance: SourceProvenance;
  readonly decision: TurnDecisionRecord;
  readonly planReference: TurnPlanReferenceRecord;
  readonly planHandoff: TurnPlanHandoffRecord;
  readonly planIntake: TurnPlanIntakeRecord;
  readonly reply: TurnReplyRecord;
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
  savedBefore = [],
  onNoteSaved = () => undefined,
}: {
  language: LanguageResolution;
  resolvedCs: ResolvedCs | null;
  chatId?: string;
  referenceProvenance?: SourceProvenance;
  athleteText?: string;
  turnId?: string;
  savedBefore?: readonly SavedNote[];
  onNoteSaved?: (note: SavedNote) => void;
}): TurnContext {
  const ctx: BrandedTurnContext = {
    [TURN_CONTEXT_BRAND]: true,
    language,
    resolvedCs,
    chatId,
    turnId,
    athleteText,
    readToolCache: new Map<string, unknown>(),
    turnWrites: { writesCommitted: 0, notesSaved: 0 },
    savedNotes: { before: savedBefore, told: new Set(), keep: onNoteSaved },
    acted: new Set(),
    toolExecution: { failureCount: 0, failedTools: new Set() },
    provenance: { value: EMPTY_PROVENANCE },
    referenceProvenance,
    decision: { requested: null, fallbackText: null },
    planReference: { selection: null },
    planHandoff: { suggestion: null },
    planIntake: { patch: null },
    reply: { limits: null },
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

export function markActed(options: unknown): void {
  const id = (options as { toolCallId?: unknown } | null | undefined)?.toolCallId;
  if (typeof id === "string") getTurnContext(options)?.acted.add(id);
}

export function markTurnToolFailure(context: unknown, toolName: string): void {
  const turn = getTurnContext({ experimental_context: context });
  if (turn !== undefined) {
    turn.toolExecution.failureCount += 1;
    turn.toolExecution.failedTools.add(toolName);
  }
}
