const FIT_EPOCH_S = 631_065_600;
const PROFILE_VERSION = 2_132;
const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401,
  0x5000, 0x9c01, 0x8801, 0x4400,
];

const ENUM = { size: 1, baseType: 0x00 } as const;
const UINT8 = { size: 1, baseType: 0x02 } as const;
const UINT16 = { size: 2, baseType: 0x84 } as const;
const UINT32 = { size: 4, baseType: 0x86 } as const;
const UINT32Z = { size: 4, baseType: 0x8c } as const;
const SINT32 = { size: 4, baseType: 0x85 } as const;
const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;

type BaseType =
  | typeof ENUM
  | typeof UINT8
  | typeof UINT16
  | typeof UINT32
  | typeof UINT32Z
  | typeof SINT32;

interface Field {
  readonly number: number;
  readonly type: BaseType;
  readonly value: number;
}

interface Message {
  readonly global: number;
  readonly fields: readonly Field[];
}

export interface FitPosition {
  readonly latitude: number;
  readonly longitude: number;
}

export interface FitSample {
  readonly offsetS: number;
  readonly position: FitPosition | null;
  readonly watts: number | null;
  readonly heartRate: number | null;
  readonly cadence: number | null;
  readonly speedMps: number;
  readonly distanceM: number;
}

export interface FitLapSpan {
  readonly startOffsetS: number;
  readonly durationS: number;
}

export interface FitActivity {
  readonly startEpochS: number;
  readonly createdEpochS: number;
  readonly serialNumber: number;
  readonly timezoneOffsetS: number;
  readonly subSport: "road" | "indoor";
  readonly samples: readonly FitSample[];
  readonly laps: readonly FitLapSpan[];
}

function crcStep(crc: number, nibble: number): number {
  return ((crc >> 4) & 0x0fff) ^ (CRC_TABLE[crc & 0xf] ?? 0) ^ (CRC_TABLE[nibble] ?? 0);
}

function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) crc = crcStep(crcStep(crc, byte & 0xf), (byte >> 4) & 0xf);
  return crc;
}

function littleEndian(value: number, size: number): number[] {
  const rounded = Math.round(value);
  const unsigned = rounded < 0 ? 256 ** size + rounded : rounded;
  return Array.from({ length: size }, (_, index) => Math.floor(unsigned / 256 ** index) % 256);
}

function fitTime(epochS: number): number {
  return epochS - FIT_EPOCH_S;
}

class FitBody {
  private readonly bytes: number[] = [];
  private readonly localTypes = new Map<string, number>();

  write(message: Message): void {
    const layout = `${message.global}:${message.fields.map((field) => `${field.number}/${field.type.baseType}`).join(",")}`;
    let local = this.localTypes.get(layout);
    if (local === undefined) {
      local = this.localTypes.size;
      if (local > 15) throw new RangeError("too many FIT message layouts");
      this.localTypes.set(layout, local);
      this.bytes.push(
        0x40 | local,
        0,
        0,
        ...littleEndian(message.global, 2),
        message.fields.length,
      );
      for (const field of message.fields) {
        this.bytes.push(field.number, field.type.size, field.type.baseType);
      }
    }
    this.bytes.push(local);
    for (const field of message.fields)
      this.bytes.push(...littleEndian(field.value, field.type.size));
  }

  framed(): Uint8Array<ArrayBuffer> {
    const data = new Uint8Array(this.bytes);
    const file = new Uint8Array(14 + data.byteLength + 2);
    file.set([14, 0x20, ...littleEndian(PROFILE_VERSION, 2), ...littleEndian(data.byteLength, 4)]);
    file.set(
      [...".FIT"].map((char) => char.charCodeAt(0)),
      8,
    );
    file.set(littleEndian(crc16(file.subarray(0, 12)), 2), 12);
    file.set(data, 14);
    file.set(littleEndian(crc16(file.subarray(0, 14 + data.byteLength)), 2), 14 + data.byteLength);
    return file;
  }
}

interface Totals {
  readonly elapsedS: number;
  readonly distanceM: number;
  readonly averageWatts: number | null;
  readonly maxWatts: number | null;
  readonly averageHeartRate: number | null;
  readonly maxHeartRate: number | null;
}

