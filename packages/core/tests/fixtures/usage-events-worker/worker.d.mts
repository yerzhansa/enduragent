export interface UsageEventsWorkerEnv {
  readonly POSTHOG_PROJECT_API_KEY?: string;
  readonly USAGE_EVENTS_RATE_LIMITER?: {
    limit(input: { readonly key: string }): Promise<{ readonly success: boolean }>;
  };
}

export function handleRequest(
  request: Request,
  env: UsageEventsWorkerEnv,
  fetchImpl?: (request: Request) => Promise<Response>,
): Promise<Response>;
