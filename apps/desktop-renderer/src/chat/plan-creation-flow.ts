import { CoachRpcRemoteError } from "@enduragent/coach-client";
import type {
  ListPlansResult,
  PlanCreationActivateRpcParams,
  PlanCreationCardDraft,
  PlanCreationCardModel,
  PlanCreationInputGoal,
  PlanCreationLimitRule,
  PlanCreationLimits,
  PlanCreationOverrides,
  PlanCreationQuickChange,
  PlanCreationSetRpcResult,
  PlanCreationStep,
  PlanCreationWeek,
} from "@enduragent/coach-contract";
import type { DesktopCoachClient } from "../coach-client";
import {
  CHAT_PLAN_CREATION_DISCARD_MISSING_COPY,
  CHAT_PLAN_CREATION_FAILURE_COPY,
  planCreationDiscardNoticeCopy,
  type ActivePlanKnowledge,
  type PlanCreationDiscardEvent,
} from "./controller-helpers";

export type PlanCreationSetInput =
  | { readonly key: "goal"; readonly value: PlanCreationInputGoal }
  | { readonly key: "week"; readonly value: PlanCreationWeek }
  | { readonly key: "limits"; readonly value: PlanCreationLimits }
  | { readonly key: "overrides"; readonly value: PlanCreationOverrides };

export type PlanCreationEditableStep = Exclude<PlanCreationStep, "draft">;

export type PlanCreationFocusTarget =
  | "discard"
  | "activate"
  | "start"
  | "change"
  | "composer"
  | "step";

type PlanCreationLimitsPreview =
  | { readonly kind: "draft"; readonly draft: PlanCreationCardDraft }
  | { readonly kind: "no-workouts"; readonly explanation: string };

export interface PlanCreationLimitsEditor {
  readonly rules: readonly PlanCreationLimitRule[];
  readonly unmatched: readonly string[];
  readonly reading: boolean;
  readonly readFailed: boolean;
  readonly preview: PlanCreationLimitsPreview | null;
}

export interface PlanCreationFlowSurface {
  readonly value: PlanCreationCardModel | null;
  readonly loaded: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly editing: PlanCreationEditableStep | null;
  readonly limits: PlanCreationLimitsEditor | null;
  readonly draftChanged: boolean;
  readonly discardConfirmationOpen: boolean;
  readonly activateConfirmationOpen: boolean;
  readonly activePlanKnowledge: ActivePlanKnowledge;
  readonly discardEvents: readonly PlanCreationDiscardEvent[];
  readonly focusRequest: {
    readonly target: PlanCreationFocusTarget;
    readonly revision: number;
  } | null;
}

const PLAN_CREATION_ACTIVATION_FAILED_COPY =
  "Activation could not be saved locally. Your previous Plan is unchanged.";
const PLAN_CREATION_ACTIVATION_UNCERTAIN_COPY =
  "The activation result could not be confirmed. The Plan library will show the current state after refresh.";
const PLAN_CREATION_PLAN_CHANGED_COPY =
  "The Plan changed. Read the Plan library and confirm again.";
const PLAN_CREATION_READ_LIBRARY_COPY = "Read the Plan library and confirm again.";
const PLAN_CREATION_PLAN_READ_FAILED_COPY =
  "The current Plan could not be read. Refresh the Plan library before activating.";
export const PLAN_CREATION_ACTIVATED_COPY = "Plan activated locally.";

type Command =
  | { readonly kind: "set"; readonly input: PlanCreationSetInput }
  | { readonly kind: "quick-change"; readonly change: PlanCreationQuickChange };

export interface PlanCreationFlowDeps {
  readonly getClient: () => Promise<DesktopCoachClient>;
  readonly render: () => void;
  readonly disposed: () => boolean;
  readonly latestMessageId: () => string | null;
  readonly readPlanLibrary: () => ListPlansResult | null;
  readonly refreshPlanLibrary: () => Promise<void>;
  readonly refreshPlan: () => Promise<void>;
  readonly openChat: () => void;
}

export interface PlanCreationFlow {
  surface(): PlanCreationFlowSurface;
  model(): PlanCreationCardModel | null;
  loaded(): boolean;
  busy(): boolean;
  blocksWork(): boolean;
  receive(next: PlanCreationCardModel | null): void;
  requestFocus(target: PlanCreationFocusTarget): void;
  start(): Promise<void>;
  set(input: PlanCreationSetInput): Promise<void>;
  quickChange(change: PlanCreationQuickChange): Promise<void>;
  edit(step: PlanCreationEditableStep | null): void;
  readLimits(text: string): Promise<void>;
  removeLimit(index: number): void;
  confirmLimits(): Promise<void>;
  openDiscard(): void;
  cancelDiscard(): void;
  confirmDiscard(): Promise<void>;
  openActivate(): Promise<void>;
  cancelActivate(): void;
  confirmActivate(): Promise<void>;
}

