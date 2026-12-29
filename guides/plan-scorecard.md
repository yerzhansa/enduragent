# The plan scorecard

The plan scorecard reads a finished training plan and says which rules the plan breaks. It is a
tool for developers. The app does not show it, and it changes no plan.

- The checks are in `packages/sport-cycling/src/plan-scorecard/`. They run no code of the planner.
- The tests, the lists and the commands are in `packages/sport-cycling/tests/plan-scorecard/`.
  Paths below that start with a folder name, such as `quality/`, start in one of these two.

There are two kinds of check for one plan:

- **Promises** (`promises/`) are what the app guarantees, such as the weekly hours. A new broken
  promise turns a test red.
- **Quality checks** (`quality/`) are about good training. They measure, and block no plan. A test
  turns red only when today's planner gets worse than the baseline.

There is no total score, because one number would hide which rule is broken.

Two more kinds of rule look at several plans. **Pair rules** (`relations/`) compare the plans of two
athletes who differ in one answer: the plan must change when it should, and stay the same when it
should. **Population rules** (`population/`) ask whether very different athletes get different plans.

This guide uses the words of the page, such as loading week, block and key session. The page explains
each one under "How to read this page".

## Run it

You need Node 24 and one `pnpm install && pnpm build`. Run each command from the root of the
repository. All of them start with `pnpm --filter @enduragent/sport-cycling`.

| Command                                          | What it does                                                                                                                                        | Changes files in git                                                                |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `run plan-scorecard:page`                        | Writes `.tests/plan-page/plans.html`: a few plans week by week, with the rules they break. Open it in a browser. **Start here.**                    | no                                                                                  |
| `exec vitest run tests/plan-scorecard`           | Runs all scorecard tests                                                                                                                            | no                                                                                  |
| `run plan-scorecard:random --seed 7 --count 500` | Counts the results of all checks for 500 random athletes. Without `--seed` it draws a seed and prints it                                            | only when a promise breaks in a new way: it saves that athlete in `athletes/saved/` |
| `run plan-scorecard:show-pair "<line>"`          | Shows two athletes who differ in one answer, and their plans. `<line>` is a line of a list in `relations/`. Without it, the command prints examples | no                                                                                  |
| `run plan-scorecard:baseline`                    | Rewrites the baseline                                                                                                                               | yes                                                                                 |
| `run plan-scorecard:merge-list`                  | Rewrites `athletes/merge-failures.txt`                                                                                                              | yes                                                                                 |
| `run plan-scorecard:pair-list`                   | Rewrites the three lists in `relations/`                                                                                                            | yes                                                                                 |

One test checks 2,000 more athletes, and is skipped unless `PLAN_EVAL_SEALED_SEED` is set. Only the
operator sets it.

To score one plan, save this as `packages/sport-cycling/try.ts`, put in your own plan and athlete,
and run `pnpm --filter @enduragent/sport-cycling exec tsx try.ts`. Do not commit it.

```ts
import { PROVISIONAL_THRESHOLDS, scorePlan, violationText } from "./src/plan-scorecard/index.js";
import { PLAN_C } from "./tests/plan-scorecard/plans/plan-c.js";

for (const { check, outcome } of scorePlan(PLAN_C.plan, PLAN_C.athlete, PROVISIONAL_THRESHOLDS)) {
  console.log(check.id, outcome.result);
  if (outcome.result === "fail") console.log(outcome.violations.map(violationText).join("\n"));
  if (outcome.result === "not-measurable") console.log(`missing: ${outcome.missing}`);
}
```

`planOf` and `athleteCardOf` in `from-creation-draft.ts` turn a plan and the answers of the app into
what `scorePlan` reads.

## Read a result

