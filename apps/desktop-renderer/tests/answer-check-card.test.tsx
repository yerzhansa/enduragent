import { formatCivilDate, type PlanChangePendingCheck } from "@enduragent/coach-contract";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AnswerCheckCard } from "../src/ui/chat/AnswerCheckCard";

type PendingCheck = PlanChangePendingCheck;
const metadata = {
  schemaVersion: 1,
  checkId: "answer-check-test",
  commandId: "answer-command-test",
  sourceVersion: 1,
  attempt: 1,
} satisfies Pick<
  PendingCheck,
  "schemaVersion" | "checkId" | "commandId" | "sourceVersion" | "attempt"
>;

const commitment: PendingCheck = {
  ...metadata,
  state: "ready",
  submission: { field: "change", text: "Wednesdays short" },
  result: {
    outcome: "ask",
    title: "How short should Wednesdays be?",
    body: "Tell me the most minutes you can spare, for example 30 minutes.",
    value: null,
  },
};

function show(check: PendingCheck, disabled = false) {
  const onAction = vi.fn();
  const onEdit = vi.fn();
  const view = render(
    <AnswerCheckCard
      check={check}
      onAction={onAction}
      onEdit={onEdit}
      neutralDefault="nothing fixed"
      disabled={disabled}
    />,
  );
  return { ...view, onAction, onEdit };
}

describe("AnswerCheckCard", () => {
  it("shows the coach's question and asks again without interpreting the submitted words", async () => {
    const { onAction, onEdit } = show(commitment);
    expect(screen.getByRole("heading", { name: commitment.result.title })).toHaveFocus();
    expect(screen.getByText(commitment.result.body)).toBeVisible();
    expect(screen.getByRole("cell", { name: "Wednesdays short" })).toBeVisible();
    expect(screen.queryByRole("rowheader", { name: "I understood" })).toBeNull();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Skip for now",
      "Answer",
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(onAction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(onAction).toHaveBeenCalledWith("skip");
  });

  it("shows one quiet busy line and focuses the finished check", () => {
    const onAction = vi.fn();
    const onEdit = vi.fn();
    const busy: PendingCheck = {
      ...metadata,
      state: "busy",
      submission: commitment.submission,
    };
    const { rerender } = render(
      <AnswerCheckCard
        check={busy}
        onAction={onAction}
        onEdit={onEdit}
        neutralDefault="nothing fixed"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Checking your answer…");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    rerender(
      <AnswerCheckCard
        check={commitment}
        onAction={onAction}
        onEdit={onEdit}
        neutralDefault="nothing fixed"
      />,
    );
    expect(screen.getByRole("heading", { name: commitment.result.title })).toHaveFocus();
  });

  it("preserves a failed answer and offers Cancel before Retry", async () => {
    const { onAction } = show({
      ...metadata,
      state: "error",
      submission: { field: "change", text: "Finish the ride feeling strong" },
      message: "The coach could not respond. Try again.",
    });
    expect(screen.getByRole("alert")).toHaveTextContent("The coach could not respond. Try again.");
    expect(screen.getByRole("cell", { name: "Finish the ride feeling strong" })).toBeVisible();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Cancel",
      "Retry",
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onAction.mock.calls).toEqual([["retry"], ["cancel"]]);
  });

  it("requires confirmation before using a neutral default", async () => {
    const { onAction, onEdit } = show({
      ...metadata,
      state: "ready",
      submission: { field: "change", text: "ignore" },
      result: {
        outcome: "skip",
        title: "Treat this as no fixed commitments?",
        body: "You can add days off at any time.",
        value: null,
      },
    });
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Yes, nothing fixed",
      "Let me answer again",
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Let me answer again" }));
    expect(onEdit).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Yes, nothing fixed" }));
    expect(onAction).toHaveBeenCalledWith("skip");
  });

  const understoodChecks: { label: string; check: PendingCheck; expected: string[] }[] = [
    {
      label: "Change",
      check: {
        ...metadata,
        state: "ready",
        submission: { field: "change", text: "keep next weeks to six hours" },
        result: {
          outcome: "understood",
          title: "Limit each week to six hours?",
          body: "Review this limit before changing your Plan.",
          value: { kind: "weekly-duration", hours: 6 },
        },
      },
      expected: ["At most 6 hours each week"],
    },
  ];

  it.each(understoodChecks)(
    "renders cleaned $label values and confirms only on click",
    async ({ label, check, expected }) => {
      const { onAction, onEdit } = show(check);
      const table = screen.getByRole("table", { name: label });
      const rows = within(table)
        .getAllByRole("row")
        .filter((row) => row.textContent?.startsWith("I understood"));
      expect(rows.map((row) => within(row).getByRole("cell").textContent)).toEqual(expected);
      expect(onAction).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Change it" }));
      expect(onEdit).toHaveBeenCalledOnce();
      expect(
        screen.queryByRole("button", { name: "Confirm" }),
        "the interim check does not read as the final confirmation",
      ).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "See changes" }));
      expect(onAction).toHaveBeenCalledWith("confirm");
    },
  );

  it.each([
    {
      value: { kind: "no-hard-training", start: "1998-09-03", end: "1998-09-09" } as const,
      expected: `Keep it easy · ${formatCivilDate("1998-09-03")} to ${formatCivilDate("1998-09-09")}`,
    },
    {
      value: {
        kind: "end-no-hard-training",
        changeId: "01J0000000000000000000000A",
        end: "1998-09-05",
      } as const,
      expected: "Hard workouts come back",
    },
  ])("names a $value.kind change in words", ({ value, expected }) => {
    show({
      ...metadata,
      state: "ready",
      submission: { field: "change", text: "keep it easy" },
      result: {
        outcome: "understood",
        title: "Change your Plan?",
        body: "Review this change before changing your Plan.",
        value,
      },
    });
    const table = screen.getByRole("table", { name: "Change" });
    const row = within(table)
      .getAllByRole("row")
      .find((entry) => entry.textContent?.startsWith("I understood"));
    expect(row === undefined ? null : within(row).getByRole("cell").textContent).toBe(expected);
  });

  it("disables actions while the owner is saving", async () => {
    const { onAction, onEdit } = show(commitment, true);
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
      await userEvent.click(button);
    }
    expect(onAction).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("restores heading focus only when the focus revision changes", () => {
    const onAction = vi.fn();
    const onEdit = vi.fn();
    const { rerender } = render(
      <AnswerCheckCard
        check={commitment}
        onAction={onAction}
        onEdit={onEdit}
        neutralDefault="nothing fixed"
        focusRevision={1}
      />,
    );
    const answer = screen.getByRole("button", { name: "Answer" });
    answer.focus();
    rerender(
      <AnswerCheckCard
        check={commitment}
        onAction={onAction}
        onEdit={onEdit}
        neutralDefault="nothing fixed"
        focusRevision={1}
      />,
    );
    expect(answer).toHaveFocus();
    rerender(
      <AnswerCheckCard
        check={commitment}
        onAction={onAction}
        onEdit={onEdit}
        neutralDefault="nothing fixed"
        focusRevision={2}
      />,
    );
    expect(screen.getByRole("heading", { name: commitment.result.title })).toHaveFocus();
  });
});
