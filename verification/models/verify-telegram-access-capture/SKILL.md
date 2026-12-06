---
name: verify-telegram-access-capture
description: Model-check Telegram access control, allowlist resolution, two-phase .telegram-access-reset fence, PID lockfile mutual exclusion, createAuthMiddleware fail-closed behavior, buffered/in-flight turn revocation, captureAndPersistOperator polling handoff, and setup.ts secret commit/cleanup with TLC TLA+. Use before and after any change to packages/core/src/channels/allowed-senders.ts, packages/core/src/channels/telegram-access.ts, packages/core/src/channels/operator-capture.ts, packages/core/src/run-binary.ts (runAllowlistCommand, runStartupCapture, makeReadlineConfirm, Telegram boot), packages/core/src/setup.ts (runSetupWizard, _runWizardCore, runOperatorCaptureStep, _guardedCleanup), or packages/core/src/channels/telegram.ts (flushBufferedChat, runTurn, bufferChatMessage).
---

# Verify Telegram access control, allowlist store, operator capture, and setup secret lifecycle

This skill formally verifies the security-critical state machines governing Telegram access control and onboarding across `packages/core`: multi-process PID lockfile acquisition, the two-phase `.telegram-access-reset` access fence, CLI/setup/runtime allowlist directory resolution, `removeSender` edge cases, `createAuthMiddleware` fail-closed handling, buffered/in-flight turn revocation, `captureAndPersistOperator` polling handoff to the main bot, and `setup.ts` secret commit/cleanup.

Sync commit: `4eb77c61e`. Every model action, code fact, and function fingerprint in `references/coverage.json` was last confirmed at that commit.

## When to run it

Run the check before and after changing any file in the coverage record below. If covered functions changed since the sync commit without re-confirmation, the script exits `3` (`STALE`) and lists every changed anchor.

To check git history for covered files since the sync commit:

```bash
git log --oneline 4eb77c61e..HEAD -- packages/core/src/channels/allowed-senders.ts packages/core/src/channels/telegram-access.ts packages/core/src/channels/operator-capture.ts packages/core/src/run-binary.ts packages/core/src/setup.ts packages/core/src/channels/telegram.ts
```

## Run

From the repository root:

```bash
node verification/models/verify-telegram-access-capture/scripts/check.ts
```

Options:

- `--model <name>` runs one model (`allowlist-store` or `operator-capture`).
- `--trace <Rule>` runs one rule and prints every variable that changed on each step.
- `--confirm` records refreshed fingerprints and the sync commit in `references/coverage.json` after you verify the models still match committed code.

Requirements:

- Node 24+ and Java 11+. The script locates Java via `JAVA`, `JAVA_HOME`, `java` on `PATH`, or mise-installed JDKs.
- TLC 1.7.4 (`tla2tools-1.7.4.jar`), cached and SHA-256-verified in `~/.cache/enduragent-verify/` (override with `TLA2TOOLS`). First run downloads it automatically if missing.

What one run checks:

1. Extracts 17 boolean code facts from live TypeScript code via `scripts/facts.ts` (ignoring comments) and checks each committed `.cfg` matches them.
2. Runs TLC on `TypeOK` and every rule whose code facts say it holds.
3. Runs TLC on every rule with an active finding or regression and prints its shortest counterexample.
4. Runs TLC on the fixed variant for every open finding (confirming the root-cause fix makes all rules hold across all interleavings).
5. Runs every rule's reachability witness (must fail, proving no rule passes vacuously) and every rule's broken-flag mutants (must fail, proving each rule catches regressions).
6. Compares every covered function's normalized source fingerprint against `references/coverage.json`.

Exit codes: `0` when models, code facts, findings, witnesses, broken variants, and fingerprints agree; `1` on a regression, unexpected hold/break, cfg drift, or model error; `2` when Java or TLC is unavailable; `3` when covered code changed since the sync commit.

## The two models and their rules

Never weaken an invariant to make a run pass. Findings in current code stay reported as findings until the product code is fixed.

### 1. Allowlist store, lockfile, access fence, auth middleware & turn revocation (`model/allowlist-store/AllowlistStoreSafety.tla`)

