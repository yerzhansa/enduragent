// Source facts, model specifications, rules, witnesses, and covered code anchors
// for Desktop Chat attachment write ownership, busy UI controls, debounced draft clearing,
// and transcript pagination / hydration lifecycle.
//
// Every flag is extracted from live TypeScript code (with comments stripped),
// never from prose or comments.

export type ModelName = "attachments-draft" | "transcript-hydration";

export type AttachmentsFlag =
  | "SubmitMarksAttachmentBusy"
  | "AttachmentPanelDisablesButtonsWhileBusy"
  | "DraftClearRespectsUnsavedDebouncedTyping"
  | "RefreshChecksSurfaceRevision"
  | "ReconnectRetryChecksActiveSubmits";

export type HydrationFlag =
  | "HydratorClearsTaskBeforePublishingReady"
  | "HydratorGuardsConcurrentLoad"
  | "RestartRequiredClearsAndLimitsRetry"
  | "HydratorChecksDisposedBeforePublish"
  | "HydratorChecksGenerationBeforePublish"
  | "HydratorKeepsAthleteLoadsOutOfBackgroundPoll";

export type FlagName = AttachmentsFlag | HydrationFlag;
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

const CONTROLLER = "apps/desktop-renderer/src/chat/controller.ts";
const DRAFT_SAVER = "apps/desktop-renderer/src/chat/failed-draft-save.ts";
const ATTACHMENT_PANEL = "apps/desktop-renderer/src/ui/chat/AttachmentPanel.tsx";
const COMPOSER = "apps/desktop-renderer/src/ui/chat/Composer.tsx";
const HYDRATION = "apps/desktop-renderer/src/chat/hydration.ts";
const PAGE_WIRING = "apps/desktop-renderer/src/page-wiring.ts";
const BOOT = "apps/desktop-renderer/src/boot.ts";

export const COVERED: readonly Covered[] = [
  { file: CONTROLLER, kind: "block", needle: "const refreshAttachments = async (", models: "attachments-draft" },
  { file: CONTROLLER, kind: "block", needle: "const runNativeAttachmentAction = async (", models: "attachments-draft" },
  { file: CONTROLLER, kind: "block", needle: "const mutateAttachment = async (", models: "attachments-draft" },
  { file: CONTROLLER, kind: "call", needle: "createAttachmentDraftSaver(", models: "attachments-draft" },
  { file: CONTROLLER, kind: "block", needle: "async submit(message, attachmentIds = []) {", models: "attachments-draft" },
  { file: DRAFT_SAVER, kind: "block", needle: "export function createAttachmentDraftSaver(", models: "attachments-draft" },
  { file: ATTACHMENT_PANEL, kind: "block", needle: "function ReadyPreview(", models: "attachments-draft" },
  { file: ATTACHMENT_PANEL, kind: "block", needle: "function AttachmentCard(", models: "attachments-draft" },
  { file: ATTACHMENT_PANEL, kind: "block", needle: "function AdmissionFailure(", models: "attachments-draft" },
  { file: COMPOSER, kind: "block", needle: "const recordDraft = (", models: "attachments-draft" },
  { file: HYDRATION, kind: "block", needle: "const load = (", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "const applyPage = (", models: "transcript-hydration" },
  { file: HYDRATION, kind: "statement", needle: "const LATEST", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "loadEarlier() {", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "loadWindow(anchor) {", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "async loadNewer() {", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "reload() {", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "dispose() {", models: "transcript-hydration" },
  { file: PAGE_WIRING, kind: "block", needle: "export function startCoachCards(", models: "transcript-hydration" },
  { file: BOOT, kind: "call", needle: "createTrainingSyncCoordinator(", models: "transcript-hydration" },
];

