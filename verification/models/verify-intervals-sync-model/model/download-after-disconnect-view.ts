// View for /statechart on DownloadAfterDisconnect.tla: what the athlete sees in each model state.
type Vars = Record<string, unknown>;

const LANE: Record<string, string> = {
  free: "Not running",
  sync: "Running",
  again: "Running again",
  older: "Going on with older data",
  first: "Stopped for Disconnect",
  second: "Stopped for Disconnect",
};

export const title = "The download of training data around a Disconnect";

export const state = (v: Vars) => ({
  Download: LANE[String(v.lane)] ?? String(v.lane),
  "Intervals.icu": v.key === "in-use" ? "Connected" : "Disconnected",
  "Training data": v.lost === true || v.olderLost === true ? "Download cut off" : "Up to date",
});

const STEP: Record<string, string> = {
  SyncStarts: "a sync starts",
  LaneGrants: "the coach starts the next job",
  DownloadLeaves: "the download ends",
  OlderDataAsks: "the older data asks for its turn",
  AthleteDisconnects: "you press Disconnect",
  DisconnectEnds: "Disconnect removes the key, is refused or fails",
  DisconnectLeaves: "Disconnect gives its answer",
  CoachQuits: "the app closes",
  AllSettled: "nothing happens",
};

export const step = (action: string) => STEP[action] ?? action;
