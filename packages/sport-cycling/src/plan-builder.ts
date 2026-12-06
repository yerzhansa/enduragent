import { randomUUID } from "node:crypto";
import type {
  AthleteProfile,
  TrainingPlan,
  TrainingPlanPhase,
  SportZonesTable,
  TestingProtocol,
  VolumeSummary,
  SchedulePreferences,
  VolumeTier,
  CycleFocus,
} from "./schemas.js";
import { calculateCyclingZones, ZONE_DESCRIPTIONS } from "./zones.js";
import {
  computeTotalWeeks,
  selectPeriodizationModel,
  PHASE_TEMPLATES,
  TAPER_WEEKS,
  VOLUME_TIER_MAPPING,
  VOLUME_PROGRESSION,
  INTENSITY_DISTRIBUTIONS,
  BUILD_RECOVERY_RATIOS,
  type PeriodizationModel,
} from "./periodization.js";

export interface BuildPlanSkeletonOptions {
  readonly id?: string;
  readonly now?: string;
  readonly totalWeeks?: number;
}

export function buildPlanSkeleton(
  profile: AthleteProfile,
  tz: string = "UTC",
  options: BuildPlanSkeletonOptions = {},
): TrainingPlan {
  const totalWeeks = options.totalWeeks ?? computeTotalWeeks(profile, tz);
  if (!Number.isSafeInteger(totalWeeks) || totalWeeks < 1 || totalWeeks > 24) {
    throw new RangeError("Plan duration must be between 1 and 24 weeks.");
  }
  const model = selectPeriodizationModel(profile, totalWeeks);
  const cycleLength = 7;

  const phases = buildPhases(profile, totalWeeks, model, cycleLength);
  const zoneTables = buildZoneTables(profile);
  const testingProtocols = buildTestingProtocols(phases);
  const volumeSummary = buildVolumeSummary(phases);
  const schedulePreferences = buildSchedulePreferences(profile);

  const ratio = BUILD_RECOVERY_RATIOS[profile.experienceLevel];
  const now = options.now ?? new Date().toISOString();

  return {
    id: options.id ?? randomUUID(),
    name: `${totalWeeks}-Week Plan`,
    primaryGoal:
      profile.goalType === "race"
        ? `${profile.raceType ?? "race"}${profile.targetTime ? ` in ${profile.targetTime}` : ""}`
        : (profile.generalGoal ?? "General fitness improvement"),
    targetDate: profile.raceDate ? toISO(profile.raceDate) : undefined,
    totalWeeks,
    cycleLength,
    cycleStructureDescription: `${cycleLength}-day cycles with ${ratio.build}:${ratio.recovery} build/recovery`,
    phases,
    zoneTables,
    progressions: [],
    testingProtocols,
    volumeSummary,
    schedulePreferences,
    createdAt: now,
    updatedAt: now,
    status: "draft",
  };
}

function toISO(dateStr: string): string {
  if (dateStr.includes("T")) return dateStr;
  return `${dateStr}T00:00:00.000Z`;
}

export type PeriodizationProfile = Pick<
  AthleteProfile,
  | "experienceLevel"
  | "volumeTier"
  | "goalType"
  | "raceType"
  | "scheduleType"
  | "availableDays"
  | "sessionsPerWeek"
>;

export interface PeriodizedWeek {
  readonly focus: CycleFocus;
  readonly phase: CycleFocus;
  readonly load: number;
}

