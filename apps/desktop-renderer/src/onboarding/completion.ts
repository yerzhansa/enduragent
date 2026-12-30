import type { OnboardingCompletion } from "./machine";

const COMPLETION_STORAGE_KEY = "enduragent.desktop.onboarding";
const COMPLETION_STORAGE_VALUE = '{"version":1,"completed":true}';

export interface OnboardingCompletionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface OnboardingCompletionController {
  complete(completion: OnboardingCompletion): void;
}

export function createOnboardingCompletionController(options: {
  readonly storage: () => OnboardingCompletionStorage;
  readonly onComplete: (completion: OnboardingCompletion) => void;
}): OnboardingCompletionController {
  const storedCompletion = (): boolean => {
    try {
      return options.storage().getItem(COMPLETION_STORAGE_KEY) === COMPLETION_STORAGE_VALUE;
    } catch {
      return false;
    }
  };
  const storeCompletion = (): boolean => {
    try {
      options.storage().setItem(COMPLETION_STORAGE_KEY, COMPLETION_STORAGE_VALUE);
      return true;
    } catch {
      return false;
    }
  };
  let completionObserved = storedCompletion();
  const completed = (): boolean => completionObserved || storedCompletion();

  return {
    complete(completion) {
      const firstCompletion = !completed();
      completionObserved = true;
      storeCompletion();
      if (firstCompletion) options.onComplete(completion);
    },
  };
}
