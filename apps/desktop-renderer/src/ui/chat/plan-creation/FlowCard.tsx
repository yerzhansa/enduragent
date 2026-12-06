import type { PlanCreationCardModel } from "@enduragent/coach-contract";
import type { ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { visiblePlanCreationStep } from "../../../chat/plan-creation-flow";
import { useEnduragentStore } from "../../../state/store";
import { Notice } from "../Notice";
import { DraftAnswers, DraftCard } from "./DraftCard";
import { GoalStep } from "./GoalStep";
import { LimitsDraftSummary, LimitsStep } from "./LimitsStep";
import { WeekStep, weekStepDetail } from "./WeekStep";
import { AnsweredRow, PlanCreationError, StepHeader } from "./parts";
import { usePlanCreationText, type PlanCreationText } from "./text";

const STEP_NUMBER = { goal: 1, week: 2, limits: 3 } as const;

function StepCard(props: {
  readonly model: PlanCreationCardModel;
  readonly step: "goal" | "week" | "limits";
  readonly text: PlanCreationText;
}): ReactElement {
  const { say, whole } = props.text;
  const actions = useEnduragentStore((state) => state.chatActions);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const editing = useEnduragentStore((state) => state.chat.planCreationEditing);
  const limits = useEnduragentStore((state) => state.chat.planCreationLimits);
  const disabled = busy || actions === null;
  const model = props.model;
  const number = STEP_NUMBER[props.step];
  const titleId = `plan-creation-step-${model.creationId}`;
  const prefix = say("chat.planCreation.stepPrefix", { step: whole(number) });
  const cancel =
    editing === null ? undefined : (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="text-brand"
        disabled={disabled}
        onClick={() => actions?.editPlanCreationStep(null)}
      >
        {model.step === "draft"
          ? say("chat.planCreation.backToDraft")
          : say("chat.planCreation.cancel")}
      </Button>
    );
  const week = model.week.value;
  return (
    <>
      <article
        aria-labelledby={titleId}
        className="rounded-card border border-line bg-surface"
        data-parity={`step.${props.step}`}
      >
        {number > 1 ? (
          <AnsweredRow
            parity="step.answered.goal"
            label={say("chat.planCreation.rows.goal")}
            value={props.text.goalSummary(model, true)}
            action={say("chat.planCreation.rows.changeGoal")}
            disabled={disabled}
            onChange={() => actions?.editPlanCreationStep("goal")}
          />
        ) : null}
        {number > 2 && week !== null ? (
          <AnsweredRow
            parity="step.answered.week"
            label={say("chat.planCreation.rows.week")}
            value={props.text.weekSummary(week)}
            action={say("chat.planCreation.rows.changeWeek")}
            disabled={disabled}
            onChange={() => actions?.editPlanCreationStep("week")}
          />
        ) : null}
        {props.step === "goal" ? (
          <>
            <div className="border-b border-line pb-1">
              <StepHeader
                number={number}
                titleId={titleId}
                prefix={prefix}
                title={say("chat.planCreation.goal.title")}
                action={cancel}
              />
            </div>
            <GoalStep
              key={`${model.creationId}:goal`}
              model={model}
              text={props.text}
              disabled={disabled}
              onSet={(value) => actions?.setPlanCreation({ key: "goal", value })}
            />
          </>
        ) : props.step === "week" ? (
          <>
            <StepHeader
              number={number}
              titleId={titleId}
              prefix={prefix}
              title={say("chat.planCreation.week.title")}
              detail={weekStepDetail(model, props.text)}
              action={cancel}
            />
            <WeekStep
              key={`${model.creationId}:week`}
              model={model}
              text={props.text}
              disabled={disabled}
              onSet={(value) => actions?.setPlanCreation({ key: "week", value })}
            />
          </>
        ) : (
          <>
            <StepHeader
              number={number}
              titleId={titleId}
              prefix={prefix}
              title={say("chat.planCreation.limits.title")}
              badge={say("chat.planCreation.limits.optional")}
              detail={say("chat.planCreation.limits.detail")}
              action={cancel}
            />
            <LimitsStep model={model} editor={limits} text={props.text} disabled={disabled} />
          </>
        )}
        <PlanCreationError />
      </article>
      {props.step === "limits" && limits !== null ? (
        <LimitsDraftSummary model={model} editor={limits} text={props.text} />
      ) : null}
    </>
  );
}

function PlanCreationFlow(props: { readonly model: PlanCreationCardModel }): ReactElement {
  const text = usePlanCreationText();
  const editing = useEnduragentStore((state) => state.chat.planCreationEditing);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const actions = useEnduragentStore((state) => state.chatActions);
  const step = visiblePlanCreationStep(props.model, editing);
  if (step !== "draft") return <StepCard model={props.model} step={step} text={text} />;
  const disabled = busy || actions === null;
  return (
    <>
      <DraftAnswers model={props.model} text={text} disabled={disabled} />
      <DraftCard model={props.model} text={text} disabled={disabled} />
    </>
  );
}

export function PlanCreationConversation(props: {
  readonly model: PlanCreationCardModel | null;
}): ReactElement | null {
  const text = usePlanCreationText();
  if (props.model === null) return null;
  return (
    <section
      className="grid min-w-0 gap-3"
      aria-label={text.say("chat.planCreation.title")}
      data-parity="plan-creation"
    >
      <Notice inPlanCreation />
      <PlanCreationFlow model={props.model} />
    </section>
  );
}
