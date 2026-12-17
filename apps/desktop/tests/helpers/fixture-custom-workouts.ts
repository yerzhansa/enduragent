import {
  CustomWorkoutsResultSchema,
  type CustomWorkoutsOperations,
} from "@enduragent/coach-contract";

export function customWorkoutsRoute(
  invoke: (method: string, params: unknown) => Promise<readonly unknown[]>,
  finalFrame: (frames: readonly unknown[]) => unknown,
): CustomWorkoutsOperations {
  return {
    async custom_workouts(request) {
      return CustomWorkoutsResultSchema.parse(finalFrame(await invoke("custom_workouts", request)));
    },
  };
}
