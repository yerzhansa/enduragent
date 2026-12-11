import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type PolicySection = "Tradeoffs" | "Scope" | "Verification";

export interface ParsedPrTrailers {
  readonly epic: string | null;
  readonly slice: string | null;
  readonly rawEpicLine: string | null;
  readonly rawSliceLine: string | null;
  readonly errors: readonly string[];
}

export interface DeferralFlakeHit {
  readonly section: PolicySection;
  readonly line: number;
  readonly kind: "deferral" | "flake";
  readonly pattern: string;
  readonly excerpt: string;
}

export interface PrPolicyInput {
  readonly prNumber?: number | null;
  readonly title: string;
  readonly body: string;
  readonly headSha: string;
  readonly headRef: string;
  readonly authorLogin: string;
  readonly isBot?: boolean;
  readonly missionControlCheckConclusion?: string | null;
}

export interface PrPolicyResult {
  readonly ok: boolean;
  readonly exemptFromI5: boolean;
  readonly needsOperatorAck: boolean;
  readonly operatorAcked: boolean;
  readonly trailers: ParsedPrTrailers;
  readonly hits: readonly DeferralFlakeHit[];
  readonly warnings: readonly string[];
  readonly notices: readonly string[];
  readonly reasons: readonly string[];
}

export interface MissionControlCheckFilter {
  readonly expectedAppId?: number;
  readonly expectedAppSlug?: string;
}

export interface PartialPrMetadata {
  readonly prNumber?: number;
  readonly title?: string;
  readonly body?: string;
  readonly headSha?: string;
  readonly headRef?: string;
  readonly authorLogin?: string;
  readonly isBot?: boolean;
}

export type CheckRunQueryResult =
  | { readonly ok: true; readonly conclusion: string | null }
  | { readonly ok: false; readonly error: string };

export interface CliDependencies {
  readonly queryCheckRun?: (
    repo: string,
    headSha: string,
    token: string,
    filter: MissionControlCheckFilter,
  ) => CheckRunQueryResult;
}

interface PatternSpec {
  readonly id: string;
  readonly kind: "deferral" | "flake";
  readonly regex: RegExp;
}

interface CliFlags {
  readonly eventPath?: string;
  readonly bodyFile?: string;
  readonly title?: string;
  readonly author?: string;
  readonly isBot?: boolean;
  readonly headSha?: string;
  readonly headRef?: string;
  readonly prNumber?: number;
  readonly checkRunStatus?: string;
  readonly warnOnly?: boolean;
}

type ParsedCli =
  | { readonly ok: true; readonly flags: CliFlags }
  | { readonly ok: false; readonly error: string };

const EXEMPT_BOT_LOGINS: ReadonlySet<string> = new Set([
  "dependabot[bot]",
  "github-actions[bot]",
  "renovate[bot]",
]);

