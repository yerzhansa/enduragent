import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const NEW_SIGN_IN = "Bearer acceptance-token";
const ATHLETE = {
  id: "i1998",
  name: "Synthetic Athlete",
  timezone: "UTC",
  sportSettings: [
    {
      id: 1998,
      athlete_id: "i1998",
      types: ["Ride", "VirtualRide", "GravelRide"],
      ftp: 250,
      indoor_ftp: 250,
      power_zones: [55, 75, 90, 105, 120, 150, 999],
      updated: "1998-07-18T00:00:00.000Z",
    },
  ],
};

export class IntervalsStandIn {
  refusesOldSignIn = false;
  newSignInUses = 0;
  private server: Server | undefined;

  private answer(path: string, isNewSignIn: boolean): readonly [number, unknown] {
    if (this.refusesOldSignIn && !isNewSignIn) return [401, { error: "Unauthorized" }];
    if (/\/athlete\/[^/]+(\/profile)?$/u.test(path)) return [200, ATHLETE];
    if (/\/(activities|wellness|events)$/u.test(path)) return [200, []];
    return [404, { error: "Not Found" }];
  }

  async start(): Promise<void> {
    const server = createServer((request, response) => {
      request.resume();
      const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
      const isNewSignIn = request.headers.authorization === NEW_SIGN_IN;
      if (isNewSignIn) this.newSignInUses += 1;
      const [status, body] = this.answer(pathname, isNewSignIn);
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    this.server = server;
  }

  environment(): Record<string, string> {
    if (this.server === undefined) throw new Error("the intervals.icu stand-in is not started");
    const { port } = this.server.address() as AddressInfo;
    return {
      ENDURAGENT_TEST_NETWORK_STAND_INS: JSON.stringify({
        "https://intervals.icu": `http://127.0.0.1:${port}`,
      }),
    };
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    server?.closeAllConnections();
    await new Promise<void>((closed) =>
      server === undefined ? closed() : server.close(() => closed()),
    );
  }
}
