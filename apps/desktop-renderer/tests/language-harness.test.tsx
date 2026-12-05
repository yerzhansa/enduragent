import { act, screen } from "@testing-library/react";
import { useEffect, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { renderWithLanguage } from "./language-harness";

function stallAfterEveryZeroDelayTimer(stallMs: number): void {
  const realSetTimeout = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    handler: () => void,
    delay?: number,
    ...rest: unknown[]
  ) => {
    const id = realSetTimeout(handler, delay, ...rest);
    if ((delay ?? 0) === 0) {
      const until = performance.now() + stallMs;
      while (performance.now() < until);
    }
    return id;
  }) as typeof setTimeout);
}

function ActiveView(): ReactElement {
  return <p>{useEnduragentStore((state) => state.activeView)}</p>;
}

describe("renderWithLanguage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useEnduragentStore.setState({ activeView: "chat" });
  });

  it("returns after the rendered tree's effects ran, even when the runner stalls after a zero-delay timer", async () => {
    let effectsRan = false;
    function Probe(): ReactElement {
      useEffect(() => {
        effectsRan = true;
      }, []);
      return <p>probe</p>;
    }
    stallAfterEveryZeroDelayTimer(3);

    await renderWithLanguage(<Probe />);

    expect(effectsRan).toBe(true);
  });

  it("re-renders on a store update made right after it returns, even when the runner stalls", async () => {
    useEnduragentStore.setState({ activeView: "chat" });
    stallAfterEveryZeroDelayTimer(3);
    await renderWithLanguage(<ActiveView />);
    vi.restoreAllMocks();

    act(() => {
      useEnduragentStore.setState({ activeView: "calendar" });
    });

    expect(screen.getByText("calendar")).toBeInTheDocument();
  });
});
