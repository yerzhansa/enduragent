// Source facts, model specifications, rules, witnesses, and covered code anchors
// for the Calendar's Life happened feature: the renderer controller, the coach
// daemon's tap beside Main Chat, and Keep it easy until I feel better.
//
// Every flag is read from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "controller" | "tap" | "keep-easy";

export type ControllerFlag =
  | "SurfaceSwitchWaitsForRun"
  | "FeelBetterChecksBusyFirst"
  | "RunGuardsBusy"
  | "ConfirmRoutesBySurface"
  | "DisposeUnbindsActions";

export type TapFlag =
  | "TapConfirmKeepsMainChatChange"
  | "TapReadsMainChatChangeInTransaction"
  | "TapReproposesInTransaction"
  | "TapReproposesOnlyMainChatChanges"
  | "NoOptionsOnceRidden"
  | "TapConfirmRefusedOnceRidden"
  | "ReplaceAndUndoNeedFreeToday"
  | "UndoStartsFromFirstTap"
  | "TapChecksExpectedVersion"
  | "EpisodeEndsOnceRidden"
  | "EpisodeEndsOnceTodayTaken";

export type KeepEasyFlag =
  | "KeepEasyRefusedWhileRunning"
  | "FeelBetterRefusedForEndedWindow"
  | "FeelBetterEndsToday"
  | "FeelBetterRestoresOnlyLaterDays"
  | "FeelBetterRestoresOnlyUntouched"
  | "RunningEndsAfterEndDate";

export type FlagName = ControllerFlag | TapFlag | KeepEasyFlag;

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

export const CONTROLLER = "apps/desktop-renderer/src/calendar/life-happened-controller.ts";
export const WIRING = "apps/desktop-renderer/src/calendar/life-happened-wiring.ts";
export const BANNER = "apps/desktop-renderer/src/ui/calendar/KeepingEasyBanner.tsx";
export const TAP = "packages/coach/src/life-happened-tap.ts";
export const TODAY = "packages/coach/src/life-happened-today.ts";
export const KEPT_EDITS = "packages/coach/src/plan-change-kept-edits.ts";
export const OPS = "packages/coach/src/plan-change-operations.ts";
export const PLAN_CHANGE_TODAY = "packages/coach/src/plan-change-today.ts";
export const RULES = "packages/coach/src/plan-change-rules.ts";
export const VIEW = "packages/coach/src/plan-calendar-life-happened.ts";
export const SPORT = "packages/sport-cycling/src/life-happened.ts";

const RUN = "const run = async (";
const FEEL_BETTER = "async feelBetter() {";
const TAP_INSIDE = "async function tapInside(";
const LIFE_HAPPENED_TAP = "export async function lifeHappenedTap(";
const TAP_TRANSACTION = "deps.store.transaction(";
const LIFE_HAPPENED_TODAY = "export function lifeHappenedToday(";
const EPISODE = "if (episode !== null) {";
const REFUSAL = "export function keepEasyRefusal(";
const RESTORE = "export function restoreAfterKeepEasy<";

const all = (...tests: readonly boolean[]): boolean => tests.every(Boolean);

// The part of the tap that runs inside its one SQLite transaction.
const insideTap = (s: Source): string =>
  s.code(s.block(TAP, TAP_INSIDE)) + s.code(s.call(TAP, TAP_TRANSACTION));

// lifeHappenedToday() after its signature, so `rodeToday: boolean` does not count.
const todayBody = (s: Source): string => {
  const fn = s.code(s.block(TODAY, LIFE_HAPPENED_TODAY));
  return fn.slice(fn.indexOf("): LifeHappenedToday"));
};

