import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { highlightText, markSearchMatches } from "../src/ui/chat/search-marks";

function host(html: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = html;
  return element;
}

function marked(root: HTMLElement): string[] {
  return [...root.querySelectorAll("mark[data-search-mark]")].map(
    (mark) => `${mark.hasAttribute("data-current") ? "*" : ""}${mark.textContent ?? ""}`,
  );
}

describe("search marks", () => {
  it("marks every phrase match in athlete text and outlines the first when current", () => {
    const { container } = render(
      <p>
        {highlightText("Done the long ride. Another Long-ride soon.", {
          terms: ["long", "ri"],
          current: true,
        })}
      </p>,
    );
    expect(marked(container)).toEqual(["*long ride", "Long-ride"]);
    expect(container.textContent).toBe("Done the long ride. Another Long-ride soon.");
    expect(container.querySelector("mark[data-current]")?.className).toContain("outline-brand");
  });

  it("marks coach markdown across inline elements and paragraph breaks without joining words", () => {
    const root = host(
      "<p>Keep the <strong>long</strong> ride easy.</p><p>long</p><p>ride</p><p>long</p><p>rides</p>",
    );
    markSearchMatches(root, { terms: ["long", "ride"], current: false });
    expect(marked(root)).toEqual(["long", " ride", "long", "ride", "long", "rides"]);
    expect(root.querySelector("strong mark")?.textContent).toBe("long");
    markSearchMatches(root, { terms: ["longride"], current: false });
    expect(marked(root)).toEqual([]);
  });

  it("folds case and accents, replaces old marks and clears them", () => {
    const root = host("<p>Café at the CAFE, then a cafe stop.</p>");
    markSearchMatches(root, { terms: ["café"], current: true });
    expect(marked(root)).toEqual(["*Café", "CAFE", "cafe"]);
    markSearchMatches(root, { terms: ["stop"], current: false });
    expect(marked(root)).toEqual(["stop"]);
    markSearchMatches(root, null);
    expect(marked(root)).toEqual([]);
    expect(root.innerHTML).toBe("<p>Café at the CAFE, then a cafe stop.</p>");
  });
});
