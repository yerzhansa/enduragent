import { ATHLETE_FEEDBACK_ENDPOINT } from "@enduragent/coach-contract";
import { expect, type ElectronApplication } from "@playwright/test";

const PROBE = "https://probe.invalid/";

export interface FakeFeedbackMailbox {
  received(): Promise<readonly unknown[]>;
  answerWith(status: number): Promise<void>;
  hold(): Promise<void>;
  release(): Promise<void>;
}

interface MailboxState {
  readonly received: unknown[];
  status: number;
  held: { readonly until: Promise<void>; readonly open: () => void } | null;
}

type MainGlobal = typeof globalThis & { feedbackMailbox: MailboxState };

/**
 * Answers every https request of the main process in place of the network, so that no note can
 * reach the real mailbox. The probe proves this before a test can send one.
 */
export async function fakeFeedbackMailbox(
  application: ElectronApplication,
): Promise<FakeFeedbackMailbox> {
  const probe = await application.evaluate(
    async ({ net, session }, input) => {
      const state: MailboxState = { received: [], status: 204, held: null };
      (globalThis as MainGlobal).feedbackMailbox = state;
      session.defaultSession.protocol.handle("https", async (request) => {
        if (request.url === input.probe) return new Response(null, { status: 204 });
        if (request.url !== input.endpoint) return Response.error();
        state.received.push(await request.json());
        await state.held?.until;
        return new Response(null, { status: state.status });
      });
      return (await net.fetch(input.probe)).status;
    },
    { endpoint: ATHLETE_FEEDBACK_ENDPOINT, probe: PROBE },
  );
  expect(probe, "the fake mailbox stands in for the network").toBe(204);
  return {
    received: () => application.evaluate(() => (globalThis as MainGlobal).feedbackMailbox.received),
    answerWith: (status) =>
      application.evaluate((_electron, next) => {
        (globalThis as MainGlobal).feedbackMailbox.status = next;
      }, status),
    hold: () =>
      application.evaluate(() => {
        let open!: () => void;
        const until = new Promise<void>((done) => {
          open = done;
        });
        (globalThis as MainGlobal).feedbackMailbox.held = { until, open };
      }),
    release: () =>
      application.evaluate(() => {
        const state = (globalThis as MainGlobal).feedbackMailbox;
        state.held?.open();
        state.held = null;
      }),
  };
}
