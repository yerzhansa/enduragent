import { describe, expect, it, vi } from "vitest";
import type { ContextEntry } from "../src/agent/conversation-context.js";
import {
  buildDigest,
  capEpisodeText,
  EPISODE_MAX_CHARS,
  EpisodeSummaryFailedError,
  MaintenanceBudgetExhaustedError,
  summarizeEpisode,
} from "../src/agent/episode-summary.js";
import type { LLM } from "../src/llm.js";
import type { GenerateOptions } from "../src/sport.js";

const FULL = [
  "## Athlete Profile\n- Left knee niggle since 2 Mar.",
  "## Training Status\n- Coach proposed moving Saturday's long ride to Sunday; approved 3 Mar.",
  "## Coach Stance\n- Coach promised to check the knee on Friday.",
  "## Discussion Context\n- Talked about the club ride.",
  "## Pending Questions\n- None.",
].join("\n");

function entry(seq: number, localDay: string, athleteText: string, extra = {}): ContextEntry {
  return {
    seq,
    kind: "turn",
    localDay,
    tokens: 100,
    messages: [
      { role: "user", content: athleteText },
      { role: "assistant", content: `Reply ${seq}.` },
    ],
    facts: { athleteText, ...extra },
  };
}

function llm(...texts: string[]) {
  const calls: GenerateOptions[] = [];
  const generate = vi.fn(async (opts: GenerateOptions) => {
    calls.push(opts);
    return { text: texts[calls.length - 1] ?? "" };
  });
  return { llm: { generate } as unknown as LLM, calls };
}

const entries = [
  entry(1, "1998-03-02", "My left knee hurts a bit."),
  entry(2, "1998-03-03", "Move Saturday's ride to Sunday please."),
];

describe("episode summaries", () => {
  it("sends only the range's messages with their days, under the compact role", async () => {
    const stub = llm(FULL);
    const signal = new AbortController().signal;
    const text = await summarizeEpisode({ ...stub, entries, signal, chargeModelCall: () => true });

    expect(text).toBe(FULL);
    const [call] = stub.calls;
    expect(call).toMatchObject({ caller: "compact", deadlineMs: 120_000, signal });
    expect(call?.messages).toEqual([
      {
        role: "user",
        content:
          "Summarize these conversation messages.\n\n" +
          "[1998-03-02] user: My left knee hurts a bit.\n[1998-03-02] assistant: Reply 1.\n" +
          "[1998-03-03] user: Move Saturday's ride to Sunday please.\n[1998-03-03] assistant: Reply 2.",
      },
    ]);
    expect(call?.system).toContain("leave out fitness, fatigue, form");
    expect(call?.system).toContain("anything the athlete asked the coach to remember");
  });

  it("retries once with the missing headings and fails after a second bad summary", async () => {
    const fixed = llm("No headings here.", FULL);
    const signal = new AbortController().signal;
    expect(await summarizeEpisode({ ...fixed, entries, signal, chargeModelCall: () => true })).toBe(
      FULL,
    );
    expect(String(fixed.calls[1]?.messages?.[0]?.content)).toContain("## Athlete Profile");

    const broken = llm("No headings here.", "Still none.");
    await expect(
      summarizeEpisode({ ...broken, entries, signal, chargeModelCall: () => true }),
    ).rejects.toBeInstanceOf(EpisodeSummaryFailedError);
    expect(broken.calls).toHaveLength(2);
  });

  it("charges every model call and stops when the day's calls are spent", async () => {
    const stub = llm("No headings here.", FULL);
    const charges = [true, false];
    await expect(
      summarizeEpisode({
        ...stub,
        entries,
        signal: new AbortController().signal,
        chargeModelCall: () => charges.shift() ?? false,
      }),
    ).rejects.toBeInstanceOf(MaintenanceBudgetExhaustedError);
    expect(stub.calls).toHaveLength(1);
  });

  it("caps an episode at 4,000 characters", () => {
    const capped = capEpisodeText("x".repeat(9_000));
    expect(capped).toHaveLength(EPISODE_MAX_CHARS);
    expect(capped.endsWith("[Truncated]")).toBe(true);
  });
});

describe("digest episodes", () => {
  it("lists each day's athlete messages, Plan references and decisions", () => {
    const digest = buildDigest([
      entry(1, "1998-03-02", `First ${"long ".repeat(60)}message`),
      entry(2, "1998-03-02", "Show me the week.", { planReference: "looked at Training Week 3" }),
      {
        ...entry(3, "1998-03-03", "Which ride?"),
        kind: "decision-requested",
        facts: { athleteText: "Which ride?", decision: 'Pick a ride (answered "Hills")' },
      },
    ]);
    const lines = digest.split("\n");
    expect(lines[0]).toBe("Digest of this stretch (no summary was written):");
    expect(lines[1]).toBe("[1998-03-02]");
    expect(lines[2]).toBe(`- Athlete: ${`First ${"long ".repeat(60)}message`.slice(0, 160)}`);
    expect(lines.slice(3)).toEqual([
      "- Athlete: Show me the week.",
      "- Plan: looked at Training Week 3",
      "[1998-03-03]",
      "- Athlete: Which ride?",
      '- Decision: Pick a ride (answered "Hills")',
    ]);
  });

  it("drops what the coach said, the results of tools and the end of a long message", () => {
    const rideDay = entry(1, "1998-03-02", `${"long ".repeat(40)}and my knee hurts`);
    const digest = buildDigest([
      {
        ...rideDay,
        messages: [
          ...rideDay.messages,
          {
            role: "tool",
            content: [
              {
                type: "tool-result",
                toolCallId: "call-1",
                toolName: "get_activity",
                output: { type: "text", value: "Ride of 84 km" },
              },
            ],
          },
        ],
      },
    ]);

    expect(digest.split("\n").slice(1)).toEqual([
      "[1998-03-02]",
      `- Athlete: ${"long ".repeat(32)}`,
    ]);
  });

  it("drops the newest lines first when it is full", () => {
    const digest = buildDigest(
      Array.from({ length: 60 }, (_, index) =>
        entry(index + 1, "1998-03-02", `Message ${index} ${"word ".repeat(40)}`),
      ),
    );
    const named = [...digest.matchAll(/Athlete: Message (\d+) /gu)].map(([, at]) => Number(at));

    expect(named).toEqual(Array.from({ length: 22 }, (_, index) => index));
  });

  it("stays within 4,000 characters and says how many lines it left out", () => {
    const many = Array.from({ length: 200 }, (_, index) =>
      entry(index + 1, "1998-03-02", `Message ${index} ${"word ".repeat(30)}`),
    );
    const digest = buildDigest(many);
    expect(digest.length).toBeLessThanOrEqual(EPISODE_MAX_CHARS);
    expect(digest).toMatch(/\n… \d+ more lines left out$/u);
  });
});
