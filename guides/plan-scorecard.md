# The plan scorecard

The plan scorecard reads a finished training plan and says which rules the plan breaks. It is a
tool for developers. The app does not show it, and it changes no plan.

- The checks are in `packages/sport-cycling/src/plan-scorecard/`. They run no code of the planner.
- The tests, the lists and the commands are in `packages/sport-cycling/tests/plan-scorecard/`.
  Paths below that start with a folder name, such as `quality/`, start in one of these two.

There are two kinds of check for one plan:

- **Promises** (`promises/`) are what the app guarantees, such as the weekly hours. A test turns red
  when the plan of a tested athlete breaks a promise in a new way.
- **Quality checks** (`quality/`) are about good training. They measure, and block no plan. A test
  turns red when today's planner gets a worse number than the one in the baseline.

There is no total score, because one number would hide which rule is broken.

Two more kinds of rule look at several plans. **Pair rules** (`relations/`) compare the plans of two
athletes who differ in one answer: the plan must change when it should, and stay the same when it
should. **Population rules** (`population/`) ask whether very different athletes get different plans.

This guide uses the words of the page, such as loading week, block and key session. The page explains
each one under "How to read this page".

## Run it

You need Node 24 and one `pnpm install && pnpm build`. Run each command from the root of the
repository. All of them start with `pnpm --filter @enduragent/sport-cycling`.

| Command                                          | What it does                                                                                                                                                                                              | Changes files in git                                                                |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `run plan-scorecard:page`                        | Writes `.tests/plan-page/plans.html`: a few plans week by week, with the rules they break. Open it in a browser. **Start here.**                                                                          | no                                                                                  |
| `exec vitest run tests/plan-scorecard`           | Runs all scorecard tests                                                                                                                                                                                  | no                                                                                  |
| `run plan-scorecard:random --seed 7 --count 500` | Counts the results of all checks for 500 random athletes. Without `--seed` it draws a seed and prints it                                                                                                  | only when a promise breaks in a new way: it saves that athlete in `athletes/saved/` |
| `run plan-scorecard:show-pair "<line>"`          | Shows two athletes who differ in one answer, and their plans. `<line>` is a line of a list in `relations/`. Without it, the command prints examples and ends with exit code 1, so `pnpm` reports an error | no                                                                                  |
| `run plan-scorecard:baseline`                    | Rewrites the baseline                                                                                                                                                                                     | yes                                                                                 |
| `run plan-scorecard:merge-list`                  | Rewrites `athletes/merge-failures.txt`                                                                                                                                                                    | yes                                                                                 |
| `run plan-scorecard:pair-list`                   | Rewrites the three lists in `relations/`                                                                                                                                                                  | yes                                                                                 |

One test checks 2,000 more athletes, and is skipped unless `PLAN_EVAL_SEALED_SEED` is set. Only the
operator sets it.

To score one plan, save this as `packages/sport-cycling/try.ts`, put in your own plan and athlete,
and run `pnpm --filter @enduragent/sport-cycling exec tsx try.ts`. Do not commit it. `writtenPlan` in
`plans/written-plan.ts` builds a plan from a few lines for each week, and `plans/plan-c.ts` shows how.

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

