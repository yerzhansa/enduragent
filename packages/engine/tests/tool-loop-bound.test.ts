import { describe, expect, it } from "vitest";
import { DEFAULT_TOOL_CALL_LIMIT, toolLoopBound } from "../src/agent/turn-budget.js";

describe("the tool loop bound", () => {
  it("stops after ten steps unless the host sets no limit", () => {
    const counted = toolLoopBound(undefined);
    expect(DEFAULT_TOOL_CALL_LIMIT).toBe(10);
    expect(counted.maxSteps).toBe(10);
    expect(counted.stopWhen).toHaveLength(1);
    expect(toolLoopBound("none")).toEqual({ stopWhen: [], maxSteps: Number.POSITIVE_INFINITY });
  });
});
