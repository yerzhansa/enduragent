// What model/FreeCoach.tla says about the Free Coach code, in one place.
// - SITUATIONS and expected(): the model's step list in reducer terms. check.ts runs
//   the reducer (packages/coach/src/free-coach/machine.ts) on each situation and input
//   and compares its answer with expected().
// - OWNERS: the model actions that another part of Desktop or the outside world owns.
// - GUARDS: rules that flows.ts and the other files keep, read from their code.
// - COVERED: the code each action describes; check.ts fingerprints it (STALE, --confirm).
import type { Band, Before, Fc, Input, Lane, Mark, Read, Situation } from "./reducer.ts";

export type Step = Fc | "Switching";

export type Expect =
  /** The reducer must give this answer. With actions, one of them is a step of the model;
   * with none, the model has no such step but the reducer must still do it. */
  | {
      readonly kind: "step";
      readonly actions: readonly string[];
      readonly from: Step;
      readonly to: Fc;
      readonly before: Before;
      readonly fire?: Mark;
      readonly reset?: boolean;
      readonly refused?: boolean;
      readonly rules: readonly string[];
    }
  /** No step: the reducer keeps the state, fires nothing and keeps the markers. */
  | { readonly kind: "none"; readonly refused?: boolean; readonly rules: readonly string[] }
  /** The model leaves this out (../SKILL.md "What the model leaves out"). */
  | { readonly kind: "left-out"; readonly why: string };

export interface Case extends Situation {
  /** The step the model takes, as the reducer sees it (Switching is Before with the new lane). */
  readonly step: Step;
  /** The key that Before held. */
  readonly beforeKey: boolean;
  /** The key and lane are Before's own, not the ones main set just before it reported. */
  readonly own: boolean;
  /** Main changed the key or the lane before it reported the event; only these inputs come then. */
  readonly only?: readonly Input["kind"][];
}

const STEADY: readonly Before[] = ["Connected", "Low", "OutOfCredits", "OtherDevice"];
const MARKS: readonly (readonly Mark[])[] = [[], ["low"], ["exhausted"], ["low", "exhausted"]];
const ERASE: readonly Fc[] = ["EraseWithKey", "GoogleForErase", "EraseWithCode"];

/** The places of the model, with the key and lane the reducer sees there. */
export const CASES: readonly Case[] = (() => {
  const own: readonly (readonly [Before, Lane, boolean])[] = [
    ["SignedOut", "none", false],
    ["SignedOut", "other", false],
    ["Paused", "none", false],
    ["Paused", "other", false],
    ["Connected", "free", true],
    ["Low", "free", true],
    ["OutOfCredits", "free", true],
    ["OutOfCredits", "free", false],
    ["OtherDevice", "free", true],
  ];
  const cases: Case[] = [];
  const add = (c: Case) => cases.push(c);
  for (const [before, lane, key] of own) {
    add({ step: before, fc: before, before, lane, key, beforeKey: key, own: true });
    // Sign out removes the slot first, then reports signed-out.
    if (key)
      add({
        step: before,
        fc: before,
        before,
        lane,
        key: false,
        beforeKey: key,
        own: false,
        only: ["signed-out"],
      });
    // A switch reaches the reducer only after the new lane is applied.
    if (STEADY.includes(before))
      for (const k of [true, false])
        add({
          step: "Switching",
          fc: before,
          before,
          lane: "other",
          key: k,
          beforeKey: key,
          own: false,
          only: ["switch-committed"],
        });
    // A sign-in, from the places that offer it, with the key and lane main reports each answer with.
    if (before !== "Connected" && before !== "Low") {
      const lanes: (readonly [Lane, boolean])[] = [
        [lane, key],
        ["free", true],
        ["free", false],
      ];
      if (lane !== "free") lanes.push(["other", false]);
      for (const [l, k] of new Map(
        lanes.map((entry) => [`${entry[0]}${entry[1]}`, entry]),
      ).values())
        add({
          step: "SigningIn",
          fc: "SigningIn",
          before,
          lane: l,
          key: k,
          beforeKey: key,
          own: l === lane && k === key,
        });
    }
    // A delete, with the key and lane before and after main removed the slot.
    if (before === "Paused") continue;
    for (const fc of ERASE) {
      if (fc === "EraseWithKey" && !key) continue;
      const lanes: (readonly [Lane, boolean])[] = [[lane, key]];
      if (lane === "free") lanes.push(["free", false]);
      for (const [l, k] of lanes) {
        const ownLane = l === lane && k === key;
        // Main removes the slot only after erased, and then reports delete-ended.
        add({
          step: fc,
          fc,
          before,
          lane: l,
          key: k,
          beforeKey: key,
          own: ownLane,
          ...(ownLane ? {} : { only: ["delete-ended"] }),
        });
      }
    }
  }
  // The markers: Low always has the low marker and OutOfCredits the exhausted one (EachEventOncePerGrant).
  const marked: Case[] = [];
  const unique = new Map(cases.map((c) => [JSON.stringify(c), c]));
  for (const c of unique.values())
    for (const marks of MARKS) {
      if (c.before === "Low" && !marks.includes("low")) continue;
      if (c.before === "OutOfCredits" && !marks.includes("exhausted")) continue;
      marked.push({ ...c, marks });
    }
  return marked;
})();

