import { describe, expect, it } from "vitest";
import {
  findTimelineSearchMatches,
  foldTimelineSearchText,
  timelineSearchTerms,
} from "../src/index.js";

const marked = (text: string, query: string, mode: "phrase" | "all-terms" = "phrase") =>
  findTimelineSearchMatches(text, timelineSearchTerms(query), mode).map(({ start, end }) =>
    text.slice(start, end),
  );

describe("timeline search text", () => {
  it("splits a query into letter and digit runs and drops the rest", () => {
    expect(timelineSearchTerms(' "long-ride" AND * 1h40: ')).toEqual([
      "long",
      "ride",
      "AND",
      "1h40",
    ]);
    expect(timelineSearchTerms(" -- ")).toEqual([]);
    expect(timelineSearchTerms("a b c d e f g h i j k l m n o p q r")).toHaveLength(16);
  });

  it("folds case and diacritics", () => {
    expect(foldTimelineSearchText("Café NAÏVE Øresund")).toBe("cafe naive øresund");
  });

  it("marks a phrase at word starts with the last word as a prefix", () => {
    expect(marked("Done the long ride, then a long-ride plan.", "long rid")).toEqual([
      "long ride",
      "long-ride",
    ]);
    expect(marked("I override the plan; the ride was long", "ride")).toEqual(["ride"]);
    expect(marked("Coffee at the Café", "CAFE")).toEqual(["Café"]);
    expect(marked("ride long ride", "long ride ride")).toEqual([]);
  });

  it("marks every word that starts with any term in all-terms mode", () => {
    expect(marked("Sore knees after the long rides", "knee ride", "all-terms")).toEqual([
      "knees",
      "rides",
    ]);
  });
});
