import { describe, expect, it } from "vitest";
import { classifyProp } from "./parity-classify.ts";

function type(design: string, live: string) {
  const [designSize = "", designLine = ""] = design.split("/");
  const [liveSize = "", liveLine = ""] = live.split("/");
  const lineHeights = { design: designLine, live: liveLine };
  return {
    fontSize: classifyProp("fontSize", designSize, liveSize, lineHeights).status,
    lineHeight: classifyProp("lineHeight", designLine, liveLine, lineHeights).status,
  };
}

describe("design parity type classification", () => {
  it("reports a large token whose line height grows past the board as drift", () => {
    expect(type("17px/26px", "20px/32.5px")).toEqual({ fontSize: "DRIFT", lineHeight: "DRIFT" });
    expect(type("18px/28px", "20px/32.5px")).toEqual({ fontSize: "DRIFT", lineHeight: "DRIFT" });
  });

  it("allows a 17 or 18 px board size on the 16 or 20 px token while the line height stays within 2 px", () => {
    expect(type("17px/26px", "20px/28px")).toEqual({
      fontSize: "INTENTIONAL_TOKEN",
      lineHeight: "MATCH",
    });
    expect(type("18px/28px", "20px/28px")).toEqual({
      fontSize: "INTENTIONAL_TOKEN",
      lineHeight: "MATCH",
    });
    expect(type("17px/26px", "16px/24px")).toEqual({
      fontSize: "INTENTIONAL_TOKEN",
      lineHeight: "MATCH",
    });
  });

  it("reports a 17 or 18 px board size as drift when the line height moves more than 2 px", () => {
    expect(type("18px/28px", "16px/24px")).toEqual({ fontSize: "DRIFT", lineHeight: "DRIFT" });
    expect(type("17px/26px", "20px/29px")).toEqual({ fontSize: "DRIFT", lineHeight: "DRIFT" });
  });

  it("keeps the small type token swaps", () => {
    expect(type("11px/15px", "12px/16px")).toEqual({
      fontSize: "INTENTIONAL_TOKEN",
      lineHeight: "MATCH",
    });
    expect(type("13px/18px", "14px/20px")).toEqual({
      fontSize: "INTENTIONAL_TOKEN",
      lineHeight: "MATCH",
    });
    expect(type("16px/24px", "16px/24px")).toEqual({ fontSize: "MATCH", lineHeight: "MATCH" });
  });

  it("reports any other size change as drift", () => {
    expect(type("14px/20px", "20px/28px")).toEqual({ fontSize: "DRIFT", lineHeight: "DRIFT" });
  });
});
