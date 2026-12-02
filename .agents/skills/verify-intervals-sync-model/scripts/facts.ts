// What the models say about the code, in one place.
// MODELS: each TLA+ module in model/, with its facts and rules.
// FLAGS: each model CONSTANT and how to read its value from the code.
// RULES: each invariant, the issue it guards, when it must hold, and how to break it.
// COVERED: the code each model action describes; check.ts fingerprints it.

export type FlagName =
  | "AnalysisPassesSignal"
  | "AbortLatches"
  | "TimeoutLatches"
  | "RereadOnOpen"
  | "TransientRetry"
  | "SkippedIsFailure"
  | "ClearCancelsWindow"
  | "QuietRereads"
  | "ReconcilesWindow"
  | "CompleteFetchOnly"
  | "WindowBounded"
  | "ReplanHonoursRetirement"
  | "ClearsVanishedReviews";

export type Flags = Record<FlagName, boolean>;

export interface Source {
  read(file: string): string;
  // The `{ ... }` body that follows the nth match of `needle` (default the first),
  // skipping any `( ... )` parameter list first.
  block(file: string, needle: string, nth?: number): string;
  // The `( ... )` call that contains the first match of `needle`.
  call(file: string, needle: string): string;
  // From `needle` to the end of its statement.
  statement(file: string, needle: string): string;
  // The text with comments removed, so a fact never reads a comment.
  code(text: string): string;
}

export interface FlagFact {
  readonly name: FlagName;
  readonly says: string;
  readonly read: (source: Source) => boolean;
}

const CLIENT = "packages/coach-client/src/client.ts";
const SYNC = "apps/desktop-renderer/src/training-sync.ts";
const PROVIDER = "apps/desktop-renderer/src/coach-client.ts";
const BOOT = "apps/desktop-renderer/src/boot.ts";
const CHAT = "apps/desktop-renderer/src/chat/controller.ts";
const STORE_RUNTIME = "packages/coach/src/store-runtime.ts";
const OPERATIONS = "packages/coach/src/operations.ts";
const RPC_SERVER = "packages/coach/src/daemon/rpc-server.ts";
const COMPOSITION = "packages/coach/src/composition.ts";
const TIMEOUTS = "packages/coach-client/src/call-timeouts.ts";
const MAIN = "apps/desktop/src/main/index.ts";
const HEALTH = "apps/desktop-renderer/src/intervals-sign-in-health.ts";
const MANUAL_SYNC = "apps/desktop-renderer/src/training-context/manual-sync.ts";
const TRAINING = "apps/desktop-renderer/src/training-context/controller.ts";
const RUNTIME = "apps/desktop/src/main/credential-runtime.ts";
const VAULT = "apps/desktop/src/main/credential-vault.ts";
const RETRY = "apps/desktop/src/main/intervals-sign-in-retry.ts";
const BUNDLE = "packages/coach/src/runtime-bundle.ts";
const REVIEW_WIRING = "apps/desktop-renderer/src/activity-review/wiring.ts";
const RIDE_DETAIL = "apps/desktop-renderer/src/activity-review/ride-detail-controller.ts";
const CAPTURE = "packages/coach/src/capture.ts";
const INVENTORY = "packages/sync-intervals-icu/src/activity-inventory.ts";
const CAPTURE_SOURCE = "packages/sync-intervals-icu/src/reference-capture-source.ts";
const RETIREMENT = "packages/kernel/src/ingest/upstream-retirement.ts";
const REPLAN = "packages/kernel/src/ingest/dedup-rekey.ts";
const IMPORT_FILES = "packages/kernel-node/src/ingest/import-files.ts";