const RELEASE_BRANCH = "changeset-release/main";
const MISSION_CONTROL_CHECK_NAME = "mission-control";
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/gu;
const CODE_FENCE_RE = /^(?:`{3,}|~{3,})/u;
const HEADING_L1_OR_L2_RE = /^#{1,2}\s+(.+?)\s*#*$/u;
const EPIC_LINE_RE = /^epic\s*:(.*)$/iu;
const SLICE_LINE_RE = /^slice\s*:(.*)$/iu;
const VALID_EPIC_RE = /^(EP-\d{4,}|none)$/iu;
const VALID_SLICE_RE = /^S(\d+[a-z]?)$/iu;
const SLICE_MENTION_RE = /\b(?:ADR-\d+\s+)?Slice\s+\d+[a-z]?\b/iu;
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const GIT_SHA_RE = /^[a-fA-F0-9]{40}$/u;
const POSITIVE_INT_RE = /^\d+$/u;

const TARGET_SECTIONS: ReadonlyMap<string, PolicySection> = new Map([
  ["tradeoffs", "Tradeoffs"],
  ["trade-offs", "Tradeoffs"],
  ["scope", "Scope"],
  ["verification", "Verification"],
]);

const I4_PATTERNS: readonly PatternSpec[] = [
  { id: "stays-disabled", kind: "deferral", regex: /\bstays\s+disabled\b/iu },
  { id: "left-disabled", kind: "deferral", regex: /\bleft\s+disabled\b/iu },
  {
    id: "deferred-to",
    kind: "deferral",
    regex: /\bdefer(?:red)?\s+to\s+(?:slice|later|follow-?up|next)\b/iu,
  },
  { id: "not-built-yet", kind: "deferral", regex: /\bnot\s+built\s+yet\b/iu },
  { id: "not-wired-yet", kind: "deferral", regex: /\bnot\s+wired\s+yet\b/iu },
  { id: "remains-broken", kind: "deferral", regex: /\bremains\s+broken\b/iu },
  { id: "will-be-fixed-in-slice", kind: "deferral", regex: /\bwill\s+be\s+fixed\s+in\s+slice\b/iu },
  { id: "fails-with-an-error", kind: "deferral", regex: /\bfails\s+with\s+an\s+error\b/iu },
  {
    id: "pass-on-rerun",
    kind: "flake",
    regex: /\bpass(?:ed|es)?(?:\s+\d+\/\d+)?\s+on\s+rerun\b/iu,
  },
  { id: "green-on-rerun", kind: "flake", regex: /\bgreen\s+on\s+rerun\b/iu },
  { id: "flaky-check", kind: "flake", regex: /\bflak(?:y|e)\s+(?:test|check|ci)\b/iu },
  { id: "retried-flaky", kind: "flake", regex: /\bretried\s+flaky\b/iu },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && "code" in error;
}

export function stripHtmlComments(markdown: string): string {
  return markdown.replace(HTML_COMMENT_RE, (match) => match.replace(/[^\n]/gu, ""));
}

function updateFenceState(trimmedLine: string, activeFenceChar: string | null): string | null {
  const match = CODE_FENCE_RE.exec(trimmedLine);
  if (match === null) return activeFenceChar;
  const char = match[0][0];
  if (activeFenceChar === null) return char;
  return activeFenceChar === char ? null : activeFenceChar;
}

export function parsePrTrailers(body: string): ParsedPrTrailers {
  const sanitized = stripHtmlComments(body);
  const lines = sanitized.split(/\r?\n/u);
  let activeFence: string | null = null;
  let epic: string | null = null;
  let slice: string | null = null;
  let rawEpicLine: string | null = null;
  let rawSliceLine: string | null = null;
  const errors: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const nextFence = updateFenceState(trimmed, activeFence);
    if (nextFence !== activeFence) {
      activeFence = nextFence;
      continue;
    }
    if (activeFence !== null) continue;

    const epicMatch = EPIC_LINE_RE.exec(trimmed);
    if (epicMatch !== null) {
      if (rawEpicLine !== null) {
        errors.push(`Duplicate Epic trailer "${trimmed}". Keep a single Epic: line.`);
        continue;
      }
      rawEpicLine = trimmed;
      const value = epicMatch[1].trim();
      const validMatch = VALID_EPIC_RE.exec(value);
      if (validMatch === null) {
        errors.push(
          `Invalid Epic trailer "${trimmed}". Expected "Epic: EP-XXXX" (4+ digits) or "Epic: none".`,
        );
      } else {
        const normalized = validMatch[1];
        epic = normalized.toLowerCase() === "none" ? "none" : normalized.toUpperCase();
      }
      continue;
    }

    const sliceMatch = SLICE_LINE_RE.exec(trimmed);
    if (sliceMatch !== null) {
      if (rawSliceLine !== null) {
        errors.push(`Duplicate Slice trailer "${trimmed}". Keep a single Slice: line.`);
        continue;
      }
      rawSliceLine = trimmed;
      const value = sliceMatch[1].trim();
      const validMatch = VALID_SLICE_RE.exec(value);
      if (validMatch === null) {
        errors.push(
          `Invalid Slice trailer "${trimmed}". Expected "Slice: S<N>" (for example "Slice: S2").`,
        );
      } else {
        slice = `S${validMatch[1].toLowerCase()}`;
      }
    }
  }

  return { epic, slice, rawEpicLine, rawSliceLine, errors };
}

function buildExcerpt(line: string, matchIndex: number, matchLength: number, maxLength = 120): string {
  const normalized = line.trim();
  if (normalized.length <= maxLength) return normalized;
  const leadingTrim = line.length - line.trimStart().length;
  const relativeIndex = Math.max(0, matchIndex - leadingTrim);
  const contextBefore = Math.floor((maxLength - matchLength) / 2);
  let start = Math.max(0, relativeIndex - contextBefore);
  let end = start + maxLength;
  if (end > normalized.length) {
    end = normalized.length;
    start = Math.max(0, end - maxLength);
  }
  const prefix = start > 0 ? "..." : "";
  const suffix = end < normalized.length ? "..." : "";
  return `${prefix}${normalized.slice(start, end).trim()}${suffix}`;
}

export function scanDeferralsAndFlakes(body: string): DeferralFlakeHit[] {
  const sanitized = stripHtmlComments(body);
  const lines = sanitized.split(/\r?\n/u);
  const hits: DeferralFlakeHit[] = [];
  let activeFence: string | null = null;
  let currentSection: PolicySection | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    const nextFence = updateFenceState(trimmed, activeFence);
    if (nextFence !== activeFence) {
      activeFence = nextFence;
      continue;
    }

    if (activeFence === null) {
      const headingMatch = HEADING_L1_OR_L2_RE.exec(trimmed);
      if (headingMatch !== null) {
        currentSection = TARGET_SECTIONS.get(headingMatch[1].trim().toLowerCase()) ?? null;
        continue;
      }
    }

    if (currentSection === null || trimmed.length === 0) continue;

    for (const spec of I4_PATTERNS) {
      const match = spec.regex.exec(line);
      if (match === null) continue;
      hits.push({
        section: currentSection,
        line: index + 1,
        kind: spec.kind,
        pattern: spec.id,
        excerpt: buildExcerpt(line, match.index, match[0].length),
      });
    }
  }

  return hits;
}

export function isBotExempt(
  input: Pick<PrPolicyInput, "authorLogin" | "isBot" | "headRef">,
): boolean {
  return (
    input.isBot === true ||
    EXEMPT_BOT_LOGINS.has(input.authorLogin.trim().toLowerCase()) ||
    input.headRef.trim() === RELEASE_BRANCH
  );
}

export function evaluatePrPolicy(input: PrPolicyInput): PrPolicyResult {
  const exemptFromI5 = isBotExempt(input);
  const trailers = parsePrTrailers(input.body);
  const hits = scanDeferralsAndFlakes(input.body);
  const reasons: string[] = [];
  const warnings: string[] = [];
  const notices: string[] = [];

  if (exemptFromI5) {
    const actor = input.authorLogin.trim() || input.headRef.trim() || "bot";
    notices.push(`Bot/release PR (${actor}) is exempt from I5 Epic trailer checks.`);
  } else {
    reasons.push(...trailers.errors);
    if (trailers.epic === null && trailers.rawEpicLine === null) {
      reasons.push(
        'Missing required Epic trailer (I5). Add "Epic: EP-XXXX" (with optional "Slice: S<N>") or "Epic: none" on its own line in the PR body.',
      );
    }
    if (
      trailers.epic !== null &&
      trailers.epic !== "none" &&
      trailers.slice === null &&
      trailers.rawSliceLine === null &&
      (SLICE_MENTION_RE.test(input.title) || SLICE_MENTION_RE.test(stripHtmlComments(input.body)))
    ) {
      warnings.push(
        `PR references a slice alongside ${trailers.epic} without a "Slice: S<N>" trailer.`,
      );
    }
  }

  const normalizedConclusion = input.missionControlCheckConclusion?.trim().toLowerCase() ?? null;
  const operatorAcked = hits.length > 0 && normalizedConclusion === "success";
  const needsOperatorAck = hits.length > 0 && !operatorAcked;
  const shaLabel = input.headSha.trim().length > 0 ? input.headSha.trim() : "<head_sha>";

  if (hits.length > 0) {
    if (operatorAcked) {
      notices.push(
        `Operator ack verified via green ${MISSION_CONTROL_CHECK_NAME} check-run on head_sha ${shaLabel} (${hits.length} deferral/flake hit(s) acknowledged).`,
      );
    } else {
      const prLabel =
        input.prNumber !== undefined && input.prNumber !== null ? `#${input.prNumber}` : "<pr>";
      reasons.push(
        `PR ${prLabel} declares ${hits.length} deferral/flake hit(s) (I4) requiring operator \`mc approve\` bound to head_sha ${shaLabel}.`,
      );
    }
  }

  return {
    ok: reasons.length === 0,
    exemptFromI5,
    needsOperatorAck,
    operatorAcked,
    trailers,
    hits,
    warnings,
    notices,
    reasons,
  };
}