| Rule | Plain promise | Harm when broken | Status at `4eb77c61e` |
| --- | --- | --- | --- |
| `LockfileGuaranteesMutualExclusion` | Two concurrent processes never enter `withAllowedSendersLock`'s critical section simultaneously. | Concurrent writers delete each other's live `.allowed-senders.lock`, allowing overlapping writes that corrupt allowlist state or drop revocations. | **BREAKS (`ACC-1`, CRITICAL)** |
| `CliAndRuntimeShareAllowlistDir` | CLI `add-sender`/`remove-sender`/`list-senders` and `setup` operator capture target the same `config.dataDir` that the running Telegram bot reads. | With a custom `data_dir` in `config.yaml`, `remove-sender` mutates `CONFIG_DIR` and prints success while the running bot keeps serving the revoked sender. | **BREAKS (`ACC-2`, CRITICAL)** |
| `FenceOnlyActivatesAfterDurableWriteAndRecovers` | Failing before `.telegram-access-reset` is durably written never poisons `uncertainAccessFences`, external recovery clears the in-memory fence, and reset/recovery works on corrupt or fenced stores. | A pre-write error permanently locks out all Telegram users in memory; external recovery fails to unblock a live process; corrupt or fenced stores resist reset or CLI recovery. | **BREAKS (`ACC-3`, HIGH)** |
| `RevokedSenderReceivesNoBufferedTurn` | Once a sender is removed from the allowlist, no previously buffered or in-flight turn executes `engine.chat` or delivers replies to the revoked sender. | A revoked sender's buffered message still runs the LLM and receives private coaching replies after revocation. | **Holds (guard; `ACC-6` fixed)** |
| `RemoveSenderNeverLocksOutEnvOperator` | Running `remove-sender` with no `allowed-senders.json` never writes an empty pairing file overriding `CYCLING_COACH_OPERATOR_ID`, and files omitting optional `addedAt` do not throw. | Env-configured deployments silently lock out the operator after `remove-sender`, and valid files without `addedAt` crash `removeSender` with `TypeError`. | **BREAKS (`ACC-7`, HIGH)** |
| `AuthMiddlewareFailsClosed` | If loading the allowlist or evaluating access throws inside `createAuthMiddleware`, the update is dropped and `next()` is never invoked. | A storage or parsing error during auth would fail open and let unauthorized senders reach bot handlers. | Holds |
| `AccessFenceBeatsEnvOpenPolicy` | While an access fence is active, `loadAllowedSendersWithSource` returns empty pairing state even if `CYCLING_COACH_DM_POLICY=open` or `CYCLING_COACH_OPERATOR_ID` is set. | Environment variables would bypass an active `.telegram-access-reset` fence and authorize senders during an uncertain access reset. | Holds |

### 2. Operator capture polling handoff & setup secret lifecycle (`model/operator-capture/OperatorCaptureSetup.tla`)

| Rule | Plain promise | Harm when broken | Status at `4eb77c61e` |
| --- | --- | --- | --- |
| `CaptureStopsCleanlyBeforeMainBot` | `captureAndPersistOperator` awaits `bot.stop()` cleanly (catching errors) before returning to `runBinary`, and prints the pairing code only after `drop_pending_updates` completes. | Capture timeout returns while polling is still stopping (causing `409 Conflict` with the main bot and unhandled promise rejections), and printing the code early lets `drop_pending_updates` discard an eager user's pairing code. | **BREAKS (`ACC-4`, CRITICAL)** |
| `SetupNeverDeletesCommittedSecrets` | Once `setup.ts` commits `config.yaml`, `ctx.createdThisRun` is cleared so errors or cancel during `runOperatorCaptureStep` never delete live secrets; declining overwrite cleans up newly created secrets. | A cancel or error during operator capture prompts `_guardedCleanup` to delete live 1Password/Keychain secrets referenced by `config.yaml`; declining overwrite leaks newly created backend items. | **BREAKS (`ACC-5`, HIGH)** |

## Open findings at `4eb77c61e`

- **`ACC-1` (CRITICAL, `LockfileGuaranteesMutualExclusion`)**: In `packages/core/src/channels/allowed-senders.ts`, `lockfileIsStale` returns `true` on `ENOENT` (`windowsLockfileIsStale` returns `true` on `null`), and `acquireLockfile` calls blind `unlinkSync(lockPath)` inside `if (stale)`. When P1 releases its lock and re-acquires while P2 is between `ENOENT` and `unlinkSync`, or when two reclaimers inspect a dead-PID lock concurrently, the second process unlinks the live lockfile and enters the critical section simultaneously.
- **`ACC-2` (CRITICAL, `CliAndRuntimeShareAllowlistDir`)**: `packages/core/src/run-binary.ts` (`runAllowlistCommand`) and `packages/core/src/setup.ts` (`runOperatorCaptureStep`) hardcode `CONFIG_DIR` instead of resolving `config.dataDir`, causing allowlist split-brain and revocation bypass whenever `config.yaml` configures `data_dir`.
- **`ACC-3` (HIGH, `FenceOnlyActivatesAfterDurableWriteAndRecovers`)**: In `packages/core/src/channels/allowed-senders.ts`, `publishAccessFenceLocked` calls `uncertainAccessFences.add(dataDir)` before `writeFileDurably`, `accessFenceActive` never clears `uncertainAccessFences` after external recovery removes `.telegram-access-reset`, `resetDesktopAllowedSenders`/`bindDesktopTelegramAccess` let `loadFromFile` throw unguarded on corrupt files, and CLI `addSender` calls `saveAllowedSenders` (`recoverPendingFence = false`) so it cannot recover a fenced store.
- **`ACC-4` (CRITICAL, `CaptureStopsCleanlyBeforeMainBot`)**: In `packages/core/src/channels/operator-capture.ts`, `captureAndPersistOperator` prints the pairing code before `bot.start({ drop_pending_updates: true })` completes `onStart`, calls unawaited `void bot.stop()`, and resolves `Promise.race` on timeout before polling stops or rejections are caught, racing the main bot in `run-binary.ts` (`409 Conflict` / unhandled rejection).
- **`ACC-5` (HIGH, `SetupNeverDeletesCommittedSecrets`)**: In `packages/core/src/setup.ts`, `_runWizardCore` never clears `ctx.createdThisRun` after committing `config.yaml` before calling `runOperatorCaptureStep`, so cancel/SIGINT or errors invoke `_printOrphanCleanup` / `_guardedCleanup` on live secrets; and the `!ok` overwrite-decline branch returns without cleaning up newly created backend secrets.
- **`ACC-7` (HIGH, `RemoveSenderNeverLocksOutEnvOperator`)**: In `packages/core/src/channels/allowed-senders.ts`, `removeSender` returns `defaultPairingState()` when `!current` (writing an empty pairing file that shadows `CYCLING_COACH_OPERATOR_ID`) and destructures `current.addedAt` without `?? {}` even though `validateSchema` treats `addedAt` as optional.

