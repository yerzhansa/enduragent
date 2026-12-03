import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export interface SentryFixtureEnvelope {
  readonly header: Record<string, unknown>;
  readonly items: readonly {
    readonly header: Record<string, unknown>;
    readonly payload: unknown;
  }[];
}

export interface SentryFixtureRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
  readonly envelope: SentryFixtureEnvelope;
}

export interface SentryFixtureFrame {
  readonly function?: string;
  readonly filename: string;
  readonly lineno: number;
  readonly colno: number;
}

export interface SentryFixtureEvent {
  readonly event_id: string;
  readonly platform: string;
  readonly level: string;
  readonly release: string;
  readonly timestamp?: number;
  readonly exception: {
    readonly values: readonly {
      readonly type: string;
      readonly stacktrace?: { readonly frames: readonly SentryFixtureFrame[] };
    }[];
  };
  readonly contexts: {
    readonly os: { readonly name: string; readonly version?: string };
    readonly app: { readonly app_version: string };
  };
  readonly sdk: unknown;
}

export interface SentryFixturePreview {
  readonly kind: "error" | "native";
  readonly errorType: string;
  readonly where: string;
  readonly appVersion: string;
  readonly os: string;
  readonly time: string | null;
}

export function sentryFixtureEvent(request: SentryFixtureRequest): SentryFixtureEvent {
  const payload = request.envelope.items[0]?.payload;
  if (typeof payload !== "object" || payload === null) throw new Error("no event in the envelope");
  return payload as SentryFixtureEvent;
}

export function previewFromSentryEvent(event: SentryFixtureEvent): SentryFixturePreview {
  const exception = event.exception.values[0];
  if (exception === undefined) throw new Error("no exception in the event");
  const frames = [...(exception.stacktrace?.frames ?? [])].reverse();
  const os = event.contexts.os;
  return {
    kind: exception.type === "Native crash" ? "native" : "error",
    errorType: exception.type,
    where: frames
      .map((frame) =>
        frame.function === undefined
          ? `at ${frame.filename}:${frame.lineno}:${frame.colno}`
          : `at ${frame.function} (${frame.filename}:${frame.lineno}:${frame.colno})`,
      )
      .join("\n"),
    appVersion: event.contexts.app.app_version,
    os: os.version === undefined ? os.name : `${os.name} ${os.version}`,
    time: event.timestamp === undefined ? null : new Date(event.timestamp * 1_000).toISOString(),
  };
}

export interface SentryFixture {
  readonly port: number;
  readonly requests: readonly SentryFixtureRequest[];
  dsn(publicKey: string, projectId?: number): string;
  setStatus(status: number): void;
  close(): Promise<void>;
}

function parseEnvelope(body: string): SentryFixtureEnvelope {
  const lines = body.split("\n").filter((line) => line.length > 0);
  const header = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
  const items: { header: Record<string, unknown>; payload: unknown }[] = [];
  for (let index = 1; index + 1 < lines.length; index += 2) {
    items.push({
      header: JSON.parse(lines[index]!) as Record<string, unknown>,
      payload: JSON.parse(lines[index + 1]!) as unknown,
    });
  }
  return { header, items };
}

function parseEnvelopeOrEmpty(body: string): SentryFixtureEnvelope {
  try {
    return parseEnvelope(body);
  } catch {
    return { header: {}, items: [] };
  }
}

export async function startSentryFixture(
  options: { readonly status?: number } = {},
): Promise<SentryFixture> {
  const requests: SentryFixtureRequest[] = [];
  let status = options.status ?? 200;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const envelope = parseEnvelopeOrEmpty(body);
      requests.push({
        method: request.method ?? "",
        path: (request.url ?? "").split("?")[0] ?? "",
        headers: request.headers,
        body,
        envelope,
      });
      response.writeHead(status, { "content-type": "application/json" });
      response.end(status >= 200 && status < 300 ? "{}" : '{"detail":"fixture refusal"}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    requests,
    dsn: (publicKey, projectId = 7) => `http://${publicKey}@127.0.0.1:${port}/${projectId}`,
    setStatus(next) {
      status = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
