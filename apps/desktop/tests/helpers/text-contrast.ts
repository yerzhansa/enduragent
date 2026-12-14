import type { Locator, Page } from "@playwright/test";

export function contrastOf(element: Element): number {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) throw new TypeError("No 2D canvas to read colours");
  const luminance = (css: string): number => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
    const [lr, lg, lb] = [r, g, b].map((channel) => {
      const c = channel / 255;
      return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (lr ?? 0) + 0.7152 * (lg ?? 0) + 0.0722 * (lb ?? 0);
  };
  const box = element.getBoundingClientRect();
  const back = document
    .elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    .find((under) => getComputedStyle(under).backgroundColor !== "rgba(0, 0, 0, 0)");
  if (back === undefined) throw new TypeError("No background behind the text");
  const fore = luminance(getComputedStyle(element).color);
  const behind = luminance(getComputedStyle(back).backgroundColor);
  return (Math.max(fore, behind) + 0.05) / (Math.min(fore, behind) + 0.05);
}

export async function textContrast(text: Locator): Promise<number> {
  return text.evaluate(contrastOf);
}

export interface FleetingText {
  readonly fontSize: string;
  readonly ratio: number;
}

export async function watchFleetingText(
  page: Page,
  text: string,
): Promise<() => Promise<FleetingText | null>> {
  const key = `fleeting-text:${text}`;
  const watch = (name: string, wanted: string, measure: (element: Element) => number): void => {
    const store = window as unknown as Record<string, unknown>;
    const observer = new MutationObserver(() => {
      const found = [...document.querySelectorAll("p, span, div")].find(
        (element) => element.childElementCount === 0 && element.textContent === wanted,
      );
      if (found === undefined) return;
      observer.disconnect();
      store[name] = { fontSize: getComputedStyle(found).fontSize, ratio: measure(found) };
    });
    observer.observe(document.body, { childList: true, subtree: true });
  };
  await page.evaluate(
    `(${watch.toString()})(${JSON.stringify(key)}, ${JSON.stringify(text)}, ${contrastOf.toString()})`,
  );
  return () =>
    page.evaluate(
      (name) =>
        ((window as unknown as Record<string, unknown>)[name] ?? null) as FleetingText | null,
      key,
    );
}
