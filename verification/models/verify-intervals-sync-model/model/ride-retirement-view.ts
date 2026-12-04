// View for /statechart on RideRetirement.tla: what the athlete sees in each model state.
type Vars = Record<string, unknown>;

const RIDE: Record<string, string> = {
  ride: "a ride in the window",
  reupload: "the deleted ride's file, uploaded again",
  typed: "the typed-in ride",
  old: "a ride older than the window",
};

const names = (value: unknown): string => {
  const rides = Array.isArray(value) ? value.map((ride) => RIDE[String(ride)] ?? String(ride)) : [];
  return rides.length === 0 ? "none" : rides.join(", ");
};

const notes = (value: unknown, where: string): string => {
  const entries =
    value !== null && typeof value === "object" ? Object.entries(value as Record<string, unknown>) : [];
  return names(entries.filter(([, note]) => note === where).map(([ride]) => ride));
};

export const title = "Rides deleted on intervals.icu";

export const state = (v: Vars) => ({
  "On intervals.icu": names(v.upstream),
  "In the app": names(v.shown),
  "Verdict or note shown": notes(v.note, "shown"),
  "Verdict or note kept aside": notes(v.note, "parked"),
  "Verdict or note deleted": notes(v.note, "lost"),
  "Last fetch": String(v.fetchKind),
});

const STEP: Record<string, string> = {
  AthleteDeletesRide: "you delete a ride on intervals.icu",
  AthleteUploadsAgain: "you upload the deleted ride's file again",
  AthleteMovesRideOut: "you move a ride to an older date",
  WindowAdvances: "days pass and a ride gets older than 84 days",
  AthleteWritesVerdict: "you write a verdict or a note",
  SyncFetches: "a sync lists the last 84 days",
  SyncImports: "the sync stores the rides it listed",
  SyncReconciles:
    "the sync asks intervals.icu about a few of the rides it did not list, removes the ones it says are not found, and moves the ones it still has to their new date; the others wait for a later sync",
  CaptureFails: "the sync fails while it stores",
  AuditLists: "a history check lists every ride on intervals.icu",
  StoreRebuilds: "the app rebuilds its ride list",
  AllSettled: "nothing happens",
};

export const step = (action: string) => STEP[action] ?? action;