| Result           | Meaning                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pass`           | The plan keeps the rule. It can still be a poor plan                                                                         |
| `fail`           | The plan breaks the rule. Each violation names the week, what was measured, what was expected and where the limit comes from |
| `not-applicable` | The rule is not about this plan, such as a taper without an event                                                            |
| `not-measurable` | An input is missing, and the result names it. **This is not a pass**                                                         |

A failure is **disputed** when a plan that was written as a good example fails the check. Then the
plan and the check both stay as they are, and the reason is in `plans/quality-disputes.ts` or
`plans/known-breaks.ts`.

**Provisional** is the status of every limit in `thresholds/`. The limits are first estimates, and
none has been compared with plans that coaches wrote. The `source` of a limit says what is behind
it: `published`, `app-promise` or `researcher-draft`. Do not quote a draft as a fact.

## Add a check

1. **Find the evidence first.** Write down the number and who says it. Without a published source
   it is a `researcher-draft`, and its reason says what the number is based on.
2. **Add the number** to `thresholds/quality.ts`, with its source.
3. **Write the check** in a new file in `quality/`, and add it to `quality/index.ts`.
   `quality/hard-days.ts` is a short example. A check takes every number from its `thresholds`
   parameter, and imports nothing from outside the scorecard. When a missing input could change
   the answer, it returns `notMeasurable` with the name of that input.
4. **Run the tests.** They name what is still missing:

   | Red test                           | What to add                                                                                                                                                                         |
   | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `quality/edge-plans.test.ts`       | Two plans in `edge-plans.ts`: one just inside your limit, one just outside                                                                                                          |
   | `quality/messages.test.ts`         | A failing plan and the exact text of its message                                                                                                                                    |
   | `faults/faults.test.ts`            | A fault that your check must catch. If your check also fires on another fault, declare it there. If a weak form of your fault stays unseen, say why in `quality/expected-misses.ts` |
   | `quality/unmeasured-plans.test.ts` | What your check says when days or steps are missing                                                                                                                                 |
   | `quality/good-plans.test.ts`       | Nothing yet: a good plan fails your check. First look for a mistake in the check. If both are right, write the reason in `plans/quality-disputes.ts`                                |
   | `baseline/baseline.test.ts`        | Run `plan-scorecard:baseline` last. It prints `WORSE ... not in the baseline yet` for a new check                                                                                   |

5. **Look at the page.** Your check is on it without more work. Read what it says about Plans A and
   B, which were written as good examples, and about today's plans.

A check must never ask for what no plan can do. Before you merge, look for an athlete whose own
answers make the rule impossible. If there is one, add it to `RULE_CONFLICTS`.

## The baseline and the lists

`baseline/baseline.txt` holds what today's planner gets from the quality checks and the population rules. It fails a test
when a number gets worse. Its first lines say what it cannot see. The most important one: when an
athlete already fails a rule, a worse plan for that athlete changes nothing in the numbers of that
rule.

`useless-planners/useless-planners.ts` holds planners that are bad on purpose, such as one that
gives everyone the same plan. For each one a test names the checks that must catch it.

**You are the guard when a list is rewritten.** The commands write first and leave the judgement to
the reader of the diff:

- `plan-scorecard:baseline` never refuses. It prints `WORSE` lines and writes them.
- `plan-scorecard:merge-list` refuses a failure or a lost plan without a known reason, and more than 1 athlete in 100 without a plan. Below that it writes each lost plan that has a known reason.
- `plan-scorecard:pair-list` refuses only pairs in `pair-failures.txt` without a finding or a
  reason. It never refuses a change in the other two lists.

So read every changed line, `no-plan` lines first, and explain it in the pull request.

## Known limits

These lists say where the checks are wrong or blind. A test proves each entry:

- `EXPECTED_MISSES`: weak faults that a check does not catch.
- `RULE_CONFLICTS`: two rules that one athlete's plan cannot keep together.
- `KNOWN_FALSE_ALARMS`: good plans that a check fails.
- `faults/unseen-faults.ts`: poor plans that no check sees.

The `statement` of each check says what it excuses and what it does not compare. The limits below
are in none of these places.

**`first-week-fits`, a safety check, can fail a good plan.** It reads what days off took from the
first later loading week that loses no day. That week can be the wrong one to look at in four ways:

1. The same day is off in weeks 1 to 3 or longer, and the week that has the day back is an easier
   one that still counts as a loading week.
2. A limit in minutes has just ended, and the rides of that week are still as short as the limit.
3. Days off leave one day in the first week. It has an easy ride there, and a hard one later.
4. A day off takes the hard ride of the first week, and a limit in minutes shortens a longer easy
   ride. The check then expects the hard ride on that day, and asks for up to 7 points too much load.

It can also ask for more than its own upper limit of 110 percent, and then no plan passes. This
needs an own group ride on a day that the first week loses, at least five other days to ride, and no
later loading week that loses no day. Today the app does not hand over the recent minutes and load of an athlete, so the check judges none of its plans. The page shows results only because some of its athletes have recent riding that was filled in by hand. Fix this limit before the app hands over both.

**Other checks that can be too strict**

- The fitness test of the app has a load of about 70. Every first week with that test fails `first-week-fits` when the athlete's recent load was 64 a week or less.
- `load-ramp`, a safety check, fails a jump near the start when the recent load is missing and no day off or limit explains the jump. With the recent load it might pass.
- When a day off takes a ride and another day is free, several checks expect the plan to move the
  ride. A good plan that drops it can fail, most often in `load-rises`.
- `long-ride-jump` does not read the longest recent ride of the athlete. After a cut first week, a
  usual long ride can look like a jump.
- `long-ride-peak` can fail when some rides have no date, although a date could show that the long
  ride is in the right week.
- `recovery-week-depth` counts a day with a few minutes as room for a ride.
- An athlete who rode many short rides a week can have a first week that is always too light: the
  app plans at most five rides, and `long-ride-start` keeps each of them short.

**Checks that can be too lenient**

- When rides have no date, nobody knows which one a day off took. The checks then allow the largest
  loss.
- `load-ramp` and `load-rises` count the days that are left, not which ride was on the lost day. When
  too few days are left, they excuse the largest ride, also when the day off took a small one.
- A line divides two kinds of key session, such as 94 and 95 percent of FTP. The same intervals on
  both sides of it count as two kinds in `hard-session-types`, `specific-work-late` and
  `phases-differ`.
- In a later block, the same hard minutes in intervals of another length are new work, not a copy.
- In rare cases `phases-differ` passes a plan with a ride without steps, although other steps would make it fail.
- Next to a limit that takes about 5 minutes, a fault right on the edge of a rule can go unseen.
- A fitness test without steps makes some checks not measurable, although its role says what it is.
