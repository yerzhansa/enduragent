import { renderLocalized as render } from "./language-harness";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  PlanCalendarRideIntervals,
  PlanCalendarRideLaps,
  PlanCalendarRideRow,
} from "@enduragent/coach-contract";
import { RIDE_ROWS_NONE, type RideRowsState } from "../src/activity-review/ride-rows-controller";
import { useEnduragentStore } from "../src/state/store";
import { RideRows } from "../src/ui/activity-review/RideRows";
import { TODAY, ride, rideId } from "./activity-review-fixture";
import { INTERVAL_ROWS, LAP_ROWS, rideRow } from "./ride-rows-fixture";

const RIDE = rideId("a");
const LAPS: PlanCalendarRideLaps = { kind: "rows", rows: [...LAP_ROWS] };
const INTERVALS: PlanCalendarRideIntervals = {
  kind: "rows",
  source: "intervals-icu",
  rows: [...INTERVAL_ROWS],
};

function ready(
  laps: PlanCalendarRideLaps = LAPS,
  intervals: PlanCalendarRideIntervals = INTERVALS,
  retrying = false,
): RideRowsState {
  return { kind: "ready", activityId: RIDE, laps, intervals, retrying };
}

function show(state: RideRowsState, waitingForFile = false) {
  act(() => useEnduragentStore.setState({ rideRows: state }));
  return render(<RideRows ride={ride("a", TODAY)} waitingForFile={waitingForFile} />);
}

function section(name: "Laps" | "Intervals"): HTMLElement {
  return screen.getByRole("region", { name });
}

