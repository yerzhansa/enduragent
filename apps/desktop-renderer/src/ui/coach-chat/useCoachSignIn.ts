import type { CoachSignInProvider } from "../../onboarding/coach-setup";
import { chatGptReady } from "../../onboarding/machine";
import { setupSignInBlocked } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";

export function useCoachSignIn(): ((provider: CoachSignInProvider) => void) | null {
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const surface = useEnduragentStore((state) => state.onboarding);
  const blocked = useEnduragentStore(setupSignInBlocked);
  if (actions === null || blocked) return null;
  return (provider) => {
    if (provider === "chatgpt") {
      actions.openRouter.dismiss();
      actions.selectProvider("openai-codex");
      if (!chatGptReady(surface.wizard)) actions.startChatGptLogin();
      return;
    }
    actions.selectProvider("openrouter");
    const saved = surface.wizard.credentialStatus.openrouter === "configured";
    if (!saved || surface.configuration?.active?.provider === "openrouter") {
      actions.openRouter.start();
      return;
    }
    actions.openRouter.dismiss();
    actions.saveModelKey();
  };
}
