# @enduragent/sport-cycling

## 0.1.16

### Patch Changes

- 7f72784: Add a plan scorecard that checks a cycling plan against the promises the app makes, with random test athletes and hand-written example plans.
- 20980a7: Add the scorecard rules that compare two plans of one athlete and the plans of many athletes.

## 0.1.15

### Patch Changes

- Updated dependencies [faf3554]
  - @enduragent/engine@0.4.6

## 0.1.14

### Patch Changes

- Updated dependencies [9a40e82]
- Updated dependencies [a8279ef]
- Updated dependencies [209d177]
- Updated dependencies [74a5483]
  - @enduragent/engine@0.4.5

## 0.1.13

### Patch Changes

- @enduragent/engine@0.4.4

## 0.1.12

### Patch Changes

- Updated dependencies [8379036]
  - @enduragent/kernel@0.3.7
  - @enduragent/engine@0.4.3

## 0.1.11

### Patch Changes

- Updated dependencies [4366fc1]
  - @enduragent/kernel@0.3.6
  - @enduragent/engine@0.4.2

## 0.1.10

### Patch Changes

- Updated dependencies [d86d67a]
  - @enduragent/engine@0.4.1
  - @enduragent/kernel@0.3.5

## 0.1.9

### Patch Changes

- Updated dependencies [855fb58]
- Updated dependencies [38f3380]
  - @enduragent/engine@0.4.0

## 0.1.8

### Patch Changes

- a88d2c3: User-facing: Plan change previews for a flexible plan now count workouts that have no day yet, so choosing today's workout no longer shows your plan totals jumping from 0 min.

  Fixes PC-1 (`FlexibleChoicePreservesPlanTotals`). `planTotals()` sums every workout, dated or not. The `weekly-duration` trim budget keeps counting only dated workouts, through the shared `datedMinutes()` helper. The coach's kept-edit approval now uses `planTotals()` too, instead of its own copy of the old sum.

## 0.1.7

### Patch Changes

- 937796e: User-facing: Asking the coach to change your Plan now works from the Coach chat too, and you can make a single ride easy or shorter. Asking from a workout on the Calendar now names that ride's date.

  Fixes chat QA findings 17 and 20. A new `request_plan_change` coach tool emits `plan-change-requested` with the athlete's own words, and the renderer sends them to the Plan Change check after the reply. A new `easy-ride` Plan Change intent (date, optional minutes) eases the hard ride on that date and caps its length, as a standing limit.

- Updated dependencies [4700374]
- Updated dependencies [df8e98b]
- Updated dependencies [4be2831]
- Updated dependencies [e92c0b9]
- Updated dependencies [007fd39]
- Updated dependencies [823471e]
- Updated dependencies [9087c8b]
- Updated dependencies [aad7b39]
- Updated dependencies [984e2ee]
- Updated dependencies [937796e]
- Updated dependencies [42504b5]
  - @enduragent/engine@0.3.6
  - @enduragent/kernel@0.3.4

## 0.1.6

### Patch Changes

- b7f362c: User-facing: Today's workout on the Calendar has Life happened: cut it to 45 minutes, skip it, or say you are tired or sick and keep the next days easy until you feel better. Each change goes to intervals.icu at once and has one-tap Undo, and Main Chat shows a one-line receipt for it.

  ADR-0094 slice 4. Tapping today's Active Plan workout opens the Life happened popover (Workout details opens the sheet the card opened before). A tap applies through the `plan.calendar` `life-happened` action; a workout edited in intervals.icu asks first and approves with replace-edits. Keep it easy and I feel better go through `plan_change.preview` and `plan_change.apply`. New usage events `life_happened_applied`, `life_happened_undone` and `keep_it_easy_decided` are listed in Settings › Privacy and in the privacy guide.

