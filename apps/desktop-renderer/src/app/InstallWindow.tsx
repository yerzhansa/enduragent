import { usePhrasebook } from "@enduragent/i18n/react";
import { useLayoutEffect, useRef, type ReactElement } from "react";
import { landFocus } from "../ui/focus-landing";
import type { InstallCall } from "../update/controller";
import { installWindowCopy } from "../update/update-copy";

export function InstallWindow(props: { readonly installCall: InstallCall }): ReactElement {
  const { say, tag } = usePhrasebook();
  const line = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => landFocus(line.current), []);
  const { text, detail } = installWindowCopy(props.installCall, say);
  return (
    <div className="col-span-full flex items-center justify-center px-8 text-center text-ink-2">
      <p ref={line} tabIndex={-1} lang={tag} className="focus:outline-none">
        {text}
        {detail === undefined ? null : <span className="mt-1 block text-xs">{detail}</span>}
      </p>
    </div>
  );
}
