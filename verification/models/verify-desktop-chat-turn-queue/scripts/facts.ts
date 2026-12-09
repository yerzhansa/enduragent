// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Desktop Chat turn streaming, renderer queue drain/recovery, daemon queue authority,
// and the chat queue revision across Delete everything.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "renderer-turn-queue" | "daemon-queue-authority" | "queue-revision-reset";

export type RendererFlag =
  | "RetryInterruptedChecksDecisionMutationAndRetryRequired"
  | "ManualQueueAndDecisionCheckActiveTask"
  | "DiscardRetryChecksDecisionAndCreationLocks"
  | "AutoDrainSkipsRestoredSlashCommand"
  | "QueueSnapshotRejectsStaleRevision"
  | "StartRunsOnCanType"
  | "SubmitAndRemoveUseCanType"
  | "DrainAndManualRunRequireCanDrain"
  | "RetryButtonsDisableWithoutCanDrain"
  | "SetupReadyRequiresCanType"
  | "BootSubscribesReadinessAndRecoversOnReady";

export type DaemonFlag =
  | "GetChatQueueAcquiresQueueAuthority"
  | "EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance"
  | "RunQueueRefusesWhileDecisionPending"
  | "DiscardQueuedTurnAcquiresQueueAuthority"
  | "EraseHistoryLeavesLiveQueueClaimAlone";

export type ResetFlag =
  | "QueueSnapshotDropsOlderRevisionWhileIdle"
  | "EraseKeepsQueueRevision"
  | "RendererResyncsQueueAfterErase";

export type FlagName = RendererFlag | DaemonFlag | ResetFlag;
export type FlagMap = Record<string, boolean>;

