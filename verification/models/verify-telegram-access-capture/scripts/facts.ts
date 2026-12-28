// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Telegram access control, allowlist resolution, two-phase access fence,
// and PID lockfile.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "allowlist-store";

export type AllowlistStoreFlag =
  | "LockEnoentTriggersUnlink"
  | "LockStaleUnlinkChecksOwner"
  | "FenceMarksUncertainAfterWrite"
  | "ExternalRecoveryClearsInMemoryFence"
  | "RecoveryToleratesCorruptAndFenced"
  | "BufferedTurnRechecksBeforeExec"
  | "InFlightTurnRechecksBeforeReply"
  | "RemoveSenderSkipsWriteWhenNoFile"
  | "RemoveSenderGuardsOptionalAddedAt"
  | "AuthMiddlewareCatchesAndFailsClosed"
  | "AccessFenceReturnsBeforeEnv";

export type FlagName = AllowlistStoreFlag;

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
export const TELEGRAM = "packages/core/src/channels/telegram.ts";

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
        harm: "Concurrent allowlist mutations (two processes) destroy each other's live lockfile and corrupt or drop revocations.",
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
        name: "FenceOnlyActivatesAfterDurableWriteAndRecovers",
        says: "Pre-write failures never poison uncertainAccessFences, external recovery clears the in-memory fence, and reset/recovery works on corrupt or fenced state.",
        harm: "A transient write error permanently locks out all Telegram senders in memory; external recovery fails to unblock a running bot; corrupt or fenced stores cannot be reset or recovered.",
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
              "resetDesktopAllowedSenders/bindDesktopTelegramAccess fail on corrupt loadFromFile and addSender refuses to recover a pending fence",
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
        says: "Running removeSender with no allowed-senders.json does not write an empty pairing file overriding CYCLING_COACH_OPERATOR_ID, and files omitting optional addedAt do not throw.",
        harm: "Running removeSender on an env-configured deployment silently locks out the operator, and removing a sender from a hand-edited file without addedAt crashes with TypeError.",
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
      MutateAllowlist:
        "addSender, removeSender or bindDesktopTelegramAccess writes allowed-senders.json",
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
        "Desktop reset/bind runs on corrupt file or addSender runs on fenced directory",
      EvaluateAccessUnderFence:
        "loadAllowedSendersWithSource runs while access fence and env policy/operator are active",
      BufferChatMessage:
        "Allowed sender's message passes createAuthMiddleware and buffers in chatBuffers",
      RevokeSenderInDataDir: "Sender is removed from dataDir's allowlist",
      FlushBufferedChat: "1.5 s coalesce timer fires flushBufferedChat -> runTurn -> engine.chat",
      DeliverInFlightTurn: "engine.chat settles and runTurn delivers sendLongMessage/ctx.reply",
      InstallLegacyFileWithoutAddedAt:
        "Schema-valid allowed-senders.json omits optional addedAt field",
      RemoveSenderWhenNoFile:
        "removeSender runs with no allowed-senders.json while CYCLING_COACH_OPERATOR_ID is set",
      RemoveSenderWithoutAddedAt:
        "removeSender runs on an allowlist file omitting optional addedAt",
      AuthMiddlewareLoadThrows:
        "loadAllowedSenders or evaluateAccess throws inside createAuthMiddleware",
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
