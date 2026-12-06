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
  | "HydratorChecksGenerationBeforePublish";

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
  { file: HYDRATION, kind: "statement", needle: "const LATEST: PageRequest =", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "const load = (", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "loadWindow(anchor) {", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "reload() {", models: "transcript-hydration" },
  { file: HYDRATION, kind: "block", needle: "dispose() {", models: "transcript-hydration" },
];

// load()'s staleness check: const current = (): boolean => <body>;
const currentCheck = (load: string): string =>
  /const\s+current\s*=\s*\(\)\s*(?::\s*boolean\s*)?=>\s*([^;]+);/.exec(load)?.[1] ?? "";

// load() re-checks current() after every await readPage() and before failing.
const rechecksAfterEveryRead = (load: string): boolean =>
  (load.match(/await\s+input\.readPage\s*\(/g)?.length ?? 0) >= 2 &&
  (load.match(/if\s*\(\s*!current\s*\(\)\s*\)\s*return/g)?.length ?? 0) >=
    (load.match(/await\s+input\.readPage\s*\(/g)?.length ?? 0) &&
  /catch\s*\{\s*if\s*\(\s*current\s*\(\)\s*(?:&&[^)]*\)[^)]*)?\)\s*fail\s*\(/.test(load);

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
        says: 'hydration.ts load() publishes an empty "clear" snapshot on restart-required, reads the LATEST page (mode "initial") once, and fails with LATEST if that read is restart-required too',
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const latest = s.code(s.statement(HYDRATION, "const LATEST: PageRequest ="));
          return (
            /anchor:\s*\{\s*kind:\s*"latest"\s*\}/.test(latest) &&
            /mode:\s*"initial"/.test(latest) &&
            /publish\s*\(\s*\{\s*items:\s*\[\s*\][^}]*change:\s*"clear"\s*\}/.test(fn) &&
            (fn.match(/await\s+input\.readPage\s*\(/g)?.length ?? 0) === 2 &&
            /await\s+input\.readPage\s*\(\s*\{\s*anchor:\s*LATEST\.anchor\b/.test(fn) &&
            /if\s*\(\s*newest\.status\s*===\s*"restart-required"\s*\)\s*\{\s*fail\s*\(\s*LATEST\s*\)\s*;\s*return\s*;?\s*\}/.test(
              fn,
            )
          );
        },
      },
      {
        name: "HydratorChecksDisposedBeforePublish",
        says: "hydration.ts load() returns early when disposed, current() includes !disposed, and load() re-checks current() after every await readPage() before publishing or failing",
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const dispose = s.code(s.block(HYDRATION, "dispose() {"));
          return (
            /if\s*\(\s*disposed\s*\)\s*return/.test(fn) &&
            /disposed\s*=\s*true/.test(dispose) &&
            /!disposed\b/.test(currentCheck(fn)) &&
            rechecksAfterEveryRead(fn)
          );
        },
      },
      {
        name: "HydratorChecksGenerationBeforePublish",
        says: "hydration.ts reload() and loadWindow() bump generation before clearing task, load() captures loadGeneration, and current() requires loadGeneration === generation after every await readPage()",
        read: (s) => {
          const fn = s.code(s.block(HYDRATION, "const load = ("));
          const supersedes = [
            s.code(s.block(HYDRATION, "reload() {")),
            s.code(s.block(HYDRATION, "loadWindow(anchor) {")),
          ];
          return (
            /const\s+loadGeneration\s*=\s*generation\s*;/.test(fn) &&
            /\bloadGeneration\s*===\s*generation\b/.test(currentCheck(fn)) &&
            rechecksAfterEveryRead(fn) &&
            supersedes.every((body) => {
              const bump = body.search(/generation\s*\+=\s*1|\+\+\s*generation|generation\s*\+\+/);
              const clear = body.indexOf("task = undefined");
              return bump !== -1 && (clear === -1 || bump < clear);
            })
          );
        },
      },
    ],
    rules: [
      {
        name: "AtMostOneHydrationRequestInFlight",
        says: "At most one current readPage() request runs at a time; reload() and loadWindow() may leave a superseded one pending.",
        harm: "Concurrent current readPage calls interleave pages out of order and corrupt the loaded window.",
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
        name: "RestartRequiredNeverLoopsOrKeepsStaleTurns",
        says: "A restart-required timeline page clears stale items and performs at most one LATEST recovery read before failing.",
        harm: "Stale turns from before a conversation reset stay visible or recovery loops infinitely.",
        breaksWhen: [
          {
            when: (f) => !f.RestartRequiredClearsAndLimitsRetry,
            fixedWith: { RestartRequiredClearsAndLimitsRetry: true },
            because: "hydration.ts load() no longer clears turns and caps restart-required recovery to one retry.",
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
            because: "hydration.ts load() no longer checks current() before publishing after await readPage().",
          },
        ],
        breakWith: [{ HydratorChecksDisposedBeforePublish: false }],
        witness: "WitnessDisposeSafely",
      },
      {
        name: "SupersededLoadNeverPublishes",
        says: "A readPage() superseded by reload() or loadWindow() never publishes a snapshot when it settles.",
        harm: "An older page lands on top of the jump-to-date window or the reloaded latest page and shows the wrong part of the conversation.",
        breaksWhen: [
          {
            when: (f) => !f.HydratorChecksGenerationBeforePublish,
            fixedWith: { HydratorChecksGenerationBeforePublish: true },
            because:
              "hydration.ts no longer bumps generation in reload()/loadWindow() or no longer checks loadGeneration === generation after await readPage().",
          },
        ],
        breakWith: [{ HydratorChecksGenerationBeforePublish: false }],
        witness: "WitnessSupersedeSafely",
      },
      {
        name: "SyncLoadEarlierOnReadyStartsNextPage",
        says: "Calling loadEarlier() synchronously when status transitions to ready (e.g. inside flushSync onChange) starts fetching the next page instead of returning the finished task.",
        harm: "Because task = undefined runs in pending.finally() after synchronous applyPage() -> onChange(), a synchronous loadEarlier() hits task !== undefined and silently drops the earlier page.",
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
    ],
    steps: {
      Initial: "Initial idle hydrator",
      StartInitialLoad: "hydrator.start() begins initial transcript readPage",
      ConcurrentLoadAttempt: "Concurrent loadEarlier()/loadLater()/loadNewer()/retry() invoked while loading",
      ReadPageResolvesWithMore: "readPage resolves with a page that has earlier entries and publishes ready",
      FinallyClearsTask: "pending.finally() microtask clears task = undefined",
      LoadEarlierFromReady: "Scroll/UI calls loadEarlier() upon status === 'ready'",
      ReadPageRestartRequired: "readPage returns restart-required; clears items and starts the LATEST recovery read",
      RestartRecoveryResolvesPage: "LATEST recovery readPage returns the newest page",
      RestartRecoverySecondRestart: "LATEST recovery readPage returns restart-required again",
      DisposeHydrator: "hydrator.dispose() runs while readPage is in flight",
      SupersedeLoad: "reload() or loadWindow() bumps generation and starts a new readPage while one is in flight",
      SupersededReadPageSettles: "The superseded readPage settles",
    },
  },
];
