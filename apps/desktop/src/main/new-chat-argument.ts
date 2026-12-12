const NEW_CHAT_ARGUMENT = "--enduragent-new-chat";

export function newChatArguments(env: NodeJS.ProcessEnv = process.env): string[] {
  return env.ENDURAGENT_NEW_CHAT === "1" ? [NEW_CHAT_ARGUMENT] : [];
}

export function newChatFromArguments(argv: readonly string[]): { readonly newChat?: true } {
  return argv.includes(NEW_CHAT_ARGUMENT) ? { newChat: true } : {};
}
