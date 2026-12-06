// View for /statechart: Telegram allowlist store, PID lockfile, access fence,
// auth middleware, and buffered-turn revocation safety.
type Vars = Record<string, unknown>;

const FILE_STATE: Record<string, string> = {
  absent: "No allowed-senders.json",
  allowed: "Sender allowlisted",
  empty_pairing: "Empty pairing file (allowFrom = [])",
  no_added_at: "Allowlisted (optional addedAt omitted)",
  corrupt: "Corrupt allowed-senders.json",
};

const TURN_STATE: Record<string, string> = {
  idle: "No turn buffered",
  buffered: "Message buffered in chatBuffers (1.5 s timer)",
  running: "Turn executing engine.chat",
};

const TARGET: Record<string, string> = {
  none: "No CLI/setup write yet",
  dataDir: "Wrote to config.dataDir (matches runtime)",
  configDir: "Wrote to CONFIG_DIR (split-brain from config.dataDir)",
};

export const title = "Telegram allowlist store, lockfile, access fence, and turn revocation";

export const state = (v: Vars) => ({
  Lockfile: String(v.lockOwner),
  Processes: JSON.stringify(v.proc),
  "Env policy": String(v.envPolicy),
  "Runtime dataDir file": FILE_STATE[String(v.dataDirFile)] ?? String(v.dataDirFile),
  "Access fence":
    v.diskFence === true
      ? "Active on disk + memory"
      : v.memFence === true
        ? "Memory-only (stale/poisoned)"
        : "Inactive",
  "Turn state": TURN_STATE[String(v.turnState)] ?? String(v.turnState),
  "CLI/setup target": TARGET[String(v.cliTarget)] ?? String(v.cliTarget),
});

const STEP: Record<string, string> = {
  SeedDeadLock: "a crashed process leaves a dead-PID .allowed-senders.lock file",
  LockLinkAttempt: "a process attempts linkSync to acquire .allowed-senders.lock",
  LockCheckStale: "the blocked process inspects the lock with inspectLockClaim after EEXIST",
  LockUnlinkAfterEnoent: "a lock released before inspection is treated as stale and unlinked",
  LockUnlinkStale: "the reclaim-claim holder unlinks the lock only if it still holds the dead content",
  LockRetryLink: "acquireLockfile retries linkSync on attempt 1",
  LockRelease: "a process finishes withAllowedSendersLock and releases the lockfile",
  CliMutateAllowlist: "CLI add-sender/remove-sender writes allowlist under custom data_dir",
  SetupCaptureAllowlist: "setup runOperatorCaptureStep writes allowlist under custom data_dir",
  PublishFencePreWriteFail: "publishAccessFenceLocked fails before .telegram-access-reset is written",
  PublishFenceCommitFail: "publishAccessFenceLocked writes .telegram-access-reset and commit fails",
  ExternalProcessRecovers: "an external process clears .telegram-access-reset and restores allowlist",
  ReadAllowlistAfterExternalRecovery: "the running bot checks accessFenceActive after external recovery",
  CorruptAllowlistFile: "allowed-senders.json on disk becomes corrupt",
  AttemptRecoveryOrReset: "desktop reset/bind runs on corrupt file or CLI addSender runs while fenced",
  EvaluateAccessUnderFence: "loadAllowedSendersWithSource evaluates access while fence and env policy are active",
  BufferChatMessage: "an allowed sender's message is buffered in chatBuffers",
  RevokeSenderInDataDir: "the sender is revoked from dataDir's allowlist",
  FlushBufferedChat: "the 1.5 s coalesce timer flushes the buffered message into runTurn",
  DeliverInFlightTurn: "runTurn finishes engine.chat and delivers the reply",
  InstallLegacyFileWithoutAddedAt: "a schema-valid allowed-senders.json omits optional addedAt",
  CliRemoveSenderWhenNoFile: "remove-sender runs with no allowed-senders.json while CYCLING_COACH_OPERATOR_ID is set",
  CliRemoveSenderWithoutAddedAt: "remove-sender runs on an allowlist file omitting optional addedAt",
  AuthMiddlewareLoadThrows: "loadAllowedSenders or evaluateAccess throws inside createAuthMiddleware",
};

export const step = (action: string) => STEP[action] ?? action;
