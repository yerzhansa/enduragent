const RESEND_TTL_MS = 30 * 60_000;
const RESEND_MAX_ENTRIES = 1000;

interface ResendEntry {
  readonly answer: string;
  readonly expires: number;
}

export class TelegramResendCache {
  readonly #entries = new Map<string, ResendEntry>();

  write(chatId: string, answer: string): void {
    const now = Date.now();
    for (const [key, entry] of this.#entries) {
      if (entry.expires <= now) this.#entries.delete(key);
    }
    this.#entries.delete(chatId);
    this.#entries.set(chatId, { answer, expires: now + RESEND_TTL_MS });
    while (this.#entries.size > RESEND_MAX_ENTRIES) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
  }

  read(chatId: string): string | undefined {
    const entry = this.#entries.get(chatId);
    if (entry === undefined) return undefined;
    if (entry.expires <= Date.now()) {
      this.#entries.delete(chatId);
      return undefined;
    }
    return entry.answer;
  }

  forget(chatId: string): void {
    this.#entries.delete(chatId);
  }
}
