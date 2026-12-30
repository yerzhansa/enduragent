// Source facts, rules, witnesses and covered code for the preparation of one workout
// set: staging, a second proposal in one turn, and rollback.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "change-set";

export type FlagName =
  | "StagedPreservesPriorState"
  | "DuplicateKeepsPriorState"
  | "CompleteStartsFreshFromAbandoned";

export type FlagMap = Record<string, boolean>;

export interface Source {
  read(file: string): string;
  block(file: string, needle: string, nth?: number): string;
  statement(file: string, needle: string): string;
  code(text: string): string;
}

export interface FlagFact {
  readonly name: FlagName;
  readonly says: string;
  readonly read: (source: Source) => boolean;
}

export interface BreakCause {
  readonly when: (flags: FlagMap) => boolean;
  readonly fixedWith: Partial<Record<FlagName, boolean>>;
  // A known open finding (documented, not hidden). Omitting `finding`
  // marks a cause as a regression, which fails check.ts with exit 1.
  readonly finding?: string;
  readonly because: string;
}

export interface RuleFact {
  readonly name: string;
  readonly says: string;
  readonly harm: string;
  readonly breaksWhen: readonly BreakCause[];
  readonly breakWith: readonly Partial<Record<FlagName, boolean>>[];
  readonly witness: string;
}

export interface Covered {
  readonly file: string;
  readonly kind: "block" | "statement";
  readonly needle: string;
  readonly nth?: number;
  readonly models: string;
}

export interface ModelSpec {
  readonly name: ModelName;
  readonly dir: string;
  readonly module: string;
  readonly flags: readonly FlagFact[];
  readonly rules: readonly RuleFact[];
  readonly steps: Readonly<Record<string, string>>;
}

export const SERVICE = "packages/core/src/workout-change-sets/service.ts";
export const DESKTOP = "packages/core/src/workout-change-sets/desktop.ts";

const RECOVER = "async function recover(): Promise<void> {";
const BEFORE_PREPARE = "beforePrepare: async ({ turnId, attemptId, preparation }) =>";

const prepareCode = (s: Source) => s.code(s.statement(SERVICE, "prepare: (request) =>"));
const rollbackCode = (s: Source) => s.code(s.block(SERVICE, "export function rollback("));

