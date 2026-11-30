import type { PlanCalendarFtpRead, PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import { createFtpController, type FtpPanelState } from "../src/activity-review/ftp-controller";

function read(extra: Partial<PlanCalendarFtpRead> = {}): PlanCalendarFtpRead {
  return {
    status: "ftp",
    todayDateKey: 19980819,
    current: { watts: 282, dateKey: 19980713, source: "intervals" },
    history: [{ watts: 282, dateKey: 19980713, source: "intervals" }],
    estimates: [],
    chart: { startDateKey: 19980221, endDateKey: 19980819, steps: [] },
    proposal: {
      kind: "shown",
      watts: 291,
      shownOnDateKey: 19980819,
      percent: 3,
      basis: {
        kind: "drift",
        direction: "above",
        sinceDateKey: 19980806,
        lowWatts: 291,
        highWatts: 291,
        lowestWatts: 291,
        ride: null,
      },
    },
    outcome: "none",
    ...extra,
  };
}

function written(
  watts: number,
  outcome: PlanCalendarFtpRead["outcome"] = "written",
): PlanCalendarFtpRead {
  const line = { watts, dateKey: 19980819, source: "intervals" } as const;
  return read({
    current: line,
    history: [{ watts: 282, dateKey: 19980713, source: "intervals" }, line],
    proposal: { kind: "none" },
    outcome,
  });
}

function sheetRead(state: FtpPanelState | undefined): PlanCalendarFtpRead | null {
  return state?.kind === "ready" &&
    state.open &&
    state.sheetRead !== "checking" &&
    state.sheetRead !== "failed"
    ? state.read
    : null;
}

function harness(reads: (() => Promise<PlanCalendarRpcResult>)[] = []) {
  const states: FtpPanelState[] = [];
  const answer = vi.fn(async (): Promise<PlanCalendarRpcResult> => read({ outcome: "none" }));
  const written = vi.fn();
  const reader = vi.fn(async () => (reads.shift() ?? (async () => read()))());
  const controller = createFtpController({
    read: reader,
    answer,
    publish: (state) => states.push(state),
    written,
  });
  return { controller, states, answer, written, reader, last: () => states.at(-1) };
}

describe("the FTP panel controller", () => {
  it("reads the FTP, opens the panel with a fresh read and closes it", async () => {
    const test = harness([async () => read(), async () => read({ proposal: { kind: "none" } })]);
    await test.controller.load();
    expect(test.last()).toMatchObject({ kind: "ready", open: false, notice: "none" });
    test.controller.open();
    expect(test.last()).toMatchObject({ kind: "ready", open: true });
    await vi.waitFor(() =>
      expect(test.last()).toMatchObject({ open: true, read: { proposal: { kind: "none" } } }),
    );
    test.controller.close();
    expect(test.last()).toMatchObject({ kind: "ready", open: false });
  });

  it("loads when the panel opens before the first read, and says when it cannot", async () => {
    const test = harness([() => Promise.reject(new Error("offline"))]);
    test.controller.open();
    await vi.waitFor(() => expect(test.last()).toEqual({ kind: "unavailable", open: true }));
  });

  it("answers with the proposal the panel showed, one answer at a time", async () => {
    const test = harness();
    await test.controller.load();
    test.controller.open();
    await vi.waitFor(() => expect(sheetRead(test.last())).not.toBeNull());
    let finish: (value: PlanCalendarRpcResult) => void = () => undefined;
    test.answer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = test.controller.answer("use");
    expect(test.last()).toMatchObject({ busy: "use" });
    await test.controller.answer("keep");
    test.controller.close();
    expect(test.last()).toMatchObject({ busy: "use", open: true });
    finish(read({ outcome: "unavailable" }));
    await pending;
    expect(test.answer).toHaveBeenCalledExactlyOnceWith({
      answer: "use",
      expected: { kind: "shown", watts: 291 },
    });
    expect(test.last()).toMatchObject({ busy: null, notice: "unavailable" });
  });

  it("asks the page to read the rides again after a write", async () => {
    const test = harness();
    await test.controller.load();
    test.answer.mockResolvedValueOnce(read({ outcome: "written", proposal: { kind: "none" } }));
    await test.controller.answer("keep");
    expect(test.written).toHaveBeenCalledOnce();
  });

  it("says nothing changed when the app does not answer", async () => {
    const test = harness();
    await test.controller.load();
    test.answer.mockRejectedValueOnce(new Error("gone"));
    await test.controller.answer("confirm");
    expect(test.last()).toMatchObject({ busy: null, notice: "failed" });
  });

  it("sends no answer without a proposal", async () => {
    const test = harness([async () => read({ proposal: { kind: "none" } })]);
    await test.controller.load();
    await test.controller.answer("keep");
    expect(test.answer).not.toHaveBeenCalled();
  });

  it("shows the loading line, not the earlier read, until the read on open lands", async () => {
    let finish: (value: PlanCalendarRpcResult) => void = () => undefined;
    const test = harness([
      async () => read(),
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    ]);
    await test.controller.load();
    test.controller.open();
    expect(sheetRead(test.last())).toBeNull();
    await test.controller.answer("use");
    expect(test.answer).not.toHaveBeenCalled();
    finish(read({ proposal: { kind: "none" } }));
    await vi.waitFor(() =>
      expect(sheetRead(test.last())).toMatchObject({ proposal: { kind: "none" } }),
    );
  });

  it("says the FTP could not be read when the read on open fails, without showing the earlier read, and keeps it for the page", async () => {
    const test = harness([async () => read(), () => Promise.reject(new Error("offline"))]);
    await test.controller.load();
    test.controller.open();
    await vi.waitFor(() =>
      expect(test.last()).toMatchObject({
        kind: "ready",
        open: true,
        sheetRead: "failed",
        read: { current: { watts: 282 }, proposal: { kind: "shown" } },
      }),
    );
    expect(sheetRead(test.last())).toBeNull();
    await test.controller.answer("use");
    expect(test.answer).not.toHaveBeenCalled();
  });

  it("keeps a background read from overwriting an answer in flight or the FTP it wrote, and reads once the answer lands", async () => {
    let finishAnswer: (value: PlanCalendarRpcResult) => void = () => undefined;
    const test = harness([
      async () => read(),
      async () => read(),
      async () => written(291, "none"),
    ]);
    await test.controller.load();
    test.controller.open();
    await vi.waitFor(() => expect(sheetRead(test.last())).not.toBeNull());
    test.answer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishAnswer = resolve;
        }),
    );
    const pending = test.controller.answer("use");
    await test.controller.load();
    expect(test.last()).toMatchObject({ busy: "use" });
    expect(test.reader, "a read went out while the answer was in flight").toHaveBeenCalledTimes(2);
    finishAnswer(written(291));
    await pending;
    await vi.waitFor(() => expect(test.reader).toHaveBeenCalledTimes(3));
    await vi.waitFor(() =>
      expect(test.last()).toMatchObject({
        busy: null,
        notice: "written",
        read: { current: { watts: 291 }, proposal: { kind: "none" } },
      }),
    );
  });

  it("reads again once an answer that wrote nothing lands, when a read was asked for while it was in flight", async () => {
    let finishAnswer: (value: PlanCalendarRpcResult) => void = () => undefined;
    const test = harness([
      async () => read(),
      async () => read(),
      async () => written(300, "none"),
    ]);
    await test.controller.load();
    test.controller.open();
    await vi.waitFor(() => expect(test.reader).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    test.answer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishAnswer = resolve;
        }),
    );
    const pending = test.controller.answer("use");
    await test.controller.load();
    finishAnswer(read({ outcome: "unavailable" }));
    await pending;
    expect(test.answer).toHaveBeenCalledOnce();
    expect(test.written).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(test.last()).toMatchObject({ busy: null, read: { current: { watts: 300 } } }),
    );
  });

  it("keeps the written notice while the FTP stays the one written, and drops it once a later read brings another", async () => {
    const test = harness([
      async () => read(),
      async () => read(),
      async () => written(291, "none"),
      async () => written(300, "none"),
    ]);
    await test.controller.load();
    test.controller.open();
    await vi.waitFor(() => expect(test.reader).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    test.answer.mockResolvedValueOnce(written(291));
    await test.controller.answer("use");
    expect(test.last()).toMatchObject({ notice: "written" });
    await test.controller.load();
    expect(test.last()).toMatchObject({ notice: "written", read: { current: { watts: 291 } } });
    await test.controller.load();
    expect(test.last()).toMatchObject({ notice: "none", read: { current: { watts: 300 } } });
  });
});
