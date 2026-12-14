import { describe, expect, it } from "vitest";
import {
  findTimelineSearchMatches,
  foldTimelineSearchText,
  timelineSearchTerms,
} from "../src/index.js";

const marked = (text: string, query: string) =>
  findTimelineSearchMatches(text, timelineSearchTerms(query)).map(({ start, end }) =>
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

  it("marks every word that starts with any term, folding case and diacritics", () => {
    expect(marked("Sore knees after the long rides", "knee ride")).toEqual(["knees", "rides"]);
    expect(marked("Coffee at the Café", "CAFE")).toEqual(["Café"]);
  });
});
