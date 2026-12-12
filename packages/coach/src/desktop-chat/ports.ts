export interface WorkoutHistoryClose {
  closePostedBefore(beforeMs: number): Promise<"closed" | "sending">;
}
