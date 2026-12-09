// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Desktop Chat Plan Creation lifecycle, command queue, limits editor, discard, and activate.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "creation-lifecycle" | "command-limits";

export type LifecycleFlag =
  | "InstallNullInvalidatesOpenActivate"
  | "StartClearsCommandIdOnReceiveOrDiscard"
  | "SlashPlanChecksCreationBlocksWorkAndCheck"
  | "OpenActivateRequiresNonEmptyDraft"
  | "ConfirmActivateChecksOutputFingerprint"
  | "PlanCreationStartsOnCanType";

export type CommandLimitsFlag =
  | "ReadLimitsUsesCancellationToken"
  | "DrainClearsQueueOnRejectedResult"
  | "EditGuardedWhileBusyOrReading"
  | "PreviewLimitsUsesTokenGuard"
  | "ReadLimitsRequiresCanDrain";

export type FlagName = LifecycleFlag | CommandLimitsFlag;

export type FlagMap = Record<string, boolean>;

export interface Source {
  read(file: string): string;
  block(file: string, needle: string, nth?: number): string;
  call(file: string, needle: string): string;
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
  readonly kind: "block" | "call" | "statement";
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

export const FLOW = "apps/desktop-renderer/src/chat/plan-creation-flow.ts";
export const CHAT_CONTROLLER = "apps/desktop-renderer/src/chat/controller.ts";
export const CREATION_OPS = "packages/coach/src/plan-creation-operations.ts";
export const LIMITS_STEP = "apps/desktop-renderer/src/ui/chat/plan-creation/LimitsStep.tsx";

export const MODELS: readonly ModelSpec[] = [
  {
    name: "creation-lifecycle",
    dir: "creation-lifecycle",
    module: "PlanCreationLifecycle",
    flags: [
      {
        name: "InstallNullInvalidatesOpenActivate",
        says: "plan-creation-flow.ts install(null) resets activePlanKnowledge or openActivate() re-checks model/draft after awaiting plan.list",
        read: (s) => {
          const install = s.code(s.block(FLOW, "const install = ("));
          const openActivate = s.code(s.block(FLOW, "async openActivate() {"));
          const installResetsKnowledge = /if\s*\(\s*next\s*===\s*null\s*\)\s*\{[^}]*activePlanKnowledge\s*=/.test(install);
          const afterListChecksModel = /call\(\s*"plan\.list"[\s\S]*?(?:model\s*===\s*null|model\?\.draft|target\s*!==\s*model)/.test(openActivate);
          return installResetsKnowledge || afterListChecksModel;
        },
      },
      {
        name: "StartClearsCommandIdOnReceiveOrDiscard",
        says: "plan-creation-flow.ts install() clears startCommandId whenever a creation arrives or leaves, or plan_creation.start checks a replayed creation for a finished status before it projects it",
        read: (s) => {
          const install = s.code(s.block(FLOW, "const install = ("));
          const start = s.code(s.block(CREATION_OPS, 'async "plan_creation.start"(request) {'));
          const installClears = /startCommandId\s*=\s*null/.test(install);
          const startHandlesFinishedReplay =
            /snapshot\.status\s*(?:===|!==)\s*"(?:activated|discarded|closed)"/.test(start);
          return installClears || startHandlesFinishedReplay;
        },
      },
      {
        name: "SlashPlanChecksCreationBlocksWorkAndCheck",
        says: "chat/controller.ts openPlanCreation() refuses while planCreationFlow.blocksWork() or a Plan Change Answer Check is pending, and submit() reaches /plan only through openPlanCreation() or after both checks",
        read: (s) => {
          const submit = s.code(s.block(CHAT_CONTROLLER, "async submit(message, attachmentIds = []) {"));
          const open = s.code(s.block(CHAT_CONTROLLER, "async openPlanCreation() {"));
          const openChecksBoth =
            /planCreationFlow\.blocksWork\(\)/.test(open) && /pendingChangeCheck\(\)/.test(open);
          const slashIdx = submit.indexOf('"/plan"');
          if (slashIdx === -1) return false;
          const before = submit.slice(0, slashIdx);
          const slashBranch = submit.slice(slashIdx, submit.indexOf("return true", slashIdx));
          const submitChecksBothFirst =
            before.includes("planCreationFlow.blocksWork()") && before.includes("pendingChangeCheck()");
          const slashUsesOpen = /openPlanCreation\(\)/.test(slashBranch);
          return openChecksBoth && (slashUsesOpen || submitChecksBothFirst);
        },
      },
      {
        name: "OpenActivateRequiresNonEmptyDraft",
        says: "plan-creation-flow.ts openActivate() refuses to open activation confirmation when the draft has zero workouts",
        read: (s) => {
          const openActivate = s.code(s.block(FLOW, "async openActivate() {"));
          return /!draft\.weeks\.some\(\s*\(week\)\s*=>\s*week\.workouts\.length\s*>\s*0\s*\)/.test(openActivate);
        },
      },
      {
        name: "ConfirmActivateChecksOutputFingerprint",
        says: "plan-creation-operations.ts plan_creation.activate returns draft-changed when card.draft.outputFingerprint !== parsed.outputFingerprint",
        read: (s) => {
          const activate = s.code(s.block(CREATION_OPS, 'async "plan_creation.activate"(request) {'));
          return /card\.draft\.outputFingerprint\s*!==\s*parsed\.outputFingerprint/.test(activate) && /status:\s*"draft-changed"/.test(activate);
        },
      },
      {
        name: "PlanCreationStartsOnCanType",
        says: "chat/controller.ts openPlanCreation() and submit() gate on canType(), not canDrain(), so Plan Creation can start before AI setup completes",
        read: (s) => {
          const open = s.code(s.block(CHAT_CONTROLLER, "async openPlanCreation() {"));
          const submit = s.code(s.block(CHAT_CONTROLLER, "async submit(message, attachmentIds = []) {"));
          return (
            /!canType\(\)/.test(open) &&
            !/canDrain\(\)/.test(open) &&
            /!canType\(\)/.test(submit) &&
            !/canDrain\(\)/.test(submit)
          );
        },
      },
    ],
    rules: [
      {
        name: "ActivateDialogNeverOpensWithoutDraft",
        says: "The Activate confirmation dialog never opens when Plan Creation has been cleared or no longer has a valid draft.",
        harm: "If background refresh delivers receive(null) while openActivate() awaits plan.list, confirmation becomes 'activate' with model === null, setting blocksWork() = true on a ghost dialog whose Confirm button no-ops.",
        breaksWhen: [
          {
            when: (f) => !f.InstallNullInvalidatesOpenActivate,
            fixedWith: { InstallNullInvalidatesOpenActivate: true },
            finding: "PCR-1",
            because: "plan-creation-flow.ts install(null) does not reset activePlanKnowledge and openActivate() does not re-check model/draft after awaiting plan.list.",
          },
        ],
        breakWith: [{ InstallNullInvalidatesOpenActivate: false }],
        witness: "WitnessBackgroundNullDuringOpenActivate",
      },
      {
        name: "DiscardedCreationNeverResurrectedByStartReplay",
        says: "After an unfinished Plan Creation is discarded, starting Plan Creation again creates a fresh creation rather than resurrecting the discarded one as in-progress.",
        harm: "When start() dropped on transport error, startCommandId remained cached across receive() and confirmDiscard(); the next start() replayed it and projectAt() coerced status 'discarded' to 'in-progress', leaving a zombie card whose edits all fail with no-unfinished-creation.",
        breaksWhen: [
          {
            when: (f) => !f.StartClearsCommandIdOnReceiveOrDiscard,
            fixedWith: { StartClearsCommandIdOnReceiveOrDiscard: true },
            finding: "PCR-4",
            because: "startCommandId is never cleared by receive()/install()/confirmDiscard(), and server projectAt() coerces terminal statuses to 'in-progress'.",
          },
        ],
        breakWith: [{ StartClearsCommandIdOnReceiveOrDiscard: false }],
        witness: "WitnessStartReplayedAfterDiscard",
      },
      {
        name: "SlashPlanRespectsModalAndChangeCheckLocks",
        says: "Submitting /plan is blocked while a Plan Creation discard/activate dialog or Plan Change Answer Check is active.",
        harm: "/plan runs before blocksWork() and pendingChangeCheck(), stealing focus behind open modals or opening Plan Creation on top of a docked Answer Check.",
        breaksWhen: [
          {
            when: (f) => !f.SlashPlanChecksCreationBlocksWorkAndCheck,
            fixedWith: { SlashPlanChecksCreationBlocksWorkAndCheck: true },
            finding: "PCR-5",
            because: "chat/controller.ts submit() handles /plan before checking planCreationFlow.blocksWork() and pendingChangeCheck(), and openPlanCreation() omits both guards.",
          },
        ],
        breakWith: [{ SlashPlanChecksCreationBlocksWorkAndCheck: false }],
        witness: "WitnessSlashPlanTriedUnderLock",
      },
      {
        name: "EmptyDraftNeverActivates",
        says: "A draft whose confirmed limits leave zero workouts can never enter activation confirmation.",
        harm: "Activating a zero-workout draft would replace an active plan with an empty schedule.",
        breaksWhen: [
          {
            when: (f) => !f.OpenActivateRequiresNonEmptyDraft,
            fixedWith: { OpenActivateRequiresNonEmptyDraft: true },
            because: "plan-creation-flow.ts openActivate() stopped requiring draft.weeks.some(week => week.workouts.length > 0).",
          },
        ],
        breakWith: [{ OpenActivateRequiresNonEmptyDraft: false }],
        witness: "WitnessEmptyActivateTried",
      },
      {
        name: "DriftedDraftRequiresFreshReview",
        says: "If the built draft's outputFingerprint changes before activation confirms, the server refuses with draft-changed instead of activating an unseen plan.",
        harm: "The athlete could confirm one draft and silently activate different workouts.",
        breaksWhen: [
          {
            when: (f) => !f.ConfirmActivateChecksOutputFingerprint,
            fixedWith: { ConfirmActivateChecksOutputFingerprint: true },
            because: "plan-creation-operations.ts plan_creation.activate stopped checking outputFingerprint.",
          },
        ],
        breakWith: [{ ConfirmActivateChecksOutputFingerprint: false }],
        witness: "WitnessDriftActivateTried",
      },
      {
        name: "PlanCreationStartsWithoutAiSetup",
        says: "Plan Creation can start and progress deterministically as soon as canType() holds, even before AI setup completes (~canDrain).",
        harm: "Gating openPlanCreation() or submit() on canDrain() would block athletes from starting Plan Creation before connecting an AI provider.",
        breaksWhen: [
          {
            when: (f) => !f.PlanCreationStartsOnCanType,
            fixedWith: { PlanCreationStartsOnCanType: true },
            because: "chat/controller.ts openPlanCreation() or submit() stopped gating on canType() or began requiring canDrain().",
          },
        ],
        breakWith: [{ PlanCreationStartsOnCanType: false }],
        witness: "WitnessStartedWithoutAi",
      },
    ],
    steps: {
      OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
      OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
      StartPlanCreationClean: "Athlete starts Plan Creation cleanly",
      StartPlanCreationTransportDrop: "plan_creation.start commits on server, then WebSocket drops (startCommandId stays cached)",
      ReceiveServerCreation: "Background refresh delivers the unfinished creation via receive()",
      CompleteInputsToEmptyDraft: "Athlete enters limits that leave zero workouts",
      CompleteInputsToValidDraft: "Athlete finishes Goal, Week, and Limits to reach a valid live draft",
      TryActivateEmptyDraft: "Athlete tries to activate a zero-workout draft",
      BeginOpenActivate: "Athlete clicks Activate (calling plan.list)",
      BackgroundSyncReceivesNull: "Background refresh receives null while plan.list is in flight",
      FinishOpenActivate: "plan.list resolves and openActivate() opens the Activate dialog unless the fix sees the card cleared or its draft gone",
      ServerDraftDriftsBeforeConfirm: "Server draft outputFingerprint drifts before confirm",
      ConfirmActivate: "Athlete confirms activation in the dialog",
      OpenAndConfirmDiscard: "Athlete discards the unfinished Plan Creation",
      StartPlanCreationAgainAfterDiscard: "Athlete starts Plan Creation again after discarding",
      OpenPlanChangeCheck: "A Plan Change Answer Check docks in Main Chat",
      SubmitSlashPlan: "Athlete submits /plan while a modal or Answer Check lock is active",
      Done: "Plan Creation lifecycle stays settled",
    },
  },
  {
    name: "command-limits",
    dir: "command-limits",
    module: "PlanCreationCommandLimits",
    flags: [
      {
        name: "ReadLimitsUsesCancellationToken",
        says: "plan-creation-flow.ts readLimits() captures a generation/token and discards stale responses after leaving and re-entering the Limits step",
        read: (s) => {
          const readLimits = s.code(s.block(FLOW, "async readLimits(text) {"));
          return /(?:readToken|limitsToken|editorToken|currentLimits)\s*[=!]/.test(readLimits) || /limits\s*!==\s*\w+/.test(readLimits);
        },
      },
      {
        name: "DrainClearsQueueOnRejectedResult",
        says: "plan-creation-flow.ts drainCommands() clears queued commands when a command returns rejected (status !== 'set') so stale commands do not run and leak error",
        read: (s) => {
          const drain = s.code(s.block(FLOW, "const drainCommands = async (): Promise<void> => {"));
          const rejectedElse = /if\s*\(\s*result\.status\s*===\s*"set"\s*\)\s*\{[^}]*\}\s*else\s*\{([^}]*)\}/.exec(drain)?.[1] ?? "";
          return /queued\.length\s*=\s*0/.test(rejectedElse) || /\breturn\b/.test(rejectedElse);
        },
      },
      {
        name: "EditGuardedWhileBusyOrReading",
        says: "plan-creation-flow.ts edit() and openDiscard() refuse while busy() or limits.reading is true",
        read: (s) => {
          const edit = s.code(s.block(FLOW, "edit(step) {"));
          const openDiscard = s.code(s.block(FLOW, "openDiscard() {"));
          const busyFn = s.code(s.statement(FLOW, "const busy = (): boolean =>"));
          const editChecksBusy = /busy\(\)/.test(edit);
          const readingBlocks = /limits\?\.reading/.test(busyFn) || (/limits\?\.reading/.test(edit) && /limits\?\.reading/.test(openDiscard));
          return editChecksBusy && readingBlocks;
        },
      },
      {
        name: "PreviewLimitsUsesTokenGuard",
        says: "plan-creation-flow.ts previewLimits() checks token !== previewToken before applying a preview result",
        read: (s) => {
          const preview = s.code(s.block(FLOW, "const previewLimits = async (): Promise<void> => {"));
          return /const\s+token\s*=\s*\+\+previewToken/.test(preview) && /token\s*!==\s*previewToken/.test(preview);
        },
      },
      {
        name: "ReadLimitsRequiresCanDrain",
        says: "chat/controller.ts readPlanCreationLimits() gates planCreationFlow.readLimits() on canDrain(), and LimitsStep.tsx reads setupReady to guard read() and disable Add while keeping Skip/Continue/Remove available",
        read: (s) => {
          const ctrlRead = s.code(s.statement(CHAT_CONTROLLER, "readPlanCreationLimits:"));
          const limitsStep = s.code(s.block(LIMITS_STEP, "export function LimitsStep("));
          const ctrlGuarded = /canDrain\(\)\s*\?\s*planCreationFlow\.readLimits\(/.test(ctrlRead);
          const stepReadsSetup =
            /const\s+canDrain\s*=\s*useEnduragentStore\(\s*setupReady\s*\)/.test(limitsStep);
          const readGuarded =
            /const\s+read\s*=\s*\(\)\s*:\s*void\s*=>\s*\{\s*if\s*\(\s*canDrain\b/.test(limitsStep);
          const addDisabled =
            /\bdisabled=\{[^}]*!canDrain\b[^}]*\}\s*onClick=\{read\}/.test(limitsStep);
          const confirmNotBlockedOnAi =
            /\bdisabled=\{busy\}\s*onClick=\{\(\)\s*=>\s*actions\?\.confirmPlanCreationLimits\(\)\}/.test(
              limitsStep,
            );
          const removeNotBlockedOnAi =
            /\bdisabled=\{busy\}\s*onRemove=\{\(\)\s*=>\s*actions\?\.removePlanCreationLimit\(/.test(
              limitsStep,
            );
          return (
            ctrlGuarded &&
            stepReadsSetup &&
            readGuarded &&
            addDisabled &&
            confirmNotBlockedOnAi &&
            removeNotBlockedOnAi
          );
        },
      },
    ],
    rules: [
      {
        name: "StaleReadLimitsNeverCorruptsFreshEditor",
        says: "An in-flight plan_creation.read_limits response from an earlier Limits editor session never injects rules or errors into a newly opened Limits editor.",
        harm: "Leaving Limits (Change Goal) and returning, or a background refresh that installs a card which replaces the Limits editor, while read_limits is in flight lets the old response mutate the new editor when readLimits() only checks limits !== null with no token.",
        breaksWhen: [
          {
            when: (f) => !f.ReadLimitsUsesCancellationToken,
            fixedWith: { ReadLimitsUsesCancellationToken: true },
            finding: "PCR-2",
            because: "plan-creation-flow.ts readLimits() has no cancellation token or object identity guard, unlike previewLimits().",
          },
        ],
        breakWith: [{ ReadLimitsUsesCancellationToken: false }],
        witness: "WitnessStaleReadReturned",
      },
      {
        name: "RejectedCommandStopsQueueAndNeverLeaksError",
        says: "When a queued Plan Creation command is rejected by the server, remaining queued commands are cleared rather than executing on top of the rejected state and leaving a stale error banner.",
        harm: "A second queued command executes on top of a stale/rejected model and succeeds without clearing the first command's error banner.",
        breaksWhen: [
          {
            when: (f) => !f.DrainClearsQueueOnRejectedResult,
            fixedWith: { DrainClearsQueueOnRejectedResult: true },
            finding: "PCR-3",
            because: "plan-creation-flow.ts drainCommands() omits queued.length = 0 in the result.status !== 'set' branch (unlike catch).",
          },
        ],
        breakWith: [{ DrainClearsQueueOnRejectedResult: false }],
        witness: "WitnessRejectHappened",
      },
      {
        name: "NoStepSwitchOrDiscardDuringActiveReadOrWrite",
        says: "Switching Plan Creation steps or opening Discard is blocked while read_limits or queued writes are active.",
        harm: "edit() ignores busy() and limits.reading, and openDiscard() ignores limits.reading, letting the athlete tear down editor state mid-RPC.",
        breaksWhen: [
          {
            when: (f) => !f.EditGuardedWhileBusyOrReading,
            fixedWith: { EditGuardedWhileBusyOrReading: true },
            finding: "PCR-6",
            because: "plan-creation-flow.ts edit() does not check busy() or limits.reading, and busy() excludes limits.reading.",
          },
        ],
        breakWith: [{ EditGuardedWhileBusyOrReading: false }],
        witness: "WitnessStaleReadReturned",
      },
      {
        name: "StalePreviewNeverOverwritesLimitsSummary",
        says: "A stale plan_creation.preview response from an earlier previewToken is discarded instead of overwriting the Limits summary.",
        harm: "An outdated live draft preview could replace the summary for the athlete's newest limits.",
        breaksWhen: [
          {
            when: (f) => !f.PreviewLimitsUsesTokenGuard,
            fixedWith: { PreviewLimitsUsesTokenGuard: true },
            because: "plan-creation-flow.ts previewLimits() stopped guarding on token !== previewToken.",
          },
        ],
        breakWith: [{ PreviewLimitsUsesTokenGuard: false }],
        witness: "WitnessStalePreviewReturned",
      },
      {
        name: "ReadLimitsRequiresAiReadiness",
        says: "AI-backed plan_creation.read_limits never fires while ~canDrain, while deterministic Limits steps (Skip, Continue, Remove, Change Goal) still work without AI.",
        harm: "Submitting typed limits without a ready AI provider fails against an unconfigured provider instead of disabling Add while allowing Skip/Continue/Remove.",
        breaksWhen: [
          {
            when: (f) => !f.ReadLimitsRequiresCanDrain,
            fixedWith: { ReadLimitsRequiresCanDrain: true },
            because: "chat/controller.ts readPlanCreationLimits() or LimitsStep.tsx stopped gating read_limits on canDrain()/setupReady, or gated Skip/Continue/Remove on AI readiness.",
          },
        ],
        breakWith: [{ ReadLimitsRequiresCanDrain: false }],
        witness: "WitnessReadLimitsWithoutAiTried",
      },
    ],
    steps: {
      OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
      OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
      StartReadLimits: "Athlete submits typed limit text to plan_creation.read_limits",
      TryReadLimitsWithoutAi: "Athlete attempts plan_creation.read_limits while AI setup is not ready (~canDrain)",
      SwitchToGoalStep: "Athlete clicks Change Goal while read_limits or command drain is active",
      ReturnToLimitsStep: "Athlete returns to the Limits step (fresh editor generation 2)",
      BackgroundRefreshReplacesEditor: "Background refresh installs a card that replaces the Limits editor (a new creation, or the card leaves and comes back)",
      ReadLimitsResolves: "In-flight read_limits RPC resolves",
      PreviewLimitsResolves: "In-flight plan_creation.preview RPC resolves",
      EnqueueTwoCommands: "Athlete queues two Plan Creation mutations (such as Skip/Continue or Goal/Week updates)",
      DrainFirstCommandRejected: "Server rejects the first queued command (stale-version / invalid-input)",
      DrainSecondCommandSucceeds: "Second queued command runs and succeeds while stale error remains",
      Done: "Command queue and Limits editor stay idle",
    },
  },
];

export const COVERED: readonly Covered[] = [
  { file: FLOW, kind: "block", needle: "const previewLimits = async (): Promise<void> => {", models: "command-limits" },
  { file: FLOW, kind: "block", needle: "const install = (", models: "creation-lifecycle" },
  { file: FLOW, kind: "block", needle: "const drainCommands = async (): Promise<void> => {", models: "command-limits" },
  { file: FLOW, kind: "block", needle: "const enqueue = (command: Command): Promise<void> => {", models: "command-limits" },
  { file: FLOW, kind: "statement", needle: "const busy = (): boolean =>", models: "command-limits" },
  { file: FLOW, kind: "block", needle: "async start() {", models: "creation-lifecycle" },
  { file: FLOW, kind: "block", needle: "edit(step) {", models: "command-limits" },
  { file: FLOW, kind: "block", needle: "async readLimits(text) {", models: "command-limits" },
  { file: FLOW, kind: "block", needle: "openDiscard() {", models: "command-limits" },
  { file: FLOW, kind: "block", needle: "async confirmDiscard() {", models: "creation-lifecycle" },
  { file: FLOW, kind: "block", needle: "async openActivate() {", models: "creation-lifecycle" },
  { file: FLOW, kind: "block", needle: "async confirmActivate() {", models: "creation-lifecycle" },
  { file: CREATION_OPS, kind: "statement", needle: "const projectAt = async (snapshot: PlanCreationSnapshot, version: number) =>", models: "creation-lifecycle" },
  { file: CREATION_OPS, kind: "block", needle: 'async "plan_creation.start"(request) {', models: "creation-lifecycle" },
  { file: CREATION_OPS, kind: "block", needle: 'async "plan_creation.activate"(request) {', models: "creation-lifecycle" },
  { file: CHAT_CONTROLLER, kind: "block", needle: "async openPlanCreation() {", models: "creation-lifecycle" },
  { file: CHAT_CONTROLLER, kind: "block", needle: "async submit(message, attachmentIds = []) {", models: "creation-lifecycle" },
  { file: CHAT_CONTROLLER, kind: "statement", needle: "readPlanCreationLimits:", models: "command-limits" },
  { file: LIMITS_STEP, kind: "block", needle: "export function LimitsStep(", models: "command-limits" },
];
