import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zodSchema, type ModelMessage, type ToolCallPart } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boundToolResultProvenance, unwrapBoundToolResult } from "@enduragent/engine";
import {
  buildMemoryWriteInputSchema,
  createMemoryTools,
} from "../../engine/src/sport/memory-tools.js";
import { Memory } from "../src/memory/store.js";

const SECTIONS = [
  { name: "person", description: "Name and weight", inject: true },
  { name: "cycling-history", description: "Cycling injuries", inject: false },
  { name: "notes", description: "Anything else", inject: false },
];
const HISTORY = "cycling-history";
const KNEE = "- Left knee hurts above 90 rpm (athlete, 1998-03-03)";
const BACK = "- Lower back hurts on long climbs (athlete, 1998-03-09)";
const GARMIN = { garmin: true, nonGarmin: false, unknown: false };

let dataDir: string;
let memory: Memory;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "hidden-section-save-"));
  memory = new Memory(dataDir);
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

interface Call {
  readonly name: "memory_read" | "memory_write";
  readonly input: Record<string, unknown>;
}

const read: Call = { name: "memory_read", input: {} };
const save = (content: string, section = HISTORY): Call => ({
  name: "memory_write",
  input: { type: "memory", section, content },
});

function reply(tools = createMemoryTools(memory, SECTIONS)) {
  const context = {};
  const question: ModelMessage = { role: "user", content: "synthetic question" };
  let messages: ModelMessage[] = [question];
  let calls = 0;
  return {
    async step(...batch: readonly Call[]): Promise<unknown[]> {
      const sent = messages;
      const results: unknown[] = [];
      const answers: ModelMessage[] = [];
      const asked: ToolCallPart[] = [];
      for (const { name, input } of batch) {
        const toolCallId = `functions.${name}:${String(calls)}`;
        calls += 1;
        asked.push({ type: "tool-call", toolCallId, toolName: name, input });
        const execute = tools[name].execute as (input: unknown, options: unknown) => unknown;
        const result = unwrapBoundToolResult(
          await execute(input, { toolCallId, messages: sent, experimental_context: context }),
        );
        results.push(result);
        answers.push({
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId,
              toolName: name,
              output: { type: "text", value: JSON.stringify(result) },
            },
          ],
        });
      }
      messages = [...sent, { role: "assistant", content: asked }, ...answers];
      return results;
    },
    startAgainAfterAFailedCall(): void {
      messages = [question];
      calls = 0;
    },
  };
}

const stored = (section = HISTORY): string => memory.readSection(section) ?? "";
const isAddedOnTop = { saved: true, note: expect.stringContaining("above it, under") };
const isRefusalWith = (text: string) => ({
  saved: false,
  currentContent: expect.stringContaining(text),
});

