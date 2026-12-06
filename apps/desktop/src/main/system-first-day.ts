import { app, systemPreferences } from "electron";
import { macFirstWeekday, regionFirstDayArgument } from "./region-week.js";

export function systemFirstDayArgument(): string {
  return regionFirstDayArgument(
    app.getLocaleCountryCode(),
    process.platform === "darwin"
      ? macFirstWeekday(systemPreferences.getUserDefault("AppleFirstWeekday", "dictionary"))
      : null,
  );
}
