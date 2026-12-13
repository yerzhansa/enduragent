import { COACH_RPC_METHOD_REGISTRY, type CoachRpcService } from "@enduragent/coach-contract";

export type PlanLibraryMethod =
  | "plan.list"
  | "plan.close"
  | "plan.calendar"
  | "plan_change.read"
  | "plan_change.apply";

export type PlanLibraryOperations = Partial<Pick<CoachRpcService, PlanLibraryMethod>>;

function required<T>(operation: T | undefined, unavailable: string): T {
  if (operation === undefined) throw new TypeError(unavailable);
  return operation;
}

export async function callPlanLibraryMethod(
  method: PlanLibraryMethod,
  params: unknown,
  operations: PlanLibraryOperations,
): Promise<unknown> {
  switch (method) {
    case "plan.list": {
      const request = COACH_RPC_METHOD_REGISTRY["plan.list"].requestSchema.parse(params);
      return required(operations["plan.list"], "Plan library operation is unavailable.")(request);
    }
    case "plan.close": {
      const request = COACH_RPC_METHOD_REGISTRY["plan.close"].requestSchema.parse(params);
      return required(operations["plan.close"], "Plan closure operation is unavailable.")(request);
    }
    case "plan.calendar": {
      const request = COACH_RPC_METHOD_REGISTRY["plan.calendar"].requestSchema.parse(params);
      return required(
        operations["plan.calendar"],
        "Plan calendar operation is unavailable.",
      )(request);
    }
    case "plan_change.read": {
      const request = COACH_RPC_METHOD_REGISTRY["plan_change.read"].requestSchema.parse(params);
      return required(
        operations["plan_change.read"],
        "Plan Change read operation is unavailable.",
      )(request);
    }
    case "plan_change.apply": {
      const request = COACH_RPC_METHOD_REGISTRY["plan_change.apply"].requestSchema.parse(params);
      return required(
        operations["plan_change.apply"],
        "Plan Change apply operation is unavailable.",
      )(request);
    }
  }
}
