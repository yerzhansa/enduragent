import { addCivilDays } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { FTP_CHART_DAYS, readOneFtpState, type OneFtp } from "./one-ftp.js";
import { readFtpEstimates } from "./one-ftp-store.js";
import type { FtpFacts, FtpFactsSource } from "./plan-creation-ftp.js";

export interface StoredFtpFactsInput {
  readonly store: SqlStore;
  readonly athleteId: () => string | null;
  readonly connected: () => boolean;
  readonly todayDateKey: () => number;
}

async function ftpState(input: StoredFtpFactsInput): Promise<OneFtp | "unreadable"> {
  try {
    return await readOneFtpState(input.store, input.athleteId());
  } catch {
    return "unreadable";
  }
}

async function latestEstimate(input: StoredFtpFactsInput): Promise<number | null> {
  const today = input.todayDateKey();
  try {
    const samples = await readFtpEstimates(input.store, {
      startDateKey: addCivilDays(today, -(FTP_CHART_DAYS - 1)),
      endDateKey: today,
    });
    return samples.at(-1)?.estimatedFtpWatts ?? null;
  } catch {
    return null;
  }
}

export function createStoredFtpFacts(input: StoredFtpFactsInput): FtpFactsSource {
  return {
    async read(): Promise<FtpFacts> {
      if (!input.connected()) return { kind: "not-connected" };
      const state = await ftpState(input);
      if (state !== "unreadable") {
        const current = state.history.current;
        if (current !== null) return { kind: "has-ftp", watts: current.watts };
        if (!state.hasSettings) return { kind: "no-ride-settings" };
      }
      return { kind: "no-ftp", estimateWatts: await latestEstimate(input) };
    },
  };
}
