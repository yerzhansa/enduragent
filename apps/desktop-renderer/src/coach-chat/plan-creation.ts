import { CoachRpcRemoteError } from "@enduragent/coach-client";
import type {
  ChatPlan,
  PlanCreationActivateRpcParams,
  PlanCreationCardDraft,
  PlanCreationCardModel,
  PlanCreationInputGoal,
  PlanCreationLimitRule,
  PlanCreationLimits,
  PlanCreationOverrides,
  PlanCreationQuickChange,
  PlanCreationStep,
  PlanCreationWeek,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { CoachChatActions } from "../state/coach-chat-slice";
import type { RendererUsageEvent } from "../usage-events/types";
import { shownDraft } from "./shown-draft";

type Card = PlanCreationCardModel;

export type EditableStep = Exclude<PlanCreationStep, "draft">;

export type PlanCreationInput =
  | { readonly key: "goal"; readonly value: PlanCreationInputGoal }
  | { readonly key: "week"; readonly value: PlanCreationWeek }
  | { readonly key: "limits"; readonly value: PlanCreationLimits }
  | { readonly key: "overrides"; readonly value: PlanCreationOverrides };

export interface LimitsEditor {
  readonly rules: readonly PlanCreationLimitRule[];
  readonly unmatched: readonly string[];
  readonly reading: boolean;
  readonly readFailed: boolean;
  readonly lastRead: string | null;
  readonly preview:
    | { readonly kind: "draft"; readonly draft: PlanCreationCardDraft }
    | { readonly kind: "no-workouts"; readonly explanation: string }
    | null;
}

export type FocusTarget = "step" | "discard" | "activate" | "activate-opener";

export interface ShownDraft {
  readonly creationId: string;
  readonly shown: string;
}

export interface PlanCreationScreen {
  readonly creationId: string | null;
  readonly editing: EditableStep | null;
  readonly limits: LimitsEditor | null;
  readonly confirm: "discard" | "activate" | null;
  readonly saving: boolean;
  readonly error: CatalogKey | null;
  readonly draftChanged: boolean;
  readonly ended: {
    readonly kind: "discarded" | "activated";
    readonly afterSeq: number | null;
  } | null;
  readonly buttonInView: boolean | null;
  readonly remembered: string | null;
  readonly focus: { readonly target: FocusTarget; readonly revision: number } | null;
}

const NOTHING_OPEN: PlanCreationScreen = {
  creationId: null,
  editing: null,
  limits: null,
  confirm: null,
  saving: false,
  error: null,
  draftChanged: false,
  ended: null,
  buttonInView: null,
  remembered: null,
  focus: null,
};

const KEY = "plan-creation";
const FAILED: CatalogKey = "coachChat.actionFailed";
const ANSWER_TRIES = 3;
const TRY_AGAIN_MS = 200;

type ActivateRefusal = Extract<
  RendererUsageEvent,
  { readonly name: "plan_activate_finished" }
>["properties"]["reason"];

type Command =
  | { readonly kind: "set"; readonly input: PlanCreationInput }
  | { readonly kind: "quick-change"; readonly change: PlanCreationQuickChange };

export interface PlanCreationReads {
  readonly creation: () => Card | null;
  readonly active: () => ChatPlan["active"] | undefined;
  readonly lastSeq: () => number | null;
  readonly actions: () => CoachChatActions | null;
  readonly readPlan: () => Promise<boolean>;
}

export interface PlanCreation {
  readonly screen: StoreApi<PlanCreationScreen>;
  follow(card: Card | null): void;
  set(input: PlanCreationInput): void;
  quickChange(change: PlanCreationQuickChange): void;
  edit(step: EditableStep | null): void;
  readLimits(text: string): void;
  removeLimit(index: number): void;
  confirmLimits(): void;
  openDiscard(): void;
  closeConfirm(): void;
  discard(): void;
  openActivate(): void;
  showDraft(): void;
  reportButton(inView: boolean | null, draft: ShownDraft | null): void;
  activate(): void;
  dispose(): void;
}

export function visibleStep(card: Card, editing: EditableStep | null): PlanCreationStep {
  return editing ?? card.step;
}

export function hasWorkouts(card: Card | null): boolean {
  return card?.draft?.weeks.some((week) => week.workouts.length > 0) === true;
}

type DraftField = Extract<
  RendererUsageEvent,
  { readonly name: "plan_draft_edited" }
>["properties"]["field"];

function rideDays(week: PlanCreationWeek): readonly number[] | null {
  return week.mode === "fixed" ? week.usableWeekdays : null;
}

function editedFields(
  card: Card,
  input: PlanCreationInput,
  editing: EditableStep | null,
): readonly DraftField[] {
  if (input.key === "goal" || input.key === "limits") return [input.key];
  const differ = (before: unknown, after: unknown): boolean =>
    JSON.stringify(before) !== JSON.stringify(after);
  if (input.key === "overrides") {
    return (["start", "ftp"] as const).filter((field) =>
      differ(card.overrides[field], input.value[field]),
    );
  }
  if (editing === "week") return ["week"];
  const before = card.week.value;
  const after = input.value;
  const fields: DraftField[] = [];
  if (before?.weeklyHoursLimit !== after.weeklyHoursLimit) fields.push("hours");
  if (before === null || differ(rideDays(before), rideDays(after))) fields.push("days");
  if (before?.longestWorkoutHours !== after.longestWorkoutHours) fields.push("longest");
  return fields;
}

function chosenGoal(goal: PlanCreationInputGoal): RendererUsageEvent {
  switch (goal.kind) {
    case "event-candidate":
      return { name: "plan_goal_chosen", properties: { kind: "event-from-calendar" } };
    case "event-manual":
      return { name: "plan_goal_chosen", properties: { kind: "event-typed" } };
    case "focus":
      return { name: "plan_goal_chosen", properties: { kind: "focus", focus: goal.focus } };
  }
}

function planCreationUsage(
  card: Card,
  command: Command,
  editing: EditableStep | null,
): readonly RendererUsageEvent[] {
  if (command.kind !== "set")
    return [{ name: "plan_quick_change_used", properties: { change: command.change } }];
  const { input } = command;
  const goal = input.key === "goal" ? [chosenGoal(input.value)] : [];
  if (card.step !== "draft") return goal;
  return [
    ...goal,
    ...editedFields(card, input, editing).map((field): RendererUsageEvent => ({
      name: "plan_draft_edited",
      properties: { field },
    })),
  ];
}

function rejectionCode(error: unknown): unknown {
  return error instanceof CoachRpcRemoteError &&
    error.data !== null &&
    typeof error.data === "object" &&
    "code" in error.data
    ? error.data.code
    : null;
}

export function draftUnseen(
  { remembered }: Pick<PlanCreationScreen, "remembered">,
  card: Card | null,
): boolean {
  return remembered !== null && shownDraft(card) !== remembered;
}

export function createPlanCreation(reads: PlanCreationReads): PlanCreation {
  const screen = createStore<PlanCreationScreen>(() => NOTHING_OPEN);
  const show = (change: Partial<PlanCreationScreen>): void => screen.setState(change);
  const now = (): PlanCreationScreen => screen.getState();
  let live = true;
  let shownOnScreen: { readonly card: Card; readonly done: (shown: boolean) => void } | null = null;
  let editorToken = 0;
  let previewToken = 0;
  let attempt: PlanCreationActivateRpcParams | null = null;
  let unconfirmed: PlanCreationActivateRpcParams | null = null;
  let confirming: string | null = null;
  let revision = 0;
  let followed = false;
  let lastRemembered: Pick<PlanCreationScreen, "creationId" | "remembered"> | null = null;
  let lastStep: PlanCreationStep | null = null;

  const focus = (target: FocusTarget): void => show({ focus: { target, revision: ++revision } });
  const busy = (): boolean => now().saving || reads.actions() === null;
  const ask = <T>(key: string, request: Parameters<CoachChatActions["ask"]>[1]) =>
    (reads.actions()?.ask(key, request) ?? Promise.resolve(null)) as Promise<T | null>;

  const record = (event: RendererUsageEvent): void => reads.actions()?.record(event);
  screen.subscribe((next, previous) => {
    const failed =
      (next.error !== null && previous.error === null) ||
      (next.limits?.readFailed === true && previous.limits?.readFailed !== true);
    if (failed) record({ name: "error_shown", properties: { where: "plan-creation.failed" } });
  });
  const planRead = async (): Promise<boolean> =>
    reads.active() !== undefined || ((await reads.readPlan()) && reads.active() !== undefined);

  const settle = (card: Card | null): void => {
    const waiting = shownOnScreen;
    if (waiting === null) return;
    const unread = reads.active() === undefined;
    const same = card?.creationId === waiting.card.creationId;
    if (!unread && same && card.version < waiting.card.version) return;
    shownOnScreen = null;
    waiting.done(!unread);
  };

  const preview = async (): Promise<void> => {
    const card = reads.creation();
    const editor = now().limits;
    if (card === null || editor === null) return;
    const token = ++previewToken;
    const result = await ask<Awaited<ReturnType<typeof previewCall>>>(`${KEY}:preview`, (client) =>
      previewCall(client, card, editor.rules),
    );
    const current = now().limits;
    if (!live || token !== previewToken || current === null) return;
    show({
      limits: {
        ...current,
        preview:
          result?.status === "previewed"
            ? { kind: "draft", draft: result.draft }
            : result?.status === "no-workouts"
              ? { kind: "no-workouts", explanation: result.explanation }
              : null,
      },
    });
  };

  const followEditor = (card: Card | null): void => {
    const shown = card === null ? null : visibleStep(card, now().editing);
    if (shown !== "limits") {
      if (now().limits !== null) show({ limits: null });
      previewToken += 1;
      return;
    }
    if (now().limits !== null || card === null) return;
    editorToken += 1;
    const rules = card.limits?.rules ?? [];
    show({
      limits: {
        rules,
        unmatched: [],
        reading: false,
        readFailed: false,
        lastRead: null,
        preview: null,
      },
    });
    void preview();
  };

  const follow = (card: Card | null): void => {
    const before = now();
    if (unconfirmed !== null && card?.creationId !== unconfirmed.creationId) void confirmLater();
    if (card?.creationId !== before.creationId) {
      attempt = null;
      settle(card);
      if (before.creationId !== null) lastRemembered = before;
      show({
        ...NOTHING_OPEN,
        creationId: card?.creationId ?? null,
        ended: card === null ? before.ended : null,
        remembered:
          card?.creationId === lastRemembered?.creationId
            ? (lastRemembered?.remembered ?? null)
            : null,
        focus: before.focus,
      });
      editorToken += 1;
      if (card !== null && followed) focus("step");
    } else if (card !== null) {
      settle(card);
      if (before.confirm === "activate" && !hasWorkouts(card)) show({ confirm: null });
      if (card.step !== lastStep) focus("step");
    }
    if (now().remembered === null) show({ remembered: shownDraft(card) });
    followed = true;
    lastStep = card?.step ?? null;
    followEditor(card);
  };

  const send = async (command: Command): Promise<void> => {
    const card = reads.creation();
    if (!live || card === null || busy() || now().confirm !== null) return;
    const { editing } = now();
    show({ saving: true, error: null });
    const result = await ask<Awaited<ReturnType<typeof setCall>>>(KEY, (client) =>
      setCall(client, card, command),
    );
    if (!live) return;
    if (result?.status === "set") {
      for (const event of planCreationUsage(card, command, editing)) record(event);
      show({ draftChanged: false });
      if (reads.active() === undefined) await reads.readPlan();
      if (!live) return;
      const shown = await new Promise<boolean>((done) => {
        shownOnScreen = { card: result.planCreation, done };
        settle(reads.creation());
      });
      if (!live) return;
      if (shown && command.kind === "set" && command.input.key === now().editing)
        show({ editing: null });
      show({ saving: false, error: shown ? null : FAILED });
      followEditor(reads.creation());
    } else {
      show({ saving: false, error: FAILED });
    }
  };

  const finish = (
    outcome: "activated" | "refused" | "unconfirmed",
    reason?: ActivateRefusal,
  ): void =>
    record({
      name: "plan_activate_finished",
      properties: reason === undefined ? { outcome } : { outcome, reason },
    });

  const refuse = (reason: NonNullable<ActivateRefusal>, error: CatalogKey): void => {
    show({ error });
    if (now().confirm === null) focus("activate");
    finish("refused", reason);
  };

  const answerOf = async (
    params: PlanCreationActivateRpcParams,
  ): Promise<ActivateAnswer | null> => {
    for (let tries = 1; ; tries += 1) {
      const result = await ask<ActivateAnswer>(KEY, (client) => activateCall(client, params));
      const known = result !== null && (result.status !== "refused" || result.code !== null);
      if (known) return result;
      if (!live || tries === ANSWER_TRIES) return null;
      await new Promise((done) => setTimeout(done, TRY_AGAIN_MS * tries));
    }
  };

  const refuseChangedDraft = (): void => {
    show({ confirm: null, draftChanged: true });
    focus("activate");
    finish("refused", "draft-changed");
  };

  const answered = (result: ActivateAnswer): void => {
    if (result.status === "activated") {
      attempt = null;
      show({ confirm: null, error: null, ended: { kind: "activated", afterSeq: reads.lastSeq() } });
      finish("activated");
    } else if (result.status === "draft-changed") {
      refuseChangedDraft();
    } else if (result.status === "refused" && result.code === "version-conflict") {
      attempt = null;
      show({ confirm: null });
      refuse("plan-changed", "coachChat.planCreation.feedback.planChanged");
    } else {
      if (result.status === "refused") attempt = null;
      show({ confirm: null });
      refuse("not-saved", "coachChat.planCreation.feedback.activationFailed");
    }
  };

  const confirmed = async (): Promise<"activated" | "not-activated" | "unknown"> => {
    const params = unconfirmed;
    if (params === null) return "not-activated";
    const result = await answerOf(params);
    if (!live || result === null) return "unknown";
    unconfirmed = null;
    if (result.status !== "activated") {
      show({ error: null });
      return "not-activated";
    }
    answered(result);
    return "activated";
  };

  const confirmLater = async (): Promise<void> => {
    if (now().saving) return;
    show({ saving: true });
    await confirmed();
    if (live) show({ saving: false });
  };

  const settledFrom = async (request: Promise<unknown>): Promise<void> => {
    show({ saving: true, error: null });
    await request;
    if (live) show({ saving: false });
  };

  return {
    screen,
    follow,
    set: (input) => void send({ kind: "set", input }),
    quickChange: (change) => void send({ kind: "quick-change", change }),
    edit(step) {
      const { confirm, limits } = now();
      if (busy() || reads.creation() === null || confirm !== null || limits?.reading === true)
        return;
      show({ editing: step, limits: null });
      followEditor(reads.creation());
      focus("step");
    },
    readLimits(text) {
      const editor = now().limits;
      if (editor === null || editor.reading || !/\S/u.test(text)) return;
      const token = editorToken;
      show({ limits: { ...editor, reading: true, readFailed: false, lastRead: text } });
      void ask<Awaited<ReturnType<typeof readCall>>>(`${KEY}:limits`, (client) =>
        readCall(client, text.trim()),
      ).then((result) => {
        const current = now().limits;
        if (!live || current === null || token !== editorToken) return;
        if (result?.status !== "read" || result.rules.length === 0) {
          show({ limits: { ...current, reading: false, readFailed: true } });
          return;
        }
        const added = result.rules.filter(
          (rule) => !current.rules.some((kept) => JSON.stringify(kept) === JSON.stringify(rule)),
        );
        const rules = [...current.rules, ...added];
        show({ limits: { ...current, rules, unmatched: result.unmatched, reading: false } });
        if (added.length > 0) void preview();
      });
    },
    removeLimit(index) {
      const editor = now().limits;
      if (editor?.rules[index] === undefined) return;
      show({ limits: { ...editor, rules: editor.rules.filter((_, at) => at !== index) } });
      void preview();
    },
    confirmLimits() {
      const editor = now().limits;
      if (editor === null || editor.reading) return;
      void send({ kind: "set", input: { key: "limits", value: { rules: [...editor.rules] } } });
    },
    openDiscard() {
      const { confirm, limits } = now();
      if (busy() || reads.creation() === null || confirm !== null || limits?.reading === true)
        return;
      show({ confirm: "discard", error: null });
    },
    closeConfirm() {
      const { confirm } = now();
      if (confirm === null || now().saving) return;
      show({ confirm: null, error: null });
      focus(confirm === "activate" ? "activate-opener" : confirm);
    },
    discard() {
      const card = reads.creation();
      if (card === null || now().confirm !== "discard" || now().saving) return;
      void settledFrom(
        ask<Awaited<ReturnType<typeof discardCall>>>(KEY, (client) =>
          discardCall(client, card),
        ).then((result) => {
          if (!live) return;
          if (result === null) return show({ error: FAILED });
          if (result.status === "discarded") {
            show({ confirm: null, ended: { kind: "discarded", afterSeq: reads.lastSeq() } });
            record({ name: "plan_creation_discarded", properties: { step: card.step } });
          } else {
            show({
              confirm: null,
              saving: false,
              error: result.reason === "no-unfinished-creation" ? null : FAILED,
            });
          }
        }),
      );
    },
    openActivate() {
      const { confirm, editing } = now();
      if (busy() || confirm !== null || editing !== null || !hasWorkouts(reads.creation())) return;
      record({ name: "plan_activate_pressed" });
      const pressed = shownDraft(reads.creation());
      if (now().buttonInView === false && draftUnseen(now(), reads.creation())) {
        return refuseChangedDraft();
      }
      if (reads.active() !== undefined && unconfirmed === null) {
        confirming = pressed;
        show({ confirm: "activate", error: null });
        return;
      }
      void (async () => {
        show({ saving: true, error: null });
        const earlier = await confirmed();
        const read = earlier === "not-activated" && (await planRead());
        if (!live) return;
        show({ saving: false });
        if (earlier === "activated") return;
        if (earlier === "unknown") {
          show({ error: "coachChat.planCreation.feedback.activationUncertain" });
          focus("activate");
          return finish("unconfirmed");
        }
        if (!read) return refuse("plan-unread", "coachChat.planCreation.feedback.planReadFailed");
        if (!hasWorkouts(reads.creation())) return;
        if (shownDraft(reads.creation()) !== pressed) return refuseChangedDraft();
        confirming = pressed;
        show({ confirm: "activate", error: null });
      })();
    },
    showDraft: () => focus("activate"),
    reportButton(inView, draft) {
      if (draft !== null && draft.creationId !== now().creationId) return;
      const seen = inView === true && draft !== null ? { remembered: draft.shown } : {};
      show({ buttonInView: inView, ...seen });
    },
    activate() {
      if (now().confirm !== "activate" || now().saving) return;
      void (async () => {
        show({ saving: true, error: null });
        const read = await planRead();
        if (!live) return;
        const card = reads.creation();
        const active = reads.active();
        const draft = card?.draft ?? null;
        if (!read || active === undefined) {
          show({ saving: false });
          return refuse("plan-unread", "coachChat.planCreation.feedback.planReadFailed");
        }
        if (card === null || draft === null) return show({ saving: false, confirm: null });
        if (shownDraft(card) !== confirming) {
          show({ saving: false });
          return refuseChangedDraft();
        }
        const incumbent =
          active === null ? null : { planId: active.planId, version: active.version };
        if (
          attempt?.creationId !== card.creationId ||
          attempt.expectedVersion !== card.version ||
          attempt.outputFingerprint !== draft.outputFingerprint ||
          JSON.stringify(attempt.incumbent) !== JSON.stringify(incumbent)
        ) {
          attempt = {
            commandId: crypto.randomUUID(),
            creationId: card.creationId,
            expectedVersion: card.version,
            incumbent,
            outputFingerprint: draft.outputFingerprint,
          };
        }
        const params = attempt;
        const result = await answerOf(params);
        if (!live) return;
        show({ saving: false });
        if (result === null) {
          unconfirmed = params;
          show({ confirm: null, error: "coachChat.planCreation.feedback.activationUncertain" });
          focus("activate");
          return finish("unconfirmed");
        }
        answered(result);
      })();
    },
    dispose() {
      live = false;
      settle(null);
    },
  };
}

type Client = Parameters<Parameters<CoachChatActions["ask"]>[1]>[0];

function commandFields(card: Card) {
  return {
    commandId: crypto.randomUUID(),
    creationId: card.creationId,
    expectedVersion: card.version,
  };
}

function setCall(client: Client, card: Card, command: Command) {
  return command.kind === "set"
    ? client.call("plan_creation.set", { ...commandFields(card), ...command.input })
    : client.call("plan_creation.quick_change", {
        ...commandFields(card),
        change: command.change,
      });
}

function previewCall(client: Client, card: Card, rules: readonly PlanCreationLimitRule[]) {
  return client.call("plan_creation.preview", {
    creationId: card.creationId,
    expectedVersion: card.version,
    limits: { rules: [...rules] },
  });
}

function readCall(client: Client, text: string) {
  return client.call("plan_creation.read_limits", { text });
}

function discardCall(client: Client, card: Card) {
  return client.call("plan_creation.discard", commandFields(card));
}

type ActivateAnswer = Awaited<ReturnType<typeof activateCall>>;

async function activateCall(client: Client, params: PlanCreationActivateRpcParams) {
  try {
    return await client.call("plan_creation.activate", params);
  } catch (error) {
    return { status: "refused", code: rejectionCode(error) } as const;
  }
}
