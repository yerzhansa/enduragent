import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
const HOME = homeAt("/synthetic");
const CAPABILITY = Buffer.alloc(32, 1).toString("base64url");

type Answer = (asked: number) => object | "silence";
type OpenControl = ResolveSecondStarterDependencies["openUpgradeControl"];

interface RunningProcess {
  readonly port: number;
  readonly requests: Array<{ readonly method: string; readonly params: unknown }>;
  readonly connectionsClosed: Array<Promise<void>>;
}

const servers: Array<{ readonly http: Server; readonly sockets: WebSocketServer }> = [];
const folders: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const { http, sockets } of servers.splice(0)) {
    for (const socket of sockets.clients) socket.terminate();
    http.closeAllConnections();
    await new Promise((resolve) => http.close(resolve));
  }
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

function homeAt(root: string) {
  return {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
}

function protocol11Frame() {
  return {
    type: "handshake",
    status: "accepted",
    clientProtocolVersion: 11,
    serverProtocolVersion: 11,
    owner: OWNER,
  };
}

function acceptedFrame(
  clientProtocolVersion: number,
  serverProtocolVersion: number,
  athleteHome = HOME.root,
) {
  return {
    type: "handshake",
    status: "accepted",
    clientProtocolVersion,
    serverProtocolVersion,
    owner: OWNER,
    athleteHome,
    rendererCapability: Buffer.alloc(32, 2).toString("base64url"),
  };
}

function mismatchFrame(asked: number, own: number) {
  return {
    type: "handshake",
    status: "version-mismatch",
    clientProtocolVersion: asked,
    serverProtocolVersion: own,
    direction: asked < own ? "client-older" : "client-newer",
    owner: OWNER,
  };
}

function answersAs(own: number, accepted: object = acceptedFrame(own, own)): Answer {
  return (asked) => (asked === own ? accepted : mismatchFrame(asked, own));
}

async function runningProcess(answer: Answer): Promise<RunningProcess> {
  const requests: RunningProcess["requests"] = [];
  const connectionsClosed: RunningProcess["connectionsClosed"] = [];
  const server = createServer();
  const sockets = new WebSocketServer({ server, path: "/rpc" });
  servers.push({ http: server, sockets });
  sockets.on("connection", (socket) => {
    connectionsClosed.push(new Promise((resolve) => socket.once("close", () => resolve())));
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
      const frame = answer(clientProtocolVersion);
      if (frame !== "silence") socket.send(JSON.stringify(frame));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, requests, connectionsClosed };
}

function openControl(port: number, incumbentProtocolVersion: number, timeoutMs?: number) {
  return openAuthenticatedDaemonControl({
    port,
    token: TOKEN,
    incumbentProtocolVersion,
    expectedOwner: OWNER,
    timeoutMs,
  });
}

const openControlThatFailsToClose: OpenControl = async (input) => {
  const control = await openAuthenticatedDaemonControl(input);
  return {
    ...control,
    async close() {
      await control.close();
      throw new Error("synthetic close failure");
    },
  };
};

function observe(port: number, clientProtocolVersion = PROTOCOL_VERSION) {
  return observePeerHandshake({ port, token: TOKEN, clientProtocolVersion });
}

async function resolveAgainst(
  running: RunningProcess,
  {
    home = HOME,
    openUpgradeControl = openAuthenticatedDaemonControl,
  }: { readonly home?: typeof HOME; readonly openUpgradeControl?: OpenControl } = {},
) {
  const peer = {
    status: "peer-healthy",
    pid: 7,
    port: running.port,
    peerVersion: "older",
  } as const;
  const startEphemeralSuccessor = vi.fn(async () => {});
  const waitForWriterRelease = vi.fn(async () => ({ status: "released" as const }));
  const releaseFence = vi.fn(async () => {});
  const dependencies: ResolveSecondStarterDependencies = {
    observePeerHandshake,
    openUpgradeControl,
    classifyPeerReadOnly: async () => ({ status: "peer-healthy", peer }),
    acquireUpgradeFence: async () => ({
      status: "acquired",
      handle: {
        socketPath: join(home.configDir, "upgrade.sock"),
        handoffCapability: CAPABILITY,
        release: releaseFence,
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
      handshake: acceptedFrame(PROTOCOL_VERSION, PROTOCOL_VERSION, home.root) as never,
    }),
  };
  const resolution = await resolveSecondStarter(
    {
      caller: "desktop",
      home,
      clientProtocolVersion: PROTOCOL_VERSION,
      clientAppVersion: "own",
      bearerToken: TOKEN,
      peer,
    },
    dependencies,
  );
  return { resolution, startEphemeralSuccessor, waitForWriterRelease, releaseFence };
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

  it("is asked to stop when it speaks protocol 11 and names no data folder", async () => {
    const running = await runningProcess(answersAs(11, protocol11Frame()));

    const { resolution } = await resolveAgainst(running);

    expect(resolution).toMatchObject({ status: "attach", port: 41_002 });
    expect(running.requests.map(({ method }) => method)).toEqual([
      "daemon.reserveUpgrade",
      "daemon.shutdownForUpgrade",
    ]);
  });

  it("is replaced even when closing the connection to it fails", async () => {
    const running = await runningProcess(answersAs(OLDER));

    const { resolution, releaseFence } = await resolveAgainst(running, {
      openUpgradeControl: openControlThatFailsToClose,
    });

    expect(resolution).toMatchObject({ status: "attach", port: 41_002 });
    expect(releaseFence).toHaveBeenCalledOnce();
  });

  it("is refused, and the reservation is given back, when it does not accept the control connection", async () => {
    const running = await runningProcess(
      answersAs(OLDER, { ...acceptedFrame(OLDER, OLDER), owner: "service-managed" }),
    );

    const { resolution, releaseFence } = await resolveAgainst(running);

    expect(resolution).toMatchObject({ status: "refuse", stderr: UNTRUSTED_PEER_MESSAGE });
    expect(running.requests).toEqual([]);
    expect(releaseFence).toHaveBeenCalledOnce();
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

describe("an older coach process that serves another data folder", () => {
  async function servedFolder() {
    const parent = await realpath(await mkdtemp(join(tmpdir(), "takeover-home-")));
    folders.push(parent);
    const served = join(parent, "Athlete");
    await mkdir(served);
    await mkdir(join(parent, "copy"));
    await symlink(served, join(parent, "link"), "junction");
    return { parent, served };
  }

  it.each([
    ["a copy", "copy"],
    ["a link to the folder", "link"],
    ["other letter case", "athlete"],
  ])("is not asked to stop by an app on %s", async (_what, name) => {
    const { parent, served } = await servedFolder();
    const home = homeAt(join(parent, name));
    const older = await runningProcess(answersAs(OLDER, acceptedFrame(OLDER, OLDER, served)));
    const equal = await runningProcess(() =>
      acceptedFrame(PROTOCOL_VERSION, PROTOCOL_VERSION, served),
    );

    const { resolution, waitForWriterRelease, releaseFence } = await resolveAgainst(older, {
      home,
    });

    expect(resolution).toMatchObject({ status: "refuse", stderr: UNTRUSTED_PEER_MESSAGE });
    expect(resolution).toEqual((await resolveAgainst(equal, { home })).resolution);
    expect(older.requests).toEqual([]);
    expect(waitForWriterRelease).not.toHaveBeenCalled();
    expect(releaseFence).toHaveBeenCalledOnce();
    expect(older.connectionsClosed).toHaveLength(3);
    await Promise.all(older.connectionsClosed);
  });

  it("gives the app's reservation back even when closing the connection to it fails", async () => {
    const { parent, served } = await servedFolder();
    const running = await runningProcess(answersAs(OLDER, acceptedFrame(OLDER, OLDER, served)));

    const { resolution, releaseFence } = await resolveAgainst(running, {
      home: homeAt(join(parent, "copy")),
      openUpgradeControl: openControlThatFailsToClose,
    });

    expect(resolution).toMatchObject({ status: "refuse", stderr: UNTRUSTED_PEER_MESSAGE });
    expect(running.requests).toEqual([]);
    expect(releaseFence).toHaveBeenCalledOnce();
  });
});

describe("the normal connection", () => {
  it.each([OLDER, NEWER])("does not accept a process that says %i", async (own) => {
    const running = await runningProcess(answersAs(own));

    await expect(observe(running.port)).resolves.toMatchObject({ status: "version-mismatch" });
    await expect(observe(running.port, own)).rejects.toThrow("daemon handshake failed");
  });

  it.each([
    ["another process", mismatchFrame(OLDER, NEWER), PROTOCOL_VERSION],
    ["the app's own number", acceptedFrame(PROTOCOL_VERSION, PROTOCOL_VERSION), OLDER],
  ])("refuses an answer that was meant for a client with %s", async (_what, frame, asked) => {
    const running = await runningProcess(() => frame);

    await expect(observe(running.port, asked)).rejects.toThrow("daemon handshake failed");
  });

  it("fails once and says why when the failed connection cannot be closed", async () => {
    const closeFailure = new Error("synthetic close failure");
    class UnclosableSocket extends EventTarget {
      constructor() {
        super();
        queueMicrotask(() => this.dispatchEvent(new Event("error")));
      }

      close(): void {
        throw closeFailure;
      }
    }
    vi.stubGlobal("WebSocket", UnclosableSocket);

    const failure = await observe(41_000).catch((error: unknown) => error);

    expect(failure).toMatchObject({ message: "daemon handshake failed", cause: closeFailure });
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
      { ...protocol11Frame(), clientProtocolVersion: OLDER, serverProtocolVersion: OLDER },
    ],
    ["a key that does not belong to it", { ...acceptedFrame(OLDER, OLDER), extra: true }],
    ["another owner", { ...acceptedFrame(OLDER, OLDER), owner: "service-managed" }],
  ])("refuses an answer with %s", async (_what, frame) => {
    const running = await runningProcess(() => frame);

    await expect(openControl(running.port, OLDER)).rejects.toThrow(/^daemon /u);
    await Promise.all(running.connectionsClosed);
  });

  it("gives up and closes when the process never answers", async () => {
    const running = await runningProcess(() => "silence");

    await expect(openControl(running.port, OLDER, 100)).rejects.toThrow("daemon handshake failed");
    await Promise.all(running.connectionsClosed);
  });
});