export function periodizedWeeks(
  profile: PeriodizationProfile,
  totalWeeks: number,
  model: PeriodizationModel = selectPeriodizationModel(profile, totalWeeks),
): PeriodizedWeek[] {
  const phases = buildPhases(profile, totalWeeks, model, 7);
  const taper = phases.at(-1)?.focus === "taper" ? (phases.at(-1)?.durationWeeks ?? 0) : 0;
  const weeks = phases.flatMap((phase, index) =>
    Array.from({ length: phase.durationWeeks }, () => ({
      focus: phase.focus,
      phase: phase.focus,
      multiplier: phaseVolumeMultiplier(index, phases.length, taper > 0),
    })),
  );
  const lastBeforeTaper = taper > 0 ? weeks.length - taper - 1 : Number.NaN;
  const { build } = BUILD_RECOVERY_RATIOS[profile.experienceLevel];
  const shaped = weeks.map((week, index) =>
    week.focus !== "taper" && (index + 1) % (build + 1) === 0 && index !== lastBeforeTaper
      ? { ...week, focus: "recovery" as const, multiplier: VOLUME_PROGRESSION.recovery }
      : week,
  );
  const peak = Math.max(...shaped.map((week) => week.multiplier));
  return shaped.map((week) => ({
    focus: week.focus,
    phase: week.phase,
    load: week.multiplier / peak,
  }));
}

function buildPhases(
  profile: PeriodizationProfile,
  totalWeeks: number,
  model: PeriodizationModel,
  cycleLength: number,
): TrainingPlanPhase[] {
  const taperWeeks =
    profile.goalType === "race" && profile.raceType
      ? Math.min(totalWeeks, TAPER_WEEKS[profile.raceType] ?? 0)
      : 0;
  const remainingWeeks = totalWeeks - taperWeeks;
  const templates = PHASE_TEMPLATES[model].slice(0, remainingWeeks);

  const rawWeeks = templates.map((t) => t.pct * remainingWeeks);
  const roundedWeeks = distributeWeeks(rawWeeks, remainingWeeks);

  const volumeTier = profile.volumeTier;
  const totalPhases = templates.length + (taperWeeks > 0 ? 1 : 0);

  const maxSessions =
    profile.scheduleType === "fixed" && profile.availableDays?.length
      ? profile.availableDays.length
      : (profile.sessionsPerWeek ?? undefined);

  const phases: TrainingPlanPhase[] = templates.map((template, i) => {
    const weeks = roundedWeeks[i];
    const hasTaper = taperWeeks > 0;
    const volumeTargets = computeVolumeTargets(volumeTier, i, totalPhases, hasTaper, maxSessions);
    return {
      number: i + 1,
      name: `Phase ${i + 1}`,
      durationWeeks: weeks,
      durationCycles: Math.ceil((weeks * 7) / cycleLength),
      focus: template.focus,
      volumeTargets: { cycling: volumeTargets },
      keyAdditions: [],
    };
  });

  if (taperWeeks > 0) {
    const taperIdx = phases.length;
    const volumeTargets = computeVolumeTargets(
      volumeTier,
      taperIdx,
      totalPhases,
      true,
      maxSessions,
    );
    phases.push({
      number: taperIdx + 1,
      name: `Phase ${taperIdx + 1}`,
      durationWeeks: taperWeeks,
      durationCycles: Math.ceil((taperWeeks * 7) / cycleLength),
      focus: "taper",
      volumeTargets: { cycling: volumeTargets },
      keyAdditions: [],
    });
  }

  return phases;
}

function distributeWeeks(rawWeeks: number[], total: number): number[] {
  if (total === 0 || rawWeeks.length === 0) return [];
  const rounded = rawWeeks.map((w) => Math.max(1, Math.round(w)));
  let sum = rounded.reduce((s, w) => s + w, 0);

  while (sum > total) {
    const maxIdx = rounded.reduce((mi, w, i) => (w > rounded[mi] ? i : mi), 0);
    if (rounded[maxIdx] <= 1) break;
    rounded[maxIdx]--;
    sum--;
  }
  while (sum < total) {
    const minIdx = rounded.reduce((mi, w, i) => (w < rounded[mi] ? i : mi), 0);
    rounded[minIdx]++;
    sum++;
  }

  return rounded;
}

