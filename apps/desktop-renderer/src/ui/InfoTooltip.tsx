import { Popover } from "@base-ui/react/popover";
import { Info } from "lucide-react";
import {
  cloneElement,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";

type Reveal = "closed" | "peek" | "pinned";

function nextReveal(reveal: Reveal, open: boolean, reason: string, navigates: boolean): Reveal {
  if (reason === "trigger-press") {
    if (navigates) return "closed";
    return open || reveal === "peek" ? "pinned" : "closed";
  }
  if (reason === "trigger-hover") {
    if (open) return reveal === "closed" ? "peek" : reveal;
    return reveal === "peek" ? "closed" : reveal;
  }
  return open ? "peek" : "closed";
}

export function InfoTooltip(props: {
  readonly label: string;
  readonly title?: ReactNode;
  readonly children: ReactNode;
  readonly trigger?: ReactElement<AnchorHTMLAttributes<HTMLAnchorElement>>;
  readonly triggerContent?: ReactNode;
  readonly side?: "top" | "bottom" | "left" | "right";
}): ReactElement {
  const [reveal, setReveal] = useState<Reveal>("closed");
  const pointerFocus = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const customTrigger = props.trigger !== undefined;
  const trigger =
    props.trigger === undefined ? undefined : cloneElement(props.trigger, { role: "link" });

  function close(): void {
    if (popup.current?.contains(document.activeElement) === true) triggerRef.current?.focus();
    setReveal("closed");
  }

  function closeOnEscape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || reveal === "closed") return;
    event.stopPropagation();
    close();
  }

  return (
    <Popover.Root
      open={reveal !== "closed"}
      onOpenChange={(open, details) => {
        const next = nextReveal(reveal, open, details.reason, customTrigger);
        if (next === "closed") close();
        else setReveal(next);
      }}
    >
      <Popover.Trigger
        ref={triggerRef}
        render={trigger}
        nativeButton={!customTrigger}
        openOnHover
        data-slot="info-tooltip-trigger"
        aria-label={customTrigger ? undefined : props.label}
        className={
          customTrigger
            ? undefined
            : "grid size-6 shrink-0 appearance-none place-items-center bg-transparent p-0 text-ink-2 transition-colors hover:text-ink focus-visible:text-ink motion-reduce:transition-none"
        }
        onPointerDown={() => {
          pointerFocus.current = true;
        }}
        onPointerUp={() => {
          pointerFocus.current = false;
        }}
        onFocus={() => {
          if (!pointerFocus.current) {
            setReveal((current) => (current === "closed" ? "peek" : current));
          }
          pointerFocus.current = false;
        }}
        onKeyDown={closeOnEscape}
        onBlur={(event) => {
          if (popup.current?.contains(event.relatedTarget as Node | null) === true) return;
          setReveal((current) => (current === "peek" ? "closed" : current));
        }}
      >
        {props.triggerContent}
        <Info className="flex-none" size={14} strokeWidth={2.25} aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side={props.side ?? "top"} sideOffset={8} className="isolate z-50">
          <Popover.Popup
            ref={popup}
            data-slot="info-tooltip-content"
            aria-label={props.title === undefined ? props.label : undefined}
            className="w-[252px] rounded-ctl border border-line-2 bg-surface px-3 py-2.5 text-xs leading-relaxed text-ink-2 shadow-elev-3"
            initialFocus={false}
            finalFocus={false}
            onKeyDown={closeOnEscape}
          >
            {props.title === undefined ? null : (
              <Popover.Title render={<b />} className="mb-1 block font-medium text-ink">
                {props.title}
              </Popover.Title>
            )}
            <Popover.Description render={<div />}>{props.children}</Popover.Description>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