const LATE =
  "A balance read, key read, reply or 401 that lands during a sign-in or a delete changes Before in the reducer; the model drops it";
const UP =
  "A balance that goes up (Buy credits) is left out: in the model the balance only goes down";
const ORDER = "Main reports a flow's end only after its start, and the delete phases in order";
const REPORTED = "Main reports this answer only with other values of the key and lane";

const bandState = (band: Band): Before =>
  band === "plenty" ? "Connected" : band === "low" ? "Low" : "OutOfCredits";
const fireOf = (state: Before): Mark | undefined =>
  state === "Low" ? "low" : state === "OutOfCredits" ? "exhausted" : undefined;

/** What the model does with an input in a place, in reducer terms. */
export function expected(c: Case, input: Input): Expect {
  if (c.only !== undefined && !c.only.includes(input.kind))
    return { kind: "left-out", why: "Main sends only one event in this moment" };
  const B = c.before;
  const signingIn = c.step === "SigningIn";
  const deleting = ERASE.includes(c.step as Fc);
  const flow = signingIn || deleting;
  const freeKey = c.lane === "free" && c.key;
  const none = (rules: readonly string[] = [], refused?: boolean): Expect =>
    refused === undefined ? { kind: "none", rules } : { kind: "none", rules, refused };
  const step = (
    actions: readonly string[],
    to: Fc,
    rest: Partial<Extract<Expect, { kind: "step" }>> = {},
  ): Expect => ({
    kind: "step",
    actions,
    from: c.step,
    to,
    before: to === "SigningIn" || ERASE.includes(to) ? B : (to as Before),
    rules: [],
    ...rest,
  });
  const backToBefore = (rules: readonly string[]): Expect =>
    step([], B, { before: B, refused: true, rules });
  const reported: Expect = { kind: "left-out", why: REPORTED };

  switch (input.kind) {
    case "sign-in-started":
      if (flow) return none(["one-sign-in"], true);
      if (c.step === "Connected" || c.step === "Low")
        return {
          kind: "left-out",
          why: "Desktop offers Continue with Google only in SignedOut, Paused, OutOfCredits and OtherDevice",
        };
      return step(["AthleteStartsSignIn"], "SigningIn");
    case "sign-in-phase":
      return none();
    case "sign-in-ended": {
      if (deleting) return none([], true);
      if (!signingIn) return { kind: "left-out", why: ORDER };
      if ("band" in input) {
        const thin = input.band === "thin" || input.band === "empty";
        if (input.status === "rotated" && thin && c.lane === "other")
          return step(["Rotated"], B, {
            before: B,
            rules: ["a-thin-rotation-keeps-the-selected-lane", "a-kept-lane-fires-nothing"],
          });
        if (!freeKey) return reported;
        const to = bandState(input.band);
        const fire = fireOf(to);
        const rotated = input.status === "rotated";
        const rules = rotated
          ? [
              "rotation-keeps-the-markers",
              "check-the-marker",
              ...(thin ? ["a-thin-rotation-runs-out"] : []),
            ]
          : ["check-the-marker"];
        const rest = { rules, reset: !rotated, ...(fire === undefined ? {} : { fire }) };
        // The model's grant always leaves plenty; the reducer must still treat a smaller grant the same way.
        return step(
          rotated || input.band === "plenty" ? [rotated ? "Rotated" : "Granted"] : [],
          to,
          rest,
        );
      }
      switch (input.status) {
        case "noCredits":
          if (c.lane === "free" && !c.key)
            return step(["NoCredits"], "OutOfCredits", {
              fire: "exhausted",
              rules: ["check-the-marker"],
            });
          return reported;
        case "noCreditsKept":
          if (c.lane === "other")
            return step(["NoCredits"], B, {
              before: B,
              rules: ["no-credits-keeps-the-selected-lane", "a-kept-lane-fires-nothing"],
            });
          return reported;
      }
      if (!c.own) return reported;
      switch (input.status) {
        case "paused":
          return step(["GrantsPaused"], "Paused");
        case "canceled":
          return step(["SignInStops"], B, { before: B });
        case "not-finished":
          return step(["SignInTimesOut", "SignInAnswerLost"], B, { before: B });
        case "not-saved":
        case "not-switched":
          return step(["SignInAnswerLost"], B, { before: B });
        case "noCreditsUnchanged":
          return step(["SignInFails"], B, { before: B });
        default:
          return step(["SignInFails"], B, { before: B });
      }
    }
    case "delete-started":
      if (signingIn) return none(["delete-waits-for-the-sign-in"], true);
      if (deleting) return none([], true);
      if (c.step === "Switching")
        return { kind: "left-out", why: "No delete starts during a switch" };
      if (c.step === "Paused")
        return {
          kind: "left-out",
          why: "Privacy offers Delete only after Free Coach was used; Paused comes before a first grant",
        };
      return step(["AthleteConfirmsDelete"], freeKey ? "EraseWithKey" : "GoogleForErase");
    case "delete-phase": {
      if (!deleting) return none([], true);
      const to =
        input.phase === "erase-with-key"
          ? "EraseWithKey"
          : input.phase === "google-for-erase"
            ? "GoogleForErase"
            : "EraseWithCode";
      if (to === c.step) return none();
      if (c.step === "EraseWithKey" && to === "GoogleForErase")
        return step(["EraseKeyRefused"], to);
      if (c.step === "GoogleForErase" && to === "EraseWithCode")
        return step(["EraseSignInDone"], to);
      return { kind: "left-out", why: ORDER };
    }
    case "delete-ended": {
      if (signingIn) return none([], true);
      if (!deleting) return { kind: "left-out", why: ORDER };
      const google = c.step === "GoogleForErase";
      if (input.outcome === "erased") {
        if (google) return { kind: "left-out", why: ORDER };
        if (c.key) return backToBefore(["erase-removes-the-key"]);
        return step(["Erased"], "SignedOut", { rules: ["erase-keeps-the-markers"] });
      }
      if (!c.own) return reported;
      if (input.outcome === "failed")
        return step(
          google
            ? ["EraseSignInStops", "EraseTimesOut"]
            : ["EraseFails", "EraseAnswerLost", "EraseTimesOut"],
          B,
          { before: B },
        );
      return step(google ? ["EraseSignInStops"] : [], B, { before: B });
    }
    case "switch-committed":
      if (c.lane === "free") return none(["a-stopped-switch-goes-back"], true);
      if (flow)
        return {
          kind: "left-out",
          why: "The model selects no other lane during a sign-in or a delete",
        };
      if (c.step === "Switching") return step(["NewLaneConnects"], "SignedOut");
      if (c.step === "Paused") return step(["AthleteLeavesPaused"], "SignedOut");
      return step(["AthleteConnectsOwnAi"], "SignedOut");
    case "signed-out":
      if (flow) return { kind: "left-out", why: "flows.ts refuses Sign out while a flow runs" };
      if (c.key) return none(["sign-out-removes-the-key"], true);
      if (c.step === "SignedOut") return none();
      if (c.step === "Paused")
        return { kind: "left-out", why: "Sign out shows only while Free Coach is the AI" };
      return step(["AthleteSignsOut"], "SignedOut", { rules: ["sign-out-keeps-the-markers"] });
    case "key-lost":
      return { kind: "left-out", why: "A credential store reset is left out" };
    case "catalog":
    case "focus":
      return none();
    case "balance":
      if (!freeKey) return none([], true);
      if (input.old) return oldKeyAnswer(c, flow, step, none);
      if (flow) return { kind: "left-out", why: LATE };
      return balanceRead(c, input.read, step, none);
    case "credit-check":
      if (!freeKey) return none([], true);
      if (input.old) return oldKeyAnswer(c, flow, step, none);
      if (flow) return { kind: "left-out", why: LATE };
      return keyRead(c, input.read, step, none);
    case "reply":
      if (!freeKey) return none([], true);
      if (flow) return { kind: "left-out", why: LATE };
      if (c.step === "OtherDevice") return lateAnswer(step);
      return c.step === "Connected" || c.step === "Low"
        ? step(["ReplyArrives"], c.step as Fc)
        : none();
    case "turn-refused":
      if (!freeKey) return none([], true);
      if (input.old) return oldKeyAnswer(c, flow, step, none);
      if (flow) return { kind: "left-out", why: LATE };
      return c.step === "OtherDevice" ? none() : step(["TurnRefused"], "OtherDevice");
  }
}

