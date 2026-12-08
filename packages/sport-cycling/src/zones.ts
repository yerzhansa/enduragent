export interface CyclingZoneDisplay {
  label: string;
  value: string;
  overlaps?: boolean;
}

export function calculateCyclingZones(ftpWatts: number): CyclingZoneDisplay[] {
  return [
    { label: "Z1 Active Recovery", value: `< ${Math.round(ftpWatts * 0.55)}W` },
    {
      label: "Z2 Endurance",
      value: `${Math.round(ftpWatts * 0.56)}-${Math.round(ftpWatts * 0.75)}W`,
    },
    {
      label: "Z3 Tempo",
      value: `${Math.round(ftpWatts * 0.76)}-${Math.round(ftpWatts * 0.9)}W`,
    },
    {
      label: "Sweet Spot (88-94%)",
      value: `${Math.round(ftpWatts * 0.88)}-${Math.round(ftpWatts * 0.94)}W`,
      overlaps: true,
    },
    {
      label: "Z4 Threshold",
      value: `${Math.round(ftpWatts * 0.91)}-${Math.round(ftpWatts * 1.05)}W`,
    },
    {
      label: "Z5 VO2max",
      value: `${Math.round(ftpWatts * 1.06)}-${Math.round(ftpWatts * 1.2)}W`,
    },
  ];
}

export const ZONE_DESCRIPTIONS: Record<string, string> = {
  "Z1 Active Recovery": "Very light spinning for recovery",
  "Z2 Endurance": "Aerobic base building, conversational pace",
  "Z3 Tempo": "Moderate effort, sustainable for 1-2 hours",
  "Sweet Spot (88-94%)": "High aerobic stress, efficient training sub-range",
  "Z4 Threshold": "Lactate threshold, ~1 hour effort",
  "Z5 VO2max": "High intensity intervals, 3-8 minute efforts",
};

export const ZONE_INTENSITY_MIDPOINTS: Record<number, number> = {
  1: 0.45,
  2: 0.65,
  3: 0.83,
  4: 0.98,
  5: 1.13,
  6: 1.355,
  7: 1.6,
};

export type CyclingPowerZone = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface CyclingPowerZoneBounds {
  readonly zone: CyclingPowerZone;
  readonly lowWatts: number;
  readonly highWatts: number | null;
}

interface ZoneBandPercent {
  readonly zone: CyclingPowerZone;
  readonly lowPercent: number;
  readonly highPercent: number | null;
}

const ZONE_BANDS_PERCENT_FTP: readonly ZoneBandPercent[] = [
  { zone: 1, lowPercent: 0, highPercent: 55 },
  { zone: 2, lowPercent: 55, highPercent: 75 },
  { zone: 3, lowPercent: 75, highPercent: 90 },
  { zone: 4, lowPercent: 90, highPercent: 105 },
  { zone: 5, lowPercent: 105, highPercent: 120 },
  { zone: 6, lowPercent: 120, highPercent: 150 },
  { zone: 7, lowPercent: 150, highPercent: null },
];

function requireFtp(ftpWatts: number): void {
  if (!Number.isFinite(ftpWatts) || ftpWatts <= 0) {
    throw new RangeError(`ftpWatts must be a positive finite number, got ${ftpWatts}`);
  }
}

export function cyclingPowerZoneBounds(ftpWatts: number): readonly CyclingPowerZoneBounds[] {
  requireFtp(ftpWatts);
  return ZONE_BANDS_PERCENT_FTP.map((band) => ({
    zone: band.zone,
    lowWatts: (ftpWatts * band.lowPercent) / 100,
    highWatts: band.highPercent === null ? null : (ftpWatts * band.highPercent) / 100,
  }));
}

export function cyclingPowerZoneForWatts(watts: number, ftpWatts: number): CyclingPowerZone {
  requireFtp(ftpWatts);
  if (!Number.isFinite(watts) || watts < 0) {
    throw new RangeError(`watts must be a non-negative finite number, got ${watts}`);
  }
  for (const band of ZONE_BANDS_PERCENT_FTP) {
    if (band.highPercent !== null && watts * 100 <= ftpWatts * band.highPercent) return band.zone;
  }
  return 7;
}
