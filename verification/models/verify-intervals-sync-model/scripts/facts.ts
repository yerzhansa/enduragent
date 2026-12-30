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
  | "ImportBeforeReconcile"
  | "CompleteFetchOnly"
  | "WindowBounded"
  | "ImportRestoresRetired"
  | "ReplanHonoursRetirement"
  | "SettlesReviews"
  | "ParksReviews"
  | "ConfirmsMissing"
  | "CapsChecks"
  | "DownloadChecksRide"
  | "VerdictChecksRide"
  | "RowsWithoutTextHoldPlace"
  | "TextHoldsPlace"
  | "LandsNewest"
  | "WatchesSavedSend"
  | "WatchesNewSend"
  | "WatchesRestartSend"
  | "TriesAfterReply"
  | "WaitHasLimit"
  | "ChecksAgain"
  | "TellsWindow"
  | "TellsOfAnySend"
  | "TriesDisconnectAgain"
  | "DownloadsAgain"
  | "OlderDataFollows"
  | "ReadsKeyAtStart"
  | "StopsAtQuit";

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
const CHAT_FEED = "apps/desktop-renderer/src/coach-chat/feed.ts";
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
const FREE_COACH_WIRING = "apps/desktop/src/main/free-coach/wiring.ts";
const STARTUP = "apps/desktop/src/main/free-coach/erase-pending.ts";
const RETRY = "apps/desktop/src/main/intervals-sign-in-retry.ts";
const FREE_COACH_FLOWS = "apps/desktop/src/main/free-coach/flows.ts";
const SUCCESSOR = "apps/desktop/src/main/successor-credential-vault.ts";
const SLOT_RULES = "apps/desktop/src/main/intervals-slot-rules.ts";
const WAITING_STATUS = "apps/desktop/src/main/intervals-waiting-status.ts";
const LIFECYCLE = "apps/desktop/src/main/daemon-lifecycle.ts";
const TRAINING_ROW = "apps/desktop-renderer/src/ui/onboarding/TrainingRow.tsx";
const CATCH_UP = "apps/desktop-renderer/src/onboarding/timing.ts";
const REFUSAL = "packages/coach/src/runtime-config-refusal.ts";
const BUNDLE = "packages/coach/src/runtime-bundle.ts";
const REVIEW_WIRING = "apps/desktop-renderer/src/activity-review/wiring.ts";
const RIDE_DETAIL = "apps/desktop-renderer/src/activity-review/ride-detail-controller.ts";
const CAPTURE = "packages/coach/src/capture.ts";
const INVENTORY = "packages/sync-intervals-icu/src/activity-inventory.ts";
const CAPTURE_SOURCE = "packages/sync-intervals-icu/src/reference-capture-source.ts";
const RETIREMENT = "packages/kernel/src/ingest/upstream-retirement.ts";
const REPLAN = "packages/kernel/src/ingest/dedup-rekey.ts";
const IMPORT_FILES = "packages/kernel-node/src/ingest/import-files.ts";
const SETTLED = "packages/kernel/src/ingest/settled-import.ts";
const STORED_RIDE_DAY = "packages/kernel/src/ingest/stored-ride-day.ts";
const CONFIRMED = "packages/coach/src/confirmed-window.ts";
const PRESENCE = "packages/sync-intervals-icu/src/activity-presence.ts";
const RIDE_IN_APP = "packages/coach/src/ride-in-app.ts";
const RIDE_ROWS = "packages/coach/src/ride-rows.ts";
const RIDE_LAPS = "packages/coach/src/ride-file-laps.ts";
const RIDE_STREAMS = "packages/coach/src/ride-file-streams.ts";
const REVIEW = "packages/coach/src/plan-calendar-review.ts";

const RIDE_SAVES = [
  { file: RIDE_ROWS, needle: "const downloadFile = async (", saves: 1 },
  { file: RIDE_ROWS, needle: "const downloadIntervals = async (", saves: 1 },
  { file: RIDE_LAPS, needle: "const download = async (", saves: 1 },
  { file: RIDE_STREAMS, needle: "const checkOnce = async (", saves: 2 },
] as const;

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
      /onConnectionOpen/.test(
        s.code(s.block(SYNC, "export function createTrainingSyncCoordinator(")),
      ),
  },
  {
    name: "TransientRetry",
    says: "main retries a stored intervals.icu sign-in that was refused for a network reason",
    read: (s) =>
      /\bsignInRetry\.observe\(/i.test(s.code(s.block(MAIN, "reapplyCredential(slot, value, "))),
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
    read: (s) => {
      const coordinator = s.code(s.block(SYNC, "export function createTrainingSyncCoordinator("));
      return (
        /quietRun\s*=\s*\{\s*status:\s*"interrupted"\s*\}/.test(coordinator) &&
        /begin\(\s*true,\s*quietRun\.status\s*===\s*"interrupted"\s*\)/.test(coordinator)
      );
    },
  },
];

const tellsAtTheEnd = (s: Source): boolean =>
  /if\s*\(\s*waitEnded\s*\|\|\s*\(plan\s*!==\s*undefined\s*&&\s*outcome\s*===\s*"works"\)\s*\)\s*input\.onSettled\?\.\(\)/.test(
    s.code(s.block(RETRY, "const settle = (")),
  );

