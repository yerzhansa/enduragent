import { Buffer } from "node:buffer";
import { gunzipSync } from "node:zlib";
import { FitSourceError, parseZonedTime, type DecodedFitFile } from "@enduragent/kernel/ingest";
import { createFitDecoder } from "@enduragent/kernel-node/ingest";
import {
  RideRowFieldsSchema,
  storableRideFileLap,
  type RideFileLap,
  type RideRowFields,
} from "@enduragent/kernel/planning";

export const MAX_RIDE_FILE_BYTES = 134_217_728;
const MAX_LAPS = 2_000;
const MAX_DEPTH = 32;
const LT = 0x3c;
const GT = 0x3e;
const SLASH = 0x2f;
const QUESTION = 0x3f;
const BANG = 0x21;
const QUOTE = 0x22;
const APOS = 0x27;
const OPEN_BRACKET = 0x5b;
const GZIP_MAGIC = [0x1f, 0x8b];
const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UNREADABLE_MAGIC = [GZIP_MAGIC, [0x50, 0x4b, 0x03, 0x04], [0xff, 0xfe], [0xfe, 0xff]];
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const START_TIME = /(?:^|\s)StartTime\s*=\s*(?:"([^"]*)"|'([^']*)')/u;
const POSITION_FIELD = /_(?:lat|long)$/u;
const MAX_FIELDS = 256;

export type FileLaps =
  | { readonly kind: "ride-file"; readonly laps: readonly RideFileLap[] }
  | { readonly kind: "not-a-ride-file" };

type Body =
  | { readonly kind: "bytes"; readonly file: Buffer }
  | { readonly kind: "unreadable" }
  | { readonly kind: "cut-off" };

type Format = "fit" | "tcx" | "no-laps" | "none";

interface TcxLap {
  readonly startS: number;
  readonly timerS: number | null;
}

const NO_LAPS: FileLaps = { kind: "ride-file", laps: [] };
const NOT_A_RIDE_FILE: FileLaps = { kind: "not-a-ride-file" };

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((byte, index) => bytes[index] === byte);
}

function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

function bodyOf(bytes: Uint8Array): Body {
  if (bytes.byteLength > MAX_RIDE_FILE_BYTES) return { kind: "unreadable" };
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!startsWith(view, GZIP_MAGIC)) return { kind: "bytes", file: view };
  const declared = bytes.byteLength >= 18 ? view.readUInt32LE(bytes.byteLength - 4) : 0;
  try {
    return {
      kind: "bytes",
      file: gunzipSync(view, {
        maxOutputLength: MAX_RIDE_FILE_BYTES,
        chunkSize: Math.min(Math.max(declared + 1, 65_536), MAX_RIDE_FILE_BYTES + 1),
      }),
    };
  } catch (error) {
    const code = codeOf(error);
    if (code === "Z_BUF_ERROR") return { kind: "cut-off" };
    if (code === "Z_DATA_ERROR" || code === "ERR_BUFFER_TOO_LARGE") return { kind: "unreadable" };
    throw error;
  }
}

function nearest<T>(items: readonly T[], startOf: (item: T) => number, rideStartS: number) {
  let best: T | undefined;
  for (const item of items) {
    if (
      best === undefined ||
      Math.abs(startOf(item) - rideStartS) < Math.abs(startOf(best) - rideStartS)
    ) {
      best = item;
    }
  }
  return best;
}

function isNameEnd(byte: number | undefined): boolean {
  return (
    byte === 0x20 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0d ||
    byte === SLASH ||
    byte === GT
  );
}

function localName(file: Buffer, from: number, to: number): string {
  const name = file.toString("latin1", from, to).trim();
  return name.slice(name.indexOf(":") + 1);
}

function tagEnd(file: Buffer, from: number, orAt = GT): number {
  let quote = 0;
  for (let at = from; at < file.length; at += 1) {
    const byte = file[at];
    if (quote !== 0) {
      if (byte === quote) quote = 0;
    } else if (byte === QUOTE || byte === APOS) {
      quote = byte;
    } else if (byte === GT || byte === orAt) {
      return at;
    }
  }
  return -1;
}

function skipped(file: Buffer, open: number): number {
  if (file[open + 1] === QUESTION) return end(file.indexOf("?>", open + 2, "latin1"), 2);
  if (file.toString("latin1", open, open + 4) === "<!--") {
    return end(file.indexOf("-->", open + 4, "latin1"), 3);
  }
  if (file.toString("latin1", open, open + 9) === "<![CDATA[") {
    return end(file.indexOf("]]>", open + 9, "latin1"), 3);
  }
  return end(file.indexOf(GT, open + 2), 1);
}

