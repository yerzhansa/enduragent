import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Memory } from "../../core/src/memory/store.js";
import { FLUSH_ROUTES } from "./helpers/flush-routes.js";
import {
  cutTheShownTextAt,
  FILLER,
  HISTORY,
  labelsAbove,
  linesRightAbove,
  MEDICAL,
  PROGRAMS,
  replyThrough,
  rides,
  saveBeforeASummary,
  saveTo,
  withoutRides,
} from "./helpers/long-memory.js";
import { linesStoredIn } from "./helpers/repeating-ai.js";
import { replyThroughClaudeCli, replyThroughCodexApp } from "./helpers/scripted-cli-programs.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

let root: string;
let memory: Memory;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "note-and-label-"));
  memory = new Memory(root);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe.each(PROGRAMS)("a save to a section that is too long for $program", (program) => {
  async function save(stored: readonly string[], sent: readonly string[]): Promise<string[]> {
    memory.writeSection(HISTORY, [...stored, "### Rides", ...rides(program.rides)].join("\n"));
    const before = linesStoredIn(memory, HISTORY);

    const [answer = ""] = await replyThrough(program, memory, [[saveTo(HISTORY, sent)]]);

    expect(answer).toContain('"saved":true');
    const after = linesStoredIn(memory, HISTORY);
    expect(after).toEqual(expect.arrayContaining(before));
    return withoutRides(after);
  }

  it("does not put a new injury under the label of the healed ones", async () => {
    const pain = "Lower back pain on long climbs";

    await save(
      [
        "Injuries (current):",
        "Left knee pain above 90 rpm",
        "Injuries (healed):",
        "- Broken arm 1999",
        "- Collarbone 2015",
      ],
      ["Injuries (current):", pain],
    );

    expect(labelsAbove(memory, HISTORY, pain)).toEqual(["Injuries (current):"]);
  });

  it("does not put a sentence without a label under the label that stands last", async () => {
    const pain = "Lower back pain on climbs";

    await save(["Current:", "- Left knee pain", "Healed:", "- Broken arm 1999"], [pain]);

    expect(labelsAbove(memory, HISTORY, pain)).not.toContain("Healed:");
  });

  it.each([
    {
      under: "a new date",
      stored: ["2026-11-02", "Left knee hurts on climbs, took two days off."],
      sent: ["2026-12-05", "Left knee hurts on climbs, took two days off."],
    },
    {
      under: "a new date, with an empty line between them",
      stored: ["2026-11-02", "", "Left knee hurts on climbs, took two days off."],
      sent: ["2026-12-05", "", "Left knee hurts on climbs, took two days off."],
    },
    {
      under: "a name without a colon",
      stored: ["Left knee", "hurts on climbs"],
      sent: ["Right knee", "hurts on climbs"],
    },
    {
      under: "a new date above a list",
      stored: ["2026-11-02", "", "- hurts on climbs"],
      sent: ["2026-12-05", "", "- hurts on climbs"],
    },
    {
      under: "a new date in the list",
      stored: ["- 2026-11-02", "- hurts on climbs"],
      sent: ["- 2026-12-05", "- hurts on climbs"],
    },
    {
      under: "a heading with a new date",
      stored: ["### 2026-11-02", "- Left knee hurts on climbs"],
      sent: ["### 2026-12-28", "- Left knee hurts on climbs"],
    },
  ])("stores a known sentence again under $under", async ({ stored, sent }) => {
    await save(stored, sent);

    const [heading = ""] = sent;
    const fact = sent.at(-1) ?? "";
    expect(linesRightAbove(memory, HISTORY, fact)).toEqual(
      expect.arrayContaining([heading, stored[0]]),
    );
  });

  describe.each([
    { size: "short", copied: [] as readonly string[] },
    { size: "long", copied: ["### Rides", ...rides(30)] },
  ])("in a $size text", ({ copied }) => {
    it.each([
      {
        note: "three names above it",
        stored: ["Left knee", "", "2026-11-02", "", "Climbs", "", "hurts"],
        sent: ["Right knee", "", "2026-11-02", "", "Climbs", "", "hurts"],
      },
      {
        note: "a sentence above it",
        stored: ["Left knee.", "", "Hurts on climbs"],
        sent: ["Right knee.", "", "Hurts on climbs"],
      },
      {
        note: "a list between it and the label",
        stored: ["Left knee:", "- hurts", "", "Worse since June"],
        sent: ["Right knee:", "- swollen", "", "Worse since June"],
      },
    ])("does not leave out a known note with $note", async ({ stored, sent }) => {
      const withWords = (lines: readonly string[]): string[] => lines.filter((line) => line !== "");

      const after = await save(stored, [...sent, ...copied]);

      expect(after).toEqual([
        expect.stringMatching(/^### Added /u),
        ...withWords(sent),
        "### Earlier notes",
        ...withWords(stored),
        "### Rides",
      ]);
    });
  });

  it.each([
    {
      what: "a pain that is back",
      stored: ["- Left knee hurts", "- Sleeps well"],
      sent: ["- Left knee hurts"],
    },
    {
      what: "two known sentences that stood apart",
      stored: ["Left knee.", "", "Fine.", "", "Right knee.", "", "Hurts on climbs."],
      sent: ["Left knee.", "", "Hurts on climbs."],
    },
    {
      what: "a known sentence under a label of its own list",
      stored: ["Right knee.", "", "Now:", "- hurts", "", "Left knee."],
      sent: ["Left knee.", "", "Now:", "- hurts"],
    },
  ])("stores $what under the day of today", async ({ stored, sent }) => {
    const after = await save(stored, sent);

    expect(after.slice(0, after.indexOf("### Earlier notes"))).toEqual([
      expect.stringMatching(/^### Added /u),
      ...sent.filter((line) => line !== ""),
    ]);
  });

  it("does not store a long list again when the AI changes only the line above it", async () => {
    memory.writeSection(HISTORY, ["Weight 70 kg", "", ...rides(program.rides)].join("\n"));
    const sent = ["Weight 71 kg", "", ...rides(100)];

    await replyThrough(program, memory, [[saveTo(HISTORY, sent)]]);

    const after = linesStoredIn(memory, HISTORY);
    expect(withoutRides(after).slice(1)).toEqual([
      "Weight 71 kg",
      "### Earlier notes",
      "Weight 70 kg",
    ]);
    expect(after).toHaveLength(4 + program.rides);
  });

  it("does not put a new line of the left knee under the right knee", async () => {
    await save(
      ["### Left knee", "- hurts", "### Right knee", "- fine"],
      ["### Left knee", "- swollen"],
    );

    expect(labelsAbove(memory, HISTORY, "- swollen")).toEqual(["### Left knee"]);
  });
});

describe.each(FLUSH_ROUTES)("the memory save before a summary, through $route", ({ llmFor }) => {
  it("keeps a forbidden medicine under its label", async () => {
    const ibuprofen = "Ibuprofen (stomach bleeding 2024)";
    memory.writeSection(FILLER, "");
    memory.writeSection(
      MEDICAL,
      [
        "Must not take:",
        "Aspirin (allergy)",
        ibuprofen,
        "Takes now:",
        "- Salbutamol before hard rides",
      ].join("\n"),
    );
    cutTheShownTextAt(memory, ibuprofen);

    const { prompt } = await saveBeforeASummary(llmFor, memory, MEDICAL, [
      ["Must not take:", "Aspirin (allergy)", "Takes now:", "- Vitamin D, 1000 units"],
    ]);

    expect(prompt).not.toContain(ibuprofen);
    expect(labelsAbove(memory, MEDICAL, ibuprofen)).toEqual(["Must not take:"]);
    expect(labelsAbove(memory, MEDICAL, "- Salbutamol before hard rides")).toEqual(["Takes now:"]);
    expect(labelsAbove(memory, MEDICAL, "- Vitamin D, 1000 units")).toEqual(["Takes now:"]);
  });

  it.each([
    {
      under: "its date",
      stored: ["2026-11-02", "Left knee hurts on climbs, took two days off."],
      sent: ["2026-12-05", "Left knee hurts on climbs, took two days off."],
    },
    {
      under: "its name without a colon",
      stored: ["Left knee", "hurts on climbs"],
      sent: ["Right knee", "hurts on climbs"],
    },
  ])("keeps a sentence that it did not show under $under", async ({ stored, sent }) => {
    const [heading = "", fact = ""] = stored;
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, ["Bee allergy", ...stored].join("\n"));
    cutTheShownTextAt(memory, heading);

    await saveBeforeASummary(llmFor, memory, MEDICAL, [["Bee allergy", ...sent]]);

    expect(linesRightAbove(memory, MEDICAL, fact)).toEqual([sent[0], heading]);
  });

  it("keeps the date of a sentence when the text was cut between the two", async () => {
    const fact = "Left knee hurts on climbs, took two days off.";
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, ["Bee allergy", "", "2026-11-02", "", fact].join("\n"));
    cutTheShownTextAt(memory, fact);

    await saveBeforeASummary(llmFor, memory, MEDICAL, [["Bee allergy"]]);

    expect(linesRightAbove(memory, MEDICAL, fact)).toEqual(["2026-11-02"]);
  });

  it.each([
    { start: "an empty line and the date line", lead: ["", "_updated: 2026-12-02"] },
    { start: "two date lines", lead: ["_updated: 2026-12-01", "_updated: 2026-12-02"] },
  ])("keeps a line through two saves when the first starts with $start", async ({ lead }) => {
    memory.writeSection(FILLER, "");
    memory.writeSection(MEDICAL, ["### Now", "- Asthma", "- Low iron"].join("\n"));
    cutTheShownTextAt(memory, "- Low iron");
    const first = [...lead, "### Now", "- Asthma", "- Bee allergy"];

    await saveBeforeASummary(llmFor, memory, MEDICAL, [first, [...first, "- Sleeps badly"]]);

    expect(linesStoredIn(memory, MEDICAL)).toEqual(
      expect.arrayContaining(["- Low iron", "- Bee allergy", "- Sleeps badly"]),
    );
    expect(labelsAbove(memory, MEDICAL, "- Low iron")).toEqual(["### Now"]);
  });
});

