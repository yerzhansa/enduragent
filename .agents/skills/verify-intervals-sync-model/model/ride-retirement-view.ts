// View for /statechart on RideRetirement.tla: what the athlete sees in each model state.
type Vars = Record<string, unknown>;

const RIDE: Record<string, string> = {
  ride: "a ride in the window",
  typed: "the typed-in ride",
  retyped: "the typed-in ride, typed in again",
  old: "a ride older than the window",
};

const names = (value: unknown): string => {
  const rides = Array.isArray(value) ? value.map((ride) => RIDE[String(ride)] ?? String(ride)) : [];
  return rides.length === 0 ? "none" : rides.join(", ");
};

export const title = "Rides deleted on intervals.icu";

export const state = (v: Vars) => ({
  "On intervals.icu": names(v.upstream),
  "In the app": names(v.shown),
  "With a verdict or note": names(v.reviewed),
  "Last fetch": String(v.fetchKind),
});

const STEP: Record<string, string> = {
  AthleteDeletesRide: "you delete a ride on intervals.icu",
  AthleteRetypesRide: "you type the deleted ride in again",
  AthleteWritesVerdict: "you write a verdict or a note",
  SyncFetches: "a sync lists the last 84 days",
  SyncStores: "the sync updates the app",
  StoreRebuilds: "the app rebuilds its ride list",
  AllSettled: "nothing happens",
};

export const step = (action: string) => STEP[action] ?? action;
