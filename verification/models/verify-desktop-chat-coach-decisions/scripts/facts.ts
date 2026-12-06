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
  | "DaemonRejectsMutatingSavedAnswer";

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
  { file: CONTROLLER, kind: "block", needle: "const continueDecision = (", models: "coach-decision" },
  { file: CONTROLLER, kind: "block", needle: "if (interruptedText !== undefined) {", nth: 2, models: "coach-decision" },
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
        says: "controller.ts historyErased() waits for decisionActionTask to settle (await Promise.allSettled([decisionActionTask])), then re-reads with refreshDecision(), then relaunches a pending saved choice with continueDecision('resumeCoachDecision', loaded, ...) when savedChoicePending(loaded) && decisionActionTask === undefined; or never clears decisionError",
        read: (s) => {
          const erased = s.code(s.block(CONTROLLER, "async historyErased() {"));
          const refresh = s.code(s.block(CONTROLLER, "const refreshDecision = async ("));
          const refreshes = /\brefreshDecision\b/.test(erased);
          const clearsError = /decisionError\s*=\s*null/.test(refresh);
          if (!refreshes || !clearsError) return true;
          const waitAt = erased.search(/await\s+Promise\.allSettled\s*\(\s*\[\s*decisionActionTask\s*\]\s*\)/);
          const reread = erased.match(/(?:const|let)\s+(\w+)\s*=\s*await\s+refreshDecision\s*\(\s*\)/);
          const relaunch = erased.match(
            /if\s*\(\s*savedChoicePending\s*\(\s*(\w+)\s*\)\s*&&\s*decisionActionTask\s*===\s*undefined\s*\)\s*\{?\s*(?:await\s+|void\s+)?continueDecision\s*\(\s*"resumeCoachDecision"\s*,\s*(\w+)\b/,
          );
          if (waitAt === -1 || reread === null || relaunch === null) return false;
          const rereadAt = erased.indexOf(reread[0]);
          return (
            waitAt < rereadAt &&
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
        says: "Erasing conversation history while a saved Coach Decision choice is pending never clears its error without relaunching the choice.",
        harm: "After a time-scoped erase the decision card turns into a busy spinner with no Retry and Chat stays locked until the app restarts.",
        breaksWhen: [
          {
            when: (f) => !f.HistoryErasedRelaunchesSavedChoice,
            fixedWith: { HistoryErasedRelaunchesSavedChoice: true },
            because:
              "controller.ts historyErased() calls refreshDecision(), which clears decisionError and sets decisionPhase = \"recovering\", but no longer waits for decisionActionTask and relaunches the saved choice with continueDecision('resumeCoachDecision', ...) (fixed CD-5).",
          },
        ],
        breakWith: [{ HistoryErasedRelaunchesSavedChoice: false }],
        witness: "WitnessEraseWithSavedChoice",
      },
    ],
    steps: {
      Initial: "Initial chat state with no active Coach Decision",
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
      HistoryErasedRefresh: "Athlete erases older conversation history in Settings; historyErased() re-reads the decision once no decision action runs, and relaunches a saved choice",
    },
  },
];
