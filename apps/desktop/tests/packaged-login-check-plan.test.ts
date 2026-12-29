import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEVELOPMENT_APP_ID } from "../scripts/development-package-plan.mjs";
import {
  createLoginCheckPackagePlan,
  LOGIN_CHECK_APP_ID,
  LOGIN_CHECK_MAIN,
  LOGIN_CHECK_MARKER,
  LOGIN_CHECK_PACKAGE_NAME,
  LOGIN_CHECK_PRODUCT_NAME,
  verifyLoginCheckIdentity,
} from "../scripts/support/packaged-login-check/package-plan.js";

const identity = {
  infoPlist: {
    CFBundleIdentifier: LOGIN_CHECK_APP_ID,
    CFBundleName: LOGIN_CHECK_PRODUCT_NAME,
    CFBundleExecutable: LOGIN_CHECK_PRODUCT_NAME,
  },
  manifest: {
    name: LOGIN_CHECK_PACKAGE_NAME,
    productName: LOGIN_CHECK_PRODUCT_NAME,
    main: LOGIN_CHECK_MAIN,
    [LOGIN_CHECK_MARKER]: true,
  },
  signature: `Identifier=${LOGIN_CHECK_APP_ID}\nSignature=adhoc\nTeamIdentifier=not set\n`,
};

describe("packaged login check plan", () => {
  it("adds only its own identity and entry to the release configuration", () => {
    const plan = createLoginCheckPackagePlan();
    const release = readFileSync(`${plan.desktopRoot}/electron-builder.yml`, "utf8");
    expect(release).toContain("appId: icu.enduragent.desktop\n");
    expect(LOGIN_CHECK_APP_ID).not.toBe(DEVELOPMENT_APP_ID);
    expect(plan.builderOptions).toMatchObject({
      publish: "never",
      config: {
        extends: `${plan.desktopRoot}/electron-builder.yml`,
        appId: LOGIN_CHECK_APP_ID,
        directories: { output: "dist/login-check/package" },
        files: [{ from: "dist/login-check/entry", to: "out/login-check" }],
        mac: { identity: "-", target: [{ target: "dir", arch: ["arm64"] }] },
      },
    });
    expect(plan.applicationPath).toBe(
      `${plan.desktopRoot}/dist/login-check/package/mac-arm64/Enduragent Login Check.app`,
    );
  });

  it("accepts its own package and refuses one that looks like the release app", () => {
    expect(() => verifyLoginCheckIdentity(identity)).not.toThrow();
    for (const changed of [
      { infoPlist: { ...identity.infoPlist, CFBundleIdentifier: "icu.enduragent.desktop" } },
      { manifest: { ...identity.manifest, name: "@enduragent/desktop" } },
      { manifest: { ...identity.manifest, enduragentDesktopRelease: true } },
      { manifest: { ...identity.manifest, [LOGIN_CHECK_MARKER]: false } },
      { signature: identity.signature.replace("adhoc", "size=9000") },
      { signature: identity.signature.replace("not set", "FA494ACVTF") },
    ]) {
      expect(() => verifyLoginCheckIdentity({ ...identity, ...changed })).toThrow("login check");
    }
  });
});
