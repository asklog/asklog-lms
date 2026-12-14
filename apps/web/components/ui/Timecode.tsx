import { SmartLink } from "./SmartLink";
import { formatTimecode } from "@asklog-lms/design";
import styles from "./Timecode.module.css";

interface TimecodeProps {
  seconds: number;
  href: string;
  /** What the moment is, for the link's accessible name. */
  label?: string;
  /** Always show the hour, inside a stream longer than an hour. */
  hours?: boolean;
}

/** Mono on amber-soft; always a link to that moment. */
export function Timecode({ seconds, href, label, hours }: TimecodeProps) {
  const time = formatTimecode(seconds, { hours });
  return (
    <SmartLink
      href={href}
      className={`${styles.pill} hit`}
      aria-label={label ? `Play from ${time}: ${label}` : `Play from ${time}`}
    >
      {time}
    </SmartLink>
  );
}
