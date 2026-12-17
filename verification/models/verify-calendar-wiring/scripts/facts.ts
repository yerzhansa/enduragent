// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Calendar, Activity review, and Plan creation renderer wiring.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "plan-ftp" | "ftp-panel" | "ride-detail" | "calendar-sheets";

export type PlanFtpFlag =
  | "RefreshOnSyncWithCard"
  | "RefreshGuardsNoPlan"
  | "InstallAcceptsSameVersion"
  | "ChipReadsCard";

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
  | "OpenerCancelledOnNavOrLeave"
  | "ShowInCalendarGuardsInFlight"
  | "CustomOpenRefusesBusy"
  | "SheetHoldsWorkout"
  | "OutdatedHoldsWorkout"
  | "ClearSheetsKeepsHeld"
  | "CustomBusyGuardsKeep"
  | "RefreshOnChatSendLanded";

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
export const RPC_SERVER = "packages/coach/src/daemon/rpc-server.ts";
export const CHAT_PLAN = "packages/coach/src/desktop-chat/plan.ts";
export const PLAN_CREATION = "apps/desktop-renderer/src/coach-chat/plan-creation.ts";
export const FLOW_CARD = "apps/desktop-renderer/src/ui/coach-chat/plan-creation/FlowCard.tsx";
export const DRAFT_CHIPS = "apps/desktop-renderer/src/ui/coach-chat/plan-creation/DraftChips.tsx";
export const CHIP_POPOVERS =
  "apps/desktop-renderer/src/ui/coach-chat/plan-creation/chip-popovers.tsx";
export const FTP_CONTROLLER = "apps/desktop-renderer/src/activity-review/ftp-controller.ts";
export const FTP_SHEET = "apps/desktop-renderer/src/ui/activity-review/FtpSheet.tsx";
export const RIDE_DETAIL_CONTROLLER =
  "apps/desktop-renderer/src/activity-review/ride-detail-controller.ts";
export const ACTIVITY_REVIEW_WIRING = "apps/desktop-renderer/src/activity-review/wiring.ts";
export const ACTIVITY_REVIEW_CONTROLLER = "apps/desktop-renderer/src/activity-review/controller.ts";
export const CALENDAR_WIRING = "apps/desktop-renderer/src/calendar/wiring.ts";
export const WORKOUT_OPENER = "apps/desktop-renderer/src/calendar/workout-opener.ts";
export const CUSTOM_WORKOUT_CONTROLLER =
  "apps/desktop-renderer/src/calendar/custom-workout-controller.ts";
export const CALENDAR_VIEW = "apps/desktop-renderer/src/ui/calendar/CalendarView.tsx";

const cancelsOpenerFirst = (head: string): RegExp =>
  new RegExp(`\\b${head}\\s*=>\\s*\\{\\s*opener\\.cancel\\(\\);`);

