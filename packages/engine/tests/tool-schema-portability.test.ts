import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asSchema, type ToolSet } from "ai";
import { cyclingSport } from "@enduragent/sport-cycling";
import { afterEach, describe, expect, it } from "vitest";
import { buildCoachToolDefinitions } from "../src/agent/claude-cli/coach-tools.js";
import { buildCoachMcpToolDefinitions } from "../src/agent/codex-agent/mcp-endpoint.js";
import { assembleCoachTools } from "../src/agent/coach-tool-assembly.js";
import { runMemoryFlush } from "../src/agent/memory-flush.js";
import {
  createCoreToolsWithSportConfig,
  createPureCoreIntervalsTools,
} from "../src/sport/platform-tools.js";
import type {
  AthleteDataReaderPort,
  EngineHostPorts,
  PlatformCalendarMutationsPort,
} from "../src/host-ports.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";

const reader: AthleteDataReaderPort = {
  getAthlete: async () => ({ ok: true, value: {} }),
  listWellness: async () => ({ ok: true, value: [] }),
  listActivities: async () => ({ ok: true, value: [] }),
  getActivity: async () => ({ ok: true, value: {} }),
  getStreams: async () => ({ ok: true, value: {} }),
  listCalendar: async () => ({ ok: true, value: [] }),
  freshness: () => undefined,
};

const mutations: PlatformCalendarMutationsPort = {
  createEvent: async () => ({}),
  readEventForDelete: async ({ eventId }) => ({ id: eventId, startDateLocal: "2999-01-01" }),
  updateEvent: async () => ({}),
  deleteEvent: async () => ({}),
};

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function desktopPorts(): EngineHostPorts {
  const root = mkdtempSync(join(tmpdir(), "tool-forms-"));
  roots.push(root);
  const base = baseAgentConfig(root);
  return {
    ...base,
    platform: { legacyClient: null, athleteData: reader, calendarMutations: mutations },
    planningRead: {
      getPlanningReadModel: async () => ({
        schemaVersion: 1,
        status: "no-plan",
        asOfDateKey: 20260601,
        plan: null,
      }),
    },
    planCreation: {
      open: async () => ({ status: "unavailable" }),
      change: async () => ({ status: "unavailable" }),
    },
    conversationSearch: { search: async () => ({ snippets: [], more: false }) },
    workoutPreparation: {
      prepare: async () => ({ kind: "prepared", changeCount: 1 }),
      settleTurn: async () => undefined,
      readPending: async () => ({ kind: "none" }),
    },
    workoutToolPolicy: { modeFor: () => "review-card" },
  };
}

function assembledSets(): Record<string, ToolSet> {
  const { toolSets } = assembleCoachTools({
    sport: cyclingSport,
    ports: desktopPorts(),
    llm: { generate: async () => Promise.reject(new Error("no model in this test")) },
    tz: "UTC",
  });
  if (toolSets.kind !== "by-policy") throw new Error("the desktop chooses tools by policy");
  return Object.fromEntries(
    Object.entries(toolSets.modes).flatMap(([mode, { chat, plan }]) => [
      [`${mode} chat`, chat],
      [`${mode} plan`, plan],
    ]),
  );
}

async function flushTools(): Promise<ToolSet> {
  const { memory } = desktopPorts();
  let sent: ToolSet | undefined;
  const stopped = new Error("the tools are read");
  await runMemoryFlush({
    llm: {
      generate: async ({ tools }: { tools?: ToolSet }) => {
        sent = tools;
        throw stopped;
      },
    } as never,
    messages: [],
    memory,
    memorySections: cyclingSport.memorySections,
  }).catch((error: unknown) => {
    if (error !== stopped) throw error;
  });
  if (sent === undefined) throw new Error("the memory flush sent no tools");
  return sent;
}

async function formsWithoutObject(tools: ToolSet): Promise<string[]> {
  const forms = await Promise.all(
    Object.entries(tools).map(async ([name, { inputSchema }]) => ({
      name,
      form: (await asSchema(inputSchema).jsonSchema) as Record<string, unknown>,
    })),
  );
  return forms
    .filter(
      ({ form }) =>
        form.type !== "object" || ["oneOf", "anyOf", "allOf"].some((choice) => choice in form),
    )
    .map(({ name }) => name);
}

describe("core tool schema portability", () => {
  it("emits plain object schemas without root combinators", async () => {
    const toolsets = [
      createPureCoreIntervalsTools(null, "UTC", reader, mutations),
      createCoreToolsWithSportConfig(null, ["Ride"], reader),
    ];

    for (const toolset of toolsets) {
      for (const registered of Object.values(toolset)) {
        const current = registered as { inputSchema: never };
        const schema = (await Promise.resolve(asSchema(current.inputSchema).jsonSchema)) as Record<
          string,
          unknown
        >;
        expect(schema.type).toBe("object");
        expect(schema).not.toHaveProperty("anyOf");
        expect(schema).not.toHaveProperty("oneOf");
        expect(schema).not.toHaveProperty("allOf");
      }
    }
  });
});

const DESKTOP_SETS = ["none chat", "none plan", "review-card chat", "review-card plan"];

describe("the form of every tool the desktop sends", () => {
  it("checks every tool set that the desktop builds", () => {
    expect(
      Object.keys(assembledSets()).sort(),
      "DESKTOP_SETS must name each set of the desktop, so that the form of its tools is checked",
    ).toEqual(DESKTOP_SETS);
  });

  it("holds every tool of a normal desktop message", () => {
    const names = Object.keys(assembledSets()["review-card chat"] ?? {});
    expect(names).toEqual(
      expect.arrayContaining([
        "read_plan_reference",
        "request_plan_change",
        "request_user_decision",
        "conversation_search",
        "start_plan_creation",
        "change_plan_creation",
        "prepare_workout_changes",
        "get_pending_workout_changes",
        "memory_write",
      ]),
    );
  });

  it.each(DESKTOP_SETS)("is one object with no choice at its top: %s", async (set) => {
    const tools = assembledSets()[set] ?? {};
    expect(Object.keys(tools)).not.toEqual([]);
    expect(await formsWithoutObject(tools)).toEqual([]);
  });

  it("is one object with no choice at its top when the coach saves its memory", async () => {
    const tools = await flushTools();
    expect(Object.keys(tools)).toEqual(["memory_write", "ledger_append"]);
    expect(await formsWithoutObject(tools)).toEqual([]);
  });

  it("tells the Claude and Codex programs which inputs read_plan_reference takes", () => {
    const tools = assembledSets()["review-card chat"] ?? {};
    const named = ({ name }: { readonly name: string }) => name === "read_plan_reference";
    const claude = buildCoachToolDefinitions(tools, { messages: [] }).find(named);
    const codex = buildCoachMcpToolDefinitions({ tools, ctx: undefined } as never).find(named);
    expect(Object.keys(claude?.inputSchema ?? {})).toEqual(["kind", "workoutId"]);
    expect(
      Object.keys((codex?.inputSchema as unknown as { shape: object } | undefined)?.shape ?? {}),
    ).toEqual(["kind", "workoutId"]);
  });
});