type StepFn = (
  actions: readonly string[],
  to: Fc,
  rest?: Partial<Extract<Expect, { kind: "step" }>>,
) => Expect;
type NoneFn = (rules?: readonly string[], refused?: boolean) => Expect;

/** An answer for a key this computer no longer stores changes nothing. The model's
 * OldKeyAnswerLands needs the current key, which OtherDevice and a flow do not show. */
function oldKeyAnswer(c: Case, flow: boolean, step: StepFn, none: NoneFn): Expect {
  const rules = ["drop-an-old-key-answer"];
  if (flow || c.step === "OtherDevice") return none(rules, true);
  return step(["OldKeyAnswerLands"], c.step as Fc, { rules, refused: true });
}

/** CL-019: an answer that started before the 401 never leaves OtherDevice. */
const lateAnswer = (step: StepFn): Expect =>
  step(["LateAnswer"], "OtherDevice", { rules: ["other-device-waits-for-the-athlete"] });

function balanceRead(c: Case, read: Read, step: StepFn, none: NoneFn): Expect {
  const at = c.step;
  if (read === "failed") return none();
  if (at === "OtherDevice") return read === "refused" ? none() : lateAnswer(step);
  if (read === "refused") return step(["BalanceRead"], "OtherDevice");
  if (read === "empty")
    return step(["BalanceRead"], "OutOfCredits", {
      fire: "exhausted",
      rules: ["check-the-marker"],
    });
  if (at === "Connected")
    return read === "plenty"
      ? step(["BalanceRead"], "Connected")
      : step(["BalanceRead"], "Low", { fire: "low", rules: ["check-the-marker"] });
  if (read === "plenty" || (at === "OutOfCredits" && read === "low"))
    return { kind: "left-out", why: UP };
  if (at === "Low") return step(["BalanceRead"], "Low");
  return step(["BalanceRead"], "OutOfCredits", { rules: ["a-balance-read-keeps-out-of-credits"] });
}

