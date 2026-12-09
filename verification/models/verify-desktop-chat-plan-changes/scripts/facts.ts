// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Desktop Chat Plan Changes, daily workout choice totals, text routing, and Answer Check.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "plan-change-flow" | "answer-check";

export type PlanChangeFlowFlag =
  | "TotalsIncludeUndatedWorkouts"
  | "PlanChangeClearsBusyOnEpochChange"
  | "PreviewFailureResetsHiddenTextRouting"
  | "PreviewAttemptChecksExpectedVersion"
  | "SubmitGuardsPausedAndLengthBeforeAppend"
  | "ApplyRequiresPendingOrMatchingRetry"
  | "TextPlanChangeRequiresCanDrain";

export type AnswerCheckFlag =
  | "CheckDockMatchesServerErrorState"
  | "CheckConfirmRejectionUnlocksOrUpdatesCheck"
  | "CheckConfirmRevalidatesPlanVersion"
  | "StartupRecoverySettlesInterruptedChecks"
  | "TextPlanChangeRequiresCanDrain";

export type FlagName = PlanChangeFlowFlag | AnswerCheckFlag;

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

export const PLAN_CHANGE = "packages/sport-cycling/src/plan-change.ts";
export const PLAN_CHANGE_OPS = "packages/coach/src/plan-change-operations.ts";
export const KEPT_EDITS = "packages/coach/src/plan-change-kept-edits.ts";
export const CALENDAR_EDIT = "packages/coach/src/plan-calendar-edit.ts";
export const PENDING_CHECK_REPO = "packages/kernel/src/planning/pending-check-repository.ts";
export const CHAT_CONTROLLER = "apps/desktop-renderer/src/chat/controller.ts";
export const CONTROLLER_HELPERS = "apps/desktop-renderer/src/chat/controller-helpers.ts";
export const PLAN_CHANGE_CHECK_DOCK = "apps/desktop-renderer/src/ui/chat/PlanChangeCheckDock.tsx";
export const ANSWER_CHECK_CARD = "apps/desktop-renderer/src/ui/chat/AnswerCheckCard.tsx";
export const CHAT_VIEW = "apps/desktop-renderer/src/ui/chat/ChatView.tsx";

