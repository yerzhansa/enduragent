import { describe, expect, it } from "vitest";
import { checkRideStream, type RideStream } from "../src/ingest/ride-stream-check.js";

describe("ride stream check", () => {
  it.each([
    ["no time", { time: [], channels: {} }, "time must not be empty"],
    ["time that stands still", { time: [0, 0], channels: {} }, "strictly increasing"],
    ["time that goes back", { time: [1, 0], channels: {} }, "strictly increasing"],
    ["time without end", { time: [0, Infinity], channels: {} }, "time[1] must be finite"],
    ["time with a hole", { time: withHole(), channels: {} }, "time must be dense"],
    ["a short channel", { time: [0, 1], channels: { power: [1] } }, "channel length mismatch"],
    ["a long channel", { time: [0], channels: { power: [1, 2] } }, "channel length mismatch"],
    [
      "a channel with a hole",
      { time: [0, 1, 2], channels: { power: withHole() } },
      "channel power must be dense",
    ],
    ["not a number", { time: [0], channels: { power: [NaN] } }, "power[0] must be finite"],
    ["infinity", { time: [0], channels: { power: [Infinity] } }, "power[0] must be finite"],
    ["minus infinity", { time: [0], channels: { power: [-Infinity] } }, "power[0] must be finite"],
    ["an absent value", { time: [0], channels: { power: [undefined] } }, "power[0] must be finite"],
    ["a big integer", { time: [0], channels: { power: [1n] } }, "power[0] must be finite"],
    ["an empty channel name", { time: [0], channels: { "": [1] } }, "must not be empty"],
    ["half a character", { time: [0], channels: { "\ud800": [1] } }, "unpaired Unicode surrogate"],
  ])("refuses %s", (_name, stream, message) => {
    expect(() => checkRideStream(stream as unknown as RideStream)).toThrow(TypeError);
    expect(() => checkRideStream(stream as unknown as RideStream)).toThrow(message);
  });

  it("gives equal lists, keeps empty samples and leaves the input alone", () => {
    const stream = { time: [0, 3, 4], channels: { power: [100, null, 130] } };
    const checked = checkRideStream(stream);
    expect(checked.time).toEqual([0, 3, 4]);
    expect(checked.channels.power).toEqual([100, null, 130]);
    expect(checked.time).not.toBe(stream.time);
    expect(checked.channels.power).not.toBe(stream.channels.power);
    expect(stream).toEqual({ time: [0, 3, 4], channels: { power: [100, null, 130] } });
  });

  it("turns minus zero into zero", () => {
    const checked = checkRideStream({ time: [-0, 1], channels: { power: [-0, 1] } });
    expect(Object.is(checked.time[0], 0)).toBe(true);
    expect(Object.is(checked.channels.power?.[0], 0)).toBe(true);
  });

  it("puts the channels in the order of their code points", () => {
    const checked = checkRideStream({
      time: [0],
      channels: { "\u{1F600}": [1], "\uE000": [2], speed: [3], cadence: [4], power: [5] },
    });
    expect(Object.keys(checked.channels)).toEqual([
      "cadence",
      "power",
      "speed",
      "\uE000",
      "\u{1F600}",
    ]);
  });

  it("keeps a channel with the name of an object property", () => {
    const channels = Object.create(null) as Record<string, readonly (number | null)[]>;
    channels.__proto__ = [1, 2];
    const checked = checkRideStream({ time: [0, 1], channels });
    expect(Object.prototype.hasOwnProperty.call(checked.channels, "__proto__")).toBe(true);
    expect(checked.channels.__proto__).toEqual([1, 2]);
  });
});

function withHole(): number[] {
  const values = [0, 1, 2];
  delete values[1];
  return values;
}