export const MODELS: readonly ModelSpec[] = [
  {
    name: "plan-ftp",
    dir: "plan-ftp",
    module: "PlanFtpWiring",
    flags: [
      {
        name: "RefreshOnSyncWithCard",
        says: "every coach request, sync too, ends with desktopChat.changed, and the feed's Plan part carries plan.list's creation card",
        read: (s) =>
          /finally\s*\{[^}]*input\.desktopChat\?\.changed\("rest"\)/.test(
            s.code(s.read(RPC_SERVER)),
          ) &&
          /\bcreation\b/.test(
            s.code(s.block(CHAT_PLAN, "const { calendarConnected, changesPaused, creation")),
          ),
      },
      {
        name: "RefreshGuardsNoPlan",
        says: "the window makes no Plan creation request of its own after a sync: it only reads the card the feed sends",
        read: (s) =>
          ![PLAN_CREATION, FLOW_CARD].some((file) =>
            /listPlanningRequests|plan_creation\.read\b|refreshPlanCreation/.test(
              s.code(s.read(file)),
            ),
          ),
      },
      {
        name: "InstallAcceptsSameVersion",
        says: "the window reads the creation card straight from the latest feed state, with no version check that could keep an older card",
        read: (s) =>
          /creation:\s*\(\)\s*=>\s*useEnduragentStore\.getState\(\)\.coachChat\.state\?\.plan\?\.creation\s*\?\?\s*null/.test(
            s.code(s.read(FLOW_CARD)),
          ),
      },
      {
        name: "ChipReadsCard",
        says: "the Draft's FTP chip label and the FTP popover's base option read the installed card",
        read: (s) =>
          /\bftpChip\(\s*props\.text,\s*props\.draft\.input\.overrides\.ftp,\s*props\.draft\.ftp\s*\)/.test(
            s.code(s.block(DRAFT_CHIPS, "export function DraftChips(")),
          ) &&
          /\bconst facts = ctx\.model\.ftp;/.test(
            s.code(s.block(CHIP_POPOVERS, "export function FtpPopover(")),
          ),
      },
    ],
    rules: [
      {
        name: "FtpChipFreshAfterSync",
        says: "Once a reload after a sync has landed, the Draft's FTP chip shows the latest synced FTP.",
        harm: "After a sync brings a new FTP from intervals.icu, the Draft's FTP chip and its popover keep the old watts, and the Draft is built on them.",
        breaksWhen: [
          {
            when: (f) => !f.RefreshOnSyncWithCard,
            fixedWith: { RefreshOnSyncWithCard: true },
            because: "a sync no longer makes the feed send the Plan creation card again",
          },
          {
            when: (f) => !f.InstallAcceptsSameVersion,
            fixedWith: { InstallAcceptsSameVersion: true },
            because: "the window keeps an older card when the new one has the same version",
          },
          {
            when: (f) => !f.ChipReadsCard,
            fixedWith: { ChipReadsCard: true },
            because: "the FTP chip shows a value kept outside the installed card",
          },
        ],
        breakWith: [
          { RefreshOnSyncWithCard: false },
          { InstallAcceptsSameVersion: false },
          { ChipReadsCard: false },
        ],
        witness: "WitnessDraftAfterSync",
      },
      {
        name: "StepFtpFreshAfterSync",
        says: "Once a reload after a sync has landed, a step before the Draft shows the latest synced FTP.",
        harm: "After a sync brings a new FTP from intervals.icu, the Week step's line about the FTP it used keeps the old watts.",
        breaksWhen: [
          {
            when: (f) => !f.RefreshOnSyncWithCard,
            fixedWith: { RefreshOnSyncWithCard: true },
            because: "a sync no longer makes the feed send the Plan creation card again",
          },
          {
            when: (f) => !f.InstallAcceptsSameVersion,
            fixedWith: { InstallAcceptsSameVersion: true },
            because: "the window keeps an older card when the new one has the same version",
          },
        ],
        breakWith: [{ RefreshOnSyncWithCard: false }, { InstallAcceptsSameVersion: false }],
        witness: "WitnessStepAfterSync",
      },
      {
        name: "NoSpuriousRefreshWithoutPlan",
        says: "A sync while no Plan creation is open makes no Plan creation request from the window.",
        harm: "Every background sync sends the coach process an extra Plan creation request even when no Plan creation is running.",
        breaksWhen: [
          {
            when: (f) => !f.RefreshGuardsNoPlan,
            fixedWith: { RefreshGuardsNoPlan: true },
            because: "the window asks for Plan creation itself after a sync, also with none open",
          },
        ],
        breakWith: [{ RefreshGuardsNoPlan: false }],
        witness: "WitnessSyncWithoutPlan",
      },
    ],
    steps: {
      StartPlanCreation: "Athlete starts Plan creation (plan_creation.start)",
      ReachDraft: "Athlete answers the last step and the Draft shows (plan_creation.set)",
      OpenFtpChip: "Athlete opens the Draft's FTP chip",
      CloseFtpChip: "Athlete closes the FTP chip's popover",
      PickFtpInPopover: "Athlete picks an FTP in the popover (plan_creation.set overrides)",
      CloseCreation: "Athlete discards or activates",
      SyncUpdatesFtp:
        "Sync updates coach FTP; rpc-server.ts tells the desktop Chat feed that something changed",
      RefreshLoadResolves:
        "The feed reads plan.list again and sends the creation card; the window shows it",
    },
  },
  {
    name: "ftp-panel",
    dir: "ftp-panel",
    module: "FtpPanelWiring",
    flags: [
      {
        name: "OpenPublishesCachedRead",
        says: "ftp-controller.ts open() lets FtpSheet render the cached ready read before load() finishes (no loading state and no sheetRead marker that keeps FtpSheet on its reading line until a fresh read lands, and on its could-not-read line if that read fails)",
        read: (s) => {
          const openBlock = s.code(s.block(FTP_CONTROLLER, "open() {"));
          if (/kind:\s*"loading"/.test(openBlock)) return false;
          const load = s.code(s.block(FTP_CONTROLLER, "const load = async (): Promise<void> =>"));
          const answer = s.code(s.block(FTP_CONTROLLER, "async answer(answer) {"));
          const sheet = s.code(s.block(FTP_SHEET, "export function FtpSheet("));
          const sheetIs = (value: string) =>
            new RegExp(
              `props\\.state\\.kind\\s*===\\s*"ready"\\s*&&\\s*props\\.state\\.sheetRead\\s*===\\s*"${value}"`,
            ).test(sheet);
          const checks =
            /sheetRead:\s*"checking"/.test(openBlock) &&
            /sheetRead:\s*"fresh"/.test(load) &&
            /state\.sheetRead\s*===\s*"checking"\s*\)\s*publish\(\{\s*\.\.\.state,\s*sheetRead:\s*"failed"\s*\}\)/.test(
              load,
            ) &&
            /state\.sheetRead\s*!==\s*"fresh"\s*\)\s*return/.test(answer) &&
            sheetIs("checking") &&
            sheetIs("failed") &&
            sheetIs("fresh");
          return !checks;
        },
      },
      {
        name: "LeaveViewClosesFtpSheet",
        says: "activity-review/wiring.ts closes the FTP sheet when leaving and when entering Activity review",
        read: (s) => {
          const body = s.code(s.block(ACTIVITY_REVIEW_WIRING, "const dispose = store.subscribe("));
          return /if\s*\(\s*entered\s*\|\|\s*\(\s*state\.activeView\s*!==\s*previous\.activeView\s*&&\s*previous\.activeView\s*===\s*"activity-review"\s*\)\s*\)\s*\{\s*ftp\.close\(\);?\s*\}/.test(
            body,
          );
        },
      },
      {
        name: "LoadBlockedDuringAnswer",
        says: "ftp-controller.ts load() returns before bumping generation while an answer is in flight (and reads once the answer lands)",
        read: (s) => {
          const body = s.code(s.block(FTP_CONTROLLER, "const load = async (): Promise<void> =>"));
          const guard = body.search(
            /state\.busy\s*!==\s*null\)\s*(?:return\b|\{\s*reloadAfterAnswer\s*=\s*true;\s*return\b)/,
          );
          const bump = body.search(/\bgeneration\s*\+=\s*1/);
          return guard !== -1 && bump !== -1 && guard < bump;
        },
      },
      {
        name: "LoadClearsNotice",
        says: "ftp-controller.ts load() clears the notice when a ready read's FTP history signature changes (the signature activity-review/wiring.ts uses to refresh rides)",
        read: (s) => {
          const load = s.code(s.block(FTP_CONTROLLER, "const load = async (): Promise<void> =>"));
          const wiring = s.code(s.call(ACTIVITY_REVIEW_WIRING, "createFtpController("));
          return (
            /notice:\s*ftpHistorySignature\(result\)\s*===\s*ftpHistorySignature\(state\.read\)\s*\?\s*state\.notice\s*:\s*"none"/.test(
              load,
            ) && /ftpHistorySignature\(next\.read\)/.test(wiring)
          );
        },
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
            because:
              "ftp-controller.ts open() lets FtpSheet render the cached ready read before void load() resolves (1-frame stale FTP reason flash)",
          },
          {
            when: (f) => !f.LeaveViewClosesFtpSheet,
            fixedWith: { LeaveViewClosesFtpSheet: true },
            because:
              "activity-review/wiring.ts no longer calls ftp.close() when leaving or entering Activity review, so returning renders the open sheet with stale data",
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
            because:
              "ftp-controller.ts load() runs and increments generation again while state.busy !== null",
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
            because:
              "ftp-controller.ts load() no longer clears the notice when the FTP history signature changes, leaving notice = 'written' sticky across later reads",
          },
          {
            when: (f) => !f.LoadBlockedDuringAnswer,
            fixedWith: { LoadBlockedDuringAnswer: true, LoadClearsNotice: true },
            because:
              "an unblocked load() during answer() can revert panelVer underneath notice = 'written'",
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
        says: "ride-detail-controller.ts refresh() differs from the confirmed fix (return only for 'none', then again(state.activityId, state.kind === 'loading')), so it may drop a refresh while the first read is loading",
        read: (s) => {
          const body = s
            .code(s.block(RIDE_DETAIL_CONTROLLER, "async refresh() {"))
            .replace(/\s+/g, " ")
            .trim();
          return (
            body !==
            'async refresh() { if (state.kind === "none") return; await again(state.activityId, state.kind === "loading"); }'
          );
        },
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
            because:
              "ride-detail-controller.ts refresh() no longer matches the confirmed fix and may return early while state.kind === 'loading' (dropping the refresh after a file lands or a sync ends); re-read it against FileOrSyncLands and update this fact",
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
        says: "calendar/wiring.ts clearFor() runs clearSheets(), which preserves a working change, a moving move, and ending details",
        read: (s) => {
          const clearFor = s.code(s.block(CALENDAR_WIRING, "const clearFor ="));
          const body = s.code(s.block(CALENDAR_WIRING, "const clearSheets ="));
          return (
            /return\s+clearSheets\(keep\)/.test(clearFor) &&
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
        says: "calendar/wiring.ts pairs note.sheetOpen with every workout.open, workout.close, askCoach, opener.openCard, and clearSheets",
        read: (s) => {
          const workoutActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarWorkoutActions("));
          const opener = s.code(s.call(CALENDAR_WIRING, "createWorkoutOpener("));
          const clearSheets = s.code(s.block(CALENDAR_WIRING, "const clearSheets ="));
          return (
            /note\.sheetOpen\(workoutId\)/.test(workoutActions) &&
            (workoutActions.match(/note\.sheetOpen\(null\)/g) ?? []).length >= 2 &&
            /note\.sheetOpen\(planWorkoutId\)/.test(opener) &&
            /note\.sheetOpen\(null\)/.test(clearSheets)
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
        says: "calendar/wiring.ts cancels any pending workout opener first when opening the details, change, move, workout, custom workout, or approve sheet",
        read: (s) => {
          const opens: readonly (readonly [string, string])[] = [
            ["bindCalendarDetailsActions(", "open:\\s*\\(planId\\)"],
            ["bindCalendarChangeActions(", "open:\\s*\\(planId,\\s*planWorkoutId\\)"],
            ["bindCalendarMoveActions(", "request:\\s*\\([^)]*\\)"],
            ["bindCalendarWorkoutActions(", "open:\\s*\\(planId,\\s*workoutId\\)"],
            ["bindCalendarApproveActions(", "open:\\s*\\(scope\\)"],
            ["bindCalendarCustomWorkoutActions(", "open:\\s*\\(eventId\\)"],
          ];
          return opens.every(([binder, head]) =>
            cancelsOpenerFirst(head).test(s.code(s.call(CALENDAR_WIRING, binder))),
          );
        },
      },
      {
        name: "OpenerCancelledOnNavOrLeave",
        says: "calendar/wiring.ts cancels any pending workout opener first when leaving Calendar or paging weeks (Previous, Next, Today, a Season strip week)",
        read: (s) => {
          const sub = s.code(s.block(CALENDAR_WIRING, "const dispose = store.subscribe("));
          const calActions = s.code(s.call(CALENDAR_WIRING, "bindCalendarActions("));
          const hasLeaveCancel =
            /state\.activeView\s*!==\s*"calendar"\s*&&\s*previousState\.activeView\s*===\s*"calendar"\s*\)\s*\{\s*opener\.cancel\(\);/.test(
              sub,
            );
          const hasPageCancel = [
            "previous:\\s*\\(\\)",
            "next:\\s*\\(\\)",
            "today:\\s*\\(\\)",
            "showWeekOf:\\s*\\(dateKey\\)",
          ].every((head) => cancelsOpenerFirst(head).test(calActions));
          return hasLeaveCancel && hasPageCancel;
        },
      },
      {
        name: "ShowInCalendarGuardsInFlight",
        says: "calendar/wiring.ts showInCalendar asks the opener for the custom sheet only when clearSheets() cleared, and the opener shows only the week otherwise",
        read: (s) => {
          const actions = s.code(s.call(CALENDAR_WIRING, "bindCalendarCustomWorkoutActions("));
          const opener = s.code(s.block(WORKOUT_OPENER, "export function createWorkoutOpener("));
          return (
            /const\s+cleared\s*=\s*clearSheets\(\);[\s\S]*?show:\s*cleared\s*\?\s*"sheet"\s*:\s*"week"/.test(
              actions,
            ) &&
            /"customName"\s+in\s+request\)\s*\{\s*if\s*\(request\.show\s*===\s*"week"\)\s*return;/.test(
              opener,
            )
          );
        },
      },
      {
        name: "CustomOpenRefusesBusy",
        says: "custom-workout-controller.ts open() does nothing while customBusy (a Remove, Keep or Restore runs)",
        read: (s) =>
          /^open\(eventId, via\)\s*\{\s*if\s*\([^\n]*\bcustomBusy\(state\)\)\s*return;/.test(
            s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "open(eventId, via) {")),
          ),
      },
      {
        name: "SheetHoldsWorkout",
        says: "a running or failed Remove, Keep or Restore, and a done Keep or Restore, holds its workout, sheetWorkout() returns it, and CustomLayer renders it when the shown week does not list it",
        read: (s) => {
          const remove = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "confirmRemove() {"));
          const changed = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "const decideChanged ="));
          const held = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "export function heldWorkout("));
          const shown = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "export function sheetWorkout("));
          const layer = s.code(s.block(CALENDAR_VIEW, "function CustomLayer("));
          return (
            /kind:\s*"removing",\s*workout\s*\}/.test(remove) &&
            /kind:\s*"failed",\s*workout\s*\}/.test(remove) &&
            /kind:\s*"working",\s*action,\s*workout\s*\}/.test(changed) &&
            /kind:\s*"failed",\s*action,\s*workout\s*\}/.test(changed) &&
            /kind:\s*"done",\s*action,\s*workout:\s*result\.workout\s*\}/.test(changed) &&
            /state\.changed\.kind\s*===\s*"done"\s*\?\s*state\.changed\.workout/.test(shown) &&
            /return\s+remove\.workout/.test(held) &&
            /\?\s*undefined\s*:\s*changed\.workout/.test(held) &&
            !/changed\.kind\s*===\s*"(?:working|failed)"/.test(held) &&
            /\?\?\s*sheetWorkout\(open\)\)/.test(layer) &&
            /const\s+gone\s*=\s*open\s*!==\s*null\s*&&\s*props\.custom\?\.kind\s*===\s*"read"\s*&&\s*workout\s*===\s*undefined;/.test(
              layer,
            )
          );
        },
      },
      {
        name: "OutdatedHoldsWorkout",
        says: "a Keep or Restore the coach answers gone or changed ends in an outdated step that holds its workout, so the sheet stays on any week until the athlete has seen it",
        read: (s) => {
          const changed = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "const decideChanged ="));
          const held = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "export function heldWorkout("));
          return (
            /result\?\.status\s*===\s*"changed"\)\s*\{[^}]*kind:\s*"outdated",\s*action,\s*workout:\s*result\.workout\s*\}/.test(
              changed,
            ) &&
            /reason\s*===\s*"gone"\)\s*\{\s*change\(eventId,\s*\{\s*gone:\s*true,\s*changed:\s*\{\s*kind:\s*"outdated",\s*action,\s*workout\s*\}/.test(
              changed,
            ) &&
            /changed\.kind\s*===\s*"ask"\s*\|\|\s*changed\.kind\s*===\s*"done"\s*\?\s*undefined\s*:\s*changed\.workout/.test(
              held,
            )
          );
        },
      },
      {
        name: "ClearSheetsKeepsHeld",
        says: "calendar/wiring.ts clearSheets() first returns false while the custom sheet holds its workout, before it closes any sheet",
        read: (s) =>
          /=>\s*\{\s*if\s*\(heldWorkout\(store\.getState\(\)\.calendarCustomWorkout\)\s*!==\s*undefined\)\s*return\s+false;\s*note\.sheetOpen/.test(
            s.code(s.block(CALENDAR_WIRING, "const clearSheets =")),
          ),
      },
      {
        name: "CustomBusyGuardsKeep",
        says: "customBusy() covers a running Keep or Restore, and close(), askCoach() and CalendarView's locked use it",
        read: (s) => {
          const busy = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "export function customBusy("));
          const close = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "close() {"));
          const ask = s.code(s.block(CUSTOM_WORKOUT_CONTROLLER, "askCoach(draft) {"));
          const view = s.code(s.statement(CALENDAR_VIEW, "const locked ="));
          return (
            /changed\.kind\s*===\s*"working"/.test(busy) &&
            /^close\(\)\s*\{\s*if\s*\(customBusy\(state\)\)\s*return;/.test(close) &&
            /customBusy\(state\)\)\s*return;/.test(ask) &&
            /customBusy\(customSheet\)/.test(view)
          );
        },
      },
      {
        name: "RefreshOnChatSendLanded",
        says: "calendar/wiring.ts reads a shown Calendar again when the Chat workout card stops sending",
        read: (s) => {
          const sub = s.code(s.block(CALENDAR_WIRING, "const dispose = store.subscribe("));
          const sending = s.code(s.block(CALENDAR_WIRING, "function chatSending("));
          return (
            /state\.activeView\s*===\s*"calendar"\s*&&\s*previousState\.activeView\s*===\s*"calendar"\s*&&\s*chatSending\(previousState\)\s*&&\s*!chatSending\(state\)\s*\)\s*\{\s*void\s+controller\.refresh\(\);/.test(
              sub,
            ) && /workout\?\.state\.kind\s*===\s*"sending"/.test(sending)
          );
        },
      },
    ],
    rules: [
      {
        name: "InFlightMutationProtectedByClearFor",
        says: "openThisWeek, openDetails, openWorkout, and Replace Plan never close an in-flight Change, Move, or End Plan mutation, and Open Calendar on a Sent line never opens a custom sheet over a custom Remove that runs.",
        harm: "Clicking Open Calendar or Replace while a Change, Move, End Plan, or custom Remove is running hides the busy sheet and drops its error/confirmation state.",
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
          {
            when: (f) => !f.ShowInCalendarGuardsInFlight && !f.CustomOpenRefusesBusy,
            fixedWith: { ShowInCalendarGuardsInFlight: true, CustomOpenRefusesBusy: true },
            because:
              "showInCalendar asks for the custom sheet over a running Remove, and custom.open() replaces the Removing sheet",
          },
        ],
        breakWith: [
          { ClearForGuardsInFlight: false },
          { ReplaceGuardsEnding: false },
          { ShowInCalendarGuardsInFlight: false, CustomOpenRefusesBusy: false },
        ],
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
        says: "At most one of Workout, Plan details, Changed in intervals.icu, Move, or custom workout sheets is open in the store at once.",
        harm: "Clicking Plan details, Change, Move, or another workout while an openWorkout read is in flight lets opener.observe open a second sheet on top of it (even over an in-flight End/Change/Move).",
        breaksWhen: [
          {
            when: (f) => !f.OpenerCancelledOnOtherSheet,
            fixedWith: { OpenerCancelledOnOtherSheet: true },
            because:
              "calendar/wiring.ts no longer cancels the pending opener first when opening the details/change/move/workout/custom/approve sheet",
          },
          {
            when: (f) => !f.ShowInCalendarGuardsInFlight,
            fixedWith: { ShowInCalendarGuardsInFlight: true },
            because:
              "calendar/wiring.ts showInCalendar asks for the custom sheet although a Change, Move, or End Plan still runs",
          },
        ],
        breakWith: [
          { OpenerCancelledOnOtherSheet: false },
          { ShowInCalendarGuardsInFlight: false },
        ],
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
            because:
              "calendar/wiring.ts no longer calls opener.cancel() first when leaving Calendar or on previous/next/today/Season strip navigation",
          },
        ],
        breakWith: [{ OpenerCancelledOnNavOrLeave: false }],
        witness: "WitnessOpenerInFlight",
      },
      {
        name: "NoResultLostOnNavigation",
        says: "No in-flight action's result is lost or misapplied on navigation: a running Remove, Keep or Restore keeps its sheet, a failure or a Keep or Restore answered gone or changed stays until the athlete has had it on screen, a Keep or Restore success stays when Calendar pages, and a Chat send that lands while Calendar shows is read again.",
        harm: "Paging weeks, Open Calendar, another sheet, or a view switch while intervals.icu is slow hides the sheet, so a failed Remove, Keep or Restore, or one that did nothing because the workout was gone or changed, is never shown, or Calendar keeps showing the week from before the send.",
        breaksWhen: [
          {
            when: (f) => !f.SheetHoldsWorkout,
            fixedWith: { SheetHoldsWorkout: true },
            because:
              "the Remove/Keep/Restore step no longer holds its workout, so CustomLayer closes a failed sheet whose week is not shown",
          },
          {
            when: (f) => !f.OutdatedHoldsWorkout,
            fixedWith: { OutdatedHoldsWorkout: true },
            because:
              "a Keep or Restore answered gone or changed drops its workout, so CustomLayer closes the sheet before the athlete sees that nothing changed",
          },
          {
            when: (f) => !f.ClearSheetsKeepsHeld,
            fixedWith: { ClearSheetsKeepsHeld: true },
            because:
              "calendar/wiring.ts clearSheets() closes a failed sheet the athlete never saw when Open Calendar or another link runs from Chat",
          },
          {
            when: (f) => !f.CustomBusyGuardsKeep,
            fixedWith: { CustomBusyGuardsKeep: true },
            because:
              "customBusy() no longer covers a running Keep or Restore, so another sheet or Close drops it",
          },
          {
            when: (f) => !f.RefreshOnChatSendLanded,
            fixedWith: { RefreshOnChatSendLanded: true },
            because:
              "calendar/wiring.ts no longer reads a shown Calendar again when a Chat send lands",
          },
        ],
        breakWith: [
          { SheetHoldsWorkout: false },
          { OutdatedHoldsWorkout: false },
          { ClearSheetsKeepsHeld: false },
          { CustomBusyGuardsKeep: false },
          { RefreshOnChatSendLanded: false },
        ],
        witness: "WitnessHeldOffWeek",
      },
    ],
    steps: {
      SwitchView: "Athlete switches activeView in sidebar",
      StartCustomAction:
        "Athlete starts Remove, Keep or Restore in the custom workout sheet (or tries a failed one again)",
      FinishCustomAction:
        "The Remove, Keep or Restore ends: done, failed, or outdated (gone or changed in intervals.icu) and the sheet says so",
      SeeCustomResult: "The athlete has the failed, done or outdated custom sheet on screen",
      CustomSheetGone: "The shown week does not list the custom workout, so its sheet closes",
      StartChatSend: "Athlete presses Send on a workout card in Chat",
      LandChatSend: "The Chat send lands on intervals.icu",
      ActivatePlanInChat: "Plan activation lands on Chat and queues Calendar auto-open",
      RunActivateMicrotask: "Queued opensCalendarAfterActivate microtask executes",
      OpenThisWeek: "openThisWeek runs clearFor(null) and shows this week",
      OpenDetailsFromNav: "openDetails runs clearFor('details') and opens Plan details",
      OpenWorkoutFromNav: "openWorkout arms workout opener and starts Calendar read",
      CalendarReadResolves: "Calendar read resolves and invokes opener.observe(next)",
      ClickPageWeek: "Athlete clicks Previous / Next / Today week on Calendar",
      ClickOpenDetails: "Athlete clicks Plan details on Calendar",
      ClickOpenWorkout: "Athlete clicks a workout card on Calendar",
      CloseWorkoutSheet: "Athlete closes the workout sheet",
      StartDetailsEnd: "Athlete confirms End Plan in Plan details",
      FinishDetailsEnd: "End Plan finishes and runs ended()",
      PressReplacePlan: "Athlete clicks Replace Plan in Plan details",
      OpenChangeWorking: "Athlete opens and submits Changed in intervals.icu",
      FinishChangeWorking: "Changed in intervals.icu finishes",
      OpenMoveWorking: "Athlete opens and confirms Move workout",
      FinishMoveWorking: "Move workout finishes",
      AskCoachToChange:
        "Athlete clicks Ask the coach to change your Plan; Chat opens with the request in its text box",
      ClickOpenCustom: "Athlete clicks a custom workout on Calendar",
      CloseCustomSheet: "Athlete closes the custom workout sheet",
      ShowCustomInCalendar: "Athlete presses Open Calendar on a Sent line in Chat (showInCalendar)",
    },
  },
];

