export type CoachCallFields = Readonly<Record<string, unknown>>;

export type CoachCallOutcome =
  | { readonly status: "fulfilled"; readonly result: CoachCallFields | undefined }
  | { readonly status: "rejected" };

export type CoachCallObserver = (
  method: string,
  request: CoachCallFields | undefined,
  outcome: CoachCallOutcome,
) => void;
