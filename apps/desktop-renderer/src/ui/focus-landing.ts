export function focusLost(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body || !active.isConnected) {
    return true;
  }
  return typeof active.checkVisibility === "function" && !active.checkVisibility();
}

export function landFocus(target: HTMLElement | null): void {
  if (target !== null && focusLost()) target.focus();
}

export function isPageTitle(element: Element | null): boolean {
  return element instanceof HTMLHeadingElement && element.closest("[data-page-header]") !== null;
}

export function mayMoveFocus(pressedInside: Element | null): boolean {
  const active = document.activeElement;
  return focusLost() || isPageTitle(active) || (pressedInside?.contains(active) ?? false);
}

export function focusAwayFromPage(inside: Element | null): boolean {
  const page = inside?.closest("[data-page]");
  return focusLost() || page?.contains(document.activeElement) !== true;
}
