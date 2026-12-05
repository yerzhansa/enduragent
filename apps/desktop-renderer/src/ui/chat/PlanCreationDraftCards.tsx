import { chatFeedbackMessage } from "./copy";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { workoutSummary } from "./workout-summary";
import { useChatDate } from "./use-chat-date";
import type {
  PlanCreationAnswerSummary,
  PlanCreationCardModel,
  PlanCreationDraft,
  PlanCreationCommitmentRule,
} from "@enduragent/coach-contract";
import { useEffect, useRef, type ReactElement, type ReactNode, type Ref } from "react";
import { Button } from "@enduragent/ui";
import { Fact, PlanCard } from "./plan-card";
import { useEnduragentStore } from "../../state/store";

const spanLabels: Record<PlanCreationDraft["spanKind"], CatalogKey> = {
  "Short block": "chat.planCreation.spanKind.shortBlock",
  "Event preparation": "chat.planCreation.spanKind.eventPreparation",
  "Base Plan": "chat.planCreation.spanKind.basePlan",
  "Fitness Plan": "chat.planCreation.spanKind.fitnessPlan",
};

const answerLabels: ReadonlyArray<readonly [PlanCreationAnswerSummary["answerKey"], CatalogKey]> = [
  ["goal", "chat.planCreation.goalLabel"],
  ["plan-length", "chat.planCreation.lengthLabel"],
  ["schedule-mode", "chat.planCreation.modeLabel"],
  ["availability", "chat.planCreation.availabilityLabel"],
  ["start-timing", "chat.planCreation.startLabel"],
  ["commitments", "chat.planCreation.commitmentsLabelShort"],
  ["baseline", "chat.planCreation.baselineLabel"],
  ["success", "chat.planCreation.successLabelShort"],
  ["restriction", "chat.planCreation.restrictionLabel"],
  ["ftp", "chat.planCreation.ftpLabel"],
];

