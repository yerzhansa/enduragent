import {
  COACH_TURN_EVENT_NOTIFICATION_METHOD,
  CoachRpcNotificationEnvelopeSchema,
  JsonRpcResponseEnvelopeSchema,
  serializeCoachRpcEnvelope,
  type CoachRpcNotificationEnvelope,
  type ImportFilesRpcResult,
  type JsonRpcResponseEnvelope,
} from "@enduragent/coach-contract";
import type { CoachClientTerminalEnvelope } from "@enduragent/coach-client";
import type { CoachCliOutputMode } from "../args.js";
import type { CoachCliTerminal } from "../repl.js";
import { createUnfinishedReplyReader, printUnfinishedReply } from "../unfinished-reply.js";
import type { CoachVerbMethodName } from "./types.js";

export interface CoachVerbRenderer {
  readonly onNotificationEnvelope: (envelope: CoachRpcNotificationEnvelope) => void;
  readonly onTerminalEnvelope: (envelope: CoachClientTerminalEnvelope) => void;
  readonly observedTerminal: () => CoachClientTerminalEnvelope | undefined;
  renderSuccess(method: CoachVerbMethodName, envelope: JsonRpcResponseEnvelope): void;
  renderFailure(): void;
}

export function createCoachVerbRenderer(
  outputMode: CoachCliOutputMode,
  terminal: Pick<CoachCliTerminal, "stdout" | "stderr">,
): CoachVerbRenderer {
  let observedTerminal: CoachClientTerminalEnvelope | undefined;
  const reader = createUnfinishedReplyReader();
  return {
    onNotificationEnvelope(envelope) {
      const parsed = CoachRpcNotificationEnvelopeSchema.parse(envelope);
      if (parsed.method === COACH_TURN_EVENT_NOTIFICATION_METHOD) {
        reader.onEvent(parsed.params.event);
      }
      if (outputMode !== "stream-json") return;
      terminal.stdout.write(`${serializeCoachRpcEnvelope(parsed)}\n`);
    },
    onTerminalEnvelope(envelope) {
      const parsed = JsonRpcResponseEnvelopeSchema.parse(envelope);
      if (parsed.id === null) throw new TypeError("unexpected protocol terminal");
      observedTerminal = envelope;
      if (outputMode === "stream-json") {
        terminal.stdout.write(`${serializeCoachRpcEnvelope(parsed)}\n`);
      }
    },
    observedTerminal: () => observedTerminal,
    renderSuccess(method, envelope) {
      if (!("result" in envelope)) throw new TypeError("expected success terminal");
      if (outputMode === "stream-json") return;
      if (outputMode === "json") {
        terminal.stdout.write(`${JSON.stringify(envelope.result)}\n`);
        return;
      }
      if (method === "chat") {
        const result = envelope.result as { readonly text: string };
        terminal.stdout.write(`${result.text}\n`);
        return;
      }
      if (method === "importFiles") {
        const result = envelope.result as ImportFilesRpcResult;
        const availability =
          result.publication.status === "available"
            ? "Coaching access to activities and streams is available."
            : "Coaching access to activities and streams is temporarily unavailable; retry the import.";
        terminal.stdout.write(
          `Local library import: ${result.files.imported} of ${result.files.total} files imported (${result.files.quarantined} quarantined). ${availability}\n`,
        );
        return;
      }
      if (method === "sync") {
        const result = envelope.result as { readonly published: boolean };
        terminal.stdout.write(
          result.published
            ? "Training data refreshed.\n"
            : "Training data checked; no new snapshot was published.\n",
        );
        return;
      }
      terminal.stdout.write(`${JSON.stringify(envelope.result, null, 2)}\n`);
    },
    renderFailure() {
      const unfinished = reader.read();
      if (unfinished === undefined) {
        terminal.stderr.write("Enduragent could not complete this command.\n");
        return;
      }
      printUnfinishedReply(
        outputMode === "text" ? unfinished : { ...unfinished, text: "" },
        terminal,
      );
    },
  };
}
