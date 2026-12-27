import { isUsageControlId, type UsageControlId } from "./control-ids";
import type { UsageEventRecorder } from "./types";

export const USAGE_CONTROL_ATTRIBUTE = "data-usage";

const INFO_TRIGGER = '[data-slot="info-tooltip-trigger"]';
const CONFIRMATION = "[data-inline-confirmation]";

function isOff(control: Element): boolean {
  return (
    control.getAttribute("aria-disabled") === "true" ||
    control.hasAttribute("data-disabled") ||
    ("disabled" in control && control.disabled === true)
  );
}

interface PressedControl {
  readonly element: Element;
  readonly id: UsageControlId;
}

function namedControl(target: Element): PressedControl | null {
  const element = target.closest(`[${USAGE_CONTROL_ATTRIBUTE}]`);
  const id = element?.getAttribute(USAGE_CONTROL_ATTRIBUTE);
  if (element === null || id === null || id === undefined || !isUsageControlId(id)) return null;
  return { element, id };
}

function libraryControl(target: Element): PressedControl | null {
  const info = target.closest(INFO_TRIGGER);
  if (info !== null) return { element: info, id: "shell.info.open" };
  const button = target.closest("button");
  const confirmation = button?.closest(CONFIRMATION);
  if (button === null || confirmation === null || confirmation === undefined) return null;
  const cancels = confirmation.querySelector("button") === button;
  return {
    element: button,
    id: cancels ? "shell.confirmation.cancel" : "shell.confirmation.confirm",
  };
}

export function followControlUse(
  root: Pick<Document, "addEventListener" | "removeEventListener">,
  recorder: UsageEventRecorder,
): () => void {
  const onClick = (event: Event): void => {
    if (!(event.target instanceof Element)) return;
    const control = namedControl(event.target) ?? libraryControl(event.target);
    if (control === null || isOff(control.element)) return;
    recorder.record({ name: "control_used", properties: { control: control.id } });
  };
  root.addEventListener("click", onClick, { capture: true });
  return () => root.removeEventListener("click", onClick, { capture: true });
}
