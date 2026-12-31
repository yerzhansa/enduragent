export type RideStreamValue = number | null;

export interface RideStream {
  readonly time: readonly number[];
  readonly channels: Readonly<Record<string, readonly RideStreamValue[]>>;
}

function unicodeScalars(input: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const first = input.charCodeAt(i);
    if (first >= 0xd800 && first <= 0xdbff) {
      if (i + 1 >= input.length) throw new TypeError("unpaired Unicode surrogate");
      const second = input.charCodeAt(i + 1);
      if (second < 0xdc00 || second > 0xdfff) {
        throw new TypeError("unpaired Unicode surrogate");
      }
      out.push(0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00));
      i += 1;
    } else {
      if (first >= 0xdc00 && first <= 0xdfff) {
        throw new TypeError("unpaired Unicode surrogate");
      }
      out.push(first);
    }
  }
  return out;
}

function compareUnicodeCodePoints(left: string, right: string): number {
  const a = unicodeScalars(left);
  const b = unicodeScalars(right);
  for (const [index, scalar] of a.entries()) {
    const other = b[index];
    if (other === undefined) return 1;
    if (scalar !== other) return scalar < other ? -1 : 1;
  }
  return a.length === b.length ? 0 : -1;
}

function assertDenseArray(value: unknown, name: string): asserts value is unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${name} must be an array`);
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) {
      throw new TypeError(`${name} must be dense`);
    }
  }
}

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be finite`);
  }
  return value === 0 ? 0 : value;
}

export function checkRideStream(input: RideStream): RideStream {
  if (input === null || typeof input !== "object") {
    throw new TypeError("ride stream must be an object");
  }
  assertDenseArray(input.time, "time");
  if (input.time.length < 1) throw new TypeError("time must not be empty");
  const time = input.time.map((value, index) => finiteNumber(value, `time[${index}]`));
  let previous = Number.NEGATIVE_INFINITY;
  for (const value of time) {
    if (value <= previous) throw new TypeError("timestamps must be strictly increasing");
    previous = value;
  }
  if (
    input.channels === null ||
    typeof input.channels !== "object" ||
    Array.isArray(input.channels)
  ) {
    throw new TypeError("channels must be an object");
  }
  const channels = Object.create(null) as Record<string, RideStreamValue[]>;
  for (const channel of Object.keys(input.channels).sort(compareUnicodeCodePoints)) {
    if (channel.length === 0) throw new TypeError("channel name must not be empty");
    unicodeScalars(channel);
    const source = input.channels[channel];
    assertDenseArray(source, `channel ${channel}`);
    if (source.length !== time.length) throw new TypeError("channel length mismatch");
    channels[channel] = source.map((value, index) =>
      value === null ? null : finiteNumber(value, `${channel}[${index}]`),
    );
  }
  return { time, channels };
}
