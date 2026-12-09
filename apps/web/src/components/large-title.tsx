import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** The settings entry on every tab root: a round button with the account's initial. */
function AccountButton() {
  const label = useRouterState({
    select: state => {
      const user = (state.matches[0]?.loaderData as { user: { displayName: string | null; email: string } | null } | undefined)?.user;
      return user ? user.displayName?.trim() || user.email : "";
    },
  });
  return (
    <Link className="account-button" to="/settings" aria-label="ตั้งค่า">
      <span aria-hidden="true">{Array.from(label)[0]?.toUpperCase() ?? ""}</span>
    </Link>
  );
}

/**
 * The large title that scrolls with the page content, with an optional eyebrow above, a subtitle below and a trailing element.
 * A tab root (a page with no parent) gets the account button as its trailing element unless the page passes its own, or `null`.
 */
export function LargeTitle({ title, eyebrow, subtitle, trailing }: { title: string; eyebrow?: ReactNode; subtitle?: ReactNode; trailing?: ReactNode }) {
  const tabRoot = useRouterState({ select: state => !state.matches.at(-1)?.staticData.parent });
  return (
    <div className="titlewrap">
      <div className="title-text">
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1 className="title" data-large-title>{title}</h1>
        {subtitle ? <p className="subtitle">{subtitle}</p> : null}
      </div>
      {trailing === undefined ? (tabRoot ? <AccountButton /> : null) : trailing}
    </div>
  );
}
