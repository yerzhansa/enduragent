export const title = "The coach's text for one Activity or one missed workout";
export const state = (v: any) => {
  const t =
    v.text === "none"
      ? v.match === "pending"
        ? "Facts only, waiting for your match"
        : v.file && v.streams === "none" && !v.gaveUp
          ? "Waiting for this ride's file"
          : "Not written yet"
      : v.text === "writing"
        ? "Writing (1 reply)"
        : v.text === "failed"
          ? v.failedBy === "quit"
            ? "Interrupted, written on the next open"
            : "Could not write, Write again"
          : v.writtenFor === v.match
            ? v.writtenFrom === "summary" && v.file && v.streams === "in"
              ? v.fileMarker
                ? "Kept, marked: written before the file arrived"
                : "Kept, written before the file arrived"
              : v.writtenFrom === "file" && v.laps === "in"
                ? v.lapsMarker
                  ? "Kept, marked: written before the laps arrived"
                  : "Kept, written before the laps arrived"
                : "Kept"
            : v.marker
              ? "Kept, marked: written for an earlier match"
              : "Kept, describing an old match";
  return t;
};
export const step = (a: string, f: any, t: any) => {
  switch (a) {
    case "YouOpen":
      return "you open it";
    case "YouLeave":
      return null;
    case "YouDecideTheMatch":
      return "you press Confirm or Not this one";
    case "YouChangeTheMatchLater":
      return "you change the match later";
    case "WritingFinishes":
      return "the coach finishes";
    case "WritingFails":
      return "the model cannot be reached";
    case "AppQuitsWhileWriting":
      return "the app quits while the coach writes";
    case "YouPressWriteAgain":
      return t.text === "writing" && f.text === "failed"
        ? "you press Try again"
        : "you press Write again";
    case "ModelChanges":
      return null;
    case "TheFileArrives":
      return "the file's data arrives";
    case "TheWaitIsGivenUp":
      return "3 days pass and a check finds no file data";
    case "TheFileAppears":
      return "a record with the ride's file joins it";
    case "TheLapsArrive":
      return "the laps arrive";
  }
  return a;
};
export const group = (v: any) =>
  v.text === "kept" ? "done" : v.text === "writing" ? "spending" : "free";
export const colors = { done: "teal", spending: "purple", free: "blue" };
