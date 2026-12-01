// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Calendar, Activity review, and Plan creation renderer wiring.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "plan-ftp" | "ftp-panel" | "ride-detail" | "calendar-sheets";

export type PlanFtpFlag =
  | "RefreshOnOpenFtpQuestion"
  | "RefreshGuardsNoPlan"
  | "RefreshOnEditingFtp"
  | "RefreshOnAnsweredFtp"
  | "EditFtpTriggersRefresh";

export type FtpPanelFlag =
  | "OpenPublishesCachedRead"
  | "LeaveViewClosesFtpSheet"
  | "LoadBlockedDuringAnswer"
  | "LoadClearsNotice"
  | "AnswerGuardsBusyAndProposal"
  | "CloseGuardsBusy";

export type RideDetailFlag =
  | "DetailChecksGenAndDisposed"
  | "DetailStopsAtFailedCap"
  | "DetailCancelsPollOnAgain"
  | "LapsLandedGuardsTransition"
  | "DetailRefreshSkipsLoading"
  | "OpenRideSelectsTarget"
  | "OpenWaitsForUncachedTarget"
  | "SubscribeReadsLatestState";

export type CalendarSheetsFlag =
  | "ClearForGuardsInFlight"
  | "ReplaceGuardsEnding"
  | "WorkoutActionsPairNote"
  | "AutoOpenRechecksChat"
  | "OpenerCancelledOnOtherSheet"
  | "OpenerCancelledOnNavOrLeave";

export type FlagName = PlanFtpFlag | FtpPanelFlag | RideDetailFlag | CalendarSheetsFlag;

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

export const PAGE_WIRING = "apps/desktop-renderer/src/page-wiring.ts";
export const BOOT = "apps/desktop-renderer/src/boot.ts";
export const CHAT_CONTROLLER = "apps/desktop-renderer/src/chat/controller.ts";
export const FTP_CONTROLLER = "apps/desktop-renderer/src/activity-review/ftp-controller.ts";
export const RIDE_DETAIL_CONTROLLER =
  "apps/desktop-renderer/src/activity-review/ride-detail-controller.ts";
export const ACTIVITY_REVIEW_WIRING = "apps/desktop-renderer/src/activity-review/wiring.ts";
export const ACTIVITY_REVIEW_CONTROLLER = "apps/desktop-renderer/src/activity-review/controller.ts";
export const CALENDAR_WIRING = "apps/desktop-renderer/src/calendar/wiring.ts";
export const WORKOUT_OPENER = "apps/desktop-renderer/src/calendar/workout-opener.ts";