function end(found: number, length: number): number {
  return found === -1 ? -1 : found + length;
}

function hasInternalSubset(file: Buffer, open: number): boolean {
  if (file.toString("latin1", open, open + 9) !== "<!DOCTYPE") return false;
  const stop = tagEnd(file, open + 9, OPEN_BRACKET);
  return stop !== -1 && file[stop] === OPEN_BRACKET;
}

function xmlFormat(file: Buffer): Format {
  let at = startsWith(file, UTF8_BOM) ? UTF8_BOM.length : 0;
  for (;;) {
    const open = file.indexOf(LT, at);
    if (open === -1 || file.toString("latin1", at, open).trim() !== "") return "none";
    const next = file[open + 1];
    if (next !== QUESTION && next !== BANG) {
      let nameEnd = open + 1;
      while (nameEnd < file.length && !isNameEnd(file[nameEnd])) nameEnd += 1;
      const root = localName(file, open + 1, nameEnd);
      return root === "TrainingCenterDatabase" ? "tcx" : root === "gpx" ? "no-laps" : "none";
    }
    if (hasInternalSubset(file, open)) return "no-laps";
    at = skipped(file, open);
    if (at === -1) return "none";
  }
}

function formatOf(file: Buffer): Format {
  if (file.byteLength >= 12 && file.toString("latin1", 8, 12) === ".FIT") return "fit";
  if (UNREADABLE_MAGIC.some((magic) => startsWith(file, magic))) return "no-laps";
  return xmlFormat(file);
}