export interface Source {
  read(file: string): string;
  block(file: string, needle: string, nth?: number): string;
  call(file: string, needle: string): string;
  statement(file: string, needle: string, nth?: number): string;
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
const BOOT = "apps/desktop-renderer/src/boot.ts";
const ONBOARDING_SLICE = "apps/desktop-renderer/src/state/onboarding-slice.ts";
const QUEUED_MESSAGES = "apps/desktop-renderer/src/ui/chat/QueuedMessages.tsx";
const NOTICE = "apps/desktop-renderer/src/ui/chat/Notice.tsx";
const TRANSCRIPT = "apps/desktop-renderer/src/ui/chat/Transcript.tsx";
const TURN_STATE = "apps/desktop-renderer/src/turn-state.ts";
const ENGINE = "packages/engine/src/index.ts";
const RPC_SERVER = "packages/coach/src/daemon/rpc-server.ts";
const CONVERSATION_STORE = "packages/core/src/agent/conversation-store.ts";
const CHAT_QUEUE_STORE = "packages/core/src/agent/chat-queue-store.ts";
const TIMELINE_WIRING = "packages/coach/src/coach-timeline/wiring.ts";
const DELETE_HISTORY = "packages/coach/src/coach-timeline/delete-history.ts";
const CONVERSATION_ROUTER = "packages/coach/src/coach-timeline/conversation-router.ts";
const LEGACY_FILES = "packages/coach/src/coach-timeline/legacy-files.ts";
const HISTORY_SLICE = "apps/desktop-renderer/src/state/conversation-history-slice.ts";

const hasActiveTaskGuard = (code: string): boolean =>
  /\bactiveTask\s*!==\s*undefined|\bactiveTask\s*!=\s*null/.test(code);

export const COVERED: readonly Covered[] = [
  { file: CONTROLLER, kind: "statement", needle: "const queueRunBlocked = (): boolean =>", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "const continueDecision = (", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "function canDrainState(", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "const start = (): Promise<void> => {", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "resume() {", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "async submit(message, attachmentIds = []) {", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "removeQueued(id) {", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "runQueuedCommand(id) {", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "retryQueuedTurn(claimId) {", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "retryInterrupted() {", models: "renderer-turn-queue" },
  { file: CONTROLLER, kind: "block", needle: "async discardRetry() {", models: "renderer-turn-queue" },
  { file: BOOT, kind: "block", needle: 'const onLifecycle = (event: WindowEventMap["enduragent-lifecycle"]): void => {', models: "renderer-turn-queue" },
  { file: BOOT, kind: "call", needle: "createChatController(", models: "renderer-turn-queue" },
  { file: BOOT, kind: "statement", needle: "const disposeSetupReadiness = store.subscribe(", models: "renderer-turn-queue" },
  { file: BOOT, kind: "statement", needle: "void chatController.start();", nth: 2, models: "renderer-turn-queue" },
  { file: ONBOARDING_SLICE, kind: "block", needle: "export function canType(", models: "renderer-turn-queue" },
  { file: ONBOARDING_SLICE, kind: "block", needle: "export function setupReady(", models: "renderer-turn-queue" },
  { file: QUEUED_MESSAGES, kind: "block", needle: "export function QueuedMessages(): ReactElement | null {", models: "renderer-turn-queue" },
  { file: NOTICE, kind: "block", needle: "function DiscardRetryButton(): ReactElement | null {", models: "renderer-turn-queue" },
  { file: NOTICE, kind: "block", needle: "export function RetryBar(): ReactElement {", models: "renderer-turn-queue" },
  { file: TRANSCRIPT, kind: "block", needle: "function FailedAthleteLine(", models: "renderer-turn-queue" },
  { file: TURN_STATE, kind: "block", needle: 'case "queue-snapshot": {', models: "renderer-turn-queue, queue-revision-reset" },
  { file: ENGINE, kind: "block", needle: "const snapshot = async (chatId: string)", models: "daemon-queue-authority" },
  { file: ENGINE, kind: "block", needle: "const runQueue = (", models: "daemon-queue-authority" },
  { file: ENGINE, kind: "block", needle: "enqueueChatMessage: async (request) => {", models: "daemon-queue-authority" },
  { file: ENGINE, kind: "statement", needle: "getChatQueue: async (request) =>", models: "daemon-queue-authority" },
  { file: ENGINE, kind: "statement", needle: "discardQueuedTurn: (request) =>", models: "daemon-queue-authority" },
  { file: RPC_SERVER, kind: "statement", needle: "const invocationKey =", models: "daemon-queue-authority" },
  { file: CONVERSATION_STORE, kind: "block", needle: "getChatQueue(chatId: string): ChatQueueSnapshot {", models: "daemon-queue-authority" },
  { file: CONVERSATION_STORE, kind: "block", needle: "reconcileChatQueue(chatId: string): ChatQueueSnapshot {", models: "daemon-queue-authority" },
  { file: CHAT_QUEUE_STORE, kind: "block", needle: "reconcile(chatId: string, completedTurnIds: ReadonlySet<string>): ChatQueueSnapshot {", models: "daemon-queue-authority" },
  { file: CHAT_QUEUE_STORE, kind: "block", needle: "complete(chatId: string, claimId: string): ChatQueueSnapshot {", models: "daemon-queue-authority" },
  { file: TIMELINE_WIRING, kind: "statement", needle: "queuedMessages: () =>", models: "daemon-queue-authority" },
  { file: TIMELINE_WIRING, kind: "block", needle: "const lockPausingWriters = <T>(", models: "daemon-queue-authority" },
  { file: DELETE_HISTORY, kind: "block", needle: "export async function deleteConversationHistory(", models: "daemon-queue-authority" },
  { file: CONVERSATION_ROUTER, kind: "statement", needle: "getChatQueue: (chatId) =>", models: "daemon-queue-authority" },
  { file: HISTORY_SLICE, kind: "block", needle: "export function conversationTurnBusy(", models: "daemon-queue-authority" },
  { file: TIMELINE_WIRING, kind: "statement", needle: "removeChatQueueIfEmpty: () =>", models: "queue-revision-reset" },
  { file: DELETE_HISTORY, kind: "block", needle: "export async function completeErasure(", models: "queue-revision-reset" },
  { file: LEGACY_FILES, kind: "block", needle: "export function chatQueuePath(", models: "queue-revision-reset" },
  { file: CHAT_QUEUE_STORE, kind: "block", needle: "private read(chatId: string): StoredQueue {", models: "queue-revision-reset" },
  { file: CHAT_QUEUE_STORE, kind: "block", needle: "function emptyQueue(): StoredQueue {", models: "queue-revision-reset" },
  { file: CONTROLLER, kind: "block", needle: "async historyErased() {", models: "queue-revision-reset" },
  { file: TURN_STATE, kind: "block", needle: 'case "history-erased": {', models: "queue-revision-reset" },
];

export const MODELS: readonly ModelSpec[] = [
  {
    name: "renderer-turn-queue",
    dir: "renderer-turn-queue",
    module: "RendererTurnQueue",
    flags: [
      {
        name: "RetryInterruptedChecksDecisionMutationAndRetryRequired",
        says: "controller.ts retryInterrupted() checks decisionBlocksWork(), queueMutationCount > 0, and re-checks state.retryRequired != null inside the deferred currentTask.then() callback",
        read: (s) => {
          const fn = s.code(s.block(CONTROLLER, "retryInterrupted() {"));
          const deferredIdx = fn.indexOf("currentTask");
          const deferred = deferredIdx === -1 ? "" : fn.slice(deferredIdx);
          return (
            /decisionBlocksWork\s*\(\)/.test(fn) &&
            /queueMutationCount\s*>\s*0/.test(fn) &&
            /state\.retryRequired\s*!=\s*null|state\.retryRequired\s*!==\s*null/.test(deferred)
          );
        },
      },
      {
        name: "ManualQueueAndDecisionCheckActiveTask",
        says: "controller.ts runQueuedCommand(), retryQueuedTurn(), and continueDecision() refuse while activeTask !== undefined (e.g. during finally refreshTrainingContext)",
        read: (s) => {
          const blocked = s.code(s.statement(CONTROLLER, "const queueRunBlocked = (): boolean =>"));
          const runCmd = s.code(s.block(CONTROLLER, "runQueuedCommand(id) {"));
          const retryTurn = s.code(s.block(CONTROLLER, "retryQueuedTurn(claimId) {"));
          const contDec = s.code(s.block(CONTROLLER, "const continueDecision = ("));
          const queueGuarded =
            hasActiveTaskGuard(blocked) ||
            (hasActiveTaskGuard(runCmd) && hasActiveTaskGuard(retryTurn));
          return queueGuarded && hasActiveTaskGuard(contDec);
        },
      },
      {
        name: "DiscardRetryChecksDecisionAndCreationLocks",
        says: "controller.ts discardRetry() refuses while decisionBlocksWork() or planCreationFlow.blocksWork() is true",
        read: (s) => {
          const fn = s.code(s.block(CONTROLLER, "async discardRetry() {"));
          return (
            /decisionBlocksWork\s*\(\)/.test(fn) &&
            /planCreationFlow\.blocksWork\s*\(\)/.test(fn)
          );
        },
      },
      {
        name: "AutoDrainSkipsRestoredSlashCommand",
        says: "controller.ts canDrainState() refuses to auto-drain a restored slash command (head.command && head.restored === true)",
        read: (s) => {
          const fn = s.code(s.block(CONTROLLER, "function canDrainState("));
          return /head\.command\s*&&\s*head\.restored\s*===\s*true/.test(fn);
        },
      },
      {
        name: "QueueSnapshotRejectsStaleRevision",
        says: "turn-state.ts queue-snapshot reducer ignores snapshots whose revision is strictly older than state.queueRevision during active streaming",
        read: (s) => {
          const block = s.code(s.block(TURN_STATE, 'case "queue-snapshot": {'));
          return (
            /action\.snapshot\.revision\s*<\s*state\.queueRevision/.test(block) &&
            /if\s*\(\s*staleRevision\s*\)\s*return\s+state/.test(block)
          );
        },
      },
      {
        name: "StartRunsOnCanType",
        says: "controller.ts start() gates boot probes on canType() (not canDrain()), coalesces with in-flight probeTask/decisionLoadTask, probes the queue while bootProbes.queue !== 'succeeded', and resume() chains Promise.resolve(probeTask ?? decisionLoadTask).then(start) before drain()",
        read: (s) => {
          const startFn = s.code(s.block(CONTROLLER, "const start = (): Promise<void> => {"));
          const resumeFn = s.code(s.block(CONTROLLER, "resume() {"));
          return (
            /if\s*\([^)]*!canType\s*\(\s*\)/.test(startFn) &&
            !/!canDrain\s*\(\s*\)|!canChat\s*\(\s*\)/.test(startFn) &&
            /if\s*\(\s*decisionLoadTask\s*!==\s*undefined\s*\)\s*return\s+decisionLoadTask/.test(
              startFn,
            ) &&
            /bootProbes\.queue\s*!==\s*"succeeded"/.test(startFn) &&
            /refreshQueue\s*\(\s*\)/.test(startFn) &&
            /Promise\.resolve\s*\(\s*probeTask\s*\?\?\s*decisionLoadTask\s*\)\s*\.then\s*\(\s*start\s*\)/.test(
              resumeFn,
            ) &&
            /\.then\s*\(\s*\(\s*\)\s*=>\s*drain\s*\(\s*\)\s*\)/.test(resumeFn)
          );
        },
      },
      {
        name: "SubmitAndRemoveUseCanType",
        says: "QueuedMessages.tsx gates Remove on canType (not setupReady), controller.ts submit() gates enqueue on canType() without canDrain(), and removeQueued() does not require canDrain()",
        read: (s) => {
          const submitFn = s.code(s.block(CONTROLLER, "async submit(message, attachmentIds = []) {"));
          const removeFn = s.code(s.block(CONTROLLER, "removeQueued(id) {"));
          const qm = s.code(s.block(QUEUED_MESSAGES, "export function QueuedMessages(): ReactElement | null {"));
          const submitOk =
            /!canType\s*\(\s*\)/.test(submitFn) &&
            /!queueLoaded\b/.test(submitFn) &&
            !/!canDrain\s*\(\s*\)|!canChat\s*\(\s*\)/.test(submitFn);
          const removeOk =
            /removeQueuedChatMessage/.test(removeFn) &&
            !/canDrain|canChat|queueRunBlocked/.test(removeFn);
          const typingVar = qm.match(/const\s+(\w+)\s*=\s*useEnduragentStore\s*\(\s*canType\s*\)/)?.[1];
          const removeIdx = qm.indexOf("chat-queue__remove");
          const removeBtn =
            removeIdx === -1 ? "" : qm.slice(removeIdx, qm.indexOf("</Button>", removeIdx));
          const removeUiOk =
            typingVar !== undefined &&
            new RegExp(`disabled=\\{[^}]*!${typingVar}\\b`).test(removeBtn) &&
            !/!canDrain\b|!canChat\b|!setupReady\b/.test(removeBtn) &&
            /actions\?\.removeQueued\s*\(/.test(removeBtn);
          return submitOk && removeOk && removeUiOk;
        },
      },
      {
        name: "DrainAndManualRunRequireCanDrain",
        says: "controller.ts canDrainState(), queueRunBlocked(), and retryInterrupted() (both immediate and deferred) require canDrain(), and QueuedMessages.tsx Run button requires setupReady",
        read: (s) => {
          const canDrainFn = s.code(s.block(CONTROLLER, "function canDrainState("));
          const blocked = s.code(s.statement(CONTROLLER, "const queueRunBlocked = (): boolean =>"));
          const runCmd = s.code(s.block(CONTROLLER, "runQueuedCommand(id) {"));
          const retryTurn = s.code(s.block(CONTROLLER, "retryQueuedTurn(claimId) {"));
          const retryInt = s.code(s.block(CONTROLLER, "retryInterrupted() {"));
          const qm = s.code(s.block(QUEUED_MESSAGES, "export function QueuedMessages(): ReactElement | null {"));
          const deferredIdx = retryInt.indexOf("currentTask");
          const immediatePart = deferredIdx === -1 ? retryInt : retryInt.slice(0, deferredIdx);
          const deferredPart = deferredIdx === -1 ? "" : retryInt.slice(deferredIdx);
          const drainVar = qm.match(/const\s+(\w+)\s*=\s*useEnduragentStore\s*\(\s*setupReady\s*\)/)?.[1];
          const runIdx = qm.indexOf("runQueuedCommand");
          const runBtnStart = runIdx === -1 ? -1 : qm.lastIndexOf("<Button", runIdx);
          const runBtn =
            runBtnStart === -1 ? "" : qm.slice(runBtnStart, qm.indexOf("</Button>", runIdx));
          return (
            /!canDrain\s*\(\s*\)/.test(canDrainFn) &&
            /!canDrain\s*\(\s*\)/.test(blocked) &&
            (/queueRunBlocked\s*\(\s*\)/.test(runCmd) || /!canDrain\s*\(\s*\)/.test(runCmd)) &&
            (/queueRunBlocked\s*\(\s*\)/.test(retryTurn) || /!canDrain\s*\(\s*\)/.test(retryTurn)) &&
            /!canDrain\s*\(\s*\)/.test(immediatePart) &&
            /!canDrain\s*\(\s*\)/.test(deferredPart) &&
            drainVar !== undefined &&
            new RegExp(`disabled=\\{[^}]*!${drainVar}\\b`).test(runBtn)
          );
        },
      },
      {
        name: "RetryButtonsDisableWithoutCanDrain",
        says: "Notice.tsx RetryBar and Transcript.tsx FailedAthleteLine disable Retry on !canDrain (setupReady) and guard onClick, while Discard disables on !typingAllowed (canType)",
        read: (s) => {
          const retryBar = s.code(s.block(NOTICE, "export function RetryBar(): ReactElement {"));
          const discardBtn = s.code(s.block(NOTICE, "function DiscardRetryButton(): ReactElement | null {"));
          const failedLine = s.code(s.block(TRANSCRIPT, "function FailedAthleteLine("));
          const barDrainVar = retryBar.match(/const\s+(\w+)\s*=\s*useEnduragentStore\s*\(\s*setupReady\s*\)/)?.[1];
          const barOk =
            barDrainVar !== undefined &&
            new RegExp(`disabled=\\{[^}]*!${barDrainVar}\\b`).test(retryBar) &&
            new RegExp(`if\\s*\\([^)]*!${barDrainVar}\\b[^)]*\\)\\s*return\\b[\\s\\S]*actions\\?\\.retry\\s*\\(`).test(
              retryBar,
            );
          const discardTypeVar = discardBtn.match(/const\s+(\w+)\s*=\s*useEnduragentStore\s*\(\s*canType\s*\)/)?.[1];
          const discardNoticeOk =
            discardTypeVar !== undefined &&
            new RegExp(`disabled=\\{[^}]*!${discardTypeVar}\\b`).test(discardBtn) &&
            !/setupReady|!canDrain\b/.test(discardBtn);
          const lineDrainVar = failedLine.match(/const\s+(\w+)\s*=\s*useEnduragentStore\s*\(\s*setupReady\s*\)/)?.[1];
          const lineTypeVar = failedLine.match(/const\s+(\w+)\s*=\s*useEnduragentStore\s*\(\s*canType\s*\)/)?.[1];
          const lineDiscardIdx = failedLine.indexOf("chat-message-discard");
          const lineDiscardBtn =
            lineDiscardIdx === -1
              ? ""
              : failedLine.slice(lineDiscardIdx, failedLine.indexOf("</Button>", lineDiscardIdx));
          const lineRetryIdx = failedLine.indexOf("chat-message-retry");
          const lineRetryBtn =
            lineRetryIdx === -1
              ? ""
              : failedLine.slice(lineRetryIdx, failedLine.indexOf("</Button>", lineRetryIdx));
          const lineOk =
            lineDrainVar !== undefined &&
            lineTypeVar !== undefined &&
            new RegExp(`disabled=\\{[^}]*!${lineTypeVar}\\b`).test(lineDiscardBtn) &&
            !new RegExp(`!${lineDrainVar}\\b`).test(lineDiscardBtn) &&
            new RegExp(`disabled=\\{[^}]*!${lineDrainVar}\\b`).test(lineRetryBtn) &&
            new RegExp(`if\\s*\\([^)]*!${lineDrainVar}\\b[^)]*\\)\\s*return\\b[\\s\\S]*actions\\?\\.retry\\s*\\(`).test(
              lineRetryBtn,
            );
          return barOk && discardNoticeOk && lineOk;
        },
      },
      {
        name: "SetupReadyRequiresCanType",
        says: "onboarding-slice.ts canType() delegates to languageDone(state) and setupReady(state) requires canType(state) before setupStatus and provider readiness",
        read: (s) => {
          const canTypeFn = s.code(s.block(ONBOARDING_SLICE, "export function canType("));
          const setupReadyFn = s.code(s.block(ONBOARDING_SLICE, "export function setupReady("));
          return (
            /return\s+languageDone\s*\(\s*state\s*\)/.test(canTypeFn) &&
            /canType\s*\(\s*state\s*\)\s*&&/.test(setupReadyFn) &&
            /setupStatus\s*\(\s*state\s*\)\s*===\s*"loaded"/.test(setupReadyFn) &&
            /state\.onboarding\.readiness\.provider/.test(setupReadyFn)
          );
        },
      },
      {
        name: "BootSubscribesReadinessAndRecoversOnReady",
        says: 'boot.ts wires canType/canDrain, calls chatController.start() at boot, subscribes setupReady -> resume() and canType -> start(), and calls chatController.start() on enduragent-lifecycle "ready"',
        read: (s) => {
          const onLifecycle = s.code(
            s.block(BOOT, 'const onLifecycle = (event: WindowEventMap["enduragent-lifecycle"]): void => {'),
          );
          const chatWiring = s.code(s.call(BOOT, "createChatController("));
          const readinessSub = s.code(
            s.statement(BOOT, "const disposeSetupReadiness = store.subscribe("),
          );
          const bootFn = s.code(s.block(BOOT, "export function bootRenderer(): Disposer {"));
          const bootTopLevel = bootFn.replace(onLifecycle, "").replace(readinessSub, "");
          const settleIdx = bootTopLevel.indexOf("settleInitialSetupStatus");
          const beforeSettle = settleIdx === -1 ? bootTopLevel : bootTopLevel.slice(0, settleIdx);
          const wiringOk =
            /canType\s*:\s*\(\s*\)\s*=>\s*canType\s*\(\s*store\.getState\s*\(\s*\)\s*\)/.test(chatWiring) &&
            /canDrain\s*:\s*\(\s*\)\s*=>\s*setupReady\s*\(\s*store\.getState\s*\(\s*\)\s*\)/.test(chatWiring);
          const bootStartOk = /^\s*(?:void\s+)?chatController\.start\s*\(\s*\)\s*;/m.test(beforeSettle);
          const subOk =
            /if\s*\(\s*!setupReady\s*\(\s*previousState\s*\)\s*&&\s*setupReady\s*\(\s*state\s*\)\s*\)\s*(?:void\s+)?chatController\.resume\s*\(\s*\)/.test(
              readinessSub,
            ) &&
            /else\s+if\s*\(\s*!canType\s*\(\s*previousState\s*\)\s*&&\s*canType\s*\(\s*state\s*\)\s*\)\s*(?:void\s+)?chatController\.start\s*\(\s*\)/.test(
              readinessSub,
            );
          const lifecycleOk =
            /if\s*\(\s*event\.detail\.status\s*!==\s*"ready"\s*\)\s*return\s*;/.test(onLifecycle) &&
            /chatController\.start\s*\(\s*\)/.test(onLifecycle);
          return wiringOk && bootStartOk && subOk && lifecycleOk;
        },
      },
    ],
    rules: [
      {
        name: "AutoDrainNeverRunsRestoredSlashCommand",
        says: "Auto-drain never executes a restored slash command after restart; restored commands wait for explicit athlete confirmation.",
        harm: "A slash command restored from disk after crash or restart executes automatically without athlete review.",
        breaksWhen: [
          {
            when: (f) => !f.AutoDrainSkipsRestoredSlashCommand,
            fixedWith: { AutoDrainSkipsRestoredSlashCommand: true },
            because: "canDrainState() no longer guards head.command && head.restored === true.",
          },
        ],
        breakWith: [{ AutoDrainSkipsRestoredSlashCommand: false }],
        witness: "WitnessAutoDrain",
      },
      {
        name: "StaleQueueSnapshotNeverRewindsState",
        says: "An out-of-order older queue snapshot never rewinds queueRevision while a turn is streaming.",
        harm: "A delayed older getChatQueue snapshot rewinds the visible queue behind newer enqueued or claimed items.",
        breaksWhen: [
          {
            when: (f) => !f.QueueSnapshotRejectsStaleRevision,
            fixedWith: { QueueSnapshotRejectsStaleRevision: true },
            because: "turn-state.ts queue-snapshot reducer no longer ignores stale revisions.",
          },
        ],
        breakWith: [{ QueueSnapshotRejectsStaleRevision: false }],
        witness: "WitnessStaleQueueWindow",
      },
      {
        name: "NeverDrainsOrCallsModelWithoutCanDrain",
        says: "Auto-drain, manual queued command/retry runs, and interrupted-turn retries never start a model turn while canDrain (setupReady) is false.",
        harm: "A queued message, restored command, or retry fires an AI call before a provider is configured or after credentials are removed.",
        breaksWhen: [
          {
            when: (f) => !f.DrainAndManualRunRequireCanDrain,
            fixedWith: { DrainAndManualRunRequireCanDrain: true },
            because: "canDrainState(), queueRunBlocked(), retryInterrupted(), or QueuedMessages.tsx Run button no longer requires canDrain / setupReady.",
          },
        ],
        breakWith: [{ DrainAndManualRunRequireCanDrain: false }],
        witness: "WitnessQueuedWithoutCanDrain",
      },
      {
        name: "QueuedMessagesRemovableWithoutAi",
        says: "Once language setup completes (canType), boot/lifecycle loads the queue and the athlete can submit and remove queued messages without an AI provider (canDrain = FALSE).",
        harm: "Athletes opening Coach before connecting AI cannot load the queue or remove messages they queued while waiting for AI setup.",
        breaksWhen: [
          {
            when: (f) => !f.StartRunsOnCanType,
            fixedWith: { StartRunsOnCanType: true },
            because: "controller.ts start() requires canDrain() instead of canType(), leaving the queue unloaded until AI is configured.",
          },
          {
            when: (f) => !f.SubmitAndRemoveUseCanType,
            fixedWith: { SubmitAndRemoveUseCanType: true },
            because: "QueuedMessages.tsx Remove or controller.ts submit()/removeQueued() requires canDrain/setupReady instead of canType.",
          },
          {
            when: (f) => !f.BootSubscribesReadinessAndRecoversOnReady,
            fixedWith: { BootSubscribesReadinessAndRecoversOnReady: true },
            because: 'boot.ts no longer starts chat probes at boot, subscribes canType -> start() / setupReady -> resume(), or retries start() on enduragent-lifecycle "ready".',
          },
        ],
        breakWith: [
          { StartRunsOnCanType: false },
          { SubmitAndRemoveUseCanType: false },
          { BootSubscribesReadinessAndRecoversOnReady: false },
        ],
        witness: "WitnessRemoveQueuedWithoutAi",
      },
      {
        name: "EnabledRetryMessageButtonNeverSilentlyDrops",
        says: "Retry message buttons in Notice.tsx and Transcript.tsx disable when canDrain (setupReady) is false, so an enabled Retry click is never silently dropped by the controller.",
        harm: "While AI setup is incomplete or disconnected, Retry appears clickable on a failed/interrupted message but silently does nothing on click.",
        breaksWhen: [
          {
            when: (f) => !f.RetryButtonsDisableWithoutCanDrain,
            fixedWith: { RetryButtonsDisableWithoutCanDrain: true },
            because: "Notice.tsx RetryBar or Transcript.tsx FailedAthleteLine no longer disables Retry on !canDrain (setupReady).",
          },
        ],
        breakWith: [{ RetryButtonsDisableWithoutCanDrain: false }],
        witness: "WitnessRetryVisibleWithoutCanDrain",
      },
      {
        name: "SetupReadyImpliesCanType",
        says: "setupReady(state) never becomes true while canType(state) (languageDone) is false.",
        harm: "Onboarding readiness could fire chatController.resume() while LanguageGate still blocks canType(), leaving chat probes skipped until another transition.",
        breaksWhen: [
          {
            when: (f) => !f.SetupReadyRequiresCanType,
            fixedWith: { SetupReadyRequiresCanType: true },
            because: "onboarding-slice.ts setupReady() no longer requires canType(state).",
          },
        ],
        breakWith: [{ SetupReadyRequiresCanType: false }],
        witness: "WitnessSetupReadyWithCanType",
      },
      {
        name: "RetryInterruptedRespectsLocksAndRecoveryClaim",
        says: "Retrying an interrupted turn never bypasses Coach Decision locks, active queue mutations, or a newly arrived recovery claim.",
        harm: "Retrying an interrupted turn dispatches a duplicate turn while a Coach Decision is active, a queue mutation is running, or a durable recovery claim already owns the turn.",
        breaksWhen: [
          {
            when: (f) => !f.RetryInterruptedChecksDecisionMutationAndRetryRequired,
            fixedWith: { RetryInterruptedChecksDecisionMutationAndRetryRequired: true },
            finding: "TQ-1",
            because:
              "controller.ts retryInterrupted() omits decisionBlocksWork(), queueMutationCount > 0, and omits state.retryRequired != null inside its deferred currentTask.then() callback.",
          },
        ],
        breakWith: [{ RetryInterruptedChecksDecisionMutationAndRetryRequired: false }],
        witness: "WitnessRetryInterrupted",
      },
      {
        name: "AtMostOneActiveTurnTaskAtATime",
        says: "No manual queued command, queued-turn retry, or coach decision continuation starts while a prior turn task is still completing its finally block.",
        harm: "Starting a new turn before activeTask clears overwrites activeTask and activeStopRequest, breaking Stop and overlapping refreshTrainingContext().",
        breaksWhen: [
          {
            when: (f) => !f.ManualQueueAndDecisionCheckActiveTask,
            fixedWith: { ManualQueueAndDecisionCheckActiveTask: true },
            finding: "TQ-2",
            because:
              "controller.ts runQueuedCommand(), retryQueuedTurn(), and continueDecision() check state.status but not activeTask !== undefined.",
          },
        ],
        breakWith: [{ ManualQueueAndDecisionCheckActiveTask: false }],
        witness: "WitnessFinallyWindow",
      },
      {
        name: "DiscardRetryRespectsModalAndDecisionLocks",
        says: "Discarding a failed queued-turn recovery claim is blocked while a Coach Decision or Plan Creation confirmation modal is active.",
        harm: "Athlete can mutate the durable recovery queue while a Coach Decision or Plan Creation confirmation dialog is supposed to lock chat work.",
        breaksWhen: [
          {
            when: (f) => !f.DiscardRetryChecksDecisionAndCreationLocks,
            fixedWith: { DiscardRetryChecksDecisionAndCreationLocks: true },
            finding: "TQ-3",
            because:
              "controller.ts discardRetry() omits decisionBlocksWork() and planCreationFlow.blocksWork().",
          },
        ],
        breakWith: [{ DiscardRetryChecksDecisionAndCreationLocks: false }],
        witness: "WitnessCleanDiscardRetry",
      },
    ],
    steps: {
      Initial: "Initial boot state (canType=FALSE, canDrain=FALSE, queueProbe=idle)",
      LanguageGateCompletes: "Language gate completes (canType becomes TRUE)",
      StartChatProbes: "boot.ts starts chat probes (chatController.start())",
      QueueProbeSucceeds: "Queue probe succeeds (queueLoaded = TRUE)",
      QueueProbeFails: "Queue probe fails (daemon unavailable during boot)",
      OnboardingBecomesReady: "Onboarding setupReady becomes TRUE (canDrain = TRUE, boot calls resume())",
      OnboardingLosesProvider: "AI provider removed or needs repair (canDrain becomes FALSE)",
      DaemonLifecycleReady: 'Daemon emits enduragent-lifecycle "ready" (onLifecycle retries chatController.start())',
      EnqueueOrdinaryMessage: "Ordinary message is enqueued via submit() (revision advances to 1)",
      RestoreSlashCommandInQueue: "Restored slash command appears at queue head",
      RemoveQueuedMessage: "Athlete clicks Remove on queued message",
      ToggleDecisionBlocked: "Coach Decision lock activates or clears",
      TogglePlanCreationBlocked: "Plan Creation modal lock activates or clears",
      ToggleQueueMutation: "Background queue mutation starts or finishes",
      AutoDrainTick: "Auto-drain starts the next queued turn",
      TurnStreamFinishesEnterFinally: "Turn stream finishes and enters finally (awaiting refreshTrainingContext)",
      TurnStreamInterruptedEnterFinally: "Turn stream interrupts and enters finally (awaiting refreshTrainingContext)",
      TurnFinallyFinishes: "Turn finally block completes and clears activeTask",
      ReceiveRecoveryClaimSnapshot: "Queue snapshot delivers a retryRequired recovery claim",
      ReceiveStaleQueueSnapshot: "Stale revision-0 queue snapshot arrives while streaming",
      ManualStartTurnWhileIdle: "Manual runQueuedCommand / retryQueuedTurn / continueDecision starts while idle",
      RetryInterruptedImmediate: "Athlete clicks Retry on interrupted turn",
      ScheduleDeferredRetryInterrupted: "Athlete clicks Retry while activeTask is still in finally",
      DeferredRetryInterruptedFires: "Deferred retryInterrupted callback runs after currentTask settles",
      DiscardRetry: "Athlete clicks Discard on recovery claim",
      ClickRetryMessageButton: "Athlete clicks an enabled Retry message button while canDrain is FALSE",
    },
  },
  {
    name: "daemon-queue-authority",
    dir: "daemon-queue-authority",
    module: "DaemonQueueAuthority",
    flags: [
      {
        name: "GetChatQueueAcquiresQueueAuthority",
        says: "packages/engine/src/index.ts getChatQueue() acquires withQueueAuthority or guards on queueRuns (or rpc-server.ts serializes queue RPCs under invocationKey)",
        read: (s) => {
          const getQueue = s.code(s.statement(ENGINE, "getChatQueue: async (request) =>"));
          const snap = s.code(s.block(ENGINE, "const snapshot = async (chatId: string)"));
          const invKey = s.code(s.statement(RPC_SERVER, "const invocationKey ="));
          const serializedInEngine =
            /withQueueAuthority\s*\(/.test(getQueue) ||
            /queueRuns\.(?:has|get)\s*\(/.test(getQueue) ||
            /queueRuns\.(?:has|get)\s*\(/.test(snap);
          const serializedInRpc = /getChatQueue/.test(invKey) && /resumeChatQueue/.test(invKey);
          return serializedInEngine || serializedInRpc;
        },
      },
      {
        name: "EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance",
        says: "packages/engine/src/index.ts enqueueChatMessage() holds withQueueAuthority across ChatQueueStore enqueue and acceptQueuedMessage (or accepts attachments before writing the queue item)",
        read: (s) => {
          const fn = s.code(s.block(ENGINE, "enqueueChatMessage: async (request) => {"));
          if (/withQueueAuthority\s*\(/.test(fn)) return true;
          const acceptIdx = fn.indexOf("acceptQueuedMessage");
          const enqueueIdx = fn.indexOf('queuePort("enqueueChatMessage")');
          return acceptIdx !== -1 && enqueueIdx !== -1 && acceptIdx < enqueueIdx;
        },
      },
      {
        name: "RunQueueRefusesWhileDecisionPending",
        says: "packages/engine/src/index.ts runQueue() refuses to claim or retry queued turns while a coach decision is unanswered or has a pending continuation",
        read: (s) => {
          const fn = s.code(s.block(ENGINE, "const runQueue = ("));
          return (
            /coachDecisions\?\.getDecision\s*\(\s*chatId\s*\)/.test(fn) &&
            /pendingDecision\?\.status\s*===\s*"unanswered"/.test(fn) &&
            /continuation\.status\s*===\s*"pending"/.test(fn)
          );
        },
      },
      {
        name: "DiscardQueuedTurnAcquiresQueueAuthority",
        says: "packages/engine/src/index.ts discardQueuedTurn() wraps discardChatQueueClaim() inside withQueueAuthority(request.chatId, ...)",
        read: (s) => {
          const stmt = s.code(s.statement(ENGINE, "discardQueuedTurn: (request) =>"));
          return /withQueueAuthority\s*\(\s*request\.chatId/.test(stmt);
        },
      },
      {
        name: "EraseHistoryLeavesLiveQueueClaimAlone",
        says: "delete-history.ts deleteConversationHistory() runs under the engine queue authority, or its queuedMessages() BUSY check reads the queue without reconciling it: wiring.ts queuedMessages calls getChatQueue(), conversation-store.ts getChatQueue() only returns queueStore().get(chatId), and the engine's snapshot() reconciles through reconcileChatQueue() instead",
        read: (s) => {
          const queued = s.code(s.statement(TIMELINE_WIRING, "queuedMessages: () =>"));
          const lock = s.code(s.block(TIMELINE_WIRING, "const lockPausingWriters = <T>("));
          const erase = s.code(s.block(DELETE_HISTORY, "export async function deleteConversationHistory("));
          const getQueue = s.code(s.block(CONVERSATION_STORE, "getChatQueue(chatId: string): ChatQueueSnapshot {"));
          const snap = s.code(s.block(ENGINE, "const snapshot = async (chatId: string)"));
          const underQueueAuthority = /queueAuthority|QueueAuthority|queueRuns/.test(lock + erase);
          const busyCheckReadsQueue =
            /deps\.queuedMessages\s*\(\s*\)/.test(erase) &&
            /\.getChatQueue\s*\(/.test(queued) &&
            !/reconcile/i.test(queued);
          const storeReadOnly =
            !/reconcile/i.test(getQueue) &&
            /return\s+this\.queueStore\s*\(\s*\)\s*\.get\s*\(\s*chatId\s*\)/.test(getQueue);
          const engineReconciles = /queuePort\s*\(\s*"reconcileChatQueue"\s*\)/.test(snap);
          return underQueueAuthority || (busyCheckReadsQueue && storeReadOnly && engineReconciles);
        },
      },
    ],
    rules: [
      {
        name: "PendingDecisionPreventsNewQueueClaim",
        says: "Daemon runQueue never claims or retries a queued message while a coach decision is unanswered or awaiting continuation.",
        harm: "Queued messages execute past an unanswered Coach Decision and corrupt turn ordering.",
        breaksWhen: [
          {
            when: (f) => !f.RunQueueRefusesWhileDecisionPending,
            fixedWith: { RunQueueRefusesWhileDecisionPending: true },
            because: "runQueue() no longer refuses when coachDecisions.getDecision(chatId) is pending.",
          },
        ],
        breakWith: [{ RunQueueRefusesWhileDecisionPending: false }],
        witness: "WitnessCleanComplete",
      },
      {
        name: "DiscardNeverRacesActiveClaim",
        says: "discardQueuedTurn serializes under withQueueAuthority so it never removes a recovery claim concurrently with an active runQueue execution.",
        harm: "Discarding a recovery claim while runQueue is retrying deletes the claim mid-turn.",
        breaksWhen: [
          {
            when: (f) => !f.DiscardQueuedTurnAcquiresQueueAuthority,
            fixedWith: { DiscardQueuedTurnAcquiresQueueAuthority: true },
            because: "discardQueuedTurn() no longer runs inside withQueueAuthority(request.chatId, ...).",
          },
        ],
        breakWith: [{ DiscardQueuedTurnAcquiresQueueAuthority: false }],
        witness: "WitnessCleanDiscard",
      },
      {
        name: "GetChatQueueNeverCorruptsLiveClaim",
        says: "Calling getChatQueue while a live runQueue turn is executing never reconciles the active in-flight claim on disk (into retry-required before the reply, or completed early after it).",
        harm: "Any concurrent getChatQueue RPC (reconnect, second tab, or refresh) rewrites an in-flight turn's durable claim to retry-required while the agent is still running.",
        breaksWhen: [
          {
            when: (f) => !f.GetChatQueueAcquiresQueueAuthority,
            fixedWith: { GetChatQueueAcquiresQueueAuthority: true },
            finding: "TQ-4",
            because:
              "packages/engine/src/index.ts getChatQueue() bypasses withQueueAuthority and queueRuns, and rpc-server.ts sets invocationKey = undefined for queue RPCs.",
          },
        ],
        breakWith: [{ GetChatQueueAcquiresQueueAuthority: false }],
        witness: "WitnessReconcileCrashedClaim",
      },
      {
        name: "EnqueueNeverExposesUnacceptedAttachmentsToClaim",
        says: "A queued message carrying attachments cannot be claimed by runQueue before acceptQueuedMessage completes, nor fail rollback because it was already claimed.",
        harm: "runQueue claims an item before attachment acceptance completes, running without accepted attachments and breaking rollback with 'A claimed queued message cannot be removed.'",
        breaksWhen: [
          {
            when: (f) => !f.EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance,
            fixedWith: { EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance: true },
            finding: "TQ-5",
            because:
              "packages/engine/src/index.ts enqueueChatMessage() writes to ChatQueueStore before awaiting acceptQueuedMessage without holding withQueueAuthority.",
          },
        ],
        breakWith: [{ EnqueueHoldsQueueAuthorityAcrossAttachmentAcceptance: false }],
        witness: "WitnessCleanComplete",
      },
      {
        name: "EraseHistoryNeverCorruptsLiveClaim",
        says: "Deleting conversation history never reconciles the claim of a live runQueue turn, before or after the reply.",
        harm: "Before the reply, the live claim turns retry-required, so any queue read shows Retry and Discard for a reply still running; after the reply, Delete everything completes the claim early and the finished turn ends in an error. Latent in the shipped app: Settings disables Delete history while conversationTurnBusy() is true, and the renderer stays busy until resumeChatQueue returns.",
        breaksWhen: [
          {
            when: (f) => !f.EraseHistoryLeavesLiveQueueClaimAlone,
            fixedWith: { EraseHistoryLeavesLiveQueueClaimAlone: true },
            because:
              "the Delete history BUSY check reconciles the queue again: wiring.ts queuedMessages() or conversation-store.ts getChatQueue() runs ChatQueueStore.reconcile() outside withQueueAuthority while runQueue is between claim and session lock, or between turn-completed and completeChatQueueClaim (fixed TQ-6).",
          },
        ],
        breakWith: [{ EraseHistoryLeavesLiveQueueClaimAlone: false }],
        witness: "WitnessCleanErase",
      },
    ],
    steps: {
      Initial: "Initial empty daemon queue",
      EnqueueWithAttachment: "enqueueChatMessage writes item with attachment to ChatQueueStore",
      AcceptQueuedAttachmentSucceeds: "acceptQueuedMessage completes attachment acceptance",
      AcceptQueuedAttachmentFails: "acceptQueuedMessage fails and attempts rollback",
      TogglePendingDecision: "Coach decision becomes pending or resolves",
      RunQueueClaimHead: "runQueue claims queue head under withQueueAuthority",
      RunQueueEnterRetryAuthority: "runQueue enters withQueueAuthority to retry a recovery claim",
      RunQueuePromoteRetryToClaimed: "runQueue flips recovery claim back to claimed",
      RunQueueCompletes: "runQueue completes and deletes claim",
      DaemonCrashMidRun: "Daemon crashes mid-run leaving an orphaned claim on disk",
      GetChatQueueReconcile: "getChatQueue runs ChatQueueStore.reconcile()",
      DiscardQueuedTurn: "discardQueuedTurn deletes recovery claim",
      RunQueueTakesSessionLock: "agent.chat takes the session lock (withConversationTurn)",
      RunQueueTurnRecorded: "agent.chat records turn-completed and releases the session lock",
      RunQueueClaimVanished: "completeChatQueueClaim throws because the claim is gone; requireChatQueueRetry throws too",
      EraseHistory: "Delete history: under the session lock, queuedMessages() reads the queue (reconciling it first while getChatQueue() reconciles); BUSY while an item is queued",
    },
  },
  {
    name: "queue-revision-reset",
    dir: "queue-revision-reset",
    module: "QueueRevisionAfterErase",
    flags: [
      {
        name: "QueueSnapshotDropsOlderRevisionWhileIdle",
        says: "turn-state.ts queue-snapshot reducer returns state unchanged for a snapshot older than state.queueRevision, and its only exception is a revision-0 snapshot",
        read: (s) => {
          const block = s.code(s.block(TURN_STATE, 'case "queue-snapshot": {'));
          const stale = block.match(/const\s+staleRevision\s*=([\s\S]*?);/)?.[1] ?? "";
          return (
            /action\.snapshot\.revision\s*<\s*state\.queueRevision/.test(stale) &&
            /action\.snapshot\.revision\s*===\s*0\b/.test(stale) &&
            /if\s*\(\s*staleRevision\s*\)\s*return\s+state/.test(block)
          );
        },
      },
      {
        name: "EraseKeepsQueueRevision",
        says: "Delete everything keeps the daemon queue revision; FALSE while completeErasure() calls removeChatQueueIfEmpty(), wiring.ts removes the queue file with rmSync(chatQueuePath(...)), and ChatQueueStore.read() turns a missing file into emptyQueue() at revision 0",
        read: (s) => {
          const complete = s.code(s.block(DELETE_HISTORY, "export async function completeErasure("));
          const remove = s.code(s.statement(TIMELINE_WIRING, "removeChatQueueIfEmpty: () =>"));
          const read = s.code(s.block(CHAT_QUEUE_STORE, "private read(chatId: string): StoredQueue {"));
          const empty = s.code(s.block(CHAT_QUEUE_STORE, "function emptyQueue(): StoredQueue {"));
          const removesFile =
            /removeChatQueueIfEmpty\s*\(\s*\)/.test(complete) && /rmSync\s*\(\s*chatQueuePath\s*\(/.test(remove);
          const missingFileIsRevisionZero =
            /ENOENT/.test(read) && /return\s+emptyQueue\s*\(\s*\)/.test(read) && /revision:\s*0\b/.test(empty);
          return !(removesFile && missingFileIsRevisionZero);
        },
      },
      {
        name: "RendererResyncsQueueAfterErase",
        says: "controller.ts historyErased() runs the history-erased reducer before its first await, and that reducer case drops queueRevision before any return, whatever the chat status (const { queueRevision: _, ...kept } = state first, then returns only kept-based states), so the next queue snapshot is accepted whatever its revision",
        read: (s) => {
          const erased = s.code(s.block(CONTROLLER, "async historyErased() {"));
          const reducer = s.code(s.block(TURN_STATE, 'case "history-erased": {'));
          const dispatchAt = erased.search(/reduceChatState\s*\(\s*state\s*,\s*\{\s*type:\s*"history-erased"\s*\}\s*\)/);
          const firstAwait = erased.search(/\bawait\b/);
          const dispatchesFirst = dispatchAt !== -1 && (firstAwait === -1 || dispatchAt < firstAwait);
          const drop = reducer.match(/const\s*\{\s*queueRevision\s*:\s*\w+\s*,\s*\.\.\.(\w+)\s*\}\s*=\s*state\s*;/);
          if (!dispatchesFirst || drop === null) return false;
          const before = reducer.slice(0, reducer.indexOf(drop[0]));
          const after = reducer.slice(reducer.indexOf(drop[0]) + drop[0].length);
          return (
            !/\breturn\b/.test(before) &&
            !/\.\.\.state\b|return\s+state\s*;|queueRevision/.test(after) &&
            new RegExp(`\\b${drop[1]}\\b`).test(after)
          );
        },
      },
    ],
    rules: [
      {
        name: "AcceptedMessageAlwaysReachesRenderer",
        says: "A message the daemon accepted into the chat queue always shows in the renderer's queue, so drain() sends it, including the first message after Delete everything.",
        harm: "After Delete everything, the athlete's next message leaves the composer but does not show as queued and is not sent to the coach until the app restarts, or until later messages push the daemon revision past the old one.",
        breaksWhen: [
          {
            when: (f) =>
              f.QueueSnapshotDropsOlderRevisionWhileIdle && !f.EraseKeepsQueueRevision && !f.RendererResyncsQueueAfterErase,
            fixedWith: { RendererResyncsQueueAfterErase: true },
            because:
              "Delete everything removes the queue file, so the daemon revision restarts at 0, but the history-erased reducer keeps queueRevision (or historyErased() awaits before running it); the next enqueue acknowledgement (revision 1) is older than the renderer's queueRevision and the queue-snapshot reducer drops it (fixed TQ-7).",
          },
        ],
        breakWith: [
          { QueueSnapshotDropsOlderRevisionWhileIdle: true, EraseKeepsQueueRevision: false, RendererResyncsQueueAfterErase: false },
        ],
        witness: "WitnessSendAfterErase",
      },
    ],
    steps: {
      Initial: "Idle chat, queue revision 0",
      SendMessage: "Athlete sends a message; enqueueChatMessage commits revision + 1 and the renderer applies the acknowledgement",
      DrainQueuedMessage: "drain() runs the queued message; claim and complete commit revision + 2",
      EraseEverything: "Delete everything removes the queue file (revision restarts at 0); historyErased() runs the history-erased reducer, then reloads timeline and decision",
    },
  },
];