describe("saving to a memory section that the coach does not see", () => {
  it("keeps an older injury when a later message saves a new one without reading first", async () => {
    await reply().step(save(KNEE));

    const [answer] = await reply().step(save(BACK));

    expect(answer).toMatchObject(isRefusalWith(KNEE));
    expect(stored()).toContain(KNEE);
    expect(stored()).not.toContain(BACK);
  });

  it("replaces the section on the second save, because the refusal showed the old text", async () => {
    await reply().step(save(KNEE));
    const later = reply();
    await later.step(save(BACK));

    expect(await later.step(save(`${KNEE}\n${BACK}`))).toEqual([{ saved: true }]);

    expect(stored()).toContain(`${KNEE}\n${BACK}`);
  });

  it("lets the coach remove an injury that a read in the same reply showed", async () => {
    await reply().step(save(`${KNEE}\n${BACK}`));
    const later = reply();
    await later.step(read);

    expect(await later.step(save(BACK))).toEqual([{ saved: true }]);

    expect(stored()).not.toContain(KNEE);
  });

  it("does not count a read in an earlier reply", async () => {
    await reply().step(save(KNEE));
    await reply().step(read);

    const [answer] = await reply().step(save(BACK));

    expect(answer).toMatchObject(isRefusalWith(KNEE));
    expect(stored()).toContain(KNEE);
  });

  it("still counts a read after the coach started another section in the same reply", async () => {
    await reply().step(save(KNEE));
    const later = reply();
    await later.step(read);
    await later.step(save("- 75 kg", "person"));

    expect(await later.step(save(BACK))).toEqual([{ saved: true }]);
    expect(stored()).toContain(BACK);
  });

  it("refuses again with the new text when the section changed after it was shown", async () => {
    await reply().step(save(KNEE));
    const later = reply();
    await later.step(read);
    const flushed = `${KNEE}\n- Saddle raised 5 mm (coach, 1998-03-08)`;
    memory.writeSection(HISTORY, flushed, "flush");

    const [answer] = await later.step(save(`${KNEE}\n${BACK}`));

    expect(answer).toMatchObject(isRefusalWith("Saddle raised 5 mm"));
    expect(stored()).toContain("Saddle raised 5 mm");
    expect(await later.step(save(`${flushed}\n${BACK}`))).toEqual([{ saved: true }]);
  });

  it("does not count a read that was asked for together with the save", async () => {
    await reply().step(save(KNEE));

    const [, answer] = await reply().step(read, save(BACK));

    expect(answer).toMatchObject(isRefusalWith(KNEE));
    expect(stored()).toContain(KNEE);
  });

  it("keeps every fact when two saves to one section are written together", async () => {
    await reply().step(save(KNEE));

    const sores = "- Saddle sores (athlete, 1998-03-09)";
    const later = await reply().step(save(BACK), save(sores));

    expect(later).toMatchObject([isRefusalWith(KNEE), isAddedOnTop]);
    expect(stored()).toContain(`${sores}\n### Earlier notes\n${KNEE}`);

    memory.writeSection(HISTORY, "");
    const fresh = await reply().step(save(KNEE), save(BACK));

    expect(fresh).toMatchObject([{ saved: true }, isRefusalWith(KNEE)]);
    expect(stored()).toContain(KNEE);
  });

  it.each([
    ["a new fact", BACK, isAddedOnTop],
    ["only what is stored already", "- Two knees (athlete, 1998-03-08)", { saved: false }],
  ])(
    "does not take the answer to a save of %s for the refusal of a failed call with the same id",
    async (_what, second, answer) => {
      const dated = "- Two knees (athlete, 1998-03-08)";
      memory.writeSection(HISTORY, `${dated}\n- Left knee hurts\n- Sleeps well`);
      const coach = reply();
      expect(await coach.step(save("- Bee allergy"))).toMatchObject([
        isRefusalWith("Left knee hurts"),
      ]);
      coach.startAgainAfterAFailedCall();

      expect(await coach.step(save(second))).toMatchObject([answer]);
      await coach.step(save("- Bee allergy"));

      expect(stored()).toContain("- Left knee hurts");
    },
  );

  it("does not count a text that a failed model call took away again", async () => {
    await reply().step(save(KNEE));
    const later = reply();
    await later.step(read);
    later.startAgainAfterAFailedCall();

    const [answer] = await later.step(save(BACK));

    expect(answer).toMatchObject(isRefusalWith(KNEE));
    expect(stored()).toContain(KNEE);
  });

  it.each([
    ["to another section", save("- 75 kg", "person")],
    [
      "of a daily note that names the section",
      { name: "memory_write", input: { type: "daily", section: HISTORY, content: "Slept well" } },
    ],
  ] as const)(
    "does not count a text of a failed model call when a save %s gets the same id",
    async (_what, other) => {
      await reply().step(save(KNEE));
      const later = reply();
      await later.step(save(BACK));
      later.startAgainAfterAFailedCall();
      await later.step(other);

      const [answer] = await later.step(save(BACK));

      expect(answer).toMatchObject(isAddedOnTop);
      expect(stored()).toContain(`${BACK}\n### Earlier notes\n${KNEE}`);
    },
  );

  it("does not count a read that is too long for the model to get", async () => {
    await reply().step(save(KNEE), save("x".repeat(90_000), "notes"));
    const later = reply();
    await later.step(read);

    const [answer] = await later.step(save(BACK));

    expect(answer).toMatchObject(isRefusalWith(KNEE));
    expect(stored()).toContain(KNEE);
  });

  it("replaces a long section after a read that the coach got in full", async () => {
    await reply().step(save(`${KNEE}\n${"x".repeat(50_000)}`));
    const later = reply();
    await later.step(read);

    expect(await later.step(save(BACK))).toEqual([{ saved: true }]);
    expect(stored()).not.toContain(KNEE);
  });

  it("never replaces a section that is too long to show, and names another place for the new fact", async () => {
    const long = `${KNEE}\n${"x".repeat(90_000)}`;
    await reply().step(save(long));
    const later = reply();

    const answers = [...(await later.step(save(BACK))), ...(await later.step(save(BACK)))];

    for (const answer of answers) {
      expect(answer).toMatchObject({ saved: false, reason: expect.stringContaining("daily") });
      expect(answer).not.toHaveProperty("currentContent");
    }
    expect(stored()).toContain(long);
  });

  it("knows the text that it saved earlier in the same reply", async () => {
    const same = reply();
    await same.step(save(KNEE));

    expect(await same.step(save(`${KNEE}\n${BACK}`))).toEqual([{ saved: true }]);

    expect(stored()).toContain(BACK);
  });

  it("saves at once to a hidden section that holds nothing", async () => {
    expect(await reply().step(save(KNEE))).toEqual([{ saved: true }]);
    memory.writeSection("notes", "");

    expect(await reply().step(save("- Likes hills", "notes"))).toEqual([{ saved: true }]);

    expect(stored("notes")).toContain("- Likes hills");
  });

  it("shows only the section that the save would have replaced", async () => {
    await reply().step(save(KNEE), save("- Likes hills", "notes"));

    const [answer] = await reply().step(save(BACK));

    expect(JSON.stringify(answer)).not.toContain("Likes hills");
  });

  it("does not call the refusal an error, which would cancel a workout card of the same reply", async () => {
    await reply().step(save(KNEE));

    const [answer] = await reply().step(save(BACK));

    expect(answer).toMatchObject({ saved: false });
    expect(answer).not.toHaveProperty("error");
  });

  it("passes on where the shown text came from", async () => {
    memory.writeSection(HISTORY, "Garmin recovery trend", "flush", GARMIN);
    const tools = createMemoryTools(memory, SECTIONS, { bindProvenance: true });

    const answer = await tools.memory_write.execute!(
      { type: "memory", section: HISTORY, content: BACK },
      { toolCallId: "call-1", messages: [], experimental_context: {} },
    );

    expect(unwrapBoundToolResult(answer)).toMatchObject(isRefusalWith("Garmin recovery trend"));
    expect(boundToolResultProvenance(answer)).toEqual(GARMIN);
  });

  it("does not count a read when the caller reports that the model has no messages yet", async () => {
    memory.writeSection(HISTORY, KNEE);
    const { memory_read, memory_write } = createMemoryTools(memory, SECTIONS);
    const options = { messages: [], experimental_context: {} };
    await memory_read.execute!({}, { ...options, toolCallId: "call-1" });

    const { input } = save(BACK);
    const answer = await memory_write.execute!(input as never, {
      ...options,
      toolCallId: "call-2",
    });

    expect(answer).toMatchObject(isRefusalWith(KNEE));
    expect(stored()).toContain(KNEE);
  });

  it("protects the section too when the caller gives no reply and no messages", async () => {
    const { memory_write } = createMemoryTools(memory, SECTIONS);
    const write = (content: string) =>
      memory_write.execute!({ type: "memory", section: HISTORY, content }, {} as never);
    expect(await write(KNEE)).toEqual({ saved: true });

    expect(await write(BACK)).toMatchObject(isRefusalWith(KNEE));
    expect(await write(`${KNEE}\n${BACK}`)).toEqual({ saved: true });
    expect(await write("- Only this")).toMatchObject(isRefusalWith(KNEE));

    expect(stored()).toContain(BACK);
  });
});