function decimal(text: string): number | null {
  const trimmed = text.trim();
  if (!DECIMAL.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function lapStart(attributes: string): number | null {
  const found = START_TIME.exec(attributes);
  const value = found?.[1] ?? found?.[2];
  if (value === undefined) return null;
  try {
    return parseZonedTime(value, "$");
  } catch {
    return null;
  }
}

function tcxActivities(file: Buffer): readonly (readonly TcxLap[])[] | null {
  const stack: string[] = [];
  const activities: TcxLap[][] = [];
  let laps: TcxLap[] | null = null;
  let start: number | null = null;
  let timer: number | null = null;
  let textFrom = -1;
  let rootClosed = false;
  let lapCount = 0;
  let at = 0;
  const closed = (name: string): void => {
    const depth = stack.length;
    if (name === "Lap" && depth === 3 && laps !== null && start !== null) {
      laps.push({ startS: start, timerS: timer });
      start = null;
      timer = null;
    } else if (name === "Activity" && depth === 2 && laps !== null) {
      activities.push(laps);
      laps = null;
    } else if (depth === 0) {
      rootClosed = true;
    }
  };
  for (;;) {
    const open = file.indexOf(LT, at);
    if (open === -1) break;
    const next = file[open + 1];
    if (next === QUESTION || next === BANG) {
      at = skipped(file, open);
      if (at === -1) return null;
      continue;
    }
    if (next === SLASH) {
      const close = file.indexOf(GT, open + 2);
      if (close === -1) return null;
      const name = localName(file, open + 2, close);
      if (stack.pop() !== name) return null;
      if (name === "TotalTimeSeconds" && textFrom !== -1) {
        timer = decimal(file.toString("latin1", textFrom, open));
        textFrom = -1;
        if (timer === null) return null;
      }
      closed(name);
      at = close + 1;
      continue;
    }
    const close = tagEnd(file, open + 1);
    if (close === -1 || rootClosed) return null;
    let nameEnd = open + 1;
    while (nameEnd < close && !isNameEnd(file[nameEnd])) nameEnd += 1;
    const name = localName(file, open + 1, nameEnd);
    const depth = stack.length;
    if (name === "" || (depth === 0 && name !== "TrainingCenterDatabase")) return null;
    if (depth === 2 && name === "Activity" && stack[1] === "Activities") laps = [];
    if (depth === 3 && name === "Lap" && laps !== null) {
      lapCount += 1;
      start = lapStart(file.toString("latin1", nameEnd, close));
      if (start === null || lapCount > MAX_LAPS) return null;
    }
    if (depth === 4 && name === "TotalTimeSeconds" && stack[3] === "Lap" && start !== null) {
      if (timer !== null) return null;
      textFrom = close + 1;
    }
    if (file[close - 1] === SLASH) {
      if (name === "TotalTimeSeconds" && textFrom !== -1) return null;
      closed(name);
    } else if (depth < MAX_DEPTH) {
      stack.push(name);
    } else {
      return null;
    }
    at = close + 1;
  }
  return rootClosed ? activities : null;
}

function tcxLaps(file: Buffer, rideStartS: number): readonly RideFileLap[] {
  const activities = tcxActivities(file);
  if (activities === null) return [];
  const found =
    nearest(
      activities.filter((laps) => laps.length > 0),
      (laps) => laps[0]?.startS ?? 0,
      rideStartS,
    ) ?? [];
  const laps: RideFileLap[] = [];
  for (const [index, lap] of found.entries()) {
    if (lap.timerS === null) return [];
    const timerS = Math.round(lap.timerS);
    const next = found[index + 1];
    laps.push({
      startUtc: Math.round(lap.startS),
      elapsedS:
        next === undefined ? timerS : Math.max(timerS, Math.round(next.startS - lap.startS)),
      timerS,
      fields: {},
    });
  }
  return laps;
}

function lapSlice(
  decoded: DecodedFitFile,
  session: DecodedFitFile["sessions"][number],
): readonly [number, number] | null {
  const total = decoded.laps.length;
  const { firstLapIndex: first, numLaps: count } = session;
  const single = decoded.sessions.length === 1 && (decoded.activity?.numSessions ?? 1) === 1;
  if (single && total > 0 && first === null && (count === null || count === total)) {
    return [0, total];
  }
  if (count === null) return first === null ? [0, 0] : null;
  if (!Number.isSafeInteger(count) || count < 0) return null;
  const from = first ?? (count === 0 ? 0 : -1);
  if (!Number.isSafeInteger(from) || from < 0 || from + count > total) return null;
  return [from, from + count];
}

function keptFields(fields: DecodedFitFile["laps"][number]["fields"]): RideRowFields {
  const kept: Record<string, RideRowFields[string]> = {};
  let count = 0;
  for (const [name, value] of Object.entries(fields)) {
    if (count >= MAX_FIELDS) break;
    if (POSITION_FIELD.test(name)) continue;
    if (!RideRowFieldsSchema.safeParse({ [name]: value }).success) continue;
    kept[name] = value;
    count += 1;
  }
  return kept;
}

async function fitLaps(file: Buffer, rideStartS: number): Promise<readonly RideFileLap[]> {
  let decoded: DecodedFitFile;
  try {
    decoded = await createFitDecoder().decode(file);
  } catch (error) {
    if (!(error instanceof FitSourceError) || error.cause instanceof Error) throw error;
    return [];
  }
  const session = nearest(
    decoded.sessions.filter((row) => row.startTime !== null),
    (row) => row.startTime ?? 0,
    rideStartS,
  );
  const slice = session === undefined ? null : lapSlice(decoded, session);
  if (slice === null) return [];
  const laps: RideFileLap[] = [];
  for (const lap of decoded.laps.slice(slice[0], slice[1])) {
    if (lap.startTime === null || lap.totalElapsedTime === null) return [];
    laps.push({
      startUtc: Math.round(lap.startTime),
      elapsedS: Math.round(lap.totalElapsedTime),
      timerS: Math.round(lap.totalTimerTime ?? lap.totalElapsedTime),
      fields: keptFields(lap.fields),
    });
  }
  return laps;
}

export function storable(laps: readonly RideFileLap[]): boolean {
  if (laps.length > MAX_LAPS) return false;
  let previousStartUtc = 0;
  for (const lap of laps) {
    if (!storableRideFileLap(lap) || lap.startUtc < previousStartUtc) return false;
    previousStartUtc = lap.startUtc;
  }
  return true;
}

export async function lapsInFile(bytes: Uint8Array, rideStartS: number): Promise<FileLaps> {
  const body = bodyOf(bytes);
  if (body.kind === "cut-off") return NOT_A_RIDE_FILE;
  if (body.kind === "unreadable") return NO_LAPS;
  const format = formatOf(body.file);
  if (format === "none") return NOT_A_RIDE_FILE;
  const laps =
    format === "fit"
      ? await fitLaps(body.file, rideStartS)
      : format === "tcx"
        ? tcxLaps(body.file, rideStartS)
        : [];
  return storable(laps) ? { kind: "ride-file", laps } : NO_LAPS;
}