function AnswerFacts(props: {
  readonly summaries: readonly PlanCreationAnswerSummary[];
  readonly current?: boolean;
  readonly omitGoal?: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  return (
    <>
      {answerLabels.map(([key, label]) => {
        const summary = props.summaries.find((answer) => answer.answerKey === key);
        if (summary === undefined || (props.omitGoal && key === "goal")) return null;
        const source = props.current
          ? say("chat.planCreation.currentAnswer")
          : summary.source.kind === "athlete"
            ? say("chat.planCreation.yourAnswer")
            : summary.source.label;
        return (
          <Fact
            key={key}
            label={say("chat.planCreation.answerSource", { title: say(label), source })}
          >
            {summary.detail}
          </Fact>
        );
      })}
    </>
  );
}

export function resolvedAnswerSummaries(
  summaries: readonly PlanCreationAnswerSummary[],
): PlanCreationAnswerSummary[] {
  return summaries.filter(
    ({ answer }) =>
      answer.kind !== "commitments" ||
      answer.commitments.kind !== "interpreted" ||
      answer.commitments.status === "confirmed",
  );
}

function guidanceLine(
  { say, format }: ReturnType<typeof usePhrasebook>,
  draft: PlanCreationDraft,
  ftpWatts: number | null | undefined,
): string {
  const workouts = draft.weeks.flatMap((week) => week.workouts);
  if (!workouts.some((workout) => workout.content !== undefined))
    return say("chat.planCreation.guidance");
  const answer = draft.answeredSummaries.find((summary) => summary.answerKey === "ftp")?.answer;
  const chosen = answer?.kind === "ftp" ? answer.ftp : null;
  if (ftpWatts != null || chosen?.kind === "intervals-ftp")
    return say("chat.planCreation.guidanceFtp");
  if (chosen?.kind === "eftp" || chosen?.kind === "typed")
    return say("chat.planCreation.guidanceChosenFtp", {
      watts: format.number(chosen.watts, { useGrouping: false }),
    });
  return say(
    chosen?.kind === "test-first" && workouts.some((workout) => workout.kind === "ftp-test")
      ? "chat.planCreation.guidanceFtpTest"
      : "chat.planCreation.guidanceByFeel",
  );
}

function ReviewCard(props: {
  readonly eyebrow?: string;
  readonly title: string;
  readonly status?: string;
  readonly summary?: string;
  readonly summaryId?: string;
  readonly "aria-label"?: string;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly headingTabIndex?: number;
  readonly pendingNavigationKey?: string;
  readonly children: ReactNode;
}): ReactElement {
  return <PlanCard {...props} aria-label={props["aria-label"] ?? props.title} />;
}

export function PlanCreationDraftCards(props: {
  readonly model: PlanCreationCardModel;
  readonly draft: PlanCreationDraft;
  readonly onEditAnswers: () => void;
}): ReactElement {
  const phrasebook = usePhrasebook();
  const { say, format } = phrasebook;
  const formatDate = useChatDate();
  const actions = useEnduragentStore((state) => state.chatActions);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const error = useEnduragentStore((state) => state.chat.planCreationError);
  const errorMessage = error === null ? null : chatFeedbackMessage(error);
  const confirmationOpen = useEnduragentStore(
    (state) =>
      state.chat.planCreationActivateConfirmationOpen ||
      state.chat.planCreationDiscardConfirmationOpen,
  );
  const editingKey = useEnduragentStore((state) => state.chat.planCreationEditingKey);
  const focusRequest = useEnduragentStore((state) => state.chat.planCreationFocusRequest);
  const discardButton = useRef<HTMLButtonElement>(null);
  const activateButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusRequest?.target === "discard") queueMicrotask(() => discardButton.current?.focus());
    if (focusRequest?.target === "activate") queueMicrotask(() => activateButton.current?.focus());
    if (focusRequest?.target === "edit") queueMicrotask(() => editButton.current?.focus());
  }, [focusRequest?.revision, focusRequest?.target]);
  const draft = props.draft;
  const stale = props.model.draftStale;
  const pending = props.model.pendingCommitment !== null || props.model.pendingCheck !== null;
  const pendingNavigationKey = `plan-creation:${props.model.creationId}`;
  const workouts = draft.weeks.flatMap((week) => week.workouts);
  const goal = draft.answeredSummaries.find((answer) => answer.answerKey === "goal");
  const title =
    draft.goal.kind === "event"
      ? draft.goal.name
      : ((draft.goal.kind === "fitness" ? draft.goal.outcome : undefined) ??
        say("chat.planCreation.improveFitness"));
  return (
    <section className="grid min-w-0 gap-4" aria-label={say("chat.planCreation.draftReview")}>
      {stale ? (
        <ReviewCard title={say("chat.planCreation.changedAnswers")}>
          <div
            role="table"
            className="border-t border-line"
            aria-label={say("chat.planCreation.changedAnswers")}
          >
            <AnswerFacts
              summaries={resolvedAnswerSummaries(props.model.answeredSummaries)}
              current
            />
          </div>
        </ReviewCard>
      ) : null}
      <ReviewCard
        eyebrow={say("chat.planCreation.draftInputs")}
        aria-label={say("chat.planCreation.draftInputs")}
        title={title}
        status={stale ? say("chat.planCreation.stale") : say("chat.planCreation.needsReview")}
        summary={
          stale ? say("chat.planCreation.staleDetail") : say("chat.planCreation.reviewDetail")
        }
      >
        <div
          role="table"
          className="border-t border-line"
          aria-label={say("chat.planCreation.draftInputs")}
        >
          <Fact
            label={say("chat.planCreation.answerSource", {
              title: say("chat.planCreation.goalLabel"),
              source:
                goal?.source.kind === "derived"
                  ? goal.source.label
                  : say("chat.planCreation.yourAnswer"),
            })}
          >
            {draft.goal.kind === "event"
              ? say("chat.planCreation.eventDate", {
                  name: draft.goal.name,
                  date: formatDate(draft.goal.date),
                })
              : title}
          </Fact>
          <Fact label={say("chat.planCreation.calendarLabel")}>
            {say("chat.planCreation.localReview")}
          </Fact>
          <Fact label={say("chat.planCreation.spanLabel")}>
            {say("chat.planCreation.span", {
              count: draft.weeks.length,
              start: formatDate(draft.start),
              end: formatDate(draft.end),
              weeks: format.number(draft.weeks.length, { useGrouping: false }),
              kind: say(spanLabels[draft.spanKind]),
            })}
          </Fact>
          <AnswerFacts summaries={draft.answeredSummaries} omitGoal />
        </div>
        <details className="mt-row border-t border-line">
          <summary className="cursor-pointer py-inset text-sm font-normal text-ink-2">
            {say("chat.planCreation.builtTitle")}
          </summary>
          <div
            role="table"
            className="border-t border-line"
            aria-label={say("chat.planCreation.builtTitle")}
          >
            <Fact label={say("chat.planCreation.guidanceLabel")}>
              {guidanceLine(phrasebook, draft, props.model.ftpWatts)}
            </Fact>
            <Fact label={say("chat.planCreation.approachLabel")}>
              {say("chat.planCreation.approach")}
            </Fact>
            {draft.notes.map((note, index) => (
              <Fact key={`${index}:${note}`} label={say("chat.planCreation.limitsLabel")}>
                {note}
              </Fact>
            ))}
          </div>
        </details>
      </ReviewCard>
      <ReviewCard
        eyebrow={say("chat.planCreation.outlineLabel")}
        title={say("chat.planCreation.outlineTitle")}
        pendingNavigationKey={pendingNavigationKey}
        headingTabIndex={-1}
        status={stale ? say("chat.planCreation.outOfDate") : say("chat.planCreation.draft")}
        summary={say("chat.planCreation.outlineSummary", {
          count: workouts.length,
          weeks: format.number(draft.weeks.length, { useGrouping: false }),
          workouts: format.number(workouts.length, { useGrouping: false }),
          minutes: format.number(
            workouts.reduce((minutes, workout) => minutes + workout.minutes, 0),
            { useGrouping: false },
          ),
        })}
      >
        {draft.weeks.map((week) => (
          <div key={week.number} className="min-w-0 [&:not(:first-child)]:pt-4">
            <p className="m-0 pb-inset text-xs font-semibold uppercase tracking-wide text-ink-2">
              {say("chat.planCreation.weekSummary", {
                week: format.number(week.number, { useGrouping: false }),
                start: formatDate(week.start),
                end: formatDate(week.end),
                minutes: format.number(
                  week.workouts.reduce((minutes, workout) => minutes + workout.minutes, 0),
                  { useGrouping: false },
                ),
              })}
            </p>
            <div
              role="list"
              className="border-t border-line"
              aria-label={say("chat.planCreation.weekWorkouts", {
                week: format.number(week.number, { useGrouping: false }),
              })}
            >
              {week.workouts.length === 0 ? (
                <p className="m-0 text-sm leading-5 text-ink">
                  {say("chat.planCreation.noWorkouts")}
                </p>
              ) : (
                week.workouts.map((workout, index) => (
                  <div
                    key={workout.id}
                    role="listitem"
                    className="grid grid-cols-[minmax(72px,0.6fr)_minmax(0,1.5fr)_auto] items-center gap-inset border-t border-line py-row first:border-t-0 max-md:grid-cols-1 max-md:gap-1 max-md:px-3 max-md:py-inset"
                  >
                    <span className="text-xs leading-4 text-ink-2">
                      {workout.date === null
                        ? say("chat.planCreation.undatedPriority", {
                            priority: format.number(index + 1, { useGrouping: false }),
                          })
                        : formatDate(workout.date)}
                    </span>
                    <strong className="text-sm leading-5 font-semibold [overflow-wrap:anywhere]">
                      {workoutSummary({ say, format }, workout)}
                    </strong>
                    <span className="inline-flex shrink-0 items-center justify-self-start gap-[calc(var(--row-inset)/2)] rounded-full bg-sunk px-2 py-0.75 text-xs font-normal whitespace-nowrap text-ink-2">
                      {workout.pinned
                        ? say("chat.planCreation.plannedPinned")
                        : say("chat.planCreation.planned")}
                    </span>
                  </div>
                ))
              )}
            </div>
            {week.notes.map((note, index) => (
              <p key={`${index}:${note}`} className="mt-inset mb-0 text-sm leading-5 text-ink-2">
                {note}
              </p>
            ))}
          </div>
        ))}
        {error === null || confirmationOpen || pending ? null : (
          <p className="m-0 text-xs text-danger" role="alert">
            {errorMessage === null ? error : say(errorMessage)}
          </p>
        )}
        <div
          className="mt-4 flex flex-wrap gap-inset"
          data-pending-navigation-source={pendingNavigationKey}
        >
          <Button
            ref={discardButton}
            variant="destructive"
            className="border-[color-mix(in_srgb,var(--danger)_52%,var(--line))]"
            data-plan-creation-discard={props.model.creationId}
            aria-haspopup="dialog"
            disabled={busy || actions === null}
            onClick={() => actions?.openPlanCreationDiscard()}
          >
            {say("chat.planCreation.discard")}
          </Button>
          <Button
            variant="outline"
            className="border-line bg-surface"
            ref={editButton}
            disabled={busy || actions === null || editingKey !== null}
            onClick={props.onEditAnswers}
          >
            {say("chat.planCreation.editAnswers")}
          </Button>
          {stale ? (
            <Button
              disabled={
                busy ||
                actions === null ||
                props.model.readiness !== "ready" ||
                editingKey !== null ||
                pending
              }
              aria-describedby={pending ? commitmentSummaryId(props.model) : undefined}
              onClick={() => actions?.buildPlanCreationDraft()}
            >
              {say("chat.planCreation.rebuildDraft")}
            </Button>
          ) : (
            <Button
              ref={activateButton}
              aria-haspopup="dialog"
              aria-describedby={pending ? commitmentSummaryId(props.model) : undefined}
              disabled={busy || actions === null || workouts.length === 0 || pending}
              onClick={() => actions?.openPlanCreationActivate()}
            >
              {say("chat.planCreation.activate")}
            </Button>
          )}
        </div>
      </ReviewCard>
    </section>
  );
}

