import {
  type PlanCreationCardDraft,
  type PlanCreationCardModel,
  type PlanCreationQuickChange,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { useEffect, useRef, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import type { PlanCreationEditableStep } from "../../../chat/plan-creation-flow";
import { useEnduragentStore } from "../../../state/store";
import { DraftChips } from "./DraftChips";
import { DraftWeeks } from "./DraftWeeks";
import { builtFromIntervals, draftTitle, draftTotals } from "./draft-text";
import { limitText } from "./limit-text";
import { PlanCreationError, SectionLabel } from "./parts";
import type { PlanCreationText } from "./text";

const QUICK_CHANGE_LABELS: Readonly<Record<PlanCreationQuickChange, CatalogKey>> = {
  "one-less-hard-day": "chat.planCreation.quick.oneLessHardDay",
  "longer-weekend-ride": "chat.planCreation.quick.longerWeekendRide",
  "start-a-week-later": "chat.planCreation.quick.startAWeekLater",
};

function AnswerRow(props: {
  readonly label: string;
  readonly value: string;
  readonly action: string;
  readonly onAction: () => void;
  readonly disabled: boolean;
  readonly last?: boolean;
  readonly parity: string;
}): ReactElement {
  return (
    <div
      className={`flex items-center gap-3 px-4 py-2 ${props.last === true ? "" : "border-b border-line"}`}
      data-parity={props.parity}
    >
      <span className="w-16 shrink-0 text-xs leading-4 text-ink-2">{props.label}</span>
      <span className="min-w-0 flex-1 text-sm leading-5 font-medium [overflow-wrap:anywhere]">
        {props.value}
      </span>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="text-brand"
        disabled={props.disabled}
        onClick={props.onAction}
      >
        {props.action}
      </Button>
    </div>
  );
}

export function DraftAnswers(props: {
  readonly model: PlanCreationCardModel;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say } = props.text;
  const actions = useEnduragentStore((state) => state.chatActions);
  const edit = (step: PlanCreationEditableStep): void => actions?.editPlanCreationStep(step);
  const rules = props.model.limits?.rules ?? [];
  const week = props.model.week.value;
  return (
    <article
      aria-label={say("chat.planCreation.draft.answers")}
      className="rounded-card border border-line bg-surface"
      data-parity="draft.answers"
    >
      <AnswerRow
        parity="draft.answer.goal"
        label={say("chat.planCreation.rows.goal")}
        value={props.text.goalSummary(props.model, false)}
        action={say("chat.planCreation.rows.change")}
        disabled={props.disabled}
        onAction={() => edit("goal")}
      />
      {week === null ? null : (
        <AnswerRow
          parity="draft.answer.week"
          label={say("chat.planCreation.rows.week")}
          value={props.text.weekSummary(week)}
          action={say("chat.planCreation.rows.change")}
          disabled={props.disabled}
          onAction={() => edit("week")}
        />
      )}
      <AnswerRow
        parity="draft.answer.limits"
        last
        label={say("chat.planCreation.rows.limits")}
        value={
          rules.length === 0
            ? say("chat.planCreation.rows.none")
            : props.text.calendar.list(rules.map((rule) => limitText(props.text, rule)))
        }
        action={
          rules.length === 0
            ? say("chat.planCreation.rows.add")
            : say("chat.planCreation.rows.change")
        }
        disabled={props.disabled}
        onAction={() => edit("limits")}
      />
    </article>
  );
}

function DraftFooter(props: {
  readonly model: PlanCreationCardModel;
  readonly draft: PlanCreationCardDraft | null;
  readonly text: PlanCreationText;
}): ReactElement {
  const { say } = props.text;
  const actions = useEnduragentStore((state) => state.chatActions);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const focusRequest = useEnduragentStore((state) => state.chat.planCreationFocusRequest);
  const activate = useRef<HTMLButtonElement>(null);
  const discard = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusRequest?.target === "activate") queueMicrotask(() => activate.current?.focus());
    if (focusRequest?.target === "discard") queueMicrotask(() => discard.current?.focus());
  }, [focusRequest?.revision, focusRequest?.target]);
  const workouts = props.draft?.weeks.some((week) => week.workouts.length > 0) === true;
  return (
    <div
      className="flex flex-wrap items-center gap-3 border-t border-line px-4 pt-3 pb-4"
      data-parity="draft.footer"
      data-pending-navigation-source={`plan-creation:${props.model.creationId}`}
    >
      <span className="min-w-0 flex-1 text-xs leading-4 text-ink-2">
        {props.draft === null
          ? null
          : props.model.calendarWindow === null
            ? say("chat.planCreation.syncWait", { service: "intervals.icu" })
            : say("chat.planCreation.draft.footer")}
      </span>
      <Button
        ref={discard}
        type="button"
        variant="outline"
        className="border-line-2 bg-surface"
        aria-haspopup="dialog"
        data-plan-creation-discard={props.model.creationId}
        disabled={busy || actions === null}
        onClick={() => actions?.openPlanCreationDiscard()}
      >
        {say("chat.planCreation.discard")}
      </Button>
      {props.draft === null ? null : (
        <Button
          ref={activate}
          type="button"
          aria-haspopup="dialog"
          disabled={busy || actions === null || !workouts}
          onClick={() => actions?.openPlanCreationActivate()}
        >
          {say("chat.planCreation.activate")}
        </Button>
      )}
    </div>
  );
}

