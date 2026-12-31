import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getEffectiveSections } from "@enduragent/engine/sport";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMemoryFlush } from "../../engine/src/agent/memory-flush.js";
import { ATHLETE_CONTEXT_MAX_CHARS } from "../../engine/src/agent/system-prompt.js";
import { FLUSH_ROUTES } from "../../engine/tests/helpers/flush-routes.js";
import { linesStoredIn, RepeatingAi } from "../../engine/tests/helpers/repeating-ai.js";
import { OneFtpMemory, oneFtpCyclingSport, redactFtpValue } from "../src/one-ftp-coach.js";

vi.mock("../../engine/src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const PROFILE = "cycling-profile";
const FTP = "- FTP 282W in the ramp test (athlete, 1998-06-08)";
const MAX_HR = "- Max HR 188 bpm (athlete, 1998-06-08)";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "one-ftp-unseen-"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("the memory save before a summary, with one FTP", () => {
  it.each(FLUSH_ROUTES)(
    "keeps the stored FTP below the save when the AI knows the line from the chat, where the number is hidden, through $route",
    async ({ llmFor }) => {
      const memory = new OneFtpMemory(root);
      memory.writeSection("notes", `- ${"x".repeat(ATHLETE_CONTEXT_MAX_CHARS)}`);
      memory.writeSection(PROFILE, FTP);
      const hiddenFtp = redactFtpValue(FTP);
      const fact = `${hiddenFtp}\n${MAX_HR}`;

      await runMemoryFlush({
        llm: llmFor(new RepeatingAi(memory, { saves: [{ section: PROFILE, fact }] })),
        messages: [{ role: "user", content: "My max heart rate is 188." }],
        memory,
        memorySections: getEffectiveSections(oneFtpCyclingSport),
      });

      expect(linesStoredIn(memory, PROFILE)).toEqual([
        expect.stringMatching(/^### Added \d{4}-\d{2}-\d{2}$/u),
        hiddenFtp,
        MAX_HR,
        "### Earlier notes",
        FTP,
      ]);
    },
  );

  it.each(FLUSH_ROUTES)(
    "keeps an FTP line that it did not show, and never hides a number, through $route",
    async ({ llmFor }) => {
      const memory = new OneFtpMemory(root);
      memory.writeSection("notes", `- ${"x".repeat(ATHLETE_CONTEXT_MAX_CHARS)}`);
      memory.writeSection(PROFILE, FTP);
      const ai = new RepeatingAi(memory, { saves: [{ section: PROFILE, fact: MAX_HR }] });

      await runMemoryFlush({
        llm: llmFor(ai),
        messages: [{ role: "user", content: "My max heart rate is 188." }],
        memory,
        memorySections: getEffectiveSections(oneFtpCyclingSport),
      });

      expect(ai.shown).not.toContain("see intervals.icu");
      expect(linesStoredIn(memory, PROFILE)).toEqual(expect.arrayContaining([FTP, MAX_HR]));
    },
  );
});
