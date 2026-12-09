// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Desktop Chat Coach Decision lifecycle, continuation stop/retry, spend-cap resume,
// protocol-fault sync, and daemon answer immutability.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "coach-decision";

export type FlagName =
  | "StopDecisionContinuationDiscardsTurn"
  | "RetryDecisionCoordinatesWithActionTask"
  | "ProtocolFaultKeepsOrRefreshesPersistedDecision"
  | "CapLiftedCoordinatesWithActionTask"
  | "HistoryErasedRelaunchesSavedChoice"
  | "ClientGuardsAnswerAndSkipWhileBusy"
  | "DaemonRejectsMutatingSavedAnswer"
  | "AnswerDecisionRequiresCanDrain"
  | "IdleSavedChoiceDoesNotSpinWithoutCanDrain"
  | "ResumeRelaunchesPendingSavedChoiceOnSetupReady";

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

const CONTROLLER = "apps/desktop-renderer/src/chat/controller.ts";
const DECISION_PANEL = "apps/desktop-renderer/src/ui/chat/CoachDecisionPanel.tsx";
const COACH_AGENT = "packages/engine/src/agent/coach-agent.ts";
const DELETE_HISTORY = "packages/coach/src/coach-timeline/delete-history.ts";
const HISTORY_SLICE = "apps/desktop-renderer/src/state/conversation-history-slice.ts";
const CONTINUOUS_CONVERSATION = "packages/engine/src/agent/continuous-conversation.ts";

export const COVERED: readonly Covered[] = [
  { file: CONTROLLER, kind: "block", needle: "if (requestedDecision !== undefined) {", nth: 2, models: "coach-decision" },
  { file: CONTROLLER, kind: "statement", needle: "const resumeSavedChoice =", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "const continueDecision = (", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "if (interruptedText !== undefined) {", nth: 2, models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "const start = (): Promise<void> => {", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "resume() {", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "capLifted() {", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "async retryDecision() {", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "answerDecision(decisionId, answer) {", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "skipDecision(decisionId) {", models: "coach-decision" },
  { file: DECISION_PANEL, kind: "block", needle: "export function CoachDecisionPanel(", models: "coach-decision" },
  { file: COACH_AGENT, kind: "block", needle: "async answerCoachDecision(", models: "coach-decision" },
  { file: COACH_AGENT, kind: "block", needle: "async skipCoachDecision(", models: "coach-decision" },
  { file: CONTINUOUS_CONVERSATION, kind: "block", needle: "export function withConversationTurn<T>(", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "async historyErased() {", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "const refreshDecision = async (", models: "coach-decision" },
  { file: DELETE_HISTORY, kind: "block", needle: "export async function deleteConversationHistory(", models: "coach-decision" },
  { file: HISTORY_SLICE, kind: "block", needle: "export function conversationTurnBusy(", models: "coach-decision" },
];

