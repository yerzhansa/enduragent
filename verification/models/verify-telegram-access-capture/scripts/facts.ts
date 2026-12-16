// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Telegram access control, allowlist resolution, two-phase access fence,
// PID lockfile, operator capture, and setup.ts secret commit/cleanup.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "allowlist-store" | "operator-capture";

export type AllowlistStoreFlag =
  | "LockEnoentTriggersUnlink"
  | "LockStaleUnlinkChecksOwner"
  | "CliAllowlistUsesConfigDataDir"
  | "SetupCaptureUsesConfigDataDir"
  | "FenceMarksUncertainAfterWrite"
  | "ExternalRecoveryClearsInMemoryFence"
  | "RecoveryToleratesCorruptAndFenced"
  | "BufferedTurnRechecksBeforeExec"
  | "InFlightTurnRechecksBeforeReply"
  | "RemoveSenderSkipsWriteWhenNoFile"
  | "RemoveSenderGuardsOptionalAddedAt"
  | "AuthMiddlewareCatchesAndFailsClosed"
  | "AccessFenceReturnsBeforeEnv";

export type OperatorCaptureFlag =
  | "CaptureAwaitsBotStopCleanly"
  | "CapturePrintsCodeAfterDropPending"
  | "SetupClearsCreatedAfterCommit"
  | "SetupCleansUpOnDeclineOverwrite";

export type FlagName = AllowlistStoreFlag | OperatorCaptureFlag;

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
  // Known open finding on origin/main (documented, not hidden). Omitting `finding`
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

export const ALLOWED_SENDERS = "packages/core/src/channels/allowed-senders.ts";
export const ALLOWED_SENDERS_FILES = "packages/core/src/channels/allowed-senders-files.ts";
export const TELEGRAM_ACCESS = "packages/core/src/channels/telegram-access.ts";
export const OPERATOR_CAPTURE = "packages/core/src/channels/operator-capture.ts";
export const RUN_BINARY = "packages/core/src/run-binary.ts";
export const SETUP = "packages/core/src/setup.ts";
export const CONFIG = "packages/core/src/config.ts";
export const TELEGRAM = "packages/core/src/channels/telegram.ts";

// The CLI and setup resolve their allowlist directory the way loadConfig resolves the
// running bot's dataDir: data_dir from config.yaml when set, else CONFIG_DIR.
function configuredDataDirMatchesRuntime(s: Source): boolean {
  const helper = s.code(s.block(CONFIG, "export function configuredDataDir("));
  const loadConfig = s.code(s.block(CONFIG, "export function loadConfigFromYaml("));
  return (
    /\btypeof\s+yaml\.data_dir\s*===\s*"string"\s*\?\s*yaml\.data_dir\s*:\s*CONFIG_DIR\b/.test(
      helper,
    ) && /\bdataDir\s*:\s*Object\.hasOwn\s*\(\s*yaml\s*,\s*"data_dir"\s*\)/.test(loadConfig)
  );
}