## Fixed findings

- **`ACC-6` (HIGH, `RevokedSenderReceivesNoBufferedTurn`), fixed in `4eb77c61e`**: `runTurn` in `packages/core/src/channels/telegram.ts` (the path every `flushBufferedChat` and slash-command turn takes) now calls `host.authorization.isAllowedSender({ senderId })`, which re-reads `allowed-senders.json`, first inside the reservation before `engine.chat`, then before an error reply, and again before `sendLongMessage`. A turn with no sender id is dropped. Both `finding: "ACC-6"` keys are gone from `scripts/facts.ts`, so removing either re-check fails this check as a regression.

## Read a result with `/statechart`

Read every counterexample — and any passing flow diagram you want to inspect or share — with the `/statechart` skill. Pass the model's `.tla`, `.cfg`, and `view.ts`:

- `model/allowlist-store/AllowlistStoreSafety.tla`, `model/allowlist-store/AllowlistStoreSafety.cfg`, `model/allowlist-store/view.ts`
- `model/operator-capture/OperatorCaptureSetup.tla`, `model/operator-capture/OperatorCaptureSetup.cfg`, `model/operator-capture/view.ts`

### Telling a real bug from a modeling error

1. Replay TLC's printed step list 1-to-1 against the real TypeScript modules in a Vitest test (each TLA+ step maps to one synchronous turn between `await`s or one filesystem syscall/process step). If the test reproduces the violation, it is a real product bug.
2. If the replay cannot fail because of a real guard the model omitted, tighten the TLA+ action guard to match the code — never weaken an invariant or witness.
3. If `check.ts` reports a TLC execution error (for example an `UNCHANGED` warning or syntax error), fix the `.tla` spec.

## Updating the verification after an intended code change

1. Run `node verification/models/verify-telegram-access-capture/scripts/check.ts` before editing to see the current baseline.
2. Edit product code and run `check.ts` again. Touched functions appear under `STALE`; if you fixed one of Findings `ACC-1`–`ACC-7`, its fact in `scripts/facts.ts` flips and its rule moves from `BREAKS (finding ...)` to `holds`. Then remove that cause's `finding` key in `scripts/facts.ts` so a future revert fails as a regression instead of passing as a known finding, update the committed `.cfg` constant, and move the finding to a Fixed findings section.
3. If a fix uses a different code structure than `scripts/facts.ts` matches, update the fact extractor in `scripts/facts.ts` (reading live code only, never comments) and keep the model's `.cfg` constants synced with the printed code facts.
4. If the control flow changed, update the corresponding `.tla` action so every synchronous JS turn or lockfile syscall remains one atomic TLA+ step.
5. Commit the covered product code first. Only after confirming every changed function matches its TLA+ model, run `node verification/models/verify-telegram-access-capture/scripts/check.ts --confirm`, update the sync commit at the top of this file, and commit the updated skill files.
6. If covered code drifted across commits that did not recheck this skill, use `/maintain-formal-verification-skill` to bring the models, facts, and fingerprints back in line.

## Coverage record

Every model action and its fingerprinted source anchor in `references/coverage.json`:

