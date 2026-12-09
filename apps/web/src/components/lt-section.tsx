import type { ReactNode } from "react";
import { formatPaceTick } from "../lib/formatters";

interface LtSectionProps {
  /** Heading id is `${id}-title`. */
  id: string;
  title: string;
  /** A small link or note at the right of the heading. */
  trailing?: ReactNode;
  busy?: boolean;
  className?: string;
  children: ReactNode;
}

/** A section: a hairline, a heading with an optional trailing note, then rows or text. No box. */
export function LtSection({ id, title, trailing, busy, className, children }: LtSectionProps) {
  return <section className={`lt-section${className ? ` ${className}` : ""}`} aria-labelledby={`${id}-title`} aria-busy={busy || undefined}>
    <div className="lt-head">
      <h2 id={`${id}-title`}>{title}</h2>
      {trailing}
    </div>
    {children}
  </section>;
}

/** The two big numbers: threshold pace and LTHR. */
export function LtPair({ pace, lthr, testId }: { pace: number | null; lthr: number | null; testId?: string }) {
  return <dl className="lt-pair" data-testid={testId}>
    <div><dt>เพซ LT</dt><dd><span className="lt-num">{formatPaceTick(pace)}</span><span className="lt-unit">/กม.</span></dd></div>
    <div><dt>LTHR</dt><dd><span className="lt-num">{lthr === null ? "—" : Math.round(lthr)}</span><span className="lt-unit">bpm</span></dd></div>
  </dl>;
}