export const FLAGS: readonly FlagFact[] = [
  {
    name: "AnalysisPassesSignal",
    says: "Activity review's ride-detail read passes an abort signal to its plan.calendar call",
    read: (s) => /\bsignal\b/.test(s.code(s.call(REVIEW_WIRING, '"ride-plan-detail"'))),
  },
  {
    name: "AbortLatches",
    says: "a caller's abort runs latchTerminal and closes the shared connection",
    read: (s) => /latchTerminal/.test(s.code(s.statement(CLIENT, "const onAbort ="))),
  },
  {
    name: "TimeoutLatches",
    says: "a call's timeout closes the shared connection instead of failing only that call",
    read: (s) =>
      /latchTerminal/.test(s.code(s.statement(CLIENT, "pending.timer = setTimeout("))) ||
      /latchTerminal/.test(s.code(s.block(CLIENT, "private timeOut("))),
  },
  {
    name: "RereadOnOpen",
    says: "the sync coordinator asks the coach again when the provider opens a new connection",
    read: (s) =>
      /onConnectionOpen/.test(s.code(s.block(SYNC, "export function createTrainingSyncCoordinator("))),
  },
  {
    name: "TransientRetry",
    says: "main retries a stored intervals.icu sign-in that was refused for a network reason",
    read: (s) =>
      /\bsignInRetry\.observe\(/i.test(
        s.code(s.block(MAIN, "reapplyCredential(slot, value, ")),
      ),
  },
  {
    name: "SkippedIsFailure",
    says: "a keyless sync is a failure while an intervals.icu sign-in is saved",
    read: (s) =>
      /"skipped-no-credential"/.test(
        s.code(s.block(SYNC, "export function createTrainingSyncCoordinator(")),
      ),
  },
  {
    name: "ClearCancelsWindow",
    says: "an intervals.icu credential clear cancels the sync window that holds the lane",
    read: (s) => /abortActiveWindow/.test(s.code(s.read(STORE_RUNTIME))),
  },
  {
    name: "QuietRereads",
    says: "a quiet sync that a dropped connection cut off is asked again, quietly, when the provider opens a new connection",
    read: (s) =>
      /\binterruptedQuietly\b/.test(
        s.code(s.block(SYNC, "export function createTrainingSyncCoordinator(")),
      ),
  },
];

// RideRetirement.tla: rides deleted on intervals.icu leaving the app.
export const RETIREMENT_FLAGS: readonly FlagFact[] = [
  {
    name: "ReconcilesWindow",
    says: "the capture reconciles the window it fetched before it imports the listed rides",
    read: (s) => {
      const capture = s.code(s.read(CAPTURE));
      const reconcile = capture.search(/\bnode\.reconcileUpstreamWindow\(/);
      const importing = capture.search(/\bnode\.importBatchWithReport\(/);
      return reconcile >= 0 && importing > reconcile;
    },
  },
  {
    name: "CompleteFetchOnly",
    says: "the capture reconciles only a complete list, and a list is complete only when every row carries an id",
    read: (s) =>
      /if\s*\(\s*batch\.activity_inventory\.complete\s*\)\s*\{\s*await\s+node\.reconcileUpstreamWindow\(/.test(
        s.code(s.read(CAPTURE)),
      ) &&
      /complete:\s*Array\.isArray\(payload\)\s*&&\s*ids\.every\(/.test(
        s.code(s.block(INVENTORY, "export function inventoryActivityWindow(")),
      ),
  },
  {
    name: "WindowBounded",
    says: "only stored rides dated inside the fetched window retire",
    read: (s) =>
      /local\s*>=\s*oldest\s*&&\s*local\s*<=\s*newest/.test(
        s.code(s.block(RETIREMENT, "export function planRetirement(")),
      ),
  },
  {
    name: "ReplanHonoursRetirement",
    says:
      "every rebuild of the derived rows leaves retired rides and their own FIT files out, and an import that brings a retired id or a retired file's bytes takes that rebuild",
    read: (s) => {
      const replan = s.code(s.block(REPLAN, "async function runGlobalReplan("));
      const importWith = s.code(s.block(IMPORT_FILES, "const importWith = async ("));
      const sameBytes = s.code(s.block(IMPORT_FILES, "async function bringsRetiredFile("));
      return (
        /if\s*\(\s*retirement\.retiredIds\.has\(presentation\.row\.id\)\s*\)\s*continue/.test(replan) &&
        /if\s*\(\s*retiredRawFiles\.has\(row\.sha256\)\s*\)\s*continue/.test(replan) &&
        /retired\.has\(String\(record\.activity_id\)\)/.test(importWith) &&
        /retired\.has\(file\.source_evidence\.entry\.externalId\)/.test(importWith) &&
        /\bbringsRetiredFile\(\s*batch\.files\s*,\s*await\s+readRetiredRawFiles\(/.test(importWith) &&
        /if\s*\(\s*retiredRawFiles\.has\(toHex\(await\s+crypto\.sha256\(bytes\)\)\)\s*\)\s*return\s+true/.test(
          sameBytes,
        ) &&
        /return\s+bringsRetired\s*\?\s*importArtifactsWithReport\(/.test(importWith)
      );
    },
  },
  {
    name: "ClearsVanishedReviews",
    says:
      "a reconcile clears the verdict, note, file read and plan match of every ride it removes, moves a kept ride's verdict, note and plan match to the ride's new key when no other ride keeps or claims it, and moves rows off a key another ride now has",
    read: (s) => {
      const replan = s.code(s.block(REPLAN, "async function runGlobalReplan("));
      const settle = s.code(s.block(RETIREMENT, "export async function settleRideStateInTransaction("));
      const move = s.code(s.block(RETIREMENT, "async function moveReview("));
      const tables = (needle: string) => s.statement(RETIREMENT, needle);
      return (
        /\breadSessionCandidates\(/.test(replan) &&
        /\bsettleRideStateInTransaction\([^)]*finalKeyByCandidate\s*\)/.test(replan) &&
        /if\s*\(\s*candidates\s*===\s*undefined\s*\|\|\s*now\.has\(activityId\)\s*\)\s*\{\s*stays\.add\(activityId\)/.test(settle) &&
        /else\s+if\s*\(\s*now\.size\s*===\s*0\s*\)\s*\{\s*removed\.push\(activityId\)/.test(settle) &&
        /clearRideState\(\s*store\s*,\s*activityId\s*,\s*RIDE_STATE_TABLES\s*\)/.test(settle) &&
        /claims\.get\(next\)\s*===\s*1\s*&&\s*!stays\.has\(next\)/.test(settle) &&
        /if\s*\(\s*!lands\(next\)\s*&&\s*!live\.has\(from\)\s*\)\s*continue/.test(settle) &&
        /for\s*\(\s*const\s*\[\s*parking\s*,\s*next\s*\]\s*of\s*parked\s*\)\s*await\s+moveReview\(\s*store\s*,\s*parking\s*,\s*next\s*\)/.test(
          settle,
        ) &&
        /UPDATE \$\{table\} SET activity_id = \? WHERE activity_id = \?/.test(move) &&
        ["activity_review", "plan_workout_match"].every((table) =>
          tables("const RIDE_REVIEW_TABLES =").includes(`"${table}"`),
        ) &&
        ["ride_file_read", "ride_file_lap", "ride_stream_check"].every((table) =>
          tables("const RIDE_READ_TABLES =").includes(`"${table}"`),
        ) &&
        /\[\s*\.\.\.RIDE_READ_TABLES\s*,\s*\.\.\.RIDE_REVIEW_TABLES\s*\]/.test(
          tables("const RIDE_STATE_TABLES ="),
        )
      );
    },
  },
];

// A rule breaks for a cause. A cause with an issue is a known, open finding.
// A cause with no issue is a regression: the check fails on it.
export interface BreakCause {
  readonly when: (flags: Flags) => boolean;
  // The flag values that remove this cause. With every cause of a rule removed,
  // the rule must hold, whatever the code says today.
  readonly fixedWith: Partial<Flags>;
  readonly issue?: string;
  readonly because: string;
}

export interface RuleFact {
  readonly name: string;
  readonly says: string;
  readonly harm: string;
  // The rule breaks exactly when one of these causes is present.
  readonly breaksWhen: readonly BreakCause[];
  // Flag values that must break the rule, whatever the code says today. One
  // set per cause.
  readonly breakWith: readonly Partial<Flags>[];
  readonly witness: string;
}

export const RULES: readonly RuleFact[] = [
  {
    name: "OneCallsCancelNeverFailsAnother",
    says: "One call's cancel or timeout never fails another call on the window's connection.",
    harm: "Clicking another ride while its analysis loads shows a running sync as interrupted and cuts off a coach reply.",
    breaksWhen: [
      {
        when: (f) => f.AnalysisPassesSignal && f.AbortLatches,
        fixedWith: { AnalysisPassesSignal: false },
        issue: "411",
        because: "the ride analysis cancel closes the shared connection",
      },
      {
        when: (f) => f.TimeoutLatches,
        fixedWith: { TimeoutLatches: false },
        because: "a call's timeout closes the shared connection again (PR 1185 undone)",
      },
    ],
    breakWith: [{ AnalysisPassesSignal: true, AbortLatches: true }, { TimeoutLatches: true }],
    witness: "WitnessOtherCallsPendingDuringAnalysis",
  },
  {
    name: "WindowCatchesUpAfterReconnect",
    says: "Once the connection is open again and nothing runs by itself, the sidebar shows the coach's last sync result (a quiet sync's failure leaves it as it was) and the training context is not older than it.",
    harm: "After a dropped connection the sidebar keeps \"Connection interrupted\", or after an FTP confirm the sidebar and Training keep their pre-sync state, until the athlete presses Sync now.",
    breaksWhen: [
      { when: (f) => !f.RereadOnOpen, fixedWith: { RereadOnOpen: true }, issue: "413", because: "nothing re-reads the sync after a reconnect" },
      { when: (f) => !f.QuietRereads, fixedWith: { QuietRereads: true }, issue: "426", because: "a quiet sync cut off by a dropped connection is hidden and never asked again" },
    ],
    breakWith: [{ RereadOnOpen: false }, { QuietRereads: false }],
    witness: "WitnessQuiescentAfterOrphanedSync",
  },
  {
    name: "NetworkRefusalIsRetried",
    says: "A stored sign-in refused for a network reason has a retry scheduled, and once nothing runs by itself with the network up it is no longer refused.",
    harm: "After a launch with no network, intervals.icu stays off all session.",
    breaksWhen: [
      { when: (f) => !f.TransientRetry, fixedWith: { TransientRetry: true }, issue: "410", because: "only Retry saved keys re-applies the sign-in" },
    ],
    breakWith: [{ TransientRetry: false }],
    witness: "WitnessNetworkRefusal",
  },
  {
    name: "EmptySyncNeverShownAsSuccess",
    says: "While a sign-in is saved, a sync that fetched nothing from intervals.icu is never shown as a success.",
    harm: "Sync now turns green and the sidebar says synced while nothing was fetched.",
    breaksWhen: [
      { when: (f) => !f.SkippedIsFailure, fixedWith: { SkippedIsFailure: true }, issue: "410", because: "skipped-no-credential maps to a no-change success" },
    ],
    breakWith: [{ SkippedIsFailure: false }],
    witness: "WitnessEmptySyncWithSignIn",
  },
  {
    name: "DisconnectRevokesOrRefusesClearly",
    says: "Disconnect ends with the sign-in removed (revoked, or a plain message that it could not be revoked offline) or a clear refusal, inside its deadline; never \"could not be reconciled\" with the token kept.",
    harm: "Disconnect during a long sync fails after 30 seconds, locks Settings, and leaves the token on the computer and on intervals.icu.",
    breaksWhen: [
      { when: (f) => !f.ClearCancelsWindow, fixedWith: { ClearCancelsWindow: true }, issue: "412", because: "the clear waits behind the whole sync with no way out" },
    ],
    breakWith: [{ ClearCancelsWindow: false }],
    witness: "WitnessDisconnectDuringSync",
  },
];

export const RETIREMENT_RULES: readonly RuleFact[] = [
  {
    name: "RideOnIntervalsIsNeverRetired",
    says: "A ride intervals.icu still has never leaves the app: not after a partial or failed fetch, and not when it is dated before the fetched window.",
    harm: "A ride the athlete still has on intervals.icu disappears from Calendar, Activity review and the coach's history, with its verdict and note.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && !f.CompleteFetchOnly,
        fixedWith: { CompleteFetchOnly: true },
        because: "a partial list retires the rides it did not list",
      },
      {
        when: (f) => f.ReconcilesWindow && !f.WindowBounded,
        fixedWith: { WindowBounded: true },
        because: "a ride dated before the fetched window retires",
      },
    ],
    breakWith: [
      { ReconcilesWindow: true, CompleteFetchOnly: false },
      { ReconcilesWindow: true, WindowBounded: false },
    ],
    witness: "WitnessRideRetired",
  },
  {
    name: "DeletedRideLeavesAfterFullSync",
    says: "Once a sync has fully fetched the window, no ride intervals.icu no longer has in that window is shown, and none keeps a verdict or a note.",
    harm: "A ride deleted on intervals.icu stays on Calendar and Activity review and in the coach's history; a ride deleted and typed in again shows twice.",
    breaksWhen: [
      {
        when: (f) => !f.ReconcilesWindow,
        fixedWith: { ReconcilesWindow: true },
        because: "nothing removes a ride intervals.icu no longer has",
      },
      {
        when: (f) => f.ReconcilesWindow && !f.ReplanHonoursRetirement,
        fixedWith: { ReplanHonoursRetirement: true },
        because: "a rebuild shows a retired ride again",
      },
      {
        when: (f) => f.ReconcilesWindow && !f.ClearsVanishedReviews,
        fixedWith: { ClearsVanishedReviews: true },
        because: "a removed ride keeps its verdict and note",
      },
    ],
    breakWith: [
      { ReconcilesWindow: false },
      { ReconcilesWindow: true, ReplanHonoursRetirement: false },
      { ReconcilesWindow: true, ClearsVanishedReviews: false },
    ],
    witness: "WitnessGoneRide",
  },
];

// Plain words for each action, used when check.ts prints a counterexample.
export const STEPS: Record<string, string> = {
  Initial: "the app starts with a stored intervals.icu sign-in",
  LaunchReappliesSignIn: "at launch main re-applies the stored sign-in (index.ts reapplyConfigured)",
  RetryFires: "main's scheduled retry re-applies the stored sign-in",
  AthleteRetriesSavedKeys: "the athlete presses Retry saved keys",
  NetworkChanges: "the network goes up or down",
  AthletePressesSync: "the athlete presses Sync now or Try again (training-sync.ts request)",
  AthleteConfirmsFtp: "the athlete confirms an FTP on Activity review; the window starts a quiet sync (request({ quiet: true }))",
  WindowRereadsSyncState: "the window asks the coach again, or refreshes Training, by itself",
  WindowSettlesRejectedSync: "the window publishes failed/indeterminate: \"Connection interrupted\", or for a quiet sync puts back what the sidebar showed",
  WindowStartsRefresh: "after the coach answers, the window refreshes Training and Plan (boot.ts refreshTrainingContext)",
  TrainingRefreshLands: "the Training and Plan refresh answers",
  WindowPublishesSyncResult: "the window publishes the sync result in the sidebar",
  ProviderReconnects: "the window opens a new connection by itself (intervals-sign-in-health.ts follow -> getClient)",
  SchedulerStartsWindow: "the coach's scheduler starts a sync window",
  LaneGrants: "the next waiter takes the coach's window lane (store-runtime.ts admit)",
  CoachFinishesWindow: "the coach finishes the sync window and answers",
  CoachCancelsWindowForClear: "the coach cancels the sync so the Disconnect can run",
  AthleteDisconnects: "the athlete confirms Disconnect in Settings (configureRuntime clear_credential)",
  CoachAppliesClear: "the coach applies the clear, throws if its deadline passed, or refuses it while a reply runs (busy-replying)",
  CoachDeadlinePasses: "25 s pass: the coach's configureRuntime deadline expires while it waits",
  MainClientTimesOut: "30 s pass: main's client gives up; the vault marks the slot failed, runtime-state-diverged",
  MainFinishesDisconnect: "main revokes (or says it could not, offline) and removes the token, reports runtime-state-diverged, or keeps the token and says the coach could not stop using it",
  AthleteOpensAnalysis: "the athlete opens a ride on Activity review (plan.calendar ride-plan-detail)",
  AthleteChangesRide: "the athlete clicks another ride, so the open or loading ride detail goes away",
  CoachAnswersAnalysis: "the coach answers the ride detail and it shows",
  CoachAnswersStaleAnalysis: "the coach answers a cancelled ride detail (ignored, or an unknown id if the client rejected it)",
  AnalysisTimesOut: "30 s pass: the ride detail call times out",
  AthleteSendsChat: "the athlete sends a chat message; the reply streams",
  ChatReplyEnds: "the coach reply finishes",
  ChatDetectsProtocolFault: "the chat sees a bad envelope and aborts its call (protocol fault)",
  SocketCloses: "the window's socket to the coach closes",
  AllSettled: "nothing is left to do",
};

export const RETIREMENT_STEPS: Record<string, string> = {
  Initial: "the app shows three synced rides: one typed in on intervals.icu, one more in the window, one older",
  AthleteDeletesRide: "the athlete deletes a ride on intervals.icu",
  AthleteRetypesRide: "the athlete types the deleted ride in again on intervals.icu (a new id)",
  AthleteWritesVerdict: "the athlete writes a verdict or a note on a ride in Activity review",
  SyncFetches: "a sync lists the window's activities (complete, partial or failed)",
  SyncStores: "the sync reconciles the window, then imports the listed rides (capture.ts)",
  StoreRebuilds: "a later import or rename rebuilds the derived rows (runGlobalReplan)",
  AllSettled: "nothing is left to do",
};

export interface ModelFacts {
  readonly module: string;
  readonly flags: readonly FlagFact[];
  readonly rules: readonly RuleFact[];
  readonly steps: Record<string, string>;
}

export const MODELS: readonly ModelFacts[] = [
  { module: "CoachConnection", flags: FLAGS, rules: RULES, steps: STEPS },
  { module: "RideRetirement", flags: RETIREMENT_FLAGS, rules: RETIREMENT_RULES, steps: RETIREMENT_STEPS },
];

export interface Covered {
  readonly file: string;
  readonly needle: string;
  readonly kind: "block" | "statement" | "call";
  readonly nth?: number;
  readonly models: string;
}

// Each entry is fingerprinted. A changed fingerprint means the model may no
// longer describe that code: re-read it before you trust a result.
export const COVERED: readonly Covered[] = [
  { file: CLIENT, needle: "private call<", kind: "block", models: "every call; AbortLatches" },
  { file: CLIENT, needle: "pending.timer = setTimeout(", kind: "statement", models: "AnalysisTimesOut; TimeoutLatches" },
  { file: CLIENT, needle: "private timeOut(", kind: "block", models: "AnalysisTimesOut; TimeoutLatches" },
  { file: CLIENT, needle: "private latchTerminal(", kind: "block", models: "LatchTo" },
  { file: CLIENT, needle: "private readonly onSocketClose", kind: "block", models: "SocketCloses" },
  { file: TIMEOUTS, needle: '"plan.calendar":', kind: "statement", models: "AnalysisTimesOut (30 s)" },
  { file: TIMEOUTS, needle: "configureRuntime:", kind: "statement", models: "MainClientTimesOut (30 s)" },
  { file: PROVIDER, needle: "export function createDesktopCoachClientProvider(", kind: "block", models: "ProviderReconnects; LatchTo onTerminal" },
  { file: SYNC, needle: "export function createTrainingSyncCoordinator(", kind: "block", models: "AthletePressesSync; WindowSettlesRejectedSync; WindowStartsRefresh; WindowPublishesSyncResult; WindowRereadsSyncState; Shown; RereadOnOpen; SkippedIsFailure" },
  { file: BOOT, needle: "refreshTrainingContext: async () =>", kind: "block", models: "WindowStartsRefresh (the Training and Plan refresh)" },
  { file: BOOT, needle: "refreshQuietly: () =>", kind: "statement", models: "AthleteConfirmsFtp (request({ quiet: true }))" },
  { file: REVIEW_WIRING, needle: "written: () => {", kind: "block", models: "AthleteConfirmsFtp (a quiet sync after the FTP write)" },
  { file: REVIEW_WIRING, needle: "export function startActivityReview(", kind: "block", models: "AthleteOpensAnalysis; AthleteChangesRide; CoachAnswersStaleAnalysis; AnalysisPassesSignal" },
  { file: RIDE_DETAIL, needle: "export function createRideDetailController(", kind: "block", models: "AthleteOpensAnalysis; AthleteChangesRide; CoachAnswersStaleAnalysis (generation drop)" },
  { file: CHAT, needle: "const failProtocol = (): void =>", kind: "block", models: "ChatDetectsProtocolFault (chat turn)" },
  { file: CHAT, needle: "const failProtocol = (): void =>", kind: "block", nth: 2, models: "ChatDetectsProtocolFault (decision turn)" },
  { file: HEALTH, needle: "follow(coordinator, focusTarget) {", kind: "block", models: "ProviderReconnects (a refresh after every sync result, on focus, and on the sign-in recheck timer)" },
  { file: HEALTH, needle: "const refresh = async (): Promise<void> =>", kind: "block", models: "ProviderReconnects (getClient opens a fresh connection)" },
  { file: MANUAL_SYNC, needle: "export function toManualSyncViewState(", kind: "block", models: "Shown (what the sidebar says for each result)" },
  { file: TRAINING, needle: "const fetchState = (): Promise<void> =>", kind: "block", models: "TrainingRefreshLands; a failed refresh shows refresh-unavailable" },
  { file: TRAINING, needle: "const refreshState = (): Promise<void> =>", kind: "block", models: "TrainingRefreshLands (the refresh boot.ts starts)" },
  { file: OPERATIONS, needle: "const CLIENT_RUNTIME_CONFIGURATION_CALL_TIMEOUT_MS =", kind: "statement", models: "CoachDeadlinePasses before MainClientTimesOut" },
  { file: OPERATIONS, needle: "const MARGIN_BEFORE_CALLER_DETACHES_MS =", kind: "statement", models: "CoachDeadlinePasses (25 s)" },
  { file: OPERATIONS, needle: "export const RUNTIME_CONFIGURATION_DEADLINE_MS =", kind: "statement", models: "CoachDeadlinePasses (30 s less 5 s)" },
  { file: STORE_RUNTIME, needle: "runWindowAfter(", kind: "block", models: "LaneGrants (sync)" },
  { file: STORE_RUNTIME, needle: "runOutsideWindow<T>(", kind: "block", models: "LaneGrants (clear)" },
  { file: STORE_RUNTIME, needle: "private admit<T>(", kind: "block", models: "LaneGrants; CoachDeadlinePasses (no abort path)" },
  { file: STORE_RUNTIME, needle: "private enter(", kind: "block", models: "LaneGrants" },
  { file: STORE_RUNTIME, needle: "private leave(", kind: "block", models: "LaneGrants" },
  { file: STORE_RUNTIME, needle: "private async runScheduledWindow()", kind: "block", models: "SchedulerStartsWindow" },
  { file: OPERATIONS, needle: "sync(request: SyncRpcParams, onEvent)", kind: "block", models: "LaneGrants windowKey; CoachFinishesWindow" },
  { file: OPERATIONS, needle: "configureRuntime(\n      request: ConfigureRuntimeRpcParams,", kind: "block", models: "CoachAppliesClear; CoachDeadlinePasses" },
  { file: RPC_SERVER, needle: 'case "sync":', kind: "block", models: "orphan windows: the sync handler gets no detach signal" },
  { file: COMPOSITION, needle: "pendingOwnerClaim = await assertIntervalsOwner(", kind: "statement", models: "ApplyStoredSignIn (owner check needs the network)" },
  { file: COMPOSITION, needle: "const changesNothing =", kind: "statement", models: "ReplyRuns (a clear with no key changes nothing and waits)" },
  { file: COMPOSITION, needle: 'changesNothing ? "wait" : "refuse"', kind: "statement", models: "ReplyRuns (a change is refused while a reply runs)" },
  { file: BUNDLE, needle: 'if (whileReplying === "refuse" && runningTurns > 0)', kind: "statement", models: "ReplyRuns (busy-replying: CoachAppliesClear, ApplyStoredSignIn)" },
  { file: RETRY, needle: "async observe(slot, reapply) {", kind: "block", models: "ApplyStoredSignIn; RetryFires (an offline or busy-replying refusal schedules a retry)" },
  { file: RUNTIME, needle: "reapplyStoredCredential(slot, value, storedCredentialSlots) {", kind: "block", models: "ApplyStoredSignIn" },
  { file: RUNTIME, needle: "async clearCredential(credential) {", kind: "block", models: "AthleteDisconnects; MainClientTimesOut" },
  { file: VAULT, needle: "const reapplyConfigured = async", kind: "block", models: "LaunchReappliesSignIn" },
  { file: VAULT, needle: "const retryFailed = async", kind: "block", models: "AthleteRetriesSavedKeys; RetryFires" },
  { file: VAULT, needle: "if (shouldClearRuntime) {", kind: "block", models: "MainClientTimesOut; MainFinishesDisconnect" },
  { file: VAULT, needle: "if (beforeRemove !== undefined) {", kind: "block", models: "MainFinishesDisconnect (revoke before removal, removed-unrevoked offline)" },
  { file: MAIN, needle: "await vault.reapplyConfigured();", kind: "statement", models: "LaunchReappliesSignIn" },
  { file: MAIN, needle: "reapplyCredential(slot, value, ", kind: "block", models: "ApplyStoredSignIn; TransientRetry" },
  { file: CAPTURE_SOURCE, needle: "activity_inventory: inventoryActivityWindow(", kind: "statement", models: "SyncFetches (the inventory of the window's one activities request)" },
  { file: INVENTORY, needle: "export function inventoryActivityWindow(", kind: "block", models: "SyncFetches (complete or partial); CompleteFetchOnly" },
  { file: CAPTURE, needle: "if (batch.activity_inventory.complete) {", kind: "block", models: "SyncStores (reconcile before the import); ReconcilesWindow; CompleteFetchOnly" },
  { file: RETIREMENT, needle: "export function planRetirement(", kind: "block", models: "SyncStores (retire and restore); WindowBounded" },
  { file: RETIREMENT, needle: "export async function readSessionCandidates(", kind: "block", models: "SyncStores (which rides each reviewed session holds before the rebuild); ClearsVanishedReviews" },
  { file: RETIREMENT, needle: "export async function settleRideStateInTransaction(", kind: "block", models: "SyncStores (review rows of removed rides go, a kept ride's move to its new key); ClearsVanishedReviews" },
  { file: RETIREMENT, needle: "async function moveReview(", kind: "block", models: "ClearsVanishedReviews (a kept ride's verdict, note and plan match move)" },
  { file: RETIREMENT, needle: "const RIDE_REVIEW_TABLES =", kind: "statement", models: "ClearsVanishedReviews (the rows that follow a kept ride)" },
  { file: RETIREMENT, needle: "const RIDE_READ_TABLES =", kind: "statement", models: "ClearsVanishedReviews (the reads a re-keyed ride takes again)" },
  { file: REPLAN, needle: "async function runGlobalReplan(", kind: "block", models: "SyncStores; StoreRebuilds; ReplanHonoursRetirement; ClearsVanishedReviews" },
  { file: IMPORT_FILES, needle: "const importWith = async (", kind: "block", models: "StoreRebuilds (an import that carries a retired id or a retired file's bytes takes the full rebuild); ReplanHonoursRetirement" },
  { file: IMPORT_FILES, needle: "async function bringsRetiredFile(", kind: "block", models: "StoreRebuilds (a file with a retired file's bytes); ReplanHonoursRetirement" },
];