export function commitmentSummaryId(model: PlanCreationCardModel): string {
  return `commitment-summary-${model.creationId}`;
}

function CommitmentRuleText({ rule }: { readonly rule: PlanCreationCommitmentRule }): ReactElement {
  const { say, format } = usePhrasebook();
  const formatDate = useChatDate();
  const day =
    rule.kind === "time-off"
      ? ""
      : format.date(new Date(Date.UTC(1998, 0, 4 + rule.day)), {
          weekday: "short",
          timeZone: "UTC",
        });
  switch (rule.kind) {
    case "weekday-duration":
      return (
        <>
          {say("chat.planCreation.weekdayDuration", {
            day,
            minutes: format.number(rule.minutes, { useGrouping: false }),
          })}
        </>
      );
    case "weekday-unavailable":
      return <>{say("chat.planCreation.weekdayUnavailable", { day })}</>;
    case "hard-weekday":
      return <>{say("chat.planCreation.weekdayNoHardTraining", { day })}</>;
    case "time-off":
      return (
        <>
          {say("chat.planCreation.timeOff", {
            start: formatDate(rule.start),
            end: formatDate(rule.end),
          })}
        </>
      );
  }
}

export function PlanCreationCommitmentCard(props: {
  readonly model: PlanCreationCardModel;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.chatActions);
  const error = useEnduragentStore((state) => state.chat.planCreationError);
  const errorMessage = error === null ? null : chatFeedbackMessage(error);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const focusRevision = useEnduragentStore((state) => state.chat.planCreationFocusRevision);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = props.model.pendingCommitment;
  const pendingText = pending?.text ?? null;
  useEffect(() => {
    if (pendingText !== null) heading.current?.focus();
  }, [focusRevision, pendingText]);
  if (pending === null) return null;
  const disabled = busy || actions === null;
  const clarify = pending.status === "clarify";
  const resolve = (): void => {
    void actions?.answerPlanCreation({
      kind: clarify ? "commitments-cancel" : "commitments-confirm",
    });
  };
  return (
    <ReviewCard
      eyebrow={`${say("chat.planCreation.title")} · ${say("chat.planCreation.commitmentsLabelShort")}`}
      title={
        clarify ? say("chat.planCreation.couldNotUseAnswer") : say("chat.planCreation.didIReadThis")
      }
      summary={
        clarify
          ? say("chat.planCreation.clarifyRetryHint")
          : say("chat.planCreation.confirmLimitHint")
      }
      summaryId={commitmentSummaryId(props.model)}
      headingRef={heading}
      headingTabIndex={-1}
    >
      <div
        role="table"
        className="border-t border-line"
        aria-label={say("chat.planCreation.commitmentsLabelShort")}
      >
        <Fact label={say("chat.planCreation.youWrote")}>{pending.text}</Fact>
        {clarify
          ? null
          : pending.rules.map((rule, index) => (
              <Fact key={index} label={say("chat.planCreation.iUnderstood")}>
                <CommitmentRuleText rule={rule} />
              </Fact>
            ))}
      </div>
      {error === null ? null : (
        <p role="alert" className="m-0 text-xs text-danger">
          {errorMessage === null ? error : say(errorMessage)}
        </p>
      )}
      <div className="mt-inset flex flex-wrap gap-inset">
        <Button
          variant="outline"
          className="border-line bg-surface"
          disabled={disabled}
          onClick={clarify ? resolve : () => actions?.editPlanCreation("commitments")}
        >
          {clarify ? say("chat.planCreation.skipForNow") : say("chat.planCreation.changeIt")}
        </Button>
        <Button
          disabled={disabled}
          onClick={clarify ? () => actions?.editPlanCreation("commitments") : resolve}
        >
          {clarify ? say("chat.planCreation.answerAction") : say("chat.planCreation.confirmAction")}
        </Button>
      </div>
    </ReviewCard>
  );
}
