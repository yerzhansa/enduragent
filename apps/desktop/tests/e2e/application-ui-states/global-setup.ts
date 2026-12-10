import { resolveElectronBinary } from "../../../scripts/electron-binary.js";
import { assertApplicationBuildIsFresh } from "./identity.js";

export default async function setup(): Promise<void> {
  await assertApplicationBuildIsFresh();
  resolveElectronBinary();
}
