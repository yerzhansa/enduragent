import { addCivilDays } from "@enduragent/kernel/planning";
import { describe, expect, it } from "vitest";
import { harness } from "./helpers/calendar-drain-harness.js";

describe("the Calendar read of a Plan's ride days", () => {
  it.each(["fixed", "flexible"] as const)(
    "tells the window that the ride days are %s",
    async (mode) => {
      const test = await harness();
      await test.activate(mode);
      const read = await test.calendarOperations["plan.calendar"]({
        action: "read",
        startDateKey: test.today(),
        endDateKey: addCivilDays(test.today(), 13),
      });
      if (read.status !== "calendar") throw new Error("Expected the Calendar");
      expect(read.plan).toMatchObject({ mode });
    },
  );
});
