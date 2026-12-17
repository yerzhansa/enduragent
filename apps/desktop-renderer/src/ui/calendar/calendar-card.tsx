import { cn } from "@enduragent/ui";
import type { ReactElement } from "react";

export type Tone = "ok" | "warn" | "danger" | "brand" | "muted";

export interface WorkoutLook {
  readonly frame: "sent" | "plan-only" | "missed" | "ask" | "changed" | "ghost" | "ghost-alert";
  readonly detail: string | null;
  readonly status: { readonly tone: Tone; readonly text: string } | null;
  readonly opens: boolean;
}

export const FRAME: Record<WorkoutLook["frame"], string> = {
  sent: "border border-line bg-surface",
  "plan-only": "border border-dashed border-line-2 bg-transparent",
  missed: "border border-danger bg-danger/10 outline-2 outline-offset-1 outline-danger",
  ask: "border border-dashed border-brand bg-surface",
  changed: "border border-warn bg-warn/10 outline-2 outline-offset-1 outline-warn",
  ghost: "border border-dashed border-line-2 bg-transparent text-ink-2",
  "ghost-alert": "border border-dashed border-warn bg-warn/10 text-warn",
};

export const TONE: Record<Tone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  danger: "text-danger",
  brand: "text-brand",
  muted: "text-ink-2",
};

const LINE = "min-w-0 wrap-anywhere";

export const CARD = "flex w-full flex-col gap-0.5 rounded-ctl px-1.5 py-1 text-left text-xs";
export const OPENS = "cursor-pointer focus-visible:outline-2 focus-visible:outline-brand";
export const OPEN_TODAY =
  "aria-expanded:outline-2 aria-expanded:outline-offset-1 aria-expanded:outline-brand";

export function CardBody(props: {
  readonly name: string;
  readonly look: WorkoutLook;
  readonly was?: string | null;
}): ReactElement {
  const { look } = props;
  const ghost = look.frame === "ghost" || look.frame === "ghost-alert";
  return (
    <>
      <span className={cn(LINE, "font-semibold", ghost ? "line-through" : "text-ink")}>
        {props.name}
      </span>
      {look.detail === null ? null : (
        <span className={cn(LINE, look.frame === "ghost-alert" ? undefined : "text-ink-2")}>
          {look.detail}
        </span>
      )}
      {props.was == null ? null : <span className={cn(LINE, "text-ink-2")}>{props.was}</span>}
      {look.status === null ? null : (
        <span className={cn(LINE, ghost ? undefined : "font-semibold", TONE[look.status.tone])}>
          {look.status.text}
        </span>
      )}
    </>
  );
}