interface NormalizedCheckRun {
  readonly id: number;
  readonly timestamp: string;
  readonly conclusion: string | null;
}

export function findMissionControlCheckConclusion(
  payload: unknown,
  filter: MissionControlCheckFilter = {},
): string | null {
  if (!isRecord(payload) || !Array.isArray(payload.check_runs)) return null;
  const matching: NormalizedCheckRun[] = [];

  for (const rawRun of payload.check_runs) {
    if (!isRecord(rawRun)) continue;
    if (rawRun.name !== MISSION_CONTROL_CHECK_NAME) continue;
    if (typeof rawRun.status === "string" && rawRun.status !== "completed") continue;

    const app = isRecord(rawRun.app) ? rawRun.app : null;
    if (filter.expectedAppId !== undefined) {
      if (app === null || app.id !== filter.expectedAppId) continue;
    }
    if (filter.expectedAppSlug !== undefined) {
      if (app === null || app.slug !== filter.expectedAppSlug) continue;
    }

    const conclusion = typeof rawRun.conclusion === "string" ? rawRun.conclusion : null;
    const completedAt = typeof rawRun.completed_at === "string" ? rawRun.completed_at : "";
    const startedAt = typeof rawRun.started_at === "string" ? rawRun.started_at : "";
    const id = typeof rawRun.id === "number" ? rawRun.id : 0;
    matching.push({ id, timestamp: completedAt || startedAt, conclusion });
  }

  if (matching.length === 0) return null;
  matching.sort((left, right) => {
    const timeDiff = right.timestamp.localeCompare(left.timestamp);
    return timeDiff !== 0 ? timeDiff : right.id - left.id;
  });
  return matching[0].conclusion;
}

