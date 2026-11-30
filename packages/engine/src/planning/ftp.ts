export type PlanFtpSource = "manual" | "intervals-ftp" | "intervals-eftp";

export interface PlanFtpSourceValue {
  readonly watts: number;
  readonly refreshedAtMs: number;
}

export interface PlanFtpSnapshot {
  readonly manual: PlanFtpSourceValue | null;
  readonly intervalsFtp: PlanFtpSourceValue | null;
  readonly intervalsEftp: PlanFtpSourceValue | null;
  readonly usedSource: PlanFtpSource | null;
  readonly usedWatts: number | null;
  readonly conflict: boolean;
}

export interface PlanFtpAdapter {
  read(): Promise<PlanFtpSnapshot>;
  saveManual(watts: number): Promise<PlanFtpSnapshot>;
  refreshIntervals(): Promise<PlanFtpSnapshot>;
}
