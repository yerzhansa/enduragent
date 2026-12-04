import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

async function source(name: string): Promise<string> {
  return readFile(resolve(import.meta.dirname, `../src/main/${name}`), "utf8");
}

describe("desktop usage ping wiring", () => {
  it("starts only after desktop residency and the initial window barrier", async () => {
    const main = await source("index.ts");
    const preferences = main.indexOf("const desktopPreferencesRoot = join(");
    const construction = main.indexOf("const desktopUsagePingController = createDesktopHeartbeat(");
    const residency = main.indexOf("await residency.start();");
    const initialWindow = main.indexOf("const initialWindow =");
    const start = main.indexOf("void desktopUsagePingController?.start();");
    const securitySmoke = main.indexOf("if (securitySmokeMode) {", start);

    expect(preferences).toBeGreaterThan(-1);
    expect(construction).toBeGreaterThan(preferences);
    expect(start).toBeGreaterThan(residency);
    expect(start).toBeGreaterThan(initialWindow);
    expect(securitySmoke).toBeGreaterThan(start);
  });

  it("gates the heartbeat and closes it through centralized shutdown", async () => {
    const main = await source("index.ts");
    const heartbeat = await source("desktop-heartbeat.ts");
    const release = main.indexOf("const desktopRelease: DesktopRelease =");
    const construction = main.indexOf("const desktopUsagePingController = createDesktopHeartbeat(");
    const shutdown = main.indexOf("const shutdown =", construction);
    const block = main.slice(release, shutdown);
    const close = main.indexOf("desktopUsagePingController?.close();", shutdown);
    const updateClose = main.indexOf("updateController.close();", shutdown);

    expect(release).toBeGreaterThan(-1);
    expect(construction).toBeGreaterThan(release);
    expect(block).toContain("!desktopAcceptanceHidden");
    expect(block).toContain("isOfficialDesktopRelease({");
    expect(block).toContain("securitySmokeMode,");
    expect(block).toContain("request: (url, init) => net.fetch(url, init)");
    expect(heartbeat).toContain("desktopUsagePingChannelForPlatform(release.platform)");
    expect(heartbeat).toContain('release.environment.ENDURAGENT_NO_USAGE_PING !== "1"');
    expect(close).toBeGreaterThan(shutdown);
    expect(updateClose).toBeGreaterThan(close);
  });
});