// SignInDuringReply.tla: a sign-in or a Disconnect that meets a coach reply.
export const DURING_REPLY_FLAGS: readonly FlagFact[] = [
  {
    name: "WatchesSavedSend",
    says: "main hands the saved sign-in to the coach through the retry",
    read: (s) =>
      /\bsignInRetry\.observe\(/.test(s.code(s.block(MAIN, "reapplyCredential(slot, value, "))),
  },
  {
    name: "WatchesNewSend",
    says: "main hands a new sign-in of the athlete to the coach through the retry",
    read: (s) =>
      /\bsignInRetry\.observeFirstSend\(/.test(
        s.code(s.block(MAIN, "applyCredential(slot, value, selection")),
      ),
  },
  {
    name: "WatchesRestartSend",
    says: "main hands the saved sign-in to a restarted coach process through the retry",
    read: (s) =>
      /\breapplyCredential:[^;]*?\bsignInRetry\.observeFirstSend\(/.test(
        s.code(s.block(SUCCESSOR, "export function createSuccessorCredentialVault(")),
      ) &&
      /\bcreateSuccessorCredentialVault\(\{[^}]*\bsignInRetry\b/.test(
        s.code(s.block(MAIN, "const reapplyCredentials = async (")),
      ),
  },
  {
    name: "TriesAfterReply",
    says: "a sign-in that the coach refused because a reply runs is tried again",
    read: (s) =>
      /error\.reason\s*===\s*"busy-replying"\s*\)\s*return\s*"met-reply"/.test(
        s.code(s.block(RETRY, "function failureOutcome(")),
      ) &&
      /outcome\s*===\s*"met-reply"\s*\)\s*return\s*\{\s*kind:\s*"after-reply"/.test(
        s.code(s.block(RETRY, "function firstPlan(")),
      ) &&
      /return\s+waitsOn\s*\?\s*plan\s*:/.test(s.code(s.block(RETRY, "function nextPlan("))),
  },
  {
    name: "WaitHasLimit",
    says: "the tries after a reply end after a fixed time, and the slow schedule takes over",
    read: (s) =>
      /Date\.now\(\)\s*-\s*plan\.since\s*<\s*INTERVALS_SIGN_IN_REPLY_WAIT_LIMIT_MS/.test(
        s.code(s.block(RETRY, "function nextPlan(")),
      ),
  },
  {
    name: "ChecksAgain",
    says: "a sign-in that lost its approval to a reply and is refused afterwards is checked again and sent with the new approval",
    read: (s) => {
      const again = s.code(s.block(RETRY, "const withNewApproval = async <T>("));
      return (
        /outcome\s*===\s*"met-reply"\s*\)\s*approvalLost\s*=\s*true/.test(
          s.code(s.block(RETRY, "const watch = async <T>(")),
        ) &&
        /if\s*\(\s*!approvalLost\s*\|\|\s*!refused\s*\)\s*throw\s+error/.test(again) &&
        /\bawait\s+input\.check\(value\b[\s\S]*\breturn\s+await\s+reapply\(checked\.approval\)/.test(
          again,
        ) &&
        /\bwithNewApproval\(value,\s*reapply\)/.test(
          s.code(s.block(RETRY, "return {\n    observe:")),
        ) &&
        /\breapplyStoredCredential\([^)]*\bapproval\)/.test(
          s.code(s.block(MAIN, "reapplyCredential(slot, value, ")),
        ) &&
        /\bcheck:\s*checkIntervalsKey\b/.test(
          s.code(s.statement(MAIN, "const signInRetry = createIntervalsSignInRetry(")),
        )
      );
    },
  },
  {
    name: "TellsWindow",
    says: "main tells the window when a try ends the wait or works and after a coach restart, and the window reads the state again",
    read: (s) =>
      tellsAtTheEnd(s) &&
      /\bsettle\(nextPlan\(plan,\s*outcome\),\s*outcome\)/.test(
        s.code(s.block(RETRY, "const fire = async (")),
      ) &&
      /\bonSettled:\s*announceSignInSettled\b/.test(
        s.code(s.statement(MAIN, "const signInRetry = createIntervalsSignInRetry(")),
      ) &&
      /\bannounceSignInSettled\(\)/.test(
        s.code(s.block(MAIN, "onReady({ previous, current }) {")),
      ) &&
      /\bonIntervalsSignInSettled\([\s\S]*\brefreshSignInStatus\b/.test(
        s.code(s.statement(BOOT, "const disposeSignInSettled =")),
      ),
  },
  {
    name: "TellsOfAnySend",
    says: "main tells the window also when another part of the app sends the sign-in and ends the wait",
    read: (s) =>
      tellsAtTheEnd(s) &&
      /\belse\s+settle\(firstPlan\(outcome\),\s*outcome\)/.test(
        s.code(s.block(RETRY, "return {\n    observe:")),
      ),
  },
  {
    name: "TriesDisconnectAgain",
    says: "main hands a Disconnect to the retry",
    read: (s) => /\bsignInRetry\b/.test(s.code(s.statement(MAIN, "clearCredential: (slot) =>"))),
  },
];

const disconnectDownloadsAgain = (s: Source): boolean =>
  /\bconfigured\.finally\(\s*\(\)\s*=>\s*\{[^}]*\bdownloadAgain\(\)/.test(
    s.code(s.block(OPERATIONS, "configureRuntime(\n      request: ConfigureRuntimeRpcParams,")),
  );

// DownloadAfterDisconnect.tla: the download that a Disconnect stopped.
export const AFTER_DISCONNECT_FLAGS: readonly FlagFact[] = [
  {
    name: "DownloadsAgain",
    says: "every way out of a Disconnect starts the download again that it stopped, when the key is still there",
    read: disconnectDownloadsAgain,
  },
  {
    name: "OlderDataFollows",
    says: "after the new rides, the download that runs again goes on with unfinished older data",
    read: (s) =>
      /\brunWindowAfter\([\s\S]*\bawait resumeHistoryDownload\(/.test(
        s.code(s.block(OPERATIONS, "const downloadAgain = ")),
      ),
  },
  {
    name: "ReadsKeyAtStart",
    says: "a download reads the key when it starts, for the new rides and for the older data",
    read: (s) =>
      /\bconst config = this\.currentConfig\(\)/.test(
        s.code(s.block(STORE_RUNTIME, "private async runWindowInternal(")),
      ) &&
      /\brunWindowAfter\([\s\S]*\bawait resumableHistoryCredentials\(/.test(
        s.code(s.block(OPERATIONS, "const resumeHistoryDownload = ")),
      ),
  },
  {
    name: "StopsAtQuit",
    says: "no download starts again once the coach process was told to stop",
    read: (s) =>
      !disconnectDownloadsAgain(s) ||
      /\bclosing\.throwIfAborted\(\)[\s\S]*\bresumeHistoryDownload\(closing\)/.test(
        s.code(s.block(OPERATIONS, "const downloadAgain = ")),
      ),
  },
];

// RideRetirement.tla: rides deleted on intervals.icu leaving the app.
export const RETIREMENT_FLAGS: readonly FlagFact[] = [
  {
    name: "ReconcilesWindow",
    says: "the capture reconciles the window it fetched",
    read: (s) =>
      /\breconcileConfirmedWindow\(\s*node\b/.test(s.code(s.read(CAPTURE))) &&
      /\bnode\.reconcileUpstreamWindow\(/.test(
        s.code(s.block(CONFIRMED, "export async function reconcileConfirmedWindow(")),
      ),
  },
  {
    name: "ImportBeforeReconcile",
    says: "the capture imports the listed rides and stores settings, wellness and streams before it reconciles",
    read: (s) => {
      const capture = s.code(s.read(CAPTURE));
      const reconcile = capture.search(/\breconcileConfirmedWindow\(\s*node\b/);
      const importing = capture.search(/\bnode\.importBatchWithReport\(/);
      const storing = capture.search(/\bawait\s+store\.transaction\(/);
      return importing >= 0 && storing > importing && reconcile > storing;
    },
  },
  {
    name: "CompleteFetchOnly",
    says: "the capture reconciles only a complete list, and a list is complete only when every row carries an id",
    read: (s) =>
      /if\s*\(\s*batch\.activity_inventory\.complete\s*\)\s*\{\s*(?:\w+\s*=\s*)?await\s+reconcileConfirmedWindow\(/.test(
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
      /return\s+local\s*!==\s*null\s*&&\s*local\s*>=\s*oldest\s*&&\s*local\s*<=\s*newest\s*;/.test(
        s.code(s.block(RETIREMENT, "export function missingFromList(")),
      ) &&
      /\bretire\s*=\s*missingFromList\(\s*window\s*,\s*rows\s*,\s*current\s*\)\.filter\(/.test(
        s.code(s.block(RETIREMENT, "export function planRetirement(")),
      ),
  },
  {
    name: "ImportRestoresRetired",
    says: "an import whose batch carries a retired intervals.icu id deletes that id's retirement in its own rebuild",
    read: (s) => {
      const plan = s.code(s.block(RETIREMENT, "export function planRetirement("));
      const write = s.code(
        s.block(RETIREMENT, "export async function writeRetirementInTransaction("),
      );
      const answered = s.code(s.block(RETIREMENT, "export function answeredExternalIds("));
      const replan = s.code(s.block(REPLAN, "async function runGlobalReplan("));
      const importWith = s.code(s.block(IMPORT_FILES, "const importWith = async ("));
      const restores = write.search(
        /DELETE FROM source_record_retirement WHERE source_record_id = \?/,
      );
      const stops = write.search(/if\s*\(\s*window\s*===\s*null\s*\)/);
      return (
        /const\s+present\s*=\s*new\s+Set\(\s*\[\s*\.\.\.answeredExternalIds\s*,/.test(plan) &&
        /present\.has\(row\.external_id\)\s*&&\s*currentIds\.has\(row\.id\)\s*\)\s*\{\s*restore\.push\(row\)/.test(
          plan,
        ) &&
        restores >= 0 &&
        stops > restores &&
        /batch\.platform_records\.map\(/.test(answered) &&
        /file\.source_evidence\.entry\.externalId/.test(answered) &&
        /request\.kind\s*===\s*"import"\s*\?\s*answeredExternalIds\(\s*request\.batch\s*\)/.test(
          replan,
        ) &&
        /\bwriteRetirementInTransaction\(/.test(replan) &&
        !/if\s*\(\s*request\.kind\s*===\s*"upstream-window"\s*\)\s*\{?\s*await\s+writeRetirementInTransaction\(/.test(
          replan,
        ) &&
        /\[\s*\.\.\.answeredExternalIds\(\s*batch\s*\)\s*\]\.some\(\s*\(\s*id\s*\)\s*=>\s*retired\.has\(\s*id\s*\)\s*\)/.test(
          importWith,
        )
      );
    },
  },
  {
    name: "ReplanHonoursRetirement",
    says: "every rebuild of the derived rows leaves retired rides and their own FIT files out, and an import that brings a retired id or a retired file's bytes takes that rebuild",
    read: (s) => {
      const replan = s.code(s.block(REPLAN, "async function runGlobalReplan("));
      const importWith = s.code(s.block(IMPORT_FILES, "const importWith = async ("));
      const sameBytes = s.code(s.block(IMPORT_FILES, "async function bringsRetiredFile("));
      const settled = s.code(
        s.block(SETTLED, "export async function importArtifactsSettlingRides("),
      );
      return (
        /if\s*\(\s*retirement\.retiredIds\.has\(presentation\.row\.id\)\s*\)\s*continue/.test(
          replan,
        ) &&
        /if\s*\(\s*retiredRawFiles\.has\(row\.sha256\)\s*\)\s*continue/.test(replan) &&
        /\[\s*\.\.\.answeredExternalIds\(\s*batch\s*\)\s*\]\.some\(\s*\(\s*id\s*\)\s*=>\s*retired\.has\(\s*id\s*\)\s*\)/.test(
          importWith,
        ) &&
        /\bbringsRetiredFile\(\s*batch\.files\s*,\s*await\s+readRetiredRawFiles\(/.test(
          importWith,
        ) &&
        /if\s*\(\s*retiredRawFiles\.has\(toHex\(await\s+crypto\.sha256\(bytes\)\)\)\s*\)\s*return\s+true/.test(
          sameBytes,
        ) &&
        /importArtifactsSettlingRides\(\s*batch\s*,\s*batchDeps\s*,\s*bringsRetired\s*\?\s*"full"\s*:\s*"incremental"\s*\)/.test(
          importWith,
        ) &&
        /path\s*===\s*"full"\s*\?\s*importArtifactsWithReport\(/.test(settled)
      );
    },
  },
  {
    name: "SettlesReviews",
    says: "every rebuild and every import takes the verdict, note, file reads and plan match off a ride that left, and moves them with a ride whose key changed when no other ride keeps or claims that key",
    read: (s) => {
      const replan = s.code(s.block(REPLAN, "async function runGlobalReplan("));
      const settled = s.code(
        s.block(SETTLED, "export async function importArtifactsSettlingRides("),
      );
      const settle = s.code(
        s.block(RETIREMENT, "export async function settleRideStateInTransaction("),
      );
      const target = s.code(s.block(RETIREMENT, "function rideTarget("));
      const holds = s.code(s.block(RETIREMENT, "export async function holdsRideState("));
      const tables = (needle: string) => s.statement(RETIREMENT, needle);
      return (
        /request\.kind\s*===\s*"import"\s*\?\s*null\s*:\s*await\s+readSessionCandidates\(/.test(
          replan,
        ) &&
        /\bsettleRideStateInTransaction\(\s*deps\.store\s*,\s*rideStateBefore\s*,\s*finalKeyByCandidate\s*\)/.test(
          replan,
        ) &&
        /const\s+before\s*=\s*await\s+readSessionCandidates\(/.test(settled) &&
        /finalizeBatchInTransaction:\s*async\s*\(\s*store\s*,\s*result\s*\)\s*=>\s*\{[^}]*await\s+settleRideStateInTransaction\(\s*store\s*,\s*before\s*,\s*after\s*\)/.test(
          settled,
        ) &&
        /return\s+run\(\s*settling\s*\)/.test(settled) &&
        /if\s*\(\s*now\.has\(origin\)\s*\)\s*return\s+origin/.test(target) &&
        /now\.size\s*===\s*1\s*&&\s*only\s*!==\s*undefined\s*\?\s*only\s*:\s*null/.test(target) &&
        /if\s*\(\s*next\s*===\s*activityId\s*\)\s*stays\.add\(activityId\)\s*;?\s*else\s+if\s*\(\s*next\s*===\s*null\s*\)\s*parks\.push\(activityId\)\s*;?\s*else\s+targets\.set\(activityId\s*,\s*next\)/.test(
          settle,
        ) &&
        /claims\.get\(next\)\s*===\s*1\s*&&\s*!stays\.has\(next\)/.test(settle) &&
        /for\s*\(\s*const\s+activityId\s+of\s+parks\s*\)\s*\{?\s*await\s+parkRide\(/.test(settle) &&
        /if\s*\(\s*unknown\.has\(next\)\s*\)\s*await\s+parkRide\(/.test(settle) &&
        /for\s*\(\s*const\s*\[\s*from\s*,\s*next\s*\]\s*of\s+landing\s*\)\s*await\s+moveRows\(\s*store\s*,\s*from\s*,\s*next\s*,\s*RIDE_REVIEW_TABLES\s*\)/.test(
          settle,
        ) &&
        /\.\.\.RIDE_STATE_TABLES\s*,\s*"parked_ride_review"/.test(holds) &&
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
  {
    name: "ParksReviews",
    says: "a ride's verdict and note are kept aside with its candidates when it leaves, never deleted, and land on the ride when one of its candidates shows again",
    read: (s) => {
      const settle = s.code(
        s.block(RETIREMENT, "export async function settleRideStateInTransaction("),
      );
      const park = s.code(s.block(RETIREMENT, "async function parkRide("));
      const landing = s.code(s.block(RETIREMENT, "function landingParkedReviews("));
      return (
        /clearRideState\(\s*store\s*,\s*activityId\s*,\s*\[\s*\.\.\.RIDE_READ_TABLES\s*,\s*"plan_workout_match"\s*\]\s*\)/.test(
          park,
        ) &&
        /moveRows\(\s*store\s*,\s*activityId\s*,\s*parking\s*,\s*\[\s*"activity_review"\s*\]\s*\)/.test(
          park,
        ) &&
        /INSERT INTO parked_ride_review/.test(park) &&
        !/clearRideState\([^)]*RIDE_(?:STATE|REVIEW)_TABLES/.test(settle + park) &&
        !/DELETE FROM activity_review/.test(settle + park) &&
        /if\s*\(\s*!withText\.has\(activityId\)\s*\)\s*\{\s*await\s+clearRideState\(\s*store\s*,\s*activityId\s*,\s*\[\s*"activity_review"\s*\]\s*\)\s*;\s*return\s*;\s*\}/.test(
          park,
        ) &&
        /for\s*\(\s*const\s*\[\s*parking\s*,\s*review\s*\]\s*of\s+parked\s*\)\s*\{\s*const\s+next\s*=\s*rideTarget\(\s*review\.origin\s*,\s*review\.candidates\s*,\s*after\s*\)/.test(
          landing,
        ) &&
        /for\s*\(\s*const\s*\[\s*parking\s*,\s*next\s*\]\s*of\s+landingParkedReviews\(\s*parked\s*,\s*after\s*,\s*occupied\s*,\s*withText\s*\)\s*\)\s*\{\s*await\s+store\.run\(\s*"DELETE FROM parked_ride_review WHERE parking_key = \?"/.test(
          settle,
        ) &&
        /await\s+moveRows\(\s*store\s*,\s*parking\s*,\s*next\s*,\s*\[\s*"activity_review"\s*\]\s*\)/.test(
          settle,
        )
      );
    },
  },
  {
    name: "ConfirmsMissing",
    says: "before it retires a ride the list left out, the capture asks intervals.icu about it and retires it only on a not-found answer for that id; every other answer keeps it",
    read: (s) => {
      const confirmed = s.code(
        s.block(CONFIRMED, "export async function reconcileConfirmedWindow("),
      );
      const plan = s.code(s.block(RETIREMENT, "export function planRetirement("));
      const check = s.code(s.block(PRESENCE, "async function check("));
      const notFound = s.code(s.block(PRESENCE, "export function isActivityNotFound("));
      return (
        /const\s+missing\s*=\s*await\s+node\.missingFromUpstreamList\(\s*window\s*\)/.test(
          confirmed,
        ) &&
        /const\s+deletedExternalIds\s*=\s*answers\.flatMap\(\s*\(answer\)\s*=>\s*\(?\s*answer\.kind\s*===\s*"deleted"\s*\?\s*\[\s*answer\.externalId\s*\]\s*:\s*\[\s*\]/.test(
          confirmed,
        ) &&
        /node\.reconcileUpstreamWindow\(\s*\{\s*\.\.\.window\s*,\s*deletedExternalIds\s*\}\s*\)/.test(
          confirmed,
        ) &&
        /const\s+deleted\s*=\s*new\s+Set\(\s*window\.deletedExternalIds\s*\)/.test(plan) &&
        /\bretire\s*=\s*missingFromList\(\s*window\s*,\s*rows\s*,\s*current\s*\)\.filter\(\s*\(row\)\s*=>\s*deleted\.has\(\s*row\.external_id\s*\)\s*\)/.test(
          plan,
        ) &&
        (plan.match(/\bretire\s*=(?!=)/g) ?? []).length === 1 &&
        /if\s*\(\s*isActivityNotFound\(\s*response\s*,\s*externalId\s*\)\s*\)\s*return\s*\{\s*kind:\s*"deleted"/.test(
          check,
        ) &&
        (check.match(/kind:\s*"deleted"/g) ?? []).length === 1 &&
        /response\.status\s*===\s*404/.test(notFound) &&
        /body\.status\s*===\s*404/.test(notFound) &&
        /NOT_FOUND\.exec\(\s*body\.error\s*\)\?\.\[1\]\s*===\s*externalId/.test(notFound)
      );
    },
  },
  {
    name: "CapsChecks",
    says: "one sync asks intervals.icu about at most MAX_ACTIVITY_CHECKS of the rides the list left out, and the rest wait for a later sync",
    read: (s) => {
      const confirmed = s.code(
        s.block(CONFIRMED, "export async function reconcileConfirmedWindow("),
      );
      const checks = s.code(s.block(CONFIRMED, "export function activityChecks("));
      const cap = /export\s+const\s+MAX_ACTIVITY_CHECKS\s*=\s*(\d+)\s*;/.exec(
        s.code(s.read(CONFIRMED)),
      );
      return (
        cap !== null &&
        Number(cap[1]) >= 1 &&
        /return\s*\[[^\]]*\]\.slice\(\s*0\s*,\s*MAX_ACTIVITY_CHECKS\s*\)\s*;/.test(checks) &&
        (checks.match(/\breturn\b/g) ?? []).length === 2 &&
        /return\s*\[\s*\]\s*;/.test(checks) &&
        /const\s+checks\s*=\s*activityChecks\(\s*missing\s*,/.test(confirmed) &&
        /await\s+confirmActivities\(\s*checks\s*\)/.test(confirmed) &&
        (confirmed.match(/\bconfirmActivities\(/g) ?? []).length === 1
      );
    },
  },
];

// KeptAsideReview.tla: one ride's verdict and note when the ride leaves and comes back.
export const KEPT_ASIDE_FLAGS: readonly FlagFact[] = [
  {
    name: "DownloadChecksRide",
    says: "a download of a ride's laps, intervals or streams saves its row only while the ride is in the app, in one transaction with the check",
    read: (s) =>
      RIDE_SAVES.every(({ file, needle, saves }) => {
        const download = s.code(s.block(file, needle));
        return (
          (download.match(/\bsaveIfRideInApp\(/g) ?? []).length === saves &&
          !/\bstore\.transaction\(/.test(download)
        );
      }) &&
      /return\s+store\.transaction\(\s*async\s*\(\s*\)\s*=>\s*\{[^}]*WHERE source = 'intervals-icu' AND external_id = \? AND session_key = \?[^}]*if\s*\(\s*row\s*===\s*undefined\s*\)\s*return\s+false\s*;\s*await\s+save\(\s*\)/.test(
        s.code(s.block(RIDE_IN_APP, "export async function saveIfRideInApp(")),
      ),
  },
  {
    name: "VerdictChecksRide",
    says: "a verdict that waited for the laps gets its row only while the ride is in the app",
    read: (s) =>
      /if\s*\(\s*!\(\s*await\s+rideInApp\(\s*deps\.store\s*,\s*job\.activityId\s*\)\s*\)\s*\)\s*return\s+false\s*;[\s\S]*\breviews\.save\(/.test(
        s.code(s.block(REVIEW, "const spend = (")),
      ),
  },
  {
    name: "RowsWithoutTextHoldPlace",
    says: "a row with no verdict and no note keeps a kept-aside review away from its ride",
    read: (s) =>
      !/const\s+occupied\s*=\s*new\s+Set\(\s*\[\s*\.\.\.stays\s*,\s*\.\.\.unknown\s*\]\.filter\(\s*\(?id\)?\s*=>\s*withText\.has\(\s*id\s*\)\s*\)\s*\)\s*;\s*for\s*\(\s*const\s*\[\s*from\s*,\s*next\s*\]\s*of\s+targets\s*\)\s*if\s*\(\s*withText\.has\(\s*from\s*\)\s*\)\s*occupied\.add\(\s*next\s*\)/.test(
        s.code(s.block(RETIREMENT, "export async function settleRideStateInTransaction(")),
      ),
  },
  {
    name: "TextHoldsPlace",
    says: "a kept-aside review never lands on a ride that holds a verdict or a note",
    read: (s) => {
      const settle = s.code(
        s.block(RETIREMENT, "export async function settleRideStateInTransaction("),
      );
      const holds = settle.indexOf("await readReviewsWithText(store)");
      return (
        /if\s*\(\s*next\s*===\s*null\s*\|\|\s*occupied\.has\(\s*next\s*\)\s*\|\|\s*!withText\.has\(\s*parking\s*\)\s*\)\s*continue/.test(
          s.code(s.block(RETIREMENT, "function landingParkedReviews(")),
        ) &&
        /WHERE note IS NOT NULL OR verdict_text IS NOT NULL OR earlier_text IS NOT NULL/.test(
          s.block(RETIREMENT, "async function readReviewsWithText("),
        ) &&
        holds >= 0 &&
        holds < settle.search(/\bawait\s+parkRide\(/)
      );
    },
  },
  {
    name: "LandsNewest",
    says: "of several kept-aside reviews that want one ride, the one saved last lands",
    read: (s) =>
      /if\s*\(\s*held\s*===\s*undefined\s*\|\|\s*review\.updatedAtMs\s*>\s*held\[1\]\.updatedAtMs\s*\)/.test(
        s.code(s.block(RETIREMENT, "function landingParkedReviews(")),
      ),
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
    harm: 'After a dropped connection the sidebar keeps "Connection interrupted", or after an FTP confirm the sidebar and Training keep their pre-sync state, until the athlete presses Sync now.',
    breaksWhen: [
      {
        when: (f) => !f.RereadOnOpen,
        fixedWith: { RereadOnOpen: true },
        issue: "413",
        because: "nothing re-reads the sync after a reconnect",
      },
      {
        when: (f) => !f.QuietRereads,
        fixedWith: { QuietRereads: true },
        issue: "426",
        because: "a quiet sync cut off by a dropped connection is hidden and never asked again",
      },
    ],
    breakWith: [{ RereadOnOpen: false }, { QuietRereads: false }],
    witness: "WitnessQuiescentAfterOrphanedSync",
  },
  {
    name: "NetworkRefusalIsRetried",
    says: "A stored sign-in refused for a network reason has a retry scheduled, and once nothing runs by itself with the network up it is no longer refused.",
    harm: "After a launch with no network, intervals.icu stays off all session.",
    breaksWhen: [
      {
        when: (f) => !f.TransientRetry,
        fixedWith: { TransientRetry: true },
        issue: "410",
        because: "only Retry saved keys re-applies the sign-in",
      },
    ],
    breakWith: [{ TransientRetry: false }],
    witness: "WitnessNetworkRefusal",
  },
  {
    name: "EmptySyncNeverShownAsSuccess",
    says: "While a sign-in is saved, a sync that fetched nothing from intervals.icu is never shown as a success.",
    harm: "Sync now turns green and the sidebar says synced while nothing was fetched.",
    breaksWhen: [
      {
        when: (f) => !f.SkippedIsFailure,
        fixedWith: { SkippedIsFailure: true },
        issue: "410",
        because: "skipped-no-credential maps to a no-change success",
      },
    ],
    breakWith: [{ SkippedIsFailure: false }],
    witness: "WitnessEmptySyncWithSignIn",
  },
  {
    name: "DisconnectRevokesOrRefusesClearly",
    says: 'Disconnect ends with the sign-in removed (revoked, or a plain message that it could not be revoked offline) or a clear refusal, inside its deadline; never "could not be reconciled" with the token kept.',
    harm: "Disconnect during a long sync fails after 30 seconds, locks Settings, and leaves the token on the computer and on intervals.icu.",
    breaksWhen: [
      {
        when: (f) => !f.ClearCancelsWindow,
        fixedWith: { ClearCancelsWindow: true },
        issue: "412",
        because: "the clear waits behind the whole sync with no way out",
      },
    ],
    breakWith: [{ ClearCancelsWindow: false }],
    witness: "WitnessDisconnectDuringSync",
  },
];

export const DURING_REPLY_RULES: readonly RuleFact[] = [
  {
    name: "RefusedSignInIsTriedUntilShown",
    says: 'A sign-in that the coach refused while it replied is sent again until it works, or the wait ends and Settings says "Signed in, but not working yet" with Retry.',
    harm: 'Training data stays off after a sign-in or a coach restart during a reply, or Settings says "Completing sign-in…" for ever.',
    breaksWhen: [
      {
        when: (f) => !f.WatchesSavedSend,
        fixedWith: { WatchesSavedSend: true },
        because: "nobody tries the saved sign-in again after the app start",
      },
      {
        when: (f) => !f.WatchesNewSend,
        fixedWith: { WatchesNewSend: true },
        issue: "589",
        because: "nobody tries a new sign-in again",
      },
      {
        when: (f) => !f.WatchesRestartSend,
        fixedWith: { WatchesRestartSend: true },
        issue: "589",
        because: "nobody tries the saved sign-in again after a coach restart",
      },
      {
        when: (f) => !f.TriesAfterReply,
        fixedWith: { TriesAfterReply: true },
        because: "a refusal during a reply counts as final",
      },
      {
        when: (f) => !f.WaitHasLimit,
        fixedWith: { WaitHasLimit: true },
        because: "a reply that never ends keeps Settings on Completing sign-in",
      },
      {
        when: (f) => !f.ChecksAgain,
        fixedWith: { ChecksAgain: true },
        because: "with a refused athlete ID no try after the reply can work without an approval",
      },
      {
        when: (f) => !f.TellsWindow,
        fixedWith: { TellsWindow: true },
        issue: "589",
        because: "Settings keeps the state it read before the retry",
      },
      {
        when: (f) => !f.TellsOfAnySend,
        fixedWith: { TellsOfAnySend: true },
        because: "Settings stays on Completing sign-in after another part of the app sent it",
      },
    ],
    breakWith: [
      { WatchesSavedSend: false },
      { WatchesNewSend: false },
      { WatchesRestartSend: false },
      { TriesAfterReply: false },
      { WaitHasLimit: false },
      { ChecksAgain: false },
      { TellsWindow: false },
      { TellsOfAnySend: false },
    ],
    witness: "WitnessSignInWaitsForReply",
  },
  {
    name: "RefusedDisconnectNeverHappensLater",
    says: "A Disconnect that the coach refused while it replied never happens later by itself: the sign-in stays saved and in use.",
    harm: "The athlete reads that nothing was deleted, and after the reply the connection is gone.",
    breaksWhen: [
      {
        when: (f) => f.TriesDisconnectAgain,
        fixedWith: { TriesDisconnectAgain: false },
        because: "the retry sends the refused Disconnect again after the reply",
      },
    ],
    breakWith: [{ TriesDisconnectAgain: true }],
    witness: "WitnessRefusedDisconnectAfterReply",
  },
];

export const RETIREMENT_RULES: readonly RuleFact[] = [
  {
    name: "DeletedRideLeavesAfterFullSync",
    says: "Once a sync has fully fetched a list of the window, and intervals.icu answered not found for each ride deleted from that window, none of them is shown, and none shows a verdict or a note unless its file came back as a new upload. A ride the sync did not ask about leaves with a later sync that does.",
    harm: "A ride deleted on intervals.icu stays on Calendar and Activity review and in the coach's history, or its verdict and note stay on Activity review.",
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
        when: (f) => f.ReconcilesWindow && !f.SettlesReviews,
        fixedWith: { SettlesReviews: true },
        because: "a removed ride keeps its verdict and note on view",
      },
    ],
    breakWith: [
      { ReconcilesWindow: false },
      { ReconcilesWindow: true, ReplanHonoursRetirement: false },
      { ReconcilesWindow: true, SettlesReviews: false },
    ],
    witness: "WitnessGoneRide",
  },
  {
    name: "ReviewIsNeverLost",
    says: "A verdict or note is deleted only with a ride intervals.icu no longer has in any upload: a wrong answer only hides it.",
    harm: "A ride hidden by a wrong answer from intervals.icu comes back without the verdict and note the athlete wrote.",
    breaksWhen: [
      {
        when: (f) => f.SettlesReviews && !f.ParksReviews,
        fixedWith: { ParksReviews: true },
        because: "a ride that leaves has its verdict and note deleted",
      },
    ],
    breakWith: [{ SettlesReviews: true, ParksReviews: false }],
    witness: "WitnessHiddenReview",
  },
  {
    name: "AnsweredRideIsNotRetired",
    says: "Once an import has stored an answer from intervals.icu, no ride it carried stays retired.",
    harm: "A ride hidden by a wrong not-found answer stays hidden although intervals.icu lists it again.",
    breaksWhen: [
      {
        when: (f) => !f.ImportRestoresRetired,
        fixedWith: { ImportRestoresRetired: true },
        because: "only the window's reconcile brings a retired ride back",
      },
    ],
    breakWith: [{ ImportRestoresRetired: false }],
    witness: "WitnessAnswerRestores",
  },
  {
    name: "RideOnIntervalsIsNeverRetired",
    says: "A ride intervals.icu still has never leaves the app: not after a list that leaves it out, and not after its date moved out of the window. The one exception is intervals.icu itself answering that it is not found.",
    harm: "A ride the athlete still has on intervals.icu disappears from Calendar, Activity review and the coach's history, with its verdict and note.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && !f.ConfirmsMissing,
        fixedWith: { ConfirmsMissing: true },
        because:
          "a ride the list leaves out, or whose date moved out of the window, retires without asking intervals.icu",
      },
    ],
    breakWith: [{ ReconcilesWindow: true, ConfirmsMissing: false }],
    witness: "WitnessPresentAnswer",
  },
  {
    name: "RetiredOnlyOnNotFound",
    says: "A ride leaves only after intervals.icu answered that it is not found: a failed request, a timeout, an error or any other answer retires nothing.",
    harm: "A sync that cannot reach intervals.icu, or gets an odd answer, hides rides the athlete still has.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && !f.ConfirmsMissing,
        fixedWith: { ConfirmsMissing: true },
        because: "a ride the list leaves out retires without an answer about it",
      },
    ],
    breakWith: [{ ReconcilesWindow: true, ConfirmsMissing: false }],
    witness: "WitnessUnclearAnswer",
  },
  {
    name: "PartialListRetiresNothing",
    says: "A list with rows that carry no id retires nothing.",
    harm: "A ride the athlete still has on intervals.icu disappears from the app after a bad answer.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && !f.CompleteFetchOnly,
        fixedWith: { CompleteFetchOnly: true },
        because: "a partial list retires the rides it did not list",
      },
    ],
    breakWith: [{ ReconcilesWindow: true, CompleteFetchOnly: false }],
    witness: "WitnessPartialList",
  },
  {
    name: "ReconcileStaysInItsWindow",
    says: "A reconcile retires only rides whose stored date is inside its window.",
    harm: "Every ride older than 84 days disappears from the app.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && !f.WindowBounded,
        fixedWith: { WindowBounded: true },
        because: "a ride dated before the fetched window retires",
      },
    ],
    breakWith: [{ ReconcilesWindow: true, WindowBounded: false }],
    witness: "WitnessRideRetired",
  },
  {
    name: "ChecksStayCapped",
    says: "One sync asks intervals.icu about at most a fixed number of the rides its list left out (1 in the model, MAX_ACTIVITY_CHECKS = 8 in the code); the rest wait for a later sync.",
    harm: "A list that wrongly leaves out many rides makes one sync send a request for each of them, using the sync's requests and the athlete's intervals.icu rate limit.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && f.ConfirmsMissing && !f.CapsChecks,
        fixedWith: { CapsChecks: true },
        because: "a sync asks about every ride its list left out",
      },
    ],
    breakWith: [{ ReconcilesWindow: true, ConfirmsMissing: true, CapsChecks: false }],
    witness: "WitnessDeferredCheck",
  },
  {
    name: "FailedCaptureRetiresNothing",
    says: "A capture whose store steps fail partway retires nothing.",
    harm: "A sync that fails after its reconcile hides rides and does not store the answer that would bring them back.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && !f.ImportBeforeReconcile,
        fixedWith: { ImportBeforeReconcile: true },
        because: "the reconcile runs before the import and the store steps that can still fail",
      },
    ],
    breakWith: [{ ReconcilesWindow: true, ImportBeforeReconcile: false }],
    witness: "WitnessCaptureFails",
  },
  {
    name: "ReuploadKeepsReview",
    says: "A deleted ride's verdict and note show on its file uploaded again between syncs, before a sync retired the deleted ride.",
    harm: "Deleting a ride on intervals.icu and uploading its file again hides the verdict and note.",
    breaksWhen: [
      {
        when: (f) => f.ReconcilesWindow && !f.ImportBeforeReconcile,
        fixedWith: { ImportBeforeReconcile: true },
        because:
          "the sync retires the deleted ride before it imports the upload, so the upload never joins the ride",
      },
      {
        when: (f) => f.ReconcilesWindow && !f.CompleteFetchOnly,
        fixedWith: { CompleteFetchOnly: true },
        because: "a partial list that leaves the upload out retires the deleted ride first",
      },
    ],
    breakWith: [
      { ReconcilesWindow: true, ImportBeforeReconcile: false },
      { ReconcilesWindow: true, CompleteFetchOnly: false },
    ],
    witness: "WitnessReuploadShown",
  },
];

export const KEPT_ASIDE_RULES: readonly RuleFact[] = [
  {
    name: "KeptAsideTextComesBack",
    says: "After a sync, a ride in the app with no verdict and no note has none kept aside either: it came back on the ride.",
    harm: "A ride leaves and comes back while its file downloads, and the athlete's note and the coach's verdict stay hidden.",
    breaksWhen: [
      {
        when: (f) => f.RowsWithoutTextHoldPlace,
        fixedWith: { RowsWithoutTextHoldPlace: false },
        because: "a download's row or a failed attempt holds the place of the kept-aside review",
      },
    ],
    breakWith: [{ RowsWithoutTextHoldPlace: true }],
    witness: "WitnessTextComesBack",
  },
  {
    name: "NothingSavedForAGoneRide",
    says: "A download or a verdict that ends after its ride left the app saves nothing for it.",
    harm: "A row stays behind for a ride that is not in the app, and the ride comes back with a stale read or a second verdict.",
    breaksWhen: [
      {
        when: (f) => !f.DownloadChecksRide,
        fixedWith: { DownloadChecksRide: true },
        because: "a download saves without asking if its ride is still in the app",
      },
      {
        when: (f) => !f.VerdictChecksRide,
        fixedWith: { VerdictChecksRide: true },
        because: "a verdict that waited for the laps starts for a ride that left",
      },
    ],
    breakWith: [{ DownloadChecksRide: false }, { VerdictChecksRide: false }],
    witness: "WitnessSaveAfterRideLeft",
  },
  {
    name: "NoTextIsLost",
    says: "Every verdict and note is on its ride or kept aside, unless the athlete deleted it.",
    harm: "The athlete's newer note is replaced by an older one that was kept aside.",
    breaksWhen: [
      {
        when: (f) => !f.TextHoldsPlace,
        fixedWith: { TextHoldsPlace: true },
        because: "a kept-aside review lands over a newer verdict or note",
      },
    ],
    breakWith: [{ TextHoldsPlace: false }],
    witness: "WitnessTwoTextsKept",
  },
  {
    name: "NewestTextShows",
    says: "The verdict or note on the ride is newer than every one kept aside.",
    harm: "The ride shows an older note while the newer one is hidden.",
    breaksWhen: [
      {
        when: (f) => !f.LandsNewest,
        fixedWith: { LandsNewest: true },
        because: "any of the kept-aside reviews can land",
      },
    ],
    breakWith: [{ LandsNewest: false }],
    witness: "WitnessNewestLands",
  },
];

// Plain words for each action, used when check.ts prints a counterexample.
export const STEPS: Record<string, string> = {
  Initial: "the app starts with a stored intervals.icu sign-in",
  LaunchReappliesSignIn:
    "at launch main re-applies the stored sign-in (prepareFreeCoachStartup reapplyConfigured)",
  RetryFires: "main's scheduled retry re-applies the stored sign-in",
  AthleteRetriesSavedKeys: "the athlete presses Retry saved keys",
  NetworkChanges: "the network goes up or down",
  AthletePressesSync:
    "the athlete presses Sync now or Try again, or the window syncs once after a new sign-in replaced a refused one (training-sync.ts request)",
  AthleteConfirmsFtp:
    "the athlete confirms an FTP on Activity review; the window starts a quiet sync (request({ quiet: true }))",
  WindowRereadsSyncState: "the window asks the coach again, or refreshes Training, by itself",
  WindowSettlesRejectedSync:
    'the window publishes failed/indeterminate: "Connection interrupted", or for a quiet sync puts back what the sidebar showed',
  WindowStartsRefresh:
    "after the coach answers, the window refreshes Training and Plan (boot.ts refreshTrainingContext)",
  TrainingRefreshLands: "the Training and Plan refresh answers",
  WindowPublishesSyncResult: "the window publishes the sync result in the sidebar",
  ProviderReconnects:
    "the window opens a new connection by itself (intervals-sign-in-health.ts follow -> getClient)",
  SchedulerStartsWindow: "the coach's scheduler starts a sync window",
  LaneGrants: "the next waiter takes the coach's window lane (store-runtime.ts admit)",
  CoachFinishesWindow: "the coach finishes the sync window and answers",
  CoachCancelsWindowForClear: "the coach cancels the sync so the Disconnect can run",
  AthleteDisconnects:
    "the athlete confirms Disconnect in Settings (configureRuntime clear_credential)",
  CoachAppliesClear:
    "the coach applies the clear, throws if its deadline passed, or refuses it while a reply runs (busy-replying)",
  CoachDeadlinePasses: "25 s pass: the coach's configureRuntime deadline expires while it waits",
  MainClientTimesOut:
    "30 s pass: main's client gives up; the vault marks the slot failed, runtime-state-diverged",
  MainFinishesDisconnect:
    "main revokes (or says it could not, offline) and removes the token, reports runtime-state-diverged, or keeps the token and says the coach could not stop using it",
  AthleteOpensAnalysis:
    "the athlete opens a ride on Activity review (plan.calendar ride-plan-detail)",
  AthleteChangesRide:
    "the athlete clicks another ride, so the open or loading ride detail goes away",
  CoachAnswersAnalysis: "the coach answers the ride detail and it shows",
  CoachAnswersStaleAnalysis:
    "the coach answers a cancelled ride detail (ignored, or an unknown id if the client rejected it)",
  AnalysisTimesOut: "30 s pass: the ride detail call times out",
  AthleteSendsChat: "the athlete sends a chat message; the reply streams through chat.watch",
  ChatReplyEnds: "the coach reply finishes",
  ChatDetectsProtocolFault:
    "the client sees a bad chat.watch event and closes the connection (protocol fault)",
  SocketCloses: "the window's socket to the coach closes",
  AllSettled: "nothing is left to do",
};

export const DURING_REPLY_STEPS: Record<string, string> = {
  Initial: "the app starts, with or without a saved intervals.icu sign-in",
  AppStarts: "main hands the saved sign-in to the coach, and the window opens",
  ReplyStarts: "the coach starts a reply, also to a message that waited in the queue",
  ReplyEnds: "the reply ends",
  NetworkChanges: "the network goes up or down",
  AthleteSignsIn: "the athlete signs in to intervals.icu in Settings (writeCredential)",
  CoachRestarts: "the coach process ends and a new one starts with no key",
  SavedSignInMeetsNewCoach:
    "main hands the saved sign-in to the new coach process (reapplyCredentials)",
  MainTakesOverResult: "the new coach process is ready, and main takes over the result (onReady)",
  TryAfterReply: "the reply has ended, and the retry sends the sign-in again (5 s)",
  WaitLimitPasses: "10 minutes of busy-replying pass, and the slow schedule takes over",
  SlowTryWorks: "a try of the slow schedule works",
  TryDuringRestart: "a try fires before the new coach process is ready and fails",
  TryFindsNothing: "a try fires after the sign-in was removed and sends nothing",
  AthleteRetries: "the athlete presses Retry saved keys",
  AnotherPartSends: "a free coach sign-in sends every failed key again (repairVaultState)",
  WindowReadsAgain: "the window gets main's message and reads the state again",
  AthleteDisconnects: "the athlete confirms Disconnect in Settings",
  RefusedDisconnectIsSentAgain: "the retry sends the refused Disconnect again",
  AllSettled: "nothing is left to do",
};

export const RETIREMENT_STEPS: Record<string, string> = {
  Initial:
    "the app shows three synced rides: two in the window, one of them typed in on intervals.icu, and one older",
  AthleteDeletesRide: "the athlete deletes a ride on intervals.icu",
  AthleteUploadsAgain:
    "the athlete uploads the deleted ride's file again (a new id, the same bytes)",
  AthleteMovesRideOut: "the athlete moves a ride's date on intervals.icu to before the window",
  WindowAdvances: "days pass and a ride ages out of the window",
  AthleteWritesVerdict: "the athlete writes a verdict or a note on a ride in Activity review",
  SyncFetches:
    "a sync lists the window's activities (complete, a complete-looking list that leaves rides out, partial, or failed)",
  SyncImports:
    "the sync imports the listed rides and stores settings, wellness and streams (capture.ts)",
  SyncReconciles:
    "the sync asks intervals.icu about the rides the list left out, at most MaxChecks of them, retires the ones it answers not found for, stores the ones it answers with on their date, and reconciles the window (reconcileConfirmedWindow); the rides it did not ask about wait",
  CaptureFails: "a store step fails and the capture stops (ReferenceCaptureRunError persistence)",
  AuditLists:
    "an answer lists rides outside the window (the CLI history audit, runActivityAuditPages)",
  StoreRebuilds: "a later import or rename rebuilds the derived rows (runGlobalReplan)",
  AllSettled: "nothing is left to do",
};

export const KEPT_ASIDE_STEPS: Record<string, string> = {
  Initial: "the app starts with one ride, or with what an older version left for it",
  AthleteWritesNote: "the athlete writes a note on the ride in Activity review",
  AthleteClearsNote: "the athlete deletes the note, and an empty review stays",
  DownloadStarts: "the coach asks for the ride's file, intervals or streams",
  DownloadSaves: "the download ends and the coach saves its row (saveIfRideInApp)",
  VerdictStarts: "the coach starts the ride's verdict, at once or after the laps",
  VerdictStopsWaiting: "the wait for the laps ends (plan-calendar-review.ts spend)",
  VerdictEnds: "the model answers or fails (plan-calendar-review.ts finish)",
  RideLeaves:
    "a sync takes the ride out of the app and keeps its verdict and note aside (parkRide)",
  RideIsBackOrStays:
    "a sync or a rebuild ends with the ride in the app and lands what was kept aside (landingParkedReviews)",
  AllSettled: "nothing is left to do",
};

export interface ModelFacts {
  readonly module: string;
  readonly flags: readonly FlagFact[];
  readonly rules: readonly RuleFact[];
  readonly steps: Record<string, string>;
}

export const AFTER_DISCONNECT_RULES: readonly RuleFact[] = [
  {
    name: "StoppedDownloadRunsAgain",
    says: "A download that a Disconnect stopped runs again by itself when the Disconnect did not remove the key.",
    harm: "Intervals.icu stays connected, but new rides stay away until the next automatic sync, Sync now or a new start, and the older ones until Sync now or a new start.",
    breaksWhen: [
      {
        when: (f) => !f.DownloadsAgain,
        fixedWith: { DownloadsAgain: true },
        because: "a Disconnect that is refused or fails leaves the download stopped",
      },
      {
        when: (f) => !f.OlderDataFollows,
        fixedWith: { OlderDataFollows: true },
        because: "only the new rides arrive, and the older data that was stopped stays unfinished",
      },
    ],
    breakWith: [{ DownloadsAgain: false }, { OlderDataFollows: false }],
    witness: "WitnessBothDisconnectsStopped",
  },
  {
    name: "NoDownloadUsesARemovedKey",
    says: "After a Disconnect that removed the key, no download runs with it, also when an earlier Disconnect started one again.",
    harm: "The app keeps reading an intervals.icu account that the athlete disconnected.",
    breaksWhen: [
      {
        when: (f) => !f.ReadsKeyAtStart,
        fixedWith: { ReadsKeyAtStart: true },
        because: "a download takes the key from before the Disconnect",
      },
    ],
    breakWith: [{ DownloadsAgain: true, ReadsKeyAtStart: false }],
    witness: "WitnessRemovedAfterAFailure",
  },
  {
    name: "NoDownloadStartsAfterQuit",
    says: "No download starts again once the coach process was told to stop.",
    harm: "The app takes longer to quit, or a download writes while the store closes.",
    breaksWhen: [
      {
        when: (f) => !f.StopsAtQuit,
        fixedWith: { StopsAtQuit: true },
        because: "the download that starts again does not know that the coach process stops",
      },
    ],
    breakWith: [{ DownloadsAgain: true, StopsAtQuit: false }],
    witness: "WitnessQuitWithAStoppedDownload",
  },
];

export const AFTER_DISCONNECT_STEPS: Record<string, string> = {
  Initial: "intervals.icu is connected",
  SyncStarts: "a sync asks for its turn",
  LaneGrants: "the next in line gets its turn",
  DownloadLeaves: "the download ends",
  OlderDataAsks: "after the new rides, the unfinished older data asks for its turn",
  AthleteDisconnects: "the athlete presses Disconnect, which stops a running download",
  DisconnectEnds: "the Disconnect removes the key, is refused or fails",
  DisconnectLeaves: "the Disconnect gives its answer",
  CoachQuits: "the coach process is told to stop",
};

export const MODELS: readonly ModelFacts[] = [
  { module: "CoachConnection", flags: FLAGS, rules: RULES, steps: STEPS },
  {
    module: "SignInDuringReply",
    flags: DURING_REPLY_FLAGS,
    rules: DURING_REPLY_RULES,
    steps: DURING_REPLY_STEPS,
  },
  {
    module: "DownloadAfterDisconnect",
    flags: AFTER_DISCONNECT_FLAGS,
    rules: AFTER_DISCONNECT_RULES,
    steps: AFTER_DISCONNECT_STEPS,
  },
  {
    module: "RideRetirement",
    flags: RETIREMENT_FLAGS,
    rules: RETIREMENT_RULES,
    steps: RETIREMENT_STEPS,
  },
  {
    module: "KeptAsideReview",
    flags: KEPT_ASIDE_FLAGS,
    rules: KEPT_ASIDE_RULES,
    steps: KEPT_ASIDE_STEPS,
  },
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
  {
    file: CLIENT,
    needle: "pending.timer = setTimeout(",
    kind: "statement",
    models: "AnalysisTimesOut; TimeoutLatches",
  },
  {
    file: CLIENT,
    needle: "private timeOut(",
    kind: "block",
    models: "AnalysisTimesOut; TimeoutLatches",
  },
  { file: CLIENT, needle: "private latchTerminal(", kind: "block", models: "LatchTo" },
  { file: CLIENT, needle: "private readonly onSocketClose", kind: "block", models: "SocketCloses" },
  {
    file: TIMEOUTS,
    needle: '"plan.calendar":',
    kind: "statement",
    models: "AnalysisTimesOut (30 s)",
  },
  {
    file: TIMEOUTS,
    needle: "configureRuntime:",
    kind: "statement",
    models: "MainClientTimesOut (30 s)",
  },
  {
    file: PROVIDER,
    needle: "export function createDesktopCoachClientProvider(",
    kind: "block",
    models: "ProviderReconnects; LatchTo onTerminal",
  },
  {
    file: SYNC,
    needle: "export function createTrainingSyncCoordinator(",
    kind: "block",
    models:
      "AthletePressesSync; WindowSettlesRejectedSync; WindowStartsRefresh; WindowPublishesSyncResult; WindowRereadsSyncState; Shown; RereadOnOpen; SkippedIsFailure; QuietRereads",
  },
  {
    file: BOOT,
    needle: "refreshTrainingContext: async () =>",
    kind: "block",
    models: "WindowStartsRefresh (the Training and Plan refresh)",
  },
  {
    file: BOOT,
    needle: "refreshQuietly: () =>",
    kind: "statement",
    models: "AthleteConfirmsFtp (request({ quiet: true }))",
  },
  {
    file: REVIEW_WIRING,
    needle: "written: () => {",
    kind: "block",
    models: "AthleteConfirmsFtp (a quiet sync after the FTP write)",
  },
  {
    file: REVIEW_WIRING,
    needle: "export function startActivityReview(",
    kind: "block",
    models:
      "AthleteOpensAnalysis; AthleteChangesRide; CoachAnswersStaleAnalysis; AnalysisPassesSignal",
  },
  {
    file: RIDE_DETAIL,
    needle: "export function createRideDetailController(",
    kind: "block",
    models: "AthleteOpensAnalysis; AthleteChangesRide; CoachAnswersStaleAnalysis (generation drop)",
  },
  {
    file: CLIENT,
    needle: "private handleNotification(",
    kind: "block",
    models: "ChatDetectsProtocolFault (a chat.watch event fails its check)",
  },
  {
    file: CHAT_FEED,
    needle: "const follow = async (): Promise<void> =>",
    kind: "block",
    models: "AthleteSendsChat; ChatDetectsProtocolFault (the window's chat.watch)",
  },
  {
    file: HEALTH,
    needle: "follow(coordinator, focusTarget) {",
    kind: "block",
    models:
      "ProviderReconnects (a refresh after every sync result, on focus, and on the sign-in recheck timer); AthletePressesSync (the one sync that the window starts when a new sign-in replaced a refused one)",
  },
  {
    file: HEALTH,
    needle: "const refresh = async (): Promise<void> =>",
    kind: "block",
    models: "ProviderReconnects (getClient opens a fresh connection)",
  },
  {
    file: MANUAL_SYNC,
    needle: "export function toManualSyncViewState(",
    kind: "block",
    models: "Shown (what the sidebar says for each result)",
  },
  {
    file: TRAINING,
    needle: "const fetchState = (): Promise<void> =>",
    kind: "block",
    models: "TrainingRefreshLands; a failed refresh shows refresh-unavailable",
  },
  {
    file: TRAINING,
    needle: "const refreshState = (): Promise<void> =>",
    kind: "block",
    models: "TrainingRefreshLands (the refresh boot.ts starts)",
  },
  {
    file: OPERATIONS,
    needle: "const CLIENT_RUNTIME_CONFIGURATION_CALL_TIMEOUT_MS =",
    kind: "statement",
    models: "CoachDeadlinePasses before MainClientTimesOut",
  },
  {
    file: OPERATIONS,
    needle: "const MARGIN_BEFORE_CALLER_DETACHES_MS =",
    kind: "statement",
    models: "CoachDeadlinePasses (25 s)",
  },
  {
    file: OPERATIONS,
    needle: "export const RUNTIME_CONFIGURATION_DEADLINE_MS =",
    kind: "statement",
    models: "CoachDeadlinePasses (30 s less 5 s)",
  },
  { file: STORE_RUNTIME, needle: "runWindowAfter(", kind: "block", models: "LaneGrants (sync)" },
  {
    file: STORE_RUNTIME,
    needle: "private onCorrectedRideDays<T>(",
    kind: "block",
    models:
      "LaneGrants (the ride days are corrected in the window's own turn, before its work; a failure does not stop the window)",
  },
  {
    file: STORED_RIDE_DAY,
    needle: "export async function correctStoredRideDays(",
    kind: "block",
    models: "LaneGrants (one store transaction with no request, so the model has no step for it)",
  },
  {
    file: STORED_RIDE_DAY,
    needle: "const RIDES_LISTED_ON_ANOTHER_DAY =",
    kind: "statement",
    models: "LaneGrants (which ride days are corrected; the model has no ride day)",
  },
  {
    file: STORED_RIDE_DAY,
    needle: "function dayToStore(",
    kind: "block",
    models: "LaneGrants (the corrected day; the model has no ride day)",
  },
  {
    file: STORE_RUNTIME,
    needle: "runOutsideWindow<T>(",
    kind: "block",
    models: "LaneGrants (clear)",
  },
  {
    file: STORE_RUNTIME,
    needle: "private admit<T>(",
    kind: "block",
    models: "LaneGrants; CoachDeadlinePasses (no abort path)",
  },
  { file: STORE_RUNTIME, needle: "private enter(", kind: "block", models: "LaneGrants" },
  { file: STORE_RUNTIME, needle: "private leave(", kind: "block", models: "LaneGrants" },
  {
    file: STORE_RUNTIME,
    needle: "private async runScheduledWindow()",
    kind: "block",
    models: "SchedulerStartsWindow",
  },
  {
    file: OPERATIONS,
    needle: "sync(request: SyncRpcParams, onEvent)",
    kind: "block",
    models: "LaneGrants windowKey; CoachFinishesWindow",
  },
  {
    file: OPERATIONS,
    needle: "configureRuntime(\n      request: ConfigureRuntimeRpcParams,",
    kind: "block",
    models: "CoachAppliesClear; CoachDeadlinePasses",
  },
  {
    file: OPERATIONS,
    needle: "const downloadAgain = async (",
    kind: "block",
    models:
      "DownloadAfterDisconnect DisconnectLeaves (only with a key, never while the coach closes); DownloadLeaves (the new rides, then unfinished older data)",
  },
  {
    file: OPERATIONS,
    needle: "const resumeHistoryDownload = async (",
    kind: "block",
    models: "DownloadAfterDisconnect OlderDataAsks; LaneGrants (older data reads the key again)",
  },
  {
    file: STORE_RUNTIME,
    needle: "abortActiveWindow(",
    kind: "block",
    models: "DownloadAfterDisconnect AthleteDisconnects; LaneGrants (a pending Disconnect)",
  },
  {
    file: RPC_SERVER,
    needle: 'case "sync":',
    kind: "block",
    models: "orphan windows: the sync handler gets no detach signal",
  },
  {
    file: COMPOSITION,
    needle: "pendingOwnerClaim = await assertIntervalsOwner(",
    kind: "statement",
    models: "ApplyStoredSignIn (owner check needs the network)",
  },
  {
    file: COMPOSITION,
    needle: "const refuseWhileReplying =",
    kind: "statement",
    models:
      "AthleteDisconnects; AthleteRetriesSavedKeys; SignInDuringReply Answer (asked only while a reply runs, before the lane)",
  },
  {
    file: REFUSAL,
    needle: "export function refusalWhileReplying(",
    kind: "block",
    models:
      "AthleteDisconnects; SignInDuringReply Answer (a change is refused, a clear with no key has nothing to clear, the same key goes on)",
  },
  {
    file: COMPOSITION,
    needle: "const changesNothing =",
    kind: "statement",
    models: "CoachAppliesClear (a clear that queued before the reply and finds no key waits)",
  },
  {
    file: COMPOSITION,
    needle: 'changesNothing ? "wait" : "refuse"',
    kind: "statement",
    models: "ReplyRuns (a change is refused while a reply runs)",
  },
  {
    file: BUNDLE,
    needle: 'if (whileReplying === "refuse" && runningTurns > 0)',
    kind: "statement",
    models: "ReplyRuns (busy-replying: CoachAppliesClear, ApplyStoredSignIn)",
  },
  {
    file: RETRY,
    needle: "function failureOutcome(",
    kind: "block",
    models: "ApplyStoredSignIn; RetryFires; SignInDuringReply Answer, TriesAfterReply",
  },
  {
    file: RETRY,
    needle: "function firstPlan(",
    kind: "block",
    models: "ApplyStoredSignIn; SignInDuringReply FirstPlan",
  },
  {
    file: RETRY,
    needle: "function nextPlan(",
    kind: "block",
    models: "RetryFires; SignInDuringReply TryAfterReply, WaitLimitPasses, SlowTryWorks",
  },
  {
    file: RETRY,
    needle: "const fire = async (",
    kind: "block",
    models: "RetryFires; SignInDuringReply Try, TryFindsNothing; TellsWindow",
  },
  {
    file: RETRY,
    needle: "const follow = (",
    kind: "block",
    models: "SignInDuringReply ApprovalAfter, TryFindsNothing (no plan forgets the lost approval)",
  },
  {
    file: RETRY,
    needle: "const settle = (",
    kind: "block",
    models: "SignInDuringReply Try, AnotherPartSends; TellsWindow, TellsOfAnySend",
  },
  {
    file: RETRY,
    needle: "const withNewApproval = async <T>(",
    kind: "block",
    models: "SignInDuringReply CheckedAnswer; ChecksAgain",
  },
  {
    file: COMPOSITION,
    needle: "const verifyIntervalsCredential = async (",
    kind: "block",
    models: "SignInDuringReply CheckedAnswer (no approval for a key of another account)",
  },
  {
    file: FREE_COACH_FLOWS,
    needle: "const repairVaultState = async (",
    kind: "block",
    models: "SignInDuringReply AnotherPartSends",
  },
  {
    file: RETRY,
    needle: "const watch = async <T>(",
    kind: "block",
    models: "ApplyStoredSignIn; SignInDuringReply FirstPlan, ApprovalAfter (only intervals-icu)",
  },
  {
    file: RETRY,
    needle: "return {\n    observe:",
    kind: "block",
    models: "ApplyStoredSignIn; SignInDuringReply FirstPlan, Shown (waitsForReply)",
  },
  {
    file: SUCCESSOR,
    needle: "export function createSuccessorCredentialVault(",
    kind: "block",
    models: "SignInDuringReply SavedSignInMeetsNewCoach; WatchesRestartSend",
  },
  {
    file: SLOT_RULES,
    needle: "export function isSentAgainAfterReply(",
    kind: "block",
    models: "SignInDuringReply AthleteSignsIn (a refused sign-in stays saved)",
  },
  {
    file: WAITING_STATUS,
    needle: "export function shownRuntimeState(",
    kind: "block",
    models: "SignInDuringReply Shown",
  },
  {
    file: TRAINING_ROW,
    needle: "function trainingRowState(",
    kind: "block",
    models: "SignInDuringReply Shown",
  },
  {
    file: CATCH_UP,
    needle: "export function createCatchUpRead(",
    kind: "block",
    models: "SignInDuringReply WindowReadsAgain (a read at a busy moment is caught up)",
  },
  {
    file: BOOT,
    needle: "const disposeSignInSettled =",
    kind: "statement",
    models: "SignInDuringReply WindowReadsAgain; TellsWindow",
  },
  {
    file: LIFECYCLE,
    needle: "private async publishSuccessor(",
    kind: "block",
    models:
      "SignInDuringReply MainTakesOverResult, TryDuringRestart (ready and onReady in one step)",
  },
  {
    file: RUNTIME,
    needle: "reapplyStoredCredential(slot, value, storedCredentialSlots, verificationApproval) {",
    kind: "block",
    models: "ApplyStoredSignIn; SignInDuringReply CheckedAnswer",
  },
  {
    file: RUNTIME,
    needle: "async clearCredential(credential) {",
    kind: "block",
    models: "AthleteDisconnects; MainClientTimesOut",
  },
  {
    file: RUNTIME,
    needle: "const clearCredential = async (",
    kind: "block",
    models: "MainClientTimesOut (what counts as cleared, refused and an error)",
  },
  {
    file: RUNTIME,
    needle: "const saysThatItHasNoKey = async (",
    kind: "block",
    models: "MainClientTimesOut (the question after an error; here the coach still has a key)",
  },
  {
    file: VAULT,
    needle: "const replay = async (",
    kind: "block",
    models:
      "LaunchReappliesSignIn; AthleteRetriesSavedKeys; RetryFires (a pasted intervals.icu API key is marked retired and never applied)",
  },
  {
    file: VAULT,
    needle: "const reapplyConfigured = (",
    kind: "statement",
    models: "LaunchReappliesSignIn (every stored slot)",
  },
  {
    file: VAULT,
    needle: "const retryFailed = (",
    kind: "statement",
    models: "AthleteRetriesSavedKeys; RetryFires (failed slots only)",
  },
  {
    file: VAULT,
    needle: "if (shouldClearRuntime) {",
    kind: "block",
    models: "MainClientTimesOut; MainFinishesDisconnect; SignInDuringReply AthleteDisconnects",
  },
  {
    file: VAULT,
    needle: "if (beforeRemove !== undefined) {",
    kind: "block",
    models: "MainFinishesDisconnect (revoke before removal, removed-unrevoked offline)",
  },
  {
    file: MAIN,
    needle: "await freeCoach.prepareStartup(vault);",
    kind: "statement",
    models: "LaunchReappliesSignIn",
  },
  {
    file: FREE_COACH_WIRING,
    needle: "prepareStartup: (vault) =>",
    kind: "statement",
    models: "LaunchReappliesSignIn",
  },
  {
    file: STARTUP,
    needle: "export async function prepareFreeCoachStartup(",
    kind: "block",
    models: "LaunchReappliesSignIn (after an erased Free Coach key is removed)",
  },
  {
    file: MAIN,
    needle: "reapplyCredential(slot, value, ",
    kind: "block",
    models: "ApplyStoredSignIn; TransientRetry; SignInDuringReply AppStarts, Try",
  },
  {
    file: MAIN,
    needle: "applyCredential(slot, value, selection",
    kind: "block",
    models: "SignInDuringReply AthleteSignsIn; WatchesNewSend",
  },
  {
    file: MAIN,
    needle: "clearCredential: (slot) =>",
    kind: "statement",
    models: "AthleteDisconnects; TriesDisconnectAgain",
  },
  {
    file: MAIN,
    needle: "const onReadyCoach = async <T>(",
    kind: "block",
    models: "ApplyStoredSignIn; SignInDuringReply TryDuringRestart (throws unless ready)",
  },
  {
    file: MAIN,
    needle: "const reapplyCredentials = async (",
    kind: "block",
    models: "SignInDuringReply SavedSignInMeetsNewCoach",
  },
  {
    file: MAIN,
    needle: "onReady({ previous, current }) {",
    kind: "block",
    models: "SignInDuringReply MainTakesOverResult; TellsWindow",
  },
  {
    file: CAPTURE_SOURCE,
    needle: "activity_inventory: inventoryActivityWindow(",
    kind: "statement",
    models: "SyncFetches (the inventory of the window's one activities request)",
  },
  {
    file: INVENTORY,
    needle: "export function inventoryActivityWindow(",
    kind: "block",
    models: "SyncFetches (complete or partial); CompleteFetchOnly",
  },
  {
    file: CAPTURE,
    needle: "await node.importBatchWithReport(",
    kind: "statement",
    models: "SyncImports; ImportBeforeReconcile",
  },
  {
    file: CAPTURE,
    needle: "if (batch.activity_inventory.complete) {",
    kind: "block",
    models:
      "SyncReconciles (after the import and the store transaction); ReconcilesWindow; CompleteFetchOnly; ImportBeforeReconcile",
  },
  {
    file: STORE_RUNTIME,
    needle: "private logUpstreamWindow(",
    kind: "block",
    models:
      "SyncReconciles (a failed reconcile, deferred checks, unclear answers and rides that did not land are logged)",
  },
  {
    file: CONFIRMED,
    needle: "export const MAX_ACTIVITY_CHECKS =",
    kind: "statement",
    models: "SyncReconciles (MaxChecks); CapsChecks",
  },
  {
    file: CONFIRMED,
    needle: "export function activityChecks(",
    kind: "block",
    models: "SyncReconciles (checked and deferred); CapsChecks",
  },
  {
    file: CONFIRMED,
    needle: "async function landPresentRides(",
    kind: "block",
    models:
      "SyncReconciles (a ride intervals.icu answers with lands on its date, or stays: landed)",
  },
  {
    file: CONFIRMED,
    needle: "export async function reconcileConfirmedWindow(",
    kind: "block",
    models:
      "SyncReconciles (list the missing rides, ask about the checked ones, import the rides intervals.icu answers with, reconcile with the ids answered not found; a throw is caught and retires nothing); ConfirmsMissing; CapsChecks",
  },
  {
    file: PRESENCE,
    needle: "export function isActivityNotFound(",
    kind: "block",
    models: "SyncReconciles (the not-found answer: status 404, JSON, the same id); ConfirmsMissing",
  },
  {
    file: PRESENCE,
    needle: "async function check(",
    kind: "block",
    models: "SyncReconciles (one GET per ride; deleted, present or unclear); ConfirmsMissing",
  },
  {
    file: PRESENCE,
    needle: "async function confirmActivities(",
    kind: "block",
    models:
      "SyncReconciles (asking skips a ride after most failures and stops after a rate limit, a request error or the budget, keeping the analytics curves' requests: errs)",
  },
  {
    file: PRESENCE,
    needle: "async function land(",
    kind: "block",
    models:
      "SyncReconciles (a ride intervals.icu answers with lands on its date, or stays: landed)",
  },
  {
    file: REPLAN,
    needle: "export async function missingFromUpstreamList(",
    kind: "block",
    models: "SyncReconciles (missing: the stored rides in the window the list left out)",
  },
  {
    file: RETIREMENT,
    needle: "export function missingFromList(",
    kind: "block",
    models: "SyncReconciles (missing and scope); WindowBounded",
  },
  {
    file: RETIREMENT,
    needle: "export function planRetirement(",
    kind: "block",
    models:
      "SyncReconciles and SyncImports (retire the missing rides answered not found, and restore); WindowBounded; ConfirmsMissing; ImportRestoresRetired",
  },
  {
    file: RETIREMENT,
    needle: "export async function writeRetirementInTransaction(",
    kind: "block",
    models: "SyncReconciles; SyncImports and AuditLists (restore); ImportRestoresRetired",
  },
  {
    file: RETIREMENT,
    needle: "export function answeredExternalIds(",
    kind: "block",
    models: "SyncImports and AuditLists (the ids an import answers for); ImportRestoresRetired",
  },
  {
    file: RETIREMENT,
    needle: "export async function readSessionCandidates(",
    kind: "block",
    models: "Settled (which rides each session holds before and after a rebuild); SettlesReviews",
  },
  {
    file: RETIREMENT,
    needle: "export async function settleRideStateInTransaction(",
    kind: "block",
    models:
      "Settled; SettlesReviews; ParksReviews; RideLeaves; RideIsBackOrStays; RowsWithoutTextHoldPlace; TextHoldsPlace",
  },
  {
    file: STORED_RIDE_DAY,
    needle: "export async function moveMatchesToRideDaysInTransaction(",
    kind: "block",
    models:
      "Settled (writes only workout matches, at the end of the transaction; the model has none)",
  },
  {
    file: STORED_RIDE_DAY,
    needle: "const DAY_OF_RIDE =",
    kind: "statement",
    models: "Settled (the day a workout match gets; the model has none)",
  },
  {
    file: RETIREMENT,
    needle: "async function readReviewsWithText(",
    kind: "block",
    models: "RideIsBackOrStays (what counts as a text); TextHoldsPlace",
  },
  {
    file: RETIREMENT,
    needle: "function rideTarget(",
    kind: "block",
    models: "Settled (where a ride's verdict and note go); SettlesReviews; ParksReviews",
  },
  {
    file: RETIREMENT,
    needle: "async function parkRide(",
    kind: "block",
    models: "Settled (note parked); ParksReviews; RideLeaves",
  },
  {
    file: RETIREMENT,
    needle: "async function readParkedReviews(",
    kind: "block",
    models: "Settled (a parked note shows again); ParksReviews",
  },
  {
    file: RETIREMENT,
    needle: "function landingParkedReviews(",
    kind: "block",
    models:
      "Settled (a parked note shows again only on a key where no other ride keeps or claims a verdict or note; the model has no keys, so this is covered by tests); ParksReviews; RideIsBackOrStays; TextHoldsPlace; LandsNewest",
  },
  {
    file: RETIREMENT,
    needle: "async function moveRows(",
    kind: "block",
    models: "Settled (a verdict, note and plan match move with their ride); SettlesReviews",
  },
  {
    file: RETIREMENT,
    needle: "export async function holdsRideState(",
    kind: "block",
    models:
      "Settled (imports settle when any review, read, match or parked note exists); SettlesReviews",
  },
  {
    file: RETIREMENT,
    needle: "const RIDE_REVIEW_TABLES =",
    kind: "statement",
    models: "SettlesReviews (the rows that follow a kept ride)",
  },
  {
    file: RETIREMENT,
    needle: "const RIDE_READ_TABLES =",
    kind: "statement",
    models: "SettlesReviews (the reads a re-keyed ride takes again)",
  },
  {
    file: REPLAN,
    needle: "async function runGlobalReplan(",
    kind: "block",
    models:
      "SyncReconciles; SyncImports (restore); StoreRebuilds; ReplanHonoursRetirement; ImportRestoresRetired; SettlesReviews",
  },
  {
    file: SETTLED,
    needle: "export async function importArtifactsSettlingRides(",
    kind: "block",
    models:
      "SyncImports and AuditLists (an import settles its reviews); SettlesReviews; ReplanHonoursRetirement",
  },
  {
    file: IMPORT_FILES,
    needle: "const importWith = async (",
    kind: "block",
    models:
      "SyncImports and AuditLists (an import that carries a retired id or a retired file's bytes takes the full rebuild); ReplanHonoursRetirement; ImportRestoresRetired",
  },
  {
    file: IMPORT_FILES,
    needle: "async function bringsRetiredFile(",
    kind: "block",
    models: "StoreRebuilds (a file with a retired file's bytes); ReplanHonoursRetirement",
  },
  {
    file: RIDE_IN_APP,
    needle: "export async function rideInApp(",
    kind: "block",
    models: "VerdictStopsWaiting; VerdictChecksRide",
  },
  {
    file: RIDE_IN_APP,
    needle: "export async function saveIfRideInApp(",
    kind: "block",
    models: "DownloadSaves; DownloadChecksRide",
  },
  ...RIDE_SAVES.map(({ file, needle }) => ({
    file,
    needle,
    kind: "block" as const,
    models: "DownloadStarts; DownloadSaves; DownloadChecksRide",
  })),
  {
    file: REVIEW,
    needle: "const spend = (",
    kind: "block",
    models: "VerdictStopsWaiting; VerdictChecksRide",
  },
  {
    file: REVIEW,
    needle: "const finish = async (",
    kind: "block",
    models: "VerdictEnds (a verdict is saved only over the row its own job started)",
  },
];
