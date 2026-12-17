export const SHEET_FRAME =
  "absolute top-13 right-0 bottom-0 z-10 flex w-full @min-[760px]/calendar:w-100 flex-col gap-3 overflow-auto border-l border-line bg-surface px-5 py-4.5 *:max-w-140";

export const DETAILS_SHEET_FRAME =
  "absolute top-13 right-0 bottom-0 z-10 flex w-full @min-[800px]/calendar:w-110 flex-col gap-3 overflow-auto border-l border-line bg-surface px-5 py-4.5 *:max-w-140";

export const FTP_SHEET_PLACE = "top-13 w-full shadow-none @min-[900px]/calendar:w-140";

export type DockedSheet = "approve" | "workout" | "change" | "details" | "ftp";

export const DOCK_BREAKPOINT: Readonly<Record<DockedSheet, number>> = {
  approve: 760,
  workout: 760,
  change: 760,
  details: 800,
  ftp: 900,
};

const DOCK: Readonly<Record<DockedSheet, string>> = {
  approve: "@min-[760px]/calendar:mr-100",
  workout: "@min-[760px]/calendar:mr-100",
  change: "@min-[760px]/calendar:mr-100",
  details: "@min-[800px]/calendar:mr-110",
  ftp: "@min-[900px]/calendar:mr-140",
};

export interface ShownSheets {
  readonly approve: boolean;
  readonly workout: boolean;
  readonly custom?: boolean;
  readonly ftp: boolean;
  readonly change: boolean;
  readonly details: boolean;
}

export function dockedSheet(shown: ShownSheets): DockedSheet | null {
  if (shown.workout && shown.ftp) return "ftp";
  if (shown.details) return "details";
  if (shown.change) return "change";
  if (shown.workout || shown.custom === true) return "workout";
  if (shown.approve) return "approve";
  return null;
}

export function dockClass(sheet: DockedSheet | null): string {
  return sheet === null ? "" : DOCK[sheet];
}

export function fillsPage(docked: DockedSheet | null, pageWidth: number): boolean {
  return docked !== null && pageWidth < DOCK_BREAKPOINT[docked];
}
