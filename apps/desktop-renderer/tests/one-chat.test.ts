import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COACH_RPC_METHOD_REGISTRY } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const THIS_TEST = "apps/desktop-renderer/tests/one-chat.test.ts";

const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8" })
  .split("\0")
  .filter((file) => file !== "" && existsSync(`${REPO}${file}`));

const code = tracked.filter(
  (file) => /\.(ts|tsx|mjs|cjs|js|json|ya?ml|sh)$/u.test(file) && !file.startsWith("specs/"),
);

function filesNaming(pattern: RegExp, files = code): readonly string[] {
  return files.filter((file) => pattern.test(readFileSync(`${REPO}${file}`, "utf8")));
}

const WINDOW_CODE = tracked.filter((file) =>
  /^apps\/(desktop-renderer|desktop)\/src\/.*\.(ts|tsx)$/u.test(file),
);

const OLD_REQUESTS = [
  "enqueueChatMessage",
  "getChatQueue",
  "removeQueuedChatMessage",
  "resumeChatQueue",
  "runQueuedCommand",
  "retryQueuedTurn",
  "discardQueuedTurn",
] as const;

const OLD_WINDOW_FILES = [
  "apps/desktop-renderer/src/chat",
  "apps/desktop-renderer/src/ui/chat",
  "apps/desktop-renderer/src/state/chat-slice.ts",
  "apps/desktop-renderer/src/state/chat-stream.ts",
  "apps/desktop-renderer/src/state/coach-card-slice.ts",
  "apps/desktop-renderer/src/state/adapters/chat.ts",
  "apps/desktop-renderer/src/turn-state.ts",
  "apps/desktop-renderer/src/plan/chat-card.ts",
  "packages/coach/src/desktop-chat/new-chat-switch.ts",
  "apps/desktop/src/main/new-chat-argument.ts",
] as const;

function catalogKeys(): readonly string[] {
  const keys: string[] = [];
  const walk = (node: unknown, path: string): void => {
    if (typeof node !== "object" || node === null) {
      keys.push(path);
      return;
    }
    for (const [key, value] of Object.entries(node))
      walk(value, path === "" ? key : `${path}.${key}`);
  };
  walk(JSON.parse(readFileSync(`${REPO}packages/i18n/catalogs/en.json`, "utf8")), "");
  return keys;
}

describe("one Chat (D-015, C-006)", () => {
  it("no file of the old Chat is left", () => {
    expect(OLD_WINDOW_FILES.filter((path) => existsSync(`${REPO}${path}`))).toEqual([]);
  });

  it("no code names the test switch, except this test", () => {
    expect(filesNaming(/ENDURAGENT_NEW_CHAT|enduragent-new-chat/u)).toEqual([THIS_TEST]);
  });

  it("the coach process offers none of the old window's queue or search requests", () => {
    const methods = Object.keys(COACH_RPC_METHOD_REGISTRY);
    const old = [...OLD_REQUESTS, "searchTimeline", "listTimelineDays"];
    expect(old.filter((name) => methods.includes(name))).toEqual([]);
  });

  it("the coach engine keeps only the queue requests the new Chat sender uses", () => {
    const kept = new Set(["getChatQueue", "resumeChatQueue"]);
    const gone = OLD_REQUESTS.filter((name) => !kept.has(name));
    expect(
      filesNaming(new RegExp(`\\b(${gone.join("|")})\\b`, "u"), [
        "packages/coach-contract/src/engine.ts",
      ]),
    ).toEqual([]);
  });

  it("the window calls no old queue, question or search request", () => {
    const old = [...OLD_REQUESTS, "CoachDecision", "searchTimeline", "listTimelineDays"];
    expect(filesNaming(new RegExp(`\\b(${old.join("|")})\\b`, "u"), WINDOW_CODE)).toEqual([]);
  });
});

describe("what the new Chat leaves out (FR-031, D-006, D-009, D-016)", () => {
  it("has no search, jump to a date, side panel, / menu or first-sync card", () => {
    const gone =
      /^chat\.(search|jumpToDate|timeline\.(search|jump)|trainingContext|slash|firstSync)/u;
    expect(catalogKeys().filter((key) => gone.test(key))).toEqual([]);
    expect(
      filesNaming(
        /role="(searchbox|combobox)"|SlashPopup|FirstSync(Card|Line)|TrainingContextPanel/u,
        WINDOW_CODE,
      ),
    ).toEqual([]);
  });

  it("shows no Release 2 control: no Add alongside, Replace or Custom badge (D-007)", () => {
    expect(
      catalogKeys().filter((key) =>
        /addAlongside|replacePlanRide|customBadge|calendarCustom/u.test(key),
      ),
    ).toEqual([]);
  });
});
