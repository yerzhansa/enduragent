---
name: verify-free-coach
description: Formally verify the design of Free Coach on Desktop (spec 005) with a TLC TLA+ model - the Google sign-in, the Free Coach key on this computer, credits and their Chat notices, the key read after a 402 or 403, Switch AI, Sign out, Delete Enduragent account, a second computer that takes the key, and the shared free-model offer. It also checks that the Free Coach reducer and main still do what the model says. Use before or after changing the Free Coach state machine, its sign-in or erase, how Desktop handles OpenRouter 401, 402 or 403 for Free Coach, or the free_credits_low and free_credits_exhausted events.
---

# Verify Free Coach (formal verification)

One model of Free Coach on Desktop, checked with **TLC (`tla2tools@1.7.4`)**. It proves the design in spec 005, section "Free Coach state machine", with its clarifications CL-001 to CL-010, CL-014, CL-016 and CL-019 to CL-021 (C-010, C-011). It also checks that the Free Coach code still does what the model says: the reducer's transition table, the rules that main keeps, and a fingerprint of each function that a model action describes ([The link to the code](#the-link-to-the-code)). The whole run takes about 25 seconds.

## Run

```sh
node verification/models/verify-free-coach/scripts/check.ts
```

```sh
node verification/models/verify-free-coach/scripts/check.ts --only design
node verification/models/verify-free-coach/scripts/check.ts --only rotation-keeps-the-markers --trace
node verification/models/verify-free-coach/scripts/check.ts --only No403MeansAnotherDevice
node verification/models/verify-free-coach/scripts/check.ts --only link --trace
node verification/models/verify-free-coach/scripts/check.ts --confirm
```