const TEXT_PLAN_CHANGE_REQUIRES_CAN_DRAIN: FlagFact = {
  name: "TextPlanChangeRequiresCanDrain",
  says: "composer text routing, previewPlanChange 'text' & 'check-action' 'retry', handOffPlanChange, PlanChangeCheckEditor Continue, and AnswerCheckCard Retry all require canDrain/setupReady, while deterministic intents and check actions work without AI",
  read: (s) => {
    const needsAi = s.code(s.block(CONTROLLER_HELPERS, "export function planChangeNeedsAi("));
    const blocked = s.code(s.block(CONTROLLER_HELPERS, "export function planChangePreviewBlocked("));
    const routesText = s.code(s.statement(CHAT_CONTROLLER, "const routesTextToPlanChange = (): boolean =>"));
    const handOff = s.code(s.block(CHAT_CONTROLLER, "const handOffPlanChange = async (text: string): Promise<void> => {"));
    const preview = s.code(s.block(CHAT_CONTROLLER, "async previewPlanChange(intent) {"));
    const apply = s.code(s.block(CHAT_CONTROLLER, "async applyPlanChange(decision) {"));
    const submit = s.code(s.block(CHAT_CONTROLLER, "async submit(message, attachmentIds = []) {"));
    const editor = s.code(s.block(PLAN_CHANGE_CHECK_DOCK, "function PlanChangeCheckEditor("));
    const dock = s.code(s.block(PLAN_CHANGE_CHECK_DOCK, "export function PlanChangeCheckDock("));
    const card = s.code(s.block(ANSWER_CHECK_CARD, "export function AnswerCheckCard("));

    const helperIdentifiesAi =
      /intent\.kind\s*===\s*"text"/.test(needsAi) &&
      /intent\.kind\s*===\s*"check-action"\s*&&\s*intent\.action\s*===\s*"retry"/.test(needsAi) &&
      !/choose-workout|inverse|confirm|cancel|skip/.test(needsAi);
    const helperBlocksWhenNoAi = /!canDrain\s*&&\s*planChangeNeedsAi\(\s*intent\s*\)/.test(blocked);
    const routesRequiresCanDrain = /canDrain\(\)\s*&&\s*shouldRouteTextToPlanChange\(/.test(routesText);
    const handOffUsesPreviewText = /controller\.previewPlanChange\(\s*\{\s*kind:\s*"text",\s*text\s*\}\s*\)/.test(handOff);
    const previewCallsBlocked = /planChangePreviewBlocked\(\s*intent,\s*canDrain\(\),/.test(preview);
    const applyIsDeterministic = !/canDrain\(\)/.test(apply);
    const submitUsesCanTypeAndRoutes =
      /!canType\(\)/.test(submit) && !/!canDrain\(\)/.test(submit) && /routesTextToPlanChange\(\)/.test(submit);
    const editorGuardsOnSetupReady =
      /useEnduragentStore\(\s*setupReady\s*\)/.test(editor) &&
      /if\s*\(\s*!canDrain\b[^\n;]*return;/.test(editor) &&
      /type="submit"[\s\S]*?\bdisabled=\{[^}]*!canDrain\b/.test(editor);
    const dockDisablesOnlyRetry =
      /useEnduragentStore\(\s*setupReady\s*\)/.test(dock) &&
      /retryDisabled=\{\s*!canDrain\s*\}/.test(dock) &&
      !/\bdisabled=\{[^}]*!canDrain\b/.test(dock);
    const cardWiresRetryDisabled =
      /label:\s*"Retry",\s*run:\s*\(\)\s*=>\s*onAction\(\s*"retry"\s*\),\s*disabled:\s*props\.retryDisabled\s*===\s*true/.test(
        card,
      ) && /\bdisabled=\{\s*props\.disabled\s*\|\|\s*action\.disabled\s*===\s*true\s*\}/.test(card);

    return (
      helperIdentifiesAi &&
      helperBlocksWhenNoAi &&
      routesRequiresCanDrain &&
      handOffUsesPreviewText &&
      previewCallsBlocked &&
      applyIsDeterministic &&
      submitUsesCanTypeAndRoutes &&
      editorGuardsOnSetupReady &&
      dockDisablesOnlyRetry &&
      cardWiresRetryDisabled
    );
  },
};

export const MODELS: readonly ModelSpec[] = [
  {
    name: "plan-change-flow",
    dir: "plan-change-flow",
    module: "PlanChangeFlow",
    flags: [
      {
        name: "TotalsIncludeUndatedWorkouts",
        says: "sport-cycling plan-change.ts planTotals() sums totalMinutes(), which never reads workout.date, and coach kept-edit approval and calendar edits build both totals with planTotals()",
        read: (s) => {
          const sum = s.code(s.block(PLAN_CHANGE, "function totalMinutes(workouts: Workout[]): number {"));
          const plan = s.code(s.block(PLAN_CHANGE, "export function planTotals(draft: CreationDraft)"));
          const kept = s.code(s.statement(KEPT_EDITS, "totals: { before: planTotals("));
          const edit = s.code(s.statement(CALENDAR_EDIT, "totals: { before: planTotals("));
          const both = /before:\s*planTotals\([^)]*\),\s*after:\s*planTotals\(/;
          return (
            !/\.date\b/.test(sum) &&
            /minutes:\s*totalMinutes\(week\.workouts\)/.test(plan) &&
            both.test(kept) &&
            both.test(edit)
          );
        },
      },
      {
        name: "PlanChangeClearsBusyOnEpochChange",
        says: "chat/controller.ts previewPlanChange() and applyPlanChange() clear busy: false in finally even if a concurrent chat turn bumped epoch",
        read: (s) => {
          const preview = s.code(s.block(CHAT_CONTROLLER, "async previewPlanChange(intent) {"));
          const apply = s.code(s.block(CHAT_CONTROLLER, "async applyPlanChange(decision) {"));
          const previewGuardedByEpoch = /finally\s*\{[^}]*epoch\s*===\s*previewEpoch[^}]*busy:\s*false/.test(preview);
          const applyGuardedByEpoch = /finally\s*\{[^}]*epoch\s*===\s*applyEpoch[^}]*busy:\s*false/.test(apply);
          return !previewGuardedByEpoch && !applyGuardedByEpoch;
        },
      },
      {
        name: "PreviewFailureResetsHiddenTextRouting",
        says: "chat/controller.ts previewPlanChange() avoids leaving textRouting: true when open is false after a rejected or failed button-triggered preview",
        read: (s) => {
          const preview = s.code(s.block(CHAT_CONTROLLER, "async previewPlanChange(intent) {"));
          const unconditionalTrue = /publishChange\(\{\s*busy:\s*true,\s*textRouting:\s*true,/.test(preview);
          const resetsOnFail = /textRouting:\s*false/.test(preview);
          return !unconditionalTrue || resetsOnFail;
        },
      },
      {
        name: "PreviewAttemptChecksExpectedVersion",
        says: "chat/controller.ts previewPlanChange() refreshes previewAttempt.expectedVersion when library active.version advances before retry",
        read: (s) => {
          const preview = s.code(s.block(CHAT_CONTROLLER, "async previewPlanChange(intent) {"));
          return /previewAttempt\.expectedVersion\s*!==\s*active\.version/.test(preview);
        },
      },
      {
        name: "SubmitGuardsPausedAndLengthBeforeAppend",
        says: "chat/controller.ts submit() rejects paused Plan Changes and over-limit text before appending an athlete message",
        read: (s) => {
          const submit = s.code(s.block(CHAT_CONTROLLER, "async submit(message, attachmentIds = []) {"));
          const pausedIdx = submit.indexOf("if (changesPaused())");
          const lengthIdx = submit.indexOf("PLAN_CHANGE_TEXT_LENGTH_COPY");
          const appendIdx = submit.indexOf('"append-athlete-message"');
          return pausedIdx !== -1 && lengthIdx !== -1 && appendIdx !== -1 && pausedIdx < appendIdx && lengthIdx < appendIdx;
        },
      },
      {
        name: "ApplyRequiresPendingOrMatchingRetry",
        says: "chat/controller.ts applyPlanChange() refuses to issue plan_change.apply when there is neither a pending change nor a matching retry attempt",
        read: (s) => {
          const apply = s.code(s.block(CHAT_CONTROLLER, "async applyPlanChange(decision) {"));
          return /if\s*\(\s*!pending\s*&&\s*retry\s*===\s*null\s*\)/.test(apply);
        },
      },
      TEXT_PLAN_CHANGE_REQUIRES_CAN_DRAIN,
    ],
    rules: [
      {
        name: "FlexibleChoicePreservesPlanTotals",
        says: "Choosing an existing undated flexible-plan workout for today keeps before and after plan totals equal instead of reporting 0 min -> 100 min.",
        harm: "Athletes see Plan totals 0 min -> 100 min and Week 2..N 0 min -> 0 min, making their active flexible plan look wiped out.",
        breaksWhen: [
          {
            when: (f) => !f.TotalsIncludeUndatedWorkouts,
            fixedWith: { TotalsIncludeUndatedWorkouts: true },
            because: "plan totals skip undated workouts again (totalMinutes() reads workout.date, or planTotals(), coach kept-edit totals or calendar-edit totals stop using it), zeroing all undated flexible workouts.",
          },
        ],
        breakWith: [{ TotalsIncludeUndatedWorkouts: false }],
        witness: "WitnessChoicePreviewed",
      },
      {
        name: "PlanChangeBusyAlwaysSettles",
        says: "Once a plan_change.preview or plan_change.apply RPC finishes, planChange.busy always returns to false.",
        harm: "If any queued chat turn starts (epoch += 1) while preview/apply is in flight, finally skips busy: false and permanently deadlocks all plan changes and text-routed chat submission.",
        breaksWhen: [
          {
            when: (f) => !f.PlanChangeClearsBusyOnEpochChange,
            fixedWith: { PlanChangeClearsBusyOnEpochChange: true },
            finding: "PC-2",
            because: "chat/controller.ts finally checks epoch === previewEpoch / applyEpoch before publishing busy: false, while run() increments epoch independently.",
          },
        ],
        breakWith: [{ PlanChangeClearsBusyOnEpochChange: false }],
        witness: "WitnessEpochBumpedDuringFlight",
      },
      {
        name: "TextRoutingMatchesVisibleCancelBar",
        says: "When no plan change RPC is in flight and no change is pending, textRouting is only true while the Plan Change bar (with Cancel) is open.",
        harm: "A rejected or failed button-triggered preview (such as Review Endurance ride or Undo) leaves textRouting: true with open: false, silently hijacking all subsequent Main Chat messages with no Cancel button.",
        breaksWhen: [
          {
            when: (f) => !f.PreviewFailureResetsHiddenTextRouting,
            fixedWith: { PreviewFailureResetsHiddenTextRouting: true },
            finding: "PC-3",
            because: "chat/controller.ts previewPlanChange() sets textRouting: true unconditionally on entry and never resets it when rejected or throwing while open is false.",
          },
        ],
        breakWith: [{ PreviewFailureResetsHiddenTextRouting: false }],
        witness: "WitnessPreviewRejected",
      },
      {
        name: "PreviewRetryUsesFreshVersionAfterRefresh",
        says: "Retrying a failed plan change preview after planLibrary refreshes to a newer active version sends the refreshed expectedVersion.",
        harm: "Retrying reuses the stale expectedVersion in previewAttempt, causing a spurious stale-version rejection even after the library refreshed.",
        breaksWhen: [
          {
            when: (f) => !f.PreviewAttemptChecksExpectedVersion,
            fixedWith: { PreviewAttemptChecksExpectedVersion: true },
            finding: "PC-4",
            because: "chat/controller.ts previewPlanChange() reuses previewAttempt without checking previewAttempt.expectedVersion !== active.version.",
          },
        ],
        breakWith: [{ PreviewAttemptChecksExpectedVersion: false }],
        witness: "WitnessPreviewRetried",
      },
      {
        name: "PausedOrInvalidTextNeverAppendsOrphanMessage",
        says: "Submitting a plan-change text request while Plan Changes are paused never appends an orphaned athlete message to chat.",
        harm: "Athletes would see their text message stuck in chat history with no coach or plan-change response.",
        breaksWhen: [
          {
            when: (f) => !f.SubmitGuardsPausedAndLengthBeforeAppend,
            fixedWith: { SubmitGuardsPausedAndLengthBeforeAppend: true },
            because: "chat/controller.ts submit() no longer guards changesPaused() and length before append-athlete-message.",
          },
        ],
        breakWith: [{ SubmitGuardsPausedAndLengthBeforeAppend: false }],
        witness: "WitnessPausedSubmitTried",
      },
      {
        name: "ApplyNeverFiresWithoutPendingOrRetry",
        says: "applyPlanChange() never issues an apply RPC unless a pending change or matching uncertain retry attempt exists.",
        harm: "Stale clicks could attempt to apply or cancel an already-resolved change.",
        breaksWhen: [
          {
            when: (f) => !f.ApplyRequiresPendingOrMatchingRetry,
            fixedWith: { ApplyRequiresPendingOrMatchingRetry: true },
            because: "chat/controller.ts applyPlanChange() stopped requiring a pending change or matching retry.",
          },
        ],
        breakWith: [{ ApplyRequiresPendingOrMatchingRetry: false }],
        witness: "WitnessApplyTried",
      },
      {
        name: "TextPlanChangeRequiresAiReadiness",
        says: "AI-backed text Plan Change routing and preview ('text' and check 'retry') never fire while AI setup is not ready (~canDrain), while deterministic intents (choose-workout, apply) still work without AI.",
        harm: "Typing or clicking an AI-backed Plan Change control before AI setup completes (or after a provider disconnects) fails against an unconfigured provider instead of waiting for setupReady.",
        breaksWhen: [
          {
            when: (f) => !f.TextPlanChangeRequiresCanDrain,
            fixedWith: { TextPlanChangeRequiresCanDrain: true },
            because: "one or more AI-backed Plan Change entry points stopped gating on canDrain()/setupReady, or deterministic actions became gated on AI readiness.",
          },
        ],
        breakWith: [{ TextPlanChangeRequiresCanDrain: false }],
        witness: "WitnessTextChangeWithoutAiTried",
      },
    ],
    steps: {
      OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
      OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
      SyncBecomesStale: "Intervals.icu sync ages past 24 h and pauses Plan Changes",
      OpenPlanChangeFromCalendar: "Athlete clicks Change in Chat from Calendar",
      ClosePlanChange: "Athlete clicks Cancel on the Plan Change composer bar",
      SubmitTextWhilePaused: "Athlete submits a typed change request while Plan Changes are paused",
      TryTextPlanChangeWithoutAi: "Athlete attempts an AI-backed text Plan Change while AI setup is not ready",
      StartChoicePreview: "Athlete clicks Review Endurance ride on an undated flexible workout",
      RetryChoicePreview: "Athlete retries the failed preview after planLibrary refreshes to v2",
      ChatTurnStartsDuringFlight: "A queued chat turn starts (run() increments epoch)",
      FinishChoicePreviewSuccess: "Server returns the daily-choice preview",
      FinishChoicePreviewRejected: "Server rejects the preview (stale-version / invalid-intent / sync-stale)",
      FinishChoicePreviewTransportError: "Preview RPC drops on transport error and planLibrary refreshes to v2",
      ApplyPendingChange: "Athlete clicks Apply to Plan",
      FinishApplySuccess: "Server applies the pending Plan Change",
      Done: "Plan change flow stays finished",
    },
  },
  {
    name: "answer-check",
    dir: "answer-check",
    module: "PlanChangeAnswerCheck",
    flags: [
      {
        name: "CheckDockMatchesServerErrorState",
        says: "PlanChangeCheckDock does not override a server-ready check to state: 'error' (showing Retry) when plan-change-operations.ts only accepts retry on DB state === 'error'",
        read: (s) => {
          const dock = s.code(s.block(PLAN_CHANGE_CHECK_DOCK, "export function PlanChangeCheckDock("));
          const runCheck = s.code(s.block(PLAN_CHANGE_OPS, "const runCheck = async ("));
          const fakesError = /state:\s*"error",\s*message:\s*state\.error/.test(dock);
          const serverRequiresError = /existing\.state\s*!==\s*"error"/.test(runCheck);
          return !(fakesError && serverRequiresError);
        },
      },
      {
        name: "CheckConfirmRejectionUnlocksOrUpdatesCheck",
        says: "When confirming a ready Answer Check is rejected by previewIntent, the check is either settled/cleared or transitioned instead of staying stuck in DB ready with an active rejection error",
        read: (s) => {
          const runCheck = s.code(s.block(PLAN_CHANGE_OPS, "const runCheck = async ("));
          const rejectedBranch = s.code(s.block(CHAT_CONTROLLER, 'if (result.status === "rejected") {'));
          const rollsBackOnReject = /if\s*\(\s*result\.status\s*===\s*"rejected"\s*\)\s*throw\s+new\s+ConfirmedPreviewRejected/.test(runCheck);
          const clientClearsCheckOnReject = /pendingCheck:\s*null/.test(rejectedBranch);
          return !rollsBackOnReject || clientClearsCheckOnReject;
        },
      },
      {
        name: "CheckConfirmRevalidatesPlanVersion",
        says: "pending-check-repository.ts resolve() checks current(owner) so a stale plan version cannot confirm an old Answer Check",
        read: (s) => {
          const resolve = s.code(s.block(PENDING_CHECK_REPO, "async resolve(input) {"));
          return /if\s*\(\s*!\(await current\(input\.owner\)\)\s*\)\s*throw\s+new\s+PlanCreationStoreError\(\s*"stale-version"\s*\)/.test(resolve);
        },
      },
      {
        name: "StartupRecoverySettlesInterruptedChecks",
        says: "plan-change-operations.ts ready() settles interrupted busy check commands to state: 'error' on daemon startup",
        read: (s) => {
          const ready = s.code(s.statement(PLAN_CHANGE_OPS, "const ready = (): Promise<void> =>"));
          return /listPendingCommands\(\)/.test(ready) && /state:\s*"error"/.test(ready) && /checks\.settle\(/.test(ready);
        },
      },
      TEXT_PLAN_CHANGE_REQUIRES_CAN_DRAIN,
    ],
    rules: [
      {
        name: "CheckRetryButtonOnlyWhenServerAcceptsRetry",
        says: "The Answer Check UI only renders a Retry button when the persisted server check is actually in state 'error'.",
        harm: "When Confirm is rejected by preview validation, PlanChangeCheckDock fakes state: 'error', so clicking Retry sends action: 'retry' against a DB-'ready' check, looping forever on stale-version.",
        breaksWhen: [
          {
            when: (f) => !f.CheckDockMatchesServerErrorState,
            fixedWith: { CheckDockMatchesServerErrorState: true },
            finding: "PC-5",
            because: "PlanChangeCheckDock overrides check.state to 'error' whenever state.error !== null, while runCheck() rejects retry unless existing.state === 'error'.",
          },
        ],
        breakWith: [{ CheckDockMatchesServerErrorState: false }],
        witness: "WitnessConfirmRejected",
      },
      {
        name: "CheckRejectionNeverTrapsComposer",
        says: "A rejected Answer Check confirmation does not roll back the DB check to ready while keeping the Main Chat composer locked on the rejected check.",
        harm: "After Confirm is rejected by preview validation, SQLite rolls back writeCheck(null), keeping the rejected check docked and locking Main Chat composer input.",
        breaksWhen: [
          {
            when: (f) => !f.CheckConfirmRejectionUnlocksOrUpdatesCheck,
            fixedWith: { CheckConfirmRejectionUnlocksOrUpdatesCheck: true },
            finding: "PC-6",
            because: "runCheck() throws ConfirmedPreviewRejected inside checks.resolve()'s transaction (rolling back pending_check_json = NULL) and previewPlanChange() never clears pendingCheck on rejection.",
          },
        ],
        breakWith: [{ CheckConfirmRejectionUnlocksOrUpdatesCheck: false }],
        witness: "WitnessConfirmRejected",
      },
      {
        name: "StalePlanVersionNeverConfirmsCheck",
        says: "Confirming an Answer Check after the active Plan version changes is rejected as stale-version.",
        harm: "An intent translated against an older plan revision could silently mutate a newer plan.",
        breaksWhen: [
          {
            when: (f) => !f.CheckConfirmRevalidatesPlanVersion,
            fixedWith: { CheckConfirmRevalidatesPlanVersion: true },
            because: "pending-check-repository.ts resolve() stopped revalidating current(input.owner).",
          },
        ],
        breakWith: [{ CheckConfirmRevalidatesPlanVersion: false }],
        witness: "WitnessStaleCheckTried",
      },
      {
        name: "InterruptedCheckRecoversToRetryableError",
        says: "A daemon crash while an Answer Check is busy settles the check to retryable state 'error' on restart.",
        harm: "Without startup recovery, an interrupted busy check would stay stuck in 'Checking your answer…' forever and permanently lock the composer.",
        breaksWhen: [
          {
            when: (f) => !f.StartupRecoverySettlesInterruptedChecks,
            fixedWith: { StartupRecoverySettlesInterruptedChecks: true },
            because: "plan-change-operations.ts ready() stopped settling pending busy checks on startup.",
          },
        ],
        breakWith: [{ StartupRecoverySettlesInterruptedChecks: false }],
        witness: "WitnessCrashRecovered",
      },
      {
        name: "AnswerCheckAiActionsRequireReadiness",
        says: "AI-backed Answer Check actions (text submit, PlanChangeCheckEditor Continue, AnswerCheckCard Retry) never fire while ~canDrain, while deterministic Confirm and Cancel still work without AI.",
        harm: "Submitting or retrying an Answer Check without a ready AI provider fails against an unconfigured provider instead of waiting for setupReady, whereas Confirm/Cancel should stay usable.",
        breaksWhen: [
          {
            when: (f) => !f.TextPlanChangeRequiresCanDrain,
            fixedWith: { TextPlanChangeRequiresCanDrain: true },
            because: "PlanChangeCheckDock, PlanChangeCheckEditor, AnswerCheckCard, or previewPlanChange stopped gating AI-backed check actions on canDrain()/setupReady.",
          },
        ],
        breakWith: [{ TextPlanChangeRequiresCanDrain: false }],
        witness: "WitnessAiCheckWithoutAiTried",
      },
    ],
    steps: {
      OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
      OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
      SubmitTextCheck: "Athlete submits a typed Plan Change request",
      TryAiCheckActionWithoutAi: "Athlete attempts an AI-backed Answer Check submit, edit Continue, or Retry while ~canDrain",
      TranslatorReady: "Translator returns an understood intent (DB check -> ready)",
      TranslatorFails: "Translator fails (DB check -> error)",
      DaemonCrashesDuringCheck: "Daemon crashes while check is busy",
      DaemonRecoversOnStartup: "Daemon restarts and runs ready() recovery",
      PlanChangesExternally: "Active Plan version advances externally from v1 to v2",
      ConfirmCheckSucceeds: "Athlete clicks Confirm on the ready check",
      ConfirmCheckRejectedByPreviewIntent: "Confirm fails previewIntent validation; transaction rolls back and UI sets error",
      ConfirmCheckTransportError: "Confirm RPC fails with transport error; DB stays ready and UI sets error",
      ClickRetryOnUiError: "Athlete clicks Retry on the UI error card",
      CancelCheck: "Athlete clicks Cancel on the check card",
      Done: "Answer check stays settled",
    },
  },
];

export const COVERED: readonly Covered[] = [
  { file: PLAN_CHANGE, kind: "block", needle: "function totalMinutes(workouts: Workout[]): number {", models: "plan-change-flow" },
  { file: PLAN_CHANGE, kind: "block", needle: "export function planTotals(draft: CreationDraft)", models: "plan-change-flow" },
  { file: KEPT_EDITS, kind: "statement", needle: "totals: { before: planTotals(", models: "plan-change-flow" },
  { file: CALENDAR_EDIT, kind: "statement", needle: "totals: { before: planTotals(", models: "plan-change-flow" },
  { file: PLAN_CHANGE, kind: "block", needle: "export function applyScheduleIntent<Draft extends CreationDraft>(", models: "plan-change-flow" },
  { file: PLAN_CHANGE_OPS, kind: "statement", needle: "const ready = (): Promise<void> =>", models: "answer-check" },
  { file: PLAN_CHANGE_OPS, kind: "block", needle: "const runCheck = async (", models: "answer-check" },
  { file: PLAN_CHANGE_OPS, kind: "block", needle: 'async "plan_change.preview"(request, onEvent) {', models: "plan-change-flow, answer-check" },
  { file: PLAN_CHANGE_OPS, kind: "block", needle: 'async "plan_change.apply"(request) {', models: "plan-change-flow" },
  { file: PENDING_CHECK_REPO, kind: "block", needle: "async admit(input) {", models: "answer-check" },
  { file: PENDING_CHECK_REPO, kind: "block", needle: "async settle(input) {", models: "answer-check" },
  { file: PENDING_CHECK_REPO, kind: "block", needle: "async resolve(input) {", models: "answer-check" },
  { file: CONTROLLER_HELPERS, kind: "block", needle: "export function planChangeNeedsAi(", models: "plan-change-flow, answer-check" },
  { file: CONTROLLER_HELPERS, kind: "block", needle: "export function planChangePreviewBlocked(", models: "plan-change-flow, answer-check" },
  { file: CONTROLLER_HELPERS, kind: "block", needle: "export function shouldRouteTextToPlanChange(", models: "plan-change-flow" },
  { file: CHAT_CONTROLLER, kind: "statement", needle: "const routesTextToPlanChange = (): boolean =>", models: "plan-change-flow" },
  { file: CHAT_CONTROLLER, kind: "block", needle: "const handOffPlanChange = async (text: string): Promise<void> => {", models: "plan-change-flow" },
  { file: CHAT_CONTROLLER, kind: "block", needle: "closePlanChange() {", models: "plan-change-flow" },
  { file: CHAT_CONTROLLER, kind: "block", needle: "async previewPlanChange(intent) {", models: "plan-change-flow, answer-check" },
  { file: CHAT_CONTROLLER, kind: "block", needle: "async applyPlanChange(decision) {", models: "plan-change-flow" },
  { file: CHAT_CONTROLLER, kind: "block", needle: "async submit(message, attachmentIds = []) {", models: "plan-change-flow" },
  { file: PLAN_CHANGE_CHECK_DOCK, kind: "block", needle: "function PlanChangeCheckEditor(", models: "plan-change-flow, answer-check" },
  { file: PLAN_CHANGE_CHECK_DOCK, kind: "block", needle: "export function PlanChangeCheckDock(", models: "plan-change-flow, answer-check" },
  { file: ANSWER_CHECK_CARD, kind: "block", needle: "export function AnswerCheckCard(", models: "plan-change-flow, answer-check" },
  { file: CHAT_VIEW, kind: "statement", needle: "const planChangeRouting =", models: "plan-change-flow" },
];
