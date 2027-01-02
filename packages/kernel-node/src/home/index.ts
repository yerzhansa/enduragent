export { ATHLETE_HOME_ENV, expandTilde, resolveAthleteHome } from "./resolve-athlete-home.js";
export type { AthleteHome } from "./resolve-athlete-home.js";
export { prepareAthleteHome } from "./prepare-athlete-home.js";
export type { PrepareAthleteHomeOptions } from "./prepare-athlete-home.js";
export {
  WindowsAthleteHomePolicyError,
  ensureWindowsPrivateDirectory,
  prepareWindowsAthleteHome,
} from "./windows-home-policy.js";
export type { WindowsAthleteHomePolicyStage } from "./windows-home-policy.js";

export { createAuthoredIdentity } from "../store/authored-identity.js";
export type { AuthoredIdentity, AuthoredIdentityDependencies } from "../store/authored-identity.js";
