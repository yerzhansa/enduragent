import type {
  ChatState,
  CoachDecisionOption,
  CoachDecisionReadModel,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn } from "@enduragent/ui";
import { ChevronRight, X } from "lucide-react";
import type { KeyboardEvent, ReactElement } from "react";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import { CardLine, CardShell } from "./cards/CardShell";

type Say = ReturnType<typeof usePhrasebook>["say"];

function recommendedFirst(options: readonly CoachDecisionOption[]): CoachDecisionOption[] {
  return [
    ...options.filter((one) => one.recommended),
    ...options.filter((one) => !one.recommended),
  ];
}

function closingEntry(items: readonly TimelinePageItem[], decisionId: string) {
  for (const { entry } of items) {
    if (
      (entry.kind === "decision-answered" ||
        entry.kind === "decision-skipped" ||
        entry.kind === "decision-abandoned") &&
      entry.decisionId === decisionId
    )
      return entry;
  }
  return null;
}

function closedLine(
  decision: CoachDecisionReadModel,
  closing: ReturnType<typeof closingEntry>,
  say: Say,
): string {
  const { question } = decision;
  if (closing === null) return say("coachChat.question.answeredInMessage", { question });
  if (closing.kind !== "decision-answered") return say("coachChat.question.skipped", { question });
  const { answer } = closing;
  if (answer.kind !== "option") return say("coachChat.question.answeredInMessage", { question });
  const label = decision.options.find(({ id }) => id === answer.optionId)?.label ?? "";
  return say("coachChat.question.answered", { question, answer: label });
}

function footer(state: ChatState, waits: boolean, say: Say): string {
  const { kind } = state.sending;
  if (waits && kind === "spend-cap") return say("coachChat.question.spendCap");
  if (waits && kind === "ai-refused") return say("coachChat.question.aiRefused");
  if (waits) return say("coachChat.question.continuing");
  if (kind === "no-ai") return say("coachChat.question.noAi");
  return say("coachChat.question.orType");
}

function OpenQuestion(props: {
  readonly decision: CoachDecisionReadModel;
  readonly question: NonNullable<ChatState["question"]>;
  readonly state: ChatState;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const actions = useEnduragentStore((store) => store.coachChatActions);
  const { decision, question, state } = props;
  const questionId = decision.decisionId;
  const key = `question:${questionId}`;
  const mark = useEnduragentStore((store) => store.coachChat.actions[key]);
  const skipMark = useEnduragentStore((store) => store.coachChat.actions[`${key}:skip`]);
  const waits = question.answer === "option-waiting";
  const saved =
    waits && (state.sending.kind === "spend-cap" || state.sending.kind === "ai-refused");
  const busy = mark === "busy" || skipMark === "busy";
  const optionsOff = waits || busy || state.sending.kind === "no-ai" || actions === null;
  const skipOff = (waits && !saved) || busy || actions === null;
  const options = recommendedFirst(decision.options);
  const choose = async (optionId: string, by: "click" | "key"): Promise<void> => {
    if (optionsOff) return;
    const answered = await actions.act(key, { kind: "answer-option", questionId, optionId });
    if (answered)
      recordUsage({ name: "question_answered", properties: { decision: "answered", by } });
  };
  const skip = async (by: "click" | "key"): Promise<void> => {
    if (skipOff) return;
    const skipped = await actions.act(`${key}:skip`, { kind: "skip-question", questionId });
    if (skipped)
      recordUsage({ name: "question_answered", properties: { decision: "skipped", by } });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      void skip("key");
      return;
    }
    const picked = options[Number(event.key) - 1];
    if (!/^[1-9]$/u.test(event.key) || picked === undefined) return;
    event.preventDefault();
    void choose(picked.id, "key");
  };
  const error =
    mark !== undefined && mark !== "busy"
      ? say("coachChat.question.failed")
      : skipMark !== undefined && skipMark !== "busy"
        ? say("coachChat.question.skipFailed")
        : null;
  return (
    <div onKeyDown={onKeyDown}>
      <CardShell
        card="question"
        eyebrow={say(saved ? "coachChat.question.saved" : "coachChat.question.eyebrow")}
        title={decision.question}
        busy={waits && !saved}
        error={error}
        corner={
          <Button
            variant="ghost"
            size="icon-sm"
            className="-m-1.5"
            data-usage="chat.question.skip"
            aria-label={say("coachChat.question.skip")}
            title={say("coachChat.question.skip")}
            disabled={skipOff}
            onClick={() => void skip("click")}
          >
            <X aria-hidden="true" />
          </Button>
        }
      >
        <div className="grid gap-2">
          {options.map((option, index) => {
            const picked = question.optionId === option.id;
            return (
              <button
                key={option.id}
                type="button"
                data-usage="chat.question.answer"
                aria-pressed={waits ? picked : undefined}
                disabled={optionsOff}
                onClick={() => void choose(option.id, "click")}
                className={cn(
                  "grid min-h-14 w-full grid-cols-[28px_minmax(0,1fr)_16px] items-center gap-3 rounded-ctl border px-3 py-2 text-left text-ink transition-colors hover:bg-sunk focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none motion-reduce:transition-none",
                  picked && waits
                    ? "border-brand bg-brand-soft"
                    : "border-line-2 bg-surface disabled:opacity-64",
                )}
              >
                <span
                  aria-hidden="true"
                  className="grid size-7 place-items-center rounded-full border border-line-2 text-xs text-ink-2"
                >
                  {format.number(index + 1)}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium wrap-anywhere">
                    {option.label}
                    {option.recommended ? (
                      <span className="inline-flex h-5 items-center rounded-full bg-sunk px-2 text-xs whitespace-nowrap text-ink-2">
                        {say("coachChat.question.recommended")}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-sm wrap-anywhere text-ink-2">{option.description}</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 text-ink-2" />
              </button>
            );
          })}
        </div>
        <p className="m-0 text-xs text-ink-2">{footer(state, waits, say)}</p>
      </CardShell>
    </div>
  );
}

function Question({
  decision,
}: {
  readonly decision: CoachDecisionReadModel;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const state = useEnduragentStore((store) => store.coachChat.state);
  if (state === null) return null;
  const { question } = state;
  const { decisionId } = decision;
  if (question?.questionId === decisionId && question.answer !== "message-waiting") {
    return <OpenQuestion decision={decision} question={question} state={state} />;
  }
  const closing = closingEntry(state.items, decisionId);
  if (closing === null && question?.questionId !== decisionId) return null;
  return <CardLine card="question">{closedLine(decision, closing, say)}</CardLine>;
}

export function QuestionCard({ item }: { readonly item: TimelinePageItem }): ReactElement | null {
  return item.entry.kind === "decision-requested" ? (
    <Question decision={item.entry.decision} />
  ) : null;
}
