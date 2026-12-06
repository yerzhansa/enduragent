import { assertApplicationBuildIsFresh } from "./identity.js";

export default async function setup(): Promise<void> {
  await assertApplicationBuildIsFresh();
}
