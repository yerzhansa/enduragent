import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@enduragent/coach-contract";
import {
  UNTRUSTED_PEER_MESSAGE,
  lowerClientMessage,
  observePeerHandshake,
  openAuthenticatedDaemonControl,
  resolveSecondStarter,
  type ResolveSecondStarterDependencies,
} from "../src/daemon/handshake.js";
import { WebSocketServer } from "ws";

const OLDER = PROTOCOL_VERSION - 1;
const NEWER = PROTOCOL_VERSION + 1;
const OWNER = "app-supervised";
const TOKEN = "synthetic-token";
const HOME = {
  root: "/synthetic",
  storeDir: "/synthetic/store",
  archiveDir: "/synthetic/archive",
  configDir: "/synthetic/config",
};
const CAPABILITY = Buffer.alloc(32, 1).toString("base64url");

type Answer = (asked: number) => Record<string, unknown>;

interface RunningProcess {
  readonly port: number;
  readonly requests: Array<{ readonly method: string; readonly params: unknown }>;
}

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

function acceptedFrame(clientProtocolVersion: number, serverProtocolVersion: number) {
  return {
    type: "handshake",
    status: "accepted",
    clientProtocolVersion,
    serverProtocolVersion,
    owner: OWNER,
    athleteHome: HOME.root,
    rendererCapability: Buffer.alloc(32, 2).toString("base64url"),
  };
}

function answersAs(own: number): Answer {
  return (asked) =>
    asked === own
      ? acceptedFrame(asked, own)
      : {
          type: "handshake",
          status: "version-mismatch",
          clientProtocolVersion: asked,
          serverProtocolVersion: own,
          direction: asked < own ? "client-older" : "client-newer",
          owner: OWNER,
        };
}