export function DraftCard(props: {
  readonly model: PlanCreationCardModel;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say } = props.text;
  const actions = useEnduragentStore((state) => state.chatActions);
  const draftChanged = useEnduragentStore((state) => state.chat.planCreationDraftChanged);
  const draft = props.model.draft;
  const problem = props.model.draftProblem;
  const key = `plan-creation:${props.model.creationId}`;
  const titleId = `plan-creation-draft-${props.model.creationId}`;
  return (
    <article
      aria-labelledby={titleId}
      className="rounded-card border border-line bg-surface"
      data-parity="draft.card"
      data-pending-navigation-card={key}
    >
      <div className="px-4 pt-4 pb-3">
        <div className="flex items-center gap-2">
          <SectionLabel>{say("chat.planCreation.draft.eyebrow")}</SectionLabel>
          <span className="flex-1" />
          <span className="h-6 rounded-full bg-sunk px-2 text-xs leading-6 text-ink-2">
            {say("chat.planCreation.draft.notActive")}
          </span>
        </div>
        <h2
          id={titleId}
          tabIndex={-1}
          data-pending-navigation-heading={key}
          className="mt-1 mb-0 text-lg leading-7 font-semibold outline-none"
        >
          {draft === null
            ? say("chat.planCreation.draft.noWorkoutsTitle")
            : draftTitle(props.text, props.model, draft)}
        </h2>
        <p className="mt-0.5 mb-0 text-xs leading-4 text-ink-2">
          {draft === null
            ? problem === null
              ? null
              : props.text.explain(problem.explanation)
            : builtFromIntervals(props.model)
              ? `${draftTotals(props.text, draft)} ${say("chat.planCreation.draft.builtFromIntervals")}`
              : draftTotals(props.text, draft)}
        </p>
      </div>
      {draft === null ? null : (
        <>
          <DraftChips
            model={props.model}
            draft={draft}
            text={props.text}
            disabled={props.disabled}
          />
          <DraftWeeks draft={draft} text={props.text} />
          {props.model.quickChanges.length === 0 ? null : (
            <div
              className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3"
              data-parity="draft.quick-changes"
            >
              <span className="mr-1 text-xs leading-4 text-ink-2">
                {say("chat.planCreation.quick.title")}
              </span>
              {props.model.quickChanges.map((change) => (
                <button
                  key={change}
                  type="button"
                  disabled={props.disabled || actions === null}
                  onClick={() => actions?.quickChangePlanCreation(change)}
                  className="h-7 rounded-full border border-line-2 bg-surface px-2.5 text-xs leading-4 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:text-ink-3"
                >
                  {say(QUICK_CHANGE_LABELS[change])}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {draftChanged ? (
        <p
          role="status"
          className="m-0 border-t border-line px-4 py-3 text-xs leading-4 font-medium text-ink"
          data-parity="draft.changed"
        >
          {say("chat.planCreation.draft.changed")}
        </p>
      ) : null}
      <PlanCreationError />
      <DraftFooter model={props.model} draft={draft} text={props.text} />
    </article>
  );
}
