import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { extractFile } from "@electron/asar";
import { build as bundle } from "esbuild";
import { inspectContents } from "./package-inventory.mjs";
import {
  createLoginCheckPackagePlan,
  LOGIN_CHECK_MAIN,
  verifyLoginCheckIdentity,
} from "./support/packaged-login-check/package-plan.js";

const execute = promisify(execFile);
const plan = createLoginCheckPackagePlan();

function requireReleaseRejection(contents: Buffer, label: string): void {
  try {
    inspectContents(contents, label);
  } catch (error) {
    if (String(error).includes("acceptance-only package marker")) return;
    throw error;
  }
  throw new Error(`the release package check would accept the login check's ${label}`);
}

await rm(join(plan.desktopRoot, "dist/login-check"), { recursive: true, force: true });
await bundle({
  entryPoints: [join(plan.desktopRoot, "scripts/support/packaged-login-check/main-entry.ts")],
  outfile: plan.entryFile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["electron"],
});

process.env.CSC_FOR_PULL_REQUEST = "true";
process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
const { build } = await import("electron-builder");
await build(plan.builderOptions);

const application = plan.applicationPath;
await execute("/usr/bin/codesign", ["--verify", "--deep", "--strict", application]);
const [signature, infoPlist] = await Promise.all([
  execute("/usr/bin/codesign", ["--display", "--verbose=4", application]),
  execute("/usr/bin/plutil", [
    "-convert",
    "json",
    "-o",
    "-",
    join(application, "Contents/Info.plist"),
  ]),
]);
const archive = join(application, "Contents/Resources/app.asar");
const manifest = extractFile(archive, "package.json");
verifyLoginCheckIdentity({
  infoPlist: JSON.parse(infoPlist.stdout),
  manifest: JSON.parse(manifest.toString("utf8")),
  signature: signature.stderr,
});
requireReleaseRejection(manifest, "package.json");
requireReleaseRejection(extractFile(archive, LOGIN_CHECK_MAIN), LOGIN_CHECK_MAIN);
process.stdout.write(`login check application: ${application}\n`);
