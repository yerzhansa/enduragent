import type { Locator } from "@playwright/test";

/** WCAG contrast of the text's painted colour against the nearest opaque background behind it. */
export async function textContrast(text: Locator): Promise<number> {
  return text.evaluate((element) => {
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
    let back: Element | null = element;
    while (back !== null && getComputedStyle(back).backgroundColor === "rgba(0, 0, 0, 0)") {
      back = back.parentElement;
    }
    if (back === null) throw new TypeError("No background behind the text");
    const fore = luminance(getComputedStyle(element).color);
    const behind = luminance(getComputedStyle(back).backgroundColor);
    return (Math.max(fore, behind) + 0.05) / (Math.min(fore, behind) + 0.05);
  });
}
