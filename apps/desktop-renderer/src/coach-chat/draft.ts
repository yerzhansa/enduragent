export const DRAFT_KEY = "enduragent.desktop.chat.draft";
const SAVE_DELAY_MS = 300;

interface UnsavedDraft {
  readonly text: string;
  readonly belowSaved: boolean;
}

export interface Draft {
  readonly text: () => string;
  type(text: string): void;
  add(text: string): void;
  saved(text: string): void;
  close(): void;
}

function read(storage: Storage): UnsavedDraft | null {
  try {
    const stored = JSON.parse(storage.getItem(DRAFT_KEY) ?? "null") as Partial<UnsavedDraft> | null;
    return typeof stored?.text === "string"
      ? { text: stored.text, belowSaved: stored.belowSaved === true }
      : null;
  } catch {
    return null;
  }
}

function below(text: string, added: string): string {
  return text === "" || added === "" ? text + added : `${text}\n\n${added}`;
}

export function createDraft(input: {
  readonly storage: Storage;
  readonly save: (text: string) => Promise<void>;
  readonly show: (text: string) => void;
}): Draft {
  const stored = read(input.storage);
  let text = stored?.text ?? "";
  let belowSaved = stored?.belowSaved ?? true;
  let unsaved = stored !== null;
  let saving = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  input.show(text);

  const saveSoon = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void save(), SAVE_DELAY_MS);
  };

  const save = async (): Promise<void> => {
    if (saving || belowSaved) return;
    saving = true;
    const sent = text;
    try {
      await input.save(sent);
      if (text === sent) {
        unsaved = false;
        input.storage.removeItem(DRAFT_KEY);
      } else saveSoon();
    } catch {
      unsaved = true;
    }
    saving = false;
  };

  const change = (next: string): void => {
    text = next;
    unsaved = true;
    input.show(text);
    try {
      const draft: UnsavedDraft = { text, belowSaved };
      input.storage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      input.storage.removeItem(DRAFT_KEY);
    }
    saveSoon();
  };

  return {
    text: () => text,
    type: change,
    add: (added) => change(below(text, added)),
    saved(value) {
      const first = belowSaved;
      belowSaved = false;
      if (!first) {
        if (value !== text || unsaved) saveSoon();
      } else if (unsaved) change(below(value, text));
      else {
        text = value;
        input.show(text);
      }
    },
    close() {
      clearTimeout(timer);
    },
  };
}
