// View for /statechart: Activity review ride detail polling and wiring.
type Vars = Record<string, unknown>;

export const title = "Activity review ride detail, lap polling and file-landing wiring";

export const state = (v: Vars) => {
  const timer = v.pollTimer as { armed?: boolean; ride?: string } | undefined;
  return {
    "Shown ride": v.disposed === true ? "Disposed" : String(v.shown),
    "Ride detail":
      v.detailKind === "ready"
        ? `${String(v.detailRide)}: ${String(v.detailVal)}`
        : `${String(v.detailKind)} (${String(v.detailRide)})`,
    "Poll timer": timer?.armed === true ? `Armed for ${String(timer.ride)}` : "Idle",
    "Failed polls": String(v.failedPolls),
    "Laps tracking": String(v.lapsReadingFor),
    Page: v.onReview === true ? "Activity review" : "Calendar",
    "Rides list": `${String(v.listKind)}, selected ${String(v.listSel)}${
      v.openPending === true ? `, read in flight for ${String(v.openSel)}` : ""
    }`,
    "Opened from Calendar": String(v.openTarget),
  };
};

const STEP: Record<string, string> = {
  ShowRide: "you select or open a ride (detail.show)",
  HideView: "you leave Activity review (detail.show(null))",
  CoachLapsSettle: "coach finishes reading the ride's laps",
  FileOrSyncLands: "ride file lands or sync finishes and calls detail.refresh()",
  RefreshWhileReading: "sync calls detail.refresh() while laps are still reading",
  PollTimerFires: "the 1.5 s lap-read poll timer fires",
  ReadResolvesOk: "an in-flight ride-plan-detail RPC succeeds",
  ReadResolvesFail: "an in-flight ride-plan-detail RPC fails",
  DisposeController: "Activity review wiring disposes",
  OpenRideFromCalendar: "you click a ride on the Calendar (openRide -> controller.open(ride))",
  RidesReadLands: "Activity review's rides read lands and publishes its selection",
};

export const step = (action: string) => STEP[action] ?? action;
