const FIT_EPOCH_S = 631_065_600;
const ENUM = 0x00;
const UINT8 = 0x02;
const SINT32 = 0x85;
const UINT16 = 0x84;
const UINT32 = 0x86;
const UINT32Z = 0x8c;
const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401,
  0x5000, 0x9c01, 0x8801, 0x4400,
];

interface Field {
  readonly number: number;
  readonly size: 1 | 2 | 4;
  readonly baseType: number;
  readonly value: number;
}

interface Message {
  readonly global: number;
  readonly fields: readonly Field[];
}

export interface FitLap {
  readonly startS: number;
  readonly elapsedS: number;
  readonly timerS?: number;
  readonly averagePowerW?: number;
  readonly maxPowerW?: number;
  readonly averageHeartRateBpm?: number;
  readonly maxHeartRateBpm?: number;
  readonly startPositionSemicircles?: { readonly lat: number; readonly long: number };
}

export interface FitRide {
  readonly laps: readonly FitLap[];
  readonly recordOffsetsS: readonly number[];
  readonly localOffsetS?: number | null;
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
  return Array.from({ length: size }, (_, index) => Math.floor(value / 256 ** index) % 256);
}

function fitTime(epochS: number): Field {
  return { number: 253, size: 4, baseType: UINT32, value: epochS - FIT_EPOCH_S };
}

function encoded(message: Message): number[] {
  const definition = [0x40, 0, 0, ...littleEndian(message.global, 2), message.fields.length];
  for (const field of message.fields) definition.push(field.number, field.size, field.baseType);
  const data = [0x00];
  for (const field of message.fields) data.push(...littleEndian(field.value, field.size));
  return [...definition, ...data];
}

function optional(
  number: number,
  size: Field["size"],
  baseType: number,
  value: number | undefined,
): Field[] {
  return value === undefined ? [] : [{ number, size, baseType, value }];
}

function lapMessage(lap: FitLap): Message {
  return {
    global: 19,
    fields: [
      fitTime(lap.startS + lap.elapsedS),
      { number: 2, size: 4, baseType: UINT32, value: lap.startS - FIT_EPOCH_S },
      { number: 7, size: 4, baseType: UINT32, value: lap.elapsedS * 1_000 },
      { number: 8, size: 4, baseType: UINT32, value: (lap.timerS ?? lap.elapsedS) * 1_000 },
      ...optional(15, 1, UINT8, lap.averageHeartRateBpm),
      ...optional(16, 1, UINT8, lap.maxHeartRateBpm),
      ...optional(19, 2, UINT16, lap.averagePowerW),
      ...optional(20, 2, UINT16, lap.maxPowerW),
      ...optional(3, 4, SINT32, lap.startPositionSemicircles?.lat),
      ...optional(4, 4, SINT32, lap.startPositionSemicircles?.long),
    ],
  };
}

export function fitFile(ride: FitRide): Uint8Array<ArrayBuffer> {
  const first = ride.laps[0];
  const last = ride.laps.at(-1);
  if (first === undefined || last === undefined) throw new TypeError("A FIT ride needs a lap");
  const startS = first.startS;
  const endS = last.startS + last.elapsedS;
  const localOffsetS = ride.localOffsetS === undefined ? 3_600 : ride.localOffsetS;
  const messages: Message[] = [
    {
      global: 0,
      fields: [
        { number: 0, size: 1, baseType: ENUM, value: 4 },
        { number: 1, size: 2, baseType: UINT16, value: 255 },
        { number: 3, size: 4, baseType: UINT32Z, value: 90_499 },
        { number: 4, size: 4, baseType: UINT32, value: startS - FIT_EPOCH_S },
      ],
    },
    ...ride.recordOffsetsS.map((offsetS): Message => ({
      global: 20,
      fields: [fitTime(startS + offsetS), { number: 7, size: 2, baseType: UINT16, value: 200 }],
    })),
    ...ride.laps.map(lapMessage),
    {
      global: 18,
      fields: [
        fitTime(endS),
        { number: 2, size: 4, baseType: UINT32, value: startS - FIT_EPOCH_S },
        { number: 7, size: 4, baseType: UINT32, value: (endS - startS) * 1_000 },
        { number: 8, size: 4, baseType: UINT32, value: (endS - startS) * 1_000 },
        { number: 5, size: 1, baseType: ENUM, value: 2 },
        { number: 6, size: 1, baseType: ENUM, value: 0 },
        { number: 25, size: 2, baseType: UINT16, value: 0 },
        { number: 26, size: 2, baseType: UINT16, value: ride.laps.length },
      ],
    },
    {
      global: 34,
      fields: [
        fitTime(endS),
        { number: 1, size: 2, baseType: UINT16, value: 1 },
        ...optional(
          5,
          4,
          UINT32,
          localOffsetS === null ? undefined : endS + localOffsetS - FIT_EPOCH_S,
        ),
      ],
    },
  ];
  return framedFit(new Uint8Array(messages.flatMap(encoded)));
}

export function framedFit(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const file = new Uint8Array(14 + data.byteLength + 2);
  file.set([14, 0x20, ...littleEndian(2_132, 2), ...littleEndian(data.byteLength, 4)]);
  file.set(
    [...".FIT"].map((char) => char.charCodeAt(0)),
    8,
  );
  file.set(littleEndian(crc16(file.subarray(0, 12)), 2), 12);
  file.set(data, 14);
  file.set(littleEndian(crc16(file.subarray(0, 14 + data.byteLength)), 2), 14 + data.byteLength);
  return file;
}

export function lapFloodFit(laps: number): Uint8Array<ArrayBuffer> {
  const definition = [0x40, 0, 0, ...littleEndian(19, 2), 1, 0, 1, ENUM];
  const data = new Uint8Array(definition.length + laps * 2);
  data.set(definition);
  data.fill(0x01, definition.length);
  for (let at = definition.length; at < data.length; at += 2) data[at] = 0x00;
  return framedFit(data);
}

export const DATA_BEFORE_DEFINITION_FIT = framedFit(new Uint8Array([0x00, 0x01]));