describe.each([
  {
    program: "Codex 0.130",
    run: (reply: Parameters<typeof replyThroughCodexApp>[0]) =>
      replyThroughCodexApp(reply, "0.130.0", 12_000),
  },
  {
    program: "the Claude CLI without hooks",
    run: (reply: Parameters<typeof replyThroughClaudeCli>[0]) =>
      replyThroughClaudeCli(reply, "are-off"),
  },
])("a save through $program, which does not report what the AI saw", (program) => {
  it.each([
    {
      change: "puts a heading above the old lines",
      stored: ["- Left knee hurts", "- Saddle sores in June"],
      sent: [
        "### Injuries",
        "- Left knee hurts",
        "- Saddle sores in June",
        "- Lower back hurts on climbs",
      ],
    },
    {
      change: "fills an empty heading",
      stored: ["### Now", "### Healed", "- Broken arm 1999"],
      sent: ["### Now", "- Lower back hurts on climbs", "### Healed", "- Broken arm 1999"],
    },
    {
      change: "writes only the new fact",
      stored: ["- Left knee hurts", "- Saddle sores in June"],
      sent: ["- Lower back hurts on climbs"],
    },
  ])("is refused once at most when the AI $change", async ({ stored, sent }) => {
    memory.writeSection(HISTORY, stored.join("\n"));
    const save = [saveTo(HISTORY, sent)];

    const answers = await replyThrough(program, memory, [save, save]);

    expect(answers[1]).toContain('"saved":true');
    expect(linesStoredIn(memory, HISTORY)).toEqual(
      expect.arrayContaining([...stored, "- Lower back hurts on climbs"]),
    );
  });
});
