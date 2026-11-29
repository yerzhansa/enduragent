import type {
  PlanChangeApplyRpcParams,
  PlanChangePreviewRpcParams,
} from "@enduragent/coach-contract";
import type { CoachClient } from "@enduragent/coach-client";
import { describe, expect, it, vi } from "vitest";
import { applyPlanChange, previewPlanChange } from "../src/chat/plan-change-rpc";
import type { DesktopCoachClientProvider } from "../src/coach-client";

function clientProvider() {
  const client: CoachClient = {
    call: async () => {
      throw new Error("Unexpected RPC call");
    },
    get handshake(): CoachClient["handshake"] {
      throw new Error("Unexpected handshake read");
    },
    close: async () => undefined,
  };
  const clients: DesktopCoachClientProvider = {
    getClient: async () => client,
    reconnect: async () => client,
    onConnectionOpen: () => () => undefined,
    close: async () => undefined,
  };
  return { clients, call: vi.spyOn(client, "call") };
}

const preview: PlanChangePreviewRpcParams = {
  commandId: "preview-command",
  planId: "plan-active",
  expectedVersion: 4,
  intent: { kind: "weekly-duration", hours: 6 },
};

describe("Plan Change RPC adapters", () => {
  it("preserves confirmed command ids and preview and decision payloads", async () => {
    const { clients, call } = clientProvider();
    call.mockResolvedValue({ status: "rejected", reason: "stale-version" });
    const decision: PlanChangeApplyRpcParams = {
      commandId: "apply-command",
      planId: "plan-active",
      expectedVersion: 5,
      changeId: "change-pending",
      decision: "apply",
    };
    expect(await previewPlanChange(clients, preview)).toEqual({
      status: "rejected",
      reason: "stale-version",
    });
    await applyPlanChange(clients, decision);
    await applyPlanChange(clients, {
      ...decision,
      commandId: "cancel-command",
      decision: "cancel",
    });
    expect(call).toHaveBeenNthCalledWith(1, "plan_change.preview", { ...preview });
    expect(call).toHaveBeenNthCalledWith(2, "plan_change.apply", { ...decision });
    expect(call).toHaveBeenNthCalledWith(3, "plan_change.apply", {
      ...decision,
      decision: "cancel",
      commandId: "cancel-command",
    });
    expect(call).toHaveBeenCalledTimes(3);
  });

  it("forwards preview transport options when supplied", async () => {
    const { clients, call } = clientProvider();
    call.mockResolvedValue({ status: "rejected", reason: "stale-version" });
    const options = { onEvent: vi.fn() };
    expect(await previewPlanChange(clients, preview, options)).toEqual({
      status: "rejected",
      reason: "stale-version",
    });
    expect(call).toHaveBeenCalledWith("plan_change.preview", { ...preview }, options);
  });
});