function keyRead(c: Case, read: Read, step: StepFn, none: NoneFn): Expect {
  const at = c.step;
  if (at === "OtherDevice")
    return read === "failed" || read === "refused" ? none() : lateAnswer(step);
  if (at === "OutOfCredits")
    return read === "plenty" || read === "low" ? { kind: "left-out", why: UP } : none();
  if (read === "failed")
    return step(["KeyReadAnswers", "KeyReadTimesOut"], at as Fc, { rules: ["read-the-key-first"] });
  if (read === "refused")
    return step(["KeyReadAnswers"], at as Fc, { rules: ["a-refused-read-fails-the-reply"] });
  if (read === "thin" || read === "empty")
    return step(["KeyReadAnswers"], "OutOfCredits", {
      fire: "exhausted",
      rules: ["check-the-marker"],
    });
  if (at === "Low" && read === "plenty") return { kind: "left-out", why: UP };
  if (at === "Connected" && read === "low")
    return step(["KeyReadAnswers"], "Low", {
      fire: "low",
      rules: ["only-a-thin-read-runs-out", "check-the-marker"],
    });
  return step(["KeyReadAnswers"], at as Fc, { rules: ["only-a-thin-read-runs-out"] });
}

/** Model actions that the reducer does not own, and who owns them. */
export const OWNERS: Readonly<Record<string, string>> = {
  AthleteWrites:
    "the chat queue (packages/engine/src/chat-queue-hold.ts); no Free Coach state changes",
  AthleteRetries: "the chat queue (packages/engine/src/chat-queue-hold.ts)",
  AthleteDiscards: "the chat queue (packages/engine/src/chat-queue-hold.ts)",
  SendTurn: "the engine sends a Free Coach turn to OpenRouter; no Free Coach state changes",
  AthleteAnswersTheOffer:
    "the shared free-model offer (apps/desktop/src/main/openrouter-free-route.ts)",
  OwnAiReplies: "the four existing lanes",
  OwnAiOffersTheFreeModel:
    "the shared free-model offer (apps/desktop/src/main/openrouter-free-route.ts)",
  AthleteClicksGoogleAgain: "flows.ts signIn() answers reopened (guard one-sign-in)",
  AthleteStartsSwitch:
    "the switch runs in apps/desktop/src/main/credential-runtime.ts; the reducer hears only switch-committed",
  SwitchStops: "a stopped switch sends nothing (apps/desktop/src/main/free-coach/switch-commit.ts)",
  SecondComputerTakesTheKey: "a second computer, outside Desktop",
  SecondComputerSpends: "a second computer, outside Desktop",
  SecondComputerDeletes: "a second computer, outside Desktop",
};

