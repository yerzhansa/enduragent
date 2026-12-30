import type { MemoryStorePort } from "../../src/host-ports.js";
import type { ScriptedCall, ScriptedModel } from "./scripted-cli-programs.js";

type StoredSections = Pick<MemoryStorePort, "readSection">;

export interface SaveOfTheAi {
  readonly section: string;
  readonly fact: string;
  readonly dropsWhatItSaw?: boolean;
}

export interface ScriptOfTheAi {
  readonly saves: readonly SaveOfTheAi[];
  readonly firstMessages?: readonly (readonly ScriptedCall[])[];
  readonly savesInOneMessage?: number;
  readonly messages?: number;
  readonly saveInput?: Readonly<Record<string, unknown>>;
}

const DEFAULT_MESSAGES = 10;
const UPDATED_STAMP = "_updated: ";

export function linesStoredIn(memory: StoredSections, section: string): string[] {
  return (memory.readSection(section) ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith(UPDATED_STAMP));
}

export class RepeatingAi implements ScriptedModel {
  shown = "";
  readonly answers: string[] = [];
  private readonly unsaved: SaveOfTheAi[];
  private readonly firstMessages: (readonly ScriptedCall[])[];
  private messagesLeft: number;

  constructor(
    private readonly memory: StoredSections,
    private readonly script: ScriptOfTheAi,
  ) {
    this.unsaved = [...script.saves];
    this.firstMessages = [...(script.firstMessages ?? [])];
    this.messagesLeft = script.messages ?? DEFAULT_MESSAGES;
  }

  sessionIsShortened(): boolean {
    return false;
  }

  write(context: string): readonly ScriptedCall[] {
    this.shown += context;
    if (this.messagesLeft === 0) return [];
    this.messagesLeft -= 1;
    const first = this.firstMessages.shift();
    if (first !== undefined) return first;
    return this.unsaved.slice(0, this.script.savesInOneMessage ?? 1).map((save) => ({
      name: "memory_write",
      input: { ...this.script.saveInput, section: save.section, content: this.contentOf(save) },
    }));
  }

  read({ name, input }: ScriptedCall, answer: string): void {
    this.answers.push(answer);
    if (name !== "memory_write" || !answer.includes('"saved":true')) return;
    const saved = this.unsaved.findIndex(({ section }) => section === input.section);
    if (saved >= 0) this.unsaved.splice(saved, 1);
  }

  private contentOf({ section, fact, dropsWhatItSaw }: SaveOfTheAi): string {
    if (dropsWhatItSaw === true) return fact;
    const seen = linesStoredIn(this.memory, section).filter((line) => this.shown.includes(line));
    return [...seen, fact].join("\n");
  }
}
