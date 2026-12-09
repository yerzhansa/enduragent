import type { CredentialDraftPort, TransientPasswordInput } from "../onboarding/credentials";
import type { SetupPlacement } from "../ui/onboarding/SetupCard";

interface Draft {
  readonly slot: string;
  readonly input: HTMLInputElement;
}

const drafts = new Map<string, Draft>();

function draftKey(slot: string, placement: SetupPlacement): string {
  return `${slot}:${placement}`;
}

export function registerCredentialDraft(
  slot: string,
  placement: SetupPlacement,
  input: HTMLInputElement | null,
): void {
  if (input === null) return;
  drafts.set(draftKey(slot, placement), { slot, input });
}

export function releaseCredentialDraft(
  slot: string,
  placement: SetupPlacement,
  input: HTMLInputElement | null,
): void {
  if (input !== null) input.value = "";
  const key = draftKey(slot, placement);
  if (input === null || drafts.get(key)?.input === input) drafts.delete(key);
}

export const credentialDrafts: CredentialDraftPort = {
  harvest(slots?: readonly string[]): readonly TransientPasswordInput[] {
    const wanted = slots === undefined ? null : new Set(slots);
    const carriers: TransientPasswordInput[] = [];
    for (const { slot, input } of drafts.values()) {
      if (wanted !== null && !wanted.has(slot)) continue;
      carriers.push({ value: input.value, dataset: { slot } });
      input.value = "";
    }
    return carriers;
  },
  clear(): void {
    for (const { input } of drafts.values()) input.value = "";
  },
};