`pnpm check:tla:changed` runs it when a file in this folder or a file in [Code this model is for](#code-this-model-is-for) changes, and `pnpm check:tla:all` always runs it.

It needs Java 11 or newer (`JAVA` can point at it) and the built packages (`pnpm -r build`), because it runs the reducer. TLC is downloaded once to `~/.cache/enduragent-verify/`, or set `TLA2TOOLS`.

| Exit code | Meaning |
| ---: | --- |
| `0` | The code link holds, the design holds with every rule on, and each planted break was caught. |
| `1` | A result is not the expected one. |
| `2` | Java, TLC or the built packages are missing. |
| `3` | STALE: covered code changed since the sync commit. |

## The model

`model/FreeCoach.tla` has three sides:

- **This computer:** the Free Coach state of the spec diagram, its key (none, current, or stale after a rotation or an erase elsewhere), the selected AI (none, Free Coach, or one other lane), the chat queue with a failed reply that holds it, the event markers, and the shared free-model offer.
- **The Credits service and OpenRouter:** the account (no grant, a grant, or erased), whether the key on this computer is the current key, and the balance as a band.
- **A second computer**, which can sign in and take the key, spend from the same balance, or delete the account, at any time.

TLC picks every answer of Google, the Credits service and OpenRouter from the answers that the Credits service contract allows in that state: `granted`, `rotated`, `noCredits`, `grants_paused`, the sign-in errors, a lost answer; OpenRouter `401`, `402`, key-limit `403`, other `403`, `404`; a key read that is thin, more, failed or refused; erase `erased`, a failure, `401`, or a lost answer.

The model allows more than the contract in six places, and every rule still holds:

- the Credits service can answer `rotated` when no whole credit is left (the contract answers `noCredits` then);
- a `rotated` answer can also be lost when no whole credit is left;
- the second computer can take the key when no whole credit is left;
- OpenRouter can answer a key-limit `403` in every band where it can answer `402`;
- a balance read, key read or reply that started before the key moved can land in OtherDevice and show credits (`LateAnswer`);
- a `401` for an earlier key can land whenever Free Coach holds the current key (`OldKeyAnswerLands`), also when no earlier key existed.

The balance is a band, never a number: `plenty` (no credit notice, FR-042), `low` (low-credits notice, and a key read above the out-of-credits line of FR-048), `thin` (low-credits notice after a balance read, and a key read at or below that line), and `empty` (no whole credit).

Another lane is selected (CL-009, CL-010) whenever the other lane is the selected AI, whether or not its last reply worked, also while the shared free-model offer shows. Desktop reads only the selection there. A selection it cannot read ends the sign-in with no new key: after `noCredits` that is `SignInFails`, and after a `rotated` answer at or below the FR-048 line it is `SignInAnswerLost`, because the Credits service already moved the key.

`cause` names the answer that each step handled: an OpenRouter code, or the Credits service's `rotated` or `noCredits`. A failed sign-in, a lost answer, and a `noCredits` or thin `rotated` answer that keeps another lane (CL-009, CL-010) all go back to Before with no new key, so the state alone cannot tell them apart. `NoWorkingAtTheLineAfterSignIn` and `SignInKeepsTheSelectedLane` read the answer.

Three steps came from linking the model to the code (spec 005 CL-019 to CL-021). A key read after a `402` or key-limit `403` that finds the balance in the `low` band moves Connected to Low and fires `free_credits_low` (CL-020, FR-042); the reply still fails. A `401` on a turn that comes back after Free Coach left Connected or Low, while it holds a key and no flow runs, moves it to "Signed in on another device" (CL-021). A late answer that shows credits in "Signed in on another device" leaves Free Coach there (`LateAnswer`, CL-019). Desktop tags each balance read, key read and refused turn with the key it used and drops an answer for a key it no longer stores (`OldKeyAnswerLands`), so a `401` that started with the old key before **Sign in again** never shows "Signed in on another device" over the new key.

`model/FreeCoach.cfg` checks the design with every rule on (`Without = {}`). `scripts/check.ts` takes out one design rule at a time, runs TLC with only the property that the rule keeps, and expects it to break.

## What it checks

| Property | Plain meaning | Spec 005 | Breaks without |
| --- | --- | --- | --- |
| `NoKeyAfterLeaving` | After Sign out, a finished switch or `erased`, no Free Coach key is on this computer | C-010 rule 1, FR-060, FR-065, SC-003 | `sign-out-removes-the-key`, `switch-removes-the-key`, `erase-removes-the-key` |
| `EraseKeepsTheKeyUntilErased` | A delete removes the key only in the step that handles `erased`, never on a failure, no answer or a lost answer | C-010 rule 2, FR-062, FR-063, SC-004 | `keep-the-key-until-erased` |
| `EachEventOncePerGrant` | `free_credits_low` and `free_credits_exhausted` each fire at most once per grant. Only `granted` resets the markers; `rotated`, Sign out and erase keep them | C-010 rule 3, FR-046, D-015, CL-006, SC-005 | `check-the-marker`, `rotation-keeps-the-markers`, `sign-out-keeps-the-markers`, `erase-keeps-the-markers` |
| `NoOfferForFreeCoach` | The shared free-model offer never shows while Free Coach is the AI, also when Free Coach connects while the offer shows | C-010 rule 4, FR-044, C-005 | `no-free-route-for-free-coach`, `connect-hides-the-offer` |
| `OneSignInAtATime` | At most one Google sign-in runs, counting the Google step of a delete | C-010 rule 5, FR-014, CL-007 | `one-sign-in`, `delete-waits-for-the-sign-in` |
| `FailedSwitchKeepsFreeCoach` | A canceled or failed switch goes back to the state it came from, with Free Coach as the AI and the key it had | C-010 rule 6, D-014, FR-065 | `clear-the-key-last`, `a-stopped-switch-goes-back` |
| `No403MeansAnotherDevice` | No `403` leads to "Signed in on another device", also when the key read after a key-limit `403` is refused | C-010 rule 7, FR-018, C-004, CL-001, SC-009 | `a-403-is-not-a-401`, `a-refused-read-fails-the-reply` |
| `OutOfCreditsNeedsAThinRead` | Out of credits starts from a `402` or `403` only after a key read at or below the FR-048 line | C-010 rule 8, FR-048, D-019, SC-010 | `read-the-key-first`, `only-a-thin-read-runs-out` |
| `NoChatToCredits` | No chat message goes to the Credits service: not as a proxy, and not with the catalog read after a model failure | C-010 rule 9, D-005, FR-031 | `turns-go-to-openrouter`, `catalog-read-carries-no-chat` |
| `NoWorkingAtTheLineAfterSignIn` | A sign-in that ends with a current key at or below the FR-048 line, or with a `rotated` answer there while Free Coach or no other lane is selected, goes to OutOfCredits with that key | CL-005, CL-010, FR-012, FR-048 | `a-thin-rotation-runs-out` |
| `OutOfCreditsStaysOut` | Out of credits never goes back to Connected or Low by itself: a balance read that finds credits keeps it, with no low event | CL-004, FR-042 | `a-balance-read-keeps-out-of-credits` |
| `SignInKeepsTheSelectedLane` | A `noCredits` answer, and a `rotated` answer at or below the FR-048 line while another lane is selected, store no key. While another lane is selected, it stays, the sign-in goes back to Before, and no event fires; otherwise `noCredits` makes Free Coach the AI, out of credits | CL-009, CL-010, D-018, FR-012, FR-013 | `no-credits-keeps-the-selected-lane`, `a-thin-rotation-keeps-the-selected-lane`, `a-kept-lane-fires-nothing` |
| `ErasedKeepsAnotherLane` | After `erased`, another lane that is selected stays selected; only a selected Free Coach is cleared | CL-014, FR-066 | `erase-keeps-another-lane` |
| `OtherDeviceHasNoWorkingKey` | "Signed in on another device" never shows while this computer stores the account's current key: an answer for an earlier key is dropped | FR-017, FR-019, CL-019 | `drop-an-old-key-answer` |
| `OtherDeviceWaitsForTheAthlete` | "Signed in on another device" ends only by a sign-in, sign out, a switch or a delete; a late read or reply never ends it | CL-019, FR-017, FR-019 | `other-device-waits-for-the-athlete` |
| `WaitingGoes` | Once an AI works and no failed reply holds the queue, a waiting message goes by itself | B1, FR-045 | `key-read-times-out` |
| `FlowsEnd` | A sign-in and a delete always end, also when nobody answers | FR-015, FR-063 | `sign-in-times-out`, `erase-times-out` |

`TypeOK` and `Consistent` check the model itself: for example, no current key for an account that has no grant or is erased, no Free Coach key while another lane is selected, and out of credits with a key only at or below the FR-048 line.

`NoChatToCredits` checks a label: only the two planted breaks send a step with `call = "chat"`. The real check of rule 9 is SC-002's network capture in the end-to-end tests.

### The clarifications in the model

The rule names say what the design does. Each clarification of spec 005 that the model represents is a step of the model:

| CL | What the model does | Actions |
| --- | --- | --- |
| CL-001 | A refused (`401`) key read after a `402` or key-limit `403` is a failed read: the reply fails ("Free Coach is unavailable right now"). The next turn or balance read then moves Free Coach to "Signed in on another device". | `KeyReadAnswers` (rule `a-refused-read-fails-the-reply`), then `TurnRefused` or `BalanceRead` |
| CL-002 | A balance read with no whole credit left moves Connected straight to OutOfCredits. | `BalanceRead` |
| CL-003 | A sign-in that started from Paused and ends without a grant goes back to Paused. | `SignInStops`, `SignInTimesOut`, `SignInFails`, `SignInAnswerLost` (each goes to `back.state`) |
| CL-004 | A balance read in OutOfCredits that finds credits keeps OutOfCredits and fires no low event (`OutOfCreditsStaysOut`). The model has no step that raises the balance, so out of credits with a key is always at or below the FR-048 line (`Consistent`). | `BalanceRead` (rule `a-balance-read-keeps-out-of-credits`) |
| CL-005 | A `rotated` answer at or below the FR-048 line goes to OutOfCredits, not Low, while Free Coach or no other lane is selected (CL-010 covers another lane). | `Rotated` (rule `a-thin-rotation-runs-out`) |
| CL-006 | Erase keeps the event markers, as Sign out and a switch do. | `Erased` (rule `erase-keeps-the-markers`) |
| CL-007 | Delete Enduragent account waits while a sign-in runs, with or without a stored key, and its Google step counts as the running sign-in. A sign-in cannot start during a delete. | `AthleteConfirmsDelete` (rule `delete-waits-for-the-sign-in`), `AthleteStartsSignIn`, `EraseKeyRefused` |
| CL-008 | When the Credits service moved the key but its answer was lost, Desktop keeps the state it had, and the kept key is stale. A sign-in starts only from a state where no turn goes, so the next balance read shows "Signed in on another device". | `SignInAnswerLost`, then `BalanceRead` |
| CL-009 | A `noCredits` answer while another lane is selected keeps that lane, stores no key, fires no event, and goes back to Before (SignedOut or Paused). With Free Coach or no lane selected, it is the keyless OutOfCredits of D-018. | `NoCredits` (rule `no-credits-keeps-the-selected-lane`) |
| CL-010 | A `rotated` answer at or below the FR-048 line while another lane is selected is handled as in CL-009: that lane stays, Desktop stores no key, fires no event, and goes back to Before. The account keeps its grant and balance. "Selected" means the selected lane, whether or not its last reply worked. | `Rotated` (rule `a-thin-rotation-keeps-the-selected-lane`) |
| CL-014 | After `erased`, another lane that is selected stays selected. Only a selected Free Coach is cleared, so the AI choice shows (`ErasedKeepsAnotherLane`). | `Erased` (rule `erase-keeps-another-lane`) |
| CL-016 | While a delete's Google step runs, no sign-in starts, and the second-click step brings only a sign-in to the front, never the delete's Google step. `OneSignInAtATime` counts the delete's Google step. | `AthleteStartsSignIn`, `AthleteClicksGoogleAgain` |
| CL-019 | A balance read, key read or reply that started before the `401` and lands after it keeps "Signed in on another device" (`OtherDeviceWaitsForTheAthlete`). | `LateAnswer` (rule `other-device-waits-for-the-athlete`) |
| CL-020 | A key read above the FR-048 line in the low band moves Connected to Low and fires `free_credits_low` once. | `KeyReadAnswers` |
| CL-021 | A `401` on a turn that comes back in OutOfCredits with a key moves Free Coach to "Signed in on another device". | `TurnRefused` |

The model fires `free_credits_exhausted` when a `rotated` answer goes to OutOfCredits (CL-005), as it does for every other answer that moves Free Coach to OutOfCredits. A `noCredits` or thin `rotated` answer that keeps another lane (CL-009, CL-010) fires nothing.

CL-010 extends CL-009 to a `rotated` answer at or below the FR-048 line, so one sign-in never trades a selected lane for Free Coach that cannot reply. With Free Coach or no lane selected, that answer still selects Free Coach, out of credits with the new key (CL-005).

### What must happen in the end

Fair steps are what Desktop does by itself: it sends a waiting message, its own timeouts end a sign-in, an erase and a key read, and a reply ends (verify-desktop-chat proves `EveryReplyEnds`). The athlete, Google, the Credits service, OpenRouter's choice of answer and the second computer are not fair. So `WaitingGoes` assumes that an AI keeps working from some moment on: without that, OpenRouter or the second computer could hold Free Coach back for ever, and no design can send the message.

"An AI works" leaves out Free Coach at the `thin` band, where OpenRouter can refuse every turn with a `402`. So `WaitingGoes` checks nothing in Low at or below the FR-048 line.

## What the model leaves out

- **The catalog.** The subtitle, when the catalog is read (FR-006 to FR-008), and a model change. A model failure always fails the reply; the retry with a new model (FR-024) is not modeled.
- **The reply cost.** The balance on this computer changes only through a balance read, a key read or a sign-in. "The lower of two balances wins" needs a test.
- **A failed balance read.** It changes nothing, so it is not a step. The "not updated" hint needs a test.
- **A balance that goes up.** Buy credits is not modeled, so OutOfCredits never goes back to Low or Connected on a higher read.
- **Another Google account on this computer.** Each run has one account, so `granted` comes at most once per run. With two accounts, D-015 lets an event fire twice for one grant: account A fires `free_credits_exhausted`, account B's `granted` resets the markers, and then account A's `rotated` or `noCredits` fires it again. Rule 3 holds for one account only.
- **"Used Free Coach before".** Delete from Settings › Privacy is offered when the account has or had a grant, so the model also offers it after `erased`. CL-015 does not, so this is more than the design.
- **A grant or erase answer after Desktop stopped waiting.** A sign-in or an erase gets its answer in one step, or Desktop stops waiting (cancel or timeout) and no answer comes. A late `granted` or `erased` after a cancel or a timeout is not modeled. A late turn answer and a late key read are.
- **Turns during a flow.** No turn starts during a sign-in, a switch or a delete. A turn that is already out can still answer; a refusal then only puts the message back.
- **Opening a flow during another.** A sign-in cannot start during a delete or a switch, and a delete cannot start during a switch. A delete during a sign-in, with or without a stored key, is a step that the rule `delete-waits-for-the-sign-in` blocks.
- **Late answers during a flow.** A balance read, key read, reply or `401` that lands during a sign-in or a delete changes Before in the reducer: for example, a thin key read during a delete makes Before OutOfCredits. Spec 005 accepts this (the note after CL-021). The model drops it, so the flow ends in Before as it was.
- **Two out-of-credits lines.** The sign-in uses the fixed FR-048 line; the key read after a `402` uses the threshold from the model's price (`threshold.ts`). The model has one `thin` band for both.
- **Another lane connected during a sign-in or a delete.** The reducer's `switch-committed` then clears the record; the model selects no other lane during a flow.
- **Continue with Google from Connected or Low.** The renderer offers it only in SignedOut, Paused, OutOfCredits and OtherDevice; the reducer would start a sign-in from any state with no flow.
- **A key slot that does not go.** Sign out refuses when the slot stays ("not finished"), erase retries the slot without a limit, and a switch retries for a while and leaves the rest to the next launch. The model removes the key in one step, so `FlowsEnd` assumes that the slot goes in the end.
- **The four existing lanes.** One "other" AI stands for them. It can reply or show the shared free-model offer.
- **Buy credits, the daily spend limit, the Telegram bot, the usage data switch, a credential store reset and the words on the screen.** They do not change the Free Coach state.

## Bounds

| | Messages | Accounts | Outside events in one run |
| --- | ---: | ---: | ---: |
| `FreeCoach.cfg` | 3 | 1 | no limit |

The athlete writes at most `Msgs` messages. With 3 messages every Free Coach step of the full model is reached; 4 messages add none. The balance only goes down, so the state space is finite without a limit on outside events. The design run has about 12 thousand distinct states.

## The statechart

Read a broken rule, or draw the model, with the pstack `/statechart` skill. Give it `model/FreeCoach.tla` and `model/view.ts`. For the chart, give it `model/FreeCoachChart.cfg`; for a bug path, give it the config that `check.ts` writes for that break.

`FreeCoachChart.cfg` is for drawing only. The full model has more states than `/statechart` draws, so this config uses `VIEW ChartView`, and TLC explores one state for each value of the view. The view keeps what decides which Free Coach step can come next: which other AI is selected only in a sign-in and the states it starts from, and a waiting message only when no other AI is selected, so the chart stays under the 500 states that `/statechart` draws. To confirm that the drawing has every step, run TLC with `-dump dot,actionlabels` on `FreeCoach.cfg` (no view) and on `FreeCoachChart.cfg`, and compare the Free Coach steps (state before, state after, action) of both graphs: they must be the same set. With this model both have 102, and the chart has 494 states. Do the comparison again when the model changes.

The chart draws only steps that change the Free Coach state. The spec diagram's self-loops are in the model but not on the chart: Connected and Low stay where they are after a `402` or key-limit `403` whose key read is above the FR-048 line, or failed.

## Code this model is for

A change to any of these files reruns this model:

- `packages/coach/src/free-coach/machine.ts` (the reducer: each action of the model is one transition there)
- `packages/coach/src/free-coach/service.ts` (balance reads, the events, the engine port)
- `packages/coach/src/free-coach/balance.ts` (the balance bands)
- `packages/coach/src/free-coach/threshold.ts` (the FR-048 line)
- `packages/coach/src/free-coach/key-status.ts` (the key read)
- `packages/coach/src/free-coach/wire.ts` (the engine port of the service)
- `packages/coach/src/free-coach/record.ts` (the stored markers and the other-device flag)
- `packages/engine/src/agent/coach-turn-failure.ts` (a `401` goes to `keyRefused` with the turn's key; `402` and key-limit `403` go to `paymentRequired`)
- `packages/engine/src/free-coach-port.ts` (the port between the engine and the service)
- `packages/coach-contract/src/free-coach.ts` (the record: markers, used before)
- `packages/coach-contract/src/llm-provider.ts` (the provider value)
- `packages/core/src/agent/free-coach-failure.ts` (`401`, `402` and `403` for Free Coach)
- `packages/core/src/agent/token-utils.ts` (`401` and `403`)
- `packages/core/src/auth/loopback-sign-in.ts` (the Google sign-in)
- `packages/core/src/free-coach/credits-client.ts` (the Credits service client)
- `packages/engine/src/chat-queue-hold.ts` (waiting messages)
- `apps/desktop/src/main/free-coach/flows.ts` (sign-in, erase, switch and sign out)
- `apps/desktop/src/main/free-coach/google-sign-in.ts` (the Google step)
- `apps/desktop/src/main/free-coach/runtime-request.ts` (the runtime request of each apply, also both `noCredits` applies)
- `apps/desktop/src/main/free-coach/runtime-retry.ts` (the retry of a refused runtime step)
- `apps/desktop/src/main/free-coach/ipc-guard.ts` (the other channels refuse the key slot)
- `apps/desktop/src/main/free-coach/switch-commit.ts` (the key goes after the new lane connects)
- `apps/desktop/src/main/credential-runtime.ts` (the switch hook: only an applied switch commits)
- `apps/desktop/src/main/credential-vault.ts` (the key slot)
- `apps/desktop/src/main/openrouter-free-route.ts` (the shared free-model offer guard)
- `apps/desktop-renderer/src/coach-chat/notice.ts` (the Chat notices)
- `apps/desktop-renderer/src/onboarding/lanes.ts` (the lanes)

The sync commit and the fingerprints are in `references/code-sync.json`.

## The link to the code

`scripts/facts.ts` says what the model expects of the code. `scripts/check.ts` checks it before it runs TLC; `--only link` runs only this part, in about a second.

- **The reducer's table.** `scripts/reducer.ts` runs `stepFreeCoach` from `packages/coach/src/free-coach/machine.ts` on every place of the model and every input that the reducer takes. A place (`CASES`) is the state, Before, the selected lane, the key and the event markers. Main changes the key and the lane before it reports an event, so a place uses the key and lane that the reducer sees then. `expected()` is the model's step list in reducer terms: for each cell it names the model action, the state after, Before, the event and the markers. A cell that differs fails the check and names its rules. The credits of each band come from the reducer's own lines.
- **Cells that are not compared.** Cells that the model leaves out (see [What the model leaves out](#what-the-model-leaves-out)), and cells that main never sends (an end before a start, an answer with a key that main has not stored), are counted and not compared. `--trace` lists them by reason.
- **The step list.** TLC dumps the design's state graph (`-dump dot,actionlabels`). Each expected step must be a step of the graph. Each step of the graph that changes the Free Coach state must be expected by a reducer cell, or its action must have an owner in `OWNERS`: the switch, the chat queue, the shared offer, or the second computer. Each action of `Next` must be one of the two.
- **The guards.** Main, not the reducer, keeps some rules, so `GUARDS` reads them from the code: one sign-in at a time and a delete that waits (`flows.ts`), the kept lane before any key is written, erase and sign out that report only after the slot is gone, the switch that removes the slot after the new lane (`switch-commit.ts`), the `403` mapping (`free-coach-failure.ts`), the key read before the credit check (`service.ts`), the key tag on every read and refused turn (`service.ts`, `balance.ts`, `coach-turn-failure.ts`), and the three timeouts. `NOT_READ` names the four rules that no code fact reads, and why.
- **A code change that breaks a rule.** check.ts takes out every rule that a differing cell or a broken guard carries, and runs TLC on the design. The property of that rule breaks, with its trace.
- **Fingerprints.** `COVERED` names each function that a model action describes. `references/code-sync.json` keeps their fingerprints (the code without comments) at the sync commit. Any change is STALE, also one that keeps the table: read the change against `FreeCoach.tla` and `facts.ts`, fix what differs, commit, then run `--confirm`, which records the new fingerprints at `HEAD`.

Every rule of `AllRules` is read by a reducer cell or a guard, or is named in `NOT_READ`; check.ts fails otherwise.

| Model action | Code |
| --- | --- |
| `AthleteStartsSignIn` | `flows.ts` `signIn()` reports `sign-in-started`; `machine.ts` `startFlow` |
| `Granted`, `Rotated` | `flows.ts` `grantOutcome()` stores the key first; `machine.ts` `signInEnded` |
| `Rotated` and `NoCredits` with another lane | `flows.ts` `grantOutcome()` and `noCreditsOutcome()` answer `noCreditsKept`; `machine.ts` `endedWithoutCredits` |
| `NoCredits` | `flows.ts` `noCreditsOutcome()`; `machine.ts` `signInEnded` |
| `GrantsPaused`, `SignInStops`, `SignInTimesOut`, `SignInFails`, `SignInAnswerLost` | `flows.ts` `runSignIn()` and `signInFailure()`; `machine.ts` `signInEnded` |
| `SignInAnswerLost` (`not-saved`) | `flows.ts` `grantOutcome()` when the vault refuses or is unsure about the new key, or when it cannot read the selected lane after a `rotated` answer at or below the FR-048 line; `machine.ts` `signInEnded` |
| `SignInAnswerLost` (`not-switched`) | `flows.ts` `grantOutcome()` when the vault stores the new key but the runtime does not take it; `machine.ts` `signInEnded` |
| `SignInFails` (`noCreditsUnchanged`) | `flows.ts` `noCreditsOutcome()` when it cannot read the selected lane, remove the old slot, or select the keyless Free Coach; `machine.ts` `endedWithoutCredits` |
| `AthleteConfirmsDelete`, `EraseKeyRefused`, `EraseSignInDone` | `flows.ts` `deleteAccount()` and `runDelete()`; `machine.ts` `startFlow` and `onEvent` |
| `Erased`, `EraseFails`, `EraseAnswerLost`, `EraseSignInStops`, `EraseTimesOut` | `flows.ts` `runDelete()` and `afterErased()`; `machine.ts` `deleteEnded` |
| `NewLaneConnects`, `AthleteLeavesPaused`, `AthleteConnectsOwnAi` | `switch-commit.ts` `afterLlmApplied()` sends `switch-committed`; `machine.ts` `leave` |
| `AthleteSignsOut` | `flows.ts` `signOut()`; `machine.ts` `leave` |
| `BalanceRead` | `service.ts` balance reads; `machine.ts` `afterRead` and `withCredits` |
| `KeyReadAnswers`, `KeyReadTimesOut` | `service.ts` `paymentRequired()`; `machine.ts` `afterCreditCheck` |
| `TurnRefused` (`401`) | `service.ts` `keyRefused()`; `machine.ts` `move` |
| `ReplyArrives` | `service.ts` `replyFinished()`; `machine.ts` `afterReply` |
| `OldKeyAnswerLands` | `service.ts` tags reads, key reads and `keyRefused({ key })` with `keyIdOf`; `coach-turn-failure.ts` passes the turn's key; `machine.ts` `move` drops an answer whose `keyId` is not the stored key |
| `LateAnswer` | `service.ts` balance reads, `paymentRequired()` and `replyFinished()`; `machine.ts` `withCredits`, `afterCreditCheck` and `afterReply` keep `otherDevice` |

## When a rule breaks

Read the trace first. If the design allows every step, the design has a bug: change the spec and the model together. If the design forbids a step, fix the model. Do not weaken a property, and do not take a rule out of `FreeCoach.cfg`, to make TLC pass.
