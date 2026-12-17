import { cn } from "@enduragent/ui";
import {
  useId,
  type KeyboardEventHandler,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";

export function HeaderSubtitle(props: {
  readonly id?: string;
  readonly title?: string;
  readonly className?: string;
  readonly textClassName?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <span
      className={cn("@container/page-subtitle relative block min-w-0 flex-1", props.className)}
      data-page-subtitle=""
    >
      <span
        id={props.id}
        className={cn(
          "block truncate text-xs text-ink-2 @max-[7rem]/page-subtitle:sr-only",
          props.textClassName,
        )}
        title={props.title}
        data-page-subtitle-text=""
      >
        {props.children}
      </span>
    </span>
  );
}

export function Page(props: {
  readonly title: string;
  readonly subtitle?: string;
  readonly busy?: boolean;
  readonly action?: ReactNode;
  readonly className?: string;
  readonly contentMode?: "scroll" | "workspace";
  readonly onKeyDown?: KeyboardEventHandler<HTMLElement>;
  readonly ref?: Ref<HTMLElement>;
  readonly titleRef?: Ref<HTMLHeadingElement>;
  readonly titleClassName?: string;
  readonly children: ReactNode;
}): ReactElement {
  const generatedSubtitleId = useId();
  const hasSubtitle = props.subtitle !== undefined && props.subtitle.trim().length > 0;
  const subtitleId = hasSubtitle ? generatedSubtitleId : undefined;

  return (
    <section
      ref={props.ref}
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", props.className)}
      aria-label={props.title}
      aria-describedby={subtitleId}
      aria-busy={props.busy === true ? "true" : undefined}
      onKeyDown={props.onKeyDown}
      data-page=""
    >
      <div
        className="flex h-13 min-w-0 flex-none items-center gap-row border-b border-line px-5"
        data-page-header=""
      >
        <h1
          ref={props.titleRef}
          className={cn(
            "m-0 shrink-0 whitespace-nowrap text-sm font-semibold tracking-normal",
            props.titleClassName,
          )}
          tabIndex={props.titleRef === undefined ? undefined : -1}
        >
          {props.title}
        </h1>
        {!hasSubtitle ? null : (
          <HeaderSubtitle id={subtitleId} title={props.subtitle}>
            {props.subtitle}
          </HeaderSubtitle>
        )}
        {props.action === undefined ? null : (
          <div
            className="ml-auto flex shrink-0 flex-nowrap items-center gap-inset whitespace-nowrap"
            data-page-header-actions=""
          >
            {props.action}
          </div>
        )}
      </div>
      <div
        className={cn(
          "min-h-0 flex-1",
          props.contentMode === "workspace"
            ? "overflow-hidden"
            : "overscroll-contain overflow-auto pt-7 pb-10",
        )}
        data-page-scroll={props.contentMode === "workspace" ? undefined : ""}
      >
        <div
          className={cn(
            props.contentMode === "workspace"
              ? "h-full min-h-0"
              : "mx-auto w-[min(680px,calc(100%-64px))]",
          )}
        >
          {props.children}
        </div>
      </div>
    </section>
  );
}
