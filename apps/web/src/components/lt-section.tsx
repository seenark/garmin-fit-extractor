import type { ReactNode } from "react";

interface LtSectionProps {
  /** Heading id is `${id}-title`. */
  id: string;
  title: string;
  /** Rows that run edge to edge inside the card (lists, history). */
  list?: boolean;
  busy?: boolean;
  className?: string;
  children: ReactNode;
}

/** A grouped section: a small label above one paper card, like an iOS settings group. */
export function LtSection({ id, title, list, busy, className, children }: LtSectionProps) {
  return <section className={`lt-section${className ? ` ${className}` : ""}`} aria-labelledby={`${id}-title`} aria-busy={busy || undefined}>
    <h2 className="section-label" id={`${id}-title`}>{title}</h2>
    <div className={`card lt-card-body${list ? " card-list" : ""}`}>{children}</div>
  </section>;
}
