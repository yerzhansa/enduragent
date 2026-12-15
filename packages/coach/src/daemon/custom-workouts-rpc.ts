import {
  COACH_RPC_METHOD_REGISTRY,
  type CustomWorkoutsOperations,
} from "@enduragent/coach-contract";

export type CustomWorkoutsRpcOperations = Partial<CustomWorkoutsOperations>;

export function callCustomWorkouts(
  params: unknown,
  operations: CustomWorkoutsRpcOperations,
): Promise<unknown> {
  const request = COACH_RPC_METHOD_REGISTRY.custom_workouts.requestSchema.parse(params);
  if (operations.custom_workouts === undefined)
    throw new TypeError("Custom workouts operation is unavailable.");
  return operations.custom_workouts(request);
}
