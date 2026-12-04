import { USAGE_EVENTS_ENDPOINT } from "@enduragent/coach-contract";

export type UsageEventsEnvironment = Readonly<Record<string, string | undefined>>;

export type UsageEventsGate =
  | { readonly kind: "on" }
  | { readonly kind: "off"; readonly reason: "variable"; readonly variable: string }
  | { readonly kind: "off"; readonly reason: "ci" };

export const USAGE_EVENTS_TELEMETRY_VARIABLE = "ENDURAGENT_TELEMETRY";
export const USAGE_EVENTS_DO_NOT_TRACK_VARIABLE = "DO_NOT_TRACK";
export const USAGE_EVENTS_ENDPOINT_VARIABLE = "ENDURAGENT_USAGE_EVENTS_ENDPOINT";
export const USAGE_EVENTS_TELEMETRY_OFF = "ENDURAGENT_TELEMETRY=0";
export const USAGE_EVENTS_DO_NOT_TRACK_ON = "DO_NOT_TRACK=1";

const TELEMETRY_OFF_VALUES: ReadonlySet<string> = new Set(["0", "false", "off", "no"]);
const DO_NOT_TRACK_VALUES: ReadonlySet<string> = new Set(["1", "true", "yes"]);
const CI_FALSE_VALUES: ReadonlySet<string> = new Set(["", "0", "false"]);
export const CONTINUOUS_INTEGRATION_VARIABLES = Object.freeze([
  "CI",
  "CONTINUOUS_INTEGRATION",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "CIRCLECI",
  "TRAVIS",
  "BUILDKITE",
  "JENKINS_URL",
  "TF_BUILD",
  "TEAMCITY_VERSION",
  "CODEBUILD_BUILD_ID",
  "APPVEYOR",
  "BITBUCKET_BUILD_NUMBER",
  "DRONE",
  "SEMAPHORE",
]);
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

function normalized(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

export function continuousIntegrationVariable(env: UsageEventsEnvironment): string | undefined {
  return CONTINUOUS_INTEGRATION_VARIABLES.find((name) => {
    const value = env[name];
    return value !== undefined && !CI_FALSE_VALUES.has(value.trim().toLowerCase());
  });
}

export function isContinuousIntegration(env: UsageEventsEnvironment): boolean {
  return continuousIntegrationVariable(env) !== undefined;
}

export function resolveUsageEventsGate(env: UsageEventsEnvironment): UsageEventsGate {
  const telemetry = normalized(env[USAGE_EVENTS_TELEMETRY_VARIABLE]);
  if (telemetry !== undefined && TELEMETRY_OFF_VALUES.has(telemetry.toLowerCase())) {
    return {
      kind: "off",
      reason: "variable",
      variable: `${USAGE_EVENTS_TELEMETRY_VARIABLE}=${telemetry}`,
    };
  }
  const doNotTrack = normalized(env[USAGE_EVENTS_DO_NOT_TRACK_VARIABLE]);
  if (doNotTrack !== undefined && DO_NOT_TRACK_VALUES.has(doNotTrack.toLowerCase())) {
    return {
      kind: "off",
      reason: "variable",
      variable: `${USAGE_EVENTS_DO_NOT_TRACK_VARIABLE}=${doNotTrack}`,
    };
  }
  if (isContinuousIntegration(env)) return { kind: "off", reason: "ci" };
  return { kind: "on" };
}

function isDevelopmentOrTest(env: UsageEventsEnvironment): boolean {
  const nodeEnv = normalized(env.NODE_ENV);
  return normalized(env.VITEST) !== undefined || nodeEnv === "development" || nodeEnv === "test";
}

function isLoopbackEventsUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.pathname === "/v1/events" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === ""
  );
}

export function resolveUsageEventsEndpoint(input: {
  readonly official: boolean;
  readonly env: UsageEventsEnvironment;
}): string | undefined {
  const override = normalized(input.env[USAGE_EVENTS_ENDPOINT_VARIABLE]);
  if (override !== undefined && isLoopbackEventsUrl(override)) return override;
  if (isDevelopmentOrTest(input.env)) return undefined;
  if (override !== undefined) return override === USAGE_EVENTS_ENDPOINT ? override : undefined;
  return input.official ? USAGE_EVENTS_ENDPOINT : undefined;
}
