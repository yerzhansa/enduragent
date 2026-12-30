import { PassThrough, Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  EXIT_AGENT_ERROR,
  EXIT_SUCCESS,
  type CoachEngine,
  type TurnEvent,
} from "@enduragent/coach-contract";
import { runCoachRepl } from "../src/repl.js";
import {
  createCoachVerbRequest,
  createLocalCoachVerbTransport,
  runCoachVerb,
} from "../src/verbs/index.js";

const HALF = "Ride easy tomorrow, and do not";
const CUT = "The reply was cut off before its end.";
const NOTE_SAVED = "The coach saved a note, but your message got no answer.";
const turnId = "turn-1";
const chatId = "cli:1";

const says = (delta: string): TurnEvent => ({ type: "text_delta", turnId, delta });
const fails = (kind: "reply-cut" | "provider-down", key: string, said: string): TurnEvent => ({
  type: "error",
  turnId,
  chatId,
  error_class: "unknown",
  kind,
  message: { key },
  athleteMessage: said,
  overflowAttempts: 0,
  timeoutAttempts: 0,
  rateLimitAttempts: 0,
  duration_ms: 1,
  compactions: 0,
});
const cut = fails("reply-cut", "coach.error.replyCut", CUT);
const failedAfterANote = fails("provider-down", "coach.error.noteSaved", NOTE_SAVED);
const failed = fails("provider-down", "coach.error.unknown", "Sorry.");

function engineThatFails(events: readonly TurnEvent[]): CoachEngine {
  let turns = 0;
  const chat: CoachEngine["chat"] = async (_request, onEvent) => {
    turns += 1;
    if (turns > 1) return { text: "A whole reply." };
    for (const event of events) onEvent?.(event);
    throw new Error("private turn detail");
  };
  return { chat } as CoachEngine;
}

function screen() {
  const written = { stdout: "", stderr: "" };
  const stream = (name: keyof typeof written) =>
    new Writable({
      write(chunk, _encoding, callback) {
        written[name] += String(chunk);
        callback();
      },
    });
  return { written, stdout: stream("stdout"), stderr: stream("stderr") };
}

async function talk(events: readonly TurnEvent[]) {
  const { written, stdout, stderr } = screen();
  const input = new PassThrough();
  input.end("first\nsecond\n");
  const exitCode = await runCoachRepl({
    engine: engineThatFails(events),
    terminal: { input, stdout, stderr, isTTY: false },
    signal: new AbortController().signal,
    createSessionId: () => "1",
  });
  return { exitCode, ...written };
}

async function askOnce(outputMode: "text" | "json", events: readonly TurnEvent[]) {
  const { written, stdout, stderr } = screen();
  const exitCode = await runCoachVerb({
    request: createCoachVerbRequest({
      verb: { name: "ask", input: { kind: "argv", text: "first" } },
      chatId,
      stdinText: undefined,
      signal: new AbortController().signal,
      callerCwd: "/",
    }),
    outputMode,
    terminal: { stdout, stderr },
    transport: createLocalCoachVerbTransport(engineThatFails(events)),
  });
  return { exitCode, ...written };
}

describe("a reply on the command line that did not finish", () => {
  it.each([
    ["a cut reply", [says("Ride easy tomorrow,"), says(" and do not"), cut]],
    ["a cut second try", [says("Rest"), { type: "text-reset", turnId } as const, says(HALF), cut]],
  ])("%s prints its text and that it was cut off, and the chat goes on", async (_what, events) => {
    expect(await talk(events)).toEqual({
      exitCode: EXIT_SUCCESS,
      stdout: `${HALF}\nA whole reply.\n`,
      stderr: `${CUT}\n`,
    });
  });

  it("a failure after a saved note names the note, and the chat goes on", async () => {
    expect(await talk([failedAfterANote])).toEqual({
      exitCode: EXIT_SUCCESS,
      stdout: "A whole reply.\n",
      stderr: `${NOTE_SAVED}\n`,
    });
  });

  it("a failure that left nothing ends the chat as before", async () => {
    expect(await talk([failed])).toEqual({
      exitCode: EXIT_AGENT_ERROR,
      stdout: "",
      stderr: "Enduragent could not complete this turn.\n",
    });
  });

  it("the chat command prints the text of a cut reply, and its exit code says that it failed", async () => {
    expect(await askOnce("text", [says(HALF), cut])).toEqual({
      exitCode: EXIT_AGENT_ERROR,
      stdout: `${HALF}\n`,
      stderr: `${CUT}\n`,
    });
  });

  it("the chat command prints no half reply as JSON", async () => {
    expect(await askOnce("json", [says(HALF), cut])).toEqual({
      exitCode: EXIT_AGENT_ERROR,
      stdout: "",
      stderr: `${CUT}\n`,
    });
  });
});