/** Rules that live outside the reducer's table, read from the code that keeps them. */
export interface Guard {
  readonly rules: readonly string[];
  readonly says: string;
  /** file and dotted name of each declaration the guard reads. */
  readonly reads: readonly (readonly [file: string, code: string])[];
  readonly holds: (...code: readonly string[]) => boolean;
}

const FLOWS = "apps/desktop/src/main/free-coach/flows.ts";
const SERVICE = "packages/coach/src/free-coach/service.ts";
const SWITCH = "apps/desktop/src/main/free-coach/switch-commit.ts";
const FAILURE = "packages/core/src/agent/free-coach-failure.ts";
const ENGINE_FAILURE = "packages/engine/src/agent/coach-turn-failure.ts";
const BALANCE = "packages/coach/src/free-coach/balance.ts";
const GOOGLE = "apps/desktop/src/main/free-coach/google-sign-in.ts";
const KEY_STATUS = "packages/coach/src/free-coach/key-status.ts";
const CREDITS = "packages/core/src/free-coach/credits-client.ts";
const MACHINE = "packages/coach/src/free-coach/machine.ts";

const before = (text: string, first: RegExp, second: RegExp): boolean => {
  const a = text.search(first);
  const b = text.search(second);
  return a >= 0 && b >= 0 && a < b;
};

