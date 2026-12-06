import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const WINDOWS_STORE_RELEASE_NOTES_MAX_CHARS = 1500;
export const DEFAULT_WINDOWS_STORE_RELEASE_NOTES = "- Bug fixes and stability improvements.";

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
const MACOS_ONLY_PATTERN =
  /\b(?:macOS|Keychain|Squirrel|DMG|Notariz\w*|menu[- ]bar|Mac\s+sleep|app-update\s+download|Sparkle)\b/iu;

export function extractDesktopChangelogSection(changelog: string, version: string): string {
  if (!VERSION_PATTERN.test(version)) {
    throw new TypeError(`desktop version "${version}" must be stable SemVer`);
  }
  const heading = `## ${version}`;
  const lines = changelog.replaceAll("\r\n", "\n").split("\n");
  const startIndex = lines.findIndex((line) => line.trim() === heading);
  if (startIndex < 0) {
    throw new Error(`CHANGELOG.md has no section for ${version}`);
  }
  const collected: string[] = [];
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line.startsWith("## ")) break;
    collected.push(line);
  }
  return collected.join("\n").trim();
}

export function extractUserFacingBullets(section: string): readonly string[] {
  const lines = section.replaceAll("\r\n", "\n").split("\n");
  const bullets: string[] = [];
  let activeParts: string[] | null = null;

  const flush = (): void => {
    if (activeParts === null) return;
    const merged = activeParts.join(" ").replace(/\s+/gu, " ").trim();
    if (merged.length > 0) bullets.push(merged);
    activeParts = null;
  };

  for (const line of lines) {
    const userFacingMatch = /^(?:-\s+(?:[0-9a-f]{7,40}:\s+)?)?User-facing:\s*(.+)$/u.exec(
      line.trim(),
    );
    if (userFacingMatch !== null) {
      flush();
      const firstText = userFacingMatch[1]?.trim() ?? "";
      activeParts = firstText.length > 0 ? [firstText] : [];
      continue;
    }
    if (activeParts === null) continue;
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("- ") || trimmed.startsWith("### ")) {
      flush();
      continue;
    }
    activeParts.push(trimmed);
  }
  flush();
  return bullets;
}

function truncateLine(line: string, maxChars: number): string {
  if (line.length <= maxChars) return line;
  return `${line.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

export function formatWindowsStoreReleaseNotes(
  changelog: string,
  version: string,
  maxChars: number = WINDOWS_STORE_RELEASE_NOTES_MAX_CHARS,
): string {
  const section = extractDesktopChangelogSection(changelog, version);
  const windowsBullets = extractUserFacingBullets(section).filter(
    (bullet) => !MACOS_ONLY_PATTERN.test(bullet),
  );
  if (windowsBullets.length === 0) return DEFAULT_WINDOWS_STORE_RELEASE_NOTES;

  const lines: string[] = [];
  let usedChars = 0;
  for (const bullet of windowsBullets) {
    const formatted = `- ${bullet}`;
    const separator = lines.length === 0 ? 0 : 1;
    if (lines.length === 0 && formatted.length > maxChars) {
      lines.push(truncateLine(formatted, maxChars));
      break;
    }
    if (usedChars + separator + formatted.length > maxChars) break;
    lines.push(formatted);
    usedChars += separator + formatted.length;
  }
  return lines.join("\n");
}

interface CliArguments {
  readonly version: string;
  readonly changelogPath: string;
  readonly outputPath?: string;
}

function parseCliArguments(argv: readonly string[]): CliArguments {
  let version: string | undefined;
  let changelogPath: string | undefined;
  let outputPath: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--version" && value !== undefined) {
      version = value;
      index += 1;
    } else if (flag === "--changelog" && value !== undefined) {
      changelogPath = value;
      index += 1;
    } else if (flag === "--output" && value !== undefined) {
      outputPath = value;
      index += 1;
    } else {
      throw new TypeError(`unsupported argument: ${flag ?? ""}`);
    }
  }
  if (version === undefined || changelogPath === undefined) {
    throw new TypeError("--version and --changelog are required");
  }
  return { version, changelogPath, ...(outputPath === undefined ? {} : { outputPath }) };
}

export function runWindowsStoreReleaseNotesCli(argv: readonly string[]): number {
  const parsed = parseCliArguments(argv);
  const changelog = readFileSync(parsed.changelogPath, "utf8");
  const notes = `${formatWindowsStoreReleaseNotes(changelog, parsed.version)}\n`;
  if (parsed.outputPath !== undefined) {
    writeFileSync(parsed.outputPath, notes, "utf8");
  } else {
    process.stdout.write(notes);
  }
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runWindowsStoreReleaseNotesCli(process.argv.slice(2));
}