- Updated dependencies [da9ccd8]
- Updated dependencies [5f34b2b]
- Updated dependencies [697d52b]
- Updated dependencies [11e4f88]
- Updated dependencies [d0bda49]
- Updated dependencies [b7f362c]
- Updated dependencies [07365c8]
- Updated dependencies [196cd9e]
- Updated dependencies [b3ac851]
- Updated dependencies [849c477]
  - @enduragent/engine@0.3.5
  - @enduragent/kernel@0.3.3

## 0.1.5

### Patch Changes

- 161fde5: User-facing: Fixes failures when creating training plans and preparing calendar workouts in the cycling coach, including Google Gemini model errors, false verification failures on training plans, and dropped retries or explanations when a workout change cannot be staged right away.

  Removes the recursive JSON schema loop from `prepare_workout_changes` while keeping runtime JSON validation for non-authored edit structures, raises the workout preparation assessment output budget to 2048 tokens with explicit rules separating training plans from calendar workout edits, allows bounded pre-staging retries and verified honest explanations on declined or incomplete submissions without relaxing post-staging safeguards, and aligns the intervals.icu skill and `prepare_workout_changes` tool description.

- Updated dependencies [161fde5]
  - @enduragent/engine@0.3.4

## 0.1.4

### Patch Changes

- Updated dependencies [129aee6]
  - @enduragent/kernel@0.3.2
  - @enduragent/engine@0.3.3

## 0.1.3

### Patch Changes

- Updated dependencies [7932c09]
  - @enduragent/engine@0.3.2

## 0.1.2

### Patch Changes

- 7216063: User-facing: In a new Plan's Draft, each week now lists its workouts in date order, so a race no longer appears above the rides earlier in its week.

  `buildCreationDraft` pushed the pinned Event before the weekly templates and never sorted. Each week's workouts are now sorted by date just before the week is stored; workouts without a date (flexible Plans) keep their template order after the dated ones. Which workouts are generated, their dates and minutes are unchanged.

