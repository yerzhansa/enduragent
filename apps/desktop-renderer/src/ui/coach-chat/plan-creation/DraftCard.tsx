import {
  type PlanCreationCardDraft,
  type PlanCreationCardModel,
  type PlanCreationQuickChange,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { useContext, useRef, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { hasWorkouts, type EditableStep } from "../../../coach-chat/plan-creation";
import { shownDraft } from "../../../coach-chat/shown-draft";
import { DraftChips } from "./DraftChips";
import { DraftWeeks } from "./DraftWeeks";
import { basePlanNote, builtFromIntervals, draftTitle, draftTotals } from "./draft-text";
import { limitText } from "./limit-text";
import {
  ActivateOpenerContext,
  AnswerRow,
  PlanCreationError,
  SectionLabel,
  StepFooter,
  useBringActivate,
  useFocusBackOnOpener,
  usePlanCreation,
  useReportInView,
  useScreen,
} from "./parts";
import type { PlanCreationText } from "./text";

const QUICK_CHANGE_LABELS: Readonly<Record<PlanCreationQuickChange, CatalogKey>> = {
  "one-less-hard-day": "coachChat.planCreation.quick.oneLessHardDay",
  "longer-weekend-ride": "coachChat.planCreation.quick.longerWeekendRide",
  "start-a-week-later": "coachChat.planCreation.quick.startAWeekLater",
};

export function DraftAnswers(props: {
  readonly model: PlanCreationCardModel;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say } = props.text;
  const flow = usePlanCreation();
  const edit = (step: EditableStep): void => flow.edit(step);
  const rules = props.model.limits?.rules ?? [];
  const week = props.model.week.value;
  return (
    <article
      aria-label={say("coachChat.planCreation.draft.answers")}
      className="rounded-card border border-line bg-surface"
      data-parity="draft.answers"
    >
      <AnswerRow
        inDraft
        parity="draft.answer.goal"
        label={say("coachChat.planCreation.rows.goal")}
        value={props.text.goalSummary(props.model, false)}
        action={say("coachChat.planCreation.rows.change")}
        disabled={props.disabled}
        onChange={() => edit("goal")}
      />
      {week === null ? null : (
        <AnswerRow
          inDraft
          parity="draft.answer.week"
          label={say("coachChat.planCreation.rows.week")}
          value={props.text.weekSummary(week)}
          action={say("coachChat.planCreation.rows.change")}
          disabled={props.disabled}
          onChange={() => edit("week")}
        />
      )}
      <AnswerRow
        inDraft
        parity="draft.answer.limits"
        label={say("coachChat.planCreation.rows.limits")}
        value={
          rules.length === 0
            ? say("coachChat.planCreation.rows.none")
            : props.text.calendar.list(rules.map((rule) => limitText(props.text, rule)))
        }
        action={
          rules.length === 0
            ? say("coachChat.planCreation.rows.add")
            : say("coachChat.planCreation.rows.change")
        }
        disabled={props.disabled}
        onChange={() => edit("limits")}
      />
    </article>
  );
}

function DraftFooter(props: {
  readonly model: PlanCreationCardModel;
  readonly draft: PlanCreationCardDraft | null;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say } = props.text;
  const flow = usePlanCreation();
  const activate = useRef<HTMLButtonElement>(null);
  const opener = useContext(ActivateOpenerContext);
  useBringActivate(activate);
  useFocusBackOnOpener(activate);
  const reportInView = useReportInView(activate, props.model.creationId, shownDraft(props.model));
  return (
    <StepFooter
      parity="draft.footer"
      note={
        props.draft === null
          ? null
          : props.model.calendarWindow === null
            ? say("coachChat.planCreation.syncWait", { service: "intervals.icu" })
            : say(
                props.draft.mode === "flexible"
                  ? "coachChat.planCreation.untilApprove"
                  : "coachChat.planCreation.draft.footer",
              )
      }
    >
      {props.draft === null ? null : (
        <Button
          ref={activate}
          type="button"
          aria-haspopup="dialog"
          data-opens-confirm="activate"
          className="scroll-mb-18"
          data-usage="plan-creation.activate"
          disabled={props.disabled || !hasWorkouts(props.model)}
          onClick={(event) => {
            if (opener !== null) opener.current = event.currentTarget;
            reportInView();
            flow.openActivate();
          }}
        >
          {say("coachChat.planCreation.activate")}
        </Button>
      )}
    </StepFooter>
  );
}

export function DraftCard(props: {
  readonly model: PlanCreationCardModel;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say } = props.text;
  const flow = usePlanCreation();
  const draftChanged = useScreen((screen) => screen.draftChanged);
  const draft = props.model.draft;
  const baseNote = draft === null ? null : basePlanNote(props.text, draft);
  const problem = props.model.draftProblem;
  const titleId = `plan-creation-draft-${props.model.creationId}`;
  return (
    <article
      aria-labelledby={titleId}
      className="rounded-card border border-line bg-surface"
      data-parity="draft.card"
    >
      <div className="px-4 pt-4 pb-3">
        <div className="flex items-center gap-2">
          <SectionLabel>{say("coachChat.planCreation.draft.eyebrow")}</SectionLabel>
          <span className="flex-1" />
          <span className="h-6 rounded-full bg-sunk px-2 text-xs leading-6 text-ink-2">
            {say("coachChat.planCreation.draft.notActive")}
          </span>
        </div>
        <h3
          id={titleId}
          tabIndex={-1}
          className="mt-1 mb-0 rounded-chip text-lg leading-7 font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {draft === null
            ? say("coachChat.planCreation.draft.noWorkoutsTitle")
            : draftTitle(props.text, props.model, draft)}
        </h3>
        {baseNote === null ? null : (
          <p className="mt-1 mb-1 text-sm leading-5 [overflow-wrap:anywhere] text-ink">
            {baseNote}
          </p>
        )}
        <p className="mt-0.5 mb-0 text-xs leading-4 text-ink-2">
          {draft === null
            ? problem === null
              ? null
              : props.text.explain(problem.explanation)
            : builtFromIntervals(props.model)
              ? `${draftTotals(props.text, draft)} ${say("coachChat.planCreation.draft.builtFromIntervals")}`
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
                {say("coachChat.planCreation.quick.title")}
              </span>
              {props.model.quickChanges.map((change) => (
                <button
                  key={change}
                  type="button"
                  disabled={props.disabled}
                  data-usage="plan-creation.quick-change"
                  onClick={() => flow.quickChange(change)}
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
          {say("coachChat.planCreation.draft.changed")}
        </p>
      ) : null}
      <PlanCreationError />
      <DraftFooter model={props.model} draft={draft} text={props.text} disabled={props.disabled} />
    </article>
  );
}
