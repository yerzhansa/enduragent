import type { Page } from "@playwright/test";

export interface Lost {
  readonly why: string;
  readonly at: string;
}

export async function watchFocusNeverLost(page: Page): Promise<() => Promise<readonly Lost[]>> {
  await page.evaluate(() => {
    const lost: { why: string; at: string }[] = [];
    const describe = (element: Element | null) =>
      element === null
        ? "null"
        : `${element.tagName.toLowerCase()} ${(element.textContent ?? "").trim().slice(0, 40)}`;
    const check = (why: string) => {
      const active = document.activeElement;
      const gone =
        !(active instanceof HTMLElement) ||
        active === document.body ||
        !active.isConnected ||
        !active.checkVisibility();
      if (gone) lost.push({ why, at: describe(active) });
    };
    const observer = new MutationObserver(() => queueMicrotask(() => check("mutation")));
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    const onFocusOut = () => queueMicrotask(() => check("focusout"));
    document.addEventListener("focusout", onFocusOut, true);
    let watching = true;
    const frame = () => {
      if (!watching) return;
      check("frame");
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    Object.assign(window, {
      stopFocusWatch: () => {
        watching = false;
        observer.disconnect();
        document.removeEventListener("focusout", onFocusOut, true);
        return lost;
      },
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { stopFocusWatch(): Lost[] }).stopFocusWatch());
}

export async function ringOnFocus(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return "no focus";
    const style = getComputedStyle(active);
    const outline = style.outlineStyle === "none" || style.outlineWidth === "0px";
    return outline && style.boxShadow === "none" ? "none" : `${style.outline} | ${style.boxShadow}`;
  });
}
