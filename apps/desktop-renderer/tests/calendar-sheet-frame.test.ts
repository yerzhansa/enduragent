import { describe, expect, it } from "vitest";
import {
  DETAILS_SHEET_FRAME,
  dockClass,
  dockedSheet,
  FTP_SHEET_PLACE,
  SHEET_FRAME,
  type DockedSheet,
  type ShownSheets,
} from "../src/ui/calendar/sheet-frame";

const NONE: ShownSheets = {
  approve: false,
  workout: false,
  ftp: false,
  change: false,
  details: false,
};

const FRAMES: Readonly<Record<DockedSheet, string>> = {
  approve: SHEET_FRAME,
  workout: SHEET_FRAME,
  change: SHEET_FRAME,
  details: DETAILS_SHEET_FRAME,
  ftp: FTP_SHEET_PLACE,
};

describe("Calendar sheet docking", () => {
  it("leaves the week at full width when no sheet shows", () => {
    expect(dockClass(dockedSheet(NONE))).toBe("");
    expect(dockedSheet({ ...NONE, ftp: true })).toBeNull();
  });

  it("docks the one sheet that shows", () => {
    expect(dockedSheet({ ...NONE, approve: true })).toBe("approve");
    expect(dockedSheet({ ...NONE, workout: true })).toBe("workout");
    expect(dockedSheet({ ...NONE, change: true })).toBe("change");
    expect(dockedSheet({ ...NONE, details: true })).toBe("details");
  });

  it("docks Set FTP over the Workout sheet, and the widest sheet when two show", () => {
    expect(dockedSheet({ ...NONE, workout: true, ftp: true })).toBe("ftp");
    expect(dockedSheet({ ...NONE, change: true, details: true })).toBe("details");
    expect(dockedSheet({ ...NONE, workout: true, details: true })).toBe("details");
  });

  it.each(Object.entries(FRAMES))(
    "moves the week aside by the %s sheet's docked width at its breakpoint",
    (sheet, frame) => {
      const dock = /^@min-\[(\d+)px\]\/calendar:mr-(\d+)$/u.exec(dockClass(sheet as DockedSheet));
      expect(dock).not.toBeNull();
      expect(frame.split(" ")).toContain(`@min-[${dock?.[1]}px]/calendar:w-${dock?.[2]}`);
      expect(frame.split(" ")).toContain("w-full");
    },
  );
});
