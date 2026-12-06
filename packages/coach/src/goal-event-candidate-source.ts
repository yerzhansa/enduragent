import type { PlanChangeEventSource, PlanCreationRacePriority } from "@enduragent/coach-contract";
import type { PlanCreationSeedV1 } from "@enduragent/kernel/planning";

export interface SyncedRace {
  readonly providerId?: string;
  readonly name: string;
  readonly date: string;
  readonly priority: PlanCreationRacePriority | null;
}

export interface GoalEventCandidateSource {
  read(): Promise<readonly SyncedRace[]>;
}

const PRIORITIES = { RACE_A: "A", RACE_B: "B", RACE_C: "C" } as const;

export function createGoalEventCandidateSource(deps: {
  eventSources: { read(): Promise<readonly PlanChangeEventSource[]> };
  today(): string;
}): GoalEventCandidateSource {
  return {
    async read() {
      const today = deps.today();
      return (await deps.eventSources.read())
        .filter((source) => source.date >= today)
        .sort(
          (left, right) =>
            left.date.localeCompare(right.date) ||
            left.name.localeCompare(right.name) ||
            left.providerId.localeCompare(right.providerId),
        )
        .map(({ providerId, name, date, category }) => ({
          providerId,
          name,
          date,
          priority: PRIORITIES[category],
        }));
    },
  };
}

export function withSyncedRaces(
  seed: PlanCreationSeedV1 | null,
  races: readonly SyncedRace[],
): PlanCreationSeedV1 | null {
  if (seed === null) return seed;
  const eventCandidates = seed.eventCandidates
    .map((candidate) => {
      const race = races.find(
        (item) => candidate.providerId !== undefined && item.providerId === candidate.providerId,
      );
      if (race === undefined) return candidate;
      const { priority: _stored, ...rest } = candidate;
      return {
        ...rest,
        name: race.name,
        date: race.date,
        ...(race.priority === null ? {} : { priority: race.priority }),
      };
    })
    .sort(
      (left, right) => left.date.localeCompare(right.date) || left.name.localeCompare(right.name),
    );
  return { ...seed, eventCandidates };
}