function cells(row: HTMLElement): (string | null)[] {
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

afterEach(() => {
  act(() => useEnduragentStore.setState({ rideRows: RIDE_ROWS_NONE, retryRideRows: null }));
});

describe("laps and intervals on the ride page", () => {
  it("shows nothing for a ride whose rows were not asked for", () => {
    const { container } = show({ kind: "loading", activityId: rideId("b") });

    expect(container).toBeEmptyDOMElement();
  });

  it("says each part is loading", () => {
    show({ kind: "loading", activityId: RIDE });

    expect(within(section("Laps")).getByRole("status")).toHaveTextContent("Loading laps…");
    expect(within(section("Intervals")).getByRole("status")).toHaveTextContent(
      "Loading intervals…",
    );
  });

  it("lists every lap with its numbers, units under the column names, and where they came from", () => {
    show(ready());
    const laps = section("Laps");
    const [head, first, second] = within(laps).getAllByRole("row");

    expect(
      within(head as HTMLElement)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual([
      "#Lap",
      "Time",
      "Avg powerW",
      "Avg heart ratebpm",
      "Distancekm",
      "Start",
      "Max powerW",
      "Elapsed",
      "Avg speedkm/h",
      "Power zone 1",
      "Power zone 2",
    ]);
    expect(within(first as HTMLElement).getByRole("rowheader")).toHaveTextContent("1");
    expect(cells(first as HTMLElement)).toEqual([
      "10:00",
      "152",
      "118",
      "5.02",
      "0:00:00",
      "312",
      "10:00",
      "30.1",
      "2:30",
      "7:30",
    ]);
    expect(cells(second as HTMLElement)).toEqual([
      "5:00",
      "243",
      "–Not recorded",
      "2.91",
      "0:10:00",
      "281",
      "5:20",
      "34.9",
      "0:00",
      "5:00",
    ]);
    expect(laps).toHaveTextContent("From your device’s ride file");
  });

  it("lists every interval with its type and name", () => {
    show(ready());
    const intervals = section("Intervals");
    const [head, first, second] = within(intervals).getAllByRole("row");

    expect(
      within(head as HTMLElement)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual([
      "#Interval",
      "Time",
      "Avg powerW",
      "Avg heart ratebpm",
      "Type",
      "Name",
      "Start",
      "Elapsed",
    ]);
    expect(cells(first as HTMLElement)).toEqual([
      "9:52",
      "151",
      "118",
      "Recovery",
      "Warm-up",
      "0:00:00",
      "9:52",
    ]);
    expect(cells(second as HTMLElement).slice(3, 5)).toEqual(["Work", "–Not recorded"]);
    expect(within(first as HTMLElement).getByTitle("Warm-up")).toBeInTheDocument();
    expect(intervals).toHaveTextContent("From intervals.icu");
    expect(intervals).not.toHaveTextContent("as last synced");
  });

  it("shows the values intervals.icu works out for an interval, each beside its group", () => {
    const row = rideRow({
      numbers: {
        timeS: 310,
        powerToWeightWkg: 3.4,
        maxPowerToWeightWkg: 3.94,
        powerZone: 4,
        powerZoneFromW: 240,
        powerZoneToW: 279,
        powerVariabilityPct: 0.61,
        minHeartRateBpm: 131,
        decouplingPct: -3.2147,
        load: 7,
        strainScore: 8.613,
        strainFromCp: 8.107,
        strainFromWPrime: 0.502,
        strainFromPMax: 0.004,
        avgGradePct: 0.19,
        leftBalancePct: 49,
        wbalEndKj: 17.9,
        avgStrideM: 3.187,
        avgStepLengthM: 3.1896,
      },
    });
    show(ready(LAPS, { kind: "rows", source: "intervals-icu", rows: [row] }));
    const [head, first] = within(section("Intervals")).getAllByRole("row");

    expect(
      within(head as HTMLElement)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual([
      "#Interval",
      "Time",
      "Power to weightW/kg",
      "Max power to weightW/kg",
      "Power zone",
      "Power zone fromW",
      "Power zone toW",
      "5 s power variability%",
      "Min heart ratebpm",
      "Decoupling%",
      "Load",
      "Strain score",
      "Strain from CP",
      "Strain from W′",
      "Strain from Pmax",
      "Avg grade%",
      "Left leg%",
      "W′ balance at endkJ",
      "Avg stridem",
      "Avg step lengthm",
    ]);
    expect(cells(first as HTMLElement)).toEqual([
      "5:10",
      "3.4",
      "3.9",
      "4",
      "240",
      "279",
      "0.6",
      "131",
      "-3.2",
      "7",
      "8.6",
      "8.1",
      "0.5",
      "0.0",
      "0.2",
      "49",
      "17.9",
      "3.19",
      "3.19",
    ]);
  });

  it("says when the intervals are the copy from the last sync", () => {
    show(
      ready(LAPS, {
        ...INTERVALS,
        kind: "rows",
        source: "intervals-icu-synced",
        rows: [...INTERVAL_ROWS],
      }),
    );

    expect(section("Intervals")).toHaveTextContent("From intervals.icu, as last synced");
  });

  it("marks calculated numbers and explains them in an info tooltip", () => {
    const calculated: PlanCalendarRideRow = rideRow({
      numbers: { timeS: 600, avgPowerW: 152, maxPowerW: 312 },
      calculated: ["avgPowerW"],
    });
    show(ready({ kind: "rows", rows: [calculated] }));
    const laps = section("Laps");
    const [, row] = within(laps).getAllByRole("row");

    expect(cells(row as HTMLElement)).toEqual(["10:00", "152* calculated", "312"]);
    expect(laps).toHaveTextContent("* Calculated from this ride’s recording.");
    fireEvent.click(within(laps).getByRole("button", { name: "How these are calculated" }));
    expect(
      screen.getByText(
        "Average power counts every second of the lap, including zeros. Average heart rate counts only the seconds your sensor recorded.",
      ),
    ).toBeInTheDocument();
    expect(section("Intervals")).not.toHaveTextContent("Calculated");
  });

  it.each<[PlanCalendarRideLaps, string, boolean]>([
    [
      { kind: "none", reason: "no-file" },
      "This ride has no device file, so it has no laps.",
      false,
    ],
    [{ kind: "none", reason: "not-recorded" }, "Your device recorded no laps on this ride.", true],
  ])("says why a ride has no laps: %o", (laps, text, source) => {
    show(ready(laps));

    expect(section("Laps")).toHaveTextContent(text);
    expect(within(section("Laps")).queryByRole("button")).toBeNull();
    expect(section("Laps").textContent?.includes("From your device’s ride file")).toBe(source);
  });

  it("says when intervals.icu has no intervals for the ride", () => {
    show(ready(LAPS, { kind: "none", reason: "not-recorded" }));

    expect(section("Intervals")).toHaveTextContent("intervals.icu has no intervals for this ride.");
    expect(within(section("Laps")).getAllByRole("row")).toHaveLength(3);
  });

  it("offers a retry for the part that did not load, and keeps the other part's rows", () => {
    const retry = vi.fn();
    act(() => useEnduragentStore.setState({ retryRideRows: retry }));
    show(ready({ kind: "none", reason: "not-read" }));

    expect(section("Laps")).toHaveTextContent("The laps did not load from your ride file.");
    const again = within(section("Laps")).getByRole("button", { name: "Retry" });
    expect(again).toHaveAttribute("data-usage", "review.laps.retry");
    fireEvent.click(again);

    expect(retry).toHaveBeenCalledTimes(1);
    expect(within(section("Intervals")).getAllByRole("row")).toHaveLength(3);
    expect(within(section("Intervals")).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("says the part is loading while it reads again", () => {
    show(ready({ kind: "none", reason: "not-read" }, { kind: "none", reason: "not-read" }, true));

    expect(within(section("Laps")).getByRole("status")).toHaveTextContent("Loading laps…");
    expect(within(section("Intervals")).getByRole("status")).toHaveTextContent(
      "Loading intervals…",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("says the laps come with the ride's file while the page waits for it", () => {
    show(
      ready({ kind: "none", reason: "not-read" }, { kind: "none", reason: "not-recorded" }),
      true,
    );

    expect(section("Laps")).toHaveTextContent("Laps appear once this ride’s file arrives.");
    expect(within(section("Laps")).queryByRole("button")).toBeNull();
  });

  it("shows the first 10 rows of a long table until asked for all, and keeps focus on the button", () => {
    const rows = Array.from({ length: 14 }, (_, index) =>
      rideRow({ numbers: { timeS: 60 + index, avgPowerW: 200 } }),
    );
    show(ready({ kind: "rows", rows }, { kind: "none", reason: "not-recorded" }));
    const laps = section("Laps");

    expect(within(laps).getAllByRole("row")).toHaveLength(11);
    const more = within(laps).getByRole("button", { name: "Show all 14 laps" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveAttribute("data-usage", "review.laps.show-all");
    more.focus();
    fireEvent.click(more);

    expect(within(laps).getAllByRole("row")).toHaveLength(15);
    const fewer = within(laps).getByRole("button", { name: "Show first 10" });
    expect(fewer).toHaveAttribute("aria-expanded", "true");
    expect(fewer).toHaveFocus();
    fireEvent.click(fewer);
    expect(within(laps).getAllByRole("row")).toHaveLength(11);
  });

  it("names the intervals table's buttons apart from the laps table's", () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
      rideRow({ numbers: { timeS: 60 + index, avgPowerW: 200 } }),
    );
    const { unmount } = show(ready(LAPS, { kind: "rows", source: "intervals-icu", rows }));
    expect(
      within(section("Intervals")).getByRole("button", { name: "Show all 12 intervals" }),
    ).toHaveAttribute("data-usage", "review.ride-intervals.show-all");
    unmount();

    show(ready(LAPS, { kind: "none", reason: "not-read" }));
    expect(within(section("Intervals")).getByRole("button", { name: "Retry" })).toHaveAttribute(
      "data-usage",
      "review.ride-intervals.retry",
    );
  });

  it("writes numbers the way the athlete's language does", () => {
    act(() => useEnduragentStore.setState({ rideRows: ready() }));
    render(<RideRows ride={ride("a", TODAY)} waitingForFile={false} />, "de-DE");
    const [, first] = within(section("Laps")).getAllByRole("row");

    expect(cells(first as HTMLElement)[3]).toBe("5,02");
  });
});
