import { crashReportSentryEvent, type CrashReport } from "./crash-report.js";

declare const __ENDURAGENT_SENTRY_DSN__: string | undefined;

export const CRASH_REPORT_SEND_TIMEOUT_MS = 15_000;

export type CrashReportSendOutcome = "sent" | "failed";

export interface CrashReportFetch {
  (
    url: string,
    init: {
      readonly method: "POST";
      readonly headers: Readonly<Record<string, string>>;
      readonly body: string | Uint8Array<ArrayBuffer>;
      readonly credentials: "omit";
      readonly signal: AbortSignal;
    },
  ): Promise<{ readonly status: number; readonly headers: { get(name: string): string | null } }>;
}

export interface CrashReportSender {
  readonly configured: boolean;
  send(reports: readonly CrashReport[]): Promise<CrashReportSendOutcome>;
}

const RELEASE_DSN = /^https:\/\/[0-9a-f]{32}@o\d+\.ingest\.us\.sentry\.io\/\d+$/u;
const ACCEPTANCE_DSN = /^http:\/\/[0-9a-f]{32}@127\.0\.0\.1:\d{2,5}\/\d+$/u;

export function resolveCrashReportDsn(input: {
  readonly app: { readonly isPackaged: boolean };
  readonly hidden: boolean;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly buildDsn?: string;
}): string | undefined {
  const acceptance = input.environment.ENDURAGENT_ACCEPTANCE_SENTRY_DSN;
  if (!input.app.isPackaged && input.hidden && acceptance !== undefined) {
    return ACCEPTANCE_DSN.test(acceptance) ? acceptance : undefined;
  }
  const build =
    input.buildDsn ??
    (typeof __ENDURAGENT_SENTRY_DSN__ === "string" ? __ENDURAGENT_SENTRY_DSN__ : "");
  return RELEASE_DSN.test(build) ? build : undefined;
}

export function createCrashReportSender(input: {
  readonly dsn: string | undefined;
  readonly fetch: CrashReportFetch;
  readonly timeoutMs?: number;
}): CrashReportSender {
  const timeoutMs = input.timeoutMs ?? CRASH_REPORT_SEND_TIMEOUT_MS;
  let client: import("@sentry/core/server").ServerRuntimeClient | undefined;
  let sdkVersion = "";
  let statuses: number[] = [];
  let queue: Promise<CrashReportSendOutcome> = Promise.resolve("sent");

  const ensureClient = async () => {
    if (client !== undefined || input.dsn === undefined) return client;
    const core = await import("@sentry/core");
    const { ServerRuntimeClient } = await import("@sentry/core/server");
    sdkVersion = core.SDK_VERSION;
    const userAgent = `sentry.javascript.core/${core.SDK_VERSION}`;
    client = new ServerRuntimeClient({
      dsn: input.dsn,
      integrations: [],
      stackParser: core.createStackParser(),
      transport: (options) =>
        core.createTransport(options, async (request) => {
          const delivery = statuses;
          try {
            const response = await input.fetch(options.url, {
              method: "POST",
              headers: {
                "content-type": "application/x-sentry-envelope",
                "user-agent": userAgent,
                "accept-language": "*",
              },
              body: typeof request.body === "string" ? request.body : new Uint8Array(request.body),
              credentials: "omit",
              signal: AbortSignal.timeout(timeoutMs),
            });
            delivery.push(response.status);
            return {
              statusCode: response.status,
              headers: {
                "x-sentry-rate-limits": response.headers.get("x-sentry-rate-limits"),
                "retry-after": response.headers.get("retry-after"),
              },
            };
          } catch (error) {
            delivery.push(0);
            throw error;
          }
        }),
      platform: "node",
      sendClientReports: false,
      maxBreadcrumbs: 0,
      beforeBreadcrumb: () => null,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
        frameContextLines: 0,
      },
      traceLifecycle: "static",
      enableLogs: false,
      beforeSendTransaction: () => null,
      beforeSend: (event, hint) => {
        const report = (hint.data as { readonly crashReport?: CrashReport } | undefined)
          ?.crashReport;
        if (report === undefined || event.event_id === undefined) return null;
        return crashReportSentryEvent(report, event.event_id, sdkVersion) as typeof event;
      },
    });
    client.init();
    return client;
  };

  const deliver = async (reports: readonly CrashReport[]): Promise<CrashReportSendOutcome> => {
    const active = await ensureClient();
    if (active === undefined) return "failed";
    const delivery: number[] = [];
    statuses = delivery;
    for (const report of reports) {
      active.captureEvent(
        { exception: { values: [{ type: report.errorType }] } },
        { data: { crashReport: report } },
      );
    }
    const flushed = await active.flush(timeoutMs);
    const sent =
      flushed &&
      delivery.length === reports.length &&
      delivery.every((status) => status >= 200 && status < 300);
    return sent ? "sent" : "failed";
  };

  const sendNow = async (reports: readonly CrashReport[]): Promise<CrashReportSendOutcome> => {
    if (reports.length === 0) return "sent";
    try {
      return await deliver(reports);
    } catch {
      return "failed";
    }
  };

  return {
    configured: input.dsn !== undefined,
    send(reports) {
      const next = queue.then(() => sendNow(reports));
      queue = next;
      return next;
    },
  };
}
