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