describe("a blind save that keeps every stored line of a section that the coach does not see", () => {
  const OLD = "- Left knee hurts above 90 rpm\n- Saddle raised 5 mm";

  it.each([
    ["the old lines and a new one after them", `${OLD}\n${BACK}`],
    [
      "a new line before and between them",
      `${BACK}\n- Left knee hurts above 90 rpm\n- New\n- Saddle raised 5 mm`,
    ],
    ["other spaces", "  -  Left knee  hurts above 90 rpm \r\n  - Saddle raised 5 mm"],
    ["empty lines between them", "- Left knee hurts above 90 rpm\n\n \n- Saddle raised 5 mm\n"],
    ["other list marks", "* Left knee hurts above 90 rpm\n• Saddle raised 5 mm"],
    ["no list marks", "Left knee hurts above 90 rpm\nSaddle raised 5 mm"],
  ])("goes through with %s", async (_what, content) => {
    memory.writeSection(HISTORY, OLD);

    expect(await reply().step(save(content))).toEqual([{ saved: true }]);
  });

  it.each([
    ["split", "whole", "NFD", "NFC"],
    ["whole", "split", "NFC", "NFD"],
  ] as const)(
    "goes through when the memory holds %s letters and the save has %s ones",
    async (_stored, _saved, storedForm, savedForm) => {
      const line = "- Колено болит, велотренажёр и йога";
      memory.writeSection(HISTORY, line.normalize(storedForm));

      const content = `${line.normalize(savedForm)}\n${BACK}`;

      expect(await reply().step(save(content))).toEqual([{ saved: true }]);
      expect(stored()).toContain(content);
    },
  );

  it.each([
    ["the lines in another order", "- Saddle raised 5 mm\n- Left knee hurts above 90 rpm"],
    ["a line that says more", `- Left knee hurts above 90 rpm, less now\n- Saddle raised 5 mm`],
    ["another number", "- Left knee hurts above 80 rpm\n- Saddle raised 5 mm"],
    ["only one of the lines", "- Saddle raised 5 mm"],
    ["a line moved under another one", "- Left knee hurts above 90 rpm\n  - Saddle raised 5 mm"],
  ])("is refused with %s", async (_what, content) => {
    memory.writeSection(HISTORY, OLD);

    expect(await reply().step(save(content))).toMatchObject([isRefusalWith("Left knee")]);
    expect(stored()).toContain(OLD);
  });

  it("counts a line that is stored twice as two lines", async () => {
    const twice = "Left knee:\n- hurts\nRight knee:\n- hurts";
    memory.writeSection(HISTORY, twice);

    expect(await reply().step(save("Left knee:\nRight knee:\n- hurts"))).toMatchObject([
      isRefusalWith("Left knee"),
    ]);
    expect(await reply().step(save(`${twice}\n${BACK}`))).toEqual([{ saved: true }]);
  });

  it("does not take one saved line for two equal lines that follow each other", async () => {
    memory.writeSection(HISTORY, "- hurts\n- hurts");

    expect(await reply().step(save("- hurts"))).toMatchObject([isRefusalWith("- hurts\n- hurts")]);
    expect(await reply().step(save("- hurts\n- hurts"))).toEqual([{ saved: true }]);
  });
});

describe("saving to a memory section that the coach sees in full", () => {
  it("replaces it at once, as before", async () => {
    memory.writeSection("person", "Weight 72 kg");

    expect(await reply().step(save("Weight 71 kg", "person"))).toEqual([{ saved: true }]);

    expect(stored("person")).toContain("Weight 71 kg");
    expect(stored("person")).not.toContain("72 kg");
  });

  it("still adds a daily note without a section", async () => {
    const note = { name: "memory_write", input: { type: "daily", content: "Slept well" } } as const;

    expect(await reply().step(note)).toEqual([{ saved: true }]);

    expect(memory.readDailyNotes()).toContain("Slept well");
  });
});

describe("the form of memory_write", () => {
  it("is one object without a choice at its top", () => {
    const { jsonSchema } = zodSchema(buildMemoryWriteInputSchema(["person", HISTORY]));

    expect(jsonSchema).toMatchObject({ type: "object" });
    expect(Object.keys(jsonSchema)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(?:anyOf|oneOf|allOf)$/u)]),
    );
  });

  it("tells the coach what to do after a refused save", () => {
    const { description } = createMemoryTools(memory, SECTIONS).memory_write;

    expect(description).toContain("saved: false");
    expect(description).toContain("currentContent");
  });
});