| Result           | Meaning                                                                                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pass`           | The check found nothing that breaks the rule. The plan can still be a poor one                                                                                                                                  |
| `fail`           | The plan breaks the rule. Each violation names the week or the whole plan, what was measured, what was expected and where the limit comes from. An input can be missing as well, and the result does not say so |
| `not-applicable` | The rule is not about this plan, such as a taper without an event                                                                                                                                               |
| `not-measurable` | An input is missing, and the result names it. **This is not a pass**                                                                                                                                            |

The `statement` of a check is its rule in full, often with what it excuses and what it does not
compare: read it in the file of the check, for a quality check also in the last column of
`baseline/baseline.txt`, and for a check that fails also on the page, under "The rule in full".

A failure is **disputed** when a plan that was written as a good example fails the check. Then the
plan and the check both stay as they are, and the reason is in `plans/quality-disputes.ts` or
`plans/known-breaks.ts`.

**Provisional** is the status of the limits in `thresholds/`. They can still change, because they have
not been compared with plans that coaches wrote. The `source` of a limit says what is behind it:
`published`, `app-promise` or `researcher-draft`. Do not quote a draft as a fact.

## Add a check

1. **Find the evidence first.** Write down the number and who says it. Without a published source
   it is a `researcher-draft`, and its reason says what the number is based on.
2. **Add the number** to `thresholds/quality.ts`, with its source.
3. **Write the check** in a new file in `quality/`, and add it to `quality/index.ts`.
   `quality/hard-days.ts` is a short example. Take the numbers from the `thresholds` parameter, and
   run no code from outside the scorecard. When a missing input could change the answer, return
   `notMeasurable` with the name of that input.
4. **Run the tests.** Red tests show what is still missing. These are the usual ones, and your check
   can turn others red too:

   | Red test                           | What to add                                                                                                                                                                         |
   | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `quality/edge-plans.test.ts`       | Two plans in `edge-plans.ts`: one just inside your limit, one just outside                                                                                                          |
   | `quality/messages.test.ts`         | A failing plan and the exact text of its message                                                                                                                                    |
   | `faults/faults.test.ts`            | A fault that your check must catch. If your check also fires on another fault, declare it there. If a weak form of your fault stays unseen, say why in `quality/expected-misses.ts` |
   | `quality/unmeasured-plans.test.ts` | What your check says when days or steps are missing                                                                                                                                 |
   | `quality/rule-conflicts.test.ts`   | Nothing yet: your check fails an example plan that must pass every check. Correct the check or that example in the test, whichever is wrong                                         |
   | `quality/good-plans.test.ts`       | Nothing yet: a good plan fails your check. First look for a mistake in the check. If both are right, write the reason in `plans/quality-disputes.ts`                                |
   | `baseline/baseline.test.ts`        | Run `plan-scorecard:baseline` last. It prints `NOT COMPARED ... not in the baseline yet` for a new check                                                                            |

5. **Look at the page.** Your check is on it without more work. Read what it says about Plans A and
   B, which were written as good examples, and about today's plans.

A check should not ask for what no plan can do. Before you merge, look for an athlete whose own
answers make the rule impossible. If you find one, add it to `RULE_CONFLICTS`.

## The baseline and the lists

`baseline/baseline.txt` holds what today's planner gets from the quality checks and the population
rules. A test turns red when a number gets worse. The first lines of the file say what it cannot see.
The most important one: it does not say how badly a plan fails. When an athlete already fails a rule,
a worse plan for that athlete can go unseen.

`useless-planners/useless-planners.ts` holds planners that are bad on purpose, such as one that
gives everyone the same plan. A test names the checks that must catch them.

**You are the guard when a list is rewritten.** The commands do not know whether a change is meant:

- `plan-scorecard:baseline` also writes numbers that got worse. It prints them as `WORSE`, other new
  results as `CHANGED`, and what it cannot compare with the old file, such as a new check, as
  `NOT COMPARED`.
- `plan-scorecard:merge-list` writes nothing when a broken promise or a lost plan has no known reason,
  or when more than 1 athlete in 100 gets no plan. It writes other changes, also newly lost plans.
- `plan-scorecard:pair-list` writes nothing when a line of `pair-failures.txt` ends with `NO FINDING`,
  or a line of `large-jumps.txt` with `NO SWITCH POINT`. It writes other changes.

So read each changed line, `no-plan` lines first, and explain it in the pull request.

## Known limits

These lists say where the checks are wrong or blind. The tests run a plan for each entry:

- `EXPECTED_MISSES`: faults that a check does not catch, and why.
- `RULE_CONFLICTS`: two rules that the plan of some athletes cannot keep together.
- `KNOWN_FALSE_ALARMS`: situations in which a check can fail a good plan.
- `faults/unseen-faults.ts`: poor plans whose fault no check names.

The limits below were found while the checks were tested. There can be more.

**`first-week-fits`, a safety check, can fail a good plan.** To see what days off took from the first
week, it looks at the first later loading week that loses no day. This can go wrong in these ways:

1. The same day is off in weeks 1 to 3, and week 4 has it back but is an easier week that still counts
   as a loading week.
2. A limit in minutes has just ended, and the rides of the next week are still as short as the limit.
3. Days off leave one day in the first week. It has an easy ride there, and a hard one later.
4. A day off takes the hard ride of the first week, and a limit in minutes shortens a longer easy
   ride. The check can then expect the hard ride on the shortened day, and ask for too much load.

It can also ask for more than its own upper limit of 110 percent. It did so for a plan of one week
with five days to ride and an own group ride of 60 minutes on a sixth day, which was off. The athlete
rode 320 minutes a week before and has time for rides of 6 hours. The check asked for at least 164.7
percent of the recent minutes.

The app does not hand over the recent minutes and load of an athlete yet
(`from-creation-draft.ts`), so the check does not judge its plans. The page shows results where the
recent riding was filled in by hand. Fix these limits before the app hands over either number.

**Other checks that can be too strict**

- The fitness test of the app has a load of about 70. When it is the only ride of the first week and
  the athlete's recent load is 60 a week, `first-week-fits` calls the week too big. For an athlete who
  is back from time off, the result is not measurable.
- `load-ramp`, a safety check, can fail a jump near the start because the recent load is missing. A
  plan that goes from 240 to 310 easy minutes fails. It passes when the card says that the athlete
  had the load of 290 easy minutes a week.
- When a day off takes a ride and another day is free, `load-rises` can expect the ride on the free
  day. A plan that drops the ride can fail.
- `long-ride-jump` does not read the athlete's longest recent ride. In a plan without limits, rides of
  60 minutes in week 1 and a long ride of 150 in week 2 fail, also for an athlete who rode 150 before.
- `long-ride-peak` allows an earlier long ride when a limit leaves too little room later and a ride
  fills that room. When the ride that fills it has no date, the check can fail.
- `recovery-week-depth` can count a day with a few minutes as room for a ride. A week without rides
  failed because one day had 4 minutes left.
- The app plans at most five rides a week. For an athlete who rode 7 x 60 minutes and has time for
  more, five rides of 66 minutes are too little for `first-week-fits`, and five of 72 are too long for
  `long-ride-start`.

**Checks that can be too lenient**

- When rides have no date, a check cannot see which ride a day off took. `first-week-fits` can then
  pass a first week that is too light.
- `load-rises` can excuse more than a day off took. Example: Tuesday, with a ride of 40 minutes, is
  off, no other day is free, Thursday keeps its ride of 100 minutes, and the Sunday ride falls from 200
  to 150 minutes. The check passes.
- `load-ramp`, a safety check, can do the same when the recent load is missing. With that Tuesday off
  in week 1, a Sunday ride that rises from 100 to 200 minutes is not measurable instead of a failure.
- A line between 94 and 95 percent of FTP divides sweet spot from threshold. For the goal of a higher
  FTP, `specific-work-late` can fail late intervals at 94 percent and pass the same ones at 95.
- `weeks-not-copied` can miss a copy whose intervals have several powers. Intervals at 92, 94 and 97
  percent of FTP that come back one point higher count as another kind of work, and the check passes.
- `phases-differ` can pass a plan in which a hard ride has no steps, although it would fail with some
  steps for that ride.
- A limit in minutes can hide a fault on the edge of a rule, also a limit on one day. Example: an
  athlete who rides only on Tuesday, Thursday and Sunday, with at most 60 minutes on Tuesday and
  Thursday, has weeks of 290 minutes, with 170 on Sunday, and then an easier week of 130, with 10 on
  Sunday. `recovery-week-depth` fails that week: it is 55.2 percent lighter, and 55 is allowed. With a
  limit of 167 minutes on that Sunday it passes.
- A fitness test with neither steps nor a stated effort can make `hard-days-a-week` not measurable,
  although the role of the ride says that it is a test.
