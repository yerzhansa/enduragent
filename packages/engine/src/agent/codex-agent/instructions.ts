import { CODEX_MCP_SERVER_NAME } from "./config-overrides.js";

const PERSONA_OPEN = "<coach-persona>";
const PERSONA_CLOSE = "</coach-persona>";

const PERSONA_PREAMBLE = [
  "The block below is your operating persona for this conversation; adopt it completely and answer in its voice.",
  "You are talking with an endurance athlete, not working on a codebase: never mention files, repositories, patches or shell commands.",
  `Everything you may do is exposed as a tool by the "${CODEX_MCP_SERVER_NAME}" MCP server.`,
].join(" ");

const ONE_REQUEST =
  "The block below is your instruction set for a single non-conversational request.";

const TOOL_REQUEST_PREAMBLE = [
  ONE_REQUEST,
  `Do it with the tools of the "${CODEX_MCP_SERVER_NAME}" MCP server; there is nobody to ask.`,
].join(" ");

const STATELESS_PREAMBLE = [
  ONE_REQUEST,
  "Return exactly the artifact it asks for and nothing else: no preamble, no planning narration, no commentary, no closing summary.",
  "You have no tools for this request and there is nobody to ask.",
].join(" ");

export function renderDeveloperInstructions(
  system: string | undefined,
  stateless: boolean,
  hasTools = false,
): string | undefined {
  if (system === undefined || system === "") return undefined;
  const oneRequest = hasTools ? TOOL_REQUEST_PREAMBLE : STATELESS_PREAMBLE;
  const preamble = stateless ? oneRequest : PERSONA_PREAMBLE;
  return `${preamble}\n\n${PERSONA_OPEN}\n${system}\n${PERSONA_CLOSE}`;
}