- c2f58d9: User-facing: A new Plan's Draft now follows your answers. It uses the days you can ride, stays within your weekly hours, builds your long ride up to your longest ride, adds easier weeks, eases off before your race and plans nothing after race day.

  `buildCreationDraft` filled every week with the same three 45, 60 and 100 minute templates, whatever the athlete answered. It now asks `plan-builder.ts` for the week-by-week periodization (`periodizedWeeks`: the skeleton's phases and volume multipliers, plus build/recovery weeks at the experience ratio and a one-week race taper) and shapes each week in `creation-week-sessions.ts`: the long ride on the longest available day, scaled to the longest-ride answer; hard sessions on days away from it; the rest spread over the remaining usable days; every week within the weekly hours. A week has at most 5 rides, never more than the days available, so a Supporting Event can still be added on any day. The FTP test takes its day first and counts as one of the week's hard sessions. Race week and flexible taper weeks keep sessions to 45 minutes or less with no long ride, and no day on or after the race gets a session besides the race. The Draft's `builderVersion` is now 5.

- Updated dependencies [7113262]
- Updated dependencies [3913ace]
- Updated dependencies [be94a06]
- Updated dependencies [0b75ad8]
- Updated dependencies [c5772a1]
- Updated dependencies [3ee5d21]
- Updated dependencies [2fe68e5]
  - @enduragent/engine@0.3.1
  - @enduragent/kernel@0.3.1

## 0.1.1

### Patch Changes

- e9a83f0: User-facing: This update includes security fixes and behind-the-scenes updates across the desktop app and coach.

  Consolidate Dependabot npm security patches and routine dependency updates, including `i18next` v26 and transitive runtime security fixes.

- d38521f: The coach drops the code that only the old Plan and Training pages and the old Chat planning flows used. That covers the legacy planning operations and lifecycle, the cycling draft builder, the planning request intake, the race outcome code and most of the race course code, the Training page's activity analysis, and the kernel repositories nothing reads any more. The RPC methods `getPlanState`, `executePlanTransition`, `createPlanningRequest`, `createWorkoutPlanningRequest`, `getPlanningRequest`, `retryPlanningRequest`, `resumePlanningRequests`, `getActivityAnalysis` and `plan.history` are gone, with the `coach.planProgress` notification and the PL-T and PL-S ids. `listPlanningRequests` stays as Chat's Plan creation read. Every table and migration stays.
- Updated dependencies [6aa5509]
- Updated dependencies [60958eb]
- Updated dependencies [e9a83f0]
- Updated dependencies [d38521f]
- Updated dependencies [1a721ff]
- Updated dependencies [5b012df]
- Updated dependencies [6e4c3d4]
- Updated dependencies [f39b75b]
- Updated dependencies [1b7a32a]
- Updated dependencies [65f9ad9]
- Updated dependencies [8f35038]
  - @enduragent/engine@0.3.0
  - @enduragent/kernel@0.3.0

## 0.1.0

### Minor Changes

- 75e77dd: User-facing: Click a workout on the Calendar to open its card, where you can see whether it is on intervals.icu, move it to another day, ask the coach to change it, or export that day's workouts. A new Plan now starts on the first day of your week by default, or today when your event comes sooner, and you can still pick another day.

  Workout cards in the grid are buttons that open the card over the grid; a workout changed in intervals.icu still opens its change sheet. Only one Calendar sheet is open at a time. Move… opens the existing move dialog, which gains Earlier day and Later day buttons that step over days the workout cannot move to and keep focus at the ends. Ask the coach saves a draft naming the workout and day into an empty composer and opens Change in Chat; nothing is sent. Export reuses the workout archive export for that day.

  The start-timing question offers `first-day-of-week` (answered as `earliest` with the next first day of the computer's region week, computed in the renderer) and `earliest` ("Pick another day"), and gains an optional `latestAllowed`, the event date, which the coach enforces. A picked day is now the Plan's start; the draft builder moves it only by whole weeks, past weeks with no day to train or a picked day that has already passed, and the answer summary states that start. Stored `as-soon-as-possible` answers and stored questions keep their old meaning. The cycling creation builder version is now 2.

- 60bd772: User-facing: When intervals.icu has no FTP, Chat now asks one last question before it builds your Plan: use intervals.icu's estimate, type your FTP, plan a 20-minute FTP test first, or build by feel for now.

  Plan creation gains an `ftp` answer key, an `ftp-question`, and steps up to 10 of 10. Whether the question is asked comes from one live input, FtpFacts: it is asked when intervals.icu is not connected or has no Ride FTP, and never after "No training for now". When intervals.icu has an FTP, the question offers that FTP and the test, and an earlier eFTP, typed or by-feel answer counts as intervals.icu's FTP without making the Draft stale. Workout content gains a `max` target, allowed only in the FTP test's main step, the `ftp-test` zone and kind, and the `set-ftp` reason. With a "test first" answer the Draft builder, now version 4, puts a 60-minute FTP test in the first slot that allows hard training, has 60 minutes under every limit, and comes before the last 7 days ahead of an Event. A Plan Change never shortens the test and counts it as hard training: when a Change takes 60 minutes of hard training from its day, the test moves to the first later day that fits, under the creation answers and every Change still applied, or is removed when none does. The test takes the place of the nearest hard session in its week, which becomes an Endurance ride, or is dropped when the week would otherwise go over its weekly hours. In a fixed Plan where no workout can trade days with the test, it replaces the target day's workout. A Change can now remove a ride the athlete didn't name, when the FTP test takes its place. When only the last 7 days before an Event could hold the test, the question's note and the Plan Change line say so. When no week has room within its weekly hours, or the only days left are in weeks that have already had their hard session, the Plan Change line says that. A no-hard restriction that ends the day before the Event counts as covering the whole Plan. A workout with an all-out step sends no steps to intervals.icu. The FTP itself is written by the first Approve (see ftp-at-approve).

- 1949824: User-facing: Enduragent now uses one FTP, the one in intervals.icu, shows each ride's FTP and FTP history on Activity review, and writes a coach's proposed FTP to intervals.icu only after you confirm. Chat's Change one thing no longer offers Correct FTP, past FTP changes stay in Plan history, and Plan details no longer shows old FTP guidance.
- 9ef4f21: User-facing: Every training workout in a new Chat Plan now has real steps, a zone, an estimated load and a line on why it is there, and its Calendar card shows them, with watts from your FTP in intervals.icu or as % of FTP until one is set.

  The creation builder moves to version 3 and stores typed `content` (steps as % of FTP, zone, load, why) on each non-event Draft workout. Plan Changes recompute it. Keeping an intervals.icu edit that changes a workout's length removes it, because the athlete's version is the truth. Undo restores it as it was, and Plans built before it keep no content until a change touches a workout. The `plan.calendar` read gains each workout's `content` and the current outdoor `ftp`, and the Draft card model gains `ftpWatts`. intervals.icu receives exactly what it did before; nothing new is sent.

- b476f6d: User-facing: intervals.icu now shows each Plan workout's steps and load when it has your FTP, so your head unit gets watts for every step. Without an FTP in intervals.icu, workouts go there as before, with no steps.

  The Chat calendar mirror writes each workout's description at send time from its stored `content`, as step lines in % of FTP, and only while the one FTP is known. A "Warmup" line heads a warm-up step and a "Cooldown" line a cool-down step; both are intervals.icu syntax and stay in English in every locale, like "3x". The text is part of the send fingerprint, so an FTP appearing or being removed rewrites the workouts in the two-week window once. Athlete edits are still never overwritten, and a past workout keeps what intervals.icu has. A workout matched to a ride keeps its text there when only the text would change. A coach change to its day, name, sport or length still goes out, with the current text. When the steps are removed, intervals.icu keeps the load and intensity it computed from them. Rows without `content` keep any stored description unchanged.

### Patch Changes

- Updated dependencies [71a5e7d]
- Updated dependencies [df8343a]
- Updated dependencies [09a5e23]
- Updated dependencies [0bcd503]
- Updated dependencies [2efcf2b]
- Updated dependencies [7cba733]
- Updated dependencies [3436f66]
- Updated dependencies [78c0c28]
- Updated dependencies [5d9edbc]
- Updated dependencies [dbe61e3]
- Updated dependencies [8fb56b4]
- Updated dependencies [001b496]
- Updated dependencies [b1c59e1]
- Updated dependencies [eefa039]
- Updated dependencies [2a0d62e]
- Updated dependencies [60bd772]
- Updated dependencies [1949824]
- Updated dependencies [4f34f17]
- Updated dependencies [5de1cb7]
- Updated dependencies [a94f8f2]
- Updated dependencies [38b4cbd]
- Updated dependencies [02c7694]
- Updated dependencies [cb4af29]
- Updated dependencies [b476f6d]
  - @enduragent/kernel@0.2.0
  - @enduragent/engine@0.2.0

## 0.0.14

### Patch Changes

- Updated dependencies [0eb83f7]
- Updated dependencies [0992b39]
  - @enduragent/engine@0.1.0

## 0.0.13

### Patch Changes

- Updated dependencies [2fd6f2e]
  - @enduragent/kernel@0.1.4
  - @enduragent/engine@0.0.9

## 0.0.12

### Patch Changes

- Updated dependencies [12d83db]
  - @enduragent/engine@0.0.8

## 0.0.11

### Patch Changes

- Updated dependencies [d4be2cf]
- Updated dependencies [1e3c8f9]
- Updated dependencies [aae19b5]
  - @enduragent/kernel@0.1.3
  - @enduragent/engine@0.0.7

## 0.0.10

### Patch Changes

- Updated dependencies [514f5f9]
- Updated dependencies [600295a]
  - @enduragent/engine@0.0.6

## 0.0.9

### Patch Changes

- @enduragent/engine@0.0.5

## 0.0.8

### Patch Changes

- f09f4e4: User-facing: The coach already knows your profile and today's wellness when you start typing, so replies come faster and cost less.
- Updated dependencies [2354437]
- Updated dependencies [5a9f738]
- Updated dependencies [5ecffcc]
- Updated dependencies [c090b3e]
- Updated dependencies [f09f4e4]
- Updated dependencies [ae70f69]
- Updated dependencies [aff777d]
- Updated dependencies [074740b]
- Updated dependencies [f767b66]
- Updated dependencies [7972d4c]
- Updated dependencies [b30d963]
  - @enduragent/engine@0.0.4
  - @enduragent/kernel@0.1.2

## 0.0.7

### Patch Changes

- 09c5ca3: Refresh runtime dependencies, including XML parser security fixes and desktop updater compatibility updates.

  User-facing: This update improves the safety of imported files and refreshes the libraries used for coaching and app updates.

- b2ddccb: User-facing: Plan creation in Chat can now build a Draft from your answers, with every week and Workout laid out under your confirmed limits. The Draft keeps the answers it was built from when you edit them.
- e649a25: Add display-only Estimated CP from two eligible recent measured-power efforts, including stale and unavailable states, an explanatory tooltip, evidence and route-assumption drawers, and strict isolation from FTP and Plan mutations.
- f6cacbb: Add forward-only race-readiness projections, explicit unavailable and changed-assumption states, refresh recovery, and taper safety refusal without mutating the active Plan.
- 3ad0c39: Show every active Plan week with phase, purpose, status, and planned time, plus a complete authoritative race-week schedule with separate training, race, and total accounting.
- 1594b20: Retire prompt instructions written for earlier models: remove the completed memory-section migration clause from the flush prompt, drop two redundant conduct rules and a numeric bullet cap from the cycling soul, soften two shouting registers, and give plan_save a real tool contract. Also drop the retired `.ralph/` gitignore entry.
- 391ff3f: User-facing: The coach reads a shorter set of instructions on every message, so each reply costs a little less. Power is now called weighted avg power everywhere, and the coach no longer rejects realistic FTP values.
- 2567965: User-facing: Plan coach conversations now collect durable training inputs, show a reviewable summary, and create a complete structured Draft before anything can activate or reach the Intervals calendar.

  The Plan composer stays at the bottom, optional Race Course attachment lives inside it, and interrupted intake saves recover from the conversation after relaunch.

- Updated dependencies [39902fa]
- Updated dependencies [09c5ca3]
- Updated dependencies [b2ddccb]
- Updated dependencies [2d0128c]
- Updated dependencies [b38ae00]
- Updated dependencies [66579e6]
- Updated dependencies [8c20aef]
- Updated dependencies [d6d960f]
- Updated dependencies [dc24ae3]
- Updated dependencies [1e07590]
- Updated dependencies [2d09c46]
- Updated dependencies [68bf244]
- Updated dependencies [f191262]
- Updated dependencies [9d86d76]
- Updated dependencies [30ca87f]
- Updated dependencies [3627ecd]
- Updated dependencies [2a2c852]
- Updated dependencies [9ed12a5]
- Updated dependencies [3077144]
- Updated dependencies [9a9665f]
- Updated dependencies [c507634]
- Updated dependencies [e649a25]
- Updated dependencies [f6cacbb]
- Updated dependencies [b02a1e8]
- Updated dependencies [b87174d]
- Updated dependencies [3ad0c39]
- Updated dependencies [a52086c]
- Updated dependencies [6546ba5]
- Updated dependencies [1594b20]
- Updated dependencies [391ff3f]
- Updated dependencies [a5a366f]
- Updated dependencies [eba82b9]
- Updated dependencies [2567965]
- Updated dependencies [a415177]
- Updated dependencies [3627ecd]
- Updated dependencies [63a0f54]
- Updated dependencies [4018b25]
- Updated dependencies [f65201d]
  - @enduragent/kernel@0.1.1
  - @enduragent/engine@0.0.3

## 0.0.6

### Patch Changes

- e2ef5f7: User-facing: Cycling Coach now waits for you to ask before proposing a workout, while still creating workouts you explicitly request.

  Add cycling's unauthored-envelope capability metadata and disabled autonomous-prescription posture.

- 037a09a: Upgrade the Intervals.icu client to 0.3.1 and keep canonical managed activities separate from the snake_case Reference persistence boundary.
- 89a6522: Migrate managed calendar writes to the Intervals.icu client's canonical camelCase request contract.
- 0afbcad: User-facing: Local coaching can read historical athlete data from the training store and disclose when it was last synchronized.
- Updated dependencies [8ac6eec]
- Updated dependencies [a6f259c]
- Updated dependencies [ec24061]
- Updated dependencies [5428c22]
- Updated dependencies [61a8940]
- Updated dependencies [1977c1b]
- Updated dependencies [67369bb]
- Updated dependencies [0ab935f]
- Updated dependencies [42c6efa]
- Updated dependencies [517a34f]
- Updated dependencies [c122f29]
- Updated dependencies [111261c]
- Updated dependencies [4e996bc]
- Updated dependencies [66fc866]
- Updated dependencies [b8a8ef0]
- Updated dependencies [0b73876]
- Updated dependencies [00ee9f4]
- Updated dependencies [037a09a]
- Updated dependencies [68821e7]
- Updated dependencies [10c6d16]
- Updated dependencies [9a7961c]
- Updated dependencies [ded6067]
- Updated dependencies [336462d]
- Updated dependencies [89a6522]
- Updated dependencies [fd9cd3a]
  - @enduragent/kernel@0.1.0
  - @enduragent/engine@0.0.2

## 0.0.5

### Patch Changes

- e31ab52: Refactor shared workout-date validation, confirmation outcomes, proposal lookup, event provenance, and sport tool construction without changing behavior.
- Updated dependencies [e31ab52]
- Updated dependencies [1e40c2e]
- Updated dependencies [49844fa]
- Updated dependencies [03964f0]
  - @enduragent/core@0.1.2

## 0.0.4

### Patch Changes

- Updated dependencies [34c4bd4]
- Updated dependencies [bdbb513]
  - @enduragent/core@0.1.1

## 0.0.3

### Patch Changes

- 1d414e5: User-facing: The coach now mirrors your wording — it explains efforts in plain feel-language unless you used the technical term first, names the signal behind every recommendation, and the cycling zone numbers it prescribes now match the mainstream 7-zone scheme your head unit uses.

  Cross-sport voice rules (register-mirroring, name-your-basis, and scoped reply structure — reviews → prose, quick answers → direct, prescriptions → one step per line) move into Core's system-prompt builder, so they apply to every sport; the contradictory SOUL copies and the duplicate trademark substitution table are deleted, leaving exactly one table in Core's review block. The session-cluster gap becomes a sport-persona field Core renders generically instead of a hardcoded per-sport string. Cycling zone vocabulary aligns to the mainstream 7-zone numbering — sweet spot is taught as the named 88-94% sub-range rather than its own integer, threshold moves to Z4, and the zone-intensity midpoints are re-keyed so the calendar Load estimate agrees with the band a serialized zone step actually demands; the heart-rate cross-reference closes its gap and caveats that heart rate is an unreliable target above threshold. Periodization and taper numbers are steered to the deterministic plan tool instead of transcribed in skill prose, with a guard test pinning the dedup. The trademark lint now scans the per-sport skill markdown and SOUL files with a line-level skip directive.

- Updated dependencies [a9d75f7]
- Updated dependencies [fabc7f7]
- Updated dependencies [f18878d]
- Updated dependencies [3003f2a]
- Updated dependencies [4eafde4]
- Updated dependencies [b64d7ac]
- Updated dependencies [96053cf]
- Updated dependencies [1e40e7d]
- Updated dependencies [698ad66]
- Updated dependencies [c8b9d74]
- Updated dependencies [82defb5]
- Updated dependencies [e7b8236]
- Updated dependencies [0c34c56]
- Updated dependencies [ffe679a]
- Updated dependencies [eb4b9a6]
- Updated dependencies [73b3af4]
- Updated dependencies [383982b]
- Updated dependencies [65c8d82]
- Updated dependencies [0cd853b]
- Updated dependencies [12f522a]
- Updated dependencies [ebb0c3e]
- Updated dependencies [147e7e4]
- Updated dependencies [955990e]
- Updated dependencies [1079871]
- Updated dependencies [e755f86]
- Updated dependencies [1d414e5]
  - @enduragent/core@0.1.0

## 0.0.2

### Patch Changes

- 2078151: Every destructive memory write (section replace, plan overwrite, section
  rename) now appends a journal line to memory/MEMORY.history.jsonl before
  mutating: {ts, op, section, oldBody, newBody, source}. The journal is
  append-only, 0600, best-effort (a journal failure warns and never blocks
  the write), and makes silent fact loss reconstructible by replay. Write
  paths now declare their source (chat-tool, flush, sport-tool, migration).
- 4393d22: User-facing: Reference now recognizes mountain-bike, gravel, and e-bike rides as cycling activities.

  Widened the `IntervalsActivityType` union and the cycling sport's `intervalsActivityTypes` to include `MountainBikeRide`, `GravelRide`, and `EBikeRide`, so these rides route to the cycling adapter and reconcile with the cycling sport-family counts. The per-metric internal cycling gates are unchanged, so efficiency, durability, and consistency continue to treat e-bike rides as out of scope.

- Updated dependencies [374b206]
- Updated dependencies [a7b7fe2]
- Updated dependencies [5e302b6]
- Updated dependencies [9c650bb]
- Updated dependencies [47969d6]
- Updated dependencies [4fdfcec]
- Updated dependencies [38773bf]
- Updated dependencies [4defe74]
- Updated dependencies [e2370e6]
- Updated dependencies [3ff70ac]
- Updated dependencies [4e76fe9]
- Updated dependencies [6ff60a6]
- Updated dependencies [c397a32]
- Updated dependencies [b95107a]
- Updated dependencies [66fd011]
- Updated dependencies [2078151]
- Updated dependencies [e4b1b7e]
- Updated dependencies [e0ba166]
- Updated dependencies [1b22189]
- Updated dependencies [48ded71]
- Updated dependencies [5c44291]
- Updated dependencies [2443476]
- Updated dependencies [54e242a]
- Updated dependencies [83c77a4]
- Updated dependencies [12c13b6]
- Updated dependencies [4393d22]
- Updated dependencies [acd483a]
- Updated dependencies [0b9381f]
- Updated dependencies [3418139]
- Updated dependencies [e72da79]
- Updated dependencies [83c77a4]
- Updated dependencies [83c77a4]
- Updated dependencies [42c937b]
- Updated dependencies [04b4b50]
- Updated dependencies [d56b4c4]
- Updated dependencies [a5a1b44]
- Updated dependencies [3418139]
- Updated dependencies [00ada91]
- Updated dependencies [496b068]
- Updated dependencies [3418139]
- Updated dependencies [ad3b710]
- Updated dependencies [63a1184]
- Updated dependencies [dae2ea0]
- Updated dependencies [dc40cb2]
- Updated dependencies [edc9db6]
- Updated dependencies [75a9943]
- Updated dependencies [d829e74]
- Updated dependencies [e2a6017]
- Updated dependencies [315639a]
- Updated dependencies [3e61ba6]
- Updated dependencies [4c9d762]
  - @enduragent/core@0.0.2

## 0.0.1

### Patch Changes

- Updated dependencies [4a4f538]
  - @enduragent/core@0.0.1
