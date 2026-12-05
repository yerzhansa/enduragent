import {
  PLAN_CREATION_TYPED_FTP_WATTS,
  type PlanCreationCardDraft,
  type PlanCreationCardModel,
  type PlanCreationFtpChoice,
  type PlanCreationOverrides,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";
import { useState, type ReactElement, type ReactNode } from "react";
import { weekdayOrder } from "../../../calendar/dates";
import { rendererPlatformProjection } from "../../../platform-copy";
import { RadioRow } from "../../kit/RadioRow";
import { DayToggles } from "../../kit/DayToggles";
import { MonthGrid } from "../../kit/MonthGrid";
import { Stepper } from "../../kit/Stepper";
import { weekSourceLines } from "./WeekStep";
import type { PlanCreationText } from "./text";
import {
  acceptedSource,
  hoursStep,
  longestStep,
  toggleDay,
  weekForm,
  weekFromForm,
  type WeekForm,
} from "./week-form";

export interface ChipContext {
  readonly model: PlanCreationCardModel;
  readonly draft: PlanCreationCardDraft;
  readonly week: PlanCreationWeek;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
  readonly setWeek: (week: PlanCreationWeek) => void;
  readonly setOverrides: (overrides: PlanCreationOverrides) => void;
}

export function withoutKey(
  overrides: PlanCreationOverrides,
  key: keyof PlanCreationOverrides,
): PlanCreationOverrides {
  const next = { ...overrides };
  delete next[key];
  return next;
}

function Undo(props: {
  readonly label: string;
  readonly enabled: boolean;
  readonly onUndo: () => void;
}): ReactElement {
  return (
    <div className="border-t border-line pt-1">
      <button
        type="button"
        disabled={!props.enabled}
        onClick={props.onUndo}
        className="h-7 border-0 bg-transparent p-0 text-xs leading-4 font-semibold text-brand focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:font-normal disabled:text-ink-2"
      >
        {props.label}
      </button>
    </div>
  );
}

function Source(props: { readonly children: ReactNode }): ReactElement | null {
  if (props.children === null || props.children === undefined) return null;
  return (
    <p className="m-0 text-xs leading-4 text-ink-2" data-parity="draft.popover.source">
      {props.children}
    </p>
  );
}

function sourceLine(ctx: ChipContext, history: string | null): string | null {
  const source = ctx.model.week.prefill?.source.kind;
  if (source === "history") return history;
  if (source === "preference") return ctx.text.say("chat.planCreation.chip.fromPreference");
  if (ctx.week.source.kind === "preset") return ctx.text.say("chat.planCreation.chip.fromPreset");
  return null;
}

function useWeekForm(
  ctx: ChipContext,
): readonly [WeekForm, (update: (form: WeekForm) => WeekForm) => void] {
  const [form, setForm] = useState(() => weekForm(ctx.week));
  const update = (change: (current: WeekForm) => WeekForm): void => {
    const next = change(form);
    setForm(next);
    const week = weekFromForm(next, { kind: "athlete" });
    if (week !== null)
      ctx.setWeek({ ...week, source: acceptedSource(week, ctx.model.week.prefill) });
  };
  return [form, update];
}

export function StartPopover(props: { readonly ctx: ChipContext }): ReactElement {
  const { ctx } = props;
  const { say, shortDate, dayToggles, phrasebook } = ctx.text;
  const selected = ctx.model.overrides.start ?? ctx.model.startDefault;
  const [month, setMonth] = useState(() => {
    const [year, monthNumber] = selected.split("-").map(Number);
    return { year: year ?? 1970, month: (monthNumber ?? 1) - 1 };
  });
  const now = new Date();
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
    .toISOString()
    .slice(0, 10);
  const todayMonth = now.getFullYear() * 12 + now.getMonth();
  const shown = month.year * 12 + month.month;
  const eventDate = ctx.draft.goal.kind === "event" ? ctx.draft.goal.date : null;
  const firstDay = rendererPlatformProjection().firstDayOfWeek;
  const shift = (delta: number): void => {
    const next = shown + delta;
    setMonth({ year: Math.floor(next / 12), month: next % 12 });
  };
  return (
    <>
      <p className="m-0 text-xs leading-4 text-ink-2">
        {say(
          firstDay === 1
            ? "chat.planCreation.chip.startDetail"
            : "chat.planCreation.chip.startDetailWeek",
        )}
      </p>
      <MonthGrid
        year={month.year}
        month={month.month}
        title={phrasebook.format.date(new Date(Date.UTC(month.year, month.month, 1)), {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })}
        weekdayLabels={weekdayOrder(firstDay).map(
          (day) => dayToggles.find((toggle) => toggle.value === day)?.short ?? "",
        )}
        firstWeekday={firstDay}
        selected={selected}
        isDisabled={(date) => date < today || (eventDate !== null && date >= eventDate)}
        dayLabel={(date, chosen) =>
          chosen
            ? say("chat.planCreation.chip.startDay", { date: shortDate(date) })
            : shortDate(date)
        }
        onSelect={(date) => ctx.setOverrides({ ...ctx.model.overrides, start: date })}
        previousLabel={say("chat.planCreation.chip.previousMonth")}
        nextLabel={say("chat.planCreation.chip.nextMonth")}
        canPrevious={shown > todayMonth}
        canNext={shown < todayMonth + 6}
        onPrevious={() => shift(-1)}
        onNext={() => shift(1)}
        disabled={ctx.disabled}
      />
      <Undo
        label={say("chat.planCreation.chip.backTo", { value: shortDate(ctx.model.startDefault) })}
        enabled={!ctx.disabled && ctx.model.overrides.start !== undefined}
        onUndo={() => ctx.setOverrides(withoutKey(ctx.model.overrides, "start"))}
      />
    </>
  );
}

export function HoursPopover(props: {
  readonly ctx: ChipContext;
  readonly labelId: string;
}): ReactElement {
  const { ctx } = props;
  const { say, hours } = ctx.text;
  const [form, update] = useWeekForm(ctx);
  const step = hoursStep(form);
  const prefill = ctx.model.week.prefill;
  const evidence = ctx.model.week.evidence;
  return (
    <>
      <div className="flex">
        <Stepper
          labelledBy={props.labelId}
          value={form.hours === null ? "" : hours(form.hours)}
          decreaseLabel={say("chat.planCreation.week.less")}
          increaseLabel={say("chat.planCreation.week.more")}
          canDecrease={step.canDecrease}
          canIncrease={step.canIncrease}
          disabled={ctx.disabled}
          onDecrease={() => update(step.decrease)}
          onIncrease={() => update(step.increase)}
        />
      </div>
      <Source>
        {sourceLine(
          ctx,
          evidence === null
            ? null
            : say("chat.planCreation.chip.hoursSource", {
                hours: hours(Math.round(evidence.fullestWeeksMeanSeconds / 1800) / 2),
              }),
        )}
      </Source>
      {prefill === null ? null : (
        <Undo
          label={say("chat.planCreation.chip.backTo", { value: hours(prefill.weeklyHoursLimit) })}
          enabled={!ctx.disabled && form.hours !== prefill.weeklyHoursLimit}
          onUndo={() =>
            update((current) => ({
              ...current,
              hours: prefill.weeklyHoursLimit,
              longest:
                current.longest === null
                  ? null
                  : Math.min(current.longest, prefill.weeklyHoursLimit),
            }))
          }
        />
      )}
    </>
  );
}

export function DaysPopover(props: {
  readonly ctx: ChipContext;
  readonly labelId: string;
}): ReactElement {
  const { ctx } = props;
  const { say } = ctx.text;
  const [form, update] = useWeekForm(ctx);
  const prefill = ctx.model.week.prefill;
  const original = prefill === null ? null : weekForm(prefill);
  const changed =
    original !== null &&
    (original.flexible !== form.flexible ||
      [...original.days].sort().join() !== [...form.days].sort().join());
  return (
    <>
      {form.flexible ? null : (
        <DayToggles
          compact
          labelledBy={props.labelId}
          days={ctx.text.dayToggles}
          selected={form.days}
          disabled={ctx.disabled}
          locked={(day) => form.days.length === 1 && form.days.includes(day)}
          onToggle={(day) => update((current) => toggleDay(current, day))}
        />
      )}
      <label className="flex items-start gap-2 text-xs leading-4">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-brand"
          checked={form.flexible}
          disabled={ctx.disabled}
          onChange={(event) => {
            const flexible = event.currentTarget.checked;
            update((current) => ({
              ...current,
              flexible,
              days:
                !flexible && current.days.length === 0
                  ? (original?.days ?? [2, 4, 6])
                  : current.days,
            }));
          }}
        />
        <span>{say("chat.planCreation.week.flexible")}</span>
      </label>
      <Source>{sourceLine(ctx, weekSourceLines(ctx.model, ctx.text).days)}</Source>
      {original === null ? null : (
        <Undo
          label={say("chat.planCreation.chip.backToDays")}
          enabled={!ctx.disabled && changed}
          onUndo={() =>
            update((current) => ({ ...current, flexible: original.flexible, days: original.days }))
          }
        />
      )}
    </>
  );
}

export function LongestPopover(props: {
  readonly ctx: ChipContext;
  readonly labelId: string;
}): ReactElement {
  const { ctx } = props;
  const { say, hours } = ctx.text;
  const [form, update] = useWeekForm(ctx);
  const step = longestStep(form);
  const prefill = ctx.model.week.prefill;
  return (
    <>
      <div className="flex">
        <Stepper
          labelledBy={props.labelId}
          value={form.longest === null ? "" : hours(form.longest)}
          decreaseLabel={say("chat.planCreation.week.shorter")}
          increaseLabel={say("chat.planCreation.week.longer")}
          canDecrease={step.canDecrease}
          canIncrease={step.canIncrease}
          disabled={ctx.disabled}
          onDecrease={() => update(step.decrease)}
          onIncrease={() => update(step.increase)}
        />
      </div>
      <Source>{sourceLine(ctx, weekSourceLines(ctx.model, ctx.text).longest)}</Source>
      {prefill === null ? null : (
        <Undo
          label={say("chat.planCreation.chip.backTo", {
            value: hours(prefill.longestWorkoutHours),
          })}
          enabled={!ctx.disabled && form.longest !== prefill.longestWorkoutHours}
          onUndo={() =>
            update((current) => ({
              ...current,
              longest: Math.min(
                prefill.longestWorkoutHours,
                current.hours ?? prefill.longestWorkoutHours,
              ),
            }))
          }
        />
      )}
    </>
  );
}

type FtpOption = "base" | "typed" | "test-first" | "by-feel";

function ftpOption(choice: PlanCreationFtpChoice | undefined): FtpOption | null {
  if (choice === undefined) return null;
  if (choice.kind === "eftp" || choice.kind === "intervals-ftp") return "base";
  return choice.kind;
}

export function FtpPopover(props: {
  readonly ctx: ChipContext;
  readonly labelId: string;
}): ReactElement {
  const { ctx } = props;
  const { say, whole } = ctx.text;
  const facts = ctx.model.ftp;
  const own = ctx.model.overrides.ftp;
  const effective = own ?? ctx.draft.input.overrides.ftp;
  const [option, setOption] = useState<FtpOption | null>(ftpOption(effective));
  const [watts, setWatts] = useState(own?.kind === "typed" ? String(own.watts) : "");
  const base: PlanCreationFtpChoice | null =
    facts.kind === "intervals"
      ? { kind: "intervals-ftp" }
      : facts.kind === "estimate"
        ? { kind: "eftp", watts: facts.watts }
        : null;
  const set = (ftp: PlanCreationFtpChoice): void =>
    ctx.setOverrides({ ...ctx.model.overrides, ftp });
  const typed = Number(watts);
  const typedValid =
    /^\d+$/u.test(watts) &&
    typed >= PLAN_CREATION_TYPED_FTP_WATTS.min &&
    typed <= PLAN_CREATION_TYPED_FTP_WATTS.max;
  const commitTyped = (): void => {
    if (typedValid) set({ kind: "typed", watts: typed });
  };
  return (
    <>
      <div
        role="radiogroup"
        aria-labelledby={props.labelId}
        className="flex flex-col gap-0.5"
        data-parity="draft.popover.ftp-options"
      >
        {base === null || facts.kind === "none" ? null : (
          <RadioRow
            checked={option === "base"}
            disabled={ctx.disabled}
            label={say("chat.planCreation.chip.watts", { watts: whole(facts.watts) })}
            detail={say(
              facts.kind === "intervals"
                ? "chat.planCreation.chip.ftpFromIntervals"
                : "chat.planCreation.chip.ftpFromEstimate",
            )}
            onSelect={() => {
              setOption("base");
              set(base);
            }}
          />
        )}
        <RadioRow
          checked={option === "typed"}
          disabled={ctx.disabled}
          label={say("chat.planCreation.chip.ftpTyped")}
          onSelect={() => {
            setOption("typed");
            commitTyped();
          }}
        />
        {option === "typed" ? (
          <input
            aria-label={say("chat.planCreation.chip.ftpWatts")}
            inputMode="numeric"
            placeholder={say("chat.planCreation.chip.ftpWattsPlaceholder")}
            value={watts}
            disabled={ctx.disabled}
            aria-invalid={watts.length > 0 && !typedValid}
            onChange={(event) => setWatts(event.currentTarget.value.trim())}
            onBlur={commitTyped}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              commitTyped();
            }}
            className="mb-1 ml-7 h-7 w-24 rounded-ctl border border-line-2 bg-surface px-2 text-xs leading-4 text-ink outline-none focus:border-ring"
          />
        ) : null}
        <RadioRow
          checked={option === "test-first"}
          disabled={ctx.disabled}
          label={say("chat.planCreation.chip.ftpTestFirst")}
          detail={say("chat.planCreation.chip.ftpTestFirstDetail")}
          onSelect={() => {
            setOption("test-first");
            set({ kind: "test-first" });
          }}
        />
        <RadioRow
          checked={option === "by-feel"}
          disabled={ctx.disabled}
          label={say("chat.planCreation.chip.ftpByFeel")}
          detail={say("chat.planCreation.chip.ftpByFeelDetail")}
          onSelect={() => {
            setOption("by-feel");
            set({ kind: "by-feel" });
          }}
        />
      </div>
      {watts.length > 0 && !typedValid && option === "typed" ? (
        <p role="alert" className="m-0 text-xs leading-4 text-danger">
          {say("chat.planCreation.chip.ftpInvalid", {
            min: whole(PLAN_CREATION_TYPED_FTP_WATTS.min),
            max: whole(PLAN_CREATION_TYPED_FTP_WATTS.max),
          })}
        </p>
      ) : null}
      <Undo
        label={
          facts.kind === "none"
            ? say("chat.planCreation.chip.backToDefault")
            : say("chat.planCreation.chip.backTo", {
                value: say("chat.planCreation.chip.watts", { watts: whole(facts.watts) }),
              })
        }
        enabled={!ctx.disabled && own !== undefined}
        onUndo={() => {
          setOption(ftpOption(base ?? undefined));
          ctx.setOverrides(withoutKey(ctx.model.overrides, "ftp"));
        }}
      />
    </>
  );
}
