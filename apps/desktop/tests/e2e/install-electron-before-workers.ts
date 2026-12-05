import { resolveElectronBinary } from "../../scripts/electron-binary.js";

export default function installElectronBeforeWorkersStart(): void {
  resolveElectronBinary();
}