function computeVolumeTargets(
  volumeTier: VolumeTier,
  phaseIndex: number,
  totalPhases: number,
  hasTaper: boolean,
  maxSessions?: number,
): { sessionsPerCycle: number; hoursPerCycle: number } {
  const tierData = VOLUME_TIER_MAPPING[volumeTier];

  const baseSessions = Math.round(
    (tierData.sessionsPerWeek.min + tierData.sessionsPerWeek.max) / 2,
  );
  const baseHours = (tierData.hoursPerWeek.min + tierData.hoursPerWeek.max) / 2;

  const multiplier = phaseVolumeMultiplier(phaseIndex, totalPhases, hasTaper);

  let sessions = Math.max(1, Math.round(baseSessions * multiplier));
  if (maxSessions !== undefined) {
    sessions = Math.min(sessions, maxSessions);
  }

  return {
    sessionsPerCycle: sessions,
    hoursPerCycle: Math.round(baseHours * multiplier * 10) / 10,
  };
}

function phaseVolumeMultiplier(phaseIndex: number, totalPhases: number, hasTaper: boolean): number {
  if (phaseIndex === totalPhases - 1 && totalPhases > 1) {
    return hasTaper ? VOLUME_PROGRESSION.taper : VOLUME_PROGRESSION.peak;
  }
  if (phaseIndex === totalPhases - 2 && totalPhases > 2) return VOLUME_PROGRESSION.peak;
  return phaseIndex === 0 ? VOLUME_PROGRESSION.base : VOLUME_PROGRESSION.build;
}

function buildZoneTables(profile: AthleteProfile): SportZonesTable[] {
  const zones = calculateCyclingZones(profile.ftpWatts);
  return [
    {
      sport: "cycling",
      zones: zones.map((z) => ({
        name: z.label,
        range: z.value,
        description: ZONE_DESCRIPTIONS[z.label] ?? "Training zone",
      })),
    },
  ];
}

function buildTestingProtocols(phases: TrainingPlanPhase[]): TestingProtocol[] {
  const totalCycles = phases.reduce((sum, p) => sum + p.durationCycles, 0);
  if (totalCycles === 0) return [];

  const checkpointCycles: number[] = [];
  for (let c = 4; c <= totalCycles; c += 4) {
    checkpointCycles.push(c);
  }
  if (checkpointCycles.length === 0 && totalCycles >= 1) {
    checkpointCycles.push(totalCycles);
  }

  return [
    {
      frequency: "Every 4 weeks",
      method: "20-minute FTP test",
      checkpoints: checkpointCycles.map((c) => ({
        cycle: c,
        expectedValue: "TBD",
      })),
    },
  ];
}

function buildVolumeSummary(phases: TrainingPlanPhase[]): VolumeSummary {
  let totalPlanHours = 0;

  const byPhase = phases.map((p) => {
    let phaseHours = 0;
    for (const target of Object.values(p.volumeTargets)) {
      const hours = (target.hoursPerCycle ?? target.sessionsPerCycle) * p.durationCycles;
      phaseHours += hours;
    }

    phaseHours = Math.max(0.1, Math.round(phaseHours * 10) / 10);
    totalPlanHours += phaseHours;

    return {
      phaseName: p.name,
      phaseNumber: p.number,
      totalHours: phaseHours,
      hours: phaseHours,
    };
  });

  const firstFocus = phases[0]?.focus ?? "general_fitness";

  return {
    byPhase,
    totalPlanHours: Math.max(0.1, Math.round(totalPlanHours * 10) / 10),
    intensityDistribution:
      INTENSITY_DISTRIBUTIONS[firstFocus] ?? INTENSITY_DISTRIBUTIONS.general_fitness,
  };
}

function buildSchedulePreferences(profile: AthleteProfile): SchedulePreferences {
  return {
    scheduleType: profile.scheduleType,
    availableDays: profile.availableDays,
    keySessionDay: profile.keySessionDay,
    sessionsPerWeek: profile.sessionsPerWeek,
  };
}
