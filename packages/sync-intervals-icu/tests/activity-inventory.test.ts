import { describe, expect, it } from "vitest";
import { inventoryActivityWindow } from "../src/activity-inventory.js";
import { activityIdentity } from "../src/landing.js";
import { typedInActivity } from "./fixtures/typed-in-activity.js";

const WINDOW = { oldest: "1998-04-25", newest: "1998-07-18" };

function ride(id: unknown, date: string): Record<string, unknown> {
  return { ...typedInActivity("placeholder", date), id };
}

describe("the activities listed for a window", () => {
  it("is complete when every row has an id, and names each id the way landing does", () => {
    const rows = [ride("i83", "1998-07-15"), ride(17, "1998-07-16"), ride("i83", "1998-07-15")];
    const inventory = inventoryActivityWindow(WINDOW, rows);
    expect(inventory).toEqual({ ...WINDOW, complete: true, externalIds: ["17", "i83"] });
    expect(inventory.externalIds).toEqual(
      [...new Set(rows.map((row) => activityIdentity(row).externalId))].sort(),
    );
    expect(inventoryActivityWindow(WINDOW, [])).toEqual({
      ...WINDOW,
      complete: true,
      externalIds: [],
    });
  });

  it.each<readonly [string, unknown]>([
    ["a row has no id", [ride("i81", "1998-07-13"), ride(undefined, "1998-07-14")]],
    ["a row has an empty id", [ride("", "1998-07-14")]],
    ["a row has a fractional id", [ride(1.5, "1998-07-14")]],
    ["a row has an unsafe id", [ride(2 ** 53, "1998-07-14")]],
    ["a row has a negative zero id", [ride(-0, "1998-07-14")]],
    ["a row is not an object", [ride("i81", "1998-07-13"), null]],
    ["a row is a list", [["i81"]]],
    ["the answer is not a list", { activities: [] }],
  ])("is not complete when %s", (_case, payload) => {
    expect(inventoryActivityWindow(WINDOW, payload).complete).toBe(false);
  });
});
