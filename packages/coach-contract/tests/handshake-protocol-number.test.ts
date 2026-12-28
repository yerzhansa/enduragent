import { describe, expect, it } from "vitest";
import {
  AcceptedServerHandshakeFrameSchema,
  PROTOCOL_VERSION,
  ServerHandshakeFrameSchema,
  daemonControlAcceptedFrameSchema,
} from "../src/index.js";

const OLDER = PROTOCOL_VERSION - 1;
const NEWER = PROTOCOL_VERSION + 1;

const protocol11Frame = {
  type: "handshake",
  status: "accepted",
  clientProtocolVersion: 11,
  serverProtocolVersion: 11,
  owner: "app-supervised",
} as const;

function acceptedFrame(clientProtocolVersion: number, serverProtocolVersion: number) {
  return {
    ...protocol11Frame,
    clientProtocolVersion,
    serverProtocolVersion,
    athleteHome: "/synthetic",
    rendererCapability: Buffer.alloc(32, 2).toString("base64url"),
  };
}

describe("the protocol number in an accepted answer", () => {
  it("is only the app's own number on the normal connection", () => {
    const own = acceptedFrame(PROTOCOL_VERSION, PROTOCOL_VERSION);
    expect(ServerHandshakeFrameSchema.parse(own)).toEqual(own);

    for (const other of [11, OLDER, NEWER]) {
      for (const schema of [ServerHandshakeFrameSchema, AcceptedServerHandshakeFrameSchema]) {
        expect(schema.safeParse(acceptedFrame(other, other)).success).toBe(false);
        expect(schema.safeParse(acceptedFrame(PROTOCOL_VERSION, other)).success).toBe(false);
        expect(schema.safeParse(acceptedFrame(other, PROTOCOL_VERSION)).success).toBe(false);
      }
    }
  });

  it("is only the asked number on the connection that asks a process to stop", () => {
    const schema = daemonControlAcceptedFrameSchema(OLDER);
    const asked = acceptedFrame(OLDER, OLDER);
    expect(schema.parse(asked)).toEqual(asked);

    for (const other of [11, OLDER - 1, PROTOCOL_VERSION, NEWER]) {
      expect(schema.safeParse(acceptedFrame(other, other)).success).toBe(false);
      expect(schema.safeParse(acceptedFrame(OLDER, other)).success).toBe(false);
      expect(schema.safeParse(acceptedFrame(other, OLDER)).success).toBe(false);
    }
  });

  it("comes without an athlete home only from protocol 11", () => {
    expect(daemonControlAcceptedFrameSchema(11).parse(protocol11Frame)).toEqual(protocol11Frame);
    expect(daemonControlAcceptedFrameSchema(11).safeParse(acceptedFrame(11, 11)).success).toBe(
      false,
    );
    const withoutHome = {
      ...protocol11Frame,
      clientProtocolVersion: OLDER,
      serverProtocolVersion: OLDER,
    };
    expect(daemonControlAcceptedFrameSchema(OLDER).safeParse(withoutHome).success).toBe(false);
  });

  it("comes without any extra key", () => {
    const own = acceptedFrame(PROTOCOL_VERSION, PROTOCOL_VERSION);
    const older = acceptedFrame(OLDER, OLDER);
    const mismatch = {
      type: "handshake",
      status: "version-mismatch",
      clientProtocolVersion: PROTOCOL_VERSION,
      serverProtocolVersion: OLDER,
      direction: "client-newer",
      owner: "app-supervised",
    };
    for (const [schema, frame] of [
      [ServerHandshakeFrameSchema, own],
      [ServerHandshakeFrameSchema, mismatch],
      [daemonControlAcceptedFrameSchema(OLDER), older],
      [daemonControlAcceptedFrameSchema(11), protocol11Frame],
    ] as const) {
      expect(schema.safeParse(frame).success).toBe(true);
      expect(schema.safeParse({ ...frame, extra: true }).success).toBe(false);
    }
  });
});