| Model | Model actions | Covered code |
| --- | --- | --- |
| `allowlist-store` | `SeedDeadLock`, `LockLinkAttempt`, `LockCheckStale`, `LockUnlinkAfterEnoent`, `LockUnlinkStale`, `LockRetryLink`, `LockRelease`, `CliMutateAllowlist`, `SetupCaptureAllowlist`, `PublishFencePreWriteFail`, `PublishFenceCommitFail`, `ExternalProcessRecovers`, `ReadAllowlistAfterExternalRecovery`, `CorruptAllowlistFile`, `AttemptRecoveryOrReset`, `EvaluateAccessUnderFence`, `BufferChatMessage`, `RevokeSenderInDataDir`, `FlushBufferedChat`, `DeliverInFlightTurn`, `InstallLegacyFileWithoutAddedAt`, `CliRemoveSenderWhenNoFile`, `CliRemoveSenderWithoutAddedAt`, `AuthMiddlewareLoadThrows` | `packages/core/src/channels/allowed-senders.ts` (`accessFenceActive`, `loadAllowedSendersWithSource`, `lockfileIsStale`, `windowsLockfileIsStale`, `acquireLockfile`, `releaseLockfile`, `withAllowedSendersLock`, `publishAccessFenceLocked`, `removeAccessFenceLocked`, `commitAllowedSendersLocked`, `mutateAllowedSenders`, `resetDesktopAllowedSenders`, `bindDesktopTelegramAccess`, `addSender`, `removeSender`); `packages/core/src/channels/telegram-access.ts` (`evaluateAccess`, `createAuthMiddleware`); `packages/core/src/run-binary.ts` (`runAllowlistCommand`, Telegram boot); `packages/core/src/setup.ts` (`runOperatorCaptureStep`); `packages/core/src/channels/telegram.ts` (`runTurn`, `flushBufferedChat`, `bufferChatMessage`) |
| `operator-capture` | `CaptureStartPolling`, `UserSendsCodeBeforeDropDone`, `CaptureDropPendingCompletes`, `CaptureReceivesCode`, `CaptureTimeoutFires`, `CaptureStopSettlesOk`, `CaptureStopOrStartRejects`, `CaptureConfirmOutcome`, `MainBotStartsPolling`, `SetupCollectSecrets`, `SetupAbortBeforeCommit`, `SetupDeclineOverwrite`, `SetupCommitConfig`, `SetupCaptureStepCompletes`, `SetupCaptureStepErrorOrCancel` | `packages/core/src/channels/operator-capture.ts` (`captureAndPersistOperator`); `packages/core/src/run-binary.ts` (`makeReadlineConfirm`, `runStartupCapture`, Telegram boot); `packages/core/src/setup.ts` (`runSetupWizard`, `_runWizardCore`, `runOperatorCaptureStep`, `_guardedCleanup`) |

## Bounds, assumptions, and exclusions

Bounds checked by `scripts/check.ts` (full run finishes in ~21 s):

- `allowlist-store`: 2 concurrent processes (`p1`, `p2`) plus a dead-PID seed for `.allowed-senders.lock`; 3 boot environment policies (`none`, `operator`, `open`); 1 sender identity with allowlist file states (`absent`, `allowed`, `empty_pairing`, `no_added_at`, `corrupt`), `.telegram-access-reset` disk/memory fence, and 1 buffered/in-flight turn lifecycle (472 distinct states on current code `4eb77c61e`; 392 distinct states on the all-fixed variant).
- `operator-capture`: Both callers of `captureAndPersistOperator` (`run-binary` startup capture + main bot boot, and `setup` secret collection + commit/decline + `runOperatorCaptureStep`), 1 newly created uncommitted backend secret (`preExistedBeforeWizard = false`), and 1 pairing code / timeout / stop settlement lifecycle (69 distinct states on current code `4eb77c61e`; 26 distinct states on the all-fixed variant).

Assumptions:

- Each TLA+ action corresponds to one synchronous JS turn between `await`s or one filesystem syscall (`linkSync`, `readFileSync`, `unlinkSync`, `writeFileDurably`) in `allowed-senders.ts`.
- Because `acquireLockfile` / `releaseLockfile` run in `withAllowedSendersLock` before inspecting `allowed-senders.json`, `.telegram-access-reset`, environment variables, or `chatBuffers`, concurrent lockfile interleavings are explored at one canonical idle store state (an exact symmetry reduction with zero lost lockfile interleavings).

Not covered by these models:

- Windows private-path NTFS binding / reparse-point checks (`windows-private-path-policy.ts`) and directory `fsyncSync` durability details beyond pre-write vs post-write fence ordering.
- Pairing-challenge rate limiting (`challengeRateLimit` LRU) and HTML escaping in `buildPairingChallenge`.
- Desktop IPC pairing consumption (`consumePairing`) and Codex OAuth rollback in `_runWizardCore`.
- Wall-clock durations (`CHAT_COALESCE_MS = 1_500`, `timeoutMs = 60_000`, `confirmTimeoutMs = 300_000`).