export const MODELS: readonly ModelSpec[] = [
  {
    name: "controller",
    dir: "controller",
    module: "LifeHappenedController",
    flags: [
      {
        name: "SurfaceSwitchWaitsForRun",
        says: "life-happened-controller.ts run() keeps the popover it started from and leaves open/error alone when the athlete is on another one, or open() and feelBetter() return while busy",
        read: (s) => {
          const run = s.code(s.block(CONTROLLER, RUN));
          const kept = /const\s+(\w+)\s*=\s*state\.open\b/.exec(run)?.[1];
          const runChecksSurface =
            kept !== undefined && new RegExp(`state\\.open\\s*[!=]==\\s*${kept}\\b`).test(run);
          const open = s.code(s.block(CONTROLLER, "open(surface) {"));
          const feelBetter = s.code(s.block(CONTROLLER, FEEL_BETTER));
          const switchAt = feelBetter.indexOf('open: "banner"');
          const switchRefused =
            /state\.busy/.test(open) && switchAt !== -1 && /state\.busy/.test(feelBetter.slice(0, switchAt));
          return runChecksSurface || switchRefused;
        },
      },
      {
        name: "FeelBetterChecksBusyFirst",
        says: "life-happened-controller.ts feelBetter() checks state.busy before patch({ open: \"banner\" }), or KeepingEasyBanner.tsx disables its I feel better trigger while busy",
        read: (s) => {
          const feelBetter = s.code(s.block(CONTROLLER, FEEL_BETTER));
          const switchAt = feelBetter.indexOf('open: "banner"');
          const checksFirst = switchAt !== -1 && /state\.busy/.test(feelBetter.slice(0, switchAt));
          const trigger = s.code(s.block(BANNER, "<PopoverTrigger"));
          return checksFirst || /disabled=\{[^}]*busy/.test(trigger);
        },
      },
      {
        name: "RunGuardsBusy",
        says: "life-happened-controller.ts run() returns while state.busy before it patches busy: true",
        read: (s) => {
          const run = s.code(s.block(CONTROLLER, RUN));
          const busyAt = run.search(/patch\(\s*\{\s*busy:\s*true/);
          return busyAt !== -1 && /if\s*\(\s*state\.busy\s*\)\s*return\b/.test(run.slice(0, busyAt));
        },
      },
      {
        name: "ConfirmRoutesBySurface",
        says: "life-happened-controller.ts approve() and notNow() pick the change with confirmOpen(), which reads bannerConfirm() on the banner and todayConfirm() otherwise",
        read: (s) => {
          const confirmOpen = s.code(s.block(CONTROLLER, "const confirmOpen = (): PlanChangeModel | null => {"));
          const approve = s.code(s.block(CONTROLLER, "async approve() {"));
          const notNow = s.code(s.block(CONTROLLER, "async notNow() {"));
          return all(
            /state\.open\s*===\s*"banner"\s*\?\s*bannerConfirm\(\s*read,\s*library\s*\)\s*:\s*todayConfirm\(\s*read,\s*library\s*\)/.test(confirmOpen),
            /const\s+change\s*=\s*confirmOpen\(\)/.test(approve),
            /const\s+change\s*=\s*confirmOpen\(\)/.test(notNow),
          );
        },
      },
      {
        name: "DisposeUnbindsActions",
        says: "life-happened-wiring.ts dispose() calls bindLifeHappenedActions(null), so no Calendar control reaches the controller afterwards",
        read: (s) => {
          const dispose = s.code(s.statement(WIRING, "dispose: () => store"));
          return /=>\s*\{?\s*store\.getState\(\)\.bindLifeHappenedActions\(\s*null\s*\)/.test(dispose);
        },
      },
    ],
    rules: [
      {
        name: "RunEndsOnItsOwnSurface",
        says: "An action that finishes closes, or shows its error on, only the popover it started from.",
        harm: "After the athlete switches popovers mid-action, the old action closes the popover they just opened or shows its error there.",
        breaksWhen: [
          {
            when: (f) => !f.SurfaceSwitchWaitsForRun,
            fixedWith: { SurfaceSwitchWaitsForRun: true },
            finding: "LH-1",
            because: "life-happened-controller.ts run() patches open/error on whatever popover is open when it ends, and open() and feelBetter() switch popovers while busy",
          },
        ],
        breakWith: [{ SurfaceSwitchWaitsForRun: false }],
        witness: "WitnessSwitchWhileBusy",
      },
      {
        name: "FeelBetterAlwaysGetsItsConfirm",
        says: "When the I feel better popover is open and nothing runs, it holds its confirm or an error that says why not.",
        harm: "I feel better clicked while a Today action runs opens the popover, but no preview is ever sent, so its Approve and Not now stay disabled with no message.",
        breaksWhen: [
          {
            when: (f) => !f.FeelBetterChecksBusyFirst,
            fixedWith: { FeelBetterChecksBusyFirst: true },
            finding: "LH-2",
            because: "life-happened-controller.ts feelBetter() patches open: \"banner\" before run() returns early for busy, and the banner trigger is never disabled",
          },
        ],
        breakWith: [{ FeelBetterChecksBusyFirst: false }],
        witness: "WitnessFeelBetterWhileBusy",
      },
      {
        name: "OneActionAtATime",
        says: "The controller never runs two actions at once.",
        harm: "A second action would race the first one's refresh and busy flag.",
        breaksWhen: [
          {
            when: (f) => !f.RunGuardsBusy && !f.FeelBetterChecksBusyFirst,
            fixedWith: { RunGuardsBusy: true },
            because: "life-happened-controller.ts run() stopped returning while state.busy, and feelBetter() reaches run() while busy",
          },
        ],
        breakWith: [{ RunGuardsBusy: false, FeelBetterChecksBusyFirst: false }],
        witness: "WitnessFeelBetterWhileBusy",
      },
      {
        name: "ConfirmActsOnShownSurface",
        says: "Approve and Not now act on the confirm of the popover the athlete is looking at.",
        harm: "Approve on the I feel better popover would apply or cancel the confirm under today's workout instead.",
        breaksWhen: [
          {
            when: (f) => !f.ConfirmRoutesBySurface,
            fixedWith: { ConfirmRoutesBySurface: true },
            because: "life-happened-controller.ts confirmOpen() stopped choosing bannerConfirm() for the banner",
          },
        ],
        breakWith: [{ ConfirmRoutesBySurface: false }],
        witness: "WitnessConfirmPressed",
      },
      {
        name: "NoActionAfterDispose",
        says: "No Calendar control starts an action after the Calendar is torn down.",
        harm: "A click after teardown would send a Plan Change from a dead Calendar.",
        breaksWhen: [
          {
            when: (f) => !f.DisposeUnbindsActions,
            fixedWith: { DisposeUnbindsActions: true },
            because: "life-happened-wiring.ts dispose() stopped calling bindLifeHappenedActions(null)",
          },
        ],
        breakWith: [{ DisposeUnbindsActions: false }],
        witness: "WitnessBusyAfterDispose",
      },
    ],
    steps: {
      AthleteOpensToday: "Athlete opens the Life happened popover under today's workout",
      AthleteCloses: "Athlete closes the popover",
      AthleteFeelsBetter: "Athlete clicks I feel better on the Keeping it easy banner",
      AthleteTaps: "Athlete taps a Life happened option",
      AthleteKeepsEasy: "Athlete clicks Keep it easy",
      AthleteConfirms: "Athlete clicks Approve or Not now on the open confirm",
      RpcSettles: "The coach daemon answers",
      RunEnds: "The Calendar refresh finishes and the action makes its last patch",
      Dispose: "The Calendar is torn down (pagehide)",
    },
  },
  {
    name: "tap",
    dir: "tap",
    module: "LifeHappenedTap",
    flags: [
      {
        name: "TapConfirmKeepsMainChatChange",
        says: "life-happened-tap.ts tapInside() branches on the pending Main Chat change (`if (... coach ...)`) before it returns life-happened-confirm, so a tap that needs the intervals.icu confirm leaves that change pending",
        read: (s) => {
          const inside = s.code(s.block(TAP, TAP_INSIDE));
          const confirmAt = inside.indexOf("life-happened-confirm");
          return confirmAt !== -1 && /if\s*\([^;{]*\bcoach\b/.test(inside.slice(0, confirmAt));
        },
      },
      {
        name: "TapReadsMainChatChangeInTransaction",
        says: "life-happened-tap.ts reads pendingCoachChange() inside the tap's transaction (tapInside or the transaction callback)",
        read: (s) => /pendingCoachChange\(/.test(insideTap(s)),
      },
      {
        name: "TapReproposesInTransaction",
        says: "life-happened-tap.ts proposes the Main Chat change again inside the tap's transaction (tapInside or the transaction callback)",
        read: (s) => /repropose/i.test(insideTap(s)),
      },
      {
        name: "TapReproposesOnlyMainChatChanges",
        says: "plan-change-kept-edits.ts reproposable(), or lifeHappenedTap(), leaves out a pending no-hard-training (Keep it easy) confirm",
        read: (s) =>
          /"no-hard-training"/.test(s.code(s.block(KEPT_EDITS, "function reproposable("))) ||
          /"no-hard-training"/.test(s.code(s.block(TAP, LIFE_HAPPENED_TAP))),
      },
      {
        name: "NoOptionsOnceRidden",
        says: "life-happened-today.ts lifeHappenedToday() reads rodeToday outside its standing-episode branch, so no option is offered once today's ride synced",
        read: (s) => {
          const episode = s.code(s.block(TODAY, EPISODE));
          return /rodeToday/.test(todayBody(s).replace(episode, ""));
        },
      },
      {
        name: "TapConfirmRefusedOnceRidden",
        says: "plan-change-kept-edits.ts approveChange() looks at the tap day's rides (rodeOn, rodeToday, readLifeHappenedToday or readWindow) before it applies a Life happened confirm",
        read: (s) =>
          /rodeOn\(|rodeToday|readLifeHappenedToday\(|readWindow\(/.test(
            s.code(s.block(KEPT_EDITS, "export async function approveChange(")),
          ),
      },
      {
        name: "ReplaceAndUndoNeedFreeToday",
        says: "life-happened-today.ts closes options and Undo in a standing episode when another workout now sits on today, or projectTodayChoice() refuses a today choice while a Life happened change stands",
        read: (s) => {
          const episode = s.code(s.block(TODAY, EPISODE));
          const choice = s.code(s.block(OPS, "export function projectTodayChoice("));
          return (
            /input\.draft\.weeks|\.date\s*===\s*input\.date/.test(episode) ||
            /lifeHappened|life-happened/.test(choice)
          );
        },
      },
      {
        name: "UndoStartsFromFirstTap",
        says: "life-happened-today.ts standingEpisode() walks back to the first change after the last Undo and uses its `before` as the original",
        read: (s) => {
          const episode = s.code(s.block(TODAY, "export function standingEpisode("));
          return all(
            /while\s*\(\s*first\s*>\s*0\s*&&\s*list\[first\s*-\s*1\]\?\.intent\.rule\.kind\s*!==\s*"original"\s*\)\s*first\s*-=\s*1/.test(episode),
            /const\s+original\s*=\s*list\[first\]\?\.before/.test(episode),
          );
        },
      },
      {
        name: "TapChecksExpectedVersion",
        says: "life-happened-tap.ts tapInside() returns change-updated when the Plan's version is not the one the Calendar read",
        read: (s) =>
          /if\s*\(\s*active\.version\s*!==\s*request\.expectedVersion\s*\)\s*return\s*\{\s*kind:\s*"done",\s*result:\s*UPDATED\s*\}/.test(
            s.code(s.block(TAP, TAP_INSIDE)),
          ),
      },
      {
        name: "EpisodeEndsOnceRidden",
        says: "life-happened-today.ts lifeHappenedToday() returns null once today's ride synced, before it looks for a standing episode, so no Life happened section stays on today",
        read: (s) => {
          const body = todayBody(s);
          const episode = body.indexOf("standingEpisode(");
          return episode >= 0 && /if\s*\(\s*input\.rodeToday\s*\)\s*return\s+null\b/.test(body.slice(0, episode));
        },
      },
      {
        name: "EpisodeEndsOnceTodayTaken",
        says: "life-happened-today.ts lifeHappenedToday() returns null in a standing episode once another workout sits on today, before it builds the episode's view",
        read: (s) => {
          const episode = s.code(s.block(TODAY, EPISODE));
          const taken = episode.search(/input\.draft\.weeks\s*\.some\(/);
          const view = episode.indexOf("return {");
          return taken >= 0 && view > taken && /\)\s*return\s+null\b/.test(episode.slice(taken, view));
        },
      },
    ],
    rules: [
      {
        name: "TapNeverDropsMainChatChange",
        says: "When no tap is running, Main Chat's pending proposal is still the pending Plan Change.",
        harm: "A Life happened tap silently withdraws the change the athlete was discussing in Main Chat.",
        breaksWhen: [
          {
            when: (f) => !f.TapConfirmKeepsMainChatChange,
            fixedWith: { TapConfirmKeepsMainChatChange: true },
            finding: "LH-3",
            because: "life-happened-tap.ts lifeHappenedTap() returns life-happened-confirm before it proposes the Main Chat change again, and the tap's preview retired it",
          },
          {
            when: (f) => !f.TapReadsMainChatChangeInTransaction,
            fixedWith: { TapReadsMainChatChangeInTransaction: true },
            finding: "LH-4",
            because: "life-happened-tap.ts reads pendingCoachChange() before its transaction, so a proposal made in between is retired and never proposed again",
          },
          {
            when: (f) => !f.TapReproposesInTransaction,
            fixedWith: { TapReproposesInTransaction: true },
            finding: "LH-4",
            because: "life-happened-tap.ts proposes the Main Chat change again after its transaction, so a newer proposal made in between is replaced by the old one",
          },
        ],
        breakWith: [
          {
            TapConfirmKeepsMainChatChange: false,
            TapReadsMainChatChangeInTransaction: true,
            TapReproposesInTransaction: true,
          },
          {
            TapConfirmKeepsMainChatChange: true,
            TapReadsMainChatChangeInTransaction: false,
            TapReproposesInTransaction: true,
          },
          {
            TapConfirmKeepsMainChatChange: true,
            TapReadsMainChatChangeInTransaction: true,
            TapReproposesInTransaction: false,
          },
        ],
        witness: "WitnessProposalDuringTap",
      },
      {
        name: "TapNeverRevivesCancelledChange",
        says: "A Main Chat proposal the athlete cancelled never comes back as the pending Plan Change.",
        harm: "A proposal the athlete said Not now to reappears after a Life happened tap.",
        breaksWhen: [
          {
            when: (f) => !f.TapReadsMainChatChangeInTransaction,
            fixedWith: { TapReadsMainChatChangeInTransaction: true },
            finding: "LH-4",
            because: "life-happened-tap.ts reads pendingCoachChange() before its transaction and proposes what it read even if the athlete cancelled it in between",
          },
        ],
        breakWith: [{ TapReadsMainChatChangeInTransaction: false }],
        witness: "WitnessCancelDuringTap",
      },
      {
        name: "KeepEasyConfirmOnlyWhileTiredOrSick",
        says: "The Keep it easy confirm is pending only while Tired or sick is today's standing Life happened change.",
        harm: "After Undo, or after replacing Tired or sick, the Keep it easy confirm comes back and can be approved for a day the athlete no longer marks as tired.",
        breaksWhen: [
          {
            when: (f) => !f.TapReproposesOnlyMainChatChanges,
            fixedWith: { TapReproposesOnlyMainChatChanges: true },
            finding: "LH-5",
            because: "pendingCoachChange() treats a no-hard-training preview as a Main Chat change, so lifeHappenedTap() proposes Keep it easy again after Undo or a replacing tap",
          },
        ],
        breakWith: [{ TapReproposesOnlyMainChatChanges: false }],
        witness: "WitnessUndoBesideKeepEasy",
      },
      {
        name: "EveryAppliedTapCanBeUndone",
        says: "A Life happened change is applied only while its Undo is still offered (no ride for today has synced).",
        harm: "A tap applied after today's ride synced moves or removes today's workout with no Undo.",
        breaksWhen: [
          {
            when: (f) => !f.NoOptionsOnceRidden,
            fixedWith: { NoOptionsOnceRidden: true },
            finding: "LH-6",
            because: "life-happened-today.ts offers every option when no episode stands, whatever rodeToday says",
          },
          {
            when: (f) => !f.TapConfirmRefusedOnceRidden,
            fixedWith: { TapConfirmRefusedOnceRidden: true },
            finding: "LH-6",
            because: "plan-change-kept-edits.ts approveChange() applies a Life happened confirm without looking at today's rides",
          },
        ],
        breakWith: [
          { NoOptionsOnceRidden: false, TapConfirmRefusedOnceRidden: true },
          { NoOptionsOnceRidden: true, TapConfirmRefusedOnceRidden: false },
        ],
        witness: "WitnessTapAfterRide",
      },
      {
        name: "TodayHoldsOneWorkout",
        says: "Today never holds both the tapped workout and another pool workout chosen for today.",
        harm: "In a Flexible Plan, Undo after choosing another pool workout for today puts two workouts on today.",
        breaksWhen: [
          {
            when: (f) => !f.ReplaceAndUndoNeedFreeToday,
            fixedWith: { ReplaceAndUndoNeedFreeToday: true },
            finding: "LH-7",
            because: "life-happened-today.ts keeps Undo and the other options open when another workout was chosen for today, and projectTodayChoice() allows that choice while a Life happened change stands",
          },
        ],
        breakWith: [{ ReplaceAndUndoNeedFreeToday: false }],
        witness: "WitnessUndoAfterChoice",
      },
      {
        name: "UndoRestoresOriginal",
        says: "Undo after chained taps brings back the workout planned before the first tap, even with unrelated Plan Changes in between.",
        harm: "Undo would bring back an in-between version, such as the 45-minute ride, instead of the planned one.",
        breaksWhen: [
          {
            when: (f) => !f.UndoStartsFromFirstTap,
            fixedWith: { UndoStartsFromFirstTap: true },
            because: "life-happened-today.ts standingEpisode() stopped walking back to the first change after the last Undo",
          },
        ],
        breakWith: [{ UndoStartsFromFirstTap: false }],
        witness: "WitnessUndoAfterReplace",
      },
      {
        name: "StaleTapNeverApplies",
        says: "A tap sent from a Calendar read older than the Plan's current version is never applied.",
        harm: "A tap from an old read would apply on top of a change the athlete has not seen.",
        breaksWhen: [
          {
            when: (f) => !f.TapChecksExpectedVersion,
            fixedWith: { TapChecksExpectedVersion: true },
            because: "life-happened-tap.ts tapInside() stopped comparing active.version with request.expectedVersion",
          },
        ],
        breakWith: [{ TapChecksExpectedVersion: false }],
        witness: "WitnessStaleTap",
      },
      {
        name: "LifeHappenedEndsOnceRidden",
        says: "Once a ride for today synced, today shows no Life happened section (no options, pressed option, result line or Undo), whether or not a tap stands.",
        harm: "After the athlete rode, today's popover still shows Life happened with the tap's pressed option and result line, against ADR-0094.",
        breaksWhen: [
          {
            when: (f) => !f.EpisodeEndsOnceRidden,
            fixedWith: { EpisodeEndsOnceRidden: true },
            finding: "LH-8",
            because: "life-happened-today.ts lifeHappenedToday() keeps a standing episode's view after today's ride synced",
          },
          {
            when: (f) => !f.NoOptionsOnceRidden,
            fixedWith: { NoOptionsOnceRidden: true },
            finding: "LH-6",
            because: "life-happened-today.ts lifeHappenedToday() offers every option once today's ride synced before any tap",
          },
        ],
        breakWith: [{ EpisodeEndsOnceRidden: false }, { NoOptionsOnceRidden: false }],
        witness: "WitnessRideAfterTap",
      },
      {
        name: "LifeHappenedEndsOnceTodayTaken",
        says: "Once another Plan workout sits on today after a tap, today shows no Life happened section for that tap (no pressed option, result line or Undo).",
        harm: "In a Flexible Plan, today's popover keeps saying what the tap did to a workout that is no longer on today, beside the workout the athlete chose.",
        breaksWhen: [
          {
            when: (f) => !f.EpisodeEndsOnceTodayTaken,
            fixedWith: { EpisodeEndsOnceTodayTaken: true },
            finding: "LH-7",
            because: "life-happened-today.ts lifeHappenedToday() keeps a standing episode's view, with its result line, once another workout sits on today",
          },
        ],
        breakWith: [{ EpisodeEndsOnceTodayTaken: false }],
        witness: "WitnessChoiceAfterTap",
      },
    ],
    steps: {
      MainChatProposes: "Main Chat proposes a Plan Change",
      MainChatNotNow: "Athlete says Not now to Main Chat's proposal",
      MainChatApproves: "Athlete approves Main Chat's proposal",
      ChooseW2ForToday: "Athlete chooses another pool workout for today (Flexible Plan)",
      CalendarKeepEasy: "Athlete clicks Keep it easy",
      CalendarKeepEasyDecided: "Athlete approves or declines Keep it easy",
      ApproveTapConfirm: "Athlete approves the tap's intervals.icu confirm",
      NotNowTapConfirm: "Athlete says Not now to the tap's confirm",
      RideSyncs: "Today's ride syncs",
      TodayEditedInIntervals: "Athlete edits today's workout in intervals.icu",
      TapSent: "Athlete taps a Life happened option or Undo",
      TapReadsMainChatChange: "The tap reads the pending Main Chat change, outside its transaction",
      TapCommits: "The tap's transaction commits",
      TapReproposes: "The tap proposes the Main Chat change again, after its transaction",
    },
  },
  {
    name: "keep-easy",
    dir: "keep-easy",
    module: "KeepItEasy",
    flags: [
      {
        name: "KeepEasyRefusedWhileRunning",
        says: "plan-change-today.ts keepEasyRefusal() refuses no-hard-training while runningKeepEasy() finds a window, and the preview calls keepEasyRefusal()",
        read: (s) => {
          const keep = s.code(s.block(PLAN_CHANGE_TODAY, 'if (intent.kind === "no-hard-training") {'));
          return all(
            /return\s+running\s*===\s*null\s*\?\s*null\s*:/.test(keep),
            /const\s+running\s*=\s*runningKeepEasy\(/.test(s.code(s.block(PLAN_CHANGE_TODAY, REFUSAL))),
            /keepEasyRefusal\(\s*intent,\s*standing,\s*previewTodayDateKey\s*\)/.test(
              s.code(s.statement(OPS, "const refusal = keepEasyRefusal(")),
            ),
          );
        },
      },
      {
        name: "FeelBetterRefusedForEndedWindow",
        says: "plan-change-today.ts keepEasyRefusal() refuses end-no-hard-training unless intent.changeId is the running window's",
        read: (s) => {
          const end = s.code(s.block(PLAN_CHANGE_TODAY, 'if (intent.kind === "end-no-hard-training") {'));
          return /if\s*\(\s*running\?\.changeId\s*!==\s*intent\.changeId\s*\)\s*return\s*"/.test(end);
        },
      },
      {
        name: "FeelBetterEndsToday",
        says: "plan-change-today.ts keepEasyRefusal() refuses end-no-hard-training unless intent.end is today, and both Keep it easy intents are day bound",
        read: (s) => {
          const end = s.code(s.block(PLAN_CHANGE_TODAY, 'if (intent.kind === "end-no-hard-training") {'));
          const dayBound = s.code(s.statement(PLAN_CHANGE_TODAY, "const DAY_BOUND"));
          return all(
            /intent\.end\s*===\s*civilOf\(\s*todayDateKey\s*\)\s*\?\s*null\s*:/.test(end),
            /"no-hard-training"/.test(dayBound),
            /"end-no-hard-training"/.test(dayBound),
          );
        },
      },
      {
        name: "FeelBetterRestoresOnlyLaterDays",
        says: "sport-cycling life-happened.ts restoreAfterKeepEasy() restores only rows dated after `end`, before and after",
        read: (s) => {
          const restore = s.code(s.block(SPORT, RESTORE));
          return all(
            /const\s+later\s*=\s*\(\s*workout[^)]*\)\s*=>\s*workout\?\.date\s*!=\s*null\s*&&\s*workout\.date\s*>\s*input\.end/.test(restore),
            /!later\(\s*row\.before\s*\)/.test(restore),
            /!later\(\s*row\.after\s*\)/.test(restore),
          );
        },
      },
      {
        name: "FeelBetterRestoresOnlyUntouched",
        says: "sport-cycling life-happened.ts restoreAfterKeepEasy() skips a row whose current workout no longer matches the digest Keep it easy left",
        read: (s) => {
          const restore = s.code(s.block(SPORT, RESTORE));
          return all(
            /digest\(\s*now\s*\)\s*===\s*digest\(\s*row\.after\s*\)/.test(restore),
            /if\s*\(\s*!untouched\b/.test(restore),
          );
        },
      },
      {
        name: "RunningEndsAfterEndDate",
        says: "plan-change-today.ts runningKeepEasy() keeps only a window not ended early whose end is today or later, and the Calendar banner reads it",
        read: (s) => {
          const running = s.code(s.block(PLAN_CHANGE_TODAY, "export function runningKeepEasy("));
          const view = s.code(s.block(VIEW, "export async function readLifeHappenedView("));
          return all(
            /!window\.endedEarly\s*&&\s*today\s*<=\s*window\.end/.test(running),
            /const\s+running\s*=\s*runningKeepEasy\(\s*standing,\s*todayDateKey\s*\)/.test(view),
          );
        },
      },
    ],
    rules: [
      {
        name: "OneKeepEasyRunsAtATime",
        says: "Two Keep it easy windows are never on at once.",
        harm: "A second window would stack on the first, and I feel better would end only one of them.",
        breaksWhen: [
          {
            when: (f) => !f.KeepEasyRefusedWhileRunning,
            fixedWith: { KeepEasyRefusedWhileRunning: true },
            because: "plan-change-today.ts keepEasyRefusal() stopped refusing a second window while one runs",
          },
        ],
        breakWith: [{ KeepEasyRefusedWhileRunning: false }],
        witness: "WitnessSecondKeepEasyTried",
      },
      {
        name: "KeepEasyEndsByItself",
        says: "The Keeping it easy banner shows only a window that is still on; it goes away by itself after its end date.",
        harm: "The banner would stay after Keep it easy ended, and I feel better would offer to end it again.",
        breaksWhen: [
          {
            when: (f) => !f.RunningEndsAfterEndDate,
            fixedWith: { RunningEndsAfterEndDate: true },
            because: "plan-change-today.ts runningKeepEasy() stopped comparing today with the window's end",
          },
        ],
        breakWith: [{ RunningEndsAfterEndDate: false }],
        witness: "WitnessPastEndDate",
      },
      {
        name: "FeelBetterNeverOverwritesAnEdit",
        says: "I feel better never puts back a hard workout over a change the athlete made to it after Keep it easy.",
        harm: "The athlete's own edit would be replaced by the old hard workout.",
        breaksWhen: [
          {
            when: (f) => !f.FeelBetterRestoresOnlyUntouched,
            fixedWith: { FeelBetterRestoresOnlyUntouched: true },
            because: "restoreAfterKeepEasy() stopped comparing the current workout with the digest Keep it easy left",
          },
        ],
        breakWith: [{ FeelBetterRestoresOnlyUntouched: false }],
        witness: "WitnessEditedThenFeelBetter",
      },
      {
        name: "HardComesBackOnlyAfterToday",
        says: "I feel better puts hard workouts back only on days after today.",
        harm: "A hard workout would come back for today, the day the athlete still felt unwell.",
        breaksWhen: [
          {
            when: (f) => !f.FeelBetterEndsToday,
            fixedWith: { FeelBetterEndsToday: true },
            because: "keepEasyRefusal() stopped refusing an I feel better whose end is not today",
          },
          {
            when: (f) => !f.FeelBetterRestoresOnlyLaterDays,
            fixedWith: { FeelBetterRestoresOnlyLaterDays: true },
            because: "restoreAfterKeepEasy() stopped skipping rows dated on or before `end`",
          },
        ],
        breakWith: [{ FeelBetterEndsToday: false }, { FeelBetterRestoresOnlyLaterDays: false }],
        witness: "WitnessFeelBetterApplied",
      },
      {
        name: "FeelBetterOnlyEndsRunningWindow",
        says: "I feel better ends only a Keep it easy window that is still on.",
        harm: "A stale I feel better would end a window that already ended, moving its recorded end.",
        breaksWhen: [
          {
            when: (f) => !f.FeelBetterRefusedForEndedWindow,
            fixedWith: { FeelBetterRefusedForEndedWindow: true },
            because: "keepEasyRefusal() stopped refusing an I feel better for a window that is not running",
          },
          {
            when: (f) => !f.RunningEndsAfterEndDate,
            fixedWith: { RunningEndsAfterEndDate: true },
            because: "runningKeepEasy() still finds a window after its end date",
          },
        ],
        breakWith: [{ FeelBetterRefusedForEndedWindow: false }, { RunningEndsAfterEndDate: false }],
        witness: "WitnessStaleFeelBetter",
      },
    ],
    steps: {
      PreviewKeepEasy: "Athlete clicks Keep it easy",
      ApproveKeepEasy: "Athlete approves Keep it easy",
      PreviewFeelBetter: "Athlete clicks I feel better, maybe from yesterday's read",
      ApproveFeelBetter: "Athlete approves I feel better",
      Decline: "Athlete says Not now",
      AthleteChangesWorkout: "Athlete changes a workout Keep it easy made easy",
      DayEnds: "Midnight",
    },
  },
];

export const COVERED: readonly Covered[] = [
  { file: CONTROLLER, kind: "block", needle: RUN, models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "const confirmOpen = (): PlanChangeModel | null => {", models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "open(surface) {", models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "close() {", models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "observe(read) {", models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "async tap(option) {", models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "async keepEasy() {", models: "controller" },
  { file: CONTROLLER, kind: "block", needle: FEEL_BETTER, models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "async approve() {", models: "controller" },
  { file: CONTROLLER, kind: "block", needle: "async notNow() {", models: "controller" },
  { file: WIRING, kind: "block", needle: "const controller = createLifeHappenedController({", models: "controller" },
  { file: WIRING, kind: "block", needle: "store.getState().bindLifeHappenedActions({", models: "controller" },
  { file: WIRING, kind: "statement", needle: "dispose: () => store", models: "controller" },
  { file: BANNER, kind: "block", needle: "<PopoverTrigger", models: "controller" },
  { file: TAP, kind: "block", needle: TAP_INSIDE, models: "tap" },
  { file: TAP, kind: "block", needle: LIFE_HAPPENED_TAP, models: "tap" },
  { file: TODAY, kind: "block", needle: "export function standingEpisode(", models: "tap" },
  { file: TODAY, kind: "block", needle: LIFE_HAPPENED_TODAY, models: "tap" },
  { file: TODAY, kind: "block", needle: "export async function readLifeHappenedToday(", models: "tap" },
  { file: KEPT_EDITS, kind: "block", needle: "function reproposable(", models: "tap" },
  { file: KEPT_EDITS, kind: "block", needle: "export async function pendingCoachChange(", models: "tap" },
  { file: KEPT_EDITS, kind: "block", needle: "export async function approveChange(", models: "tap" },
  { file: OPS, kind: "block", needle: "export function projectTodayChoice(", models: "tap" },
  { file: OPS, kind: "statement", needle: "const refusal = keepEasyRefusal(", models: "keep-easy" },
  { file: PLAN_CHANGE_TODAY, kind: "statement", needle: "const DAY_BOUND", models: "keep-easy" },
  { file: PLAN_CHANGE_TODAY, kind: "block", needle: "export function runningKeepEasy(", models: "keep-easy" },
  { file: PLAN_CHANGE_TODAY, kind: "block", needle: REFUSAL, models: "keep-easy" },
  { file: PLAN_CHANGE_TODAY, kind: "block", needle: "export function keepEasyEnded(", models: "keep-easy" },
  { file: RULES, kind: "block", needle: "endedEarly: boolean }[] {", models: "keep-easy" },
  { file: SPORT, kind: "block", needle: RESTORE, models: "keep-easy" },
  { file: VIEW, kind: "block", needle: "export async function readLifeHappenedView(", models: "tap, keep-easy" },
];