export const MODELS: readonly ModelSpec[] = [
  {
    name: "coach-decision",
    dir: "coach-decision",
    module: "CoachDecisionLifecycle",
    flags: [
      {
        name: "StopDecisionContinuationDiscardsTurn",
        says: 'controller.ts continueDecision() calls reduce({ type: "discard", requestKey }) when interruptedText !== undefined instead of leaving a dangling interrupted activeTurn',
        read: (s) => {
          const branch = s.code(s.block(CONTROLLER, "if (interruptedText !== undefined) {", 2));
          return /reduce\s*\(\s*\{\s*type:\s*"discard"/.test(branch);
        },
      },
      {
        name: "RetryDecisionCoordinatesWithActionTask",
        says: "controller.ts retryDecision() awaits or refuses while decisionActionTask !== undefined before refreshDecision() clears decisionError",
        read: (s) => {
          const fn = s.code(s.block(CONTROLLER, "async retryDecision() {"));
          const refreshIdx = fn.indexOf("refreshDecision");
          const beforeRefresh = refreshIdx === -1 ? fn : fn.slice(0, refreshIdx);
          return (
            /decisionActionTask/.test(beforeRefresh) ||
            /await\s+decisionActionTask/.test(fn) ||
            /Promise\.allSettled\s*\(\s*\[[^\]]*decisionActionTask/.test(fn)
          );
        },
      },
      {
        name: "ProtocolFaultKeepsOrRefreshesPersistedDecision",
        says: "controller.ts run() requestedDecision protocol-fault branch preserves or refreshes the daemon-persisted decision instead of wiping decision = null",
        read: (s) => {
          const branch = s.code(s.block(CONTROLLER, "if (requestedDecision !== undefined) {", 2));
          return !/\bdecision\s*=\s*null\b/.test(branch) || /refreshDecision\s*\(/.test(branch);
        },
      },
      {
        name: "CapLiftedCoordinatesWithActionTask",
        says: "controller.ts capLifted() awaits or coordinates with decisionActionTask before calling continueDecision('resumeCoachDecision', ...)",
        read: (s) => {
          const fn = s.code(s.block(CONTROLLER, "capLifted() {"));
          return /decisionActionTask/.test(fn);
        },
      },
      {
        name: "HistoryErasedRelaunchesSavedChoice",
        says: "controller.ts historyErased() waits for decisionActionTask to settle (await Promise.allSettled([decisionActionTask])), then re-reads with refreshDecision(), then relaunches a pending saved choice via resumeSavedChoice(await refreshDecision()) (or inline continueDecision('resumeCoachDecision', loaded, ...) when savedChoicePending(loaded) && decisionActionTask === undefined); or never clears decisionError",
        read: (s) => {
          const erased = s.code(s.block(CONTROLLER, "async historyErased() {"));
          const refresh = s.code(s.block(CONTROLLER, "const refreshDecision = async ("));
          const resumeHelper = s.code(s.statement(CONTROLLER, "const resumeSavedChoice ="));
          const refreshes = /\brefreshDecision\b/.test(erased);
          const clearsError = /decisionError\s*=\s*null/.test(refresh);
          if (!refreshes || !clearsError) return true;
          const waitAt = erased.search(/await\s+Promise\.allSettled\s*\(\s*\[\s*decisionActionTask\s*\]\s*\)/);
          if (waitAt === -1) return false;
          const helperMatch = resumeHelper.match(
            /const\s+resumeSavedChoice\s*=\s*\(\s*(\w+)\b[^)]*\)[^{;=]*=>[\s\S]*savedChoicePending\s*\(\s*(\w+)\s*\)[\s\S]*decisionActionTask\s*===\s*undefined[\s\S]*continueDecision\s*\(\s*"resumeCoachDecision"\s*,\s*(\w+)\b/,
          );
          const helperValid =
            helperMatch !== null &&
            helperMatch[1] === helperMatch[2] &&
            helperMatch[1] === helperMatch[3];
          const directCall = erased.match(
            /(?:await\s+|void\s+)?resumeSavedChoice\s*\(\s*await\s+refreshDecision\s*\(\s*\)\s*\)/,
          );
          if (helperValid && directCall !== null && waitAt < erased.indexOf(directCall[0])) {
            return true;
          }
          const reread = erased.match(/(?:const|let)\s+(\w+)\s*=\s*await\s+refreshDecision\s*\(\s*\)/);
          if (reread === null) return false;
          const rereadAt = erased.indexOf(reread[0]);
          if (waitAt >= rereadAt) return false;
          const helperVarCall = erased.match(
            new RegExp(`(?:await\\s+|void\\s+)?resumeSavedChoice\\s*\\(\\s*${reread[1]}\\s*\\)`),
          );
          if (helperValid && helperVarCall !== null && rereadAt < erased.indexOf(helperVarCall[0])) {
            return true;
          }
          const relaunch = erased.match(
            /if\s*\(\s*savedChoicePending\s*\(\s*(\w+)\s*\)\s*&&\s*decisionActionTask\s*===\s*undefined\s*\)\s*\{?\s*(?:await\s+|void\s+)?continueDecision\s*\(\s*"resumeCoachDecision"\s*,\s*(\w+)\b/,
          );
          return (
            relaunch !== null &&
            rereadAt < erased.indexOf(relaunch[0]) &&
            relaunch[1] === reread[1] &&
            relaunch[2] === reread[1]
          );
        },
      },
      {
        name: "ClientGuardsAnswerAndSkipWhileBusy",
        says: 'controller.ts answerDecision() and skipDecision() refuse when state.status === "streaming", decisionActionTask !== undefined, or decision?.status !== "unanswered"',
        read: (s) => {
          const ans = s.code(s.block(CONTROLLER, "answerDecision(decisionId, answer) {"));
          const skip = s.code(s.block(CONTROLLER, "skipDecision(decisionId) {"));
          const guarded = (fn: string) =>
            /state\.status\s*===\s*"streaming"/.test(fn) &&
            /decisionActionTask\s*!==\s*undefined/.test(fn) &&
            /decision\?\.status\s*!==\s*"unanswered"/.test(fn);
          return guarded(ans) && guarded(skip);
        },
      },
      {
        name: "DaemonRejectsMutatingSavedAnswer",
        says: "coach-agent.ts answerCoachDecision() and skipCoachDecision() run under the chat's session lock (withConversationTurn -> withSessionLock), and answerCoachDecision() throws when an already-answered decision receives a different answer",
        read: (s) => {
          const fn = s.code(s.block(COACH_AGENT, "async answerCoachDecision("));
          const skip = s.code(s.block(COACH_AGENT, "async skipCoachDecision("));
          const turn = s.code(s.block(CONTINUOUS_CONVERSATION, "export function withConversationTurn<T>("));
          const locked = (body: string): boolean =>
            /return\s+withSessionLock\s*\(\s*request\.chatId\s*,/.test(body) ||
            (/return\s+withConversationTurn\s*\([^,]+,\s*request\.chatId\s*,/.test(body) &&
              /return\s+withSessionLock\s*\(\s*chatId\s*,\s*work\s*\)/.test(turn));
          return (
            locked(fn) &&
            locked(skip) &&
            /current\.status\s*===\s*"answered"/.test(fn) &&
            /JSON\.stringify\s*\(\s*current\.answer\s*\)\s*!==\s*JSON\.stringify\s*\(\s*request\.answer\s*\)\s*\)\s*\{\s*throw\b/.test(
              fn,
            )
          );
        },
      },
      {
        name: "AnswerDecisionRequiresCanDrain",
        says: "controller.ts answerDecision(), continueDecision(), resumeSavedChoice(), and capLifted() gate AI decision continuations on canDrain(), and CoachDecisionPanel.tsx gates options, Continue, keyboard shortcuts, and Retry buttons on canAnswer = available && canDrain (setupReady)",
        read: (s) => {
          const ans = s.code(s.block(CONTROLLER, "answerDecision(decisionId, answer) {"));
          const cont = s.code(s.block(CONTROLLER, "const continueDecision = ("));
          const resumeHelper = s.code(s.statement(CONTROLLER, "const resumeSavedChoice ="));
          const cap = s.code(s.block(CONTROLLER, "capLifted() {"));
          const panel = s.code(s.block(DECISION_PANEL, "export function CoachDecisionPanel("));
          const controllerOk =
            /!canDrain\s*\(\s*\)/.test(ans) &&
            /!canDrain\s*\(\s*\)/.test(cont) &&
            /\bcanDrain\s*\(\s*\)/.test(resumeHelper) &&
            /!canDrain\s*\(\s*\)/.test(cap);
          const setupVar = panel.match(/const\s+(\w+)\s*=\s*useEnduragentStore\s*\(\s*setupReady\s*\)/)?.[1];
          const drainVar =
            setupVar === undefined
              ? undefined
              : panel.match(new RegExp(`const\\s+(\\w+)\\s*=[^;]*\\b${setupVar}\\b`))?.[1];
          const answerVar =
            drainVar === undefined
              ? undefined
              : panel.match(new RegExp(`const\\s+(\\w+)\\s*=\\s*available\\s*&&\\s*${drainVar}\\b`))?.[1];
          if (!controllerOk || answerVar === undefined) return false;
          const retryDisabledCount = (
            panel.match(
              new RegExp(
                `disabled=\\{!${answerVar}\\}(?:(?!<Button\\b)[\\s\\S])*?chat\\.coachDecision\\.retry`,
                "g",
              ),
            ) ?? []
          ).length;
          const customContinueOk = new RegExp(
            `disabled=\\{[^}]*!${answerVar}\\b[^}]*\\}(?:(?!<Button\\b)[\\s\\S])*?common\\.continue`,
          ).test(panel);
          const shortcutOk =
            new RegExp(`if\\s*\\(\\s*!${answerVar}\\s*\\)\\s*return\\s*;`).test(panel) &&
            new RegExp(`if\\s*\\(\\s*${answerVar}\\s*&&\\s*Number\\.isInteger`).test(panel);
          const optionMatches =
            panel.match(
              new RegExp(`<QuestionOption\\b(?:(?!<QuestionOption\\b)[\\s\\S])*?disabled=\\{!${answerVar}\\}`, "g"),
            ) ?? [];
          return retryDisabledCount >= 2 && customContinueOk && shortcutOk && optionMatches.length >= 2;
        },
      },
      {
        name: "IdleSavedChoiceDoesNotSpinWithoutCanDrain",
        says: 'controller.ts refreshDecision() sets decisionPhase = "recovering" only when savedChoicePending(decision) && canDrain() (otherwise "idle"), and CoachDecisionPanel.tsx renders RecordedAnswer with busy={!idle} when phase === "idle"',
        read: (s) => {
          const refresh = s.code(s.block(CONTROLLER, "const refreshDecision = async ("));
          const panel = s.code(s.block(DECISION_PANEL, "export function CoachDecisionPanel("));
          const refreshOk =
            /decisionPhase\s*=\s*savedChoicePending\s*\(\s*decision\s*\)\s*&&\s*canDrain\s*\(\s*\)\s*\?\s*"recovering"\s*:\s*"idle"/.test(
              refresh,
            );
          const panelOk =
            /const\s+idle\s*=\s*phase\s*===\s*"idle"/.test(panel) &&
            /<RecordedAnswer[\s\S]*?busy=\{\s*!idle\s*\}/.test(panel) &&
            !/<RecordedAnswer\b[^>]*\sbusy(?:\s|>|\/)/.test(panel);
          return refreshOk && panelOk;
        },
      },
      {
        name: "ResumeRelaunchesPendingSavedChoiceOnSetupReady",
        says: "controller.ts resume() calls resumeSavedChoice(decisionError === null ? decision : null) after start() settles, and start() calls resumeSavedChoice(await refreshDecision())",
        read: (s) => {
          const resumeFn = s.code(s.block(CONTROLLER, "resume() {"));
          const startFn = s.code(s.block(CONTROLLER, "const start = (): Promise<void> => {"));
          const resumeHelper = s.code(s.statement(CONTROLLER, "const resumeSavedChoice ="));
          return (
            /savedChoicePending\s*\(\s*\w+\s*\)\s*&&\s*decisionActionTask\s*===\s*undefined\s*&&\s*canDrain\s*\(\s*\)/.test(
              resumeHelper,
            ) &&
            /continueDecision\s*\(\s*"resumeCoachDecision"/.test(resumeHelper) &&
            /resumeSavedChoice\s*\(\s*decisionError\s*===\s*null\s*\?\s*decision\s*:\s*null\s*\)/.test(
              resumeFn,
            ) &&
            /resumeSavedChoice\s*\(\s*await\s+refreshDecision\s*\(\s*\)\s*\)/.test(startFn)
          );
        },
      },
    ],
    rules: [
      {
        name: "AnswerBlockedWhileStreamingOrBusy",
        says: "Answering or skipping a Coach Decision is blocked while another chat stream or decision continuation task is in flight.",
        harm: "Double-answering or answering mid-stream sends overlapping turns against the same chat session.",
        breaksWhen: [
          {
            when: (f) => !f.ClientGuardsAnswerAndSkipWhileBusy,
            fixedWith: { ClientGuardsAnswerAndSkipWhileBusy: true },
            because: "answerDecision()/skipDecision() no longer guard on streaming or decisionActionTask.",
          },
        ],
        breakWith: [{ ClientGuardsAnswerAndSkipWhileBusy: false }],
        witness: "WitnessCleanComplete",
      },
      {
        name: "DecisionAnswerNeverMutatesOnceSaved",
        says: "Once a Coach Decision answer is persisted by the daemon, re-answering with a different choice is rejected.",
        harm: "A retry or stale UI click overwrites the athlete's committed decision choice on the server.",
        breaksWhen: [
          {
            when: (f) => !f.DaemonRejectsMutatingSavedAnswer,
            fixedWith: { DaemonRejectsMutatingSavedAnswer: true },
            because: "coach-agent.ts answerCoachDecision() no longer rejects conflicting answers, or answer/skip no longer run under the chat's session lock.",
          },
        ],
        breakWith: [{ DaemonRejectsMutatingSavedAnswer: false }],
        witness: "WitnessCleanComplete",
      },
      {
        name: "StoppedDecisionContinuationLeavesNoDanglingTurn",
        says: "Stopping a Coach Decision continuation discards the temporary empty-user-message active turn instead of leaving chat in interrupted state.",
        harm: "Stopping a decision continuation leaves state.status = 'interrupted' with a dangling stopped assistant bubble and empty activeTurn.",
        breaksWhen: [
          {
            when: (f) => !f.StopDecisionContinuationDiscardsTurn,
            fixedWith: { StopDecisionContinuationDiscardsTurn: true },
            finding: "CD-1",
            because:
              'controller.ts continueDecision() returns in the interruptedText !== undefined branch without calling reduce({ type: "discard", requestKey }).',
          },
        ],
        breakWith: [{ StopDecisionContinuationDiscardsTurn: false }],
        witness: "WitnessCleanRetryResume",
      },
      {
        name: "RetryDecisionNeverDeadlocksSpinner",
        says: "Clicking Retry on a failed or stopped Coach Decision never clears decisionError without actually launching a continuation.",
        harm: "If Retry is clicked while the prior continueDecision is still in finally, refreshDecision() clears decisionError, line 2003 skips continueDecision, and CoachDecisionPanel renders an infinite spinner with no Retry button while locking Chat permanently.",
        breaksWhen: [
          {
            when: (f) => !f.RetryDecisionCoordinatesWithActionTask,
            fixedWith: { RetryDecisionCoordinatesWithActionTask: true },
            finding: "CD-2",
            because:
              "controller.ts retryDecision() clears decisionError via refreshDecision() without awaiting/blocking on decisionActionTask, then skips continueDecision() when decisionActionTask !== undefined.",
          },
        ],
        breakWith: [{ RetryDecisionCoordinatesWithActionTask: false }],
        witness: "WitnessCleanRetryResume",
      },
      {
        name: "ClientNeverForgetsPersistedDaemonDecision",
        says: "A protocol fault after decision-requested never wipes client decision state while the daemon has persisted the unanswered decision.",
        harm: "Client sets decision = null while daemon holds an unanswered decision in TranscriptStore, causing future queue drains to silently stall without showing the Decision card.",
        breaksWhen: [
          {
            when: (f) => !f.ProtocolFaultKeepsOrRefreshesPersistedDecision,
            fixedWith: { ProtocolFaultKeepsOrRefreshesPersistedDecision: true },
            finding: "CD-3",
            because:
              "controller.ts run() sets decision = null on protocol fault after decision-requested even though the daemon already persisted the unanswered decision.",
          },
        ],
        breakWith: [{ ProtocolFaultKeepsOrRefreshesPersistedDecision: false }],
        witness: "WitnessUnansweredDecision",
      },
      {
        name: "CapLiftedAlwaysResumesRefusedDecision",
        says: "Lifting a spend cap always starts a fresh resumeCoachDecision call instead of returning a dying prior decisionActionTask.",
        harm: "When capLifted() runs while the spend-refused continuation's finally block is still awaiting refreshTrainingContext(), continueDecision() returns the old task and never resumes the saved choice.",
        breaksWhen: [
          {
            when: (f) => !f.CapLiftedCoordinatesWithActionTask,
            fixedWith: { CapLiftedCoordinatesWithActionTask: true },
            finding: "CD-4",
            because:
              "controller.ts capLifted() calls continueDecision('resumeCoachDecision', ...) without awaiting or coordinating with decisionActionTask.",
          },
        ],
        breakWith: [{ CapLiftedCoordinatesWithActionTask: false }],
        witness: "WitnessCleanCapLiftResume",
      },
      {
        name: "HistoryEraseNeverStrandsSavedChoice",
        says: "Erasing conversation history while a saved Coach Decision choice is pending never clears its error into a deadlocked or unresumed state, under both canDrain = TRUE (relaunch immediately) and canDrain = FALSE (stay idle without spinning, then relaunch when setupReady becomes TRUE).",
        harm: "After a time-scoped erase the decision card turns into a busy spinner with no Retry, or stays permanently unresumed after AI becomes ready, locking Chat until restart.",
        breaksWhen: [
          {
            when: (f) => !f.HistoryErasedRelaunchesSavedChoice,
            fixedWith: { HistoryErasedRelaunchesSavedChoice: true },
            because:
              "controller.ts historyErased() calls refreshDecision(), which clears decisionError and sets decisionPhase = \"recovering\", but no longer waits for decisionActionTask and relaunches the saved choice via resumeSavedChoice(await refreshDecision()) (fixed CD-5).",
          },
          {
            when: (f) => !f.IdleSavedChoiceDoesNotSpinWithoutCanDrain,
            fixedWith: { IdleSavedChoiceDoesNotSpinWithoutCanDrain: true },
            because:
              "refreshDecision() sets decisionPhase = \"recovering\" even while canDrain() is false, so historyErased() without AI spins with no Retry.",
          },
          {
            when: (f) => !f.ResumeRelaunchesPendingSavedChoiceOnSetupReady,
            fixedWith: { ResumeRelaunchesPendingSavedChoiceOnSetupReady: true },
            because:
              "controller.ts resume() no longer calls resumeSavedChoice(...) when setupReady flips true, leaving a saved choice erased while not ready permanently stranded.",
          },
        ],
        breakWith: [
          { HistoryErasedRelaunchesSavedChoice: false },
          { IdleSavedChoiceDoesNotSpinWithoutCanDrain: false },
          { ResumeRelaunchesPendingSavedChoiceOnSetupReady: false },
        ],
        witness: "WitnessEraseWithSavedChoice",
      },
      {
        name: "NeverAnswersDecisionWithoutCanDrain",
        says: "Answering, retrying, or resuming a Coach Decision continuation never runs while canDrain (setupReady) is false, and CoachDecisionPanel disables answer/Continue/shortcut/Retry controls on !canAnswer.",
        harm: "Athlete can click an answer option, shortcut, Continue, or Retry before AI setup completes or after removing credentials, triggering a doomed AI call or silent no-op.",
        breaksWhen: [
          {
            when: (f) => !f.AnswerDecisionRequiresCanDrain,
            fixedWith: { AnswerDecisionRequiresCanDrain: true },
            because: "controller.ts answerDecision()/continueDecision()/resumeSavedChoice()/capLifted() or CoachDecisionPanel.tsx no longer gates on canDrain / setupReady.",
          },
        ],
        breakWith: [{ AnswerDecisionRequiresCanDrain: false }],
        witness: "WitnessUnansweredDecisionWithoutCanDrain",
      },
      {
        name: "PendingSavedChoiceNeverSpinsIdleWithoutCanDrain",
        says: "Loading or refreshing a pending saved Coach Decision choice while canDrain is false leaves decisionPhase = 'idle' with busy={!idle} (never spinning in 'recovering' with no action in flight), and resume() relaunches it once setupReady becomes true.",
        harm: "Opening Coach or erasing older history while AI is disconnected renders an infinite spinner with no Retry button on the saved-choice card.",
        breaksWhen: [
          {
            when: (f) => !f.IdleSavedChoiceDoesNotSpinWithoutCanDrain,
            fixedWith: { IdleSavedChoiceDoesNotSpinWithoutCanDrain: true },
            because: "refreshDecision() sets decisionPhase = 'recovering' without checking canDrain(), or CoachDecisionPanel.tsx passes unconditional busy instead of busy={!idle}.",
          },
          {
            when: (f) => !f.ResumeRelaunchesPendingSavedChoiceOnSetupReady,
            fixedWith: { ResumeRelaunchesPendingSavedChoiceOnSetupReady: true },
            because: "controller.ts resume() no longer calls resumeSavedChoice(...) when setupReady becomes true, leaving the idle saved choice stuck unresumed.",
          },
        ],
        breakWith: [
          { IdleSavedChoiceDoesNotSpinWithoutCanDrain: false },
          { ResumeRelaunchesPendingSavedChoiceOnSetupReady: false },
        ],
        witness: "WitnessBootAndResumeIdleSavedChoice",
      },
    ],
    steps: {
      Initial: "Initial chat state with no active Coach Decision (canDrain = FALSE)",
      OnboardingBecomesReady: "Onboarding setupReady becomes TRUE (canDrain = TRUE; boot calls chatController.resume())",
      OnboardingLosesProvider: "AI provider removed or needs repair (canDrain becomes FALSE)",
      BootLoadsSavedChoiceWhileNotReady: "Boot start() -> refreshDecision() loads a persisted pending saved choice while canDrain = FALSE",
      CoachRequestsDecisionClean: "Coach requests a Decision cleanly",
      CoachRequestsDecisionProtocolFault: "Coach persists decision-requested, then protocol fault occurs",
      AnswerDecisionOptA: "Athlete picks Option A (answerCoachDecision starts)",
      StartBackgroundChatStream: "Background chat stream starts",
      EndBackgroundChatStream: "Background chat stream ends",
      AttemptMutateSavedAnswer: "Stale request attempts to overwrite saved decision answer with Option B",
      ContinuationCompletesEnterFinally: "Decision continuation completes and enters finally",
      StopDecisionContinuationEnterFinally: "Athlete stops continuation mid-stream (enters finally)",
      ContinuationFailsEnterFinally: "Decision continuation fails with transport error (enters finally)",
      ContinuationRefusedSpendCapEnterFinally: "Decision continuation refused by spend cap (enters finally)",
      ActionTaskFinallyFinishes: "decisionActionTask finally block completes and clears",
      RetryDecisionClicked: "Athlete clicks Retry Decision",
      CapLiftedTriggered: "Spend cap lifted (capLifted() runs)",
      HistoryErasedRefresh: "Athlete erases older conversation history in Settings; historyErased() waits for decisionActionTask, re-reads via refreshDecision(), and resumes via resumeSavedChoice()",
    },
  },
];
