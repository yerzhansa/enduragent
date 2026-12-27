import {
  chatPlan,
  withoutCalendarConfirms,
  type PlanCreationCardModel,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPlanCreation, visibleStep } from "../../../coach-chat/plan-creation";
import { shownDraft } from "../../../coach-chat/shown-draft";
import { useEnduragentStore } from "../../../state/store";
import { OwedCardLine } from "../cards/CardShell";
import { ActivateDialog, DiscardDialog } from "./confirm";
import { DraftAnswers, DraftCard } from "./DraftCard";
import { GoalStep } from "./GoalStep";
import { LimitsDraftSummary, LimitsStep } from "./LimitsStep";
import {
  ActivateReachContext,
  type ActivateReach,
  type RememberedDraft,
  AnswerRow,
  ENDED_LINE,
  PlanCreationContext,
  PlanCreationError,
  StepFooter,
  StepHeader,
  usePlanCreation,
  useScreen,
} from "./parts";
import { usePlanCreationText, type PlanCreationText } from "./text";
import { WeekStep, weekStepDetail } from "./WeekStep";

const STEP_NUMBER = { goal: 1, week: 2, limits: 3 } as const;

function StepCard(props: {
  readonly model: PlanCreationCardModel;
  readonly step: "goal" | "week" | "limits";
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement {
  const { say, whole } = props.text;
  const flow = usePlanCreation();
  const editing = useScreen((screen) => screen.editing);
  const limits = useScreen((screen) => screen.limits);
  const { model, disabled } = props;
  const number = STEP_NUMBER[props.step];
  const titleId = `plan-creation-step-${model.creationId}`;
  const prefix = say("coachChat.planCreation.stepPrefix", { step: whole(number) });
  const back =
    editing === null ? undefined : (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="text-brand"
        data-usage="plan-creation.step.back"
        disabled={disabled}
        onClick={() => flow.edit(null)}
      >
        {model.step === "draft"
          ? say("coachChat.planCreation.backToDraft")
          : say("coachChat.planCreation.cancel")}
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
          <AnswerRow
            parity="step.answered.goal"
            label={say("coachChat.planCreation.rows.goal")}
            value={props.text.goalSummary(model, true)}
            action={say("coachChat.planCreation.rows.changeGoal")}
            disabled={disabled}
            onChange={() => flow.edit("goal")}
          />
        ) : null}
        {number > 2 && week !== null ? (
          <AnswerRow
            parity="step.answered.week"
            label={say("coachChat.planCreation.rows.week")}
            value={props.text.weekSummary(week)}
            action={say("coachChat.planCreation.rows.changeWeek")}
            disabled={disabled}
            onChange={() => flow.edit("week")}
          />
        ) : null}
        {props.step === "goal" ? (
          <>
            <div className="border-b border-line pb-1">
              <StepHeader
                number={number}
                titleId={titleId}
                prefix={prefix}
                title={say("coachChat.planCreation.goal.title")}
                action={back}
              />
            </div>
            <GoalStep
              key={`${model.creationId}:goal`}
              model={model}
              text={props.text}
              disabled={disabled}
              onSet={(value) => flow.set({ key: "goal", value })}
            />
            <StepFooter />
          </>
        ) : props.step === "week" ? (
          <>
            <StepHeader
              number={number}
              titleId={titleId}
              prefix={prefix}
              title={say("coachChat.planCreation.week.title")}
              detail={weekStepDetail(model, props.text)}
              action={back}
            />
            <WeekStep
              key={`${model.creationId}:week`}
              model={model}
              text={props.text}
              disabled={disabled}
              onSet={(value) => flow.set({ key: "week", value })}
            />
          </>
        ) : (
          <>
            <StepHeader
              number={number}
              titleId={titleId}
              prefix={prefix}
              title={say("coachChat.planCreation.limits.title")}
              badge={say("coachChat.planCreation.limits.optional")}
              detail={say("coachChat.planCreation.limits.detail")}
              action={back}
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

function Flow(props: { readonly model: PlanCreationCardModel }): ReactElement {
  const text = usePlanCreationText();
  const editing = useScreen((screen) => screen.editing);
  const disabled = useScreen((screen) => screen.saving || screen.limits?.reading === true);
  const step = visibleStep(props.model, editing);
  return (
    <section
      className="grid min-w-0 gap-3"
      aria-label={text.say("coachChat.planCreation.title")}
      data-parity="plan-creation"
    >
      {step === "draft" ? (
        <>
          <DraftAnswers model={props.model} text={text} disabled={disabled} />
          <DraftCard model={props.model} text={text} disabled={disabled} />
        </>
      ) : (
        <StepCard model={props.model} step={step} text={text} disabled={disabled} />
      )}
    </section>
  );
}

function Ended(): ReactElement | null {
  const { say } = usePhrasebook();
  const ended = useScreen((screen) => screen.ended);
  const lastSeq = useEnduragentStore((state) => state.coachChat.state?.items.at(-1)?.seq ?? null);
  if (ended === null || ended.afterSeq !== lastSeq) return null;
  return (
    <OwedCardLine
      card="plan-creation"
      lineKey={ENDED_LINE}
      tone={ended.kind === "activated" ? "success" : "neutral"}
    >
      {say(
        ended.kind === "activated"
          ? "coachChat.planCreation.feedback.activated"
          : "coachChat.planCreation.discarded",
      )}
    </OwedCardLine>
  );
}

async function readPlanIntoChat(): Promise<boolean> {
  const { coachChatActions, showCoachChat } = useEnduragentStore.getState();
  const list =
    (await coachChatActions?.ask("plan-creation:plan", (client) => client.call("plan.list", {}))) ??
    null;
  const state = useEnduragentStore.getState().coachChat.state;
  if (list === null || state === null) return false;
  showCoachChat({
    state: {
      ...state,
      plan: chatPlan(withoutCalendarConfirms(list)),
      unread: state.unread.filter((part) => part !== "plan"),
    },
  });
  return true;
}

export function PlanCreationProvider(props: { readonly children: ReactNode }): ReactElement {
  const model = useEnduragentStore((state) => state.coachChat.state?.plan?.creation ?? null);
  const [flow] = useState(() =>
    createPlanCreation({
      creation: () => useEnduragentStore.getState().coachChat.state?.plan?.creation ?? null,
      active: () => {
        const state = useEnduragentStore.getState().coachChat.state;
        return state === null || state.plan === null || state.unread.includes("plan")
          ? undefined
          : state.plan.active;
      },
      lastSeq: () => useEnduragentStore.getState().coachChat.state?.items.at(-1)?.seq ?? null,
      actions: () => useEnduragentStore.getState().coachChatActions,
      readPlan: readPlanIntoChat,
    }),
  );
  const planUnread = useEnduragentStore(
    (state) => state.coachChat.state?.unread.includes("plan") === true,
  );
  const [inView, setInView] = useState<boolean | null>(null);
  const [remembered, setRemembered] = useState<RememberedDraft | null>(null);
  const opener = useRef<HTMLElement>(null);
  const report = useCallback<ActivateReach["report"]>((shown, draft) => {
    setInView(shown);
    if (shown !== true || draft === null) return;
    setRemembered((last) =>
      last?.creationId === draft.creationId && last.shown === draft.shown ? last : draft,
    );
  }, []);
  const reach = useMemo(
    () => ({ inView, remembered, report, opener }),
    [inView, remembered, report],
  );
  const loaded = useEnduragentStore((state) => state.coachChat.state !== null);
  useEffect(() => {
    if (loaded) flow.follow(model);
  }, [flow, loaded, model, planUnread]);
  useEffect(() => {
    const shown = shownDraft(model);
    if (model === null || shown === null) return;
    const { creationId } = model;
    setRemembered((last) => (last?.creationId === creationId ? last : { creationId, shown }));
  }, [model]);
  useEffect(() => () => flow.dispose(), [flow]);
  return (
    <PlanCreationContext value={flow}>
      <ActivateReachContext value={reach}>{props.children}</ActivateReachContext>
    </PlanCreationContext>
  );
}

function Card(): ReactElement {
  const model = useEnduragentStore((state) => state.coachChat.state?.plan?.creation ?? null);
  return (
    <>
      {model === null ? <Ended /> : <Flow model={model} />}
      <DiscardDialog />
      <ActivateDialog />
    </>
  );
}

export function FlowCard(): ReactElement {
  const provided = useContext(PlanCreationContext) !== null;
  return provided ? (
    <Card />
  ) : (
    <PlanCreationProvider>
      <Card />
    </PlanCreationProvider>
  );
}
