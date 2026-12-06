import { msg } from "@enduragent/i18n";
import type { Phrasebook } from "@enduragent/i18n/messages";

export function confirmationKeyboard(nonce: string, phrasebook: Phrasebook) {
  return {
    inline_keyboard: [
      [
        {
          text: phrasebook.say(msg("telegram.confirmation.confirm")),
          callback_data: `cg:y:${nonce}`,
        },
        {
          text: phrasebook.say(msg("telegram.confirmation.cancel")),
          callback_data: `cg:n:${nonce}`,
        },
      ],
    ],
  };
}
