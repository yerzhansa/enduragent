import { isUsageControlId } from "./control-ids";
import type { UsageEventRecorder } from "./types";

export const USAGE_CONTROL_ATTRIBUTE = "data-usage";

function isOff(control: Element): boolean {
  return (
    control.getAttribute("aria-disabled") === "true" ||
    control.hasAttribute("data-disabled") ||
    ("disabled" in control && control.disabled === true)
  );
}

export function followControlUse(
  root: Pick<Document, "addEventListener" | "removeEventListener">,
  recorder: UsageEventRecorder,
): () => void {
  const onClick = (event: Event): void => {
    const control =
      event.target instanceof Element ? event.target.closest(`[${USAGE_CONTROL_ATTRIBUTE}]`) : null;
    const id = control?.getAttribute(USAGE_CONTROL_ATTRIBUTE);
    if (control === null || id === null || id === undefined) return;
    if (!isUsageControlId(id) || isOff(control)) return;
    recorder.record({ name: "control_used", properties: { control: id } });
  };
  root.addEventListener("click", onClick, { capture: true });
  return () => root.removeEventListener("click", onClick, { capture: true });
}