export const MODELS: readonly ModelSpec[] = [
  {
    name: "plan-ftp",
    dir: "plan-ftp",
    module: "PlanFtpWiring",
    flags: [
      {
        name: "RefreshOnOpenFtpQuestion",
        says: "refreshOpenFtpQuestion reloads Plan creation when openQuestion.kind === 'ftp-question'",
        read: (s) => {
          const body = s.code(s.block(PAGE_WIRING, "export function refreshOpenFtpQuestion("));
          const boot = s.code(s.block(BOOT, "refreshTrainingContext: async () =>"));
          return (
            /openQuestion\?\.kind\s*===\s*"ftp-question"/.test(body) &&
            /\brefresh\(\)/.test(body) &&
            /\brefreshOpenFtpQuestion\(/.test(boot)
          );
        },
      },
      {
        name: "RefreshGuardsNoPlan",
        says: "refreshOpenFtpQuestion checks Plan creation state before calling refresh()",
        read: (s) =>
          /\bif\s*\(/.test(s.code(s.block(PAGE_WIRING, "export function refreshOpenFtpQuestion("))),
      },
      {
        name: "RefreshOnEditingFtp",
        says: "refreshOpenFtpQuestion reloads Plan creation while planCreationEditingKey === 'ftp'",
        read: (s) =>
          /\bplanCreationEditingKey\b/.test(
            s.code(s.block(PAGE_WIRING, "export function refreshOpenFtpQuestion(")),
          ),
      },
      {
        name: "RefreshOnAnsweredFtp",
        says: "refreshOpenFtpQuestion reloads Plan creation when answeredSummaries includes 'ftp' (or whenever a Plan creation is active)",
        read: (s) => {
          const body = s.code(s.block(PAGE_WIRING, "export function refreshOpenFtpQuestion("));
          return (
            /\bansweredSummaries\b/.test(body) ||
            /planCreation\s*!==\s*null/.test(body) ||
            /planCreation\s*!=\s*null/.test(body)
          );
        },
      },
      {
        name: "EditFtpTriggersRefresh",
        says: "editPlanCreation reloads Plan creation when reopening the FTP answer",
        read: (s) =>
          /\b(?:runPlanCreationLoad|refreshPlanCreation|loadPlanCreation)\(/.test(
            s.code(s.block(CHAT_CONTROLLER, "editPlanCreation(answerKey) {")),
          ),
      },
    ],
    rules: [
      {
        name: "OpenFtpQuestionFreshAfterSync",
        says: "When the FTP question is the active open question and no reload is in flight, it shows the latest synced FTP.",
        harm: "After a sync brings a new FTP from intervals.icu, the open FTP question stays on stale FTP options.",
        breaksWhen: [
          {
            when: (f) => !f.RefreshOnOpenFtpQuestion,
            fixedWith: { RefreshOnOpenFtpQuestion: true },
            because: "refreshOpenFtpQuestion no longer refreshes an open ftp-question after sync",
          },
        ],
        breakWith: [{ RefreshOnOpenFtpQuestion: false }],
        witness: "WitnessOpenFtpAfterSync",
      },
      {
        name: "NoSpuriousRefreshWithoutPlan",
        says: "A sync while no Plan creation is active never calls refreshPlanCreation().",
        harm: "Every background sync triggers unnecessary listPlanningRequests RPCs even when no Plan creation is running.",
        breaksWhen: [
          {
            when: (f) => !f.RefreshGuardsNoPlan,
            fixedWith: { RefreshGuardsNoPlan: true },
            because:
              "refreshOpenFtpQuestion calls refresh() unconditionally even with no active Plan creation",
          },
        ],
        breakWith: [{ RefreshGuardsNoPlan: false }],
        witness: "WitnessSyncWithoutPlan",
      },
      {
        name: "EditedFtpQuestionFreshAfterSync",
        says: "When the athlete reopens or edits an already-answered FTP question after a sync, it shows the latest synced FTP.",
        harm: "After answering FTP, syncing a new FTP from intervals.icu, and clicking Edit on FTP (or syncing while editing), the FTP form displays stale pre-sync FTP options (known 5b bug).",
        breaksWhen: [
          {
            when: (f) =>
              !f.RefreshOnAnsweredFtp && (!f.RefreshOnEditingFtp || !f.EditFtpTriggersRefresh),
            fixedWith: { RefreshOnAnsweredFtp: true },
            finding: "F1",
            because:
              "page-wiring.ts refreshOpenFtpQuestion only checks openQuestion.kind === 'ftp-question' and chat/controller.ts editPlanCreation does not reload Plan creation",
          },
        ],
        breakWith: [
          {
            RefreshOnAnsweredFtp: false,
            RefreshOnEditingFtp: false,
            EditFtpTriggersRefresh: false,
          },
          { RefreshOnAnsweredFtp: false, RefreshOnEditingFtp: true, EditFtpTriggersRefresh: false },
          { RefreshOnAnsweredFtp: false, RefreshOnEditingFtp: false, EditFtpTriggersRefresh: true },
        ],
        witness: "WitnessEditingFtpAfterSync",
      },
    ],
    steps: {
      StartPlanCreationAtFtp: "Plan creation reaches the FTP question",
      AnswerFtpQuestion: "Athlete answers FTP and advances past openQuestion = ftp-question",
      PressEditFtp: "Athlete presses Edit on FTP (chat/controller.ts editPlanCreation)",
      CancelEditFtp: "Athlete cancels Edit on FTP",
      SubmitEditedFtp: "Athlete submits edited FTP answer",
      SyncUpdatesFtp: "Sync updates coach FTP and runs page-wiring.ts refreshOpenFtpQuestion",
      RefreshLoadResolves:
        "chatController.refreshPlanCreation() resolves and installs latest model",
    },
  },
  {
    name: "ftp-panel",
    dir: "ftp-panel",
    module: "FtpPanelWiring",
    flags: [
      {
        name: "OpenPublishesCachedRead",
        says: "ftp-controller.ts open() publishes cached ready state before load() finishes",
        read: (s) => {
          const openBlock = s.code(s.block(FTP_CONTROLLER, "open() {"));
          return !/kind:\s*"loading"/.test(openBlock);
        },
      },
      {
        name: "LeaveViewClosesFtpSheet",
        says: "activity-review/wiring.ts closes the FTP sheet when leaving Activity review",
        read: (s) =>
          /\bftp\.close\(/.test(
            s.code(s.block(ACTIVITY_REVIEW_WIRING, "const dispose = store.subscribe(")),
          ),
      },
      {
        name: "LoadBlockedDuringAnswer",
        says: "ftp-controller.ts load() does not run or hijack generation while an answer is in flight",
        read: (s) =>
          /state\.busy\s*!==\s*null/.test(
            s.code(s.block(FTP_CONTROLLER, "const load = async (): Promise<void> =>")),
          ),
      },
      {
        name: "LoadClearsNotice",
        says: "ftp-controller.ts load() clears stale notice when updating a ready FTP read",
        read: (s) =>
          /\.\.\.state\s*,\s*read:\s*result\s*,\s*notice:\s*"none"/.test(
            s.code(s.block(FTP_CONTROLLER, "const load = async (): Promise<void> =>")),
          ),
      },
      {
        name: "AnswerGuardsBusyAndProposal",
        says: "ftp-controller.ts answer() guards busy !== null and proposal.kind === 'none'",
        read: (s) => {
          const body = s.code(s.block(FTP_CONTROLLER, "async answer(answer) {"));
          return (
            /state\.busy\s*!==\s*null/.test(body) && /proposal\.kind\s*===\s*"none"/.test(body)
          );
        },
      },
      {
        name: "CloseGuardsBusy",
        says: "ftp-controller.ts close() refuses to close while state.busy !== null",
        read: (s) => /state\.busy\s*!==\s*null/.test(s.code(s.block(FTP_CONTROLLER, "close() {"))),
      },
    ],
    rules: [
      {
        name: "SingleAnswerAndLockedClose",
        says: "At most one FTP answer RPC runs at a time, only for a visible proposal, and close() cannot dismiss the sheet mid-answer.",
        harm: "Double-submitting or closing mid-write could issue conflicting FTP writes to intervals.icu or lose write confirmation feedback.",
        breaksWhen: [
          {
            when: (f) => !f.AnswerGuardsBusyAndProposal,
            fixedWith: { AnswerGuardsBusyAndProposal: true },
            because:
              "ftp-controller.ts answer() no longer guards busy !== null and proposal.kind === 'none'",
          },
          {
            when: (f) => !f.CloseGuardsBusy,
            fixedWith: { CloseGuardsBusy: true },
            because: "ftp-controller.ts close() no longer guards state.busy !== null",
          },
        ],
        breakWith: [{ AnswerGuardsBusyAndProposal: false }, { CloseGuardsBusy: false }],
        witness: "WitnessAnswerWritten",
      },
      {
        name: "NoStaleFtpOnOpen",
        says: "Opening the FTP sheet or returning to Activity review never renders stale cached FTP/proposal data before the fresh read lands.",
        harm: "Opening the FTP sheet flashes the previous FTP proposal reason for 1+ frames until load() finishes, and leaving Activity review without closing the sheet flashes stale data on return.",
        breaksWhen: [
          {
            when: (f) => f.OpenPublishesCachedRead,
            fixedWith: { OpenPublishesCachedRead: false },
            finding: "F2",
            because:
              "ftp-controller.ts open() publishes cached ready state before void load() resolves (1-frame stale FTP reason flash)",
          },
          {
            when: (f) => !f.LeaveViewClosesFtpSheet,
            fixedWith: { LeaveViewClosesFtpSheet: true },
            finding: "F2b",
            because:
              "activity-review/wiring.ts does not call ftp.close() when leaving Activity review, so returning renders the open sheet with stale data",
          },
        ],
        breakWith: [
          { OpenPublishesCachedRead: true, LeaveViewClosesFtpSheet: true },
          { OpenPublishesCachedRead: false, LeaveViewClosesFtpSheet: false },
        ],
        witness: "WitnessOpenAfterExternalChange",
      },
      {
        name: "AnswerNeverOverwrittenByLoad",
        says: "An overlapping ftp.load() never overwrites the panel while an answer is busy or reverts the panel to pre-answer FTP data after answer() resolves.",
        harm: "A lap-read, file-landing, ride decision, or sync triggering ftp.load() during Confirm hijacks generation and can overwrite the newly written FTP and cleared proposal back to the old FTP.",
        breaksWhen: [
          {
            when: (f) => !f.LoadBlockedDuringAnswer,
            fixedWith: { LoadBlockedDuringAnswer: true },
            finding: "F3",
            because:
              "ftp-controller.ts load() runs and increments generation while state.busy !== null, and answer() does not fence against it on settle",
          },
        ],
        breakWith: [{ LoadBlockedDuringAnswer: false }],
        witness: "WitnessLoadDuringAnswer",
      },
      {
        name: "WrittenNoticeMatchesLatestFtp",
        says: "The 'written' notice always describes the FTP version actually written, and never suppresses refreshRides() on a later external FTP change.",
        harm: "If the FTP sheet stays open after Confirm and a later load() brings a different FTP from intervals.icu, FtpNoticeLine claims the new FTP was set by the app and activity-review/wiring.ts skips refreshRides().",
        breaksWhen: [
          {
            when: (f) => !f.LoadClearsNotice,
            fixedWith: { LoadClearsNotice: true, LoadBlockedDuringAnswer: true },
            finding: "F4",
            because:
              "ftp-controller.ts load() spreads ...state without clearing notice, leaving notice = 'written' sticky across later reads",
          },
          {
            when: (f) => !f.LoadBlockedDuringAnswer,
            fixedWith: { LoadBlockedDuringAnswer: true, LoadClearsNotice: true },
            finding: "F3",
            because:
              "an unblocked load() during answer() can also revert panelVer underneath notice = 'written'",
          },
        ],
        breakWith: [{ LoadClearsNotice: false, LoadBlockedDuringAnswer: true }],
        witness: "WitnessExternalChangeAfterWrite",
      },
    ],
    steps: {
      EnterActivityReview: "Athlete enters Activity review (controller.open + ftp.load)",
      LeaveActivityReview: "Athlete leaves Activity review for another view",
      CoachFtpChangesExternally: "Coach FTP / proposal reason changes externally",
      OpenFtpSheet: "Athlete opens FTP sheet (ftp-controller.ts open -> load)",
      CloseFtpSheet: "Athlete closes FTP sheet (ftp-controller.ts close)",
      BackgroundTriggerFtpLoad: "lapsLanded / fileLanded / decide calls ftp.load()",
      LoadResolvesOk: "In-flight ftp.load() resolves with status = 'ftp'",
      LoadResolvesFailed: "In-flight ftp.load() fails",
      StartFtpAnswer: "Athlete submits proposal answer (ftp-controller.ts answer)",
      AnswerResolvesWritten: "ftp.answer() resolves with outcome = 'written'",
      AnswerResolvesFailed: "ftp.answer() fails",
    },
  },
  {
    name: "ride-detail",
    dir: "ride-detail",
    module: "RideDetailWiring",
    flags: [
      {
        name: "DetailChecksGenAndDisposed",
        says: "ride-detail-controller.ts read() drops responses when disposed || mine !== generation",
        read: (s) =>
          /disposed\s*\|\|\s*mine\s*!==\s*generation/.test(
            s.code(s.block(RIDE_DETAIL_CONTROLLER, "const read = async (")),
          ),
      },
      {
        name: "DetailStopsAtFailedCap",
        says: "ride-detail-controller.ts stops polling and marks laps failed at LAP_READ_FAILED_POLLS",
        read: (s) => {
          const body = s.code(s.block(RIDE_DETAIL_CONTROLLER, "const read = async ("));
          return /failedPolls\s*>=\s*LAP_READ_FAILED_POLLS/.test(body) && /readFailed\(/.test(body);
        },
      },
      {
        name: "DetailCancelsPollOnAgain",
        says: "ride-detail-controller.ts calls stopPolling() in again(), show(), and dispose()",
        read: (s) => {
          const again = s.code(s.block(RIDE_DETAIL_CONTROLLER, "const again = async ("));
          const show = s.code(s.block(RIDE_DETAIL_CONTROLLER, "async show(activityId) {"));
          const dispose = s.code(s.block(RIDE_DETAIL_CONTROLLER, "dispose() {"));
          return (
            /\bstopPolling\(\)/.test(again) &&
            /\bstopPolling\(\)/.test(show) &&
            /\bstopPolling\(\)/.test(dispose)
          );
        },
      },
      {
        name: "LapsLandedGuardsTransition",
        says: "activity-review/wiring.ts fires lapsLanded only when reading === null && lapsReadingFor === next.activityId",
        read: (s) => {
          const body = s.code(
            s.block(ACTIVITY_REVIEW_WIRING, "const detail = createRideDetailController("),
          );
          return (
            /reading\s*===\s*null\s*&&\s*lapsReadingFor\s*===\s*next\.activityId/.test(body) &&
            /lapsReadingFor\s*=\s*reading/.test(body)
          );
        },
      },
      {
        name: "DetailRefreshSkipsLoading",
        says: "ride-detail-controller.ts refresh() returns early while state.kind === 'loading'",
        read: (s) =>
          /state\.kind\s*!==\s*"ready"\s*&&\s*state\.kind\s*!==\s*"unavailable"/.test(
            s.code(s.block(RIDE_DETAIL_CONTROLLER, "async refresh() {")),
          ),
      },
      {
        name: "OpenRideSelectsTarget",
        says: "activity-review/wiring.ts openRide hands the Calendar ride to controller.open(), and controller.ts load() selects it in the opening publish and after the read",
        read: (s) => {
          const openRide = s.code(s.block(ACTIVITY_REVIEW_WIRING, "openRide: (activityId) =>"));
          const sub = s.code(s.block(ACTIVITY_REVIEW_WIRING, "const dispose = store.subscribe("));
          const open = s.code(s.statement(ACTIVITY_REVIEW_CONTROLLER, "open: ("));
          const load = s.code(s.block(ACTIVITY_REVIEW_CONTROLLER, "const load = async ("));
          return (
            /\bopening\s*=\s*activityId\b/.test(openRide) &&
            /setActiveView\("activity-review"\)/.test(openRide) &&
            /controller\.open\(opening\)/.test(sub) &&
            /load\(true,\s*activityId\)/.test(open) &&
            /const\s+opened\s*=\s*reset\s*\?\s*target\s*:\s*null/.test(load) &&
            (load.match(/selectedId:\s*opened\b/g) ?? []).length >= 2 &&
            /reset\s*\?\s*opened\s*:/.test(load)
          );
        },
      },
      {
        name: "OpenWaitsForUncachedTarget",
        says: "activity-review/controller.ts load() publishes loading, not the cached list, when the cached read lacks the ride being opened",
        read: (s) =>
          /before\.kind\s*===\s*"ready"\s*&&\s*\(\s*opened\s*===\s*null\s*\|\|\s*before\.read\.rides\.some\(\s*\(ride\)\s*=>\s*ride\.activityId\s*===\s*opened\s*\)\s*\)/.test(
            s.code(s.block(ACTIVITY_REVIEW_CONTROLLER, "const load = async (")),
          ),
      },
      {
        name: "SubscribeReadsLatestState",
        says: "activity-review/wiring.ts store.subscribe reads shownRideId(store.getState()), so a nested publish from controller.open() is not undone by the stale state argument",
        read: (s) =>
          /shownRideId\(store\.getState\(\)\)/.test(
            s.code(s.block(ACTIVITY_REVIEW_WIRING, "const dispose = store.subscribe(")),
          ),
      },
    ],
    rules: [
      {
        name: "DetailMatchesShownRide",
        says: "Displayed ride detail and any armed poll timer always match the currently shown ride, and clear on hide or dispose.",
        harm: "Switching rides quickly or closing Activity review shows the wrong ride's planned-vs-done steps or leaks background lap polls.",
        breaksWhen: [
          {
            when: (f) => !f.DetailChecksGenAndDisposed,
            fixedWith: { DetailChecksGenAndDisposed: true },
            because:
              "ride-detail-controller.ts read() no longer checks disposed || mine !== generation",
          },
          {
            when: (f) => !f.DetailCancelsPollOnAgain,
            fixedWith: { DetailCancelsPollOnAgain: true },
            because:
              "ride-detail-controller.ts no longer cancels the poll timer on show/again/dispose",
          },
        ],
        breakWith: [{ DetailChecksGenAndDisposed: false }, { DetailCancelsPollOnAgain: false }],
        witness: "WitnessSwitchedBetweenRides",
      },
      {
        name: "LapPollingBoundedAndIdleWhenSettled",
        says: "At most one lap-poll timer is armed, only while reading, and consecutive poll failures stop polling at LAP_READ_FAILED_POLLS.",
        harm: "Overlapping refreshes leak duplicate 1.5 s poll timers or coach errors spin forever on 'Reading laps...'.",
        breaksWhen: [
          {
            when: (f) => !f.DetailStopsAtFailedCap,
            fixedWith: { DetailStopsAtFailedCap: true },
            because: "ride-detail-controller.ts no longer stops polling at LAP_READ_FAILED_POLLS",
          },
          {
            when: (f) => !f.DetailCancelsPollOnAgain,
            fixedWith: { DetailCancelsPollOnAgain: true },
            because:
              "ride-detail-controller.ts no longer cancels the prior poll timer before restarting",
          },
        ],
        breakWith: [{ DetailStopsAtFailedCap: false }, { DetailCancelsPollOnAgain: false }],
        witness: "WitnessPollFailedCapReached",
      },
      {
        name: "LapsLandedNotifiesOncePerRide",
        says: "lapsLanded refreshes verdict and FTP only when the same ride transitions from reading to settled/failed, never on intermediate polls.",
        harm: "Every 1.5 s lap poll would hammer read-review and ftp RPCs, or switching rides would reload verdict/FTP for the wrong ride.",
        breaksWhen: [
          {
            when: (f) => !f.LapsLandedGuardsTransition,
            fixedWith: { LapsLandedGuardsTransition: true },
            because:
              "activity-review/wiring.ts no longer guards reading === null && lapsReadingFor === next.activityId",
          },
        ],
        breakWith: [{ LapsLandedGuardsTransition: false }],
        witness: "WitnessLapsLandedFired",
      },
      {
        name: "DetailCatchesUpAfterFileOrSync",
        says: "Once a ride's file lands or a sync completes and reads settle, a ready ride detail never remains stuck on stale pre-file/pre-sync data.",
        harm: "When check-file lands a ride file or a sync finishes while the initial detail.show() RPC is still in 'loading', detail.refresh() returns early and leaves planned-vs-done stranded on pre-file/pre-sync state.",
        breaksWhen: [
          {
            when: (f) => f.DetailRefreshSkipsLoading,
            fixedWith: { DetailRefreshSkipsLoading: false },
            finding: "F5",
            because:
              "ride-detail-controller.ts refresh() returns early when state.kind !== 'ready' && state.kind !== 'unavailable' (drops refresh during 'loading')",
          },
        ],
        breakWith: [{ DetailRefreshSkipsLoading: true }],
        witness: "WitnessFileOrSyncSettled",
      },
      {
        name: "CalendarRideOpensOnlyThatRide",
        says: "Opening a ride from the Calendar shows, and so reads, only that ride in Activity review, until the athlete picks another ride or leaves.",
        harm: "Clicking a ride on the Calendar lands on another ride (the newest, or the one picked on the last visit), or shows it on the way: that ride's detail read starts, its first coach's verdict can be written, and the athlete sees the wrong ride.",
        breaksWhen: [
          {
            when: (f) => !f.OpenRideSelectsTarget,
            fixedWith: { OpenRideSelectsTarget: true },
            because:
              "activity-review/wiring.ts or controller.ts no longer hands the Calendar ride to controller.open() or no longer selects it",
          },
          {
            when: (f) => !f.OpenWaitsForUncachedTarget,
            fixedWith: { OpenWaitsForUncachedTarget: true },
            because:
              "activity-review/controller.ts load() publishes the cached list even when it lacks the ride being opened, so the newest cached ride is shown first",
          },
          {
            when: (f) => !f.SubscribeReadsLatestState,
            fixedWith: { SubscribeReadsLatestState: true },
            because:
              "activity-review/wiring.ts store.subscribe reads its stale state argument after controller.open() publishes, so it shows the ride selected on the last visit",
          },
        ],
        breakWith: [
          { OpenRideSelectsTarget: false },
          { OpenWaitsForUncachedTarget: false },
          { SubscribeReadsLatestState: false },
        ],
        witness: "WitnessCalendarRideOpened",
      },
    ],
    steps: {
      ShowRide: "Activity review shows ride (detail.show(ride))",
      HideView: "Activity review closes or has no ride (detail.show(null))",
      CoachLapsSettle: "Coach finishes parsing laps for the ride",
      FileOrSyncLands: "Ride file lands (fileLanded) or sync completes and calls detail.refresh()",
      RefreshWhileReading: "Sync calls detail.refresh() while laps are still reading",
      PollTimerFires: "1.5 s lap-read poll timer fires",
      ReadResolvesOk: "In-flight ride-plan-detail RPC resolves with status = 'ride-plan-detail'",
      ReadResolvesFail: "In-flight ride-plan-detail RPC fails",
      DisposeController: "Activity review wiring disposes (detail.dispose)",
      OpenRideFromCalendar:
        "Athlete clicks a ride on the Calendar (openRide -> setActiveView -> controller.open(ride))",
      RidesReadLands: "Activity review's rides read lands and publishes its selection",
    },
  },
  {
    name: "calendar-sheets",
    dir: "calendar-sheets",
    module: "CalendarSheetsWiring",
    flags: [
      {
        name: "ClearForGuardsInFlight",
        says: "calendar/wiring.ts clearFor() preserves working change, moving move, and ending details",
        read: (s) => {
          const body = s.code(s.block(CALENDAR_WIRING, "const clearFor ="));
          return (
            /calendarChange\.kind\s*===\s*"working"/.test(body) &&
            /calendarMove\.kind\s*===\s*"moving"/.test(body) &&
            /detailsEnding\(state\.calendarDetails\)/.test(body)
          );
        },
      },
      {
        name: "ReplaceGuardsEnding",
        says: "calendar/wiring.ts detailsActions.replace() returns early while detailsEnding(calendarDetails)",
        read: (s) =>
          /detailsEnding\(store\.getState\(\)\.calendarDetails\)/.test(
            s.code(s.block(CALENDAR_WIRING, "replace: () =>")),
          ),
      },
      {
        name: "WorkoutActionsPairNote",
        says: "calendar/wiring.ts pairs note.sheetOpen with every workout.open, workout.close, askCoach, opener.openCard, and clearFor",
        read: (s) => {
          const workoutActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarWorkoutActions("));
          const opener = s.code(s.call(CALENDAR_WIRING, "createWorkoutOpener("));
          const clearFor = s.code(s.block(CALENDAR_WIRING, "const clearFor ="));
          return (
            /note\.sheetOpen\(workoutId\)/.test(workoutActions) &&
            (workoutActions.match(/note\.sheetOpen\(null\)/g) ?? []).length >= 2 &&
            /note\.sheetOpen\(planWorkoutId\)/.test(opener) &&
            /note\.sheetOpen\(null\)/.test(clearFor)
          );
        },
      },
      {
        name: "AutoOpenRechecksChat",
        says: "calendar/wiring.ts re-checks activeView === 'chat' inside queueMicrotask before opening Calendar on Plan activation",
        read: (s) => {
          const sub = s.code(s.block(CALENDAR_WIRING, "const dispose = store.subscribe("));
          const matches = sub.match(/activeView\s*===\s*"chat"/g) ?? [];
          return /queueMicrotask\(/.test(sub) && matches.length >= 2;
        },
      },
      {
        name: "OpenerCancelledOnOtherSheet",
        says: "calendar/wiring.ts cancels any pending workout opener when opening details, change, move, or workout sheets",
        read: (s) => {
          const detailsActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarDetailsActions("));
          const changeActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarChangeActions("));
          const moveActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarMoveActions("));
          const workoutActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarWorkoutActions("));
          return (
            /\bopener\.cancel\(/.test(detailsActions) &&
            /\bopener\.cancel\(/.test(changeActions) &&
            /\bopener\.cancel\(/.test(moveActions) &&
            /\bopener\.cancel\(/.test(workoutActions)
          );
        },
      },
      {
        name: "OpenerCancelledOnNavOrLeave",
        says: "calendar/wiring.ts cancels any pending workout opener when leaving Calendar or paging weeks",
        read: (s) => {
          const sub = s.code(s.block(CALENDAR_WIRING, "const dispose = store.subscribe("));
          const calActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarActions("));
          const hasLeaveCancel = /\bopener\.cancel\(/.test(sub);
          const hasPageCancel =
            /previous:[\s\S]*?opener\.cancel\(/.test(calActions) &&
            /next:[\s\S]*?opener\.cancel\(/.test(calActions) &&
            /today:[\s\S]*?opener\.cancel\(/.test(calActions);
          return hasLeaveCancel && hasPageCancel;
        },
      },
    ],
    rules: [
      {
        name: "InFlightMutationProtectedByClearFor",
        says: "openThisWeek, openDetails, openWorkout, and Replace Plan never close an in-flight Change, Move, or End Plan mutation.",
        harm: "Clicking Open Calendar or Replace while a Change, Move, or End Plan RPC is running hides the busy sheet and drops its error/confirmation state.",
        breaksWhen: [
          {
            when: (f) => !f.ClearForGuardsInFlight,
            fixedWith: { ClearForGuardsInFlight: true },
            because:
              "calendar/wiring.ts clearFor() no longer checks working/moving/ending before closing sheets",
          },
          {
            when: (f) => !f.ReplaceGuardsEnding,
            fixedWith: { ReplaceGuardsEnding: true },
            because: "calendar/wiring.ts replace() no longer guards detailsEnding(calendarDetails)",
          },
        ],
        breakWith: [{ ClearForGuardsInFlight: false }, { ReplaceGuardsEnding: false }],
        witness: "WitnessBusyMutationReached",
      },
      {
        name: "WorkoutNoteFollowsWorkoutSheet",
        says: "The workout note session is open for a workout if and only if that exact workout's card sheet is open.",
        harm: "Closing or switching workout sheets would fail to flush the typed note or attach the wrong workout's note state.",
        breaksWhen: [
          {
            when: (f) => !f.WorkoutActionsPairNote,
            fixedWith: { WorkoutActionsPairNote: true },
            because:
              "calendar/wiring.ts no longer pairs note.sheetOpen with workout open/close/clearFor",
          },
        ],
        breakWith: [{ WorkoutActionsPairNote: false }],
        witness: "WitnessWorkoutSheetOpened",
      },
      {
        name: "AutoOpenCalendarOnlyInChat",
        says: "Activating a Plan only auto-navigates to Calendar if the athlete is still on Chat when the microtask runs.",
        harm: "Switching to Activity review or Settings right as Plan activation lands gets yanked unexpectedly to Calendar.",
        breaksWhen: [
          {
            when: (f) => !f.AutoOpenRechecksChat,
            fixedWith: { AutoOpenRechecksChat: true },
            because:
              "calendar/wiring.ts no longer re-checks activeView === 'chat' inside queueMicrotask",
          },
        ],
        breakWith: [{ AutoOpenRechecksChat: false }],
        witness: "WitnessAutoOpenedFromChat",
      },
      {
        name: "AtMostOneCalendarSheetOpen",
        says: "At most one of Workout, Plan details, Changed in intervals.icu, or Move sheets is open in the store at once.",
        harm: "Clicking Plan details, Change, Move, or another workout while an openWorkout read is in flight lets opener.observe open a second sheet on top of it (even over an in-flight End/Change/Move).",
        breaksWhen: [
          {
            when: (f) => !f.OpenerCancelledOnOtherSheet,
            fixedWith: { OpenerCancelledOnOtherSheet: true },
            finding: "F6",
            because:
              "calendar/wiring.ts does not cancel opener when opening details/change/move/workout sheets, and opener.openCard does not check for open/busy sheets",
          },
        ],
        breakWith: [{ OpenerCancelledOnOtherSheet: false }],
        witness: "WitnessOpenerInFlight",
      },
      {
        name: "OpenerCancelledWhenNavigatingAway",
        says: "A pending openWorkout request never hijacks navigation after the athlete leaves Calendar or explicitly pages weeks.",
        harm: "Switching back to Chat or clicking Previous/Next week while openWorkout's Calendar read is in flight still jumps back to the workout's week and opens its sheet when the read lands.",
        breaksWhen: [
          {
            when: (f) => !f.OpenerCancelledOnNavOrLeave,
            fixedWith: { OpenerCancelledOnNavOrLeave: true },
            finding: "F7",
            because:
              "calendar/wiring.ts does not call opener.cancel() when leaving Calendar or on previous/next/today navigation",
          },
        ],
        breakWith: [{ OpenerCancelledOnNavOrLeave: false }],
        witness: "WitnessOpenerInFlight",
      },
    ],
    steps: {
      SwitchView: "Athlete switches activeView in sidebar",
      ActivatePlanInChat: "Plan activation lands on Chat and queues Calendar auto-open",
      RunActivateMicrotask: "Queued opensCalendarAfterActivate microtask executes",
      OpenThisWeek: "openThisWeek runs clearFor(null) and shows this week",
      OpenDetailsFromNav: "openDetails runs clearFor('details') and opens Plan details",
      OpenWorkoutFromNav: "openWorkout arms workout opener and starts Calendar read",
      CalendarReadResolves: "Calendar read resolves and invokes opener.observe(next)",
      ClickPageWeek: "Athlete clicks Previous / Next / Today week on Calendar",
      ClickOpenDetails: "Athlete clicks Plan details on Calendar",
      ClickOpenWorkout: "Athlete clicks a workout card on Calendar",
      CloseWorkoutSheet: "Athlete closes workout sheet or clicks Ask coach",
      StartDetailsEnd: "Athlete confirms End Plan in Plan details",
      FinishDetailsEnd: "End Plan finishes",
      PressReplacePlan: "Athlete clicks Replace Plan in Plan details",
      OpenChangeWorking: "Athlete opens and submits Changed in intervals.icu",
      FinishChangeWorking: "Changed in intervals.icu finishes",
      OpenMoveWorking: "Athlete opens and confirms Move workout",
      FinishMoveWorking: "Move workout finishes",
    },
  },
];

// Every covered code block/call fingerprinted in references/coverage.json.
export const COVERED: readonly Covered[] = [
  // Model 1: plan-ftp
  {
    file: PAGE_WIRING,
    kind: "block",
    needle: "export function refreshOpenFtpQuestion(",
    models: "PlanFtpWiring: SyncUpdatesFtp",
  },
  {
    file: PAGE_WIRING,
    kind: "block",
    needle: "export function refreshOpenCalendarPage(",
    models: "RideDetailWiring / CalendarSheetsWiring: sync refresh",
  },
  {
    file: BOOT,
    kind: "block",
    needle: "refreshTrainingContext: async () =>",
    models: "PlanFtpWiring: SyncUpdatesFtp",
  },
  {
    file: CHAT_CONTROLLER,
    kind: "block",
    needle: "refreshPlanCreation() {",
    models: "PlanFtpWiring: RefreshLoadResolves",
  },
  {
    file: CHAT_CONTROLLER,
    kind: "block",
    needle: "editPlanCreation(answerKey) {",
    models: "PlanFtpWiring: PressEditFtp",
  },
  {
    file: CHAT_CONTROLLER,
    kind: "block",
    needle: "cancelPlanCreationEdit(returnFocus) {",
    models: "PlanFtpWiring: CancelEditFtp",
  },
  // Model 2: ftp-panel
  {
    file: FTP_CONTROLLER,
    kind: "block",
    needle: "const load = async (): Promise<void> =>",
    models: "FtpPanelWiring: LoadResolvesOk, LoadResolvesFailed, BackgroundTriggerFtpLoad",
  },
  {
    file: FTP_CONTROLLER,
    kind: "block",
    needle: "open() {",
    models: "FtpPanelWiring: OpenFtpSheet",
  },
  {
    file: FTP_CONTROLLER,
    kind: "block",
    needle: "close() {",
    models: "FtpPanelWiring: CloseFtpSheet",
  },
  {
    file: FTP_CONTROLLER,
    kind: "block",
    needle: "async answer(answer) {",
    models: "FtpPanelWiring: StartFtpAnswer, AnswerResolvesWritten, AnswerResolvesFailed",
  },
  {
    file: ACTIVITY_REVIEW_WIRING,
    kind: "call",
    needle: "createFtpController(",
    models: "FtpPanelWiring: ftp publish lastFtpHistory + written callback",
  },
  // Model 3: ride-detail
  {
    file: RIDE_DETAIL_CONTROLLER,
    kind: "block",
    needle: "const read = async (",
    models: "RideDetailWiring: ReadResolvesOk, ReadResolvesFail, PollTimerFires",
  },
  {
    file: RIDE_DETAIL_CONTROLLER,
    kind: "block",
    needle: "const again = async (",
    models: "RideDetailWiring: FileOrSyncLands, RefreshWhileReading",
  },
  {
    file: RIDE_DETAIL_CONTROLLER,
    kind: "block",
    needle: "async show(activityId) {",
    models: "RideDetailWiring: ShowRide, HideView",
  },
  {
    file: RIDE_DETAIL_CONTROLLER,
    kind: "block",
    needle: "async refresh() {",
    models: "RideDetailWiring: FileOrSyncLands, RefreshWhileReading",
  },
  {
    file: RIDE_DETAIL_CONTROLLER,
    kind: "block",
    needle: "dispose() {",
    models: "RideDetailWiring: DisposeController",
  },
  {
    file: ACTIVITY_REVIEW_WIRING,
    kind: "block",
    needle: "const detail = createRideDetailController(",
    models: "RideDetailWiring: lapsReadingFor -> review.refresh + ftp.load",
  },
  {
    file: ACTIVITY_REVIEW_WIRING,
    kind: "block",
    needle: "const review = createRideReviewController(",
    models: "RideDetailWiring: waitedForFile -> detail.refresh + ftp.load",
  },
  {
    file: ACTIVITY_REVIEW_WIRING,
    kind: "block",
    needle: "const dispose = store.subscribe(",
    models:
      "FtpPanelWiring & RideDetailWiring: EnterActivityReview, LeaveActivityReview, ShowRide, OpenRideFromCalendar",
  },
  {
    file: ACTIVITY_REVIEW_WIRING,
    kind: "block",
    needle: "openRide: (activityId) =>",
    models: "RideDetailWiring: OpenRideFromCalendar",
  },
  {
    file: ACTIVITY_REVIEW_CONTROLLER,
    kind: "statement",
    needle: "open: (",
    models: "RideDetailWiring: OpenRideFromCalendar",
  },
  {
    file: ACTIVITY_REVIEW_CONTROLLER,
    kind: "block",
    needle: "const load = async (",
    models: "RideDetailWiring: OpenRideFromCalendar, RidesReadLands",
  },
  // Model 4: calendar-sheets
  {
    file: CALENDAR_WIRING,
    kind: "block",
    needle: "const clearFor =",
    models: "CalendarSheetsWiring: OpenThisWeek, OpenDetailsFromNav, OpenWorkoutFromNav",
  },
  {
    file: CALENDAR_WIRING,
    kind: "block",
    needle: "replace: () =>",
    models: "CalendarSheetsWiring: PressReplacePlan",
  },
  {
    file: CALENDAR_WIRING,
    kind: "call",
    needle: "createWorkoutOpener(",
    models: "CalendarSheetsWiring: CalendarReadResolves",
  },
  {
    file: CALENDAR_WIRING,
    kind: "call",
    needle: "bindCalendarWorkoutActions(",
    models: "CalendarSheetsWiring: ClickOpenWorkout, CloseWorkoutSheet",
  },
  {
    file: CALENDAR_WIRING,
    kind: "call",
    needle: "bindCalendarDetailsActions(",
    models: "CalendarSheetsWiring: ClickOpenDetails, PressReplacePlan",
  },
  {
    file: CALENDAR_WIRING,
    kind: "call",
    needle: "bindCalendarChangeActions(",
    models: "CalendarSheetsWiring: OpenChangeWorking",
  },
  {
    file: CALENDAR_WIRING,
    kind: "call",
    needle: "bindCalendarMoveActions(",
    models: "CalendarSheetsWiring: OpenMoveWorking",
  },
  {
    file: CALENDAR_WIRING,
    kind: "call",
    needle: "bindCalendarActions(",
    models:
      "CalendarSheetsWiring: OpenThisWeek, OpenDetailsFromNav, OpenWorkoutFromNav, ClickPageWeek",
  },
  {
    file: CALENDAR_WIRING,
    kind: "block",
    needle: "const dispose = store.subscribe(",
    models: "CalendarSheetsWiring: SwitchView, ActivatePlanInChat, RunActivateMicrotask",
  },
  {
    file: WORKOUT_OPENER,
    kind: "block",
    needle: "export function createWorkoutOpener(",
    models: "CalendarSheetsWiring: OpenWorkoutFromNav, CalendarReadResolves",
  },
];
