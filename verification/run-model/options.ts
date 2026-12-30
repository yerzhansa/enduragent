// What the scripts/facts.ts and scripts/check.ts of a model pass to the shared runner.

export type FlagMap = Record<string, boolean>;
export type FlagChanges = Readonly<Partial<Record<string, boolean>>>;

export interface Source {
  read(file: string): string;
  block(file: string, needle: string, nth?: number): string;
  call(file: string, needle: string): string;
  statement(file: string, needle: string): string;
  code(text: string): string;
}

export interface Covered {
  readonly file: string;
  readonly kind: "block" | "call" | "statement";
  readonly needle: string;
  readonly nth?: number;
  readonly models: string;
}

export interface BreakCause {
  readonly when: (flags: FlagMap) => boolean;
  readonly fixedWith: FlagChanges;
  /** A known open finding. A cause without one is a regression and ends with exit 1. */
  readonly finding?: string;
  readonly because: string;
}

export interface RuleFact {
  readonly name: string;
  readonly says: string;
  readonly breaksWhen: readonly BreakCause[];
  readonly breakWith: readonly FlagChanges[];
  readonly witness: string;
}

export interface ModelSpec {
  readonly name: string;
  /** The folder below model/, or "" when the files lie directly in model/. */
  readonly dir: string;
  readonly module: string;
  readonly flags: readonly {
    readonly name: string;
    readonly says: string;
    readonly read: (source: Source) => boolean;
  }[];
  readonly rules: readonly RuleFact[];
  readonly steps: Readonly<Record<string, string>>;
}

/**
 * Where the body of a `block` starts when its needle ends with "{".
 * - "needle-brace": at that brace.
 * - "first-free-brace": at the first brace outside parentheses, counted from the start of the
 *   needle. So `save(input: {` finds the body of the function, not the type of `input`.
 */
export type BlockStart = "needle-brace" | "first-free-brace";

export interface ModelOptions {
  /** `import.meta.url` of the scripts/check.ts of the model. */
  readonly script: string;
  readonly models: readonly ModelSpec[];
  readonly covered: readonly Covered[];
  readonly blockStart: BlockStart;
  /** Whether SKILL.md must name the sync commit of references/coverage.json. */
  readonly skillNamesSyncCommit: boolean;
  /** Whether a state without a next step is an error. Default: no. */
  readonly reportDeadlocks?: boolean;
  /** The number of TLC workers. Default: 2. */
  readonly workers?: number | "auto";
  /**
   * The number of TLC workers for a run that prints a trace. With this option, a trace always
   * comes from a run of the broken rule alone. Default: print the trace of the first run.
   */
  readonly traceWorkers?: number;
  /**
   * What `--trace` prints for each step. "variables": each changed variable, from step 2 on.
   * "fields": each changed field of a record or sequence, and all of step 1. Default: "variables".
   */
  readonly traceDetail?: "variables" | "fields";
  /** Whether a .cfg that disagrees on the flag of a finding names that finding. Default: no. */
  readonly driftNamesFinding?: boolean;
  /**
   * What a broken variant starts from. "code": the flags of today's code. "fixed": the same
   * flags with every cause of the rule fixed. Default: "code".
   */
  readonly brokenVariantsFrom?: "code" | "fixed";
}
