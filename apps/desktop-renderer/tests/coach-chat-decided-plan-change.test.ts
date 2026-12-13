import type { PlanChangeModel } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { startChat } from "./coach-chat-harness";

const ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

describe("the workouts of a decided Plan Change", () => {
  it("the window reads the workouts of a decided Plan Change with plan_change.read, not with plan.list", async () => {
    const { chat, coach } = startChat();
    const change = { changeId: ID } as PlanChangeModel;
    coach.answer = () => ({ status: "found", change });
    expect(await chat.actions.readPlanChange(ID)).toEqual({ status: "found", change });
    expect(coach.calls).toEqual([{ method: "plan_change.read", params: { changeId: ID } }]);
  });

  it("takes the answer gone", async () => {
    const { chat, coach, surface } = startChat();
    coach.answer = () => ({ status: "gone" });
    expect(await chat.actions.readPlanChange(ID)).toEqual({ status: "gone" });
    expect(surface().actions).toEqual({});
  });

  it("marks only this Plan Change when the read fails", async () => {
    const { chat, coach, surface } = startChat();
    coach.answer = () => {
      throw new Error("closed");
    };
    expect(await chat.actions.readPlanChange(ID)).toBeNull();
    expect(surface().actions).toEqual({ [`plan-change:${ID}`]: "failed" });
  });
});
