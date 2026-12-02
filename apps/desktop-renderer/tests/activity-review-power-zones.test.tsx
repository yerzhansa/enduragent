import { renderLocalized as render } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import type { PlanCalendarRide } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { POWER_ZONES, shownPowerZones } from "../src/activity-review/power-zones";
import { RIDE_DETAIL_NONE } from "../src/activity-review/ride-detail-controller";
import type { ActivityReviewActions } from "../src/state/activity-review-slice";
import { useEnduragentStore } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { inPlan, ride, rides } from "./activity-review-fixture";

const CAFE_ZONES = [600, 2_100, 400, 120, 50, 20, 10];

const SET_BY_YOU: PlanCalendarRide["ftp"] = {
  kind: "known",
  watts: 282,
  use: "outdoor",
  setBy: "you",
  setOnDateKey: 19980713,
  outdoorWatts: 282,
};

function zoned(extra: Partial<PlanCalendarRide> = {}): PlanCalendarRide {
  return ride("a", 19980822, {
    name: "Café ride",
    durationS: 3_300,
    averagePowerW: 176,
    powerZoneSeconds: CAFE_ZONES,
    ftp: SET_BY_YOU,
    ...extra,
  });
}

function sharesOf(seconds: readonly number[]) {
  const shares = shownPowerZones(zoned({ powerZoneSeconds: [...seconds] }));
  return shares === null
    ? null
    : POWER_ZONES.map((zone) => [shares[zone].percent, shares[zone].minutes]);
}

function reviewActions(): ActivityReviewActions {
  return {
    openRide: vi.fn(),
    refresh: vi.fn(),
    select: vi.fn(),
    change: vi.fn(),
    otherDay: vi.fn(),
    closeChoices: vi.fn(),
    confirm: vi.fn(),
    extra: vi.fn(),
    rematch: vi.fn(),
    showInCalendar: vi.fn(),
    writeAgain: vi.fn(),
    saveNote: vi.fn(),
    askCoach: vi.fn(),
    checkNow: vi.fn(),
  };
}

function show(entry: PlanCalendarRide): void {
  act(() => {
    useEnduragentStore.setState({
      activityReview: {
        kind: "ready",
        read: rides([entry], null),
        selectedId: null,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      },
      activityReviewActions: reviewActions(),
    });
  });
}

function text(element: Element | null): string {
  return (element?.textContent ?? "").replaceAll(" ", " ");
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activityReview: ACTIVITY_REVIEW_START,
      activityReviewActions: null,
      rideDetail: RIDE_DETAIL_NONE,
    });
  });
});

