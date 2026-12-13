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

/** The window's half of Plan creation: what is open on screen. The card itself comes from the feed. */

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
  readonly preview:
    | { readonly kind: "draft"; readonly draft: PlanCreationCardDraft }
    | { readonly kind: "no-workouts"; readonly explanation: string }
    | null;
}

export type FocusTarget = "step" | "discard" | "activate";

export interface PlanCreationScreen {
  readonly creationId: string | null;
  readonly editing: EditableStep | null;
  readonly limits: LimitsEditor | null;
  readonly confirm: "discard" | "activate" | null;
  readonly saving: boolean;
  readonly error: CatalogKey | null;
  readonly draftChanged: boolean;
  /** The one line that stays after the card goes, until the conversation moves on. */
  readonly ended: {
    readonly kind: "discarded" | "activated";
    readonly afterSeq: number | null;
  } | null;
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
  focus: null,
};

const KEY = "plan-creation";
const FAILED: CatalogKey = "coachChat.actionFailed";

type Command =
  | { readonly kind: "set"; readonly input: PlanCreationInput }
  | { readonly kind: "quick-change"; readonly change: PlanCreationQuickChange };

export interface PlanCreationReads {
  readonly creation: () => Card | null;
  /** `undefined` while the Plan could not be read. */
  readonly active: () => ChatPlan["active"] | undefined;
  readonly lastSeq: () => number | null;
  readonly actions: () => CoachChatActions | null;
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
  activate(): void;
  dispose(): void;
}

export function visibleStep(card: Card, editing: EditableStep | null): PlanCreationStep {
  return editing ?? card.step;
}

export function hasWorkouts(card: Card | null): boolean {
  return card?.draft?.weeks.some((week) => week.workouts.length > 0) === true;
}

function rejectionCode(error: unknown): unknown {
  return error instanceof CoachRpcRemoteError &&
    error.data !== null &&
    typeof error.data === "object" &&
    "code" in error.data
    ? error.data.code
    : null;
}

export function createPlanCreation(reads: PlanCreationReads): PlanCreation {
  const screen = createStore<PlanCreationScreen>(() => NOTHING_OPEN);
  const show = (change: Partial<PlanCreationScreen>): void => screen.setState(change);
  const now = (): PlanCreationScreen => screen.getState();
  let live = true;
  let shownOnScreen: { readonly card: Card; readonly done: () => void } | null = null;
  let editorToken = 0;
  let previewToken = 0;
  let attempt: PlanCreationActivateRpcParams | null = null;
  let revision = 0;
  let followed = false;
  let lastStep: PlanCreationStep | null = null;

  const focus = (target: FocusTarget): void => show({ focus: { target, revision: ++revision } });
  const busy = (): boolean => now().saving || reads.actions() === null;
  const ask = <T>(key: string, request: Parameters<CoachChatActions["ask"]>[1]) =>
    (reads.actions()?.ask(key, request) ?? Promise.resolve(null)) as Promise<T | null>;

  const settle = (card: Card | null): void => {
    const waiting = shownOnScreen;
    if (waiting === null) return;
    const same = card?.creationId === waiting.card.creationId;
    if (same && card.version < waiting.card.version) return;
    shownOnScreen = null;
    waiting.done();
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
    show({ limits: { rules, unmatched: [], reading: false, readFailed: false, preview: null } });
    void preview();
  };

  const follow = (card: Card | null): void => {
    const before = now();
    if (card?.creationId !== before.creationId) {
      attempt = null;
      settle(card);
      show({
        ...NOTHING_OPEN,
        creationId: card?.creationId ?? null,
        ended: card === null ? before.ended : null,
        focus: before.focus,
      });
      editorToken += 1;
      if (card !== null && followed) focus("step");
    } else if (card !== null) {
      settle(card);
      if (before.confirm === "activate" && !hasWorkouts(card)) show({ confirm: null });
      if (card.step !== lastStep) focus("step");
    }
    followed = true;
    lastStep = card?.step ?? null;
    followEditor(card);
  };

  /** One answer at a time, sent against the card on the screen. The next waits until the feed shows its result. */
  const send = async (command: Command): Promise<void> => {
    const card = reads.creation();
    if (!live || card === null || busy() || now().confirm !== null) return;
    show({ saving: true, error: null });
    const result = await ask<Awaited<ReturnType<typeof setCall>>>(KEY, (client) =>
      setCall(client, card, command),
    );
    if (!live) return;
    if (result?.status === "set") {
      show({ draftChanged: false });
      await new Promise<void>((done) => {
        shownOnScreen = { card: result.planCreation, done };
        settle(reads.creation());
      });
      if (!live) return;
      if (command.kind === "set" && command.input.key === now().editing) show({ editing: null });
      show({ saving: false });
      followEditor(reads.creation());
    } else {
      show({ saving: false, error: FAILED });
    }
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
      show({ limits: { ...editor, reading: true, readFailed: false } });
      void ask<Awaited<ReturnType<typeof readCall>>>(`${KEY}:limits`, (client) =>
        readCall(client, text.trim()),
      ).then((result) => {
        const current = now().limits;
        if (!live || current === null || token !== editorToken) return;
        if (result?.status !== "read") {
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
      focus(confirm);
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
          } else {
            show({
              confirm: null,
              error: result.reason === "no-unfinished-creation" ? null : FAILED,
            });
          }
        }),
      );
    },
    openActivate() {
      const card = reads.creation();
      const { confirm, editing } = now();
      if (busy() || confirm !== null || editing !== null || !hasWorkouts(card)) return;
      if (reads.active() === undefined) {
        show({ error: "coachChat.planCreation.feedback.planReadFailed" });
        return;
      }
      show({ confirm: "activate", error: null });
    },
    activate() {
      const card = reads.creation();
      const active = reads.active();
      const draft = card?.draft ?? null;
      if (card === null || draft === null || now().confirm !== "activate" || now().saving) return;
      if (active === undefined) {
        show({ error: "coachChat.planCreation.feedback.readLibrary" });
        return;
      }
      const incumbent = active === null ? null : { planId: active.planId, version: active.version };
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
      void settledFrom(
        ask<Awaited<ReturnType<typeof activateCall>>>(KEY, (client) =>
          activateCall(client, params),
        ).then((result) => {
          if (!live) return;
          show({ confirm: null });
          if (result?.status === "activated") {
            attempt = null;
            show({ ended: { kind: "activated", afterSeq: reads.lastSeq() } });
          } else if (result?.status === "draft-changed") {
            show({ draftChanged: true });
            focus("activate");
          } else if (result?.status === "rejected") {
            show({ error: "coachChat.planCreation.feedback.activationFailed" });
          } else {
            const code = result?.status === "refused" ? result.code : null;
            if (code !== null) attempt = null;
            show({
              error:
                code === "version-conflict"
                  ? "coachChat.planCreation.feedback.planChanged"
                  : code === "not-ready" || code === "command-conflict"
                    ? "coachChat.planCreation.feedback.activationFailed"
                    : "coachChat.planCreation.feedback.activationUncertain",
            });
          }
        }),
      );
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

async function activateCall(client: Client, params: PlanCreationActivateRpcParams) {
  try {
    return await client.call("plan_creation.activate", params);
  } catch (error) {
    return { status: "refused", code: rejectionCode(error) } as const;
  }
}
