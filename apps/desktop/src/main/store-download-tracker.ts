import type { StoreProgress } from "./store-update-adapter.js";
import {
  advanceDownloadTransfer,
  normalizeDownloadProgress,
  shouldPublishProgress,
  type DesktopUpdateDownloadProgress,
  type DownloadingPhase,
} from "./update-state-machine.js";

type Transfer = Pick<
  DownloadingPhase,
  "lastTransferred" | "lastTotal" | "lastPublishedProgress" | "lastProgressPublishedAt"
>;

export interface StoreDownloadReport {
  readonly isProgress: boolean;
  readonly mayStayQuiet: boolean;
  readonly progressChanged: boolean;
}

export interface StoreDownloadTracker {
  report(progress: StoreProgress): StoreDownloadReport;
  progress(): DesktopUpdateDownloadProgress | undefined;
}

function hasLastByte(progress: StoreProgress): boolean {
  return progress.packageBytes > 0 && progress.downloadedBytes === progress.packageBytes;
}

function knowsItsSize(progress: StoreProgress): boolean {
  const size = Math.round(progress.packageBytes);
  return (
    size >= 1 &&
    Number.isSafeInteger(size) &&
    progress.packageBytes !== progress.downloadedBytes + 1
  );
}

export function createStoreDownloadTracker(now: () => number): StoreDownloadTracker {
  const lastReports = new Map<string, string>();
  const transfer: Transfer = { lastTransferred: 0 };
  let speedFrom: { readonly bytes: number; readonly at: number } | undefined;

  const averageSpeed = (bytes: number, at: number): number => {
    if (speedFrom === undefined || bytes < speedFrom.bytes) speedFrom = { bytes, at };
    const seconds = (at - speedFrom.at) / 1_000;
    return seconds > 0 ? (bytes - speedFrom.bytes) / seconds : 0;
  };

  const changesProgress = (progress: StoreProgress): boolean => {
    if (!knowsItsSize(progress)) return false;
    const transferred = progress.downloadedBytes;
    const total = progress.packageBytes;
    const shown = transfer.lastPublishedProgress;
    const at = now();
    const bytesPerSecond = averageSpeed(transferred, at);
    if (!advanceDownloadTransfer(transfer, { transferred, total })) {
      return shown !== undefined && transfer.lastPublishedProgress === undefined;
    }
    const next = normalizeDownloadProgress(
      {
        transferred,
        total,
        delta: 0,
        percent: (transferred / total) * 100,
        bytesPerSecond,
      },
      transfer.lastPublishedProgress?.percent ?? 0,
    );
    if (next === undefined || !shouldPublishProgress(transfer, next, at)) return false;
    transfer.lastPublishedProgress = next;
    transfer.lastProgressPublishedAt = at;
    return true;
  };

  return {
    report(progress) {
      const report = JSON.stringify(progress);
      const isProgress = lastReports.get(progress.packageName) !== report;
      lastReports.set(progress.packageName, report);
      return {
        isProgress,
        mayStayQuiet: progress.step === "deploying" || hasLastByte(progress),
        progressChanged: changesProgress(progress),
      };
    },
    progress: () => transfer.lastPublishedProgress,
  };
}
