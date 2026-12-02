import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const API_ROOT = "https://intervals.icu/api/v1";
const TEST_ATHLETE_ID = "INTERVALS_ATHLETE_ID_2";
const TEST_ATHLETE_KEY = "INTERVALS_API_KEY_2";
const REAL_ATHLETE_ID = "INTERVALS_ATHLETE_ID";
const REAL_ATHLETE_KEY = "INTERVALS_API_KEY";

export const SYNTHETIC_EXTERNAL_ID_PREFIX = "enduragent-synth-";
export const SYNTHETIC_NAME_PREFIX = "Synthetic";

export interface IcuResponse {
  readonly status: number;
  readonly json: unknown;
}

export interface IcuRequestOptions {
  readonly query?: Readonly<Record<string, string | number | boolean>>;
  readonly json?: unknown;
  readonly form?: FormData;
}

export interface TestAthlete {
  readonly envFile: string;
  readonly auditRoot: string;
  request(method: string, path: string, options?: IcuRequestOptions): Promise<IcuResponse>;
  requireOk(method: string, path: string, options?: IcuRequestOptions): Promise<unknown>;
  withApiKey<T>(use: (apiKey: string) => Promise<T>): Promise<T>;
  redact(text: string): string;
}

export class TestAthleteRefusal extends Error {}

export function parseEnvFile(text: string): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/u)) {
    const match = /^([A-Z0-9_]+)=(.*)$/u.exec(line);
    if (match === null) continue;
    const [, name, raw] = match;
    if (name === undefined || raw === undefined) continue;
    values.set(name, raw.trim().replace(/^["']|["']$/gu, ""));
  }
  return values;
}

export function findEnvFile(start: string, explicit: string | undefined): string {
  if (explicit !== undefined) {
    const path = resolve(explicit);
    if (!existsSync(path)) throw new TestAthleteRefusal(`env file not found: ${path}`);
    return path;
  }
  let directory = resolve(start);
  for (;;) {
    const candidate = join(directory, ".env");
    if (
      existsSync(candidate) &&
      parseEnvFile(readFileSync(candidate, "utf8")).has(TEST_ATHLETE_KEY)
    ) {
      return candidate;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      throw new TestAthleteRefusal(
        `no .env with ${TEST_ATHLETE_KEY} above ${start}; pass --env-file <path>`,
      );
    }
    directory = parent;
  }
}

export function testAthleteCredentials(values: ReadonlyMap<string, string>): {
  readonly athleteId: string;
  readonly apiKey: string;
} {
  const athleteId = values.get(TEST_ATHLETE_ID) ?? "";
  const apiKey = values.get(TEST_ATHLETE_KEY) ?? "";
  if (athleteId.length === 0 || apiKey.length === 0) {
    throw new TestAthleteRefusal(`${TEST_ATHLETE_ID} and ${TEST_ATHLETE_KEY} are required`);
  }
  if (athleteId === values.get(REAL_ATHLETE_ID) || apiKey === values.get(REAL_ATHLETE_KEY)) {
    throw new TestAthleteRefusal("the test athlete equals the real athlete; refusing");
  }
  return { athleteId, apiKey };
}

function authorization(apiKey: string): string {
  return `Basic ${Buffer.from(`API_KEY:${apiKey}`).toString("base64")}`;
}

async function call(
  apiKey: string,
  athleteId: string,
  method: string,
  path: string,
  options: IcuRequestOptions = {},
): Promise<IcuResponse> {
  const url = new URL(API_ROOT + path.replaceAll("{id}", encodeURIComponent(athleteId)));
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, String(value));
  }
  const headers: Record<string, string> = { authorization: authorization(apiKey) };
  let body: string | FormData | undefined;
  if (options.form !== undefined) body = options.form;
  else if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.json);
  }
  const response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(60_000) });
  const text = await response.text();
  let json: unknown = text;
  if (text.length > 0) {
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = text.slice(0, 500);
    }
  }
  return { status: response.status, json };
}

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function openTestAthlete(input: {
  readonly scriptDirectory: string;
  readonly envFile?: string;
}): Promise<TestAthlete> {
  const envFile = findEnvFile(input.scriptDirectory, input.envFile);
  const { athleteId, apiKey } = testAthleteCredentials(parseEnvFile(readFileSync(envFile, "utf8")));
  const owner = await call(apiKey, athleteId, "GET", "/athlete/0");
  if (owner.status !== 200 || String(record(owner.json).id) !== athleteId) {
    throw new TestAthleteRefusal(
      `the test key does not resolve to the test athlete (status ${owner.status}); refusing`,
    );
  }
  const request = (method: string, path: string, options?: IcuRequestOptions) =>
    call(apiKey, athleteId, method, path, options);
  return {
    envFile,
    auditRoot: join(dirname(envFile), ".audit", "synthetic"),
    request,
    async requireOk(method, path, options) {
      const response = await request(method, path, options);
      if (response.status < 200 || response.status >= 300) {
        const detail =
          typeof response.json === "string" ? response.json : JSON.stringify(response.json);
        throw new Error(
          `intervals.icu ${method} ${path} answered ${response.status}: ${detail.slice(0, 300)}`,
        );
      }
      return response.json;
    },
    async withApiKey(use) {
      return await use(apiKey);
    },
    redact(text) {
      const basic = Buffer.from(`API_KEY:${apiKey}`).toString("base64");
      return text
        .replaceAll(basic, "[redacted]")
        .replaceAll(apiKey, "[redacted]")
        .replaceAll(athleteId, "[athlete]");
    },
  };
}
