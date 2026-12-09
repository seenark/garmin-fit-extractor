import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { createRunsStore, type RunsStore } from "../lib/runs-list";

const RunSelectionContext = createContext<[Set<string>, Dispatch<SetStateAction<Set<string>>>] | null>(null);
const RunsStoreContext = createContext<RunsStore | null>(null);

export function useRunSelection() {
  const selection = useContext(RunSelectionContext);
  if (!selection) throw new Error("Run selection requires an authenticated user");
  return selection;
}

/** The Runs the signed-in user has loaded so far; it outlives the Runs page so a run's detail can go back to the same list. */
export function useRunsStore() {
  const store = useContext(RunsStoreContext);
  if (!store) throw new Error("Runs store requires an authenticated user");
  return store;
}

/** Selection and loaded Runs live for one signed-in user: the provider is keyed by user, so another account starts empty. */
export function RunSelectionProvider({ children }: { children: ReactNode }) {
  const selection = useState<Set<string>>(() => new Set());
  const [store] = useState(createRunsStore);
  return <RunsStoreContext.Provider value={store}><RunSelectionContext.Provider value={selection}>{children}</RunSelectionContext.Provider></RunsStoreContext.Provider>;
}
