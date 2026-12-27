import type { PlanCalendarRide } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement, ReactNode } from "react";
import type { RideReviewState } from "../../activity-review/review-controller";
import type { ActivityReviewActions } from "../../state/activity-review-slice";
import { useEnduragentStore } from "../../state/store";
import {
  useVerdictMeta,
  useVerdictReasonText,
  verdictReason,
  type VerdictMetaFacts,
  type VerdictNote,
} from "./verdict-meta";

const FRAME = "flex gap-3 rounded-card border border-brand bg-surface px-6 py-5";
const EYEBROW = "text-xs font-semibold text-ink-2 uppercase";

function Frame(props: { readonly children: ReactNode }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <section
      className={`${FRAME} flex-col`}
      aria-label={say("activity.review.verdict.title")}
      data-coach-verdict=""
    >
      <span className={EYEBROW}>{say("activity.review.verdict.title")}</span>
      {props.children}
    </section>
  );
}

function ChooseAi(): ReactElement {
  const { say } = usePhrasebook();
  const chooseAi = useEnduragentStore((state) => state.requestCoachAiChooser);
  return (
    <section
      className={`${FRAME} flex-wrap items-center justify-between`}
      aria-label={say("activity.review.verdict.title")}
      data-coach-verdict=""
    >
      <div className="min-w-0 flex-[1_1_360px]">
        <span className={`block ${EYEBROW}`}>{say("activity.review.verdict.title")}</span>
        <p className="mt-2 mb-0 text-sm text-ink-2">{say("activity.review.verdict.chooseAi")}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        data-usage="review.verdict.choose-ai"
        onClick={chooseAi}
      >
        {say("setup.coach.ai.choose")}
      </Button>
    </section>
  );
}

function WriteAgain(props: {
  readonly busy: boolean;
  readonly actions: ActivityReviewActions | null;
}): ReactElement {
  const { say } = usePhrasebook();
  return (
    <Button
      type="button"
      variant="outline"
      className="h-auto min-h-ctl max-w-full py-1 whitespace-normal"
      disabled={props.busy}
      data-usage="review.verdict.write-again"
      onClick={() => props.actions?.writeAgain()}
    >
      {say("activity.review.verdict.writeAgain")}
    </Button>
  );
}

function Meta(props: {
  readonly verdict: VerdictMetaFacts;
  readonly todayDateKey: number;
}): ReactElement {
  const meta = useVerdictMeta();
  return (
    <p className="m-0 text-xs text-ink-2" data-verdict-meta="">
      {meta(props.verdict, props.todayDateKey)}
    </p>
  );
}

function OutOfDate(props: {
  readonly verdict: VerdictMetaFacts;
  readonly note: VerdictNote;
  readonly ride: PlanCalendarRide;
  readonly children?: ReactNode;
}): ReactElement | null {
  const reasonText = useVerdictReasonText();
  const reason = verdictReason(props.verdict, props.note);
  if (reason === null) return null;
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-xs text-warn-ink"
      data-verdict-out-of-date={reason.kind}
    >
      <span>{reasonText(reason, props.ride)}</span>
      {props.children}
    </div>
  );
}

function Earlier(props: {
  readonly earlier: VerdictMetaFacts & { readonly text: string };
  readonly note: VerdictNote;
  readonly ride: PlanCalendarRide;
  readonly todayDateKey: number;
}): ReactElement {
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2.5" data-earlier-verdict="">
      <p className="m-0 text-base whitespace-pre-line" data-verdict-text="">
        {props.earlier.text}
      </p>
      <Meta verdict={props.earlier} todayDateKey={props.todayDateKey} />
      <OutOfDate verdict={props.earlier} note={props.note} ride={props.ride} />
    </div>
  );
}

function AskFailed(props: { readonly failed: boolean }): ReactElement | null {
  const { say } = usePhrasebook();
  if (!props.failed) return null;
  return (
    <p className="m-0 text-xs text-warn" role="alert">
      {say("activity.review.match.failed")}
    </p>
  );
}

export function CoachVerdict(props: {
  readonly state: RideReviewState;
  readonly ride: PlanCalendarRide;
  readonly todayDateKey: number;
  readonly actions: ActivityReviewActions | null;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const state = props.state;
  if (state.kind === "none" || state.kind === "loading") return null;
  if (state.kind === "unavailable") {
    return (
      <Frame>
        <p className="m-0 text-sm text-ink-2" role="alert">
          {say("activity.review.verdict.unavailable")}
        </p>
        <div>
          <Button
            type="button"
            variant="outline"
            data-usage="review.verdict.retry"
            onClick={() => props.actions?.refresh()}
          >
            {say("activity.review.retry")}
          </Button>
        </div>
      </Frame>
    );
  }
  const { review } = state;
  const verdict = review.verdict;
  const canWrite = review.blocked === "none";
  const busy = state.asking === "asking";
  if (verdict.state === "kept") {
    return (
      <Frame>
        <p className="m-0 text-base whitespace-pre-line" data-verdict-text="">
          {verdict.text}
        </p>
        <Meta verdict={verdict} todayDateKey={props.todayDateKey} />
        <OutOfDate verdict={verdict} note={review.note} ride={props.ride}>
          {canWrite ? <WriteAgain busy={busy} actions={props.actions} /> : null}
        </OutOfDate>
        <AskFailed failed={state.asking === "failed"} />
      </Frame>
    );
  }
  if (verdict.state === "writing") {
    return (
      <Frame>
        <p className="m-0 text-sm text-ink-2" role="status">
          {say("activity.review.verdict.writing")}
        </p>
      </Frame>
    );
  }
  if (verdict.state === "failed") {
    return (
      <Frame>
        <p className="m-0 text-sm text-warn" role="alert">
          {verdict.earlier === null
            ? say("activity.review.verdict.failed")
            : say("activity.review.verdict.failedKeepsEarlier")}
        </p>
        {canWrite ? (
          <div>
            <WriteAgain busy={busy} actions={props.actions} />
          </div>
        ) : null}
        <AskFailed failed={state.asking === "failed"} />
        {verdict.earlier === null ? null : (
          <Earlier
            earlier={verdict.earlier}
            note={review.note}
            ride={props.ride}
            todayDateKey={props.todayDateKey}
          />
        )}
      </Frame>
    );
  }
  switch (review.blocked) {
    case "none":
    case "waiting-for-file":
      return null;
    case "waiting-for-match":
      return <p className="m-0 text-xs text-ink-2">{say("activity.review.verdict.afterAnswer")}</p>;
    case "no-model":
      return <ChooseAi />;
    case "no-file":
      return (
        <Frame>
          <p className="m-0 text-sm text-ink-2">{say("activity.review.verdict.noFile")}</p>
        </Frame>
      );
  }
}
