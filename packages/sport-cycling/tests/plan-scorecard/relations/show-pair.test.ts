import { describe, expect, it } from "vitest";
import { LARGE_JUMPS } from "./jump-list.js";
import { listedIn } from "./list-file.js";
import { HOW_TO_NAME_A_PAIR, shownPair } from "./show-pair.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";

describe("the command that shows both plans of a pair", () => {
  const PAIR = "random 3 | week.weeklyHoursLimit: twice the hours";
  const FAILURE = `${PAIR} | riding-time-never-falls, week 4 | measured 1 minute | a-finding`;

  it("takes a line of the failure list and shows the inputs, the results and the weeks", () => {
    const shown = shownPair(FAILURE) ?? [];
    expect(shown[0]).toMatch(/^random 3, week\.weeklyHoursLimit: .+ hours to .+ hours$/u);
    expect(shown[1]).toMatch(/^Input before: \{.+\}$/u);
    expect(shown[2]).toMatch(/^Input after: \{.+\}$/u);
    expect(shown.filter((each) => /^[a-z-]+: (?:pass|fail|not-)/u.test(each))).toHaveLength(4);
    expect(shown).toContain("  before");
    expect(shown).toContain("  after");
    expect(shown.some((each) => /^ {4}\w+day \d{4}-\d{2}-\d{2}: .+ min \(.+\)$/u.test(each))).toBe(
      true,
    );
  });

  it("takes a line of the jump list, also one where a side has no plan", () => {
    const onlyDay = "limits.rules[weekday-unavailable].day | event rider with one fixed day";
    const secondDay = "week[fixed].usableWeekdays | event rider with four fixed days";
    const jump = shownPair(`${secondDay} | 1 ride days to 2 ride days, load-shape | 0.7 | a name`);
    expect(shownPair(`${onlyDay} | no such limit to Wednesday, whole plan`)).toContain(
      "    no plan",
    );
    expect(jump).toContain("small-step-small-change: fail");
    expect(jump?.join("\n")).toContain("  event rider with four fixed days, ");
  });

  it.each(["NEW", "GONE", "CHANGED"])("takes a line as the red test prints it: %s", (word) => {
    expect(shownPair(FAILURE)).not.toBeNull();
    expect(shownPair(`${word} ${FAILURE}`)).toEqual(shownPair(FAILURE));
    expect(shownPair(`${word} ${FAILURE}\n  listed as random 2 | another line`)).toEqual(
      shownPair(FAILURE),
    );
  });

  it("takes a whole line of the measured list and shows the first athlete who fails", () => {
    const [name, edit] = ["random 31", "week.weeklyHoursLimit: twice the hours"];
    const line = (failing: string) =>
      `${edit} | more-hours-give-more-riding | flexible, occasional | 2 fail, 9 pass | ${failing}`;
    expect(shownPair(line("31 48"))?.[0]).toMatch(/^random 31, /u);
    expect(shownPair(line("31 48"))).toEqual(shownPair(`${name} | ${edit}`));
    expect(shownPair(`CHANGED ${line("31 48")}`)).toEqual(shownPair(`${name} | ${edit}`));
  });

  it("shows the athlete whose result changed for a changed line of the measured list", () => {
    const edit = "week.weeklyHoursLimit: twice the hours";
    const line = (failing: string) =>
      `${edit} | more-hours-give-more-riding | flexible, occasional | some counts | ${failing}`;
    const shownFor = (now: string, listed: string) =>
      shownPair(`CHANGED ${line(now)}\n  listed as ${line(listed)}`)?.[0].split(",")[0];
    expect(shownFor("31 48 49", "31 49")).toBe("random 48");
    expect(shownFor("31", "31 48 49")).toBe("random 48");
    expect(shownFor("31 48", "31 48")).toBe("random 31");
    expect(shownFor("none", "49")).toBe("random 49");
  });

  it(
    "takes an athlete of the group when nobody in a measured line fails",
    () => {
      const edit = "week.weeklyHoursLimit: twice the hours";
      const line = `${edit} | more-hours-give-more-riding | flexible, regular | 0 fail, 9 pass | none`;
      const [first, , after] = shownPair(line) ?? [];
      expect(first).toMatch(/^random \d+, /u);
      expect(after).toContain('"mode":"flexible"');
      expect(after).toContain('"baseline":"regular"');
      expect(shownPair(line.replace("flexible, regular", "flexible, never"))).toBeNull();
    },
    HANG_LIMIT_MS,
  );

  it(
    "finds nothing for another name",
    () => {
      expect(shownPair("random 999 | week.weeklyHoursLimit: twice the hours")).toBeNull();
      expect(shownPair("random 1 | week.weeklyHoursLimit: no such edit")).toBeNull();
      expect(shownPair("week.weeklyHoursLimit | nobody | 6 hours to 6.5 hours")).toBeNull();
      expect(shownPair("")).toBeNull();
    },
    HANG_LIMIT_MS,
  );

  it("does not take the lines that count steps, and its help says so", () => {
    const [counted] = listedIn(LARGE_JUMPS).filter((line) => line.endsWith(" | count"));
    expect(counted).toContain(" | steps with two plans | ");
    expect(shownPair(counted)).toBeNull();
    expect(HOW_TO_NAME_A_PAIR.join("\n")).toContain("steps with two plans");
  });
});