async function runningProcess(answer: Answer): Promise<RunningProcess> {
  const requests: RunningProcess["requests"] = [];
  const server = createServer();
  servers.push(server);
  new WebSocketServer({ server, path: "/rpc" }).on("connection", (socket) => {
    socket.once("message", (first) => {
      const { clientProtocolVersion } = JSON.parse(String(first)) as {
        clientProtocolVersion: number;
      };
      socket.on("message", (data) => {
        const { id, method, params } = JSON.parse(String(data)) as {
          id: number;
          method: string;
          params: unknown;
        };
        requests.push({ method, params });
        const status = method === "daemon.reserveUpgrade" ? "reserved" : "accepted";
        socket.send(JSON.stringify({ jsonrpc: "2.0", id, result: { status } }));
      });
      socket.send(JSON.stringify(answer(clientProtocolVersion)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, requests };
}

function openControl(port: number, incumbentProtocolVersion: number) {
  return openAuthenticatedDaemonControl({
    port,
    token: TOKEN,
    incumbentProtocolVersion,
    expectedOwner: OWNER,
  });
}

function observe(port: number, clientProtocolVersion = PROTOCOL_VERSION) {
  return observePeerHandshake({ port, token: TOKEN, clientProtocolVersion });
}

async function resolveAgainst(running: RunningProcess) {
  const peer = {
    status: "peer-healthy",
    pid: 7,
    port: running.port,
    peerVersion: "older",
  } as const;
  const startEphemeralSuccessor = vi.fn(async () => {});
  const waitForWriterRelease = vi.fn(async () => ({ status: "released" as const }));
  const dependencies: ResolveSecondStarterDependencies = {
    observePeerHandshake,
    openUpgradeControl: openAuthenticatedDaemonControl,
    classifyPeerReadOnly: async () => ({ status: "peer-healthy", peer }),
    acquireUpgradeFence: async () => ({
      status: "acquired",
      handle: {
        socketPath: "/synthetic/config/upgrade.sock",
        handoffCapability: CAPABILITY,
        release: async () => {},
      },
    }),
    serviceUpgrade: {
      isInstalled: async () => false,
      restartInstalledService: async () => {},
      kickstartInstalledServiceAfterEphemeral: async () => {},
      startEphemeralSuccessor,
    },
    timer: { nowMs: () => 100, schedule: () => ({ cancel() {} }) },
    waitForWriterRelease,
    waitForCompatiblePeer: async () => ({
      status: "published",
      peer: { status: "peer-healthy", pid: 8, port: 41_002, peerVersion: "own" },
      handshake: acceptedFrame(PROTOCOL_VERSION, PROTOCOL_VERSION) as never,
    }),
  };
  const resolution = await resolveSecondStarter(
    {
      caller: "desktop",
      home: HOME,
      clientProtocolVersion: PROTOCOL_VERSION,
      clientAppVersion: "own",
      bearerToken: TOKEN,
      peer,
    },
    dependencies,
  );
  return { resolution, startEphemeralSuccessor, waitForWriterRelease };
}

describe("a running coach process with another protocol number", () => {
  it("is asked to stop when it is one number older, and the app starts its own", async () => {
    const running = await runningProcess(answersAs(OLDER));

    const { resolution, startEphemeralSuccessor } = await resolveAgainst(running);

    expect(resolution).toMatchObject({ status: "attach", port: 41_002 });
    const handoff = { targetProtocolVersion: PROTOCOL_VERSION, handoffCapability: CAPABILITY };
    expect(running.requests).toEqual([
      { method: "daemon.reserveUpgrade", params: handoff },
      { method: "daemon.shutdownForUpgrade", params: handoff },
    ]);
    expect(startEphemeralSuccessor).toHaveBeenCalledOnce();
  });

  it("is left alone when it is one number newer", async () => {
    const running = await runningProcess(answersAs(NEWER));

    const { resolution, waitForWriterRelease } = await resolveAgainst(running);

    expect(resolution).toMatchObject({
      status: "refuse",
      stderr: lowerClientMessage(PROTOCOL_VERSION, NEWER),
    });
    expect(running.requests).toEqual([]);
    expect(waitForWriterRelease).not.toHaveBeenCalled();
  });

  it("is refused when it accepts the app's number and names another as its own", async () => {
    for (const own of [OLDER, NEWER]) {
      const running = await runningProcess((asked) => acceptedFrame(asked, own));

      const { resolution } = await resolveAgainst(running);

      expect(resolution).toMatchObject({ status: "refuse", stderr: UNTRUSTED_PEER_MESSAGE });
      expect(running.requests).toEqual([]);
    }
  });
});

describe("the normal connection", () => {
  it.each([OLDER, NEWER])("does not accept a process that says %i", async (own) => {
    const running = await runningProcess(answersAs(own));

    await expect(observe(running.port)).resolves.toMatchObject({ status: "version-mismatch" });
    await expect(observe(running.port, own)).rejects.toThrow("daemon handshake failed");
  });
});

describe("the connection that asks an older process to stop", () => {
  it.each([12, OLDER, PROTOCOL_VERSION])("opens against a process that says %i", async (own) => {
    const running = await runningProcess(answersAs(own));

    const control = await openControl(running.port, own);

    expect(control.accepted).toEqual(acceptedFrame(own, own));
    await control.close();
  });

  it.each([
    ["the app's own number", acceptedFrame(PROTOCOL_VERSION, PROTOCOL_VERSION)],
    ["another number for itself", acceptedFrame(OLDER, PROTOCOL_VERSION)],
    ["another number for the client", acceptedFrame(PROTOCOL_VERSION, OLDER)],
    ["a number that is older still", acceptedFrame(OLDER - 1, OLDER - 1)],
    [
      "no athlete home",
      {
        type: "handshake",
        status: "accepted",
        clientProtocolVersion: OLDER,
        serverProtocolVersion: OLDER,
        owner: OWNER,
      },
    ],
    ["another owner", { ...acceptedFrame(OLDER, OLDER), owner: "service-managed" }],
  ])("refuses an answer with %s", async (_what, frame) => {
    const running = await runningProcess(() => frame);

    await expect(openControl(running.port, OLDER)).rejects.toThrow(/^daemon /u);
  });
});
