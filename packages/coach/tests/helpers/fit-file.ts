const FIT_EPOCH_S = 631_065_600;
const ENUM = 0x00;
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
}

export interface FitRide {
  readonly laps: readonly FitLap[];
  readonly recordOffsetsS: readonly number[];
}

function crc16(bytes: readonly number[]): number {
  let crc = 0;
  for (const byte of bytes) {
    for (const nibble of [byte & 0xf, (byte >> 4) & 0xf]) {
      const low = CRC_TABLE[crc & 0xf] ?? 0;
      crc = ((crc >> 4) & 0x0fff) ^ low ^ (CRC_TABLE[nibble] ?? 0);
    }
  }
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

function lapMessage(lap: FitLap): Message {
  return {
    global: 19,
    fields: [
      fitTime(lap.startS + lap.elapsedS),
      { number: 2, size: 4, baseType: UINT32, value: lap.startS - FIT_EPOCH_S },
      { number: 7, size: 4, baseType: UINT32, value: lap.elapsedS * 1_000 },
      { number: 8, size: 4, baseType: UINT32, value: (lap.timerS ?? lap.elapsedS) * 1_000 },
    ],
  };
}

export function fitFile(ride: FitRide): Uint8Array {
  const first = ride.laps[0];
  const last = ride.laps.at(-1);
  if (first === undefined || last === undefined) throw new TypeError("A FIT ride needs a lap");
  const startS = first.startS;
  const endS = last.startS + last.elapsedS;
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
        { number: 5, size: 4, baseType: UINT32, value: endS + 3_600 - FIT_EPOCH_S },
      ],
    },
  ];
  const data = messages.flatMap(encoded);
  const header = [14, 0x20, ...littleEndian(2_132, 2), ...littleEndian(data.length, 4)];
  header.push(...[...".FIT"].map((char) => char.charCodeAt(0)));
  header.push(...littleEndian(crc16(header), 2));
  const body = [...header, ...data];
  return new Uint8Array([...body, ...littleEndian(crc16(body), 2)]);
}
