// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { createElement, Fragment } from "react";
import { describe, expect, it } from "vitest";
import { coachMarkdown, MARKDOWN_LIMITS } from "../src/coach-chat/markdown";

function show(source: string, limits = MARKDOWN_LIMITS): HTMLElement {
  return render(createElement(Fragment, null, coachMarkdown(source, limits))).container;
}

function texts(root: HTMLElement, selector: string): (string | null)[] {
  return [...root.querySelectorAll(selector)].map((node) => node.textContent);
}

describe("the Markdown of a Coach reply", () => {
  it("shows each block and inline form that the Coach uses", () => {
    const root = show(`# Today

Build **steadily**, recover *fully*, and ~~skip~~ adjust \`carefully\`.
Keep the cadence
comfortable.

- Easy start
- Smooth finish

3. Warm up
4. Ride

\`\`\`text
const effort = "easy";
\`\`\`

| Session | Goal |
| --- | --- |
| Endurance | **Steady** |
| \`left|right\` | Short \\| sharp |

[Training guide](HTTPS://EXAMPLE.TEST:443/a/../guide)`);

    expect(texts(root, "h1")).toEqual(["Today"]);
    expect(texts(root, "strong")).toEqual(["steadily", "Steady"]);
    expect(texts(root, "em")).toEqual(["fully"]);
    expect(texts(root, "del")).toEqual(["skip"]);
    expect(root.querySelectorAll("p br")).toHaveLength(2);
    expect(texts(root, "ul > li")).toEqual(["Easy start", "Smooth finish"]);
    expect(texts(root, "ol[start='3'] > li")).toEqual(["Warm up", "Ride"]);
    expect(texts(root, "pre > code[data-language='text']")).toEqual(['const effort = "easy";']);
    expect(texts(root, "div.overflow-x-auto > table th[scope='col']")).toEqual(["Session", "Goal"]);
    expect(texts(root, "td")).toEqual(["Endurance", "Steady", "left|right", "Short | sharp"]);
    const link = root.querySelector("a");
    expect(link?.textContent).toBe("Training guide");
    expect(link?.getAttribute("href")).toBe("https://example.test/guide");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("keeps raw HTML and image forms as text", () => {
    const source =
      '<script>globalThis.executed = true</script> <img src="https://attacker.invalid/pixel"> ![route](https://attacker.invalid/route.png)';
    const root = show(source);
    expect(root.textContent).toBe(source);
    expect(root.querySelector("script, img, a")).toBeNull();
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,unsafe",
    "mailto:coach@example.test",
    "/relative",
    "//example.test/path",
    "https://user@example.test/path",
    "https://user:secret@example.test/path",
    " https://example.test/path",
    "https://example.test/path\u007f",
    "http://",
  ])("shows an unsafe link as text: %s", (destination) => {
    const source = `[unsafe](${destination})`;
    const root = show(source);
    expect(root.textContent).toBe(source);
    expect(root.querySelector("a")).toBeNull();
  });

  it("reads brackets and escapes in a link", () => {
    const root = show(
      "[Foo](https://en.wikipedia.org/wiki/Foo_(bar)) [plan\\]](https://example.test/a\\(b\\))",
    );
    expect(texts(root, "a")).toEqual(["Foo", "plan]"]);
    expect([...root.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([
      "https://en.wikipedia.org/wiki/Foo_(bar)",
      "https://example.test/a(b)",
    ]);
  });

  it("does not read interval math or identifiers as emphasis", () => {
    const source = "Do 3 * 8 reps, then 2 * 20min with threshold_power_zone and a*b*c.";
    const root = show(source);
    expect(root.textContent).toBe(source);
    expect(root.querySelector("em")).toBeNull();
  });

  it.each([
    "A cumulative **strong response",
    "A cumulative *emphasis response",
    "A cumulative ~~strike response",
    "A cumulative `code response",
    "A cumulative [link](https://example.test",
    "```ts\n# not a heading\n[not a link](https://example.test/)",
    `${"[".repeat(8_000)}still streaming`,
    `\`\`\`text\n${"# still inert fence content\n".repeat(3_000)}`,
  ])("shows unfinished text of a running reply as it is", (source) => {
    const root = show(source);
    expect(root.textContent).toBe(source);
    expect(root.querySelector("h1, a, em, strong, del")).toBeNull();
  });

  it.each([{ sourceCharacters: 3 }, { workUnits: 1 }, { nodes: 1 }])(
    "shows the whole source when it is over a limit: %o",
    (limit) => {
      const source = "## **complete source**";
      const root = show(source, { ...MARKDOWN_LIMITS, ...limit });
      expect(root.textContent).toBe(source);
      expect(root.querySelector("*")).toBeNull();
    },
  );
});
