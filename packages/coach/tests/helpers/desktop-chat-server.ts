import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { connectCoachClientConnection } from "@enduragent/coach-client";
import { createCoachRpcServer, type CoachRpcServerInput } from "../../src/daemon/rpc-server.js";

const TOKEN = "a".repeat(43);

export type DesktopChatServerInput = Partial<CoachRpcServerInput> &
  Pick<CoachRpcServerInput, "athleteHome">;

export async function serveDesktopChat(input: DesktopChatServerInput) {
  const rpc = createCoachRpcServer({
    engine: {},
    operations: {},
    spend: {},
    selfTestOperations: {},
    telegram: {},
    owner: "app-supervised",
    token: TOKEN,
    ...input,
  } as CoachRpcServerInput);
  const server = createServer();
  server.on("upgrade", rpc.handleUpgrade);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`;
  const closeRpc = rpc.close;
  return {
    url,
    token: TOKEN,
    closeRpc,
    connect: () => connectCoachClientConnection({ url, token: TOKEN }),
    async close() {
      await closeRpc();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