export function queryMissionControlCheckConclusion(
  repo: string,
  headSha: string,
  token: string,
  filter: MissionControlCheckFilter = {},
): CheckRunQueryResult {
  if (!GITHUB_REPO_RE.test(repo)) {
    return { ok: false, error: `Invalid GITHUB_REPOSITORY: ${JSON.stringify(repo)}` };
  }
  if (!GIT_SHA_RE.test(headSha)) {
    return { ok: false, error: `Invalid head SHA for check-run lookup: ${JSON.stringify(headSha)}` };
  }
  const endpoint = `repos/${repo}/commits/${headSha}/check-runs?check_name=${MISSION_CONTROL_CHECK_NAME}&per_page=100`;
  const result = spawnSync("gh", ["api", endpoint], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GH_TOKEN: token },
  });
  if (result.error !== undefined) {
    return { ok: false, error: `Failed to execute gh api: ${result.error.message}` };
  }
  if (result.status !== 0) {
    const detail = result.stderr.trim() || `exit status ${result.status ?? "unknown"}`;
    return { ok: false, error: `gh api ${endpoint} failed: ${detail}` };
  }
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    return { ok: true, conclusion: findMissionControlCheckConclusion(parsed, filter) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Invalid JSON from gh api ${endpoint}: ${message}` };
  }
}

export function parseGitHubEventPr(payload: unknown): PartialPrMetadata {
  if (!isRecord(payload)) {
    throw new Error("Expected a JSON object for PR event payload.");
  }

  if (isRecord(payload.pull_request)) {
    const pr = payload.pull_request;
    const head = isRecord(pr.head) ? pr.head : null;
    const user = isRecord(pr.user) ? pr.user : null;
    return {
      prNumber: typeof pr.number === "number" ? pr.number : undefined,
      title: typeof pr.title === "string" ? pr.title : undefined,
      body: typeof pr.body === "string" ? pr.body : pr.body === null ? "" : undefined,
      headSha: head !== null && typeof head.sha === "string" ? head.sha : undefined,
      headRef: head !== null && typeof head.ref === "string" ? head.ref : undefined,
      authorLogin: user !== null && typeof user.login === "string" ? user.login : undefined,
      isBot: user !== null && typeof user.type === "string" ? user.type === "Bot" : undefined,
    };
  }

  if ("body" in payload && (typeof payload.body === "string" || payload.body === null)) {
    const author = isRecord(payload.author) ? payload.author : null;
    return {
      prNumber: typeof payload.number === "number" ? payload.number : undefined,
      title: typeof payload.title === "string" ? payload.title : undefined,
      body: payload.body ?? "",
      headSha: typeof payload.headRefOid === "string" ? payload.headRefOid : undefined,
      headRef: typeof payload.headRefName === "string" ? payload.headRefName : undefined,
      authorLogin: author !== null && typeof author.login === "string" ? author.login : undefined,
      isBot: author !== null && typeof author.is_bot === "boolean" ? author.is_bot : undefined,
    };
  }

  throw new Error('JSON payload must contain a "pull_request" object or a "body" field.');
}

type StringFlagKey =
  | "eventPath"
  | "bodyFile"
  | "title"
  | "author"
  | "headSha"
  | "headRef"
  | "checkRunStatus";

const STRING_FLAG_MAP: ReadonlyMap<string, StringFlagKey> = new Map([
  ["--event-path", "eventPath"],
  ["--body-file", "bodyFile"],
  ["--title", "title"],
  ["--author", "author"],
  ["--head-sha", "headSha"],
  ["--head-ref", "headRef"],
  ["--check-run-status", "checkRunStatus"],
]);

function readFlagValue(
  argv: readonly string[],
  index: number,
  name: string,
): { readonly ok: true; readonly value: string; readonly nextIndex: number } | { readonly ok: false; readonly error: string } {
  const arg = argv[index];
  const prefix = `${name}=`;
  if (arg.startsWith(prefix)) {
    return { ok: true, value: arg.slice(prefix.length), nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined) {
    return { ok: false, error: `${name} requires a value` };
  }
  return { ok: true, value: next, nextIndex: index + 1 };
}

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const flags: Partial<Record<StringFlagKey, string>> = {};
  let isBot: boolean | undefined;
  let prNumber: number | undefined;
  let warnOnly: boolean | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const eqIndex = arg.indexOf("=");
    const flagName = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
    const stringKey = STRING_FLAG_MAP.get(flagName);
    if (stringKey !== undefined) {
      const parsed = readFlagValue(argv, index, flagName);
      if (!parsed.ok) return parsed;
      flags[stringKey] = parsed.value;
      index = parsed.nextIndex;
      continue;
    }
    if (arg === "--warn-only") {
      warnOnly = true;
      continue;
    }
    if (arg === "--is-bot") {
      isBot = true;
      continue;
    }
    if (arg.startsWith("--is-bot=")) {
      const raw = arg.slice("--is-bot=".length).toLowerCase();
      if (raw !== "true" && raw !== "false") {
        return { ok: false, error: `--is-bot must be true or false, got ${JSON.stringify(raw)}` };
      }
      isBot = raw === "true";
      continue;
    }
    if (flagName === "--pr-number") {
      const parsed = readFlagValue(argv, index, "--pr-number");
      if (!parsed.ok) return parsed;
      if (!POSITIVE_INT_RE.test(parsed.value)) {
        return { ok: false, error: `--pr-number must be an integer, got ${JSON.stringify(parsed.value)}` };
      }
      prNumber = Number.parseInt(parsed.value, 10);
      index = parsed.nextIndex;
      continue;
    }
    return { ok: false, error: `unknown argument: ${arg}` };
  }

  return { ok: true, flags: { ...flags, isBot, prNumber, warnOnly } };
}

function mergeMetadata(base: PartialPrMetadata, override: PartialPrMetadata): PartialPrMetadata {
  return {
    prNumber: override.prNumber ?? base.prNumber,
    title: override.title ?? base.title,
    body: override.body ?? base.body,
    headSha: override.headSha ?? base.headSha,
    headRef: override.headRef ?? base.headRef,
    authorLogin: override.authorLogin ?? base.authorLogin,
    isBot: override.isBot ?? base.isBot,
  };
}

function loadBodyFile(filePath: string): PartialPrMetadata {
  const raw = readFileSync(filePath, "utf8");
  const trimmed = raw.trimStart();
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        isRecord(parsed) &&
        (("body" in parsed && (typeof parsed.body === "string" || parsed.body === null)) ||
          isRecord(parsed.pull_request))
      ) {
        return parseGitHubEventPr(parsed);
      }
    } catch {
      return { body: raw };
    }
  }
  return { body: raw };
}

function parseAppFilter(env: NodeJS.ProcessEnv): { readonly ok: true; readonly filter: MissionControlCheckFilter } | { readonly ok: false; readonly error: string } {
  const rawAppId = env.MISSION_CONTROL_APP_ID?.trim();
  const rawAppSlug = env.MISSION_CONTROL_APP_SLUG?.trim();
  let expectedAppId: number | undefined;
  if (rawAppId !== undefined && rawAppId.length > 0) {
    if (!POSITIVE_INT_RE.test(rawAppId)) {
      return {
        ok: false,
        error: `MISSION_CONTROL_APP_ID must be a positive integer, got ${JSON.stringify(rawAppId)}`,
      };
    }
    expectedAppId = Number.parseInt(rawAppId, 10);
  }
  const expectedAppSlug = rawAppSlug !== undefined && rawAppSlug.length > 0 ? rawAppSlug : undefined;
  return { ok: true, filter: { expectedAppId, expectedAppSlug } };
}

function logWarning(message: string, inGitHubActions: boolean): void {
  if (inGitHubActions) {
    console.log(`::warning::${message}`);
  } else {
    console.warn(`check-pr-policy: warning: ${message}`);
  }
}

export function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  deps: CliDependencies = {},
): number {
  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    console.error(`check-pr-policy: ${parsed.error}`);
    return 1;
  }

  const flags = parsed.flags;
  const resolvedEventPath =
    flags.eventPath ?? (flags.bodyFile === undefined ? env.GITHUB_EVENT_PATH : undefined);

  if (resolvedEventPath === undefined && flags.bodyFile === undefined) {
    console.error("check-pr-policy: provide GITHUB_EVENT_PATH, --event-path, or --body-file.");
    return 1;
  }

  let metadata: PartialPrMetadata = {};
  try {
    if (resolvedEventPath !== undefined && resolvedEventPath.length > 0) {
      const eventRaw = readFileSync(resolvedEventPath, "utf8");
      metadata = parseGitHubEventPr(JSON.parse(eventRaw));
    }
    if (flags.bodyFile !== undefined) {
      const fromBody = loadBodyFile(flags.bodyFile);
      metadata = mergeMetadata(metadata, fromBody);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`check-pr-policy: ${message}`);
    return 1;
  }

  const baseInput: PrPolicyInput = {
    prNumber: flags.prNumber ?? metadata.prNumber ?? null,
    title: flags.title ?? metadata.title ?? "",
    body: metadata.body ?? "",
    headSha: flags.headSha ?? metadata.headSha ?? "",
    headRef: flags.headRef ?? metadata.headRef ?? "",
    authorLogin: flags.author ?? metadata.authorLogin ?? "",
    isBot: flags.isBot ?? metadata.isBot ?? false,
    missionControlCheckConclusion: flags.checkRunStatus ?? null,
  };

  let result = evaluatePrPolicy(baseInput);

  const warnOnly = flags.warnOnly === true;
  const inGitHubActions = env.GITHUB_ACTIONS === "true";

  if (result.needsOperatorAck && flags.checkRunStatus === undefined) {
    const repo = env.GITHUB_REPOSITORY?.trim() ?? "";
    const token = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim() || "";
    if (repo.length > 0 && token.length > 0 && baseInput.headSha.trim().length > 0) {
      const parsedFilter = parseAppFilter(env);
      if (!parsedFilter.ok) {
        if (warnOnly) {
          logWarning(parsedFilter.error, inGitHubActions);
        } else {
          console.error(`check-pr-policy: ${parsedFilter.error}`);
          return 1;
        }
      } else {
        const queryFn = deps.queryCheckRun ?? queryMissionControlCheckConclusion;
        const lookup = queryFn(repo, baseInput.headSha.trim(), token, parsedFilter.filter);
        if (!lookup.ok) {
          if (warnOnly) {
            logWarning(lookup.error, inGitHubActions);
          } else {
            console.error(`check-pr-policy: ${lookup.error}`);
            return 1;
          }
        } else {
          result = evaluatePrPolicy({
            ...baseInput,
            missionControlCheckConclusion: lookup.conclusion,
          });
        }
      }
    }
  }

  for (const warning of result.warnings) logWarning(warning, inGitHubActions);
  for (const notice of result.notices) console.log(`check-pr-policy: ${notice}`);

  if (result.ok) {
    const epicSummary = result.exemptFromI5
      ? "exempt"
      : `${result.trailers.epic ?? "none"}${result.trailers.slice ? ` / ${result.trailers.slice}` : ""}`;
    console.log(
      `check-pr-policy: pass (${epicSummary}, ${result.hits.length} deferral/flake hit(s)).`,
    );
    return 0;
  }

  if (warnOnly) {
    for (const reason of result.reasons) {
      logWarning(reason, inGitHubActions);
    }
    for (const hit of result.hits) {
      logWarning(`[${hit.section}:${hit.line}] (${hit.pattern}) ${hit.excerpt}`, inGitHubActions);
    }
    console.log(
      `check-pr-policy: warn-only (${result.reasons.length} warning(s), non-blocking).`,
    );
    return 0;
  }

  console.error(`check-pr-policy: failed (${result.reasons.length} issue(s)):`);
  for (const reason of result.reasons) {
    console.error(`  - ${reason}`);
  }
  if (result.hits.length > 0) {
    console.error("Flagged deferral/flake lines:");
    for (const hit of result.hits) {
      console.error(`  [${hit.section}:${hit.line}] (${hit.pattern}) ${hit.excerpt}`);
    }
  }
  return 1;
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if (isErrnoException(error) && error.code === "ENOENT") return path;
    throw error;
  }
}

function isCliEntry(metaUrl: string): boolean {
  if (process.argv[1] === undefined) return false;
  return canonicalPath(resolve(process.argv[1])) === canonicalPath(fileURLToPath(metaUrl));
}

if (isCliEntry(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
