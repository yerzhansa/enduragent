// View for /statechart on KeptAsideReview.tla: what the athlete sees in each model state.
type Vars = Record<string, unknown>;

export const title = "A ride's verdict and note when the ride leaves and comes back";

export const state = (v: Vars) => ({
  "Ride in the app": v.shown === true ? "yes" : "no",
  "Verdict or note on the ride": v.text === 0 ? "none" : `text ${String(v.text)}`,
  "Kept aside":
    Array.isArray(v.aside) && v.aside.length > 0
      ? v.aside.map((text) => `text ${String(text)}`).join(", ")
      : "none",
  "Rows with no text": [
    v.row === "writing" ? "a verdict being written" : "",
    v.row === "empty" ? "an empty review" : "",
    v.reads === true ? "a download" : "",
  ]
    .filter((entry) => entry !== "")
    .join(", "),
});

const STEP: Record<string, string> = {
  AthleteWritesNote: "you write a note",
  AthleteClearsNote: "you delete the note",
  DownloadStarts: "a download of the ride's file starts",
  DownloadSaves: "the download ends",
  VerdictStarts: "the coach starts a verdict",
  VerdictStopsWaiting: "the coach stops waiting for the laps",
  VerdictEnds: "the coach's model answers or fails",
  RideLeaves: "a sync takes the ride out of the app",
  RideIsBackOrStays: "a sync ends with the ride in the app",
  AllSettled: "nothing happens",
};

export const step = (action: string) => STEP[action] ?? action;
