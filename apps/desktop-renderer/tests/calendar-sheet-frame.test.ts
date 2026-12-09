import { describe, expect, it } from "vitest";
import {
  DETAILS_SHEET_FRAME,
  DOCK_BREAKPOINT,
  dockClass,
  dockedSheet,
  fillsPage,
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
      const docked = sheet as DockedSheet;
      const at = `@min-[${DOCK_BREAKPOINT[docked]}px]/calendar:`;
      const dock = /^@min-\[(\d+)px\]\/calendar:mr-(\d+)$/u.exec(dockClass(docked));
      expect(dock).not.toBeNull();
      expect(dockClass(docked).startsWith(at)).toBe(true);
      expect(frame.split(" ")).toContain(`${at}w-${dock?.[2]}`);
      expect(frame.split(" ")).toContain("w-full");
    },
  );

  it("docks Set FTP from a 900 px Calendar page", () => {
    expect(DOCK_BREAKPOINT).toEqual({
      approve: 760,
      workout: 760,
      change: 760,
      details: 800,
      ftp: 900,
    });
  });

  it("caps full-width sheet content at 560 px", () => {
    expect(SHEET_FRAME.split(" ")).toContain("*:max-w-140");
    expect(DETAILS_SHEET_FRAME.split(" ")).toContain("*:max-w-140");
  });
});

describe("Calendar sheet filling the page", () => {
  it("fills the page only below the open sheet's dock breakpoint", () => {
    for (const sheet of ["approve", "workout", "change"] as const) {
      expect(fillsPage(sheet, 759)).toBe(true);
      expect(fillsPage(sheet, 760)).toBe(false);
    }
    expect(fillsPage("details", 799)).toBe(true);
    expect(fillsPage("details", 800)).toBe(false);
    expect(fillsPage("ftp", 899)).toBe(true);
    expect(fillsPage("ftp", 900)).toBe(false);
  });

  it("never fills the page with no sheet open", () => {
    expect(fillsPage(null, 0)).toBe(false);
  });

  it("fills the page with Set FTP over a Workout docked at 880", () => {
    const docked = dockedSheet({ ...NONE, workout: true, ftp: true });
    expect(fillsPage(docked, 880)).toBe(true);
    expect(fillsPage(dockedSheet({ ...NONE, workout: true }), 880)).toBe(false);
  });
});
