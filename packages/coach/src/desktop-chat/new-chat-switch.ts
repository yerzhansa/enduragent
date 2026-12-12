export function newChatOn(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.ENDURAGENT_NEW_CHAT === "1";
}
