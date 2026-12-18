import { useLayoutEffect, useRef, type RefObject } from "react";
import { moveFocus } from "../focus-landing";

const PAGE_TITLE = '[data-page] h1[tabindex="-1"]';

interface Shown {
  readonly sheet: HTMLElement | null;
  readonly opener: string | null;
}

export function useFocusAfterClose(
  sheet: RefObject<HTMLElement | null>,
  opener: string | null,
): void {
  const shown = useRef<Shown>({ sheet: null, opener });
  useLayoutEffect(() => {
    shown.current = { sheet: sheet.current, opener };
  });
  useLayoutEffect(
    () => () => {
      const { sheet: node, opener: back } = shown.current;
      if (node === null) return;
      const found = back === null ? null : document.querySelector<HTMLElement>(back);
      const target = found === null || node.contains(found) ? null : found;
      moveFocus(target ?? document.querySelector<HTMLElement>(PAGE_TITLE), { leaving: node });
    },
    [],
  );
}
