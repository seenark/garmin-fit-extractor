/** A drill-down page's parent, declared in its route's static data. `to` is the route pattern; `title` is the back label shown on screen; `label` names the control for assistive tech. */
export type ParentDecl = { to: string; title: string; label: string };

export type BackAction = "history" | "replace";

/** Fills a route pattern such as `/extractions/$id` from the current route's params. */
export function resolveParentPath(to: string, params: Record<string, string | undefined>): string {
  return to.replace(/\$(\w+)/g, (_, name: string) => params[name] ?? "");
}

/** One rule for every back button: step back in history when the entry before this one is the parent (that keeps its scroll), otherwise go to the parent and replace this entry so it never stays behind it. */
export function backAction(previousPath: string | undefined, parentPath: string): BackAction {
  return previousPath === parentPath ? "history" : "replace";
}