describe("a ride's time in power zones", () => {
  it("groups intervals.icu's seven zones into Zone 1, 2, 3 and 4 and above", () => {
    expect(sharesOf(CAFE_ZONES)).toEqual([
      [18, 10],
      [64, 35],
      [12, 7],
      [6, 3],
    ]);
  });

  it("folds every zone from 4 up into one, whatever the athlete's zone count", () => {
    expect(sharesOf([600, 1_200, 600, 300, 300])).toEqual([
      [20, 10],
      [40, 20],
      [20, 10],
      [20, 10],
    ]);
    expect(sharesOf([600, 1_200, 600, 100, 100, 100, 100, 100, 100])).toEqual([
      [20, 10],
      [40, 20],
      [20, 10],
      [20, 10],
    ]);
    expect(sharesOf([1_200, 2_400])).toEqual([
      [33, 20],
      [67, 40],
      [0, 0],
      [0, 0],
    ]);
  });

  it("rounds so the percentages add up to 100 and the minutes to the ride's minutes", () => {
    const cases = [
      CAFE_ZONES,
      [1_000, 1_000, 1_000],
      [29, 29, 29, 29],
      [5_047, 2_210, 331, 89, 17, 3, 1],
      [7, 13_993, 0, 1],
    ];
    for (const seconds of cases) {
      const shares = sharesOf(seconds) ?? [];
      const total = seconds.reduce((sum, part) => sum + part, 0);
      expect(shares.reduce((sum, [percent]) => sum + percent, 0)).toBe(100);
      expect(shares.reduce((sum, [, minutes]) => sum + minutes, 0)).toBe(Math.round(total / 60));
    }
    expect(sharesOf([1_000, 1_000, 1_000])).toEqual([
      [34, 17],
      [33, 17],
      [33, 16],
      [0, 0],
    ]);
  });

  it("shows nothing for a ride with no zone times or zero time in every zone", () => {
    expect(shownPowerZones(zoned({ powerZoneSeconds: null }))).toBeNull();
    expect(shownPowerZones(zoned({ powerZoneSeconds: [0, 0, 0, 0, 0, 0, 0] }))).toBeNull();
  });

  it("shows the zones from their times even when the ride's summary has no average power", () => {
    expect(shownPowerZones(zoned({ averagePowerW: null }))).not.toBeNull();
    expect(shownPowerZones(zoned({ averagePowerW: 0 }))).not.toBeNull();
  });

  it("shows nothing for a ride inside a Plan, where Planned against done takes its place", () => {
    expect(shownPowerZones(inPlan(zoned()))).toBeNull();
  });

  it("draws the bar, names each zone's share for screen readers and lists its minutes", () => {
    show(zoned());
    render(<ActivityReviewView />);
    const zones = screen.getByRole("region", { name: "Time in power zones" });
    expect(within(zones).getByRole("img").getAttribute("aria-label")).toBe(
      "Zone 1 18 percent, Zone 2 64 percent, Zone 3 12 percent, Zone 4 and above 6 percent",
    );
    expect(within(zones).getAllByRole("listitem").map(text)).toEqual([
      "Zone 1 · 10 min",
      "Zone 2 · 35 min",
      "Zone 3 · 7 min",
      "Zone 4 and above · 3 min",
    ]);
    expect(
      [...zones.querySelectorAll("[data-power-zone]")].map((segment) => [
        segment.getAttribute("data-power-zone"),
        segment.getAttribute("style"),
        segment.className,
      ]),
    ).toEqual([
      ["zone1", "width: 18%;", "bg-brand/45"],
      ["zone2", "width: 64%;", "bg-brand"],
      ["zone3", "width: 12%;", "bg-warn"],
      ["zone4Up", "width: 6%;", "bg-danger"],
    ]);
    expect(text(document.querySelector("[data-ride-ftp]"))).toBe(
      "Zones use FTP 282 W, set by you in intervals.icu on 13 Jul.FTP history",
    );
  });

  it("says a zone's time in hours from an hour, and leaves an empty zone out of the bar", () => {
    show(zoned({ durationS: 7_200, powerZoneSeconds: [1_800, 5_040, 360] }));
    render(<ActivityReviewView />);
    const zones = screen.getByRole("region", { name: "Time in power zones" });
    expect(within(zones).getAllByRole("listitem").map(text)).toEqual([
      "Zone 1 · 30 min",
      "Zone 2 · 1h 24m",
      "Zone 3 · 6 min",
      "Zone 4 and above · 0 min",
    ]);
    expect(
      [...zones.querySelectorAll("[data-power-zone]")].map((segment) =>
        segment.getAttribute("data-power-zone"),
      ),
    ).toEqual(["zone1", "zone2", "zone3"]);
  });

  it("says the zones use an FTP from intervals.icu when nobody is known to have set it", () => {
    show(zoned({ ftp: { ...SET_BY_YOU, setBy: "unknown", setOnDateKey: null } }));
    render(<ActivityReviewView />);
    expect(text(document.querySelector("[data-ride-ftp]"))).toBe(
      "Zones use FTP 282 W from intervals.icu.FTP history",
    );
  });

  it("keeps the plain FTP line and shows no zones card for a ride without power", () => {
    show(zoned({ averagePowerW: null, powerZoneSeconds: null }));
    render(<ActivityReviewView />);
    expect(screen.queryByRole("region", { name: "Time in power zones" })).toBeNull();
    expect(text(document.querySelector("[data-ride-ftp]"))).toBe(
      "FTP 282 W, set by you in intervals.icu on 13 Jul.FTP history",
    );
  });
});
