import type { PlanCreationCardModel } from "@enduragent/coach-contract";
import { readdir, readFile } from "node:fs/promises";
import { posix, resolve, sep } from "node:path";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_CHAT_SURFACE } from "../src/state/chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { Page } from "../src/ui/Page";
import { ChatView } from "../src/ui/chat/ChatView";
import { renderLocalized } from "./language-harness";

const sourceRoot = resolve(import.meta.dirname, "..", "src");

const activePlanCreation: PlanCreationCardModel = {
  creationId: "creation-header",
  version: 1,
  status: "in-progress",
  draft: null,
  draftStale: false,
  calendarWindow: null,
  pendingCheck: null,
  pendingCommitment: null,
  readiness: "incomplete",
  answeredSummaries: [],
  openQuestion: {
    kind: "plan-length-question",
    step: { current: 1, total: 9 },
    prompt: "Choose a Plan length",
    options: [{ weeks: 4, label: "Four weeks", detail: "A short training block" }],
  },
};

async function sourceFiles(): Promise<readonly string[]> {
  const entries = await readdir(sourceRoot, { recursive: true });
  return entries
    .filter((entry) => /\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry))
    .map((entry) => entry.split(sep).join(posix.sep))
    .sort();
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({ chat: EMPTY_CHAT_SURFACE });
  });
});

describe("one-row desktop page header", () => {
  it("renders a fixed 52 px single-row header with non-wrapping title and actions, container-queried subtitle, and full accessible description", () => {
    render(
      <Page
        title="Activity review"
        subtitle="Thu 9 Jul · Synthetic road ride · no Plan"
        action={
          <div className="flex shrink-0 flex-nowrap items-center gap-2">
            <button type="button">Show in calendar</button>
            <button type="button">Ask the coach about this ride</button>
          </div>
        }
      >
        <p>Body</p>
      </Page>,
    );

    const region = screen.getByRole("region", { name: "Activity review" });
    expect(region).toHaveAccessibleDescription("Thu 9 Jul · Synthetic road ride · no Plan");

    const header = region.querySelector<HTMLElement>("[data-page-header]");
    expect(header).not.toBeNull();
    expect(header).toHaveClass("flex", "h-13", "min-w-0", "flex-none", "items-center");

    const heading = screen.getByRole("heading", { level: 1, name: "Activity review" });
    expect(heading).toHaveClass("shrink-0", "whitespace-nowrap");

    const slot = region.querySelector<HTMLElement>("[data-page-subtitle]");
    const subtitle = region.querySelector<HTMLElement>("[data-page-subtitle-text]");
    expect(slot).not.toBeNull();
    expect(slot).toHaveClass("@container/page-subtitle", "min-w-0", "flex-1");
    expect(subtitle).not.toBeNull();
    expect(subtitle).toHaveClass("block", "truncate", "@max-[7rem]/page-subtitle:sr-only");
    expect(subtitle).toHaveAttribute("title", "Thu 9 Jul · Synthetic road ride · no Plan");
    expect(subtitle).toHaveTextContent("Thu 9 Jul · Synthetic road ride · no Plan");

    const actions = region.querySelector<HTMLElement>("[data-page-header-actions]");
    expect(actions).not.toBeNull();
    expect(actions).toHaveClass("ml-auto", "shrink-0", "flex-nowrap", "whitespace-nowrap");
  });

  it("omits the subtitle slot and aria-describedby when subtitle is absent or blank", () => {
    const view = render(
      <Page title="Past chats">
        <p>Body</p>
      </Page>,
    );

    const region = screen.getByRole("region", { name: "Past chats" });
    expect(region).not.toHaveAttribute("aria-describedby");
    expect(region.querySelector("[data-page-subtitle]")).toBeNull();

    view.rerender(
      <Page title="Past chats" subtitle="   ">
        <p>Body</p>
      </Page>,
    );
    expect(region).not.toHaveAttribute("aria-describedby");
    expect(region.querySelector("[data-page-subtitle]")).toBeNull();
  });

  it("wires ChatView header subtitle into the Chat region accessible description with container-query sr-only hiding", () => {
    act(() => {
      useEnduragentStore.setState({
        chat: { ...EMPTY_CHAT_SURFACE, planCreation: activePlanCreation },
      });
    });

    renderLocalized(<ChatView />);

    const region = screen.getByRole("region", { name: "Coach" });
    const subtitle = region.querySelector<HTMLElement>("[data-page-subtitle-text]");
    expect(subtitle).not.toBeNull();
    expect(subtitle).toHaveClass("block", "truncate", "@max-[7rem]/page-subtitle:sr-only");
    expect(subtitle?.parentElement).toHaveClass("@container/page-subtitle", "min-w-0", "flex-1");
    expect(region).toHaveAttribute("aria-describedby", subtitle?.id);
    expect(region).toHaveAccessibleDescription(subtitle?.textContent ?? "");

    const actions = region.querySelector<HTMLElement>("[data-page-header-actions]");
    expect(actions).not.toBeNull();
    expect(actions).toHaveClass("shrink-0", "flex-nowrap", "whitespace-nowrap");
  });

  it("routes every desktop view through the shared desktop Page component rather than raw @enduragent/ui Page", async () => {
    const directImports: string[] = [];
    for (const file of await sourceFiles()) {
      const source = await readFile(resolve(sourceRoot, file), "utf8");
      if (/import\s*\{[^}]*\bPage\b[^}]*\}\s*from\s*["']@enduragent\/ui["']/u.test(source)) {
        directImports.push(file);
      }
    }
    expect(directImports).toEqual([]);
  });
});