// Every covered code block/call fingerprinted in references/coverage.json.
export const COVERED: readonly Covered[] = [
  // Model 1: plan-ftp
  {
    file: PAGE_WIRING,
    kind: "block",
    needle: "export function refreshOpenCalendarPage(",
    models: "RideDetailWiring / CalendarSheetsWiring: sync refresh",
  },
  {
    file: RPC_SERVER,
    kind: "call",
    needle: 'input.desktopChat?.changed("rest")',
    models: "PlanFtpWiring: SyncUpdatesFtp",
  },
  {
    file: CHAT_PLAN,
    kind: "block",
    needle: "const { calendarConnected, changesPaused, creation",
    models: "PlanFtpWiring: RefreshLoadResolves",
  },
  {
    file: FLOW_CARD,
    kind: "block",
    needle: "createPlanCreation({",
    models: "PlanFtpWiring: RefreshLoadResolves, ReachDraft, PickFtpInPopover",
  },
  {
    file: DRAFT_CHIPS,
    kind: "block",
    needle: "export function DraftChips(",
    models: "PlanFtpWiring: FTP chip label (chipFtp)",
  },
  {
    file: CHIP_POPOVERS,
    kind: "block",
    needle: "export function FtpPopover(",
    models: "PlanFtpWiring: OpenFtpChip, PickFtpInPopover",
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
  {
    file: FTP_SHEET,
    kind: "block",
    needle: "export function FtpSheet(",
    models:
      "FtpPanelWiring: panelKind (sheet shows its reading line while sheetRead is checking, its could-not-read line when that read failed)",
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
    needle: "const clearSheets =",
    models:
      "CalendarSheetsWiring: WiringKeeps, WiringCleared, WiringCustom in OpenThisWeek, OpenDetailsFromNav, OpenWorkoutFromNav, ShowCustomInCalendar",
  },
  {
    file: CALENDAR_WIRING,
    kind: "call",
    needle: "bindCalendarCustomWorkoutActions(",
    models: "CalendarSheetsWiring: ClickOpenCustom, ShowCustomInCalendar",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "open(eventId, via) {",
    models: "CalendarSheetsWiring: CalendarReadResolves (custom.open)",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "close() {",
    models: "CalendarSheetsWiring: CustomClosed, CloseRefused",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "confirmRemove() {",
    models: "CalendarSheetsWiring: StartCustomAction, FinishCustomAction (Remove)",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "const decideChanged =",
    models: "CalendarSheetsWiring: StartCustomAction, FinishCustomAction (Keep, Restore)",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "export function customBusy(",
    models: "CalendarSheetsWiring: CloseRefused, CalendarLocked",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "export function heldWorkout(",
    models: "CalendarSheetsWiring: CustomHeld, Rendered, WiringKeeps",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "askCoach(draft) {",
    models: "CalendarSheetsWiring: CloseCustomSheet (Ask the coach)",
  },
  {
    file: CUSTOM_WORKOUT_CONTROLLER,
    kind: "block",
    needle: "export function sheetWorkout(",
    models: "CalendarSheetsWiring: CustomShownAnyWeek, Rendered",
  },
  {
    file: CALENDAR_VIEW,
    kind: "block",
    needle: "function CustomLayer(",
    models: "CalendarSheetsWiring: Rendered, CustomSheetGone",
  },
  {
    file: CALENDAR_VIEW,
    kind: "statement",
    needle: "const locked =",
    models: "CalendarSheetsWiring: CalendarLocked",
  },
  {
    file: CALENDAR_WIRING,
    kind: "block",
    needle: "function chatSending(",
    models: "CalendarSheetsWiring: LandChatSend",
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
    needle: "createDetailsController(",
    models: "CalendarSheetsWiring: StartDetailsEnd, FinishDetailsEnd",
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
    needle: "bindCalendarApproveActions(",
    models: "CalendarSheetsWiring: OpenerCancelledOnOtherSheet (the Approve sheet's open)",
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
    models:
      "CalendarSheetsWiring: SwitchView, ActivatePlanInChat, RunActivateMicrotask, LandChatSend",
  },
  {
    file: WORKOUT_OPENER,
    kind: "block",
    needle: "export function createWorkoutOpener(",
    models: "CalendarSheetsWiring: OpenWorkoutFromNav, CalendarReadResolves",
  },
];