export const MODELS: readonly ModelSpec[] = [
  {
    name: "attachments-draft",
    dir: "attachments-draft",
    module: "AttachmentsAndDraft",
    flags: [
      {
        name: "SubmitMarksAttachmentBusy",
        says: "controller.ts submit() calls beginAttachmentWrite(true) so attachmentBusyTokens blocks concurrent remove/retry/select/native attachment mutations during enqueueChatMessage",
        read: (s) => {
          const fn = s.code(s.block(CONTROLLER, "async submit(message, attachmentIds = []) {"));
          return /beginAttachmentWrite\s*\(\s*true\s*\)/.test(fn);
        },
      },
      {
        name: "AttachmentPanelDisablesButtonsWhileBusy",
        says: "AttachmentPanel.tsx disables workout selection, Remove, Retry, and Choose File controls while surface.attachmentBusy is true",
        read: (s) => {
          const ready = s.code(s.block(ATTACHMENT_PANEL, "function ReadyPreview("));
          const card = s.code(s.block(ATTACHMENT_PANEL, "function AttachmentCard("));
          const failure = s.code(s.block(ATTACHMENT_PANEL, "function AdmissionFailure("));
          return (
            /\bdisabled\s*=/.test(ready) &&
            /\bdisabled\s*=/.test(card) &&
            /\bdisabled\s*=/.test(failure)
          );
        },
      },
      {
        name: "DraftClearRespectsUnsavedDebouncedTyping",
        says: "Composer.tsx recordDraft() advances draft revision before debounce or controller.ts submit() never wipes server draft text when unflushed debounced typing exists",
        read: (s) => {
          const record = s.code(s.block(COMPOSER, "const recordDraft = ("));
          const submit = s.code(s.block(CONTROLLER, "async submit(message, attachmentIds = []) {"));
          const debounced = /draftSaveTimer\.schedule\s*\(/.test(record);
          const bumpsRevisionImmediately = /markDraftDirty|bumpDraftRevision|notifyDraftTyped/.test(record);
          const blindRevisionClear =
            /submittedTextRevision\s*===\s*draftSaver\.revision\s*\(\)[\s\S]*?saveAttachmentDraftText\s*\(\s*""\s*\)/.test(
              submit,
            );
          return !debounced || bumpsRevisionImmediately || !blindRevisionClear;
        },
      },
      {
        name: "RefreshChecksSurfaceRevision",
        says: "controller.ts refreshAttachments() claims a surface revision before RPC and checks attachmentSurfaceIsCurrent(generation, revision) before applying",
        read: (s) => {
          const fn = s.code(s.block(CONTROLLER, "const refreshAttachments = async ("));
          return (
            /const\s+revision\s*=\s*claimAttachmentSurface\s*\(\)/.test(fn) &&
            /if\s*\(\s*!attachmentSurfaceIsCurrent\s*\(\s*generation\s*,\s*revision\s*\)\s*\)/.test(fn)
          );
        },
      },
      {
        name: "ReconnectRetryChecksActiveSubmits",
        says: "controller.ts wires canRetryOnReconnect: () => activeSubmits === 0 and failed-draft-save.ts checks input.canRetryOnReconnect() before retrying",
        read: (s) => {
          const wiring = s.code(s.call(CONTROLLER, "createAttachmentDraftSaver("));
          const saver = s.code(s.block(DRAFT_SAVER, "export function createAttachmentDraftSaver("));
          return (
            /canRetryOnReconnect\s*:\s*\(\)\s*=>\s*activeSubmits\s*===\s*0/.test(wiring) &&
            /!input\.canRetryOnReconnect\s*\(\)/.test(saver)
          );
        },
      },
    ],
    rules: [
      {
        name: "StaleAttachmentRefreshNeverOverwritesNewerWrite",
        says: "A getChatAttachmentComposer refresh that started before a newer attachment write or submit never overwrites the newer attachmentSurface.",
        harm: "An in-flight refresh response reverts freshly added, removed, or cleared draft attachments.",
        breaksWhen: [
          {
            when: (f) => !f.RefreshChecksSurfaceRevision,
            fixedWith: { RefreshChecksSurfaceRevision: true },
            because: "refreshAttachments() no longer guards surface updates with claimAttachmentSurface()/attachmentSurfaceIsCurrent().",
          },
        ],
        breakWith: [{ RefreshChecksSurfaceRevision: false }],
        witness: "WitnessStaleRefreshWindow",
      },
      {
        name: "ReconnectRetryNeverClobbersActiveSubmit",
        says: "Reconnecting the WebSocket never retries a failed draft-text save while a chat submit is in flight.",
        harm: "A stale draft retry runs during submit() and re-persists text that is actively being sent.",
        breaksWhen: [
          {
            when: (f) => !f.ReconnectRetryChecksActiveSubmits,
            fixedWith: { ReconnectRetryChecksActiveSubmits: true },
            because: "draftSaver no longer gates reconnect retries on activeSubmits === 0.",
          },
        ],
        breakWith: [{ ReconnectRetryChecksActiveSubmits: false }],
        witness: "WitnessCleanReconnectRetry",
      },
      {
        name: "AttachmentMutationsNeverOverlapSubmit",
        says: "Attachment remove, retry, workout-selection, and native file actions cannot execute concurrently with an in-flight enqueueChatMessage submit.",
        harm: "Because submit() calls beginAttachmentWrite(false), attachmentBusyTokens stays empty and attachment mutations race enqueueChatMessage on the server.",
        breaksWhen: [
          {
            when: (f) => !f.SubmitMarksAttachmentBusy,
            fixedWith: { SubmitMarksAttachmentBusy: true },
            finding: "AH-1",
            because:
              "controller.ts submit() calls beginAttachmentWrite(false), leaving attachmentBusyTokens empty while awaiting enqueueChatMessage.",
          },
        ],
        breakWith: [{ SubmitMarksAttachmentBusy: false }],
        witness: "WitnessCleanSubmit",
      },
      {
        name: "EnabledAttachmentActionNeverSilentlyDropped",
        says: "When AttachmentPanel renders an enabled Remove, Retry, Select Workout, or Choose File button, clicking it is never silently discarded by attachmentBusyTokens.",
        harm: "AttachmentPanel buttons remain enabled while surface.attachmentBusy is true, causing athlete clicks to be silently ignored by mutateAttachment()/runNativeAttachmentAction().",
        breaksWhen: [
          {
            when: (f) => !f.AttachmentPanelDisablesButtonsWhileBusy,
            fixedWith: { AttachmentPanelDisablesButtonsWhileBusy: true },
            finding: "AH-2",
            because:
              "AttachmentPanel.tsx never passes disabled={surface.attachmentBusy} to Remove, Retry, Select Workout, or Choose File controls.",
          },
        ],
        breakWith: [{ AttachmentPanelDisablesButtonsWhileBusy: false }],
        witness: "WitnessCleanAttachmentMutation",
      },
      {
        name: "CompletingSubmitNeverWipesNewerTypedDraft",
        says: "When /plan, /feedback, or text-routed Plan Change submit completes, it never clears newly typed draft text that is still within the 300ms debounce window.",
        harm: "Typing new text within 300ms does not advance draftSaver.revision(), so the completing submit sees submittedTextRevision === draftSaver.revision() and overwrites the server draft with empty string.",
        breaksWhen: [
          {
            when: (f) => !f.DraftClearRespectsUnsavedDebouncedTyping,
            fixedWith: { DraftClearRespectsUnsavedDebouncedTyping: true },
            finding: "AH-3",
            because:
              "Composer.tsx debounces saveAttachmentDraftText by 300ms without advancing draftSaver.revision(), while controller.ts submit() clears the draft whenever submittedTextRevision === draftSaver.revision().",
          },
        ],
        breakWith: [{ DraftClearRespectsUnsavedDebouncedTyping: false }],
        witness: "WitnessCleanSubmit",
      },
    ],
    steps: {
      Initial: "Initial idle attachment & draft state",
      StartEnqueueSubmit: "Athlete submits message (enqueueChatMessage via beginAttachmentWrite)",
      FinishEnqueueSubmit: "enqueueChatMessage finishes",
      StartSlashOrPlanChangeSubmit: "Athlete submits /plan, /feedback, or text-routed Plan Change",
      TypeNewDraftWithinDebounceWindow: "Athlete types new draft text within 300ms debounce window",
      FinishSlashOrPlanChangeSubmit: "Slash or Plan Change submit completes and clears draft text",
      ClickAttachmentPanelAction: "Athlete clicks Remove / Retry / Select Workout / Choose File",
      FinishAttachmentMutation: "Attachment mutation RPC finishes",
      StartAttachmentRefresh: "getChatAttachmentComposer refresh starts",
      FinishAttachmentRefresh: "getChatAttachmentComposer refresh resolves",
      RecordFailedDraftSave: "Draft text save fails (waiting for reconnect)",
      ReconnectTriggersDraftRetry: "WebSocket reconnect fires draft-save retry callback",
    },
  },
  {
    name: "transcript-hydration",
    dir: "transcript-hydration",
    module: "TranscriptHydration",
    flags: [
      {
        name: "HydratorClearsTaskBeforePublishingReady",
        says: "hydration.ts load() clears task = undefined before applyPage() synchronously invokes onChange(ready), rather than only in pending.finally()",
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const clearIdx = fn.indexOf("task = undefined");
          const applyIdx = fn.indexOf("applyPage(");
          return clearIdx !== -1 && applyIdx !== -1 && clearIdx < applyIdx;
        },
      },
      {
        name: "HydratorGuardsConcurrentLoad",
        says: "hydration.ts load() returns the existing task promise whenever task !== undefined",
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          return /if\s*\(\s*task\s*!==\s*undefined\s*\)\s*return\s+task/.test(fn);
        },
      },
      {
        name: "RestartRequiredClearsAndLimitsRetry",
        says: 'hydration.ts load() publishes change "clear" on restart-required, reads the LATEST anchor once, and calls fail(LATEST) if that read is restart-required again; LATEST is { kind: "latest" }',
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const latest = s.code(s.statement(HYDRATION, "const LATEST"));
          return (
            /change:\s*"clear"/.test(fn) &&
            /failureRequest\s*=\s*LATEST\s*;/.test(fn) &&
            /if\s*\(\s*newest\.status\s*===\s*"restart-required"\s*\)\s*\{\s*fail\s*\(\s*LATEST\s*\)\s*;\s*return\s*;?\s*\}/.test(fn) &&
            (fn.match(/input\.readPage\s*\(/g)?.length ?? 0) === 2 &&
            !/\b(while|for)\s*\(/.test(fn) &&
            /anchor:\s*\{\s*kind:\s*"latest"\s*\}/.test(latest)
          );
        },
      },
      {
        name: "HydratorChecksDisposedBeforePublish",
        says: "hydration.ts load() returns if disposed, current() includes !disposed, both awaited readPage() results check current() before publishing, the catch checks current() before fail(), and dispose() sets disposed = true",
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const dispose = s.code(s.block(HYDRATION, "dispose() {"));
          const current = fn.match(/const\s+current\s*=\s*\(\)\s*:\s*boolean\s*=>\s*([^;]+);/)?.[1] ?? "";
          return (
            /if\s*\(\s*disposed\s*\)\s*return/.test(fn) &&
            /!disposed\b/.test(current) &&
            (fn.match(/if\s*\(\s*!current\s*\(\)\s*\)\s*return/g)?.length ?? 0) >= 2 &&
            /if\s*\(\s*current\s*\(\)\s*&&[^)]*\)?[^;]*\)\s*fail\s*\(/.test(fn) &&
            /disposed\s*=\s*true/.test(dispose)
          );
        },
      },
      {
        name: "HydratorChecksGenerationBeforePublish",
        says: "hydration.ts load() captures loadGeneration = generation and current() compares it with generation; reload() and loadWindow() both bump generation before their new load()",
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const reload = s.code(s.block(HYDRATION, "reload() {"));
          const loadWindow = s.code(s.block(HYDRATION, "loadWindow(anchor) {"));
          const current = fn.match(/const\s+current\s*=\s*\(\)\s*:\s*boolean\s*=>\s*([^;]+);/)?.[1] ?? "";
          const bumpsBeforeLoad = (body: string) => {
            const bump = body.search(/generation\s*\+=\s*1|\+\+generation|generation\+\+/);
            const call = body.search(/\breturn\s+load\s*\(/);
            return bump !== -1 && call !== -1 && bump < call;
          };
          return (
            /const\s+loadGeneration\s*=\s*generation\s*;/.test(fn) &&
            /loadGeneration\s*===\s*generation/.test(current) &&
            bumpsBeforeLoad(reload) &&
            bumpsBeforeLoad(loadWindow)
          );
        },
      },
      {
        name: "HydratorKeepsAthleteLoadsOutOfBackgroundPoll",
        says: "An athlete loadEarlier() never resolves on the quiet loadNewer() poll's task: FALSE while load() coalesces every request onto task, quiet \"newer\" loads hold that task without publishing (and publish nothing when no entries arrive), loadEarlier() calls load() directly, and something runs loadNewer() in the background (page-wiring.ts: opening the Coach page, the 15 s timer, a coach-card answer; boot.ts: each training sync)",
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const apply = s.code(s.block(HYDRATION, "const applyPage = ("));
          const earlier = s.code(s.block(HYDRATION, "loadEarlier() {"));
          const wiring = s.code(s.block(PAGE_WIRING, "export function startCoachCards("));
          const sync = s.code(s.call(BOOT, "createTrainingSyncCoordinator("));
          const coalescesEverything = /if\s*\(\s*task(?:\s*!==?\s*undefined)?\s*\)\s*return\s+task\s*;/.test(fn);
          const quietPollHoldsTask =
            /const\s+quiet\s*=\s*request\.mode\s*===\s*"newer"/.test(fn) &&
            /if\s*\(\s*!quiet\s*\)\s*publish\s*\(/.test(fn) &&
            /\btask\s*=\s*pending\s*;/.test(fn) &&
            !/if\s*\([^)]*quiet[^)]*\)\s*task\s*=/.test(fn);
          const emptyPollPublishesNothing = /if\s*\(\s*incoming\.length\s*===\s*0\s*\)\s*return\s*;/.test(apply);
          const earlierGoesStraightToLoad =
            /return\s+load\s*\(\s*\{\s*anchor:\s*\{\s*kind:\s*"before"/.test(earlier) &&
            !/\btask\b|\bawait\b/.test(earlier);
          const pollRuns = /\.loadNewer\s*\(\s*\)/.test(wiring) || /\.loadNewer\s*\(\s*\)/.test(sync);
          return !(
            coalescesEverything &&
            quietPollHoldsTask &&
            emptyPollPublishesNothing &&
            earlierGoesStraightToLoad &&
            pollRuns
          );
        },
      },
    ],
    rules: [
      {
        name: "AtMostOneCurrentHydrationRequestInFlight",
        says: "At most one current-generation readPage() timeline request runs at a time in the hydrator; an older-generation read may still be settling after reload()/loadWindow().",
        harm: "Concurrent current-generation readPage calls interleave pages out of order and publish a mixed timeline.",
        breaksWhen: [
          {
            when: (f) => !f.HydratorGuardsConcurrentLoad,
            fixedWith: { HydratorGuardsConcurrentLoad: true },
            because: "hydration.ts load() no longer guards on task !== undefined.",
          },
        ],
        breakWith: [{ HydratorGuardsConcurrentLoad: false }],
        witness: "WitnessLoadEarlierPage",
      },
      {
        name: "SupersededReadNeverPublishes",
        says: "A readPage() started before reload() or loadWindow() never publishes or fails once the newer generation has started.",
        harm: "An old page lands on top of the search-match window or the post-erase timeline, so the athlete sees the wrong messages.",
        breaksWhen: [
          {
            when: (f) => !f.HydratorChecksGenerationBeforePublish,
            fixedWith: { HydratorChecksGenerationBeforePublish: true },
            because: "hydration.ts load() no longer compares loadGeneration with generation, or reload()/loadWindow() no longer bump generation.",
          },
        ],
        breakWith: [{ HydratorChecksGenerationBeforePublish: false }],
        witness: "WitnessDropSuperseded",
      },
      {
        name: "RestartRequiredNeverLoopsOrKeepsStaleTurns",
        says: "A restart-required timeline page clears stale entries and performs at most one latest-anchor recovery read before failing.",
        harm: "Entries from before a conversation reset stay visible or recovery loops forever.",
        breaksWhen: [
          {
            when: (f) => !f.RestartRequiredClearsAndLimitsRetry,
            fixedWith: { RestartRequiredClearsAndLimitsRetry: true },
            because: "hydration.ts load() no longer clears entries and caps restart-required recovery to one latest-anchor read.",
          },
        ],
        breakWith: [{ RestartRequiredClearsAndLimitsRetry: false }],
        witness: "WitnessRecoverRestart",
      },
      {
        name: "DisposedHydratorNeverPublishes",
        says: "After dispose() is called, an in-flight readPage() never publishes a snapshot to onChange.",
        harm: "Unmounted chat view receives state updates after disposal.",
        breaksWhen: [
          {
            when: (f) => !f.HydratorChecksDisposedBeforePublish,
            fixedWith: { HydratorChecksDisposedBeforePublish: true },
            because: "hydration.ts load() no longer checks current() (with !disposed) before publishing after await readPage().",
          },
        ],
        breakWith: [{ HydratorChecksDisposedBeforePublish: false }],
        witness: "WitnessDisposeSafely",
      },
      {
        name: "SyncLoadEarlierOnReadyStartsNextPage",
        says: "Calling loadEarlier() synchronously when status transitions to ready (e.g. inside flushSync onChange) starts fetching the next page instead of returning the finished task.",
        harm: "Because task = undefined runs in pending.finally() after synchronous applyPage() -> onChange(), a synchronous loadEarlier() hits task !== undefined and silently drops page 2.",
        breaksWhen: [
          {
            when: (f) => !f.HydratorClearsTaskBeforePublishingReady,
            fixedWith: { HydratorClearsTaskBeforePublishingReady: true },
            finding: "AH-4",
            because:
              "hydration.ts load() clears task = undefined in pending.finally() AFTER applyPage() synchronously invokes onChange(ready).",
          },
        ],
        breakWith: [{ HydratorClearsTaskBeforePublishingReady: false }],
        witness: "WitnessLoadEarlierPage",
      },
      {
        name: "AthleteLoadEarlierNeverLostToBackgroundPoll",
        says: "An athlete loadEarlier() (scroll to top, or ChatView filling a short timeline) always reads the older page, even when the quiet loadNewer() poll holds the task.",
        harm: "The Coach page keeps showing Loading earlier with no older messages; a short timeline has no scroll to try again.",
        breaksWhen: [
          {
            when: (f) => !f.HydratorKeepsAthleteLoadsOutOfBackgroundPoll,
            fixedWith: { HydratorKeepsAthleteLoadsOutOfBackgroundPoll: true },
            finding: "AH-5",
            because:
              "hydration.ts load() returns the quiet loadNewer() poll's task to loadEarlier(); the poll publishes nothing when no entries arrive, so no revision change re-runs ChatView's loadEarlier effect.",
          },
        ],
        breakWith: [{ HydratorKeepsAthleteLoadsOutOfBackgroundPoll: false }],
        witness: "WitnessLoadEarlierAfterPoll",
      },
    ],
    steps: {
      Initial: "Initial idle hydrator",
      StartInitialLoad: "hydrator.start() reads the latest timeline page",
      ConcurrentLoadAttempt: "Concurrent loadEarlier()/retry() invoked while loading",
      ReadPageResolvesWithMore: "readPage resolves with a page and applyPage() publishes ready",
      FinallyClearsTask: "pending.finally() microtask clears task = undefined",
      LoadEarlierFromReady: "Scroll/UI calls loadEarlier() upon status === 'ready'",
      ReadPageRestartRequired: "readPage returns restart-required; publishes change clear and reads the latest anchor",
      RestartRecoveryResolvesPage: "latest-anchor recovery readPage returns a page",
      RestartRecoverySecondRestart: "latest-anchor recovery readPage returns restart-required again",
      DisposeHydrator: "hydrator.dispose() runs while readPage is in flight",
      ReloadSupersedesRead: "reload() or loadWindow() bumps generation, clears task, and starts a new read",
      SupersededReadResolves: "the older-generation readPage settles",
      StartBackgroundPoll: "loadNewer() (Coach page, timer, card answer or training sync) takes task without publishing loading",
      LoadEarlierDuringPoll: "athlete loadEarlier() while the poll holds task",
      PollSettlesQuietly: "poll finds no new entries and publishes nothing",
      PollPublishesNewEntries: "poll finds new entries and publishes change append",
    },
  },
];
