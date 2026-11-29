import type { RideFilePort } from "../../../../packages/coach/src/ride-file-icu.js";

export interface FakeRideFile {
  readonly laps?: readonly number[] | null;
  readonly fails?: boolean;
  readonly held?: boolean;
}

function isoOf(epochS: number): string {
  return new Date(epochS * 1_000).toISOString().replace(".000Z", "Z");
}

export function syntheticRideTcx(startS: number, lapSeconds: readonly number[]): Uint8Array {
  let at = startS;
  const laps = lapSeconds.map((seconds) => {
    const lap = `<Lap StartTime="${isoOf(at)}"><TotalTimeSeconds>${seconds}</TotalTimeSeconds><DistanceMeters>${seconds * 7}</DistanceMeters><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod><Track><Trackpoint><Time>${isoOf(at)}</Time></Trackpoint></Track></Lap>`;
    at += seconds;
    return lap;
  });
  return new TextEncoder().encode(
    `<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Biking"><Id>${isoOf(startS)}</Id>${laps.join("")}</Activity></Activities></TrainingCenterDatabase>`,
  );
}

export function createFakeRideFiles() {
  const files = new Map<string, Uint8Array>();
  const failing = new Set<string>();
  const held = new Map<string, Promise<void>>();
  const releases = new Map<string, () => void>();
  const requests: string[] = [];
  const port: RideFilePort = {
    async read(providerActivityId) {
      requests.push(providerActivityId);
      await held.get(providerActivityId);
      if (failing.has(providerActivityId)) throw new Error("Synthetic ride file download failed.");
      const bytes = files.get(providerActivityId);
      return bytes === undefined ? { kind: "none" } : { kind: "file", bytes };
    },
  };
  const seed = (
    providerActivityId: string,
    ride: { readonly startS: number; readonly movingS: number },
    file: FakeRideFile,
  ) => {
    if (file.fails === true) failing.add(providerActivityId);
    if (file.held === true) {
      held.set(
        providerActivityId,
        new Promise((resolve) => {
          releases.set(providerActivityId, resolve);
        }),
      );
    }
    if (file.laps === null) return;
    files.set(providerActivityId, syntheticRideTcx(ride.startS, file.laps ?? [ride.movingS]));
  };
  const release = (providerActivityId: string) => {
    held.delete(providerActivityId);
    releases.get(providerActivityId)?.();
  };
  return { port, requests, seed, release };
}