export const GUARDS: readonly Guard[] = [
  {
    rules: ["one-sign-in"],
    says: "signIn() brings a running sign-in to the front and starts no second one",
    reads: [[FLOWS, "createFreeCoachFlows.signIn"]],
    holds: (signIn) =>
      before(
        signIn,
        /current\?\.kind === "sign-in"\) \{[\s\S]*?return \{ status: "reopened" \};? \}/,
        /begin\("sign-in"\)/,
      ) &&
      before(
        signIn,
        /if \(current !== null\) return \{ status: "refused", reason: "busy" \}/,
        /begin\("sign-in"\)/,
      ),
  },
  {
    rules: ["delete-waits-for-the-sign-in"],
    says: "deleteAccount() refuses while a sign-in or another flow runs",
    reads: [[FLOWS, "createFreeCoachFlows.deleteAccount"]],
    holds: (deleteAccount) =>
      before(
        deleteAccount,
        /if \(running !== null\) return \{ status: "refused", reason: "busy" \}/,
        /begin\("delete"\)/,
      ),
  },
  {
    rules: ["a-thin-rotation-keeps-the-selected-lane"],
    says: "a rotated answer at or below the sign-in line keeps another selected lane before any key is written",
    reads: [
      [FLOWS, "createFreeCoachFlows.grantOutcome"],
      [FLOWS, "anotherLane"],
    ],
    holds: (grant, another) =>
      /provider !== undefined && provider !== FREE_COACH_PROVIDER/.test(another) &&
      before(
        grant,
        /answer\.status === "rotated" && answer\.remainingCredits <= FREE_COACH_SIGN_IN_LINE_CREDITS[\s\S]*if \(anotherLane\(selection\.provider\)\) return KEPT;/,
        /vault\.writeCredential\(/,
      ),
  },
  {
    rules: ["no-credits-keeps-the-selected-lane"],
    says: "a noCredits answer keeps another selected lane before the slot or the selection changes",
    reads: [[FLOWS, "createFreeCoachFlows.noCreditsOutcome"]],
    holds: (noCredits) =>
      before(noCredits, /if \(anotherLane\(selection\.provider\)\) return KEPT;/, /removeSlot\(/) &&
      before(noCredits, /if \(anotherLane\(selection\.provider\)\) return KEPT;/, /apply\(/),
  },
  {
    rules: ["keep-the-key-until-erased"],
    says: "a delete removes the slot only after an erased answer",
    reads: [[FLOWS, "createFreeCoachFlows.runDelete"]],
    holds: (runDelete) =>
      !/removeSlot\(|deleteCredential\(/.test(runDelete) &&
      /if \(erased\.ok\) return afterErased\(\);/.test(runDelete) &&
      before(
        runDelete,
        /if \(signedIn\.kind !== "exchanged" \|\| !signedIn\.value\.ok\) return "failed";/,
        /return afterErased\(\);\s*\}$/,
      ),
  },
  {
    rules: ["erase-removes-the-key"],
    says: "afterErased() reports erased only after the slot is gone",
    reads: [[FLOWS, "createFreeCoachFlows.afterErased"]],
    holds: (afterErased) =>
      before(
        afterErased,
        /if \(!slotGone\(await removeSlot\(null\)\)\) return "failed";/,
        /return "erased";/,
      ),
  },
  {
    rules: ["erase-keeps-another-lane"],
    says: "afterErased() removes only the Free Coach slot and leaves the selected lane alone",
    reads: [[FLOWS, "createFreeCoachFlows.afterErased"]],
    holds: (afterErased) => !/apply\(|applyExplicit|writeCredential/.test(afterErased),
  },
  {
    rules: ["sign-out-removes-the-key"],
    says: "signOut() reports signed-out only after the slot is gone",
    reads: [[FLOWS, "createFreeCoachFlows.signOut"]],
    holds: (signOut) =>
      before(
        signOut,
        /if \(!slotGone\(removed\)\) return \{ status: "refused", reason: "not-finished" \};/,
        /report\(\{ kind: "signed-out" \}\)/,
      ),
  },
  {
    rules: ["clear-the-key-last", "switch-removes-the-key"],
    says: "the slot goes only after another lane is applied, and a launch removes a slot that no lane selects",
    reads: [
      [SWITCH, "createFreeCoachSwitchCommit.afterLlmApplied"],
      [SWITCH, "createFreeCoachSwitchCommit.removeUnselectedSlot"],
    ],
    holds: (applied, unselected) =>
      before(applied, /if \(provider === FREE_COACH_PROVIDER\) return;/, /enqueue\(removeSlot\)/) &&
      /if \(selected === undefined \|\| selected === FREE_COACH_PROVIDER\) return;\s*await removeSlot\(\);/.test(
        unselected,
      ),
  },
  {
    rules: ["a-403-is-not-a-401"],
    says: "a 403 is a credit check or a model failure, and only a 401 is an auth failure",
    reads: [[FAILURE, "classifyFreeCoachFailure"]],
    holds: (classify) =>
      /case 403:\s*return isKeyLimit\(failure\.body\) \? "payment_required" : "model_unavailable";/.test(
        classify,
      ) &&
      (classify.match(/"auth"/g) ?? []).length === 1 &&
      /case 401:\s*return "auth";/.test(classify),
  },
  {
    rules: ["read-the-key-first"],
    says: "a 402 or key-limit 403 reads the key before the reducer hears of it",
    reads: [[SERVICE, "createFreeCoachService.paymentRequired"]],
    holds: (paymentRequired) =>
      before(
        paymentRequired,
        /const read = await keyRead\(key\);/,
        /step\(\{ kind: "credit-check", read, threshold, keyId: keyIdOf\(key\) \}\)/,
      ),
  },
  {
    rules: ["drop-an-old-key-answer"],
    says: "each balance read, key read and refused turn names the key it used, so the reducer can drop an answer for an earlier key",
    reads: [
      [SERVICE, "createFreeCoachService.reads"],
      [SERVICE, "createFreeCoachService.paymentRequired"],
      [SERVICE, "createFreeCoachService.keyRefused"],
      [SERVICE, "createFreeCoachService.runtime"],
      [ENGINE_FAILURE, "freeCoachPresentation"],
      [BALANCE, "createBalanceReads.readOnce"],
    ],
    holds: (reads, paymentRequired, keyRefused, runtime, engine, readOnce) =>
      /key: storedKey/.test(reads) &&
      /keyId: keyIdOf\(key\)/.test(reads) &&
      before(paymentRequired, /const key = storedKey\(\);/, /await keyRead\(key\)/) &&
      /step\(\{ kind: "turn-refused", keyId: keyIdOf\(key\) \}\)/.test(keyRefused) &&
      /keyId: keyIdOf\(access\.freeCoachKey\(\)\)/.test(runtime) &&
      /port\?\.keyRefused\(\{ key: input\.config\.llm\.apiKey \}\)/.test(engine) &&
      before(readOnce, /const key = input\.key\(\);/, /await input\.read\(key\)/) &&
      /input\.apply\(read, startedAt, key\)/.test(readOnce),
  },
  {
    rules: ["sign-in-times-out"],
    says: "the Google step stops by itself after its authorization limit",
    reads: [[GOOGLE, "signInWithGoogle"]],
    holds: (google) =>
      /authorizationTimeoutMs: positiveTimeout\(options\.timeoutMs, AUTHORIZATION_TIMEOUT_MS\)/.test(
        google,
      ),
  },
  {
    rules: ["erase-times-out"],
    says: "each Credits service call stops by itself after its limit",
    reads: [[CREDITS, "createFreeCoachCreditsClient.call"]],
    holds: (call) => /signal: timeoutSignal\(timeoutMs, signal\)/.test(call),
  },
  {
    rules: ["key-read-times-out"],
    says: "the key read stops by itself after its limit",
    reads: [[KEY_STATUS, "readFreeCoachKey"]],
    holds: (read) => /AbortSignal\.timeout\(KEY_READ_LIMIT_MS\)/.test(read),
  },
];

/** Rules that no code fact reads, and why. */
export const NOT_READ: Readonly<Record<string, string>> = {
  "no-free-route-for-free-coach":
    "the shared offer guard; checked by the end-to-end tests (SC-002)",
  "connect-hides-the-offer": "the shared offer guard; checked by the end-to-end tests",
  "turns-go-to-openrouter": "a label; the real check is SC-002's network capture",
  "catalog-read-carries-no-chat": "a label; the real check is SC-002's network capture",
};

/** The code each model action describes. A change to any of it is STALE until checked again. */
export const COVERED: readonly (readonly [file: string, code: string])[] = [
  [MACHINE, "LOW_CREDITS_LINE"],
  [MACHINE, "selectsFreeCoach"],
  [MACHINE, "keyHeld"],
  [MACHINE, "holdsFreeCoachKey"],
  [MACHINE, "steadyFreeCoachState"],
  [MACHINE, "freeCoachState"],
  [MACHINE, "confirmedAt"],
  [MACHINE, "leftFreeCoach"],
  [MACHINE, "withCredits"],
  [MACHINE, "afterReply"],
  [MACHINE, "afterRead"],
  [MACHINE, "afterCreditCheck"],
  [MACHINE, "endedWithoutCredits"],
  [MACHINE, "signInEnded"],
  [MACHINE, "deleteEnded"],
  [MACHINE, "leave"],
  [MACHINE, "startFlow"],
  [MACHINE, "onEvent"],
  [MACHINE, "move"],
  [MACHINE, "fire"],
  [MACHINE, "stepFreeCoach"],
  [SERVICE, "createFreeCoachService.runtime"],
  [SERVICE, "createFreeCoachService.readable"],
  [SERVICE, "createFreeCoachService.paymentRequired"],
  [SERVICE, "createFreeCoachService.keyRefused"],
  [SERVICE, "createFreeCoachService.replyFinished"],
  [SERVICE, "createFreeCoachService.keyIdOf"],
  [SERVICE, "createFreeCoachService.storedKey"],
  [SERVICE, "createFreeCoachService.keyRead"],
  [SERVICE, "createFreeCoachService.reads"],
  [BALANCE, "createBalanceReads.readOnce"],
  [ENGINE_FAILURE, "freeCoachPresentation"],
  [FLOWS, "anotherLane"],
  [FLOWS, "slotGone"],
  [FLOWS, "signInFailure"],
  [FLOWS, "createFreeCoachFlows.grantOutcome"],
  [FLOWS, "createFreeCoachFlows.noCreditsOutcome"],
  [FLOWS, "createFreeCoachFlows.runSignIn"],
  [FLOWS, "createFreeCoachFlows.afterErased"],
  [FLOWS, "createFreeCoachFlows.runDelete"],
  [FLOWS, "createFreeCoachFlows.signIn"],
  [FLOWS, "createFreeCoachFlows.signOut"],
  [FLOWS, "createFreeCoachFlows.deleteAccount"],
  [SWITCH, "createFreeCoachSwitchCommit.afterLlmApplied"],
  [SWITCH, "createFreeCoachSwitchCommit.removeUnselectedSlot"],
  [FAILURE, "classifyFreeCoachFailure"],
  [GOOGLE, "signInWithGoogle"],
  [CREDITS, "createFreeCoachCreditsClient.call"],
  [KEY_STATUS, "readFreeCoachKey"],
];