function average(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function totals(samples: readonly FitSample[], durationS: number): Totals {
  const watts = samples.flatMap((sample) => (sample.watts === null ? [] : [sample.watts]));
  const heartRates = samples.flatMap((sample) =>
    sample.heartRate === null ? [] : [sample.heartRate],
  );
  const first = samples[0];
  const last = samples.at(-1);
  return {
    elapsedS: durationS,
    distanceM: first === undefined || last === undefined ? 0 : last.distanceM - first.distanceM,
    averageWatts: average(watts),
    maxWatts: watts.length === 0 ? null : Math.max(...watts),
    averageHeartRate: average(heartRates),
    maxHeartRate: heartRates.length === 0 ? null : Math.max(...heartRates),
  };
}

function optional(number: number, type: BaseType, value: number | null): Field[] {
  return value === null ? [] : [{ number, type, value }];
}

function recordMessage(startEpochS: number, sample: FitSample): Message {
  return {
    global: 20,
    fields: [
      { number: 253, type: UINT32, value: fitTime(startEpochS + sample.offsetS) },
      ...optional(
        0,
        SINT32,
        sample.position === null ? null : sample.position.latitude * SEMICIRCLES_PER_DEGREE,
      ),
      ...optional(
        1,
        SINT32,
        sample.position === null ? null : sample.position.longitude * SEMICIRCLES_PER_DEGREE,
      ),
      ...optional(3, UINT8, sample.heartRate),
      ...optional(4, UINT8, sample.cadence),
      { number: 5, type: UINT32, value: sample.distanceM * 100 },
      { number: 6, type: UINT16, value: sample.speedMps * 1_000 },
      ...optional(7, UINT16, sample.watts),
    ],
  };
}

function summaryFields(summary: Totals, power: boolean, heartRate: boolean): Field[] {
  return [
    ...(power ? optional(19, UINT16, summary.averageWatts) : []),
    ...(power ? optional(20, UINT16, summary.maxWatts) : []),
    ...(heartRate ? optional(15, UINT8, summary.averageHeartRate) : []),
    ...(heartRate ? optional(16, UINT8, summary.maxHeartRate) : []),
  ];
}

function lapMessage(
  activity: FitActivity,
  lap: FitLapSpan,
  power: boolean,
  heartRate: boolean,
): Message {
  const endOffsetS = lap.startOffsetS + lap.durationS;
  const inLap = activity.samples.filter(
    (sample) => sample.offsetS >= lap.startOffsetS && sample.offsetS <= endOffsetS,
  );
  const summary = totals(inLap, lap.durationS);
  return {
    global: 19,
    fields: [
      { number: 253, type: UINT32, value: fitTime(activity.startEpochS + endOffsetS) },
      { number: 0, type: ENUM, value: 9 },
      { number: 1, type: ENUM, value: 1 },
      { number: 2, type: UINT32, value: fitTime(activity.startEpochS + lap.startOffsetS) },
      { number: 7, type: UINT32, value: summary.elapsedS * 1_000 },
      { number: 8, type: UINT32, value: summary.elapsedS * 1_000 },
      { number: 9, type: UINT32, value: summary.distanceM * 100 },
      { number: 24, type: ENUM, value: 0 },
      ...summaryFields(summary, power, heartRate),
    ],
  };
}

function sessionMessage(
  activity: FitActivity,
  durationS: number,
  power: boolean,
  heartRate: boolean,
): Message {
  const summary = totals(activity.samples, durationS);
  const sessionSummary = summaryFields(summary, power, heartRate).map((field) => ({
    ...field,
    number: { 19: 20, 20: 21, 15: 16, 16: 17 }[field.number] ?? field.number,
  }));
  return {
    global: 18,
    fields: [
      { number: 253, type: UINT32, value: fitTime(activity.startEpochS + durationS) },
      { number: 0, type: ENUM, value: 8 },
      { number: 1, type: ENUM, value: 1 },
      { number: 2, type: UINT32, value: fitTime(activity.startEpochS) },
      { number: 5, type: ENUM, value: 2 },
      { number: 6, type: ENUM, value: activity.subSport === "indoor" ? 6 : 7 },
      { number: 7, type: UINT32, value: durationS * 1_000 },
      { number: 8, type: UINT32, value: durationS * 1_000 },
      { number: 9, type: UINT32, value: summary.distanceM * 100 },
      { number: 25, type: UINT16, value: 0 },
      { number: 26, type: UINT16, value: activity.laps.length },
      ...sessionSummary,
    ],
  };
}

function timerEvent(epochS: number, eventType: 0 | 4): Message {
  return {
    global: 21,
    fields: [
      { number: 253, type: UINT32, value: fitTime(epochS) },
      { number: 0, type: ENUM, value: 0 },
      { number: 1, type: ENUM, value: eventType },
    ],
  };
}

export function encodeFitActivity(activity: FitActivity): Uint8Array<ArrayBuffer> {
  const last = activity.samples.at(-1);
  if (last === undefined || activity.laps.length === 0) {
    throw new TypeError("a FIT activity needs samples and at least one lap");
  }
  const durationS = last.offsetS;
  const power = activity.samples.some((sample) => sample.watts !== null);
  const heartRate = activity.samples.some((sample) => sample.heartRate !== null);
  const endEpochS = activity.startEpochS + durationS;
  const body = new FitBody();
  body.write({
    global: 0,
    fields: [
      { number: 0, type: ENUM, value: 4 },
      { number: 1, type: UINT16, value: 255 },
      { number: 2, type: UINT16, value: 1 },
      { number: 3, type: UINT32Z, value: activity.serialNumber },
      { number: 4, type: UINT32, value: fitTime(activity.createdEpochS) },
    ],
  });
  body.write(timerEvent(activity.startEpochS, 0));
  for (const sample of activity.samples) body.write(recordMessage(activity.startEpochS, sample));
  body.write(timerEvent(endEpochS, 4));
  for (const lap of activity.laps) body.write(lapMessage(activity, lap, power, heartRate));
  body.write(sessionMessage(activity, durationS, power, heartRate));
  body.write({
    global: 34,
    fields: [
      { number: 253, type: UINT32, value: fitTime(endEpochS) },
      { number: 0, type: UINT32, value: durationS * 1_000 },
      { number: 1, type: UINT16, value: 1 },
      { number: 2, type: ENUM, value: 0 },
      { number: 3, type: ENUM, value: 26 },
      { number: 4, type: ENUM, value: 1 },
      { number: 5, type: UINT32, value: fitTime(endEpochS + activity.timezoneOffsetS) },
    ],
  });
  return body.framed();
}
