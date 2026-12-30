import {
  PLAN_CREATION_WEEK_PRESETS,
  PLAN_CREATION_WEEK_PRESET_IDS,
  type PlanCreationBaseline,
  type PlanCreationCardModel,
  type PlanCreationHistory,
  type PlanCreationWeek,
  type PlanCreationWeekPreset,
} from "@enduragent/coach-contract";
import { useId, useState, type ReactElement, type ReactNode } from "react";
import { Button } from "@enduragent/ui";
import { dateKeyOf } from "../../../coach-chat/rows";
import { RadioRow } from "../../kit/RadioRow";
import { SegmentedPill } from "../../kit/SegmentedPill";
import { StepFooter } from "./parts";
import type { PlanCreationText } from "./text";
import { DaysControl, FlexibleControl, HoursControl, LongestControl } from "./week-controls";
import {
  EMPTY_WEEK_FORM,
  acceptedSource,
  weekForm,
  weekFromForm,
  type WeekForm,
} from "./week-form";

const BASELINES: readonly PlanCreationBaseline[] = ["regular", "occasional", "starting-again"];

function HistoryBars(props: {
  readonly history: PlanCreationHistory;
  readonly text: PlanCreationText;
}): ReactElement {
  const { say, format } = props.text.phrasebook;
  const hours = props.history.weeks.map((week) =>
    format.number(week.seconds / 3600, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  );
  const peak = Math.max(1, ...props.history.weeks.map((week) => week.seconds));
  const fullest = [...props.history.weeks]
    .sort((left, right) => right.seconds - left.seconds)
    .slice(0, 3)
    .map((week) => week.start);
  return (
    <div
      role="img"
      aria-label={say("coachChat.planCreation.week.barsLabel", {
        weeks: props.text.historyWeeks,
        hours: props.text.calendar.list(hours),
      })}
      data-parity="week.bars"
      className="mx-4 grid grid-cols-6 items-end gap-3 rounded-ctl bg-surface-2 px-3 pt-3 pb-2"
    >
      {props.history.weeks.map((week, index) => (
        <div key={week.start} className="flex flex-col items-center gap-1" aria-hidden="true">
          <span className="text-xs leading-4 text-ink-2">
            {say("coachChat.planCreation.week.barHours", { hours: hours[index] ?? "" })}
          </span>
          <span
            className={`w-full rounded-chip ${
              fullest.includes(week.start)
                ? "bg-brand"
                : "bg-[color-mix(in_srgb,var(--brand)_45%,var(--surface))]"
            }`}
            style={{ height: `${Math.max(2, Math.round((week.seconds / peak) * 50))}px` }}
          />
          <span className="text-xs leading-4 text-ink-2">
            {props.text.calendar.dayMonth(dateKeyOf(week.start))}
          </span>
        </div>
      ))}
    </div>
  );
}

function ControlRow(props: {
  readonly labelId: string;
  readonly label: string;
  readonly source?: string | null;
  readonly children: ReactNode;
  readonly last?: boolean;
}): ReactElement {
  return (
    <div
      className={`flex items-center gap-4 py-3 ${props.last === true ? "" : "border-b border-line"}`}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={props.labelId} className="text-sm leading-5 font-medium">
          {props.label}
        </span>
        {props.source == null ? null : (
          <span className="text-xs leading-4 text-ink-2" data-parity="week.source">
            {props.source}
          </span>
        )}
      </span>
      {props.children}
    </div>
  );
}

function WeekControls(props: {
  readonly text: PlanCreationText;
  readonly form: WeekForm;
  readonly onForm: (update: (form: WeekForm) => WeekForm) => void;
  readonly disabled: boolean;
  readonly sources: {
    readonly hours?: string | null;
    readonly days?: string | null;
    readonly longest?: string | null;
  };
  readonly daysFirst: boolean;
}): ReactElement {
  const { say } = props.text;
  const ids = { hours: useId(), days: useId(), longest: useId() };
  const shared = {
    text: props.text,
    form: props.form,
    onForm: props.onForm,
    disabled: props.disabled,
  };
  const hoursRow = (
    <ControlRow
      labelId={ids.hours}
      label={say("coachChat.planCreation.week.hours")}
      source={props.sources.hours}
    >
      <HoursControl {...shared} labelledBy={ids.hours} parity="week.hours" />
    </ControlRow>
  );
  const daysRow = props.form.flexible ? null : (
    <ControlRow
      labelId={ids.days}
      label={say("coachChat.planCreation.week.days")}
      source={props.sources.days}
    >
      <DaysControl {...shared} labelledBy={ids.days} parity="week.days" />
    </ControlRow>
  );
  const longestRow = (
    <ControlRow
      labelId={ids.longest}
      label={say("coachChat.planCreation.week.longest")}
      source={props.sources.longest}
    >
      <LongestControl {...shared} labelledBy={ids.longest} parity="week.longest" />
    </ControlRow>
  );
  return (
    <div className="flex flex-col">
      {hoursRow}
      {props.daysFirst ? daysRow : longestRow}
      {props.daysFirst ? longestRow : daysRow}
      <FlexibleControl {...shared} />
      {props.form.flexible ? (
        <p className="mt-0.5 mb-0 ml-6.5 text-xs leading-4 text-ink-2">
          {say("coachChat.planCreation.week.flexibleDetail")}
        </p>
      ) : null}
    </div>
  );
}

function alsoUsed(model: PlanCreationCardModel, text: PlanCreationText): string | null {
  const evidence = model.week.evidence;
  if (evidence === null) return null;
  const counts = { ridden: text.whole(evidence.riddenWeeks), weeks: text.historyWeeks };
  if (model.ftp.kind === "intervals")
    return text.say("coachChat.planCreation.week.alsoUsedIntervals", {
      ...counts,
      watts: text.whole(model.ftp.watts),
    });
  if (model.ftp.kind === "estimate")
    return text.say("coachChat.planCreation.week.alsoUsedEstimate", {
      ...counts,
      watts: text.whole(model.ftp.watts),
    });
  return text.say("coachChat.planCreation.week.alsoUsed", counts);
}

export function weekSourceLines(
  model: PlanCreationCardModel,
  text: PlanCreationText,
): {
  readonly hours: string | null;
  readonly days: string | null;
  readonly longest: string | null;
} {
  const evidence = model.week.evidence;
  const history = model.week.history;
  if (model.week.prefill?.source.kind !== "history" || evidence === null)
    return { hours: null, days: null, longest: null };
  const longest = history?.longestRideSeconds ?? 0;
  return {
    hours: text.say("coachChat.planCreation.week.hoursSource", {
      hours: text.hours(Math.round(evidence.fullestWeeksMeanSeconds / 1800) / 2),
    }),
    days: text.say("coachChat.planCreation.week.daysSource", {
      count: evidence.rideDayMinWeeks,
      times: text.whole(evidence.rideDayMinWeeks),
      weeks: text.historyWeeks,
    }),
    longest:
      longest === 0
        ? null
        : text.say("coachChat.planCreation.week.longestSource", {
            duration: text.hours(Math.round(longest / 60) / 60),
          }),
  };
}

function PrefilledWeek(props: {
  readonly model: PlanCreationCardModel;
  readonly prefill: PlanCreationWeek;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
  readonly onSet: (week: PlanCreationWeek) => void;
}): ReactElement {
  const { say } = props.text;
  const [form, setForm] = useState(() => weekForm(props.model.week.value ?? props.prefill));
  const history = props.model.week.history;
  const week = weekFromForm(form, { kind: "athlete" });
  return (
    <>
      {history !== null && history.weeks.some((item) => item.seconds > 0) ? (
        <HistoryBars history={history} text={props.text} />
      ) : null}
      <div className="px-4 pt-1 pb-3">
        <WeekControls
          text={props.text}
          form={form}
          onForm={setForm}
          disabled={props.disabled}
          sources={weekSourceLines(props.model, props.text)}
          daysFirst
        />
      </div>
      <StepFooter note={alsoUsed(props.model, props.text)}>
        <Button
          type="button"
          data-usage="plan-creation.week.looks-right"
          disabled={props.disabled || week === null}
          onClick={() => {
            if (week !== null)
              props.onSet({ ...week, source: acceptedSource(week, props.prefill) });
          }}
        >
          {say("coachChat.planCreation.week.looksRight")}
        </Button>
      </StepFooter>
    </>
  );
}

type Choice = PlanCreationWeekPreset | "own" | null;

function NoHistoryWeek(props: {
  readonly model: PlanCreationCardModel;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
  readonly onSet: (week: PlanCreationWeek) => void;
}): ReactElement {
  const { say, hours, days, whole } = props.text;
  const value = props.model.week.value;
  const ownId = useId();
  const latelyId = useId();
  const [choice, setChoice] = useState<Choice>(
    value === null ? null : value.source.kind === "preset" ? value.source.preset : "own",
  );
  const [own, setOwn] = useState<WeekForm>(
    value === null || value.source.kind === "preset" ? EMPTY_WEEK_FORM : weekForm(value),
  );
  const [baseline, setBaseline] = useState<PlanCreationBaseline | null>(value?.baseline ?? null);
  const week =
    choice === null
      ? null
      : choice === "own"
        ? weekFromForm({ ...own, baseline }, { kind: "athlete" })
        : weekFromForm(
            {
              hours: PLAN_CREATION_WEEK_PRESETS[choice].weeklyHoursLimit,
              longest: PLAN_CREATION_WEEK_PRESETS[choice].longestWorkoutHours,
              days: PLAN_CREATION_WEEK_PRESETS[choice].usableWeekdays,
              flexible: false,
              baseline,
            },
            { kind: "preset", preset: choice },
          );
  return (
    <>
      <div
        role="radiogroup"
        aria-label={say("coachChat.planCreation.week.startingWeek")}
        className="flex flex-col px-2"
        data-parity="week.presets"
      >
        {PLAN_CREATION_WEEK_PRESET_IDS.map((preset) => {
          const shape = PLAN_CREATION_WEEK_PRESETS[preset];
          return (
            <RadioRow
              key={preset}
              data-parity="week.preset"
              checked={choice === preset}
              disabled={props.disabled}
              onSelect={() => setChoice(preset)}
              label={say("coachChat.planCreation.week.presetTitle", {
                count: shape.usableWeekdays.length,
                days: whole(shape.usableWeekdays.length),
                hours: hours(shape.weeklyHoursLimit),
              })}
              detail={say("coachChat.planCreation.week.presetDetail", {
                days: days(shape.usableWeekdays),
                longest: hours(shape.longestWorkoutHours),
              })}
            />
          );
        })}
        <RadioRow
          data-parity="week.own"
          checked={choice === "own"}
          dashed
          expanded={choice === "own"}
          controls={choice === "own" ? ownId : undefined}
          disabled={props.disabled}
          onSelect={() => setChoice("own")}
          label={say("coachChat.planCreation.week.setOwn")}
          detail={say("coachChat.planCreation.week.setOwnDetail")}
        />
      </div>
      {choice === "own" ? (
        <div
          id={ownId}
          role="group"
          aria-label={say("coachChat.planCreation.week.ownWeek")}
          className="mr-4 ml-11.5"
          data-parity="week.own-controls"
        >
          <WeekControls
            text={props.text}
            form={own}
            onForm={setOwn}
            disabled={props.disabled}
            sources={{}}
            daysFirst={false}
          />
        </div>
      ) : null}
      <div className="mx-4 mt-2 border-t border-line" />
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span id={latelyId} className="flex-1 text-sm leading-5 font-medium">
          {say("coachChat.planCreation.week.lately")}
        </span>
        <SegmentedPill<PlanCreationBaseline>
          labelledBy={latelyId}
          data-parity="week.baseline"
          value={baseline}
          disabled={props.disabled}
          onChange={setBaseline}
          options={BASELINES.map((item) => ({
            value: item,
            label: say(
              item === "regular"
                ? "coachChat.planCreation.week.baselineRegular"
                : item === "occasional"
                  ? "coachChat.planCreation.week.baselineOccasional"
                  : "coachChat.planCreation.week.baselineStartingAgain",
            ),
          }))}
        />
      </div>
      <StepFooter note={say("coachChat.planCreation.week.fineTune")}>
        <Button
          type="button"
          data-usage="plan-creation.week.continue"
          disabled={props.disabled || week === null}
          onClick={() => {
            if (week !== null) props.onSet(week);
          }}
        >
          {say("coachChat.planCreation.continue")}
        </Button>
      </StepFooter>
    </>
  );
}

export function weekStepDetail(model: PlanCreationCardModel, text: PlanCreationText): string {
  const source = model.week.prefill?.source.kind;
  if (source === "history") return text.say("coachChat.planCreation.week.fromHistory");
  if (source === "preference") return text.say("coachChat.planCreation.week.fromPreference");
  const notConnected =
    model.calendarWindow === null ||
    (model.ftp.kind === "none" && model.ftp.reason === "not-connected");
  if (notConnected) return text.say("coachChat.planCreation.week.notConnected");
  return text.say("coachChat.planCreation.week.noHistory", { weeks: text.historyWeeks });
}

export function WeekStep(props: {
  readonly model: PlanCreationCardModel;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
  readonly onSet: (week: PlanCreationWeek) => void;
}): ReactElement {
  const prefill = props.model.week.prefill;
  return prefill === null ? (
    <NoHistoryWeek {...props} />
  ) : (
    <PrefilledWeek {...props} prefill={prefill} />
  );
}