const TURN_AUTH_RECHECK_RE =
  /\b(?:host\.access\.(?!middleware\b)\w+|host\.authorization\.\w+|loadAllowedSenders|evaluateAccess|isAllowed|isSenderAllowed|checkAccess)\s*\(/;

export const MODELS: readonly ModelSpec[] = [
  {
    name: "allowlist-store",
    dir: "allowlist-store",
    module: "AllowlistStoreSafety",
    flags: [
      {
        name: "LockEnoentTriggersUnlink",
        says: "a lock claim that vanished before inspection leads acquireLockfile to unlink lockPath instead of retrying the link",
        read: (s) => {
          const inspect = s.code(s.block(ALLOWED_SENDERS, "function inspectLockClaim("));
          const acquire = s.code(s.block(ALLOWED_SENDERS, "function acquireLockfile("));
          const posixMissingIsMissing =
            /code\s*===\s*"ENOENT"\s*\?\s*\{\s*state:\s*"missing"\s*\}/.test(inspect);
          const winMissingIsMissing =
            /\bif\s*\(\s*content\s*===\s*null\s*\)\s*return\s*\{\s*state:\s*"missing"\s*\}/.test(
              inspect,
            );
          const missingRetriesLink =
            /\bif\s*\(\s*holder\.state\s*===\s*"missing"\s*\)\s*continue\b/.test(acquire);
          const acquireUnlinksLock = /\bunlinkSync\s*\(\s*lockPath\s*\)/.test(acquire);
          return !(
            posixMissingIsMissing &&
            winMissingIsMissing &&
            missingRetriesLink &&
            !acquireUnlinksLock
          );
        },
      },
      {
        name: "LockStaleUnlinkChecksOwner",
        says: "only the process holding the exclusive reclaim claim named after the exact stale lock content, published whole by linking a written temp, unlinks lockPath after re-reading that content",
        read: (s) => {
          const acquire = s.code(s.block(ALLOWED_SENDERS, "function acquireLockfile("));
          const reclaim = s.code(s.block(ALLOWED_SENDERS, "function reclaimStaleLockfile("));
          const claim = s.code(s.block(ALLOWED_SENDERS, "function writeExclusiveClaim("));
          const writeIdx = claim.search(/\bwriteClaimFile\s*\(\s*tempPath\s*,/);
          const linkIdx = claim.search(/\blinkSync\s*\(\s*tempPath\s*,\s*path\s*\)/);
          const claimIsExclusive =
            writeIdx !== -1 &&
            linkIdx > writeIdx &&
            /"EEXIST"\s*\)\s*return\s+false\b/.test(claim) &&
            !/\b(?:openSync|writeFileSync)\s*\(\s*path\b/.test(claim);
          const claimNamedByContent =
            /\blet\s+target\s*=\s*stale\b/.test(reclaim) &&
            /\.update\s*\(\s*target\s*\)/.test(reclaim);
          const claimIdx = reclaim.search(/\bif\s*\(\s*!writeExclusiveClaim\s*\(\s*claimPath\b/);
          const recheckIdx = reclaim.search(/\.content\s*===\s*stale\b/);
          const unlinkIdx = reclaim.search(/\bunlinkSync\s*\(\s*lockPath\s*\)/);
          return (
            /\breclaimStaleLockfile\s*\(/.test(acquire) &&
            !/\bunlinkSync\s*\(\s*lockPath\s*\)/.test(acquire) &&
            claimIsExclusive &&
            claimNamedByContent &&
            claimIdx !== -1 &&
            recheckIdx > claimIdx &&
            unlinkIdx > recheckIdx
          );
        },
      },
      {
        name: "CliAllowlistUsesConfigDataDir",
        says: "runAllowlistCommand resolves configuredDataDir() and points every allowlist read and write at it",
        read: (s) => {
          const body = s.code(s.block(RUN_BINARY, "async function runAllowlistCommand("));
          return (
            /\bconst\s+dataDir\s*=\s*configuredDataDir\s*\(\s*\)/.test(body) &&
            !/\bCONFIG_DIR\b/.test(body) &&
            /\bloadAllowedSenders\s*\(\s*dataDir\s*\)/.test(body) &&
            /\bfn\s*\(\s*dataDir\s*,/.test(body) &&
            /\blistSenders\s*\(\s*dataDir\s*\)/.test(body) &&
            configuredDataDirMatchesRuntime(s)
          );
        },
      },
      {
        name: "SetupCaptureUsesConfigDataDir",
        says: "setup.ts runOperatorCaptureStep resolves configuredDataDir() for both the existing-allowlist read and the capture",
        read: (s) => {
          const body = s.code(s.block(SETUP, "async function runOperatorCaptureStep("));
          return (
            /\bconst\s+dataDir\s*=\s*configuredDataDir\s*\(\s*\)/.test(body) &&
            !/\bCONFIG_DIR\b/.test(body) &&
            /\bloadAllowedSenders\s*\(\s*dataDir\s*\)/.test(body) &&
            /\bcaptureAndPersistOperator\s*\(\s*\{[^}]*\bdataDir\s*[,}]/.test(body) &&
            configuredDataDirMatchesRuntime(s)
          );
        },
      },
      {
        name: "FenceMarksUncertainAfterWrite",
        says: "publishAccessFenceLocked marks the in-memory fence uncertain, and only after writeFileDurably wrote the marker",
        read: (s) => {
          const body = s.code(s.block(ALLOWED_SENDERS, "function publishAccessFenceLocked("));
          const markIdx = body.search(
            /\b(?:uncertainAccessFences\.(?:add|set)|markAccessFenceUncertain)\s*\(/,
          );
          const writeIdx = body.search(/\bwriteFileDurably\s*\(/);
          return writeIdx !== -1 && markIdx > writeIdx;
        },
      },
      {
        name: "ExternalRecoveryClearsInMemoryFence",
        says: "accessFenceActive clears this process's uncertain fence once the marker is gone and the allowlist it left behind was replaced",
        read: (s) => {
          const fenceFn = s.code(s.block(ALLOWED_SENDERS, "function accessFenceActive("));
          const markerIdx = fenceFn.lastIndexOf("pathExistsOrIsUninspectable(markerPath)");
          const compareIdx = fenceFn.search(/\bsameAllowedSendersFileIdentity\s*\(/);
          const clearIdx = fenceFn.search(/\buncertainAccessFences\.delete\s*\(/);
          return markerIdx !== -1 && compareIdx > markerIdx && clearIdx > compareIdx;
        },
      },
      {
        name: "RecoveryToleratesCorruptAndFenced",
        says: "resetDesktopAllowedSenders, bindDesktopTelegramAccess and fence recovery read through loadAllowedSendersForRecovery, which treats a corrupt file as absent, and addSender recovers a pending fence",
        read: (s) => {
          const resetFn = s.code(
            s.block(ALLOWED_SENDERS, "export function resetDesktopAllowedSenders("),
          );
          const bindFn = s.code(
            s.block(ALLOWED_SENDERS, "export function bindDesktopTelegramAccess("),
          );
          const mutateFn = s.code(s.block(ALLOWED_SENDERS, "function mutateAllowedSenders<"));
          const addFn = s.code(s.block(ALLOWED_SENDERS, "export function addSender("));
          const loader = s.code(
            s.block(ALLOWED_SENDERS, "function loadAllowedSendersForRecovery("),
          );
          const loaderToleratesCorrupt =
            /\btry\s*\{\s*return\s+loadFromFile\s*\(/.test(loader) &&
            /\bcategory\s*===\s*"corruption"\s*\)\s*\{?\s*return\s+null\b/.test(loader);
          const readsForRecovery = (body: string) =>
            /\bloadAllowedSendersForRecovery\s*\(/.test(body) && !/\bloadFromFile\s*\(/.test(body);
          const mutateRecoversThroughLoader =
            /\brecoveryState\s*\(\s*loadAllowedSendersForRecovery\s*\(/.test(mutateFn);
          const addCanRecoverFence =
            /\bmutateAllowedSenders\s*\([\s\S]*,\s*true\s*,\s*options\s*,?\s*\)\s*;?\s*\}\s*$/.test(
              addFn,
            ) && !/\bsaveAllowedSenders\s*\(/.test(addFn);
          return (
            loaderToleratesCorrupt &&
            readsForRecovery(resetFn) &&
            readsForRecovery(bindFn) &&
            mutateRecoversThroughLoader &&
            addCanRecoverFence
          );
        },
      },
      {
        name: "BufferedTurnRechecksBeforeExec",
        says: "flushBufferedChat or runTurn (before engine.chat) re-checks sender allowlist",
        read: (s) => {
          const flush = s.code(s.block(TELEGRAM, "function flushBufferedChat("));
          const runTurn = s.code(s.block(TELEGRAM, "function runTurn("));
          const engineIdx = runTurn.search(/\bengine\.chat\s*\(/);
          const beforeEngine = engineIdx === -1 ? runTurn : runTurn.slice(0, engineIdx);
          return TURN_AUTH_RECHECK_RE.test(flush) || TURN_AUTH_RECHECK_RE.test(beforeEngine);
        },
      },
      {
        name: "InFlightTurnRechecksBeforeReply",
        says: "runTurn re-checks sender allowlist after engine.chat on both the error-reply path and the sendLongMessage path",
        read: (s) => {
          const runTurn = s.code(s.block(TELEGRAM, "function runTurn("));
          const engineIdx = runTurn.search(/\bengine\.chat\s*\(/);
          const sendIdx = runTurn.search(/\bsendLongMessage\s*\(/);
          if (engineIdx === -1 || sendIdx === -1 || sendIdx <= engineIdx) return false;
          const between = runTurn.slice(engineIdx, sendIdx);
          // Each delivery path needs its own re-check: one path's check must not hide a missing one.
          const errorReplyIdx = between.search(/\bctx\.reply\s*\(/);
          const errorPathRechecks =
            errorReplyIdx === -1 ||
            TURN_AUTH_RECHECK_RE.test(
              between.slice(between.lastIndexOf("catch", errorReplyIdx), errorReplyIdx),
            );
          const finallyIdx = between.lastIndexOf("finally");
          const successPath = between.slice(Math.max(finallyIdx, errorReplyIdx, 0));
          return errorPathRechecks && TURN_AUTH_RECHECK_RE.test(successPath);
        },
      },
      {
        name: "RemoveSenderSkipsWriteWhenNoFile",
        says: "removeSender returns the absent state unchanged and mutateAllowedSenders writes nothing for an unchanged or null result",
        read: (s) => {
          const body = s.code(s.block(ALLOWED_SENDERS, "export function removeSender("));
          const mutateFn = s.code(s.block(ALLOWED_SENDERS, "function mutateAllowedSenders<"));
          return (
            /\bif\s*\(\s*!current\b[^\n{;]*\)\s*return\s+current\s*;/.test(body) &&
            !/\bdefaultPairingState\s*\(/.test(body) &&
            /\bif\s*\(\s*next\s*===\s*current\s*\|\|\s*next\s*===\s*null\s*\)\s*return\s+next\s*;/.test(
              mutateFn,
            )
          );
        },
      },
      {
        name: "RemoveSenderGuardsOptionalAddedAt",
        says: "removeSender guards optional current.addedAt with ?? {} before destructuring",
        read: (s) => {
          const body = s.code(s.block(ALLOWED_SENDERS, "export function removeSender("));
          return (
            /=\s*current\.addedAt\s*\?\?\s*\{\s*\}\s*;/.test(body) &&
            !/=\s*current\.addedAt\s*;/.test(body)
          );
        },
      },
      {
        name: "AuthMiddlewareCatchesAndFailsClosed",
        says: "createAuthMiddleware catches load/eval errors, returns without next(), and guards next() with granted",
        read: (s) => {
          const body = s.code(s.block(TELEGRAM_ACCESS, "export function createAuthMiddleware("));
          const tryStart = body.search(/\btry\s*\{/);
          const catchStart = body.search(/\}\s*catch\s*(?:\([^)]*\))?\s*\{/);
          if (tryStart === -1 || catchStart === -1 || catchStart <= tryStart) return false;
          const tryBody = body.slice(tryStart, catchStart);
          const catchBrace = body.indexOf("{", catchStart);
          let depth = 0;
          let catchEnd = -1;
          for (let i = catchBrace; i < body.length; i += 1) {
            if (body[i] === "{") depth += 1;
            else if (body[i] === "}") {
              depth -= 1;
              if (depth === 0) {
                catchEnd = i;
                break;
              }
            }
          }
          if (catchEnd === -1) return false;
          const catchBody = body.slice(catchBrace + 1, catchEnd);
          const afterCatch = body.slice(catchEnd + 1);
          return (
            /\blet\s+granted\s*=\s*false\b/.test(body) &&
            /\bloadAllowedSenders\b/.test(tryBody) &&
            /\bevaluateAccess\s*\(/.test(tryBody) &&
            /\breturn\s*;/.test(catchBody) &&
            !/\bnext\s*\(/.test(catchBody) &&
            /\bif\s*\(\s*granted\s*\)\s*(?:await\s+)?next\s*\(\s*\)/.test(afterCatch)
          );
        },
      },
      {
        name: "AccessFenceReturnsBeforeEnv",
        says: "loadAllowedSendersWithSource returns defaultPairingState() on accessFenceActive before env operator or open policy",
        read: (s) => {
          const body = s.code(
            s.block(ALLOWED_SENDERS, "export function loadAllowedSendersWithSource("),
          );
          const fenceGuard =
            /\bif\s*\(\s*accessFenceActive\s*\([^)]*\)\s*\)\s*\{\s*return\s*\{\s*state:\s*defaultPairingState\s*\(\s*\)/.exec(
              body,
            );
          const envIdx = body.search(/\bloadFromEnv\s*\(/);
          const openIdx = body.search(/process\.env\[DM_POLICY_ENV\]\s*===\s*"open"/);
          return (
            fenceGuard !== null &&
            envIdx !== -1 &&
            openIdx !== -1 &&
            fenceGuard.index < envIdx &&
            fenceGuard.index < openIdx
          );
        },
      },
    ],
    rules: [
      {
        name: "LockfileGuaranteesMutualExclusion",
        says: "Two concurrent processes never enter withAllowedSendersLock's critical section simultaneously.",
        harm: "Concurrent allowlist mutations (CLI, desktop, capture) destroy each other's live lockfile and corrupt or drop revocations.",
        breaksWhen: [
          {
            when: (f) => f.LockEnoentTriggersUnlink,
            fixedWith: { LockEnoentTriggersUnlink: false },
            because:
              "lockfileIsStale treats ENOENT as stale and acquireLockfile blindly calls unlinkSync(lockPath), destroying a newly acquired live lock",
          },
          {
            when: (f) => !f.LockStaleUnlinkChecksOwner,
            fixedWith: { LockStaleUnlinkChecksOwner: true },
            because:
              "acquireLockfile unlinks lockPath without verifying stale lock ownership atomically, allowing a second reclaimer to delete a live lock",
          },
        ],
        breakWith: [
          { LockEnoentTriggersUnlink: true, LockStaleUnlinkChecksOwner: true },
          { LockEnoentTriggersUnlink: false, LockStaleUnlinkChecksOwner: false },
        ],
        witness: "WitnessLockContentionReclaim",
      },
      {
        name: "CliAndRuntimeShareAllowlistDir",
        says: "CLI add-sender/remove-sender/list-senders and setup operator capture target the same config.dataDir that the running Telegram bot reads.",
        harm: "When config.yaml sets a custom data_dir, CLI remove-sender writes to CONFIG_DIR and prints success while the running bot still serves the revoked sender.",
        breaksWhen: [
          {
            when: (f) => !f.CliAllowlistUsesConfigDataDir,
            fixedWith: { CliAllowlistUsesConfigDataDir: true },
            because:
              "run-binary.ts runAllowlistCommand hardcodes CONFIG_DIR instead of resolving config.dataDir",
          },
          {
            when: (f) => !f.SetupCaptureUsesConfigDataDir,
            fixedWith: { SetupCaptureUsesConfigDataDir: true },
            because:
              "setup.ts runOperatorCaptureStep hardcodes CONFIG_DIR instead of resolving config.dataDir",
          },
        ],
        breakWith: [
          { CliAllowlistUsesConfigDataDir: false, SetupCaptureUsesConfigDataDir: true },
          { CliAllowlistUsesConfigDataDir: true, SetupCaptureUsesConfigDataDir: false },
        ],
        witness: "WitnessCliOrSetupMutates",
      },
      {
        name: "FenceOnlyActivatesAfterDurableWriteAndRecovers",
        says: "Pre-write failures never poison uncertainAccessFences, external recovery clears the in-memory fence, and reset/recovery works on corrupt or fenced state.",
        harm: "A transient write error permanently locks out all Telegram senders in memory; external recovery fails to unblock a running bot; corrupt or fenced stores cannot be reset or recovered from CLI.",
        breaksWhen: [
          {
            when: (f) => !f.FenceMarksUncertainAfterWrite,
            fixedWith: { FenceMarksUncertainAfterWrite: true },
            because:
              "publishAccessFenceLocked adds dataDir to uncertainAccessFences before writeFileDurably succeeds",
          },
          {
            when: (f) => !f.ExternalRecoveryClearsInMemoryFence,
            fixedWith: { ExternalRecoveryClearsInMemoryFence: true },
            because:
              "accessFenceActive never clears uncertainAccessFences after an external process recovers .telegram-access-reset",
          },
          {
            when: (f) => !f.RecoveryToleratesCorruptAndFenced,
            fixedWith: { RecoveryToleratesCorruptAndFenced: true },
            because:
              "resetDesktopAllowedSenders/bindDesktopTelegramAccess fail on corrupt loadFromFile and CLI addSender refuses to recover a pending fence",
          },
        ],
        breakWith: [
          {
            FenceMarksUncertainAfterWrite: false,
            ExternalRecoveryClearsInMemoryFence: true,
            RecoveryToleratesCorruptAndFenced: true,
          },
          {
            FenceMarksUncertainAfterWrite: true,
            ExternalRecoveryClearsInMemoryFence: false,
            RecoveryToleratesCorruptAndFenced: true,
          },
          {
            FenceMarksUncertainAfterWrite: true,
            ExternalRecoveryClearsInMemoryFence: true,
            RecoveryToleratesCorruptAndFenced: false,
          },
        ],
        witness: "WitnessFenceExercised",
      },
      {
        name: "RevokedSenderReceivesNoBufferedTurn",
        says: "Once a sender is removed from the allowlist, no previously buffered or in-flight turn executes engine.chat or delivers replies to the revoked sender.",
        harm: "A revoked sender's buffered message still invokes the LLM and receives private coaching replies after revocation.",
        breaksWhen: [
          {
            when: (f) => !f.BufferedTurnRechecksBeforeExec,
            fixedWith: { BufferedTurnRechecksBeforeExec: true },
            because:
              "telegram.ts flushBufferedChat/runTurn invokes engine.chat without re-checking sender authorization",
          },
          {
            when: (f) => !f.InFlightTurnRechecksBeforeReply,
            fixedWith: { InFlightTurnRechecksBeforeReply: true },
            because:
              "telegram.ts runTurn delivers sendLongMessage/reply without re-checking sender authorization after engine.chat resolves",
          },
        ],
        breakWith: [
          { BufferedTurnRechecksBeforeExec: false, InFlightTurnRechecksBeforeReply: true },
          { BufferedTurnRechecksBeforeExec: true, InFlightTurnRechecksBeforeReply: false },
        ],
        witness: "WitnessTurnRunsAfterBuffer",
      },
      {
        name: "RemoveSenderNeverLocksOutEnvOperator",
        says: "Running remove-sender with no allowed-senders.json does not write an empty pairing file overriding CYCLING_COACH_OPERATOR_ID, and files omitting optional addedAt do not throw.",
        harm: "Running remove-sender on an env-configured deployment silently locks out the operator, and removing a sender from a hand-edited file without addedAt crashes with TypeError.",
        breaksWhen: [
          {
            when: (f) => !f.RemoveSenderSkipsWriteWhenNoFile,
            fixedWith: { RemoveSenderSkipsWriteWhenNoFile: true },
            because:
              "allowed-senders.ts removeSender returns defaultPairingState() when !current, committing an empty pairing file that overrides CYCLING_COACH_OPERATOR_ID",
          },
          {
            when: (f) => !f.RemoveSenderGuardsOptionalAddedAt,
            fixedWith: { RemoveSenderGuardsOptionalAddedAt: true },
            because:
              "allowed-senders.ts removeSender destructures current.addedAt without ?? {} even though validateSchema marks addedAt optional",
          },
        ],
        breakWith: [
          { RemoveSenderSkipsWriteWhenNoFile: false, RemoveSenderGuardsOptionalAddedAt: true },
          { RemoveSenderSkipsWriteWhenNoFile: true, RemoveSenderGuardsOptionalAddedAt: false },
        ],
        witness: "WitnessRemoveSenderExercised",
      },
      {
        name: "AuthMiddlewareFailsClosed",
        says: "If loading the allowlist or evaluating access throws inside createAuthMiddleware, the update is dropped and next() is never invoked.",
        harm: "A storage or parsing error during authentication would fail open and expose coach commands to unauthorized Telegram users.",
        breaksWhen: [
          {
            when: (f) => !f.AuthMiddlewareCatchesAndFailsClosed,
            fixedWith: { AuthMiddlewareCatchesAndFailsClosed: true },
            because:
              "telegram-access.ts createAuthMiddleware no longer wraps load/eval in a fail-closed try/catch guarding next()",
          },
        ],
        breakWith: [{ AuthMiddlewareCatchesAndFailsClosed: false }],
        witness: "WitnessAuthThrowHandled",
      },
      {
        name: "AccessFenceBeatsEnvOpenPolicy",
        says: "While an access fence is active, loadAllowedSendersWithSource returns empty pairing state even if CYCLING_COACH_DM_POLICY=open or CYCLING_COACH_OPERATOR_ID is set.",
        harm: "Environment variables would bypass an active .telegram-access-reset fence and grant access during or after an uncertain access reset.",
        breaksWhen: [
          {
            when: (f) => !f.AccessFenceReturnsBeforeEnv,
            fixedWith: { AccessFenceReturnsBeforeEnv: true },
            because:
              "allowed-senders.ts loadAllowedSendersWithSource no longer returns defaultPairingState() on accessFenceActive before consulting env policy/operator",
          },
        ],
        breakWith: [{ AccessFenceReturnsBeforeEnv: false }],
        witness: "WitnessFenceCheckedWithEnv",
      },
    ],
    steps: {
      SeedDeadLock: "A crashed process leaves a dead-PID .allowed-senders.lock file",
      LockLinkAttempt: "Process attempts linkSync(tempPath, lockPath) (acquireLockfile attempt 0)",
      LockCheckStale: "Blocked process inspects the lock with inspectLockClaim after EEXIST",
      LockUnlinkAfterEnoent:
        "A lock released before inspection is treated as stale and acquireLockfile unlinks lockPath",
      LockUnlinkStale:
        "reclaimStaleLockfile takes the exclusive reclaim claim for the dead lock and unlinks lockPath only if it still holds that content",
      LockRetryLink: "Process retries linkSync(tempPath, lockPath) (acquireLockfile attempt 1)",
      LockRelease: "Process exits withAllowedSendersLock and calls releaseLockfile",
      CliMutateAllowlist:
        "CLI runAllowlistCommand mutates allowlist while config.yaml configures custom data_dir",
      SetupCaptureAllowlist:
        "setup.ts runOperatorCaptureStep persists operator while config.yaml configures custom data_dir",
      PublishFencePreWriteFail:
        "publishAccessFenceLocked fails in writeFileDurably before .telegram-access-reset is written",
      PublishFenceCommitFail:
        "publishAccessFenceLocked writes .telegram-access-reset and commit/unlink fails",
      ExternalProcessRecovers:
        "External process removes .telegram-access-reset and writes valid allowed-senders.json",
      ReadAllowlistAfterExternalRecovery:
        "Running bot calls loadAllowedSendersWithSource -> accessFenceActive after external recovery",
      CorruptAllowlistFile: "allowed-senders.json on disk becomes corrupt",
      AttemptRecoveryOrReset:
        "Desktop reset/bind runs on corrupt file or CLI addSender runs on fenced directory",
      EvaluateAccessUnderFence:
        "loadAllowedSendersWithSource runs while access fence and env policy/operator are active",
      BufferChatMessage:
        "Allowed sender's message passes createAuthMiddleware and buffers in chatBuffers",
      RevokeSenderInDataDir: "Sender is removed from dataDir's allowlist",
      FlushBufferedChat: "1.5 s coalesce timer fires flushBufferedChat -> runTurn -> engine.chat",
      DeliverInFlightTurn: "engine.chat settles and runTurn delivers sendLongMessage/ctx.reply",
      InstallLegacyFileWithoutAddedAt:
        "Schema-valid allowed-senders.json omits optional addedAt field",
      CliRemoveSenderWhenNoFile:
        "CLI remove-sender runs with no allowed-senders.json while CYCLING_COACH_OPERATOR_ID is set",
      CliRemoveSenderWithoutAddedAt:
        "CLI remove-sender runs on an allowlist file omitting optional addedAt",
      AuthMiddlewareLoadThrows:
        "loadAllowedSenders or evaluateAccess throws inside createAuthMiddleware",
    },
  },
  {
    name: "operator-capture",
    dir: "operator-capture",
    module: "OperatorCaptureSetup",
    flags: [
      {
        name: "CaptureAwaitsBotStopCleanly",
        says: "captureAndPersistOperator awaits bot.stop() and polling settlement (catching errors) instead of fire-and-forget void bot.stop() + raw Promise.race",
        read: (s) => {
          const body = s.code(
            s.block(OPERATOR_CAPTURE, "export async function captureAndPersistOperator("),
          );
          const hasFireAndForgetStop = /\bvoid\s+bot\.stop\s*\(\s*\)/.test(body);
          const stopCatches = /\btry\s*\{\s*await\s+bot\.stop\s*\(\s*\)\s*;?\s*\}\s*catch\b/.test(
            body,
          );
          const startCatches = /\btry\s*\{\s*await\s+bot\.start\s*\([\s\S]*?\}\s*catch\b/.test(
            body,
          );
          const startIdx = body.search(/\bawait\s+bot\.start\s*\(/);
          const settleIdx = body.search(/\bawait\s+stopPolling\s*\(\s*\)/);
          const confirmIdx = body.search(/\bopts\.confirm\s*\(/);
          const racesRawStart = /\bPromise\.race\s*\(/.test(body);
          return (
            !hasFireAndForgetStop &&
            stopCatches &&
            startCatches &&
            !racesRawStart &&
            startIdx !== -1 &&
            settleIdx > startIdx &&
            confirmIdx > settleIdx
          );
        },
      },
      {
        name: "CapturePrintsCodeAfterDropPending",
        says: "captureAndPersistOperator prints telegram.capture.code inside bot.start's onStart callback after drop_pending_updates completes",
        read: (s) => {
          const body = s.code(
            s.block(OPERATOR_CAPTURE, "export async function captureAndPersistOperator("),
          );
          const onStart = /\bonStart\s*:\s*\(\s*\)\s*=>\s*\{([\s\S]*?)\}\s*,?\s*\}\s*\)/.exec(body);
          const startIdx = body.search(/\bbot\.start\s*\(/);
          const codeIdx = body.search(/telegram\.capture\.code/);
          return (
            onStart !== null &&
            /telegram\.capture\.code/.test(onStart[1]!) &&
            startIdx !== -1 &&
            codeIdx > startIdx
          );
        },
      },
      {
        name: "SetupClearsCreatedAfterCommit",
        says: "setup.ts _runWizardCore clears ctx.createdThisRun after committing config.yaml and before runOperatorCaptureStep",
        read: (s) => {
          const body = s.code(s.block(SETUP, "async function _runWizardCore("));
          const writeIdx = body.search(/\bwriteFileSync\s*\(\s*CONFIG_FILE\b/);
          const captureIdx = body.search(/\brunOperatorCaptureStep\s*\(/);
          if (writeIdx === -1 || captureIdx === -1 || captureIdx <= writeIdx) return false;
          const between = body.slice(writeIdx, captureIdx);
          return /\bctx\.createdThisRun\s*(?:\.length\s*=\s*0|=\s*\[\s*\]|\.splice\s*\(\s*0\b)/.test(
            between,
          );
        },
      },
      {
        name: "SetupCleansUpOnDeclineOverwrite",
        says: "setup.ts _runWizardCore cleans up newly created secrets when the user declines overwriting existing config.yaml",
        read: (s) => {
          const body = s.code(s.block(SETUP, "async function _runWizardCore("));
          const confirmIdx = body.search(/\bif\s*\(\s*existsSync\s*\(\s*CONFIG_FILE\s*\)\s*\)/);
          if (confirmIdx === -1) return false;
          const afterConfirm = body.slice(confirmIdx);
          const declineMatch = /\bif\s*\(\s*!ok\s*\)\s*\{([\s\S]*?)\}/.exec(afterConfirm);
          if (!declineMatch) return false;
          return /\b(?:_guardedCleanup|_printOrphanCleanup)\s*\(\s*ctx\b/.test(declineMatch[1]!);
        },
      },
    ],
    rules: [
      {
        name: "CaptureStopsCleanlyBeforeMainBot",
        says: "captureAndPersistOperator awaits bot.stop() cleanly (catching errors) before returning to runBinary and prints the pairing code only after drop_pending_updates finishes.",
        harm: "Timeout returns while capture polling is still stopping (triggering a 409 Conflict with the main bot and unhandled rejections), and printing the code early causes drop_pending_updates to discard an eager operator's pairing code.",
        breaksWhen: [
          {
            when: (f) => !f.CaptureAwaitsBotStopCleanly,
            fixedWith: { CaptureAwaitsBotStopCleanly: true },
            because:
              "operator-capture.ts calls fire-and-forget void bot.stop() and resolves Promise.race before polling stops or catches rejections",
          },
          {
            when: (f) => !f.CapturePrintsCodeAfterDropPending,
            fixedWith: { CapturePrintsCodeAfterDropPending: true },
            because:
              "operator-capture.ts prints telegram.capture.code before bot.start({ drop_pending_updates: true }) completes onStart",
          },
        ],
        breakWith: [
          { CaptureAwaitsBotStopCleanly: false, CapturePrintsCodeAfterDropPending: true },
          { CaptureAwaitsBotStopCleanly: true, CapturePrintsCodeAfterDropPending: false },
        ],
        witness: "WitnessMainBotStartsAfterCapture",
      },
      {
        name: "SetupNeverDeletesCommittedSecrets",
        says: "Once setup.ts commits config.yaml, ctx.createdThisRun is cleared so an error or cancel during runOperatorCaptureStep never deletes live secrets, and declining overwrite cleans up uncommitted secrets.",
        harm: "An error or Ctrl+C during operator capture prompts _guardedCleanup to delete live 1Password/Keychain secrets that config.yaml now depends on; declining overwrite leaks newly created backend secrets.",
        breaksWhen: [
          {
            when: (f) => !f.SetupClearsCreatedAfterCommit,
            fixedWith: { SetupClearsCreatedAfterCommit: true },
            because:
              "setup.ts _runWizardCore never clears ctx.createdThisRun after committing config.yaml before calling runOperatorCaptureStep",
          },
          {
            when: (f) => !f.SetupCleansUpOnDeclineOverwrite,
            fixedWith: { SetupCleansUpOnDeclineOverwrite: true },
            because:
              "setup.ts _runWizardCore returns on !ok overwrite confirmation without calling _guardedCleanup or _printOrphanCleanup",
          },
        ],
        breakWith: [
          { SetupClearsCreatedAfterCommit: false, SetupCleansUpOnDeclineOverwrite: true },
          { SetupClearsCreatedAfterCommit: true, SetupCleansUpOnDeclineOverwrite: false },
        ],
        witness: "WitnessSetupCommitsAndFinishes",
      },
    ],
    steps: {
      CaptureStartPolling:
        "captureAndPersistOperator starts bot.start({ drop_pending_updates: true })",
      UserSendsCodeBeforeDropDone:
        "Operator sees pairing code printed early and sends it while drop_pending_updates is running",
      CaptureDropPendingCompletes:
        "drop_pending_updates completes and capture bot starts long polling (onStart)",
      CaptureReceivesCode: "Capture middleware matches pairingCode and triggers bot.stop()",
      CaptureTimeoutFires:
        "Capture timeout or Ctrl+C skip ends the capture window and calls bot.stop()",
      CaptureStopSettlesOk: "Capture bot polling settles cleanly",
      CaptureStopOrStartRejects: "Capture bot.stop() or detached bot.start() rejects with an error",
      CaptureConfirmOutcome:
        "Operator confirmation prompt (makeReadlineConfirm / Clack confirm) finishes",
      MainBotStartsPolling:
        "run-binary.ts leaves runStartupCapture and immediately starts main Telegram bot polling",
      SetupCollectSecrets:
        "setup.ts creates a new 1Password/Keychain secret and pushes it onto ctx.createdThisRun",
      SetupAbortBeforeCommit:
        "Setup aborts before writing config.yaml and cleans up uncommitted secrets",
      SetupDeclineOverwrite:
        "Operator declines overwriting existing config.yaml (!ok branch in _runWizardCore)",
      SetupCommitConfig: "setup.ts writes config.yaml and enters runOperatorCaptureStep",
      SetupCaptureStepCompletes:
        "runOperatorCaptureStep finishes normally and setup completes outro()",
      SetupCaptureStepErrorOrCancel:
        "Cancel/SIGINT or error during runOperatorCaptureStep triggers _guardedCleanup / _printOrphanCleanup",
    },
  },
];

export const COVERED: readonly Covered[] = [
  // allowlist-store: allowed-senders.ts
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function accessFenceActive(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "export function loadAllowedSendersWithSource(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function markAccessFenceUncertain(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function inspectLockClaim(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function writeExclusiveClaim(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS_FILES,
    kind: "block",
    needle: "export function writeClaimFile(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function reclaimStaleLockfile(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function acquireLockfile(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function releaseLockfile(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function withAllowedSendersLock<T>(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function publishAccessFenceLocked(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function removeAccessFenceLocked(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function commitAllowedSendersLocked(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function loadAllowedSendersForRecovery(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "function mutateAllowedSenders<",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "export function resetDesktopAllowedSenders(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "export function bindDesktopTelegramAccess(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "export function addSender(",
    models: "allowlist-store",
  },
  {
    file: ALLOWED_SENDERS,
    kind: "block",
    needle: "export function removeSender(",
    models: "allowlist-store",
  },
  // allowlist-store: telegram-access.ts
  {
    file: TELEGRAM_ACCESS,
    kind: "block",
    needle: "export function evaluateAccess(",
    models: "allowlist-store",
  },
  {
    file: TELEGRAM_ACCESS,
    kind: "block",
    needle: "export function createAuthMiddleware(",
    models: "allowlist-store",
  },
  // allowlist-store + operator-capture: run-binary.ts
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "export function makeReadlineConfirm(",
    models: "operator-capture",
  },
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "async function runStartupCapture(",
    models: "operator-capture",
  },
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "async function runAllowlistCommand(",
    models: "allowlist-store",
  },
  {
    file: RUN_BINARY,
    kind: "block",
    needle: "if (config.telegram.botToken) {",
    models: "allowlist-store, operator-capture",
  },
  // allowlist-store: config.ts
  {
    file: CONFIG,
    kind: "block",
    needle: "export function configuredDataDir(",
    models: "allowlist-store",
  },
  // allowlist-store + operator-capture: setup.ts
  {
    file: SETUP,
    kind: "block",
    needle: "async function runSetupWizard(",
    models: "operator-capture",
  },
  {
    file: SETUP,
    kind: "block",
    needle: "async function _runWizardCore(",
    models: "operator-capture",
  },
  {
    file: SETUP,
    kind: "block",
    needle: "async function runOperatorCaptureStep(",
    models: "allowlist-store, operator-capture",
  },
  {
    file: SETUP,
    kind: "block",
    needle: "export async function _guardedCleanup(",
    models: "operator-capture",
  },
  // operator-capture: operator-capture.ts
  {
    file: OPERATOR_CAPTURE,
    kind: "block",
    needle: "export function skipCaptureOnInterrupt(",
    models: "operator-capture",
  },
  {
    file: OPERATOR_CAPTURE,
    kind: "block",
    needle: "export async function captureAndPersistOperator(",
    models: "operator-capture",
  },
  // allowlist-store: telegram.ts
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function runTurn(",
    models: "allowlist-store",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function flushBufferedChat(",
    models: "allowlist-store",
  },
  {
    file: TELEGRAM,
    kind: "block",
    needle: "function bufferChatMessage(",
    models: "allowlist-store",
  },
];
