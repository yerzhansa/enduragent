import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { mapFitArtifact } from "@enduragent/kernel/ingest";
import { createFitDecoder, createNodeCrypto } from "@enduragent/kernel-node/ingest";
import { lapsInFile } from "../src/ride-file-parse.js";
import { DATA_BEFORE_DEFINITION_FIT, fitFile } from "./helpers/fit-file.js";
import { longTcx } from "./helpers/tcx-file.js";

const BRICK_CYCLING_START_S = Date.parse("1998-07-04T20:53:20Z") / 1_000;
const DUATHLON_CYCLING_START_S = Date.parse("1998-07-04T18:06:43Z") / 1_000;

function fixture(name: string): Uint8Array {
  return new Uint8Array(
    readFileSync(new URL(`../../kernel-node/tests/fixtures/ingest/${name}`, import.meta.url)),
  );
}

function text(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function utf16(value: string, bigEndian: boolean): Uint8Array {
  const bytes = Buffer.from(`\ufeff${value}`, "utf16le");
  return new Uint8Array(bigEndian ? bytes.swap16() : bytes);
}

function isoOf(epochS: number): string {
  return new Date(epochS * 1_000).toISOString().replace(".000Z", "Z");
}

interface TcxLap {
  readonly startS: number;
  readonly timerS: number | string;
}

function tcxActivity(laps: readonly TcxLap[]): string {
  const body = laps
    .map(
      ({ startS, timerS }) =>
        `<Lap StartTime="${isoOf(startS)}"><TotalTimeSeconds>${timerS}</TotalTimeSeconds><DistanceMeters>0</DistanceMeters><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod><Track><Trackpoint><Time>${isoOf(startS)}</Time></Trackpoint></Track></Lap>`,
    )
    .join("");
  return `<Activity Sport="Biking"><Id>${isoOf(laps[0]?.startS ?? 0)}</Id>${body}</Activity>`;
}

function tcx(laps: readonly TcxLap[], ...others: readonly (readonly TcxLap[])[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities>${[laps, ...others].map(tcxActivity).join("")}</Activities></TrainingCenterDatabase>`;
}

function lapsOf(seconds: readonly number[], startS: number, pauseS = 0): TcxLap[] {
  let at = startS;
  return seconds.map((timerS) => {
    const lap = { startS: at, timerS };
    at += timerS + pauseS;
    return lap;
  });
}

function moved(laps: readonly TcxLap[], index: number, startS: number): TcxLap[] {
  return laps.map((lap, at) => (at === index ? { ...lap, startS } : lap));
}

function read(
  laps: readonly { startUtc: number; elapsedS: number; timerS: number; fields?: object }[],
) {
  return { kind: "ride-file", laps };
}

async function timesInFile(bytes: Uint8Array, rideStartS: number) {
  const found = await lapsInFile(bytes, rideStartS);
  if (found.kind !== "ride-file") return found;
  return read(found.laps.map(({ startUtc, elapsedS, timerS }) => ({ startUtc, elapsedS, timerS })));
}

const NO_LAPS = read([]);
const NOT_A_RIDE_FILE = { kind: "not-a-ride-file" };
const START_S = Date.parse("1998-01-14T06:40:00Z") / 1_000;
const ONE_LAP_TCX = tcx([{ startS: START_S, timerS: 600 }]);
const EIGHT_LAPS = lapsOf([600, 360, 180, 360, 180, 360, 180, 480], START_S);

describe("lapsInFile", () => {
  it("keeps every field of a FIT lap except where it was ridden", async () => {
    const found = await lapsInFile(fixture("brick-cycling.fit"), BRICK_CYCLING_START_S);

    const fields = found.kind === "ride-file" ? found.laps.map((lap) => lap.fields ?? {}) : [];
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ total_elapsed_time: 2_400, total_timer_time: 2_400 });
    expect(Object.keys(fields[0] ?? {}).filter((name) => /_(?:lat|long)$/u.test(name))).toEqual([]);
  });

  it("keeps a lap's power and heart rate, and leaves its position out", async () => {
    const bytes = fitFile({
      laps: [
        {
          startS: START_S,
          elapsedS: 600,
          timerS: 590,
          averagePowerW: 215,
          maxPowerW: 310,
          averageHeartRateBpm: 155,
          maxHeartRateBpm: 171,
          startPositionSemicircles: { lat: 614_000_000, long: 14_000_000 },
        },
      ],
      recordOffsetsS: [0, 300],
    });

    const decoded = await createFitDecoder().decode(bytes);
    const found = await lapsInFile(bytes, START_S);

    expect(Object.keys(decoded.laps[0]?.fields ?? {})).toEqual(
      expect.arrayContaining(["start_position_lat", "start_position_long"]),
    );
    expect(found).toEqual(
      read([
        {
          startUtc: START_S,
          elapsedS: 600,
          timerS: 590,
          fields: {
            timestamp: START_S + 600,
            start_time: START_S,
            total_elapsed_time: 600,
            total_timer_time: 590,
            avg_heart_rate: 155,
            max_heart_rate: 171,
            avg_power: 215,
            max_power: 310,
          },
        },
      ]),
    );
  });

  it("keeps no fields for a TCX lap", async () => {
    expect(await lapsInFile(text(ONE_LAP_TCX), START_S)).toEqual(
      read([{ startUtc: START_S, elapsedS: 600, timerS: 600, fields: {} }]),
    );
  });

  it("reads a FIT file's laps with the repo's FIT reader", async () => {
    const laps = await timesInFile(fixture("brick-cycling.fit"), BRICK_CYCLING_START_S);

    expect(laps).toEqual(
      read([{ startUtc: BRICK_CYCLING_START_S, elapsedS: 2_400, timerS: 2_400 }]),
    );
  });

  it("reads a gzipped FIT file the same way", async () => {
    const laps = await timesInFile(
      new Uint8Array(gzipSync(fixture("brick-cycling.fit"))),
      BRICK_CYCLING_START_S,
    );

    expect(laps).toEqual(
      read([{ startUtc: BRICK_CYCLING_START_S, elapsedS: 2_400, timerS: 2_400 }]),
    );
  });

  it("takes the laps of the session that starts nearest the ride", async () => {
    const laps = await timesInFile(fixture("duathlon-run-bike-run.fit"), DUATHLON_CYCLING_START_S);

    expect(laps).toEqual(read([{ startUtc: DUATHLON_CYCLING_START_S, elapsedS: 4, timerS: 4 }]));
  });

  it("reads a FIT file's laps even when its records would stop an import", async () => {
    const bytes = fitFile({
      laps: [
        { startS: START_S, elapsedS: 600 },
        { startS: START_S + 600, elapsedS: 360, timerS: 300 },
      ],
      recordOffsetsS: [0, 2, 1, 3, 600],
    });
    const decoded = await createFitDecoder().decode(bytes);

    await expect(
      mapFitArtifact({
        crypto: createNodeCrypto(),
        rawSha256: "a".repeat(64),
        rawByteLength: bytes.byteLength,
        archivePath: null,
        decoded,
      }),
    ).rejects.toThrow(/record_time_nonmonotonic/);
    expect(await timesInFile(bytes, START_S)).toEqual(
      read([
        { startUtc: START_S, elapsedS: 600, timerS: 600 },
        { startUtc: START_S + 600, elapsedS: 360, timerS: 300 },
      ]),
    );
  });

  it("reads a TCX file's laps, counting a pause between laps in the elapsed time", async () => {
    const laps = await timesInFile(
      text(
        tcx([
          { startS: START_S, timerS: 600 },
          { startS: START_S + 660, timerS: 360 },
          { startS: START_S + 1_020, timerS: 180.4 },
        ]),
      ),
      START_S,
    );

    expect(laps).toEqual(
      read([
        { startUtc: START_S, elapsedS: 660, timerS: 600 },
        { startUtc: START_S + 660, elapsedS: 360, timerS: 360 },
        { startUtc: START_S + 1_020, elapsedS: 180, timerS: 180 },
      ]),
    );
  });

  it("reads the laps of the repo's TCX fixture", async () => {
    const laps = await timesInFile(fixture("fallback-cycling.tcx"), BRICK_CYCLING_START_S);

    expect(laps).toEqual(
      read([{ startUtc: Date.parse("1998-07-04T12:00:00Z") / 1_000, elapsedS: 2, timerS: 2 }]),
    );
  });

  it("finds no laps in a GPX file or in a FIT or TCX file it can't read", async () => {
    const good = tcx([{ startS: START_S, timerS: 600 }]);

    expect(await timesInFile(fixture("fallback-cycling.gpx"), START_S)).toEqual(NO_LAPS);
    expect(await timesInFile(fixture("brick-cycling.fit").slice(0, 40), START_S)).toEqual(NO_LAPS);
    expect(await timesInFile(text(good.slice(0, good.length - 30)), START_S)).toEqual(NO_LAPS);
    expect(
      await timesInFile(text(tcx([{ startS: START_S, timerS: "ten minutes" }])), START_S),
    ).toEqual(NO_LAPS);
    expect(await timesInFile(text(tcx([{ startS: START_S, timerS: -1 }])), START_S)).toEqual(
      NO_LAPS,
    );
  });

  it("finds no laps when a lap can't be kept, rather than failing", async () => {
    expect(
      await timesInFile(text(tcx([{ startS: START_S, timerS: 40_000_000 }])), START_S),
    ).toEqual(NO_LAPS);
  });

  it("says an answer that isn't a ride file is no file at all", async () => {
    const gzipped = gzipSync(text(ONE_LAP_TCX));

    for (const body of [
      text("<!DOCTYPE html><html><body>Sign in to this network</body></html>"),
      text(""),
      text('{"error":"temporarily unavailable"}'),
      text("not a ride file"),
      text(`garbage${ONE_LAP_TCX}`),
      text('<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code></Error>'),
      new Uint8Array(gzipped.subarray(0, Math.floor(gzipped.byteLength / 2))),
    ]) {
      expect(await timesInFile(body, START_S)).toEqual(NOT_A_RIDE_FILE);
    }
  });

  it("fails a FIT file its reader throws on, so the read can be tried again", async () => {
    await expect(timesInFile(DATA_BEFORE_DEFINITION_FIT, START_S)).rejects.toThrow();
  });

  it("finds no laps in a gzip that inflates past 128 MiB", async () => {
    const bomb = new Uint8Array(gzipSync(Buffer.alloc(129 * 1_048_576, 0x20), { level: 1 }));

    expect(await timesInFile(bomb, START_S)).toEqual(NO_LAPS);
  });

  it.each([
    ["a UTF-16 little-endian TCX", utf16(ONE_LAP_TCX, false)],
    ["a UTF-16 big-endian TCX", utf16(ONE_LAP_TCX, true)],
    ["a zip archive", new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...text(ONE_LAP_TCX)])],
    [
      "a gzip with bytes after it",
      new Uint8Array([...gzipSync(text(ONE_LAP_TCX)), ...text("tail")]),
    ],
    ["a gzip of a gzip", new Uint8Array(gzipSync(gzipSync(text(ONE_LAP_TCX))))],
    [
      "a TCX whose DOCTYPE has an internal subset",
      text(ONE_LAP_TCX.replace("?>", '?><!DOCTYPE TrainingCenterDatabase [ <!ENTITY x "y"> ]>')),
    ],
  ])("finds no laps in %s, a file it recognises but can't read", async (_kind, body) => {
    expect(await timesInFile(body, START_S)).toEqual(NO_LAPS);
  });

  it.each([
    [
      "a last lap that starts ten days before the laps ahead of it",
      tcx(moved(EIGHT_LAPS, 7, Date.parse("1998-01-04T07:17:00Z") / 1_000)),
    ],
    ["a lap that starts after the next one", tcx(moved(EIGHT_LAPS, 4, START_S + 1_740))],
    [
      "a last lap that starts before the one ahead of it",
      tcx(moved(EIGHT_LAPS, 7, START_S + 1_620)),
    ],
    [
      "a pause and a last lap that starts four hours early",
      tcx(
        moved(lapsOf([600, 360, 180], START_S, 60), 2, Date.parse("1998-01-14T02:58:00Z") / 1_000),
      ),
    ],
    [
      "two activities, the ride's second lap starting four days before its first",
      tcx(
        moved(lapsOf([600, 600], START_S), 1, Date.parse("1998-01-10T06:50:00Z") / 1_000),
        lapsOf([600, 600], START_S + 20_000),
      ),
    ],
  ])(
    "finds no laps in a TCX file with %s, since its lap starts go backwards",
    async (_kind, file) => {
      expect(await timesInFile(text(file), START_S)).toEqual(NO_LAPS);
    },
  );

  it("finds no laps in a FIT file whose lap starts go backwards", async () => {
    const bytes = fitFile({
      laps: [
        { startS: START_S, elapsedS: 600 },
        { startS: START_S + 900, elapsedS: 300 },
        { startS: START_S + 600, elapsedS: 300 },
      ],
      recordOffsetsS: [0, 600, 900],
    });

    expect(await timesInFile(bytes, START_S)).toEqual(NO_LAPS);
  });

  it("keeps laps that start at the same second", async () => {
    const laps = await timesInFile(
      text(
        tcx([
          { startS: START_S, timerS: 0 },
          { startS: START_S, timerS: 600 },
        ]),
      ),
      START_S,
    );

    expect(laps).toEqual(
      read([
        { startUtc: START_S, elapsedS: 0, timerS: 0 },
        { startUtc: START_S, elapsedS: 600, timerS: 600 },
      ]),
    );
  });

  it("reads up to 2,000 laps from a TCX file, and none from a file with more", async () => {
    const most = lapsOf(
      Array.from({ length: 2_000 }, () => 2),
      START_S,
    );
    const tooMany = lapsOf(
      Array.from({ length: 2_001 }, () => 2),
      START_S,
    );

    const read = await timesInFile(text(tcx(most)), START_S);

    expect(read.kind === "ride-file" ? read.laps.length : read.kind).toBe(2_000);
    expect(await timesInFile(text(tcx(tooMany)), START_S)).toEqual(NO_LAPS);
  });

  it("finds no laps in a FIT file with more than 2,000 laps", async () => {
    const bytes = fitFile({
      laps: Array.from({ length: 2_001 }, (_, index) => ({
        startS: START_S + index * 2,
        elapsedS: 2,
      })),
      recordOffsetsS: [0],
    });

    expect(await timesInFile(bytes, START_S)).toEqual(NO_LAPS);
  });

  it("finds no laps in a TCX file nested deeper than any device writes", async () => {
    const deep = `${"<Nested>".repeat(40)}${"</Nested>".repeat(40)}`;
    const file = ONE_LAP_TCX.replace("<Track>", `<Extensions>${deep}</Extensions><Track>`);

    expect(await timesInFile(text(ONE_LAP_TCX), START_S)).toEqual(
      read([{ startUtc: START_S, elapsedS: 600, timerS: 600 }]),
    );
    expect(await timesInFile(text(file), START_S)).toEqual(NO_LAPS);
  });

  it("reads a day-long TCX file in a few seconds at most", { timeout: 60_000 }, async () => {
    const file = text(longTcx(START_S, 24));

    const started = performance.now();
    const laps = await timesInFile(file, START_S);
    const tookMs = performance.now() - started;

    expect(tookMs).toBeLessThan(2_000);
    expect(laps).toEqual(
      read(
        Array.from({ length: 144 }, (_, index) => ({
          startUtc: START_S + index * 600,
          elapsedS: 600,
          timerS: 600,
        })),
      ),
    );
  });
});
