import { act, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IDLE_FIRST_SYNC } from "../src/state/chat-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { TrainingContextPanel } from "../src/ui/chat/TrainingContextPanel";
import { renderLocalized as render } from "./language-harness";

function section(label: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: label });
  const element = heading.closest("section");
  if (element === null) throw new TypeError(`${label} section missing`);
  return element;
}

describe("Training context before the first rides arrive", () => {
  afterEach(() => {
    useEnduragentStore.setState({ firstSync: IDLE_FIRST_SYNC, training: EMPTY_TRAINING_SURFACE });
  });

  it("Board 6b: says Waiting for training data with no rides, and Board 6a: Syncing rides… while the first sync runs", () => {
    useEnduragentStore.setState({ training: { ...EMPTY_TRAINING_SURFACE, status: "ready" } });
    render(<TrainingContextPanel />);
    for (const label of ["Recent load", "Cycling anchor"]) {
      expect(within(section(label)).getByText("Waiting for training data")).toBeInTheDocument();
    }

    act(() => useEnduragentStore.setState({ firstSync: { status: "syncing" } }));
    for (const label of ["Recent load", "Cycling anchor"]) {
      expect(within(section(label)).getByText("Syncing rides…")).toBeInTheDocument();
    }
    expect(screen.getAllByText("Syncing rides…")).toHaveLength(2);

    act(() => useEnduragentStore.setState({ firstSync: { status: "ready" } }));
    expect(screen.queryByText("Syncing rides…")).toBeNull();
  });
});
