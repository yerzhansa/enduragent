import { usePhrasebook } from "@enduragent/i18n/react";
import { useId, type ReactElement } from "react";
import { INTERVALS_DISCLOSURE, INTERVALS_PRIVACY_POLICY_HREF } from "./copy";

/**
 * What Enduragent reads, writes and shares once the athlete signs in to intervals.icu. The
 * sign-in panel shows it above the sign-in button, so it is read before consent.
 */
export function IntervalsDisclosure(): ReactElement {
  const { say } = usePhrasebook();
  const titleId = useId();
  return (
    <section
      className="mt-2.5 rounded-ctl border border-line bg-surface px-3 py-2.5"
      aria-labelledby={titleId}
      data-intervals-disclosure=""
    >
      <h4 id={titleId} className="m-0 text-xs font-medium text-ink">
        {say(INTERVALS_DISCLOSURE.title)}
      </h4>
      <ul className="mt-1.5 mb-0 flex list-disc flex-col gap-1 pl-4 text-xs text-ink-2">
        {INTERVALS_DISCLOSURE.items.map((item) => (
          <li key={item.key}>{say(item)}</li>
        ))}
      </ul>
      <a
        className="mt-1.5 inline-block text-xs font-medium text-ink-2 underline underline-offset-[3px] transition-colors hover:text-ink motion-reduce:transition-none"
        href={INTERVALS_PRIVACY_POLICY_HREF}
        target="_blank"
        rel="noopener noreferrer"
        data-intervals-privacy-link=""
      >
        {say(INTERVALS_DISCLOSURE.privacy)}
      </a>
    </section>
  );
}