function sameRule(left: PlanCreationLimitRule, right: PlanCreationLimitRule): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function rejectionCode(error: unknown): unknown {
  return error instanceof CoachRpcRemoteError &&
    error.data !== null &&
    typeof error.data === "object" &&
    "code" in error.data
    ? error.data.code
    : null;
}

export function visiblePlanCreationStep(
  model: PlanCreationCardModel,
  editing: PlanCreationEditableStep | null,
): PlanCreationStep {
  return editing ?? model.step;
}

export function createPlanCreationFlow(deps: PlanCreationFlowDeps): PlanCreationFlow {
  let model: PlanCreationCardModel | null = null;
  let loaded = false;
  let commandTask: Promise<void> | undefined;
  let actionBusy = false;
  let error: string | null = null;
  let notice: string | null = null;
  let editing: PlanCreationEditableStep | null = null;
  let limits: PlanCreationLimitsEditor | null = null;
  let previewToken = 0;
  let limitsToken = 0;
  let draftChanged = false;
  let confirmation: "discard" | "activate" | null = null;
  let activePlanKnowledge: ActivePlanKnowledge = { kind: "unknown" };
  let discardEvents: readonly PlanCreationDiscardEvent[] = [];
  let focusRequest: PlanCreationFlowSurface["focusRequest"] = null;
  let focusRevision = 0;
  let startCommandId: string | null = null;
  let activationAttempt: PlanCreationActivateRpcParams | null = null;
  const queued: Command[] = [];

  const live = (): boolean => !deps.disposed();
  const requestFocus = (target: PlanCreationFocusTarget): void => {
    focusRequest = { target, revision: ++focusRevision };
  };

  const previewLimits = async (): Promise<void> => {
    const target = model;
    const editor = limits;
    if (target === null || editor === null) return;
    const token = ++previewToken;
    try {
      const result = await (
        await deps.getClient()
      ).call("plan_creation.preview", {
        creationId: target.creationId,
        expectedVersion: target.version,
        limits: { rules: [...editor.rules] },
      });
      if (!live() || token !== previewToken || limits === null) return;
      if (result.status === "previewed") {
        limits = { ...limits, preview: { kind: "draft", draft: result.draft } };
      } else if (result.status === "no-workouts") {
        limits = { ...limits, preview: { kind: "no-workouts", explanation: result.explanation } };
      } else {
        limits = { ...limits, preview: null };
        if (result.planCreation !== null) install(result.planCreation);
      }
    } catch {
      if (!live() || token !== previewToken || limits === null) return;
      limits = { ...limits, preview: null };
    }
    deps.render();
  };

  const syncLimitsEditor = (): void => {
    if (model === null || visiblePlanCreationStep(model, editing) !== "limits") {
      limits = null;
      previewToken += 1;
      return;
    }
    if (limits !== null) return;
    limitsToken += 1;
    limits = {
      rules: model.limits?.rules ?? [],
      unmatched: [],
      reading: false,
      readFailed: false,
      preview: null,
    };
    void previewLimits();
  };

  const install = (
    next: PlanCreationCardModel | null,
    settledKey?: PlanCreationSetInput["key"],
  ) => {
    const previous = model;
    startCommandId = null;
    if (next === null) {
      model = null;
      editing = null;
      draftChanged = false;
      confirmation = null;
      activationAttempt = null;
    } else if (
      previous === null ||
      next.creationId !== previous.creationId ||
      next.version >= previous.version
    ) {
      model = next;
      if (previous?.creationId !== next.creationId) {
        editing = null;
        limits = null;
        draftChanged = false;
      } else if (settledKey !== undefined && settledKey === editing) {
        editing = null;
        limits = null;
      }
      if (
        previous !== null &&
        previous.creationId === next.creationId &&
        previous.step !== next.step
      ) {
        requestFocus("step");
      }
    }
    syncLimitsEditor();
  };

  const run = async (command: Command): Promise<PlanCreationSetRpcResult | null> => {
    const target = model;
    if (target === null) return null;
    const client = await deps.getClient();
    const fields = {
      commandId: globalThis.crypto.randomUUID(),
      creationId: target.creationId,
      expectedVersion: target.version,
    };
    return command.kind === "set"
      ? client.call("plan_creation.set", { ...fields, ...command.input })
      : client.call("plan_creation.quick_change", { ...fields, change: command.change });
  };

  const drainCommands = async (): Promise<void> => {
    while (queued.length > 0 && live()) {
      const command = queued.shift();
      if (command === undefined) return;
      try {
        const result = await run(command);
        if (!live()) return;
        if (result === null) {
          queued.length = 0;
          return;
        }
        draftChanged = false;
        if (result.status === "set") {
          install(result.planCreation, command.kind === "set" ? command.input.key : undefined);
        } else {
          if (result.planCreation !== null) install(result.planCreation);
          queued.length = 0;
          error = CHAT_PLAN_CREATION_FAILURE_COPY;
        }
      } catch {
        if (!live()) return;
        queued.length = 0;
        error = CHAT_PLAN_CREATION_FAILURE_COPY;
      }
      deps.render();
    }
  };

  const enqueue = (command: Command): Promise<void> => {
    if (!live() || model === null || confirmation !== null) return Promise.resolve();
    if (command.kind === "set") {
      const same = queued.findIndex(
        (item) => item.kind === "set" && item.input.key === command.input.key,
      );
      if (same === -1) queued.push(command);
      else queued[same] = command;
    } else {
      queued.push(command);
    }
    if (commandTask !== undefined) return commandTask;
    error = null;
    notice = null;
    const task = drainCommands().finally(() => {
      if (commandTask === task) commandTask = undefined;
      if (live()) deps.render();
    });
    commandTask = task;
    deps.render();
    return task;
  };

  const busy = (): boolean => commandTask !== undefined || actionBusy;

  const flow: PlanCreationFlow = {
    surface: () => ({
      value: model,
      loaded,
      busy: busy(),
      error,
      notice,
      editing,
      limits,
      draftChanged,
      discardConfirmationOpen: confirmation === "discard",
      activateConfirmationOpen: confirmation === "activate",
      activePlanKnowledge,
      discardEvents,
      focusRequest,
    }),
    model: () => model,
    loaded: () => loaded,
    busy,
    blocksWork: () => confirmation !== null,
    receive(next) {
      if (next === null && confirmation === "discard") {
        notice = CHAT_PLAN_CREATION_DISCARD_MISSING_COPY;
        requestFocus("start");
      }
      install(next);
      loaded = true;
    },
    requestFocus,
    async start() {
      if (!live() || busy() || !loaded || model !== null) return;
      actionBusy = true;
      error = null;
      notice = null;
      deps.render();
      try {
        startCommandId ??= globalThis.crypto.randomUUID();
        const result = await (
          await deps.getClient()
        ).call("plan_creation.start", { commandId: startCommandId });
        if (!live()) return;
        startCommandId = null;
        if (result.status === "started") {
          install(result.planCreation);
          requestFocus("step");
        } else {
          error = CHAT_PLAN_CREATION_FAILURE_COPY;
        }
      } catch {
        if (!live()) return;
        error = CHAT_PLAN_CREATION_FAILURE_COPY;
      } finally {
        if (live()) {
          actionBusy = false;
          deps.render();
        }
      }
    },
    set: (input) => enqueue({ kind: "set", input }),
    quickChange: (change) => enqueue({ kind: "quick-change", change }),
    edit(step) {
      if (!live() || busy() || model === null || confirmation !== null || limits?.reading === true)
        return;
      editing = step;
      limits = null;
      previewToken += 1;
      syncLimitsEditor();
      requestFocus("step");
      deps.render();
    },
    async readLimits(text) {
      if (!live() || limits === null || limits.reading || !/\S/u.test(text)) return;
      const token = limitsToken;
      limits = { ...limits, reading: true, readFailed: false };
      deps.render();
      try {
        const result = await (
          await deps.getClient()
        ).call("plan_creation.read_limits", { text: text.trim() });
        if (!live() || limits === null || limitsToken !== token) return;
        if (result.status === "read") {
          const added = result.rules.filter(
            (rule) => !limits?.rules.some((existing) => sameRule(existing, rule)),
          );
          limits = {
            ...limits,
            rules: [...limits.rules, ...added],
            unmatched: result.unmatched,
            reading: false,
          };
          if (added.length > 0) void previewLimits();
        } else {
          limits = { ...limits, reading: false, readFailed: true };
        }
      } catch {
        if (!live() || limits === null || limitsToken !== token) return;
        limits = { ...limits, reading: false, readFailed: true };
      }
      deps.render();
    },
    removeLimit(index) {
      if (!live() || limits === null || limits.rules[index] === undefined) return;
      limits = { ...limits, rules: limits.rules.filter((_, position) => position !== index) };
      void previewLimits();
      deps.render();
    },
    confirmLimits() {
      if (limits === null || limits.reading) return Promise.resolve();
      return enqueue({
        kind: "set",
        input: { key: "limits", value: { rules: [...limits.rules] } },
      });
    },
    openDiscard() {
      if (
        !live() ||
        busy() ||
        !loaded ||
        model === null ||
        confirmation !== null ||
        limits?.reading === true
      )
        return;
      confirmation = "discard";
      error = null;
      notice = null;
      deps.render();
    },
    cancelDiscard() {
      if (!live() || busy() || confirmation !== "discard") return;
      confirmation = null;
      requestFocus("discard");
      deps.render();
    },
    async confirmDiscard() {
      const target = model;
      if (!live() || busy() || confirmation !== "discard" || target === null) return;
      actionBusy = true;
      error = null;
      notice = null;
      deps.render();
      try {
        const result = await (
          await deps.getClient()
        ).call("plan_creation.discard", {
          commandId: globalThis.crypto.randomUUID(),
          creationId: target.creationId,
          expectedVersion: target.version,
        });
        if (!live()) return;
        confirmation = null;
        if (result.status === "discarded") {
          deps.openChat();
          install(null);
          requestFocus("start");
          if (!discardEvents.some((event) => event.eventId === target.creationId)) {
            discardEvents = [
              ...discardEvents,
              { eventId: target.creationId, afterMessageId: deps.latestMessageId() },
            ];
          }
        } else {
          install(result.planCreation);
          requestFocus(result.planCreation === null ? "start" : "discard");
          notice = planCreationDiscardNoticeCopy(result.reason);
        }
      } catch {
        if (!live()) return;
        error = CHAT_PLAN_CREATION_FAILURE_COPY;
      } finally {
        if (live()) {
          actionBusy = false;
          deps.render();
        }
      }
    },
    async openActivate() {
      const draft = model?.draft ?? null;
      if (
        !live() ||
        busy() ||
        !loaded ||
        confirmation !== null ||
        editing !== null ||
        draft === null ||
        !draft.weeks.some((week) => week.workouts.length > 0)
      )
        return;
      const knowledge: ActivePlanKnowledge = { kind: "unknown" };
      activePlanKnowledge = knowledge;
      actionBusy = true;
      error = null;
      notice = null;
      deps.render();
      try {
        const { active } = await (await deps.getClient()).call("plan.list", {});
        if (!live() || activePlanKnowledge !== knowledge) return;
        activePlanKnowledge =
          active === null ? { kind: "none" } : { kind: "active", name: active.name };
        if (model?.draft?.weeks.some((week) => week.workouts.length > 0) === true) {
          confirmation = "activate";
        }
      } catch {
        if (!live() || activePlanKnowledge !== knowledge) return;
        error = PLAN_CREATION_PLAN_READ_FAILED_COPY;
      }
      actionBusy = false;
      deps.render();
    },
    cancelActivate() {
      if (!live() || busy() || confirmation !== "activate") return;
      confirmation = null;
      error = null;
      requestFocus("activate");
      deps.render();
    },
    async confirmActivate() {
      const target = model;
      const draft = target?.draft ?? null;
      if (
        !live() ||
        busy() ||
        confirmation !== "activate" ||
        activePlanKnowledge.kind === "unknown" ||
        target === null ||
        draft === null
      )
        return;
      const library = deps.readPlanLibrary();
      if (library === null) {
        error = PLAN_CREATION_READ_LIBRARY_COPY;
        deps.render();
        return;
      }
      if (
        activationAttempt?.creationId !== target.creationId ||
        activationAttempt.expectedVersion !== target.version ||
        activationAttempt.outputFingerprint !== draft.outputFingerprint
      ) {
        activationAttempt = {
          commandId: globalThis.crypto.randomUUID(),
          creationId: target.creationId,
          expectedVersion: target.version,
          incumbent:
            library.active === null
              ? null
              : { planId: library.active.planId, version: library.active.version },
          outputFingerprint: draft.outputFingerprint,
        };
      }
      actionBusy = true;
      error = null;
      deps.render();
      try {
        const result = await (
          await deps.getClient()
        ).call("plan_creation.activate", activationAttempt);
        if (!live()) return;
        activationAttempt = null;
        confirmation = null;
        if (result.status === "activated") {
          install(null);
          requestFocus("start");
          notice = PLAN_CREATION_ACTIVATED_COPY;
          actionBusy = false;
          deps.render();
          await deps.refreshPlan();
          return;
        }
        if (result.planCreation !== null) install(result.planCreation);
        if (result.status === "draft-changed") {
          draftChanged = true;
          requestFocus("activate");
        } else {
          error = PLAN_CREATION_ACTIVATION_FAILED_COPY;
        }
      } catch (caught) {
        if (!live()) return;
        const code = rejectionCode(caught);
        if (code === "version-conflict" || code === "not-ready" || code === "command-conflict") {
          activationAttempt = null;
          error =
            code === "version-conflict"
              ? PLAN_CREATION_PLAN_CHANGED_COPY
              : PLAN_CREATION_ACTIVATION_FAILED_COPY;
        } else {
          error = PLAN_CREATION_ACTIVATION_UNCERTAIN_COPY;
        }
        await deps.refreshPlanLibrary();
      }
      if (!live()) return;
      actionBusy = false;
      deps.render();
    },
  };
  return flow;
}
