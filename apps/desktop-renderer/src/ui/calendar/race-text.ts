import type { PlanCalendarRaceRole } from "@enduragent/coach-contract";
import type { usePhrasebook } from "@enduragent/i18n/react";

type Say = ReturnType<typeof usePhrasebook>["say"];

export function raceRoleText(role: PlanCalendarRaceRole, say: Say): string {
  switch (role) {
    case "goal":
      return say("plan.calendar.race.goal");
    case "important":
      return say("plan.calendar.race.important");
    case "training":
      return say("plan.calendar.race.training");
  }
}
