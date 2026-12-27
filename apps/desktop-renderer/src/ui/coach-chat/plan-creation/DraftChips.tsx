import type {
  PlanCreationCardDraft,
  PlanCreationCardModel,
  PlanCreationFtpChoice,
} from "@enduragent/coach-contract";
import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactElement, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@enduragent/ui";
import {
  DaysPopover,
  FtpPopover,
  HoursPopover,
  LongestPopover,
  StartPopover,
  type ChipContext,
} from "./chip-popovers";
import { usePlanCreation } from "./parts";
import type { PlanCreationText } from "./text";
import type { UsageControlId } from "../../../usage-events/control-ids";

type ChipId = "start" | "hours" | "days" | "longest" | "ftp";

const CHIP_USAGE: Readonly<Record<ChipId, UsageControlId>> = {
  start: "plan-creation.draft.start",
  hours: "plan-creation.draft.hours",
  days: "plan-creation.draft.days",
  longest: "plan-creation.draft.longest",
  ftp: "plan-creation.draft.ftp",
};

function ftpChip(
  text: PlanCreationText,
  choice: PlanCreationFtpChoice | undefined,
  draftFtp: number | null,
): string {
  const watts = (value: number): string =>
    text.say("coachChat.planCreation.chip.ftp", { watts: text.whole(value) });
  if (choice?.kind === "eftp" || choice?.kind === "typed") return watts(choice.watts);
  if (choice?.kind === "test-first")
    return text.say("coachChat.planCreation.chip.ftpTestFirstChip");
  if (choice?.kind === "by-feel" || draftFtp === null)
    return text.say("coachChat.planCreation.chip.ftpByFeelChip");
  return watts(draftFtp);
}

function Chip(props: {
  readonly id: ChipId;
  readonly open: ChipId | null;
  readonly onOpen: (id: ChipId | null) => void;
  readonly label: string;
  readonly title: string;
  readonly disabled: boolean;
  readonly children: (labelId: string) => ReactNode;
}): ReactElement {
  const labelId = useId();
  const open = props.open === props.id;
  return (
    <Popover open={open} onOpenChange={(next) => props.onOpen(next ? props.id : null)}>
      <PopoverTrigger
        disabled={props.disabled}
        data-parity={`draft.chip.${props.id}`}
        data-usage={CHIP_USAGE[props.id]}
        className={`inline-flex h-7 items-center gap-1.5 rounded-ctl border pr-2 pl-2.5 text-xs leading-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default ${
          open
            ? "border-brand bg-brand-soft font-semibold text-brand"
            : "border-line-2 bg-surface text-ink"
        }`}
      >
        {props.label}
        <ChevronDown className="size-3" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-64 gap-2 rounded-card border-line bg-surface p-3 text-ink"
        data-parity={`draft.popover.${props.id}`}
      >
        <PopoverTitle id={labelId} className="m-0 text-sm leading-5 font-semibold">
          {props.title}
        </PopoverTitle>
        {props.children(labelId)}
      </PopoverContent>
    </Popover>
  );
}

export function DraftChips(props: {
  readonly model: PlanCreationCardModel;
  readonly draft: PlanCreationCardDraft;
  readonly text: PlanCreationText;
  readonly disabled: boolean;
}): ReactElement | null {
  const { say, shortDate, hours, days } = props.text;
  const flow = usePlanCreation();
  const [open, setOpen] = useState<ChipId | null>(null);
  const week = props.model.week.value;
  if (week === null) return null;
  const ctx: ChipContext = {
    model: props.model,
    draft: props.draft,
    week,
    text: props.text,
    disabled: props.disabled,
    setWeek: (value) => flow.set({ key: "week", value }),
    setOverrides: (value) => flow.set({ key: "overrides", value }),
  };
  const common = { open, onOpen: setOpen, disabled: props.disabled };
  return (
    <div
      role="group"
      aria-label={say("coachChat.planCreation.chip.group")}
      className="flex flex-wrap gap-2 px-4 pb-3"
      data-parity="draft.chips"
    >
      <Chip
        {...common}
        id="start"
        label={say("coachChat.planCreation.chip.starts", { date: shortDate(props.draft.start) })}
        title={say("coachChat.planCreation.chip.startTitle")}
      >
        {() => <StartPopover ctx={ctx} />}
      </Chip>
      <Chip
        {...common}
        id="hours"
        label={say("coachChat.planCreation.chip.hours", { hours: hours(week.weeklyHoursLimit) })}
        title={say("coachChat.planCreation.week.hours")}
      >
        {(labelId) => <HoursPopover ctx={ctx} labelId={labelId} />}
      </Chip>
      <Chip
        {...common}
        id="days"
        label={
          week.mode === "fixed"
            ? days(week.usableWeekdays)
            : say("coachChat.planCreation.chip.anyDays")
        }
        title={say("coachChat.planCreation.week.days")}
      >
        {(labelId) => <DaysPopover ctx={ctx} labelId={labelId} />}
      </Chip>
      <Chip
        {...common}
        id="longest"
        label={say("coachChat.planCreation.chip.longest", {
          hours: hours(week.longestWorkoutHours),
        })}
        title={say("coachChat.planCreation.week.longest")}
      >
        {(labelId) => <LongestPopover ctx={ctx} labelId={labelId} />}
      </Chip>
      <Chip
        {...common}
        id="ftp"
        label={ftpChip(props.text, props.draft.input.overrides.ftp, props.draft.ftp)}
        title={say("coachChat.planCreation.chip.ftpTitle")}
      >
        {(labelId) => <FtpPopover ctx={ctx} labelId={labelId} />}
      </Chip>
    </div>
  );
}
