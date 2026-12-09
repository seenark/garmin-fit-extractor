import { useRouter, useRouterState } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { backAction, resolveParentPath, type ParentDecl } from "../lib/back";
import { previousPath } from "../lib/nav-history";

/** The one back control. It goes to the parent the route declares in its static data, labelled with the parent's title. */
export function Back({ search, parent: override }: { search?: object; parent?: ParentDecl }) {
  const router = useRouter();
  const { parent: declared, params } = useRouterState({
    select: state => {
      const leaf = state.matches.at(-1);
      return { parent: leaf?.staticData.parent, params: (leaf?.params ?? {}) as Record<string, string> };
    },
  });
  const parent = override ?? declared;
  if (!parent) return null;
  const target = { to: parent.to, params, search } as never;
  const go = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (backAction(previousPath(router.history), resolveParentPath(parent.to, params)) === "history") router.history.back();
    else void router.navigate({ ...(target as object), replace: true } as never);
  };
  return (
    <a className="navbar-back" href={router.buildLocation(target).href} aria-label={parent.label} onClick={go}>
      <svg className="navbar-chevron" viewBox="0 0 12 20" width="12" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2L2 10l8 8" />
      </svg>
      <span aria-hidden="true">{parent.title}</span>
    </a>
  );
}