export const MODELS: readonly ModelSpec[] = [
  {
    name: "change-set",
    dir: "change-set",
    module: "WorkoutChangeSetLifecycle",
    flags: [
      {
        name: "StagedPreservesPriorState",
        says: "prepare() saves the open card with the staged revision, and both settleTurn() and recover() restore it through rollback()",
        read: (s) => {
          const prepare = prepareCode(s);
          const stagedSave = prepare.slice(prepare.search(/kind:\s*"staged",\s*turnId/));
          return (
            /const\s+prior\s*=\s*retain\s*\?\s*\{\s*revision:\s*previous\.revision,\s*state:\s*active\s*\}/.test(
              prepare,
            ) &&
            /^[^;]*\bprior,/.test(stagedSave) &&
            /return\s+state\.prior\s*===\s*undefined\s*\?[\s\S]*"abandoned"[\s\S]*:\s*\{[^{}]*state:\s*state\.prior\.state\b/.test(
              rollbackCode(s),
            ) &&
            /\brollback\(record,\s*state\)/.test(
              s.code(s.statement(SERVICE, "settleTurn: (request) =>")),
            ) &&
            /\brollback\(latest,\s*state\)/.test(s.code(s.block(DESKTOP, RECOVER)))
          );
        },
      },
      {
        name: "DuplicateKeepsPriorState",
        says: "prepare() keeps the held card when a second proposal in one turn marks the set incomplete",
        read: (s) => /prior:\s*previous\.state\.prior\b/.test(prepareCode(s)),
      },
      {
        name: "CompleteStartsFreshFromAbandoned",
        says: "prepare() takes the receipts and the set id only from an open card, and an abandoned set is not one",
        read: (s) => {
          const prepare = prepareCode(s);
          const active = /const\s+active\s*=([\s\S]*?);/.exec(prepare)?.[1];
          return (
            active !== undefined &&
            !active.includes('"abandoned"') &&
            /const\s+retain\s*=[^;]*\bactive\s*!==\s*undefined;/.test(prepare) &&
            /const\s+finished\s*=\s*retain\s*\?\s*active\.finished\s*:\s*\[\];/.test(prepare) &&
            /setId:\s*retain\s*\?\s*previous\.setId\s*:\s*randomUUID\(\)/.test(prepare)
          );
        },
      },
    ],
    rules: [
      {
        name: "FailedRevisionPreservesPriorProposal",
        says: "The athlete keeps the open card until they decide or delete the history. A revision that fails, crashes or proposes twice goes back to it.",
        harm: "A stopped reply, an AI timeout or a crash in a revision would delete the workouts that the athlete was about to send.",
        breaksWhen: [
          {
            when: (f) => !f.StagedPreservesPriorState,
            fixedWith: { StagedPreservesPriorState: true },
            because:
              "prepare() no longer saves the open card with the staged revision, or settleTurn() or recover() no longer restores it",
          },
          {
            when: (f) => !f.DuplicateKeepsPriorState,
            fixedWith: { DuplicateKeepsPriorState: true },
            because:
              "prepare() no longer keeps the held card when a second proposal in one turn marks the set incomplete",
          },
        ],
        breakWith: [{ StagedPreservesPriorState: false }, { DuplicateKeepsPriorState: false }],
        witness: "WitnessRevisionStagedOverActive",
      },
      {
        name: "FreshSetHasNoOldReceipts",
        says: "A new set never says that a workout of an older set is in the calendar.",
        harm: "After Delete history, the next card would show old workouts as sent.",
        breaksWhen: [
          {
            when: (f) => !f.CompleteStartsFreshFromAbandoned,
            fixedWith: { CompleteStartsFreshFromAbandoned: true },
            because:
              "prepare() again takes the receipts or the set id of an abandoned set into a new complete set",
          },
        ],
        breakWith: [{ CompleteStartsFreshFromAbandoned: false }],
        witness: "WitnessNewSetAfterAbandonedReceipts",
      },
    ],
    steps: {
      PrepareComplete: "prepare({ kind: 'complete' }) stages a new set",
      PrepareReviseOrReplace:
        "prepare({ kind: 'revise' | 'replace' }) stages a revision over the open card",
      PrepareDuplicateInTurn: "A second prepare() in the same turn marks the set incomplete",
      SettleTurnCommit: "settleTurn({ outcome: 'commit' }) makes the staged set the card",
      SettleTurnAbandon: "settleTurn({ outcome: 'abandon' }) rolls the staged set back",
      CrashRecoverStaged: "The app stops in the turn, and recover() rolls the staged set back",
      CardSent: "The athlete sends the card and every workout is saved",
      CardSentInPart: "The athlete sends the card and only a part is saved",
      CardClosed: "The athlete closes the card, or makeRoom() closes an expired one",
      HistoryDeleted: "Delete history: closePostedBefore() abandons the set",
    },
  },
];

const PRIOR = "change-set (FailedRevisionPreservesPriorProposal)";
const BOTH = "change-set (FailedRevisionPreservesPriorProposal, FreshSetHasNoOldReceipts)";

export const COVERED: readonly Covered[] = [
  { file: SERVICE, kind: "statement", needle: "prepare: (request) =>", models: BOTH },
  { file: SERVICE, kind: "statement", needle: "settleTurn: (request) =>", models: PRIOR },
  { file: SERVICE, kind: "block", needle: "export function rollback(", models: PRIOR },
  { file: DESKTOP, kind: "block", needle: RECOVER, models: PRIOR },
  { file: DESKTOP, kind: "block", needle: "function whyWaiting(", models: PRIOR },
  { file: DESKTOP, kind: "block", needle: "async function makeRoom(", models: PRIOR },
  { file: DESKTOP, kind: "statement", needle: BEFORE_PREPARE, models: PRIOR },
  { file: DESKTOP, kind: "block", needle: "async closePostedBefore(", models: BOTH },
];
